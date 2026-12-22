import { describe, expect, it } from 'vitest';
import { analyzeCriticality } from '../../../../src/quant/criticality';
import { analyzeGraph } from '../../../../src/quant/engine';
import { samplePhase4ADraws } from '../../../../src/quant/phase4a';

type Duration = [number, number, number];
const graph = (durations: Record<string, Duration>, links: Array<[string, string]>, deadline: string | null = null): any => ({
  schemaVersion: '1.0.0', tenantSnapshotId: 't', capturedAt: '2026-03-02T09:00:00.000Z', projectKeys: ['T'], deadline,
  issues: Object.keys(durations).map((issueKey) => ({ issueKey, projectKey: 'T', summary: issueKey, statusCategory: 'new' })),
  dependencies: links.map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
  durationsByIssue: Object.fromEntries(Object.entries(durations).map(([key, [optimisticDays, mostLikelyDays, pessimisticDays]]) => [key, { kind: 'triangular', optimisticDays, mostLikelyDays, pessimisticDays, source: 'human-estimate', assumptionId: key }])),
});
const computed = (input: any, seed = 7) => {
  const result = analyzeCriticality(input, seed);
  if (result.state !== 'computed') throw new Error(result.reason);
  return { ...result, byKey: Object.fromEntries(result.items.map((item) => [item.issueKey, item])) };
};

describe('probabilistic critical path', () => {
  it('matches CPM exactly when every duration is fixed, including tied paths', async () => {
    const input = graph({ 'T-1': [1, 1, 1], 'T-2': [3, 3, 3], 'T-3': [2, 2, 2], 'T-4': [1, 1, 1], 'T-5': [3, 3, 3] }, [['T-1', 'T-2'], ['T-1', 'T-3'], ['T-1', 'T-5'], ['T-2', 'T-4'], ['T-3', 'T-4'], ['T-5', 'T-4']]);
    const analysis = await analyzeGraph(input, { seed: 7, retrieval: { state: 'complete', issueCount: 5, pageCount: 1, warning: null }, evidence: [] });
    const timings = analysis.cpm?.state === 'computed' ? analysis.cpm.nodeTimings : [];
    expect(timings).toHaveLength(5);
    const { byKey } = computed(input);
    for (const timing of timings) expect(byKey[timing.issueKey].criticalityIndex).toBe(timing.critical ? 1 : 0);
  });

  it('gives a certain path 1 and an unreachable one 0, and splits disjoint rivals so they sum to 1', () => {
    const { byKey, maxStandardError } = computed(graph({ 'T-1': [1, 2, 3], 'T-2': [2, 5, 8], 'T-3': [2, 5, 8], 'T-4': [0.1, 0.2, 0.3], 'T-5': [1, 1, 2] }, [['T-1', 'T-2'], ['T-1', 'T-3'], ['T-1', 'T-4'], ['T-2', 'T-5'], ['T-3', 'T-5'], ['T-4', 'T-5']]));
    expect(byKey['T-1'].criticalityIndex).toBe(1);
    expect(byKey['T-5'].criticalityIndex).toBe(1);
    expect(byKey['T-4'].criticalityIndex).toBe(0);
    expect(byKey['T-2'].criticalityIndex + byKey['T-3'].criticalityIndex).toBeCloseTo(1, 12);
    // Identical independent rivals have a true share of one half.
    expect(Math.abs(byKey['T-2'].criticalityIndex - 0.5)).toBeLessThan(4 * maxStandardError);
  });

  it('agrees with an independent path enumeration on an irregular graph, run by run', () => {
    const links: Array<[string, string]> = [['T-1', 'T-3'], ['T-2', 'T-3'], ['T-2', 'T-4'], ['T-3', 'T-5'], ['T-4', 'T-5'], ['T-4', 'T-6']];
    const input = graph({ 'T-1': [1, 3, 6], 'T-2': [2, 2.5, 5], 'T-3': [1, 2, 4], 'T-4': [1, 2, 6], 'T-5': [1, 1, 3], 'T-6': [0, 2, 5] }, links, '2026-03-11T23:59:59.000Z');
    const paths = [['T-1', 'T-3', 'T-5'], ['T-2', 'T-3', 'T-5'], ['T-2', 'T-4', 'T-5'], ['T-2', 'T-4', 'T-6']];
    const sampled = samplePhase4ADraws(input, 99);
    if (sampled.state !== 'computed') throw new Error('unexpected');
    const counts: Record<string, number> = {}; const late: Record<string, number> = {}; let lateRuns = 0;
    for (let run = 0; run < 1000; run += 1) {
      const lengths = paths.map((path) => path.reduce((sum, key) => sum + sampled.draws.issueDurations[key][run], 0));
      const longest = Math.max(...lengths);
      const missed = longest > 8; // Mon 2 March to Wed 11 March is eight weekdays.
      if (missed) lateRuns += 1;
      for (const key of new Set(paths.filter((_, index) => longest - lengths[index] < 1e-9).flat())) { counts[key] = (counts[key] ?? 0) + 1; if (missed) late[key] = (late[key] ?? 0) + 1; }
    }
    const result = computed(input, 99);
    expect(result.lateRunCount).toBe(lateRuns);
    expect(lateRuns).toBeGreaterThan(50);
    for (const [key, item] of Object.entries(result.byKey)) {
      expect(item.criticalityIndex).toBe((counts[key] ?? 0) / 1000);
      expect(item.lateRunCriticality).toBe((late[key] ?? 0) / lateRuns);
    }
  });

  it('repeats exactly for one seed and refuses cyclic or incomplete input', () => {
    const input = graph({ 'T-1': [1, 2, 4], 'T-2': [1, 3, 4] }, []);
    expect(analyzeCriticality(input, 5)).toEqual(analyzeCriticality(structuredClone(input), 5));
    expect(analyzeCriticality(graph({ 'T-1': [1, 1, 1], 'T-2': [1, 1, 1] }, [['T-1', 'T-2'], ['T-2', 'T-1']]), 5).state).toBe('unavailable');
    const missing = graph({ 'T-1': [1, 1, 1], 'T-2': [1, 1, 1] }, []); delete missing.durationsByIssue['T-2'];
    expect(analyzeCriticality(missing, 5).state).toBe('unavailable');
  });

  it('stays bounded at the 1,000 issue limit', () => {
    const durations = Object.fromEntries(Array.from({ length: 1000 }, (_, n) => [`T-${n + 1}`, [1, 2, 4] as Duration]));
    const links = Array.from({ length: 11_000 }, (_, n): [string, string] => [`T-${(n % 950) + 1}`, `T-${(n % 950) + 2 + Math.floor(n / 950)}`]);
    const started = performance.now();
    expect(analyzeCriticality(graph(durations, links), 1).state).toBe('computed');
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
