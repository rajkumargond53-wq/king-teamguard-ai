/**
 * Bounded search over combinations of changes.
 *
 * Effects of separate changes do not add up: two tasks on the same path can help
 * each other, and two on parallel paths may only help together. So nothing here
 * is estimated from single results. Every combination is a full simulation on the
 * same issue-keyed draws, through the same optimizer and policy as a single change.
 *
 * Single results decide only which combinations are worth simulating.
 */
import type { DecisionGraphInputV1 } from './contracts';
import { canonicalJson, sha256 } from './engine.js';
import { interventionParts, optimizeDecisionPlans, type Intervention, type Phase4ARequest, type SingleIntervention } from './phase4a.js';

export const COMBINED_VERSION = 'king-combined.1.0.0';
/** Used only when extra combinations ran because some changes may not be recommended yet. */
export const COMBINED_GATED_VERSION = 'king-combined.1.1.0';
// 15 pairs, 12 triples and one deadline variant are the most that can be simulated.
const LIMITS = { pool: 6, seeds: 3, triples: 12 };
const BATCH = 12;

export interface CombinedSearch {
  algorithmVersion: string;
  state: 'complete' | 'partial' | 'unavailable';
  reason: string | null;
  /** Same shape as a plan from the optimizer. */
  plans: any[];
  refused: Array<{ id: string; reason: string }>;
  evaluated: number;
  /** Set when a combination meets the limits and no single change does without moving the date. */
  recommendation: { id: string; outcome: string; requiresHumanApproval: true } | null;
  withheldReason: string | null;
  digest: string | null;
}

const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const label = (part: SingleIntervention) => { const { rationale: _rationale, ...change } = part; return canonicalJson(change); };
const signature = (parts: SingleIntervention[]) => parts.map(label).sort().join('|');
/** Judge the schedule against the original date, so a later date never looks like faster work. */
const bySchedule = (a: any, b: any) => (b.originalDeadlineProbability ?? 0) - (a.originalDeadlineProbability ?? 0) || a.outcome.p80Days - b.outcome.p80Days || a.outcome.meanDays - b.outcome.meanDays || lexical(a.id, b.id);

/**
 * Pick the combination to put forward. `plans` holds only plans that may be
 * recommended, and `single` is the single change already recommended, if any.
 */
export function chooseCombination(plans: any[], single: any, incomplete: boolean): Pick<CombinedSearch, 'recommendation' | 'withheldReason'> {
  const admissible = plans.filter((plan) => ['REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(plan.policy.outcome));
  const size = (plan: any) => interventionParts(plan.intervention).length;
  const moves = (plan: any) => Number(interventionParts(plan.intervention).some((part) => part.kind === 'adjust-deadline'));
  // Ask the team for as little as possible: no date move first, then fewest changes.
  const chosen = [...admissible].sort((a, b) => moves(a) - moves(b) || size(a) - size(b) || bySchedule(a, b))[0] ?? null;
  // Moving the date finishes no work sooner. A combination that keeps the date is
  // still worth recommending when the only single answer was a later date.
  const keepsDate = single?.intervention?.kind === 'adjust-deadline' && chosen !== null && !moves(chosen);
  const withheldReason = incomplete ? 'The search stopped before every combination was tested, so none is recommended.'
    : single && !keepsDate ? 'A smaller plan already meets your limits.'
      : chosen ? null : 'No tested combination meets your limits.';
  return { withheldReason, recommendation: withheldReason || !chosen ? null : { id: chosen.id, outcome: chosen.policy.outcome, requiresHumanApproval: true as const } };
}

export async function searchCombinations(input: DecisionGraphInputV1, request: Phase4ARequest, singles: any, context: { budgetMs: number; clock?: () => number; issueIds?: Record<string, string>;
  /** False marks a change that may not be recommended yet. It is still tested. */
  mayRecommend?: (part: SingleIntervention) => boolean }): Promise<CombinedSearch> {
  const none = (state: CombinedSearch['state'], reason: string): CombinedSearch => ({ algorithmVersion: COMBINED_VERSION, state, reason, plans: [], refused: [], evaluated: 0, recommendation: null, withheldReason: reason, digest: null });
  if (!singles?.evaluatedPlans?.length || singles.state === 'unavailable') return none('unavailable', 'Single changes were not evaluated, so combinations were not tested.');
  const clock = context.clock ?? (() => performance.now());
  const started = clock();
  const tested = singles.evaluatedPlans.filter((plan: any) => plan.intervention);
  const pool = tested.filter((plan: any) => plan.intervention.kind !== 'adjust-deadline').sort(bySchedule).slice(0, LIMITS.pool).map((plan: any) => plan.intervention as SingleIntervention);
  const later = tested.find((plan: any) => plan.intervention.kind === 'adjust-deadline')?.intervention as SingleIntervention | undefined;
  if (pool.length + (later ? 1 : 0) < 2) return none('unavailable', 'Fewer than two changes were available to combine.');

  const plans: any[] = []; const refused: CombinedSearch['refused'] = []; const digests: string[] = []; const seen = new Set<string>();
  let exhausted = false;
  const simulate = async (sets: SingleIntervention[][]) => {
    const fresh = sets.filter((parts) => { const id = signature(parts); if (seen.has(id)) return false; seen.add(id); return true; });
    for (let offset = 0; offset < fresh.length && !exhausted; offset += BATCH) {
      const interventions: Intervention[] = fresh.slice(offset, offset + BATCH).map((parts) => ({ kind: 'combined', interventions: parts, rationale: 'These changes were simulated together. The people doing the work must confirm each one.' }));
      const first = seen.size - fresh.length + offset;
      const name = (id: string) => `combo-${String(first + Number(id.slice('proposal-'.length))).padStart(2, '0')}`;
      const result = await optimizeDecisionPlans(input, { ...request, interventions }, { budgetMs: context.budgetMs - (clock() - started), clock: context.clock, issueIds: context.issueIds, retrievalState: request.retrievalState, generateScope: false });
      if (!result.evaluatedPlans) { exhausted = true; return; }
      plans.push(...result.evaluatedPlans.filter((plan: any) => plan.id !== 'baseline').map((plan: any) => ({ ...plan, id: name(plan.id) })));
      if (result.completion === 'budget-exhausted') exhausted = true;
      else refused.push(...result.skippedDetails.map((item: any) => ({ id: name(item.id), reason: item.reason })));
      digests.push(result.evidence.digest);
    }
  };

  await simulate(pool.flatMap((first: SingleIntervention, index: number) => pool.slice(index + 1).map((second: SingleIntervention) => [first, second])));
  // Grow the best measured pairs by one change each.
  const best = [...plans].sort(bySchedule).slice(0, LIMITS.seeds);
  await simulate(best.flatMap((plan) => pool.filter((part: SingleIntervention) => !interventionParts(plan.intervention).some((used) => label(used) === label(part))).map((part: SingleIntervention) => [...interventionParts(plan.intervention), part])).slice(0, LIMITS.triples));
  // A later date is tried once, on top of the best schedule, and stays labelled.
  if (later) { const top = [...plans].sort(bySchedule)[0]; await simulate([top ? [...interventionParts(top.intervention), later] : [pool[0], later]]); }

  // Changes that may not be recommended can fill the pool. Search the others as
  // well, so withholding one change never means a usable plan was not looked for.
  const { mayRecommend } = context; let version = COMBINED_VERSION;
  if (mayRecommend && tested.some((plan: any) => !mayRecommend(plan.intervention))) {
    const usable = (plan: any) => interventionParts(plan.intervention).every(mayRecommend);
    const before = seen.size;
    const ready = tested.filter((plan: any) => plan.intervention.kind !== 'adjust-deadline' && usable(plan)).sort(bySchedule).slice(0, LIMITS.pool).map((plan: any) => plan.intervention as SingleIntervention);
    await simulate(ready.flatMap((first: SingleIntervention, index: number) => ready.slice(index + 1).map((second: SingleIntervention) => [first, second])));
    const lead = plans.filter((plan) => usable(plan) && interventionParts(plan.intervention).length === 2).sort(bySchedule).slice(0, LIMITS.seeds);
    await simulate(lead.flatMap((plan) => ready.filter((part: SingleIntervention) => !interventionParts(plan.intervention).some((used) => label(used) === label(part))).map((part: SingleIntervention) => [...interventionParts(plan.intervention), part])).slice(0, LIMITS.triples));
    if (later) { const top = plans.filter((plan) => usable(plan) && !interventionParts(plan.intervention).some((part) => part.kind === 'adjust-deadline')).sort(bySchedule)[0]; if (top || ready.length) await simulate([top ? [...interventionParts(top.intervention), later] : [ready[0], later]]); }
    if (seen.size > before) version = COMBINED_GATED_VERSION;
  }

  const single = singles.evaluatedPlans.find((plan: any) => plan.id === singles.policyRecommendation?.id);
  const { recommendation, withheldReason } = chooseCombination(plans, single, exhausted || singles.state !== 'complete');
  plans.sort(bySchedule);
  const digest = await sha256(canonicalJson({ algorithmVersion: version, singles: singles.evidence?.digest ?? null, digests, plans: plans.map(({ id, outcome }) => ({ id, outcome })), refused, recommendation, withheldReason }));
  return { algorithmVersion: version, state: exhausted ? 'partial' : 'complete', reason: exhausted ? 'The computation budget was used up.' : null, plans, refused, evaluated: plans.length, recommendation, withheldReason, digest };
}
