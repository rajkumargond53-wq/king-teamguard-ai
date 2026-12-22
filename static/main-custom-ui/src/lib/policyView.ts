import type { PolicyReview } from '../../../../src/quant/policy-review';
import { evaluateFacts, explainTrace, summarizeReview, withheldReasons, type NamedPlan, type TraceRow } from '../../../../src/quant/symbolic';

type Tested = { id: string; label: string; outcome: { deadlineProbability: number | null; p80Days: number } };
export type CheckedPlan = { id: string; label: string; measure: string; eligible: boolean; reasons: string[]; approvals: number; digest: string; rows: TraceRow[] };
export interface PolicyView {
  review: PolicyReview; summary: ReturnType<typeof summarizeReview>;
  /** What to tell a decision maker: the withheld plan first, then the eligible one. */
  sentences: string[];
  plans: CheckedPlan[]; heldBack: CheckedPlan | null; chosen: CheckedPlan | null;
}
const measure = ({ outcome }: Tested) => outcome.deadlineProbability === null ? `a P80 finish of ${outcome.p80Days.toFixed(1)} days` : `a chance of ${(outcome.deadlineProbability * 100).toFixed(1)}%`;

/** Writes out a finished check for the plans that a page shows. No rule is evaluated here. */
export function checkPlans(review: PolicyReview, tested: Array<Pick<CheckedPlan, 'id' | 'label' | 'measure'>>): CheckedPlan[] {
  return tested.flatMap(({ id, label, measure }): CheckedPlan[] => {
    const checked = review.plans.find((item) => item.id === id); if (!checked) return [];
    return [{ id, label, measure, eligible: checked.eligibility === 'ELIGIBLE', reasons: withheldReasons(review, id), approvals: checked.authorization.approvalsRequired, digest: checked.digest, rows: explainTrace(review, checked.facts, checked.trace) }];
  });
}

/** Reads the server's policy check for display. No rule is evaluated again here. */
export function buildPolicyView(review: PolicyReview, tested: Tested[], heldBack: Tested | null, chosen: Tested | null): PolicyView {
  const plans = checkPlans(review, tested.map((plan) => ({ id: plan.id, label: plan.label, measure: measure(plan) })));
  const named = (plan: Tested | null): NamedPlan => plan && { id: plan.id, label: plan.label, measure: measure(plan) };
  const summary = summarizeReview(review, named(heldBack), named(chosen)); const find = (plan: Tested | null) => plans.find((item) => item.id === plan?.id) ?? null;
  return { review, summary, sentences: [summary.heldBack, summary.chosen].filter((item): item is string => item !== null), plans, heldBack: find(heldBack), chosen: find(chosen) };
}

/** Evidence ages while the page stays open. Check one plan again with its age now. */
export function withheldByAge({ review }: PolicyView, id: string, capturedAt: string, now: number): string | null {
  const plan = review.plans.find((item) => item.id === id); if (!plan || plan.facts.evidenceIsLive !== true) return null;
  const facts = { ...plan.facts, evidenceAgeHours: Math.max(0, (now - Date.parse(capturedAt)) / 3_600_000) }; const { trace, withheldBy } = evaluateFacts(review, facts);
  return withheldBy.includes('king.evidence-fresh') ? explainTrace(review, facts, trace).find((row) => row.ruleId === 'king.evidence-fresh')!.reason : null;
}
