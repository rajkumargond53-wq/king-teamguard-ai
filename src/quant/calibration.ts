/**
 * Historical calibration report, version 1.0.0.
 *
 * The existing backtest (backtest.ts) replays past releases with point-in-time data
 * and scores each method: error, Brier score at 5/10/20 weekdays and P50/P80/P95
 * coverage. This module adds the statistics needed to say whether those numbers
 * show calibration or miscalibration, and how sure that is:
 *
 *   - Coverage: a Wilson 95% interval and an exact two-sided binomial test against
 *     the nominal level (50%, 80%, 95%).
 *   - Brier score: Murphy's decomposition into reliability, resolution and
 *     uncertainty over ten fixed forecast bins, plus the skill against always
 *     forecasting the base rate.
 *   - A reliability table: forecast against observed frequency, bin by bin, with
 *     Wilson intervals.
 *
 * It recomputes nothing about the forecasts. It reads the cases the backtest already
 * built and reuses its scoring for the counts. The threshold is not lowered: no
 * report is made for fewer releases than the backtest requires for calibration
 * (BACKTEST_RULES.calibrationReleases).
 *
 * Results describe the scored releases only. Synthetic history is labelled as a
 * demonstration and never as real forecast accuracy.
 */
import { BACKTEST_RULES, HORIZONS, scoreCases, type BacktestCase, type BacktestResult } from './backtest.js';
import { meetsDeadline } from './engine.js';
import type { Method } from './history.js';

export const CALIBRATION_VERSION = 'king-calibration.1.0.0';
/** Two-sided test level. Three coverage levels are tested, so one false alarm in a few reports is expected. */
export const ALPHA = 0.05;
const Z = 1.959963984540054; // Standard normal quantile for a 95% interval.
const BINS = 10;

export interface Interval { low: number; high: number }
export interface CoverageCheck {
  level: number; inside: number; cases: number; observed: number; interval: Interval; pValue: number;
  /** "too-narrow": fewer finishes inside than the level promises; "too-wide": more. */
  verdict: 'consistent' | 'too-narrow' | 'too-wide';
}
export interface BrierParts {
  horizonDays: number; brier: number; reliability: number; resolution: number; uncertainty: number;
  /** Brier minus (reliability − resolution + uncertainty): the spread of forecasts inside a bin. Zero when each bin holds one forecast value. */
  withinBin: number;
  /** 1 − brier / uncertainty. Positive beats always forecasting the base rate. Null when every release had the same outcome. */
  skill: number | null; baseRate: number;
}
export interface ReliabilityBin { horizonDays: number; from: number; to: number; cases: number; meanForecast: number; observed: number; interval: Interval }
export interface CalibrationReport {
  algorithmVersion: typeof CALIBRATION_VERSION; method: Method; source: 'jira' | 'synthetic';
  state: 'reported' | 'withheld'; reason: string;
  cases: number; coverage: CoverageCheck[]; brier: BrierParts[]; reliability: ReliabilityBin[];
  statements: string[];
}

/** Wilson score interval for a binomial share; well behaved near 0 and 1 and for small samples. */
export function wilson(successes: number, trials: number): Interval {
  if (trials <= 0) return { low: 0, high: 1 };
  const p = successes / trials; const z2 = Z * Z;
  const centre = (p + z2 / (2 * trials)) / (1 + z2 / trials);
  const half = (Z / (1 + z2 / trials)) * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials));
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Exact binomial probability mass, computed in log space so 60 trials stay accurate. */
function logChoose(n: number, k: number): number {
  let value = 0;
  for (let i = 1; i <= k; i++) value += Math.log(n - k + i) - Math.log(i);
  return value;
}
const mass = (n: number, k: number, p: number) => Math.exp(logChoose(n, k) + k * Math.log(p) + (n - k) * Math.log1p(-p));

/**
 * Exact two-sided binomial test (the "sum of less likely outcomes" rule, as in R's
 * binom.test): the chance, if the true share were p, of a result at most as likely
 * as the one seen.
 */
export function binomialTwoSided(successes: number, trials: number, p: number): number {
  if (trials <= 0) return 1;
  const observed = mass(trials, successes, p); let total = 0;
  for (let k = 0; k <= trials; k++) { const value = mass(trials, k, p); if (value <= observed * (1 + 1e-7)) total += value; }
  return Math.min(1, total);
}

/** Murphy's decomposition and the reliability table for one horizon. */
function decompose(forecasts: number[], outcomes: number[], horizonDays: number): { parts: BrierParts; bins: ReliabilityBin[] } {
  const n = forecasts.length; const baseRate = outcomes.reduce((sum, value) => sum + value, 0) / n;
  const brier = forecasts.reduce((sum, value, index) => sum + (value - outcomes[index]) ** 2, 0) / n;
  const groups = Array.from({ length: BINS }, () => ({ forecasts: [] as number[], outcomes: [] as number[] }));
  // Ten equal bins of forecast probability; 1.0 falls in the last one.
  forecasts.forEach((value, index) => { const bin = Math.min(BINS - 1, Math.floor(value * BINS)); groups[bin].forecasts.push(value); groups[bin].outcomes.push(outcomes[index]); });
  let reliability = 0; let resolution = 0; const bins: ReliabilityBin[] = [];
  groups.forEach((group, index) => {
    const count = group.forecasts.length; if (!count) return;
    const meanForecast = group.forecasts.reduce((sum, value) => sum + value, 0) / count;
    const hits = group.outcomes.reduce((sum, value) => sum + value, 0); const observed = hits / count;
    reliability += (count / n) * (meanForecast - observed) ** 2;
    resolution += (count / n) * (observed - baseRate) ** 2;
    bins.push({ horizonDays, from: index / BINS, to: (index + 1) / BINS, cases: count, meanForecast, observed, interval: wilson(hits, count) });
  });
  const uncertainty = baseRate * (1 - baseRate);
  return { parts: { horizonDays, brier, reliability, resolution, uncertainty, withinBin: brier - (reliability - resolution + uncertainty), skill: uncertainty > 0 ? 1 - brier / uncertainty : null, baseRate }, bins };
}

const LEVELS = [0.5, 0.8, 0.95] as const;

/** Build the report for one method from a backtest result. Nothing is recomputed. */
export function calibrationReport(result: BacktestResult, method: Method, source: 'jira' | 'synthetic'): CalibrationReport {
  const cases: BacktestCase[] = result.cases.filter((item) => item.predictions[method]);
  const statements = [
    'Each past release counts once. The intervals and tests assume releases are independent of each other.',
    'Three coverage levels are tested at the 5% level, so an occasional false alarm is expected even for a calibrated method.',
    'A "consistent" result means no miscalibration was detected in these releases. It does not prove calibration.',
    'Releases the backtest skipped are not in this report. If they were the hard ones, calibration looks better than it is.',
    ...(source === 'synthetic' ? ['This history is generated and shares assumptions with the methods. It demonstrates the report; it says nothing about real forecast accuracy.'] : []),
  ];
  const base = { algorithmVersion: CALIBRATION_VERSION, method, source, cases: cases.length, coverage: [], brier: [], reliability: [], statements } as const;
  if (result.state !== 'computed' || !result.scores[method]) {
    return { ...base, coverage: [], brier: [], reliability: [], statements: [...statements], state: 'withheld', reason: 'This method has no scored releases, so there is nothing to calibrate.' };
  }
  if (cases.length < BACKTEST_RULES.calibrationReleases) {
    return { ...base, coverage: [], brier: [], reliability: [], statements: [...statements], state: 'withheld', reason: `A calibration report needs ${BACKTEST_RULES.calibrationReleases} scored releases. This method has ${cases.length}.` };
  }

  // Counts come from the backtest's own scoring, so the two can never disagree.
  const score = scoreCases(cases, method);
  const coverage: CoverageCheck[] = LEVELS.map((level) => {
    const row = score.coverage.find((item) => item.level === level)!;
    const pValue = binomialTwoSided(row.inside, cases.length, level);
    return { level, inside: row.inside, cases: cases.length, observed: row.observed, interval: wilson(row.inside, cases.length), pValue,
      verdict: pValue >= ALPHA ? 'consistent' : row.observed < level ? 'too-narrow' : 'too-wide' };
  });
  const brier: BrierParts[] = []; const reliability: ReliabilityBin[] = [];
  HORIZONS.forEach((horizonDays, index) => {
    const forecasts = cases.map((item) => item.predictions[method]!.withinHorizon[index]);
    const outcomes = cases.map((item) => Number(meetsDeadline(item.actualDays, horizonDays)));
    const { parts, bins } = decompose(forecasts, outcomes, horizonDays);
    brier.push(parts); reliability.push(...bins);
  });
  const flagged = coverage.filter((item) => item.verdict !== 'consistent');
  return { ...base, coverage, brier, reliability, statements: [...statements], state: 'reported',
    reason: flagged.length ? `Miscalibration detected at ${flagged.map((item) => `P${Math.round(item.level * 100)} (${item.verdict === 'too-narrow' ? 'ranges too narrow' : 'ranges too wide'})`).join(' and ')} over ${cases.length} releases.` : `No miscalibration detected at P50, P80 or P95 over ${cases.length} releases.` };
}
