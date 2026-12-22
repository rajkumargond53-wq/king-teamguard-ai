/**
 * How well would these forecasts have done on past releases?
 *
 * For each released Jira version the same steps are repeated:
 *
 *   1. Stand on a past Monday, chosen only from facts known on that day.
 *   2. Remove everything Jira recorded later, then forecast the open work.
 *   3. Look up when that same work was really finished.
 *
 * Choosing the day by counting back from the real release date would leak the
 * answer, so it is never done. Each release gives one case per method, because
 * several cases from one release are not independent.
 *
 * The output keeps three things apart: what a model predicts now, how good its
 * inputs are, and how accurate it was before. Only the last one is measured here.
 */
import { canonicalJson, meetsDeadline, sha256 } from './engine.js';
import { elapsedWeekdays, linksBetween, runMethod, stateAt, trainingAt, type HistoryIssue, type Method, type Scope } from './history.js';

export const BACKTEST_VERSION = 'king-backtest.1.0.0';
export const METHODS: Method[] = ['estimate', 'cycleTime', 'throughput', 'hybrid'];
/** Fixed before any result is seen: was the work finished within this many weekdays? */
export const HORIZONS = [5, 10, 20] as const;
export const BACKTEST_RULES = { minimumReleases: 5, calibrationReleases: 20, maximumReleases: 60 };
const DAY_MS = 86_400_000;

export interface Release { id: string; name: string; releaseDate: string; released: boolean }
export interface BacktestCase {
  release: string; cutoff: string; openIssues: number; actualDays: number;
  predictions: Partial<Record<Method, { p50Days: number; p80Days: number; p95Days: number; withinHorizon: number[] }>>;
  withheld: Partial<Record<Method, string>>;
}
export interface Score {
  cases: number; medianAbsoluteErrorDays: number; maeDays: number; /** Positive means forecasts were too early. */ biasDays: number;
  brier: Array<{ horizonDays: number; score: number; baseRate: number; /** Score of always predicting the base rate. */ reference: number }>;
  coverage: Array<{ level: number; observed: number; inside: number }>;
}
export interface BacktestResult {
  algorithmVersion: string; state: 'computed' | 'insufficient-evidence'; reason: string | null;
  releases: { found: number; usable: number; skipped: Array<{ release: string; reason: string }> };
  cases: BacktestCase[];
  scores: Partial<Record<Method, Score>>;
  /** Every method in a comparison is scored on exactly these cases. */
  comparison: { methods: Method[]; cases: number; maeDays: Partial<Record<Method, number>>; meanBrier: Partial<Record<Method, number>> } | null;
  calibration: { state: 'reported' | 'withheld'; reason: string };
  limitations: string[]; digest: string;
}

/** Versions an issue had at a past moment, found by undoing later changes. */
export function versionsAt(issue: HistoryIssue, asOf: number): Set<string> {
  const versions = new Set(issue.versions ?? []);
  for (const event of [...issue.versionEvents ?? []].reverse()) {
    if (Date.parse(event.at) <= asOf) break;
    if (event.added) versions.delete(event.added);
    if (event.removed) versions.add(event.removed);
  }
  return versions;
}

/**
 * Links that existed at a past moment, or null when Jira cannot say. Jira does not
 * keep the type of a removed link, and a link without a creation record could have
 * been added at any time. Using it would let later knowledge into the past.
 */
export function linksAt(issues: Map<string, HistoryIssue>, keys: Set<string>, asOf: number): Array<[string, string]> | null {
  for (const key of keys) if (issues.get(key)!.linkEvents?.some((event) => event.removed && Date.parse(event.at) > asOf)) return null;
  const kept: Array<[string, string]> = [];
  for (const [before, after] of linksBetween(issues, keys)) {
    const added = [...(issues.get(before)!.linkEvents ?? []).filter((event) => event.added === after), ...(issues.get(after)!.linkEvents ?? []).filter((event) => event.added === before)].map((event) => Date.parse(event.at));
    if (!added.length) return null;
    if (Math.min(...added) <= asOf) kept.push([before, after]);
  }
  return kept;
}

type Built = { scope: Scope; cutoff: number; actualDays: number } | { reason: string };

/** Pick the forecast day and the real outcome for one release. */
function buildCase(release: Release, issues: HistoryIssue[]): Built {
  const end = Date.parse(`${release.releaseDate}T23:59:59.999Z`);
  if (!Number.isFinite(end)) return { reason: 'It has no release date.' };
  const everInside = issues.filter((issue) => versionsAt(issue, end).has(release.id) || issue.versionEvents?.some((event) => event.added === release.id || event.removed === release.id));
  if (!everInside.length) return { reason: 'No issue was assigned to it.' };
  const broken = everInside.filter((issue) => !issue.historyComplete);
  if (broken.length) return { reason: `Jira returned only part of the history of ${broken.length} of its issues.` };
  const begin = Math.min(...everInside.map((issue) => Date.parse(issue.created)));
  // Walk forward one Monday at a time, and stop at the first day on which the
  // release had visibly started. Nothing here looks at the outcome.
  const monday = Math.floor((Math.floor(begin / DAY_MS) - 4) / 7) * 7 + 11;
  for (let day = monday; day * DAY_MS < end; day += 7) {
    const cutoff = day * DAY_MS;
    const members = everInside.filter((issue) => Date.parse(issue.created) <= cutoff && versionsAt(issue, cutoff).has(release.id));
    const states = members.map((issue) => stateAt(issue, cutoff)!);
    const open = states.filter((item) => item.state !== 'done');
    if (!open.length || states.every((item) => item.state === 'open')) continue;
    const keys = open.map((item) => item.key); const set = new Set(keys);
    // The outcome is the last completion among the issues forecast on that day.
    const ends = keys.map((key) => stateAt(issues.find((issue) => issue.key === key)!, end)!);
    if (ends.some((item) => item.exclusion && item.exclusion !== 'no-start')) return { reason: 'The history of its issues is inconsistent.' };
    const unfinished = ends.filter((item) => item.state !== 'done' || item.finishedAt === null);
    if (unfinished.length) return { reason: `${unfinished.length} of ${keys.length} issues open on ${new Date(cutoff).toISOString().slice(0, 10)} were not finished by the release date, so the finish is unknown.` };
    const actualDays = elapsedWeekdays(cutoff, Math.max(...ends.map((item) => item.finishedAt!)));
    return { cutoff, actualDays, scope: { keys, capacityDays: null, links: linksAt(new Map(everInside.map((issue) => [issue.key, issue])), set, cutoff) } };
  }
  return { reason: 'There was no Monday with both started and open work before the release.' };
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const medianOf = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); const middle = sorted.length >> 1; return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; };

/** Score one method on the given cases. Every case must hold its prediction. */
export function scoreCases(cases: BacktestCase[], method: Method): Score {
  const rows = cases.map((item) => ({ actual: item.actualDays, ...item.predictions[method]! }));
  const errors = rows.map((row) => row.actual - row.p50Days);
  return {
    cases: rows.length, maeDays: mean(errors.map(Math.abs)), medianAbsoluteErrorDays: medianOf(errors.map(Math.abs)), biasDays: mean(errors),
    brier: HORIZONS.map((horizonDays, index) => {
      const outcomes = rows.map((row) => Number(meetsDeadline(row.actual, horizonDays))); const baseRate = mean(outcomes);
      return { horizonDays, baseRate, score: mean(rows.map((row, position) => (row.withinHorizon[index] - outcomes[position]) ** 2)), reference: baseRate * (1 - baseRate) };
    }),
    coverage: ([[0.5, 'p50Days'], [0.8, 'p80Days'], [0.95, 'p95Days']] as const).map(([level, field]) => { const inside = rows.filter((row) => meetsDeadline(row.actual, row[field])).length; return { level, inside, observed: inside / rows.length }; }),
  };
}

export async function backtest(issues: HistoryIssue[], releases: Release[], options: { asOf: string; seed: number; budgetMs: number; clock?: () => number }): Promise<BacktestResult> {
  const clock = options.clock ?? (() => performance.now()); const started = clock(); const now = Date.parse(options.asOf);
  const past = releases.filter((release) => release.released && Date.parse(`${release.releaseDate}T23:59:59.999Z`) <= now).sort((a, b) => b.releaseDate < a.releaseDate ? -1 : b.releaseDate > a.releaseDate ? 1 : a.id < b.id ? -1 : 1);
  const skipped: BacktestResult['releases']['skipped'] = []; const cases: BacktestCase[] = []; let stopped = false;
  for (const release of past.slice(0, BACKTEST_RULES.maximumReleases)) {
    if (clock() - started >= options.budgetMs) { stopped = true; skipped.push({ release: release.name, reason: 'The time limit was reached.' }); continue; }
    const built = buildCase(release, issues);
    if ('reason' in built) { skipped.push({ release: release.name, reason: built.reason }); continue; }
    // Training covers the whole selection, but only as Jira stood on that day.
    const training = trainingAt(issues, built.cutoff);
    const item: BacktestCase = { release: release.name, cutoff: new Date(built.cutoff).toISOString().slice(0, 10), openIssues: built.scope.keys.length, actualDays: built.actualDays, predictions: {}, withheld: {} };
    for (const method of METHODS) {
      const result = runMethod(method, training, built.scope, options.seed);
      if (result.state === 'computed') item.predictions[method] = { ...result.completionDays!, withinHorizon: HORIZONS.map((days) => result.finishes!.filter((finish) => meetsDeadline(finish, days)).length / result.finishes!.length) };
      else item.withheld[method] = result.reason!;
    }
    cases.push(item);
  }
  if (past.length > BACKTEST_RULES.maximumReleases) skipped.push({ release: `${past.length - BACKTEST_RULES.maximumReleases} older releases`, reason: `Only the newest ${BACKTEST_RULES.maximumReleases} are checked.` });

  const scores: BacktestResult['scores'] = {};
  for (const method of METHODS) { const own = cases.filter((item) => item.predictions[method]); if (own.length >= BACKTEST_RULES.minimumReleases) scores[method] = scoreCases(own, method); }
  // Compare only on releases that every compared method could forecast. A method
  // that skipped the hard releases would otherwise look better than it is.
  const methods = METHODS.filter((method) => scores[method]);
  const shared = cases.filter((item) => methods.every((method) => item.predictions[method]));
  const comparison = methods.length > 1 && shared.length >= BACKTEST_RULES.minimumReleases ? {
    methods, cases: shared.length,
    maeDays: Object.fromEntries(methods.map((method) => [method, scoreCases(shared, method).maeDays])),
    meanBrier: Object.fromEntries(methods.map((method) => [method, mean(scoreCases(shared, method).brier.map((item) => item.score))])),
  } : null;
  const most = Math.max(0, ...Object.values(scores).map((score) => score!.cases));
  const state = methods.length ? 'computed' as const : 'insufficient-evidence' as const;
  const reason = methods.length ? null : !past.length ? 'No released version with a release date was found, so there is no past outcome to compare with.'
    : `${cases.length} of ${past.length} releases could be rebuilt, and no method could forecast ${BACKTEST_RULES.minimumReleases} of them.`;
  const body = {
    algorithmVersion: BACKTEST_VERSION, state, reason, releases: { found: past.length, usable: cases.length, skipped }, cases, scores, comparison,
    calibration: most >= BACKTEST_RULES.calibrationReleases
      ? { state: 'reported' as const, reason: `Coverage uses ${most} releases. With so few cases, each share can be off by about ${(100 * Math.sqrt(0.25 / most)).toFixed(0)} points.` }
      : { state: 'withheld' as const, reason: `A calibration claim needs ${BACKTEST_RULES.calibrationReleases} releases. ${most ? `${most} were scored.` : 'None were scored.'}` },
    limitations: [
      'Each release is one case. The forecast day is the first Monday on which the release had started and still had open work.',
      'The outcome covers the issues open on that day. Work added later is not part of the forecast or the outcome.',
      'Releases with unfinished or unreadable work are skipped. If those were the difficult ones, these scores look better than they should.',
      'Optimistic and pessimistic values entered by hand are not stored in Jira, so that forecast cannot be tested on the past.',
      'Past accuracy on these releases does not guarantee the next one.', ...(stopped ? ['The time limit was reached, so older releases were not checked.'] : []),
    ],
  };
  return { ...body, digest: await sha256(canonicalJson(body)) };
}
