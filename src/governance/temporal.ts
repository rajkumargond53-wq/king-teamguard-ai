/**
 * Temporal verification of the governance audit ledger.
 *
 * The audit ledger already records every governance step as an ordered event.
 * This file reads those events as a trace and decides whether the trace is a legal
 * run of the workflow implemented in core.ts (sandbox decisions) and
 * plan-approvals.ts (modeled plans). It does not change any record, it does not
 * call Jira, and it has no storage dependency. It is a pure function of events.
 *
 * Where the rules come from
 *   LIFECYCLE below restates the transitions that the services perform. Each row
 *   names the service function that emits the event. The bounded exploration in
 *   formal-assurance/temporal drives the real services and checks that every
 *   event they emit is allowed here, so this table cannot drift silently.
 *
 * What a pass means
 *   The recorded events form a legal run. It does not prove the events are
 *   complete (a tail can be cut off without a trusted external checkpoint) or that
 *   Jira data was true. Hash-chain integrity is checked separately by
 *   verifyLedger and verifyPagedLedger in core.ts.
 */

export const TEMPORAL_SCHEMA = 'king-temporal-verification-1' as const;
export const COUNTEREXAMPLE_SCHEMA = 'king-temporal-counterexample-1' as const;

export type Family = 'plan' | 'decision';
export type Rollback = 'none' | 'pending' | 'verified' | 'partial' | 'conflict';

/** The fields of an audit event this verifier needs. AuditEvent satisfies it. */
export interface TraceEvent {
  sequence: number;
  decisionId: string;
  operationId: string | null;
  actorAccountId: string | null;
  eventType: string;
  occurredAt: string;
  inputHash: string;
  planHash: string;
  outcome: string;
  eventHash?: string;
}

/** Facts the ledger does not hold. Supply them from the saved record when known. */
export interface TraceContext {
  /** Approvals the saved proposal needs. Unknown means "at least one". */
  requiredApprovals?: 1 | 2;
  /** Saved expiry. Approval or execution at or after it is illegal. */
  expiresAt?: string;
  /** True when the proposer must never approve. Plans always require it. */
  independentApproval?: boolean;
}

/** One row of the transition table. `to` names the allowed outcomes. */
export interface Transition {
  family: Family;
  event: string;
  from: string[] | 'INITIAL';
  to: string[];
  rollbackFrom?: Rollback[];
  rollbackTo?: Rollback;
  /** True when the audit outcome is the new status. Otherwise the outcome is free text. */
  statusFromOutcome: boolean;
  /** True when the event leaves the status unchanged (a rollback intent). */
  keeps?: boolean;
  /** The function in the implementation that appends this event. */
  emittedBy: string;
}

export const TERMINAL_STATUSES: Record<Family, string[]> = {
  decision: ['REJECTED', 'EXPIRED', 'ROLLED_BACK', 'FAILED', 'CONFLICT'],
  plan: ['APPROVED', 'REJECTED', 'EXPIRED', 'STALE'],
};

export const LIFECYCLE: Transition[] = [
  { family: 'decision', event: 'PROPOSED', from: 'INITIAL', to: ['PENDING_APPROVAL'], statusFromOutcome: false, emittedBy: 'GovernanceService.propose' },
  { family: 'decision', event: 'APPROVAL_RECORDED', from: ['PENDING_APPROVAL'], to: ['PENDING_APPROVAL', 'APPROVED'], statusFromOutcome: true, emittedBy: 'GovernanceService.approve' },
  { family: 'decision', event: 'REJECTED', from: ['PENDING_APPROVAL'], to: ['REJECTED'], statusFromOutcome: false, emittedBy: 'GovernanceService.reject' },
  { family: 'decision', event: 'EXPIRED', from: ['PENDING_APPROVAL', 'APPROVED'], to: ['EXPIRED'], statusFromOutcome: false, emittedBy: 'GovernanceService.approve, GovernanceService.execute' },
  { family: 'decision', event: 'EXECUTION_INTENT', from: ['APPROVED'], to: ['EXECUTING'], statusFromOutcome: false, emittedBy: 'GovernanceService.execute' },
  { family: 'decision', event: 'EXECUTION_RECONCILIATION_REQUIRED', from: ['EXECUTING'], to: ['EXECUTING'], statusFromOutcome: false, emittedBy: 'GovernanceService.execute' },
  { family: 'decision', event: 'EXECUTION_RESULT', from: ['EXECUTING'], to: ['EXECUTED', 'PARTIAL', 'CONFLICT'], statusFromOutcome: true, emittedBy: 'GovernanceService.execute' },
  { family: 'decision', event: 'EXECUTION_RECONCILED', from: ['EXECUTING'], to: ['EXECUTED', 'FAILED', 'PARTIAL'], statusFromOutcome: true, emittedBy: 'GovernanceService.reconcile' },
  { family: 'decision', event: 'ROLLBACK_CONFLICT', from: ['EXECUTED', 'PARTIAL'], to: ['CONFLICT'], rollbackFrom: ['none'], rollbackTo: 'conflict', statusFromOutcome: false, emittedBy: 'GovernanceService.rollback' },
  { family: 'decision', event: 'ROLLBACK_INTENT', from: ['EXECUTED', 'PARTIAL'], to: ['EXECUTED', 'PARTIAL'], rollbackFrom: ['none'], rollbackTo: 'pending', statusFromOutcome: false, keeps: true, emittedBy: 'GovernanceService.rollback' },
  { family: 'decision', event: 'ROLLBACK_RESULT', from: ['EXECUTED', 'PARTIAL'], to: ['ROLLED_BACK', 'PARTIAL'], rollbackFrom: ['pending'], statusFromOutcome: true, emittedBy: 'GovernanceService.rollback' },
  { family: 'plan', event: 'PLAN_PROPOSED', from: 'INITIAL', to: ['PENDING_APPROVAL'], statusFromOutcome: true, emittedBy: 'PlanApprovalService.propose' },
  { family: 'plan', event: 'PLAN_APPROVAL_RECORDED', from: ['PENDING_APPROVAL'], to: ['PENDING_APPROVAL', 'APPROVED'], statusFromOutcome: true, emittedBy: 'PlanApprovalService.approve' },
  { family: 'plan', event: 'PLAN_REJECTED', from: ['PENDING_APPROVAL'], to: ['REJECTED'], statusFromOutcome: true, emittedBy: 'PlanApprovalService.reject' },
  { family: 'plan', event: 'PLAN_EXPIRED', from: ['PENDING_APPROVAL'], to: ['EXPIRED'], statusFromOutcome: true, emittedBy: 'PlanApprovalService.approve' },
  { family: 'plan', event: 'PLAN_STALE', from: ['PENDING_APPROVAL'], to: ['STALE'], statusFromOutcome: true, emittedBy: 'PlanApprovalService.approve' },
];

const APPROVAL_EVENTS = ['APPROVAL_RECORDED', 'PLAN_APPROVAL_RECORDED'];
const FAMILY_OF = new Map(LIFECYCLE.map((row) => [row.event, row.family]));

/** Properties this verifier decides, with the implementation each one guards. */
export interface TemporalProperty { id: string; code: string; name: string; statement: string; guards: string[] }
export const TEMPORAL_PROPERTIES: TemporalProperty[] = [
  { id: 'T1', code: 'ILLEGAL_TRANSITION', name: 'Legal transitions only', statement: 'Every event is a transition the workflow allows from the status before it, and its recorded outcome is one of the allowed results.', guards: ['GovernanceService.*', 'PlanApprovalService.*'] },
  { id: 'T2', code: 'APPROVAL_BYPASS', name: 'No approval bypass', statement: 'A decision becomes APPROVED, and execution starts, only after the required number of approvals was recorded.', guards: ['GovernanceService.approve', 'GovernanceService.execute', 'requiredApprovalCount', 'requiredPlanApprovals'] },
  { id: 'T3', code: 'DUPLICATE_REVIEWER', name: 'Distinct reviewers', statement: 'One account is recorded as an approver at most once per decision.', guards: ['planApprovalProblem', 'GovernanceService.approve'] },
  { id: 'T4', code: 'SELF_APPROVAL', name: 'Proposer does not approve', statement: 'When approval must be independent, the proposer is never a recorded approver.', guards: ['planApprovalProblem', 'GovernanceService.approve'] },
  { id: 'T5', code: 'EXPIRED_AUTHORIZATION', name: 'No authority after expiry', statement: 'After EXPIRED, and at or after the saved expiry time, no approval or execution start is recorded.', guards: ['planApprovalProblem', 'GovernanceService.approve', 'GovernanceService.execute'] },
  { id: 'T6', code: 'STALE_EVIDENCE', name: 'No approval on stale evidence', statement: 'After STALE no approval is recorded, and no event changes the evidence hash that the proposal was approved against.', guards: ['PlanApprovalService.approve', 'PlanApprovalService.compare'] },
  { id: 'T7', code: 'REPLAY', name: 'No replayed events', statement: 'No event hash appears twice, no decision is proposed twice, and no execution operation identifier is reused.', guards: ['TenantTransaction.claimReplayKey', 'TenantTransaction.claimIdempotencyKey'] },
  { id: 'T8', code: 'INVALID_ROLLBACK', name: 'Rollback only after verified execution', statement: 'A rollback starts only from EXECUTED or PARTIAL, once, and its result follows its intent.', guards: ['verifiedRollbackChanges', 'GovernanceService.rollback'] },
  { id: 'T9', code: 'TIME_REGRESSION', name: 'Time moves forward', statement: 'Within one decision, event times do not decrease.', guards: ['appendAuditEvent'] },
  { id: 'T10', code: 'EVIDENCE_REBOUND', name: 'One proposal, one digest', statement: 'Every event of a decision carries the proposal digest recorded when it was proposed.', guards: ['assertProposalIntegrity', 'assertPlanIntegrity'] },
];

export interface TraceStep { index: number; sequence: number; eventType: string; outcome: string; actor: string | null; occurredAt: string }
export interface Counterexample {
  schemaVersion: typeof COUNTEREXAMPLE_SCHEMA;
  property: { id: string; code: string; name: string };
  decisionId: string;
  family: Family | 'unknown';
  atIndex: number;
  sequence: number;
  trace: TraceStep[];
  stateBefore: { status: string; approvers: string[]; rollback: Rollback };
  explanation: string;
}

interface State { family: Family; status: string; proposer: string | null; approvers: string[]; rollback: Rollback; inputHash: string; planHash: string; lastAt: number; proposedAt: number }

const propertyByCode = new Map(TEMPORAL_PROPERTIES.map((p) => [p.code, p]));
const step = (event: TraceEvent, index: number): TraceStep => ({ index, sequence: event.sequence, eventType: event.eventType, outcome: event.outcome, actor: event.actorAccountId, occurredAt: event.occurredAt });

/** Plain words for each violation. The counterexample carries the evidence. */
const EXPLAIN: Record<string, (event: TraceEvent, state: State | null, detail: string) => string> = {
  ILLEGAL_TRANSITION: (e, s, d) => s ? `${e.eventType} with outcome "${e.outcome}" cannot follow status ${s.status}. ${d}` : `${e.eventType} appears before the decision was proposed. ${d}`,
  APPROVAL_BYPASS: (e, s, d) => `${e.eventType} moved the decision forward without the approvals it needs. ${d}`,
  DUPLICATE_REVIEWER: (e) => `Account ${e.actorAccountId} was recorded as an approver a second time.`,
  SELF_APPROVAL: (e) => `Account ${e.actorAccountId} proposed this decision and was also recorded as its approver.`,
  EXPIRED_AUTHORIZATION: (e, s, d) => `${e.eventType} happened after the approval window closed. ${d}`,
  STALE_EVIDENCE: (e, s, d) => `${e.eventType} happened after the evidence was marked stale or changed. ${d}`,
  REPLAY: (e, s, d) => `${d}`,
  INVALID_ROLLBACK: (e, s, d) => `${e.eventType} is not a valid rollback step here. ${d}`,
  TIME_REGRESSION: (e, s, d) => `${e.eventType} is dated before the previous event of this decision. ${d}`,
  EVIDENCE_REBOUND: (e, s, d) => `${e.eventType} carries a different proposal digest or input hash than the proposal. ${d}`,
};

function violation(code: string, trace: TraceEvent[], index: number, state: State | null, detail: string): Counterexample {
  const property = propertyByCode.get(code)!;
  const event = trace[index];
  return {
    schemaVersion: COUNTEREXAMPLE_SCHEMA,
    property: { id: property.id, code, name: property.name },
    decisionId: event.decisionId,
    family: state?.family ?? FAMILY_OF.get(event.eventType) ?? 'unknown',
    atIndex: index, sequence: event.sequence,
    trace: trace.slice(0, index + 1).map(step),
    stateBefore: { status: state?.status ?? 'NONE', approvers: [...(state?.approvers ?? [])], rollback: state?.rollback ?? 'none' },
    explanation: EXPLAIN[code](event, state, detail).trim(),
  };
}

/**
 * Decide whether one decision's events are a legal run. Returns the first
 * violation, which is also the shortest violating prefix, or null.
 */
export function verifyTrace(trace: TraceEvent[], context: TraceContext = {}): { violation: Counterexample | null; finalStatus: string | null; family: Family | null } {
  let state: State | null = null;
  const expiresAt = context.expiresAt === undefined ? NaN : Date.parse(context.expiresAt);
  for (let index = 0; index < trace.length; index++) {
    const event = trace[index];
    const at = Date.parse(event.occurredAt);
    const family = FAMILY_OF.get(event.eventType);
    const rows = LIFECYCLE.filter((row) => row.event === event.eventType);
    const bad = (code: string, detail = '') => ({ violation: violation(code, trace, index, state, detail), finalStatus: state?.status ?? null, family: state?.family ?? null });
    if (!family || !rows.length) return bad('ILLEGAL_TRANSITION', 'The event type is not part of the workflow.');
    if (!state) {
      const start = rows.find((row) => row.from === 'INITIAL');
      if (!start) return bad('ILLEGAL_TRANSITION', 'The first event of a decision must be its proposal.');
      // The sandbox workflow records the text "pending approval". The plan workflow records the status.
      if (event.outcome !== (family === 'decision' ? 'pending approval' : 'PENDING_APPROVAL')) return bad('ILLEGAL_TRANSITION', 'The proposal did not start in a pending state.');
      state = { family, status: 'PENDING_APPROVAL', proposer: event.actorAccountId, approvers: [], rollback: 'none', inputHash: event.inputHash, planHash: event.planHash, lastAt: at, proposedAt: at };
      continue;
    }
    if (event.eventType === 'PROPOSED' || event.eventType === 'PLAN_PROPOSED') return bad('REPLAY', `Decision ${event.decisionId} was proposed again.`);
    if (family !== state.family) return bad('ILLEGAL_TRANSITION', 'The event belongs to the other approval workflow.');
    if (event.planHash !== state.planHash || event.inputHash !== state.inputHash) {
      // Approval against changed evidence is the stale-evidence failure. Anything else is a rebound digest.
      return bad(APPROVAL_EVENTS.includes(event.eventType) ? 'STALE_EVIDENCE' : 'EVIDENCE_REBOUND', 'The recorded hashes differ from the proposal.');
    }
    if (Number.isFinite(at) && at < state.lastAt) return bad('TIME_REGRESSION', `${event.occurredAt} is earlier than the previous event.`);

    const isApproval = APPROVAL_EVENTS.includes(event.eventType);
    const row = rows.find((candidate) => candidate.from !== 'INITIAL' && candidate.from.includes(state!.status) && (!candidate.rollbackFrom || candidate.rollbackFrom.includes(state!.rollback)));
    if (!row) {
      // Say which rule is broken before falling back to a bare illegal transition.
      if (state.status === 'EXPIRED' && (isApproval || event.eventType === 'EXECUTION_INTENT')) return bad('EXPIRED_AUTHORIZATION', 'The decision had already expired.');
      if (state.status === 'STALE' && isApproval) return bad('STALE_EVIDENCE', 'The plan had already been closed as stale.');
      if (event.eventType === 'EXECUTION_INTENT' && state.status === 'PENDING_APPROVAL') return bad('APPROVAL_BYPASS', 'Execution started while the decision was still waiting for approval.');
      if (event.eventType.startsWith('ROLLBACK')) return bad('INVALID_ROLLBACK', `Status ${state.status} with rollback ${state.rollback} does not allow it.`);
      if (isApproval && state.approvers.includes(event.actorAccountId ?? '')) return bad('DUPLICATE_REVIEWER');
      return bad('ILLEGAL_TRANSITION');
    }
    if (row.statusFromOutcome && !row.to.includes(event.outcome)) return bad('ILLEGAL_TRANSITION', `Allowed outcomes: ${row.to.join(', ')}.`);

    if (isApproval) {
      const actor = event.actorAccountId ?? '';
      if (state.approvers.includes(actor)) return bad('DUPLICATE_REVIEWER');
      if ((context.independentApproval ?? state.family === 'plan') && actor === state.proposer) return bad('SELF_APPROVAL');
      if (Number.isFinite(expiresAt) && at >= expiresAt) return bad('EXPIRED_AUTHORIZATION', `The approval is dated ${event.occurredAt}, at or after the expiry ${context.expiresAt}.`);
      const count = state.approvers.length + 1;
      const needed = context.requiredApprovals;
      if (event.outcome === 'APPROVED' && count < (needed ?? 1)) return bad('APPROVAL_BYPASS', `${count} approval(s) recorded, ${needed ?? 1} needed.`);
      if (event.outcome === 'PENDING_APPROVAL' && needed !== undefined && count >= needed) return bad('ILLEGAL_TRANSITION', 'The required approvals were reached but the decision stayed pending.');
      state.approvers.push(actor);
    }
    if (event.eventType === 'EXECUTION_INTENT') {
      if (Number.isFinite(expiresAt) && at >= expiresAt) return bad('EXPIRED_AUTHORIZATION', `Execution is dated ${event.occurredAt}, at or after the expiry ${context.expiresAt}.`);
      if (state.approvers.length < (context.requiredApprovals ?? 1)) return bad('APPROVAL_BYPASS', `${state.approvers.length} approval(s) were recorded before execution.`);
    }
    state.status = row.keeps ? state.status : row.statusFromOutcome ? event.outcome : row.to[0];
    if (row.rollbackTo) state.rollback = row.rollbackTo;
    if (event.eventType === 'ROLLBACK_RESULT') state.rollback = event.outcome === 'ROLLED_BACK' ? 'verified' : 'partial';
    state.lastAt = Number.isFinite(at) ? at : state.lastAt;
  }
  return { violation: null, finalStatus: state?.status ?? null, family: state?.family ?? null };
}

/**
 * Events the storage and sandbox-authorization code writes to the same ledger. They are not part of the
 * approval lifecycle, so they are set aside, but only in the exact shape the writers use. Any other
 * unknown event type is still reported as an illegal transition.
 */
const ADMINISTRATIVE: Record<string, (event: TraceEvent) => boolean> = {
  SANDBOX_STORAGE_DIAGNOSTIC_CONSUMED: (event) => event.decisionId === 'sandbox-authorization',
  DIAGNOSTIC_STARTED: (event) => event.decisionId === event.operationId,
  DIAGNOSTIC_CHECKS_PASSED: (event) => event.decisionId === event.operationId,
};
export const isAdministrativeEvent = (event: TraceEvent): boolean => ADMINISTRATIVE[event.eventType]?.(event) === true;

/** A check the ledger alone cannot decide. It is reported as NOT_VERIFIED, never as a pass. */
export interface NotVerified { decisionId: string; check: 'APPROVAL_COUNT' | 'EXPIRY' | 'EVENTS'; reason: string }
export type TemporalVerdict = 'PASS' | 'VIOLATION' | 'NOT_VERIFIED';
export interface TemporalReport {
  schemaVersion: typeof TEMPORAL_SCHEMA;
  /** VIOLATION: a rule was broken. PASS: every rule that applies was decided and held. NOT_VERIFIED: no rule was broken, but some applicable rule could not be decided. */
  verdict: TemporalVerdict;
  /** True only for PASS. A report with missing evidence is not valid. */
  valid: boolean;
  eventsChecked: number;
  /** Sandbox-authorization and storage-diagnostic events. They are outside the lifecycle and were not checked against it. */
  administrativeEvents: number;
  decisions: Array<{ decisionId: string; family: Family | null; events: number; finalStatus: string | null; valid: boolean }>;
  violations: Counterexample[];
  notVerified: NotVerified[];
}

/** Check every decision in a ledger slice, plus the rules that span decisions. */
export function verifyAuditTraces(events: TraceEvent[], contextFor: (decisionId: string) => TraceContext = () => ({})): TemporalReport {
  const byDecision = new Map<string, TraceEvent[]>();
  const violations: Counterexample[] = [];
  const hashes = new Map<string, TraceEvent>();
  const operations = new Map<string, string>();
  const ordered = [...events].sort((a, b) => a.sequence - b.sequence);
  let administrativeEvents = 0;
  for (const event of ordered) {
    if (isAdministrativeEvent(event)) {
      administrativeEvents++;
      if (event.eventHash) { if (hashes.has(event.eventHash)) violations.push(violation('REPLAY', [event], 0, null, `Event hash ${event.eventHash.slice(0, 12)}… also appears at sequence ${hashes.get(event.eventHash)!.sequence}.`)); else hashes.set(event.eventHash, event); }
      continue;
    }
    const list = byDecision.get(event.decisionId) ?? [];
    list.push(event); byDecision.set(event.decisionId, list);
    if (event.eventHash) {
      if (hashes.has(event.eventHash)) violations.push(violation('REPLAY', list, list.length - 1, null, `Event hash ${event.eventHash.slice(0, 12)}… also appears at sequence ${hashes.get(event.eventHash)!.sequence}.`));
      else hashes.set(event.eventHash, event);
    }
    if (event.eventType === 'EXECUTION_INTENT' && event.operationId) {
      const owner = operations.get(event.operationId);
      if (owner !== undefined && owner !== event.decisionId) violations.push(violation('REPLAY', list, list.length - 1, null, `Operation ${event.operationId.slice(0, 12)}… was already started by decision ${owner}.`));
      else if (owner === event.decisionId) violations.push(violation('REPLAY', list, list.length - 1, null, `Operation ${event.operationId.slice(0, 12)}… was started twice by this decision.`));
      else operations.set(event.operationId, event.decisionId);
    }
  }
  const decisions = [...byDecision].map(([decisionId, trace]) => {
    const result = verifyTrace(trace, contextFor(decisionId));
    if (result.violation) violations.push(result.violation);
    return { decisionId, family: result.family, events: trace.length, finalStatus: result.finalStatus, valid: !result.violation };
  });
  // Cross-decision replays were found while scanning, so a decision may be listed valid. Mark them.
  const replayed = new Set(violations.filter((v) => v.property.code === 'REPLAY').map((v) => v.decisionId));
  for (const decision of decisions) if (replayed.has(decision.decisionId)) decision.valid = false;
  // A rule that depends on a saved approval count or expiry is decided only when the caller supplies them.
  // The audit ledger does not carry either, so without them the answer is NOT_VERIFIED, not a pass.
  const notVerified: NotVerified[] = [];
  if (!events.length || administrativeEvents === events.length) notVerified.push({ decisionId: '-', check: 'EVENTS', reason: 'The ledger holds no lifecycle events, so there is nothing to check.' });
  for (const [decisionId, trace] of byDecision) {
    const context = contextFor(decisionId);
    const relevant = trace.some((event) => APPROVAL_EVENTS.includes(event.eventType) || event.eventType === 'EXECUTION_INTENT');
    if (!relevant) continue;
    if (context.requiredApprovals === undefined) notVerified.push({ decisionId, check: 'APPROVAL_COUNT', reason: 'The saved number of required approvals is not in the audit ledger, so approval bypass by count was not decided.' });
    if (context.expiresAt === undefined || !Number.isFinite(Date.parse(context.expiresAt))) notVerified.push({ decisionId, check: 'EXPIRY', reason: 'The saved expiry is not in the audit ledger, so approval or execution after expiry was not decided.' });
  }
  const verdict: TemporalVerdict = violations.length ? 'VIOLATION' : notVerified.length ? 'NOT_VERIFIED' : 'PASS';
  return { schemaVersion: TEMPORAL_SCHEMA, verdict, valid: verdict === 'PASS', eventsChecked: events.length, administrativeEvents, decisions, violations, notVerified };
}
