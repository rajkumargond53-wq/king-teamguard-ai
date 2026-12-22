import { invoke } from '@forge/bridge';
import type { JobActivation, JobResultView, JobStatusView, JobStorageReport, JobSummary } from '../components/EnterpriseJobs';
import type { ApiResult, BenchmarkRun, EngineScaleRun, CrossProjectCheck, DecisionAnalysisResponseV1, DurationAssumptionInput, HistoryAnalysis, IssuePage, OutcomeCheck, PlanCheck, PlanView, ProjectPage, RecoveryOptions, Scenario } from '../types';

/** Server verdict for one subject. `recorded` is what the server stored; identities come from Forge context. */
export interface MultiRoleVerificationView {
  serverAuthorizationVerified: boolean;
  status: string;
  subject?: string;
  tenantId?: string;
  projectKeys?: string[];
  projectIds?: string[];
  bindingDigest?: string;
  policyRevision?: number | null;
  policyDigest?: string | null;
  evaluatedAt?: string;
  satisfiedRoles: string[];
  missingRoles: string[];
  distinctApprovers: string[];
  violations: Array<{ code: string; message: string }>;
  recorded: Array<{
    accountId: string;
    role: string;
    decision: 'approved' | 'revoked';
    at: string;
    expiresAt: string;
    bindingDigest?: string | null;
    policyRevision?: number | null;
    policyDigest?: string | null;
    current: boolean;
  }>;
}

/** The tenant policy and role assignments exactly as the server stored them. */
interface MultiRolePolicyRules { requiredRoles: string[]; minDistinctApprovers: number; maxApprovalTtlMs: number; conflictGroups?: Array<[string, string]> }
export interface MultiRolePolicyView extends MultiRolePolicyRules { revision: number; active?: boolean; updatedBy: string; updatedAt: string; policyDigest: string }
export interface MultiRolePolicyInput extends MultiRolePolicyRules { expectedRevision: number | null; idempotencyKey: string }
export type MultiRolePolicyAction = 'disable' | 'reactivate' | 'replace';
export interface MultiRolePolicyTransitionView {
  revision: number;
  confirmationDigest: string;
  status: 'pending' | 'applied' | 'cancelled';
  canConfirm: boolean;
  cancelledBy?: string | null;
  cancelReason?: string;
  request: { action: MultiRolePolicyAction; expectedRevision: number; expectedPolicyDigest: string; expiresAt: number; requestedBy: string; rules: MultiRolePolicyRules };
}
export interface MultiRoleAssignmentTransitionView {
  revision: number;
  confirmationDigest: string;
  status: 'pending' | 'applied' | 'cancelled';
  canConfirm: boolean;
  cancelledBy?: string | null;
  cancelReason?: string;
  request: { targetAccountId: string; roles: string[]; ttlMs: number; expectedRevision: number | null; expiresAt: number; requestedBy: string };
}
export interface MultiRoleAssignmentView { accountId: string; revision: number; roles: string[]; active: boolean; grantedBy: string; grantedAt: string; expiresAt: string; revokedAt?: string; revokedBy?: string; assignmentDigest: string }

/** Public watch record returned by `getScheduledAssuranceStatus` (tenant-scoped, project-permission-filtered). */
export interface ScheduledAssuranceWatchView {
  watchId: string; tenantId: string; projectKey: string; kind: string; sealedDigest: string; state: string;
  monitoringMode: string; freshnessStatus: string; sealedDriftStatus: string; liveSourceDriftChecked: boolean;
  recommendationUsable: boolean; executionAuthorized: boolean; driftCodes: string[]; reasons: string[];
  consecutiveFailures: number; nextRetryAtMs: number; lastCheckedAt: string | null; generation: number;
}
/** Status returned by `getScheduledAssuranceStatus`. */
export interface ScheduledAssuranceStatusView {
  version: string; platformEnabled: boolean; codeDefaultEnabled: boolean; tenantOptInEnabled: boolean;
  optInRevision: number; allowedProjectKeys: string[]; withheldProjectKeyCount: number; monitoringMode: string;
  liveSourceDriftChecked: boolean; honestyNotice: string; leaseActive: boolean; watchCount: number;
  withheldWatchCount: number; executionAuthorized: boolean; watches: ScheduledAssuranceWatchView[];
}
/** Result returned by `disableScheduledAssurance` (server checks global Jira ADMINISTER). */
export interface ScheduledAssuranceDisableView {
  tenantId: string; enabled: boolean; allowedProjectKeys: string[]; intervalMinutes: number;
  maxAgeHours: number; revision: number; updatedAt: string; executionAuthorized: boolean;
}

export const jiraApi = {
  governanceCapabilities(): Promise<ApiResult<{ liveExecutionEnabled: boolean; authorizationExpiresAt?: string | null; serverNow?: string; recoveryNamespace?: string; writeScopeActive: boolean; durableStorageEnabled: boolean; rollbackEnabled: boolean; blockers: string[] }>> {
    return invoke<ApiResult<{ liveExecutionEnabled: boolean; writeScopeActive: boolean; durableStorageEnabled: boolean; rollbackEnabled: boolean; blockers: string[] }>>('getGovernanceCapabilities') as unknown as Promise<ApiResult<{ liveExecutionEnabled: boolean; writeScopeActive: boolean; durableStorageEnabled: boolean; rollbackEnabled: boolean; blockers: string[] }>>;
  },
  beginGovernanceStorageDiagnostic(): Promise<ApiResult<{ diagnosticId: string; state: string; resolverElapsedMs: number }>> { return invoke<ApiResult<{ diagnosticId: string; state: string; resolverElapsedMs: number }>>('beginGovernanceStorageDiagnostic') as unknown as Promise<ApiResult<{ diagnosticId: string; state: string; resolverElapsedMs: number }>>; },
  completeGovernanceStorageDiagnostic(diagnosticId: string): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('completeGovernanceStorageDiagnostic', { diagnosticId }) as unknown as Promise<ApiResult<any>>; },
  configureGovernanceSandbox(): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('configureGovernanceSandbox') as unknown as Promise<ApiResult<any>>; },
  authorizeGovernanceSandboxExecution(diagnosticId: string): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('authorizeGovernanceSandboxExecution', { diagnosticId }) as unknown as Promise<ApiResult<any>>; },
  revokeGovernanceSandboxExecution(): Promise<ApiResult<{ projectKey: string; executionAuthorized: boolean; revision: number }>> { return invoke<ApiResult<{ projectKey: string; executionAuthorized: boolean; revision: number }>>('revokeGovernanceSandboxExecution') as unknown as Promise<ApiResult<{ projectKey: string; executionAuthorized: boolean; revision: number }>>; },
  listGovernanceSandboxIssues(): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('listGovernanceSandboxIssues') as unknown as Promise<ApiResult<any>>; },
  proposeGovernanceAnnotation(issueKey: string, requireDualApproval = false): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('proposeGovernanceAnnotation', { issueKey, requireDualApproval }) as unknown as Promise<ApiResult<any>>; },
  getGovernanceProposal(decisionId: string): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('getGovernanceProposal', { decisionId }) as unknown as Promise<ApiResult<any>>; },
  approveGovernanceProposal(decisionId: string, replayKey: string): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('approveGovernanceProposal', { decisionId, replayKey }) as unknown as Promise<ApiResult<any>>; },
  executeGovernanceProposal(decisionId: string, confirmationDigest: string, idempotencyKey: string): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('executeGovernanceProposal', { decisionId, confirmationDigest, idempotencyKey }) as unknown as Promise<ApiResult<any>>; },
  reconcileGovernanceProposal(decisionId: string): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('reconcileGovernanceProposal', { decisionId }) as unknown as Promise<ApiResult<any>>; },
  rollbackGovernanceProposal(decisionId: string, confirmationDigest: string): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('rollbackGovernanceProposal', { decisionId, confirmationDigest }) as unknown as Promise<ApiResult<any>>; },
  verifyGovernanceTemporalTrace(): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('verifyGovernanceTemporalTrace') as unknown as Promise<ApiResult<any>>; },
  verifyGovernanceAuditLedger(): Promise<ApiResult<any>> { return invoke<ApiResult<any>>('verifyGovernanceAuditLedger') as unknown as Promise<ApiResult<any>>; },
  getGovernanceDispatchOwnership(issueId: string): Promise<ApiResult<{ state: 'owned' | 'unowned' }>> { return invoke<ApiResult<{ state: 'owned' | 'unowned' }>>('getGovernanceDispatchOwnership', { issueId }) as unknown as Promise<ApiResult<{ state: 'owned' | 'unowned' }>>; },
  plans(): Promise<ApiResult<{ plans: PlanView[] }>> { return invoke<ApiResult<{ plans: PlanView[] }>>('listRecoveryPlans') as unknown as Promise<ApiResult<{ plans: PlanView[] }>>; },
  proposePlan(request: { projectKeys: string[]; seed: number; deadline: string | null; durationAssumptions: DurationAssumptionInput[]; options: RecoveryOptions; change: unknown; receipt: unknown; requestKey: string }): Promise<ApiResult<PlanView>> { return invoke<ApiResult<PlanView>>('proposeRecoveryPlan', request) as unknown as Promise<ApiResult<PlanView>>; },
  checkPlan(planId: string): Promise<ApiResult<PlanCheck>> { return invoke('checkRecoveryPlan', { planId }) as unknown as Promise<ApiResult<PlanCheck>>; },
  /** Read-only: blockers in other projects, as far as this user can see them. */
  crossProject(projectKeys: string[], synthetic: boolean): Promise<ApiResult<CrossProjectCheck>> { return invoke(synthetic ? 'analyzeScenarioCrossProject' : 'analyzeCrossProject', synthetic ? {} : { projectKeys }) as unknown as Promise<ApiResult<CrossProjectCheck>>; },
  /** Read-only: what happened to the issues of an earlier receipt. */
  outcome(receipt: unknown, synthetic: boolean): Promise<ApiResult<OutcomeCheck>> { return invoke(synthetic ? 'observeScenarioOutcome' : 'observeDecisionOutcome', { receipt }) as unknown as Promise<ApiResult<OutcomeCheck>>; },
  approvePlan(planId: string, confirmationDigest: string, replayKey: string): Promise<ApiResult<PlanView>> { return invoke('approveRecoveryPlan', { planId, confirmationDigest, replayKey }) as unknown as Promise<ApiResult<PlanView>>; },
  rejectPlan(planId: string, confirmationDigest: string): Promise<ApiResult<PlanView>> { return invoke('rejectRecoveryPlan', { planId, confirmationDigest }) as unknown as Promise<ApiResult<PlanView>>; },
  projects(query = '', startAt = 0): Promise<ApiResult<ProjectPage>> {
    return invoke<ApiResult<ProjectPage>>('getProjects', { query, startAt }) as unknown as Promise<ApiResult<ProjectPage>>;
  },
  issues(projectKeys: string[], pageIndex = 0, nextPageToken: string | null = null, seenTokens: string[] = [], pageSize = 20, seenIssueIds: string[] = []): Promise<ApiResult<IssuePage>> {
    return invoke<ApiResult<IssuePage>>('getIssuePage', { projectKeys, pageIndex, nextPageToken, seenTokens, pageSize, seenIssueIds }) as unknown as Promise<ApiResult<IssuePage>>;
  },
  analyze(projectKeys: string[], seed: number, deadline: string | null, durationAssumptions: DurationAssumptionInput[] = [], phase3b?: Record<string, unknown>, phase4a?: Record<string, unknown>, recovery?: RecoveryOptions, intelligence?: Record<string, unknown>): Promise<ApiResult<DecisionAnalysisResponseV1>> {
    return invoke<ApiResult<DecisionAnalysisResponseV1>>('runDecisionAnalysis', { projectKeys, seed, deadline, durationAssumptions, ...(phase3b ? { phase3b } : {}), ...(phase4a ? { phase4a } : {}), ...(recovery ? { recovery } : {}), ...(intelligence ? { intelligence } : {}) }) as unknown as Promise<ApiResult<DecisionAnalysisResponseV1>>;
  },
  /** Read-only: forecasts from issue changes, and their accuracy on past releases. */
  history(projectKeys: string[], seed: number, deadline: string | null): Promise<ApiResult<HistoryAnalysis>> { return invoke('runHistoryAnalysis', { projectKeys, seed, deadline }) as unknown as Promise<ApiResult<HistoryAnalysis>>; },
  scenarioHistory(seed: number, deadline: string | null): Promise<ApiResult<HistoryAnalysis>> { return invoke('runScenarioHistory', { seed, deadline }) as unknown as Promise<ApiResult<HistoryAnalysis>>; },
  /** Background analysis jobs (src/analysis-jobs.js). The server decides whether they are on; the page never can. */
  jobActivation(): Promise<ApiResult<JobActivation>> { return invoke('getAnalysisJobActivation') as unknown as Promise<ApiResult<JobActivation>>; },
  startJob(projectKeys: string[], idempotencyKey: string, keyRange: { from: string; to: string } | null): Promise<ApiResult<JobSummary>> { return invoke('startAnalysisJob', { projectKeys, idempotencyKey, keyRange }) as unknown as Promise<ApiResult<JobSummary>>; },
  advanceJob(jobId: string): Promise<ApiResult<JobSummary>> { return invoke('advanceAnalysisJob', { jobId }) as unknown as Promise<ApiResult<JobSummary>>; },
  jobStatus(jobId: string): Promise<ApiResult<JobStatusView>> { return invoke('getAnalysisJobStatus', { jobId }) as unknown as Promise<ApiResult<JobStatusView>>; },
  currentJob(): Promise<ApiResult<(JobStatusView & { jobId: string }) | null>> { return invoke('getCurrentAnalysisJob') as unknown as Promise<ApiResult<(JobStatusView & { jobId: string }) | null>>; },
  cancelJob(jobId: string): Promise<ApiResult<JobSummary>> { return invoke('cancelAnalysisJob', { jobId }) as unknown as Promise<ApiResult<JobSummary>>; },
  deleteJob(jobId: string): Promise<ApiResult<{ jobId: string; deleted: true }>> { return invoke('deleteAnalysisJob', { jobId }) as unknown as Promise<ApiResult<{ jobId: string; deleted: true }>>; },
  jobResult(jobId: string, revalidate: boolean): Promise<ApiResult<JobResultView>> { return invoke('readAnalysisJobResult', { jobId, revalidate }) as unknown as Promise<ApiResult<JobResultView>>; },
  jobStorage(): Promise<ApiResult<JobStorageReport>> { return invoke('getAnalysisJobStorage') as unknown as Promise<ApiResult<JobStorageReport>>; },
  /** Administrators only. Invented data, one fixed size per call. */
  intelligenceBenchmark(size: number): Promise<ApiResult<BenchmarkRun>> { return invoke('runIntelligenceBenchmark', { size }) as unknown as Promise<ApiResult<BenchmarkRun>>; },
  /** CPM and Monte Carlo on invented estimates, measured on the host (administrators only). Reads no Jira issue. */
  engineScaleBenchmark(size: number): Promise<ApiResult<EngineScaleRun>> { return invoke('runEngineScaleBenchmark', { size }) as unknown as Promise<ApiResult<EngineScaleRun>>; },
  scenario(): Promise<ApiResult<Scenario>> { return invoke<ApiResult<Scenario>>('loadScenario') as unknown as Promise<ApiResult<Scenario>>; },
  /** Same engine as analyze, on bundled synthetic data. The server picks the evidence, so no project key is sent. */
  analyzeScenario(_projectKeys: string[], seed: number, deadline: string | null, durationAssumptions: DurationAssumptionInput[] = [], phase3b?: Record<string, unknown>, phase4a?: Record<string, unknown>, recovery?: RecoveryOptions, intelligence?: Record<string, unknown>): Promise<ApiResult<DecisionAnalysisResponseV1>> {
    return invoke<ApiResult<DecisionAnalysisResponseV1>>('runScenarioAnalysis', { seed, deadline, durationAssumptions, ...(phase3b ? { phase3b } : {}), ...(phase4a ? { phase4a } : {}), ...(recovery ? { recovery } : {}), ...(intelligence ? { intelligence } : {}) }) as unknown as Promise<ApiResult<DecisionAnalysisResponseV1>>;
  },
  /** Atlassian-native read-only Confluence evidence (`api.asUser()`, zero-copy SHA-256 content digest). */
  readConfluenceReleaseEvidence(input: { pageId: string; allowedSpaceIds: string[]; maxAgeHours?: number }): Promise<ApiResult<Record<string, unknown>>> {
    return invoke('readConfluenceReleaseEvidence', input) as unknown as Promise<ApiResult<Record<string, unknown>>>;
  },
  /** Server-side multi-role governance (tenant-bound; mutations require global Jira ADMINISTER). */
  getMultiRolePolicy(): Promise<ApiResult<Record<string, unknown> | null>> {
    return invoke('getMultiRolePolicy') as unknown as Promise<ApiResult<Record<string, unknown> | null>>;
  },
  /** Records the caller's own approval; the subject digest and proposer are read on the server. */
  /** Administrators only, checked on the server (global Jira ADMINISTER). The caller's identity is never sent. */
  setMultiRolePolicy(input: MultiRolePolicyInput): Promise<ApiResult<MultiRolePolicyView>> {
    return invoke('setMultiRolePolicy', input) as unknown as Promise<ApiResult<MultiRolePolicyView>>;
  },
  getMultiRolePolicyTransition(): Promise<ApiResult<MultiRolePolicyTransitionView | null>> {
    return invoke('getMultiRolePolicyTransition') as unknown as Promise<ApiResult<MultiRolePolicyTransitionView | null>>;
  },
  proposeMultiRolePolicyTransition(input: { action: MultiRolePolicyAction; expectedRevision: number; expectedPolicyDigest: string; rules?: MultiRolePolicyRules; idempotencyKey: string }): Promise<ApiResult<MultiRolePolicyTransitionView>> {
    return invoke('proposeMultiRolePolicyTransition', input) as unknown as Promise<ApiResult<MultiRolePolicyTransitionView>>;
  },
  confirmMultiRolePolicyTransition(input: { confirmationDigest: string; expectedTransitionRevision: number; confirm: true; idempotencyKey: string }): Promise<ApiResult<MultiRolePolicyView>> {
    return invoke('confirmMultiRolePolicyTransition', input) as unknown as Promise<ApiResult<MultiRolePolicyView>>;
  },
  cancelMultiRolePolicyTransition(input: { confirmationDigest: string; expectedTransitionRevision: number; reason?: string; idempotencyKey: string }): Promise<ApiResult<MultiRolePolicyTransitionView>> {
    return invoke('cancelMultiRolePolicyTransition', input) as unknown as Promise<ApiResult<MultiRolePolicyTransitionView>>;
  },
  getMultiRoleAssignmentTransition(targetAccountId: string): Promise<ApiResult<MultiRoleAssignmentTransitionView | null>> {
    return invoke('getMultiRoleAssignmentTransition', { targetAccountId }) as unknown as Promise<ApiResult<MultiRoleAssignmentTransitionView | null>>;
  },
  proposeMultiRoleAssignment(input: { targetAccountId: string; roles: string[]; ttlMs: number; expectedRevision: number | null; idempotencyKey: string }): Promise<ApiResult<MultiRoleAssignmentTransitionView>> {
    return invoke('proposeMultiRoleAssignment', input) as unknown as Promise<ApiResult<MultiRoleAssignmentTransitionView>>;
  },
  confirmMultiRoleAssignment(input: { targetAccountId: string; confirmationDigest: string; expectedTransitionRevision: number; confirm: true; idempotencyKey: string }): Promise<ApiResult<MultiRoleAssignmentView>> {
    return invoke('confirmMultiRoleAssignment', input) as unknown as Promise<ApiResult<MultiRoleAssignmentView>>;
  },
  cancelMultiRoleAssignmentTransition(input: { targetAccountId: string; confirmationDigest: string; expectedTransitionRevision: number; reason?: string; idempotencyKey: string }): Promise<ApiResult<MultiRoleAssignmentTransitionView>> {
    return invoke('cancelMultiRoleAssignmentTransition', input) as unknown as Promise<ApiResult<MultiRoleAssignmentTransitionView>>;
  },
  setMultiRoleAssignment(input: { targetAccountId: string; roles: string[]; ttlMs: number; expectedRevision: number | null; idempotencyKey: string }): Promise<ApiResult<MultiRoleAssignmentView>> {
    return invoke('setMultiRoleAssignment', input) as unknown as Promise<ApiResult<MultiRoleAssignmentView>>;
  },
  revokeMultiRoleAssignment(input: { targetAccountId: string; expectedRevision: number; reason?: string; idempotencyKey: string }): Promise<ApiResult<MultiRoleAssignmentView>> {
    return invoke('revokeMultiRoleAssignment', input) as unknown as Promise<ApiResult<MultiRoleAssignmentView>>;
  },
  recordMultiRoleApproval(input: { subjectType: 'governance' | 'plan'; subjectId: string; role: string; decision: 'approved' | 'revoked'; idempotencyKey: string }): Promise<ApiResult<Record<string, unknown>>> {
    return invoke('recordMultiRoleApproval', input) as unknown as Promise<ApiResult<Record<string, unknown>>>;
  },
  verifyMultiRoleApprovalsServer(input: { subjectType: 'governance' | 'plan'; subjectId: string }): Promise<ApiResult<MultiRoleVerificationView>> {
    return invoke('verifyMultiRoleApprovalsServer', input) as unknown as Promise<ApiResult<MultiRoleVerificationView>>;
  },
  /** Read-only, administrators only: hash-chain check of the multi-role audit events. */
  verifyMultiRoleAuditLedger(): Promise<ApiResult<any>> { return invoke('verifyMultiRoleAuditLedger') as unknown as Promise<ApiResult<any>>; },
  /** Bounded server-side Jira remotelink discovery using existing read:jira-work asUser(). */
  discoverConfluenceRemoteLinks(input: { projectKeys: string[]; issueKeys: string[]; allowedSpaceKeys?: string[] }): Promise<ApiResult<{ verifiedHost: string; tenantId: string; candidates: Array<{ pageId: string; spaceKey: string | null; sourceIssueKey: string; title: string; canonicalUrl: string; untrustedTitle: true }>; scannedIssues: number; scannedLinks: number; rejectedLinks: number; warnings: string[]; untrustedFields: string[] }>> {
    return invoke('discoverConfluenceRemoteLinks', input) as unknown as Promise<ApiResult<{ verifiedHost: string; tenantId: string; candidates: Array<{ pageId: string; spaceKey: string | null; sourceIssueKey: string; title: string; canonicalUrl: string; untrustedTitle: true }>; scannedIssues: number; scannedLinks: number; rejectedLinks: number; warnings: string[]; untrustedFields: string[] }>>;
  },
  /** Single shared authoritative read-only release-status service for UI, Rovo, and MCP. */
  getAuthoritativeReleaseStatus(input: { projectKey: string; seed?: number; deadline?: string | null; confluencePageId?: string; allowedSpaceIds?: string[]; issueKeys?: string[] }): Promise<ApiResult<Record<string, unknown>>> {
    return invoke('getAuthoritativeReleaseStatus', input) as unknown as Promise<ApiResult<Record<string, unknown>>>;
  },
  /** Read-only server-filtered scheduled assurance status and retained watches. */
  getScheduledAssuranceStatus(): Promise<ApiResult<ScheduledAssuranceStatusView>> {
    return invoke('getScheduledAssuranceStatus') as unknown as Promise<ApiResult<ScheduledAssuranceStatusView>>;
  },
  /** Server-authorized global-admin control to disable tenant scheduled assurance opt-in (works in all environments). */
  disableScheduledAssurance(): Promise<ApiResult<ScheduledAssuranceDisableView>> {
    return invoke('disableScheduledAssurance') as unknown as Promise<ApiResult<ScheduledAssuranceDisableView>>;
  },
};
