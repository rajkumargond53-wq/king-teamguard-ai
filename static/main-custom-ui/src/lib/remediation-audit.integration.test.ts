import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

const { requestJira, store, environment, admins } = vi.hoisted(() => ({
  requestJira: vi.fn(),
  store: new Map<string, any>(),
  environment: { type: 'DEVELOPMENT' as string | null },
  admins: new Set<string>(),
}));

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  getAppContext: () => ({ environmentType: environment.type }),
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((r, p, i) => r + p + String(values[i] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  class Filter {
    private readonly items: Array<{ property: string; condition?: string; values?: unknown[]; op?: string; value?: unknown }> = [];
    and(field: string, condition: any) { this.items.push({ property: field, ...condition }); return this; }
    filters() { return this.items; }
  }
  const matches = (row: any, cond: any) => {
    if (!cond) return true;
    const entries: Array<any> = typeof cond.filters === 'function' ? cond.filters() : Object.entries(cond).map(([property, rule]: [string, any]) => ({ property, ...rule }));
    return entries.every((rule) => {
      const actual = row?.[rule.property];
      if (rule?.condition === 'NOT_EXISTS' || rule?.op === 'notExists') return actual === undefined;
      if (rule?.condition === 'EQUAL_TO' || rule?.op === 'equalTo') {
        const expected = rule?.values ? rule.values[0] : rule.value;
        return Boolean(row) && actual === expected;
      }
      throw new Error(`Unsupported CAS condition ${rule.property}: ${JSON.stringify(rule)}`);
    });
  };
  const query = () => {
    let partition: [string, string] = ['', '']; let after = -1; let order = 1; let max = 100;
    const q: any = {
      index: (_name: string, options: { partition: [string, string] }) => { partition = options.partition; return q; },
      where: (condition: { gt?: number; values?: unknown[] }) => { after = Number(condition.gt ?? condition.values?.[0] ?? 0); return q; },
      sort: (direction: string) => { order = direction === 'DESC' ? -1 : 1; return q; },
      limit: (value: number) => { max = value; return q; },
      getMany: async () => {
        const rows = [...store.entries()]
          .filter(([, v]) => v.tenantId === partition[0] && v.recordType === partition[1] && (v.sequence ?? 0) > after)
          .sort((a, b) => order * ((a[1].sequence ?? 0) - (b[1].sequence ?? 0)))
          .map(([key, value]) => ({ key, value: structuredClone(value) }));
        return { results: rows.slice(0, max), nextCursor: rows.length > max ? `c:${rows[max - 1]?.value.sequence}` : undefined };
      },
    };
    return q;
  };
  const transact = () => {
    const ops: Array<{ key: string; value?: any; conditions?: any; mode: 'set' | 'delete' | 'check' }> = [];
    const t: any = {
      set: (key: string, value: any, opts?: { conditions?: any }) => { ops.push({ key, value: structuredClone(value), conditions: opts?.conditions, mode: 'set' }); return t; },
      delete: (key: string, opts?: { conditions?: any }) => { ops.push({ key, conditions: opts?.conditions, mode: 'delete' }); return t; },
      check: (key: string, opts?: { conditions?: any }) => { ops.push({ key, conditions: opts?.conditions, mode: 'check' }); return t; },
      execute: async () => {
        const keys = new Set<string>();
        for (const op of ops) {
          if (keys.has(op.key)) throw new Error(`Duplicate key in transaction: ${op.key}`);
          keys.add(op.key);
          if (!matches(store.get(op.key), op.conditions)) throw new Error(`CAS failed for ${op.key}`);
        }
        for (const op of ops) {
          if (op.mode === 'set') store.set(op.key, op.value);
          if (op.mode === 'delete') store.delete(op.key);
        }
      },
    };
    return t;
  };
  return {
    default: { entity: () => ({ get: async (key: string) => (store.has(key) ? structuredClone(store.get(key)) : undefined), query }), transact },
    Filter,
    FilterConditions: { notExists: () => ({ condition: 'NOT_EXISTS', values: [] }), equalTo: (value: unknown) => ({ condition: 'EQUAL_TO', values: [value] }) },
    Sort: { ASC: 'ASC', DESC: 'DESC' },
    WhereConditions: { greaterThan: (value: number) => ({ gt: value, values: [value] }) },
  };
});

import { GovernanceService, decisionDigest } from '../../../../src/governance/core';
import { authorizeSandboxExecution, configureSandbox, ForgeGovernanceRepository, hasCurrentSandboxLease, revokeSandboxExecution } from '../../../../src/governance/forge-adapters';
import { ForgeStorageDiagnosticService, STORAGE_DIAGNOSTIC_VERSION, STORAGE_IMPLEMENTATION_VERSION } from '../../../../src/governance/storage-diagnostics';
import { ForgeMultiRoleRepository, SERVER_MULTIROLE_LIMITS, ServerMultiRoleGovernanceService } from '../../../../src/governance/multi-role-server';
import { handler } from '../../../../src/jira-admin-page';
import type { DecisionRecord, GovernanceActor, GovernancePolicy, JiraExecutionAdapter, JiraIssueState } from '../../../../src/governance/contracts';

const TENANT = 'tenant-rem';
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const actor: GovernanceActor = { tenantId: TENANT, accountId: 'admin-a' };
const adminB: GovernanceActor = { tenantId: TENANT, accountId: 'admin-b' };
const alice: GovernanceActor = { tenantId: TENANT, accountId: 'alice' };
const bob: GovernanceActor = { tenantId: TENANT, accountId: 'bob' };
const carol: GovernanceActor = { tenantId: TENANT, accountId: 'carol' };
const binding = { tenantId: TENANT, accountId: 'admin-a', environmentId: 'development', installationId: 'inst-1', installContext: 'ctx-1' };

const invoke = (functionKey: string, payload: unknown, accountId: string, cloudId = TENANT) =>
  handler({ call: { functionKey, payload }, context: { cloudId, accountId } }, { principal: { accountId } }) as Promise<any>;

function makeStoreAdapter(overrides?: { noOpCheck?: boolean; ignoreCompoundSecond?: boolean; ignoreDeleteCondition?: boolean }) {
  return {
    entity: () => ({ get: async (k: string) => (store.has(k) ? structuredClone(store.get(k)) : null) }),
    transact: () => {
      const ops: Array<{ key: string; value?: any; conds: Array<{ property: string; condition: string; values: unknown[] }>; mode: 'set' | 'delete' | 'check' }> = [];
      const b: any = {
        set: (k: string, v: any, o: any) => { ops.push({ key: k, value: structuredClone(v), conds: o?.conditions?.filters?.() ?? [], mode: 'set' }); return b; },
        delete: (k: string, o: any) => { ops.push({ key: k, conds: o?.conditions?.filters?.() ?? [], mode: 'delete' }); return b; },
        check: (k: string, o: any) => { ops.push({ key: k, conds: o?.conditions?.filters?.() ?? [], mode: 'check' }); return b; },
        execute: async () => {
          for (const op of ops) {
            if (op.mode === 'check' && overrides?.noOpCheck) continue;
            if (op.mode === 'delete' && overrides?.ignoreDeleteCondition) continue;
            const row = store.get(op.key);
            const list = overrides?.ignoreCompoundSecond && op.conds.length > 1 ? op.conds.slice(0, 1) : op.conds;
            for (const c of list) {
              const actual = row?.[c.property];
              const kind = (c as any).condition ?? (c as any).op;
              const expected = (c as any).values ? (c as any).values[0] : (c as any).value;
              if ((kind === 'NOT_EXISTS' || kind === 'notExists') && actual !== undefined) throw new Error('notExists failed');
              if ((kind === 'EQUAL_TO' || kind === 'equalTo') && actual !== expected) throw new Error('equalTo failed');
            }
          }
          for (const op of ops) {
            if (op.mode === 'set') store.set(op.key, op.value);
            if (op.mode === 'delete') store.delete(op.key);
          }
        },
      };
      return b;
    },
  };
}

class ControlledJira implements JiraExecutionAdapter {
  readonly enabled = true;
  state: JiraIssueState = { issueKey: 'TGEXEC-1', issueId: '7001', projectKey: 'TGEXEC', projectId: '918273', updatedAt: '2026-12-21T00:00:00.000Z', fields: { labels: [], priority: '2', duedate: null } };
  authorized = true;
  globalAdmin = true;
  putCount = 0;
  failReadAtPutCount: number | null = null;
  failRemoveBeforeReserve = false;
  failPutError: Error | null = null;
  async isExecutionAuthorized() { return this.authorized; }
  async hasPermission() { return true; }
  async hasGlobalAdminPermission() { return this.globalAdmin; }
  async resolveProjectAsUser(_a: GovernanceActor, id: string) { return { id, key: 'TGEXEC' }; }
  async resolveProjectByKeyAsUser(_a: GovernanceActor, k: 'TGEXEC') { return { id: '918273', key: k }; }
  async readIssueAsUser() {
    if (this.failReadAtPutCount !== null && this.putCount >= this.failReadAtPutCount) {
      this.failReadAtPutCount = null;
      throw new Error('read-back timeout');
    }
    return structuredClone(this.state);
  }
  async readEditMetadataAsUser() {
    return { fields: { labels: { editable: true, operations: ['set', 'add', 'remove'] } } };
  }
  async updateFieldsAsUser(_a: GovernanceActor, _k: string, changes: Partial<JiraIssueState['fields']>, bw?: (i?: JiraIssueState) => Promise<number | void>) {
    await bw?.(structuredClone(this.state));
    if (this.failPutError) { const e = this.failPutError; this.failPutError = null; throw e; }
    this.putCount++; this.state.fields = { ...this.state.fields, ...changes };
  }
  async addLabelAsUser(_a: GovernanceActor, _k: string, label: string, bw?: (i?: JiraIssueState) => Promise<number | void>) {
    await bw?.(structuredClone(this.state));
    if (this.failPutError) { const e = this.failPutError; this.failPutError = null; throw e; }
    this.putCount++; this.state.fields.labels = [...(this.state.fields.labels as string[]), label];
  }
  // The fake platform can attribute and remove the label atomically. Forge Jira does not advertise this port.
  addOperationId: string | null = null;
  async removeOwnedLabelAsUser(a: GovernanceActor, k: string, label: string, operationId: string, bw: (i?: JiraIssueState) => Promise<number | void>) {
    return this.removeLabelAsUser(a, k, label, async (i) => {
      const deadline = await bw(i);
      if (this.addOperationId !== operationId) throw Object.assign(new Error('Ownership changed'), { dispatchOutcome: 'not-sent' });
      return deadline;
    });
  }
  async removeLabelAsUser(_a: GovernanceActor, _k: string, label: string, bw?: (i?: JiraIssueState) => Promise<number | void>) {
    if (this.failRemoveBeforeReserve) {
      this.failRemoveBeforeReserve = false;
      throw Object.assign(new Error('editmeta unavailable before reserve'), { dispatchOutcome: 'not-sent' });
    }
    await bw?.(structuredClone(this.state));
    if (this.failPutError) { const e = this.failPutError; this.failPutError = null; throw e; }
    this.putCount++; this.state.fields.labels = (this.state.fields.labels as string[]).filter(l => l !== label);
  }
}

const govPolicy: GovernancePolicy = { version: 'p1', evaluate: () => ({ outcome: 'REQUIRE_APPROVAL', policyHash: 'a'.repeat(64) }), allowsSelfApproval: () => true };
const labelEnvelope = (decisionId = 'd-rem-1', projectKeys = ['TGEXEC'], projectIds = ['918273']) => ({
  schemaVersion: 'phase4b-decision-1.1.0' as const, decisionId, proposalVersion: 1 as const, tenantId: TENANT, proposedByAccountId: actor.accountId,
  actionKind: 'governance-annotation' as const, projectKeys, projectIds, issueKeys: [`${projectKeys[0]}-1`], issueIds: ['7001'],
  snapshotId: 's1', snapshotHash: 'a'.repeat(64), policyVersion: 'p1', policyHash: 'a'.repeat(64), algorithmVersion: 'alg',
  mathematicalEvidence: { engineVersion: 'e1', inputHash: 'b'.repeat(64), graphDigest: 'c'.repeat(64), state: 'complete', forecastProduced: false, warnings: [] },
  utilityAssumptions: { kind: 'none' as const, units: null, description: 'annotation' }, policyOutcome: 'REQUIRE_APPROVAL' as const, approvalMode: 'single' as const,
  expiresAt: '2030-01-01T00:00:00.000Z',
  changes: [{ issueKey: `${projectKeys[0]}-1`, projectKey: projectKeys[0], field: 'labels' as const, operation: 'add-label' as const, before: [], after: ['teamguard-deferral-candidate'] }],
  advisoryReferences: [],
});

async function setupSandboxLease() {
  const diag = new ForgeStorageDiagnosticService(makeStoreAdapter() as never);
  const started = await diag.begin(actor, binding);
  const receipt = await diag.complete(actor, binding, started.diagnosticId);
  const repo = new ForgeGovernanceRepository();
  const jira = new ControlledJira();
  await configureSandbox(actor, repo, jira);
  const cfg = await authorizeSandboxExecution(actor, repo, jira, diag, binding, started.diagnosticId);
  return { repo, cfg, receipt };
}

function makeRoleService(nowFn = () => Date.now(), opts?: { canManagePolicyLifecycle?: () => boolean; requireTwoAdminRoleGrants?: boolean }) {
  return new ServerMultiRoleGovernanceService(new ForgeMultiRoleRepository(), {
    hasGlobalAdminPermission: async (a) => [actor.accountId, adminB.accountId].includes(a.accountId),
    canManagePolicyLifecycle: opts?.canManagePolicyLifecycle ?? (() => true),
    isOtherCurrentGlobalAdmin: async (caller, target) => [actor.accountId, adminB.accountId].includes(target) && caller.accountId !== target,
    requireTwoAdminRoleGrants: opts?.requireTwoAdminRoleGrants,
  }, nowFn);
}

function seedDecisionRow(id: string, projectKeys = ['TGEXEC'], projectIds = ['918273']) {
  const env = labelEnvelope(id, projectKeys, projectIds);
  const digest = decisionDigest(env);
  const record: DecisionRecord = { envelope: env, decisionDigest: digest, revision: 1, status: 'PENDING_APPROVAL', approvals: [], rejectedBy: null, execution: null, actualAfter: null, rollbackDigest: null, rollbackStatus: null, updatedAt: '2026-12-21T10:00:00.000Z' };
  store.set(`decision:${sha(TENANT)}:${sha(id)}`, { tenantId: TENANT, recordType: 'decision', revision: 1, eventHash: digest, payload: record });
  return { subject: `governance:${id}`, bindingDigest: digest, revision: 1, proposedBy: 'proposer-x', tenantId: TENANT, projectKeys, projectIds, subjectExpiresAt: '2030-01-01T00:00:00.000Z' };
}

async function prepareAndExecute(id: string, idemp: string, jira: ControlledJira, clockFn: () => number) {
  const { repo } = await setupSandboxLease();
  const svc = new GovernanceService(repo, jira, govPolicy, { isAuthorized: async () => true }, () => new Date(clockFn()));
  const p = await svc.propose(actor, labelEnvelope(id));
  const a = await svc.approve(actor, p.envelope.decisionId, `r-${id}`.padEnd(24, '0'));
  const auth = await makeRoleService(clockFn).prepareAuthorization(actor, async () => ({
    subject: `governance:${a.envelope.decisionId}`, bindingDigest: a.decisionDigest, revision: a.revision, proposedBy: a.envelope.proposedByAccountId,
    tenantId: TENANT, projectKeys: ['TGEXEC'], projectIds: ['918273'], subjectExpiresAt: a.envelope.expiresAt,
  }), a.decisionDigest);
  const exec = await svc.execute(actor, a.envelope.decisionId, a.decisionDigest, idemp, auth);
  jira.addOperationId = exec.execution?.operationId ?? null;
  return { repo, svc, exec };
}

describe('Phase 1/2 Claude audit remediation verification', () => {
  beforeEach(() => {
    store.clear(); admins.clear(); environment.type = 'DEVELOPMENT';
    requestJira.mockReset().mockImplementation(async (path: string) => {
      if (path.startsWith('/rest/api/3/mypermissions')) {
        const asked = new URLSearchParams(path.split('?')[1]).get('permissions') ?? '';
        const granted = asked === 'ADMINISTER' ? admins.size > 0 : true;
        return { status: 200, ok: true, json: async () => ({ permissions: { [asked]: { havePermission: granted } } }) };
      }
      if (path === '/rest/api/3/permissions/check') return { status: 200, ok: true, json: async () => ({ globalPermissions: ['ADMINISTER'] }) };
      return { status: 404, ok: false, json: async () => ({}) };
    });
  });

  it('H1a: pre-reservation rollback failure clears pending cleanly and retry succeeds without duplicate Jira PUT', async () => {
    const clock = Date.now();
    const jira = new ControlledJira();
    const { repo, svc, exec } = await prepareAndExecute('h1a', 'e'.repeat(64), jira, () => clock);
    expect(exec.status).toBe('EXECUTED');
    expect(jira.putCount).toBe(1);

    jira.failRemoveBeforeReserve = true;
    const afterFail = await svc.rollback(actor, exec.envelope.decisionId, exec.decisionDigest);
    expect(afterFail.rollbackStatus).toBeNull();
    expect(afterFail.execution?.rollbackAttempt).toBe(1);
    expect([...store.keys()].filter(k => k.startsWith('dispatch-owner:'))).toHaveLength(0);
    const events = (await repo.listAuditEvents(TENANT, 0, 50)).events;
    expect(events.some(e => e.eventType === 'ROLLBACK_ABORTED_NO_SEND')).toBe(true);

    // Retry succeeds cleanly with exactly 2 total PUTs (1 execute + 1 rollback).
    const retried = await svc.rollback(actor, exec.envelope.decisionId, exec.decisionDigest);
    expect(retried.status).toBe('ROLLED_BACK');
    expect(retried.rollbackStatus).toBe('verified');
    expect(jira.putCount).toBe(2);
    expect(jira.state.fields.labels).toEqual([]);
  });

  it('F4: a legacy rejection classification stays ambiguous and retains ownership with no retry', async () => {
    let clock = Date.now();
    const jira = new ControlledJira();
    const { svc, exec } = await prepareAndExecute('h1a-res', 'd'.repeat(64), jira, () => clock);
    expect(jira.putCount).toBe(1);

    jira.failPutError = Object.assign(new Error('Jira rejected label remove (HTTP 403).'), { code: 'PERMISSION_DENIED', dispatchOutcome: 'rejected' });
    const afterReject = await svc.rollback(actor, exec.envelope.decisionId, exec.decisionDigest);
    expect(afterReject.rollbackStatus).toBe('pending');
    expect([...store.values()].filter(v => v.recordType === 'dispatch' && v.payload?.state === 'ambiguous')).toHaveLength(1);
    expect([...store.values()].filter(v => v.recordType === 'dispatch-owner')).toHaveLength(1);

    await expect(svc.rollback(actor, exec.envelope.decisionId, exec.decisionDigest)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    clock += 60_000;
    await expect(svc.reconcile(actor, exec.envelope.decisionId)).rejects.toMatchObject({ code: 'DISPATCH_OUTCOME_UNKNOWN' });
    expect(jira.putCount).toBe(1);
    expect([...store.values()].filter(v => v.recordType === 'dispatch-owner')).toHaveLength(1);
  });

  it('H1b: read-back failure after acknowledged rollback stays pending with owner held, then reconcile finishes ROLLED_BACK', async () => {
    let clock = Date.now();
    const jira = new ControlledJira();
    const { repo, svc, exec } = await prepareAndExecute('h1b', 'f'.repeat(64), jira, () => clock);
    expect(jira.putCount).toBe(1);

    // Fail read-back ONLY after the rollback PUT succeeds (putCount === 2).
    jira.failReadAtPutCount = 2;
    const afterRb = await svc.rollback(actor, exec.envelope.decisionId, exec.decisionDigest);
    expect(afterRb.rollbackStatus).toBe('pending');
    expect(jira.putCount).toBe(2);
    expect([...store.keys()].filter(k => k.startsWith('dispatch-owner:'))).toHaveLength(1);
    const events = (await repo.listAuditEvents(TENANT, 0, 50)).events;
    expect(events.some(e => e.eventType === 'ROLLBACK_RECONCILIATION_REQUIRED')).toBe(true);

    clock += 60_000;
    const reconciled = await svc.reconcile(actor, exec.envelope.decisionId);
    expect(reconciled.status).toBe('ROLLED_BACK');
    expect(reconciled.rollbackStatus).toBe('verified');
    expect([...store.keys()].filter(k => k.startsWith('dispatch-owner:'))).toHaveLength(0);
    expect(jira.putCount).toBe(2);
  });

  it('H2: compliant adapter passes all 13 checks; no-op check(), broken compound condition, and broken conditional delete all fail', async () => {
    const okDiag = new ForgeStorageDiagnosticService(makeStoreAdapter() as never);
    const started = await okDiag.begin(actor, binding);
    const receipt = await okDiag.complete(actor, binding, started.diagnosticId);
    expect(Object.keys(receipt.checks)).toHaveLength(13);
    expect(receipt.diagnosticVersion).toBe('forge-storage-diagnostic-1.1.0');
    expect(receipt.storageImplementationVersion).toBe('forge-custom-entity-cas-2.0.0');

    store.clear();
    await expect(new ForgeStorageDiagnosticService(makeStoreAdapter({ noOpCheck: true }) as never).begin(actor, binding)).rejects.toThrow();
    store.clear();
    await expect(new ForgeStorageDiagnosticService(makeStoreAdapter({ ignoreCompoundSecond: true }) as never).begin(actor, binding)).rejects.toThrow();
    store.clear();
    await expect(new ForgeStorageDiagnosticService(makeStoreAdapter({ ignoreDeleteCondition: true }) as never).begin(actor, binding)).rejects.toThrow();
  });

  it('M1: only verified pre-send failures release ownership; HTTP outcomes stay ambiguous', async () => {
    const clock = Date.now();
    // 1. The old HTTP 403 classification is no longer considered proof of non-application.
    const jiraRej = new ControlledJira();
    jiraRej.failPutError = Object.assign(new Error('HTTP 403'), { code: 'PERMISSION_DENIED', dispatchOutcome: 'rejected' });
    const rejRes = await prepareAndExecute('m1-rej', '1'.repeat(64), jiraRej, () => clock);
    expect(rejRes.exec.status).toBe('EXECUTING');
    expect([...store.keys()].filter(k => k.startsWith('dispatch-owner:'))).toHaveLength(1);
    expect(jiraRej.putCount).toBe(0);

    // 2. Pre-PUT failure ('not-sent')
    store.clear();
    const jiraNs = new ControlledJira();
    jiraNs.failPutError = Object.assign(new Error('lease expired pre-send'), { code: 'DECISION_EXPIRED', dispatchOutcome: 'not-sent' });
    const nsRes = await prepareAndExecute('m1-ns', '2'.repeat(64), jiraNs, () => clock);
    expect(nsRes.exec.status).toBe('FAILED');
    expect([...store.keys()].filter(k => k.startsWith('dispatch-owner:'))).toHaveLength(0);

    // 3. Ambiguous HTTP outcome (e.g., 408/502/network timeout): stays EXECUTING, holds owner, never resends
    store.clear();
    const jiraAmb = new ControlledJira();
    jiraAmb.failPutError = Object.assign(new Error('HTTP 502'), { code: 'JIRA_UPDATE_FAILED', dispatchOutcome: 'ambiguous' });
    const ambRes = await prepareAndExecute('m1-amb', '3'.repeat(64), jiraAmb, () => clock);
    expect(ambRes.exec.status).toBe('EXECUTING');
    expect([...store.keys()].filter(k => k.startsWith('dispatch-owner:'))).toHaveLength(1);
    expect([...store.values()].some(v => v.recordType === 'dispatch' && v.payload?.state === 'ambiguous')).toBe(true);
    expect(jiraAmb.putCount).toBe(0);
  });

  it('M2: rejects legacy 1.0.0 and compat-1 leases; revokeSandboxExecution clears lease atomically', async () => {
    expect(STORAGE_DIAGNOSTIC_VERSION).toBe('forge-storage-diagnostic-1.1.0');
    expect(STORAGE_IMPLEMENTATION_VERSION).toBe('forge-custom-entity-cas-2.0.0');
    const baseCfg = {
      tenantId: TENANT, projectKey: 'TGEXEC' as const, projectId: '918273', configuredBy: 'admin', configuredAt: new Date().toISOString(),
      revision: 1, executionAuthorized: true, authorizedBy: 'admin', storageValidatedAt: new Date().toISOString(),
      storageDiagnosticId: 'd1', storageDiagnosticDigest: 'a'.repeat(64),
      storageDiagnosticVersion: 'forge-storage-diagnostic-1.0.0', storageImplementationVersion: 'forge-custom-entity-cas-1.0.0',
      storageDiagnosticExpiresAt: '2030-01-01T00:00:00.000Z',
    };
    expect(hasCurrentSandboxLease(baseCfg, TENANT)).toBe(false);
    expect(hasCurrentSandboxLease({ ...baseCfg, storageDiagnosticVersion: STORAGE_DIAGNOSTIC_VERSION, storageImplementationVersion: STORAGE_IMPLEMENTATION_VERSION }, TENANT)).toBe(false);
    expect(hasCurrentSandboxLease({ ...baseCfg, storageDiagnosticVersion: STORAGE_DIAGNOSTIC_VERSION, storageImplementationVersion: STORAGE_IMPLEMENTATION_VERSION, storageCompatibilityVersion: 1 }, TENANT)).toBe(false);

    const { repo } = await setupSandboxLease();
    const jira = new ControlledJira();
    const revoked = await revokeSandboxExecution(actor, repo, jira);
    expect(revoked.executionAuthorized).toBe(false);
    expect(hasCurrentSandboxLease(revoked, TENANT)).toBe(false);
    const events = (await repo.listAuditEvents(TENANT, 0, 20)).events;
    expect(events.some(e => e.eventType === 'SANDBOX_EXECUTION_REVOKED')).toBe(true);
  });

  it('M3: read-only reconcile succeeds with dispatch OFF and expired/revoked execution lease; unauthorized actor refused', async () => {
    let clock = Date.now();
    const jira = new ControlledJira();
    jira.failReadAtPutCount = 1;
    const { svc, exec } = await prepareAndExecute('m3', '4'.repeat(64), jira, () => clock);
    expect(exec.status).toBe('EXECUTING');
    jira.authorized = false;
    clock += 60_000;
    const unauthSvc = new GovernanceService(new ForgeGovernanceRepository(), jira, govPolicy, { isAuthorized: async () => false }, () => new Date(clock));
    await expect(unauthSvc.reconcile(actor, exec.envelope.decisionId)).rejects.toMatchObject({ code: 'APPROVAL_UNAUTHORIZED' });
    const rec = await svc.reconcile(actor, exec.envelope.decisionId);
    expect(rec.status).toBe('EXECUTED');
    expect([...store.keys()].filter(k => k.startsWith('dispatch-owner:'))).toHaveLength(0);
  });

  it('M4: withdrawal stays possible at BOTH 64-entry count limit AND 64 KiB serialized-byte limit', async () => {
    // 1. Record-count limit (64 entries)
    let t = Date.parse('2026-12-21T10:00:00.000Z');
    const rs = makeRoleService(() => t);
    await rs.setPolicy(actor, { requiredRoles: ['engineering_reviewer', 'security_reviewer'], minDistinctApprovers: 2, expectedRevision: null, idempotencyKey: key() });
    await rs.assignRole(actor, { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() });
    await rs.assignRole(actor, { targetAccountId: 'bob', roles: ['security_reviewer'], expectedRevision: null, idempotencyKey: key() });
    const subj = seedDecisionRow('m4-count');
    for (let i = 0; i < 31; i++) {
      await rs.recordApproval(alice, subj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() });
      t += 1000;
      await rs.recordApproval(alice, subj, { role: 'engineering_reviewer', decision: 'revoked', idempotencyKey: key() });
      t += 1000;
    }
    await rs.recordApproval(alice, subj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() });
    t += 1000;
    await rs.recordApproval(bob, subj, { role: 'security_reviewer', decision: 'approved', idempotencyKey: key() });
    t += 1000;
    await rs.assignRole(actor, { targetAccountId: 'carol', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() });
    await expect(rs.recordApproval(carol, subj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() })).rejects.toMatchObject({ code: 'APPROVAL_LIMIT_EXCEEDED' });
    const withdrawn = await rs.recordApproval(alice, subj, { role: 'engineering_reviewer', decision: 'revoked', idempotencyKey: key() });
    expect(withdrawn.decision).toBe('revoked');
    expect((await rs.verifyApprovals(actor, subj)).serverAuthorizationVerified).toBe(false);

    // 2. Serialized-byte limit (64 KiB, well under 64 entries)
    store.clear();
    const rs2 = makeRoleService(() => t);
    const bigProjects = Array.from({ length: 25 }, (_, i) => `P${String(i).padStart(2, '0')}_${'A'.repeat(42)}`);
    const bigIds = Array.from({ length: 25 }, (_, i) => String(9000000000 + i));
    const longAlice = { tenantId: TENANT, accountId: `alice-${'x'.repeat(110)}` };
    const longBob = { tenantId: TENANT, accountId: `bob-${'y'.repeat(112)}` };
    await rs2.setPolicy(actor, { requiredRoles: ['engineering_reviewer', 'security_reviewer'], minDistinctApprovers: 2, expectedRevision: null, idempotencyKey: key() });
    await rs2.assignRole(actor, { targetAccountId: longAlice.accountId, roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() });
    await rs2.assignRole(actor, { targetAccountId: longBob.accountId, roles: ['security_reviewer'], expectedRevision: null, idempotencyKey: key() });
    const byteSubj = seedDecisionRow('m4-bytes', bigProjects, bigIds);
    // Keep Alice's approval standing while Bob fills right up to the 64 KiB cap (< 64 entries).
    await rs2.recordApproval(longAlice, byteSubj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() });
    t += 1000;
    let recorded = 1;
    const currentBytes = () => Buffer.byteLength(JSON.stringify([...store.values()].find(v => v.recordType === 'role-approvals')!.payload), 'utf8');
    while (recorded < 60 && currentBytes() < SERVER_MULTIROLE_LIMITS.maxApprovalSetBytes - 2_600) {
      await rs2.recordApproval(longBob, byteSubj, { role: 'security_reviewer', decision: 'approved', idempotencyKey: key() });
      t += 1000; recorded++;
      if (currentBytes() >= SERVER_MULTIROLE_LIMITS.maxApprovalSetBytes - 2_600) break;
      await rs2.recordApproval(longBob, byteSubj, { role: 'security_reviewer', decision: 'revoked', idempotencyKey: key() });
      t += 1000; recorded++;
    }
    const bytesBefore = currentBytes();
    expect(recorded).toBeLessThan(SERVER_MULTIROLE_LIMITS.maxApprovals);
    expect(bytesBefore).toBeLessThanOrEqual(SERVER_MULTIROLE_LIMITS.maxApprovalSetBytes);
    // Adding a new 'approved' entry MUST fail on the byte cap (NOT entry count).
    const longCarol = { tenantId: TENANT, accountId: `carol-${'z'.repeat(110)}` };
    await rs2.assignRole(actor, { targetAccountId: longCarol.accountId, roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() });
    await expect(rs2.recordApproval(longCarol, byteSubj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() })).rejects.toMatchObject({ code: 'APPROVAL_LIMIT_EXCEEDED' });
    // Withdrawal of Alice's standing approval MUST SUCCEED using the reserved byte headroom!
    const byteWithdrawn = await rs2.recordApproval(longAlice, byteSubj, { role: 'engineering_reviewer', decision: 'revoked', idempotencyKey: key() });
    expect(byteWithdrawn.decision).toBe('revoked');
    expect(currentBytes()).toBeLessThanOrEqual(SERVER_MULTIROLE_LIMITS.maxTotalApprovalSetBytes);
    expect((await rs2.verifyApprovals(actor, byteSubj)).serverAuthorizationVerified).toBe(false);
  });

  it('M5: missing role-policy with ROLE_POLICY_UPDATED fails closed; empty and role-only tenants return null', async () => {
    const rs = makeRoleService();
    // 1. Empty tenant (head=0)
    expect(await rs.getPolicy(actor)).toBeNull();
    // 2. Role-only tenant (no policy event, no latch, no transition)
    await rs.assignRole(actor, { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() });
    expect(await rs.getPolicy(actor)).toBeNull();
    // 3. Policy existed, then both policy row AND latch/transition deleted while ROLE_POLICY_UPDATED remains in ledger
    await rs.setPolicy(actor, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: key() });
    for (const [k, v] of [...store.entries()]) {
      if (v.recordType === 'role-policy' || v.recordType === 'role-policy-latch' || v.recordType === 'role-policy-transition') store.delete(k);
    }
    await expect(rs.getPolicy(actor)).rejects.toMatchObject({ code: 'POLICY_CORRUPTED' });
  });

  it('M6: enforces two-admin role grants, blocks self-grant/self-confirm/non-admin, preserves immediate single-admin revocation', async () => {
    // Non-admin gets TENANT_ADMIN_REQUIRED (not ROLE_GRANT_CONFIRMATION_REQUIRED)
    expect(await invoke('setMultiRoleAssignment', { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }, 'mallory'))
      .toMatchObject({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED' } });
    // Global admin in DEVELOPMENT cannot single-admin assign
    admins.add('admin-a'); admins.add('admin-b');
    expect(await invoke('setMultiRoleAssignment', { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }, 'admin-a'))
      .toMatchObject({ ok: false, error: { code: 'ROLE_GRANT_CONFIRMATION_REQUIRED' } });
    // Self-grant refused
    expect(await invoke('proposeMultiRoleAssignment', { targetAccountId: 'admin-a', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }, 'admin-a'))
      .toMatchObject({ ok: false, error: { code: 'SELF_ROLE_GRANT_CONFLICT' } });
    // Valid propose -> self-confirm refused -> recipient confirm refused -> peer admin confirm succeeds
    const prop = await invoke('proposeMultiRoleAssignment', { targetAccountId: 'admin-b', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }, 'admin-a');
    expect(prop.ok).toBe(true);
    expect(await invoke('confirmMultiRoleAssignment', { targetAccountId: 'admin-b', confirmationDigest: prop.data.confirmationDigest, expectedTransitionRevision: prop.data.revision, confirm: true, idempotencyKey: key() }, 'admin-a'))
      .toMatchObject({ ok: false, error: { code: 'INDEPENDENT_ADMIN_REQUIRED' } });
    expect(await invoke('confirmMultiRoleAssignment', { targetAccountId: 'admin-b', confirmationDigest: prop.data.confirmationDigest, expectedTransitionRevision: prop.data.revision, confirm: true, idempotencyKey: key() }, 'admin-b'))
      .toMatchObject({ ok: false, error: { code: 'SELF_ROLE_GRANT_CONFLICT' } });
    const propAlice = await invoke('proposeMultiRoleAssignment', { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }, 'admin-a');
    const confirmed = await invoke('confirmMultiRoleAssignment', { targetAccountId: 'alice', confirmationDigest: propAlice.data.confirmationDigest, expectedTransitionRevision: propAlice.data.revision, confirm: true, idempotencyKey: key() }, 'admin-b');
    expect(confirmed).toMatchObject({ ok: true, data: { accountId: 'alice', revision: 1, roles: ['engineering_reviewer'], active: true } });
    // Single-admin immediate revoke works even in STAGING!
    environment.type = 'STAGING';
    const revoked = await invoke('revokeMultiRoleAssignment', { targetAccountId: 'alice', expectedRevision: 1, reason: 'offboarding', idempotencyKey: key() }, 'admin-a');
    expect(revoked).toMatchObject({ ok: true, data: { accountId: 'alice', revision: 2, active: false } });
  });

  it('L1-A: STAGING refuses policy creation, policy transitions, and role grants; permits reads and cancellation', async () => {
    environment.type = 'STAGING';
    admins.add('admin-a');
    for (const [fn, payload] of [
      ['setMultiRolePolicy', { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: key() }],
      ['proposeMultiRolePolicyTransition', { action: 'disable', expectedRevision: 1, expectedPolicyDigest: 'a'.repeat(64), idempotencyKey: key() }],
      ['confirmMultiRolePolicyTransition', { confirmationDigest: 'a'.repeat(64), expectedTransitionRevision: 1, confirm: true, idempotencyKey: key() }],
      ['setMultiRoleAssignment', { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }],
      ['proposeMultiRoleAssignment', { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() }],
      ['confirmMultiRoleAssignment', { targetAccountId: 'alice', confirmationDigest: 'a'.repeat(64), expectedTransitionRevision: 1, confirm: true, idempotencyKey: key() }],
    ] as const) {
      expect(await invoke(fn, payload, 'admin-a'), fn).toMatchObject({ ok: false, error: { code: 'POLICY_LIFECYCLE_DISABLED_IN_ENVIRONMENT' } });
    }
    expect((await invoke('getMultiRolePolicy', {}, 'admin-a')).ok).toBe(true);
    expect((await invoke('getMultiRolePolicyTransition', {}, 'admin-a')).ok).toBe(true);
  });

  it('L2: cancelPolicyTransition marks pending transition cancelled without deleting audit history', async () => {
    const rs = makeRoleService();
    const policy = await rs.setPolicy(actor, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: key() });
    const draft = await rs.proposePolicyTransition(actor, { action: 'disable', expectedRevision: policy.revision, expectedPolicyDigest: policy.policyDigest, idempotencyKey: key() });
    const cancelled = await rs.cancelPolicyTransition(actor, { confirmationDigest: draft.confirmationDigest, expectedTransitionRevision: draft.revision, reason: 'superseded', idempotencyKey: key() });
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelledBy).toBe(actor.accountId);
    const chain = await rs.verifyAuditChain(actor);
    expect(chain.valid).toBe(true);
    expect(chain.sequence).toBe(3); // SET + PROPOSED + CANCELLED (nothing deleted)
  });

  it('L3: reviewer replacement authorizes without resurrecting Alice; corrupted assignment still hard-blocks', async () => {
    const rs = makeRoleService();
    await rs.setPolicy(actor, { requiredRoles: ['engineering_reviewer', 'security_reviewer'], minDistinctApprovers: 2, expectedRevision: null, idempotencyKey: key() });
    await rs.assignRole(actor, { targetAccountId: 'alice', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() });
    await rs.assignRole(actor, { targetAccountId: 'bob', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: key() });
    await rs.assignRole(actor, { targetAccountId: 'carol', roles: ['security_reviewer'], expectedRevision: null, idempotencyKey: key() });
    const subj = seedDecisionRow('l3');
    await rs.recordApproval(alice, subj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() });
    await rs.revokeRole(actor, { targetAccountId: 'alice', expectedRevision: 1, idempotencyKey: key() });
    await rs.recordApproval(bob, subj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: key() });
    await rs.recordApproval(carol, subj, { role: 'security_reviewer', decision: 'approved', idempotencyKey: key() });

    const ok = await rs.verifyApprovals(actor, subj);
    expect(ok.serverAuthorizationVerified).toBe(true);
    expect(ok.status).toBe('AUTHORIZED');
    expect(ok.distinctApprovers).toEqual(['bob', 'carol']);
    expect(ok.recorded.find(r => r.accountId === 'alice')?.current).toBe(false);

    // Corrupt Alice's stored assignment -> hard integrity blocker remains enforced!
    const aliceRow = [...store.entries()].find(([, v]) => v.recordType === 'role-assignment' && v.payload?.accountId === 'alice')!;
    aliceRow[1].payload.roles = ['security_reviewer']; // digest mismatch
    const blocked = await rs.verifyApprovals(actor, subj);
    expect(blocked.serverAuthorizationVerified).toBe(false);
    expect(blocked.status).toBe('BLOCKED_POLICY');
    expect(blocked.violations.some(v => v.code === 'ASSIGNMENT_CORRUPTED')).toBe(true);
  });
});
