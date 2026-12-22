import { afterEach, describe, expect, it, vi } from 'vitest';
// The release evidence panel now holds the Confluence read control, which uses the Forge bridge.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: {}, router: {}, requestJira: vi.fn() }));
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  buildAtlassianJiraEvidenceSnapshot,
  CONFLUENCE_PREREQUISITES,
  DISABLED_CONFLUENCE_ADAPTER,
  evaluateRunsOnAtlassianEligibility,
} from './atlassian-native-adapter';
import {
  evaluateServerGovernanceBridge,
  GOVERNANCE_APPROVAL_REQUIRED_CHANGES,
  type ServerGovernanceCapabilities,
} from './server-governance-bridge';
import { EnterpriseIntegrationStatus } from './EnterpriseIntegrationStatus';
import type { DecisionAnalysisResponseV1 } from '../types';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';

afterEach(() => cleanup());

const TENANT = 'one-atlas-iytd';
const NOW = '2026-12-20T11:00:00.000Z';
const CAPTURED = '2026-12-20T10:30:00.000Z';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);

function makeAnalysis(overrides: Partial<DecisionAnalysisResponseV1> = {}): DecisionAnalysisResponseV1 {
  return {
    state: 'complete',
    capturedAt: CAPTURED,
    inputHash: HASH_A,
    retrieval: { state: 'complete' },
    evidence: {
      issues: [{ key: 'TGEXEC-1' }, { key: 'TGEXEC-2' }, { key: 'TGEXEC-3' }, { key: 'TGEXEC-4' }],
      dependencies: [{ predecessor: 'TGEXEC-1', successor: 'TGEXEC-2', relation: 'blocks' }],
    },
    ...overrides,
  } as unknown as DecisionAnalysisResponseV1;
}

const RECEIPT = {
  mathematicalResultHash: HASH_B,
  graphSnapshotSha256: HASH_C,
} as unknown as MathReceiptV1;

const CAPS_OK: ServerGovernanceCapabilities = {
  writeScopeActive: true,
  liveExecutionEnabled: true,
  rollbackEnabled: true,
  authorizationExpiresAt: '2026-12-20T12:00:00.000Z',
  blockers: [],
};

describe('Atlassian-native enterprise connectivity & Runs on Atlassian eligibility', () => {
  it('builds a bounded, zero-copy live Jira snapshot without cloning issue arrays', () => {
    const snap = buildAtlassianJiraEvidenceSnapshot({
      analysis: makeAnalysis(),
      receipt: RECEIPT,
      tenantId: TENANT,
      projectKeys: ['TGEXEC'],
      isScenario: false,
      nowIso: NOW,
    });
    expect(snap.source).toBe('ATLASSIAN_JIRA_NATIVE_READ_ONLY');
    expect(snap.isLiveAtlassian).toBe(true);
    expect(snap.fresh).toBe(true);
    expect(snap.issueCount).toBe(4);
    expect(snap.edgeCount).toBe(1);
    expect(snap.inputHash).toBe(HASH_A);
    expect(snap.receiptHash).toBe(HASH_B);
    expect(snap.graphSnapshotSha256).toBe(HASH_C);
    expect('issues' in snap).toBe(false);
    expect('dependencies' in snap).toBe(false);
  });

  it('never labels synthetic scenarios, stale snapshots, future skew, or missing tenant as live', () => {
    const synthetic = buildAtlassianJiraEvidenceSnapshot({
      analysis: makeAnalysis(), receipt: RECEIPT, tenantId: TENANT, projectKeys: ['SCEN'], isScenario: true, nowIso: NOW,
    });
    expect(synthetic.source).toBe('SYNTHETIC_SCENARIO');
    expect(synthetic.isLiveAtlassian).toBe(false);
    expect(synthetic.reasons[0]).toMatch(/Never present simulated results as live/i);

    const stale = buildAtlassianJiraEvidenceSnapshot({
      analysis: makeAnalysis({ capturedAt: '2026-12-01T00:00:00.000Z' }),
      receipt: RECEIPT, tenantId: TENANT, projectKeys: ['TGEXEC'], isScenario: false, nowIso: NOW, maxAgeHours: 24,
    });
    expect(stale.isLiveAtlassian).toBe(false);
    expect(stale.fresh).toBe(false);

    const future = buildAtlassianJiraEvidenceSnapshot({
      analysis: makeAnalysis({ capturedAt: '2026-12-20T12:00:00.000Z' }),
      receipt: RECEIPT, tenantId: TENANT, projectKeys: ['TGEXEC'], isScenario: false, nowIso: NOW,
    });
    expect(future.isLiveAtlassian).toBe(false);
    expect(future.fresh).toBe(false);

    const noTenant = buildAtlassianJiraEvidenceSnapshot({
      analysis: makeAnalysis(), receipt: RECEIPT, tenantId: '', projectKeys: ['TGEXEC'], isScenario: false, nowIso: NOW,
    });
    expect(noTenant.isLiveAtlassian).toBe(false);
  });

  it('keeps Confluence disabled (fail-closed, 0 calls) and flags GitHub egress as disqualifying Runs on Atlassian', async () => {
    const conf = await DISABLED_CONFLUENCE_ADAPTER.fetchPageEvidence();
    expect(conf.ok).toBe(false);
    expect(conf.code).toBe('CONFLUENCE_SCOPE_NOT_AUTHORIZED');
    expect(conf.requestCount).toBe(0);
    expect(CONFLUENCE_PREREQUISITES.length).toBeGreaterThanOrEqual(4);

    const matrix = evaluateRunsOnAtlassianEligibility();
    const jira = matrix.find((r) => r.connector === 'jira_native_rest')!;
    const github = matrix.find((r) => r.connector === 'github_external_rest')!;
    expect(jira.runsOnAtlassianEligible).toBe(true);
    expect(jira.activeToday).toBe(true);
    expect(jira.egressRequired).toBe(false);
    expect(github.runsOnAtlassianEligible).toBe(false);
    expect(github.activeToday).toBe(false);
    expect(github.egressRequired).toBe(true);
  });

  it('enforces server-side governance invariants and never promotes client advisory roles', () => {
    const liveEvidence = buildAtlassianJiraEvidenceSnapshot({
      analysis: makeAnalysis(), receipt: RECEIPT, tenantId: TENANT, projectKeys: ['TGEXEC'], isScenario: false, nowIso: NOW,
    });
    const ok = evaluateServerGovernanceBridge({
      expectedTenant: TENANT,
      environment: 'DEVELOPMENT',
      capabilities: CAPS_OK,
      auditChainVerified: true,
      evidence: liveEvidence,
      nowIso: NOW,
    });
    expect(ok.status).toBe('SERVER_VERIFIED_READ_ONLY');
    expect(ok.serverAuthorizationVerified).toBe(true);
    expect(ok.writeAuthorizedNow).toBe(false);
    expect(ok.approvalRequiredChanges.length).toBe(GOVERNANCE_APPROVAL_REQUIRED_CHANGES.length);

    // Non-DEVELOPMENT refused even if capabilities & advisory say authorized.
    const advisoryYes = { authorized: true, status: 'AUTHORIZED_ADVISORY' } as any;
    const prod = evaluateServerGovernanceBridge({
      expectedTenant: TENANT, environment: 'PRODUCTION', capabilities: CAPS_OK,
      auditChainVerified: true, evidence: liveEvidence, advisoryMultiRole: advisoryYes, nowIso: NOW,
    });
    expect(prod.serverAuthorizationVerified).toBe(false);
    expect(prod.status).toBe('BLOCKED_ENVIRONMENT');
    expect(prod.advisoryMultiRoleSatisfied).toBe(true);

    // Synthetic evidence refused even in DEVELOPMENT.
    const synthEvidence = buildAtlassianJiraEvidenceSnapshot({
      analysis: makeAnalysis(), receipt: RECEIPT, tenantId: TENANT, projectKeys: ['SCEN'], isScenario: true, nowIso: NOW,
    });
    const synthBlocked = evaluateServerGovernanceBridge({
      expectedTenant: TENANT, environment: 'DEVELOPMENT', capabilities: CAPS_OK,
      auditChainVerified: true, evidence: synthEvidence, advisoryMultiRole: advisoryYes, nowIso: NOW,
    });
    expect(synthBlocked.serverAuthorizationVerified).toBe(false);
    expect(synthBlocked.status).toBe('BLOCKED_EVIDENCE');

    // Expired authorization, unverified audit chain, and tenant mismatch refused.
    const expired = evaluateServerGovernanceBridge({
      expectedTenant: TENANT, environment: 'DEVELOPMENT',
      capabilities: { ...CAPS_OK, authorizationExpiresAt: '2026-12-20T10:00:00.000Z' },
      auditChainVerified: true, evidence: liveEvidence, nowIso: NOW,
    });
    expect(expired.serverAuthorizationVerified).toBe(false);
    expect(expired.status).toBe('BLOCKED_AUTHORIZATION');

    const noAudit = evaluateServerGovernanceBridge({
      expectedTenant: TENANT, environment: 'DEVELOPMENT', capabilities: CAPS_OK,
      auditChainVerified: false, evidence: liveEvidence, nowIso: NOW,
    });
    expect(noAudit.serverAuthorizationVerified).toBe(false);

    const wrongTenant = evaluateServerGovernanceBridge({
      expectedTenant: 'other-tenant', environment: 'DEVELOPMENT', capabilities: CAPS_OK,
      auditChainVerified: true, evidence: liveEvidence, nowIso: NOW,
    });
    expect(wrongTenant.serverAuthorizationVerified).toBe(false);
    expect(wrongTenant.status).toBe('BLOCKED_EVIDENCE');
  });

  it('displays Runs on Atlassian matrix and Confluence prerequisites lazily with zero role="status" collision', () => {
    render(<EnterpriseIntegrationStatus />);
    const panel = screen.getByTestId('enterprise-integration-status') as HTMLDetailsElement;
    expect(screen.queryByTestId('runs-on-atlassian-matrix')).toBeNull();
    fireEvent.click(panel.querySelector('summary')!);
    const matrix = screen.getByTestId('runs-on-atlassian-matrix');
    expect(matrix.textContent).toMatch(/Atlassian Jira REST/);
    expect(matrix.textContent).toMatch(/Not eligible \(external egress\)/);
    expect(panel.querySelector('[role="status"]')).toBeNull();
  });
});
