/**
 * Approval rules for modeled recovery plans.
 *
 * These are plain functions with no storage, Jira or Node dependency. The server
 * enforces them, and the Scenario Lab rehearsal uses the same ones, so a rehearsal
 * cannot teach a rule that the live workflow does not have.
 */
export type PlanStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'STALE';
export type PlanPolicyOutcome = 'REQUIRE_APPROVAL' | 'REQUIRE_DUAL_APPROVAL';

export const PLAN_AUTHORIZATION = 'MODELED_PLAN_ONLY' as const;
export const PLAN_SCOPE_NOTE = 'Approval accepts this modeled plan. It does not authorize or make any Jira change.';

export const requiredPlanApprovals = (outcome: PlanPolicyOutcome): 1 | 2 => outcome === 'REQUIRE_DUAL_APPROVAL' ? 2 : 1;

/** Why this person may not approve now. Null means the rules allow it. */
export function planApprovalProblem(plan: { status: PlanStatus; proposedBy: string; approvedBy: string[]; expiresAt: string }, actor: string, now: number): { code: string; message: string } | null {
  if (plan.status !== 'PENDING_APPROVAL') return { code: 'INVALID_STATE', message: 'This plan is no longer waiting for approval.' };
  // Unlike the sandbox label, a modeled plan always needs a second person.
  if (actor === plan.proposedBy) return { code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'The person who proposed a plan cannot approve it.' };
  if (plan.approvedBy.includes(actor)) return { code: 'DUPLICATE_APPROVER', message: 'You already approved this plan. A different person must give the next approval.' };
  if (!(Date.parse(plan.expiresAt) > now)) return { code: 'DECISION_EXPIRED', message: 'This proposal expired. Propose the plan again from current evidence.' };
  return null;
}
