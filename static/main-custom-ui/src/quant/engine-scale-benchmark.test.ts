import { describe, expect, it } from 'vitest';
// Phase 1 gap closure: a hosted benchmark of the engine's mathematics on INVENTED estimates (never Jira estimates).
import { analyzeGraph } from '../../../../src/quant/runtime/engine.js';
import { ENGINE_BENCHMARK_SIZES, engineBenchmarkInput, runEngineBenchmark } from '../../../../src/scenario/engine-scale-benchmark.js';

/** Independent reference: the longest most-likely path, by plain memoised recursion (not the engine's topological pass). */
function referenceLongestPath(input: ReturnType<typeof engineBenchmarkInput>['input']) {
  const into = new Map<string, string[]>();
  for (const edge of input.dependencies) into.set(edge.successor, [...(into.get(edge.successor) ?? []), edge.predecessor]);
  const finish = new Map<string, number>();
  const end = (key: string): number => {
    if (finish.has(key)) return finish.get(key)!;
    const value = Math.max(0, ...(into.get(key) ?? []).map(end)) + input.durationsByIssue[key].mostLikelyDays;
    finish.set(key, value); return value;
  };
  return Math.max(...input.issues.map((issue) => end(issue.issueKey)));
}

describe('engine scale benchmark (synthetic)', () => {
  it('accepts only 200, 500 and 1,000 issues; the engine limit is not raised', () => {
    expect(ENGINE_BENCHMARK_SIZES).toEqual([200, 500, 1000]);
    for (const size of [0, 199, 1001, 2000, Number.NaN]) expect(() => engineBenchmarkInput(size)).toThrow(RangeError);
  });

  it('labels every estimate as an invented assumption, never as a Jira estimate, and links only inside the selection', () => {
    const { input, evidence } = engineBenchmarkInput(500); const keys = new Set(input.issues.map((issue) => issue.issueKey));
    expect(input.issues).toHaveLength(500);
    expect(Object.values(input.durationsByIssue).every((d: any) => d.source === 'human-estimate' && d.assumptionId.startsWith('synthetic-benchmark:'))).toBe(true);
    expect(input.issues.every((issue) => issue.provenance.state === 'synthetic')).toBe(true);
    expect(evidence.every((item) => item.durationSource === 'human-estimate' && item.estimateSeconds === null)).toBe(true);
    expect(input.dependencies.every((edge) => keys.has(edge.predecessor) && keys.has(edge.successor))).toBe(true);
  });

  it.each(ENGINE_BENCHMARK_SIZES)('at %i issues the engine completes, matches an independent critical path, and repeats exactly', async (size) => {
    const first = await runEngineBenchmark(analyzeGraph, size); const second = await runEngineBenchmark(analyzeGraph, size);
    expect(first).toMatchObject({ size, synthetic: true, state: 'complete', draws: 1000, validationCodes: [] });
    expect(first.cpmDays).toBeCloseTo(referenceLongestPath(engineBenchmarkInput(size).input), 9);
    expect(first.p50Days!).toBeGreaterThanOrEqual(0); expect(first.p50Days!).toBeLessThanOrEqual(first.p80Days!); expect(first.p80Days!).toBeLessThanOrEqual(first.p95Days!);
    expect([second.inputHash, second.monteCarloHash, second.p80Days]).toEqual([first.inputHash, first.monteCarloHash, first.p80Days]);
    expect(first.scope).toMatch(/No Jira data was read/);
  }, 60_000);
});
