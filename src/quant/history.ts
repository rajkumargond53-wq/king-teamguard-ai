/**
 * Forecasts from what actually happened in Jira.
 *
 * This file sits beside the estimate engine. It never changes an estimate, a
 * receipt or a figure that engine returned, and it has its own version.
 *
 * Three methods, each with its own rule for when it may be used:
 *
 *   cycle time  how long finished work took, applied to each open issue
 *   throughput  how many issues finished per week, applied to the open count
 *   hybrid      how far finished work missed its estimate, applied to open estimates
 *
 * They answer the question in different ways, so their results are shown side by
 * side and never averaged. A method without enough evidence returns no figure and
 * says why. Nothing is filled in for a missing observation.
 */
import { businessDaysRemaining, canonicalJson, meetsDeadline, mulberry32, nearestRankPercentile, sha256 } from './engine.js';
import { issueUniform } from './phase4a.js';

export const HISTORY_VERSION = 'king-history.1.0.0';
const RUNS = 1000;
const DAY_MS = 86_400_000;
const DAY_LIMIT = 3650;

/** Minimum evidence. These are stated rules, not tuned values. */
export const HISTORY_RULES = {
  minimumCompleted: 20, minimumDates: 5, minimumWeeks: 6, minimumActiveWeeks: 4,
  windowWeeks: 26,
  /** Newest completion older than this: the team may work differently now. */
  staleDays: 180, agingDays: 60,
  /** Work "finished" within 15 minutes of starting was moved, not done. */
  instantDays: 15 / 1440, maximumInstantShare: 0.2, maximumSameDateShare: 0.5,
  /** Largest share of the distribution that unfinished work may leave unknown. */
  maximumUnknownTail: 0.1,
  /** Estimates must at least rank the work in roughly the right order. */
  minimumRankCorrelation: 0.3,
};

export type Category = 'new' | 'indeterminate' | 'done' | 'unknown';
export interface StatusEvent { at: string; fromId: string; toId: string; from: Category; to: Category }
/** One issue with its Jira history. Events are oldest first. */
export interface HistoryIssue {
  key: string; created: string; category: Category;
  estimateDays: number | null;
  statusEvents: StatusEvent[];
  /** False when Jira returned only part of the change history. */
  historyComplete: boolean;
  /** Issues that wait for this one, and issues this one waits for. */
  blocks: string[]; blockedBy: string[];
  /** Blockers that Jira reported as done on the link itself. Absent means none is known to be. */
  finishedBlockers?: string[];
  estimateEvents?: Array<{ at: string; from: number | null }>;
  versions?: string[]; versionEvents?: Array<{ at: string; added: string | null; removed: string | null }>;
  linkEvents?: Array<{ at: string; added: string | null; removed: string | null }>;
}
export type Exclusion = 'incomplete-history' | 'inconsistent-transitions' | 'unknown-status' | 'no-start';
export interface IssueState { key: string; state: 'open' | 'started' | 'done'; startedAt: number | null; finishedAt: number | null; reopened: number; exclusion: Exclusion | null }

/** Milliseconds of Monday to Friday (UTC) since a fixed Monday. Holidays are not known. */
function weekdayMs(time: number): number {
  const days = (time - 4 * DAY_MS) / DAY_MS; const weeks = Math.floor(days / 7);
  return (weeks * 5 + Math.min(days - weeks * 7, 5)) * DAY_MS;
}
/** Elapsed weekdays, with fractions. This is waiting and working time together, not effort. */
export const elapsedWeekdays = (from: number, to: number): number => (weekdayMs(to) - weekdayMs(from)) / DAY_MS;

/**
 * The state of one issue at a past moment, using only what Jira had recorded by
 * then. Null means the issue did not exist yet. This is the one place that reads
 * history, so a forecast and a backtest cannot disagree about it.
 */
export function stateAt(issue: HistoryIssue, asOf: number): IssueState | null {
  const created = Date.parse(issue.created);
  if (!(created <= asOf)) return null;
  const result: IssueState = { key: issue.key, state: 'open', startedAt: null, finishedAt: null, reopened: 0, exclusion: null };
  const first = issue.statusEvents[0];
  let category: Category = first ? first.from : issue.category; let statusId: string | null = null; let time = created;
  if (category === 'indeterminate') { result.state = 'started'; result.startedAt = created; }
  if (category === 'done') result.state = 'done';
  let consistent = true;
  for (const event of issue.statusEvents) {
    const at = Date.parse(event.at);
    if (at > asOf) break;
    // Every change must start where the last one ended, and time must not run back.
    if (!(at >= time) || event.from !== category || (statusId !== null && event.fromId !== statusId)) consistent = false;
    if (event.to === 'indeterminate' && result.startedAt === null) result.startedAt = at;
    if (event.to === 'done' && category !== 'done') result.finishedAt = at;
    if (event.to !== 'done' && category === 'done') { result.reopened += 1; result.finishedAt = null; }
    category = event.to; statusId = event.toId; time = at;
    result.state = category === 'done' ? 'done' : result.startedAt !== null ? 'started' : 'open';
  }
  // After every recorded change, the issue must be where Jira says it is now.
  const last = issue.statusEvents.at(-1);
  if (last && Date.parse(last.at) <= asOf && last.to !== issue.category) consistent = false;
  result.exclusion = !issue.historyComplete ? 'incomplete-history' : category === 'unknown' || issue.statusEvents.some((event) => Date.parse(event.at) <= asOf && event.from === 'unknown') ? 'unknown-status'
    : !consistent ? 'inconsistent-transitions' : result.state === 'done' && (result.startedAt === null || result.finishedAt === null || result.startedAt > result.finishedAt) ? 'no-start' : null;
  return result;
}

/** A measured duration. `finished: false` means it was still running: at least this long. */
export interface Observation { days: number; finished: boolean }
export interface Survival { steps: Array<{ days: number; mass: number }>; unknownTail: number; longest: number }

/**
 * Kaplan-Meier estimate. Ignoring unfinished work would make past work look
 * faster than it was, because slow items are the ones still running.
 */
export function survival(observations: Observation[]): Survival {
  const sorted = [...observations].sort((a, b) => a.days - b.days || Number(b.finished) - Number(a.finished));
  const steps: Survival['steps'] = []; let alive = 1; let atRisk = sorted.length;
  for (let index = 0; index < sorted.length;) {
    const { days } = sorted[index]; let finished = 0; let leaving = 0;
    while (index < sorted.length && sorted[index].days === days) { if (sorted[index].finished) finished += 1; leaving += 1; index += 1; }
    if (finished) { const next = alive * (1 - finished / atRisk); steps.push({ days, mass: alive - next }); alive = next; }
    atRisk -= leaving;
  }
  return { steps, unknownTail: alive < 1e-12 ? 0 : alive, longest: sorted.at(-1)?.days ?? 0 };
}

/** Draw a duration longer than `above`. Null means nothing that long was ever observed. */
export function drawSurvival(model: Survival, uniform: number, above = 0): number | null {
  return drawRemaining(remainingSurvival(model, above), uniform);
}

/**
 * The part of the distribution longer than `above`. It is the same for every run of
 * one issue, so it is prepared once. Each draw then does the same additions in the
 * same order as before, which keeps every result identical to the last digit.
 */
function remainingSurvival(model: Survival, above: number): { steps: Survival['steps']; total: number } {
  const steps = model.steps.filter((step) => step.days > above);
  // The unknown tail is placed at the longest time seen. That is a lower bound.
  if (model.unknownTail > 0 && model.longest > above) steps.push({ days: model.longest, mass: model.unknownTail });
  return { steps, total: steps.reduce((sum, step) => sum + step.mass, 0) };
}

function drawRemaining({ steps, total }: ReturnType<typeof remainingSurvival>, uniform: number): number | null {
  if (!(total > 0)) return null;
  let target = uniform * total;
  for (const step of steps) { target -= step.mass; if (target < 0) return step.days; }
  return steps.at(-1)!.days;
}

/** Spearman rank correlation with averaged ties. */
export function rankCorrelation(pairs: Array<[number, number]>): number {
  const ranks = (values: number[]) => {
    const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value); const result = new Array<number>(values.length);
    for (let start = 0; start < order.length;) { let end = start; while (end < order.length && order[end].value === order[start].value) end += 1; for (let index = start; index < end; index += 1) result[order[index].index] = (start + end - 1) / 2; start = end; }
    return result;
  };
  const x = ranks(pairs.map(([a]) => a)); const y = ranks(pairs.map(([, b]) => b)); const mean = (pairs.length - 1) / 2;
  let top = 0; let left = 0; let right = 0;
  for (let index = 0; index < pairs.length; index += 1) { top += (x[index] - mean) * (y[index] - mean); left += (x[index] - mean) ** 2; right += (y[index] - mean) ** 2; }
  return left && right ? top / Math.sqrt(left * right) : 0;
}

export type Method = 'estimate' | 'cycleTime' | 'throughput' | 'hybrid';
export interface MethodResult {
  state: 'computed' | 'withheld'; reason: string | null;
  completionDays: { p50Days: number; p80Days: number; p95Days: number } | null;
  deadlineProbability: number | null;
  sample: { completed: number; unfinished: number };
  assumptions: string[];
}
export interface HistoryCoverage {
  issues: number; completed: number; started: number; notStarted: number; reopened: number;
  excluded: Record<Exclusion, number>; firstCompletion: string | null; newestCompletion: string | null; newestCompletionAgeDays: number | null;
  completionDates: number; weeks: number; created: number; finishedInWindow: number;
}
/** Evidence known at one moment. Everything later has already been removed. */
export interface Training { asOf: number; states: IssueState[]; issues: Map<string, HistoryIssue>; estimates: Map<string, number | null> }

/** Keep only what Jira knew at `asOf`, including the estimate an issue had then. */
export function trainingAt(issues: HistoryIssue[], asOf: number): Training {
  const known = new Map<string, HistoryIssue>(); const states: IssueState[] = []; const estimates = new Map<string, number | null>();
  for (const issue of [...issues].sort((a, b) => a.key < b.key ? -1 : 1)) {
    const state = stateAt(issue, asOf); if (!state) continue;
    const changedLater = (issue.estimateEvents ?? []).find((event) => Date.parse(event.at) > asOf);
    known.set(issue.key, issue); states.push(state); estimates.set(issue.key, changedLater ? changedLater.from : issue.estimateDays);
  }
  return { asOf, states, issues: known, estimates };
}

const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const withheld = (reason: string, sample = { completed: 0, unfinished: 0 }): MethodResult => ({ state: 'withheld', reason, completionDays: null, deadlineProbability: null, sample, assumptions: [] });

/** Full Monday to Friday weeks before `asOf`, newest first, with finished issues per weekday. */
function weeklyCounts(training: Training): number[][] {
  const { asOf, states } = training; const monday = Math.floor((Math.floor(asOf / DAY_MS) - 4) / 7) * 7 + 4;
  // Weeks before the first recorded change are an idle backlog, not slow delivery.
  const changes = [...training.issues.values()].flatMap((issue) => issue.statusEvents.slice(0, 1).map((event) => Date.parse(event.at))).filter((time) => time <= asOf);
  const earliest = changes.length ? changes.reduce((first, time) => Math.min(first, time)) : Infinity;
  const weeks: number[][] = [];
  for (let index = 1; index <= HISTORY_RULES.windowWeeks && (monday - index * 7) * DAY_MS >= earliest; index += 1) weeks.push([0, 0, 0, 0, 0]);
  for (const state of states) {
    if (state.state !== 'done' || state.finishedAt === null) continue;
    const day = Math.floor(state.finishedAt / DAY_MS) - monday; const week = -Math.floor(day / 7) - 1;
    // Weekend completions count on that week's Friday.
    if (week >= 0 && week < weeks.length) weeks[week][Math.min(4, day + (week + 1) * 7)] += 1;
  }
  return weeks;
}

export function describeCoverage(training: Training): HistoryCoverage {
  const { states, asOf } = training; const usable = states.filter((state) => state.exclusion === null);
  const finished = states.filter((state) => state.state === 'done' && state.finishedAt !== null).map((state) => state.finishedAt!).sort((a, b) => a - b);
  const excluded: HistoryCoverage['excluded'] = { 'incomplete-history': 0, 'inconsistent-transitions': 0, 'unknown-status': 0, 'no-start': 0 };
  for (const state of states) if (state.exclusion) excluded[state.exclusion] += 1;
  const windowStart = asOf - HISTORY_RULES.windowWeeks * 7 * DAY_MS;
  return {
    issues: states.length, completed: usable.filter((state) => state.state === 'done').length, started: usable.filter((state) => state.state === 'started').length, notStarted: usable.filter((state) => state.state === 'open').length,
    reopened: usable.filter((state) => state.reopened > 0).length, excluded,
    firstCompletion: finished.length ? dateOf(finished[0]) : null, newestCompletion: finished.length ? dateOf(finished.at(-1)!) : null, newestCompletionAgeDays: finished.length ? Math.floor((asOf - finished.at(-1)!) / DAY_MS) : null,
    completionDates: new Set(finished.map(dateOf)).size, weeks: states.length ? weeklyCounts(training).length : 0,
    created: [...training.issues.values()].filter((issue) => Date.parse(issue.created) >= windowStart).length, finishedInWindow: finished.filter((time) => time >= windowStart).length,
  };
}

/** Reasons that rule out every historical method. Null means the history is usable. */
function historyProblem(training: Training, finished: number[]): string | null {
  const rules = HISTORY_RULES;
  if (finished.length < rules.minimumCompleted) return `${finished.length} finished issues have a usable history. At least ${rules.minimumCompleted} are needed.`;
  const dates = new Map<string, number>(); for (const time of finished) dates.set(dateOf(time), (dates.get(dateOf(time)) ?? 0) + 1);
  if (dates.size < rules.minimumDates) return `The finished issues share ${dates.size} completion ${dates.size === 1 ? 'date' : 'dates'}. At least ${rules.minimumDates} different dates are needed.`;
  const busiest = Math.max(...dates.values());
  if (busiest / finished.length > rules.maximumSameDateShare) return `${busiest} of ${finished.length} finished issues were closed on one day. That looks like a bulk update, not delivery.`;
  const age = (training.asOf - Math.max(...finished)) / DAY_MS;
  if (age > rules.staleDays) return `The newest completion is ${Math.floor(age)} days old. Evidence older than ${rules.staleDays} days is not used for a forecast.`;
  return null;
}

/** Order issues so that each comes after its blockers. Null means a cycle. */
function orderOf(keys: string[], blockers: Map<string, string[]>): string[] | null {
  const done = new Set<string>(); const order: string[] = []; let waiting = [...keys].sort();
  while (waiting.length) { const ready = waiting.filter((key) => blockers.get(key)!.every((item) => done.has(item))); if (!ready.length) return null; for (const key of ready) { done.add(key); order.push(key); } waiting = waiting.filter((key) => !done.has(key)); }
  return order;
}

export interface Scope { /** Unfinished issues to forecast. */ keys: string[]; /** Links between them, or null when they cannot be known. */ links: Array<[string, string]> | null; capacityDays: number | null }

/** Finish time of the open work when each issue takes `duration` days and waits for its blockers. */
function scheduleRuns(scope: Scope, duration: (key: string, run: number) => number | null): number[] | null {
  const inside = new Set(scope.keys); const blockers = new Map(scope.keys.map((key) => [key, [] as string[]]));
  for (const [before, after] of scope.links ?? []) if (inside.has(before) && inside.has(after)) blockers.get(after)!.push(before);
  const order = orderOf(scope.keys, blockers); if (!order) return null;
  const finishes: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const ends = new Map<string, number>(); let last = 0;
    for (const key of order) { const days = duration(key, run); if (days === null) return null; let start = 0; for (const before of blockers.get(key)!) start = Math.max(start, ends.get(before)!); const end = start + days; ends.set(key, end); if (end > last) last = end; }
    finishes.push(last);
  }
  return finishes;
}

function summarize(finishes: number[], scope: Scope, sample: MethodResult['sample'], assumptions: string[]): MethodResult {
  const sorted = [...finishes].sort((a, b) => a - b);
  return { state: 'computed', reason: null, sample, assumptions,
    completionDays: { p50Days: nearestRankPercentile(sorted, 0.5), p80Days: nearestRankPercentile(sorted, 0.8), p95Days: nearestRankPercentile(sorted, 0.95) },
    deadlineProbability: scope.capacityDays === null ? null : sorted.filter((days) => meetsDeadline(days, scope.capacityDays!)).length / sorted.length };
}

const list = (keys: string[]) => `${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ` and ${keys.length - 5} more` : ''}`;
const NO_LINKS = 'The links that existed then cannot be rebuilt from Jira history.';
const PARALLEL = 'Open issues start as soon as their blockers finish. Shared people and capacity are not modeled.';

/** Finish times for every run, or the reason a method may not be used. */
export function runMethod(method: Method, training: Training, scope: Scope, seed: number): MethodResult & { finishes?: number[] } {
  const state = new Map(training.states.map((item) => [item.key, item]));
  if (!scope.keys.length) return withheld('No open work is left to forecast.');
  const unreadable = scope.keys.filter((key) => { const reason = state.get(key)?.exclusion; return !state.has(key) || reason === 'incomplete-history' || reason === 'inconsistent-transitions' || reason === 'unknown-status'; });

  if (method === 'estimate') {
    const missing = scope.keys.filter((key) => training.estimates.get(key) == null);
    if (missing.length) return withheld(`No estimate exists for ${list(missing)}.`);
    if (!scope.links) return withheld(NO_LINKS);
    const finishes = scheduleRuns(scope, (key) => training.estimates.get(key)!);
    return finishes ? { ...summarize(finishes, scope, { completed: 0, unfinished: 0 }, ['Each Jira estimate is one value, so every run is the same.', PARALLEL]), finishes } : withheld('The open work contains a circular dependency.');
  }

  const done = training.states.filter((item) => item.state === 'done' && item.finishedAt !== null);
  if (method === 'throughput') {
    // Counting completions needs no start date, so "no start" issues still count.
    const usable = done.filter((item) => item.exclusion === null || item.exclusion === 'no-start');
    const problem = historyProblem(training, usable.map((item) => item.finishedAt!)); const sample = { completed: usable.length, unfinished: 0 };
    if (problem) return withheld(problem, sample);
    const weeks = weeklyCounts({ ...training, states: usable }); const active = weeks.filter((week) => week.some(Boolean)).length;
    if (weeks.length < HISTORY_RULES.minimumWeeks || active < HISTORY_RULES.minimumActiveWeeks) return withheld(`Work finished in ${active} of ${weeks.length} observed weeks. At least ${HISTORY_RULES.minimumActiveWeeks} of ${HISTORY_RULES.minimumWeeks} are needed.`, sample);
    const finishes = Array.from({ length: RUNS }, (_, run) => {
      const random = mulberry32(Math.floor(issueUniform(seed, 'throughput', run) * 4294967296)); let left = scope.keys.length; let day = 0;
      while (left > 0 && day < DAY_LIMIT) for (const count of weeks[Math.floor(random() * weeks.length)]) { day += 1; left -= count; if (left <= 0) break; }
      return day;
    });
    return { ...summarize(finishes, scope, sample, [`Whole past weeks are repeated at random, from the last ${weeks.length} weeks.`, 'Issues are counted, not sized. Dependencies and new scope are not modeled.']), finishes };
  }

  // Cycle time and hybrid both need a start and an end for each past issue.
  if (unreadable.length) return withheld(`The history of ${list(unreadable)} is incomplete or inconsistent.`);
  if (!scope.links) return withheld(NO_LINKS);
  const finished = done.filter((item) => item.exclusion === null); const running = training.states.filter((item) => item.state === 'started' && item.exclusion === null);
  const age = (item: IssueState, end: number) => elapsedWeekdays(item.startedAt!, end);
  const instant = finished.filter((item) => age(item, item.finishedAt!) < HISTORY_RULES.instantDays).length;
  const scale = (key: string) => method === 'hybrid' ? training.estimates.get(key) ?? 0 : 1;
  const usable = finished.filter((item) => scale(item.key) > 0); const censored = running.filter((item) => scale(item.key) > 0);
  const sample = { completed: usable.length, unfinished: censored.length };
  if (method === 'hybrid') {
    const missing = scope.keys.filter((key) => !(scale(key) > 0));
    if (missing.length) return withheld(`No estimate exists for ${list(missing)}.`, sample);
  }
  const problem = historyProblem(training, usable.map((item) => item.finishedAt!));
  if (problem) return withheld(method === 'hybrid' ? `Among finished issues that had an estimate: ${problem}` : problem, sample);
  if (instant / finished.length > HISTORY_RULES.maximumInstantShare) return withheld(`${instant} of ${finished.length} finished issues moved from started to done within 15 minutes. Their status changes do not measure real work.`, sample);
  if (method === 'hybrid') {
    const correlation = rankCorrelation(usable.map((item) => [scale(item.key), age(item, item.finishedAt!)]));
    if (correlation < HISTORY_RULES.minimumRankCorrelation) return withheld(`Past estimates do not predict which work takes longer (rank correlation ${correlation.toFixed(2)}, at least ${HISTORY_RULES.minimumRankCorrelation} needed).`, sample);
  }
  const model = survival([...usable.map((item) => ({ days: age(item, item.finishedAt!) / scale(item.key), finished: true })), ...censored.map((item) => ({ days: age(item, training.asOf) / scale(item.key), finished: false }))]);
  if (model.unknownTail > HISTORY_RULES.maximumUnknownTail) return withheld(`${(model.unknownTail * 100).toFixed(0)}% of started work has run longer than the finished work can describe.`, sample);
  const ages = new Map(scope.keys.map((key) => { const item = state.get(key)!; return [key, item.startedAt === null ? 0 : age(item, training.asOf)]; }));
  const open = new Map(scope.keys.map((key) => [key, { age: ages.get(key)!, scale: scale(key), left: remainingSurvival(model, ages.get(key)! / scale(key)) }]));
  const beyond = scope.keys.filter((key) => drawRemaining(open.get(key)!.left, 0) === null);
  if (beyond.length) return withheld(`${list(beyond)} ${beyond.length === 1 ? 'has' : 'have'} already run longer than any finished issue, so history cannot say how much is left.`, sample);
  const finishes = scheduleRuns(scope, (key, run) => { const item = open.get(key)!; return drawRemaining(item.left, issueUniform(seed, key, run))! * item.scale - item.age; });
  if (!finishes) return withheld('The open work contains a circular dependency.', sample);
  return { ...summarize(finishes, scope, sample, [
    method === 'hybrid' ? 'Each open estimate is multiplied by a ratio of actual to estimated time, drawn from finished issues.' : 'Each open issue takes as long as a randomly drawn finished issue, whatever its size.',
    'Time is elapsed weekdays from first start to final completion. It includes waiting, and time before a reopened issue was finished again.',
    'Work still running counts as “at least this long”. Started issues draw only from times longer than their age.', PARALLEL,
    ...(model.unknownTail > 0 ? [`${(model.unknownTail * 100).toFixed(1)}% of the distribution is unknown and placed at the longest observed time, which is optimistic.`] : []),
  ]), finishes };
}

/** Each blocking link once. Jira records it on both issues. */
export function linksBetween(issues: Map<string, HistoryIssue>, keys: Set<string>): Array<[string, string]> {
  const found = new Map<string, [string, string]>();
  for (const key of keys) {
    const issue = issues.get(key); if (!issue) continue;
    for (const after of issue.blocks) if (keys.has(after)) found.set(`${key} ${after}`, [key, after]);
    for (const before of issue.blockedBy) if (keys.has(before)) found.set(`${before} ${key}`, [before, key]);
  }
  return [...found.keys()].sort().map((id) => found.get(id)!);
}

export interface HistoryForecast {
  algorithmVersion: string; asOf: string; seed: number; runCount: number; openIssues: number; capacityDays: number | null;
  coverage: HistoryCoverage; methods: Record<'cycleTime' | 'throughput' | 'hybrid', MethodResult>; notes: string[]; digest: string;
}

/** Forecast today's open work from history. `retrievalComplete` false withholds every figure. */
export async function forecastFromHistory(issues: HistoryIssue[], options: { asOf: string; deadline: string | null; seed: number; retrievalComplete: boolean }): Promise<HistoryForecast> {
  const training = trainingAt(issues, Date.parse(options.asOf)); const coverage = describeCoverage(training);
  const open = training.states.filter((item) => item.state !== 'done').map((item) => item.key); const inside = new Set(training.issues.keys()); const openSet = new Set(open);
  // A blocker that was not returned is unknown, unless the link itself says it is
  // done. Finished work holds nothing back.
  const outside = open.flatMap((key) => training.issues.get(key)!.blockedBy.filter((before) => !inside.has(before) && !training.issues.get(key)!.finishedBlockers?.includes(before)).map((before) => `${key} waits for ${before}`));
  const scope: Scope = { keys: open, capacityDays: businessDaysRemaining(options.asOf, options.deadline), links: linksBetween(training.issues, openSet) };
  const methods = Object.fromEntries((['cycleTime', 'throughput', 'hybrid'] as const).map((method) => {
    if (!options.retrievalComplete) return [method, withheld('Jira returned only part of the work, so the open scope is unknown.')];
    if (outside.length && method !== 'throughput') return [method, withheld(`Some blockers are outside this selection and were not read: ${list(outside)}.`)];
    const { finishes: _finishes, ...result } = runMethod(method, training, scope, options.seed); return [method, result];
  })) as HistoryForecast['methods'];
  const notes: string[] = [];
  if (coverage.newestCompletionAgeDays !== null && coverage.newestCompletionAgeDays > HISTORY_RULES.agingDays) notes.push(`The newest completion is ${coverage.newestCompletionAgeDays} days old. The team may work differently now.`);
  if (coverage.created > coverage.finishedInWindow) notes.push(`Scope is growing: ${coverage.created} issues were created and ${coverage.finishedInWindow} finished in the last ${HISTORY_RULES.windowWeeks} weeks. No method adds future scope.`);
  if (coverage.reopened) notes.push(`${coverage.reopened} ${coverage.reopened === 1 ? 'issue was' : 'issues were'} reopened. Their time counts to the last completion.`);
  const body = { algorithmVersion: HISTORY_VERSION, asOf: options.asOf, seed: options.seed >>> 0, runCount: RUNS, openIssues: open.length, capacityDays: scope.capacityDays, coverage, methods, notes };
  return { ...body, digest: await sha256(canonicalJson({ ...body, issues: [...training.issues.values()].map(({ key, created, statusEvents, estimateDays, blocks, blockedBy, finishedBlockers, historyComplete }) => ({ key, created, statusEvents, estimateDays, blocks: [...blocks].sort(), blockedBy: [...blockedBy].sort(), historyComplete, ...(finishedBlockers?.length ? { finishedBlockers: [...finishedBlockers].sort() } : {}) })) })) };
}
