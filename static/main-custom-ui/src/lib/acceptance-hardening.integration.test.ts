import { afterEach, describe, expect, it, vi } from 'vitest';

// F2/F5-step-1 end-to-end: the REAL Development adapter and Allowlisted adapter, the real service and the real Forge storage
// adapter run against an in-memory conditional store and a small Jira simulator. Nothing here reaches Jira or Forge.
const { requestJira, jira } = vi.hoisted(() => ({
  requestJira: vi.fn(),
  jira: { id: '7005', key: 'TGEXEC-5', labels: ['seed'] as string[], puts: [] as string[], onRecheck: undefined as (() => void) | undefined, failRecheck: false, rechecks: 0, beforePut: undefined as (() => void) | undefined, putFailure: 0, labelOwner: undefined as string | undefined,
    expectedOwner: undefined as string | undefined, reservedOperation: undefined as (() => string | undefined) | undefined },
}));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  getAppContext: () => ({ environmentType: 'DEVELOPMENT' }),
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));

import { authorizeSandboxExecution, configureSandbox, createForgeGovernanceService, ForgeGovernanceRepository, proposeGovernanceAnnotation, revokeSandboxExecution } from '../../../../src/governance/forge-adapters';
import { ForgeStorageDiagnosticService } from '../../../../src/governance/storage-diagnostics';
import { ForgeMultiRoleRepository, ServerMultiRoleGovernanceService } from '../../../../src/governance/multi-role-server';
import { DevelopmentOnlyJiraExecutionAdapter, PROTECTED_FIXTURE_KEYS, acceptanceIssueScope, assertAcceptanceIssue, requireAcceptanceIssueScope } from '../../../../src/jira-write-environment';
import type { DecisionRecord, GovernanceActor } from '../../../../src/governance/contracts';

type Row = { tenantId: string; recordType: string; revision?: number; sequence?: number; eventHash?: string; payload: Record<string, unknown> };
type Condition = { property: string; condition: string; values: unknown[] };
function matches(row: Row | undefined, conditions: Condition[] = []): boolean {
  return conditions.every(({ property, condition, values }) => {
    const actual = row?.[property as keyof Row]; const expected = values[0];
    if (condition === 'NOT_EXISTS') return actual === undefined;
    if (condition === 'EXISTS') return actual !== undefined;
    if (condition === 'EQUAL_TO') return actual === expected;
    if (condition === 'GREATER_THAN') return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    return false;
  });
}
class FakeStorage {
  rows = new Map<string, Row>();
  failNext = false;
  ignoreConditions = false;
  beforeCommit?: (writes: Row[], checks: string[]) => Promise<void>;
  afterCommit?: (writes: Row[]) => void;
  entity() {
    return {
      get: async (key: string) => structuredClone(this.rows.get(key)),
      query: () => {
        let partition: unknown[] = []; let after = -1; let limit = 100;
        return { index: (_name: string, options?: { partition?: unknown[] }) => { partition = options?.partition ?? []; return { where: (condition: { values: unknown[] }) => { after = Number(condition.values[0]); return { sort: (_sort: string) => ({ limit: (n: number) => { limit = n; return { getMany: async () => {
          const selected = [...this.rows.entries()].filter(([, row]) => row.recordType === partition[1] && row.tenantId === partition[0] && Number(row.sequence) > after).sort((a, b) => Number(a[1].sequence) - Number(b[1].sequence));
          const results = selected.slice(0, limit).map(([key, value]) => ({ key, value: structuredClone(value) }));
          return { results, nextCursor: selected.length > results.length ? `cursor:${results.at(-1)?.value.sequence}` : undefined };
        } }; } }) }; } }; } };
      },
    };
  }
  transact() {
    const sets: Array<{ key: string; value: Row; conditions: Condition[] }> = [];
    const deletes: Array<{ key: string; conditions: Condition[] }> = [];
    const checks: Array<{ key: string; conditions: Condition[] }> = [];
    const builder = {
      set: (key: string, value: Row, options: { conditions?: { filters(): Condition[] } }) => { sets.push({ key, value: structuredClone(value), conditions: options.conditions?.filters() ?? [] }); return builder; },
      delete: (key: string, options: { conditions?: { filters(): Condition[] } }) => { deletes.push({ key, conditions: options.conditions?.filters() ?? [] }); return builder; },
      check: (key: string, options: { conditions: { filters(): Condition[] } }) => { checks.push({ key, conditions: options.conditions.filters() }); return builder; },
      execute: async () => {
        await this.beforeCommit?.(sets.map(item => item.value), checks.map(item => item.key));
        if (this.failNext) { this.failNext = false; throw new Error('storage unavailable'); }
        const operations = [...sets, ...deletes, ...checks];
        if (new Set(operations.map(item => item.key)).size !== operations.length
          || (!this.ignoreConditions && operations.some(item => !matches(this.rows.get(item.key), item.conditions)))) throw new Error('conditional transaction conflict');
        for (const set of sets) this.rows.set(set.key, set.value);
        for (const item of deletes) this.rows.delete(item.key);
        this.afterCommit?.(sets.map(item => item.value));
      },
    };
    return builder;
  }
}

const actor: GovernanceActor = { tenantId: 'tenant-x', accountId: 'admin-a' };
const diagnosticBinding = { tenantId: actor.tenantId, accountId: actor.accountId, environmentId: 'development', installationId: 'install-x', installContext: 'install-context-x' };
async function completeDiagnostic(store: FakeStorage) {
  const service = new ForgeStorageDiagnosticService(store as never);
  const started = await service.begin(actor, diagnosticBinding);
  await service.complete(actor, diagnosticBinding, started.diagnosticId);
  return { service, id: started.diagnosticId };
}
const policyPeer = { ...actor, accountId: 'lifecycle-admin-peer' };
const roleService = (store: FakeStorage) => new ServerMultiRoleGovernanceService(new ForgeMultiRoleRepository(store as never), {
  hasGlobalAdminPermission: async caller => [actor.accountId, policyPeer.accountId].includes(caller.accountId),
  canManagePolicyLifecycle: () => true,
  isOtherCurrentGlobalAdmin: async (_caller, account) => account === actor.accountId,
});
function subjectFacts(record: DecisionRecord) {
  const e = record.envelope;
  return { subject: `governance:${e.decisionId}`, bindingDigest: record.decisionDigest, revision: record.revision, proposedBy: e.proposedByAccountId,
    tenantId: e.tenantId, projectKeys: e.projectKeys, projectIds: e.projectIds, subjectExpiresAt: e.expiresAt };
}
const prepareAuthorization = (store: FakeStorage, record: DecisionRecord, caller = actor) =>
  roleService(store).prepareAuthorization(caller, async () => subjectFacts(record), record.decisionDigest);

const LABEL = 'teamguard-deferral-candidate';
const ok = (body: unknown, status = 200) => ({ status, ok: status < 400, json: async () => body });
requestJira.mockImplementation(async (path: string, options?: { method?: string; body?: string }) => {
  const p = String(path);
  if (p.startsWith('/rest/api/3/mypermissions')) {
    const asked = new URLSearchParams(p.split('?')[1]).get('permissions') ?? '';
    return ok({ permissions: { [asked]: { havePermission: true } } });
  }
  if (p === '/rest/api/3/project/TGEXEC' || p === '/rest/api/3/project/918273') return ok({ id: '918273', key: 'TGEXEC' });
  if (/\/editmeta$/.test(p)) return ok({ fields: { labels: { operations: ['add', 'remove', 'set'] } } });
  if (options?.method === 'PUT') {
    jira.beforePut?.();
    const change = JSON.parse(options.body ?? '{}').update?.labels?.[0] ?? {};
    jira.puts.push(JSON.stringify(change));
    if (jira.putFailure) return ok({}, jira.putFailure);
    if (change.add && !jira.labels.includes(change.add)) {
      jira.labels.push(change.add);
      jira.labelOwner = jira.reservedOperation?.();
    }
    if (change.remove) {
      if (!jira.expectedOwner || jira.labelOwner !== jira.expectedOwner) return ok({}, 409);
      jira.labels = jira.labels.filter((item) => item !== change.remove);
      jira.labelOwner = undefined;
    }
    return { status: 204, ok: true, json: async () => ({}) };
  }
  if (p.startsWith(`/rest/api/3/issue/${jira.id}?fields=labels%2Cproject`)) {
    jira.rechecks += 1; jira.onRecheck?.();
    if (jira.failRecheck) return ok({}, 503);
    return ok({ id: jira.id, key: jira.key, fields: { project: { id: '918273', key: 'TGEXEC' }, labels: jira.labels } });
  }
  if (p.startsWith('/rest/api/3/issue/')) return ok({ id: jira.id, key: jira.key, fields: { project: { id: '918273', key: 'TGEXEC' }, labels: [...jira.labels], priority: { id: '2' }, duedate: null, updated: '2026-02-01T00:00:00.000Z' } });
  return ok({}, 404);
});

const rows = (store: FakeStorage, type: string) => [...store.rows.values()].filter((row) => row.recordType === type);
const slotStates = (store: FakeStorage) => rows(store, 'dispatch').map((row) => (row.payload as { state: string }).state);

async function fixture(withConditionalRemoval = false, dual = false) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-13T00:00:00.000Z') });
  vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', 'TGEXEC-5:7005');
  jira.id = '7005'; jira.key = 'TGEXEC-5'; jira.labels = ['seed']; jira.puts = []; jira.onRecheck = undefined; jira.beforePut = undefined; jira.failRecheck = false; jira.rechecks = 0;
  const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never);
  jira.putFailure = 0; jira.labelOwner = undefined; jira.expectedOwner = undefined;
  jira.reservedOperation = () => rows(store, 'dispatch-owner')[0]?.eventHash;
  const dev: DevelopmentOnlyJiraExecutionAdapter & Pick<import('../../../../src/governance/contracts').JiraExecutionAdapter, 'removeOwnedLabelAsUser'> = new DevelopmentOnlyJiraExecutionAdapter();
  if (withConditionalRemoval) {
    // Only the simulated platform offers a conditional removal. The real Jira adapter exposes no such capability.
    dev.removeOwnedLabelAsUser = async (caller, issueId, label, operationId, reserve) => {
      jira.expectedOwner = operationId;
      try { await dev.removeLabelAsUser(caller, issueId, label, reserve); }
      finally { jira.expectedOwner = undefined; }
    };
  }
  const service = createForgeGovernanceService(repo, dev);
  await configureSandbox(actor, repo, dev);
  const diagnostic = await completeDiagnostic(store);
  await authorizeSandboxExecution(actor, repo, dev, diagnostic.service, diagnosticBinding, diagnostic.id);
  const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-5', repo, dev, dual);
  const id = proposal.envelope.decisionId;
  const approved = await service.approve(dual ? policyPeer : actor, id, 'acceptance-approval-key-1');
  const proof = await prepareAuthorization(store, approved);
  const execute = (key = 'f'.repeat(64)) => service.execute(actor, id, approved.decisionDigest, key, proof);
  return { store, repo, dev, service, id, approved, execute };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('F2: the acceptance issue configuration', () => {
  it.each([undefined, '', 'TGEXEC-5', 'TGEXEC-5:', ':7005', 'tgexec-5:7005', 'TGEXEC-05:7005', 'TGEXEC-5:07005', 'TGEXEC-5:7005 ', ' TGEXEC-5:7005',
    'TGEXEC-5:7005:1', 'TGEXEC-5:70a5', 'KTG-5:7005', 'TGEXEC-0:7005', 'TGEXEC-5:0'])('rejects %j', (raw) => {
    expect(acceptanceIssueScope(raw)).toBeNull();
    expect(() => requireAcceptanceIssueScope(raw)).toThrowError(expect.objectContaining({ code: 'ACCEPTANCE_ISSUE_NOT_CONFIGURED' }));
  });
  it.each(PROTECTED_FIXTURE_KEYS)('never accepts the protected fixture %s', (key) => {
    expect(acceptanceIssueScope(`${key}:7001`)).toBeNull();
  });
  it('accepts a new TGEXEC key with a numeric immutable ID', () => {
    expect(acceptanceIssueScope('TGEXEC-5:7005')).toEqual({ key: 'TGEXEC-5', id: '7005' });
    expect(acceptanceIssueScope('TGEXEC-12:99')).toEqual({ key: 'TGEXEC-12', id: '99' });
  });
  it('requires an exact key and ID match, and exactly one issue', () => {
    const scope = { key: 'TGEXEC-5', id: '7005' };
    expect(() => assertAcceptanceIssue(scope, ['TGEXEC-5'], ['7005'])).not.toThrow();
    for (const [keys, ids] of [[['TGEXEC-6'], ['7005']], [['TGEXEC-5'], ['7006']], [['TGEXEC-5', 'TGEXEC-6'], ['7005', '7006']], [[], []], [['TGEXEC-1'], ['7001']]] as const) {
      expect(() => assertAcceptanceIssue(scope, keys, ids)).toThrowError(expect.objectContaining({ code: 'ACCEPTANCE_ISSUE_MISMATCH' }));
    }
  });

  it('the adapter refuses any other issue, before the reservation callback and before any Jira call', async () => {
    const dev = new DevelopmentOnlyJiraExecutionAdapter(); vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on');
    for (const [scope, target] of [['TGEXEC-5:7005', '7006'], ['TGEXEC-5:7005', 'TGEXEC-1'], ['TGEXEC-5:7005', '7001'], ['TGEXEC-6:7006', '7005']] as const) {
      vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', scope); requestJira.mockClear();
      const reserve = vi.fn(async () => Date.now() + 1000);
      for (const call of [() => dev.addLabelAsUser(actor, target, LABEL, reserve), () => dev.removeLabelAsUser(actor, target, LABEL, reserve), () => dev.updateFieldsAsUser(actor, target, { priority: '1' }, reserve)]) {
        await expect(call()).rejects.toMatchObject({ code: 'ACCEPTANCE_ISSUE_MISMATCH', dispatchOutcome: 'not-sent' });
      }
      expect(reserve).not.toHaveBeenCalled(); expect(requestJira).not.toHaveBeenCalled();
    }
  });
  it('the adapter refuses every write when the configuration is unset, protected or malformed', async () => {
    const dev = new DevelopmentOnlyJiraExecutionAdapter(); vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on');
    for (const raw of ['', 'TGEXEC-1:7001', 'nonsense']) {
      vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', raw); requestJira.mockClear();
      await expect(dev.addLabelAsUser(actor, '7001', LABEL, async () => Date.now() + 1000)).rejects.toMatchObject({ code: 'ACCEPTANCE_ISSUE_NOT_CONFIGURED' });
      expect(requestJira).not.toHaveBeenCalled();
    }
  });
  it('defense in depth: a decision for another issue stops at the adapter with no reservation, no dispatch row and no Jira write', async () => {
    const f = await fixture();
    vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', 'TGEXEC-6:7006'); // changed after the proposal was saved
    const result = await f.execute();
    expect(result.status).toBe('FAILED');
    expect(jira.puts).toEqual([]); expect(rows(f.store, 'dispatch')).toHaveLength(0); expect(rows(f.store, 'dispatch-owner')).toHaveLength(0);
  });
});

describe('F5 step 1: the issue is read again immediately before the Jira write', () => {
  it('positive: sends exactly one add and one remove, records acknowledgments and leaves the other labels alone', async () => {
    const f = await fixture(true);
    const executed = await f.execute();
    expect(executed.status).toBe('EXECUTED');
    expect(jira.puts).toEqual([JSON.stringify({ add: LABEL })]); expect(jira.labels).toEqual(['seed', LABEL]);
    expect(jira.rechecks).toBe(1); expect(slotStates(f.store)).toEqual(['acknowledged']); expect(rows(f.store, 'dispatch-owner')).toHaveLength(0);
    jira.labels = [...jira.labels, 'human-added'];
    const rolled = await f.service.rollback(actor, f.id, f.approved.decisionDigest);
    expect(rolled).toMatchObject({ status: 'ROLLED_BACK', rollbackStatus: 'verified' });
    expect(jira.puts).toHaveLength(2); expect(jira.labels).toEqual(['seed', 'human-added']);
  });

  it('execute: a label that appears after the reservation is refused as not-sent, with no resend and no ownership claim', async () => {
    const f = await fixture();
    jira.onRecheck = () => { jira.labels = [...jira.labels, LABEL]; };
    const result = await f.execute();
    expect(jira.puts).toEqual([]); expect(slotStates(f.store)).toEqual(['not-sent']);
    expect(result.status).toBe('CONFLICT'); expect(result.execution?.completedIssueKeys).toEqual([]);
    expect(rows(f.store, 'dispatch-owner')).toHaveLength(0);
    // The record is terminal and the human's label is not attributed to the application: rollback is unavailable.
    await expect(f.service.rollback(actor, f.id, f.approved.decisionDigest)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(f.execute('e'.repeat(64))).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
    expect(jira.puts).toEqual([]);
  });

  it('execute: an unreadable pre-write read is not-sent and ends FAILED, never resent', async () => {
    const f = await fixture();
    jira.failRecheck = true;
    const result = await f.execute();
    expect(result.status).toBe('FAILED'); expect(jira.puts).toEqual([]); expect(slotStates(f.store)).toEqual(['not-sent']);
    expect(rows(f.store, 'dispatch-owner')).toHaveLength(0); expect(jira.rechecks).toBe(1);
  });

  it('rollback: a label already removed after the reservation aborts without a write and stays retryable', async () => {
    const f = await fixture(true);
    await f.execute();
    jira.onRecheck = () => { jira.labels = jira.labels.filter((item) => item !== LABEL); }; // somebody removed it first
    const aborted = await f.service.rollback(actor, f.id, f.approved.decisionDigest);
    expect(jira.puts).toHaveLength(1); // only the original add
    expect(aborted.rollbackStatus).toBeNull(); expect(aborted.status).toBe('EXECUTED'); expect(aborted.execution?.rollbackAttempt).toBe(1);
    expect(slotStates(f.store)).toEqual(['acknowledged', 'not-sent']); expect(rows(f.store, 'dispatch-owner')).toHaveLength(0);
    // The retry sees that the application's label is no longer there and records a conflict instead of writing.
    jira.onRecheck = undefined;
    await expect(f.service.rollback(actor, f.id, f.approved.decisionDigest)).rejects.toMatchObject({ code: 'ROLLBACK_CONFLICT' });
    expect(jira.puts).toHaveLength(1);
  });

  it('rollback: an unreadable pre-write read is not-sent and a later retry removes the label exactly once', async () => {
    const f = await fixture(true);
    await f.execute();
    jira.failRecheck = true; jira.onRecheck = undefined;
    const aborted = await f.service.rollback(actor, f.id, f.approved.decisionDigest);
    expect(aborted.rollbackStatus).toBeNull(); expect(jira.puts).toHaveLength(1);
    jira.failRecheck = false;
    const rolled = await f.service.rollback(actor, f.id, f.approved.decisionDigest);
    expect(rolled).toMatchObject({ status: 'ROLLED_BACK', rollbackStatus: 'verified' });
    expect(jira.puts).toEqual([JSON.stringify({ add: LABEL }), JSON.stringify({ remove: LABEL })]);
  });

  it('F5: a concurrent human add after the re-read remains untouched by automatic rollback', async () => {
    const f = await fixture();
    jira.beforePut = () => { jira.labels.push(LABEL); };
    const result = await f.execute();
    expect(result.status).toBe('EXECUTED'); expect(jira.puts).toHaveLength(1); expect(slotStates(f.store)).toEqual(['acknowledged']);
    expect(jira.labelOwner).toBeUndefined();
    await expect(f.service.rollback(actor, f.id, f.approved.decisionDigest)).rejects.toMatchObject({ code: 'MANUAL_RECONCILIATION_REQUIRED' });
    expect(jira.puts).toHaveLength(1);
    expect(jira.labels).toEqual(['seed', LABEL]);
    expect((await f.service.get(actor, f.id)).rollbackStatus).toBeNull();
    expect(rows(f.store, 'dispatch-owner')).toHaveLength(0);
  });

  it('F5: a simulated conditional removal refuses a label replaced by a human at the mutation boundary', async () => {
    const f = await fixture(true);
    const original = await f.execute();
    expect(jira.labelOwner).toBe(original.execution?.operationId);
    jira.beforePut = () => { jira.labelOwner = undefined; }; // human removed then re-added the same label
    const result = await f.service.rollback(actor, f.id, f.approved.decisionDigest);
    expect(result.rollbackStatus).toBe('pending');
    expect(slotStates(f.store)).toEqual(['acknowledged', 'ambiguous']);
    expect(jira.labels).toEqual(['seed', LABEL]);
    expect(rows(f.store, 'dispatch-owner')).toHaveLength(1);
  });
});

describe('Security closure through the Forge repository and Jira adapter', () => {
  it('P12-N4: both the same and a fresh execution key are refused after a terminal execution', async () => {
    const f = await fixture();
    expect((await f.execute()).status).toBe('EXECUTED');
    for (const key of ['f'.repeat(64), 'd'.repeat(64)]) {
      await expect(f.execute(key)).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
    }
    expect(jira.puts).toHaveLength(1);
    expect(slotStates(f.store)).toEqual(['acknowledged']);
  });

  it.each([400, 403, 422, 429, 503])('F4: HTTP %i keeps dispatch owned after unchanged Jira read-back', async (status) => {
    const f = await fixture();
    jira.putFailure = status;
    expect((await f.execute()).status).toBe('EXECUTING');
    expect(jira.labels).toEqual(['seed']);
    expect(slotStates(f.store)).toEqual(['ambiguous']);
    expect(rows(f.store, 'dispatch-owner')).toHaveLength(1);
    vi.setSystemTime(Date.now() + 31_000);
    await expect(f.service.reconcile(actor, f.id)).rejects.toMatchObject({ code: 'DISPATCH_OUTCOME_UNKNOWN' });
    await expect(f.execute()).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
    expect(jira.puts).toHaveLength(1);
    expect(rows(f.store, 'dispatch-owner')).toHaveLength(1);
  });

  async function renew(f: Awaited<ReturnType<typeof fixture>>) {
    await revokeSandboxExecution(actor, f.repo, f.dev);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    const diagnostic = await completeDiagnostic(f.store);
    return authorizeSandboxExecution(actor, f.repo, f.dev, diagnostic.service, diagnosticBinding, diagnostic.id);
  }

  it('requires a new approval after lease replacement and preserves the prior decision and audit', async () => {
    const f = await fixture();
    const current = await renew(f);
    expect(f.approved.approvals[0].sandboxLeaseRevision).toBeLessThan(current.revision);
    await expect(f.execute()).rejects.toMatchObject({ code: 'APPROVAL_LEASE_STALE' });
    expect(await f.service.get(actor, f.id)).toEqual(f.approved);
    expect(rows(f.store, 'dispatch')).toHaveLength(0);
    expect(jira.puts).toEqual([]);
    const proposal = await proposeGovernanceAnnotation(actor, jira.key, f.repo, f.dev);
    const approved = await f.service.approve(actor, proposal.envelope.decisionId, 'new-lease-approval-key');
    expect(approved.approvals[0].sandboxLeaseRevision).toBe(current.revision);
    const result = await f.service.execute(actor, proposal.envelope.decisionId, approved.decisionDigest, 'f'.repeat(64), await prepareAuthorization(f.store, approved));
    expect(result.status).toBe('EXECUTED');
    expect(jira.puts).toHaveLength(1);
  });

  it('cannot combine two approvals from different sandbox generations', async () => {
    const f = await fixture(false, true);
    expect(f.approved.status).toBe('PENDING_APPROVAL');
    await renew(f);
    await expect(f.service.approve({ ...actor, accountId: 'independent-reviewer' }, f.id, 'different-reviewer-key')).rejects.toMatchObject({ code: 'APPROVAL_LEASE_STALE' });
    expect(await f.service.get(actor, f.id)).toEqual(f.approved);
    expect(jira.puts).toEqual([]);
  });

  it('keeps historic unbound approvals readable without accepting them for dispatch', async () => {
    const f = await fixture();
    const row = rows(f.store, 'decision')[0];
    delete (row.payload as unknown as DecisionRecord).approvals[0].sandboxLeaseRevision;
    expect((await f.service.get(actor, f.id)).status).toBe('APPROVED');
    await expect(f.execute()).rejects.toMatchObject({ code: 'APPROVAL_LEASE_STALE' });
    expect(jira.puts).toEqual([]);
    expect(rows(f.store, 'dispatch')).toHaveLength(0);
  });

  it.each(['intent', 'reservation'])('a lease revocation at %s commit prevents any Jira write', async (boundary) => {
    const f = await fixture();
    f.store.beforeCommit = async (writes) => {
      if (boundary === 'intent' ? !writes.some(r => r.payload.eventType === 'EXECUTION_INTENT')
        : !writes.some(r => r.recordType === 'dispatch')) return;
      f.store.beforeCommit = undefined;
      await revokeSandboxExecution(actor, f.repo, f.dev);
    };
    if (boundary === 'intent') await expect(f.execute()).rejects.toThrow('conditional transaction conflict');
    else expect((await f.execute()).status).toBe('FAILED');
    expect(jira.puts).toEqual([]);
    expect(rows(f.store, 'dispatch-owner')).toHaveLength(0);
  });

  it('M2: rejects a missing or downgraded storage marker without dispatch', async () => {
    const f = await fixture();
    const [k, current] = [...f.store.rows].find(([, row]) => row.recordType === 'storage-compat')!;
    f.store.rows.delete(k);
    await expect(f.execute()).rejects.toMatchObject({ code: 'STORAGE_COMPAT_REQUIRED' });
    f.store.rows.set(k, { ...current, payload: { ...current.payload, schemaVersion: 1 } });
    await expect(f.execute()).rejects.toMatchObject({ code: 'STORAGE_COMPAT_REQUIRED' });
    expect(jira.puts).toEqual([]);
    expect(rows(f.store, 'dispatch')).toHaveLength(0);
  });

  it('M2: marker replacement during reservation blocks the conditional commit', async () => {
    const f = await fixture();
    const [k, current] = [...f.store.rows].find(([, row]) => row.recordType === 'storage-compat')!;
    f.store.beforeCommit = async (writes) => {
      if (writes.some(row => row.recordType === 'dispatch')) {
        f.store.rows.set(k, { ...current, revision: current.revision! + 1, payload: { ...current.payload, schemaVersion: 1 } });
      }
    };
    expect((await f.execute()).status).toBe('FAILED');
    expect(jira.puts).toEqual([]);
    expect(rows(f.store, 'dispatch')).toHaveLength(0);
  });

  it('M2: the rollback candidate guard refuses all writes with dispatch unset even with a valid lease', async () => {
    const f = await fixture();
    vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', '');
    const reserve = vi.fn(async () => Date.now() + 1000);
    for (const call of [
      () => f.dev.addLabelAsUser(actor, jira.id, LABEL, reserve),
      () => f.dev.removeLabelAsUser(actor, jira.id, LABEL, reserve),
      () => f.dev.updateFieldsAsUser(actor, jira.id, { priority: '1' }, reserve),
    ]) await expect(call()).rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
    expect(reserve).not.toHaveBeenCalled();
    expect(jira.puts).toEqual([]);
  });
});
