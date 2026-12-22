import { createHash } from 'node:crypto';
import type {
  ApprovalEvidence, DecisionEnvelope, DecisionRecord, GovernanceActor, GovernanceCapabilities,
  GovernancePolicy, GovernanceRepository, JiraExecutionAdapter, ReversibleChange, ReversibleField,
  TenantTransaction, AuditEvent, AuditLedger, ExecutionSnapshot, JiraFieldValue, GovernanceAuthorizer, JiraIssueState,
  AuthorizationSubject, RoleAuthorization, SandboxConfiguration, DispatchOutcome, DispatchState, BeforeJiraWrite,
} from './contracts.js';
import { isAdministrativeEvent } from './temporal';
import { verifyWithEvidence, type BoundRecord, type DecisionEvidence } from './evidence';

export const GOVERNANCE_ALGORITHM_VERSION = 'phase4b-governance-1.1.0';
export const MAX_CHANGES = 100;
/** Records read for one temporal check. The ledger is bounded to 1,000 events. */
const MAX_EVIDENCE_DECISIONS = 200;
const RECONCILIATION_WAIT_MS = 30_000; // Exceeds the 25-second UI resolver invocation limit.
const FIELDS: ReversibleField[] = ['labels', 'priority', 'duedate'];

export class GovernanceError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export function fenceRoleAuthorization(tx: TenantTransaction, actor: GovernanceActor, subject: AuthorizationSubject, authorization: RoleAuthorization | undefined, now: number): RoleAuthorization {
  if (!authorization || !tx.expectRoleAuthorization || authorization.actor.tenantId !== actor.tenantId
    || authorization.actor.accountId !== actor.accountId || authorization.subject.kind !== subject.kind
    || authorization.subject.id !== subject.id || authorization.subject.digest !== subject.digest || authorization.subject.revision !== subject.revision) {
    throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Current server authorization for the exact subject is required.');
  }
  if (!Number.isFinite(authorization.validBefore) || now >= authorization.validBefore) throw new GovernanceError('DECISION_EXPIRED', 'The authorization has expired.');
  tx.expectRoleAuthorization(authorization);
  return authorization;
}

const dispatchKey = (operationId: string, direction: 'execute' | 'rollback', issueKey: string, operation: 'set' | 'label', attempt = 0) =>
  canonicalDigest(direction === 'rollback' && attempt > 0
    ? { operationId, direction, issueKey, operation, attempt }
    : { operationId, direction, issueKey, operation });

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value as object).sort().map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`;
}
export function canonicalDigest(value: unknown): string {
  return createHash('sha256').update(stable(value)).digest('hex');
}
export function decisionDigest(envelope: DecisionEnvelope): string { return canonicalDigest(envelope); }
function assertProposalIntegrity(record: DecisionRecord): void {
  // Check the persisted canonical digest before schema validation so modified
  // records are classified as tampering, even when the modification also
  // makes the proposal structurally invalid.
  if (!record || !record.envelope || !/^[a-f0-9]{64}$/.test(record.decisionDigest ?? '') || record.decisionDigest !== decisionDigest(record.envelope)) {
    throw new GovernanceError('PROPOSAL_CORRUPTED', 'Persisted proposal integrity validation failed.');
  }
}
export function requiredApprovalCount(envelope: DecisionEnvelope): 1 | 2 {
  return envelope.approvalMode === 'dual' || envelope.policyOutcome === 'REQUIRE_DUAL_APPROVAL' ? 2 : 1;
}
function approvalsMatchProposal(record: DecisionRecord): boolean {
  const identities = record.approvals.map((approval) => approval.accountId);
  return identities.every((identity) => typeof identity === 'string' && identity.length > 0)
    && new Set(identities).size === identities.length
    && (requiredApprovalCount(record.envelope) !== 2 || !identities.includes(record.envelope.proposedByAccountId))
    && record.approvals.every((approval) => approval.decisionDigest === record.decisionDigest && approval.proposalRevision === record.envelope.proposalVersion)
    && identities.length >= requiredApprovalCount(record.envelope);
}

function assertApprovalLease(record: DecisionRecord, lease: SandboxConfiguration | null): void {
  if (!lease || !Number.isSafeInteger(lease.revision) || lease.revision < 1 || lease.tenantId !== record.envelope.tenantId
    || record.envelope.projectIds.length !== 1 || record.envelope.projectIds[0] !== lease.projectId
    || record.approvals.some(approval => approval.sandboxLeaseRevision !== lease.revision)) {
    throw new GovernanceError('APPROVAL_LEASE_STALE', 'Create a fresh proposal and collect approvals under the current sandbox lease.');
  }
}

function validFieldValue(field: ReversibleField, value: JiraFieldValue): boolean {
  if (field === 'labels') return Array.isArray(value) && value.length <= 50 && value.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 255) && new Set(value).size === value.length;
  if (field === 'priority') return value === null || (typeof value === 'string' && value.length <= 64);
  if (value === null) return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export function validateEnvelope(envelope: DecisionEnvelope): void {
  if (!envelope || envelope.schemaVersion !== 'phase4b-decision-1.1.0' || envelope.proposalVersion !== 1 || !envelope.decisionId || !envelope.tenantId || !envelope.proposedByAccountId || !envelope.snapshotId || !/^[a-f0-9]{64}$/.test(envelope.snapshotHash)) throw new GovernanceError('INVALID_ENVELOPE', 'Decision evidence is incomplete or malformed.');
  if (!['decision-plan', 'governance-annotation'].includes(envelope.actionKind) || !envelope.utilityAssumptions || !['none', 'explicit'].includes(envelope.utilityAssumptions.kind) || typeof envelope.utilityAssumptions.description !== 'string' || envelope.utilityAssumptions.description.length > 1000) throw new GovernanceError('INVALID_ENVELOPE', 'Action type or utility assumptions are invalid.');
  if (!envelope.mathematicalEvidence || typeof envelope.mathematicalEvidence.engineVersion !== 'string' || !/^[a-f0-9]{64}$/.test(envelope.mathematicalEvidence.inputHash) || !/^[a-f0-9]{64}$/.test(envelope.mathematicalEvidence.graphDigest) || typeof envelope.mathematicalEvidence.forecastProduced !== 'boolean' || !Array.isArray(envelope.mathematicalEvidence.warnings) || envelope.mathematicalEvidence.warnings.length > 100) throw new GovernanceError('INVALID_ENVELOPE', 'Mathematical evidence binding is malformed.');
  if (envelope.actionKind === 'governance-annotation' && (envelope.utilityAssumptions.kind !== 'none' || envelope.mathematicalEvidence.forecastProduced)) throw new GovernanceError('INVALID_ENVELOPE', 'Governance annotations cannot carry utility claims or schedule forecasts.');
  if (!Array.isArray(envelope.projectKeys) || !envelope.projectKeys.length || new Set(envelope.projectKeys).size !== envelope.projectKeys.length || envelope.projectKeys.some((x) => !/^[A-Z][A-Z0-9_]{0,49}$/.test(x))) throw new GovernanceError('INVALID_SCOPE', 'Authorized project scope is invalid.');
  if (!Array.isArray(envelope.projectIds) || envelope.projectIds.length !== envelope.projectKeys.length || new Set(envelope.projectIds).size !== envelope.projectIds.length || envelope.projectIds.some((x) => !/^\d+$/.test(x))) throw new GovernanceError('INVALID_SCOPE', 'Immutable Jira project IDs are required.');
  if (!Array.isArray(envelope.issueKeys) || !envelope.issueKeys.length || new Set(envelope.issueKeys).size !== envelope.issueKeys.length || envelope.issueKeys.some((x) => !/^[A-Z][A-Z0-9_]*-\d+$/.test(x))) throw new GovernanceError('INVALID_SCOPE', 'Affected issue scope is invalid.');
  if (!Array.isArray(envelope.issueIds) || envelope.issueIds.length !== envelope.issueKeys.length || new Set(envelope.issueIds).size !== envelope.issueIds.length || envelope.issueIds.some((x) => !/^\d+$/.test(x))) throw new GovernanceError('INVALID_SCOPE', 'Immutable Jira issue IDs are required.');
  if (!Array.isArray(envelope.changes) || !envelope.changes.length || envelope.changes.length > MAX_CHANGES) throw new GovernanceError('INVALID_CHANGES', 'Mutation set is empty or exceeds the supported limit.');
  const seen = new Set<string>();
  for (const c of envelope.changes) {
    const id = `${c.issueKey}:${c.field}`;
    if (!FIELDS.includes(c.field) || !['set', 'add-label'].includes(c.operation ?? 'set') || seen.has(id) || !envelope.issueKeys.includes(c.issueKey) || !envelope.projectKeys.includes(c.projectKey) || !validFieldValue(c.field, c.before) || !validFieldValue(c.field, c.after) || stable(c.before) === stable(c.after)) throw new GovernanceError('INVALID_CHANGE', 'A proposed change is unsupported, duplicated, out of scope, or not reversible.');
    if (c.operation === 'add-label') {
      const before = c.before as string[]; const after = c.after as string[];
      const additions = after.filter((label) => !before.includes(label));
      if (envelope.actionKind !== 'governance-annotation' || c.field !== 'labels' || additions.length !== 1 || before.some((label) => !after.includes(label)) || additions[0] !== 'teamguard-deferral-candidate') throw new GovernanceError('INVALID_CHANGE', 'Governance annotations must add only the fixed candidate label without removing existing labels.');
    } else if (envelope.actionKind === 'governance-annotation') throw new GovernanceError('INVALID_CHANGE', 'A governance annotation plan cannot authorize other Jira edits.');
    seen.add(id);
  }
  const changedIssues = [...new Set(envelope.changes.map((c) => c.issueKey))].sort();
  if (changedIssues.length !== envelope.issueKeys.length || changedIssues.some((key, i) => key !== [...envelope.issueKeys].sort()[i])) throw new GovernanceError('INVALID_SCOPE', 'Issue scope must exactly match the issues with proposed field changes.');
  if (!['single', 'dual'].includes(envelope.approvalMode)
    || (envelope.policyOutcome === 'REQUIRE_DUAL_APPROVAL' && envelope.approvalMode !== 'dual')) {
    throw new GovernanceError('INVALID_APPROVAL_MODE', 'Approval mode does not satisfy the persisted policy.');
  }
  if (Number.isNaN(Date.parse(envelope.expiresAt))) throw new GovernanceError('INVALID_EXPIRY', 'Decision expiry is invalid.');
}

function ledgerEvent(ledger: AuditLedger, input: Omit<AuditEvent, 'sequence' | 'tenantId' | 'previousHash' | 'eventHash'>): AuditEvent {
  const withoutHash = { ...input, sequence: ledger.sequence + 1, tenantId: ledger.tenantId, previousHash: ledger.headHash };
  return { ...withoutHash, eventHash: canonicalDigest(withoutHash) };
}
const GENESIS = '0'.repeat(64);
function follows(tenantId: string, sequence: number, previousHash: string, event: AuditEvent) {
  const { eventHash, ...payload } = event;
  return event.sequence === sequence + 1 && event.previousHash === previousHash
    && event.tenantId === tenantId && canonicalDigest(payload) === eventHash;
}
export function verifyLedger(ledger: AuditLedger, events: AuditEvent[]): { valid: boolean; issue: string | null; sequence: number } {
  let previousHash = GENESIS;
  let sequence = 0;
  for (const event of events) {
    if (!follows(ledger.tenantId, sequence, previousHash, event)) return { valid: false, issue: 'Ledger sequence, linkage, tenant or event digest is invalid.', sequence };
    sequence++;
    previousHash = event.eventHash;
  }
  if (sequence !== ledger.sequence || previousHash !== ledger.headHash) return { valid: false, issue: 'Ledger head does not match stored events; tail truncation is detectable only with a trusted external checkpoint.', sequence };
  return { valid: true, issue: null, sequence };
}

/** Verify a stable head with bounded pages and retain only one page at a time. */
export async function verifyPagedLedger(repository: GovernanceRepository, tenantId: string, clock = () => performance.now(), onEvent?: (event: AuditEvent) => void) {
  const started = clock();
  const readHead = () => repository.transact(tenantId, tx => tx.getLedger());
  const head = await readHead();
  const PAGE_SIZE = 25;
  const MAX_EVENTS = 1000;
  const BUDGET_MS = 10_000;
  let sequence = 0;
  let previousHash = GENESIS;
  let issue: string | null = null;
  let complete = false;
  // `stopped` marks a limit. Without it, an unverified ledger means a record failed.
  const result = () => ({ valid: complete && !issue, complete, issue, sequence: head.sequence, verifiedThrough: sequence, headHash: head.headHash });
  if (head.tenantId !== tenantId || !Number.isSafeInteger(head.sequence) || head.sequence < 0 || !/^[a-f0-9]{64}$/.test(head.headHash)) {
    return { ...result(), issue: 'Audit head is malformed or belongs to another tenant.' };
  }
  if (head.sequence > MAX_EVENTS) return { ...result(), stopped: true, issue: 'Audit exceeds the 1,000-event verification limit.' };
  let pages = 0;
  while (sequence < head.sequence && !issue) {
    if (++pages > Math.ceil(MAX_EVENTS / PAGE_SIZE)) return { ...result(), stopped: true, issue: 'Audit exceeds the page verification limit.' };
    if (clock() - started >= BUDGET_MS) return { ...result(), stopped: true, issue: 'Audit verification exceeded its time budget.' };
    const limit = Math.min(PAGE_SIZE, head.sequence - sequence);
    const page = await repository.listAuditEvents(tenantId, sequence, limit);
    if (!page.events.length || page.events.length > limit) { issue = 'Audit page was missing or exceeded its bound.'; break; }
    for (const event of page.events) {
      if (!follows(tenantId, sequence, previousHash, event)) { issue = 'Audit sequence, linkage, tenant or event digest is invalid.'; break; }
      sequence++;
      previousHash = event.eventHash;
      onEvent?.(event);
    }
    if (!issue && page.nextSequence !== null && page.nextSequence !== sequence) issue = 'Audit cursor does not match the verified sequence.';
  }
  if (clock() - started >= BUDGET_MS) return { ...result(), stopped: true, issue: 'Audit verification exceeded its time budget.' };
  if (!issue && (await repository.listAuditEvents(tenantId, head.sequence, 1)).events.length) issue = 'Audit records extend beyond the recorded head.';
  const finalHead = await readHead();
  if (clock() - started >= BUDGET_MS) return { ...result(), stopped: true, issue: 'Audit verification exceeded its time budget.' };
  if (finalHead.tenantId !== tenantId || finalHead.sequence !== head.sequence || finalHead.headHash !== head.headHash) {
    return { ...result(), stopped: true, issue: 'Audit head changed during verification. Retry with a fresh snapshot.' };
  }
  if (!issue && previousHash !== head.headHash) issue = 'Verified events do not match the stored audit head.';
  complete = !issue && sequence === head.sequence;
  return result();
}

/**
 * Read-only temporal check. It reuses the hash-chain verification above, then asks
 * the pure trace verifier whether the verified events form legal approval and
 * rollback histories. Nothing is written. Temporal results are reported only for a
 * complete, valid chain, because a gap or forgery would make any trace claim unsound.
 */
export async function verifyPagedTemporal(repository: GovernanceRepository, tenantId: string, clock = () => performance.now()) {
  const events: AuditEvent[] = [];
  const ledger = await verifyPagedLedger(repository, tenantId, clock, (event) => { events.push(event); });
  if (!ledger.valid) return { ledger, temporal: null, evidence: [] as DecisionEvidence[], events: [] as AuditEvent[], records: [] as BoundRecord[] };
  // Read the saved records of the decisions that appear in the ledger. This is a read-only
  // transaction: it calls getDecision and nothing else, so it commits no write.
  const ids = [...new Set(events.filter((event) => !isAdministrativeEvent(event)).map((event) => event.decisionId))].slice(0, MAX_EVIDENCE_DECISIONS);
  const found = new Map<string, BoundRecord | null>();
  try {
    await repository.transact(tenantId, async (tx) => {
      for (const id of ids) {
        const record = await tx.getDecision(id);
        // Only the parts that the ledger binds are kept. Status and revision are dropped here.
        found.set(id, record && record.envelope?.tenantId === tenantId ? { envelope: record.envelope, decisionDigest: record.decisionDigest, approvals: record.approvals } : null);
      }
    });
  } catch { found.clear(); }
  const { report, evidence } = verifyWithEvidence(events, found, tenantId, { digestOf: decisionDigest, requiredApprovals: requiredApprovalCount });
  const records = [...found.values()].filter((record): record is BoundRecord => record !== null);
  return { ledger, temporal: report, evidence, events, records };
}

export async function appendAuditEvent(tx: TenantTransaction, fields: Omit<AuditEvent, 'sequence' | 'tenantId' | 'previousHash' | 'eventHash'>): Promise<void> {
  const ledger = await tx.getLedger();
  const event = ledgerEvent(ledger, fields);
  const next = { tenantId: ledger.tenantId, sequence: event.sequence, headHash: event.eventHash };
  await tx.putLedger(next, event, ledger.sequence);
}
function clone<T>(v: T): T { return structuredClone(v); }
function scopeMatch(actor: GovernanceActor, envelope: DecisionEnvelope): void {
  if (actor.tenantId !== envelope.tenantId) throw new GovernanceError('TENANT_MISMATCH', 'Decision belongs to a different Jira tenant.');
}
function policyAllows(outcome: DecisionEnvelope['policyOutcome']): boolean { return outcome === 'ALLOW_PROPOSAL' || outcome === 'REQUIRE_APPROVAL' || outcome === 'REQUIRE_DUAL_APPROVAL'; }

function assertIssueIdentity(envelope: DecisionEnvelope, key: string, issue: JiraIssueState): void {
  const issueIndex = envelope.issueKeys.indexOf(key);
  const projectIndex = envelope.projectKeys.indexOf(key.slice(0, key.lastIndexOf('-')));
  if (issueIndex < 0 || projectIndex < 0 || issue.issueKey !== key || issue.projectKey !== envelope.projectKeys[projectIndex]
    || issue.projectId !== envelope.projectIds[projectIndex] || issue.issueId !== envelope.issueIds[issueIndex]) {
    throw new GovernanceError('SCOPE_MISMATCH', 'Jira immutable project or issue identity differs from the persisted proposal.');
  }
}

function annotationLabel(change: ReversibleChange): string {
  return (change.after as string[]).find(label => !(change.before as string[]).includes(label))!;
}

function matchesChange(change: ReversibleChange, value: JiraFieldValue | undefined, side: 'before' | 'after') {
  if (change.operation === 'add-label') {
    return Array.isArray(value) && value.includes(annotationLabel(change)) === (side === 'after');
  }
  return value !== undefined && stable(value) === stable(change[side]);
}

/** Rollback is limited to effects actually observed in the recorded post-state. */
export function verifiedRollbackChanges(record: DecisionRecord): ReversibleChange[] {
  if (!['EXECUTED', 'PARTIAL'].includes(record.status) || !record.execution || !record.actualAfter || record.rollbackStatus) return [];
  const snapshots = new Map(record.actualAfter.map(snapshot => [snapshot.issueKey, snapshot]));
  const changes: ReversibleChange[] = [];
  for (const change of record.envelope.changes) {
    const snapshot = snapshots.get(change.issueKey);
    if (!snapshot || snapshot.projectKey !== change.projectKey) return [];
    const value = snapshot.fields[change.field];
    if (matchesChange(change, value, 'after')) {
      if (record.execution.authorization && !record.execution.completedIssueKeys.includes(change.issueKey)) continue;
      changes.push(change);
    }
    else if (record.status === 'EXECUTED' || !matchesChange(change, value, 'before')) return [];
  }
  return changes;
}

export class GovernanceService {
  constructor(private readonly repository: GovernanceRepository, private readonly jira: JiraExecutionAdapter, private readonly policy: GovernancePolicy, private readonly authorizer: GovernanceAuthorizer, private readonly now: () => Date = () => new Date()) {}

  async propose(actor: GovernanceActor, envelope: DecisionEnvelope): Promise<DecisionRecord> {
    scopeMatch(actor, envelope); validateEnvelope(envelope);
    if (actor.accountId !== envelope.proposedByAccountId) throw new GovernanceError('PROPOSER_MISMATCH', 'Proposal creator must match the trusted Forge invocation identity.');
    const policyResult = this.policy.evaluate(envelope);
    if (!policyAllows(envelope.policyOutcome) || envelope.policyVersion !== this.policy.version || policyResult.outcome !== envelope.policyOutcome || policyResult.policyHash !== envelope.policyHash) throw new GovernanceError('POLICY_BLOCKED', 'Denied, incomplete, or stale policy evidence cannot enter approval.');
    const decisionHash = decisionDigest(envelope);
    return this.repository.transact(actor.tenantId, async (tx) => {
      if (await tx.getDecision(envelope.decisionId)) throw new GovernanceError('DUPLICATE_DECISION', 'Decision ID already exists.');
      const record: DecisionRecord = { envelope: clone(envelope), decisionDigest: decisionHash, revision: 1, status: 'PENDING_APPROVAL', approvals: [], rejectedBy: null, execution: null, actualAfter: null, rollbackDigest: null, rollbackStatus: null, updatedAt: this.now().toISOString() };
      await tx.putDecision(record, null);
      await appendAuditEvent(tx, this.event(record, actor.accountId, 'PROPOSED', 'pending approval'));
      return clone(record);
    });
  }

  async get(actor: GovernanceActor, id: string): Promise<DecisionRecord> {
    return this.repository.transact(actor.tenantId, async (tx) => {
      const record = await this.required(tx, id); scopeMatch(actor, record.envelope);
      assertProposalIntegrity(record);
      validateEnvelope(record.envelope);
      if (!await this.authorizer.isAuthorized(actor, record.envelope, 'view')) throw new GovernanceError('PROPOSAL_UNAUTHORIZED', 'Current Jira permissions do not allow access to this proposal.');
      return clone(record);
    });
  }

  async approve(actor: GovernanceActor, id: string, replayKey: string): Promise<DecisionRecord> {
    if (!actor.accountId || replayKey.length < 16 || replayKey.length > 128) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Approver authorization or replay evidence is invalid.');
    const reviewed = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope);
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      return clone(r);
    });
    const lease = this.repository.requiresAuthorizationFence ? await this.repository.getSandboxConfiguration(actor.tenantId) : null;
    if (!await this.authorizer.isAuthorized(actor, reviewed.envelope, 'approve')) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Approver is not authorized for this tenant and decision.');
    const outcome = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope);
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      if (r.decisionDigest !== reviewed.decisionDigest || decisionDigest(r.envelope) !== reviewed.decisionDigest) throw new GovernanceError('PROPOSAL_CORRUPTED', 'Persisted proposal changed while approval was checked.');
      if (r.revision !== reviewed.revision) throw new GovernanceError('CONCURRENT_CHANGE', 'Decision changed while approver permission was checked.');
      if (r.status !== 'PENDING_APPROVAL' || !policyAllows(r.envelope.policyOutcome)) throw new GovernanceError('INVALID_STATE', 'Decision is not eligible for approval.');
      if (actor.accountId === r.envelope.proposedByAccountId && (r.envelope.approvalMode === 'dual' || this.policy.allowsSelfApproval?.(r.envelope) !== true)) throw new GovernanceError('SELF_APPROVAL_NOT_ALLOWED', 'Current server policy requires a distinct approver for this proposal.');
      if (Date.parse(r.envelope.expiresAt) <= this.now().getTime()) { r.status = 'EXPIRED'; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1); await appendAuditEvent(tx, this.event(r, actor.accountId, 'EXPIRED', 'approval expired')); return { expired: true as const }; }
      const currentPolicy = this.policy.evaluate(r.envelope);
      if (r.envelope.policyVersion !== this.policy.version || currentPolicy.outcome !== r.envelope.policyOutcome || currentPolicy.policyHash !== r.envelope.policyHash) throw new GovernanceError('POLICY_OR_APPROVAL_STALE', 'Current policy no longer matches the proposed decision.');
      if (this.repository.requiresAuthorizationFence) {
        assertApprovalLease(r, lease);
        if (!tx.expectSandbox) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Approvals require a transactional sandbox lease.');
        await tx.expectSandbox(lease!);
      }
      const replayHash = canonicalDigest({ tenantId: actor.tenantId, replayKey });
      if (r.approvals.some((a) => a.accountId === actor.accountId) || !await tx.claimReplayKey(replayHash)) throw new GovernanceError('REPLAY_OR_DUPLICATE_APPROVER', 'Approval replay or duplicate approver was rejected.');
      const approval: ApprovalEvidence = { accountId: actor.accountId, decisionDigest: r.decisionDigest, proposalRevision: r.envelope.proposalVersion, approvedAt: this.now().toISOString(), replayKey: replayHash, ...(lease ? { sandboxLeaseRevision: lease.revision } : {}) };
      r.approvals.push(approval);
      const required = requiredApprovalCount(r.envelope);
      if (r.approvals.length >= required) r.status = 'APPROVED';
      r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
      await appendAuditEvent(tx, this.event(r, actor.accountId, 'APPROVAL_RECORDED', r.status));
      return { record: clone(r), expired: false as const };
    });
    if (outcome.expired) throw new GovernanceError('DECISION_EXPIRED', 'Approval has expired.');
    return outcome.record;
  }

  async reject(actor: GovernanceActor, id: string): Promise<DecisionRecord> {
    const reviewed = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope); this.assertCurrent(r); return clone(r);
    });
    if (!await this.authorizer.isAuthorized(actor, reviewed.envelope, 'reject')) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Rejector is not authorized.');
    return this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope); this.assertCurrent(r);
      if (r.revision !== reviewed.revision) throw new GovernanceError('CONCURRENT_CHANGE', 'Decision changed while rejector permission was checked.');
      if (r.status !== 'PENDING_APPROVAL') throw new GovernanceError('INVALID_STATE', 'Decision is not pending approval.');
      r.status = 'REJECTED'; r.rejectedBy = actor.accountId; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
      await appendAuditEvent(tx, this.event(r, actor.accountId, 'REJECTED', 'rejected')); return clone(r);
    });
  }

  async execute(actor: GovernanceActor, id: string, confirmationDigest: string, idempotencyKey: string, authorization?: RoleAuthorization): Promise<DecisionRecord> {
    if (!this.repository.durable || !this.jira.enabled) throw new GovernanceError('CAPABILITY_DISABLED', 'Execution requires authorized Jira write capability and durable transactional storage.');
    if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError('SANDBOX_NOT_AUTHORIZED', 'Execution is disabled until an administrator authorizes the sandbox and validates durable storage.');
    if (!/^[a-f0-9]{64}$/.test(idempotencyKey) || !/^[a-f0-9]{64}$/.test(confirmationDigest)) throw new GovernanceError('INVALID_CONFIRMATION', 'Execution confirmation or idempotency key is invalid.');
    const prepared = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope);
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      if (r.decisionDigest !== decisionDigest(r.envelope)) throw new GovernanceError('PROPOSAL_CORRUPTED', 'Persisted proposal integrity validation failed.');
      if (confirmationDigest !== r.decisionDigest) throw new GovernanceError('INVALID_CONFIRMATION', 'Execution confirmation does not match the persisted proposal.');
      if (r.status !== 'APPROVED' || r.envelope.policyVersion !== this.policy.version) throw new GovernanceError('POLICY_OR_APPROVAL_STALE', 'Approval or policy is stale.');
      const policyResult = this.policy.evaluate(r.envelope);
      if (policyResult.outcome !== r.envelope.policyOutcome || policyResult.policyHash !== r.envelope.policyHash || !policyAllows(policyResult.outcome)) throw new GovernanceError('POLICY_OR_APPROVAL_STALE', 'Current policy no longer permits this approved plan.');
      if (!approvalsMatchProposal(r)) throw new GovernanceError('APPROVAL_INCOMPLETE', 'Approvals do not match the exact persisted proposal version or required distinct approvers.');
      return { record: clone(r) };
    });
    const digest = prepared.record.decisionDigest;
    if (!await this.authorizer.isAuthorized(actor, prepared.record.envelope, 'execute')) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Executor is not authorized.');
    if (Date.parse(prepared.record.envelope.expiresAt) <= this.now().getTime()) {
      await this.repository.transact(actor.tenantId, async (tx) => {
        const r = await this.required(tx, id);
        if (r.revision !== prepared.record.revision || r.status !== 'APPROVED') throw new GovernanceError('CONCURRENT_CHANGE', 'Decision changed while expiry was being recorded.');
        r.status = 'EXPIRED'; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1); await appendAuditEvent(tx, this.event(r, actor.accountId, 'EXPIRED', 'approval expired'));
      });
      throw new GovernanceError('DECISION_EXPIRED', 'Approval has expired.');
    }
    // Jira reads and editmeta calls stay outside the storage transaction.
    const lease = this.repository.requiresAuthorizationFence ? await this.repository.getSandboxConfiguration(actor.tenantId) : null;
    if (this.repository.requiresAuthorizationFence) assertApprovalLease(prepared.record, lease);
    const current = await this.preflight(actor, prepared.record.envelope);
    if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError('SANDBOX_NOT_AUTHORIZED', 'Sandbox authorization changed before execution intent was created.');
    const intent = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id);
      if (r.revision !== prepared.record.revision || r.status !== 'APPROVED' || r.decisionDigest !== digest) throw new GovernanceError('CONCURRENT_CHANGE', 'Decision changed during Jira preflight; review and approve the latest state.');
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      const currentPolicy = this.policy.evaluate(r.envelope);
      if (r.envelope.policyVersion !== this.policy.version || currentPolicy.outcome !== r.envelope.policyOutcome || currentPolicy.policyHash !== r.envelope.policyHash || !policyAllows(currentPolicy.outcome)) throw new GovernanceError('POLICY_OR_APPROVAL_STALE', 'Policy changed during execution preflight.');
      if (!approvalsMatchProposal(r)) throw new GovernanceError('APPROVAL_INCOMPLETE', 'Approvals no longer match this proposal or required distinct approvers.');
      if (this.repository.requiresAuthorizationFence) {
        assertApprovalLease(r, lease);
        fenceRoleAuthorization(tx, actor, this.subject(r), authorization, this.now().getTime());
        await this.expectWriteContext(tx, r, lease);
      }
      if (!await tx.claimIdempotencyKey(canonicalDigest({ tenantId: actor.tenantId, idempotencyKey }))) throw new GovernanceError('DUPLICATE_EXECUTION', 'Execution idempotency key has already been used.');
      if (Date.parse(r.envelope.expiresAt) <= this.now().getTime()) { r.status = 'EXPIRED'; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1); await appendAuditEvent(tx, this.event(r, actor.accountId, 'EXPIRED', 'approval expired during preflight')); return { expired: true as const }; }
      const operationId = canonicalDigest({ id, digest, idempotencyKey });
      const execution: DecisionRecord['execution'] = { operationId, idempotencyKey, confirmationDigest, startedAt: this.now().toISOString(), snapshots: current, completedIssueKeys: [], failedIssueKeys: [],
        ...(this.repository.requiresAuthorizationFence ? { authorization: clone(authorization!) } : {}) };
      r.status = 'EXECUTING'; r.execution = execution; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
      // The durable intent must be committed before the Jira adapter is called.
      await appendAuditEvent(tx, this.event(r, actor.accountId, 'EXECUTION_INTENT', operationId, current));
      return { record: clone(r), current, expired: false as const };
    });
    if (intent.expired) throw new GovernanceError('DECISION_EXPIRED', 'Approval expired during execution preflight.');

    const ambiguousWrites = new Set<string>();
    for (const issueKey of [...new Set(intent.record.envelope.changes.map((c) => c.issueKey))].sort()) {
      try {
        const changes = intent.record.envelope.changes.filter((c) => c.issueKey === issueKey);
        for (const change of changes.filter((c) => c.operation === 'add-label')) {
          const label = (change.after as string[]).find((value) => !(change.before as string[]).includes(value))!;
          await this.dispatch(actor, intent.record, lease, 'execute', issueKey, 'label', check => this.jira.addLabelAsUser(actor, issueKey, label, check));
        }
        const setChanges = changes.filter((c) => (c.operation ?? 'set') === 'set');
        if (setChanges.length) {
          const fields = Object.fromEntries(setChanges.map((c) => [c.field, clone(c.after)])) as Partial<Record<ReversibleField, JiraFieldValue>>;
          await this.dispatch(actor, intent.record, lease, 'execute', issueKey, 'set', check => this.jira.updateFieldsAsUser(actor, issueKey, fields, check));
        }
      } catch {
        // A transport error can arrive after Jira committed the PUT. Resolve
        // from fresh Jira state; never treat the HTTP client outcome as proof.
        ambiguousWrites.add(issueKey);
        if (this.repository.requiresAuthorizationFence) break;
      }
    }
    const actual: ExecutionSnapshot[] = [];
    const issueKeys = [...new Set(intent.record.envelope.changes.map((c) => c.issueKey))].sort();
    const unreadable = new Set<string>();
    for (const issueKey of issueKeys) {
      try { const i = await this.jira.readIssueAsUser(actor, issueKey); assertIssueIdentity(intent.record.envelope, issueKey, i); actual.push({ issueKey, projectKey: i.projectKey, updatedAt: i.updatedAt, fields: i.fields }); }
      catch { unreadable.add(issueKey); }
    }
    return this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id);
      if (r.revision !== intent.record.revision || r.status !== 'EXECUTING' || r.execution?.operationId !== intent.record.execution?.operationId) throw new GovernanceError('CONCURRENT_CHANGE', 'Execution state changed before the Jira result was persisted; reconcile the durable intent.');
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      const stateByIssue = new Map(actual.map((snapshot) => [snapshot.issueKey, snapshot]));
      const matchesAfter = (issueKey: string) => intent.record.envelope.changes.filter((c) => c.issueKey === issueKey).every((c) => c.operation === 'add-label'
        ? Array.isArray(stateByIssue.get(issueKey)?.fields.labels) && (stateByIssue.get(issueKey)?.fields.labels as string[]).includes((c.after as string[]).find((label) => !(c.before as string[]).includes(label))!)
        : stable(stateByIssue.get(issueKey)?.fields[c.field]) === stable(c.after));
      const matchesBefore = (issueKey: string) => intent.record.envelope.changes.filter((c) => c.issueKey === issueKey).every((c) => c.operation === 'add-label'
        ? Array.isArray(stateByIssue.get(issueKey)?.fields.labels) && !(stateByIssue.get(issueKey)?.fields.labels as string[]).includes((c.after as string[]).find((label) => !(c.before as string[]).includes(label))!)
        : stable(stateByIssue.get(issueKey)?.fields[c.field]) === stable(c.before));
      const attempts = await this.dispatchStates(tx, r);
      const hasAcknowledgment = (key: string) => !attempts || attempts.get(key)?.every(state => state === 'acknowledged');
      const isDefiniteNoSend = (key: string) => Boolean(attempts && attempts.get(key)?.every(state => state === null || state === 'not-sent'));
      const completed = issueKeys.filter((key) => !unreadable.has(key) && matchesAfter(key) && hasAcknowledgment(key));
      const failed = issueKeys.filter((key) => unreadable.has(key) || !matchesAfter(key));
      const allAfter = completed.length === issueKeys.length;
      const allBefore = issueKeys.every((key) => !unreadable.has(key) && matchesBefore(key));
      const changedUnexpectedly = issueKeys.some((key) => !unreadable.has(key) && !matchesAfter(key) && !matchesBefore(key));
      r.execution!.completedIssueKeys = completed; r.execution!.failedIssueKeys = failed; r.actualAfter = actual;
      const unresolved = attempts && [...attempts.values()].some(states => states.some(state => state === 'reserved' || state === 'ambiguous' || state === 'rejected'));
      const allDefiniteNoSend = attempts ? issueKeys.every(isDefiniteNoSend) : false;
      const needsReconciliation = unreadable.size > 0 || Boolean(unresolved) || (!attempts && (allBefore || ambiguousWrites.size > 0 && failed.length > 0));
      r.status = needsReconciliation ? 'EXECUTING' : allAfter ? 'EXECUTED' : attempts && allDefiniteNoSend && allBefore && !completed.length ? 'FAILED' : changedUnexpectedly || attempts && !completed.length ? 'CONFLICT' : 'PARTIAL';
      if (attempts && !needsReconciliation) await this.releaseDispatch(tx, r);
      r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
      const eventType = needsReconciliation ? 'EXECUTION_RECONCILIATION_REQUIRED' : 'EXECUTION_RESULT';
      const outcome = needsReconciliation ? `unresolved Jira state; ambiguous responses=${ambiguousWrites.size}; unreadable issues=${unreadable.size}` : r.status;
      await appendAuditEvent(tx, this.event(r, actor.accountId, eventType, outcome, intent.current, actual)); return clone(r);
    });
  }

  async rollback(actor: GovernanceActor, id: string, confirmationDigest: string): Promise<DecisionRecord> {
    if (!this.repository.durable || !this.jira.enabled) throw new GovernanceError('CAPABILITY_DISABLED', 'Rollback requires authorized Jira write capability and durable transactional storage.');
    if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError('SANDBOX_NOT_AUTHORIZED', 'Rollback is disabled until an administrator authorizes the sandbox and validates durable storage.');
    const rollbackRecord = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope);
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      const digest = r.decisionDigest;
      if (r.decisionDigest !== digest || decisionDigest(r.envelope) !== digest) throw new GovernanceError('DIGEST_MISMATCH', 'Decision digest does not match the rollback target.');
      if (confirmationDigest !== digest) throw new GovernanceError('INVALID_CONFIRMATION', 'Rollback confirmation does not match the persisted proposal.');
      if (!verifiedRollbackChanges(r).length) throw new GovernanceError('INVALID_STATE', 'Rollback requires verified execution effects and no existing rollback attempt.');
      return clone(r);
    });
    if (!await this.authorizer.isAuthorized(actor, rollbackRecord.envelope, 'rollback')) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Rollback actor is not authorized.');
    const lease = this.repository.requiresAuthorizationFence ? await this.repository.getSandboxConfiguration(actor.tenantId) : null;
    const rollbackChanges = verifiedRollbackChanges(rollbackRecord);
    const expected = Object.fromEntries((rollbackRecord.actualAfter ?? []).map((snapshot) => [snapshot.issueKey, snapshot.fields]));
    let current: ExecutionSnapshot[];
    try { current = await this.preflight(actor, rollbackRecord.envelope, expected, rollbackChanges); }
    catch (error) {
      if (error instanceof GovernanceError && error.code === 'ROLLBACK_CONFLICT') {
        await this.repository.transact(actor.tenantId, async (tx) => {
          const r = await this.required(tx, id);
          if (r.revision !== rollbackRecord.revision) throw new GovernanceError('CONCURRENT_CHANGE', 'Decision changed while rollback conflict was being recorded.');
          r.status = 'CONFLICT'; r.rollbackStatus = 'conflict'; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1); await appendAuditEvent(tx, this.event(r, actor.accountId, 'ROLLBACK_CONFLICT', 'current field differs from recorded post-state'));
        });
      }
      throw error;
    }
    const removeOwnedLabel = this.jira.removeOwnedLabelAsUser?.bind(this.jira);
    if (this.repository.requiresAuthorizationFence && rollbackChanges.some(change =>
      change.field === 'labels' && (change.operation !== 'add-label' || !removeOwnedLabel))) {
      throw new GovernanceError('MANUAL_RECONCILIATION_REQUIRED', 'Review the Jira issue history with an authorized administrator. The current label cannot be attributed to this operation at the point of removal.');
    }
    if (!await this.jira.isExecutionAuthorized(actor)) throw new GovernanceError('SANDBOX_NOT_AUTHORIZED', 'Sandbox authorization changed before rollback intent was created.');
    const prepared = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id);
      if (r.revision !== rollbackRecord.revision || !verifiedRollbackChanges(r).length) throw new GovernanceError('CONCURRENT_CHANGE', 'Decision changed during rollback preflight.');
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      if (r.decisionDigest !== rollbackRecord.decisionDigest) throw new GovernanceError('PROPOSAL_CORRUPTED', 'Persisted proposal changed during rollback preflight.');
      if (this.repository.requiresAuthorizationFence) await this.expectWriteContext(tx, r, lease);
      r.rollbackStatus = 'pending'; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1); await appendAuditEvent(tx, this.event(r, actor.accountId, 'ROLLBACK_INTENT', 'rollback intent', current));
      return { r: clone(r), current };
    });
    const rollbackIssues = [...new Set(rollbackChanges.map((c) => c.issueKey))].sort();
    const failures: string[] = [];
    for (const issueKey of rollbackIssues) {
      try {
        const changes = rollbackChanges.filter((c) => c.issueKey === issueKey);
        for (const change of changes.filter((c) => c.operation === 'add-label')) {
          const label = (change.after as string[]).find((value) => !(change.before as string[]).includes(value))!;
          await this.dispatch(actor, prepared.r, lease, 'rollback', issueKey, 'label', check =>
            this.repository.requiresAuthorizationFence
              ? removeOwnedLabel!(actor, issueKey, label, prepared.r.execution!.operationId, check!)
              : this.jira.removeLabelAsUser(actor, issueKey, label, check));
        }
        const setChanges = changes.filter((c) => (c.operation ?? 'set') === 'set');
        if (setChanges.length) {
          const fields = Object.fromEntries(setChanges.map((c) => [c.field, clone(c.before)])) as Partial<Record<ReversibleField, JiraFieldValue>>;
          await this.dispatch(actor, prepared.r, lease, 'rollback', issueKey, 'set', check => this.jira.updateFieldsAsUser(actor, issueKey, fields, check));
        }
      } catch {
        failures.push(issueKey);
        if (this.repository.requiresAuthorizationFence) break;
      }
    }
    const restored: ExecutionSnapshot[] = [];
    const unreadable = new Set<string>();
    const readBackIssues = this.repository.requiresAuthorizationFence ? rollbackIssues : rollbackIssues.filter((k) => !failures.includes(k));
    for (const issueKey of readBackIssues) {
      try { const i = await this.jira.readIssueAsUser(actor, issueKey); assertIssueIdentity(rollbackRecord.envelope, issueKey, i); restored.push({ issueKey, projectKey: i.projectKey, updatedAt: i.updatedAt, fields: i.fields }); }
      catch { unreadable.add(issueKey); failures.push(issueKey); }
    }
    return this.finishRollback(actor, prepared.r, rollbackChanges, prepared.current, restored, failures.length > 0, false, unreadable.size > 0);
  }

  /** Reconcile a durable EXECUTING intent or pending rollback without requiring an active execution lease (read-only Jira). */
  async reconcile(actor: GovernanceActor, id: string): Promise<DecisionRecord> {
    if (!this.repository.durable || !this.jira.enabled) throw new GovernanceError('CAPABILITY_DISABLED', 'Recovery requires durable storage and the authorized Jira adapter.');
    const prepared = await this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope);
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      const digest = r.decisionDigest;
      if (r.decisionDigest !== digest || decisionDigest(r.envelope) !== digest) throw new GovernanceError('DIGEST_MISMATCH', 'Decision digest does not match the execution intent.');
      if ((r.status !== 'EXECUTING' && r.rollbackStatus !== 'pending') || !r.execution) throw new GovernanceError('INVALID_STATE', 'Only an operation with a recorded intent can be reconciled.');
      const startedAt = Date.parse(r.rollbackStatus === 'pending' ? r.updatedAt : r.execution.startedAt);
      if (!Number.isFinite(startedAt) || this.now().getTime() - startedAt < RECONCILIATION_WAIT_MS) {
        throw new GovernanceError('EXECUTION_STILL_PENDING', 'Wait at least 30 seconds from the recorded execution intent before reconciling.');
      }
      return clone(r);
    });
    if (prepared.rollbackStatus === 'pending') {
      if (!this.repository.requiresAuthorizationFence) throw new GovernanceError('INVALID_STATE', 'Reconciliation requires durable rollback dispatch evidence.');
      if (!await this.authorizer.isAuthorized(actor, prepared.envelope, 'rollback')) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Recovery actor is not authorized.');
      const changes = verifiedRollbackChanges({ ...prepared, rollbackStatus: null });
      if (!changes.length) throw new GovernanceError('INVALID_STATE', 'No verified rollback effects can be reconciled.');
      const restored: ExecutionSnapshot[] = [];
      for (const issueKey of new Set(changes.map(change => change.issueKey))) {
        const issue = await this.jira.readIssueAsUser(actor, issueKey);
        assertIssueIdentity(prepared.envelope, issueKey, issue);
        restored.push({ issueKey, projectKey: issue.projectKey, updatedAt: issue.updatedAt, fields: issue.fields });
      }
      return this.finishRollback(actor, prepared, changes, prepared.actualAfter ?? [], restored, false, true, false);
    }
    if (!await this.authorizer.isAuthorized(actor, prepared.envelope, 'execute')) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Recovery actor is not authorized.');
    const snapshots: ExecutionSnapshot[] = [];
    let allAfter = true; let allBefore = true;
    for (const issueKey of [...new Set(prepared.envelope.changes.map((c) => c.issueKey))].sort()) {
      const live = await this.jira.readIssueAsUser(actor, issueKey);
      assertIssueIdentity(prepared.envelope, issueKey, live);
      const snap: ExecutionSnapshot = { issueKey, projectKey: live.projectKey, updatedAt: live.updatedAt, fields: clone(live.fields) };
      snapshots.push(snap);
      for (const c of prepared.envelope.changes.filter((x) => x.issueKey === issueKey)) {
        if (c.operation === 'add-label') {
          const label = (c.after as string[]).find((value) => !(c.before as string[]).includes(value))!;
          allAfter &&= (live.fields.labels as string[]).includes(label);
          allBefore &&= !(live.fields.labels as string[]).includes(label);
        } else {
          allAfter &&= stable(live.fields[c.field]) === stable(c.after);
          allBefore &&= stable(live.fields[c.field]) === stable(c.before);
        }
      }
    }
    return this.repository.transact(actor.tenantId, async (tx) => {
      const r = await this.required(tx, id); scopeMatch(actor, r.envelope);
      if (r.revision !== prepared.revision || r.status !== 'EXECUTING' || !r.execution) throw new GovernanceError('CONCURRENT_CHANGE', 'Execution state changed during recovery reconciliation.');
      if (this.repository.requiresAuthorizationFence && !r.execution.authorization) throw new GovernanceError('DISPATCH_OUTCOME_UNKNOWN', 'This older execution intent lacks a verifiable dispatch outcome. Review Jira history before attempting compensation.');
      const attempts = await this.dispatchStates(tx, r);
      if (attempts && [...attempts.values()].some(states => states.some(state => state === 'reserved' || state === 'ambiguous' || state === 'rejected'))) {
        throw new GovernanceError('DISPATCH_OUTCOME_UNKNOWN', 'A Jira dispatch lacks a verified outcome. Review Jira history. No Jira request was resent.');
      }
      r.actualAfter = snapshots;
      if (attempts) {
        r.execution.completedIssueKeys = snapshots.filter(snapshot =>
          attempts.get(snapshot.issueKey)?.every(state => state === 'acknowledged')
          && r.envelope.changes.filter(change => change.issueKey === snapshot.issueKey)
            .every(change => matchesChange(change, snapshot.fields[change.field], 'after'))).map(snapshot => snapshot.issueKey);
        r.execution.failedIssueKeys = r.envelope.issueKeys.filter(key => !r.execution!.completedIssueKeys.includes(key));
      }
      const allDefiniteNoSend = attempts ? r.envelope.issueKeys.every(key => attempts.get(key)?.every(state => state === null || state === 'not-sent')) : false;
      r.status = allAfter && (!attempts || r.execution.completedIssueKeys.length === r.envelope.issueKeys.length) ? 'EXECUTED'
        : allBefore && (!attempts || allDefiniteNoSend) ? 'FAILED'
          : attempts && !r.execution.completedIssueKeys.length ? 'CONFLICT' : 'PARTIAL';
      if (attempts) await this.releaseDispatch(tx, r);
      r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
      await appendAuditEvent(tx, this.event(r, actor.accountId, 'EXECUTION_RECONCILED', r.status, r.execution.snapshots, snapshots));
      return clone(r);
    });
  }

  async capabilities(): Promise<GovernanceCapabilities> { return { liveExecutionEnabled: false, writeScopeActive: false, durableStorageEnabled: false, rollbackEnabled: false, blockers: ['write:jira-work is not active; live Jira mutation is disabled.', 'storage:app and a conditional transactional ledger adapter are not active.', 'No live execution, approval queue or rollback can be enabled until both capabilities are separately approved and installed.'] }; }

  private subject(record: DecisionRecord): AuthorizationSubject {
    return { kind: 'governance', id: record.envelope.decisionId, revision: record.revision, digest: record.decisionDigest };
  }

  private async expectWriteContext(tx: TenantTransaction, record: DecisionRecord, lease: SandboxConfiguration | null): Promise<void> {
    if (!tx.expectSubject || !tx.expectSandbox || !lease || record.envelope.projectIds.length !== 1 || record.envelope.projectIds[0] !== lease.projectId) {
      throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'The exact subject and sandbox lease must be bound to storage.');
    }
    await tx.expectSandbox(lease);
    await tx.expectSubject(this.subject(record));
  }

  private async dispatch(actor: GovernanceActor, record: DecisionRecord, lease: SandboxConfiguration | null,
    direction: 'execute' | 'rollback', issueKey: string, operation: 'set' | 'label',
    send: (beforeWrite?: BeforeJiraWrite) => Promise<void>): Promise<void> {
    if (!this.repository.requiresAuthorizationFence) return send();
    if (!record.execution || !lease) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Durable Jira intent and sandbox lease are required.');
    const { authorization, operationId } = record.execution;
    const attempt = direction === 'rollback' ? (record.execution.rollbackAttempt ?? 0) : 0;
    const key = dispatchKey(operationId, direction, issueKey, operation, attempt);
    const validBefore = Math.min(Date.parse(lease.storageDiagnosticExpiresAt ?? ''), direction === 'execute' ? authorization?.validBefore ?? 0 : Infinity);
    let reserved = false;
    try {
      await send(async issue => {
        if (reserved) throw Object.assign(new GovernanceError('DUPLICATE_EXECUTION', 'The dispatch reservation is single-use.'), { dispatchOutcome: 'not-sent' });
        if (!issue) throw Object.assign(new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'The target Jira issue identity was not verified.'), { dispatchOutcome: 'not-sent' });
        assertIssueIdentity(record.envelope, issueKey, issue);
        const changes = direction === 'execute' ? record.envelope.changes : verifiedRollbackChanges({ ...record, rollbackStatus: null });
        const selected = changes.filter(change => change.issueKey === issueKey && (change.operation === 'add-label' ? 'label' : 'set') === operation);
        if (!selected.length || selected.some(change => direction === 'execute'
          ? stable(issue.fields[change.field]) !== stable(change.before)
          : !matchesChange(change, issue.fields[change.field], 'after'))) {
          throw Object.assign(new GovernanceError(direction === 'execute' ? 'STALE_SNAPSHOT' : 'ROLLBACK_CONFLICT', 'Jira fields changed before dispatch reservation.'), { dispatchOutcome: 'not-sent' });
        }
        await this.repository.transact(actor.tenantId, async (tx) => {
          const latest = await this.required(tx, record.envelope.decisionId);
          assertProposalIntegrity(latest);
          scopeMatch(actor, latest.envelope);
          if (latest.revision !== record.revision || latest.execution?.operationId !== operationId
            || (direction === 'execute' ? latest.status !== 'EXECUTING' : latest.rollbackStatus !== 'pending') || !tx.reserveDispatch || !tx.getDispatch) {
            throw Object.assign(new GovernanceError('CONCURRENT_CHANGE', 'The dispatch intent changed.'), { dispatchOutcome: 'not-sent' });
          }
          if (direction === 'execute') {
            assertApprovalLease(latest, lease);
            fenceRoleAuthorization(tx, actor, { ...this.subject(record), revision: record.revision - 1 }, authorization, this.now().getTime());
          }
          await this.expectWriteContext(tx, latest, lease);
          if (await tx.getDispatch(key)) throw Object.assign(new GovernanceError('DUPLICATE_EXECUTION', 'This Jira request has already been reserved.'), { dispatchOutcome: 'not-sent' });
          await tx.reserveDispatch(key, issue.issueId, operationId);
        });
        // A storage acknowledgment after expiry is unusable for Jira dispatch — slot was reserved but PUT is NOT sent.
        reserved = true;
        if (!Number.isFinite(validBefore) || this.now().getTime() >= validBefore) {
          throw Object.assign(new GovernanceError('DECISION_EXPIRED', 'Authorization expired before Jira dispatch.'), { dispatchOutcome: 'not-sent' });
        }
        return validBefore;
      });
    } catch (error) {
      if (reserved) {
        const tagged = (error && typeof error === 'object' && 'dispatchOutcome' in error)
          ? (error as { dispatchOutcome?: unknown }).dispatchOutcome
          : undefined;
        const outcome: DispatchOutcome = tagged === 'not-sent' ? tagged : 'ambiguous';
        await this.repository.transact(actor.tenantId, async (tx) => {
          if (tx.markDispatchOutcome) tx.markDispatchOutcome(key, outcome);
        }).catch(() => undefined);
      }
      throw error;
    }
    if (!reserved) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'The Jira adapter did not reserve dispatch.');
    await this.repository.transact(actor.tenantId, async (tx) => {
      if (tx.markDispatchOutcome) tx.markDispatchOutcome(key, 'acknowledged');
      else if (tx.acknowledgeDispatch) tx.acknowledgeDispatch(key);
      else throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'The Jira acknowledgment cannot be stored.');
    });
  }

  private async dispatchStates(tx: TenantTransaction, record: DecisionRecord, direction: 'execute' | 'rollback' = 'execute',
    changes = record.envelope.changes): Promise<Map<string, Array<DispatchState | null>> | null> {
    if (!record.execution || (direction === 'execute' && !record.execution.authorization) || !this.repository.requiresAuthorizationFence) return null;
    if (!tx.getDispatch || !tx.expectDispatch) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Dispatch evidence is unavailable.');
    const states = new Map<string, Array<DispatchState | null>>();
    for (const issueKey of new Set(changes.map(change => change.issueKey))) {
      const operations = [...new Set(changes.filter(change => change.issueKey === issueKey).map(change => change.operation === 'add-label' ? 'label' as const : 'set' as const))];
      for (const operation of operations) {
        const attempt = direction === 'rollback' ? (record.execution.rollbackAttempt ?? 0) : 0;
        const key = dispatchKey(record.execution.operationId, direction, issueKey, operation, attempt);
        const state = await tx.getDispatch(key);
        tx.expectDispatch(key, state);
        states.set(issueKey, [...(states.get(issueKey) ?? []), state]);
      }
    }
    return states;
  }

  private async releaseDispatch(tx: TenantTransaction, record: DecisionRecord): Promise<void> {
    if (!tx.releaseDispatch || !record.execution) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Dispatch ownership cannot be released safely.');
    for (const issueId of record.envelope.issueIds) await tx.releaseDispatch(issueId, record.execution.operationId);
  }

  private async finishRollback(actor: GovernanceActor, prepared: DecisionRecord, changes: ReversibleChange[],
    before: ExecutionSnapshot[], restored: ExecutionSnapshot[], failed: boolean, reconciling = false, unreadable = false): Promise<DecisionRecord> {
    return this.repository.transact(actor.tenantId, async tx => {
      const r = await this.required(tx, prepared.envelope.decisionId);
      scopeMatch(actor, r.envelope);
      if (r.revision !== prepared.revision || r.rollbackStatus !== 'pending') throw new GovernanceError('CONCURRENT_CHANGE', 'Rollback state changed before the result was persisted.');
      assertProposalIntegrity(r);
      validateEnvelope(r.envelope);
      const attempts = await this.dispatchStates(tx, r, 'rollback', changes);
      const flatStates = attempts ? [...attempts.values()].flat() : [];
      const hasUnresolved = flatStates.some(state => state === 'reserved' || state === 'ambiguous' || state === 'rejected');
      const hasAcknowledged = flatStates.some(state => state === 'acknowledged');
      const allNoSend = attempts ? flatStates.every(state => state === null || state === 'not-sent') : false;

      if (hasUnresolved) {
        if (reconciling) throw new GovernanceError('DISPATCH_OUTCOME_UNKNOWN', 'The rollback has a Jira dispatch with no verified outcome. Review Jira history before taking further action.');
        return clone(r);
      }
      // H1a: Zero Jira rollback PUT was sent.
      // Revert rollbackStatus to null so rollback can be retried safely without wedging 'pending'.
      if (attempts && allNoSend) {
        if (reconciling) {
          const allAfter = changes.every(change => matchesChange(change, restored.find(snapshot => snapshot.issueKey === change.issueKey)?.fields[change.field], 'after'));
          if (!allAfter) throw new GovernanceError('DISPATCH_OUTCOME_UNKNOWN', 'Jira state no longer matches post-execution state despite no recorded rollback send. Review Jira history.');
        }
        await this.releaseDispatch(tx, r);
        if (r.execution) r.execution.rollbackAttempt = (r.execution.rollbackAttempt ?? 0) + 1;
        r.rollbackStatus = null; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
        await appendAuditEvent(tx, this.event(r, actor.accountId, 'ROLLBACK_ABORTED_NO_SEND', 'rollback aborted before Jira write; retry permitted', before, restored));
        return clone(r);
      }
      if (reconciling && (!attempts || !hasAcknowledged)) {
        throw new GovernanceError('DISPATCH_OUTCOME_UNKNOWN', 'No durable rollback dispatch evidence is available for this pending intent.');
      }
      // H1b: Acknowledged rollback whose post-write read-back failed stays reconcilable (never wedges into terminal 'partial').
      if (hasAcknowledged && unreadable) {
        r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
        await appendAuditEvent(tx, this.event(r, actor.accountId, 'ROLLBACK_RECONCILIATION_REQUIRED', 'acknowledged Jira rollback awaits read-back verification', before, restored));
        return clone(r);
      }
      const verified = changes.every(change =>
        (!attempts || attempts.get(change.issueKey)?.every(state => state === 'acknowledged'))
        && matchesChange(change, restored.find(snapshot => snapshot.issueKey === change.issueKey)?.fields[change.field], 'before'));
      if (attempts && (!failed || restored.length > 0)) await this.releaseDispatch(tx, r);
      r.status = failed || !verified ? 'PARTIAL' : 'ROLLED_BACK'; r.rollbackStatus = r.status === 'ROLLED_BACK' ? 'verified' : 'partial'; r.revision += 1; r.updatedAt = this.now().toISOString(); await tx.putDecision(r, r.revision - 1);
      await appendAuditEvent(tx, this.event(r, actor.accountId, 'ROLLBACK_RESULT', r.status, before, restored)); return clone(r);
    });
  }

  private async preflight(actor: GovernanceActor, e: DecisionEnvelope, expectedFields?: Record<string, Record<ReversibleField, JiraFieldValue>>, changesToCheck = e.changes): Promise<ExecutionSnapshot[]> {
    const snapshots: ExecutionSnapshot[] = [];
    for (const issueKey of new Set(changesToCheck.map(change => change.issueKey))) {
      const projectKey = issueKey.slice(0, issueKey.lastIndexOf('-'));
      if (!e.projectKeys.includes(projectKey) || !await this.jira.hasPermission(actor, projectKey, 'BROWSE_PROJECTS') || !await this.jira.hasPermission(actor, projectKey, 'EDIT_ISSUES')) throw new GovernanceError('PERMISSION_DENIED', 'Current Jira permissions do not permit this operation.');
      const issue = await this.jira.readIssueAsUser(actor, issueKey);
      assertIssueIdentity(e, issueKey, issue);
      const meta = await this.jira.readEditMetadataAsUser(actor, issueKey);
      const changes = changesToCheck.filter(c => c.issueKey === issueKey);
      for (const c of changes) {
        const expected = expectedFields?.[issueKey]?.[c.field] ?? c.before;
        if (c.operation === 'add-label' && expectedFields) {
          const label = (c.after as string[]).find((value) => !(c.before as string[]).includes(value))!;
          if (!(issue.fields.labels as string[]).includes(label)) throw new GovernanceError('ROLLBACK_CONFLICT', 'The annotation label is no longer present; rollback will not alter the current issue.');
          if (meta.fields.labels?.editable !== true || !meta.fields.labels.operations.includes('remove')) throw new GovernanceError('FIELD_NOT_EDITABLE', 'Jira no longer permits removal of the governance annotation.');
          continue;
        }
        if (stable(issue.fields[c.field]) !== stable(expected)) throw new GovernanceError(expectedFields ? 'ROLLBACK_CONFLICT' : 'STALE_SNAPSHOT', expectedFields ? 'A changed field no longer matches the recorded post-execution state.' : 'Issue fields changed after the decision snapshot.');
        const requiredOperation = c.operation === 'add-label' ? 'add' : 'set';
        if (meta.fields[c.field]?.editable !== true || !meta.fields[c.field]?.operations.includes(requiredOperation)) throw new GovernanceError('FIELD_NOT_EDITABLE', `Jira does not permit the supported ${requiredOperation} operation for this field.`);
      }
      snapshots.push({ issueKey, projectKey: issue.projectKey, updatedAt: issue.updatedAt, fields: clone(issue.fields) });
    }
    return snapshots;
  }
  private assertCurrent(r: DecisionRecord): void { if (r.decisionDigest !== decisionDigest(r.envelope)) throw new GovernanceError('PROPOSAL_CORRUPTED', 'Persisted proposal integrity validation failed.'); if (Date.parse(r.envelope.expiresAt) <= this.now().getTime()) throw new GovernanceError('DECISION_EXPIRED', 'Decision approval has expired.'); }
  private async required(tx: TenantTransaction, id: string): Promise<DecisionRecord> { const r = await tx.getDecision(id); if (!r) throw new GovernanceError('NOT_FOUND', 'Decision was not found in this tenant.'); return r; }
  private event(r: DecisionRecord, actor: string | null, eventType: string, outcome: string, before: ExecutionSnapshot[] | null = null, after: ExecutionSnapshot[] | null = null): Omit<AuditEvent, 'sequence' | 'tenantId' | 'previousHash' | 'eventHash'> { return { decisionId: r.envelope.decisionId, operationId: r.execution?.operationId ?? null, actorAccountId: actor, eventType, occurredAt: this.now().toISOString(), policyVersion: r.envelope.policyVersion, algorithmVersion: r.envelope.algorithmVersion, inputHash: r.envelope.snapshotHash, planHash: r.decisionDigest, before, after, outcome }; }
}

export class DisabledJiraAdapter implements JiraExecutionAdapter {
  readonly enabled = false;
  async isExecutionAuthorized(): Promise<boolean> { return false; }
  async hasPermission(): Promise<boolean> { return false; }
  async resolveProjectAsUser(): Promise<never> { throw new GovernanceError('CAPABILITY_DISABLED', 'Jira execution adapter is disabled.'); }
  async readIssueAsUser(): Promise<never> { throw new GovernanceError('CAPABILITY_DISABLED', 'Jira execution adapter is disabled.'); }
  async readEditMetadataAsUser(): Promise<never> { throw new GovernanceError('CAPABILITY_DISABLED', 'Jira execution adapter is disabled.'); }
  async updateFieldsAsUser(): Promise<never> { throw new GovernanceError('CAPABILITY_DISABLED', 'Jira execution adapter is disabled.'); }
  async addLabelAsUser(): Promise<never> { throw new GovernanceError('CAPABILITY_DISABLED', 'Jira execution adapter is disabled.'); }
  async removeLabelAsUser(): Promise<never> { throw new GovernanceError('CAPABILITY_DISABLED', 'Jira execution adapter is disabled.'); }
}
