import { describe, expect, it } from 'vitest';
import { backtest, BACKTEST_RULES, HORIZONS, scoreCases, type BacktestCase, type BacktestResult, type Release } from '../../../../src/quant/backtest';
import { ALPHA, binomialTwoSided, calibrationReport, wilson } from '../../../../src/quant/calibration';
import type { HistoryIssue } from '../../../../src/quant/history';
import { scenarioHistory } from '../../../../src/scenario/release-history.js';

// A small deterministic generator, so every run sees the same releases.
function prng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * Releases whose forecast is an exponential finish time with a known mean, and whose
 * real finish is drawn from an exponential with `truth` times that mean. truth = 1 is
 * a perfectly calibrated forecaster; truth > 1 finishes later than promised.
 */
function cases(count: number, seed: number, truth = 1): BacktestCase[] {
  const random = prng(seed);
  return Array.from({ length: count }, (_, index) => {
    const mean = 4 + 12 * random(); const quantile = (q: number) => -mean * Math.log(1 - q);
    const actual = Math.max(0.01, -truth * mean * Math.log(1 - random()));
    return { release: `R${index}`, cutoff: '2026-01-05', openIssues: 3, actualDays: actual, withheld: {},
      predictions: { hybrid: { p50Days: quantile(0.5), p80Days: quantile(0.8), p95Days: quantile(0.95), withinHorizon: HORIZONS.map((days) => 1 - Math.exp(-days / mean)) } } };
  });
}
const result = (list: BacktestCase[]): BacktestResult => ({ algorithmVersion: 'test', state: 'computed', reason: null, releases: { found: list.length, usable: list.length, skipped: [] }, cases: list,
  scores: { hybrid: scoreCases(list, 'hybrid') }, comparison: null, calibration: { state: 'reported', reason: '' }, limitations: [], digest: '' });

describe('statistics against independent reference values', () => {
  it('matches the Wilson interval published for 8 of 10, and stays inside 0..1', () => {
    const interval = wilson(8, 10); expect(interval.low).toBeCloseTo(0.49016, 4); expect(interval.high).toBeCloseTo(0.94332, 4);
    expect(wilson(0, 20)).toEqual({ low: 0, high: expect.closeTo(0.161125, 5) });
    expect(wilson(20, 20)).toEqual({ low: expect.closeTo(0.838875, 5), high: 1 });
  });
  it('matches exact two-sided binomial p-values computed with exact fractions', () => {
    expect(binomialTwoSided(3, 10, 0.5)).toBeCloseTo(0.34375, 10);
    expect(binomialTwoSided(10, 20, 0.8)).toBeCloseTo(0.0025948274, 9);
    expect(binomialTwoSided(30, 40, 0.95)).toBeCloseTo(2.06833e-5, 9);
    expect(binomialTwoSided(16, 20, 0.8)).toBeCloseTo(1, 10);
    expect(binomialTwoSided(24, 24, 0.8)).toBeCloseTo(0.0085107446, 9);
  });
});

describe('calibration report', () => {
  it('withholds the report below the backtest threshold, which it does not lower', () => {
    const few = calibrationReport(result(cases(BACKTEST_RULES.calibrationReleases - 1, 1)), 'hybrid', 'jira');
    expect(few).toMatchObject({ state: 'withheld', coverage: [], brier: [], reliability: [] });
    expect(few.reason).toContain(`needs ${BACKTEST_RULES.calibrationReleases} scored releases`);
    expect(calibrationReport(result(cases(BACKTEST_RULES.calibrationReleases, 1)), 'hybrid', 'jira').state).toBe('reported');
    expect(calibrationReport(result(cases(30, 1)), 'cycleTime', 'jira').state).toBe('withheld');
  });

  it('uses the backtest\'s own coverage counts', () => {
    const list = cases(40, 7); const report = calibrationReport(result(list), 'hybrid', 'jira'); const score = scoreCases(list, 'hybrid');
    expect(report.coverage.map((item) => item.inside)).toEqual(score.coverage.map((item) => item.inside));
    expect(report.brier.map((item) => item.brier)).toEqual(score.brier.map((item) => expect.closeTo(item.score, 12)));
  });

  it('holds the Brier decomposition identity, with no spread when each bin holds one forecast', () => {
    const report = calibrationReport(result(cases(60, 3)), 'hybrid', 'jira');
    for (const part of report.brier) expect(part.brier).toBeCloseTo(part.reliability - part.resolution + part.uncertainty + part.withinBin, 12);
    const list = cases(40, 5).map((item, index) => ({ ...item, predictions: { hybrid: { ...item.predictions.hybrid!, withinHorizon: HORIZONS.map(() => [0.15, 0.55, 0.95][index % 3]) } } }));
    for (const part of calibrationReport(result(list), 'hybrid', 'jira').brier) expect(Math.abs(part.withinBin)).toBeLessThan(1e-12);
  });

  it('rarely flags a calibrated forecaster: false alarm rate near the 5% test level', () => {
    let alarms = 0; const runs = 400;
    for (let seed = 1; seed <= runs; seed++) if (calibrationReport(result(cases(30, seed)), 'hybrid', 'jira').coverage.find((item) => item.level === 0.8)!.verdict !== 'consistent') alarms++;
    // An exact test at 5% rejects at most about 5% of the time; allow sampling error over 400 runs.
    expect(alarms / runs).toBeLessThanOrEqual(ALPHA + 0.035);
  });

  it('detects forecasts that are too optimistic, and says the ranges are too narrow', () => {
    let detected = 0; const runs = 200;
    for (let seed = 1; seed <= runs; seed++) {
      const p80 = calibrationReport(result(cases(30, seed, 2.5)), 'hybrid', 'jira').coverage.find((item) => item.level === 0.8)!;
      if (p80.verdict === 'too-narrow') detected++;
      expect(p80.verdict).not.toBe('too-wide');
    }
    expect(detected / runs).toBeGreaterThan(0.8);
    const report = calibrationReport(result(cases(40, 11, 2.5)), 'hybrid', 'jira');
    expect(report.reason).toMatch(/^Miscalibration detected at P/);
    expect(report.reason).toContain('ranges too narrow');
  });

  it('gives a calibrated forecaster positive skill and low reliability error, and an optimistic one worse reliability', () => {
    const good = calibrationReport(result(cases(60, 21)), 'hybrid', 'jira'); const bad = calibrationReport(result(cases(60, 21, 2.5)), 'hybrid', 'jira');
    const ten = (report: typeof good) => report.brier.find((item) => item.horizonDays === 10)!;
    expect(ten(good).skill!).toBeGreaterThan(0);
    expect(ten(bad).reliability).toBeGreaterThan(ten(good).reliability);
  });

  it('builds reliability bins that cover every case once per horizon, with honest intervals', () => {
    const report = calibrationReport(result(cases(45, 9)), 'hybrid', 'jira');
    for (const horizon of HORIZONS) expect(report.reliability.filter((bin) => bin.horizonDays === horizon).reduce((sum, bin) => sum + bin.cases, 0)).toBe(45);
    for (const bin of report.reliability) { expect(bin.interval.low).toBeLessThanOrEqual(bin.observed); expect(bin.interval.high).toBeGreaterThanOrEqual(bin.observed); expect(bin.meanForecast).toBeGreaterThanOrEqual(bin.from); expect(bin.meanForecast).toBeLessThanOrEqual(bin.to); }
  });

  it('labels synthetic history as a demonstration, on the real backtest of the bundled scenario', async () => {
    const real = await backtest(scenarioHistory.issues as HistoryIssue[], scenarioHistory.releases as Release[], { asOf: '2026-03-02T09:00:00.000Z', seed: 314159, budgetMs: 60_000 });
    const report = calibrationReport(real, 'hybrid', 'synthetic');
    expect(report.cases).toBe(real.scores.hybrid!.cases);
    expect(report.statements.join(' ')).toContain('says nothing about real forecast accuracy');
    expect(calibrationReport(real, 'hybrid', 'jira').statements.join(' ')).not.toContain('generated');
    expect(report.statements.join(' ')).toContain('does not prove calibration');
  });
});
