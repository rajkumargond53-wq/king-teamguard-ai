import { describe, expect, it } from 'vitest';
import {
  buildCalibrationBundle,
  summarizeHistoryForStatus,
  summarizeScopeChanges,
} from '../../../../src/historical-calibration.js';
import { getAuthoritativeReleaseStatus } from '../../../../src/release-status.js';
import {
  BACKTEST_RULES,
  HORIZONS,
  backtest,
  scoreCases,
  type BacktestCase,
  type BacktestResult,
  type Release,
} from '../../../../src/quant/backtest';
import { forecastFromHistory, type HistoryIssue } from '../../../../src/quant/history';
import { scenarioHistory } from '../../../../src/scenario/release-history.js';
import { buildUnifiedReleaseDossier } from '../dossier/release-dossier';
import type { DecisionAnalysisResponseV1, HistoryAnalysis } from '../types';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';

const NOW_ISO = '2026-12-20T14:00:00.000Z';
const AS_OF = '2026-03-02T09:00:00.000Z';
const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const H3 = 'c'.repeat(64);
const H4 = 'd'.repeat(64);

function makeOptimisticBacktest(count: number): BacktestResult {
  // Every actual finish is 3× larger than the promised P95 so exact binomial rejects coverage as too-narrow.
  const cases: BacktestCase[] = Array.from({ length: count }, (_, i) => ({
    release: `REL-${i + 1}`,
    cutoff: '2026-01-05',
    openIssues: 4,
    actualDays: 30,
    withheld: {},
    predictions: {
      hybrid: {
        p50Days: 5,
        p80Days: 8,
        p95Days: 10,
        withinHorizon: HORIZONS.map(() => 0.9),
      },
    },
  }));
  return {
    algorithmVersion: 'king-backtest.1.0.0',
    state: 'computed',
    reason: null,
    releases: { found: count, usable: count, skipped: [] },
    cases,
    scores: { hybrid: scoreCases(cases, 'hybrid') },
    comparison: null,
    calibration: { state: 'reported', reason: `Coverage uses ${count} releases.` },
    limitations: ['Synthetic test fixture.'],
    digest: H1,
  };
}

function makeInsufficientBacktest(count: number): BacktestResult {
  return {
    ...makeOptimisticBacktest(count),
    state: count >= BACKTEST_RULES.minimumReleases ? 'computed' : 'insufficient-evidence',
    reason: count >= BACKTEST_RULES.minimumReleases ? null : 'Too few releases.',
    scores: count >= BACKTEST_RULES.minimumReleases ? { hybrid: scoreCases(makeOptimisticBacktest(count).cases, 'hybrid') } : {},
    calibration: { state: 'withheld', reason: `Needs ${BACKTEST_RULES.calibrationReleases} releases.` },
  };
}

describe('Phase C — Historical forecasting, scope-change & calibration integration', () => {
  it('computes leakage-free, zero-text scope-change counts from version events', () => {
    const summary = summarizeScopeChanges(
      [
        {
          key: 'TG-1',
          created: '2026-11-01T00:00:00.000Z',
          historyComplete: true,
          summary: 'SECRET TITLE MUST NOT LEAK',
          versionEvents: [
            { at: '2026-11-10T00:00:00.000Z', added: 'v2', removed: null },
            { at: '2026-12-01T00:00:00.000Z', added: 'v3', removed: 'v2' },
            // Future event AFTER asOf MUST be excluded (no leakage):
            { at: '2027-01-15T00:00:00.000Z', added: 'v4', removed: null },
          ],
        },
        {
          key: 'TG-2',
          created: '2025-01-01T00:00:00.000Z', // outside 26-week window
          historyComplete: false,
          versionEvents: [{ at: '2025-02-01T00:00:00.000Z', added: 'v1', removed: null }],
        },
      ],
      NOW_ISO,
      26,
    );

    expect(summary).toEqual({
      windowWeeks: 26,
      issuesRead: 2,
      issuesWithVersionEvents: 2,
      totalVersionChanges: 3, // future v4 excluded
      versionAdditionsInWindow: 2,
      versionRemovalsInWindow: 1,
      netVersionScopeDeltaInWindow: 1,
      createdInWindow: 1,
      incompleteHistories: 1,
    });
    expect(JSON.stringify(summary)).not.toContain('SECRET TITLE');
  });

  it('reuses existing forecastFromHistory, backtest, and calibrationReport on real scenarioHistory and labels it synthetic', async () => {
    const issues = scenarioHistory.issues as HistoryIssue[];
    const releases = scenarioHistory.releases as Release[];
    const forecast = await forecastFromHistory(issues, { asOf: AS_OF, deadline: null, seed: 314159, retrievalComplete: true });
    const accuracy = await backtest(issues, releases, { asOf: AS_OF, seed: 314159, budgetMs: 60_000 });
    const calibration = buildCalibrationBundle({ accuracy, evidenceSource: 'synthetic-scenario' });
    const scopeChange = summarizeScopeChanges(issues, AS_OF);

    expect(forecast.runCount).toBe(1000);
    expect(calibration.source).toBe('synthetic');
    expect(calibration.isSynthetic).toBe(true);

    const status = summarizeHistoryForStatus({
      evidenceSource: 'synthetic-scenario',
      capturedAt: AS_OF,
      retrieval: { state: 'complete', issueCount: issues.length, pageCount: 0, warning: null },
      forecast,
      accuracy,
      calibration,
      scopeChange,
    });
    expect(status.state).toBe('synthetic');
    expect(status.runCount).toBe(1000);
    expect(status.miscalibratedMethods).toEqual([]); // synthetic NEVER treated as live miscalibration
    expect(status.forecastDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(status.accuracyDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(status.abstentionReason).toMatch(/synthetic/i);
    // Bounded zero-copy summary: must NOT carry raw issues array
    expect('issues' in status).toBe(false);
  });

  it('abstains below calibrationReleases threshold and detects live miscalibration at or above threshold', () => {
    const below = buildCalibrationBundle({
      accuracy: makeInsufficientBacktest(BACKTEST_RULES.calibrationReleases - 1),
      evidenceSource: 'jira-history',
    });
    expect(below.state).toBe('withheld');
    expect(below.reportedMethods).toEqual([]);
    expect(below.anyMiscalibrated).toBe(false);

    const liveBad: any = buildCalibrationBundle({
      accuracy: makeOptimisticBacktest(25),
      evidenceSource: 'jira-history',
    });
    expect(liveBad.state).toBe('reported');
    expect(liveBad.miscalibratedMethods).toContain('hybrid');
    expect(liveBad.anyMiscalibrated).toBe(true);
    expect(liveBad.reports.hybrid.coverage.find((c: any) => c.level === 0.8).verdict).toBe('too-narrow');

    // A truncated history read abstains: the same evidence that reports miscalibration when complete
    // produces no calibration claim at all when Jira returned only part of the history.
    const truncated: any = buildCalibrationBundle({ accuracy: makeOptimisticBacktest(25), evidenceSource: 'jira-history', retrievalComplete: false });
    expect(truncated.state).toBe('withheld');
    expect(truncated.reportedMethods).toEqual([]);
    expect(truncated.miscalibratedMethods).toEqual([]);
    expect(truncated.withheldReason).toMatch(/only part of the history/);
    const status: any = summarizeHistoryForStatus({
      evidenceSource: 'jira-history', capturedAt: NOW_ISO, retrieval: { state: 'partial', issueCount: 500, warning: 'Partial.' },
      forecast: { runCount: 1000, coverage: { completed: 40 }, methods: {}, digest: H1 }, accuracy: makeOptimisticBacktest(25),
    });
    expect(status.state).toBe('partial');
    expect(status.calibrationState).toBe('withheld');
    expect(status.miscalibratedMethods).toEqual([]);
  });

  it('integrates history into shared getAuthoritativeReleaseStatus (warnings + statusDigest binding) and abstains safely on failure', async () => {
    const baseDeps = {
      readJiraStatus: async () => ({ ok: true, capturedAt: NOW_ISO, issueCount: 10, edgeCount: 4, receiptState: 'complete', receiptDigest: H1 }),
      readConfluence: async () => ({ ok: true, tenantId: 't1', pageId: '1', spaceId: '2', pageVersion: 1, contentSha256: H2, updatedAt: NOW_ISO, title: 'Doc' }),
      readGovernanceStatus: async () => ({ tenantId: 't1', policyConfigured: true, policyRevision: 1, policyDigest: H3, auditVerified: true, auditSequence: 2, auditHeadHash: H4, serverAuthorizationVerified: true }),
    };

    const withWarning = await getAuthoritativeReleaseStatus({
      actor: { tenantId: 't1', accountId: 'u1' },
      payload: { projectKey: 'TG', confluencePageId: '1', allowedSpaceIds: ['2'] },
      now: () => Date.parse(NOW_ISO),
      deps: {
        ...baseDeps,
        readHistoryStatus: async () => ({
          ok: true,
          summary: {
            state: 'computed',
            evidenceSource: 'jira-history',
            capturedAt: NOW_ISO,
            retrievalState: 'complete',
            issueCount: 60,
            runCount: 1000,
            completedIssues: 35,
            usableReleases: 25,
            foundReleases: 25,
            forecastDigest: H1,
            accuracyDigest: H2,
            calibrationState: 'reported',
            miscalibratedMethods: ['hybrid'],
            computedMethods: ['cycleTime', 'throughput', 'hybrid'],
            withheldMethods: [],
            methods: {},
            backtestScores: {},
            scopeChange: null,
            abstentionReason: null,
          },
        }),
      },
    });
    expect(withWarning.verdict).toBe('VERIFIED_RELEASE_STATUS'); // crypto verdict stays separate
    expect(withWarning.history!.miscalibratedMethods).toEqual(['hybrid']);
    expect(withWarning.warnings!.some((w: string) => /miscalibration/i.test(w))).toBe(true);
    expect(withWarning.executionAuthorized).toBe(false);

    const withFailure = await getAuthoritativeReleaseStatus({
      actor: { tenantId: 't1', accountId: 'u1' },
      payload: { projectKey: 'TG', confluencePageId: '1', allowedSpaceIds: ['2'] },
      now: () => Date.parse(NOW_ISO),
      deps: {
        ...baseDeps,
        readHistoryStatus: async () => ({ ok: false, code: 'JIRA_TIMEOUT' }),
      },
    });
    expect(withFailure.history!.state).toBe('insufficient-evidence');
    expect(withFailure.missing!.some((m: string) => /JIRA_TIMEOUT/.test(m))).toBe(true);
    expect(withFailure.statusDigest).not.toBe(withWarning.statusDigest);
  });

  it('integrates history & calibration into UnifiedReleaseDossier and binds it into dossierDigest', () => {
    const accuracy = makeOptimisticBacktest(25);
    const liveHistory: HistoryAnalysis = {
      evidenceSource: 'jira-history',
      capturedAt: NOW_ISO,
      deadline: null,
      elapsedMs: 120,
      retrieval: { state: 'complete', issueCount: 60, pageCount: 1, warning: null },
      forecast: {
        algorithmVersion: 'king-history.1.0.0',
        asOf: NOW_ISO,
        seed: 314159,
        runCount: 1000,
        openIssues: 5,
        capacityDays: null,
        coverage: {
          issues: 60, completed: 35, started: 10, notStarted: 15, reopened: 2,
          excluded: { 'incomplete-history': 0, 'inconsistent-transitions': 0, 'unknown-status': 0, 'no-start': 0 },
          firstCompletion: '2026-06-01', newestCompletion: '2026-12-10', newestCompletionAgeDays: 10,
          completionDates: 25, weeks: 12, created: 20, finishedInWindow: 18,
        },
        methods: {
          cycleTime: { state: 'withheld', reason: 'Withheld.', completionDays: null, deadlineProbability: null, sample: { completed: 10, unfinished: 2 }, assumptions: [] },
          throughput: { state: 'withheld', reason: 'Withheld.', completionDays: null, deadlineProbability: null, sample: { completed: 10, unfinished: 0 }, assumptions: [] },
          hybrid: { state: 'computed', reason: null, completionDays: { p50Days: 5, p80Days: 8, p95Days: 10 }, deadlineProbability: null, sample: { completed: 35, unfinished: 5 }, assumptions: [] },
        },
        notes: [],
        digest: H1,
      },
      accuracy,
      scopeChange: {
        windowWeeks: 26, issuesRead: 60, issuesWithVersionEvents: 12, totalVersionChanges: 18,
        versionAdditionsInWindow: 10, versionRemovalsInWindow: 4, netVersionScopeDeltaInWindow: 6,
        createdInWindow: 20, incompleteHistories: 0,
      },
    };

    const baseInput = {
      expectedTenant: 't1',
      nowIso: NOW_ISO,
      isScenario: false,
      analysis: { state: 'complete', capturedAt: NOW_ISO, inputHash: H1, retrieval: { state: 'complete' } } as unknown as DecisionAnalysisResponseV1,
      receipt: { mathematicalResultHash: H2, graphSnapshotSha256: H3 } as unknown as MathReceiptV1,
      receiptVerified: true,
      immuneState: 'healthy' as const,
      recheckState: null,
      confluence: { ok: true, isLiveAtlassian: true, tenantId: 't1', pageId: '1', spaceId: '2', pageVersion: 1, updatedAt: NOW_ISO, contentSha256: H4 },
      governance: { policyConfigured: true, policyDigest: H3, policyRevision: 1, tenantId: 't1', auditVerified: true, auditSequence: 3, auditHeadHash: H4, serverAuthorizationVerified: true },
    };

    const withoutHist = buildUnifiedReleaseDossier(baseInput);
    const withHist = buildUnifiedReleaseDossier({ ...baseInput, history: liveHistory });
    const histSource = withHist.sources.find((s) => s.id === 'history')!;

    expect(histSource.status).toBe('partial');
    expect(histSource.detail).toMatch(/Miscalibration detected \(hybrid\)/);
    expect(histSource.detail).toMatch(/scope Δ \+6/);
    expect(withHist.dossierDigest).not.toBe(withoutHist.dossierDigest);
    expect(withHist.executionAuthorized).toBe(false);

    // Synthetic history MUST stay labeled synthetic and never report live miscalibration.
    const withSynth = buildUnifiedReleaseDossier({
      ...baseInput,
      history: { ...liveHistory, evidenceSource: 'synthetic-scenario' },
    });
    expect(withSynth.sources.find((s) => s.id === 'history')!.status).toBe('synthetic');
  });
});
