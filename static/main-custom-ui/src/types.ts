export type Project = {
  id: string;
  key: string;
  name: string;
  projectTypeKey: string;
  avatarUrl: string | null;
};

export type IssueLink = { type: string; direction: 'inward' | 'outward'; issueKey: string; summary: string };

export type JiraIssue = {
  id: string;
  key: string;
  summary: string;
  projectKey: string;
  status: string;
  statusCategory: string;
  priority: string;
  issueType: string;
  assignee: string | null;
  dueDate: string | null;
  created: string | null;
  resolved: string | null;
  links: IssueLink[];
};

export type ApiFailure = { code: string; message: string; retryable: boolean };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiFailure };
export type RetrievalState = 'complete' | 'partial' | 'empty';
export type PaginationWarning = 'REPEATED_TOKEN' | 'PAGE_LIMIT_REACHED' | 'MISSING_NEXT_PAGE_TOKEN';
export type IssuePage = {
  issues: JiraIssue[];
  pageIndex: number;
  pageSize: number;
  retrievalState: RetrievalState;
  hasMore: boolean;
  nextPageToken: string | null;
  paginationWarning: PaginationWarning | null;
};
export type ProjectPage = {
  projects: Project[];
  total: number | null;
  startAt: number;
  hasMore: boolean;
  nextStartAt: number | null;
  pageLimitReached: boolean;
};
export type DataSource = 'live' | 'demo' | 'scenario';
/** Bundled synthetic release. It is never Jira evidence. */
export type Scenario = { id: string; projectKey: string; title: string; story: string; capturedAt: string; deadline: string; targetProbability: number; optionalIssueKeys: string[]; confirmedOverlaps?: ConfirmedOverlap[]; issues: JiraIssue[] };
export type { DecisionAnalysisResponseV1, QuantitativeAnalysisV1 } from '../../../src/quant/contracts';

export type DurationAssumptionInput = {
  issueKey: string;
  optimisticDays: number;
  mostLikelyDays: number;
  pessimisticDays: number;
};
export type { RecoveryOptions } from '../../../src/quant/recovery';
import type { ConfirmedOverlap } from '../../../src/quant/gate';
export type { ConfirmedOverlap };
import type { PlanRecord } from '../../../src/governance/plan-approvals';
/** A saved plan as the server describes it to the current viewer. */
export type PlanView = PlanRecord & { required: 1 | 2; viewer: { isProposer: boolean; canApprove: boolean; canReject: boolean; blockedReason: string | null } };

/** Forecasts from past work. Kept apart from the analysis and its receipts. */
export interface HistoryScopeChange {
  windowWeeks: number;
  issuesRead: number;
  issuesWithVersionEvents: number;
  totalVersionChanges: number;
  versionAdditionsInWindow: number;
  versionRemovalsInWindow: number;
  netVersionScopeDeltaInWindow: number;
  createdInWindow: number;
  incompleteHistories: number;
}
export interface HistoryCalibrationBundle {
  algorithmVersion: string;
  source: 'jira' | 'synthetic';
  isSynthetic: boolean;
  state: 'reported' | 'withheld';
  reportedMethods: Array<import('../../../src/quant/history').Method>;
  withheldMethods: Array<import('../../../src/quant/history').Method>;
  miscalibratedMethods: Array<import('../../../src/quant/history').Method>;
  anyMiscalibrated: boolean;
  reports: Partial<Record<import('../../../src/quant/history').Method, import('../../../src/quant/calibration').CalibrationReport>>;
}
export interface HistoryAnalysis {
  evidenceSource: 'jira-history' | 'synthetic-scenario'; capturedAt: string; deadline: string | null; elapsedMs: number;
  retrieval: { state: 'complete' | 'partial'; issueCount: number; pageCount: number; warning: string | null };
  forecast: import('../../../src/quant/history').HistoryForecast;
  accuracy: import('../../../src/quant/backtest').BacktestResult;
  calibration?: HistoryCalibrationBundle;
  scopeChange?: HistoryScopeChange;
}
export type PlanCheck = { current: boolean; reason: string; checkedAt: string; changes?: string[] };
export type OutcomeCheck = { observedAt: string; retrieval: HistoryAnalysis['retrieval']; verification: { status: string; reason: string }; outcome: import('../../../src/quant/outcome').ObservedOutcome | null };
export type CrossProjectCheck = { evidenceSource: 'jira' | 'synthetic-scenario'; capturedAt: string; warnings: string[]; result: import('../../../src/quant/cross-project').CrossResult };

/** One answer of the administrator performance check. Every figure describes invented data on the real host. */
/** One engine scale check run (src/scenario/engine-scale-benchmark.js). Synthetic estimates; no Jira data. */
export interface EngineScaleRun {
  size: number; synthetic: true; scope: string; edges: number; state: string;
  cpmDays: number | null; criticalPathLength: number | null; p50Days: number | null; p80Days: number | null; p95Days: number | null; draws: number | null;
  validationCodes: string[]; inputHash: string | null; monteCarloHash: string | null;
  timingsMs: { buildInput: number; engine: number; total: number }; rssMb: number;
}

export interface BenchmarkRun {
  size: number; state: 'complete' | 'stopped'; stoppedAt: string | null; budgetMs: number; synthetic: true;
  totalMs: number; beforeMs: number; referenceMs: number; stages: Record<string, number>; cpuMs: number; rssMb: number; heapMb: number; responseBytes: number;
  decision: string | null; plans: number; eligible: number; stressScenarios: number; changesSearched: number; resultDigest: string | null;
}
