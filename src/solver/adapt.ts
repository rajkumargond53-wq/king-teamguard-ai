/**
 * Turns the app's own data into solver input. No solver is involved, and nothing is invented:
 * a value the app does not hold stays absent, and the question that needs it is reported as unsupported.
 */
import type { DecisionGraphInputV1 } from '../quant/contracts';
import { businessDaysRemaining } from '../quant/engine';
import type { PolicyReview } from '../quant/policy-review';
import { isAdministrativeEvent, verifyTrace, type TraceEvent } from '../governance/temporal';
import type { AuditEvent } from '../governance/contracts';
import { verifyWithEvidence, type BoundRecord } from '../governance/evidence';
import { independentTools } from '../passport/tools';
import { enforceRules } from '../quant/symbolic.js';
import type { MathReceiptV1 } from '../quant/phase3b';
import type { LifecycleInput, PlanFacts, ScheduleInput, SolverInput } from './spec';

/** The dependency graph as the engine reads it: only "blocks" links between issues that are present. */
export function scheduleFromGraph(input: DecisionGraphInputV1): ScheduleInput {
  const issues = [...new Set(input.issues.map((item) => item.issueKey))].sort(); const present = new Set(issues);
  const seen = new Set<string>(); const edges: Array<[string, string]> = [];
  for (const edge of input.dependencies) {
    if (edge.relation !== 'blocks' || edge.predecessor === edge.successor || !present.has(edge.predecessor) || !present.has(edge.successor)) continue;
    const key = `${edge.predecessor}\u0000${edge.successor}`; if (!seen.has(key)) { seen.add(key); edges.push([edge.predecessor, edge.successor]); }
  }
  edges.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
  const durations: ScheduleInput['durations'] = {};
  for (const key of issues) { const d = input.durationsByIssue?.[key]; if (d) durations[key] = { optimistic: d.optimisticDays, mostLikely: d.mostLikelyDays, pessimistic: d.pessimisticDays }; }
  return { issues, edges, durations, remainingDays: businessDaysRemaining(input.capturedAt, input.deadline) };
}

/** The plans of a policy review, with the facts the evaluator read and the eligibility it decided. */
export function plansFromReview(review: Pick<PolicyReview, 'plans'>): PlanFacts[] {
  return review.plans.map((plan) => ({ id: plan.id, facts: { ...plan.facts } as Record<string, unknown>, eligibility: plan.eligibility }));
}

/** One decision's timeline. The expiry and approval count come only from a record the ledger binds. */
export function lifecycleFrom(decisionId: string, events: TraceEvent[], bound: { expiresAt: string | null; requiredApprovals: number | null } | null, asOf: number): LifecycleInput {
  const own = events.filter((event) => !isAdministrativeEvent(event)).sort((a, b) => a.sequence - b.sequence);
  const { finalStatus } = verifyTrace(own, bound?.expiresAt ? { expiresAt: bound.expiresAt } : {});
  const expires = bound?.expiresAt ? Date.parse(bound.expiresAt) : NaN;
  return {
    decisionId, finalStatus, asOf,
    events: own.map((event) => ({ sequence: event.sequence, eventType: event.eventType, at: Date.parse(event.occurredAt) })).filter((event) => Number.isFinite(event.at)),
    expiresAt: Number.isFinite(expires) ? expires : null, requiredApprovals: bound?.requiredApprovals ?? null,
  };
}

export const emptyInput = (policies: unknown[], policyProblems: number): SolverInput => ({ policies, policyProblems, plans: [], schedule: null, lifecycle: [] });

/** The graph of a mathematical receipt, which is the graph the engine used. */
export function scheduleFromReceipt(receipt: Pick<MathReceiptV1, 'normalizedInput'>): ScheduleInput {
  const n = receipt.normalizedInput;
  return scheduleFromGraph({ schemaVersion: '1.0.0', tenantSnapshotId: 'receipt', capturedAt: n.capturedAt, projectKeys: n.projectKeys, issues: n.issueKeys.map((issueKey) => ({ issueKey })) as never, dependencies: n.dependencies, durationsByIssue: n.durationsByIssue, deadline: n.deadline });
}

/**
 * One timeline for every decision in the ledger. The expiry and the approval count are used only for
 * a decision whose saved record is bound to the ledger. For any other, they stay null and the time
 * questions are reported as unsupported.
 */
export function lifecycleForAudit(audit: { tenantId: string; events: AuditEvent[]; records: BoundRecord[] }, asOf: number): LifecycleInput[] {
  const map = new Map<string, BoundRecord | null>(audit.records.map((record) => [record.envelope.decisionId, record]));
  const { evidence } = verifyWithEvidence(audit.events, map, audit.tenantId, independentTools);
  return evidence.map((item) => lifecycleFrom(item.decisionId, audit.events.filter((event) => event.decisionId === item.decisionId), item.status === 'BOUND' && item.context ? { expiresAt: item.context.expiresAt ?? null, requiredApprovals: item.context.requiredApprovals ?? null } : null, asOf));
}

/** The input for everything a passport can hold. Parts that are absent stay absent. */
export function solverInputFor(parts: { review?: Pick<PolicyReview, 'policies' | 'problems' | 'plans'> | null; receipt?: Pick<MathReceiptV1, 'normalizedInput'> | null; audit?: { tenantId: string; events: AuditEvent[]; records: BoundRecord[] } | null; asOf: number }): SolverInput {
  const rules = parts.review ? { policies: parts.review.policies as unknown[], problems: parts.review.problems.length } : (() => { const base = enforceRules(null, []); return { policies: base.policies as unknown[], problems: base.problems.length }; })();
  return {
    policies: rules.policies, policyProblems: rules.problems, plans: parts.review ? plansFromReview(parts.review) : [],
    schedule: parts.receipt ? scheduleFromReceipt(parts.receipt) : null, lifecycle: parts.audit ? lifecycleForAudit(parts.audit, parts.asOf) : [],
  };
}
