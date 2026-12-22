/**
 * A complete, synthetic Decision Passport input for tests and for the local demo.
 *
 * Everything here is made up: three synthetic issues, a made-up policy, and a decision
 * history written by the real GovernanceService against an in-memory repository. Nothing
 * comes from Jira. A test result on this fixture says the code works on this data; it is
 * not a statement about real forecasts.
 */
import { analyzeGraph } from '../../../../src/quant/engine';
import { createMathReceipt } from '../../../../src/quant/phase3b';
import { compileKdpl } from '../../../../src/quant/kdpl';
import { reviewPlans, type ReviewInput } from '../../../../src/quant/policy-review';
import type { PolicyV1 } from '../../../../src/quant/phase4a';
import type { DecisionGraphInputV1 } from '../../../../src/quant/contracts';
import { GovernanceService, decisionDigest } from '../../../../src/governance/core';
import type { AuditEvent, AuditLedger, DecisionEnvelope, DecisionRecord, GovernanceActor, GovernanceRepository, JiraIssueState, TenantTransaction } from '../../../../src/governance/contracts';
import { buildPassport } from '../../../../src/passport/build';
import type { Candidate, FormalManifest } from '../../../../src/passport/spec';
import manifestJson from '../lib/formalAssurance.generated.json';

export const manifest = manifestJson as unknown as FormalManifest;
export const TENANT = 'tenant-fixture';
const capturedAt = '2026-12-12T09:00:00.000Z';

export const KDPL_SOURCE = `kdpl 1.0
policy team.release version 1.0.0 "Team release guardrails" {
  rule enough-chance "The plan is likely enough" {
    priority 300
    require chance.plan >= 70%
    otherwise "The chance is too low."
  }
  approval two-people "Two people approve" { when chance.plan < 90% require approvals.recorded >= 2 otherwise "Two people must approve." }
}`;

export async function makeReceipt(seed = 77) {
  const issues = ['BEN-1', 'BEN-2', 'BEN-3'].map((issueKey) => ({ issueKey, projectKey: 'BEN', summary: 'synthetic', status: 'Open', statusCategory: 'new' as const, priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live' as const, source: 'jira' as const, permissionMode: 'asUser' as const, fetchedAt: capturedAt, snapshotId: 'fixture' } }));
  const input: DecisionGraphInputV1 = {
    schemaVersion: '1.0.0', tenantSnapshotId: 'fixture', capturedAt, projectKeys: ['BEN'], issues,
    dependencies: [['BEN-1', 'BEN-2'], ['BEN-2', 'BEN-3']].map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks' as const, source: 'jira-issue-link' as const, assumptionId: null })),
    durationsByIssue: Object.fromEntries(issues.map((item) => [item.issueKey, { kind: 'triangular' as const, optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4, source: 'human-estimate' as const, assumptionId: `fixture:${item.issueKey}` }])),
    deadline: '2026-12-30T23:59:59.000Z',
  };
  const analysis = await analyzeGraph(input, { seed, retrieval: { state: 'complete', issueCount: 3, pageCount: 1, warning: null }, evidence: [] });
  return createMathReceipt(input, analysis, seed);
}

const limits: PolicyV1 = { schemaVersion: '1.0.0', minDeadlineProbability: 0.7, protectMandatoryScope: true, maxOvertimeDays: 2, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false };

export async function makeReview() {
  const compiled = compileKdpl(KDPL_SOURCE); if (!compiled.ok) throw new Error('fixture policy must compile');
  const plan = (id: string, chance: number) => ({ id, intervention: { kind: 'reduce-duration', issueKey: 'BEN-2', days: 1, rationale: 'x' }, outcome: { p50Days: 5, p80Days: 6, p95Days: 8, deadlineProbability: chance }, adjustedDeadlineProbability: chance, originalDeadlineProbability: 0.5, affectedIssues: [{ issueKey: 'BEN-2' }], overtimeDays: 0, costImpact: null, violations: [] });
  const input: ReviewInput = { plans: [plan('p1', 0.86), plan('p2', 0.6)], policy: limits, gate: null, scope: { 'BEN-1': 'unclassified', 'BEN-2': 'unclassified', 'BEN-3': 'unclassified' }, retrievalState: 'complete', live: true, ageHours: 1, organization: [compiled.policy] };
  const review = await reviewPlans(input);
  const candidates: Candidate[] = [['p1', 0.86], ['p2', 0.6]].map(([id, chance]) => ({ id: id as string, label: `Reduce BEN-2 by 1 day (${id})`, outcome: { p50Days: 5, p80Days: 6, p95Days: 8, deadlineProbability: chance as number } }));
  return { review, candidates };
}

/* ---------- a decision history written by the real service ---------- */
class MemoryRepository implements GovernanceRepository {
  readonly durable = true;
  records = new Map<string, DecisionRecord>(); ledger: AuditLedger = { tenantId: TENANT, sequence: 0, headHash: '0'.repeat(64) }; events: AuditEvent[] = []; claims = new Set<string>();
  async transact<T>(tenantId: string, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    const records = new Map([...this.records].map(([k, v]) => [k, structuredClone(v)])); const ledger = structuredClone(this.ledger); const events = [...this.events]; const claims = new Set(this.claims);
    const tx: TenantTransaction = {
      getDecision: async (id) => structuredClone(records.get(id) ?? null),
      putDecision: async (record, expected) => { if ((records.get(record.envelope.decisionId)?.revision ?? null) !== expected) throw new Error('revision conflict'); records.set(record.envelope.decisionId, structuredClone(record)); },
      claimReplayKey: async (key) => { const full = `${tenantId}:r:${key}`; if (claims.has(full)) return false; claims.add(full); return true; },
      claimIdempotencyKey: async (key) => { const full = `${tenantId}:i:${key}`; if (claims.has(full)) return false; claims.add(full); return true; },
      getLedger: async () => structuredClone(ledger),
      putLedger: async (next, event, expected) => { if (ledger.sequence !== expected) throw new Error('ledger conflict'); Object.assign(ledger, structuredClone(next)); events.push(structuredClone(event)); },
    };
    const result = await work(tx); this.records = records; this.ledger = ledger; this.events = events; this.claims = claims; return result;
  }
  async listAuditEvents(_tenant: string, after: number, limit: number) { const page = this.events.filter((event) => event.sequence > after).slice(0, limit); return { events: structuredClone(page), nextSequence: page.length === limit ? page[page.length - 1].sequence : null }; }
  async getSandboxConfiguration() { return null; }
  async setSandboxConfiguration() {}
  async validateConditionalTransactions() {}
}

const actor: GovernanceActor = { tenantId: TENANT, accountId: 'acct-proposer' };
const envelope = (dual: boolean, id = dual ? 'decision-dual' : 'decision-single'): DecisionEnvelope => ({
  schemaVersion: 'phase4b-decision-1.1.0', decisionId: id, proposalVersion: 1, tenantId: TENANT, proposedByAccountId: actor.accountId, actionKind: 'decision-plan',
  projectKeys: ['TGEXEC'], projectIds: ['10001'], issueKeys: ['TGEXEC-1'], issueIds: ['201'], snapshotId: 'snapshot-1', snapshotHash: 'a'.repeat(64),
  policyVersion: 'policy-1', policyHash: 'b'.repeat(64), algorithmVersion: 'algorithm-1', mathematicalEvidence: { engineVersion: 'engine-1', inputHash: 'c'.repeat(64), graphDigest: 'd'.repeat(64), state: 'complete', forecastProduced: true, warnings: [] },
  utilityAssumptions: { kind: 'none', units: null, description: 'none' }, policyOutcome: dual ? 'REQUIRE_DUAL_APPROVAL' : 'REQUIRE_APPROVAL', approvalMode: dual ? 'dual' : 'single',
  expiresAt: '2027-01-01T00:00:00.000Z', changes: [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'labels', before: ['old'], after: ['new'] }], advisoryReferences: [],
});

/** A single-approval decision that ran and was rolled back, and a dual-approval decision that was approved by two people. */
export async function makeHistory(extra = 0) {
  const repo = new MemoryRepository(); let time = Date.parse('2026-12-12T10:00:00Z');
  const state: JiraIssueState = { issueKey: 'TGEXEC-1', issueId: '201', projectKey: 'TGEXEC', projectId: '10001', updatedAt: '2026-12-12T09:00:00Z', fields: { labels: ['old'], priority: '2', duedate: null } };
  const jira = {
    enabled: true, isExecutionAuthorized: async () => true, hasPermission: async () => true, resolveProjectAsUser: async (_a: GovernanceActor, id: string) => ({ id, key: 'TGEXEC' }),
    readIssueAsUser: async () => structuredClone(state), readEditMetadataAsUser: async () => ({ fields: { labels: { editable: true, operations: ['set'] }, priority: { editable: true, operations: ['set'] }, duedate: { editable: true, operations: ['set'] } } }),
    updateFieldsAsUser: async (_a: GovernanceActor, _k: string, changes: Record<string, unknown>) => { Object.assign(state.fields, structuredClone(changes)); },
    addLabelAsUser: async (_a: GovernanceActor, _k: string, label: string) => { state.fields.labels = [...(state.fields.labels as string[]), label]; },
    removeLabelAsUser: async (_a: GovernanceActor, _k: string, label: string) => { state.fields.labels = (state.fields.labels as string[]).filter((item) => item !== label); },
  };
  const policy = (dual: boolean) => ({ version: 'policy-1', evaluate: () => ({ outcome: dual ? 'REQUIRE_DUAL_APPROVAL' as const : 'REQUIRE_APPROVAL' as const, policyHash: 'b'.repeat(64) }), allowsSelfApproval: (e: DecisionEnvelope) => e.approvalMode === 'single' });
  const service = (dual: boolean) => new GovernanceService(repo, jira as never, policy(dual), { isAuthorized: async () => true }, () => new Date(time));
  const tick = () => { time += 5_000; };
  const single = envelope(false); const s = service(false);
  await s.propose(actor, single); tick(); await s.approve(actor, single.decisionId, 'replay-key-single-01'); tick();
  await s.execute(actor, single.decisionId, decisionDigest(single), 'a'.repeat(64)); tick(); await s.rollback(actor, single.decisionId, decisionDigest(single)); tick();
  const dual = envelope(true); const d = service(true);
  await d.propose(actor, dual); tick(); await d.approve({ ...actor, accountId: 'acct-approver-2' }, dual.decisionId, 'replay-key-dual-0001'); tick(); await d.approve({ ...actor, accountId: 'acct-approver-3' }, dual.decisionId, 'replay-key-dual-0002');
  // Extra single-approval decisions, each proposed, approved, executed and rolled back. Used to size a large passport.
  for (let i = 0; i < extra; i++) {
    const more = envelope(false, `decision-x${String(i).padStart(4, '0')}`); const key = `replay-key-extra-${String(i).padStart(6, '0')}`;
    await s.propose(actor, more); tick(); await s.approve(actor, more.decisionId, key); tick();
    await s.execute(actor, more.decisionId, decisionDigest(more), i.toString(16).padStart(64, '0')); tick(); await s.rollback(actor, more.decisionId, decisionDigest(more)); tick();
  }
  const events = repo.events; const records = [...repo.records.values()].map(({ envelope: e, decisionDigest: digest, approvals }) => ({ envelope: e, decisionDigest: digest, approvals }));
  return { tenantId: TENANT, head: { sequence: repo.ledger.sequence, headHash: repo.ledger.headHash }, events, records };
}

export async function makePassport(overrides: Partial<Parameters<typeof buildPassport>[0]> = {}, extraDecisions = 0) {
  const [receipt, { review, candidates }, audit] = await Promise.all([makeReceipt(), makeReview(), makeHistory(extraDecisions)]);
  const inputs = { createdAt: '2026-12-17T12:00:00.000Z', receipt, assumptions: ['Durations are synthetic triangular estimates.'], kdplSource: KDPL_SOURCE, review, candidates, manifest, audit };
  return { passport: buildPassport({ ...inputs, ...overrides }), inputs };
}
