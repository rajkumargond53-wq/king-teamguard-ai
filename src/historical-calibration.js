import { CALIBRATION_VERSION, calibrationReport } from './quant/runtime/calibration.js';

/**
 * Phase C: Historical Forecasting, Scope-Change Summary & Multi-Release Calibration.
 *
 * Reuses the existing, byte-locked engines (`src/quant/history.ts`, `src/quant/backtest.ts`)
 * and `src/quant/calibration.ts` (`calibrationReport`) — ZERO duplicate math, ZERO lowered
 * thresholds, ZERO fabricated history or accuracy, and ZERO edits to locked engines.
 *
 * Memory & security invariants:
 *   - Single-pass O(N) scalar scope-change summary; retains ZERO raw Jira titles, descriptions,
 *     or HTML.
 *   - Strictly respects `asOfIso` cutoff so future events never leak into past counts.
 *   - Distinguishes `'jira'` vs `'synthetic'` sources unconditionally; synthetic history is
 *     never treated as live accuracy or live miscalibration risk.
 *   - Preserves existing 1,000-iteration Monte Carlo run count.
 */
export const HISTORICAL_METHODS = Object.freeze(['estimate', 'cycleTime', 'throughput', 'hybrid']);
export const DEFAULT_SCOPE_WINDOW_WEEKS = 26;
const WEEK_MS = 7 * 86_400_000;
const HEX64_RE = /^[a-f0-9]{64}$/;

/**
 * Compute bounded, leakage-free scope-change counts from already-fetched Jira history issues.
 * Zero raw text retained; events after `asOfIso` are ignored.
 */
export function summarizeScopeChanges(issues, asOfIso, windowWeeks = DEFAULT_SCOPE_WINDOW_WEEKS) {
  const asOfMs = Date.parse(asOfIso);
  const validAsOf = Number.isFinite(asOfMs);
  const windowStartMs = validAsOf ? asOfMs - windowWeeks * WEEK_MS : NaN;
  const list = Array.isArray(issues) ? issues : [];

  let issuesWithVersionEvents = 0;
  let versionAdditionsInWindow = 0;
  let versionRemovalsInWindow = 0;
  let createdInWindow = 0;
  let incompleteHistories = 0;
  let totalVersionChanges = 0;

  for (const issue of list) {
    if (!issue || typeof issue !== 'object') continue;
    if (issue.historyComplete === false) incompleteHistories += 1;
    const createdMs = typeof issue.created === 'string' ? Date.parse(issue.created) : NaN;
    if (validAsOf && Number.isFinite(createdMs) && createdMs >= windowStartMs && createdMs <= asOfMs) {
      createdInWindow += 1;
    }
    const events = Array.isArray(issue.versionEvents) ? issue.versionEvents : [];
    let sawEvent = false;
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue;
      const atMs = typeof ev.at === 'string' ? Date.parse(ev.at) : NaN;
      if (!validAsOf || !Number.isFinite(atMs) || atMs > asOfMs) continue;
      sawEvent = true;
      totalVersionChanges += 1;
      if (atMs >= windowStartMs) {
        if (ev.added) versionAdditionsInWindow += 1;
        if (ev.removed) versionRemovalsInWindow += 1;
      }
    }
    if (sawEvent) issuesWithVersionEvents += 1;
  }

  return {
    windowWeeks,
    issuesRead: list.length,
    issuesWithVersionEvents,
    totalVersionChanges,
    versionAdditionsInWindow,
    versionRemovalsInWindow,
    netVersionScopeDeltaInWindow: versionAdditionsInWindow - versionRemovalsInWindow,
    createdInWindow,
    incompleteHistories,
  };
}

/**
 * Run existing `calibrationReport` across all scored methods without recomputing forecasts
 * or lowering `BACKTEST_RULES.calibrationReleases`.
 */
export const PARTIAL_RETRIEVAL_REASON = 'Jira returned only part of the history, so calibration is withheld: releases missing issues would bias coverage.';

/**
 * `retrievalComplete: false` withholds every method. The backtest abstains per release for issues whose
 * change history is incomplete, but it cannot see issues the read never returned, so a truncated read
 * must not produce a calibration (or miscalibration) claim.
 */
export function buildCalibrationBundle({ accuracy, evidenceSource, methods = HISTORICAL_METHODS, retrievalComplete = true }) {
  const source = evidenceSource === 'synthetic-scenario' ? 'synthetic' : 'jira';
  const reports = {};
  const reportedMethods = [];
  const withheldMethods = [];
  const miscalibratedMethods = [];

  for (const method of methods) {
    if (!accuracy || retrievalComplete !== true) {
      withheldMethods.push(method);
      continue;
    }
    const report = calibrationReport(accuracy, method, source);
    reports[method] = report;
    if (report.state === 'reported') {
      reportedMethods.push(method);
      if (report.coverage.some((item) => item.verdict !== 'consistent')) {
        miscalibratedMethods.push(method);
      }
    } else {
      withheldMethods.push(method);
    }
  }

  return {
    algorithmVersion: CALIBRATION_VERSION,
    source,
    isSynthetic: source === 'synthetic',
    state: reportedMethods.length > 0 ? 'reported' : 'withheld',
    reportedMethods,
    withheldMethods,
    miscalibratedMethods,
    anyMiscalibrated: miscalibratedMethods.length > 0,
    withheldReason: retrievalComplete !== true ? PARTIAL_RETRIEVAL_REASON : null,
    reports,
  };
}

/**
 * Compact, bounded, zero-PII historical forecasting & calibration summary for the shared
 * UI / Rovo / MCP release-status service. Omits raw issue lists and Jira text.
 */
export function summarizeHistoryForStatus(historyData) {
  if (!historyData || !historyData.forecast || !historyData.accuracy) {
    return {
      state: 'missing',
      evidenceSource: null,
      capturedAt: null,
      retrievalState: null,
      issueCount: 0,
      runCount: 0,
      completedIssues: 0,
      usableReleases: 0,
      foundReleases: 0,
      forecastDigest: null,
      accuracyDigest: null,
      calibrationState: 'withheld',
      calibrationVersion: CALIBRATION_VERSION,
      miscalibratedMethods: [],
      computedMethods: [],
      withheldMethods: ['cycleTime', 'throughput', 'hybrid'],
      methods: {},
      backtestScores: {},
      scopeChange: null,
      abstentionReason: 'Historical delivery data has not been read.',
      limitations: ['Past accuracy is never fabricated when history is unavailable.'],
    };
  }

  const { evidenceSource, capturedAt, retrieval, forecast, accuracy, scopeChange = null } = historyData;
  const isSynthetic = evidenceSource === 'synthetic-scenario';
  const calibration = historyData.calibration ?? buildCalibrationBundle({ accuracy, evidenceSource, retrievalComplete: retrieval?.state === 'complete' });
  const forecastMethods = ['cycleTime', 'throughput', 'hybrid'];
  const computedMethods = [];
  const withheldMethods = [];
  const methods = {};

  for (const method of forecastMethods) {
    const m = forecast.methods?.[method];
    if (m?.state === 'computed' && m.completionDays) {
      computedMethods.push(method);
      methods[method] = {
        state: 'computed',
        p50Days: m.completionDays.p50Days,
        p80Days: m.completionDays.p80Days,
        p95Days: m.completionDays.p95Days,
        deadlineProbability: m.deadlineProbability ?? null,
        completed: m.sample?.completed ?? 0,
        unfinished: m.sample?.unfinished ?? 0,
      };
    } else {
      withheldMethods.push(method);
      methods[method] = {
        state: 'withheld',
        reason: m?.reason ?? 'Insufficient historical evidence.',
        completed: m?.sample?.completed ?? 0,
        unfinished: m?.sample?.unfinished ?? 0,
      };
    }
  }

  const backtestScores = {};
  for (const method of HISTORICAL_METHODS) {
    const score = accuracy.scores?.[method];
    if (!score) continue;
    const p80 = score.coverage?.find((item) => item.level === 0.8) ?? null;
    const meanBrier = Array.isArray(score.brier) && score.brier.length > 0
      ? score.brier.reduce((sum, item) => sum + item.score, 0) / score.brier.length
      : null;
    backtestScores[method] = {
      cases: score.cases,
      maeDays: score.maeDays,
      medianAbsoluteErrorDays: score.medianAbsoluteErrorDays,
      biasDays: score.biasDays,
      meanBrier,
      p80Inside: p80?.inside ?? null,
      calibrationState: calibration.reports?.[method]?.state ?? 'withheld',
      miscalibrated: calibration.miscalibratedMethods.includes(method),
    };
  }

  const forecastDigest = typeof forecast.digest === 'string' && HEX64_RE.test(forecast.digest) ? forecast.digest : null;
  const accuracyDigest = typeof accuracy.digest === 'string' && HEX64_RE.test(accuracy.digest) ? accuracy.digest : null;

  let state;
  let abstentionReason = null;
  if (isSynthetic) {
    state = 'synthetic';
    abstentionReason = 'Synthetic history demonstrates the check and says nothing about real forecast accuracy.';
  } else if (retrieval?.state !== 'complete') {
    state = 'partial';
    abstentionReason = retrieval?.warning ?? 'Jira returned only part of the history, so open scope and historical forecasts abstain.';
  } else if (computedMethods.length === 0 && accuracy.state !== 'computed') {
    state = 'insufficient-evidence';
    abstentionReason = accuracy.reason ?? 'Insufficient usable Jira historical evidence for forecasting or backtesting.';
  } else {
    state = 'computed';
  }

  return {
    state,
    evidenceSource,
    capturedAt: capturedAt ?? null,
    retrievalState: retrieval?.state ?? null,
    issueCount: retrieval?.issueCount ?? 0,
    runCount: forecast.runCount ?? 1000,
    completedIssues: forecast.coverage?.completed ?? 0,
    usableReleases: accuracy.releases?.usable ?? 0,
    foundReleases: accuracy.releases?.found ?? 0,
    forecastDigest,
    accuracyDigest,
    calibrationState: calibration.state,
    calibrationVersion: calibration.algorithmVersion,
    miscalibratedMethods: isSynthetic ? [] : calibration.miscalibratedMethods,
    computedMethods,
    withheldMethods,
    methods,
    backtestScores,
    scopeChange: scopeChange ?? null,
    abstentionReason,
    limitations: [
      ...(Array.isArray(accuracy.limitations) ? accuracy.limitations.slice(0, 4) : []),
      ...(isSynthetic ? ['Synthetic history never counts as live Jira accuracy or calibration.'] : []),
    ],
  };
}
