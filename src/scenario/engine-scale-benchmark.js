/**
 * Hosted computational benchmark of the graph engine (CPM and 1,000-draw Monte Carlo) on INVENTED work.
 *
 * Why it exists: the hosted job benchmarks of the activation round read real projects that carry no Jira estimates, so
 * the engine correctly reported "insufficient-evidence" and never ran its mathematics. This benchmark measures that
 * mathematics in the Forge runtime on a synthetic snapshot that does have estimates.
 *
 * What it is NOT:
 *   - not Jira retrieval (nothing is read from Jira: no request at all is made here),
 *   - not a job (nothing is queued or stored),
 *   - not decision intelligence (no plan search, no stress tests; that is the separate Performance check),
 *   - not a Jira estimate: every duration is an explicit invented estimate. It is labelled source "human-estimate" with
 *     an assumption id starting "synthetic-benchmark:", provenance "synthetic", and the answer says `synthetic: true`.
 *
 * The graph is the one used by the local scale benchmark and tests (scale-workload.js), with no cross-project links,
 * so the selection is complete by construction and the engine can say "complete".
 */
import { scaleWorkload } from './scale-workload.js';

/** The only sizes accepted. 1,000 is the engine's own node limit (MAX_NODES); it is not raised. */
export const ENGINE_BENCHMARK_SIZES = Object.freeze([200, 500, 1000]);
export const ENGINE_BENCHMARK_SEED = 20261220;
const CAPTURED_AT = '2026-12-20T00:00:00.000Z';

/** The engine input and evidence list for `size` invented issues. Pure and deterministic: the same size gives the same input. */
export function engineBenchmarkInput(size) {
  if (!ENGINE_BENCHMARK_SIZES.includes(size)) throw new RangeError(`Choose one of these sizes: ${ENGINE_BENCHMARK_SIZES.join(', ')}.`);
  const work = scaleWorkload(size, { boundary: false });
  const keys = new Set(work.map((item) => item.key));
  const issues = work.map((item) => ({
    issueKey: item.key, projectKey: item.projectKey, summary: `Synthetic ${item.key}`, status: 'To Do', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null,
    provenance: { state: 'synthetic', source: 'bundled-scenario', scenarioId: 'engine-scale-benchmark' },
  }));
  const durationsByIssue = Object.fromEntries(work.map((item) => [item.key, { kind: 'triangular', ...item.durationDays, source: 'human-estimate', assumptionId: `synthetic-benchmark:${item.key}` }]));
  const dependencies = work.flatMap((item) => item.blocks.filter((target) => keys.has(target)).map((target) => ({ predecessor: item.key, successor: target, relation: 'blocks', source: 'synthetic-scenario', assumptionId: null })));
  const input = { schemaVersion: '1.0.0', tenantSnapshotId: `synthetic-engine-benchmark-${size}`, capturedAt: CAPTURED_AT, projectKeys: [work[0].projectKey], issues, dependencies, durationsByIssue, deadline: null };
  // The evidence list the engine records with its result; every estimate is marked as the invented assumption it is.
  const evidence = work.map((item) => ({ id: item.key, key: item.key, projectKey: item.projectKey, summary: `Synthetic ${item.key}`, estimateSeconds: null, durationSource: 'human-estimate',
    durationDays: item.durationDays, durationAssumptionId: `synthetic-benchmark:${item.key}` }));
  return { input, evidence };
}

/**
 * Run the unchanged engine once on `size` invented issues and report what it did and how long it took.
 * `analyzeGraph` is passed in so the resolver uses the deployed compiled engine and tests can use the same.
 * `clock` and `memory` are injected so the answer's figures, not its timings, are what tests compare.
 */
export async function runEngineBenchmark(analyzeGraph, size, { clock = () => performance.now(), memory = () => process.memoryUsage().rss } = {}) {
  const started = clock();
  const { input, evidence } = engineBenchmarkInput(size);
  const built = clock();
  const result = await analyzeGraph(input, { seed: ENGINE_BENCHMARK_SEED, retrieval: { state: 'complete', issueCount: size, pageCount: 0, warning: null }, evidence });
  const finished = clock();
  const mb = (bytes) => Math.round(bytes / 1024 / 1024);
  const days = (value) => (typeof value === 'number' ? Math.round(value * 100) / 100 : null);
  return {
    size, synthetic: true, scope: 'Synthetic estimates computed in the Forge runtime. No Jira data was read; this is not retrieval, a job, or decision intelligence.',
    edges: input.dependencies.length, state: result.state,
    cpmDays: result.cpm?.projectDurationDays ?? null, criticalPathLength: result.cpm?.criticalPath?.length ?? null,
    p50Days: days(result.monteCarlo?.completionDays?.p50Days), p80Days: days(result.monteCarlo?.completionDays?.p80Days), p95Days: days(result.monteCarlo?.completionDays?.p95Days), draws: result.monteCarlo?.runCount ?? null,
    validationCodes: [...new Set((result.validationIssues ?? []).map((item) => item.code))].sort(),
    // Equal hashes on a laptop and in Forge mean equal answers: a faster host cannot be a less exact one.
    inputHash: result.inputHash ?? null, monteCarloHash: result.monteCarlo?.resultHash ?? null,
    timingsMs: { buildInput: Math.round(built - started), engine: Math.round(finished - built), total: Math.round(finished - started) },
    rssMb: mb(memory()),
  };
}
