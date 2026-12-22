/**
 * The infinite-trace properties and the fairness each one needs.
 *
 * Safety properties are checked over the whole abstraction. Liveness properties
 * hold only under a stated fairness assumption, so each one is also run WITHOUT
 * it. The run without fairness is expected to fail with a lasso, and that failure
 * is the evidence that the assumption is doing real work.
 */
import { LIFECYCLE, type Family, type Transition } from '../../src/governance/temporal.ts';
import { checkProperty, emptinessByClosure, validateLasso, violatesAlwaysNot, violatesResponse, type Buchi, type Fairness } from './buchi.ts';
import { absKey, buildSystem, labels, weakFairness, type Abs, type Assumption, type SystemOptions } from './system.ts';

export interface PropertySpec {
  id: string; name: string; statement: string; kind: 'safety' | 'liveness';
  families: Family[];
  negation: (options: SystemOptions) => Buchi;
  fairness?: (options: SystemOptions) => Array<Fairness<Abs> & Assumption>;
  guards: string[];
}

const has = (name: string) => (l: ReadonlySet<string>) => l.has(name);
const expiry = (family: Family) => (family === 'plan' ? ['PLAN_EXPIRED'] : ['EXPIRED']);

export const PROPERTIES: PropertySpec[] = [
  { id: 'B1', name: 'Final statuses are absorbing', kind: 'safety', families: ['decision', 'plan'], guards: ['GovernanceService.*', 'PlanApprovalService.*'],
    statement: 'Once a decision is REJECTED, EXPIRED, ROLLED_BACK, FAILED or CONFLICT (plans: also APPROVED or STALE), no later event changes its status.',
    negation: () => violatesAlwaysNot('F escapedTerminal', has('escapedTerminal')) },
  { id: 'B2', name: 'No approval after a decision closed', kind: 'safety', families: ['decision', 'plan'], guards: ['planApprovalProblem', 'GovernanceService.approve'],
    statement: 'No approval is recorded once the decision is not waiting for approval.',
    negation: () => violatesAlwaysNot('F approvedAfterClosed', has('approvedAfterClosed')) },
  { id: 'B3', name: 'No execution without the required approvals', kind: 'safety', families: ['decision'], guards: ['GovernanceService.execute', 'approvalsMatchProposal'],
    statement: 'The status never reaches EXECUTING, EXECUTED or ROLLED_BACK with fewer approvals than the proposal requires.',
    negation: () => violatesAlwaysNot('F progressWithoutApproval', has('progressWithoutApproval')) },
  { id: 'B4', name: 'Rollback result follows a verified rollback', kind: 'safety', families: ['decision'], guards: ['GovernanceService.rollback', 'verifiedRollbackChanges'],
    statement: 'ROLLED_BACK is reached only after a rollback intent and a verified result.',
    negation: () => violatesAlwaysNot('F rolledBackWithoutVerifiedIntent', has('rolledBackWithoutVerifiedIntent')) },
  { id: 'B5', name: 'Rollback starts only from EXECUTED or PARTIAL', kind: 'safety', families: ['decision'], guards: ['verifiedRollbackChanges'],
    statement: 'A rollback intent is recorded only when the status is EXECUTED or PARTIAL.',
    negation: () => violatesAlwaysNot('F rollbackFromBadStatus', has('rollbackFromBadStatus')) },
  { id: 'L1', name: 'A pending decision is eventually closed or decided', kind: 'liveness', families: ['decision', 'plan'], guards: ['GovernanceService.approve', 'PlanApprovalService.approve', 'planApprovalProblem'],
    statement: 'Whenever a decision is waiting for approval, it later leaves that status.',
    negation: () => violatesResponse('F(pending ∧ G pending)', has('pending'), (l) => !l.has('pending')),
    fairness: (o) => [
      weakFairness(o, 'time-passes', ['TICK'], 'Time keeps moving: the approval window eventually closes.'),
      weakFairness(o, 'expiry-recorded', expiry(o.family), 'A closed window is eventually recorded as EXPIRED by the next approval or execution attempt.'),
    ] },
  { id: 'L2', name: 'Execution eventually settles', kind: 'liveness', families: ['decision'], guards: ['GovernanceService.execute', 'GovernanceService.reconcile'],
    statement: 'Whenever a decision is EXECUTING, it later reaches EXECUTED, FAILED, PARTIAL or CONFLICT.',
    negation: () => violatesResponse('F(executing ∧ G executing)', has('executing'), (l) => !l.has('executing')),
    fairness: (o) => [weakFairness(o, 'jira-answers', ['EXECUTION_RESULT', 'EXECUTION_RECONCILED'], 'Jira eventually answers, and an operator or the executing request records a decisive result.')] },
  { id: 'L3', name: 'A pending rollback eventually resolves', kind: 'liveness', families: ['decision'], guards: ['GovernanceService.rollback'],
    statement: 'Whenever a rollback intent is recorded, a rollback result is later recorded.',
    negation: () => violatesResponse('F(rollbackPending ∧ G rollbackPending)', has('rollbackPending'), (l) => !l.has('rollbackPending')),
    fairness: (o) => [weakFairness(o, 'rollback-completes', ['ROLLBACK_RESULT'], 'The rollback request that recorded the intent finishes and records its result.')] },
];

export interface PropertyOutcome {
  id: string; name: string; kind: 'safety' | 'liveness'; family: Family; required: number;
  withFairness: boolean; fairness: string[]; holds: boolean;
  productStates: number; productEdges: number;
  referenceAgrees: boolean; lassoValid: boolean | null;
  counterexample: null | { prefix: string[]; cycle: string[]; explanation: string };
}

const show = (s: Abs) => `${s.last}→${s.status}${s.rollback !== 'none' ? `[rollback ${s.rollback}]` : ''}${s.late ? ' (window closed)' : ''}`;

export function runProperty(spec: PropertySpec, options: SystemOptions, withFairness: boolean): PropertyOutcome {
  const system = buildSystem(options);
  const negation = spec.negation(options);
  const fairness = withFairness ? spec.fairness?.(options) ?? [] : [];
  const result = checkProperty(system, negation, fairness);
  const reference = emptinessByClosure(system, negation, fairness);
  const lassoProblem = result.lasso ? validateLasso(system, negation, fairness, result.lasso) : null;
  return {
    id: spec.id, name: spec.name, kind: spec.kind, family: options.family, required: options.required, withFairness, fairness: fairness.map((f) => f.id),
    holds: result.holds, productStates: result.productStates, productEdges: result.productEdges,
    referenceAgrees: reference === result.holds, lassoValid: result.lasso ? lassoProblem === null : null,
    counterexample: result.lasso ? {
      prefix: result.lasso.prefix.map(show), cycle: result.lasso.cycle.map(show),
      explanation: `After ${result.lasso.prefix.length} step(s) the run repeats ${result.lasso.cycle.length} state(s) forever${fairness.length ? ' while meeting every stated fairness assumption' : ' with no fairness assumed'}: ${spec.statement}`,
    } : null,
  };
}

export function runAllProperties(): PropertyOutcome[] {
  const out: PropertyOutcome[] = [];
  for (const family of ['decision', 'plan'] as Family[]) for (const required of [1, 2] as const) {
    const options: SystemOptions = { family, required };
    for (const spec of PROPERTIES.filter((p) => p.families.includes(family))) {
      out.push(runProperty(spec, options, true));
      if (spec.kind === 'liveness') out.push(runProperty(spec, options, false));
    }
  }
  return out;
}

/** Table mutations the Büchi checks must notice. */
export interface TableMutant { windowGuards?: boolean; id: string; description: string; family: Family; required: 1 | 2; table: Transition[]; expectViolated: string[] }
const row = (event: string, family: Family) => LIFECYCLE.find((r) => r.event === event && r.family === family)!;
const without = (family: Family, ...events: string[]) => LIFECYCLE.filter((r) => !(r.family === family && events.includes(r.event)));
export const TABLE_MUTANTS: TableMutant[] = [
  { id: 'approve-after-expiry', description: 'An expired decision can still record an approval.', windowGuards: false, family: 'decision', required: 1, expectViolated: ['B1', 'B2'],
    table: [...LIFECYCLE, { ...row('APPROVAL_RECORDED', 'decision'), from: ['EXPIRED'] }] },
  { id: 'execute-without-approval', description: 'Execution can start while the decision is still pending.', family: 'decision', required: 2, expectViolated: ['B3'],
    table: [...LIFECYCLE, { ...row('EXECUTION_INTENT', 'decision'), from: ['PENDING_APPROVAL'] }] },
  { id: 'rollback-from-conflict', description: 'A rollback can start from CONFLICT.', family: 'decision', required: 1, expectViolated: ['B5'],
    table: [...LIFECYCLE, { ...row('ROLLBACK_INTENT', 'decision'), from: ['CONFLICT'] }] },
  { id: 'plan-cannot-expire', description: 'Nothing records an expired plan.', family: 'plan', required: 1, expectViolated: ['L1'], table: without('plan', 'PLAN_EXPIRED') },
  { id: 'execution-cannot-settle', description: 'Execution has no decisive result.', family: 'decision', required: 1, expectViolated: ['L2'], table: without('decision', 'EXECUTION_RESULT', 'EXECUTION_RECONCILED') },
  { id: 'rollback-cannot-finish', description: 'A rollback intent has no result.', family: 'decision', required: 1, expectViolated: ['L3'], table: without('decision', 'ROLLBACK_RESULT') },
  { id: 'rejected-reopens', description: 'A rejected plan can be approved later.', windowGuards: false, family: 'plan', required: 1, expectViolated: ['B1', 'B2'],
    table: [...LIFECYCLE, { ...row('PLAN_APPROVAL_RECORDED', 'plan'), from: ['REJECTED'] }] },
];

export function runTableMutants() {
  return TABLE_MUTANTS.map((mutant) => {
    const options: SystemOptions = { family: mutant.family, required: mutant.required, table: mutant.table, windowGuards: mutant.windowGuards };
    const violated: string[] = [];
    for (const spec of PROPERTIES.filter((p) => p.families.includes(mutant.family))) {
      if (!runProperty(spec, options, true).holds) violated.push(spec.id);
    }
    return { id: mutant.id, description: mutant.description, family: mutant.family, expected: mutant.expectViolated, violated, killed: mutant.expectViolated.every((id) => violated.includes(id)) };
  });
}

/** Deterministic random systems and automata: the checker and the closure procedure must agree. */
export function runRandomReference(cases: number, seed = 20261217) {
  let x = seed >>> 0;
  const rand = () => { x = (x + 0x6d2b79f5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (n: number) => Math.floor(rand() * n);
  let agree = 0; let nonEmpty = 0; let lassoChecked = 0;
  const PROPS = ['p', 'q', 'r'];
  for (let i = 0; i < cases; i++) {
    const n = 2 + pick(5);
    const succ = Array.from({ length: n }, () => { const k = 1 + pick(3); return [...new Set(Array.from({ length: k }, () => pick(n)))]; });
    const label = Array.from({ length: n }, () => new Set(PROPS.filter(() => rand() < 0.5)));
    const system = { init: [0], succ: (s: number) => succ[s], key: String, label: (s: number) => label[s] };
    const m = 1 + pick(3);
    const edges = Array.from({ length: 2 + pick(5) }, () => { const need = PROPS.filter(() => rand() < 0.3); const forbid = PROPS.filter((p) => !need.includes(p) && rand() < 0.2); return { from: 'a' + pick(m), to: 'a' + pick(m), when: (l: ReadonlySet<string>) => need.every((p) => l.has(p)) && forbid.every((p) => !l.has(p)), text: `${need}/${forbid}` }; });
    const automaton: Buchi = { name: 'random', states: Array.from({ length: m }, (_, k) => 'a' + k), init: ['a0'], accepting: Array.from({ length: m }, (_, k) => 'a' + k).filter(() => rand() < 0.5), edges };
    const fairSets = Array.from({ length: pick(3) }, (_, k) => { const members = new Set(Array.from({ length: n }, (_, s) => s).filter(() => rand() < 0.5)); return { name: 'f' + k, assumption: '', holds: (s: number) => members.has(s) }; });
    const a = checkProperty(system, automaton, fairSets);
    const b = emptinessByClosure(system, automaton, fairSets);
    if (a.holds === b) agree++;
    if (!a.holds) { nonEmpty++; lassoChecked++; if (validateLasso(system, automaton, fairSets, a.lasso!) !== null) agree--; }
  }
  return { cases, agree, nonEmpty, lassoChecked, seed };
}
