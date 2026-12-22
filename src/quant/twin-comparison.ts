/*
 * Predictive twin comparison: one table of four plans after a decision challenge (DecisionWarRoom).
 *
 *   baseline       the existing plan, no change (Jira evidence only),
 *   nominal        the highest nominal chance among policy-eligible plans (result.nominalBestId),
 *   robust         the robust recommendation (result.recommendedId); when the challenge abstained this row stays EMPTY
 *                  and says so: a robust plan is never manufactured,
 *   hypothetical   the plan the person selects (a hypothetical change, kept apart from Jira evidence).
 *
 * Nothing here decides anything. The decision-challenge result (decision-assurance.ts) is used as it is: class, CVaR,
 * regret, worst tested chance and mandatory failures come from it unchanged. This module only adds, per plan, the
 * nominal forecast that the challenge does not show: CPM length, P50/P80/P95 and the chance on the original and on
 * the plan's own date. Those come from the same kernel (intel-kernel.ts) with the same seed, so they are the figures
 * the challenge itself computed for the plan, recomputed rather than copied.
 *
 * A plan id of the challenge ("plan-07") is its position in the kernel's fixed enumeration (orderedPool + subsetsOf).
 * The same enumeration is used here and the label must match, so a plan is never confused with another.
 */
import { graphInputOf, makeKernel, orderedPool, subsetsOf, type IntelligenceInput } from './intel-kernel.js';
import { applyChange, prepareGraph } from './phase4a.js';
import type { AssurancePlan, DecisionAssuranceResult } from './decision-assurance.js';

export type TwinRole = 'baseline' | 'nominal' | 'robust' | 'hypothetical';
/**
 * Where a row's figures come from. Only the unchanged plan can carry the source's own provenance; every changed plan
 * is a hypothetical change applied to that source.
 *   jira-evidence        the analysis read Jira as the user (provenance "live") and no estimate is a bundled scenario value,
 *   synthetic-scenario   the bundled scenario (provenance "synthetic"), or any synthetic estimate in the input,
 *   historical-snapshot  a snapshot replayed from a saved file (receipt or Passport), not a current read of Jira,
 *   hypothetical-change  a plan that changes the source; nothing in Jira changes.
 */
export type TwinBasis = 'jira-evidence' | 'synthetic-scenario' | 'historical-snapshot' | 'hypothetical-change';
/** Where the input came from, when the caller knows more than the input itself says (a replayed saved file). */
export interface TwinOrigin { historical?: { source: 'receipt' | 'passport'; capturedAt: string } }

/** The provenance of the unchanged plan, from the input's own source metadata, never from its position in a table. */
export function sourceBasis(input: Pick<IntelligenceInput, 'live' | 'evidenceSources'>, origin: TwinOrigin = {}): Exclude<TwinBasis, 'hypothetical-change'> {
  if (origin.historical) return 'historical-snapshot';
  const synthetic = Object.values(input.evidenceSources ?? {}).some((source) => source === 'synthetic-scenario');
  return input.live === true && !synthetic ? 'jira-evidence' : 'synthetic-scenario';
}
export interface TwinRow {
  role: TwinRole;
  /** Null when the row has no plan (abstention, or no eligible plan): then `absent` says why. */
  planId: string | null; label: string | null; absent: string | null;
  /** The source's provenance for the unchanged plan (see TwinBasis); 'hypothetical-change' for every changed plan. */
  basis: TwinBasis;
  classification: AssurancePlan['classification'] | 'NOT_ELIGIBLE' | null;
  /** Deterministic critical path on most-likely durations, business days. */
  cpmDays: number | null;
  p50Days: number | null; p80Days: number | null; p95Days: number | null;
  chanceOriginalDate: number | null; chancePlanDate: number | null; deadlineMoveDays: number;
  /** From the challenge result, unchanged. Null when the plan was not evaluated in every scenario. */
  worstTestedPlanDate: number | null; cvarDays: number | null; maxRegretDays: number | null; failedMandatory: number | null;
}
export interface TwinComparison { capturedAt: string; abstained: boolean; source: Exclude<TwinBasis, 'hypothetical-change'>; rows: TwinRow[] }

const finiteOrNull = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** Longest most-likely path through a prepared graph (its order is topological). */
function cpmLength(graph: { order: string[]; incoming: Map<string, string[]>; durations: Record<string, { mostLikelyDays: number }> }): number {
  const finish = new Map<string, number>();
  for (const key of graph.order) finish.set(key, Math.max(0, ...(graph.incoming.get(key) ?? []).map((before) => finish.get(before) ?? 0)) + graph.durations[key].mostLikelyDays);
  return Math.max(0, ...finish.values());
}

/**
 * Build the comparison. Returns null when the challenge did not complete (nothing reliable to compare) or the graph
 * cannot be scheduled. Pure and deterministic for the same input, result and selection.
 */
export function twinComparison(input: IntelligenceInput, result: DecisionAssuranceResult, hypotheticalId: string | null, origin: TwinOrigin = {}): TwinComparison | null {
  if (result.state !== 'complete') return null;
  const source = sourceBasis(input, origin);
  const graphInput = graphInputOf(input.graph);
  const kernel = makeKernel(graphInput, input.seed, input.scope); const prepared = prepareGraph(graphInput);
  if (!kernel || !prepared) return null;
  const enumeration = [...subsetsOf(orderedPool(input.candidates), input.maxSetSize)];
  const request = { schemaVersion: '1.0.0', seed: input.seed, retrievalState: 'complete', scopeClassifications: input.scope, interventions: [], maxOvertimeDays: 0, deadlinePriority: 0.6, scopePriority: 0.2 } as unknown as Parameters<typeof applyChange>[2];
  const byId = new Map(result.plans.map((plan) => [plan.id, plan]));

  const row = (role: TwinRole, planId: string | null, absent: string): TwinRow => {
    const empty: TwinRow = { role, planId: null, label: null, absent, basis: role === 'baseline' ? source : 'hypothetical-change', classification: null, cpmDays: null, p50Days: null, p80Days: null, p95Days: null,
      chanceOriginalDate: null, chancePlanDate: null, deadlineMoveDays: 0, worstTestedPlanDate: null, cvarDays: null, maxRegretDays: null, failedMandatory: null };
    if (!planId) return empty;
    const index = /^plan-(\d{2,})$/.exec(planId); const parts = index ? enumeration[Number(index[1])] : undefined;
    if (!parts) return { ...empty, absent: 'This plan is not in the current enumeration.' };
    const plan = kernel.evaluate(parts, planId); const assured = byId.get(planId);
    // The challenge labels plans the same way; a different label means a different plan, so nothing is shown.
    if (assured && assured.label !== plan.label) return { ...empty, absent: 'The plan could not be matched to the challenge result.' };
    if (plan.refused) return { ...empty, planId, label: plan.label, absent: `This plan cannot be carried out: ${plan.refused}` };
    const intervention = plan.intervention; const applied = intervention ? applyChange(prepared, intervention, request).graph : prepared;
    return {
      role, planId, label: plan.label, absent: null, basis: parts.length === 0 ? source : 'hypothetical-change',
      classification: assured?.classification ?? 'NOT_ELIGIBLE',
      cpmDays: finiteOrNull(cpmLength(applied)), p50Days: finiteOrNull(plan.outcome.p50Days), p80Days: finiteOrNull(plan.outcome.p80Days), p95Days: finiteOrNull(plan.outcome.p95Days),
      chanceOriginalDate: finiteOrNull(plan.chanceOriginal), chancePlanDate: finiteOrNull(plan.chancePlan), deadlineMoveDays: plan.deadlineMoveDays,
      worstTestedPlanDate: assured?.worstTestedPlanDateProbability ?? null, cvarDays: assured?.cvarDays ?? null, maxRegretDays: assured?.maxRegretDays ?? null,
      failedMandatory: assured ? assured.failedMandatory.length : null,
    };
  };

  const abstained = result.decision !== 'ROBUST_ELIGIBLE' || !result.recommendedId;
  return {
    capturedAt: input.graph.capturedAt, abstained, source,
    rows: [
      // plan-00 is the empty change set: the existing plan.
      row('baseline', 'plan-00', 'The existing plan could not be scheduled.'),
      row('nominal', result.nominalBestId, 'No policy-eligible plan was found.'),
      row('robust', abstained ? null : result.recommendedId, 'The challenge abstained: no plan passed every mandatory scenario. No robust plan is shown, and none is made up.'),
      row('hypothetical', hypotheticalId, 'Select a plan to compare.'),
    ],
  };
}
