/** Server-side contracts for the disabled-by-default Phase 4B governance core. */
export type ApprovalMode = 'single' | 'dual';
export type GovernanceStatus = 'PROPOSED' | 'PENDING_APPROVAL' | 'APPROVED' | 'EXECUTING' | 'EXECUTED' | 'ROLLED_BACK' | 'REJECTED' | 'EXPIRED' | 'FAILED' | 'PARTIAL' | 'CONFLICT';
export type ApprovalPolicyOutcome = 'ALLOW_PROPOSAL' | 'REQUIRE_APPROVAL' | 'REQUIRE_DUAL_APPROVAL' | 'DENY' | 'INSUFFICIENT_EVIDENCE';
export type ReversibleField = 'labels' | 'priority' | 'duedate';
export type JiraFieldValue = string | string[] | null;
export type MutationOperation = 'set' | 'add-label';

export interface ReversibleChange {
  issueKey: string;
  projectKey: string;
  field: ReversibleField;
  operation?: MutationOperation;
  before: JiraFieldValue;
  after: JiraFieldValue;
}

/** This envelope is built and hashed on the backend; clients cannot choose its tenant or actor. */
export interface DecisionEnvelope {
  schemaVersion: 'phase4b-decision-1.1.0';
  decisionId: string;
  proposalVersion: 1;
  tenantId: string;
  proposedByAccountId: string;
  actionKind: 'decision-plan' | 'governance-annotation';
  projectKeys: string[];
  projectIds: string[];
  issueKeys: string[];
  issueIds: string[];
  snapshotId: string;
  snapshotHash: string;
  policyVersion: string;
  policyHash: string;
  algorithmVersion: string;
  mathematicalEvidence: { engineVersion: string; inputHash: string; graphDigest: string; state: string; forecastProduced: boolean; warnings: string[] };
  utilityAssumptions: { kind: 'none' | 'explicit'; units: string | null; description: string };
  policyOutcome: ApprovalPolicyOutcome;
  approvalMode: ApprovalMode;
  expiresAt: string;
  changes: ReversibleChange[];
  advisoryReferences: Array<{ issueKey: string; interventionKind: string }>;
}

export interface ApprovalEvidence {
  accountId: string;
  decisionDigest: string;
  proposalRevision: number;
  approvedAt: string;
  replayKey: string;
  /** Absent on historical approvals, which remain readable but cannot authorize dispatch. */
  sandboxLeaseRevision?: number;
}

export interface ExecutionSnapshot {
  issueKey: string;
  projectKey: string;
  updatedAt: string;
  fields: Record<ReversibleField, JiraFieldValue>;
}

export interface ExecutionIntent {
  operationId: string;
  idempotencyKey: string;
  confirmationDigest: string;
  startedAt: string;
  snapshots: ExecutionSnapshot[];
  completedIssueKeys: string[];
  failedIssueKeys: string[];
  rollbackAttempt?: number;
  authorization?: RoleAuthorization;
}

export interface DecisionRecord {
  envelope: DecisionEnvelope;
  decisionDigest: string;
  revision: number;
  status: GovernanceStatus;
  approvals: ApprovalEvidence[];
  rejectedBy: string | null;
  execution: ExecutionIntent | null;
  actualAfter: ExecutionSnapshot[] | null;
  rollbackDigest: string | null;
  rollbackStatus: 'not-started' | 'pending' | 'verified' | 'partial' | 'conflict' | null;
  updatedAt: string;
}

export interface AuditEvent {
  sequence: number;
  tenantId: string;
  decisionId: string;
  operationId: string | null;
  actorAccountId: string | null;
  eventType: string;
  occurredAt: string;
  policyVersion: string;
  algorithmVersion: string;
  inputHash: string;
  planHash: string;
  before: ExecutionSnapshot[] | null;
  after: ExecutionSnapshot[] | null;
  outcome: string;
  previousHash: string;
  eventHash: string;
}

export interface AuditLedger {
  tenantId: string;
  sequence: number;
  headHash: string;
}

/** Server-only evidence. Consumers still have to condition the storage commit on its fence. */
export interface RoleAuthorization {
  actor: GovernanceActor;
  subject: AuthorizationSubject;
  head: AuditLedger;
  policyRevision: number | null;
  policyDigest: string | null;
  validBefore: number;
}

export interface AuthorizationSubject {
  kind: 'governance' | 'plan';
  id: string;
  revision: number;
  digest: string;
}

export type DispatchState = 'reserved' | 'not-sent' | 'rejected' | 'acknowledged' | 'ambiguous';
export type DispatchOutcome = Exclude<DispatchState, 'reserved'>;

export interface TenantTransaction {
  getDecision(decisionId: string): Promise<DecisionRecord | null>;
  putDecision(record: DecisionRecord, expectedRevision: number | null): Promise<void>;
  claimReplayKey(replayHash: string): Promise<boolean>;
  claimIdempotencyKey(idempotencyHash: string): Promise<boolean>;
  getLedger(): Promise<AuditLedger>;
  putLedger(ledger: AuditLedger, event: AuditEvent, expectedSequence: number): Promise<void>;
  expectRoleAuthorization?(authorization: RoleAuthorization): void;
  expectSubject?(subject: AuthorizationSubject): Promise<void>;
  expectSandbox?(configuration: SandboxConfiguration): void | Promise<void>;
  reserveDispatch?(key: string, issueId: string, operationId: string): Promise<void>;
  releaseDispatch?(issueId: string, operationId: string): Promise<void>;
  acknowledgeDispatch?(key: string): void;
  markDispatchOutcome?(key: string, state: DispatchOutcome): void;
  getDispatch?(key: string): Promise<DispatchState | null>;
  expectDispatch?(key: string, state: DispatchState | null): void;
}

/** The implementation must provide a serializable per-tenant transaction with revision checks. */
export interface GovernanceRepository {
  readonly durable: boolean;
  readonly requiresAuthorizationFence?: boolean;
  transact<T>(tenantId: string, work: (transaction: TenantTransaction) => Promise<T>): Promise<T>;
  listAuditEvents(tenantId: string, afterSequence: number, limit: number): Promise<{ events: AuditEvent[]; nextSequence: number | null }>;
  getSandboxConfiguration(tenantId: string): Promise<SandboxConfiguration | null>;
  setSandboxConfiguration(config: SandboxConfiguration, expectedRevision: number | null): Promise<void>;
  validateConditionalTransactions(tenantId: string): Promise<void>;
}

export interface SandboxConfiguration {
  tenantId: string;
  projectKey: 'TGEXEC';
  projectId: string;
  configuredBy: string;
  configuredAt: string;
  revision: number;
  executionAuthorized: boolean;
  authorizedBy: string | null;
  storageValidatedAt: string | null;
  storageDiagnosticId?: string | null;
  storageDiagnosticDigest?: string | null;
  storageDiagnosticVersion?: string | null;
  storageImplementationVersion?: string | null;
  storageDiagnosticExpiresAt?: string | null;
  storageCompatibilityVersion?: number | null;
}

export interface GovernanceActor {
  /** Derived from Forge invocation context, never copied from the browser payload. */
  tenantId: string;
  accountId: string;
}

export interface JiraIssueState {
  issueKey: string;
  issueId: string;
  projectKey: string;
  projectId: string;
  updatedAt: string;
  fields: Record<ReversibleField, JiraFieldValue>;
}

export interface JiraEditMetadata {
  fields: Partial<Record<ReversibleField, { operations: string[]; editable: boolean }>>;
}

/** Returns the deadline of a durable reservation so the HTTP adapter can fail closed at send. */
export type BeforeJiraWrite = (issue?: JiraIssueState) => Promise<number | void>;

export interface JiraExecutionAdapter {
  readonly enabled: boolean;
  isExecutionAuthorized(actor: GovernanceActor): Promise<boolean>;
  hasPermission(actor: GovernanceActor, projectKey: string, permission: 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'ADMINISTER_PROJECTS'): Promise<boolean>;
  resolveProjectAsUser(actor: GovernanceActor, projectId: string): Promise<{ id: string; key: string }>;
  readIssueAsUser(actor: GovernanceActor, issueKey: string): Promise<JiraIssueState>;
  readEditMetadataAsUser(actor: GovernanceActor, issueKey: string): Promise<JiraEditMetadata>;
  updateFieldsAsUser(actor: GovernanceActor, issueKey: string, changes: Partial<Record<ReversibleField, JiraFieldValue>>, beforeWrite?: BeforeJiraWrite): Promise<void>;
  addLabelAsUser(actor: GovernanceActor, issueKey: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void>;
  removeLabelAsUser(actor: GovernanceActor, issueKey: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void>;
  /** Optional platform capability: remove only if the current label is attributable to operationId at the point of mutation. */
  removeOwnedLabelAsUser?(actor: GovernanceActor, issueKey: string, label: string, operationId: string, beforeWrite: BeforeJiraWrite): Promise<void>;
}

export interface SandboxAdministrationAdapter extends JiraExecutionAdapter {
  hasGlobalAdminPermission(actor: GovernanceActor): Promise<boolean>;
  resolveProjectByKeyAsUser(actor: GovernanceActor, projectKey: 'TGEXEC'): Promise<{ id: string; key: string }>;
}

export interface GovernancePolicy {
  version: string;
  evaluate(envelope: DecisionEnvelope): { outcome: ApprovalPolicyOutcome; policyHash: string };
  /** Server policy may explicitly allow proposer self-approval for single-approver workflows. */
  allowsSelfApproval?(envelope: DecisionEnvelope): boolean;
}

export interface GovernanceAuthorizer {
  isAuthorized(actor: GovernanceActor, decision: DecisionEnvelope, action: 'view' | 'approve' | 'reject' | 'execute' | 'rollback'): Promise<boolean>;
}

export interface GovernanceCapabilities {
  liveExecutionEnabled: false;
  writeScopeActive: false;
  durableStorageEnabled: false;
  rollbackEnabled: false;
  blockers: string[];
}
