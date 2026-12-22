/**
 * Genuine Server-Side Multi-role Governance Service.
 *
 * Reuses the existing locked `governance` custom entity schema (`recordType`: `'role-policy'`,
 * `'role-assignment'`, `'idempotency'`, `'event'`, `'head'`), `appendAuditEvent`,
 * `canonicalDigest`, `GovernanceError`, and `planApprovalProblem` without schema migrations.
 *
 * Security invariants:
 *   - Tenant-wide policy & role mutations require server-verified GLOBAL `ADMINISTER`
 *     authority (`hasGlobalAdminPermission`). Project-level `ADMINISTER_PROJECTS` is NEVER sufficient.
 *   - Self-grant of approval roles is refused (`SELF_ROLE_GRANT_CONFLICT`).
 *   - Every mutation enforces optimistic concurrency (`expectedRevision`), atomic idempotency-key
 *     claim (replay protection), tenant isolation, and audit-ledger chaining.
 *   - Server verification enforces role separation, approval expiry (24 h default / 168 h max /
 *     5 min future skew), revocation, canonical SHA-256 evidence binding, stale withdrawal,
 *     and explicit reapproval (`supersedesId`).
 *   - Approvals are SERVER-RECORDED: each approver records their own approval (identity from the
 *     Forge invocation context); the subject's digest and proposer come from the server-side
 *     governance or plan record. Verification reads only stored approvals, never a browser list.
 *   - Multi-role audit events use their own chain (`role-event` / `role-head`) so they never enter
 *     the decision ledger's `event` partition or its temporal lifecycle check.
 */
import kvs, { Filter, FilterConditions, Sort, WhereConditions } from '@forge/kvs';
import type { AuditEvent, AuditLedger, GovernanceActor, GovernanceRepository, TenantTransaction } from './contracts';
import { appendAuditEvent, canonicalDigest, GovernanceError, verifyPagedLedger } from './core';
import type { RoleAuthorization } from './contracts';
import { authorizationSubjectKey, roleAssignmentTransitionKey, roleHeadKey as headKey, rolePolicyKey as policyKey, rolePolicyLatchKey as policyLatchKey } from './authorization-keys';
import { planApprovalProblem } from './plan-rules';

export const SERVER_MULTIROLE_VERSION = 'king-server-multirole.1.0.0' as const;
const POLICY_LIFECYCLE_VERSION = 'king-server-multirole-policy.2.0.0' as const;
const TRANSITION_TTL_MS = 15 * 60_000;
export const SERVER_MULTIROLE_LIMITS = Object.freeze({
  defaultTtlMs: 24 * 3_600_000,
  maxTtlMs: 168 * 3_600_000,
  futureSkewMs: 5 * 60_000,
  maxRoles: 8,
  maxConflictPairs: 16,
  maxProjects: 25,
  maxApprovals: 64,
  maxTotalApprovalEntries: 128,
  maxApprovalSetBytes: 64 * 1024,
  maxTotalApprovalSetBytes: 128 * 1024,
  maxRecordBytes: 32 * 1024,
});

export type ServerApprovalRole =
  | 'engineering_reviewer'
  | 'security_reviewer'
  | 'qa_reviewer'
  | 'release_manager'
  | 'executive_approver';

const ALLOWED_ROLES = new Set<string>([
  'engineering_reviewer',
  'security_reviewer',
  'qa_reviewer',
  'release_manager',
  'executive_approver',
]);
const HEX64 = /^[a-f0-9]{64}$/;
const ID_KEY = /^[A-Za-z0-9_.:@-]{8,128}$/;
const ACCOUNT_ID = /^[A-Za-z0-9_.:@-]{1,128}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;
const PROJECT_ID = /^\d+$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const ENTITY = 'governance';
const SAFE_KEY = /^[A-Za-z0-9:_-]+$/;
const AUDIT_INDEX = 'by-tenant-type-sequence';
const MAX_AUDIT_PAGE = 100;

interface PolicyRules {
  requiredRoles: ServerApprovalRole[];
  minDistinctApprovers: number;
  maxApprovalTtlMs: number;
  conflictGroups: Array<[ServerApprovalRole, ServerApprovalRole]>;
}

type PolicyRulesInput = Omit<PolicyRules, 'maxApprovalTtlMs' | 'conflictGroups'>
  & Partial<Pick<PolicyRules, 'maxApprovalTtlMs' | 'conflictGroups'>>;

export interface ServerRolePolicy extends PolicyRules {
  schemaVersion: typeof SERVER_MULTIROLE_VERSION | typeof POLICY_LIFECYCLE_VERSION;
  tenantId: string;
  revision: number;
  active?: boolean;
  allowMultiRolePerActor: false;
  updatedBy: string;
  updatedAt: string;
  policyDigest: string;
}

type PolicyAction = 'disable' | 'reactivate' | 'replace';
interface PolicyTransitionRequest {
  tenantId: string;
  action: PolicyAction;
  expectedRevision: number;
  expectedPolicyDigest: string;
  rules: PolicyRules;
  requestedBy: string;
  requestedAt: number;
  expiresAt: number;
}

export interface PolicyTransition {
  revision: number;
  request: PolicyTransitionRequest;
  confirmationDigest: string;
  status: 'pending' | 'applied' | 'cancelled';
  appliedBy: string | null;
  cancelledBy?: string | null;
  cancelReason?: string;
}

export interface RoleAssignmentTransitionRequest {
  tenantId: string;
  targetAccountId: string;
  roles: ServerApprovalRole[];
  ttlMs: number;
  expectedRevision: number | null;
  requestedBy: string;
  requestedAt: number;
  expiresAt: number;
}

export interface RoleAssignmentTransition {
  revision: number;
  request: RoleAssignmentTransitionRequest;
  confirmationDigest: string;
  status: 'pending' | 'applied' | 'cancelled';
  appliedBy: string | null;
  cancelledBy?: string | null;
  cancelReason?: string;
}

export interface ServerRoleAssignment {
  schemaVersion: typeof SERVER_MULTIROLE_VERSION;
  tenantId: string;
  accountId: string;
  revision: number;
  roles: ServerApprovalRole[];
  active: boolean;
  grantedBy: string;
  grantedAt: string;
  expiresAt: string;
  revokedAt?: string;
  revokedBy?: string;
  reason?: string;
  assignmentDigest: string;
}

export interface ServerApprovalInput {
  id: string;
  accountId: string;
  role: ServerApprovalRole;
  decision: 'approved' | 'revoked';
  at: string;
  expiresAt: string;
  bindingDigest: string;
  supersedesId?: string;
}

/** Facts about the approved subject. Built by the resolver from server records, never from the browser. */
export interface ServerSubjectFacts {
  subject: string;
  bindingDigest: string;
  proposedBy: string;
  tenantId: string;
  projectKeys: string[];
  projectIds: string[];
  subjectExpiresAt?: string;
  revision?: number;
}

export interface StoredApproval extends ServerApprovalInput {
  recordedBy: string;
  tenantId: string;
  subject: string;
  projectKeys: string[];
  projectIds: string[];
  policyRevision: number;
  policyDigest: string;
  assignmentRevision?: number;
  approvalDigest: string;
}

export interface ServerApprovalSet {
  schemaVersion: typeof SERVER_MULTIROLE_VERSION;
  tenantId: string;
  subject: string;
  revision: number;
  approvals: StoredApproval[];
}

export type MultiRoleVerification = {
  serverAuthorizationVerified: boolean;
  status: 'AUTHORIZED' | 'PENDING_APPROVAL' | 'WITHDRAWN_STALE' | 'EXPIRED' | 'BLOCKED_CONFLICT' | 'BLOCKED_POLICY';
  subject: string;
  tenantId: string;
  projectKeys: string[];
  projectIds: string[];
  bindingDigest: string;
  policyRevision: number | null;
  policyDigest: string | null;
  evaluatedAt: string;
  satisfiedRoles: ServerApprovalRole[];
  missingRoles: ServerApprovalRole[];
  distinctApprovers: string[];
  violations: Array<{ code: string; message: string }>;
  /** What the server stored for this subject (bounded by maxApprovals). Identities come from Forge context. */
  recorded: Array<{
    accountId: string;
    role: ServerApprovalRole;
    decision: 'approved' | 'revoked';
    at: string;
    expiresAt: string;
    bindingDigest: string | null;
    policyRevision: number | null;
    policyDigest: string | null;
    current: boolean;
  }>;
};

export interface MultiRoleTransaction extends TenantTransaction {
  getApprovalSet(subject: string): Promise<ServerApprovalSet | null>;
  putApprovalSet(record: ServerApprovalSet, expectedRevision: number | null): Promise<void>;
  getRolePolicy(): Promise<ServerRolePolicy | null>;
  putRolePolicy(record: ServerRolePolicy, expectedRevision: number | null): Promise<void>;
  getRoleAssignment(accountId: string): Promise<ServerRoleAssignment | null>;
  putRoleAssignment(record: ServerRoleAssignment, expectedRevision: number | null): Promise<void>;
  getPolicyTransition?(): Promise<PolicyTransition | null>;
  putPolicyTransition?(record: PolicyTransition, expectedRevision: number | null): Promise<void>;
  getRoleAssignmentTransition?(targetAccountId: string): Promise<RoleAssignmentTransition | null>;
  putRoleAssignmentTransition?(record: RoleAssignmentTransition, expectedRevision: number | null): Promise<void>;
  expectPolicy?(policy: ServerRolePolicy): void;
  beforePolicyDeadline?(expiresAt: number, now: () => number): void;
}

export interface MultiRoleRepository {
  transact<T>(tenantId: string, work: (tx: MultiRoleTransaction) => Promise<T>): Promise<T>;
  /** Bounded page of the multi-role audit chain, ascending, after `afterSequence`. */
  listAuditEvents(tenantId: string, afterSequence: number, limit: number): Promise<{ events: AuditEvent[]; nextSequence: number | null }>;
}

/**
 * Separate tenant-level authority checker. MUST verify global Jira `ADMINISTER` permission —
 * never substitute project-level `ADMINISTER_PROJECTS`.
 *
 * Unavoidable trust assumption: two distinct colluding global Jira administrators (or one person
 * controlling two global-admin Atlassian accounts) cannot be distinguished at the app layer.
 */
export interface TenantAuthorityChecker {
  hasGlobalAdminPermission(actor: GovernanceActor): Promise<boolean>;
  canManagePolicyLifecycle?(): boolean;
  isOtherCurrentGlobalAdmin?(actor: GovernanceActor, accountId: string): Promise<boolean>;
  requireTwoAdminRoleGrants?: boolean;
}

interface StoredEntity {
  tenantId: string;
  recordType: string;
  revision?: number;
  sequence?: number;
  eventHash?: string;
  payload: Record<string, unknown>;
}

const keyPart = (value: string) => Buffer.from(value, 'utf8').toString('hex');
const assignmentKey = (tenantId: string, accountId: string) => `tenant:${keyPart(tenantId)}:role:${keyPart(accountId)}`;
const uniqueKey = (tenantId: string, kind: string, value: string) => `tenant:${keyPart(tenantId)}:${kind}:${canonicalDigest(value)}`;
// A separate chain: the decision ledger owns recordType `event`/`head`; these never share its partition.
const eventKey = (tenantId: string, sequence: number) => `tenant:${keyPart(tenantId)}:role-audit:${String(sequence).padStart(12, '0')}`;
const transitionKey = (tenantId: string) => `tenant:${keyPart(tenantId)}:role-policy-transition:current`;
const approvalKey = (tenantId: string, subject: string) => `tenant:${keyPart(tenantId)}:role-approvals:${canonicalDigest(subject)}`;
const SUBJECT_RE = /^(?:governance|plan):[A-Za-z0-9_.:-]{1,80}$/;
const absent = (field: 'revision' | 'sequence' = 'revision') => new Filter<StoredEntity>().and(field, FilterConditions.notExists());
const equals = (field: 'revision' | 'sequence', value: number) => new Filter<StoredEntity>().and(field, FilterConditions.equalTo(value));

function boundedJson(value: unknown, maxBytes = SERVER_MULTIROLE_LIMITS.maxRecordBytes): string {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new GovernanceError('STORAGE_LIMIT_EXCEEDED', `Governance record exceeds the ${Math.floor(maxBytes / 1024)} KiB limit.`);
  }
  return text;
}

/**
 * Forge storage adapter reusing the existing locked `governance` custom entity schema
 * with atomic conditional transactions (`absent()` / `equals()`).
 */
export class ForgeMultiRoleRepository implements MultiRoleRepository {
  constructor(private readonly storage: typeof kvs = kvs) {}

  async listAuditEvents(tenantId: string, afterSequence: number, limit: number): Promise<{ events: AuditEvent[]; nextSequence: number | null }> {
    if (!tenantId || !Number.isSafeInteger(afterSequence) || afterSequence < 0 || !Number.isInteger(limit) || limit < 1 || limit > MAX_AUDIT_PAGE) {
      throw new GovernanceError('INVALID_AUDIT_PAGE', 'Audit page must be bounded to 1–100 events.');
    }
    const page = await this.storage.entity<StoredEntity>(ENTITY).query().index(AUDIT_INDEX, { partition: [tenantId, 'role-event'] })
      .where(WhereConditions.greaterThan(afterSequence)).sort(Sort.ASC).limit(limit).getMany();
    const events = page.results.map((row) => row.value.payload as unknown as AuditEvent);
    if (page.results.some((row) => row.value.tenantId !== tenantId || row.value.recordType !== 'role-event') || events.some((event) => event?.tenantId !== tenantId)) {
      throw new GovernanceError('LEDGER_TENANT_MISMATCH', 'Multi-role audit query returned a record from another tenant or chain.');
    }
    return { events, nextSequence: page.nextCursor && events.length ? events.at(-1)!.sequence : null };
  }

  async transact<T>(tenantId: string, work: (tx: MultiRoleTransaction) => Promise<T>): Promise<T> {
    if (!tenantId) throw new GovernanceError('TENANT_REQUIRED', 'Forge tenant context is required for storage access.');
    let policyWrite: { record: ServerRolePolicy; expected: number | null } | null = null;
    let policyLatchWrite = false;
    let transitionWrite: { record: PolicyTransition; expected: number | null } | null = null;
    const roleTransitionWrites = new Map<string, { record: RoleAssignmentTransition; expected: number | null }>();
    let policyDeadline: (() => void) | undefined;
    const assignmentWrites = new Map<string, { record: ServerRoleAssignment; expected: number | null }>();
    let approvalWrite: { record: ServerApprovalSet; expected: number | null } | null = null;
    const claims = new Map<string, 'replay' | 'idempotency'>();
    let ledgerWrite: { head: AuditLedger; event: AuditEvent; expected: number } | null = null;
    let headRead: Promise<AuditLedger> | undefined;
    const checks: Array<{ key: string; condition: ReturnType<Filter<StoredEntity>['and']> }> = [];

    const hasPolicyAuditEvidence = async (): Promise<boolean> => {
      const head = await tx.getLedger();
      if (head.sequence === 0) return false;
      let cursor = 0;
      for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
        const page = await this.listAuditEvents(tenantId, cursor, MAX_AUDIT_PAGE);
        if (page.events.some((event) => typeof event?.eventType === 'string' && event.eventType.startsWith('ROLE_POLICY_'))) {
          return true;
        }
        if (page.nextSequence === null) return false;
        if (page.nextSequence <= cursor) return true; // Fail closed on broken cursor.
        cursor = page.nextSequence;
      }
      return true; // Fail closed if > 1,000 events prevent proving policy absence.
    };

    const tx: MultiRoleTransaction = {
      getRolePolicy: async () => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(policyKey(tenantId));
        if (!stored) {
          if (await this.storage.entity<StoredEntity>(ENTITY).get(transitionKey(tenantId))
            || await this.storage.entity<StoredEntity>(ENTITY).get(policyLatchKey(tenantId))
            || await hasPolicyAuditEvidence()) {
            throw new GovernanceError('POLICY_CORRUPTED', 'The policy record is missing from an existing lifecycle.');
          }
          return null;
        }
        const record = stored.payload as unknown as ServerRolePolicy;
        if (stored.tenantId !== tenantId || stored.recordType !== 'role-policy' || record?.tenantId !== tenantId || record.revision !== stored.revision) {
          throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy does not match its tenant or revision.');
        }
        return record;
      },
      putRolePolicy: async (record, expectedRevision) => {
        if (record.tenantId !== tenantId || record.revision !== (expectedRevision ?? 0) + 1) {
          throw new GovernanceError('TENANT_MISMATCH', 'Role policy tenant or revision is invalid.');
        }
        boundedJson(record);
        policyWrite = { record, expected: expectedRevision };
        policyLatchWrite = !(await this.storage.entity<StoredEntity>(ENTITY).get(policyLatchKey(tenantId)));
      },
      getRoleAssignmentTransition: async (targetAccountId) => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(roleAssignmentTransitionKey(tenantId, targetAccountId));
        if (!stored) return null;
        const record = stored.payload as unknown as RoleAssignmentTransition;
        if (stored.tenantId !== tenantId || stored.recordType !== 'role-assignment-transition' || stored.revision !== record?.revision
          || stored.eventHash !== record?.confirmationDigest || !isRoleAssignmentTransitionValid(record, tenantId, targetAccountId)) {
          throw new GovernanceError('ROLE_TRANSITION_CORRUPTED', 'Stored role assignment transition failed integrity validation.');
        }
        return record;
      },
      putRoleAssignmentTransition: async (record, expectedRevision) => {
        if (record.revision !== (expectedRevision ?? 0) + 1 || !isRoleAssignmentTransitionValid(record, tenantId, record.request.targetAccountId)) {
          throw new GovernanceError('ROLE_TRANSITION_CORRUPTED', 'The role assignment transition revision or tenant is inconsistent.');
        }
        boundedJson(record);
        roleTransitionWrites.set(roleAssignmentTransitionKey(tenantId, record.request.targetAccountId), { record, expected: expectedRevision });
      },
      getPolicyTransition: async () => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(transitionKey(tenantId));
        if (!stored) return null;
        const record = stored.payload as unknown as PolicyTransition;
        if (stored.tenantId !== tenantId || stored.recordType !== 'role-policy-transition' || stored.revision !== record?.revision
          || stored.eventHash !== record?.confirmationDigest || !isPolicyTransitionValid(record, tenantId)) {
          throw new GovernanceError('POLICY_TRANSITION_CORRUPTED', 'Stored policy transition failed integrity validation.');
        }
        return record;
      },
      putPolicyTransition: async (record, expectedRevision) => {
        if (record.revision !== (expectedRevision ?? 0) + 1 || !isPolicyTransitionValid(record, tenantId)) {
          throw new GovernanceError('POLICY_TRANSITION_CORRUPTED', 'The policy transition revision or tenant is inconsistent.');
        }
        boundedJson(record);
        transitionWrite = { record, expected: expectedRevision };
      },
      expectPolicy: (policy) => {
        if (policy.tenantId !== tenantId) throw new GovernanceError('TENANT_MISMATCH', 'The policy belongs to another tenant.');
        checks.push({ key: policyKey(tenantId), condition: equals('revision', policy.revision)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('role-policy')) });
      },
      beforePolicyDeadline: (expiresAt, now) => {
        policyDeadline = () => {
          if (now() >= expiresAt) throw new GovernanceError('POLICY_TRANSITION_EXPIRED', 'The policy confirmation expired before storage submission.');
        };
      },
      getRoleAssignment: async (accountId) => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(assignmentKey(tenantId, accountId));
        if (!stored) return null;
        const record = stored.payload as unknown as ServerRoleAssignment;
        if (stored.tenantId !== tenantId || stored.recordType !== 'role-assignment' || record?.tenantId !== tenantId
          || record.accountId !== accountId || record.revision !== stored.revision) {
          throw new GovernanceError('ASSIGNMENT_CORRUPTED', 'Stored role assignment does not match its tenant, account or revision.');
        }
        return record;
      },
      putRoleAssignment: async (record, expectedRevision) => {
        if (record.tenantId !== tenantId || record.revision !== (expectedRevision ?? 0) + 1) {
          throw new GovernanceError('TENANT_MISMATCH', 'Role assignment tenant or revision is invalid.');
        }
        boundedJson(record);
        assignmentWrites.set(assignmentKey(tenantId, record.accountId), { record, expected: expectedRevision });
      },
      getApprovalSet: async (subject) => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(approvalKey(tenantId, subject));
        if (!stored || stored.tenantId !== tenantId || stored.recordType !== 'role-approvals') return null;
        const record = stored.payload as unknown as ServerApprovalSet;
        if (record?.tenantId !== tenantId || record.subject !== subject || record.revision !== stored.revision || !Array.isArray(record.approvals)) {
          throw new GovernanceError('APPROVALS_CORRUPTED', 'Stored approvals do not match their tenant, subject or revision.');
        }
        return record;
      },
      putApprovalSet: async (record, expectedRevision) => {
        if (record.tenantId !== tenantId || record.revision !== (expectedRevision ?? 0) + 1) {
          throw new GovernanceError('TENANT_MISMATCH', 'Approval set tenant or revision is invalid.');
        }
        boundedJson(record, SERVER_MULTIROLE_LIMITS.maxTotalApprovalSetBytes);
        approvalWrite = { record, expected: expectedRevision };
      },
      getDecision: async () => null,
      putDecision: async () => { throw new GovernanceError('UNSUPPORTED', 'Use GovernanceService for decisions.'); },
      claimReplayKey: async (hash) => {
        const key = uniqueKey(tenantId, 'replay', hash);
        if (claims.has(key) || await this.storage.entity<StoredEntity>(ENTITY).get(key)) return false;
        claims.set(key, 'replay');
        return true;
      },
      claimIdempotencyKey: async (hash) => {
        const key = uniqueKey(tenantId, 'idempotency', hash);
        if (claims.has(key) || await this.storage.entity<StoredEntity>(ENTITY).get(key)) return false;
        claims.set(key, 'idempotency');
        return true;
      },
      expectSubject: async (subject) => {
        const key = authorizationSubjectKey(tenantId, subject);
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(key);
        const recordType = subject.kind === 'plan' ? 'plan' : 'decision';
        if (stored?.tenantId !== tenantId || stored.recordType !== recordType || stored.revision !== subject.revision
          || stored.payload?.[subject.kind === 'plan' ? 'digest' : 'decisionDigest'] !== subject.digest
          || (stored.eventHash !== undefined && stored.eventHash !== subject.digest)) throw new GovernanceError('CONCURRENT_CHANGE', 'The approved subject changed.');
        const condition = equals('revision', subject.revision)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo(recordType));
        if (stored.eventHash !== undefined) condition.and('eventHash', FilterConditions.equalTo(subject.digest));
        checks.push({ key, condition });
      },
      getLedger: () => headRead ??= (async () => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(headKey(tenantId));
        if (!stored) return { tenantId, sequence: 0, headHash: '0'.repeat(64) };
        if (stored.tenantId !== tenantId || stored.recordType !== 'role-head') {
          throw new GovernanceError('LEDGER_TENANT_MISMATCH', 'Audit ledger head does not belong to this tenant.');
        }
        const head = stored.payload as unknown as AuditLedger;
        if (head?.tenantId !== tenantId || head.sequence !== stored.sequence || !Number.isSafeInteger(head.sequence) || head.sequence <= 0
          || head.headHash !== stored.eventHash || !HEX64.test(head.headHash)) {
          throw new GovernanceError('LEDGER_HEAD_INVALID', 'Stored audit head metadata is inconsistent.');
        }
        return head;
      })(),
      putLedger: async (head, event, expectedSequence) => {
        if (head.tenantId !== tenantId || event.tenantId !== tenantId || head.sequence !== expectedSequence + 1 || event.sequence !== head.sequence) {
          throw new GovernanceError('INVALID_LEDGER_APPEND', 'Audit event and ledger head are inconsistent.');
        }
        boundedJson(event);
        ledgerWrite = { head, event, expected: expectedSequence };
      },
    };

    const result = await work(tx);
    if ((policyWrite || transitionWrite || roleTransitionWrites.size || assignmentWrites.size || approvalWrite) && !ledgerWrite) {
      throw new GovernanceError('AUTHORIZATION_FENCE_REQUIRED', 'A role state change requires an atomic audit-head update.');
    }
    const operations: Array<{ key: string; value: StoredEntity; condition: ReturnType<Filter<StoredEntity>['and']> }> = [];
    if (policyWrite) {
      const pw = policyWrite as { record: ServerRolePolicy; expected: number | null };
      operations.push({
        key: policyKey(tenantId),
        value: { tenantId, recordType: 'role-policy', revision: pw.record.revision, payload: pw.record as unknown as Record<string, unknown> },
        condition: pw.expected === null ? absent() : equals('revision', pw.expected),
      });
      if (policyLatchWrite) {
        operations.push({
          key: policyLatchKey(tenantId),
          value: { tenantId, recordType: 'role-policy-latch', revision: 1, payload: { everConfigured: true } },
          condition: absent(),
        });
      }
    }
    if (transitionWrite) {
      const { record, expected } = transitionWrite as { record: PolicyTransition; expected: number | null };
      operations.push({
        key: transitionKey(tenantId),
        value: { tenantId, recordType: 'role-policy-transition', revision: record.revision, eventHash: record.confirmationDigest, payload: record as unknown as Record<string, unknown> },
        condition: expected === null ? absent() : equals('revision', expected),
      });
    }
    for (const [key, { record, expected }] of roleTransitionWrites) {
      operations.push({
        key,
        value: { tenantId, recordType: 'role-assignment-transition', revision: record.revision, eventHash: record.confirmationDigest, payload: record as unknown as Record<string, unknown> },
        condition: expected === null ? absent() : equals('revision', expected),
      });
    }
    for (const [key, { record, expected }] of assignmentWrites) {
      operations.push({
        key,
        value: { tenantId, recordType: 'role-assignment', revision: record.revision, payload: record as unknown as Record<string, unknown> },
        condition: expected === null ? absent() : equals('revision', expected),
      });
    }
    if (approvalWrite) {
      const aw = approvalWrite as { record: ServerApprovalSet; expected: number | null };
      operations.push({
        key: approvalKey(tenantId, aw.record.subject),
        value: { tenantId, recordType: 'role-approvals', revision: aw.record.revision, payload: aw.record as unknown as Record<string, unknown> },
        condition: aw.expected === null ? absent() : equals('revision', aw.expected),
      });
    }
    for (const [key, kind] of claims) {
      operations.push({ key, value: { tenantId, recordType: kind, revision: 1, payload: { claimed: true } }, condition: absent() });
    }
    if (ledgerWrite) {
      const lw = ledgerWrite as { head: AuditLedger; event: AuditEvent; expected: number };
      operations.push({
        key: eventKey(tenantId, lw.event.sequence),
        value: { tenantId, recordType: 'role-event', sequence: lw.event.sequence, eventHash: lw.event.eventHash, payload: lw.event as unknown as Record<string, unknown> },
        condition: absent('sequence'),
      });
      operations.push({
        key: headKey(tenantId),
        value: { tenantId, recordType: 'role-head', sequence: lw.head.sequence, eventHash: lw.head.headHash, payload: lw.head as unknown as Record<string, unknown> },
        condition: lw.expected === 0 ? absent('sequence') : equals('sequence', lw.expected).and('eventHash', FilterConditions.equalTo(lw.event.previousHash)),
      });
    }

    if (operations.length + checks.length > 20) throw new GovernanceError('STORAGE_LIMIT_EXCEEDED', 'Too many conditional operations.');
    if (operations.length || checks.length) {
      let commit = this.storage.transact();
      const seen = new Set<string>();
      for (const item of operations) {
        if (!SAFE_KEY.test(item.key) || item.key.length > 500 || seen.has(item.key)) {
          throw new GovernanceError('INVALID_STORAGE_KEY', 'Invalid or duplicate storage key.');
        }
        seen.add(item.key);
        commit = commit.set(item.key, item.value, { entityName: ENTITY, conditions: item.condition });
      }
      for (const { key, condition } of checks) {
        if (!SAFE_KEY.test(key) || key.length > 500 || seen.has(key)) throw new GovernanceError('INVALID_STORAGE_KEY', 'Invalid or duplicate storage key.');
        seen.add(key);
        commit = commit.check(key, { entityName: ENTITY, conditions: condition });
      }
      policyDeadline?.();
      await commit.execute();
    }
    return result;
  }
}

const isIso = (v: unknown): v is string => typeof v === 'string' && ISO_RE.test(v) && Number.isFinite(Date.parse(v));

function validSortedStrings(values: unknown, pattern: RegExp): values is string[] {
  return Array.isArray(values)
    && values.length >= 1
    && values.length <= SERVER_MULTIROLE_LIMITS.maxProjects
    && values.every((item) => typeof item === 'string' && pattern.test(item))
    && new Set(values).size === values.length;
}

function canonicalizeProjectPairs(projectKeys: unknown, projectIds: unknown): { projectKeys: string[]; projectIds: string[] } | null {
  if (!validSortedStrings(projectKeys, PROJECT_KEY)
    || !validSortedStrings(projectIds, PROJECT_ID)
    || projectKeys.length !== projectIds.length) {
    return null;
  }
  const pairs = projectKeys
    .map((key, idx) => ({ key, id: projectIds[idx] }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    projectKeys: pairs.map((pair) => pair.key),
    projectIds: pairs.map((pair) => pair.id),
  };
}

function sameProjectPairs(
  actualKeys: unknown,
  actualIds: unknown,
  expected: { projectKeys: string[]; projectIds: string[] },
): boolean {
  const actual = canonicalizeProjectPairs(actualKeys, actualIds);
  if (!actual || actual.projectKeys.length !== expected.projectKeys.length) return false;
  return actual.projectKeys.every((key, idx) => key === expected.projectKeys[idx] && actual.projectIds[idx] === expected.projectIds[idx]);
}

function computeApprovalDigest(approval: Omit<StoredApproval, 'approvalDigest'>): string {
  const paired = canonicalizeProjectPairs(approval.projectKeys, approval.projectIds);
  return canonicalDigest({
    schemaVersion: SERVER_MULTIROLE_VERSION,
    id: approval.id,
    tenantId: approval.tenantId,
    subject: approval.subject,
    projectKeys: paired ? paired.projectKeys : approval.projectKeys,
    projectIds: paired ? paired.projectIds : approval.projectIds,
    bindingDigest: approval.bindingDigest,
    policyRevision: approval.policyRevision,
    policyDigest: approval.policyDigest,
    accountId: approval.accountId,
    recordedBy: approval.recordedBy,
    role: approval.role,
    decision: approval.decision,
    at: approval.at,
    expiresAt: approval.expiresAt,
    ...(approval.assignmentRevision !== undefined ? { assignmentRevision: approval.assignmentRevision } : {}),
    ...(approval.supersedesId ? { supersedesId: approval.supersedesId } : {}),
  });
}

function hasNoBindingFields(item: Partial<StoredApproval>): boolean {
  return item.tenantId === undefined
    && item.subject === undefined
    && item.projectKeys === undefined
    && item.projectIds === undefined
    && item.policyRevision === undefined
    && item.policyDigest === undefined
    && item.approvalDigest === undefined;
}

function hasCompleteBindingFields(item: Partial<StoredApproval>): boolean {
  return typeof item.tenantId === 'string' && item.tenantId.trim().length > 0
    && typeof item.subject === 'string' && SUBJECT_RE.test(item.subject)
    && canonicalizeProjectPairs(item.projectKeys, item.projectIds) !== null
    && Number.isSafeInteger(item.policyRevision) && (item.policyRevision as number) >= 1
    && typeof item.policyDigest === 'string' && HEX64.test(item.policyDigest)
    && typeof item.approvalDigest === 'string' && HEX64.test(item.approvalDigest);
}

function isAssignmentIntegrityValid(assignment: ServerRoleAssignment, tenantId: string, accountId: string): boolean {
  if (!assignment || assignment.schemaVersion !== SERVER_MULTIROLE_VERSION || assignment.tenantId !== tenantId || assignment.accountId !== accountId) return false;
  if (!Number.isSafeInteger(assignment.revision) || assignment.revision < 1 || typeof assignment.active !== 'boolean') return false;
  if (!Array.isArray(assignment.roles) || assignment.roles.length < 1 || assignment.roles.length > SERVER_MULTIROLE_LIMITS.maxRoles) return false;
  if (assignment.roles.some((r) => typeof r !== 'string' || !ALLOWED_ROLES.has(r)) || new Set(assignment.roles).size !== assignment.roles.length) return false;
  if (typeof assignment.grantedBy !== 'string' || !ACCOUNT_ID.test(assignment.grantedBy) || assignment.grantedBy === accountId) return false;
  if (!isIso(assignment.grantedAt) || !isIso(assignment.expiresAt)) return false;
  if (assignment.revokedAt !== undefined && !isIso(assignment.revokedAt)) return false;
  if (assignment.revokedBy !== undefined && (typeof assignment.revokedBy !== 'string' || !ACCOUNT_ID.test(assignment.revokedBy))) return false;
  if (assignment.reason !== undefined && (typeof assignment.reason !== 'string' || assignment.reason.length > 200)) return false;
  if (typeof assignment.assignmentDigest !== 'string' || !HEX64.test(assignment.assignmentDigest)) return false;
  const { assignmentDigest, ...body } = assignment;
  return canonicalDigest(body) === assignmentDigest;
}

function matchesAssignmentRevision(approval: StoredApproval, assignment: ServerRoleAssignment): boolean {
  // A legacy approval is safe only for the original, never-renewed assignment.
  return Date.parse(approval.at) >= Date.parse(assignment.grantedAt)
    && (approval.assignmentRevision === undefined ? assignment.revision === 1 : approval.assignmentRevision === assignment.revision);
}

function isPolicyIntegrityValid(policy: ServerRolePolicy, tenantId: string): boolean {
  if (!policy || policy.tenantId !== tenantId || policy.allowMultiRolePerActor !== false) return false;
  if (policy.schemaVersion === SERVER_MULTIROLE_VERSION ? policy.active !== undefined :
    policy.schemaVersion !== POLICY_LIFECYCLE_VERSION || typeof policy.active !== 'boolean') return false;
  if (!Number.isSafeInteger(policy.revision) || policy.revision < 1 || !HEX64.test(policy.policyDigest ?? '')) return false;
  if (!Array.isArray(policy.requiredRoles) || policy.requiredRoles.length < 1 || policy.requiredRoles.some((r) => !ALLOWED_ROLES.has(r))) return false;
  if (!Number.isSafeInteger(policy.minDistinctApprovers) || policy.minDistinctApprovers < 1 || policy.minDistinctApprovers > 10) return false;
  if (!Number.isSafeInteger(policy.maxApprovalTtlMs) || policy.maxApprovalTtlMs < 60_000 || policy.maxApprovalTtlMs > SERVER_MULTIROLE_LIMITS.maxTtlMs) return false;
  if (!Array.isArray(policy.conflictGroups) || policy.conflictGroups.length > SERVER_MULTIROLE_LIMITS.maxConflictPairs) return false;
  if (policy.conflictGroups.some((pair) => !Array.isArray(pair) || pair.length !== 2 || !ALLOWED_ROLES.has(pair[0]) || !ALLOWED_ROLES.has(pair[1]))) return false;
  const { policyDigest, ...body } = policy;
  return canonicalDigest(body) === policyDigest;
}

function normalizePolicyRules(input: PolicyRulesInput): PolicyRules {
  const requiredRoles = normalizeRoles(input?.requiredRoles);
  const minDistinctApprovers = input?.minDistinctApprovers;
  if (!Number.isSafeInteger(minDistinctApprovers) || minDistinctApprovers < 1 || minDistinctApprovers > 10) {
    throw new GovernanceError('INVALID_POLICY', 'minDistinctApprovers must be an integer in [1, 10].');
  }
  const maxApprovalTtlMs = input.maxApprovalTtlMs ?? SERVER_MULTIROLE_LIMITS.defaultTtlMs;
  if (!Number.isSafeInteger(maxApprovalTtlMs) || maxApprovalTtlMs < 60_000 || maxApprovalTtlMs > SERVER_MULTIROLE_LIMITS.maxTtlMs) {
    throw new GovernanceError('INVALID_POLICY', 'Approval lifetime must be between 60 seconds and 168 hours.');
  }
  const raw = input.conflictGroups ?? [];
  if (!Array.isArray(raw) || raw.length > SERVER_MULTIROLE_LIMITS.maxConflictPairs) throw new GovernanceError('INVALID_POLICY', 'Too many conflict groups.');
  const conflictGroups: PolicyRules['conflictGroups'] = [];
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2 || !ALLOWED_ROLES.has(pair[0]) || !ALLOWED_ROLES.has(pair[1])) {
      throw new GovernanceError('INVALID_POLICY', 'Invalid conflict group entry.');
    }
    conflictGroups.push([pair[0], pair[1]]);
  }
  return { requiredRoles, minDistinctApprovers, maxApprovalTtlMs, conflictGroups };
}

function currentRules({ requiredRoles, minDistinctApprovers, maxApprovalTtlMs, conflictGroups }: ServerRolePolicy): PolicyRules {
  return { requiredRoles, minDistinctApprovers, maxApprovalTtlMs, conflictGroups };
}

function preservesRequirements(current: ServerRolePolicy, next: PolicyRules): boolean {
  return current.requiredRoles.every(role => next.requiredRoles.includes(role))
    && next.minDistinctApprovers >= current.minDistinctApprovers && next.maxApprovalTtlMs <= current.maxApprovalTtlMs
    && current.conflictGroups.every(([a, b]) => next.conflictGroups.some(([x, y]) => (x === a && y === b) || (x === b && y === a)));
}

function isPolicyTransitionValid(record: PolicyTransition, tenantId: string): boolean {
  const request = record?.request;
  if (!request || request.tenantId !== tenantId || !['disable', 'reactivate', 'replace'].includes(request.action)
    || !Number.isSafeInteger(record.revision) || record.revision < 1 || !['pending', 'applied', 'cancelled'].includes(record.status)
    || !Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 1
    || typeof request.expectedPolicyDigest !== 'string' || !HEX64.test(request.expectedPolicyDigest)
    || typeof request.requestedBy !== 'string' || !ACCOUNT_ID.test(request.requestedBy) || !Number.isSafeInteger(request.requestedAt)
    || request.expiresAt !== request.requestedAt + TRANSITION_TTL_MS) return false;
  if (record.status === 'pending' && record.appliedBy !== null) return false;
  if (record.status === 'applied' && (typeof record.appliedBy !== 'string' || !ACCOUNT_ID.test(record.appliedBy) || record.appliedBy === request.requestedBy)) return false;
  if (record.status === 'cancelled' && (record.appliedBy !== null || typeof record.cancelledBy !== 'string' || !ACCOUNT_ID.test(record.cancelledBy))) return false;
  if (record.cancelReason !== undefined && (typeof record.cancelReason !== 'string' || record.cancelReason.length > 200)) return false;
  try {
    return canonicalDigest(normalizePolicyRules(request.rules)) === canonicalDigest(request.rules)
      && record.confirmationDigest === canonicalDigest(request);
  } catch { return false; }
}

function isRoleAssignmentTransitionValid(record: RoleAssignmentTransition, tenantId: string, targetAccountId: string): boolean {
  const request = record?.request;
  if (!request || request.tenantId !== tenantId || request.targetAccountId !== targetAccountId
    || !Number.isSafeInteger(record.revision) || record.revision < 1 || !['pending', 'applied', 'cancelled'].includes(record.status)
    || (request.expectedRevision !== null && (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 1))
    || !ACCOUNT_ID.test(targetAccountId) || !ACCOUNT_ID.test(request.requestedBy) || request.requestedBy === targetAccountId
    || !Number.isSafeInteger(request.ttlMs) || request.ttlMs < 60_000 || request.ttlMs > SERVER_MULTIROLE_LIMITS.maxTtlMs
    || !Number.isSafeInteger(request.requestedAt) || request.expiresAt !== request.requestedAt + TRANSITION_TTL_MS) return false;
  if (record.status === 'pending' && record.appliedBy !== null) return false;
  if (record.status === 'applied' && (typeof record.appliedBy !== 'string' || !ACCOUNT_ID.test(record.appliedBy) || record.appliedBy === request.requestedBy || record.appliedBy === targetAccountId)) return false;
  if (record.status === 'cancelled' && (record.appliedBy !== null || typeof record.cancelledBy !== 'string' || !ACCOUNT_ID.test(record.cancelledBy))) return false;
  if (record.cancelReason !== undefined && (typeof record.cancelReason !== 'string' || record.cancelReason.length > 200)) return false;
  try {
    return canonicalDigest(normalizeRoles(request.roles)) === canonicalDigest(request.roles)
      && record.confirmationDigest === canonicalDigest(request);
  } catch { return false; }
}

function assertPolicyBinding(current: ServerRolePolicy | null, actor: GovernanceActor, revision: number, digest: string): ServerRolePolicy {
  if (current && !isPolicyIntegrityValid(current, actor.tenantId)) throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
  if (!current || current.revision !== revision || current.policyDigest !== digest) {
    throw new GovernanceError('CONCURRENT_MODIFICATION', 'The policy changed. Review the current revision before continuing.');
  }
  return current;
}

function assertActor(actor: GovernanceActor): void {
  if (!actor || typeof actor.tenantId !== 'string' || !actor.tenantId.trim() || typeof actor.accountId !== 'string' || !ACCOUNT_ID.test(actor.accountId.trim())) {
    throw new GovernanceError('IDENTITY_REQUIRED', 'Server-verified tenantId and accountId are required.');
  }
}

function assertFacts(facts: ServerSubjectFacts, expectedTenantId: string): { projectKeys: string[]; projectIds: string[] } {
  const paired = facts ? canonicalizeProjectPairs(facts.projectKeys, facts.projectIds) : null;
  if (!facts || typeof facts.subject !== 'string' || !SUBJECT_RE.test(facts.subject) || typeof facts.bindingDigest !== 'string' || !HEX64.test(facts.bindingDigest)
    || typeof facts.proposedBy !== 'string' || !ACCOUNT_ID.test(facts.proposedBy)
    || typeof facts.tenantId !== 'string' || !facts.tenantId.trim()
    || !paired
    || (facts.subjectExpiresAt !== undefined && !isIso(facts.subjectExpiresAt))) {
    throw new GovernanceError('INVALID_SUBJECT', 'Approval subject facts must come from a server record.');
  }
  if (facts.tenantId !== expectedTenantId) {
    throw new GovernanceError('TENANT_MISMATCH', 'Approval subject belongs to a different tenant.');
  }
  return paired;
}

function assertIdempotencyKey(key: unknown): string {
  if (typeof key !== 'string' || !ID_KEY.test(key.trim())) {
    throw new GovernanceError('IDEMPOTENCY_KEY_REQUIRED', 'A valid idempotencyKey (8-128 safe chars) is required.');
  }
  return key.trim();
}

function normalizeRoles(roles: unknown): ServerApprovalRole[] {
  if (!Array.isArray(roles) || roles.length === 0 || roles.length > SERVER_MULTIROLE_LIMITS.maxRoles) {
    throw new GovernanceError('INVALID_POLICY', 'Roles must be a non-empty list of valid approval roles.');
  }
  const unique = new Set<ServerApprovalRole>();
  for (const r of roles) {
    if (typeof r !== 'string' || !ALLOWED_ROLES.has(r)) {
      throw new GovernanceError('INVALID_ROLE', `Unsupported governance role "${String(r)}".`);
    }
    unique.add(r as ServerApprovalRole);
  }
  return [...unique].sort();
}

function auditFields(
  decisionId: string,
  eventType: string,
  actorAccountId: string,
  occurredAt: string,
  digest: string,
  outcome: string,
): Omit<AuditEvent, 'sequence' | 'tenantId' | 'previousHash' | 'eventHash'> {
  return {
    decisionId,
    operationId: null,
    actorAccountId,
    eventType,
    occurredAt,
    policyVersion: SERVER_MULTIROLE_VERSION,
    algorithmVersion: SERVER_MULTIROLE_VERSION,
    inputHash: digest,
    planHash: digest,
    before: null,
    after: null,
    outcome,
  };
}

export class ServerMultiRoleGovernanceService {
  constructor(
    private readonly repository: MultiRoleRepository,
    private readonly authority: TenantAuthorityChecker,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async requireTenantAdmin(actor: GovernanceActor): Promise<void> {
    assertActor(actor);
    const allowed = await this.authority.hasGlobalAdminPermission(actor);
    if (!allowed) {
      throw new GovernanceError(
        'TENANT_ADMIN_REQUIRED',
        'Tenant-wide policy and role changes require verified global Jira ADMINISTER permission. Project-level administration is insufficient.',
      );
    }
  }

  async getPolicy(actor: GovernanceActor): Promise<ServerRolePolicy | null> {
    assertActor(actor);
    return this.repository.transact(actor.tenantId, async (tx) => {
      const policy = await tx.getRolePolicy();
      if (policy && !isPolicyIntegrityValid(policy, actor.tenantId)) {
        throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
      }
      return policy;
    });
  }

  async setPolicy(
    actor: GovernanceActor,
    input: PolicyRulesInput & {
      expectedRevision: number | null;
      idempotencyKey: string;
    },
  ): Promise<ServerRolePolicy> {
    await this.requirePolicyLifecycle(actor);
    const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
    const rules = normalizePolicyRules(input);

    return this.repository.transact(actor.tenantId, async (tx) => {
      const claimed = await tx.claimIdempotencyKey(`role-policy:${idempotencyKey}`);
      if (!claimed) throw new GovernanceError('REPLAY_DETECTED', 'This idempotencyKey has already been used.');
      const current = await tx.getRolePolicy();
      const currentRev = current ? current.revision : null;
      if (currentRev !== input.expectedRevision) {
        throw new GovernanceError('CONCURRENT_MODIFICATION', 'Role policy changed concurrently; reload before updating.');
      }
      if (current && !isPolicyIntegrityValid(current, actor.tenantId)) throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
      if (current?.active === false) throw new GovernanceError('POLICY_DISABLED', 'A disabled policy can only be reactivated through administrator confirmation.');
      if (current && !preservesRequirements(current, rules)) {
        throw new GovernanceError('POLICY_TRANSITION_REQUIRES_CONFIRMATION', 'Reducing active approval requirements needs a separately confirmed replacement.');
      }
      const nowIso = new Date(this.now()).toISOString();
      const body = {
        schemaVersion: current?.schemaVersion ?? SERVER_MULTIROLE_VERSION,
        ...(current?.active === true ? { active: true } : {}),
        tenantId: actor.tenantId,
        revision: (current?.revision ?? 0) + 1,
        ...rules,
        allowMultiRolePerActor: false as const,
        updatedBy: actor.accountId,
        updatedAt: nowIso,
      };
      const policy: ServerRolePolicy = { ...body, policyDigest: canonicalDigest(body) };
      await tx.putRolePolicy(policy, input.expectedRevision);
      await appendAuditEvent(tx, auditFields(`multirole-policy:${policy.revision}`, 'ROLE_POLICY_UPDATED', actor.accountId, nowIso, policy.policyDigest, `rev:${policy.revision}`));
      return policy;
    });
  }

  private async requirePolicyLifecycle(actor: GovernanceActor): Promise<void> {
    if (this.authority.canManagePolicyLifecycle?.() !== true) {
      throw new GovernanceError('POLICY_LIFECYCLE_DISABLED_IN_ENVIRONMENT', 'Policy lifecycle transitions are available only in Development.');
    }
    await this.requireTenantAdmin(actor);
  }

  async getPolicyTransition(actor: GovernanceActor): Promise<PolicyTransition | null> {
    await this.requireTenantAdmin(actor);
    return this.repository.transact(actor.tenantId, tx => {
      if (!tx.getPolicyTransition) throw new GovernanceError('CAPABILITY_DISABLED', 'Policy transition storage is unavailable.');
      return tx.getPolicyTransition();
    });
  }

  async cancelPolicyTransition(actor: GovernanceActor, input: {
    confirmationDigest: string; expectedTransitionRevision: number; reason?: string; idempotencyKey: string;
  }): Promise<PolicyTransition> {
    await this.requireTenantAdmin(actor);
    if (typeof input?.confirmationDigest !== 'string' || !HEX64.test(input.confirmationDigest) || !Number.isSafeInteger(input.expectedTransitionRevision)) {
      throw new GovernanceError('INVALID_POLICY_CONFIRMATION', 'Provide the exact pending policy request digest and revision.');
    }
    const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
    return this.repository.transact(actor.tenantId, async tx => {
      if (!tx.getPolicyTransition || !tx.putPolicyTransition) throw new GovernanceError('CAPABILITY_DISABLED', 'Conditional policy transition storage is unavailable.');
      await tx.getLedger();
      if (!await tx.claimIdempotencyKey(`role-transition-cancel:${idempotencyKey}`)) throw new GovernanceError('REPLAY_DETECTED', 'This cancellation request was already used.');
      const record = await tx.getPolicyTransition();
      if (!record || record.status !== 'pending' || record.revision !== input.expectedTransitionRevision || record.confirmationDigest !== input.confirmationDigest) {
        throw new GovernanceError('INVALID_POLICY_CONFIRMATION', 'No matching pending policy transition exists.');
      }
      const nowIso = new Date(this.now()).toISOString();
      const cancelled: PolicyTransition = {
        ...record, revision: record.revision + 1, status: 'cancelled', appliedBy: null, cancelledBy: actor.accountId,
        ...(input.reason ? { cancelReason: String(input.reason).slice(0, 200) } : {}),
      };
      await tx.putPolicyTransition(cancelled, record.revision);
      await appendAuditEvent(tx, auditFields(`multirole-policy-transition:${cancelled.revision}`, 'ROLE_POLICY_TRANSITION_CANCELLED',
        actor.accountId, nowIso, cancelled.confirmationDigest, JSON.stringify({ cancelledBy: actor.accountId, requestedBy: record.request.requestedBy })));
      return cancelled;
    });
  }

  async getRoleAssignmentTransition(actor: GovernanceActor, targetAccountId: string): Promise<RoleAssignmentTransition | null> {
    await this.requireTenantAdmin(actor);
    const target = typeof targetAccountId === 'string' ? targetAccountId.trim() : '';
    if (!ACCOUNT_ID.test(target)) throw new GovernanceError('INVALID_ACCOUNT_ID', 'targetAccountId is invalid.');
    return this.repository.transact(actor.tenantId, tx => {
      if (!tx.getRoleAssignmentTransition) throw new GovernanceError('CAPABILITY_DISABLED', 'Role transition storage is unavailable.');
      return tx.getRoleAssignmentTransition(target);
    });
  }

  async proposeRoleAssignment(actor: GovernanceActor, input: {
    targetAccountId: string; roles: ServerApprovalRole[]; ttlMs?: number; expectedRevision: number | null; idempotencyKey: string;
  }): Promise<RoleAssignmentTransition> {
    await this.requirePolicyLifecycle(actor);
    const idempotencyKey = assertIdempotencyKey(input?.idempotencyKey);
    const targetAccountId = typeof input?.targetAccountId === 'string' ? input.targetAccountId.trim() : '';
    if (!ACCOUNT_ID.test(targetAccountId)) throw new GovernanceError('INVALID_ACCOUNT_ID', 'targetAccountId is invalid.');
    if (targetAccountId === actor.accountId) throw new GovernanceError('SELF_ROLE_GRANT_CONFLICT', 'Administrators cannot grant approval roles to themselves.');
    const roles = normalizeRoles(input?.roles);
    const ttlMs = input?.ttlMs ?? SERVER_MULTIROLE_LIMITS.defaultTtlMs;
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > SERVER_MULTIROLE_LIMITS.maxTtlMs) {
      throw new GovernanceError('INVALID_POLICY', `Role assignment TTL must be in [60000, ${SERVER_MULTIROLE_LIMITS.maxTtlMs}].`);
    }
    return this.repository.transact(actor.tenantId, async tx => {
      if (!tx.getRoleAssignmentTransition || !tx.putRoleAssignmentTransition) throw new GovernanceError('CAPABILITY_DISABLED', 'Role transition storage is unavailable.');
      await tx.getLedger();
      if (!await tx.claimIdempotencyKey(`role-assign-propose:${idempotencyKey}`)) throw new GovernanceError('REPLAY_DETECTED', 'This role-grant request was already used.');
      const policy = await tx.getRolePolicy();
      if (policy && !isPolicyIntegrityValid(policy, actor.tenantId)) throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
      if (policy?.active === false) throw new GovernanceError('POLICY_DISABLED', 'Reactivate the policy before granting reviewer roles.');
      const current = await tx.getRoleAssignment(targetAccountId);
      const currentRev = current ? current.revision : null;
      if (currentRev !== input.expectedRevision) throw new GovernanceError('CONCURRENT_MODIFICATION', 'Role assignment changed concurrently; reload before updating.');
      const previous = await tx.getRoleAssignmentTransition(targetAccountId);
      const now = this.now();
      if (previous?.status === 'pending' && previous.request.expiresAt > now && previous.request.requestedBy !== actor.accountId) {
        throw new GovernanceError('ROLE_TRANSITION_PENDING', 'A different administrator already has a pending role grant for this account.');
      }
      const request: RoleAssignmentTransitionRequest = {
        tenantId: actor.tenantId, targetAccountId, roles, ttlMs, expectedRevision: currentRev,
        requestedBy: actor.accountId, requestedAt: now, expiresAt: now + TRANSITION_TTL_MS,
      };
      const record: RoleAssignmentTransition = {
        revision: (previous?.revision ?? 0) + 1, request, confirmationDigest: canonicalDigest(request), status: 'pending', appliedBy: null,
      };
      await tx.putRoleAssignmentTransition(record, previous?.revision ?? null);
      await appendAuditEvent(tx, auditFields(`multirole-grant-transition:${targetAccountId}:${record.revision}`, 'ROLE_ASSIGNMENT_PROPOSED',
        actor.accountId, new Date(now).toISOString(), record.confirmationDigest, roles.join(',')));
      return record;
    });
  }

  async confirmRoleAssignment(actor: GovernanceActor, input: {
    targetAccountId: string; confirmationDigest: string; expectedTransitionRevision: number; confirm: true; idempotencyKey: string;
  }): Promise<ServerRoleAssignment> {
    await this.requirePolicyLifecycle(actor);
    if (input?.confirm !== true || typeof input.confirmationDigest !== 'string' || !HEX64.test(input.confirmationDigest)
      || !Number.isSafeInteger(input.expectedTransitionRevision)) {
      throw new GovernanceError('INVALID_ROLE_CONFIRMATION', 'Explicit confirmation of the exact pending role grant is required.');
    }
    const targetAccountId = typeof input?.targetAccountId === 'string' ? input.targetAccountId.trim() : '';
    if (!ACCOUNT_ID.test(targetAccountId)) throw new GovernanceError('INVALID_ACCOUNT_ID', 'targetAccountId is invalid.');
    if (targetAccountId === actor.accountId) throw new GovernanceError('SELF_ROLE_GRANT_CONFLICT', 'The role recipient cannot confirm their own role grant.');
    const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
    return this.repository.transact(actor.tenantId, async tx => {
      if (!tx.getRoleAssignmentTransition || !tx.putRoleAssignmentTransition || !tx.beforePolicyDeadline) throw new GovernanceError('CAPABILITY_DISABLED', 'Role transition storage is unavailable.');
      await tx.getLedger();
      if (!await tx.claimIdempotencyKey(`role-assign-confirm:${idempotencyKey}`)) throw new GovernanceError('REPLAY_DETECTED', 'This role-grant confirmation was already used.');
      const record = await tx.getRoleAssignmentTransition(targetAccountId);
      if (!record || record.status !== 'pending' || record.revision !== input.expectedTransitionRevision || record.confirmationDigest !== input.confirmationDigest) {
        throw new GovernanceError('INVALID_ROLE_CONFIRMATION', 'The role grant changed or has already been applied.');
      }
      const request = record.request;
      if (request.requestedBy === actor.accountId) throw new GovernanceError('INDEPENDENT_ADMIN_REQUIRED', 'A different global Jira administrator must confirm this role grant.');
      const policy = await tx.getRolePolicy();
      if (policy && !isPolicyIntegrityValid(policy, actor.tenantId)) throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
      if (policy?.active === false) throw new GovernanceError('POLICY_DISABLED', 'Reactivate the policy before granting reviewer roles.');
      const current = await tx.getRoleAssignment(targetAccountId);
      const currentRev = current ? current.revision : null;
      if (currentRev !== request.expectedRevision) throw new GovernanceError('CONCURRENT_MODIFICATION', 'Role assignment changed before confirmation.');
      if (this.now() >= request.expiresAt) throw new GovernanceError('ROLE_TRANSITION_EXPIRED', 'The role grant request has expired.');
      if (await this.authority.isOtherCurrentGlobalAdmin?.(actor, request.requestedBy) !== true) {
        throw new GovernanceError('INDEPENDENT_ADMIN_REQUIRED', 'The requesting administrator could not be verified as a current Jira administrator.');
      }
      const nowMs = this.now();
      if (nowMs >= request.expiresAt) throw new GovernanceError('ROLE_TRANSITION_EXPIRED', 'The role grant request has expired.');
      tx.beforePolicyDeadline(request.expiresAt, this.now);
      const nowIso = new Date(nowMs).toISOString();
      const body = {
        schemaVersion: SERVER_MULTIROLE_VERSION, tenantId: actor.tenantId, accountId: targetAccountId,
        revision: (current?.revision ?? 0) + 1, roles: request.roles, active: true,
        grantedBy: actor.accountId, grantedAt: nowIso, expiresAt: new Date(nowMs + request.ttlMs).toISOString(),
      };
      const assignment: ServerRoleAssignment = { ...body, assignmentDigest: canonicalDigest(body) };
      await tx.putRoleAssignment(assignment, currentRev);
      await tx.putRoleAssignmentTransition({ ...record, revision: record.revision + 1, status: 'applied', appliedBy: actor.accountId }, record.revision);
      await appendAuditEvent(tx, auditFields(`multirole-grant:${targetAccountId}:${assignment.revision}`, 'ROLE_ASSIGNED',
        actor.accountId, nowIso, assignment.assignmentDigest, JSON.stringify({ roles: request.roles, requestedBy: request.requestedBy, confirmationDigest: record.confirmationDigest })));
      return assignment;
    });
  }

  async cancelRoleAssignmentTransition(actor: GovernanceActor, input: {
    targetAccountId: string; confirmationDigest: string; expectedTransitionRevision: number; reason?: string; idempotencyKey: string;
  }): Promise<RoleAssignmentTransition> {
    await this.requireTenantAdmin(actor);
    const targetAccountId = typeof input?.targetAccountId === 'string' ? input.targetAccountId.trim() : '';
    if (!ACCOUNT_ID.test(targetAccountId)) throw new GovernanceError('INVALID_ACCOUNT_ID', 'targetAccountId is invalid.');
    if (typeof input?.confirmationDigest !== 'string' || !HEX64.test(input.confirmationDigest) || !Number.isSafeInteger(input.expectedTransitionRevision)) {
      throw new GovernanceError('INVALID_ROLE_CONFIRMATION', 'Provide the exact pending role-grant digest and revision.');
    }
    const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
    return this.repository.transact(actor.tenantId, async tx => {
      if (!tx.getRoleAssignmentTransition || !tx.putRoleAssignmentTransition) throw new GovernanceError('CAPABILITY_DISABLED', 'Role transition storage is unavailable.');
      await tx.getLedger();
      if (!await tx.claimIdempotencyKey(`role-assign-cancel:${idempotencyKey}`)) throw new GovernanceError('REPLAY_DETECTED', 'This cancellation request was already used.');
      const record = await tx.getRoleAssignmentTransition(targetAccountId);
      if (!record || record.status !== 'pending' || record.revision !== input.expectedTransitionRevision || record.confirmationDigest !== input.confirmationDigest) {
        throw new GovernanceError('INVALID_ROLE_CONFIRMATION', 'No matching pending role grant exists.');
      }
      const cancelled: RoleAssignmentTransition = {
        ...record, revision: record.revision + 1, status: 'cancelled', appliedBy: null, cancelledBy: actor.accountId,
        ...(input.reason ? { cancelReason: String(input.reason).slice(0, 200) } : {}),
      };
      await tx.putRoleAssignmentTransition(cancelled, record.revision);
      await appendAuditEvent(tx, auditFields(`multirole-grant-transition:${targetAccountId}:${cancelled.revision}`, 'ROLE_ASSIGNMENT_TRANSITION_CANCELLED',
        actor.accountId, new Date(this.now()).toISOString(), cancelled.confirmationDigest, JSON.stringify({ cancelledBy: actor.accountId, requestedBy: record.request.requestedBy })));
      return cancelled;
    });
  }

  async proposePolicyTransition(actor: GovernanceActor, input: {
    action: PolicyAction; expectedRevision: number; expectedPolicyDigest: string; rules?: PolicyRulesInput; idempotencyKey: string;
  }): Promise<PolicyTransition> {
    await this.requirePolicyLifecycle(actor);
    const idempotencyKey = assertIdempotencyKey(input?.idempotencyKey);
    if (!['disable', 'reactivate', 'replace'].includes(input.action) || (input.action !== 'replace' && input.rules !== undefined)) {
      throw new GovernanceError('INVALID_POLICY_TRANSITION', 'Choose a transition with an applicable policy configuration.');
    }
    return this.repository.transact(actor.tenantId, async tx => {
      if (!tx.getPolicyTransition || !tx.putPolicyTransition || !tx.expectPolicy) throw new GovernanceError('CAPABILITY_DISABLED', 'Conditional policy transition storage is unavailable.');
      await tx.getLedger();
      const current = assertPolicyBinding(await tx.getRolePolicy(), actor, input.expectedRevision, input.expectedPolicyDigest);
      if ((current.active === false) !== (input.action === 'reactivate')) {
        throw new GovernanceError('INVALID_POLICY_TRANSITION', 'The requested transition does not apply to the current policy status.');
      }
      if (!await tx.claimIdempotencyKey(`role-transition-propose:${idempotencyKey}`)) throw new GovernanceError('REPLAY_DETECTED', 'This policy request was already used.');
      const previous = await tx.getPolicyTransition();
      const now = this.now();
      if (previous?.status === 'pending' && previous.request.expiresAt > now
        && previous.request.expectedPolicyDigest === current.policyDigest && previous.request.requestedBy !== actor.accountId) {
        throw new GovernanceError('POLICY_TRANSITION_PENDING', 'A different administrator already has a current policy request.');
      }
      const request: PolicyTransitionRequest = {
        tenantId: actor.tenantId, action: input.action, expectedRevision: current.revision, expectedPolicyDigest: current.policyDigest,
        rules: input.action === 'replace' ? normalizePolicyRules(input.rules!) : currentRules(current),
        requestedBy: actor.accountId, requestedAt: now, expiresAt: now + TRANSITION_TTL_MS,
      };
      const record: PolicyTransition = {
        revision: (previous?.revision ?? 0) + 1, request, confirmationDigest: canonicalDigest(request), status: 'pending', appliedBy: null,
      };
      tx.expectPolicy(current);
      await tx.putPolicyTransition(record, previous?.revision ?? null);
      await appendAuditEvent(tx, auditFields(`multirole-policy-transition:${record.revision}`, 'ROLE_POLICY_TRANSITION_PROPOSED',
        actor.accountId, new Date(now).toISOString(), record.confirmationDigest, JSON.stringify(request)));
      return record;
    });
  }

  async confirmPolicyTransition(actor: GovernanceActor, input: {
    confirmationDigest: string; expectedTransitionRevision: number; confirm: true; idempotencyKey: string;
  }): Promise<ServerRolePolicy> {
    await this.requirePolicyLifecycle(actor);
    if (input?.confirm !== true || typeof input.confirmationDigest !== 'string' || !HEX64.test(input.confirmationDigest)
      || !Number.isSafeInteger(input.expectedTransitionRevision)) throw new GovernanceError('INVALID_POLICY_CONFIRMATION', 'Explicit confirmation of the exact saved policy request is required.');
    const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
    return this.repository.transact(actor.tenantId, async tx => {
      if (!tx.getPolicyTransition || !tx.putPolicyTransition || !tx.beforePolicyDeadline) throw new GovernanceError('CAPABILITY_DISABLED', 'Conditional policy transition storage is unavailable.');
      // Take the role fence before reading the proposal, policy and permissions.
      await tx.getLedger();
      if (!await tx.claimIdempotencyKey(`role-transition-confirm:${idempotencyKey}`)) throw new GovernanceError('REPLAY_DETECTED', 'This policy confirmation was already used.');
      const record = await tx.getPolicyTransition();
      if (!record || record.status !== 'pending' || record.revision !== input.expectedTransitionRevision
        || record.confirmationDigest !== input.confirmationDigest) throw new GovernanceError('INVALID_POLICY_CONFIRMATION', 'The policy request changed or has already been applied.');
      const { request } = record;
      if (request.requestedBy === actor.accountId) throw new GovernanceError('INDEPENDENT_ADMIN_REQUIRED', 'A different global Jira administrator must confirm this request.');
      const current = assertPolicyBinding(await tx.getRolePolicy(), actor, request.expectedRevision, request.expectedPolicyDigest);
      if ((current.active === false) !== (request.action === 'reactivate')
        || (request.action !== 'replace' && canonicalDigest(request.rules) !== canonicalDigest(currentRules(current)))) {
        throw new GovernanceError('INVALID_POLICY_TRANSITION', 'The policy request no longer matches the current policy status and rules.');
      }
      if (this.now() >= request.expiresAt) throw new GovernanceError('POLICY_TRANSITION_EXPIRED', 'The policy request has expired.');
      if (await this.authority.isOtherCurrentGlobalAdmin?.(actor, request.requestedBy) !== true) {
        throw new GovernanceError('INDEPENDENT_ADMIN_REQUIRED', 'The requesting administrator could not be verified as a current Jira administrator.');
      }
      const now = this.now();
      if (now >= request.expiresAt) throw new GovernanceError('POLICY_TRANSITION_EXPIRED', 'The policy request has expired.');
      tx.beforePolicyDeadline(request.expiresAt, this.now);
      const updatedAt = new Date(now).toISOString();
      const body = {
        schemaVersion: POLICY_LIFECYCLE_VERSION, tenantId: actor.tenantId, revision: current.revision + 1,
        active: request.action !== 'disable', ...request.rules, allowMultiRolePerActor: false as const, updatedBy: actor.accountId, updatedAt,
      };
      const next = { ...body, policyDigest: canonicalDigest(body) };
      await tx.putRolePolicy(next, current.revision);
      await tx.putPolicyTransition({ ...record, revision: record.revision + 1, status: 'applied', appliedBy: actor.accountId }, record.revision);
      const event = request.action === 'disable' ? 'ROLE_POLICY_DISABLED' : request.action === 'reactivate' ? 'ROLE_POLICY_REACTIVATED' : 'ROLE_POLICY_REPLACED';
      await appendAuditEvent(tx, {
        ...auditFields(`multirole-policy:${next.revision}`, event, actor.accountId, updatedAt, next.policyDigest, JSON.stringify({ requestedBy: request.requestedBy, confirmationDigest: record.confirmationDigest })),
        inputHash: current.policyDigest,
      });
      return next;
    });
  }

  async assignRole(
    actor: GovernanceActor,
    input: {
      targetAccountId: string;
      roles: ServerApprovalRole[];
      ttlMs?: number;
      expectedRevision: number | null;
      idempotencyKey: string;
    },
  ): Promise<ServerRoleAssignment> {
    await this.requirePolicyLifecycle(actor);
    if (this.authority.requireTwoAdminRoleGrants) {
      throw new GovernanceError('ROLE_GRANT_CONFIRMATION_REQUIRED', 'Role grants require two-administrator confirmation (proposeRoleAssignment / confirmRoleAssignment).');
    }
    const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
    const targetAccountId = typeof input.targetAccountId === 'string' ? input.targetAccountId.trim() : '';
    if (!ACCOUNT_ID.test(targetAccountId)) {
      throw new GovernanceError('INVALID_ACCOUNT_ID', 'targetAccountId is invalid.');
    }
    // Hard privilege-escalation guard: even a tenant admin cannot self-grant approval roles.
    if (targetAccountId === actor.accountId) {
      throw new GovernanceError('SELF_ROLE_GRANT_CONFLICT', 'Administrators cannot grant approval roles to themselves.');
    }
    const roles = normalizeRoles(input.roles);
    const ttlMs = input.ttlMs ?? SERVER_MULTIROLE_LIMITS.defaultTtlMs;
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > SERVER_MULTIROLE_LIMITS.maxTtlMs) {
      throw new GovernanceError('INVALID_POLICY', `Role assignment TTL must be in [60000, ${SERVER_MULTIROLE_LIMITS.maxTtlMs}].`);
    }

    return this.repository.transact(actor.tenantId, async (tx) => {
      await tx.getLedger();
      const claimed = await tx.claimIdempotencyKey(`role-assign:${idempotencyKey}`);
      if (!claimed) throw new GovernanceError('REPLAY_DETECTED', 'This idempotencyKey has already been used.');
      const policy = await tx.getRolePolicy();
      if (policy && !isPolicyIntegrityValid(policy, actor.tenantId)) throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
      if (policy?.active === false) throw new GovernanceError('POLICY_DISABLED', 'Reactivate the policy before granting reviewer roles.');
      const current = await tx.getRoleAssignment(targetAccountId);
      if (current && !isAssignmentIntegrityValid(current, actor.tenantId, targetAccountId)) throw new GovernanceError('ASSIGNMENT_CORRUPTED', 'Stored role assignment integrity check failed.');
      const currentRev = current ? current.revision : null;
      if (currentRev !== input.expectedRevision) {
        throw new GovernanceError('CONCURRENT_MODIFICATION', 'Role assignment changed concurrently; reload before updating.');
      }
      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();
      const body = {
        schemaVersion: SERVER_MULTIROLE_VERSION,
        tenantId: actor.tenantId,
        accountId: targetAccountId,
        revision: (current?.revision ?? 0) + 1,
        roles,
        active: true,
        grantedBy: actor.accountId,
        grantedAt: nowIso,
        expiresAt: new Date(nowMs + ttlMs).toISOString(),
      };
      const record: ServerRoleAssignment = { ...body, assignmentDigest: canonicalDigest(body) };
      await tx.putRoleAssignment(record, input.expectedRevision);
      await appendAuditEvent(tx, auditFields(`multirole-grant:${targetAccountId}:${record.revision}`, 'ROLE_ASSIGNED', actor.accountId, nowIso, record.assignmentDigest, roles.join(',')));
      return record;
    });
  }

  async revokeRole(
    actor: GovernanceActor,
    input: {
      targetAccountId: string;
      reason?: string;
      expectedRevision: number;
      idempotencyKey: string;
    },
  ): Promise<ServerRoleAssignment> {
    await this.requireTenantAdmin(actor);
    const idempotencyKey = assertIdempotencyKey(input.idempotencyKey);
    const targetAccountId = typeof input.targetAccountId === 'string' ? input.targetAccountId.trim() : '';
    if (!ACCOUNT_ID.test(targetAccountId)) {
      throw new GovernanceError('INVALID_ACCOUNT_ID', 'targetAccountId is invalid.');
    }

    return this.repository.transact(actor.tenantId, async (tx) => {
      const claimed = await tx.claimIdempotencyKey(`role-revoke:${idempotencyKey}`);
      if (!claimed) throw new GovernanceError('REPLAY_DETECTED', 'This idempotencyKey has already been used.');
      const current = await tx.getRoleAssignment(targetAccountId);
      if (!current) throw new GovernanceError('NOT_FOUND', 'Role assignment does not exist.');
      if (!isAssignmentIntegrityValid(current, actor.tenantId, targetAccountId)) throw new GovernanceError('ASSIGNMENT_CORRUPTED', 'Stored role assignment integrity check failed.');
      if (current.revision !== input.expectedRevision) {
        throw new GovernanceError('CONCURRENT_MODIFICATION', 'Role assignment changed concurrently; reload before revoking.');
      }
      const nowIso = new Date(this.now()).toISOString();
      const body = {
        schemaVersion: SERVER_MULTIROLE_VERSION,
        tenantId: actor.tenantId,
        accountId: targetAccountId,
        revision: current.revision + 1,
        roles: current.roles,
        active: false,
        grantedBy: current.grantedBy,
        grantedAt: current.grantedAt,
        expiresAt: current.expiresAt,
        revokedAt: nowIso,
        revokedBy: actor.accountId,
        ...(input.reason ? { reason: String(input.reason).slice(0, 200) } : {}),
      };
      const record: ServerRoleAssignment = { ...body, assignmentDigest: canonicalDigest(body) };
      await tx.putRoleAssignment(record, input.expectedRevision);
      await appendAuditEvent(tx, auditFields(`multirole-revoke:${targetAccountId}:${record.revision}`, 'ROLE_REVOKED', actor.accountId, nowIso, record.assignmentDigest, 'revoked'));
      return record;
    });
  }

  /**
   * Verifies the multi-role audit chain with the existing bounded ledger verifier (25-event pages,
   * 1,000-event and 10 s limits, head re-read). Detects edited, reordered, missing or extra events
   * and a moved head. Read-only.
   */
  async verifyAuditChain(actor: GovernanceActor) {
    await this.requireTenantAdmin(actor);
    const ledger = {
      transact: <T>(tenantId: string, work: (tx: MultiRoleTransaction) => Promise<T>) => this.repository.transact(tenantId, work),
      listAuditEvents: (tenantId: string, after: number, limit: number) => this.repository.listAuditEvents(tenantId, after, limit),
    } as unknown as GovernanceRepository;
    return { chain: 'multi-role' as const, ...(await verifyPagedLedger(ledger, actor.tenantId)) };
  }

  /**
   * Records the caller's OWN approval (or withdrawal) of a subject. The approver is the Forge
   * invocation identity; the subject digest, tenant, project scope and proposer come from the server record.
   */
  async recordApproval(
    actor: GovernanceActor,
    facts: ServerSubjectFacts,
    input: { role: ServerApprovalRole; decision: 'approved' | 'revoked'; idempotencyKey: string },
  ): Promise<StoredApproval> {
    assertActor(actor);
    const { projectKeys, projectIds } = assertFacts(facts, actor.tenantId);
    const idempotencyKey = assertIdempotencyKey(input?.idempotencyKey);
    const role = normalizeRoles([input?.role])[0];
    if (input.decision !== 'approved' && input.decision !== 'revoked') throw new GovernanceError('INVALID_DECISION', 'Decision must be approved or revoked.');
    if (actor.accountId === facts.proposedBy) throw new GovernanceError('SELF_APPROVAL_NOT_ALLOWED', 'Proposer cannot approve their own proposal.');
    return this.repository.transact(actor.tenantId, async (tx) => {
      // Read the head before reading role state. Its audit CAS includes every role dependency.
      await tx.getLedger();
      const policy = await tx.getRolePolicy();
      if (!policy) throw new GovernanceError('POLICY_NOT_CONFIGURED', 'No server-side multi-role policy is configured for this tenant.');
      if (!isPolicyIntegrityValid(policy, actor.tenantId)) throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
      if (input.decision === 'approved' && policy.active === false) throw new GovernanceError('POLICY_DISABLED', 'The disabled policy is withholding new sign-offs.');
      if (input.decision === 'approved' && !policy.requiredRoles.includes(role)) throw new GovernanceError('ROLE_NOT_REQUIRED', `The policy does not require role "${role}".`);
      const nowMs = this.now();
      const subjectExpMs = facts.subjectExpiresAt ? Date.parse(facts.subjectExpiresAt) : NaN;
      if (input.decision === 'approved' && Number.isFinite(subjectExpMs) && subjectExpMs <= nowMs) {
        throw new GovernanceError('DECISION_EXPIRED', 'This subject has expired and cannot receive new approvals.');
      }
      const assignment = await tx.getRoleAssignment(actor.accountId);
      if (assignment && !isAssignmentIntegrityValid(assignment, actor.tenantId, actor.accountId)) {
        throw new GovernanceError('ASSIGNMENT_CORRUPTED', 'Stored role assignment integrity check failed.');
      }
      if (input.decision === 'approved' && (!assignment || !assignment.active || Date.parse(assignment.expiresAt) <= nowMs || !assignment.roles.includes(role))) {
        throw new GovernanceError('ROLE_NOT_GRANTED', `You do not hold an active server-assigned "${role}" role.`);
      }
      if (!await tx.claimIdempotencyKey(`role-approval:${idempotencyKey}`)) throw new GovernanceError('REPLAY_DETECTED', 'This idempotencyKey has already been used.');
      const current = await tx.getApprovalSet(facts.subject);
      const approvals = current?.approvals ?? [];
      const previous = [...approvals].reverse().find((item) => item.accountId === actor.accountId && item.role === role);
      if (input.decision === 'revoked' && (!previous || previous.decision === 'revoked')) throw new GovernanceError('NOT_FOUND', 'You have no standing approval for this role to withdraw.');
      if (input.decision === 'approved' && previous && previous.decision === 'approved'
        && hasCompleteBindingFields(previous)
        && previous.tenantId === actor.tenantId
        && previous.subject === facts.subject
        && previous.bindingDigest === facts.bindingDigest
        && previous.policyRevision === policy.revision
        && previous.policyDigest === policy.policyDigest
        && assignment && matchesAssignmentRevision(previous, assignment)
        && sameProjectPairs(previous.projectKeys, previous.projectIds, { projectKeys, projectIds })
        && isIso(previous.at) && isIso(previous.expiresAt)
        && Date.parse(previous.expiresAt) > nowMs
        && Date.parse(previous.expiresAt) - Date.parse(previous.at) <= policy.maxApprovalTtlMs) {
        throw new GovernanceError('DUPLICATE_STANDING_APPROVAL', 'You already hold a standing approval for this role on the current decision and policy revision.');
      }
      // M4: Cap 'approved' writes at maxApprovals (64) AND maxApprovalSetBytes (64 KiB),
      // reserving 64 slots + 64 KiB exclusively so standing approvals can ALWAYS be withdrawn.
      if (input.decision === 'approved') {
        const approvedCount = approvals.filter((item) => item.decision === 'approved').length;
        const setBytes = Buffer.byteLength(JSON.stringify({ schemaVersion: SERVER_MULTIROLE_VERSION, tenantId: actor.tenantId, subject: facts.subject, revision: (current?.revision ?? 0) + 1, approvals }), 'utf8');
        if (approvals.length >= SERVER_MULTIROLE_LIMITS.maxApprovals || approvedCount >= SERVER_MULTIROLE_LIMITS.maxApprovals || setBytes >= SERVER_MULTIROLE_LIMITS.maxApprovalSetBytes) {
          throw new GovernanceError('APPROVAL_LIMIT_EXCEEDED', 'This subject has reached its approval record or byte limit (withdrawal capacity remains reserved).');
        }
      } else if (approvals.length >= SERVER_MULTIROLE_LIMITS.maxTotalApprovalEntries) {
        throw new GovernanceError('APPROVAL_LIMIT_EXCEEDED', 'This subject has reached its total approval and withdrawal record limit.');
      }
      const at = new Date(nowMs).toISOString();
      const maxExpMs = nowMs + policy.maxApprovalTtlMs;
      const expiresAt = new Date(Number.isFinite(subjectExpMs) ? Math.min(maxExpMs, subjectExpMs) : maxExpMs).toISOString();
      const body: Omit<StoredApproval, 'approvalDigest'> = {
        id: canonicalDigest({
          subject: facts.subject,
          tenantId: actor.tenantId,
          projectKeys,
          projectIds,
          bindingDigest: facts.bindingDigest,
          policyRevision: policy.revision,
          policyDigest: policy.policyDigest,
          accountId: actor.accountId,
          role,
          decision: input.decision,
          at,
          idempotencyKey,
        }).slice(0, 32),
        accountId: actor.accountId,
        recordedBy: actor.accountId,
        tenantId: actor.tenantId,
        subject: facts.subject,
        projectKeys,
        projectIds,
        policyRevision: policy.revision,
        policyDigest: policy.policyDigest,
        ...(input.decision === 'approved' && assignment ? { assignmentRevision: assignment.revision } : {}),
        role,
        decision: input.decision,
        at,
        expiresAt,
        bindingDigest: facts.bindingDigest,
        ...(previous ? { supersedesId: previous.id } : {}),
      };
      const approval: StoredApproval = { ...body, approvalDigest: computeApprovalDigest(body) };
      if (tx.expectSubject) await tx.expectSubject(this.authorizationSubject(facts));
      const next: ServerApprovalSet = { schemaVersion: SERVER_MULTIROLE_VERSION, tenantId: actor.tenantId, subject: facts.subject, revision: (current?.revision ?? 0) + 1, approvals: [...approvals, approval] };
      if (input.decision === 'approved' && Buffer.byteLength(JSON.stringify(next), 'utf8') > SERVER_MULTIROLE_LIMITS.maxApprovalSetBytes) {
        throw new GovernanceError('APPROVAL_LIMIT_EXCEEDED', 'This subject has reached its approval byte limit (withdrawal capacity remains reserved).');
      }
      await tx.putApprovalSet(next, current?.revision ?? null);
      await appendAuditEvent(tx, {
        ...auditFields(`multirole-approval:${facts.subject}`, input.decision === 'approved' ? 'ROLE_APPROVAL_RECORDED' : 'ROLE_APPROVAL_WITHDRAWN', actor.accountId, at, facts.bindingDigest, `${input.decision}:${role}:${approval.id.slice(0, 12)}`),
        policyVersion: `${SERVER_MULTIROLE_VERSION}:p${policy.revision}:${policy.policyDigest.slice(0, 12)}`,
      });
      return approval;
    });
  }

  /**
   * Authoritative server-side verification of the STORED approvals of a subject against the
   * persisted tenant policy, active role assignments, expiry, revocation and exact decision,
   * tenant, project and policy-version binding.
   */
  async verifyApprovals(actor: GovernanceActor, facts: ServerSubjectFacts): Promise<MultiRoleVerification> {
    assertActor(actor);
    const scope = assertFacts(facts, actor.tenantId);
    return this.repository.transact(actor.tenantId, async (tx) => this.evaluate(tx, actor, facts, scope));
  }

  /**
   * Gate for existing approval and execution paths. With no policy configured the tenant keeps the
   * existing behaviour; with a policy, anything short of AUTHORIZED is refused.
   *
   * Read-only verdict. A mutation must use prepareAuthorization and consume its fence at commit.
   */
  async requireAuthorized(
    actor: GovernanceActor,
    loadFacts: () => Promise<ServerSubjectFacts>,
    options?: { expectedBindingDigest?: string },
  ): Promise<{ enforced: boolean; result: MultiRoleVerification | null }> {
    assertActor(actor);
    // Facts are loaded only when a policy exists, so tenants without one keep the exact existing path.
    const outcome = await this.repository.transact(actor.tenantId, async (tx) => {
      if (!await tx.getRolePolicy()) return null;
      const facts = await loadFacts();
      const scope = assertFacts(facts, actor.tenantId);
      const result = await this.evaluate(tx, actor, facts, scope);
      return { facts, result };
    });
    if (!outcome) return { enforced: false, result: null };
    if (!outcome.result.serverAuthorizationVerified) {
      throw new GovernanceError('MULTIROLE_APPROVAL_REQUIRED', `The tenant's multi-role policy is not satisfied (${outcome.result.status}): ${outcome.result.violations.map((v) => v.code).join(', ') || 'no approvals'}.`);
    }
    if (options?.expectedBindingDigest !== undefined && options.expectedBindingDigest !== outcome.facts.bindingDigest) {
      throw new GovernanceError('CONFIRMATION_MISMATCH', 'The confirmation digest does not match the authorized subject digest.');
    }
    return { enforced: true, result: outcome.result };
  }

  private authorizationSubject(facts: ServerSubjectFacts): RoleAuthorization['subject'] {
    const delimiter = facts.subject.indexOf(':');
    const kind = facts.subject.slice(0, delimiter);
    if ((kind !== 'governance' && kind !== 'plan') || !Number.isSafeInteger(facts.revision) || facts.revision! < 1) {
      throw new GovernanceError('AUTHORIZATION_FENCE_INVALID', 'The authorized subject revision is unavailable.');
    }
    return { kind, id: facts.subject.slice(delimiter + 1), revision: facts.revision!, digest: facts.bindingDigest };
  }

  async prepareAuthorization(actor: GovernanceActor, loadFacts: () => Promise<ServerSubjectFacts>, confirmationDigest: string): Promise<RoleAuthorization> {
    assertActor(actor);
    return this.repository.transact(actor.tenantId, async (tx) => {
      const head = await tx.getLedger();
      const policy = await tx.getRolePolicy();
      if (policy && !isPolicyIntegrityValid(policy, actor.tenantId)) throw new GovernanceError('POLICY_CORRUPTED', 'Stored role policy integrity check failed.');
      if (policy?.active === false) throw new GovernanceError('POLICY_DISABLED', 'The configured policy is disabled. Consequential operations are withheld until reactivation and fresh approvals.');
      const facts = await loadFacts();
      const scope = assertFacts(facts, actor.tenantId);
      if (head.sequence === 0 && policy) throw new GovernanceError('AUTHORIZATION_FENCE_INVALID', 'The role policy is missing its audit head.');
      let validBefore = Date.parse(facts.subjectExpiresAt ?? '');
      if (policy) {
        const result = await this.evaluate(tx, actor, facts, scope, (expiry) => { validBefore = Math.min(validBefore, expiry); });
        if (!result.serverAuthorizationVerified || result.policyRevision !== policy.revision || result.policyDigest !== policy.policyDigest) {
          throw new GovernanceError('MULTIROLE_APPROVAL_REQUIRED', `The tenant's multi-role policy is not satisfied (${result.status}): ${result.violations.map((v) => v.code).join(', ') || 'policy changed'}.`);
        }
      }
      if (confirmationDigest !== facts.bindingDigest) throw new GovernanceError('CONFIRMATION_MISMATCH', 'The confirmation digest does not match the authorized subject digest.');
      if (!Number.isFinite(validBefore) || (policy && this.now() >= validBefore)) throw new GovernanceError('DECISION_EXPIRED', 'The authorization has expired.');
      return { actor: { ...actor }, subject: this.authorizationSubject(facts), head, policyRevision: policy?.revision ?? null, policyDigest: policy?.policyDigest ?? null, validBefore };
    });
  }

  private async evaluate(
    tx: MultiRoleTransaction,
    actor: GovernanceActor,
    facts: ServerSubjectFacts,
    scope: { projectKeys: string[]; projectIds: string[] },
    usedUntil?: (expiry: number) => void,
  ): Promise<MultiRoleVerification> {
    const violations: Array<{ code: string; message: string }> = [];
    const nowMs = this.now();
    const evaluatedAt = new Date(nowMs).toISOString();
    const rawApprovals = (await tx.getApprovalSet(facts.subject))?.approvals ?? [];
    const policy = await tx.getRolePolicy();
    const baseFields = {
      subject: facts.subject,
      tenantId: actor.tenantId,
      projectKeys: scope.projectKeys,
      projectIds: scope.projectIds,
      bindingDigest: facts.bindingDigest,
      policyRevision: policy?.revision ?? null,
      policyDigest: policy?.policyDigest ?? null,
      evaluatedAt,
    };
    const recordedView = (standingIds: Set<string>) => rawApprovals
      .filter((item): item is StoredApproval => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        accountId: item.accountId,
        role: item.role,
        decision: item.decision,
        at: item.at,
        expiresAt: item.expiresAt,
        bindingDigest: typeof item.bindingDigest === 'string' ? item.bindingDigest : null,
        policyRevision: Number.isSafeInteger(item.policyRevision) ? item.policyRevision : null,
        policyDigest: typeof item.policyDigest === 'string' ? item.policyDigest : null,
        current: standingIds.has(item.id),
      }));

    if (!policy) {
      return { ...baseFields, serverAuthorizationVerified: false, status: 'BLOCKED_POLICY', satisfiedRoles: [], missingRoles: [], distinctApprovers: [], violations: [{ code: 'POLICY_NOT_CONFIGURED', message: 'No server-side multi-role policy is configured for this tenant.' }], recorded: [] };
    }
    if (!isPolicyIntegrityValid(policy, actor.tenantId)) {
      return { ...baseFields, policyDigest: null, serverAuthorizationVerified: false, status: 'BLOCKED_POLICY', satisfiedRoles: [], missingRoles: [], distinctApprovers: [], violations: [{ code: 'POLICY_CORRUPTED', message: 'Stored role policy integrity check failed.' }], recorded: recordedView(new Set()) };
    }
    if (policy.active === false) {
      return { ...baseFields, serverAuthorizationVerified: false, status: 'BLOCKED_POLICY', satisfiedRoles: [], missingRoles: policy.requiredRoles,
        distinctApprovers: [], violations: [{ code: 'POLICY_DISABLED', message: 'The configured policy is disabled. Reactivate it and collect fresh sign-offs.' }], recorded: recordedView(new Set()) };
    }

    let sawStale = false;
    let sawExpired = false;
    let sawConflict = false;
    let sawPolicyBlock = false;

    // 1. Validate every stored entry strictly before applying superseding or evaluation logic.
    const seenIds = new Set<string>();
    const byId = new Map<string, StoredApproval>();
    const invalidIds = new Set<string>();
    for (const item of rawApprovals) {
      if (!item || typeof item !== 'object') {
        sawPolicyBlock = true;
        violations.push({ code: 'APPROVAL_INTEGRITY_INVALID', message: 'Stored approval entry is malformed.' });
        continue;
      }
      if (typeof item.id !== 'string' || !item.id || item.id.length > 128 || seenIds.has(item.id)) {
        sawPolicyBlock = true;
        violations.push({ code: 'DUPLICATE_APPROVAL_ID', message: `Duplicate or invalid approval id "${String(item.id)}".` });
        if (typeof item.id === 'string') invalidIds.add(item.id);
        continue;
      }
      seenIds.add(item.id);
      byId.set(item.id, item);

      if (item.decision !== 'approved' && item.decision !== 'revoked') {
        sawPolicyBlock = true;
        invalidIds.add(item.id);
        violations.push({ code: 'INVALID_DECISION', message: `Approval ${item.id} has an invalid decision value.` });
      }
      if (typeof item.role !== 'string' || !ALLOWED_ROLES.has(item.role)) {
        sawPolicyBlock = true;
        invalidIds.add(item.id);
        violations.push({ code: 'INVALID_ROLE', message: `Approval ${item.id} references an unsupported role.` });
      }
      if (typeof item.accountId !== 'string' || !ACCOUNT_ID.test(item.accountId) || item.recordedBy !== item.accountId) {
        sawPolicyBlock = true;
        invalidIds.add(item.id);
        violations.push({ code: 'APPROVAL_INTEGRITY_INVALID', message: `Approval ${item.id} failed actor/recorder integrity verification.` });
      }
      if (!hasNoBindingFields(item)) {
        if (!hasCompleteBindingFields(item)) {
          sawPolicyBlock = true;
          invalidIds.add(item.id);
          violations.push({ code: 'APPROVAL_INTEGRITY_INVALID', message: `Approval ${item.id} has an incomplete or malformed binding.` });
        } else {
          const { approvalDigest, ...body } = item;
          if (computeApprovalDigest(body) !== approvalDigest
            || item.tenantId !== actor.tenantId
            || item.subject !== facts.subject) {
            sawPolicyBlock = true;
            invalidIds.add(item.id);
            violations.push({ code: 'APPROVAL_INTEGRITY_INVALID', message: `Approval ${item.id} failed integrity, tenant, or subject binding verification.` });
          } else if (!sameProjectPairs(item.projectKeys, item.projectIds, scope)) {
            sawPolicyBlock = true;
            invalidIds.add(item.id);
            violations.push({ code: 'PROJECT_SCOPE_MISMATCH', message: `Approval ${item.id} project scope does not match the current subject.` });
          }
        }
      }
    }

    const supersededIds = new Set<string>();
    for (const item of byId.values()) {
      if (item.supersedesId === undefined) continue;
      if (typeof item.supersedesId !== 'string' || item.supersedesId === item.id) {
        sawPolicyBlock = true;
        invalidIds.add(item.id);
        violations.push({ code: 'INVALID_SUPERSEDES', message: `Approval ${item.id} has an invalid supersedesId reference.` });
        continue;
      }
      const target = byId.get(item.supersedesId);
      if (!target || target.accountId !== item.accountId || target.role !== item.role) {
        sawPolicyBlock = true;
        invalidIds.add(item.id);
        violations.push({ code: 'INVALID_SUPERSEDES', message: `Approval ${item.id} cannot supersede an entry from a different actor or role.` });
        continue;
      }
      const visited = new Set<string>([item.id]);
      let cursor: string | undefined = item.supersedesId;
      let cycle = false;
      while (cursor !== undefined) {
        if (visited.has(cursor)) { cycle = true; break; }
        visited.add(cursor);
        cursor = byId.get(cursor)?.supersedesId;
      }
      if (cycle) {
        sawPolicyBlock = true;
        invalidIds.add(item.id);
        violations.push({ code: 'INVALID_SUPERSEDES', message: `Approval ${item.id} contains a supersedesId cycle.` });
        continue;
      }
      if (!invalidIds.has(item.id)) supersededIds.add(item.supersedesId);
    }

    const ordered = [...byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
    const latest = new Map<string, StoredApproval>();
    for (const item of ordered) {
      if (supersededIds.has(item.id) || invalidIds.has(item.id)) continue;
      latest.set(`${item.accountId}::${item.role}`, item);
    }

    const standing: StoredApproval[] = [];
    const requiredRoleSet = new Set<ServerApprovalRole>(policy.requiredRoles);
    // L3: Per-actor non-standing reasons never permanently block a role that another eligible reviewer satisfies.
    // Hard integrity/tamper/conflict violations stay in `violations` unconditionally.
    const roleNonStanding = new Map<ServerApprovalRole, Array<{ code: string; message: string }>>();
    const pushNonStanding = (role: ServerApprovalRole, code: string, message: string) => {
      roleNonStanding.set(role, [...(roleNonStanding.get(role) ?? []), { code, message }]);
    };

    for (const item of latest.values()) {
      if (item.decision === 'revoked') {
        pushNonStanding(item.role, 'APPROVAL_REVOKED', `Approval by ${item.accountId} (${item.role}) was revoked.`);
        continue;
      }
      // Legacy approvals written before full binding fail closed and require re-approval.
      if (hasNoBindingFields(item)) {
        sawStale = true;
        pushNonStanding(item.role, 'APPROVAL_BINDING_INCOMPLETE', `Approval ${item.id} lacks full tenant, project, and policy-version binding; reapproval required.`);
        continue;
      }
      if (!isIso(item.at) || !isIso(item.expiresAt)) {
        sawPolicyBlock = true;
        violations.push({ code: 'INVALID_TIMESTAMP', message: `Approval ${item.id} has invalid timestamps.` });
        continue;
      }
      const atMs = Date.parse(item.at);
      const expMs = Date.parse(item.expiresAt);
      if (atMs > nowMs + SERVER_MULTIROLE_LIMITS.futureSkewMs) {
        sawPolicyBlock = true;
        violations.push({ code: 'APPROVAL_IN_FUTURE', message: `Approval ${item.id} timestamp is in the future.` });
        continue;
      }
      if (expMs <= atMs || expMs - atMs > policy.maxApprovalTtlMs) {
        sawPolicyBlock = true;
        violations.push({ code: 'APPROVAL_TTL_EXCEEDED', message: `Approval ${item.id} TTL exceeds policy limit.` });
        continue;
      }
      if (expMs <= nowMs) {
        sawExpired = true;
        pushNonStanding(item.role, 'APPROVAL_EXPIRED', `Approval ${item.id} expired; reapproval required.`);
        continue;
      }
      const problem = planApprovalProblem({ status: 'PENDING_APPROVAL', proposedBy: facts.proposedBy, approvedBy: [], expiresAt: item.expiresAt }, item.accountId, nowMs);
      if (problem?.code === 'SELF_APPROVAL_NOT_ALLOWED') {
        sawConflict = true;
        violations.push({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'Proposer cannot approve their own proposal.' });
        continue;
      }
      if (item.bindingDigest !== facts.bindingDigest) {
        sawStale = true;
        pushNonStanding(item.role, 'EVIDENCE_STALE', `Approval ${item.id} bound evidence digest does not match current evidence.`);
        continue;
      }
      if (item.policyRevision !== policy.revision || item.policyDigest !== policy.policyDigest) {
        sawStale = true;
        pushNonStanding(item.role, 'POLICY_VERSION_MISMATCH', `Approval ${item.id} was recorded under policy revision ${item.policyRevision}; current policy is revision ${policy.revision}. Reapproval required.`);
        continue;
      }
      // Only roles currently required by the active policy may count as standing approvals.
      if (!requiredRoleSet.has(item.role)) {
        continue;
      }

      // Verify server-stored active role assignment integrity and status inside the same tenant.
      const assignment = await tx.getRoleAssignment(item.accountId);
      if (assignment && !isAssignmentIntegrityValid(assignment, actor.tenantId, item.accountId)) {
        sawPolicyBlock = true;
        violations.push({ code: 'ASSIGNMENT_CORRUPTED', message: `Stored role assignment for ${item.accountId} failed integrity verification.` });
        continue;
      }
      if (!assignment || !assignment.active) {
        pushNonStanding(item.role, 'ROLE_NOT_ASSIGNED', `Actor ${item.accountId} has no active server-assigned role in this tenant.`);
        continue;
      }
      if (Date.parse(assignment.expiresAt) <= nowMs) {
        sawExpired = true;
        pushNonStanding(item.role, 'ROLE_ASSIGNMENT_EXPIRED', `Role assignment for ${item.accountId} has expired.`);
        continue;
      }
      if (!assignment.roles.includes(item.role)) {
        pushNonStanding(item.role, 'ROLE_NOT_GRANTED', `Actor ${item.accountId} does not hold server-assigned role "${item.role}".`);
        continue;
      }
      if (!matchesAssignmentRevision(item, assignment)) {
        sawStale = true;
        pushNonStanding(item.role, 'ROLE_ASSIGNMENT_CHANGED', `Actor ${item.accountId}'s assignment changed after this approval. A fresh approval is required.`);
        continue;
      }
      // Enforce declared segregation-of-duties conflictGroups against active role assignments.
      const activeRoles = new Set(assignment.roles);
      const conflictPair = policy.conflictGroups.find(([roleA, roleB]) =>
        roleA === roleB ? activeRoles.has(roleA) : activeRoles.has(roleA) && activeRoles.has(roleB));
      if (conflictPair) {
        sawConflict = true;
        violations.push({ code: 'CONFLICT_GROUP_VIOLATION', message: `Actor ${item.accountId} holds conflicting roles (${conflictPair[0]}, ${conflictPair[1]}) under the active policy.` });
        continue;
      }
      standing.push(item);
      usedUntil?.(Math.min(expMs, Date.parse(assignment.expiresAt)));
    }

    // Enforce distinct role separation (no actor holding multiple required roles)
    const rolesByActor = new Map<string, Set<ServerApprovalRole>>();
    for (const s of standing) {
      const set = rolesByActor.get(s.accountId) ?? new Set<ServerApprovalRole>();
      set.add(s.role);
      rolesByActor.set(s.accountId, set);
    }
    for (const [accountId, roles] of rolesByActor.entries()) {
      if (roles.size > 1) {
        sawConflict = true;
        violations.push({ code: 'DUAL_ROLE_CONFLICT', message: `Actor ${accountId} cannot satisfy multiple required roles.` });
      }
      for (const [roleA, roleB] of policy.conflictGroups) {
        if (roleA !== roleB && roles.has(roleA) && roles.has(roleB)) {
          sawConflict = true;
          violations.push({ code: 'CONFLICT_GROUP_VIOLATION', message: `Actor ${accountId} violates conflict group (${roleA}, ${roleB}).` });
        }
      }
    }

    const satisfiedSet = new Set(standing.map((s) => s.role));
    const satisfiedRoles = policy.requiredRoles.filter((r) => satisfiedSet.has(r));
    const missingRoles = policy.requiredRoles.filter((r) => !satisfiedSet.has(r));
    for (const role of missingRoles) {
      for (const note of roleNonStanding.get(role) ?? []) violations.push(note);
      violations.push({ code: 'MISSING_REQUIRED_ROLE', message: `Missing valid approval for role "${role}".` });
    }
    const distinctApprovers = [...new Set(standing.map((s) => s.accountId))].sort();
    if (distinctApprovers.length < policy.minDistinctApprovers) {
      violations.push({ code: 'INSUFFICIENT_DISTINCT_APPROVERS', message: `${distinctApprovers.length} distinct approver(s); policy requires ${policy.minDistinctApprovers}.` });
    }

    const ok = violations.length === 0;
    const status = ok
      ? 'AUTHORIZED'
      : sawConflict
        ? 'BLOCKED_CONFLICT'
        : sawPolicyBlock
          ? 'BLOCKED_POLICY'
          : (missingRoles.length > 0 && sawStale)
            ? 'WITHDRAWN_STALE'
            : (missingRoles.length > 0 && sawExpired)
              ? 'EXPIRED'
              : missingRoles.length
                ? 'PENDING_APPROVAL'
                : 'BLOCKED_POLICY';
    const standingIds = new Set(standing.map((item) => item.id));
    return { ...baseFields, serverAuthorizationVerified: ok, status, satisfiedRoles, missingRoles, distinctApprovers, violations, recorded: recordedView(standingIds) };
  }
}
