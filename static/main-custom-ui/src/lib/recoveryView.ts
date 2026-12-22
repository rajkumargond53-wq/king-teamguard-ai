import type { Link } from '../../../../src/quant/gate';
import { deadlineMove, describeIntervention, interpretDecision, type Interpretation } from '../../../../src/quant/interpretation';
import { unpackReview } from '../../../../src/quant/policy-pack';
import { permitted } from '../../../../src/quant/symbolic';
import type { DecisionAnalysisResponseV1 } from '../types';
import { buildPolicyView, type PolicyView } from './policyView';

/** Reads the optimizer result for display. Every number here was returned by the engine. */
export type Outcome = { meanDays: number; p50Days: number; p80Days: number; p95Days: number; deadlineProbability: number | null };
export type SingleChange =
  | { kind: 'reduce-duration'; issueKey: string; days: number; rationale: string }
  | { kind: 'unblock-dependency'; predecessor: string; successor: string; rationale: string }
  | { kind: 'adjust-deadline'; businessDays: number; rationale: string }
  | { kind: 'defer-scope'; issueKeys: string[]; rationale: string }
  | { kind: 'resource-reallocation'; issueKey: string; days: number; rationale: string };
export type Intervention = SingleChange | { kind: 'combined'; interventions: SingleChange[]; rationale: string };
export type Plan = {
  id: string; intervention: Intervention | null; outcome: Outcome;
  /** Chance against the date before any deadline move. */
  originalDeadlineProbability?: number | null;
  costImpact: number | null; scopeRetention: number;
  affectedIssues: Array<{ issueKey: string }>; policy: { outcome: string; reasons: string[] };
};
export type OptimizerResult = {
  state: string; reason?: string; evaluatedPlans?: Plan[]; skippedDetails?: Array<{ id: string; reason: string }>;
  policyRecommendation?: { id: string; outcome: string; requiresHumanApproval: boolean } | null;
  evidence?: { digest: string; hashKind: string; costEvidence?: { currency: string; amount: number } | null };
};
/** What a search can honestly claim about its own coverage. */
export type SearchStatus = { state: 'complete' | 'partial' | 'insufficient-evidence'; label: string; detail: string };
export type Alternative = Plan & { label: string; /** Links this plan removes without a recorded reason. */ needsConfirmation: Link[]; basis: string; tradeOff: string; meetsPolicy: boolean; probabilityPoints: number | null; p80Change: number };
export type RecoveryView = {
  analysis: DecisionAnalysisResponseV1; target: number | null; baseline: Plan; alternatives: Alternative[];
  /** Policy-admissible plan chosen by the optimizer. Null when none qualifies or the baseline itself is best. */
  recommended: Alternative | null; baselineRecommended: boolean;
  /** Best measured alternative, shown as information when nothing qualifies. */
  closest: Alternative | null;
  /** Combinations that were simulated as a whole. Null when they were not requested. */
  combined: { plans: Alternative[]; recommended: Alternative | null; withheldReason: string | null; refused: Array<{ id: string; reason: string }>; complete: boolean; digest: string | null } | null;
  /** The shared reading of this search. Every page takes its advice from here. */
  decision: Interpretation;
  /** The one plan to put forward for review: a qualifying combination, or the single change. */
  plan: Alternative | null;
  /** Improves the result although no change is needed. Never a recommendation. */
  optional: Alternative | null;
  /** Only a later date met the limits on its own, and a combination keeps the date. */
  onlyLaterDate: boolean;
  complete: boolean; skipped: Array<{ id: string; reason: string }>; digest: string | null;
  /** Would have been recommended if its overlap were confirmed. */
  heldBack: Alternative | null;
  search: SearchStatus; gateDigest: string | null;
  /** The rules, checked for every tested plan. Null for results saved before this check existed. */
  policy: PolicyView | null;
};

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;
/** "Complete" covers the listed candidates only. It never means every possible plan. */
export function describeSearch(tested: { singles: number; combinations: number }, notTested: number, stopped: boolean): SearchStatus {
  const ran = `${count(tested.singles, 'single change')} and ${count(tested.combinations, 'combination')} were simulated`;
  if (!tested.singles) return { state: 'insufficient-evidence', label: 'Insufficient evidence', detail: 'No change could be simulated with the current evidence and options, so nothing can be concluded about recovery.' };
  if (stopped) return { state: 'partial', label: 'Partial search', detail: `${ran} before the search stopped. A better plan may be among the untested ones.` };
  return { state: 'complete', label: 'Complete search', detail: `${ran}${notTested ? `, and ${notTested} ${notTested === 1 ? 'was' : 'were'} refused` : ''}. The search covers these candidates only.` };
}

/** Which date a plan's headline chance is measured against, and how it does on both. */
export function deadlineBasis(plan: Pick<Plan, 'intervention' | 'outcome' | 'originalDeadlineProbability'>, target: number | null) {
  const moved = deadlineMove(plan.intervention) > 0;
  const original = moved ? plan.originalDeadlineProbability ?? null : plan.outcome.deadlineProbability;
  const proposed = plan.outcome.deadlineProbability;
  const meets = (value: number | null) => target === null || value === null ? null : value >= target;
  return { moved, original, proposed, meetsOriginal: meets(original), meetsProposed: meets(proposed) };
}

// Rovo uses the same wording, so these live beside the engine.
export { deadlineMove, describeIntervention };
export const percent = (value: number | null) => value === null ? 'Not available' : `${(value * 100).toFixed(1)}%`;
export const signed = (value: number, digits = 1) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`;

export function toAlternative(plan: Plan, baseline: Plan, basis = '', needsConfirmation: Link[] = []): Alternative {
  const before = baseline.outcome.deadlineProbability; const after = plan.outcome.deadlineProbability;
  return {
    ...plan, ...describeIntervention(plan.intervention), basis, needsConfirmation,
    meetsPolicy: ['ALLOW_PROPOSAL', 'REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(plan.policy.outcome),
    probabilityPoints: before === null || after === null ? null : (after - before) * 100,
    p80Change: plan.outcome.p80Days - baseline.outcome.p80Days,
  };
}

export function buildRecoveryView(analysis: DecisionAnalysisResponseV1 | null): RecoveryView | null {
  const recovery = analysis?.recovery;
  const result = analysis?.phase4a?.result as OptimizerResult | undefined;
  const baseline = result?.evaluatedPlans?.find((plan) => plan.id === 'baseline');
  if (!analysis || !recovery || !result || !baseline) return null;
  const basis = new Map(recovery.candidates.map((candidate) => [candidate.id, candidate.basis]));
  // The gate holds back plans that remove a link nobody confirmed. Results saved
  // before the gate existed have no such field and keep their own recommendation.
  const { gate } = recovery; const policy = unpackReview(recovery.policy);
  const links = new Map(gate?.unconfirmed.map((item) => [item.id, item.links]) ?? []);
  // The policy can withhold the plan that the search chose. It never chooses another.
  const recommendedId = permitted((gate ? gate.recommendation : result.policyRecommendation)?.id ?? null, policy);
  const alternatives = result.evaluatedPlans!.filter((plan) => plan !== baseline).map((plan) => toAlternative(plan, baseline, basis.get(plan.id), links.get(plan.id)))
    .sort((a, b) => Number(b.id === recommendedId) - Number(a.id === recommendedId)
      || (b.outcome.deadlineProbability ?? 0) - (a.outcome.deadlineProbability ?? 0) || a.outcome.p80Days - b.outcome.p80Days || a.id.localeCompare(b.id));
  const single = alternatives.find((plan) => plan.id === recommendedId) ?? null;
  const search = recovery.combined;
  const together = (search?.plans ?? []).map((plan) => toAlternative(plan, baseline, 'These changes were simulated together.', links.get(plan.id)));
  const combinedId = permitted((gate ? gate.combined : search?.recommendation)?.id ?? null, policy);
  const combinedPlan = together.find((plan) => plan.id === combinedId) ?? null;
  // The engine offers both only when the single change is nothing but a later date.
  const everything = [...together, ...alternatives]; const byId = (id: string | null) => id === null ? null : everything.find((plan) => plan.id === id) ?? null;
  const decision = interpretDecision({ deadline: analysis.evidence.deadline, target: recovery.options.targetProbability, plans: [baseline, ...everything], recommendedId, combinedId: combinedPlan?.id ?? null, heldBackId: gate?.heldBack?.id ?? null });
  const plan = byId(decision.planId);
  const onlyLaterDate = single !== null && combinedPlan !== null && plan === combinedPlan;
  const recommended = plan === single ? single : null;
  const improves = (plan: Alternative) => (plan.probabilityPoints ?? 0) > 0 || plan.p80Change < 0;
  return {
    analysis, target: analysis.evidence.deadline === null ? null : recovery.options.targetProbability, baseline, alternatives,
    decision, recommended, plan, optional: byId(decision.optionalPlanId), onlyLaterDate,
    combined: search ? { plans: together, recommended: plan === combinedPlan ? combinedPlan : null, withheldReason: gate ? gate.combinedWithheldReason : search.withheldReason, refused: search.refused, complete: search.state === 'complete', digest: search.digest } : null,
    heldBack: byId(decision.heldBackPlanId), gateDigest: gate?.digest ?? null,
    search: describeSearch({ singles: alternatives.length, combinations: together.length }, (result.skippedDetails?.length ?? 0) + (search?.refused.length ?? 0), result.state !== 'complete' || search?.state === 'partial'),
    baselineRecommended: ['keep-current', 'target-met', 'no-benefit'].includes(decision.standing),
    closest: decision.standing === 'none-qualifies' || decision.standing === 'confirm-overlap' || plan !== null && plan !== single ? alternatives.find(improves) ?? null : null,
    policy: policy ? buildPolicyView(policy, everything, byId(decision.heldBackPlanId), plan) : null,
    complete: result.state === 'complete', skipped: result.skippedDetails ?? [], digest: result.evidence?.digest ?? null,
  };
}
