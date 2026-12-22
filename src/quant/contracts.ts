/** Versioned data contracts shared by the quantitative engine and its callers. */
export type IsoUtcTimestamp = string;
export type Sha256Hex = string;
export type JiraIssueKey = string;
export type JiraProjectKey = string;

export type EvidenceProvenance =
  | { state: 'live'; source: 'jira'; permissionMode: 'asUser'; fetchedAt: IsoUtcTimestamp; snapshotId: string }
  /** Bundled scenario data. It must never be presented or stored as Jira evidence. */
  | { state: 'synthetic'; source: 'bundled-scenario'; scenarioId: string }
  | { state: 'unavailable'; source: 'jira'; fetchedAt: IsoUtcTimestamp; code: 'UNAUTHORIZED' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UPSTREAM_ERROR'; retryable: boolean };

export interface JiraIssueSnapshot {
  issueKey: JiraIssueKey;
  projectKey: JiraProjectKey;
  summary: string;
  status: string;
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
  priority: string | null;
  dueDate: string | null;
  updatedAt: IsoUtcTimestamp | null;
  provenance: EvidenceProvenance;
}

export type DependencyRelation = 'blocks' | 'is-blocked-by' | 'relates-to' | 'duplicates' | 'clones' | 'other';
export interface DependencyEdge {
  predecessor: JiraIssueKey;
  successor: JiraIssueKey;
  relation: DependencyRelation;
  source: 'jira-issue-link' | 'human-assumption';
  assumptionId: string | null;
}

export interface DurationDistribution {
  kind: 'triangular';
  optimisticDays: number;
  mostLikelyDays: number;
  pessimisticDays: number;
  source: 'jira-original-estimate' | 'human-estimate';
  assumptionId: string;
}

export interface DecisionGraphInputV1 {
  schemaVersion: '1.0.0';
  tenantSnapshotId: string;
  capturedAt: IsoUtcTimestamp;
  projectKeys: JiraProjectKey[];
  issues: JiraIssueSnapshot[];
  dependencies: DependencyEdge[];
  durationsByIssue: Record<JiraIssueKey, DurationDistribution>;
  deadline: IsoUtcTimestamp | null;
}

export interface GraphValidationIssue { code: 'DUPLICATE_ISSUE' | 'MISSING_ENDPOINT' | 'SELF_DEPENDENCY' | 'CYCLE' | 'MISSING_DURATION' | 'INVALID_DURATION' | 'INVALID_INPUT' | 'DURATION_UNCERTAINTY_NOT_MODELED'; issueKeys: JiraIssueKey[]; message: string }
export interface CpmNodeTiming { issueKey: JiraIssueKey; earliestStartDays: number; earliestFinishDays: number; latestStartDays: number; latestFinishDays: number; slackDays: number; critical: boolean }
export type CpmResultV1 =
  | { state: 'computed'; inputHash: Sha256Hex; algorithmVersion: string; projectDurationDays: number; deadlineMet: boolean | null; criticalPath: JiraIssueKey[]; nodeTimings: CpmNodeTiming[] }
  | { state: 'invalid-input'; inputHash: Sha256Hex; issues: GraphValidationIssue[] };
export interface MonteCarloPlanV1 { schemaVersion: '1.0.0'; inputHash: Sha256Hex; algorithmVersion: string; seed: number; runCount: 1000; deadline: IsoUtcTimestamp | null }
export interface PercentileEstimate { p50Days: number; p80Days: number; p95Days: number }
export interface MonteCarloResultV1 { state: 'computed' | 'invalid-input'; inputHash: Sha256Hex; resultHash: Sha256Hex; algorithmVersion: string; seed: number; runCount: 1000; completionDays: PercentileEstimate | null; deadlineSuccessProbability: number | null; validationIssues: GraphValidationIssue[] }

export interface QuantitativeAnalysisV1 {
  schemaVersion: '1.0.0'; algorithmVersion: string; state: 'complete' | 'partial' | 'empty' | 'invalid-input' | 'insufficient-evidence'; capturedAt: IsoUtcTimestamp;
  retrieval: { state: 'complete' | 'partial'; issueCount: number; pageCount: number; warning: string | null };
  inputHash: Sha256Hex; graph: { nodeCount: number; edgeCount: number; unrelatedLinkCount: number; externalDependencyCount: number; missingNodes: string[]; cycleComponents: string[][]; topologicalOrder: string[]; blastRadiusByIssue: Record<string, { upstream: number; downstream: number }> };
  cpm: CpmResultV1 | null; monteCarlo: MonteCarloResultV1 | null; validationIssues: GraphValidationIssue[];
  evidence: { issues: Array<{ id: string; key: string; projectKey: string; summary: string; estimateSeconds: number | null; durationSource: 'jira-original-estimate' | 'human-estimate' | 'synthetic-scenario' | 'missing'; durationDays: { optimisticDays: number; mostLikelyDays: number; pessimisticDays: number } | null; durationAssumptionId: string | null }>; dependencies: DependencyEdge[]; durationAssumptions: string[]; deadline: string | null; calendar: 'UTC business days, Monday-Friday, 8 hours per day; no holiday calendar'; durationConversion: 'Jira original estimate seconds ÷ 28,800 = business days; effort is treated as elapsed task duration without a resource calendar'; percentileMethod: 'nearest-rank: sorted[ceil(p*n)-1]' };
}

/** Resolver response envelope adds measured timing without contaminating pure engine output. */
export interface DecisionAnalysisResponseV1 extends QuantitativeAnalysisV1 {
  engineLatencyMs: number;
  phase3b?: { mode: 'sensitivity' | 'chaos' | 'feasibility' | 'receipt'; state: string; result: unknown; evaluated?: string[]; skipped?: string[]; skippedDetails?: Array<{ issueKey: string; reason: string }>; eligibleCount?: number; completion?: string; elapsedMs: number; verification?: { status: 'verified' | 'tampered' | 'invalid' | 'unsupported-version' | 'failed'; reason: string } };
  phase4a?: { state: string; result: unknown; elapsedMs: number };
  /** Evidence behind the recovery proposals. Their outcomes are in phase4a and the receipt in phase3b. */
  recovery?: import('./recovery').RecoveryPlan;
  /** Decision intelligence run, and the exact input it was run from, so a passport can carry both. */
  intelligence?: import('./intelligence').IntelligenceResult;
  intelligenceInput?: import('./intel-kernel').IntelligenceInput;
  /** Time still needed for open work. The fields above stay the total modeled schedule. */
  remaining?: import('./remaining').RemainingForecast;
  /** Present only for the bundled scenario. Live Jira responses never carry it. */
  evidenceSource?: 'synthetic-scenario';
}
