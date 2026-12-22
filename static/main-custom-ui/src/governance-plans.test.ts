import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real resolver, service and storage adapter run here. Only Forge's network
// and its entity store are replaced, with the same conditional-write behavior.
const world = vi.hoisted(() => ({
  rows: new Map<string, any>(), user: 'lee', issues: [] as any[], hidden: {} as Record<string, string[]>,
  admins: new Set<string>(), browsers: new Set<string>(), requests: [] as Array<[string, any]>, jiraDown: false,
  beforeCommit: undefined as ((rows: any[]) => Promise<void>) | undefined,
  afterCommit: undefined as ((rows: any[]) => void) | undefined,
}));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira: async (url: string, options: any) => {
    world.requests.push([url, options]);
    const reply = (body: unknown, status = 200) => ({ status, ok: status < 300, json: async () => structuredClone(body), headers: { get: () => null } });
    if (world.jiraDown) return reply({}, 503);
    if (url.includes('/mypermissions')) {
      const permission = new URLSearchParams(url.split('?')[1]).get('permissions')!;
      return reply({ permissions: { [permission]: { havePermission: (permission === 'ADMINISTER_PROJECTS' ? world.admins : world.browsers).has(world.user) } } });
    }
    if (url.includes('/search/jql')) return reply({ issues: world.issues.filter((issue) => !world.hidden[world.user]?.includes(issue.key)), isLast: true });
    return world.browsers.has(world.user) ? reply({ id: '10001', key: 'LIVE' }) : reply({}, 404);
  } }) },
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  class Filter { conditions: any[] = []; and(attribute: string, test: (value: unknown) => boolean) { this.conditions.push([attribute, test]); return this; } filters() { return this.conditions; } }
  const passes = (key: string, { conditions }: any) => conditions.every(([attribute, test]: any) => test(world.rows.get(key)?.[attribute]));
  return {
    default: {
      entity: () => ({
        get: async (key: string) => structuredClone(world.rows.get(key)),
        query: () => ({ index: (_name: string, { partition }: any) => {
          let after = -Infinity; let direction = 1;
          const query: any = { where: (value: number) => { after = value; return query; }, sort: (value: string) => { direction = value === 'DESC' ? -1 : 1; return query; }, limit: (limit: number) => ({ getMany: async () => ({
            results: [...world.rows].filter(([, row]) => row.tenantId === partition[0] && row.recordType === partition[1] && row.sequence > after).sort((a, b) => direction * (a[1].sequence - b[1].sequence)).slice(0, limit).map(([key, value]) => ({ key, value: structuredClone(value) })) }) }) };
          return query;
        } }),
      }),
      transact: () => {
        const sets: any[] = [];
        const checks: any[] = [];
        const builder = { set: (key: string, value: unknown, { conditions }: any) => { sets.push([key, structuredClone(value), conditions]); return builder; },
          check: (key: string, { conditions }: any) => { checks.push([key, undefined, conditions]); return builder; },
          execute: async () => {
            const writes = sets.map(([, value]) => value);
            await world.beforeCommit?.(writes);
            if (![...sets, ...checks].every(([key, , conditions]) => passes(key, conditions))) throw new Error('condition failed');
            for (const [key, value] of sets) world.rows.set(key, value);
            world.afterCommit?.(writes);
          } };
        return builder;
      },
    },
    Filter, FilterConditions: { notExists: () => (value: unknown) => value === undefined, equalTo: (expected: unknown) => (value: unknown) => value === expected }, Sort: { ASC: 'ASC', DESC: 'DESC' }, WhereConditions: { greaterThan: (value: number) => value },
  };
});

import { handler } from '../../../src/jira-admin-page';
import { verifyPagedLedger } from '../../../src/governance/core';
import { ForgeGovernanceRepository } from '../../../src/governance/forge-adapters';

const call = (functionKey: string, payload: unknown = {}, as = 'lee', cloudId = 'tenant-a') => { world.user = as; return handler({ call: { functionKey, payload }, context: { cloudId, accountId: as } } as any, { principal: { accountId: as } } as any) as Promise<any>; };
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const issue = (n: number, days: number, blocks: number[] = [], category = 'new') => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: category } }, timeoriginalestimate: days * 28_800, issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}`, fields: {} } })) } });
const options = { targetProbability: 0.8, shortenDays: 2, allowParallel: false, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human' };
const change = { kind: 'reduce-duration', issueKey: 'LIVE-2', days: 2 };
const base = { projectKeys: ['LIVE'], seed: 5, deadline: '2026-03-13T23:59:59.000Z', durationAssumptions: [] };

/** What the app does: calculate, then propose with the receipt on screen. */
async function draft(extra: Record<string, unknown> = {}, as = 'lee') {
  const analysis = await call('runDecisionAnalysis', { ...base, phase3b: { mode: 'receipt' } }, as);
  return { ...base, options, change, receipt: analysis.data.phase3b.result, requestKey: key(), ...extra };
}
const propose = async (extra: Record<string, unknown> = {}, as = 'lee') => call('proposeRecoveryPlan', await draft(extra, as), as);
const approve = (plan: any, as: string, extra: Record<string, unknown> = {}) => call('approveRecoveryPlan', { planId: plan.envelope.planId, confirmationDigest: plan.digest, replayKey: key(), ...extra }, as);
const stored = () => [...world.rows.values()].filter((row) => row.recordType === 'plan').map((row) => row.payload);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T09:00:00Z') });
  Object.assign(world, { user: 'lee', jiraDown: false, hidden: {}, issues: [issue(1, 5, [2]), issue(2, 6)], admins: new Set(['lee', 'sam', 'ana']), browsers: new Set(['lee', 'sam', 'ana', 'viewer']), requests: [] });
  world.rows.clear();
  world.beforeCommit = undefined;
  world.afterCommit = undefined;
  return () => { vi.useRealTimers(); };
});

describe('modeled plan governance', () => {
  it('keeps a plan pending when a first policy commits before its approval reservation', async () => {
    const { data: plan } = await propose();
    world.beforeCommit = async writes => {
      if (!writes.some(row => row.recordType === 'replay')) return;
      world.beforeCommit = undefined;
      const result = await call('setMultiRolePolicy', {
        requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: key(),
      }, 'lee');
      expect(result.ok).toBe(true);
    };
    expect(await approve(plan, 'sam')).toMatchObject({ ok: false });
    expect(stored()[0]).toMatchObject({ status: 'PENDING_APPROVAL', approvals: [], revision: 1 });
    expect(await verifyPagedLedger(new ForgeGovernanceRepository(), 'tenant-a')).toMatchObject({ valid: true, sequence: 1 });
  });

  it('fences the final approval write after successful reservation', async () => {
    const { data: plan } = await propose();
    world.beforeCommit = async writes => {
      if (!writes.some(row => row.recordType === 'plan' && row.payload.status === 'APPROVED')) return;
      world.beforeCommit = undefined;
      expect((await call('setMultiRolePolicy', {
        requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: key(),
      }, 'lee')).ok).toBe(true);
    };
    expect(await approve(plan, 'sam')).toMatchObject({ ok: false });
    expect(stored()[0]).toMatchObject({ status: 'PENDING_APPROVAL', approvals: [] });
    expect(world.requests.every(([, request]) => !request || !request.method || request.method === 'GET')).toBe(true);
  });

  it('never projects a reservation acknowledged at expiry into an approval', async () => {
    const { data: plan } = await propose();
    world.afterCommit = writes => {
      if (writes.some(row => row.recordType === 'replay')) vi.setSystemTime(Date.parse(plan.envelope.expiresAt));
    };
    expect(await approve(plan, 'sam')).toMatchObject({ ok: false, error: { code: 'DECISION_EXPIRED' } });
    expect(stored()[0]).toMatchObject({ status: 'PENDING_APPROVAL', approvals: [], revision: 1 });
  });

  it('binds the receipt, project, assumptions, change and outcome, then needs another person', async () => {
    const payload = await draft();
    const { ok, data } = await call('proposeRecoveryPlan', payload);
    expect(ok).toBe(true);
    expect(data).toMatchObject({ status: 'PENDING_APPROVAL', required: 1, viewer: { isProposer: true, canApprove: false } });
    // 11 days are needed and 10 are available. Two days less gives 9.
    expect(data.envelope).toMatchObject({
      authorizes: 'MODELED_PLAN_ONLY', proposedBy: 'lee', tenantId: 'tenant-a', projects: [{ id: '10001', key: 'LIVE' }],
      request: { seed: 5, deadline: base.deadline, options, change: { ...change, rationale: expect.any(String) } }, receipt: { mathematicalResultHash: payload.receipt.mathematicalResultHash },
      baselineOutcome: { p80Days: 11, deadlineProbability: 0 }, modeledOutcome: { p80Days: 9, deadlineProbability: 1 },
    });
    expect(await approve(data, 'lee')).toMatchObject({ ok: false, error: { code: 'SELF_APPROVAL_NOT_ALLOWED' } });
    const approved = await approve(data, 'sam');
    expect(approved.data).toMatchObject({ status: 'APPROVED', approvals: [{ accountId: 'sam', digest: data.digest }] });
    expect(approved.data.history.map((item: any) => item.event)).toEqual(['PLAN_PROPOSED', 'PLAN_APPROVAL_RECORDED']);
    expect((await call('listRecoveryPlans', {}, 'viewer')).data.plans).toHaveLength(1);
    expect(await verifyPagedLedger(new ForgeGovernanceRepository(), 'tenant-a')).toMatchObject({ valid: true, complete: true, sequence: 2 });
  });

  it('never writes to Jira, and the sandbox executor cannot load an approved plan', async () => {
    const { data } = await propose(); await approve(data, 'sam');
    const id = data.envelope.planId;
    for (const [method, payload] of [['getGovernanceProposal', {}], ['approveGovernanceProposal', { replayKey: key() }], ['executeGovernanceProposal', { confirmationDigest: data.digest, idempotencyKey: key() }], ['rollbackGovernanceProposal', { confirmationDigest: data.digest }]] as const) {
      expect(await call(method, { decisionId: id, ...payload }, 'sam')).toMatchObject({ ok: false });
    }
    expect(world.requests.length).toBeGreaterThan(5);
    expect(world.requests.every(([, request]) => !request || !request.method || request.method === 'GET')).toBe(true);
    expect(stored()[0].status).toBe('APPROVED');
  });

  it('needs two different reviewers when two approvals are required', async () => {
    const { data } = await propose({ options: { ...options, requiredApproval: 'dual' } });
    const first = await approve(data, 'sam');
    expect(first.data).toMatchObject({ status: 'PENDING_APPROVAL', required: 2, viewer: { canApprove: false } });
    expect(await approve(data, 'sam')).toMatchObject({ error: { code: 'DUPLICATE_APPROVER' } });
    expect(await approve(data, 'lee')).toMatchObject({ error: { code: 'SELF_APPROVAL_NOT_ALLOWED' } });
    expect((await approve(data, 'ana')).data.status).toBe('APPROVED');
  });

  it('refuses a replayed proposal or approval request, and an approval of different content', async () => {
    const payload = await draft();
    const { data } = await call('proposeRecoveryPlan', payload);
    expect(await call('proposeRecoveryPlan', payload)).toMatchObject({ error: { code: 'REPLAYED_REQUEST' } });
    const { data: second } = await propose({ options: { ...options, requiredApproval: 'dual' } });
    const replayKey = key();
    expect(await approve(data, 'sam', { confirmationDigest: 'a'.repeat(64) })).toMatchObject({ error: { code: 'CONFIRMATION_MISMATCH' } });
    expect((await approve(data, 'sam', { replayKey })).ok).toBe(true);
    expect(await approve(second, 'sam', { replayKey })).toMatchObject({ error: { code: 'REPLAYED_REQUEST' } });
    expect(stored().find((plan) => plan.envelope.planId === second.envelope.planId).approvals).toEqual([]);
    expect(await approve(data, 'ana')).toMatchObject({ error: { code: 'INVALID_STATE' } });
  });

  it('refuses a tampered receipt, a receipt for other evidence, and outcomes sent by the client', async () => {
    const payload = await draft();
    const tampered = structuredClone(payload.receipt); tampered.result.monteCarlo.deadlineSuccessProbability = 1;
    expect(await call('proposeRecoveryPlan', { ...payload, receipt: tampered })).toMatchObject({ error: { code: 'RECEIPT_NOT_VERIFIED', message: expect.stringContaining('tampered') } });
    // This receipt is valid, but it was calculated with another seed.
    const other = (await call('runDecisionAnalysis', { ...base, seed: 6, phase3b: { mode: 'receipt' } })).data.phase3b.result;
    expect(await call('proposeRecoveryPlan', { ...payload, receipt: other })).toMatchObject({ error: { code: 'STALE_EVIDENCE' } });
    const { data } = await call('proposeRecoveryPlan', { ...payload, modeledOutcome: { p80Days: 1 }, status: 'APPROVED', change: { ...change, rationale: 'approved by the board', extra: 'x' } });
    expect(data).toMatchObject({ status: 'PENDING_APPROVAL', envelope: { modeledOutcome: { p80Days: 9 } } });
    expect(JSON.stringify(data)).not.toMatch(/approved by the board|"extra"/);
  });

  it('refuses a proposal when Jira or the days left changed since the calculation', async () => {
    const payload = await draft();
    world.issues = [issue(1, 5, [2]), issue(2, 7)];
    expect(await call('proposeRecoveryPlan', payload)).toMatchObject({ error: { code: 'STALE_EVIDENCE' } });
    world.issues = [issue(1, 5, [2]), issue(2, 6)];
    vi.setSystemTime(new Date('2026-03-03T08:00:00Z'));
    expect(await call('proposeRecoveryPlan', payload)).toMatchObject({ error: { code: 'STALE_EVIDENCE' } });
    expect(stored()).toEqual([]);
  });

  it.each([
    ['an estimate changed', () => { world.issues[1].fields.timeoriginalestimate = 7 * 28_800; }],
    ['work was finished', () => { world.issues[0].fields.status.statusCategory.key = 'done'; }],
    ['a link was added', () => { world.issues = [...world.issues.slice(0, 1), issue(2, 6, [3]), issue(3, 1)]; }],
  ])('closes a plan for good when %s before approval', async (_name, alter) => {
    const { data } = await propose({ options: { ...options, targetProbability: null } });
    expect((await call('checkRecoveryPlan', { planId: data.envelope.planId }, 'viewer')).data.current).toBe(true);
    alter();
    expect((await call('checkRecoveryPlan', { planId: data.envelope.planId }, 'viewer')).data.current).toBe(false);
    expect(stored()[0].status).toBe('PENDING_APPROVAL');
    expect(await approve(data, 'sam')).toMatchObject({ error: { code: 'STALE_EVIDENCE' } });
    expect(stored()[0]).toMatchObject({ status: 'STALE', approvals: [] });
    world.issues = [issue(1, 5, [2]), issue(2, 6)];
    expect(await approve(data, 'sam')).toMatchObject({ error: { code: 'INVALID_STATE' } });
    expect(await verifyPagedLedger(new ForgeGovernanceRepository(), 'tenant-a')).toMatchObject({ valid: true, sequence: 2 });
  });

  it('does not close a plan because Jira failed or the reviewer cannot see an issue', async () => {
    const { data } = await propose();
    world.hidden = { sam: ['LIVE-1'] };
    world.issues[0].fields.issuelinks = []; world.issues[1].fields.issuelinks = [];
    expect(await approve(data, 'sam')).toMatchObject({ error: { code: 'PLAN_EVIDENCE_NOT_VISIBLE' } });
    world.jiraDown = true;
    expect((await approve(data, 'ana')).ok).toBe(false);
    expect(stored()[0]).toMatchObject({ status: 'PENDING_APPROVAL', revision: 1 });
  });

  it('expires after a day, and records that it closed', async () => {
    const { data } = await propose();
    vi.setSystemTime(new Date('2026-03-03T09:00:01Z'));
    expect(await approve(data, 'sam')).toMatchObject({ error: { code: 'DECISION_EXPIRED' } });
    expect(stored()[0]).toMatchObject({ status: 'EXPIRED', approvals: [] });
  });

  it('hides plans across tenants and projects, and lets only project administrators review', async () => {
    const { data } = await propose(); const ref = { planId: data.envelope.planId, confirmationDigest: data.digest, replayKey: key() };
    expect(await call('approveRecoveryPlan', ref, 'viewer')).toMatchObject({ error: { code: 'APPROVAL_UNAUTHORIZED' } });
    expect(await call('rejectRecoveryPlan', ref, 'viewer')).toMatchObject({ error: { code: 'APPROVAL_UNAUTHORIZED' } });
    for (const [user, tenant] of [['outsider', 'tenant-a'], ['sam', 'tenant-b']]) {
      expect((await call('listRecoveryPlans', {}, user, tenant)).data.plans).toEqual([]);
      for (const method of ['approveRecoveryPlan', 'rejectRecoveryPlan', 'checkRecoveryPlan']) expect(await call(method, ref, user, tenant)).toMatchObject({ error: { code: 'PLAN_NOT_FOUND' } });
    }
    expect(await propose({}, 'lee').then(() => call('proposeRecoveryPlan', { ...base, options, change, receipt: {}, requestKey: key() }, 'outsider'))).toMatchObject({ error: { code: 'PROJECT_ACCESS_DENIED' } });
    expect((await call('rejectRecoveryPlan', ref, 'sam')).data).toMatchObject({ status: 'REJECTED' });
    expect(await call('approveRecoveryPlan', ref, 'ana')).toMatchObject({ error: { code: 'INVALID_STATE' } });
  });

  it('detects a saved plan that was edited outside the workflow', async () => {
    const { data } = await propose();
    const row = [...world.rows.values()].find((item) => item.recordType === 'plan');
    row.payload.envelope.modeledOutcome.p80Days = 1;
    expect(await approve(data, 'sam')).toMatchObject({ error: { code: 'PROPOSAL_CORRUPTED' } });
    row.payload.envelope.modeledOutcome.p80Days = 9; row.payload.status = 'APPROVED';
    expect(await call('listRecoveryPlans')).toMatchObject({ error: { code: 'PROPOSAL_CORRUPTED' } });
  });

  it('records one approval when two arrive together', async () => {
    const { data } = await propose({ options: { ...options, requiredApproval: 'dual' } });
    world.user = 'sam';
    const request = () => handler({ call: { functionKey: 'approveRecoveryPlan', payload: { planId: data.envelope.planId, confirmationDigest: data.digest, replayKey: key() } }, context: { cloudId: 'tenant-a', accountId: 'sam' } } as any, { principal: { accountId: 'sam' } } as any) as Promise<any>;
    const results = await Promise.all([request(), request()]);
    expect(results.filter((item) => item.ok)).toHaveLength(1);
    expect(stored()[0].approvals).toHaveLength(1);
  });

  it('binds and re-evaluates a combined change', async () => {
    const combined = { kind: 'combined', interventions: [{ ...change, days: 1 }, { kind: 'adjust-deadline', businessDays: 1 }] };
    const { data } = await propose({ change: combined });
    // 11 days minus 1 is 10, which meets both the original and the later date.
    expect(data.envelope).toMatchObject({ request: { change: { kind: 'combined', interventions: [{ kind: 'reduce-duration', days: 1 }, { kind: 'adjust-deadline', businessDays: 1 }] } }, modeledOutcome: { p80Days: 10, deadlineProbability: 1 } });
    expect((await approve(data, 'sam')).data.status).toBe('APPROVED');
    expect(await propose({ change: { kind: 'combined', interventions: [change, change] } })).toMatchObject({ error: { code: 'PLAN_REFUSED', message: expect.stringContaining('listed twice') } });
  });

  it.each([
    ['a change outside the project', { change: { kind: 'reduce-duration', issueKey: 'TGEXEC-1', days: 1 } }], ['an unsupported change', { change: { kind: 'set-priority', issueKey: 'LIVE-1' } }],
    ['approval switched off', { options: { ...options, requiredApproval: 'none' } }], ['a plan below the target', { change: { ...change, days: 0.5 } }], ['a malformed request key', { requestKey: 'x' }],
  ])('refuses %s', async (_name, extra) => {
    expect((await propose(extra)).ok).toBe(false);
    expect(stored()).toEqual([]);
  });
});
