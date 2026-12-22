/**
 * Unified Release Dossier Orchestrator (Phase A — local, zero duplicate engines).
 *
 * Composes existing, verified services into ONE canonically SHA-256-bound dossier:
 *   1. Jira forecasting & Math Receipt (`DecisionAnalysisResponseV1`, `MathReceiptV1`)
 *   2. Confluence read-only evidence (`readConfluenceReleaseEvidence`, zero raw HTML)
 *   3. Recovery optimization summary (existing Release Rescue result, if present)
 *   4. Server-side multi-role governance (`getMultiRolePolicy` + `verifyMultiRoleAuditLedger`)
 *   5. Decision Immune & Continuous Assurance recheck state
 *   6. Decision Passport root digest (if created/verified in memory)
 *   7. The server's own release status (`getAuthoritativeReleaseStatus`, the same service and readers
 *      Rovo and MCP use). The dossier verdict never exceeds the server verdict, a server block blocks
 *      the dossier, and the server statusDigest is bound into dossierDigest.
 *
 * Security invariants:
 *   - Reuses existing `src/passport/canonical.ts` and `src/passport/sha256.ts` (zero duplicate crypto).
 *   - Zero-copy / bounded memory: retains only scalar identities, versions, counts, timestamps, and digests.
 *   - Fail-closed verdict: missing, stale, denied, synthetic, or conflicting evidence prevents
 *     `VERIFIED_RELEASE_DOSSIER`.
 *   - Never promotes UI-only advisory roles or synthetic scenarios to server authorization.
 *   - Always `executionAuthorized: false`.
 */
import { canonical } from '../../../../src/passport/canonical';
import { sha256Hex } from '../../../../src/passport/sha256';
import { calibrationReport } from '../../../../src/quant/calibration';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import { receiptSemanticDigest } from '../../../../src/receipt-equivalence';
import type { ImmuneState } from '../immune/coordinator';
import type { DecisionAnalysisResponseV1, HistoryAnalysis } from '../types';

export const RELEASE_DOSSIER_VERSION = 'king-unified-release-dossier.1.0.0' as const;
export const DEFAULT_DOSSIER_MAX_AGE_HOURS = 168;
export const DOSSIER_FUTURE_SKEW_MS = 5 * 60_000;

export type DossierVerdict =
  | 'VERIFIED_RELEASE_DOSSIER'
  | 'SYNTHETIC_DEMO_ONLY'
  | 'PARTIAL_UNVERIFIED'
  | 'BLOCKED_CONFLICT_OR_STALE';

export interface DossierConfluenceInput {
  ok: boolean;
  isLiveAtlassian?: boolean;
  tenantId?: string | null;
  pageId?: string | null;
  spaceId?: string | null;
  pageVersion?: number | null;
  updatedAt?: string | null;
  contentSha256?: string | null;
  fetchedAt?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface DossierGovernanceInput {
  policyConfigured: boolean;
  policyDigest?: string | null;
  policyRevision?: number | null;
  tenantId?: string | null;
  auditVerified: boolean;
  auditStatus?: 'verified' | 'requires-admin' | 'failed';
  auditSequence?: number | null;
  auditHeadHash?: string | null;
  /** Must come from server verification — never from a client-side role lens or advisory check. */
  serverAuthorizationVerified: boolean;
  /** Optional advisory state (informational only; never upgrades verdict). */
  advisoryMultiRoleAuthorized?: boolean;
  errorMessage?: string | null;
}

export interface DossierRecoveryInput {
  evaluated: boolean;
  planCount?: number;
  recommendedLabel?: string | null;
  policyOutcome?: string | null;
}

/** What the server's shared release-status service returned for the same caller and project. */
export interface DossierServerStatusInput {
  ok: boolean;
  projectKey?: string | null;
  verdict?: string | null;
  statusDigest?: string | null;
  jiraDigest?: string | null;
  /** Server receipt's semantic digest (src/receipt-equivalence.ts): same analysis, independent of capture time. */
  jiraSemanticDigest?: string | null;
  blockers?: string[];
  errorCode?: string | null;
  /** Set when the check could not run, e.g. the analysis spans several projects. */
  skippedReason?: string | null;
}

export interface DossierPassportInput {
  rootDigest: string | null;
  verdict?: string | null;
}

export interface BuildReleaseDossierInput {
  expectedTenant: string | null;
  nowIso: string;
  maxAgeHours?: number;
  isScenario: boolean;
  analysis: DecisionAnalysisResponseV1 | null;
  receipt: MathReceiptV1 | null;
  receiptVerified: boolean;
  immuneState: ImmuneState;
  recheckState: string | null;
  confluence: DossierConfluenceInput | null;
  recovery?: DossierRecoveryInput | null;
  governance: DossierGovernanceInput | null;
  passport?: DossierPassportInput | null;
  history?: HistoryAnalysis | null;
  serverStatus?: DossierServerStatusInput | null;
}

export interface DossierSourceSummary {
  id: 'jira' | 'confluence' | 'recovery' | 'governance' | 'immune' | 'passport' | 'history' | 'server';
  label: string;
  status: 'verified' | 'partial' | 'missing' | 'blocked' | 'synthetic';
  detail: string;
  digest: string | null;
  updatedAt: string | null;
}

export interface UnifiedReleaseDossierResult {
  version: typeof RELEASE_DOSSIER_VERSION;
  verdict: DossierVerdict;
  /** True ONLY when verdict === 'VERIFIED_RELEASE_DOSSIER'. */
  verified: boolean;
  /** Always false — this orchestrator never performs or authorizes writes. */
  executionAuthorized: false;
  /** Always false unless backed by actual server verification in a non-synthetic live run. */
  serverAuthorizationVerified: boolean;
  /** The server's verdict for the same project (null when not run, refused or synthetic). */
  serverVerdict: string | null;
  dossierDigest: string;
  generatedAt: string;
  sources: DossierSourceSummary[];
  blockers: string[];
  missing: string[];
  nextPhases: readonly string[];
}

export const NEXT_ROADMAP_PHASES = Object.freeze([
  'Phase D: Scheduled continuous monitoring triggers (requires separate manifest & security approval).',
  'Deferred: Adaptive 10,000-iteration Monte Carlo (stays at 1,000 iterations).',
] as const);

const HEX64 = /^[a-f0-9]{64}$/;

function isFresh(timestamp: string | null | undefined, nowMs: number, maxAgeHours: number): { fresh: boolean; reason?: string } {
  if (!timestamp) return { fresh: false, reason: 'missing timestamp' };
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms) || !Number.isFinite(nowMs)) return { fresh: false, reason: 'invalid timestamp' };
  if (ms > nowMs + DOSSIER_FUTURE_SKEW_MS) return { fresh: false, reason: 'timestamp in future beyond 5 min skew' };
  if (nowMs - ms > maxAgeHours * 3_600_000) return { fresh: false, reason: `${Math.floor((nowMs - ms) / 3_600_000)} h old (limit ${maxAgeHours})` };
  return { fresh: true };
}

/**
 * Computes a deterministic, canonically hashed, fail-closed Unified Release Dossier from actual
 * source responses. Zero network I/O; zero duplication of existing math or crypto engines.
 */
export function buildUnifiedReleaseDossier(input: BuildReleaseDossierInput): UnifiedReleaseDossierResult {
  const nowMs = Date.parse(input.nowIso);
  const maxAgeHours = input.maxAgeHours ?? DEFAULT_DOSSIER_MAX_AGE_HOURS;
  const tenant = input.expectedTenant?.trim() || null;
  const blockers: string[] = [];
  const missing: string[] = [];

  // 1. Jira forecast & Math Receipt
  const jiraInputHash = input.analysis?.inputHash && HEX64.test(input.analysis.inputHash) ? input.analysis.inputHash : null;
  const receiptHash = input.receipt?.mathematicalResultHash && HEX64.test(input.receipt.mathematicalResultHash) ? input.receipt.mathematicalResultHash : null;
  const graphHash = input.receipt?.graphSnapshotSha256 && HEX64.test(input.receipt.graphSnapshotSha256) ? input.receipt.graphSnapshotSha256 : null;
  const jiraCapturedAt = input.analysis?.capturedAt ?? null;
  const jiraFresh = isFresh(jiraCapturedAt, nowMs, maxAgeHours);
  const jiraComplete = input.analysis?.state === 'complete' && input.analysis?.retrieval?.state === 'complete';

  let jiraSource: DossierSourceSummary;
  if (input.isScenario) {
    jiraSource = {
      id: 'jira',
      label: 'Jira forecast & receipt',
      status: 'synthetic',
      detail: 'Synthetic scenario active — never counts as live Jira evidence.',
      digest: receiptHash ?? jiraInputHash,
      updatedAt: jiraCapturedAt,
    };
  } else if (!input.analysis) {
    missing.push('Jira live forecast & receipt not yet run.');
    jiraSource = { id: 'jira', label: 'Jira forecast & receipt', status: 'missing', detail: 'No live Jira forecast loaded.', digest: null, updatedAt: null };
  } else if (!jiraComplete || !jiraFresh.fresh || !jiraInputHash) {
    blockers.push(`Jira evidence not current (${!jiraComplete ? 'incomplete retrieval/analysis' : !jiraFresh.fresh ? jiraFresh.reason : 'missing inputHash'}).`);
    jiraSource = { id: 'jira', label: 'Jira forecast & receipt', status: 'blocked', detail: 'Incomplete, stale, or missing digest.', digest: jiraInputHash, updatedAt: jiraCapturedAt };
  } else if (!input.receiptVerified || !receiptHash) {
    missing.push('Verified Math Receipt not yet confirmed.');
    jiraSource = { id: 'jira', label: 'Jira forecast & receipt', status: 'partial', detail: 'Forecast complete; receipt verification still pending.', digest: jiraInputHash, updatedAt: jiraCapturedAt };
  } else {
    jiraSource = { id: 'jira', label: 'Jira forecast & receipt', status: 'verified', detail: 'Complete, fresh, receipt verified (asUser).', digest: receiptHash, updatedAt: jiraCapturedAt };
  }

  // 2. Confluence evidence (zero raw HTML; digest + version + freshness + tenant binding)
  const conf = input.confluence;
  let confSource: DossierSourceSummary;
  if (!conf) {
    missing.push('Confluence release evidence not yet read.');
    confSource = { id: 'confluence', label: 'Confluence evidence', status: 'missing', detail: 'Optional live page check not yet run.', digest: null, updatedAt: null };
  } else if (!conf.ok) {
    blockers.push(`Confluence evidence refused: ${conf.errorCode ?? 'UNVERIFIED'} ${conf.errorMessage ?? ''}`.trim());
    confSource = { id: 'confluence', label: 'Confluence evidence', status: 'blocked', detail: `${conf.errorCode ?? 'REFUSED'} — no evidence recorded.`, digest: null, updatedAt: null };
  } else {
    const confFresh = isFresh(conf.updatedAt, nowMs, maxAgeHours);
    const confHashValid = Boolean(conf.contentSha256 && HEX64.test(conf.contentSha256));
    if (tenant && conf.tenantId && conf.tenantId !== tenant) {
      blockers.push('Confluence tenantId does not match expected Jira tenant.');
      confSource = { id: 'confluence', label: 'Confluence evidence', status: 'blocked', detail: 'Cross-tenant mismatch rejected.', digest: null, updatedAt: conf.updatedAt ?? null };
    } else if (conf.isLiveAtlassian !== true || !confFresh.fresh || !confHashValid) {
      blockers.push(`Confluence evidence invalid (${!conf.isLiveAtlassian ? 'not live' : !confFresh.fresh ? confFresh.reason : 'invalid SHA-256'}).`);
      confSource = { id: 'confluence', label: 'Confluence evidence', status: 'blocked', detail: 'Not live, stale, or invalid digest.', digest: conf.contentSha256 ?? null, updatedAt: conf.updatedAt ?? null };
    } else {
      confSource = {
        id: 'confluence',
        label: 'Confluence evidence',
        status: 'verified',
        detail: `Page ${conf.pageId} v${conf.pageVersion ?? '?'} (space ${conf.spaceId ?? '?'}, asUser, SHA-256 only).`,
        digest: conf.contentSha256 ?? null,
        updatedAt: conf.updatedAt ?? null,
      };
    }
  }

  // 3. Recovery optimization (informational summary; reuses Release Rescue)
  const recovery = input.recovery;
  const recoverySource: DossierSourceSummary = recovery?.evaluated
    ? {
        id: 'recovery',
        label: 'Recovery optimization',
        status: 'partial',
        detail: `${recovery.planCount ?? 0} plan(s) evaluated${recovery.recommendedLabel ? ` · ${recovery.recommendedLabel}` : ''}${recovery.policyOutcome ? ` (${recovery.policyOutcome})` : ''}.`,
        digest: null,
        updatedAt: null,
      }
    : { id: 'recovery', label: 'Recovery optimization', status: 'missing', detail: 'Release Rescue not yet run.', digest: null, updatedAt: null };

  // 4. Server-side multi-role governance & audit chain (NEVER promotes client advisory!)
  const gov = input.governance;
  let govSource: DossierSourceSummary;
  if (!gov) {
    missing.push('Server-side multi-role governance check not yet run.');
    govSource = { id: 'governance', label: 'Multi-role governance', status: 'missing', detail: 'Policy and audit chain not yet read.', digest: null, updatedAt: null };
  } else if (gov.errorMessage) {
    blockers.push(`Governance read failed: ${gov.errorMessage}`);
    govSource = { id: 'governance', label: 'Multi-role governance', status: 'blocked', detail: gov.errorMessage, digest: null, updatedAt: null };
  } else if (tenant && gov.tenantId && gov.tenantId !== tenant) {
    blockers.push('Governance tenantId does not match expected Jira tenant.');
    govSource = { id: 'governance', label: 'Multi-role governance', status: 'blocked', detail: 'Cross-tenant mismatch rejected.', digest: null, updatedAt: null };
  } else if (gov.auditStatus === 'requires-admin') {
    missing.push('Multi-role audit-chain verification requires global Jira administrator permission.');
    if (!gov.policyConfigured) missing.push('No server-side multi-role policy is configured for this site.');
    govSource = {
      id: 'governance',
      label: 'Multi-role governance',
      status: 'partial',
      detail: `${gov.policyConfigured ? `Policy rev ${gov.policyRevision ?? '?'} loaded` : 'No policy configured'}; audit verification requires global Jira administrator permission.`,
      digest: gov.policyDigest ?? null,
      updatedAt: null,
    };
  } else if (!gov.auditVerified) {
    blockers.push('Multi-role audit chain failed verification or was incomplete.');
    govSource = { id: 'governance', label: 'Multi-role governance', status: 'blocked', detail: 'Audit chain not verified.', digest: gov.auditHeadHash ?? null, updatedAt: null };
  } else if (!gov.policyConfigured) {
    missing.push('No server-side multi-role policy is configured for this site.');
    govSource = {
      id: 'governance',
      label: 'Multi-role governance',
      status: 'partial',
      detail: `Audit chain verified (${gov.auditSequence ?? 0} events); no policy configured.`,
      digest: gov.auditHeadHash ?? null,
      updatedAt: null,
    };
  } else if (!gov.serverAuthorizationVerified) {
    missing.push('Server-verified multi-role approvals are not yet satisfied (UI advisory checks do not count).');
    govSource = {
      id: 'governance',
      label: 'Multi-role governance',
      status: 'partial',
      detail: `Policy rev ${gov.policyRevision ?? '?'} loaded; audit verified (${gov.auditSequence ?? 0} events); server sign-offs pending.`,
      digest: gov.policyDigest ?? gov.auditHeadHash ?? null,
      updatedAt: null,
    };
  } else {
    govSource = {
      id: 'governance',
      label: 'Multi-role governance',
      status: 'verified',
      detail: `Policy rev ${gov.policyRevision ?? '?'} · audit verified (${gov.auditSequence ?? 0} events) · server approvals verified.`,
      digest: gov.policyDigest ?? gov.auditHeadHash ?? null,
      updatedAt: null,
    };
  }

  // 5. Decision Immune & Continuous Assurance
  let immuneSource: DossierSourceSummary;
  if (input.isScenario) {
    immuneSource = { id: 'immune', label: 'Decision Immune & Assurance', status: 'synthetic', detail: `State: ${input.immuneState} (synthetic).`, digest: null, updatedAt: null };
  } else if (['evidence-invalidated', 'error-or-timeout', 'no-safe-recommendation'].includes(input.immuneState) || input.recheckState === 'withdrawn' || input.recheckState === 'exhausted') {
    blockers.push(`Decision Immune / Assurance blocked (${input.immuneState}${input.recheckState ? ` / recheck ${input.recheckState}` : ''}).`);
    immuneSource = { id: 'immune', label: 'Decision Immune & Assurance', status: 'blocked', detail: `${input.immuneState}${input.recheckState ? ` · recheck ${input.recheckState}` : ''}.`, digest: null, updatedAt: null };
  } else if (input.immuneState === 'healthy') {
    immuneSource = { id: 'immune', label: 'Decision Immune & Assurance', status: 'verified', detail: `healthy${input.recheckState ? ` · recheck ${input.recheckState}` : ''}.`, digest: receiptHash, updatedAt: jiraCapturedAt };
  } else {
    missing.push(`Decision Immune state is "${input.immuneState}" (not healthy).`);
    immuneSource = { id: 'immune', label: 'Decision Immune & Assurance', status: 'partial', detail: `State: ${input.immuneState}.`, digest: null, updatedAt: null };
  }

  // 6. Decision Passport (optional in-memory binding)
  const pp = input.passport;
  const passportDigest = pp?.rootDigest && HEX64.test(pp.rootDigest) ? pp.rootDigest : null;
  const passportSource: DossierSourceSummary = passportDigest
    ? { id: 'passport', label: 'Decision Passport', status: pp?.verdict === 'ACCEPTED' || pp?.verdict === 'ACCEPTED_WITH_LIMITS' ? 'verified' : 'partial', detail: `Root ${passportDigest.slice(0, 16)}…${pp?.verdict ? ` · ${pp.verdict}` : ''}`, digest: passportDigest, updatedAt: null }
    : { id: 'passport', label: 'Decision Passport', status: 'missing', detail: 'Not yet generated in memory.', digest: null, updatedAt: null };

  // 7. Historical forecasting, scope-change & multi-release calibration (Phase C, optional read-only)
  const hist = input.history ?? null;
  let histSource: DossierSourceSummary;
  let histBinding: {
    state: string;
    forecastDigest: string | null;
    accuracyDigest: string | null;
    usableReleases: number;
    completedIssues: number;
    calibrationState: 'reported' | 'withheld';
    miscalibratedMethods: string[];
    netVersionScopeDelta: number | null;
  } | null = null;
  if (!hist) {
    histSource = { id: 'history', label: 'Historical forecasting & calibration', status: 'missing', detail: 'Delivery history not yet read.', digest: null, updatedAt: null };
  } else {
    const isHistSynthetic = hist.evidenceSource === 'synthetic-scenario' || input.isScenario;
    const calMethods = (['estimate', 'cycleTime', 'throughput', 'hybrid'] as const);
    // A truncated history read never yields a calibration claim (the server withholds it the same way).
    const reports: Partial<Record<(typeof calMethods)[number], ReturnType<typeof calibrationReport>>> = hist.retrieval.state !== 'complete'
      ? {}
      : hist.calibration?.reports ?? Object.fromEntries(
        calMethods.map((m) => [m, calibrationReport(hist.accuracy, m, isHistSynthetic ? 'synthetic' : 'jira')]),
      );
    const reportedMethods = calMethods.filter((m) => reports[m]?.state === 'reported');
    const miscalibratedMethods = isHistSynthetic
      ? []
      : calMethods.filter((m) => reports[m]?.state === 'reported' && reports[m]!.coverage.some((c) => c.verdict !== 'consistent'));
    const calibrationState: 'reported' | 'withheld' = reportedMethods.length > 0 ? 'reported' : 'withheld';
    const forecastDigest = hist.forecast.digest && HEX64.test(hist.forecast.digest) ? hist.forecast.digest : null;
    const accuracyDigest = hist.accuracy.digest && HEX64.test(hist.accuracy.digest) ? hist.accuracy.digest : null;
    const completedIssues = hist.forecast.coverage.completed;
    const usableReleases = hist.accuracy.releases.usable;
    const computedCount = (['cycleTime', 'throughput', 'hybrid'] as const).filter((m) => hist.forecast.methods[m].state === 'computed').length;
    const scopeDelta = hist.scopeChange?.netVersionScopeDeltaInWindow ?? null;
    const scopeNote = scopeDelta !== null ? ` · scope Δ ${scopeDelta >= 0 ? '+' : ''}${scopeDelta}` : '';

    histBinding = {
      state: isHistSynthetic ? 'synthetic' : hist.retrieval.state === 'complete' ? (computedCount || hist.accuracy.state === 'computed' ? 'computed' : 'insufficient-evidence') : 'partial',
      forecastDigest,
      accuracyDigest,
      usableReleases,
      completedIssues,
      calibrationState,
      miscalibratedMethods,
      netVersionScopeDelta: scopeDelta,
    };

    if (isHistSynthetic) {
      histSource = {
        id: 'history',
        label: 'Historical forecasting & calibration',
        status: 'synthetic',
        detail: `Synthetic history (${completedIssues} finished, ${usableReleases}/${hist.accuracy.releases.found} releases${scopeNote}) — never counts as live accuracy.`,
        digest: accuracyDigest ?? forecastDigest,
        updatedAt: hist.capturedAt,
      };
    } else if (miscalibratedMethods.length > 0) {
      histSource = {
        id: 'history',
        label: 'Historical forecasting & calibration',
        status: 'partial',
        detail: `Miscalibration detected (${miscalibratedMethods.join(', ')}) over ${usableReleases} releases${scopeNote}. Review deadline ranges.`,
        digest: accuracyDigest ?? forecastDigest,
        updatedAt: hist.capturedAt,
      };
    } else if (hist.retrieval.state !== 'complete' || (computedCount === 0 && hist.accuracy.state !== 'computed')) {
      missing.push(hist.retrieval.warning ?? hist.accuracy.reason ?? 'Insufficient live Jira historical evidence for forecasting/calibration.');
      histSource = {
        id: 'history',
        label: 'Historical forecasting & calibration',
        status: 'partial',
        detail: `Abstained (${completedIssues} finished, ${usableReleases}/${hist.accuracy.releases.found} releases, calibration withheld${scopeNote}).`,
        digest: forecastDigest,
        updatedAt: hist.capturedAt,
      };
    } else {
      histSource = {
        id: 'history',
        label: 'Historical forecasting & calibration',
        status: calibrationState === 'reported' ? 'verified' : 'partial',
        detail: `${computedCount}/3 methods computed · ${usableReleases}/${hist.accuracy.releases.found} releases · calibration ${calibrationState}${scopeNote}.`,
        digest: accuracyDigest ?? forecastDigest,
        updatedAt: hist.capturedAt,
      };
    }
  }

  // 8. Server release status (shared with Rovo & MCP). Binds the page's verdict to the server's.
  const srv = input.isScenario ? null : input.serverStatus ?? null;
  const srvDigest = srv?.ok && srv.statusDigest && HEX64.test(srv.statusDigest) ? srv.statusDigest : null;
  const srvJira = srv?.ok && srv.jiraDigest && HEX64.test(srv.jiraDigest) ? srv.jiraDigest : null;
  const srvSemantic = srv?.ok && srv.jiraSemanticDigest && HEX64.test(srv.jiraSemanticDigest) ? srv.jiraSemanticDigest : null;
  // Parity is semantic: the same inputs, versions, graph and result, ignoring only when Jira was read. The page's
  // and the server's receipt hashes still differ whenever the reads differ in time; both stay unchanged and bound
  // into the dossier digest as integrity records. An exact hash match also counts (the same capture).
  const pageSemantic = receiptHash ? receiptSemanticDigest(input.receipt) : null;
  const sameCapture = receiptHash !== null && srvJira !== null && srvJira === receiptHash;
  const sameAnalysis = sameCapture || (pageSemantic !== null && srvSemantic !== null && pageSemantic === srvSemantic);
  const parityComparable = sameCapture || (pageSemantic !== null && srvSemantic !== null);
  let serverSource: DossierSourceSummary;
  if (input.isScenario) {
    serverSource = { id: 'server', label: 'Server release status (Rovo/MCP parity)', status: 'synthetic', detail: 'Not run for a synthetic scenario.', digest: null, updatedAt: null };
  } else if (!srv) {
    missing.push('Server release-status check not yet run.');
    serverSource = { id: 'server', label: 'Server release status (Rovo/MCP parity)', status: 'missing', detail: 'Not yet run.', digest: null, updatedAt: null };
  } else if (srv.skippedReason) {
    missing.push(srv.skippedReason);
    serverSource = { id: 'server', label: 'Server release status (Rovo/MCP parity)', status: 'missing', detail: srv.skippedReason, digest: null, updatedAt: null };
  } else if (!srv.ok || !srvDigest) {
    blockers.push(`Server release status refused: ${srv.errorCode ?? 'UNVERIFIED'}.`);
    serverSource = { id: 'server', label: 'Server release status (Rovo/MCP parity)', status: 'blocked', detail: `${srv.errorCode ?? 'REFUSED'} — the server did not vouch for this dossier.`, digest: null, updatedAt: null };
  } else if (srv.verdict === 'BLOCKED_CONFLICT_OR_STALE') {
    blockers.push(`Server release status blocked: ${srv.blockers?.[0] ?? 'conflicting or stale evidence'}`);
    serverSource = { id: 'server', label: 'Server release status (Rovo/MCP parity)', status: 'blocked', detail: `Server verdict ${srv.verdict} for ${srv.projectKey ?? '?'}.`, digest: srvDigest, updatedAt: null };
  } else if (receiptHash && srvJira && parityComparable && !sameAnalysis) {
    missing.push('The server re-read gave a different analysis (Jira changed since this page read it, or this page used other inputs such as your own estimates). Rerun the analysis to compare again.');
    serverSource = { id: 'server', label: 'Server release status (Rovo/MCP parity)', status: 'partial', detail: `Server verdict ${srv.verdict}; the server's analysis differs from this page's.`, digest: srvDigest, updatedAt: null };
  } else if (receiptHash && srvJira && !parityComparable) {
    missing.push('The server did not return a comparable receipt, so this page cannot confirm it matches.');
    serverSource = { id: 'server', label: 'Server release status (Rovo/MCP parity)', status: 'partial', detail: `Server verdict ${srv.verdict}; analysis match not confirmed.`, digest: srvDigest, updatedAt: null };
  } else {
    const matchNote = receiptHash && srvJira ? (sameCapture ? ' Same receipt.' : ' Same analysis as this page (read at a different time).') : '';
    serverSource = {
      id: 'server',
      label: 'Server release status (Rovo/MCP parity)',
      status: srv.verdict === 'VERIFIED_RELEASE_STATUS' && srvJira !== null && sameAnalysis ? 'verified' : 'partial',
      detail: `Server verdict ${srv.verdict} for ${srv.projectKey ?? '?'} (same service as Rovo and MCP).${matchNote}`,
      digest: srvDigest,
      updatedAt: null,
    };
  }

  // Canonical SHA-256 dossier digest binding every source identity, version, digest, and timestamp.
  const dossierDigest = sha256Hex(canonical({
    version: RELEASE_DOSSIER_VERSION,
    tenantId: tenant,
    isScenario: input.isScenario,
    jira: { inputHash: jiraInputHash, receiptHash, graphHash, capturedAt: jiraCapturedAt },
    confluence: conf?.ok ? { pageId: conf.pageId ?? null, spaceId: conf.spaceId ?? null, pageVersion: conf.pageVersion ?? null, contentSha256: conf.contentSha256 ?? null, updatedAt: conf.updatedAt ?? null } : null,
    governance: gov ? { policyDigest: gov.policyDigest ?? null, auditHeadHash: gov.auditHeadHash ?? null, auditSequence: gov.auditSequence ?? null, serverAuthorizationVerified: gov.serverAuthorizationVerified } : null,
    immune: { state: input.immuneState, recheckState: input.recheckState },
    passport: { rootDigest: passportDigest },
    history: histBinding,
    server: srv ? { ok: srv.ok, verdict: srv.ok ? srv.verdict ?? null : null, statusDigest: srvDigest, skipped: Boolean(srv.skippedReason), analysisMatch: receiptHash && srvJira ? (sameCapture ? 'same-receipt' : sameAnalysis ? 'same-analysis' : parityComparable ? 'different' : 'unconfirmed') : null } : null,
  }));

  const serverAuth = !input.isScenario && Boolean(gov?.serverAuthorizationVerified) && blockers.length === 0 && jiraSource.status === 'verified';
  let verdict: DossierVerdict;
  if (input.isScenario) verdict = 'SYNTHETIC_DEMO_ONLY';
  else if (blockers.length > 0) verdict = 'BLOCKED_CONFLICT_OR_STALE';
  else if (
    jiraSource.status === 'verified' &&
    confSource.status === 'verified' &&
    govSource.status === 'verified' &&
    immuneSource.status === 'verified' &&
    serverSource.status === 'verified' &&
    serverAuth
  ) {
    verdict = 'VERIFIED_RELEASE_DOSSIER';
  } else {
    verdict = 'PARTIAL_UNVERIFIED';
  }

  return {
    version: RELEASE_DOSSIER_VERSION,
    verdict,
    verified: verdict === 'VERIFIED_RELEASE_DOSSIER',
    executionAuthorized: false,
    serverAuthorizationVerified: serverAuth,
    serverVerdict: srv?.ok && !srv.skippedReason ? srv.verdict ?? null : null,
    dossierDigest,
    generatedAt: input.nowIso,
    sources: [jiraSource, confSource, recoverySource, govSource, immuneSource, passportSource, histSource, serverSource],
    blockers,
    missing,
    nextPhases: NEXT_ROADMAP_PHASES,
  };
}
