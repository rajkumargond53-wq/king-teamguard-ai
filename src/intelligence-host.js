/**
 * What the Forge host may be asked to compute for decision intelligence, and how that is measured.
 *
 * The engine itself supports graphs of up to 200 issues, and a verifier on a desktop can recompute such a run.
 * A Forge function is slower and is stopped by the platform after 25 seconds, so the app asks for less.
 * Nothing in this file reads or writes Jira or storage, and nothing here changes a computed value.
 */

/**
 * Largest selection the app will run decision intelligence on. It counts every issue, finished or not.
 *
 * Measured on Forge (Development 3.33.0, 2026-12-17, synthetic releases, three runs per size, 42 plans each):
 *   28 issues 1.7 to 3.7 s, 50 issues 2.6 to 3.0 s, 100 issues 3.0 to 4.1 s, 200 issues 6.1 to 7.1 s.
 * 200 finished too, but a real run also has to read Jira and may have more links, so the limit is set one size lower.
 */
export const HOSTED_INTELLIGENCE_ISSUES = 100;

/** Atlassian stops a UI function after 25 seconds. A run is refused before that, so a person gets a reason and not a crash. */
export const INTELLIGENCE_BUDGET_MS = 18_000;
/** The benchmark stops earlier than a normal run. */
export const BENCHMARK_BUDGET_MS = 15_000;
/** The only sizes the benchmark accepts. A caller cannot name another one. */
export const BENCHMARK_SIZES = [28, 50, 100, 200];

export const sizeRefusal = (count) => `Decision intelligence supports up to ${HOSTED_INTELLIGENCE_ISSUES} issues here, and this selection has ${count}. Nothing was searched. Select a smaller release. The forecast and critical path are not affected.`;
export const TIME_REFUSAL = 'Decision intelligence was stopped because it came close to the time Jira allows. No partial result is shown. Select a smaller release, or fewer changes per plan, and run it again.';

/** Thrown between steps when the time is used up. A stopped run gives no result at all, so a partial search is never shown as a full one. */
export class BudgetExceeded extends Error {
  constructor(stage) { super('The time budget was used up.'); this.stage = stage; }
}

/**
 * A stopwatch for one request. `lap` records how long the step that just ended took. `guard` stops the work when the
 * budget is used. Times go to the log, or to the benchmark answer. They never enter an analysis result, because two
 * equal runs must give equal results.
 */
export function hostTimer(startedAt, budgetMs) {
  const stages = {}; const cpuAtStart = process.cpuUsage(); let last = performance.now(); let current = 'start'; let peakRss = 0;
  const add = (name, from, to) => { stages[name] = Math.round(((stages[name] ?? 0) + to - from) * 10) / 10; };
  return {
    stages,
    /** The step `name` has just finished. */
    lap(name) { const now = performance.now(); add(name, last, now); last = now; peakRss = Math.max(peakRss, process.memoryUsage().rss); },
    /** The engine names a stage when it starts, so the time before it belongs to the stage before. */
    onStage(name) { const now = performance.now(); if (current !== 'start') add(current, last, now); last = now; current = name === 'end' ? 'start' : name; peakRss = Math.max(peakRss, process.memoryUsage().rss); },
    guard() { if (performance.now() - startedAt > budgetMs) throw new BudgetExceeded(current); },
    /** CPU time next to elapsed time shows how much processor the host really gave. */
    usage() { const cpu = process.cpuUsage(cpuAtStart); const memory = process.memoryUsage(); return { cpuMs: Math.round((cpu.user + cpu.system) / 1000), rssMb: Math.round(Math.max(peakRss, memory.rss) / 2 ** 20), heapMb: Math.round(memory.heapUsed / 2 ** 20) }; },
  };
}

/** A fixed amount of plain arithmetic. Its time compares processors without involving the engine. */
export function referenceWorkMs() {
  const started = performance.now(); let value = 1;
  for (let step = 0; step < 5_000_000; step += 1) value = Math.imul(value ^ (value >>> 15), 0x01000193) + step | 0;
  // Use the value, so the loop cannot be removed as dead code.
  return value === 0.5 ? 0 : Math.round((performance.now() - started) * 10) / 10;
}

// ---------------------------------------------------------------------------------------------------------------------
// Synthetic benchmark evidence. Invented, fixed, and never mixed with Jira data.

export const BENCHMARK_PROJECT_KEY = 'SYNTH_BENCH';
const CAPTURED_AT = '2026-03-02T09:00:00.000Z';
/** Deadlines chosen so that each size does the full work: the plan as it stands misses the target, and a change meets it. */
const BUSINESS_DAYS = { 28: 40, 50: 44, 100: 57, 200: 118 };

/** The usual Mulberry32 generator, only to lay out the graph. */
function layout(seed) { let state = seed >>> 0; return () => { state = (state + 0x6D2B79F5) >>> 0; let v = Math.imul(state ^ (state >>> 15), state | 1); v ^= v + Math.imul(v ^ (v >>> 7), v | 61); return ((v ^ (v >>> 14)) >>> 0) / 4294967296; }; }

/** Evidence for one benchmark size, in the shape the live path produces. */
export function benchmarkEvidence(size) {
  const random = layout(size); const key = (index) => `${BENCHMARK_PROJECT_KEY}-${index + 1}`; const dependencies = []; const durationMap = {};
  for (let index = 1; index < size; index += 1) for (const step of [1, 5]) {
    if (index % 8 && index >= step && random() < 0.6) dependencies.push({ predecessor: key(index - step), successor: key(index), relation: 'blocks', source: 'jira-issue-link', assumptionId: null });
  }
  for (let index = 0; index < size; index += 1) {
    const days = 1 + Math.floor(random() * 12) / 4;
    durationMap[key(index)] = { kind: 'triangular', optimisticDays: days, mostLikelyDays: days * 1.5, pessimisticDays: days * 3, source: 'jira-original-estimate', assumptionId: `benchmark:${index + 1}` };
  }
  const retrieved = Array.from({ length: size }, (_, index) => ({
    id: `benchmark-${index + 1}`, key: key(index), summary: `Synthetic task ${index + 1}`, projectKey: BENCHMARK_PROJECT_KEY, status: 'To Do', statusCategory: 'new', priority: 'Medium', issueType: 'Task',
    assignee: null, dueDate: null, created: null, updated: null, resolved: null, estimateSeconds: durationMap[key(index)].mostLikelyDays * 28_800, remainingSeconds: null, links: [],
  })).sort((a, b) => (a.key < b.key ? -1 : 1));
  const date = new Date(CAPTURED_AT);
  for (let left = BUSINESS_DAYS[size]; left > 0;) { date.setUTCDate(date.getUTCDate() + 1); if (date.getUTCDay() % 6 !== 0) left -= 1; }
  return { retrieved, durationMap, dependencies, capturedAt: CAPTURED_AT, deadline: date.toISOString(), seed: 20260302 };
}

/** The same question at every size: every kind of change, up to three at a time, with no limit on the team. */
export const BENCHMARK_QUESTION = {
  recovery: { targetProbability: 0.8, shortenDays: 1, allowParallel: true, extendDeadlineDays: 3, optionalIssueKeys: [], requiredApproval: 'human', combineChanges: false },
  resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, requireMeasuredEstimates: false, objective: 'least-change', maxSetSize: 3, utility: null,
};
