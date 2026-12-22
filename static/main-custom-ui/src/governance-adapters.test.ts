import { afterEach, describe, expect, it, vi } from 'vitest';
import { AllowlistedJiraExecutionAdapter, authorizeSandboxExecution, configureSandbox, createForgeGovernanceService, ForgeGovernanceAuthorizer, ForgeGovernanceRepository, proposeGovernanceAnnotation } from '../../../src/governance/forge-adapters';
import { GovernanceService, decisionDigest, verifyLedger } from '../../../src/governance/core';
import { ForgeStorageDiagnosticService } from '../../../src/governance/storage-diagnostics';
import { ForgeMultiRoleRepository, ServerMultiRoleGovernanceService } from '../../../src/governance/multi-role-server';
import type { DecisionRecord, GovernanceActor, GovernancePolicy, JiraExecutionAdapter, JiraIssueState, SandboxConfiguration, TenantTransaction } from '../../../src/governance/contracts';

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
class AdapterJira implements JiraExecutionAdapter {
  readonly enabled = true; permission = true; globalAdmin = true; calls = 0;
  state: JiraIssueState = { issueKey: 'TGEXEC-1', issueId: '7001', projectKey: 'TGEXEC', projectId: '918273', updatedAt: '2026-02-01T00:00:00Z', fields: { labels: ['before'], priority: '2', duedate: null } };
  async isExecutionAuthorized() { return false; }
  async resolveProjectAsUser(_actor: GovernanceActor, id: string) { return { id, key: 'TGEXEC' }; }
  async hasPermission() { return this.permission; }
  async hasGlobalAdminPermission() { return this.globalAdmin; }
  async resolveProjectByKeyAsUser(_actor: GovernanceActor, projectKey: 'TGEXEC') { return { id: this.state.projectId, key: projectKey }; }
  async readIssueAsUser(_actor: GovernanceActor) { return structuredClone(this.state); }
  async readEditMetadataAsUser() { return { fields: { labels: { editable: true, operations: ['set', 'add', 'remove'] } } }; }
  onPut?: () => void;
  async updateFieldsAsUser(_actor: GovernanceActor, _key: string, changes: Partial<JiraIssueState['fields']>, beforeWrite?: () => Promise<void>) { await beforeWrite?.(); this.calls++; this.state.fields = { ...this.state.fields, ...changes }; this.onPut?.(); }
  async addLabelAsUser(_actor: GovernanceActor, _key: string, label: string, beforeWrite?: () => Promise<void>) { await beforeWrite?.(); this.calls++; this.state.fields.labels = [...this.state.fields.labels as string[], label]; this.onPut?.(); }
  // The fixture supports an atomic ownership check at removal. The Forge Jira adapter does not.
  labelOperationId?: string;
  async removeOwnedLabelAsUser(actor: GovernanceActor, key: string, label: string, operationId: string, reserve: () => Promise<number | void>) {
    await reserve();
    if (this.labelOperationId !== operationId) throw Object.assign(new Error('Label ownership unavailable'), { dispatchOutcome: 'not-sent' });
    await this.removeLabelAsUser(actor, key, label);
  }
  async removeLabelAsUser(_actor: GovernanceActor, _key: string, label: string, beforeWrite?: () => Promise<void>) { await beforeWrite?.(); this.calls++; this.state.fields.labels = (this.state.fields.labels as string[]).filter((item) => item !== label); this.onPut?.(); }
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
const policy: GovernancePolicy = { version: 'p1', evaluate: () => ({ outcome: 'REQUIRE_APPROVAL', policyHash: 'a'.repeat(64) }), allowsSelfApproval: (decision) => decision.approvalMode === 'single' };
const envelope = () => ({ schemaVersion: 'phase4b-decision-1.1.0' as const, decisionId: 'one', proposalVersion: 1 as const, tenantId: actor.tenantId, proposedByAccountId: actor.accountId, actionKind: 'decision-plan' as const, projectKeys: ['TGEXEC'], projectIds: ['918273'], issueKeys: ['TGEXEC-1'], issueIds: ['7001'], snapshotId: 's', snapshotHash: 'a'.repeat(64), policyVersion: 'p1', policyHash: 'a'.repeat(64), algorithmVersion: 'alg', mathematicalEvidence: { engineVersion: 'e1', inputHash: 'b'.repeat(64), graphDigest: 'c'.repeat(64), state: 'complete', forecastProduced: true, warnings: [] }, utilityAssumptions: { kind: 'explicit' as const, units: 'test', description: 'fixture' }, policyOutcome: 'REQUIRE_APPROVAL' as const, approvalMode: 'single' as const, expiresAt: '2030-01-01T00:00:00Z', changes: [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'labels' as const, before: ['before'], after: ['after'] }], advisoryReferences: [] });

describe('Forge capability adapters', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('uses dynamic TGEXEC ID, and denies absent, cross-tenant, mismatched-ID, and non-allowlisted projects', async () => {
    const storage = new FakeStorage(); const repo = new ForgeGovernanceRepository(storage as never); const jira = new AdapterJira();
    const allowlisted = new AllowlistedJiraExecutionAdapter(repo, jira);
    expect(await allowlisted.hasPermission(actor, 'TGEXEC', 'EDIT_ISSUES')).toBe(false);
    const config: SandboxConfiguration = { tenantId: actor.tenantId, projectKey: 'TGEXEC', projectId: '918273', configuredBy: actor.accountId, configuredAt: '2026-01-01T00:00:00Z', revision: 1, executionAuthorized: false, authorizedBy: null, storageValidatedAt: null };
    await repo.setSandboxConfiguration(config, null);
    expect(await allowlisted.hasPermission(actor, 'CLSD', 'EDIT_ISSUES')).toBe(false);
    expect(await allowlisted.hasPermission({ ...actor, tenantId: 'tenant-y' }, 'TGEXEC', 'EDIT_ISSUES')).toBe(false);
    expect(await allowlisted.hasPermission(actor, 'TGEXEC', 'EDIT_ISSUES')).toBe(true);
    jira.state.projectId = '999999';
    await expect(allowlisted.readIssueAsUser(actor, 'TGEXEC-1')).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWLISTED' });
  });

  it('requires global Jira administration before resolving and saving the reserved sandbox project', async () => {
    const repo = new ForgeGovernanceRepository(new FakeStorage() as never); const jira = new AdapterJira(); jira.globalAdmin = false;
    await expect(configureSandbox(actor, repo, jira as never)).rejects.toMatchObject({ code: 'SANDBOX_ADMIN_REQUIRED' });
    expect(await repo.getSandboxConfiguration(actor.tenantId)).toBeNull();
    jira.globalAdmin = true;
    const saved = await configureSandbox(actor, repo, jira as never);
    expect(saved).toMatchObject({ tenantId: actor.tenantId, projectKey: 'TGEXEC', projectId: '918273', configuredBy: actor.accountId, revision: 1 });
  });

  it('leaves fresh installations unconfigured and atomically rejects a concurrent sandbox allowlist overwrite', async () => {
    const repo = new ForgeGovernanceRepository(new FakeStorage() as never); const jira = new AdapterJira();
    expect(await repo.getSandboxConfiguration(actor.tenantId)).toBeNull();
    const writes = await Promise.allSettled([
      configureSandbox({ ...actor, accountId: 'admin-a' }, repo, jira),
      configureSandbox({ ...actor, accountId: 'admin-b' }, repo, jira),
    ]);
    expect(writes.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(writes.filter((x) => x.status === 'rejected')).toHaveLength(1);
    expect(await repo.getSandboxConfiguration('tenant-y')).toBeNull();
  });

  it('requires a current separately verified live diagnostic before atomically authorizing execution', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
    await configureSandbox(actor, repo, jira);
    const diagnostic = await completeDiagnostic(store);
    await expect(authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id)).resolves.toMatchObject({ executionAuthorized: true, authorizedBy: actor.accountId, storageValidatedAt: expect.any(String), storageDiagnosticId: diagnostic.id });
    expect((await repo.listAuditEvents(actor.tenantId, 0, 10)).events[0].eventType).toBe('SANDBOX_STORAGE_DIAGNOSTIC_CONSUMED');
    await expect(authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id)).rejects.toMatchObject({ code: 'DIAGNOSTIC_RECEIPT_REQUIRED' });

    const brokenStore = new FakeStorage(); const brokenRepo = new ForgeGovernanceRepository(brokenStore as never); await configureSandbox(actor, brokenRepo, jira);
    brokenStore.ignoreConditions = true;
    const brokenDiagnostic = new ForgeStorageDiagnosticService(brokenStore as never);
    await expect(brokenDiagnostic.begin(actor, diagnosticBinding)).rejects.toMatchObject({ code: 'DIAGNOSTIC_CHECK_FAILED' });
    expect((await brokenRepo.getSandboxConfiguration(actor.tenantId))?.executionAuthorized).toBe(false);
  });

  it('creates a server-derived annotation proposal with incomplete math disclosed and executes only after approval', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
    await configureSandbox(actor, repo, jira); const diagnostic = await completeDiagnostic(store); await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
    const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira);
    expect(proposal.envelope).toMatchObject({ actionKind: 'governance-annotation', proposedByAccountId: actor.accountId, projectIds: ['918273'], issueIds: ['7001'], policyOutcome: 'REQUIRE_APPROVAL', utilityAssumptions: { kind: 'none' }, mathematicalEvidence: { state: 'insufficient-evidence', forecastProduced: false } });
    expect(proposal.envelope.changes[0]).toMatchObject({ operation: 'add-label', field: 'labels', before: ['before'], after: ['before', 'teamguard-deferral-candidate'] });
    expect(proposal.envelope.advisoryReferences[0].interventionKind).toContain('no sprint removal');
    const service = createForgeGovernanceService(repo, jira);
    const approved = await service.approve(actor, proposal.envelope.decisionId, 'approval-replay-key-0001');
    const result = await service.execute(actor, proposal.envelope.decisionId, proposal.decisionDigest, '1'.repeat(64), await prepareAuthorization(store, approved));
    expect(result.status).toBe('EXECUTED');
    expect(jira.state.fields.labels).toEqual(['before', 'teamguard-deferral-candidate']);
    expect(jira.calls).toBe(1);
  });

  it('enforces receipt expiry at the exact server millisecond and rejects direct execution without a Jira write', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-13T00:00:00.000Z'));
      const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
      await configureSandbox(actor, repo, jira);
      const diagnostic = await completeDiagnostic(store);
      await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
      const adapter = new AllowlistedJiraExecutionAdapter(repo, jira);
      const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira);
      const service = createForgeGovernanceService(repo, jira);
      await service.approve(actor, proposal.envelope.decisionId, 'expiry-approval-key-0001');
      const expiry = Date.parse((await repo.getSandboxConfiguration(actor.tenantId))!.storageDiagnosticExpiresAt!);
      const ledgerBefore = await repo.transact(actor.tenantId, (tx) => tx.getLedger());
      vi.setSystemTime(expiry - 1);
      expect(await adapter.isExecutionAuthorized({ ...actor, clientNow: '1900-01-01T00:00:00Z' } as GovernanceActor)).toBe(true);
      vi.setSystemTime(expiry);
      expect(await adapter.isExecutionAuthorized({ ...actor, clientNow: '2999-01-01T00:00:00Z' } as GovernanceActor)).toBe(false);
      await expect(service.execute(actor, proposal.envelope.decisionId, proposal.decisionDigest, 'a'.repeat(64))).rejects.toMatchObject({ code: 'SANDBOX_NOT_AUTHORIZED' });
      await expect(adapter.addLabelAsUser(actor, 'TGEXEC-1', 'teamguard-deferral-candidate')).rejects.toMatchObject({ code: 'SANDBOX_NOT_AUTHORIZED' });
      expect(jira.calls).toBe(0);
      vi.setSystemTime(expiry + 1);
      expect(await adapter.isExecutionAuthorized(actor)).toBe(false);
      expect(await service.get(actor, proposal.envelope.decisionId)).toMatchObject({ status: 'APPROVED' });
      const ledgerAfter = await repo.transact(actor.tenantId, (tx) => tx.getLedger());
      expect(ledgerAfter).toEqual(ledgerBefore);
      expect(verifyLedger(ledgerAfter, (await repo.listAuditEvents(actor.tenantId, 0, 100)).events).valid).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('keeps an expired authorization invalid until a new explicit diagnostic and administrator activation', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-13T00:00:00.000Z'));
      const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
      await configureSandbox(actor, repo, jira);
      const first = await completeDiagnostic(store);
      await authorizeSandboxExecution(actor, repo, jira, first.service, diagnosticBinding, first.id);
      const adapter = new AllowlistedJiraExecutionAdapter(repo, jira);
      const oldExpiry = Date.parse((await repo.getSandboxConfiguration(actor.tenantId))!.storageDiagnosticExpiresAt!);
      vi.setSystemTime(oldExpiry + 1);
      expect(await adapter.isExecutionAuthorized(actor)).toBe(false);
      const second = await completeDiagnostic(store);
      expect(await adapter.isExecutionAuthorized(actor)).toBe(false); // verification alone cannot authorize
      await authorizeSandboxExecution(actor, repo, jira, second.service, diagnosticBinding, second.id);
      expect(await adapter.isExecutionAuthorized(actor)).toBe(true);
      expect(Date.parse((await repo.getSandboxConfiguration(actor.tenantId))!.storageDiagnosticExpiresAt!)).toBeGreaterThan(oldExpiry);
      const ledger = await repo.transact(actor.tenantId, (tx) => tx.getLedger());
      expect(verifyLedger(ledger, (await repo.listAuditEvents(actor.tenantId, 0, 100)).events).valid).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('fails closed for absent, malformed and unverifiable sandbox records without Jira mutation', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
    const adapter = new AllowlistedJiraExecutionAdapter(repo, jira);
    expect(await adapter.isExecutionAuthorized(actor)).toBe(false);
    await expect(createForgeGovernanceService(repo, jira).execute(actor, 'unknown', 'a'.repeat(64), 'b'.repeat(64))).rejects.toMatchObject({ code: 'SANDBOX_NOT_AUTHORIZED' });
    await configureSandbox(actor, repo, jira);
    const diagnostic = await completeDiagnostic(store);
    await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
    const row = [...store.rows.values()].find((item) => item.recordType === 'sandbox')!;
    row.payload.storageDiagnosticExpiresAt = 'invalid';
    expect(await adapter.isExecutionAuthorized(actor)).toBe(false);
    row.payload.storageDiagnosticExpiresAt = new Date(Date.now() + 60_000).toISOString();
    jira.resolveProjectAsUser = async (_actor, id) => ({ id, key: 'CLSD' });
    expect(await adapter.isExecutionAuthorized(actor)).toBe(false);
    expect(jira.calls).toBe(0);
  });

  it('allows only one concurrent conditional approval transition for a proposal revision', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
    await configureSandbox(actor, repo, jira); const diagnostic = await completeDiagnostic(store); await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
    const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira);
    const service = createForgeGovernanceService(repo, jira);
    const attempts = await Promise.allSettled([
      service.approve(actor, proposal.envelope.decisionId, 'concurrent-approval-key-01'),
      service.approve({ ...actor, accountId: 'admin-b' }, proposal.envelope.decisionId, 'concurrent-approval-key-02'),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(1);
    expect(await service.get(actor, proposal.envelope.decisionId)).toMatchObject({ status: 'APPROVED', approvals: [{ proposalRevision: 1 }] });
  });

  it('removes only its governance label during rollback while preserving later human labels', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
    await configureSandbox(actor, repo, jira); const diagnostic = await completeDiagnostic(store); await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
    const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira); const service = createForgeGovernanceService(repo, jira);
    const approved = await service.approve(actor, proposal.envelope.decisionId, 'approval-replay-key-0002');
    const executed = await service.execute(actor, proposal.envelope.decisionId, proposal.decisionDigest, '2'.repeat(64), await prepareAuthorization(store, approved));
    jira.labelOperationId = executed.execution?.operationId;
    jira.state.fields.labels = ['before', 'teamguard-deferral-candidate', 'human-added-after-execution'];
    const rolledBack = await service.rollback(actor, proposal.envelope.decisionId, proposal.decisionDigest);
    expect(rolledBack.status).toBe('ROLLED_BACK');
    expect(jira.state.fields.labels).toEqual(['before', 'human-added-after-execution']);
  });

  it('rejects an existing annotation and corrupted persisted proposals without replacement', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
    await configureSandbox(actor, repo, jira); const diagnostic = await completeDiagnostic(store); await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
    jira.state.fields.labels = ['before', 'teamguard-deferral-candidate'];
    await expect(proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira)).rejects.toMatchObject({ code: 'ANNOTATION_ALREADY_PRESENT' });
    jira.state.fields.labels = ['before'];
    const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira);
    const stored = [...store.rows.values()].find((row) => row.recordType === 'decision');
    if (!stored) throw new Error('proposal record missing');
    (stored.payload as any).envelope.changes[0].after = ['before', 'forged'];
    const service = createForgeGovernanceService(repo, jira);
    await expect(service.approve(actor, proposal.envelope.decisionId, 'approval-replay-key-0003')).rejects.toMatchObject({ code: 'PROPOSAL_CORRUPTED' });
  });

  it('serializes audit head and per-event records with a conditional atomic transaction', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never);
    const append = (hash: string) => repo.transact(actor.tenantId, async (tx: TenantTransaction) => {
      const old = await tx.getLedger(); const event = { sequence: old.sequence + 1, tenantId: actor.tenantId, decisionId: 'd', operationId: null, actorAccountId: actor.accountId, eventType: 'test', occurredAt: '2026-01-01T00:00:00Z', policyVersion: 'p1', algorithmVersion: 'a1', inputHash: 'i'.repeat(64), planHash: 'p'.repeat(64), before: null, after: null, outcome: 'ok', previousHash: old.headHash, eventHash: hash };
      await tx.putLedger({ tenantId: actor.tenantId, sequence: event.sequence, headHash: hash }, event, old.sequence);
    });
    const race = await Promise.allSettled([append('1'.repeat(64)), append('2'.repeat(64))]);
    expect(race.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const head = await repo.transact<import('../../../src/governance/contracts').AuditLedger>(actor.tenantId, (tx) => tx.getLedger());
    const events = await repo.listAuditEvents(actor.tenantId, 0, 10);
    expect(head.sequence).toBe(1); expect(events.events).toHaveLength(1); expect(events.events[0].eventHash).toBe(head.headHash);
  });

  it('fails closed before Jira mutation when the durable intent transaction fails', async () => {
    // The fixture plan expires on 2030-01-01, so the clock is fixed before that date.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-13T00:00:00.000Z') });
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
    const sandbox = new AllowlistedJiraExecutionAdapter(repo, jira); const service = new GovernanceService(repo, sandbox, policy, new ForgeGovernanceAuthorizer(sandbox));
    const plan = envelope(); await configureSandbox(actor, repo, jira); const diagnostic = await completeDiagnostic(store); await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
    await service.propose(actor, plan); const planHash = decisionDigest(plan); const approved = await service.approve(actor, plan.decisionId, 'replay-key-abcdefgh');
    const authorization = await prepareAuthorization(store, approved);
    store.failNext = true;
    await expect(service.execute(actor, plan.decisionId, planHash, 'b'.repeat(64), authorization)).rejects.toThrow('storage unavailable');
    expect(jira.calls).toBe(0);
  });

  it('rejects oversized durable decision records before a storage transaction', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never);
    const oversized = { envelope: { ...envelope(), tenantId: actor.tenantId, advisoryReferences: [{ issueKey: 'TGEXEC-1', interventionKind: 'x'.repeat(200_000) }] }, revision: 1 } as never;
    await expect(repo.transact(actor.tenantId, (tx) => tx.putDecision(oversized, null))).rejects.toMatchObject({ code: 'STORAGE_VALUE_LIMIT' });
    expect(store.rows.size).toBe(0);
  });

  it('measures bounded per-event ledger adapter throughput with a local storage fixture', async () => {
    const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never);
    const marks: Array<{ events: number; elapsedMs: number; heapDeltaBytes: number; rssDeltaBytes: number }> = [];
    const initialMemory = process.memoryUsage(); const start = performance.now();
    for (let i = 1; i <= 1000; i++) {
      await repo.transact(actor.tenantId, async (tx) => {
        const old = await tx.getLedger(); const hash = String(i).padStart(64, '0');
        const event = { sequence: old.sequence + 1, tenantId: actor.tenantId, decisionId: `bench-${i}`, operationId: null, actorAccountId: actor.accountId, eventType: 'BENCHMARK', occurredAt: new Date(0).toISOString(), policyVersion: 'p1', algorithmVersion: 'a1', inputHash: hash, planHash: hash, before: null, after: null, outcome: 'local-fixture', previousHash: old.headHash, eventHash: hash };
        await tx.putLedger({ tenantId: actor.tenantId, sequence: event.sequence, headHash: hash }, event, old.sequence);
      });
      if (i === 200 || i === 500 || i === 1000) {
        const memory = process.memoryUsage();
        marks.push({ events: i, elapsedMs: Number((performance.now() - start).toFixed(2)), heapDeltaBytes: memory.heapUsed - initialMemory.heapUsed, rssDeltaBytes: memory.rss - initialMemory.rss });
      }
    }
    console.info('GOVERNANCE_LOCAL_BENCHMARK', JSON.stringify({ environment: { node: process.version, platform: process.platform, arch: process.arch }, backend: 'in-memory conditional-transaction fixture; not Forge runtime', completedEvents: 1000, status: 'complete', marks }));
    expect((await repo.transact(actor.tenantId, (tx) => tx.getLedger())).sequence).toBe(1000);
  });
});

it('reopens a tenant-bound dual approval proposal and requires two distinct reviewers', async () => {
  const store = new FakeStorage(); const repo = new ForgeGovernanceRepository(store as never); const jira = new AdapterJira();
  await configureSandbox(actor, repo, jira);
  const diagnostic = await completeDiagnostic(store);
  await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
  const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira, true);
  const service = createForgeGovernanceService(repo, jira);
  const id = proposal.envelope.decisionId;
  expect(proposal.envelope).toMatchObject({ approvalMode: 'dual', policyOutcome: 'REQUIRE_DUAL_APPROVAL' });
  await expect(service.get({ ...actor, tenantId: 'another-tenant' }, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(service.approve(actor, id, 'proposer-cannot-approve')).rejects.toMatchObject({ code: 'SELF_APPROVAL_NOT_ALLOWED' });
  const first = { ...actor, accountId: 'first-reviewer' };
  const second = { ...actor, accountId: 'second-reviewer' };
  await service.approve(first, id, 'review-key-for-first');
  expect(await service.get(second, id)).toMatchObject({ status: 'PENDING_APPROVAL' });
  await expect(service.approve(first, id, 'new-key-for-same-reviewer')).rejects.toMatchObject({ code: 'REPLAY_OR_DUPLICATE_APPROVER' });
  await expect(service.approve(second, id, 'review-key-for-first')).rejects.toMatchObject({ code: 'REPLAY_OR_DUPLICATE_APPROVER' });
  await expect(service.execute(actor, id, proposal.decisionDigest, '7'.repeat(64))).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
  expect(jira.calls).toBe(0);
  const approved = await service.approve(second, id, 'review-key-for-second');
  expect(approved.status).toBe('APPROVED');
  expect(approved.approvals.map(item => item.accountId)).toEqual(['first-reviewer', 'second-reviewer']);
  jira.state.issueId = '7002';
  await expect(service.get(second, id)).rejects.toMatchObject({ code: 'PROPOSAL_UNAUTHORIZED' });
  expect(jira.calls).toBe(0);
});

describe('fenced execution through the production service and storage adapter', () => {
  async function fixture(withPolicy = true) {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-13T00:00:00.000Z') });
    const store = new FakeStorage();
    const repo = new ForgeGovernanceRepository(store as never);
    const jira = new AdapterJira();
    const service = createForgeGovernanceService(repo, jira);
    const roles = roleService(store);
    const reviewer = { ...actor, accountId: 'engineering-reviewer' };
    const role = 'engineering_reviewer' as const;
    await configureSandbox(actor, repo, jira);
    const diagnostic = await completeDiagnostic(store);
    await authorizeSandboxExecution(actor, repo, jira, diagnostic.service, diagnosticBinding, diagnostic.id);
    const proposal = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', repo, jira);
    const id = proposal.envelope.decisionId;
    const approved = await service.approve(actor, id, 'annotation-approval-phase-1');
    const updatePolicy = (expectedRevision: number | null) => roles.setPolicy(actor, {
      requiredRoles: [role], minDistinctApprovers: 1, maxApprovalTtlMs: 60_000, expectedRevision, idempotencyKey: `policy-key-${expectedRevision}`,
    });
    if (withPolicy) {
      await updatePolicy(null);
      await roles.assignRole(actor, { targetAccountId: reviewer.accountId, roles: [role], ttlMs: 90_000, expectedRevision: null, idempotencyKey: 'assignment-key-initial' });
      await roles.recordApproval(reviewer, subjectFacts(approved), { role, decision: 'approved', idempotencyKey: 'standing-approval-initial' });
    }
    const proof = await prepareAuthorization(store, approved);
    const execute = (key = 'f'.repeat(64)) => service.execute(actor, id, approved.decisionDigest, key, proof);
    return { store, repo, jira, service, roles, reviewer, role, approved, proof, id, execute, updatePolicy };
  }

  afterEach(() => vi.useRealTimers());

  it.each(['withdrawal', 'role revocation', 'policy revision', 'first policy'] as const)(
    'refuses an intent when %s commits before its conditional write', async (change) => {
      const f = await fixture(change !== 'first policy');
      f.store.beforeCommit = async writes => {
        if (!writes.some(row => row.recordType === 'decision' && row.payload.status === 'EXECUTING')) return;
        f.store.beforeCommit = undefined;
        if (change === 'withdrawal') {
          await f.roles.recordApproval(f.reviewer, subjectFacts(f.approved), { role: f.role, decision: 'revoked', idempotencyKey: 'withdraw-while-committing' });
        } else if (change === 'role revocation') {
          await f.roles.revokeRole(actor, { targetAccountId: f.reviewer.accountId, expectedRevision: 1, idempotencyKey: 'revoke-while-committing' });
        } else await f.updatePolicy(change === 'first policy' ? null : 1);
      };
      await expect(f.execute()).rejects.toThrow('conditional transaction conflict');
      expect(f.jira.calls).toBe(0);
      expect(await f.service.get(actor, f.id)).toMatchObject({ status: 'APPROVED', execution: null });
      expect((await f.repo.listAuditEvents(actor.tenantId, 0, 100)).events.some(event => event.eventType === 'EXECUTION_INTENT')).toBe(false);
    },
  );

  it('attaches the subject, tenant, actor, and digest to a non-transferable authorization', async () => {
    const f = await fixture();
    const base = [f.id, f.approved.decisionDigest, 'a'.repeat(64)] as const;
    for (const proof of [undefined, { ...f.proof, subject: { ...f.proof.subject, revision: f.proof.subject.revision - 1 } },
      { ...f.proof, subject: { ...f.proof.subject, digest: 'b'.repeat(64) } },
      { ...f.proof, actor: { ...actor, tenantId: 'other-tenant' } }, { ...f.proof, actor: f.reviewer }]) {
      await expect(f.service.execute(actor, ...base, proof)).rejects.toMatchObject({ code: 'AUTHORIZATION_FENCE_REQUIRED' });
    }
    expect(f.jira.calls).toBe(0);
  });

  it.each([-1, 0, 1])('enforces standing approval expiry at %i ms', async offset => {
    const f = await fixture();
    vi.setSystemTime(f.proof.validBefore + offset);
    if (offset < 0) await expect(f.execute()).resolves.toMatchObject({ status: 'EXECUTED' });
    else await expect(f.execute()).rejects.toMatchObject({ code: 'DECISION_EXPIRED' });
    expect(f.jira.calls).toBe(offset < 0 ? 1 : 0);
  });

  it('drops a reservation acknowledged at expiry before reaching the Jira stub', async () => {
    const f = await fixture();
    f.store.afterCommit = writes => {
      if (writes.some(row => row.recordType === 'dispatch' && row.payload.state === 'reserved')) vi.setSystemTime(f.proof.validBefore);
    };
    await expect(f.execute()).resolves.toMatchObject({ status: 'FAILED' });
    expect(f.jira.calls).toBe(0);
    expect([...f.store.rows.values()].some(row => row.recordType === 'dispatch' && row.payload.state === 'not-sent')).toBe(true);
    expect([...f.store.rows.values()].filter(row => row.recordType === 'dispatch-owner')).toHaveLength(0);
    await expect(f.execute()).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
  });

  it('requires the role fence again in the durable Jira reservation', async () => {
    const f = await fixture();
    f.store.beforeCommit = async writes => {
      if (!writes.some(row => row.recordType === 'dispatch')) return;
      f.store.beforeCommit = undefined;
      await f.roles.revokeRole(actor, { targetAccountId: f.reviewer.accountId, expectedRevision: 1, idempotencyKey: 'after-intent-revocation' });
    };
    await expect(f.execute()).resolves.toMatchObject({ status: 'FAILED' });
    expect(f.jira.calls).toBe(0);
    expect([...f.store.rows.values()].filter(row => row.recordType === 'dispatch')).toHaveLength(0);
  });

  it('blocks a not-yet-reserved dispatch when disable commits, and requires fresh approvals after reactivation', async () => {
    const f = await fixture();
    const policy = (await f.roles.getPolicy(actor))!;
    const draft = await f.roles.proposePolicyTransition(actor, { action: 'disable', expectedRevision: policy.revision, expectedPolicyDigest: policy.policyDigest, idempotencyKey: 'disable-while-reserving' });
    // A pending administrative request leaves the current policy active. Obtain fresh evidence after the request's audit append.
    const authorization = await prepareAuthorization(f.store, f.approved);
    f.store.beforeCommit = async writes => {
      if (!writes.some(row => row.recordType === 'dispatch')) return;
      f.store.beforeCommit = undefined;
      await f.roles.confirmPolicyTransition(policyPeer, { confirmationDigest: draft.confirmationDigest, expectedTransitionRevision: draft.revision, confirm: true, idempotencyKey: 'disable-confirm-reservation' });
    };
    await expect(f.service.execute(actor, f.id, f.approved.decisionDigest, 'd'.repeat(64), authorization)).resolves.toMatchObject({ status: 'FAILED' });
    expect(f.jira.calls).toBe(0);
    expect([...f.store.rows.values()].some(row => row.recordType === 'dispatch' || row.recordType === 'dispatch-owner')).toBe(false);
    await expect(prepareAuthorization(f.store, f.approved)).rejects.toMatchObject({ code: 'POLICY_DISABLED' });
    const disabled = (await f.roles.getPolicy(actor))!;
    const pending = await f.roles.proposePolicyTransition(actor, { action: 'reactivate', expectedRevision: disabled.revision, expectedPolicyDigest: disabled.policyDigest, idempotencyKey: 'reactivation-request' });
    await f.roles.confirmPolicyTransition(policyPeer, { confirmationDigest: pending.confirmationDigest, expectedTransitionRevision: pending.revision, confirm: true, idempotencyKey: 'reactivation-confirm' });
    await expect(prepareAuthorization(f.store, f.approved)).rejects.toMatchObject({ code: 'MULTIROLE_APPROVAL_REQUIRED' });
    const record = await f.service.get(actor, f.id);
    const stale = await f.roles.verifyApprovals(actor, subjectFacts(record));
    expect(stale.violations).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'POLICY_VERSION_MISMATCH' })]));
    await f.roles.recordApproval(f.reviewer, subjectFacts(record), { role: f.role, decision: 'approved', idempotencyKey: 'reactivation-fresh-signoff' });
    expect((await f.roles.verifyApprovals(actor, subjectFacts(record))).serverAuthorizationVerified).toBe(true);
    await expect(f.execute()).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
    expect(f.jira.calls).toBe(0);
  });

  it('can withdraw an existing sign-off while disabled and leaves no partial policy change on storage failure', async () => {
    const f = await fixture();
    const policy = (await f.roles.getPolicy(actor))!;
    const request = await f.roles.proposePolicyTransition(actor, { action: 'disable', expectedRevision: policy.revision, expectedPolicyDigest: policy.policyDigest, idempotencyKey: 'disable-before-store-failure' });
    const confirmation = { confirm: true as const, confirmationDigest: request.confirmationDigest, expectedTransitionRevision: request.revision, idempotencyKey: 'retry-failed-policy-transaction' };
    const before = structuredClone(f.store.rows);
    f.store.failNext = true;
    await expect(f.roles.confirmPolicyTransition(policyPeer, confirmation)).rejects.toThrow('storage unavailable');
    expect(f.store.rows).toEqual(before);
    await expect(f.roles.confirmPolicyTransition(policyPeer, confirmation)).resolves.toMatchObject({ revision: 2, active: false });
    const facts = subjectFacts(f.approved);
    const withdrawal = await f.roles.recordApproval(f.reviewer, facts, { role: f.role, decision: 'revoked', idempotencyKey: 'withdraw-while-disabled' });
    expect(withdrawal.decision).toBe('revoked');
    expect(await f.roles.verifyApprovals(actor, facts)).toMatchObject({
      serverAuthorizationVerified: false,
      recorded: [{ decision: 'approved', current: false }, { decision: 'revoked', current: false }],
    });
    expect((await f.roles.verifyAuditChain(actor)).valid).toBe(true);
    expect(f.jira.calls).toBe(0);
  });

  it('does not resurrect standing approval after revocation and regrant, including within the same millisecond', async () => {
    const f = await fixture();
    await f.roles.revokeRole(actor, { targetAccountId: f.reviewer.accountId, expectedRevision: 1, idempotencyKey: 'assignment-revocation' });
    await f.roles.assignRole(actor, { targetAccountId: f.reviewer.accountId, roles: [f.role], expectedRevision: 2, idempotencyKey: 'assignment-regrant' });
    const stale = await f.roles.verifyApprovals(actor, subjectFacts(f.approved));
    expect(stale.serverAuthorizationVerified).toBe(false);
    expect(stale.violations).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'ROLE_ASSIGNMENT_CHANGED' })]));
    await expect(f.execute()).rejects.toThrow('conditional transaction conflict');
    const fresh = await f.roles.recordApproval(f.reviewer, subjectFacts(f.approved), { role: f.role, decision: 'approved', idempotencyKey: 'assignment-fresh-approval' });
    expect(fresh.assignmentRevision).toBe(3);
    expect((await f.roles.verifyApprovals(actor, subjectFacts(f.approved))).serverAuthorizationVerified).toBe(true);
    expect(f.jira.calls).toBe(0);
  });

  it('lets one execution reserve and dispatch despite concurrent different replay keys', async () => {
    const f = await fixture();
    const race = await Promise.allSettled([f.execute(), f.execute('e'.repeat(64))]);
    expect(race.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(f.jira.calls).toBe(1);
    await expect(f.execute()).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
    expect([...f.store.rows.values()].filter(row => row.recordType === 'dispatch').map(row => row.payload.state)).toEqual(['acknowledged']);
  });

  it('preserves an ambiguous dispatch without claiming or replaying the Jira effect', async () => {
    const f = await fixture();
    f.jira.onPut = () => { throw new Error('response lost after Jira applied the label'); };
    await expect(f.execute()).resolves.toMatchObject({ status: 'EXECUTING', execution: { completedIssueKeys: [] } });
    expect(f.jira.state.fields.labels).toContain('teamguard-deferral-candidate');
    vi.setSystemTime(Date.now() + 30_001);
    await expect(f.service.reconcile(actor, f.id)).rejects.toMatchObject({ code: 'DISPATCH_OUTCOME_UNKNOWN' });
    await expect(f.service.rollback(actor, f.id, f.approved.decisionDigest)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(f.execute()).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
    expect(f.jira.calls).toBe(1);
  });

  it('reconciles an acknowledged dispatch after final persistence failure without sending again', async () => {
    const f = await fixture();
    f.store.beforeCommit = async writes => {
      if (writes.some(row => row.recordType === 'decision' && row.payload.status === 'EXECUTED')) throw new Error('result storage unavailable');
    };
    await expect(f.execute()).rejects.toThrow('result storage unavailable');
    f.store.beforeCommit = undefined;
    vi.setSystemTime(Date.now() + 30_001);
    await expect(f.service.reconcile(actor, f.id)).resolves.toMatchObject({ status: 'EXECUTED' });
    expect(f.jira.calls).toBe(1);
    const ledger = await f.repo.transact(actor.tenantId, tx => tx.getLedger());
    expect(verifyLedger(ledger, (await f.repo.listAuditEvents(actor.tenantId, 0, 100)).events).valid).toBe(true);
  });

  it('holds the immutable issue while an earlier Jira outcome is unknown', async () => {
    const f = await fixture(false);
    f.jira.onPut = () => { f.jira.state.fields.labels = ['before']; throw new Error('transport outcome unknown'); };
    await expect(f.execute()).resolves.toMatchObject({ status: 'EXECUTING' });
    expect(f.jira.calls).toBe(1);
    const second = await proposeGovernanceAnnotation(actor, 'TGEXEC-1', f.repo, f.jira);
    const approved = await f.service.approve(actor, second.envelope.decisionId, 'annotation-second-approval');
    const proof = await prepareAuthorization(f.store, approved);
    await expect(f.service.execute(actor, second.envelope.decisionId, second.decisionDigest, 'e'.repeat(64), proof))
      .resolves.toMatchObject({ status: 'FAILED' });
    expect(f.jira.calls).toBe(1);
    expect([...f.store.rows.values()].filter(row => row.recordType === 'dispatch-owner')).toHaveLength(1);
  });

  it('reconciles an acknowledged rollback after a failed final audit commit', async () => {
    const f = await fixture();
    const executed = await f.execute();
    expect(executed.status).toBe('EXECUTED');
    f.jira.labelOperationId = executed.execution?.operationId;
    f.store.beforeCommit = async writes => {
      if (writes.some(row => row.recordType === 'decision' && row.payload.status === 'ROLLED_BACK')) throw new Error('result storage unavailable');
    };
    await expect(f.service.rollback(actor, f.id, f.approved.decisionDigest)).rejects.toThrow('result storage unavailable');
    f.store.beforeCommit = undefined;
    vi.setSystemTime(Date.now() + 30_001);
    await expect(f.service.reconcile(actor, f.id)).resolves.toMatchObject({ status: 'ROLLED_BACK', rollbackStatus: 'verified' });
    expect(f.jira.calls).toBe(2);
    expect([...f.store.rows.values()].filter(row => row.recordType === 'dispatch-owner')).toHaveLength(0);
  });
});
