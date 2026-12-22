/**
 * Correlates saved decision records with the audit events that were recorded for them.
 *
 * Why this exists
 *   The audit ledger does not carry the number of approvals a decision needed, or
 *   when it expired. Both live in the saved decision record. A record is mutable
 *   storage, so it is not trusted just because it is current. It is trusted only for
 *   the parts the ledger already binds:
 *
 *     - Every audit event of a decision carries `planHash`, which is the SHA-256 of
 *       the decision envelope. The envelope never changes after the proposal.
 *     - Events are chained by hash, so a bound digest cannot be swapped later.
 *     - So if the envelope in the record hashes to the digest in the events, the
 *       envelope (approval mode, expiry, proposer, versions) is the one that existed
 *       when the proposal was recorded.
 *
 *   The mutable parts of a record (status, revision, the approvals list) are never
 *   used to decide anything. The approvals list is only compared with the ledger.
 *
 * What it returns
 *   For each decision, either BOUND with a context for verifyAuditTraces, or
 *   NOT_VERIFIED with the checks that failed. Missing, inconsistent or unavailable
 *   evidence is never turned into a pass, and it never guesses a value.
 *
 * It is a pure function. It reads nothing, writes nothing and calls no service.
 */
import type { AuditEvent, DecisionRecord } from './contracts';
import { isAdministrativeEvent, verifyAuditTraces, type TemporalReport, type TraceContext } from './temporal';

export const EVIDENCE_SCHEMA = 'king-temporal-evidence-1' as const;
/** The envelope version this check understands. Any other version stays NOT_VERIFIED. */
export const SUPPORTED_ENVELOPE = 'phase4b-decision-1.1.0';
/** An approval record and its audit event are written a moment apart. */
export const APPROVAL_CLOCK_TOLERANCE_MS = 60_000;

export type EvidenceCheckName = 'RECORD' | 'TENANT' | 'DIGEST' | 'VERSION' | 'APPROVAL_IDENTITIES' | 'TIMESTAMPS' | 'EXPIRY';
export interface EvidenceCheck { name: EvidenceCheckName; status: 'BOUND' | 'INCONSISTENT' | 'UNAVAILABLE'; detail: string }
export interface DecisionEvidence {
  decisionId: string;
  status: 'BOUND' | 'NOT_VERIFIED';
  checks: EvidenceCheck[];
  /** Present only when every check is BOUND. */
  context: TraceContext | null;
}

/** What the correlation needs from the implementation. Passed in so this file has no import cycle. */
export interface EvidenceTools {
  digestOf(envelope: DecisionRecord['envelope']): string;
  requiredApprovals(envelope: DecisionRecord['envelope']): 1 | 2;
}

const HASH = /^[a-f0-9]{64}$/;
const time = (value: unknown) => typeof value === 'string' ? Date.parse(value) : NaN;

/** The part of a record this check is allowed to read. The status and revision are left out on purpose. */
export type BoundRecord = Pick<DecisionRecord, 'envelope' | 'decisionDigest' | 'approvals'>;

export function correlateDecision(decisionId: string, events: AuditEvent[], record: BoundRecord | null | undefined, tenantId: string, tools: EvidenceTools): DecisionEvidence {
  const checks: EvidenceCheck[] = [];
  const add = (name: EvidenceCheckName, status: EvidenceCheck['status'], detail: string) => checks.push({ name, status, detail });
  const done = (): DecisionEvidence => {
    const bound = checks.every((check) => check.status === 'BOUND');
    return { decisionId, status: bound ? 'BOUND' : 'NOT_VERIFIED', checks, context: null };
  };
  if (!record || typeof record !== 'object' || !record.envelope || typeof record.envelope !== 'object') {
    add('RECORD', 'UNAVAILABLE', 'No saved decision record was available for this decision.');
    return done();
  }
  const { envelope } = record;
  if (envelope.decisionId !== decisionId) { add('RECORD', 'INCONSISTENT', 'The saved record names a different decision.'); return done(); }
  add('RECORD', 'BOUND', 'A saved record was read for this decision.');

  const own = events.filter((event) => event.decisionId === decisionId);
  add('TENANT', envelope.tenantId === tenantId && own.every((event) => event.tenantId === tenantId) ? 'BOUND' : 'INCONSISTENT',
    envelope.tenantId === tenantId && own.every((event) => event.tenantId === tenantId) ? 'The record and every audit event belong to this tenant.' : 'The record or an audit event belongs to another tenant.');

  // The digest is the link between a mutable record and the unchangeable ledger.
  let digest = '';
  try { digest = tools.digestOf(envelope); } catch { digest = ''; }
  const stored = HASH.test(record.decisionDigest ?? '') && record.decisionDigest === digest;
  const proposed = own.find((event) => event.eventType === 'PROPOSED');
  const bound = own.every((event) => event.planHash === digest);
  if (!stored) add('DIGEST', 'INCONSISTENT', 'The saved envelope does not hash to the digest stored with it.');
  else if (!proposed) add('DIGEST', 'UNAVAILABLE', 'The ledger has no PROPOSED event, so the digest was never bound.');
  else if (!bound) add('DIGEST', 'INCONSISTENT', 'An audit event for this decision carries a different envelope digest.');
  else add('DIGEST', 'BOUND', 'The saved envelope hashes to the digest that every audit event carries.');

  const versionOk = envelope.schemaVersion === SUPPORTED_ENVELOPE && envelope.proposalVersion === 1
    && own.every((event) => event.policyVersion === envelope.policyVersion && event.algorithmVersion === envelope.algorithmVersion && event.inputHash === envelope.snapshotHash)
    && (record.approvals ?? []).every((approval) => approval.decisionDigest === digest && approval.proposalRevision === envelope.proposalVersion);
  add('VERSION', versionOk ? 'BOUND' : 'INCONSISTENT', versionOk ? 'Envelope version, policy version, algorithm version and snapshot hash agree with the ledger.' : 'A version, policy, algorithm or snapshot value differs between the record and the ledger.');

  const approvalEvents = own.filter((event) => event.eventType === 'APPROVAL_RECORDED');
  const actors = approvalEvents.map((event) => event.actorAccountId);
  const recorded = (record.approvals ?? []).map((approval) => approval.accountId);
  const distinct = (list: Array<string | null>) => list.every((id) => typeof id === 'string' && id.length > 0) && new Set(list).size === list.length;
  const sameSet = distinct(actors) && distinct(recorded) && actors.length === recorded.length && actors.every((id) => id !== null && recorded.includes(id));
  const proposerOk = !proposed || proposed.actorAccountId === envelope.proposedByAccountId;
  if (!sameSet) add('APPROVAL_IDENTITIES', 'INCONSISTENT', 'The approvers saved in the record are not the approvers the ledger recorded, or an identity repeats.');
  else if (!proposerOk) add('APPROVAL_IDENTITIES', 'INCONSISTENT', 'The ledger proposer is not the proposer saved in the envelope.');
  else add('APPROVAL_IDENTITIES', 'BOUND', `${actors.length} approver identit${actors.length === 1 ? 'y matches' : 'ies match'} between the record and the ledger.`);

  const expires = time(envelope.expiresAt);
  const approvalTimesOk = (record.approvals ?? []).every((approval) => {
    const event = approvalEvents.find((candidate) => candidate.actorAccountId === approval.accountId);
    return !!event && Number.isFinite(time(approval.approvedAt)) && Math.abs(time(approval.approvedAt) - time(event.occurredAt)) <= APPROVAL_CLOCK_TOLERANCE_MS;
  });
  const ordered = own.every((event, index) => Number.isFinite(time(event.occurredAt)) && (index === 0 || time(event.occurredAt) >= time(own[index - 1].occurredAt)));
  if (!ordered || !approvalTimesOk) add('TIMESTAMPS', 'INCONSISTENT', 'Event times are out of order, unreadable, or differ from the saved approval times.');
  else add('TIMESTAMPS', 'BOUND', 'Event times are in order and match the saved approval times within one minute.');

  if (!Number.isFinite(expires)) add('EXPIRY', 'UNAVAILABLE', 'The saved envelope has no readable expiry.');
  else if (proposed && expires <= time(proposed.occurredAt)) add('EXPIRY', 'INCONSISTENT', 'The saved expiry is not after the proposal time.');
  else add('EXPIRY', 'BOUND', 'The expiry comes from the envelope that the ledger binds.');

  const result = done();
  if (result.status === 'BOUND') result.context = { requiredApprovals: tools.requiredApprovals(envelope), expiresAt: envelope.expiresAt };
  return result;
}

/** Correlate every decision that has events. Records for decisions that have none are ignored. */
export function correlateEvidence(events: AuditEvent[], records: Map<string, BoundRecord | null>, tenantId: string, tools: EvidenceTools, administrative: (event: AuditEvent) => boolean = () => false): DecisionEvidence[] {
  const ids = [...new Set(events.filter((event) => !administrative(event)).map((event) => event.decisionId))].sort();
  return ids.map((id) => correlateDecision(id, events.filter((event) => !administrative(event)), records.get(id), tenantId, tools));
}

export interface EvidenceVerification { report: TemporalReport; evidence: DecisionEvidence[] }

/**
 * The temporal check with saved-record evidence. A decision whose evidence is BOUND
 * gets its approval count and expiry decided. Any other decision keeps the
 * NOT_VERIFIED answer from verifyAuditTraces, with the reason the evidence failed.
 */
export function verifyWithEvidence(events: AuditEvent[], records: Map<string, BoundRecord | null>, tenantId: string, tools: EvidenceTools): EvidenceVerification {
  const evidence = correlateEvidence(events, records, tenantId, tools, isAdministrativeEvent);
  const contexts = new Map(evidence.filter((item) => item.context).map((item) => [item.decisionId, item.context!]));
  const report = verifyAuditTraces(events, (id) => contexts.get(id) ?? {});
  report.notVerified = report.notVerified.map((item) => {
    const found = evidence.find((entry) => entry.decisionId === item.decisionId);
    const failed = found?.checks.filter((check) => check.status !== 'BOUND') ?? [];
    return failed.length ? { ...item, reason: `The saved decision record was not accepted as evidence. ${failed.map((check) => check.detail).join(' ')}` } : item;
  });
  return { report, evidence };
}
