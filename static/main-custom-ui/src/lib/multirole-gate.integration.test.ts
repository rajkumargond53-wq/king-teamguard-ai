import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

// Route-level authorization bypass regression tests. The real resolver, the real governance and plan
// services and the real Forge storage adapters run against a stateful in-memory stand-in for Forge KVS.
const { requestJira, store, environment, admins, projectAdminDenied } = vi.hoisted(() => ({
  requestJira: vi.fn(),
  store: new Map<string, any>(),
  environment: { type: 'DEVELOPMENT' as string | null },
  admins: new Set<string>(),
  projectAdminDenied: { value: false },
}));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  getAppContext: () => ({ environmentType: environment.type }),
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  class Filter {
    private readonly items: Array<[string, any]> = [];
    and(field: string, condition: any) { this.items.push([field, condition]); return this; }
    filters() { return this.items; }
  }
  const matches = (key: string, cond: any) => {
    if (!cond) return true;
    const cur = store.get(key);
    const entries: Array<[string, any]> = typeof cond.filters === 'function' ? cond.filters() : Object.entries(cond);
    return entries.every(([field, rule]) => {
      if (rule?.op === 'notExists') return !cur || cur[field] === undefined;
      if (rule?.op === 'equalTo') return Boolean(cur) && cur[field] === rule.value;
      throw new Error(`Unsupported CAS condition for ${key}.${field}: ${JSON.stringify(rule)}`);
    });
  };
  const query = () => {
    let partition: [string, string] = ['', '']; let after = -1; let order = 1; let max = 100;
    const q: any = {
      index: (_name: string, options: { partition: [string, string] }) => { partition = options.partition; return q; },
      where: (condition: { gt: number }) => { after = condition.gt; return q; },
      sort: (direction: string) => { order = direction === 'DESC' ? -1 : 1; return q; },
      limit: (value: number) => { max = value; return q; },
      getMany: async () => {
        const rows = [...store.entries()].filter(([, v]) => v.tenantId === partition[0] && v.recordType === partition[1] && (v.sequence ?? 0) > after)
          .sort((a, b) => order * ((a[1].sequence ?? 0) - (b[1].sequence ?? 0))).map(([key, value]) => ({ key, value: structuredClone(value) }));
        return { results: rows.slice(0, max), nextCursor: rows.length > max ? 'more' : undefined };
      },
    };
    return q;
  };
  const transact = () => {
    const ops: Array<{ key: string; value: any; conditions: any; readOnly?: boolean }> = [];
    const t: any = {
      set: (key: string, value: any, opts?: { conditions?: any }) => { ops.push({ key, value: structuredClone(value), conditions: opts?.conditions }); return t; },
      delete: () => t,
      check: (key: string, opts: { conditions: any }) => { ops.push({ key, value: undefined, conditions: opts.conditions, readOnly: true }); return t; },
      execute: async () => {
        // Atomic condition evaluation: reject the entire batch if any CAS check fails.
        for (const op of ops) {
          if (!matches(op.key, op.conditions)) throw new Error(`CAS condition failed for ${op.key}`);
        }
        for (const op of ops) if (!op.readOnly) store.set(op.key, op.value);
      },
    };
    return t;
  };
  return {
    default: { entity: () => ({ get: async (key: string) => (store.has(key) ? structuredClone(store.get(key)) : undefined), query }), transact },
    Filter, FilterConditions: { notExists: () => ({ op: 'notExists' }), equalTo: (value: unknown) => ({ op: 'equalTo', value }) }, Sort: { ASC: 'ASC', DESC: 'DESC' }, WhereConditions: { greaterThan: (value: number) => ({ gt: value }) },
  };
});

import { handler } from '../../../../src/jira-admin-page';
import { canonicalDigest } from '../../../../src/governance/core';
import { PLAN_POLICY_VERSION } from '../../../../src/governance/plan-approvals';
import { PLAN_AUTHORIZATION } from '../../../../src/governance/plan-rules';

const TENANT = 'tenant-a';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const invoke = (functionKey: string, payload: unknown, accountId: string, cloudId = TENANT) => handler({ call: { functionKey, payload }, context: { cloudId, accountId } }, { principal: { accountId } }) as Promise<any>;
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

const PLAN = '11111111-2222-3333-4444-555555555555';
const DECISION = 'decision-route-1';
function seedPlan(proposedBy = 'proposer') {
  const envelope = { schemaVersion: PLAN_POLICY_VERSION, authorizes: PLAN_AUTHORIZATION, planId: PLAN, tenantId: TENANT, proposedBy, createdAt: '2026-12-20T10:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', projects: [{ key: 'CLSD', id: '10001' }], request: {}, receipt: {}, issueKeys: [], evidenceFingerprint: 'e'.repeat(64), baselineOutcome: {}, modeledOutcome: {}, policyOutcome: 'REQUIRE_APPROVAL', scopeRetention: 1, costImpact: null, remaining: null, assumptions: [] };
  const record = { envelope, digest: canonicalDigest(envelope), revision: 1, sequence: 1, status: 'PENDING_APPROVAL', approvals: [], history: [] };
  store.set(`plan:${sha(TENANT)}:${sha(PLAN)}`, { tenantId: TENANT, recordType: 'plan', revision: 1, sequence: 1, payload: record });
  return record;
}
function seedDecision(proposedByAccountId = 'proposer') {
  const envelope = { schemaVersion: 'phase4b-decision-1.1.0', decisionId: DECISION, proposalVersion: 1, tenantId: TENANT, proposedByAccountId, actionKind: 'decision-plan', projectKeys: ['TGEXEC'], projectIds: ['918273'], issueKeys: ['TGEXEC-1'], issueIds: ['7001'], snapshotId: 's', snapshotHash: 'a'.repeat(64), policyVersion: 'p1', policyHash: 'a'.repeat(64), algorithmVersion: 'alg', mathematicalEvidence: { engineVersion: 'e1', inputHash: 'b'.repeat(64), graphDigest: 'c'.repeat(64), state: 'complete', forecastProduced: true, warnings: [] }, utilityAssumptions: { kind: 'explicit', units: 'test', description: 'fixture' }, policyOutcome: 'REQUIRE_APPROVAL', approvalMode: 'single', expiresAt: '2099-01-01T00:00:00Z', changes: [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'labels', before: ['before'], after: ['after'] }], advisoryReferences: [] }; // shape from governance-adapters.test.ts
  const record = { envelope, decisionDigest: canonicalDigest(envelope), revision: 1, status: 'APPROVED', approvals: [], rejectedBy: null, execution: null, actualAfter: null, rollbackDigest: null, rollbackStatus: null, updatedAt: '2026-12-20T10:00:00.000Z' };
  store.set(`decision:${sha(TENANT)}:${sha(DECISION)}`, { tenantId: TENANT, recordType: 'decision', revision: 1, payload: record });
  // The existing sandbox allowlist: proposals are visible only inside the configured TGEXEC project.
  store.set(`sandbox:${sha(TENANT)}`, { tenantId: TENANT, recordType: 'sandbox', revision: 1, payload: { tenantId: TENANT, projectKey: 'TGEXEC', projectId: '918273', revision: 1, configuredBy: 'admin' } });
  return record;
}
const execute = async (accountId: string) => { const r = await invoke('executeGovernanceProposal', { decisionId: DECISION, confirmationDigest: 'a'.repeat(64), idempotencyKey: 'b'.repeat(64) }, accountId); return r; };
const approvePlan = (accountId: string) => invoke('approveRecoveryPlan', { planId: PLAN, confirmationDigest: 'a'.repeat(64), replayKey: 'c'.repeat(64) }, accountId);
async function grantRole(targetAccountId: string, roles: string[], expectedRevision: number | null = null) {
  const prevImpl = requestJira.getMockImplementation();
  requestJira.mockImplementation(async (path: string, options?: { method?: string; body?: string }) => {
    if (path === '/rest/api/3/permissions/check') return { status: 200, ok: true, json: async () => ({ globalPermissions: ['ADMINISTER'] }) };
    return prevImpl ? prevImpl(path, options) : { status: 404, ok: false, json: async () => ({}) };
  });
  try {
    const proposed = await invoke('proposeMultiRoleAssignment', { targetAccountId, roles, expectedRevision, idempotencyKey: key() }, 'admin');
    expect(proposed).toMatchObject({ ok: true });
    const confirmed = await invoke('confirmMultiRoleAssignment', { targetAccountId, confirmationDigest: proposed.data.confirmationDigest, expectedTransitionRevision: proposed.data.revision, confirm: true, idempotencyKey: key() }, 'admin-peer');
    expect(confirmed).toMatchObject({ ok: true });
    return confirmed;
  } finally {
    if (prevImpl) requestJira.mockImplementation(prevImpl);
  }
}
async function configurePolicy(roles = ['engineering_reviewer', 'release_manager']) {
  admins.add('admin'); admins.add('admin-peer');
  const policyResult = await invoke('setMultiRolePolicy', { requiredRoles: roles, minDistinctApprovers: roles.length, expectedRevision: null, idempotencyKey: key() }, 'admin');
  expect(policyResult).toMatchObject({ ok: true });
  await grantRole('bob', ['engineering_reviewer'], null);
  await grantRole('carol', ['release_manager'], null);
  admins.delete('admin'); admins.delete('admin-peer');
}
const writesOf = (prefix: string) => [...store.keys()].filter((k) => k.startsWith(prefix)).length;

describe('route-level multi-role authorization (bypass regressions)', () => {
  beforeEach(() => {
    store.clear(); admins.clear(); environment.type = 'DEVELOPMENT'; projectAdminDenied.value = false;
    requestJira.mockReset().mockImplementation(async (path: string) => {
      if (path.startsWith('/rest/api/3/mypermissions')) {
        const asked = new URLSearchParams(path.split('?')[1]).get('permissions') ?? '';
        const granted = asked === 'ADMINISTER' ? admins.size > 0 : asked === 'ADMINISTER_PROJECTS' ? !projectAdminDenied.value : true;
        return { status: 200, ok: true, json: async () => ({ permissions: { [asked]: { havePermission: granted } } }) };
      }
      if (path === '/rest/api/3/project/918273') return { status: 200, ok: true, json: async () => ({ id: '918273', key: 'TGEXEC' }) };
      if (path.startsWith('/rest/api/3/issue/TGEXEC-1')) return { status: 200, ok: true, json: async () => ({ key: 'TGEXEC-1', id: '7001', fields: { project: { id: '918273', key: 'TGEXEC' }, labels: [], updated: '2026-12-20T09:00:00.000Z' } }) };
      return { status: 404, ok: false, json: async () => ({}) };
    });
  });

  describe('policy lifecycle through the real Forge resolver and conditional repository', () => {
    const admin = 'admin';
    const second = 'admin-peer';
    const third = 'admin-third';
    const policyInput = { requiredRoles: ['engineering_reviewer', 'security_reviewer'], minDistinctApprovers: 2, maxApprovalTtlMs: 3_600_000, conflictGroups: [['engineering_reviewer', 'security_reviewer']] };
    const propose = (action: string, policy: any, actor = admin, extra: Record<string, unknown> = {}) => invoke('proposeMultiRolePolicyTransition', {
      action, expectedRevision: policy.revision, expectedPolicyDigest: policy.policyDigest, idempotencyKey: key(), ...extra,
    }, actor);
    const confirm = (draft: any, actor = second, extra: Record<string, unknown> = {}, tenantId = TENANT) => invoke('confirmMultiRolePolicyTransition', {
      confirm: true, expectedTransitionRevision: draft.revision, confirmationDigest: draft.confirmationDigest, idempotencyKey: key(), ...extra,
    }, actor, tenantId);
    const configure = async () => {
      const fallback = requestJira.getMockImplementation()!;
      requestJira.mockImplementation(async (path: string, options?: { method?: string; body?: string }) => {
        if (path === '/rest/api/3/permissions/check') {
          const body = JSON.parse(options?.body ?? '{}');
          expect(options?.method).toBe('POST');
          expect(body).toMatchObject({ globalPermissions: ['ADMINISTER'], projectPermissions: [] });
          return { ok: true, status: 200, json: async () => ({ globalPermissions: admins.has(body.accountId) ? ['ADMINISTER'] : [] }) };
        }
        return fallback(path, options);
      });
      for (const account of [admin, second, third]) admins.add(account);
      const result = await invoke('setMultiRolePolicy', { ...policyInput, expectedRevision: null, idempotencyKey: key() }, admin);
      expect(result).toMatchObject({ ok: true, data: { revision: 1 } });
      return result.data;
    };

    it('refuses unilateral removal of a role, lower quorum, longer TTL, or removal of a conflict pair', async () => {
      const policy = await configure();
      for (const weakening of [{ requiredRoles: ['engineering_reviewer'] }, { minDistinctApprovers: 1 }, { maxApprovalTtlMs: 7_200_000 }, { conflictGroups: [] }]) {
        expect(await invoke('setMultiRolePolicy', { ...policyInput, ...weakening, expectedRevision: 1, idempotencyKey: key() }, admin))
          .toMatchObject({ ok: false, error: { code: 'POLICY_TRANSITION_REQUIRES_CONFIRMATION' } });
      }
      expect((await invoke('getMultiRolePolicy', {}, admin)).data).toEqual(policy);
    });

    it('allows one administrator to strengthen a policy and invalidates an older replacement draft', async () => {
      const policy = await configure();
      const request = await propose('replace', policy, admin, { rules: { ...policyInput, minDistinctApprovers: 1 } });
      expect(request.ok).toBe(true);
      expect(await invoke('setMultiRolePolicy', { ...policyInput, minDistinctApprovers: 3, expectedRevision: 1, idempotencyKey: key() }, admin))
        .toMatchObject({ ok: true, data: { revision: 2, minDistinctApprovers: 3 } });
      expect(await confirm(request.data)).toMatchObject({ ok: false, error: { code: 'CONCURRENT_MODIFICATION' } });
    });

    it('fails closed outside Development, with a revoked administrator, in another tenant, or without the exact confirmation', async () => {
      const policy = await configure();
      environment.type = 'STAGING';
      expect(await propose('disable', policy)).toMatchObject({ ok: false, error: { code: 'POLICY_LIFECYCLE_DISABLED_IN_ENVIRONMENT' } });
      environment.type = 'DEVELOPMENT';
      const request = await propose('disable', policy);
      expect(request.ok).toBe(true);
      const draft = request.data;
      const before = store.size;
      expect(await confirm(draft, admin, { accountId: second })).toMatchObject({ ok: false, error: { code: 'INDEPENDENT_ADMIN_REQUIRED' } });
      expect(await confirm(draft, second, { confirm: false })).toMatchObject({ ok: false, error: { code: 'INVALID_POLICY_CONFIRMATION' } });
      expect(await confirm(draft, second, { confirmationDigest: 'a'.repeat(64) })).toMatchObject({ ok: false, error: { code: 'INVALID_POLICY_CONFIRMATION' } });
      expect(await confirm(draft, second, {}, 'other-tenant')).toMatchObject({ ok: false, error: { code: 'INVALID_POLICY_CONFIRMATION' } });
      admins.delete(admin);
      expect(await confirm(draft)).toMatchObject({ ok: false, error: { code: 'INDEPENDENT_ADMIN_REQUIRED' } });
      admins.clear();
      expect(await confirm(draft)).toMatchObject({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED' } });
      expect(store.size).toBe(before);
    });

    it('allows only one concurrent confirmation for disable and reactivation and preserves audit history', async () => {
      const policy = await configure();
      const replayKey = key();
      const requested = await propose('disable', policy, admin, { idempotencyKey: replayKey });
      expect(requested.ok).toBe(true);
      expect(await propose('disable', policy, admin, { idempotencyKey: replayKey })).toMatchObject({ ok: false, error: { code: 'REPLAY_DETECTED' } });
      const confirmationKey = key();
      const otherKey = key();
      const disable = await Promise.all([confirm(requested.data, second, { idempotencyKey: confirmationKey }), confirm(requested.data, third, { idempotencyKey: otherKey })]);
      expect(disable.filter(result => result.ok)).toHaveLength(1);
      const disabled = (await invoke('getMultiRolePolicy', {}, admin)).data;
      expect(disabled).toMatchObject({ ...policyInput, revision: 2, active: false });
      const replay = await confirm(requested.data, disable[0].ok ? second : third, { idempotencyKey: disable[0].ok ? confirmationKey : otherKey });
      expect(replay).toMatchObject({ ok: false, error: { code: 'REPLAY_DETECTED' } });
      expect(await invoke('setMultiRolePolicy', { ...policyInput, expectedRevision: 2, idempotencyKey: key() }, admin))
        .toMatchObject({ ok: false, error: { code: 'POLICY_DISABLED' } });
      const plan = seedPlan();
      expect(await invoke('approveRecoveryPlan', { planId: PLAN, confirmationDigest: plan.digest, replayKey: 'a'.repeat(64) }, second))
        .toMatchObject({ ok: false, error: { code: 'POLICY_DISABLED' } });
      const reactivation = await propose('reactivate', disabled);
      const activate = await Promise.all([confirm(reactivation.data, second), confirm(reactivation.data, third)]);
      expect(activate.filter(result => result.ok)).toHaveLength(1);
      const active = (await invoke('getMultiRolePolicy', {}, admin)).data;
      expect(active).toMatchObject({ ...policyInput, revision: 3, active: true });
      expect(new Set([policy.policyDigest, disabled.policyDigest, active.policyDigest]).size).toBe(3);
      expect((await invoke('verifyMultiRoleAuditLedger', {}, admin)).data).toMatchObject({ valid: true, complete: true, sequence: 5 });
      expect([...store.values()].filter(row => row.recordType === 'role-event').map(row => row.payload.eventType))
        .toEqual(['ROLE_POLICY_UPDATED', 'ROLE_POLICY_TRANSITION_PROPOSED', 'ROLE_POLICY_DISABLED', 'ROLE_POLICY_TRANSITION_PROPOSED', 'ROLE_POLICY_REACTIVATED']);
      expect(requestJira.mock.calls.every(([, options]) => !options?.method || options.method === 'POST')).toBe(true);
    });

    it('rejects confirmation at its expiry and preserves the active policy', async () => {
      const policy = await configure();
      const draft = (await propose('replace', policy, admin, { rules: { ...policyInput, minDistinctApprovers: 1 } })).data;
      vi.useFakeTimers({ toFake: ['Date'], now: draft.request.expiresAt });
      try { expect(await confirm(draft)).toMatchObject({ ok: false, error: { code: 'POLICY_TRANSITION_EXPIRED' } }); }
      finally { vi.useRealTimers(); }
      expect((await invoke('getMultiRolePolicy', {}, admin)).data).toEqual(policy);
    });
  });

  it('without a policy both existing routes behave as before: no multi-role refusal and only the policy key is read', async () => {
    seedPlan(); seedDecision();
    for (const result of [await approvePlan('bob'), await execute('bob')]) expect(result.error?.code ?? '').not.toMatch(/^MULTIROLE|^POLICY_NOT/);
    expect(writesOf(`tenant:${Buffer.from(TENANT).toString('hex')}:role-`)).toBe(0);
  });

  it('with a policy and no stored approvals, plan approval and execution are refused before any write', async () => {
    seedPlan(); seedDecision(); await configurePolicy();
    const before = store.size;
    expect(await approvePlan('bob')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
    expect(await execute('bob')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
    expect(store.size).toBe(before);
  });

  it('extra payload fields cannot forge approvals, identities or proposers on any route', async () => {
    seedPlan(); seedDecision(); await configurePolicy();
    const forged = { approvals: [{ id: 'x', accountId: 'bob', role: 'engineering_reviewer', decision: 'approved', at: '2026-12-20T11:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', bindingDigest: 'a'.repeat(64) }], proposedBy: 'nobody', currentBindingDigest: 'a'.repeat(64), accountId: 'bob', recordedBy: 'bob', bindingDigest: 'f'.repeat(64) };
    // Verify ignores the forged list.
    const verdict = await invoke('verifyMultiRoleApprovalsServer', { subjectType: 'plan', subjectId: PLAN, ...forged }, 'mallory');
    expect(verdict).toMatchObject({ ok: true, data: { serverAuthorizationVerified: false, recorded: [] } });
    // Recording as "bob" from mallory's session records nothing for bob: mallory holds no role.
    expect(await invoke('recordMultiRoleApproval', { subjectType: 'plan', subjectId: PLAN, role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key(), ...forged }, 'mallory')).toMatchObject({ ok: false, error: { code: 'ROLE_NOT_GRANTED' } });
    // The existing routes ignore the same fields.
    expect(await approvePlan('mallory')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
    expect(await invoke('executeGovernanceProposal', { decisionId: DECISION, confirmationDigest: 'a'.repeat(64), idempotencyKey: 'b'.repeat(64), ...forged }, 'mallory')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
  });

  it('the proposer cannot sign off, digests come from the stored record, and stored approvals open the gate', async () => {
    const plan = seedPlan('bob'); await configurePolicy();
    expect(await invoke('recordMultiRoleApproval', { subjectType: 'plan', subjectId: PLAN, role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() }, 'bob')).toMatchObject({ ok: false, error: { code: 'SELF_APPROVAL_NOT_ALLOWED' } });

    seedDecision('proposer');
    const recorded = await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key(), bindingDigest: 'f'.repeat(64) }, 'bob');
    expect(recorded).toMatchObject({ ok: true, data: { accountId: 'bob', recordedBy: 'bob', bindingDigest: canonicalDigest(seedDecision().envelope) } });
    expect(await execute('carol')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
    expect((await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'release_manager', decision: 'approved', idempotencyKey: key() }, 'carol')).ok).toBe(true);
    const verdict = await invoke('verifyMultiRoleApprovalsServer', { subjectType: 'governance', subjectId: DECISION }, 'anyone');
    expect(verdict.data).toMatchObject({ serverAuthorizationVerified: true, status: 'AUTHORIZED', distinctApprovers: ['bob', 'carol'] });
    // The gate opens; whatever the existing execution path then does, it is no longer a multi-role refusal.
    expect((await execute('carol')).error?.code ?? '').not.toMatch(/^MULTIROLE/);
    // A plan approval is a separate subject: governance sign-offs never count for it.
    expect(plan.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(await approvePlan('carol')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
  });

  it('a withdrawn approval or a revoked role closes the gate again', async () => {
    seedDecision(); await configurePolicy();
    for (const [who, role] of [['bob', 'engineering_reviewer'], ['carol', 'release_manager']]) expect((await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role, decision: 'approved', idempotencyKey: key() }, who)).ok).toBe(true);
    expect((await execute('bob')).error?.code ?? '').not.toMatch(/^MULTIROLE/);
    expect((await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'release_manager', decision: 'revoked', idempotencyKey: key() }, 'carol')).ok).toBe(true);
    expect(await execute('bob')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
    expect((await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'release_manager', decision: 'approved', idempotencyKey: key() }, 'carol')).ok).toBe(true);
    admins.add('admin');
    expect((await invoke('revokeMultiRoleAssignment', { targetAccountId: 'carol', expectedRevision: 1, idempotencyKey: key() }, 'admin')).ok).toBe(true);
    admins.delete('admin');
    expect(await execute('bob')).toMatchObject({ ok: false, error: { code: 'MULTIROLE_APPROVAL_REQUIRED' } });
  });

  it('policy and role changes need global ADMINISTER, a policy never crosses tenants, and Production still refuses execution first', async () => {
    seedDecision();
    expect(await invoke('setMultiRolePolicy', { requiredRoles: ['qa_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: key() }, 'project-admin')).toMatchObject({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED' } });
    expect(await invoke('setMultiRoleAssignment', { targetAccountId: 'bob', roles: ['qa_reviewer'], expectedRevision: null, idempotencyKey: key() }, 'project-admin')).toMatchObject({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED' } });
    expect(await invoke('verifyMultiRoleAuditLedger', {}, 'project-admin')).toMatchObject({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED' } });
    await configurePolicy();
    expect((await invoke('getMultiRolePolicy', {}, 'bob', 'tenant-b')).data).toBeNull();
    environment.type = 'PRODUCTION';
    expect(await execute('bob')).toMatchObject({ ok: false, error: { code: 'JIRA_WRITES_DISABLED_IN_ENVIRONMENT' } });
  });

  it('the multi-role audit chain verifies through the route and reports tampering', async () => {
    seedDecision(); await configurePolicy();
    expect((await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() }, 'bob')).ok).toBe(true);
    admins.add('admin');
    const clean = await invoke('verifyMultiRoleAuditLedger', {}, 'admin');
    expect(clean).toMatchObject({ ok: true, data: { chain: 'multi-role', valid: true, complete: true, sequence: 6 } });
    // The decision ledger is not mixed in: its own check still sees an empty chain.
    expect(await invoke('verifyGovernanceAuditLedger', {}, 'admin')).toMatchObject({ ok: true, data: { valid: true, sequence: 0 } });
    const second = [...store.entries()].find(([, v]) => v.recordType === 'role-event' && v.sequence === 2)!;
    second[1].payload.outcome = 'executive_approver';
    const tampered = await invoke('verifyMultiRoleAuditLedger', {}, 'admin');
    expect(tampered.data).toMatchObject({ valid: false, complete: false });
    expect(tampered.data.issue).toMatch(/digest|linkage/i);
  });

  it('finds a valid pending plan directly even when more than 25 newer plans exist', async () => {
    const targetPlan = seedPlan('proposer');
    // Seed 26 newer plans so listPlans(limit=25) would exclude targetPlan.
    for (let i = 0; i < 26; i++) {
      const id = `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`;
      const env = { ...targetPlan.envelope, planId: id };
      const rec = { ...targetPlan, envelope: env, digest: canonicalDigest(env), sequence: i + 2 };
      store.set(`plan:${sha(TENANT)}:${sha(id)}`, { tenantId: TENANT, recordType: 'plan', revision: 1, sequence: i + 2, payload: rec });
    }
    await configurePolicy();
    const approved = await invoke('recordMultiRoleApproval', { subjectType: 'plan', subjectId: PLAN, role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() }, 'bob');
    expect(approved).toMatchObject({ ok: true, data: { accountId: 'bob', bindingDigest: targetPlan.digest, tenantId: TENANT, projectKeys: ['CLSD'], projectIds: ['10001'] } });
  });

  it('refuses execution when confirmationDigest does not match the authorized decision digest even after approvals', async () => {
    const dec = seedDecision('proposer');
    await configurePolicy();
    expect((await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() }, 'bob')).ok).toBe(true);
    expect((await invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'release_manager', decision: 'approved', idempotencyKey: key() }, 'carol')).ok).toBe(true);
    const mismatch = await invoke('executeGovernanceProposal', { decisionId: DECISION, confirmationDigest: 'a'.repeat(64), idempotencyKey: 'b'.repeat(64) }, 'carol');
    expect(mismatch).toMatchObject({ ok: false, error: { code: 'CONFIRMATION_MISMATCH' } });
    expect(mismatch.error.code).not.toBe('INVALID_CONFIRMATION');
    expect(dec.decisionDigest).not.toBe('a'.repeat(64));
  });

  it('does not disclose corrupted plan existence to callers lacking BROWSE_PROJECTS', async () => {
    const plan = seedPlan('proposer');
    // Corrupt envelope digest without changing outer revision/sequence metadata.
    const row = store.get(`plan:${sha(TENANT)}:${sha(PLAN)}`)!;
    row.payload.envelope.scopeRetention = 0.5;
    expect(plan.digest).toMatch(/^[a-f0-9]{64}$/);
    requestJira.mockImplementation(async (path: string) => {
      if (path.startsWith('/rest/api/3/mypermissions')) {
        const asked = new URLSearchParams(path.split('?')[1]).get('permissions') ?? '';
        const granted = asked === 'BROWSE_PROJECTS' ? false : asked === 'ADMINISTER' ? admins.size > 0 : true;
        return { status: 200, ok: true, json: async () => ({ permissions: { [asked]: { havePermission: granted } } }) };
      }
      return { status: 404, ok: false, json: async () => ({}) };
    });
    const res = await invoke('verifyMultiRoleApprovalsServer', { subjectType: 'plan', subjectId: PLAN }, 'outsider');
    expect(res).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('enforces atomic CAS under concurrent policy, assignment, approval, and idempotency races', async () => {
    seedDecision('proposer');
    admins.add('admin');
    const [p1, p2] = await Promise.all([
      invoke('setMultiRolePolicy', { requiredRoles: ['engineering_reviewer', 'release_manager'], minDistinctApprovers: 2, expectedRevision: null, idempotencyKey: key() }, 'admin'),
      invoke('setMultiRolePolicy', { requiredRoles: ['qa_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: key() }, 'admin'),
    ]);
    expect([p1.ok, p2.ok].filter(Boolean)).toHaveLength(1);
    const winningPolicy = p1.ok ? p1.data : p2.data;
    expect(winningPolicy.revision).toBe(1);
    // Ensure a consistent two-role policy for concurrent approval race.
    if (winningPolicy.requiredRoles.length !== 2) {
      expect((await invoke('setMultiRolePolicy', { requiredRoles: ['engineering_reviewer', 'release_manager'], minDistinctApprovers: 2, expectedRevision: 1, idempotencyKey: key() }, 'admin')).ok).toBe(true);
    }
    const [g1, g2] = await Promise.all([
      invoke('proposeMultiRoleAssignment', { targetAccountId: 'bob', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }, 'admin'),
      invoke('proposeMultiRoleAssignment', { targetAccountId: 'bob', roles: ['release_manager'], expectedRevision: null, idempotencyKey: key() }, 'admin'),
    ]);
    expect([g1.ok, g2.ok].filter(Boolean)).toHaveLength(1);
    const winningProposal = g1.ok ? g1.data : g2.data;
    const prevImpl = requestJira.getMockImplementation();
    requestJira.mockImplementation(async (path: string, options?: { method?: string; body?: string }) => {
      if (path === '/rest/api/3/permissions/check') return { status: 200, ok: true, json: async () => ({ globalPermissions: ['ADMINISTER'] }) };
      return prevImpl ? prevImpl(path, options) : { status: 404, ok: false, json: async () => ({}) };
    });
    const confirmedBob = await invoke('confirmMultiRoleAssignment', { targetAccountId: 'bob', confirmationDigest: winningProposal.confirmationDigest, expectedTransitionRevision: winningProposal.revision, confirm: true, idempotencyKey: key() }, 'admin-peer');
    expect(confirmedBob.ok).toBe(true);
    if (prevImpl) requestJira.mockImplementation(prevImpl);
    // Ensure Bob holds engineering_reviewer and Carol holds release_manager.
    if (!confirmedBob.data.roles.includes('engineering_reviewer')) {
      await grantRole('bob', ['engineering_reviewer'], confirmedBob.data.revision);
    }
    await grantRole('carol', ['release_manager'], null);
    admins.delete('admin'); admins.delete('admin-peer');

    // Concurrent approvals on the same subject: exactly one wins CAS, zero partial writes or broken head.
    const [a1, a2] = await Promise.all([
      invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() }, 'bob'),
      invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: 'release_manager', decision: 'approved', idempotencyKey: key() }, 'carol'),
    ]);
    expect([a1.ok, a2.ok].filter(Boolean)).toHaveLength(1);

    // Concurrent replay with the same idempotencyKey: only one succeeds.
    const sharedKey = key();
    const loser = a1.ok ? ['carol', 'release_manager'] : ['bob', 'engineering_reviewer'];
    const [r1, r2] = await Promise.all([
      invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: loser[1], decision: 'approved', idempotencyKey: sharedKey }, loser[0]),
      invoke('recordMultiRoleApproval', { subjectType: 'governance', subjectId: DECISION, role: loser[1], decision: 'approved', idempotencyKey: sharedKey }, loser[0]),
    ]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);

    admins.add('admin');
    const chain = await invoke('verifyMultiRoleAuditLedger', {}, 'admin');
    expect(chain).toMatchObject({ ok: true, data: { valid: true, complete: true } });
  });
});


describe('F2/F3: disposable acceptance issue and project-administrator gate (resolver level)', () => {
  const ACCEPTANCE = 'TGEXEC-5:7005';
  const jiraIds = { five: '7005' };
  const rows = () => JSON.stringify([...store.entries()]);
  const keys = () => [...store.keys()].sort().join('|');
  const issueFields = (id: string, k: string) => ({ key: k, id, fields: { project: { id: '918273', key: 'TGEXEC' }, labels: [], updated: '2026-12-20T09:00:00.000Z', summary: k } });
  function seedFor(issueKey: string, issueId: string) {
    const decision = seedDecision();
    const row = store.get(`decision:${sha(TENANT)}:${sha(DECISION)}`);
    const record = row.payload; const e = record.envelope;
    e.issueKeys = [issueKey]; e.issueIds = [issueId]; e.changes[0].issueKey = issueKey;
    record.decisionDigest = canonicalDigest(e); store.set(`decision:${sha(TENANT)}:${sha(DECISION)}`, { ...row, eventHash: record.decisionDigest, payload: record });
    return record.decisionDigest as string;
  }
  const exec = (digest: string, accountId = 'carol') => invoke('executeGovernanceProposal', { decisionId: DECISION, confirmationDigest: digest, idempotencyKey: 'b'.repeat(64) }, accountId);
  const rollback = (digest: string, accountId = 'carol') => invoke('rollbackGovernanceProposal', { decisionId: DECISION, confirmationDigest: digest }, accountId);
  beforeEach(() => {
    store.clear(); admins.clear(); environment.type = 'DEVELOPMENT'; projectAdminDenied.value = false; jiraIds.five = '7005';
    const base = async (path: string, _options?: unknown) => {
      if (path.startsWith('/rest/api/3/mypermissions')) {
        const asked = new URLSearchParams(path.split('?')[1]).get('permissions') ?? '';
        const granted = asked === 'ADMINISTER' ? admins.size > 0 : asked === 'ADMINISTER_PROJECTS' ? !projectAdminDenied.value : true;
        return { status: 200, ok: true, json: async () => ({ permissions: { [asked]: { havePermission: granted } } }) };
      }
      if (path === '/rest/api/3/project/918273') return { status: 200, ok: true, json: async () => ({ id: '918273', key: 'TGEXEC' }) };
      if (path.startsWith('/rest/api/3/issue/TGEXEC-1')) return { status: 200, ok: true, json: async () => ({ key: 'TGEXEC-1', id: '7001', fields: { project: { id: '918273', key: 'TGEXEC' }, labels: [], updated: '2026-12-20T09:00:00.000Z' } }) };
      return { status: 404, ok: false, json: async () => ({}) };
    };
    requestJira.mockReset().mockImplementation(async (path: string, options?: unknown) => {
      if (/\/rest\/api\/3\/issue\/TGEXEC-\d+\/editmeta/.test(path)) return { status: 200, ok: true, json: async () => ({ fields: { labels: { operations: ['add', 'remove', 'set'] } } }) };
      if (path.startsWith('/rest/api/3/issue/TGEXEC-5')) return { status: 200, ok: true, json: async () => issueFields(jiraIds.five, 'TGEXEC-5') };
      if (path.startsWith('/rest/api/3/issue/TGEXEC-6')) return { status: 200, ok: true, json: async () => issueFields('7006', 'TGEXEC-6') };
      if (path.startsWith('/rest/api/3/search/jql')) return { status: 200, ok: true, json: async () => ({ issues: [issueFields('7005', 'TGEXEC-5'), issueFields('7006', 'TGEXEC-6'), issueFields('7001', 'TGEXEC-1')], isLast: true }) };
      return base(path, options as never);
    });
  });

  for (const route of ['execute', 'rollback'] as const) {
    const call = (digest: string, who?: string) => (route === 'execute' ? exec(digest, who) : rollback(digest, who));
    describe(`${route}GovernanceProposal`, () => {
      beforeEach(() => { vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); });
      afterEach(() => { vi.unstubAllEnvs(); });

      for (const [label, value] of [['unset', ''], ['malformed', 'TGEXEC-5'], ['key only with a trailing colon', 'TGEXEC-5:'], ['protected TGEXEC-1', 'TGEXEC-1:7001'], ['protected TGEXEC-4', 'TGEXEC-4:7004'], ['a KTG key', 'KTG-5:7005']] as const) {
        it(`refuses ${label} acceptance configuration before any intent or write`, async () => {
          vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', value);
          const digest = seedFor('TGEXEC-5', '7005'); const before = rows();
          expect(await call(digest)).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_NOT_CONFIGURED' } });
          expect(rows()).toBe(before);
          expect(requestJira.mock.calls.some(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT')).toBe(false);
        });
      }

      it('refuses a decision for a different issue key', async () => {
        vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
        const digest = seedFor('TGEXEC-6', '7006'); const before = rows();
        expect(await call(digest)).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_MISMATCH' } });
        expect(rows()).toBe(before);
      });

      it('refuses the same key with a different immutable issue ID', async () => {
        vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
        // Jira really reports 7999 for TGEXEC-5 (so the saved decision is internally consistent), but the configured immutable ID is 7005.
        jiraIds.five = '7999';
        const digest = seedFor('TGEXEC-5', '7999'); const before = rows();
        expect(await call(digest)).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_MISMATCH' } });
        expect(rows()).toBe(before);
      });

      it('refuses a protected fixture decision even though its project is allowlisted', async () => {
        vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
        const digest = seedFor('TGEXEC-1', '7001'); const before = rows();
        expect(await call(digest)).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_MISMATCH' } });
        expect(rows()).toBe(before);
      });

      it('requires ADMINISTER_PROJECTS, even for an otherwise authorized caller', async () => {
        vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
        const digest = seedFor('TGEXEC-5', '7005'); projectAdminDenied.value = true; const before = rows();
        expect(await call(digest)).toMatchObject({ ok: false, error: { code: 'PROJECT_ADMIN_REQUIRED' } });
        expect(rows()).toBe(before);
      });

      it('passes the new gates for the exact acceptance issue and then stops at the existing lease check', async () => {
        vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
        const digest = seedFor('TGEXEC-5', '7005'); const before = keys();
        const result = await call(digest);
        // The seeded sandbox has no execution lease, so the existing authorization gate answers; none of the new codes do.
        expect(result.ok).toBe(false);
        expect(['ACCEPTANCE_ISSUE_NOT_CONFIGURED', 'ACCEPTANCE_ISSUE_MISMATCH', 'PROJECT_ADMIN_REQUIRED']).not.toContain(result.error.code);
        expect(result.error.code).toBe('SANDBOX_NOT_AUTHORIZED');
        expect(keys()).toBe(before);
      });
    });
  }

  describe('flag, reconcile and read-only paths', () => {
    afterEach(() => { vi.unstubAllEnvs(); });
    it('P12-N1: direct proposal rejects an out-of-sandbox issue without a decision, intent, or Jira PUT', async () => {
      vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'off');
      const before = rows();
      expect(await invoke('proposeGovernanceAnnotation', { issueKey: 'KTG-5' }, 'carol')).toMatchObject({
        ok: false, error: { code: 'PROJECT_NOT_ALLOWLISTED' },
      });
      vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
      requestJira.mockResolvedValueOnce({ status: 200, ok: true, json: async () => issueFields('8005', 'KTG-5') });
      expect(await invoke('proposeGovernanceAnnotation', { issueKey: 'KTG-5' }, 'carol')).toMatchObject({
        ok: false, error: { code: 'ACCEPTANCE_ISSUE_MISMATCH' },
      });
      expect(rows()).toBe(before);
      expect(requestJira.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
    });

    it('P12-N3: rejects a wrong confirmation at the server authorization gate before intent', async () => {
      vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
      const digest = seedFor('TGEXEC-5', '7005'); const before = rows();
      const wrong = digest[0] === 'a' ? 'b'.repeat(64) : 'a'.repeat(64);
      expect(await exec(wrong)).toMatchObject({ ok: false, error: { code: 'CONFIRMATION_MISMATCH' } });
      expect(rows()).toBe(before);
      expect(requestJira.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
    });

    it('P12-N6: refuses reconciliation of an executed terminal proposal before Jira reads or storage writes', async () => {
      seedFor('TGEXEC-5', '7005');
      const decision = store.get(`decision:${sha(TENANT)}:${sha(DECISION)}`).payload;
      decision.status = 'EXECUTED';
      decision.execution = { operationId: 'f'.repeat(64), startedAt: '2026-12-20T08:00:00Z' };
      const before = rows();
      expect(await invoke('reconcileGovernanceProposal', { decisionId: DECISION }, 'carol')).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
      expect(rows()).toBe(before);
      expect(requestJira).not.toHaveBeenCalled();
    });

    it('P15: restricted ownership read returns only state and isolates tenants sharing an issue ID', async () => {
      seedFor('TGEXEC-5', '7005');
      const k = `dispatch-owner:${sha(TENANT)}:${sha('7005')}`;
      store.set(k, { tenantId: TENANT, recordType: 'dispatch-owner', revision: 1, eventHash: 'f'.repeat(64), payload: { issueId: '7005' } });
      expect(await invoke('getGovernanceDispatchOwnership', { issueId: '7005' }, 'carol')).toMatchObject({ ok: false, error: { code: 'SANDBOX_ADMIN_REQUIRED' } });
      admins.add('admin');
      expect(await invoke('getGovernanceDispatchOwnership', { issueId: 'TGEXEC-5' }, 'admin')).toMatchObject({ ok: false, error: { code: 'INVALID_ISSUE_ID' } });
      const fallback = requestJira.getMockImplementation()!;
      requestJira.mockImplementation(async (path: string, options?: unknown) => path.startsWith('/rest/api/3/issue/7005?')
        ? { ok: true, status: 200, json: async () => issueFields('7005', 'TGEXEC-5') } : fallback(path, options));
      store.set(`sandbox:${sha('other-tenant')}`, { tenantId: 'other-tenant', recordType: 'sandbox',
        payload: { tenantId: 'other-tenant', projectKey: 'TGEXEC', projectId: '918273' } });
      const before = rows();
      expect(await invoke('getGovernanceDispatchOwnership', { issueId: '7005', tenantId: 'other-tenant' }, 'admin')).toEqual({ ok: true, data: { state: 'owned' } });
      expect(await invoke('getGovernanceDispatchOwnership', { issueId: '7005', tenantId: TENANT }, 'admin', 'other-tenant')).toEqual({ ok: true, data: { state: 'unowned' } });
      expect(rows()).toBe(before);
      store.get(k).tenantId = 'other-tenant';
      expect(await invoke('getGovernanceDispatchOwnership', { issueId: '7005' }, 'admin')).toMatchObject({ ok: false, error: { code: 'DISPATCH_OWNERSHIP_UNVERIFIED' } });
      expect(requestJira.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
    });

    it('reconcile is not gated by the new checks (recovery access preserved)', async () => {
      vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', '');
      seedFor('TGEXEC-6', '7006'); projectAdminDenied.value = true;
      const result = await invoke('reconcileGovernanceProposal', { decisionId: DECISION }, 'carol');
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    });
    it('proposals stay readable for a protected-fixture decision while the restriction is set', async () => {
      vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
      seedFor('TGEXEC-1', '7001');
      expect(await invoke('getGovernanceProposal', { decisionId: DECISION }, 'carol')).toMatchObject({ ok: true, data: { status: 'APPROVED' } });
    });
    it('propose is refused for an unset restriction, another key, or a different immutable ID when dispatch is on', async () => {
      seedDecision(); vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on');
      vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', '');
      expect(await invoke('proposeGovernanceAnnotation', { issueKey: 'TGEXEC-5' }, 'carol')).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_NOT_CONFIGURED' } });
      vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
      expect(await invoke('proposeGovernanceAnnotation', { issueKey: 'TGEXEC-1' }, 'carol')).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_MISMATCH' } });
      vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', 'TGEXEC-5:7006');
      expect(await invoke('proposeGovernanceAnnotation', { issueKey: 'TGEXEC-5' }, 'carol')).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_MISMATCH' } });
    });
    it('sandbox authorization needs a valid acceptance issue before a lease can be created', async () => {
      vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', 'TGEXEC-2:7002');
      expect(await invoke('authorizeGovernanceSandboxExecution', { diagnosticId: 'diagnostic-1' }, 'admin')).toMatchObject({ ok: false, error: { code: 'ACCEPTANCE_ISSUE_NOT_CONFIGURED' } });
    });
    it('capabilities report the missing restriction and never enable execution without it', async () => {
      seedDecision(); vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', '');
      const status = await invoke('getGovernanceCapabilities', {}, 'carol');
      expect(status).toMatchObject({ ok: true, data: { liveExecutionEnabled: false, rollbackEnabled: false } });
      expect(status.data.blockers.join(' ')).toMatch(/TEAMGUARD_ACCEPTANCE_ISSUE/);
    });
    it('issue discovery stays read-only and marks only the acceptance issue eligible while dispatch is on', async () => {
      seedDecision(); admins.add('admin');
      const open = await invoke('listGovernanceSandboxIssues', {}, 'admin');
      expect(open.data.issues.map((i: any) => [i.key, i.eligible])).toEqual([['TGEXEC-5', true], ['TGEXEC-6', true], ['TGEXEC-1', true]]);
      vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', ACCEPTANCE);
      const scoped = await invoke('listGovernanceSandboxIssues', {}, 'admin');
      expect(scoped.data.issues.map((i: any) => [i.key, i.eligible, i.outOfAcceptanceScope])).toEqual([['TGEXEC-5', true, false], ['TGEXEC-6', false, true], ['TGEXEC-1', false, true]]);
      vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', '');
      expect((await invoke('listGovernanceSandboxIssues', {}, 'admin')).data.issues.every((i: any) => i.eligible === false)).toBe(true);
    });
  });
});
