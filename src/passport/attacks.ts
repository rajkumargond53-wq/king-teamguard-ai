/**
 * Realistic changes to a COPY of a passport, for the Tamper Lab and for the tests.
 *
 * The original is never touched. By default each change is "re-sealed": the section
 * and root digests are recomputed after the edit, the way a careful forger would. That
 * is the hard case. A bare digest check cannot catch it, so the deeper checks (the
 * receipt recomputation, the policy trace, the theorem list, the hash chain) have to.
 * Which check catches each change is part of the description, not decided here:
 * the verifier judges every copy.
 */
import type { Passport } from './spec';
import { seal } from './tools';

export type AttackId = 'math-input' | 'inflated-probability' | 'policy-trace' | 'theorem-claim' | 'approval-evidence' | 'audit-event';
export interface Attack { id: AttackId; label: string; detail: string; passport: Passport }
export const ATTACKS: Array<{ id: AttackId; label: string }> = [
  { id: 'math-input', label: 'Change one estimate in the receipt' },
  { id: 'inflated-probability', label: 'Inflate the deadline probability' },
  { id: 'policy-trace', label: 'Flip one policy rule result' },
  { id: 'theorem-claim', label: 'Weaken a theorem statement' },
  { id: 'approval-evidence', label: 'Add an approval that never happened' },
  { id: 'audit-event', label: 'Edit an audit event' },
];

export function alterPassport(original: Passport, id: AttackId, reseal = true): Attack | null {
  const copy = structuredClone(original); const { sections } = copy;
  const label = ATTACKS.find((item) => item.id === id)!.label; let detail: string | null = null;
  if (id === 'math-input') {
    const entry = sections.mathematics && Object.entries(sections.mathematics.receipt.normalizedInput.durationsByIssue)[0];
    if (!entry) return null;
    entry[1].pessimisticDays += 1; detail = `The pessimistic estimate of ${entry[0]} was raised by one day inside the receipt.`;
  } else if (id === 'inflated-probability') {
    if (!sections.mathematics) return null;
    sections.mathematics.forecast.deadlineProbability = 0.99; detail = 'The reported deadline probability was changed to 99%.';
  } else if (id === 'policy-trace') {
    const row = sections.policy?.plans[0]?.trace.find((item) => item.outcome === 'SATISFIED' || item.outcome === 'VIOLATED');
    if (!row) return null;
    const was = row.outcome; row.outcome = was === 'SATISFIED' ? 'VIOLATED' : 'SATISFIED'; detail = `The result of rule ${row.ruleId} was changed from ${was} to ${row.outcome}.`;
  } else if (id === 'theorem-claim') {
    const theorem = sections.formal?.policyTheorems[0];
    if (!theorem) return null;
    theorem.statement = 'True'; detail = `The statement of ${theorem.id} was replaced by "True".`;
  } else if (id === 'approval-evidence') {
    const decision = sections.authorization?.decisions[0];
    if (!decision) return null;
    decision.approvalsRecorded += 1; decision.approvers.push('acct-invented'); detail = `An approver who never approved was added to ${decision.decisionId}.`;
  } else {
    const event = sections.audit?.events[1] ?? sections.audit?.events[0];
    if (!event) return null;
    event.outcome = `${event.outcome} (edited)`; detail = `The recorded outcome of audit event ${event.sequence} was changed.`;
  }
  const { digests: _old, ...rest } = copy;
  return { id, label, detail, passport: reseal ? seal(rest) : copy };
}
