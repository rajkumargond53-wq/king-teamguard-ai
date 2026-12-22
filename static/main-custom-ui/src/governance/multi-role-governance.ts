/**
 * Intelligent Multi-role Governance evaluator (local, pure, client-side ADVISORY ONLY).
 *
 * Reuses existing locked governance, Passport, and Release Evidence contracts WITHOUT modifying
 * byte-locked root `src/governance/`, `src/passport/`, `src/release/`, `manifest.yml`, scopes,
 * or storage contracts:
 *   - `src/governance/plan-rules.ts` (`planApprovalProblem`, `PLAN_AUTHORIZATION`)
 *   - `src/release/evidence.ts` (`standingApprovals`, `ReleaseApproval`)
 *   - `src/passport/canonical.ts` (`canonical`)
 *   - `src/passport/sha256.ts` (`sha256Hex`)
 *
 * NON-NEGOTIABLE BOUNDARY:
 *   - Client-side role checks are NEVER server authorization.
 *   - `serverAuthorizationVerified` is ALWAYS `false`.
 *   - `executionAuthorized` is ALWAYS `false` (live writes remain strictly server-enforced in DEVELOPMENT).
 *   - `clientSideAdvisoryOnly` is ALWAYS `true`.
 */
import { canonical } from '../../../../src/passport/canonical';
import { sha256Hex } from '../../../../src/passport/sha256';
import { planApprovalProblem, PLAN_AUTHORIZATION } from '../../../../src/governance/plan-rules';
import { standingApprovals, type ReleaseApproval } from '../../../../src/release/evidence';

export const MULTI_ROLE_GOVERNANCE_VERSION = 'king-multirole-governance.1.0.0' as const;

export const GOVERNANCE_LIMITS = Object.freeze({
  maxApprovalTtlMs: 168 * 3_600_000, // 7 days hard cap
  defaultApprovalTtlMs: 24 * 3_600_000, // 24 hours default
  futureSkewMs: 5 * 60_000, // 5 minutes
  maxApprovals: 64,
});

export type GovernanceRole =
  | 'proposer'
  | 'engineering_reviewer'
  | 'security_reviewer'
  | 'qa_reviewer'
  | 'release_manager'
  | 'executive_approver';

export const AUTHORIZATION_BLOCKERS = Object.freeze([
  'Server-side enforcement (stored role assignments and approvals in the existing governance entity, approvals recorded under the Forge-verified account) is deployed in Development 5.0.0 only. Its audit-chain check passed on the hosted site; policy, role and approval writes have not been exercised there.',
  'This evaluator stays advisory: its results never authorize anything; only the server verdict shown in each Multi-role sign-off panel counts.',
  'Identity-verified role claims must come from server-verified Jira/Atlassian identity and permissions, never from client-supplied fields.',
  'Live Jira/Confluence/GitHub writes remain disabled outside the existing DEVELOPMENT-only sandbox annotation workflow.',
] as const);

export interface GovernanceEvidenceBinding {
  tenantId: string;
  passportRoot: string;
  evidenceRoot: string | null;
  decisionDigest: string;
  repository?: string;
  commit?: string;
}

export interface MultiRolePolicy {
  policyId: string;
  requiredRoles: readonly Exclude<GovernanceRole, 'proposer'>[];
  minDistinctApprovers: number;
  maxApprovalTtlMs?: number;
  futureSkewMs?: number;
  requireEvidenceBinding?: boolean;
  allowSelfApproval?: false;
  allowMultiRolePerActor?: boolean;
  conflictGroups?: ReadonlyArray<readonly [GovernanceRole, GovernanceRole]>;
  blockedActorPairs?: ReadonlyArray<readonly [string, string]>;
}

export interface MultiRoleProposal {
  proposalId: string;
  tenantId: string;
  proposedBy: string;
  createdAt: string;
  expiresAt: string;
  evidence: GovernanceEvidenceBinding;
}

export interface MultiRoleApprovalEntry {
  id: string;
  actorId: string;
  role: Exclude<GovernanceRole, 'proposer'>;
  decision: 'approved' | 'revoked';
  at: string;
  expiresAt: string;
  bindingDigest: string;
  supersedesId?: string;
  delegatedFrom?: string;
  note?: string;
}

export type GovernanceViolationCode =
  | 'TENANT_REQUIRED'
  | 'TENANT_MISMATCH'
  | 'POLICY_INVALID'
  | 'BINDING_INVALID'
  | 'PROPOSAL_EXPIRED'
  | 'DUPLICATE_APPROVAL_ID'
  | 'INVALID_TIMESTAMP'
  | 'APPROVAL_IN_FUTURE'
  | 'APPROVAL_TTL_EXCEEDED'
  | 'APPROVAL_EXPIRED'
  | 'APPROVAL_REVOKED'
  | 'EVIDENCE_STALE'
  | 'SELF_APPROVAL_NOT_ALLOWED'
  | 'DUAL_ROLE_CONFLICT'
  | 'CONFLICT_OF_INTEREST'
  | 'DELEGATION_CONFLICT'
  | 'MISSING_REQUIRED_ROLE'
  | 'INSUFFICIENT_DISTINCT_APPROVERS'
  | 'APPROVAL_LIMIT_EXCEEDED';

export interface GovernanceViolation {
  code: GovernanceViolationCode;
  message: string;
  actorId?: string;
  role?: GovernanceRole;
  approvalId?: string;
}

export type MultiRoleStatus =
  | 'AUTHORIZED_ADVISORY'
  | 'PENDING_APPROVAL'
  | 'WITHDRAWN_STALE'
  | 'EXPIRED'
  | 'BLOCKED_CONFLICT'
  | 'BLOCKED_POLICY';

export interface ClassifiedApproval {
  entry: MultiRoleApprovalEntry;
  state: 'standing' | 'withdrawn_stale' | 'expired' | 'revoked' | 'superseded' | 'rejected';
  reason?: string;
}

export interface MultiRoleEvaluation {
  algorithmVersion: typeof MULTI_ROLE_GOVERNANCE_VERSION;
  authorizes: typeof PLAN_AUTHORIZATION;
  status: MultiRoleStatus;
  /** True ONLY when every policy rule passes; still strictly client-side advisory. */
  authorized: boolean;
  /** ALWAYS false: client-side role evaluation is never server authorization. */
  serverAuthorizationVerified: false;
  /** ALWAYS false: never authorizes live writes or execution. */
  executionAuthorized: false;
  /** ALWAYS true. */
  clientSideAdvisoryOnly: true;
  currentBindingDigest: string | null;
  changedBindingFields: string[];
  standingApprovals: MultiRoleApprovalEntry[];
  classified: ClassifiedApproval[];
  satisfiedRoles: Exclude<GovernanceRole, 'proposer'>[];
  missingRoles: Exclude<GovernanceRole, 'proposer'>[];
  distinctApprovers: string[];
  violations: GovernanceViolation[];
}

const HEX64 = /^[a-f0-9]{64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const ID_RE = /^[A-Za-z0-9_.:@/#+-]{1,200}$/;

const isIso = (v: unknown): v is string => typeof v === 'string' && ISO_RE.test(v) && Number.isFinite(Date.parse(v));

/** Canonical SHA-256 binding digest reusing `src/passport/canonical.ts` and `src/passport/sha256.ts`. */
export function computeEvidenceBindingDigest(binding: GovernanceEvidenceBinding): string {
  const payload = {
    tenantId: binding.tenantId.trim(),
    passportRoot: binding.passportRoot,
    evidenceRoot: binding.evidenceRoot ?? null,
    decisionDigest: binding.decisionDigest,
    repository: binding.repository ?? null,
    commit: binding.commit ?? null,
  };
  return sha256Hex(canonical(payload));
}

export function diffEvidenceBindings(previous: GovernanceEvidenceBinding, current: GovernanceEvidenceBinding): string[] {
  const fields: string[] = [];
  if (previous.tenantId !== current.tenantId) fields.push('tenantId');
  if (previous.passportRoot !== current.passportRoot) fields.push('passportRoot');
  if ((previous.evidenceRoot ?? null) !== (current.evidenceRoot ?? null)) fields.push('evidenceRoot');
  if (previous.decisionDigest !== current.decisionDigest) fields.push('decisionDigest');
  if ((previous.repository ?? null) !== (current.repository ?? null)) fields.push('repository');
  if ((previous.commit ?? null) !== (current.commit ?? null)) fields.push('commit');
  return fields;
}

/** Pure helper creating a fresh evidence-bound approval (including optional `supersedesId` for reapproval). */
export function buildMultiRoleApproval(params: {
  id: string;
  actorId: string;
  role: Exclude<GovernanceRole, 'proposer'>;
  decision?: 'approved' | 'revoked';
  binding: GovernanceEvidenceBinding;
  at: string;
  ttlMs?: number;
  supersedesId?: string;
  delegatedFrom?: string;
  note?: string;
}): MultiRoleApprovalEntry {
  const ttlMs = params.ttlMs ?? GOVERNANCE_LIMITS.defaultApprovalTtlMs;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0 || ttlMs > GOVERNANCE_LIMITS.maxApprovalTtlMs) {
    throw new Error(`Approval TTL must be between 1 ms and ${GOVERNANCE_LIMITS.maxApprovalTtlMs} ms.`);
  }
  if (!isIso(params.at)) throw new Error('Approval timestamp must be a valid UTC ISO string.');
  const expiresAt = new Date(Date.parse(params.at) + ttlMs).toISOString();
  return {
    id: params.id,
    actorId: params.actorId.trim(),
    role: params.role,
    decision: params.decision ?? 'approved',
    at: params.at,
    expiresAt,
    bindingDigest: computeEvidenceBindingDigest(params.binding),
    ...(params.supersedesId ? { supersedesId: params.supersedesId } : {}),
    ...(params.delegatedFrom ? { delegatedFrom: params.delegatedFrom.trim() } : {}),
    ...(params.note ? { note: params.note.slice(0, 200) } : {}),
  };
}

/** Adapts existing `ReleaseApproval[]` (using `src/release/evidence.ts` `standingApprovals`) to multi-role entries. */
export function bridgeReleaseApprovals(
  approvals: ReleaseApproval[],
  binding: GovernanceEvidenceBinding,
  roleMap: Readonly<Record<string, Exclude<GovernanceRole, 'proposer'>>> = {},
  ttlMs: number = GOVERNANCE_LIMITS.defaultApprovalTtlMs,
): MultiRoleApprovalEntry[] {
  const digest = computeEvidenceBindingDigest(binding);
  return standingApprovals(approvals).map((item) => {
    const normalizedRole = item.role.toLowerCase().replace(/[\s-]+/g, '_');
    const mapped =
      roleMap[item.role] ??
      roleMap[normalizedRole] ??
      (normalizedRole === 'security_reviewer' || normalizedRole === 'security'
        ? 'security_reviewer'
        : normalizedRole === 'qa_reviewer' || normalizedRole === 'qa'
          ? 'qa_reviewer'
          : normalizedRole === 'release_manager' || normalizedRole === 'release'
            ? 'release_manager'
            : normalizedRole === 'executive_approver' || normalizedRole === 'executive'
              ? 'executive_approver'
              : 'engineering_reviewer');
    const expiresAt = new Date(Date.parse(item.at) + Math.min(ttlMs, GOVERNANCE_LIMITS.maxApprovalTtlMs)).toISOString();
    return {
      id: item.id,
      actorId: item.approver,
      role: mapped,
      decision: item.decision,
      at: item.at,
      expiresAt,
      bindingDigest: digest,
    };
  });
}

function isBlockedPair(a: string, b: string, pairs: ReadonlyArray<readonly [string, string]>): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return pairs.some(([p, q]) => {
    const lp = p.trim().toLowerCase();
    const lq = q.trim().toLowerCase();
    return (lp === x && lq === y) || (lp === y && lq === x);
  });
}

/**
 * Pure, deterministic, fail-closed multi-role governance evaluator.
 * Never claims server authorization or execution authority.
 */
export function evaluateMultiRoleGovernance(
  proposal: MultiRoleProposal,
  approvals: readonly MultiRoleApprovalEntry[],
  policy: MultiRolePolicy,
  currentEvidence: GovernanceEvidenceBinding,
  nowIso: string,
): MultiRoleEvaluation {
  const violations: GovernanceViolation[] = [];
  const classified: ClassifiedApproval[] = [];
  const standing: MultiRoleApprovalEntry[] = [];
  const requiredRoles = [...new Set(policy.requiredRoles)];

  const base = (status: MultiRoleStatus, currentBindingDigest: string | null, changedBindingFields: string[]): MultiRoleEvaluation => ({
    algorithmVersion: MULTI_ROLE_GOVERNANCE_VERSION,
    authorizes: PLAN_AUTHORIZATION,
    status,
    authorized: false,
    serverAuthorizationVerified: false,
    executionAuthorized: false,
    clientSideAdvisoryOnly: true,
    currentBindingDigest,
    changedBindingFields,
    standingApprovals: [],
    classified,
    satisfiedRoles: [],
    missingRoles: requiredRoles,
    distinctApprovers: [],
    violations,
  });

  // 1. Validate clock, tenant, policy, and evidence binding (fail-closed)
  const nowMs = Date.parse(nowIso);
  if (!isIso(nowIso) || !Number.isFinite(nowMs)) {
    violations.push({ code: 'INVALID_TIMESTAMP', message: 'Evaluation clock is not a valid UTC timestamp.' });
    return base('BLOCKED_POLICY', null, []);
  }
  if (!proposal.tenantId?.trim() || !currentEvidence.tenantId?.trim()) {
    violations.push({ code: 'TENANT_REQUIRED', message: 'A non-empty tenantId is required for governance evaluation.' });
    return base('BLOCKED_POLICY', null, []);
  }
  if (proposal.tenantId.trim() !== currentEvidence.tenantId.trim() || proposal.evidence.tenantId.trim() !== currentEvidence.tenantId.trim()) {
    violations.push({ code: 'TENANT_MISMATCH', message: 'Proposal, evidence, and context tenantIds do not match.' });
    return base('BLOCKED_POLICY', null, diffEvidenceBindings(proposal.evidence, currentEvidence));
  }
  if (!requiredRoles.length || !Number.isSafeInteger(policy.minDistinctApprovers) || policy.minDistinctApprovers < 1) {
    violations.push({ code: 'POLICY_INVALID', message: 'Policy must require at least one role and one distinct approver.' });
    return base('BLOCKED_POLICY', null, []);
  }
  if (
    !HEX64.test(currentEvidence.passportRoot) ||
    !HEX64.test(currentEvidence.decisionDigest) ||
    (currentEvidence.evidenceRoot !== null && !HEX64.test(currentEvidence.evidenceRoot))
  ) {
    violations.push({ code: 'BINDING_INVALID', message: 'Current evidence binding is missing valid SHA-256 digests.' });
    return base('BLOCKED_POLICY', null, []);
  }
  if (approvals.length > GOVERNANCE_LIMITS.maxApprovals) {
    violations.push({ code: 'APPROVAL_LIMIT_EXCEEDED', message: `Approval list exceeds safety limit (${GOVERNANCE_LIMITS.maxApprovals}).` });
    return base('BLOCKED_POLICY', null, []);
  }

  const maxTtlMs = Math.min(policy.maxApprovalTtlMs ?? GOVERNANCE_LIMITS.defaultApprovalTtlMs, GOVERNANCE_LIMITS.maxApprovalTtlMs);
  const skewMs = policy.futureSkewMs ?? GOVERNANCE_LIMITS.futureSkewMs;
  const requireBinding = policy.requireEvidenceBinding !== false;
  const currentBindingDigest = computeEvidenceBindingDigest(currentEvidence);
  const changedBindingFields = diffEvidenceBindings(proposal.evidence, currentEvidence);

  // 2. Check proposal expiry (reuses existing `planApprovalProblem` rule semantics)
  if (!isIso(proposal.expiresAt) || !(Date.parse(proposal.expiresAt) > nowMs)) {
    violations.push({ code: 'PROPOSAL_EXPIRED', message: 'The proposal has expired. Re-propose from current evidence.' });
  }

  // 3. Detect duplicate approval IDs and superseded entries
  const seenIds = new Set<string>();
  const supersededIds = new Set<string>();
  for (const entry of approvals) {
    if (!ID_RE.test(entry.id) || seenIds.has(entry.id)) {
      violations.push({ code: 'DUPLICATE_APPROVAL_ID', message: `Duplicate or invalid approval id "${entry.id}".`, approvalId: entry.id });
    }
    seenIds.add(entry.id);
    if (entry.supersedesId) supersededIds.add(entry.supersedesId);
  }

  // 4. Sort deterministically and retain latest decision per (actorId, role)
  const ordered = [...approvals].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
  const latestByActorRole = new Map<string, MultiRoleApprovalEntry>();
  for (const entry of ordered) {
    if (supersededIds.has(entry.id)) {
      classified.push({ entry, state: 'superseded', reason: 'Superseded by a newer approval record.' });
      continue;
    }
    const key = `${entry.actorId.trim()}::${entry.role}`;
    const prev = latestByActorRole.get(key);
    if (prev) {
      classified.push({ entry: prev, state: 'superseded', reason: `Superseded by ${entry.id}.` });
    }
    latestByActorRole.set(key, entry);
  }

  // 5. Evaluate each latest approval
  const blockedPairs = policy.blockedActorPairs ?? [];
  let sawStale = false;
  let sawExpired = false;
  let sawConflict = false;

  for (const entry of latestByActorRole.values()) {
    if (entry.decision === 'revoked') {
      classified.push({ entry, state: 'revoked', reason: 'Approval was explicitly revoked.' });
      violations.push({ code: 'APPROVAL_REVOKED', message: `Approval by ${entry.actorId} (${entry.role}) was revoked.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }
    if (!isIso(entry.at) || !isIso(entry.expiresAt)) {
      classified.push({ entry, state: 'rejected', reason: 'Invalid approval timestamp.' });
      violations.push({ code: 'INVALID_TIMESTAMP', message: `Approval ${entry.id} has an invalid timestamp.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }
    const atMs = Date.parse(entry.at);
    const expMs = Date.parse(entry.expiresAt);
    if (atMs > nowMs + skewMs) {
      classified.push({ entry, state: 'rejected', reason: 'Approval timestamp is in the future.' });
      violations.push({ code: 'APPROVAL_IN_FUTURE', message: `Approval ${entry.id} is timestamped in the future.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }
    if (expMs <= atMs || expMs - atMs > maxTtlMs) {
      classified.push({ entry, state: 'rejected', reason: 'Approval TTL exceeds policy maximum or is non-positive.' });
      violations.push({ code: 'APPROVAL_TTL_EXCEEDED', message: `Approval ${entry.id} TTL exceeds policy limit.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }
    if (expMs <= nowMs) {
      sawExpired = true;
      classified.push({ entry, state: 'expired', reason: `Approval expired at ${entry.expiresAt}.` });
      violations.push({ code: 'APPROVAL_EXPIRED', message: `Approval by ${entry.actorId} (${entry.role}) expired; reapproval required.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }

    // Reuse existing plan-rules self-approval check
    const planProblem = planApprovalProblem(
      { status: 'PENDING_APPROVAL', proposedBy: proposal.proposedBy, approvedBy: [], expiresAt: entry.expiresAt },
      entry.actorId,
      nowMs,
    );
    if (planProblem?.code === 'SELF_APPROVAL_NOT_ALLOWED') {
      sawConflict = true;
      classified.push({ entry, state: 'rejected', reason: planProblem.message });
      violations.push({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: `${entry.actorId} cannot approve their own proposal.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }

    // Delegation conflict check
    if (entry.delegatedFrom) {
      if (entry.delegatedFrom === proposal.proposedBy || entry.delegatedFrom === entry.actorId || isBlockedPair(entry.delegatedFrom, entry.actorId, blockedPairs)) {
        sawConflict = true;
        classified.push({ entry, state: 'rejected', reason: 'Delegated approval creates a conflict of interest.' });
        violations.push({ code: 'DELEGATION_CONFLICT', message: `Delegated approval from ${entry.delegatedFrom} to ${entry.actorId} is blocked.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
        continue;
      }
    }

    // Explicit proposer-approver conflict-of-interest pair
    if (isBlockedPair(proposal.proposedBy, entry.actorId, blockedPairs)) {
      sawConflict = true;
      classified.push({ entry, state: 'rejected', reason: 'Actor pair is blocked by conflict-of-interest policy.' });
      violations.push({ code: 'CONFLICT_OF_INTEREST', message: `${entry.actorId} has a declared conflict of interest with proposer ${proposal.proposedBy}.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }

    // Evidence-binding check (withdraws immediately on any change)
    if (requireBinding && entry.bindingDigest !== currentBindingDigest) {
      sawStale = true;
      const detail = changedBindingFields.length ? ` (${changedBindingFields.join(', ')} changed)` : '';
      classified.push({ entry, state: 'withdrawn_stale', reason: `Bound evidence no longer matches current decision${detail}.` });
      violations.push({ code: 'EVIDENCE_STALE', message: `Approval by ${entry.actorId} (${entry.role}) withdrawn pending reapproval: bound evidence changed${detail}.`, actorId: entry.actorId, role: entry.role, approvalId: entry.id });
      continue;
    }

    classified.push({ entry, state: 'standing' });
    standing.push(entry);
  }

  // 6. Role separation & multi-role conflict checks across standing approvals
  const rolesByActor = new Map<string, Set<Exclude<GovernanceRole, 'proposer'>>>();
  for (const entry of standing) {
    const set = rolesByActor.get(entry.actorId) ?? new Set<Exclude<GovernanceRole, 'proposer'>>();
    set.add(entry.role);
    rolesByActor.set(entry.actorId, set);
  }

  if (policy.allowMultiRolePerActor !== true) {
    for (const [actorId, roles] of rolesByActor.entries()) {
      if (roles.size > 1) {
        sawConflict = true;
        violations.push({
          code: 'DUAL_ROLE_CONFLICT',
          message: `${actorId} holds multiple roles (${[...roles].sort().join(', ')}). Role separation requires distinct actors.`,
          actorId,
        });
      }
    }
  }

  for (const [roleA, roleB] of policy.conflictGroups ?? []) {
    for (const [actorId, roles] of rolesByActor.entries()) {
      if (roleA === 'proposer' && actorId === proposal.proposedBy && roles.has(roleB as Exclude<GovernanceRole, 'proposer'>)) {
        sawConflict = true;
        violations.push({ code: 'CONFLICT_OF_INTEREST', message: `${actorId} violates conflict group (${roleA}, ${roleB}).`, actorId, role: roleB });
      } else if (roleB === 'proposer' && actorId === proposal.proposedBy && roles.has(roleA as Exclude<GovernanceRole, 'proposer'>)) {
        sawConflict = true;
        violations.push({ code: 'CONFLICT_OF_INTEREST', message: `${actorId} violates conflict group (${roleA}, ${roleB}).`, actorId, role: roleA });
      } else if (roles.has(roleA as Exclude<GovernanceRole, 'proposer'>) && roles.has(roleB as Exclude<GovernanceRole, 'proposer'>)) {
        sawConflict = true;
        violations.push({ code: 'CONFLICT_OF_INTEREST', message: `${actorId} violates conflict group (${roleA}, ${roleB}).`, actorId });
      }
    }
  }

  // 7. Approver-to-approver conflict pairs
  const distinctApprovers = [...new Set(standing.map((item) => item.actorId))].sort();
  for (let i = 0; i < distinctApprovers.length; i++) {
    for (let j = i + 1; j < distinctApprovers.length; j++) {
      if (isBlockedPair(distinctApprovers[i], distinctApprovers[j], blockedPairs)) {
        sawConflict = true;
        violations.push({
          code: 'CONFLICT_OF_INTEREST',
          message: `Approvers ${distinctApprovers[i]} and ${distinctApprovers[j]} have a declared conflict of interest.`,
        });
      }
    }
  }

  // 8. Required roles & minimum distinct approvers
  const satisfiedSet = new Set(standing.map((item) => item.role));
  const satisfiedRoles = requiredRoles.filter((role) => satisfiedSet.has(role));
  const missingRoles = requiredRoles.filter((role) => !satisfiedSet.has(role));
  for (const role of missingRoles) {
    violations.push({ code: 'MISSING_REQUIRED_ROLE', message: `Required role "${role}" has no valid standing approval.`, role });
  }
  if (distinctApprovers.length < policy.minDistinctApprovers) {
    violations.push({
      code: 'INSUFFICIENT_DISTINCT_APPROVERS',
      message: `${distinctApprovers.length} distinct approver(s); policy requires ${policy.minDistinctApprovers}.`,
    });
  }

  const authorized = violations.length === 0;
  let status: MultiRoleStatus = 'AUTHORIZED_ADVISORY';
  if (!authorized) {
    if (sawConflict) status = 'BLOCKED_CONFLICT';
    else if (sawStale || changedBindingFields.length > 0) status = 'WITHDRAWN_STALE';
    else if (sawExpired || violations.some((v) => v.code === 'PROPOSAL_EXPIRED')) status = 'EXPIRED';
    else if (violations.some((v) => v.code === 'DUPLICATE_APPROVAL_ID' || v.code === 'APPROVAL_LIMIT_EXCEEDED' || v.code === 'INVALID_TIMESTAMP')) status = 'BLOCKED_POLICY';
    else status = 'PENDING_APPROVAL';
  }

  return {
    algorithmVersion: MULTI_ROLE_GOVERNANCE_VERSION,
    authorizes: PLAN_AUTHORIZATION,
    status,
    authorized,
    serverAuthorizationVerified: false,
    executionAuthorized: false,
    clientSideAdvisoryOnly: true,
    currentBindingDigest,
    changedBindingFields,
    standingApprovals: standing,
    classified,
    satisfiedRoles,
    missingRoles,
    distinctApprovers,
    violations,
  };
}
