import { describe, expect, it } from 'vitest';
import {
  appendAuditEvent, canonicalDigest, verifiedRollbackChanges, decisionDigest, GovernanceService, verifyLedger, verifyPagedTemporal,
} from '../../../src/governance/core';
import type {
  AuditLedger, DecisionEnvelope, DecisionRecord, GovernanceActor, GovernanceAuthorizer,
  GovernancePolicy, GovernanceRepository, JiraExecutionAdapter, JiraIssueState, TenantTransaction,
} from '../../../src/governance/contracts';

const actor: GovernanceActor = { tenantId: 'tenant-1', accountId: 'approver-1' };
const envelope = (): DecisionEnvelope => ({
  schemaVersion: 'phase4b-decision-1.1.0', decisionId: 'decision-1', proposalVersion: 1, tenantId: actor.tenantId, proposedByAccountId: actor.accountId, actionKind: 'decision-plan',
  projectKeys: ['TGEXEC'], projectIds: ['10001'], issueKeys: ['TGEXEC-1'], issueIds: ['201'], snapshotId: 'snapshot-1', snapshotHash: 'a'.repeat(64),
  policyVersion: 'policy-1', policyHash: 'b'.repeat(64), algorithmVersion: 'algorithm-1', mathematicalEvidence: { engineVersion: 'engine-1', inputHash: 'c'.repeat(64), graphDigest: 'd'.repeat(64), state: 'computed', forecastProduced: true, warnings: [] }, utilityAssumptions: { kind: 'explicit', units: 'test', description: 'fixture' }, policyOutcome: 'REQUIRE_APPROVAL', approvalMode: 'single',
  expiresAt: '2030-01-01T00:00:00.000Z', changes: [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'labels', before: ['old'], after: ['new'] }], advisoryReferences: [],
});

class MemoryRepository implements GovernanceRepository {
  readonly durable = true;
  private records = new Map<string, DecisionRecord>();
  private ledgers = new Map<string, AuditLedger>();
  private events = new Map<string, AuditLedger['tenantId'] extends string ? import('../../../src/governance/contracts').AuditEvent[] : never>();
  private replayClaims = new Set<string>();
  private idempotencyClaims = new Set<string>();
  private sandbox = new Map<string, import('../../../src/governance/contracts').SandboxConfiguration>();
  async transact<T>(tenantId: string, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    const records = new Map([...this.records].map(([k, v]) => [k, structuredClone(v)]));
    const ledger = structuredClone(this.ledgers.get(tenantId) ?? { tenantId, sequence: 0, headHash: '0'.repeat(64) });
    const stagedEvents = [...(this.events.get(tenantId) ?? [])];
    const stagedReplay = new Set(this.replayClaims); const stagedIdempotency = new Set(this.idempotencyClaims);
    const tx: TenantTransaction = {
      getDecision: async (id) => structuredClone(records.get(id) ?? null),
      putDecision: async (r, expected) => { const current = records.get(r.envelope.decisionId); if ((current?.revision ?? null) !== expected) throw new Error('revision conflict'); records.set(r.envelope.decisionId, structuredClone(r)); },
      claimReplayKey: async (key) => { const full = `${tenantId}:replay:${key}`; if (stagedReplay.has(full)) return false; stagedReplay.add(full); return true; },
      claimIdempotencyKey: async (key) => { const full = `${tenantId}:idem:${key}`; if (stagedIdempotency.has(full)) return false; stagedIdempotency.add(full); return true; },
      getLedger: async () => structuredClone(ledger),
      putLedger: async (next, event, expected) => { if (ledger.sequence !== expected) throw new Error('ledger conflict'); Object.assign(ledger, structuredClone(next)); stagedEvents.push(structuredClone(event)); },
    };
    const result = await work(tx);
    this.records = records; this.ledgers.set(tenantId, ledger); this.events.set(tenantId, stagedEvents); this.replayClaims = stagedReplay; this.idempotencyClaims = stagedIdempotency;
    return result;
  }
  async listAuditEvents(tenantId: string, afterSequence: number, limit: number) { const events = (this.events.get(tenantId) ?? []).filter((event) => event.sequence > afterSequence).slice(0, limit); return { events: structuredClone(events), nextSequence: events.length === limit ? events.at(-1)!.sequence : null }; }
  async getSandboxConfiguration(tenantId: string) { return structuredClone(this.sandbox.get(tenantId) ?? null); }
  async setSandboxConfiguration(config: import('../../../src/governance/contracts').SandboxConfiguration, expected: number | null) { if ((this.sandbox.get(config.tenantId)?.revision ?? null) !== expected) throw new Error('sandbox revision conflict'); this.sandbox.set(config.tenantId, structuredClone(config)); }
  async validateConditionalTransactions() {}
}

class FakeJira implements JiraExecutionAdapter {
  enabled = true;
  state: JiraIssueState = { issueKey: 'TGEXEC-1', issueId: '201', projectKey: 'TGEXEC', projectId: '10001', updatedAt: '2026-01-01T00:00:00Z', fields: { labels: ['old'], priority: '2', duedate: null } };
  calls = 0;
  permission = true;
  editable = true;
  failUpdate = false;
  ambiguousAfterWrite = false;
  failReads = false;
  async isExecutionAuthorized() { return true; }
  async hasPermission() { return this.permission; }
  async resolveProjectAsUser(_actor: GovernanceActor, id: string) { return { id, key: 'TGEXEC' }; }
  async readIssueAsUser(_actor: GovernanceActor, key: string) { if (key !== this.state.issueKey || this.failReads) throw new Error('read unavailable'); return structuredClone(this.state); }
  async readEditMetadataAsUser() { return { fields: { labels: { editable: this.editable, operations: ['set'] }, priority: { editable: this.editable, operations: ['set'] }, duedate: { editable: this.editable, operations: ['set'] } } }; }
  async updateFieldsAsUser(_actor: GovernanceActor, _key: string, changes: Partial<JiraIssueState['fields']>) { this.calls++; if (this.failUpdate) throw new Error('fixture failure'); this.state.fields = { ...this.state.fields, ...structuredClone(changes) }; if (this.ambiguousAfterWrite) throw new Error('response lost after server applied update'); }
  async addLabelAsUser(_actor: GovernanceActor, _key: string, label: string) { this.calls++; this.state.fields.labels = [...this.state.fields.labels as string[], label]; }
  async removeLabelAsUser(_actor: GovernanceActor, _key: string, label: string) { this.calls++; this.state.fields.labels = (this.state.fields.labels as string[]).filter((item) => item !== label); }
}
const policy: GovernancePolicy = { version: 'policy-1', evaluate: () => ({ outcome: 'REQUIRE_APPROVAL', policyHash: 'b'.repeat(64) }), allowsSelfApproval: (decision) => decision.approvalMode === 'single' };
const authorizer: GovernanceAuthorizer = { isAuthorized: async () => true };
function setup(opts: { dual?: boolean; enabled?: boolean; now?: string } = {}) {
  const repo = new MemoryRepository(); const jira = new FakeJira(); jira.enabled = opts.enabled ?? true;
  const e = envelope(); if (opts.dual) { e.approvalMode = 'dual'; e.policyOutcome = 'REQUIRE_DUAL_APPROVAL'; }
  const effectivePolicy = opts.dual ? { ...policy, evaluate: () => ({ outcome: 'REQUIRE_DUAL_APPROVAL' as const, policyHash: 'b'.repeat(64) }) } : policy;
  let time = Date.parse(opts.now ?? '2026-01-01T00:00:00Z');
  const service = new GovernanceService(repo, jira, effectivePolicy, authorizer, () => new Date(time));
  return { repo, jira, e, service, advance: (milliseconds: number) => { time += milliseconds; } };
}

describe('Phase 4B governance core', () => {
  it('binds canonical digest to exact scope and proposed changes', async () => {
    const { e, service } = setup(); const proposed = await service.propose(actor, e);
    expect(proposed.decisionDigest).toBe(decisionDigest(e));
    expect(decisionDigest({ ...e, changes: [{ ...e.changes[0], after: ['other'] }] })).not.toBe(proposed.decisionDigest);
  });
  it('rejects invalid fields, unscoped issues and denied policy before approval', async () => {
    const { e, service } = setup(); e.changes[0].field = 'status' as never;
    await expect(service.propose(actor, e)).rejects.toMatchObject({ code: 'INVALID_CHANGE' });
    const second = setup(); second.e.policyOutcome = 'DENY';
    await expect(second.service.propose(actor, second.e)).rejects.toMatchObject({ code: 'POLICY_BLOCKED' });
    const badDate = setup(); badDate.e.changes = [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'duedate', before: null, after: '2026-02-31' }];
    await expect(badDate.service.propose(actor, badDate.e)).rejects.toMatchObject({ code: 'INVALID_CHANGE' });
  });
  it('rejects tenant mismatch and unauthorized approvers', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e);
    await expect(x.service.approve({ ...actor, tenantId: 'other' }, x.e.decisionId, 'replay-key-0000001')).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    const no = new GovernanceService(x.repo, x.jira, policy, { isAuthorized: async () => false });
    await expect(no.approve(actor, x.e.decisionId, 'replay-key-0000001')).rejects.toMatchObject({ code: 'APPROVAL_UNAUTHORIZED' });
  });
  it('requires two distinct accounts for dual approval and prevents replay', async () => {
    const x = setup({ dual: true }); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e);
    await expect(x.service.approve(actor, x.e.decisionId, 'replay-key-0000000')).rejects.toMatchObject({ code: 'SELF_APPROVAL_NOT_ALLOWED' });
    const first = await x.service.approve({ ...actor, accountId: 'approver-2' }, x.e.decisionId, 'replay-key-0000001'); expect(first.status).toBe('PENDING_APPROVAL');
    await expect(x.service.approve({ ...actor, accountId: 'approver-2' }, x.e.decisionId, 'replay-key-0000002')).rejects.toMatchObject({ code: 'REPLAY_OR_DUPLICATE_APPROVER' });
    const second = await x.service.approve({ ...actor, accountId: 'approver-3' }, x.e.decisionId, 'replay-key-0000003'); expect(second.status).toBe('APPROVED');
  });
  it('allows proposer self-approval only when current server policy explicitly permits a single approval', async () => {
    const allowed = setup(); await allowed.service.propose(actor, allowed.e);
    expect((await allowed.service.approve(actor, allowed.e.decisionId, 'replay-key-allowed-01')).status).toBe('APPROVED');
    const denied = setup(); await denied.service.propose(actor, denied.e);
    const strict = new GovernanceService(denied.repo, denied.jira, { ...policy, allowsSelfApproval: () => false }, authorizer);
    await expect(strict.approve(actor, denied.e.decisionId, 'replay-key-denied-01')).rejects.toMatchObject({ code: 'SELF_APPROVAL_NOT_ALLOWED' });
  });
  it('rechecks distinct approver identities at execution even if stored approval evidence is corrupted', async () => {
    const x = setup({ dual: true }); await x.service.propose(actor, x.e);
    await x.service.approve({ ...actor, accountId: 'approver-2' }, x.e.decisionId, 'replay-key-0000001');
    await x.service.approve({ ...actor, accountId: 'approver-3' }, x.e.decisionId, 'replay-key-0000002');
    await x.repo.transact(actor.tenantId, async (tx) => {
      const record = await tx.getDecision(x.e.decisionId); if (!record) throw new Error('decision missing');
      record.approvals[1].accountId = record.approvals[0].accountId;
      const expectedRevision = record.revision; record.revision += 1; await tx.putDecision(record, expectedRevision);
    });
    await expect(x.service.execute(actor, x.e.decisionId, decisionDigest(x.e), 'd'.repeat(64))).rejects.toMatchObject({ code: 'APPROVAL_INCOMPLETE' });
    expect(x.jira.calls).toBe(0);
  });
  it('blocks forged digests, policy drift and unavailable execution capability', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    await expect(x.service.execute(actor, x.e.decisionId, '0'.repeat(64), 'a'.repeat(64))).rejects.toMatchObject({ code: 'INVALID_CONFIRMATION' });
    const stalePolicy = new GovernanceService(x.repo, x.jira, { ...policy, version: 'policy-2' }, authorizer);
    await expect(stalePolicy.execute(actor, x.e.decisionId, digest, 'c'.repeat(64))).rejects.toMatchObject({ code: 'POLICY_OR_APPROVAL_STALE' });
    const disabled = setup({ enabled: false }); await disabled.service.propose(actor, disabled.e);
    await expect(disabled.service.execute(actor, disabled.e.decisionId, decisionDigest(disabled.e), 'a'.repeat(64))).rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
  });
  it('requires explicit editmeta, permissions and fresh before state immediately before execution', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    x.jira.state.fields.labels = ['human-edit'];
    await expect(x.service.execute(actor, x.e.decisionId, digest, 'a'.repeat(64))).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(x.jira.calls).toBe(0);
  });
  it('blocks denied permissions, non-editable fields, and expired approval', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    x.jira.permission = false;
    await expect(x.service.execute(actor, x.e.decisionId, digest, 'd'.repeat(64))).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    x.jira.permission = true; x.jira.editable = false;
    await expect(x.service.execute(actor, x.e.decisionId, digest, 'e'.repeat(64))).rejects.toMatchObject({ code: 'FIELD_NOT_EDITABLE' });
    const expired = setup({ now: '2031-01-01T00:00:00Z' }); await expired.service.propose(actor, expired.e);
    await expect(expired.service.approve(actor, expired.e.decisionId, 'replay-key-expired-01')).rejects.toMatchObject({ code: 'DECISION_EXPIRED' });
    const record = await expired.repo.transact(actor.tenantId, (tx) => tx.getDecision(expired.e.decisionId)); expect(record?.status).toBe('EXPIRED');
  });
  it('keeps ambiguous no-change outcomes executing until authorized reconciliation confirms failure', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    x.jira.failUpdate = true;
    const pending = await x.service.execute(actor, x.e.decisionId, digest, 'f'.repeat(64));
    expect(pending.status).toBe('EXECUTING'); expect(pending.execution?.failedIssueKeys).toEqual(['TGEXEC-1']);
    await expect(x.service.reconcile(actor, x.e.decisionId)).rejects.toMatchObject({ code: 'EXECUTION_STILL_PENDING' });
    x.advance(30_000);
    const recovered = await x.service.reconcile(actor, x.e.decisionId);
    expect(recovered.status).toBe('FAILED');
  });
  it('uses fresh Jira state to resolve a lost response and leaves unreadable state for reconciliation', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    x.jira.ambiguousAfterWrite = true;
    const verified = await x.service.execute(actor, x.e.decisionId, digest, '8'.repeat(64));
    expect(verified.status).toBe('EXECUTED'); expect(verified.actualAfter?.[0].fields.labels).toEqual(['new']);

    const y = setup(); await y.service.propose(actor, y.e); const secondDigest = decisionDigest(y.e); await y.service.approve(actor, y.e.decisionId, 'replay-key-0000002');
    y.jira.ambiguousAfterWrite = true;
    const originalUpdate = y.jira.updateFieldsAsUser.bind(y.jira);
    y.jira.updateFieldsAsUser = async (...args) => { try { await originalUpdate(...args); } finally { y.jira.failReads = true; } };
    const unresolved = await y.service.execute(actor, y.e.decisionId, secondDigest, '9'.repeat(64));
    expect(unresolved.status).toBe('EXECUTING');
    y.jira.failReads = false;
    y.advance(30_000);
    expect((await y.service.reconcile(actor, y.e.decisionId)).status).toBe('EXECUTED');
  });
  it('records intent before execution, verifies after-state, and performs scoped rollback', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    const done = await x.service.execute(actor, x.e.decisionId, digest, 'a'.repeat(64)); expect(done.status).toBe('EXECUTED');
    const rolled = await x.service.rollback(actor, x.e.decisionId, digest); expect(rolled.status).toBe('ROLLED_BACK'); expect(x.jira.state.fields.labels).toEqual(['old']);
    const ledger = await x.repo.transact(actor.tenantId, (tx) => tx.getLedger()); const storedEvents = (await x.repo.listAuditEvents(actor.tenantId, 0, 100)).events; expect(verifyLedger(ledger, storedEvents).valid).toBe(true);
  });
  it('fails rollback when a changed field was concurrently edited', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    await x.service.execute(actor, x.e.decisionId, digest, 'a'.repeat(64)); x.jira.state.fields.labels = ['human-edit'];
    await expect(x.service.rollback(actor, x.e.decisionId, digest)).rejects.toMatchObject({ code: 'ROLLBACK_CONFLICT' });
    expect(x.jira.state.fields.labels).toEqual(['human-edit']);
  });
  it('detects audit tampering, reordering, and internal deletion', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const ledger = await x.repo.transact(actor.tenantId, (tx) => tx.getLedger()); const events = (await x.repo.listAuditEvents(actor.tenantId, 0, 100)).events;
    expect(verifyLedger(ledger, events).valid).toBe(true);
    expect(verifyLedger(ledger, [{ ...events[0], outcome: 'edited' }]).valid).toBe(false);
    expect(verifyLedger(ledger, []).valid).toBe(false);
  });
  it('reconciles durable execution intent after a process interruption', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    await x.repo.transact(actor.tenantId, async (tx) => { const r = await tx.getDecision(x.e.decisionId); if (!r) throw Error(); r.status = 'EXECUTING'; r.execution = { operationId: 'op', idempotencyKey: 'key', confirmationDigest: digest, startedAt: '2026-01-01T00:00:00Z', snapshots: [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', updatedAt: x.jira.state.updatedAt, fields: { ...x.jira.state.fields } }], completedIssueKeys: [], failedIssueKeys: [] }; r.revision++; await tx.putDecision(r, r.revision - 1); });
    await expect(x.service.reconcile(actor, x.e.decisionId)).rejects.toMatchObject({ code: 'EXECUTION_STILL_PENDING' });
    x.advance(30_000);
    const recovered = await x.service.reconcile(actor, x.e.decisionId); expect(recovered.status).toBe('FAILED');
  });
  it('treats integrity digests as stable canonical hashes', () => { expect(canonicalDigest({ b: 2, a: 1 })).toBe(canonicalDigest({ a: 1, b: 2 })); });
});

it('rejects an already pending rollback before touching Jira again', async () => {
  const x = setup();
  const proposal = await x.service.propose(actor, x.e);
  await x.service.approve(actor, x.e.decisionId, 'pending-rollback-approval');
  await x.service.execute(actor, x.e.decisionId, proposal.decisionDigest, 'e'.repeat(64));
  await x.repo.transact(actor.tenantId, async tx => {
    const current = (await tx.getDecision(x.e.decisionId))!;
    current.rollbackStatus = 'pending';
    await tx.putDecision({ ...current, revision: current.revision + 1 }, current.revision);
  });
  await expect(x.service.rollback(actor, x.e.decisionId, proposal.decisionDigest)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect(x.jira.calls).toBe(1);
  expect(x.jira.state.fields.labels).toEqual(['new']);
});

it('rolls back only a verified applied field from partial execution, preserving the concurrent edit to the unapplied field', async () => {
  const x = setup();
  x.e.changes.push({ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'priority', before: '2', after: '3' });
  const proposal = await x.service.propose(actor, x.e);
  await x.service.approve(actor, x.e.decisionId, 'partial-approval-fixture');
  await x.service.execute(actor, x.e.decisionId, proposal.decisionDigest, 'a'.repeat(64));
  await x.repo.transact(actor.tenantId, async tx => {
    const current = (await tx.getDecision(x.e.decisionId))!;
    current.actualAfter![0].fields.priority = '2';
    current.status = 'PARTIAL';
    await tx.putDecision({ ...current, revision: current.revision + 1 }, current.revision);
  });
  x.jira.state.fields.priority = '9';
  const rolled = await x.service.rollback(actor, x.e.decisionId, proposal.decisionDigest);
  expect(rolled.status).toBe('ROLLED_BACK');
  expect(x.jira.state.fields).toMatchObject({ labels: ['old'], priority: '9' });
});

describe('Temporal verification of the stored audit trail', () => {
  it('accepts the history the real service wrote, reads only, and leaves the ledger untouched', async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    await x.service.execute(actor, x.e.decisionId, digest, 'a'.repeat(64)); await x.service.rollback(actor, x.e.decisionId, digest);
    const before = await x.repo.transact(actor.tenantId, (tx) => tx.getLedger()); const calls = x.jira.calls;
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.ledger.valid).toBe(true);
    // The saved record binds the approval count and expiry through the envelope digest that every event carries.
    expect(result.temporal).toMatchObject({ verdict: 'PASS', valid: true, violations: [], notVerified: [], decisions: [{ decisionId: 'decision-1', finalStatus: 'ROLLED_BACK', valid: true }] });
    expect(result.evidence).toMatchObject([{ decisionId: 'decision-1', status: 'BOUND', context: { requiredApprovals: 1, expiresAt: '2030-01-01T00:00:00.000Z' } }]);
    expect(result.temporal?.eventsChecked).toBe(before.sequence);
    expect(await x.repo.transact(actor.tenantId, (tx) => tx.getLedger())).toEqual(before);
    expect(x.jira.calls).toBe(calls);
  });
  it('reports an illegal sequence that has a valid hash chain, with a counterexample', async () => {
    const x = setup(); await x.service.propose(actor, x.e);
    const common = { decisionId: 'decision-1', operationId: null, actorAccountId: 'approver-1', occurredAt: '2026-01-01T00:00:10.000Z', policyVersion: 'policy-1', algorithmVersion: 'algorithm-1', inputHash: 'c'.repeat(64), planHash: 'a'.repeat(64), before: null, after: null };
    const head = (await x.repo.listAuditEvents(actor.tenantId, 0, 10)).events[0];
    await x.repo.transact(actor.tenantId, (tx) => appendAuditEvent(tx, { ...common, inputHash: head.inputHash, planHash: head.planHash, eventType: 'EXECUTION_INTENT', outcome: 'EXECUTING' }));
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.ledger.valid).toBe(true);
    expect(result.temporal?.verdict).toBe('VIOLATION');
    expect(result.temporal?.violations[0]).toMatchObject({ schemaVersion: 'king-temporal-counterexample-1', property: { code: 'APPROVAL_BYPASS' }, decisionId: 'decision-1' });
  });
  it('makes no order claim when the hash chain fails', async () => {
    const x = setup(); await x.service.propose(actor, x.e);
    const tampered = { ...x.repo, listAuditEvents: async (...args: [string, number, number]) => { const page = await x.repo.listAuditEvents(...args); return { ...page, events: page.events.map((event) => ({ ...event, outcome: 'edited' })) }; }, transact: x.repo.transact.bind(x.repo), durable: true } as GovernanceRepository;
    const result = await verifyPagedTemporal(tampered, actor.tenantId);
    expect(result.ledger.valid).toBe(false);
    expect(result.temporal).toBeNull();
  });
});

describe('Rollback after a write that landed on only one field of an issue', () => {
  // Regression for a mutation the bounded search could not see: its action set changes one field.
  // A write that lands on one field and not the other is recorded as CONFLICT, and a CONFLICT decision must never roll back.
  it('records CONFLICT and refuses rollback, even though one field still matches the post-state', async () => {
    const x = setup();
    x.e.changes = [
      { issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'labels', before: ['old'], after: ['new'] },
      { issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'priority', before: '2', after: '1' },
    ];
    x.jira.updateFieldsAsUser = async (_actor, _key, changes) => { x.jira.calls++; x.jira.state.fields = { ...x.jira.state.fields, labels: changes.labels ?? x.jira.state.fields.labels }; };
    await x.service.propose(actor, x.e); const digest = decisionDigest(x.e);
    await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    const done = await x.service.execute(actor, x.e.decisionId, digest, 'a'.repeat(64));
    expect(done.status).toBe('CONFLICT');
    expect(x.jira.state.fields).toMatchObject({ labels: ['new'], priority: '2' });
    const writes = x.jira.calls;
    await expect(x.service.rollback(actor, x.e.decisionId, digest)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(x.jira.calls).toBe(writes);
    expect(verifiedRollbackChanges(await x.repo.transact(actor.tenantId, (tx) => tx.getDecision(x.e.decisionId) as Promise<DecisionRecord>))).toEqual([]);
  });
});


describe('Saved decision records as temporal evidence', () => {
  /** A decision that went through propose, approve, execute and rollback. */
  const history = async () => {
    const x = setup(); await x.service.propose(actor, x.e); const digest = decisionDigest(x.e); await x.service.approve(actor, x.e.decisionId, 'replay-key-0000001');
    await x.service.execute(actor, x.e.decisionId, digest, 'a'.repeat(64)); await x.service.rollback(actor, x.e.decisionId, digest);
    return { ...x, digest };
  };
  const edit = async (x: Awaited<ReturnType<typeof history>>, change: (record: DecisionRecord) => void) => x.repo.transact(actor.tenantId, async (tx) => {
    const record = (await tx.getDecision(x.e.decisionId))!; change(record); await tx.putDecision({ ...record, revision: record.revision + 1 }, record.revision);
  });
  const failed = (result: Awaited<ReturnType<typeof verifyPagedTemporal>>) => result.evidence[0].checks.filter((check) => check.status !== 'BOUND').map((check) => check.name);

  it('stays NOT_VERIFIED, never PASS, when the saved record is unavailable', async () => {
    const x = await history();
    const blind = Object.assign(Object.create(x.repo), { transact: async (tenant: string, work: (tx: TenantTransaction) => Promise<unknown>) => x.repo.transact(tenant, (tx) => work({ ...tx, getDecision: async () => null })) }) as GovernanceRepository;
    const result = await verifyPagedTemporal(blind, actor.tenantId);
    expect(result.temporal).toMatchObject({ verdict: 'NOT_VERIFIED', valid: false, violations: [] });
    expect(failed(result)).toEqual(['RECORD']);
    expect(result.temporal!.notVerified.map((item) => item.check).sort()).toEqual(['APPROVAL_COUNT', 'EXPIRY']);
  });
  it('stays NOT_VERIFIED when a read of the records fails', async () => {
    const x = await history();
    const flaky = Object.assign(Object.create(x.repo), { transact: async (tenant: string, work: (tx: TenantTransaction) => Promise<unknown>) => x.repo.transact(tenant, (tx) => work({ ...tx, getDecision: async () => { throw new Error('storage unavailable'); } })) }) as GovernanceRepository;
    const result = await verifyPagedTemporal(flaky, actor.tenantId);
    expect(result.temporal?.verdict).toBe('NOT_VERIFIED');
  });
  it('rejects an envelope edited after the proposal, even when the stored digest is recomputed', async () => {
    const x = await history();
    await edit(x, (record) => { record.envelope.approvalMode = 'dual'; record.decisionDigest = decisionDigest(record.envelope); });
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.temporal?.verdict).toBe('NOT_VERIFIED');
    expect(failed(result)).toContain('DIGEST');
    expect(result.evidence[0].context).toBeNull();
  });
  it('rejects an envelope edited without recomputing the digest', async () => {
    const x = await history();
    await edit(x, (record) => { record.envelope.expiresAt = '2099-01-01T00:00:00.000Z'; });
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.temporal?.valid).toBe(false);
    expect(failed(result)).toContain('DIGEST');
  });
  it('rejects a record that belongs to another tenant', async () => {
    const x = await history();
    await edit(x, (record) => { record.envelope.tenantId = 'tenant-2'; });
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.temporal?.verdict).toBe('NOT_VERIFIED');
    expect(failed(result)).toEqual(['RECORD']);
  });
  it('rejects approvers that the ledger did not record', async () => {
    const x = await history();
    await edit(x, (record) => { record.approvals.push({ ...record.approvals[0], accountId: 'invented-approver' }); });
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.temporal?.verdict).toBe('NOT_VERIFIED');
    expect(failed(result)).toContain('APPROVAL_IDENTITIES');
  });
  it('rejects approval times that disagree with the ledger', async () => {
    const x = await history();
    await edit(x, (record) => { record.approvals[0].approvedAt = '2020-01-01T00:00:00.000Z'; });
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.temporal?.verdict).toBe('NOT_VERIFIED');
    expect(failed(result)).toContain('TIMESTAMPS');
  });
  it('ignores the mutable status and revision of the record', async () => {
    const x = await history();
    const before = await verifyPagedTemporal(x.repo, actor.tenantId);
    await edit(x, (record) => { record.status = 'APPROVED'; record.rollbackStatus = null; });
    const after = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(after.temporal).toEqual(before.temporal);
    expect(after.evidence).toEqual(before.evidence);
  });
  it('reports a violation, not a pass, when bound evidence shows an approval after expiry', async () => {
    const x = setup(); await x.service.propose(actor, x.e);
    const head = (await x.repo.listAuditEvents(actor.tenantId, 0, 10)).events[0];
    const late = '2031-01-01T00:00:00.000Z';
    await x.repo.transact(actor.tenantId, (tx) => appendAuditEvent(tx, { decisionId: 'decision-1', operationId: null, actorAccountId: 'approver-2', occurredAt: late, policyVersion: head.policyVersion, algorithmVersion: head.algorithmVersion, inputHash: head.inputHash, planHash: head.planHash, before: null, after: null, eventType: 'APPROVAL_RECORDED', outcome: 'APPROVED' }));
    await x.repo.transact(actor.tenantId, async (tx) => { const record = (await tx.getDecision('decision-1'))!; record.approvals.push({ accountId: 'approver-2', decisionDigest: record.decisionDigest, proposalRevision: 1, approvedAt: late, replayKey: 'k' }); await tx.putDecision({ ...record, revision: record.revision + 1 }, record.revision); });
    const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.evidence[0].status).toBe('BOUND');
    expect(result.temporal?.verdict).toBe('VIOLATION');
    expect(result.temporal?.valid).toBe(false);
  });
  it('writes nothing while reading the records', async () => {
    const x = await history(); const before = await x.repo.transact(actor.tenantId, (tx) => tx.getLedger());
    const written: string[] = [];
    const spy = Object.assign(Object.create(x.repo), { transact: async (tenant: string, work: (tx: TenantTransaction) => Promise<unknown>) => x.repo.transact(tenant, (tx) => work({ ...tx, putDecision: async () => { written.push('decision'); }, putLedger: async () => { written.push('ledger'); }, claimReplayKey: async () => { written.push('replay'); return true; }, claimIdempotencyKey: async () => { written.push('idempotency'); return true; } })) }) as GovernanceRepository;
    await verifyPagedTemporal(spy, actor.tenantId);
    expect(written).toEqual([]);
    expect(await x.repo.transact(actor.tenantId, (tx) => tx.getLedger())).toEqual(before);
  });
  it('returns only the parts of a record that the ledger binds, never its status or revision', async () => {
    const x = await history(); const result = await verifyPagedTemporal(x.repo, actor.tenantId);
    expect(result.records).toHaveLength(1);
    expect(Object.keys(result.records[0]).sort()).toEqual(['approvals', 'decisionDigest', 'envelope']);
    expect(result.events).toHaveLength(result.ledger.sequence);
    const broken = await verifyPagedTemporal(Object.assign(Object.create(x.repo), { listAuditEvents: async (...args: [string, number, number]) => { const page = await x.repo.listAuditEvents(...args); return { ...page, events: page.events.map((event) => ({ ...event, outcome: 'edited' })) }; } }) as GovernanceRepository, actor.tenantId);
    expect(broken).toMatchObject({ temporal: null, evidence: [], events: [], records: [] });
  });
});
