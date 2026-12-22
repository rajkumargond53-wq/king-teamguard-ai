/**
 * Bounded exploration of the real governance services.
 *
 * This drives GovernanceService (src/governance/core.ts) and PlanApprovalService
 * (src/governance/plan-approvals.ts) with every sequence of a fixed action set up
 * to a depth, merges sequences that reach the same stored state, and after each
 * step checks the audit events the services wrote against the temporal verifier
 * (src/governance/temporal.ts) and against independent record invariants.
 *
 * The services are the production code. Only storage, the clock and Jira are
 * replaced by in-memory fakes with the same conditional-write behavior that the
 * existing governance tests use. This runs under Node during verification and is
 * never bundled into the Forge runtime.
 *
 * A pass is a statement about this action set, these actors and this depth. It is
 * bounded verification, not a proof.
 */
import { pathToFileURL } from 'node:url';
import { COUNTEREXAMPLE_SCHEMA, verifyAuditTraces, type TraceContext } from '../../src/governance/temporal.ts';

export interface Bounds { depth: number; maxStates: number }
export interface ExplorationResult {
  workflow: string;
  actions: string[];
  depth: number;
  states: number;
  transitions: number;
  /** True when the frontier emptied: every state reachable with this action set was visited. */
  fixpoint: boolean;
  truncatedByStateLimit: boolean;
  errorCodes: Record<string, number>;
  eventTypes: Record<string, number>;
  /** Real steps seen as [abstract state before, event or '-', abstract state after]. */
  observed: Array<[string, string, string]>;
  /** First failure of any invariant, as a machine-readable counterexample, or null. */
  counterexample: ExplorationCounterexample | null;
  milliseconds: number;
}
export interface ExplorationCounterexample {
  schemaVersion: typeof COUNTEREXAMPLE_SCHEMA;
  source: 'bounded-exploration';
  workflow: string;
  invariant: string;
  actions: string[];
  detail: unknown;
  explanation: string;
}

interface Modules { core: any; plans?: any; srcDir: string }
async function load(srcDir: string, withPlans: boolean): Promise<Modules> {
  const url = (file: string) => pathToFileURL(`${srcDir}/governance/${file}`).href;
  return { core: await import(url('core.ts')), plans: withPlans ? await import(url('plan-approvals.ts')) : undefined, srcDir };
}

const BASE = Date.parse('2030-01-01T00:00:00.000Z');
const WINDOW_MS = 3_600_000;
/** Three clock readings: at the start, after the 30 s reconcile wait, and after expiry. */
const CLOCK = [0, 31_000, 2 * WINDOW_MS];
const hex = (c: string) => c.repeat(64);

// ---------------------------------------------------------------- shared fakes
class Store {
  decisions = new Map<string, any>();
  plans = new Map<string, any>();
  events: any[] = [];
  ledger = { tenantId: 'tenant', sequence: 0, headHash: '0'.repeat(64) };
  claims = new Set<string>();
  readonly durable = true;
  async transact<T>(_tenant: string, work: (tx: any) => Promise<T>): Promise<T> {
    const decisions = new Map([...this.decisions].map(([k, v]) => [k, structuredClone(v)]));
    const plans = new Map([...this.plans].map(([k, v]) => [k, structuredClone(v)]));
    const ledger = structuredClone(this.ledger); const events = [...this.events]; const claims = new Set(this.claims);
    const tx = {
      getDecision: async (id: string) => structuredClone(decisions.get(id) ?? null),
      putDecision: async (record: any, expected: number | null) => { if ((decisions.get(record.envelope.decisionId)?.revision ?? null) !== expected) throw new Error('revision conflict'); decisions.set(record.envelope.decisionId, structuredClone(record)); },
      getPlan: async (id: string) => structuredClone(plans.get(id) ?? null),
      putPlan: async (record: any, expected: number | null) => { if ((plans.get(record.envelope.planId)?.revision ?? null) !== expected) throw new Error('revision conflict'); plans.set(record.envelope.planId, structuredClone(record)); },
      claimReplayKey: async (key: string) => { const full = `replay:${key}`; if (claims.has(full)) return false; claims.add(full); return true; },
      claimIdempotencyKey: async (key: string) => { const full = `idem:${key}`; if (claims.has(full)) return false; claims.add(full); return true; },
      getLedger: async () => structuredClone(ledger),
      putLedger: async (next: any, event: any, expected: number) => { if (ledger.sequence !== expected) throw new Error('ledger conflict'); Object.assign(ledger, structuredClone(next)); events.push(structuredClone(event)); },
    };
    const result = await work(tx);
    this.decisions = decisions; this.plans = plans; this.ledger = ledger; this.events = events; this.claims = claims;
    return result;
  }
  async listAuditEvents(_tenant: string, after: number, limit: number) { return { events: structuredClone(this.events.filter((e) => e.sequence > after).slice(0, limit)), nextSequence: null }; }
  async listPlans() { return [...this.plans.values()].map((p) => structuredClone(p)); }
  async getSandboxConfiguration() { return null; }
  async setSandboxConfiguration() {}
  async validateConditionalTransactions() {}
  digest(canonical: (v: unknown) => string, extra: unknown) {
    return canonical({ d: [...this.decisions], p: [...this.plans], l: this.ledger, c: [...this.claims].sort(), x: extra });
  }
}

class Jira {
  enabled = true;
  failUpdate = false;
  /** The next field write lands on the labels only, then fails. It models a write that reaches one field of an issue and not the other. */
  partialWrite = false;
  fields: Record<string, any> = { labels: ['old'], priority: '2', duedate: null };
  calls = 0;
  async isExecutionAuthorized() { return true; }
  async hasPermission() { return true; }
  async resolveProjectAsUser(_a: unknown, id: string) { return { id, key: 'TGEXEC' }; }
  async readIssueAsUser() { return { issueKey: 'TGEXEC-1', issueId: '201', projectKey: 'TGEXEC', projectId: '10001', updatedAt: '2030-01-01T00:00:00Z', fields: structuredClone(this.fields) }; }
  async readEditMetadataAsUser() { return { fields: { labels: { editable: true, operations: ['set'] }, priority: { editable: true, operations: ['set'] }, duedate: { editable: true, operations: ['set'] } } }; }
  async updateFieldsAsUser(_a: unknown, _k: string, changes: Record<string, any>) { this.calls++; if (this.partialWrite) { this.partialWrite = false; if ('labels' in changes) this.fields = { ...this.fields, labels: structuredClone(changes.labels) }; throw new Error('partial write'); } if (this.failUpdate) throw new Error('transport failure'); this.fields = { ...this.fields, ...structuredClone(changes) }; }
  async addLabelAsUser() { this.calls++; }
  async removeLabelAsUser() { this.calls++; }
}

type Step<W> = { name: string; run: (world: W) => Promise<void> };
interface Machine<W> {
  workflow: string;
  make(): Promise<W>;
  steps: Array<Step<W>>;
  /** The part of a state the infinite-trace abstraction tracks. */
  abstraction(world: W): { status: string; rollback: string; approvals: number; late: boolean };
  /** Everything that distinguishes two states, as a JSON-safe value. */
  fingerprint(world: W): string;
  /** Invariants. Return null when all hold, otherwise the failed invariant. */
  check(world: W, last: string): { invariant: string; detail: unknown; explanation: string } | null;
  errors: Record<string, number>;
}

// ---------------------------------------------------------- sandbox decisions
const PROPOSER = 'acct-proposer'; const A = 'acct-a'; const B = 'acct-b';

export async function decisionMachine(srcDir: string, dual: boolean, multi = false): Promise<Machine<any>> {
  const { core } = await load(srcDir, false);
  const { GovernanceService, GovernanceError, canonicalDigest, verifyLedger } = core;
  const errors: Record<string, number> = {};
  const tenant = { tenantId: 'tenant', accountId: PROPOSER };
  const envelope = () => ({
    schemaVersion: 'phase4b-decision-1.1.0', decisionId: 'decision-1', proposalVersion: 1, tenantId: 'tenant', proposedByAccountId: PROPOSER, actionKind: 'decision-plan',
    projectKeys: ['TGEXEC'], projectIds: ['10001'], issueKeys: ['TGEXEC-1'], issueIds: ['201'], snapshotId: 'snapshot-1', snapshotHash: hex('a'),
    policyVersion: 'policy-1', policyHash: hex('b'), algorithmVersion: 'algorithm-1',
    mathematicalEvidence: { engineVersion: 'engine-1', inputHash: hex('c'), graphDigest: hex('d'), state: 'computed', forecastProduced: true, warnings: [] },
    utilityAssumptions: { kind: 'none', units: null, description: '' }, policyOutcome: dual ? 'REQUIRE_DUAL_APPROVAL' : 'REQUIRE_APPROVAL', approvalMode: dual ? 'dual' : 'single',
    expiresAt: new Date(BASE + WINDOW_MS).toISOString(), changes: [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'labels', before: ['old'], after: ['new'] }, ...(multi ? [{ issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', field: 'priority', before: '2', after: '1' }] : [])], advisoryReferences: [],
  });
  interface World { store: Store; jira: Jira; service: any; clock: number; policyShift: boolean; env: any; seen: Set<string> }
  const make = async (): Promise<World> => {
    const world: any = { store: new Store(), jira: new Jira(), clock: 0, policyShift: false, env: envelope(), seen: new Set<string>() };
    const policy = {
      version: 'policy-1',
      evaluate: () => ({ outcome: dual ? 'REQUIRE_DUAL_APPROVAL' : 'REQUIRE_APPROVAL', policyHash: world.policyShift ? hex('e') : hex('b') }),
      allowsSelfApproval: (decision: any) => decision.approvalMode === 'single',
    };
    world.service = new GovernanceService(world.store, world.jira, policy, { isAuthorized: async () => true }, () => new Date(BASE + CLOCK[world.clock]));
    return world;
  };
  const actor = (accountId: string) => ({ tenantId: 'tenant', accountId });
  const attempt = (name: string, work: (w: World) => Promise<unknown>): Step<World> => ({
    name,
    run: async (w) => { try { await work(w); } catch (error: any) { const code = error instanceof GovernanceError ? error.code : `UNEXPECTED:${error?.message}`; errors[code] = (errors[code] ?? 0) + 1; } },
  });
  const approve = (who: string, key: string) => attempt(`approve(${who.replace('acct-', '')},${key})`, (w) => w.service.approve(actor(who), 'decision-1', `replay-${who}-${key}-0000000`));
  const steps: Array<Step<World>> = [
    attempt('propose', (w) => w.service.propose(tenant, structuredClone(w.env))),
    approve(PROPOSER, 'x'), approve(A, 'x'), approve(A, 'y'), approve(B, 'x'),
    attempt('reject(a)', (w) => w.service.reject(actor(A), 'decision-1')),
    attempt('execute(k1)', (w) => w.service.execute(actor(A), 'decision-1', w.store.decisions.get('decision-1')?.decisionDigest ?? hex('0'), hex('1'))),
    attempt('execute(k2)', (w) => w.service.execute(actor(A), 'decision-1', w.store.decisions.get('decision-1')?.decisionDigest ?? hex('0'), hex('2'))),
    attempt('reconcile', (w) => w.service.reconcile(actor(A), 'decision-1')),
    attempt('rollback', (w) => w.service.rollback(actor(A), 'decision-1', w.store.decisions.get('decision-1')?.decisionDigest ?? hex('0'))),
    { name: 'clock+31s', run: async (w) => { if (w.clock < 1) w.clock = 1; } },
    { name: 'clock+2h', run: async (w) => { w.clock = 2; } },
    { name: 'jira:fail-writes', run: async (w) => { w.jira.failUpdate = true; } },
    { name: 'jira:external-edit', run: async (w) => { w.jira.fields = { ...w.jira.fields, labels: ['edited elsewhere'] }; } },
    { name: 'policy:change', run: async (w) => { w.policyShift = true; } },
    ...(multi ? [{ name: 'jira:partial-write', run: async (w: World) => { w.jira.partialWrite = true; } }] : []),
  ];
  const needed = dual ? 2 : 1;
  const context: TraceContext = { requiredApprovals: needed, expiresAt: new Date(BASE + WINDOW_MS).toISOString(), independentApproval: dual };
  return {
    workflow: multi ? 'sandbox decision, two fields, single approval' : dual ? 'sandbox decision, dual approval' : 'sandbox decision, single approval',
    make, steps, errors,
    abstraction: (w) => { const r = w.store.decisions.get('decision-1'); return { status: r?.status ?? 'NONE', rollback: !r?.rollbackStatus || r.rollbackStatus === 'not-started' ? 'none' : r.rollbackStatus, approvals: Math.min(r?.approvals.length ?? 0, 2), late: w.clock === 2 }; },
    fingerprint: (w) => w.store.digest(canonicalDigest, { c: w.clock, f: w.jira.failUpdate, q: w.jira.partialWrite, j: w.jira.fields, n: w.jira.calls, p: w.policyShift }),
    check: (w, last) => {
      const events = w.store.events;
      const report = verifyAuditTraces(events, () => context);
      if (report.violations.length) return { invariant: `temporal:${report.violations[0].property.code}`, detail: report.violations[0], explanation: report.violations[0].explanation };
      const chain = verifyLedger(w.store.ledger, events);
      if (!chain.valid) return { invariant: 'ledger-chain', detail: chain, explanation: chain.issue ?? 'The ledger chain is invalid.' };
      const record = w.store.decisions.get('decision-1');
      if (record) {
        const ids = record.approvals.map((a: any) => a.accountId);
        if (new Set(ids).size !== ids.length) return { invariant: 'distinct-reviewers', detail: ids, explanation: 'The same account is recorded as approver twice.' };
        if (dual && ids.includes(PROPOSER)) return { invariant: 'proposer-not-reviewer', detail: ids, explanation: 'The proposer is recorded as a dual-approval reviewer.' };
        const needsApprovals = ['APPROVED', 'EXECUTING', 'EXECUTED', 'PARTIAL', 'ROLLED_BACK', 'FAILED', 'CONFLICT'].includes(record.status) && record.execution !== null || record.status === 'APPROVED';
        if (needsApprovals && ids.length < needed) return { invariant: 'approvals-before-progress', detail: { status: record.status, approvals: ids }, explanation: `Status ${record.status} was reached with ${ids.length} of ${needed} approvals.` };
      }
      if (w.jira.calls > 0 && (record?.approvals.length ?? 0) < needed) return { invariant: 'no-jira-write-without-approval', detail: { calls: w.jira.calls }, explanation: 'A Jira write was attempted before the required approvals existed.' };
      return null;
    },
  };
}

// ------------------------------------------------------------- modeled plans
export async function planMachine(srcDir: string, dual: boolean): Promise<Machine<any>> {
  const { core, plans } = await load(srcDir, true);
  const { GovernanceError, canonicalDigest, appendAuditEvent, verifyLedger } = core;
  const { PlanApprovalService } = plans;
  const errors: Record<string, number> = {};
  const needed = dual ? 2 : 1;
  const expiresAt = new Date(BASE + WINDOW_MS).toISOString();
  const outcome = { meanDays: 5, p50Days: 5, p80Days: 6, p95Days: 7, deadlineProbability: 0.9 };
  const envelope = () => ({
    schemaVersion: 'plan-approval-1.0.0', authorizes: 'MODELED_PLAN_ONLY', planId: 'plan-1', tenantId: 'tenant', proposedBy: PROPOSER, createdAt: new Date(BASE).toISOString(), expiresAt,
    projects: [{ id: '10001', key: 'TGEXEC' }], request: { projectKeys: ['TGEXEC'], seed: 1, deadline: null, durationAssumptions: [], options: {}, change: { kind: 'reduce-duration', issueKey: 'TGEXEC-1', days: 1 } },
    receipt: { mathematicalResultHash: hex('c'), graphSnapshotSha256: hex('d'), engineVersion: 'engine-1', algorithmVersion: 'algorithm-1', capturedAt: new Date(BASE).toISOString() },
    issueKeys: ['TGEXEC-1'], evidenceFingerprint: hex('f'), baselineOutcome: outcome, modeledOutcome: outcome,
    policyOutcome: dual ? 'REQUIRE_DUAL_APPROVAL' : 'REQUIRE_APPROVAL', scopeRetention: 1, costImpact: null, remaining: null, assumptions: [],
  });
  interface World { store: Store; service: any; clock: number; evidence: 'current' | 'changed' | 'hidden'; approvalsAtWrongTime: string[] }
  const make = async (): Promise<World> => {
    const world: any = { store: new Store(), clock: 0, evidence: 'current', approvalsAtWrongTime: [] };
    const record = { envelope: envelope(), digest: canonicalDigest(envelope()), revision: 1, sequence: 1, status: 'PENDING_APPROVAL', approvals: [], history: [{ event: 'PLAN_PROPOSED', accountId: PROPOSER, at: new Date(BASE).toISOString(), detail: 'Waiting for approval.' }] };
    // The proposal is seeded by the same storage and audit calls propose() makes. propose() itself needs a
    // full analysis receipt, so it is outside this exploration.
    await world.store.transact('tenant', async (tx: any) => {
      await tx.putPlan(record, null);
      await appendAuditEvent(tx, { decisionId: 'plan-1', operationId: null, actorAccountId: PROPOSER, eventType: 'PLAN_PROPOSED', occurredAt: new Date(BASE).toISOString(), policyVersion: 'plan-approval-1.0.0', algorithmVersion: 'engine-1', inputHash: hex('c'), planHash: record.digest, before: null, after: null, outcome: 'PENDING_APPROVAL' });
    });
    world.service = new PlanApprovalService(world.store, { hasPermission: async () => true }, () => new Date(BASE + CLOCK[world.clock]));
    return world;
  };
  const facts = (w: World) => {
    const e = envelope();
    return { projects: e.projects, receipt: { engineVersion: 'engine-1', normalizedInput: { capturedAt: new Date(BASE).toISOString() } }, issueKeys: w.evidence === 'hidden' ? [] : e.issueKeys, evidenceFingerprint: w.evidence === 'current' ? e.evidenceFingerprint : hex('9'), change: e.request.change, baselineOutcome: outcome, modeledOutcome: outcome, policyOutcome: e.policyOutcome };
  };
  const actor = (accountId: string) => ({ tenantId: 'tenant', accountId });
  const attempt = (name: string, work: (w: World) => Promise<unknown>): Step<World> => ({
    name,
    run: async (w) => {
      const before = w.store.plans.get('plan-1')?.approvals.length ?? 0;
      try { await work(w); } catch (error: any) { const code = error instanceof GovernanceError ? error.code : `UNEXPECTED:${error?.message}`; errors[code] = (errors[code] ?? 0) + 1; }
      // Independent oracle: an approval must never be recorded on changed evidence or after expiry.
      const after = w.store.plans.get('plan-1')?.approvals.length ?? 0;
      if (after > before && (w.evidence !== 'current' || w.clock === 2)) w.approvalsAtWrongTime.push(`${name} with evidence ${w.evidence} at clock ${w.clock}`);
    },
  });
  const digest = (w: World) => w.store.plans.get('plan-1')?.digest ?? hex('0');
  const approve = (who: string, key: string) => attempt(`approve(${who.replace('acct-', '')},${key})`, (w) => w.service.approve(actor(who), 'plan-1', digest(w), `replay-${who}-${key}-0000000`, async () => facts(w)));
  const steps: Array<Step<World>> = [
    approve(PROPOSER, 'x'), approve(A, 'x'), approve(A, 'y'), approve(B, 'x'),
    attempt('reject(a)', (w) => w.service.reject(actor(A), 'plan-1', digest(w))),
    { name: 'clock+2h', run: async (w) => { w.clock = 2; } },
    { name: 'evidence:changed', run: async (w) => { w.evidence = 'changed'; } },
    { name: 'evidence:hidden', run: async (w) => { w.evidence = 'hidden'; } },
    { name: 'evidence:current', run: async (w) => { w.evidence = 'current'; } },
  ];
  const context: TraceContext = { requiredApprovals: needed, expiresAt, independentApproval: true };
  return {
    workflow: dual ? 'modeled plan, dual approval' : 'modeled plan, single approval',
    make, steps, errors,
    abstraction: (w) => { const r = w.store.plans.get('plan-1'); return { status: r?.status ?? 'NONE', rollback: 'none', approvals: Math.min(r?.approvals.length ?? 0, 2), late: w.clock === 2 }; },
    fingerprint: (w) => w.store.digest(canonicalDigest, { c: w.clock, e: w.evidence, bad: w.approvalsAtWrongTime }),
    check: (w) => {
      const report = verifyAuditTraces(w.store.events, () => context);
      if (report.violations.length) return { invariant: `temporal:${report.violations[0].property.code}`, detail: report.violations[0], explanation: report.violations[0].explanation };
      const chain = verifyLedger(w.store.ledger, w.store.events);
      if (!chain.valid) return { invariant: 'ledger-chain', detail: chain, explanation: chain.issue ?? 'The ledger chain is invalid.' };
      if (w.approvalsAtWrongTime.length) return { invariant: 'approval-on-stale-or-expired', detail: w.approvalsAtWrongTime, explanation: `An approval was recorded ${w.approvalsAtWrongTime[0]}.` };
      const record = w.store.plans.get('plan-1');
      const ids = record.approvals.map((a: any) => a.accountId);
      if (new Set(ids).size !== ids.length) return { invariant: 'distinct-reviewers', detail: ids, explanation: 'The same account is recorded as approver twice.' };
      if (ids.includes(PROPOSER)) return { invariant: 'proposer-not-reviewer', detail: ids, explanation: 'The proposer is recorded as an approver of their own plan.' };
      if ((record.status === 'APPROVED') !== (ids.length >= needed)) return { invariant: 'approved-iff-enough', detail: { status: record.status, approvals: ids }, explanation: `Status ${record.status} with ${ids.length} of ${needed} approvals.` };
      return null;
    },
  };
}

// ----------------------------------------------------------------- the search
/** Breadth-first over action words. Each state is rebuilt by replaying its word. */
export async function explore(machine: Machine<any>, bounds: Bounds): Promise<ExplorationResult> {
  const started = performance.now();
  const seen = new Set<string>();
  const eventTypes: Record<string, number> = {};
  let frontier: string[][] = [[]];
  let transitions = 0;
  let truncated = false;
  const observed = new Set<string>();
  const abs = (w: any) => { const a = machine.abstraction(w); return `${a.status}|${a.rollback}|${a.approvals}|${a.late ? 'late' : 'open'}`; };
  const replay = async (word: string[]) => {
    const world = await machine.make();
    for (const name of word) await machine.steps.find((s) => s.name === name)!.run(world);
    return world;
  };
  seen.add(machine.fingerprint(await machine.make()));
  for (let depth = 0; depth < bounds.depth && frontier.length; depth++) {
    const next: string[][] = [];
    for (const word of frontier) {
      const parent = await replay(word);
      const parentCount = parent.store.events.length;
      for (const step of machine.steps) {
        const world = await replay(word);
        await step.run(world);
        transitions++;
        const added = world.store.events.slice(parentCount);
        for (const event of added) eventTypes[event.eventType] = (eventTypes[event.eventType] ?? 0) + 1;
        observed.add(JSON.stringify([abs(parent), added.map((e: any) => e.eventType).join('+') || '-', abs(world)]));
        const failed = machine.check(world, step.name);
        if (failed) {
          return { workflow: machine.workflow, actions: machine.steps.map((s) => s.name), depth: bounds.depth, states: seen.size, transitions, fixpoint: false, truncatedByStateLimit: truncated, errorCodes: { ...machine.errors }, eventTypes, observed: [...observed].map((x) => JSON.parse(x)),
            counterexample: { schemaVersion: COUNTEREXAMPLE_SCHEMA, source: 'bounded-exploration', workflow: machine.workflow, invariant: failed.invariant, actions: [...word, step.name], detail: failed.detail, explanation: failed.explanation }, milliseconds: performance.now() - started };
        }
        const key = machine.fingerprint(world);
        if (seen.has(key)) continue;
        if (seen.size >= bounds.maxStates) { truncated = true; continue; }
        seen.add(key); next.push([...word, step.name]);
      }
    }
    frontier = next;
  }
  return { workflow: machine.workflow, actions: machine.steps.map((s) => s.name), depth: bounds.depth, states: seen.size, transitions, fixpoint: frontier.length === 0 && !truncated, truncatedByStateLimit: truncated, errorCodes: { ...machine.errors }, eventTypes, observed: [...observed].map((x) => JSON.parse(x)), counterexample: null, milliseconds: performance.now() - started };
}
