/** Additive, read-only robust decision analysis. Historical ADI and receipt contracts are untouched. */
import { graphInputOf, judgePlans, makeKernel, orderedPool, subsetsOf, validateIntelligenceInput, type IntelligenceInput, type PlanEval } from './intel-kernel.js';
import { perturbGraph, realizedParts, ROBUSTNESS_GRID, type Scenario } from './intel-robust.js';

// 1.1.0 (19 December 2026): a plan that cannot be carried out under a tested stress leaves the robust action set
// instead of stopping the whole analysis; stop reasons name the real cause. 1.0.0 was never deployed or exported.
// 1.2.0 (19 December 2026): explicit plan classes (ROBUST_ELIGIBLE, NOMINALLY_ELIGIBLE) and an ABSTAIN decision,
// a declared acceptance policy that names mandatory and diagnostic scenarios, and a complete search of every
// nominally eligible plan instead of a silent 12-plan cap. The required chance is still rechecked in every
// mandatory scenario: no threshold is relaxed. 1.1.0 was never deployed or exported either.
// 1.2.1 (19 December 2026, finding F1): adds the chance of meeting each plan's own date (after any proposed deadline
// move) beside the existing original-date chances. Additive only: every 1.2.0 figure, class and recommendation is unchanged.
export const DECISION_ASSURANCE_VERSION = 'king-decision-assurance.1.2.1';
/** The previous exported version. Its certificates are verified by recomputing with 1.2.1 and removing the added fields. */
export const LEGACY_DECISION_ASSURANCE_VERSION = 'king-decision-assurance.1.2.0';
/** Fields 1.2.1 adds to 1.2.0 results. Nothing else differs. */
export const ADDED_IN_1_2_1 = { plan: ['nominalPlanDateProbability', 'worstTestedPlanDateProbability'], scenario: ['planDateProbabilities'] } as const;

/** Mandatory scenarios decide robust eligibility. Diagnostic scenarios are reported but never decide it. */
export type ScenarioRole = 'mandatory' | 'diagnostic';
/** ROBUST_ELIGIBLE: meets every limit nominally and in every mandatory scenario, and can be carried out in every tested one.
 *  NOMINALLY_ELIGIBLE: meets every limit nominally but fails at least one of those conditions. Analysis and human review only. */
export type PlanClass = 'ROBUST_ELIGIBLE' | 'NOMINALLY_ELIGIBLE';
/** An explicit acceptance policy. Any declared scenario it does not list as diagnostic is mandatory. */
export interface AcceptancePolicy { id: string; diagnostic: string[] }
/** The shipped policy keeps every declared scenario mandatory, exactly as 1.0.0 and 1.1.0 rechecked them. */
export const DEFAULT_ACCEPTANCE_POLICY: Readonly<AcceptancePolicy> = Object.freeze({ id: 'king-acceptance.all-mandatory.1.0.0', diagnostic: Object.freeze([]) as unknown as string[] });

/** Three declared combined challenges added to the existing 17 single stresses. No exhaustive adversarial claim. */
const COMBINED: Scenario[][] = [
  [{ axis: 'estimate-scale', value: 1.25, label: 'Estimates 25% longer' }, { axis: 'critical-slip', value: 1.25, label: 'Critical tasks another 25% longer' }],
  [{ axis: 'estimate-spread', value: 1.5, label: 'Uncertainty 50% wider' }, { axis: 'critical-slip', value: 1.25, label: 'Critical tasks 25% longer' }],
  [{ axis: 'estimate-scale', value: 1.25, label: 'Estimates 25% longer' }, { axis: 'capacity-realized', value: 0.5, label: 'Half of requested speed-up realized' }],
];
export const scenarioLabel = (group: Scenario[]) => group.map(scenario => scenario.label).join(' + ');
/** Every declared scenario group, in the fixed evaluation order. */
export const DECLARED_SCENARIOS: Scenario[][] = [...ROBUSTNESS_GRID.map(scenario => [scenario]), ...COMBINED];

export interface AssurancePlan {
  /** nominalProbability, worst and best tested chances are for the ORIGINAL date, before any proposed deadline move. */
  id: string; label: string; classification: PlanClass; nominalProbability: number;
  /** Over the tested scenarios in which the plan could be carried out. */
  worstTestedProbability: number | null; bestTestedProbability: number | null;
  /** The chance of meeting the plan's own date (after any proposed deadline move). This is the chance the policy judges. */
  nominalPlanDateProbability: number; worstTestedPlanDateProbability: number | null;
  /** Null when the plan cannot be carried out in every tested scenario: these figures need the full aligned set. */
  cvarDays: number | null; maxRegretDays: number | null; meanLatenessDays: number | null; stableShare: number | null;
  scenarioCount: number; carriedOutInAllScenarios: boolean;
  /** Indices into testedScenarios where the plan cannot be carried out or fails a limit, split by scenario role. */
  failedMandatory: number[]; failedDiagnostic: number[];
  changeCount: number; reductionDays: number; scopeRetention: number; policyEligibleInAllScenarios: boolean;
  approvalRequired: 'human' | 'dual';
}
export interface SearchReport {
  /** Every subset of at most maxSetSize declared candidates is enumerated; the kernel caps the pool at 8 and the size at 3. */
  candidatePool: number; maxSetSize: number; enumeratedPlans: number; nominallyEligiblePlans: number;
  evaluatedPlans: number; scenarioEvaluations: number; reusedEvaluations: number; complete: boolean; statement: string;
}
export interface DecisionAssuranceResult {
  algorithmVersion: string; state: 'complete' | 'partial' | 'unavailable' | 'invalid-input'; reason: string | null;
  decision: 'ROBUST_ELIGIBLE' | 'ABSTAIN';
  acceptancePolicy: AcceptancePolicy;
  plans: AssurancePlan[]; recommendedId: string | null; nominalBestId: string | null; paretoIds: string[];
  evaluatedScenarios: number; skippedScenarios: number; evaluatedCandidates: number; skippedCandidates: number;
  /** Columns align with plans: probabilities, lateness and eligibility for plans[i] are at index i. Null: not carried out. */
  testedScenarios: Array<{ label: string; role: ScenarioRole; assumptions: Scenario[]; probabilities: Array<number | null>; planDateProbabilities: Array<number | null>; expectedLatenessDays: Array<number | null>; eligible: boolean[] }>;
  regretScenarioCount: number; search: SearchReport; requiredEvidence: string[];
  alpha: number; iterations: 1000; notes: string[];
}

/** Reject a malformed policy, and one that would leave no mandatory scenario. */
export function validateAcceptancePolicy(policy: unknown): string | null {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return 'The acceptance policy is malformed.';
  const { id, diagnostic } = policy as AcceptancePolicy;
  if (Object.keys(policy).length !== 2 || typeof id !== 'string' || !/^[a-z0-9][a-z0-9.-]{2,79}$/.test(id)) return 'The acceptance policy needs a plain identifier.';
  const known = new Set(DECLARED_SCENARIOS.map(scenarioLabel));
  if (!Array.isArray(diagnostic) || diagnostic.some(label => typeof label !== 'string' || !known.has(label)) || new Set(diagnostic).size !== diagnostic.length) return 'Every diagnostic scenario must be a distinct declared scenario.';
  if (diagnostic.length >= known.size) return 'At least one declared scenario must stay mandatory.';
  return null;
}

/** Empirical upper-tail CVaR: integrate the worst (1-alpha) mass, including fractional boundary observations. */
export function empiricalCvar(losses: ArrayLike<number>, alpha = 0.95): number {
  if (!Number.isFinite(alpha) || alpha < 0 || alpha >= 1 || losses.length < 1 || losses.length > 100_000) throw new Error('Invalid CVaR sample or confidence.');
  const sorted = Array.from(losses);
  if (sorted.some(loss => !Number.isFinite(loss) || loss < 0)) throw new Error('Losses must be finite nonnegative business days.');
  sorted.sort((a, b) => b - a);
  const mass = (1 - alpha) * sorted.length;
  const whole = Math.floor(mass);
  let total = 0;
  for (let i = 0; i < whole; i++) total += sorted[i];
  if (whole < sorted.length) total += (mass - whole) * sorted[whole];
  return total / mass;
}

/** Each row is an action, each column the same tested scenario. Units are expected business-day lateness. */
export function minimaxRegrets(losses: number[][], eligibility?: boolean[][]): number[] {
  if (!losses.length) return [];
  const width = losses[0].length;
  if (!width || losses.some(row => row.length !== width || row.some(value => !Number.isFinite(value) || value < 0))) throw new Error('Invalid aligned loss matrix.');
  if (eligibility && (eligibility.length !== losses.length || eligibility.some(row => row.length !== width || row.some(value => typeof value !== 'boolean')))) throw new Error('Invalid eligibility matrix.');
  const best = Array.from({ length: width }, (_, s) => {
    const feasible = losses.filter((_, action) => !eligibility || eligibility[action][s]).map(row => row[s]);
    if (!feasible.length) throw new Error('No admissible comparator in a scenario.');
    return Math.min(...feasible);
  });
  return losses.map(row => Math.max(...row.map((loss, s) => Math.max(0, loss - best[s]))));
}

/** No weighted aggregation: maximize worst chance and retained scope; minimize CVaR and requested interventions/capacity.
 *  Only ROBUST_ELIGIBLE plans take part, so a plan that fails a mandatory scenario can never dominate one that does not. */
export function robustPareto(plans: AssurancePlan[]): string[] {
  const robust = plans.filter(p => p.classification === 'ROBUST_ELIGIBLE');
  if (robust.some(p => p.worstTestedProbability === null || p.cvarDays === null)) throw new Error('A robust plan needs every aligned figure.');
  const objectives = (p: AssurancePlan) => [-p.worstTestedProbability!, p.cvarDays!, p.changeCount, p.reductionDays, -p.scopeRetention];
  return robust.filter(p => !robust.some(q => {
    if (q.id === p.id) return false;
    const a = objectives(q); const b = objectives(p);
    return a.every((value, i) => value <= b[i]) && a.some((value, i) => value < b[i]);
  })).map(plan => plan.id).sort();
}

/**
 * Every nominally admissible plan in the bounded enumeration is evaluated in every applicable declared scenario.
 * Loss is lateness against each scenario deadline before any candidate extension. Exogenous deadline shocks change that
 * comparison target; a plan extension cannot manufacture lower loss.
 * A partial scenario batch is discarded. An incomplete run cannot issue a recommendation.
 * Scenario policy eligibility (including the required chance) is rechecked in every scenario; mandatory scenarios decide
 * the plan class. Nothing is relaxed to obtain a recommendation: when no plan is ROBUST_ELIGIBLE the decision is ABSTAIN.
 */
export async function analyzeDecisionAssurance(input: IntelligenceInput, options: { budgetMs?: number; now?: () => number; acceptancePolicy?: AcceptancePolicy } = {}): Promise<DecisionAssuranceResult> {
  const now = options.now ?? (() => performance.now());
  const start = now(); const budget = options.budgetMs ?? 12_000;
  const policy = options.acceptancePolicy ?? DEFAULT_ACCEPTANCE_POLICY;
  const search: SearchReport = { candidatePool: 0, maxSetSize: 0, enumeratedPlans: 0, nominallyEligiblePlans: 0, evaluatedPlans: 0, scenarioEvaluations: 0, reusedEvaluations: 0, complete: false,
    statement: 'The search covers every subset of at most the declared set size drawn from the declared candidates. A recommendation is the best ROBUST_ELIGIBLE plan within that finite set and the declared scenarios; global optimality over all possible plans is not established.' };
  const result: DecisionAssuranceResult = { algorithmVersion: DECISION_ASSURANCE_VERSION, state: 'unavailable', reason: null, decision: 'ABSTAIN',
    acceptancePolicy: { id: typeof policy?.id === 'string' ? policy.id : '', diagnostic: Array.isArray(policy?.diagnostic) ? [...policy.diagnostic] : [] },
    plans: [], recommendedId: null, nominalBestId: null, paretoIds: [], evaluatedScenarios: 0, skippedScenarios: 0, evaluatedCandidates: 0, skippedCandidates: 0, testedScenarios: [],
    regretScenarioCount: 0, search, requiredEvidence: [], alpha: 0.95, iterations: 1000, notes: [
    'Read-only proposal analysis; existing human or distinct dual approvals remain required. This result never authorizes execution.',
    'CVaR is the empirical worst 5% of lateness draws, using equal weight for each evaluated scenario. Scenario weights are a test design, not probabilities of real futures.',
    'Regret compares expected lateness with the best policy-admissible action per scenario, against that scenario deadline before any candidate extension. The action set is the nominally admissible plans that can be carried out in every tested scenario. A scenario with no admissible action is left out of regret and counted. No global optimality or worst-case guarantee is established.',
    'ROBUST_ELIGIBLE plans meet every limit, including the required chance, nominally and in every mandatory scenario. NOMINALLY_ELIGIBLE plans are shown for analysis and human review only; they are never a robust recommendation.',
    'Simulation sampling uncertainty, evidence confidence, and scenario robustness are distinct. Forecast accuracy is uncalibrated.',
  ] };
  const problem = validateIntelligenceInput(input) ?? validateAcceptancePolicy(policy);
  if (problem || !Number.isFinite(budget) || budget <= 0 || budget > 18_000) return { ...result, state: 'invalid-input', reason: problem ?? 'Budget must be positive and at most 18 seconds.' };
  if (input.retrievalState !== 'complete' || input.graph.deadline === null) return { ...result, reason: 'Complete evidence and an explicit deadline are required for lateness analysis.' };
  // Preserve the hosted ceiling even though the historical local engine supports larger graphs.
  if (input.graph.issueKeys.length > 100) return { ...result, reason: 'Decision assurance supports at most 100 issues.' };
  const kernel = makeKernel(graphInputOf(input.graph), input.seed, input.scope);
  if (!kernel || kernel.baseDeadline === null) return { ...result, reason: 'A complete acyclic supported schedule is required.' };
  const nominal: PlanEval[] = [];
  const exhausted = () => now() - start >= budget;
  const pool = orderedPool(input.candidates);
  search.candidatePool = pool.length; search.maxSetSize = input.maxSetSize;
  for (const parts of subsetsOf(pool, input.maxSetSize)) {
    if (exhausted()) return { ...result, state: 'partial', reason: 'Budget ended during nominal evaluation; no recommendation.' };
    nominal.push(kernel.evaluate(parts, `plan-${String(nominal.length).padStart(2, '0')}`));
  }
  search.enumeratedPlans = nominal.length;
  const { judged } = await judgePlans(nominal, input);
  // Every nominally eligible plan is evaluated: the enumeration is at most 93 plans (8 candidates, sets of at most 3).
  const field = judged.filter(row => row.eligible).map(row => row.plan);
  search.nominallyEligiblePlans = field.length;
  if (!field.length) return { ...result, reason: 'No policy-admissible action exists. Valuation and recommendation are withheld.' };
  const diagnostic = new Set(policy.diagnostic);
  const scenarios = DECLARED_SCENARIOS.filter(group => group.every(scenario => field.some(plan => realizedParts(plan.parts, scenario).applicable)));
  // Phase 1: evaluate every plan in every scenario. Nothing is valued until all scenarios are in.
  const runs: Array<{ group: Scenario[]; role: ScenarioRole; deadline: number; evaluated: PlanEval[]; eligible: boolean[] }> = [];
  let stop: string | null = null;
  for (const scenarioGroup of scenarios) {
    if (exhausted()) { stop = 'Budget ended during scenario evaluation; no recommendation.'; break; }
    let graph = input.graph;
    for (const scenario of scenarioGroup) graph = perturbGraph(graph, scenario, input.criticalKeys);
    const shift = scenarioGroup.reduce((sum, scenario) => sum + (scenario.axis === 'deadline-shift' ? scenario.value : 0), 0);
    const stressed = kernel.stressed(graph.durationsByIssue, shift);
    if (!stressed || stressed.baseDeadline === null) { stop = `The scenario "${scenarioLabel(scenarioGroup)}" could not be modelled; no recommendation.`; break; }
    // Exact reuse: inside one scenario the kernel's draws depend only on the seed and the issue, so two plans whose
    // realized changes are identical (for example, every speed-up removed) have identical results. Order is preserved.
    const memo = new Map<string, PlanEval>();
    const evaluated: PlanEval[] = [];
    for (const plan of field) {
      if (exhausted()) break;
      const parts = scenarioGroup.reduce((parts, scenario) => realizedParts(parts, scenario).parts, plan.parts);
      const key = JSON.stringify(parts);
      const seen = memo.get(key);
      if (seen) { search.reusedEvaluations++; evaluated.push({ ...seen, id: plan.id }); continue; }
      const fresh = stressed.evaluate(parts, plan.id);
      memo.set(key, fresh); evaluated.push(fresh); search.scenarioEvaluations++;
    }
    if (evaluated.length !== field.length) { stop = 'Budget ended during scenario evaluation; no recommendation.'; break; }
    const judgedHere = await judgePlans(evaluated, input);
    if (exhausted()) { stop = 'Budget ended during policy evaluation; no recommendation.'; break; }
    runs.push({ group: scenarioGroup, role: diagnostic.has(scenarioLabel(scenarioGroup)) ? 'diagnostic' : 'mandatory', deadline: stressed.baseDeadline, evaluated, eligible: judgedHere.judged.map(row => row.eligible) });
  }
  result.evaluatedScenarios = runs.length;
  result.skippedScenarios = scenarios.length - runs.length;
  if (stop) return { ...result, state: 'partial', reason: stop, requiredEvidence: ['Rerun with enough computation budget to evaluate every eligible plan in every declared scenario.'] };
  if (!runs.length) return { ...result, state: 'partial', reason: 'No tested scenario applies to these plans. No recommendation.' };
  result.evaluatedCandidates = search.evaluatedPlans = field.length;
  search.complete = true;
  // Phase 2: value plans. Losses, probabilities and eligibility are aligned by plan and scenario.
  const carried = (plan: PlanEval) => !plan.refused && !!plan.completion && plan.completion.length === 1000;
  const lossRows = runs.map(run => run.evaluated.map(plan => carried(plan) ? Array.from(plan.completion!, days => Math.max(0, days - run.deadline)) : null));
  const means = lossRows.map(row => row.map(losses => losses ? losses.reduce((sum, x) => sum + x, 0) / losses.length : null));
  result.testedScenarios = runs.map((run, s) => ({ label: scenarioLabel(run.group), role: run.role, assumptions: run.group.map(scenario => ({ ...scenario })),
    probabilities: run.evaluated.map(plan => carried(plan) ? plan.chanceOriginal! : null),
    planDateProbabilities: run.evaluated.map(plan => carried(plan) ? plan.chancePlan! : null), expectedLatenessDays: means[s], eligible: [...run.eligible] }));
  const everywhere = field.map((_, i) => runs.every(run => carried(run.evaluated[i])));
  const kept = field.map((_, i) => i).filter(i => everywhere[i]);
  // Regret over the action set; a scenario with no admissible kept action has no comparator and is left out.
  const comparable = runs.map((run, s) => kept.some(i => run.eligible[i]) ? s : -1).filter(s => s >= 0);
  result.regretScenarioCount = comparable.length;
  const regrets = kept.length && comparable.length
    ? minimaxRegrets(kept.map(i => comparable.map(s => means[s][i]!)), kept.map(i => comparable.map(s => runs[s].eligible[i])))
    : [];
  const wins = field.map(() => 0);
  for (const s of comparable) {
    const best = Math.min(...kept.filter(i => runs[s].eligible[i]).map(i => means[s][i]!));
    for (const i of kept) if (runs[s].eligible[i] && means[s][i] === best) wins[i]++;
  }
  result.plans = field.map((plan, i) => {
    const probabilities = runs.flatMap(run => carried(run.evaluated[i]) ? [run.evaluated[i].chanceOriginal!] : []);
    const planDate = runs.flatMap(run => carried(run.evaluated[i]) ? [run.evaluated[i].chancePlan!] : []);
    const failed = runs.map((run, s) => !carried(run.evaluated[i]) || !run.eligible[i] ? s : -1).filter(s => s >= 0);
    const failedMandatory = failed.filter(s => runs[s].role === 'mandatory');
    const k = kept.indexOf(i);
    return { id: plan.id, label: plan.label,
      classification: everywhere[i] && !failedMandatory.length ? 'ROBUST_ELIGIBLE' as const : 'NOMINALLY_ELIGIBLE' as const,
      nominalProbability: plan.chanceOriginal!,
      worstTestedProbability: probabilities.length ? Math.min(...probabilities) : null, bestTestedProbability: probabilities.length ? Math.max(...probabilities) : null,
      nominalPlanDateProbability: plan.chancePlan!, worstTestedPlanDateProbability: planDate.length ? Math.min(...planDate) : null,
      cvarDays: everywhere[i] ? empiricalCvar(lossRows.flatMap(row => row[i]!)) : null,
      maxRegretDays: k >= 0 && comparable.length ? regrets[k] : null,
      meanLatenessDays: everywhere[i] ? means.reduce((sum, row) => sum + row[i]!, 0) / runs.length : null,
      stableShare: everywhere[i] ? wins[i] / runs.length : null,
      scenarioCount: probabilities.length, carriedOutInAllScenarios: everywhere[i],
      failedMandatory, failedDiagnostic: failed.filter(s => runs[s].role === 'diagnostic'),
      changeCount: plan.changeCount, reductionDays: plan.reductionDays, scopeRetention: plan.scopeRetention,
      policyEligibleInAllScenarios: !failed.length,
      approvalRequired: input.constraints.policy.requiredApproval === 'dual' ? 'dual' as const : 'human' as const };
  });
  result.nominalBestId = [...result.plans].sort((a, b) => b.nominalProbability - a.nominalProbability || a.id.localeCompare(b.id))[0].id;
  result.paretoIds = robustPareto(result.plans);
  for (const [i, plan] of result.plans.entries()) {
    if (!plan.carriedOutInAllScenarios) {
      const s = runs.findIndex(run => !carried(run.evaluated[i]));
      result.notes.push(`Not in the regret comparison: ${plan.label} cannot be carried out under "${result.testedScenarios[s].label}": ${runs[s].evaluated[i].refused ?? 'no completion sample'}`);
    }
  }
  result.state = 'complete';
  const robust = result.plans.filter(plan => plan.classification === 'ROBUST_ELIGIBLE')
    .sort((a, b) => (a.maxRegretDays ?? Infinity) - (b.maxRegretDays ?? Infinity) || b.worstTestedProbability! - a.worstTestedProbability! || a.cvarDays! - b.cvarDays! || a.id.localeCompare(b.id));
  if (robust.length) {
    result.decision = 'ROBUST_ELIGIBLE'; result.recommendedId = robust[0].id;
    return result;
  }
  // ABSTAIN: say which mandatory scenarios stop every plan, and what would be needed.
  const mandatory = runs.map((run, s) => run.role === 'mandatory' ? s : -1).filter(s => s >= 0);
  const blocking = mandatory.filter(s => !result.plans.some((plan, i) => everywhere[i] && runs[s].eligible[i]));
  const closest = [...result.plans].sort((a, b) => a.failedMandatory.length - b.failedMandatory.length || a.id.localeCompare(b.id))[0];
  result.reason = !mandatory.length
    ? 'No mandatory acceptance scenario applies to these plans. Abstain.'
    : `No plan is ROBUST_ELIGIBLE: every nominally eligible plan fails at least one of ${mandatory.length} mandatory scenarios. Abstain. Nominal alternatives are shown for analysis and human review only.`;
  const named = blocking.slice(0, 5).map(s => `Under "${result.testedScenarios[s].label}" (mandatory), no plan that can be carried out in every tested scenario meets every limit, including the required chance. A robust recommendation there needs better evidence (for example measured estimates), more capacity or a different change.`);
  if (blocking.length > 5) named.push(`${blocking.length - 5} more mandatory scenarios block every plan in the same way.`);
  if (!blocking.length && mandatory.length) named.push(`Each mandatory scenario has some passing plan, but no single plan passes all of them. The closest, ${closest.label}, fails ${closest.failedMandatory.length}.`);
  result.requiredEvidence = named;
  return result;
}
