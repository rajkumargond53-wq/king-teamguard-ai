import { randomUUID } from 'node:crypto';
import { businessDaysRemaining } from '../quant/runtime/engine.js';
import { unconfirmedLinks } from '../quant/runtime/gate.js';
import type { DecisionAnalysisResponseV1 } from '../quant/contracts';
import type { Intervention } from '../quant/phase4a';
import type { RecoveryOptions } from '../quant/recovery';
import type { Link } from '../quant/gate';
import type { MathReceiptV1 } from '../quant/phase3b';
import type { AuthorizationSubject, GovernanceActor, RoleAuthorization, TenantTransaction } from './contracts.js';
import { appendAuditEvent, canonicalDigest, fenceRoleAuthorization, GovernanceError } from './core';
import { PLAN_AUTHORIZATION, planApprovalProblem, requiredPlanApprovals, type PlanPolicyOutcome, type PlanStatus } from './plan-rules';

/**
 * Approval records for modeled recovery plans.
 *
 * This is separate from the sandbox workflow in core.ts. A plan record holds no
 * Jira field change, and nothing in this file can reach Jira's write methods: the
 * service receives only a permission check. Approving a plan therefore records a
 * decision. It can never be handed to the sandbox executor, which reads a
 * different record type.
 */
export const PLAN_POLICY_VERSION = 'plan-approval-1.0.0';
const PLAN_LIFETIME_MS = 24 * 60 * 60 * 1000;
const MAX_SNAPSHOT_AGE_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MAX_LISTED_PLANS = 25;
const HASH = /^[a-f0-9]{64}$/;

/** Inputs needed to calculate the same plan again. None of them is an outcome. */
export interface PlanRequest {
  projectKeys: string[]; seed: number; deadline: string | null;
  durationAssumptions: Array<{ issueKey: string; optimisticDays: number; mostLikelyDays: number; pessimisticDays: number }>;
  options: RecoveryOptions;
  change: Intervention;
}
type Outcome = { meanDays: number; p50Days: number; p80Days: number; p95Days: number; deadlineProbability: number | null };

/** Everything the server calculated from Jira for one plan. */
export interface PlanFacts {
  projects: Array<{ id: string; key: string }>;
  receipt: MathReceiptV1;
  issueKeys: string[];
  evidenceFingerprint: string;
  change: Intervention;
  baselineOutcome: Outcome;
  modeledOutcome: Outcome;
  policyOutcome: PlanPolicyOutcome;
  scopeRetention: number;
  costImpact: number | null;
  remaining: { state: string; completionDays: unknown; deadlineSuccessProbability: number | null; algorithmVersion: string } | null;
  assumptions: string[];
}

export interface PlanEnvelope {
  schemaVersion: typeof PLAN_POLICY_VERSION;
  authorizes: typeof PLAN_AUTHORIZATION;
  planId: string; tenantId: string; proposedBy: string; createdAt: string; expiresAt: string;
  projects: PlanFacts['projects'];
  request: PlanRequest;
  receipt: { mathematicalResultHash: string; graphSnapshotSha256: string; engineVersion: string; algorithmVersion: string; capturedAt: string };
  issueKeys: string[];
  evidenceFingerprint: string;
  baselineOutcome: Outcome; modeledOutcome: Outcome;
  policyOutcome: PlanPolicyOutcome; scopeRetention: number; costImpact: number | null;
  remaining: PlanFacts['remaining']; assumptions: string[];
}
export interface PlanRecord {
  envelope: PlanEnvelope; digest: string; revision: number;
  /** Creation position in the tenant audit ledger. It orders the history list. */
  sequence: number;
  status: PlanStatus;
  approvals: Array<{ accountId: string; digest: string; at: string; authorization?: RoleAuthorization }>;
  history: Array<{ event: string; accountId: string; at: string; detail: string }>;
}
export interface PlanTransaction extends TenantTransaction {
  getPlan(planId: string): Promise<PlanRecord | null>;
  putPlan(record: PlanRecord, expectedRevision: number | null): Promise<void>;
}
export interface PlanRepository {
  readonly requiresAuthorizationFence?: boolean;
  transact<T>(tenantId: string, work: (transaction: PlanTransaction) => Promise<T>): Promise<T>;
  listPlans(tenantId: string, limit: number): Promise<PlanRecord[]>;
}
/** The only Jira access this service has: a read of the caller's own permissions. */
export interface PlanPermissions {
  hasPermission(actor: GovernanceActor, projectKey: string, permission: 'BROWSE_PROJECTS' | 'ADMINISTER_PROJECTS'): Promise<boolean>;
}

/** Turn one server-side analysis into the facts a proposal binds. */
export function readPlanFacts(result: DecisionAnalysisResponseV1, projects: PlanFacts['projects']): PlanFacts {
  const receipt = result.phase3b?.mode === 'receipt' ? result.phase3b.result as MathReceiptV1 | null : null;
  const optimized = result.phase4a?.result as any;
  if (result.state !== 'complete' || result.retrieval.state !== 'complete' || !receipt || !Array.isArray(optimized?.evaluatedPlans)) throw new GovernanceError('PLAN_EVIDENCE_INCOMPLETE', 'A plan needs complete Jira evidence. Run Release Rescue again.');
  const baseline = optimized.evaluatedPlans.find((plan: any) => plan.id === 'baseline');
  const plan = optimized.evaluatedPlans.find((item: any) => item.id === 'proposal-01');
  if (!baseline || (!plan && optimized.completion === 'budget-exhausted')) throw new GovernanceError('PLAN_EVIDENCE_INCOMPLETE', 'The calculation ran out of time. Try again.');
  if (!plan) throw new GovernanceError('PLAN_REFUSED', optimized.skippedDetails?.find((item: any) => item.id === 'proposal-01')?.reason ?? 'The engine did not evaluate this change.');
  if (!['REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(plan.policy.outcome)) throw new GovernanceError('PLAN_OUTSIDE_LIMITS', 'This change does not meet your limits, so it cannot be proposed.');
  return {
    projects: [...projects].sort((a, b) => a.key < b.key ? -1 : 1), receipt, change: plan.intervention,
    issueKeys: result.evidence.issues.map((issue) => issue.key).sort(),
    // The snapshot time itself is left out. Its only effect on the mathematics is
    // the number of working days before the deadline, which is included.
    evidenceFingerprint: canonicalDigest({
      issues: result.evidence.issues.map(({ key, durationDays, durationSource }) => ({ key, durationDays, durationSource })),
      dependencies: result.evidence.dependencies.filter((edge) => edge.relation === 'blocks').map(({ predecessor, successor }) => ({ predecessor, successor })),
      deadline: result.evidence.deadline, capacityDays: businessDaysRemaining(result.capturedAt, result.evidence.deadline), remaining: result.remaining?.issues ?? null,
    }),
    baselineOutcome: baseline.outcome, modeledOutcome: plan.outcome, policyOutcome: plan.policy.outcome, scopeRetention: plan.scopeRetention, costImpact: plan.costImpact,
    remaining: result.remaining ? { state: result.remaining.state, completionDays: result.remaining.completionDays, deadlineSuccessProbability: result.remaining.deadlineSuccessProbability, algorithmVersion: result.remaining.algorithmVersion } : null,
    assumptions: [plan.intervention.rationale ?? 'Combined change.', 'Outcomes use the total modeled schedule. Cost was not assessed unless evidence is shown.', ...(result.remaining?.assumptions ?? [])],
  };
}

/**
 * Accept the receipt the user saw only when it describes the evidence the server
 * just read. A receipt is unsigned, so its own numbers are never trusted: the
 * caller has already recalculated it, and this compares its inputs with Jira.
 */
export function assertReceiptIsCurrent(receipt: MathReceiptV1, fresh: MathReceiptV1, now: number): void {
  const withoutTime = ({ capturedAt: _capturedAt, ...input }: MathReceiptV1['normalizedInput']) => canonicalDigest(input);
  const captured = Date.parse(receipt.normalizedInput.capturedAt);
  const capacity = (item: MathReceiptV1) => businessDaysRemaining(item.normalizedInput.capturedAt, item.normalizedInput.deadline);
  if (captured > now + CLOCK_SKEW_MS || captured < now - MAX_SNAPSHOT_AGE_MS || receipt.engineVersion !== fresh.engineVersion
    || withoutTime(receipt.normalizedInput) !== withoutTime(fresh.normalizedInput) || capacity(receipt) !== capacity(fresh)) {
    throw new GovernanceError('STALE_EVIDENCE', 'Jira or the calendar changed after this plan was calculated. Run Release Rescue again.');
  }
}

/** Name what changed, as far as the saved record allows. It keeps digests, not every old value. */
function describeChanges(envelope: PlanEnvelope, facts: PlanFacts): string[] {
  const changes: string[] = []; const before = new Set(envelope.issueKeys); const added = facts.issueKeys.filter((key) => !before.has(key));
  if (added.length) changes.push(`${added.length} ${added.length === 1 ? 'issue was' : 'issues were'} added: ${added.slice(0, 5).join(', ')}${added.length > 5 ? ' and more' : ''}.`);
  else if (envelope.receipt.graphSnapshotSha256 !== facts.receipt.graphSnapshotSha256) changes.push('Links between the issues changed.');
  const { deadline } = envelope.request; const left = [envelope.receipt.capturedAt, facts.receipt.normalizedInput.capturedAt].map((at) => businessDaysRemaining(at, deadline));
  if (left[0] !== left[1]) changes.push(`${left[0]} working days were left then, and ${left[1]} are left now.`);
  if (!changes.length) changes.push('Estimates or remaining work changed. The saved plan keeps only a digest of them, so it cannot show which.');
  if (canonicalDigest(envelope.modeledOutcome) !== canonicalDigest(facts.modeledOutcome)) changes.push('The modeled outcome of this plan is different now.');
  return changes;
}

const samePlan = (envelope: PlanEnvelope, facts: PlanFacts) => envelope.evidenceFingerprint === facts.evidenceFingerprint
  && canonicalDigest([envelope.request.change, envelope.modeledOutcome, envelope.baselineOutcome, envelope.policyOutcome, envelope.projects, envelope.receipt.engineVersion])
    === canonicalDigest([facts.change, facts.modeledOutcome, facts.baselineOutcome, facts.policyOutcome, facts.projects, facts.receipt.engineVersion]);

export class PlanApprovalService {
  constructor(private readonly repository: PlanRepository, private readonly permissions: PlanPermissions, private readonly now: () => Date = () => new Date()) {}

  /** `facts` come from an analysis run as this user, which already proved project access. */
  async propose(actor: GovernanceActor, request: PlanRequest, receipt: MathReceiptV1, facts: PlanFacts, requestKey: string): Promise<PlanRecord> {
    const links = unconfirmedLinks(facts.change, request.options.confirmedOverlaps);
    if (links.length) throw new GovernanceError('PLAN_NEEDS_OVERLAP_EVIDENCE', `Record why ${links.map((link: Link) => `${link.successor} can start before ${link.predecessor} finishes`).join(', and why ')}. Then search again.`);
    assertReceiptIsCurrent(receipt, facts.receipt, this.now().getTime());
    const createdAt = this.now().toISOString();
    const envelope: PlanEnvelope = {
      schemaVersion: PLAN_POLICY_VERSION, authorizes: PLAN_AUTHORIZATION, planId: randomUUID(), tenantId: actor.tenantId, proposedBy: actor.accountId,
      createdAt, expiresAt: new Date(this.now().getTime() + PLAN_LIFETIME_MS).toISOString(), projects: facts.projects,
      request: { ...request, change: facts.change },
      receipt: { mathematicalResultHash: receipt.mathematicalResultHash, graphSnapshotSha256: receipt.graphSnapshotSha256, engineVersion: receipt.engineVersion, algorithmVersion: receipt.algorithmVersion, capturedAt: receipt.normalizedInput.capturedAt },
      issueKeys: facts.issueKeys, evidenceFingerprint: facts.evidenceFingerprint, baselineOutcome: facts.baselineOutcome, modeledOutcome: facts.modeledOutcome,
      policyOutcome: facts.policyOutcome, scopeRetention: facts.scopeRetention, costImpact: facts.costImpact, remaining: facts.remaining, assumptions: facts.assumptions,
    };
    return this.repository.transact(actor.tenantId, async (tx) => {
      if (!await tx.claimReplayKey(canonicalDigest({ tenantId: actor.tenantId, plan: 'propose', requestKey }))) throw new GovernanceError('REPLAYED_REQUEST', 'This proposal request was already used.');
      const record: PlanRecord = { envelope, digest: canonicalDigest(envelope), revision: 1, sequence: (await tx.getLedger()).sequence + 1, status: 'PENDING_APPROVAL', approvals: [], history: [{ event: 'PLAN_PROPOSED', accountId: actor.accountId, at: createdAt, detail: 'Waiting for approval.' }] };
      await tx.putPlan(record, null);
      await this.audit(tx, record, actor, 'PLAN_PROPOSED');
      return structuredClone(record);
    });
  }

  async list(actor: GovernanceActor): Promise<PlanRecord[]> {
    const records = await this.repository.listPlans(actor.tenantId, MAX_LISTED_PLANS);
    const visible: PlanRecord[] = []; const browse = new Map<string, Promise<boolean>>();
    const canBrowse = (key: string) => { if (!browse.has(key)) browse.set(key, this.permissions.hasPermission(actor, key, 'BROWSE_PROJECTS').catch(() => false)); return browse.get(key)!; };
    for (const record of records) {
      // Nothing about a hidden plan is returned, not even that it exists.
      if (record.envelope?.tenantId === actor.tenantId && (await Promise.all(record.envelope.projects.map(({ key }) => canBrowse(key)))).every(Boolean)) visible.push(record);
    }
    visible.forEach(assertPlanIntegrity);
    return visible;
  }

  async canReview(actor: GovernanceActor, record: PlanRecord): Promise<boolean> {
    return (await Promise.all(record.envelope.projects.map(({ key }) => this.permissions.hasPermission(actor, key, 'ADMINISTER_PROJECTS').catch(() => false)))).every(Boolean);
  }

  /** Compare a saved plan with current Jira evidence. This reads only. */
  async check(actor: GovernanceActor, planId: string, evaluate: (request: PlanRequest) => Promise<PlanFacts>): Promise<{ current: boolean; reason: string; changes?: string[] }> {
    const record = await this.load(actor, planId, 'BROWSE_PROJECTS');
    return this.compare(record, evaluate);
  }

  async approve(actor: GovernanceActor, planId: string, confirmationDigest: string, replayKey: string, evaluate: (request: PlanRequest) => Promise<PlanFacts>, authorization?: RoleAuthorization): Promise<PlanRecord> {
    const reviewed = await this.load(actor, planId, 'ADMINISTER_PROJECTS');
    // The approver confirms exact content, not only an identifier.
    if (confirmationDigest !== reviewed.digest) throw new GovernanceError('CONFIRMATION_MISMATCH', 'The plan you reviewed is not the saved plan. Reload the list.');
    const problem = this.problem(reviewed, actor);
    if (problem && problem.code !== 'DECISION_EXPIRED') throw new GovernanceError(problem.code, problem.message);
    const verdict = problem ? { current: false, reason: problem.message } : await this.compare(reviewed, evaluate);
    if (!problem && !verdict.current && 'hidden' in verdict) throw new GovernanceError('PLAN_EVIDENCE_NOT_VISIBLE', verdict.reason);
    const replayHash = canonicalDigest({ tenantId: actor.tenantId, plan: 'approve', replayKey });
    const subject: AuthorizationSubject = { kind: 'plan', id: planId, revision: reviewed.revision, digest: reviewed.digest };
    const fenced = this.repository.requiresAuthorizationFence === true && verdict.current;
    let reservedAt: Date | undefined;
    if (fenced) {
      // The replay claim is a reservation only. It cannot make the plan approved
      // if storage acknowledges it after expiry or returns an unknown outcome.
      await this.repository.transact(actor.tenantId, async (tx) => {
        fenceRoleAuthorization(tx, actor, subject, authorization, this.now().getTime());
        if (!tx.expectSubject) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Plan revision checks are unavailable.');
        await tx.expectSubject(subject);
        if (!await tx.claimReplayKey(replayHash)) throw new GovernanceError('REPLAYED_REQUEST', 'This approval request was already used.');
      });
      reservedAt = this.now();
      if (reservedAt.getTime() >= authorization!.validBefore) throw new GovernanceError('DECISION_EXPIRED', 'The approval reservation expired before it could be confirmed.');
    }
    const result = await this.change(actor, reviewed, async (tx, record) => {
      if (!fenced && !await tx.claimReplayKey(replayHash)) throw new GovernanceError('REPLAYED_REQUEST', 'This approval request was already used.');
      const current = this.problem(record, actor);
      if (current && current.code !== 'DECISION_EXPIRED') throw new GovernanceError(current.code, current.message);
      if (current) { record.status = 'EXPIRED'; return ['PLAN_EXPIRED', 'No approval was recorded.']; }
      if (!verdict.current) { record.status = 'STALE'; return ['PLAN_STALE', verdict.reason]; }
      if (fenced) {
        fenceRoleAuthorization(tx, actor, subject, authorization, this.now().getTime());
        if (!tx.expectSubject) throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'Plan revision checks are unavailable.');
        await tx.expectSubject(subject);
      }
      record.approvals.push({ accountId: actor.accountId, digest: record.digest, at: (reservedAt ?? this.now()).toISOString(),
        ...(fenced ? { authorization: structuredClone(authorization!) } : {}) });
      const needed = requiredPlanApprovals(record.envelope.policyOutcome);
      if (record.approvals.length >= needed) record.status = 'APPROVED';
      return ['PLAN_APPROVAL_RECORDED', `${record.approvals.length} of ${needed} approvals.`];
    });
    // The closed state is saved first, so a refused plan cannot be tried again.
    if (result.status === 'EXPIRED') throw new GovernanceError('DECISION_EXPIRED', 'This proposal expired. Propose the plan again from current evidence.');
    if (result.status === 'STALE') throw new GovernanceError('STALE_EVIDENCE', verdict.reason);
    return result;
  }

  async reject(actor: GovernanceActor, planId: string, confirmationDigest: string): Promise<PlanRecord> {
    const reviewed = await this.load(actor, planId, 'ADMINISTER_PROJECTS');
    if (confirmationDigest !== reviewed.digest) throw new GovernanceError('CONFIRMATION_MISMATCH', 'The plan you reviewed is not the saved plan. Reload the list.');
    return this.change(actor, reviewed, async (_tx, record) => {
      if (record.status !== 'PENDING_APPROVAL') throw new GovernanceError('INVALID_STATE', 'This plan is no longer waiting for approval.');
      record.status = 'REJECTED';
      return ['PLAN_REJECTED', 'The plan was rejected.'];
    });
  }

  private problem(record: PlanRecord, actor: GovernanceActor) {
    return planApprovalProblem({ status: record.status, proposedBy: record.envelope.proposedBy, approvedBy: record.approvals.map((item) => item.accountId), expiresAt: record.envelope.expiresAt }, actor.accountId, this.now().getTime());
  }

  private async compare(record: PlanRecord, evaluate: (request: PlanRequest) => Promise<PlanFacts>): Promise<{ current: boolean; reason: string; hidden?: true; changes?: string[] }> {
    let facts: PlanFacts;
    try { facts = await evaluate(record.envelope.request); }
    catch (error) {
      // These two say the plan itself no longer works. Any other failure, such as
      // Jira being unavailable, says nothing about the plan and must not close it.
      if (error instanceof GovernanceError && ['PLAN_REFUSED', 'PLAN_OUTSIDE_LIMITS'].includes(error.code)) return { current: false, reason: 'With current Jira evidence, this change no longer meets the limits it was proposed under.' };
      throw error;
    }
    if (samePlan(record.envelope, facts)) return { current: true, reason: 'Current Jira evidence gives the same plan and outcome.' };
    // Issue security can hide work from one person. That is not a change in Jira.
    const visible = new Set(facts.issueKeys); const missing = record.envelope.issueKeys.filter((key) => !visible.has(key));
    if (missing.length) return { current: false, hidden: true, reason: `Jira did not return ${missing.length} of the ${record.envelope.issueKeys.length} issues in this plan for your account, so you cannot confirm it.` };
    return { current: false, reason: 'Jira evidence or the working days left changed after this plan was proposed. Propose it again.', changes: describeChanges(record.envelope, facts) };
  }

  private async load(actor: GovernanceActor, planId: string, permission: 'BROWSE_PROJECTS' | 'ADMINISTER_PROJECTS'): Promise<PlanRecord> {
    const record = await this.repository.transact(actor.tenantId, (tx) => tx.getPlan(planId));
    // One answer for "missing" and "not yours", so IDs cannot be probed.
    const missing = new GovernanceError('PLAN_NOT_FOUND', 'No plan with this ID is available to your account.');
    if (!record || record.envelope.tenantId !== actor.tenantId) throw missing;
    assertPlanIntegrity(record);
    for (const { key } of record.envelope.projects) if (!await this.permissions.hasPermission(actor, key, 'BROWSE_PROJECTS')) throw missing;
    if (permission === 'ADMINISTER_PROJECTS' && !await this.canReview(actor, record)) throw new GovernanceError('APPROVAL_UNAUTHORIZED', 'Only an administrator of every project in this plan can review it.');
    return record;
  }

  /** Apply one transition, then store the record and its audit event together. */
  private async change(actor: GovernanceActor, reviewed: PlanRecord, work: (tx: PlanTransaction, record: PlanRecord) => Promise<[event: string, detail: string]>): Promise<PlanRecord> {
    return this.repository.transact(actor.tenantId, async (tx) => {
      const record = await tx.getPlan(reviewed.envelope.planId);
      if (!record || record.revision !== reviewed.revision || record.digest !== reviewed.digest) throw new GovernanceError('CONCURRENT_CHANGE', 'Someone else changed this plan. Reload the list.');
      assertPlanIntegrity(record);
      const [event, detail] = await work(tx, record);
      record.revision += 1;
      record.history.push({ event, accountId: actor.accountId, at: this.now().toISOString(), detail });
      await tx.putPlan(record, record.revision - 1);
      await this.audit(tx, record, actor, event);
      return structuredClone(record);
    });
  }

  private audit(tx: PlanTransaction, record: PlanRecord, actor: GovernanceActor, eventType: string) {
    return appendAuditEvent(tx, {
      decisionId: record.envelope.planId, operationId: null, actorAccountId: actor.accountId, eventType, occurredAt: this.now().toISOString(), policyVersion: PLAN_POLICY_VERSION,
      algorithmVersion: record.envelope.receipt.engineVersion, inputHash: record.envelope.receipt.mathematicalResultHash, planHash: record.digest, before: null, after: null, outcome: record.status,
    });
  }
}

export function assertPlanIntegrity(record: PlanRecord): void {
  const envelope = record?.envelope;
  if (!envelope || envelope.schemaVersion !== PLAN_POLICY_VERSION || envelope.authorizes !== PLAN_AUTHORIZATION || !HASH.test(record.digest ?? '') || canonicalDigest(envelope) !== record.digest
    || record.approvals.some((item) => item.digest !== record.digest || item.accountId === envelope.proposedBy) || new Set(record.approvals.map((item) => item.accountId)).size !== record.approvals.length
    || (record.status === 'APPROVED') !== (record.approvals.length >= requiredPlanApprovals(envelope.policyOutcome))) {
    throw new GovernanceError('PROPOSAL_CORRUPTED', 'A saved plan failed its integrity check.');
  }
}
