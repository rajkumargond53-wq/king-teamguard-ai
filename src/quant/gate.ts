/**
 * Feasibility gate for dependency changes.
 *
 * A blocking link is usually there for a technical reason. The engine can show
 * what would happen without it, but the engine cannot know whether the work can
 * really overlap. So a plan that removes a link is still simulated and shown, and
 * it is never recommended until a person records why the overlap is possible.
 *
 * The gate only picks between plans that were already simulated and that already
 * meet the limits. It changes no outcome, no digest and no receipt.
 */
import { chooseCombination, type CombinedSearch } from './combined.js';
import { canonicalJson, sha256 } from './engine.js';
import { interventionParts, rankFrontier, type Intervention } from './phase4a.js';

export const GATE_VERSION = 'king-overlap-gate.1.0.0';

/** A statement by the user. TeamGuard records it and cannot check it. */
export interface ConfirmedOverlap { predecessor: string; successor: string; evidence: string }
export type Link = { predecessor: string; successor: string };
type Recommendation = { id: string; outcome: string; requiresHumanApproval: boolean } | null;

export interface OverlapGate {
  algorithmVersion: string;
  /** Single change that may be recommended. */
  recommendation: Recommendation;
  /** Combination that may be recommended. */
  combined: Recommendation;
  combinedWithheldReason: string | null;
  /** The plan that would have been recommended if its links were confirmed. */
  heldBack: { id: string; links: Link[] } | null;
  /** Every tested plan that still needs a confirmation. */
  unconfirmed: Array<{ id: string; links: Link[] }>;
  digest: string;
}

const same = (a: Link, b: Link) => a.predecessor === b.predecessor && a.successor === b.successor;

/** Links a change removes without a recorded reason. Empty means nothing is missing. */
export function unconfirmedLinks(change: Intervention | null, confirmed: ConfirmedOverlap[] = []): Link[] {
  return interventionParts(change).flatMap((part) => part.kind === 'unblock-dependency' && !confirmed.some((item) => same(item, part))
    ? [{ predecessor: part.predecessor, successor: part.successor }] : []);
}

export async function gateRecommendations(singles: any, search: CombinedSearch | undefined, confirmed: ConfirmedOverlap[] = []): Promise<OverlapGate | null> {
  if (!Array.isArray(singles?.evaluatedPlans)) return null;
  const missing = (plan: any) => unconfirmedLinks(plan.intervention, confirmed);
  const allowed = (plan: any) => missing(plan).length === 0;
  const summary = (plan: any): Recommendation => plan ? { id: plan.id, outcome: plan.policy.outcome, requiresHumanApproval: ['REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(plan.policy.outcome) } : null;
  const original = singles.evaluatedPlans.find((plan: any) => plan.id === singles.policyRecommendation?.id) ?? null;

  let single = original;
  if (original && !allowed(original)) {
    // Rank again without the plans that may not be recommended. Otherwise a
    // withheld plan could hide a smaller plan that is ready to use.
    const eligible = singles.evaluatedPlans.filter((plan: any) => ['ALLOW_PROPOSAL', 'REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(plan.policy.outcome) && allowed(plan));
    single = eligible.length ? rankFrontier(eligible, singles.ranking.effectiveWeights).ranked[0] : null;
  }
  const choice = search ? chooseCombination(search.plans.filter(allowed), single, search.state === 'partial' || singles.state !== 'complete') : null;
  const combined = search && search.state !== 'unavailable' ? choice!.recommendation : null;

  const originalCombined = search?.plans.find((plan) => plan.id === search.recommendation?.id) ?? null;
  const heldPlan = [originalCombined, original].find((plan) => plan && !allowed(plan)) ?? null;
  const unconfirmed = [...singles.evaluatedPlans, ...(search?.plans ?? [])].filter((plan: any) => !allowed(plan)).map((plan: any) => ({ id: plan.id, links: missing(plan) }));
  const result = {
    algorithmVersion: GATE_VERSION, recommendation: summary(single), combined,
    combinedWithheldReason: !search ? null : search.state === 'unavailable' ? search.withheldReason : choice!.withheldReason,
    heldBack: heldPlan ? { id: heldPlan.id, links: missing(heldPlan) } : null, unconfirmed,
  };
  return { ...result, digest: await sha256(canonicalJson({ ...result, confirmed, singles: singles.evidence?.digest ?? null, search: search?.digest ?? null })) };
}
