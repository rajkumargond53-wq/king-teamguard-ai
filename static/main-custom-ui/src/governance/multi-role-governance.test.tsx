import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  AUTHORIZATION_BLOCKERS,
  bridgeReleaseApprovals,
  buildMultiRoleApproval,
  computeEvidenceBindingDigest,
  evaluateMultiRoleGovernance,
  type GovernanceEvidenceBinding,
  type MultiRolePolicy,
  type MultiRoleProposal,
} from './multi-role-governance';
import { MultiRoleGovernanceStatus } from './MultiRoleGovernanceStatus';

afterEach(() => cleanup());

const TENANT = 'tenant-acme';
const NOW = '2026-12-20T12:00:00.000Z';
const AT = '2026-12-20T11:00:00.000Z';
const EVIDENCE: GovernanceEvidenceBinding = {
  tenantId: TENANT,
  passportRoot: 'a'.repeat(64),
  evidenceRoot: 'b'.repeat(64),
  decisionDigest: 'c'.repeat(64),
  repository: 'acme/payments-service',
  commit: '1'.repeat(40),
};
const PROPOSAL: MultiRoleProposal = {
  proposalId: 'prop-1',
  tenantId: TENANT,
  proposedBy: 'alice',
  createdAt: '2026-12-20T10:00:00.000Z',
  expiresAt: '2026-12-21T10:00:00.000Z',
  evidence: EVIDENCE,
};
const POLICY: MultiRolePolicy = {
  policyId: 'prod-release-v1',
  requiredRoles: ['engineering_reviewer', 'release_manager'],
  minDistinctApprovers: 2,
};

describe('Intelligent Multi-role Governance (advisory evaluator)', () => {
  it('authorizes (advisory only) when all required distinct roles hold fresh evidence-bound approvals', () => {
    const approvals = [
      buildMultiRoleApproval({ id: 'ap-1', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT }),
      buildMultiRoleApproval({ id: 'ap-2', actorId: 'carol', role: 'release_manager', binding: EVIDENCE, at: AT }),
    ];
    const result = evaluateMultiRoleGovernance(PROPOSAL, approvals, POLICY, EVIDENCE, NOW);
    expect(result.authorized).toBe(true);
    expect(result.status).toBe('AUTHORIZED_ADVISORY');
    expect(result.serverAuthorizationVerified).toBe(false);
    expect(result.executionAuthorized).toBe(false);
    expect(result.clientSideAdvisoryOnly).toBe(true);
    expect(result.missingRoles).toEqual([]);
    expect(result.distinctApprovers).toEqual(['bob', 'carol']);
    expect(result.violations).toEqual([]);
  });

  it('enforces role separation and fails closed when a required role is missing', () => {
    const oneRole = [buildMultiRoleApproval({ id: 'ap-1', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT })];
    const res = evaluateMultiRoleGovernance(PROPOSAL, oneRole, POLICY, EVIDENCE, NOW);
    expect(res.authorized).toBe(false);
    expect(res.status).toBe('PENDING_APPROVAL');
    expect(res.missingRoles).toEqual(['release_manager']);
    expect(res.violations.map((v) => v.code)).toContain('MISSING_REQUIRED_ROLE');
  });

  it('blocks self-approval, multi-role stacking by one actor, conflict groups, blocked pairs, and delegation conflicts', () => {
    const self = [
      buildMultiRoleApproval({ id: 'ap-s1', actorId: 'alice', role: 'engineering_reviewer', binding: EVIDENCE, at: AT }),
      buildMultiRoleApproval({ id: 'ap-s2', actorId: 'carol', role: 'release_manager', binding: EVIDENCE, at: AT }),
    ];
    const r1 = evaluateMultiRoleGovernance(PROPOSAL, self, POLICY, EVIDENCE, NOW);
    expect(r1.authorized).toBe(false);
    expect(r1.status).toBe('BLOCKED_CONFLICT');
    expect(r1.violations.map((v) => v.code)).toContain('SELF_APPROVAL_NOT_ALLOWED');

    const stacked = [
      buildMultiRoleApproval({ id: 'ap-d1', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT }),
      buildMultiRoleApproval({ id: 'ap-d2', actorId: 'bob', role: 'release_manager', binding: EVIDENCE, at: AT }),
    ];
    const r2 = evaluateMultiRoleGovernance(PROPOSAL, stacked, POLICY, EVIDENCE, NOW);
    expect(r2.authorized).toBe(false);
    expect(r2.status).toBe('BLOCKED_CONFLICT');
    expect(r2.violations.map((v) => v.code)).toContain('DUAL_ROLE_CONFLICT');

    const delegated = [
      buildMultiRoleApproval({ id: 'ap-del1', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT, delegatedFrom: 'alice' }),
      buildMultiRoleApproval({ id: 'ap-del2', actorId: 'carol', role: 'release_manager', binding: EVIDENCE, at: AT }),
    ];
    const r3 = evaluateMultiRoleGovernance(PROPOSAL, delegated, POLICY, EVIDENCE, NOW);
    expect(r3.authorized).toBe(false);
    expect(r3.violations.map((v) => v.code)).toContain('DELEGATION_CONFLICT');

    const pairBlocked = [
      buildMultiRoleApproval({ id: 'ap-p1', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT }),
      buildMultiRoleApproval({ id: 'ap-p2', actorId: 'carol', role: 'release_manager', binding: EVIDENCE, at: AT }),
    ];
    const r4 = evaluateMultiRoleGovernance(
      PROPOSAL,
      pairBlocked,
      { ...POLICY, blockedActorPairs: [['bob', 'carol']] },
      EVIDENCE,
      NOW,
    );
    expect(r4.authorized).toBe(false);
    expect(r4.status).toBe('BLOCKED_CONFLICT');
    expect(r4.violations.map((v) => v.code)).toContain('CONFLICT_OF_INTEREST');
  });

  it('withdraws stale approvals immediately when bound evidence changes', () => {
    const approvals = [
      buildMultiRoleApproval({ id: 'ap-1', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT }),
      buildMultiRoleApproval({ id: 'ap-2', actorId: 'carol', role: 'release_manager', binding: EVIDENCE, at: AT }),
    ];
    const changed: GovernanceEvidenceBinding = { ...EVIDENCE, commit: '2'.repeat(40), evidenceRoot: 'd'.repeat(64) };
    expect(computeEvidenceBindingDigest(changed)).not.toBe(computeEvidenceBindingDigest(EVIDENCE));

    const res = evaluateMultiRoleGovernance(PROPOSAL, approvals, POLICY, changed, NOW);
    expect(res.authorized).toBe(false);
    expect(res.status).toBe('WITHDRAWN_STALE');
    expect(res.changedBindingFields).toEqual(expect.arrayContaining(['commit', 'evidenceRoot']));
    expect(res.classified.every((c) => c.state === 'withdrawn_stale')).toBe(true);
    expect(res.violations.map((v) => v.code)).toContain('EVIDENCE_STALE');
  });

  it('handles approval expiry, revocation, and explicit reapproval via supersedesId', () => {
    const expired = buildMultiRoleApproval({
      id: 'ap-exp',
      actorId: 'bob',
      role: 'engineering_reviewer',
      binding: EVIDENCE,
      at: '2026-12-20T09:00:00.000Z',
      ttlMs: 3_600_000, // expired at 10:00Z
    });
    const carol = buildMultiRoleApproval({ id: 'ap-2', actorId: 'carol', role: 'release_manager', binding: EVIDENCE, at: AT });
    const rExpired = evaluateMultiRoleGovernance(PROPOSAL, [expired, carol], POLICY, EVIDENCE, NOW);
    expect(rExpired.authorized).toBe(false);
    expect(rExpired.status).toBe('EXPIRED');
    expect(rExpired.violations.map((v) => v.code)).toContain('APPROVAL_EXPIRED');

    // Explicit reapproval superseding expired entry restores authorized advisory state.
    const reapproved = buildMultiRoleApproval({
      id: 'ap-reapprove',
      actorId: 'bob',
      role: 'engineering_reviewer',
      binding: EVIDENCE,
      at: '2026-12-20T11:30:00.000Z',
      supersedesId: 'ap-exp',
    });
    const rReapproved = evaluateMultiRoleGovernance(PROPOSAL, [expired, reapproved, carol], POLICY, EVIDENCE, NOW);
    expect(rReapproved.authorized).toBe(true);
    expect(rReapproved.status).toBe('AUTHORIZED_ADVISORY');
    expect(rReapproved.classified.find((c) => c.entry.id === 'ap-exp')?.state).toBe('superseded');

    // Explicit revocation withdraws approval.
    const revoked = buildMultiRoleApproval({
      id: 'ap-revoke',
      actorId: 'carol',
      role: 'release_manager',
      decision: 'revoked',
      binding: EVIDENCE,
      at: '2026-12-20T11:45:00.000Z',
    });
    const rRevoked = evaluateMultiRoleGovernance(PROPOSAL, [expired, reapproved, carol, revoked], POLICY, EVIDENCE, NOW);
    expect(rRevoked.authorized).toBe(false);
    expect(rRevoked.violations.map((v) => v.code)).toContain('APPROVAL_REVOKED');
  });

  it('rejects tenant mismatches, duplicate IDs, future timestamps, and excessive TTLs', () => {
    const mismatch = evaluateMultiRoleGovernance(PROPOSAL, [], POLICY, { ...EVIDENCE, tenantId: 'other-tenant' }, NOW);
    expect(mismatch.authorized).toBe(false);
    expect(mismatch.violations.map((v) => v.code)).toContain('TENANT_MISMATCH');

    const a1 = buildMultiRoleApproval({ id: 'dup', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT });
    const a2 = buildMultiRoleApproval({ id: 'dup', actorId: 'carol', role: 'release_manager', binding: EVIDENCE, at: AT });
    const rDup = evaluateMultiRoleGovernance(PROPOSAL, [a1, a2], POLICY, EVIDENCE, NOW);
    expect(rDup.authorized).toBe(false);
    expect(rDup.violations.map((v) => v.code)).toContain('DUPLICATE_APPROVAL_ID');

    const future = buildMultiRoleApproval({ id: 'ap-fut', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: '2026-12-20T13:00:00.000Z' });
    const rFut = evaluateMultiRoleGovernance(PROPOSAL, [future], POLICY, EVIDENCE, NOW);
    expect(rFut.authorized).toBe(false);
    expect(rFut.violations.map((v) => v.code)).toContain('APPROVAL_IN_FUTURE');

    expect(() => buildMultiRoleApproval({ id: 'ap-ttl', actorId: 'bob', role: 'engineering_reviewer', binding: EVIDENCE, at: AT, ttlMs: 999 * 3_600_000 })).toThrow();
  });

  it('bridges existing ReleaseApproval records while preserving revocations via standingApprovals', () => {
    const bridged = bridgeReleaseApprovals([
      { id: 'r1', approver: 'bob', role: 'security', decision: 'approved', at: AT },
      { id: 'r2', approver: 'bob', role: 'security', decision: 'revoked', at: '2026-12-20T11:30:00.000Z' },
      { id: 'r3', approver: 'carol', role: 'release manager', decision: 'approved', at: AT },
    ], EVIDENCE);
    expect(bridged.map((b) => b.actorId)).toEqual(['carol']);
    expect(bridged[0].role).toBe('release_manager');
    expect(bridged[0].bindingDigest).toBe(computeEvidenceBindingDigest(EVIDENCE));
  });

  it('renders advisory boundary disclosure with blockers and zero role="status" collision', () => {
    render(<MultiRoleGovernanceStatus />);
    const panel = screen.getByTestId('multirole-governance-status');
    expect(panel.textContent).toMatch(/advisory only and never grant server authorization/i);
    expect(panel.querySelector('[role="status"]')).toBeNull();
    for (const blocker of AUTHORIZATION_BLOCKERS) {
      expect(panel.textContent).toContain(blocker);
    }
  });
});
