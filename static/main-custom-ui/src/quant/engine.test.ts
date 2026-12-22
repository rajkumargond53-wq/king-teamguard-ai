import { afterAll, describe, expect, it } from 'vitest';
import { analyzeGraph, createJiraDuration, jiraBlockingEdge, mulberry32, nearestRankPercentile } from '../../../../src/quant/engine';
import { createMathReceipt } from '../../../../src/quant/phase3b';
import type { DecisionGraphInputV1, DurationDistribution } from '../../../../src/quant/contracts';

const start = '2026-12-14T09:00:00.000Z';
const duration = (days: number): DurationDistribution => ({ kind: 'triangular', optimisticDays: days, mostLikelyDays: days, pessimisticDays: days, source: 'jira-original-estimate', assumptionId: `test:${days}` });
const issue = (issueKey: string) => ({ issueKey, projectKey: issueKey.split('-')[0], summary: `Summary ${issueKey}`, status: 'Open', statusCategory: 'new' as const, priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live' as const, source: 'jira' as const, permissionMode: 'asUser' as const, fetchedAt: start, snapshotId: 'snapshot-fixture' } });
const graph = (keys: string[], pairs: [string, string][], days: Record<string, number> = Object.fromEntries(keys.map((key) => [key, 1]))): DecisionGraphInputV1 => ({
  schemaVersion: '1.0.0', tenantSnapshotId: 'snapshot-fixture', capturedAt: start, projectKeys: [...new Set(keys.map((key) => key.split('-')[0]))],
  issues: keys.map(issue), dependencies: pairs.map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
  durationsByIssue: Object.fromEntries(Object.entries(days).map(([key, amount]) => [key, duration(amount)])), deadline: null,
});
const complete = { state: 'complete' as const, issueCount: 0, pageCount: 1, warning: null };
const evidence = (keys: string[]) => keys.map((key) => ({ id: key, key, projectKey: key.split('-')[0], summary: `Summary ${key}`, estimateSeconds: 28800, durationSource: 'jira-original-estimate' as const, durationDays: { optimisticDays: 1, mostLikelyDays: 1, pessimisticDays: 1 }, durationAssumptionId: `jira-original-estimate:${key}` }));
const run = (input: DecisionGraphInputV1, seed = 42) => analyzeGraph(input, { seed, retrieval: { ...complete, issueCount: input.issues.length }, evidence: evidence(input.issues.map((item) => item.issueKey)) });

describe('Phase 3A deterministic quantitative engine', () => {
  it('binds receipts to snapshot time and estimate provenance while preserving no-deadline numerical results', async () => {
    const input = graph(['A-1', 'A-2'], [['A-1', 'A-2']]);
    const calculate = async (fixture: DecisionGraphInputV1) => createMathReceipt(fixture, await run(fixture), 42);
    const [original, repeated, later, humanEstimate] = await Promise.all([
      calculate(input), calculate(structuredClone(input)),
      calculate({ ...input, capturedAt: '2026-12-14T09:00:00.001Z' }),
      calculate({ ...input, durationsByIssue: { ...input.durationsByIssue,
        'A-1': { ...input.durationsByIssue['A-1'], source: 'human-estimate', assumptionId: 'user-estimate:A-1' } } }),
    ]);
    expect(repeated).toEqual(original);
    for (const receipt of [later, humanEstimate]) {
      expect(receipt.normalizedInput.deadline).toBeNull();
      expect(receipt.result.monteCarlo?.deadlineSuccessProbability).toBeNull();
      expect(receipt.result.monteCarlo?.completionDays).toEqual(original.result.monteCarlo?.completionDays);
      expect(receipt.graphSnapshotSha256).toBe(original.graphSnapshotSha256);
      expect(receipt.result.monteCarlo?.inputHash).not.toBe(original.result.monteCarlo?.inputHash);
      expect(receipt.result.monteCarlo?.resultHash).not.toBe(original.result.monteCarlo?.resultHash);
      expect(receipt.mathematicalResultHash).not.toBe(original.mathematicalResultHash);
    }
  });

  it('calculates ES/EF/LS/LF, slack and ordered critical path for a known chain with a disconnected node', async () => {
    const result = await run(graph(['A-1', 'A-2', 'A-3'], [['A-1', 'A-2']], { 'A-1': 2, 'A-2': 3, 'A-3': 1 }));
    expect(result.state).toBe('complete');
    expect(result.cpm?.state).toBe('computed');
    if (result.cpm?.state !== 'computed') return;
    expect(result.cpm.projectDurationDays).toBe(5);
    expect(result.cpm.criticalPath).toEqual(['A-1', 'A-2']);
    expect(result.cpm.nodeTimings.find((node) => node.issueKey === 'A-2')).toMatchObject({ earliestStartDays: 2, earliestFinishDays: 5, latestStartDays: 2, latestFinishDays: 5, slackDays: 0, critical: true });
    expect(result.cpm.nodeTimings.find((node) => node.issueKey === 'A-3')?.slackDays).toBe(4);
    expect(result.graph.blastRadiusByIssue['A-1']).toEqual({ upstream: 0, downstream: 1 });
  });

  it('maps Jira outward and inward Blocks links to predecessor → successor and ignores unrelated links', () => {
    expect(jiraBlockingEdge('A-1', 'A-2', 'Blocks', 'outward')).toMatchObject({ predecessor: 'A-1', successor: 'A-2' });
    expect(jiraBlockingEdge('A-2', 'A-1', 'Blocks', 'inward')).toMatchObject({ predecessor: 'A-1', successor: 'A-2' });
    expect(jiraBlockingEdge('A-1', 'A-2', 'relates to', 'outward')).toBeNull();
  });

  it('deduplicates edges and reports non-blocking links without scheduling them', async () => {
    const input = graph(['A-1', 'A-2'], [['A-1', 'A-2'], ['A-1', 'A-2']]);
    input.dependencies.push({ predecessor: 'A-1', successor: 'A-2', relation: 'relates-to', source: 'jira-issue-link', assumptionId: null });
    const result = await run(input);
    expect(result.graph.edgeCount).toBe(1);
    expect(result.graph.unrelatedLinkCount).toBe(1);
    expect(result.cpm?.state).toBe('computed');
  });

  it('fails closed with explicit cyclic component and no CPM or probability', async () => {
    const result = await run(graph(['A-1', 'A-2', 'A-3'], [['A-1', 'A-2'], ['A-2', 'A-1'], ['A-2', 'A-3']]));
    expect(result.state).toBe('invalid-input');
    expect(result.graph.cycleComponents).toEqual([['A-1', 'A-2']]);
    expect(result.validationIssues.some((item) => item.code === 'CYCLE')).toBe(true);
    expect(result.cpm).toBeNull();
    expect(result.monteCarlo).toBeNull();
  });

  it('reports external endpoints and missing durations without producing a forecast', async () => {
    const input = graph(['A-1', 'A-2'], [['A-1', 'OUT-9']]);
    delete input.durationsByIssue['A-2'];
    const result = await run(input);
    expect(result.graph.missingNodes).toEqual(['OUT-9']);
    expect(result.validationIssues.map((item) => item.code)).toContain('MISSING_ENDPOINT');
    expect(result.validationIssues.map((item) => item.code)).toContain('MISSING_DURATION');
    expect(result.monteCarlo).toBeNull();
  });

  it('distinguishes an empty retrieval from a valid zero-duration forecast', async () => {
    const result = await run(graph([], []));
    expect(result.state).toBe('empty');
    expect(result.graph.nodeCount).toBe(0);
    expect(result.cpm).toBeNull();
    expect(result.monteCarlo).toBeNull();
  });

  it('rejects malformed duration values and duplicate issue nodes', async () => {
    const input = graph(['A-1', 'A-2'], []);
    input.issues.push(issue('A-1'));
    input.durationsByIssue['A-2'] = { ...duration(3), optimisticDays: 4 };
    const result = await run(input);
    expect(result.validationIssues.map((item) => item.code)).toContain('DUPLICATE_ISSUE');
    expect(result.validationIssues.map((item) => item.code)).toContain('INVALID_DURATION');
    expect(result.cpm).toBeNull();
  });

  it('reproduces seeded samples and input hashes after issue and edge reordering', async () => {
    const first = graph(['A-1', 'A-2', 'A-3'], [['A-1', 'A-2'], ['A-1', 'A-3']], { 'A-1': 1, 'A-2': 2, 'A-3': 3 });
    for (const item of Object.values(first.durationsByIssue)) Object.assign(item, { optimisticDays: 0.5, pessimisticDays: 4 });
    const second = structuredClone(first);
    second.issues.reverse(); second.dependencies.reverse();
    const result1 = await run(first, 1234); const result2 = await run(second, 1234); const result3 = await run(second, 1235);
    expect(result1.inputHash).toBe(result2.inputHash);
    expect(result1).toEqual(result2);
    expect(result1.monteCarlo).toEqual(result2.monteCarlo);
    expect(result1.monteCarlo?.resultHash).not.toBe(result3.monteCarlo?.resultHash);
    expect(result1.monteCarlo?.runCount).toBe(1000);
  });

  it('uses nearest-rank percentiles and validates inputs', () => {
    const sorted = Array.from({ length: 1000 }, (_, index) => index + 1);
    expect(nearestRankPercentile(sorted, 0.5)).toBe(500);
    expect(nearestRankPercentile(sorted, 0.8)).toBe(800);
    expect(nearestRankPercentile(sorted, 0.95)).toBe(950);
    expect(() => nearestRankPercentile([], 0.5)).toThrow();
    expect(createJiraDuration(28800)).toMatchObject({ optimisticDays: 1, mostLikelyDays: 1, pessimisticDays: 1 });
    expect(createJiraDuration(-1)).toBeNull();
    const randomA = mulberry32(101); const randomB = mulberry32(101);
    expect(Array.from({ length: 10 }, randomA)).toEqual(Array.from({ length: 10 }, randomB));
  });
});

let benchmarkReport: Record<string, unknown> | null = null;
describe('Phase 3A local bounded benchmark', () => {
  it('analyzes 500 nodes, 1,200 edges and 1,000 seeded runs over the full input', async () => {
    const keys = Array.from({ length: 500 }, (_, index) => `BEN-${index + 1}`);
    const pairs: [string, string][] = [];
    for (let index = 0; index < keys.length - 1; index += 1) pairs.push([keys[index], keys[index + 1]]);
    let cursor = 0;
    while (pairs.length < 1200) {
      const from = cursor % (keys.length - 2); const to = Math.min(keys.length - 1, from + 2 + ((cursor * 17) % 31));
      if (!pairs.some(([a, b]) => a === keys[from] && b === keys[to])) pairs.push([keys[from], keys[to]]);
      cursor += 1;
    }
    const input = graph(keys, pairs, Object.fromEntries(keys.map((key) => [key, 1])));
    for (const estimate of Object.values(input.durationsByIssue)) Object.assign(estimate, { optimisticDays: 0.5, mostLikelyDays: 1, pessimisticDays: 2 });
    const started = performance.now();
    const result = await run(input, 20261212);
    const measuredMs = performance.now() - started;
    expect(result.graph.nodeCount).toBe(500);
    expect(result.graph.edgeCount).toBe(1200);
    expect(result.monteCarlo?.runCount).toBe(1000);
    expect(result.state).toBe('complete');
    benchmarkReport = { environment: { node: process.version, platform: process.platform, arch: process.arch }, nodes: result.graph.nodeCount, edges: result.graph.edgeCount, iterations: result.monteCarlo?.runCount, measuredWallMs: Number(measuredMs.toFixed(2)) };
  });
});

afterAll(() => { if (benchmarkReport) console.info(`PHASE3A_BENCHMARK ${JSON.stringify(benchmarkReport)}`); });
