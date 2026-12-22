import { afterAll, describe, expect, it } from 'vitest';
import { analyzeGraph } from '../../../../src/quant/engine';
import { analyzeChaos, analyzeSensitivity, certifyFeasibility, createMathReceipt, verifyMathReceipt } from '../../../../src/quant/phase3b';
import type { DecisionGraphInputV1, DurationDistribution } from '../../../../src/quant/contracts';

const capturedAt = '2026-12-12T09:00:00.000Z';
const distribution = (key: string): DurationDistribution => ({ kind: 'triangular', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 3, source: 'human-estimate', assumptionId: `assumption:${key}` });
const synthetic = (count: number): DecisionGraphInputV1 => {
  const issues = Array.from({ length: count }, (_, i) => { const issueKey = `BEN-${i + 1}`; return { issueKey, projectKey: 'BEN', summary: `Synthetic ${i}`, status: 'Open', statusCategory: 'new' as const, priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live' as const, source: 'jira' as const, permissionMode: 'asUser' as const, fetchedAt: capturedAt, snapshotId: 'test' } }; });
  const dependencies = Array.from({ length: Math.max(0, count - 1) }, (_, i) => ({ predecessor: `BEN-${i + 1}`, successor: `BEN-${i + 2}`, relation: 'blocks' as const, source: 'jira-issue-link' as const, assumptionId: null }));
  for (let i = 0; i < count - 2; i += 3) dependencies.push({ predecessor: `BEN-${i + 1}`, successor: `BEN-${i + 3}`, relation: 'blocks', source: 'jira-issue-link', assumptionId: null });
  return { schemaVersion: '1.0.0', tenantSnapshotId: 'local-fixture', capturedAt, projectKeys: ['BEN'], issues, dependencies, durationsByIssue: Object.fromEntries(issues.map((item) => [item.issueKey, distribution(item.issueKey)])), deadline: '2026-12-30T23:59:59.000Z' };
};
const retrieval = { state: 'complete' as const, issueCount: 0, pageCount: 1, warning: null };
const issueIds = (input: DecisionGraphInputV1) => Object.fromEntries(input.issues.map((item, index) => [item.issueKey, String(index + 1)]));
const tgexecUncertainty = (): DecisionGraphInputV1 => {
  const input = synthetic(4);
  input.projectKeys = ['TGEXEC']; input.deadline = null;
  input.issues = input.issues.map((item) => ({ ...item, issueKey: item.issueKey.replace('BEN-', 'TGEXEC-'), projectKey: 'TGEXEC' }));
  input.dependencies = [{ predecessor: 'TGEXEC-1', successor: 'TGEXEC-2', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }, { predecessor: 'TGEXEC-2', successor: 'TGEXEC-4', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }];
  const values = [[1, 2, 4], [2, 3, 5], [1, 2, 4], [1, 1, 3]];
  input.durationsByIssue = Object.fromEntries(input.issues.map((item, index) => { const [optimisticDays, mostLikelyDays, pessimisticDays] = values[index]; return [item.issueKey, { kind: 'triangular', optimisticDays, mostLikelyDays, pessimisticDays, source: 'human-estimate', assumptionId: `fixture:${item.issueKey}` }]; }));
  return input;
};

describe('Phase 3B sensitivity, chaos, feasibility and receipts', () => {
  it('uses stable issue-keyed common random numbers and computes a controlled duration counterfactual', async () => {
    const input = synthetic(4); const first = await analyzeSensitivity(input, { seed: 314159, retrieval: { ...retrieval, issueCount: 4 }, candidateLimit: 4 });
    const reordered = structuredClone(input); reordered.issues.reverse(); reordered.dependencies.reverse();
    const second = await analyzeSensitivity(reordered, { seed: 314159, retrieval: { ...retrieval, issueCount: 4 }, candidateLimit: 4 });
    expect(first.result).toEqual(second.result);
    expect(first.result?.items[0].impact.p50Days).toBeLessThan(0);
    expect(first.result?.items[0].intervention.durationReductionDays).toBe(1);
  });

  it('reproduces the explicit four-issue TGEXEC uncertainty fixture and receipt without a deadline', async () => {
    const input = tgexecUncertainty();
    const analyze = () => analyzeGraph(input, { seed: 314159, retrieval: { ...retrieval, issueCount: 4 }, evidence: [] });
    const first = await analyze(); const second = await analyze();
    expect(first).toMatchObject({ state: 'complete', cpm: { projectDurationDays: 6, criticalPath: ['TGEXEC-1', 'TGEXEC-2', 'TGEXEC-4'] }, monteCarlo: { runCount: 1000, deadlineSuccessProbability: null } });
    expect(first.monteCarlo?.completionDays?.p50Days).toBeLessThan(first.monteCarlo?.completionDays?.p95Days ?? 0);
    expect(first.monteCarlo?.resultHash).toBe(second.monteCarlo?.resultHash);
    const receipt = await createMathReceipt(input, first, 314159);
    expect(await verifyMathReceipt(receipt, { ...retrieval, issueCount: 4 }, input.issues.map((item) => item.issueKey), ['TGEXEC'])).toMatchObject({ status: 'verified' });
    expect(await verifyMathReceipt({ ...receipt, mathematicalResultHash: '0'.repeat(64) }, { ...retrieval, issueCount: 4 }, input.issues.map((item) => item.issueKey), ['TGEXEC'])).toMatchObject({ status: 'tampered' });
  });

  it('reports slack-filtered, candidate-limited and budget-skipped issues separately', async () => {
    const input = tgexecUncertainty();
    const days = [2, 3, 2, 1];
    input.issues.forEach((item, index) => { input.durationsByIssue[item.issueKey] = { ...distribution(item.issueKey), optimisticDays: days[index], mostLikelyDays: days[index], pessimisticDays: days[index] }; });
    const result = await analyzeSensitivity(input, { seed: 314159, retrieval: { ...retrieval, issueCount: 4 } });
    expect(result).toMatchObject({ state: 'partial', completion: 'slack-threshold', eligibleCount: 3, evaluated: ['TGEXEC-1', 'TGEXEC-2', 'TGEXEC-4'], skippedDetails: [{ issueKey: 'TGEXEC-3', reason: 'slack-threshold' }] });
    const limited = await analyzeSensitivity(input, { seed: 314159, retrieval: { ...retrieval, issueCount: 4 }, candidateLimit: 2 });
    expect(limited).toMatchObject({ state: 'partial', completion: 'bounded-candidate-limit', eligibleCount: 3 });
    expect(limited.skippedDetails).toContainEqual({ issueKey: 'TGEXEC-4', reason: 'candidate-limit' });
    const noBudget = await analyzeSensitivity(input, { seed: 314159, retrieval: { ...retrieval, issueCount: 4 }, budgetMs: 0 });
    expect(noBudget).toMatchObject({ state: 'partial', completion: 'budget-exhausted', evaluated: [] });
    expect(noBudget.skippedDetails?.filter((item) => item.reason === 'budget-exhausted')).toHaveLength(3);
  });

  it('evaluates each of the five read-only chaos scenarios with explicit user assumptions', async () => {
    const input = synthetic(5); const scenarios = ['key-engineer-absence','upstream-api-delay','critical-qa-regression','mid-sprint-scope-creep','review-bottleneck'] as const;
    const assumptions = Object.fromEntries(scenarios.map((id, index) => [id, { issueKeys: [`BEN-${index + 1}`], delayDays: 1, rationale: `Explicit test shock ${index + 1}`, source: 'explicit-user-assumption' as const }]));
    const output = await analyzeChaos(input, { seed: 9, retrieval: { ...retrieval, issueCount: 5 }, assumptions, issueIds: issueIds(input) });
    expect(output.state).toBe('complete');
    expect(output.result?.scenarios.map((item) => item.id)).toEqual(scenarios);
    expect(output.result?.scenarios.every((item) => item.state === 'computed' && item.baseline && item.shocked && item.affectedIssues[0].jiraIssueId)).toBe(true);
    expect(output.result?.scenarios[0].deltas?.p50Days).toBeGreaterThan(0);
  });

  it('returns insufficient workforce evidence when no assumption is supplied and rejects malformed shocks', async () => {
    const input = synthetic(2); const missing = await analyzeChaos(input, { seed: 1, retrieval: { ...retrieval, issueCount: 2 }, assumptions: {} });
    expect(missing.result?.scenarios.every((item) => item.state === 'insufficient-evidence')).toBe(true);
    const invalid = await analyzeChaos(input, { seed: 1, retrieval: { ...retrieval, issueCount: 2 }, assumptions: { 'review-bottleneck': { issueKeys: ['OTHER-9'], delayDays: -1, rationale: '', source: 'explicit-user-assumption' } } });
    expect(invalid.result?.scenarios.find((item) => item.id === 'review-bottleneck')?.state).toBe('invalid-input');
  });

  it('proves only when explicit guaranteed lower bounds exceed capacity', () => {
    const input = synthetic(3); input.dependencies = input.dependencies.slice(0, 2);
    const valid = certifyFeasibility(input, { 'BEN-1': 2, 'BEN-2': 3, 'BEN-3': 1 }, 4);
    expect(valid.state).toBe('proven-infeasible-under-explicit-lower-bounds');
    expect(valid.minimumPathDays).toBe(6); expect(valid.requiredRelaxationDays).toBe(2); expect(valid.criticalLowerBoundPath).toEqual(['BEN-1','BEN-2','BEN-3']);
    expect(certifyFeasibility(input, null, 4).state).toBe('not-proven');
    expect(certifyFeasibility(input, { 'BEN-1': 2 }, 4).state).toBe('not-proven');
    expect(certifyFeasibility(input, { 'BEN-1': -2,'BEN-2': 3,'BEN-3': 1 }, 4).state).toBe('invalid-input');
    expect(certifyFeasibility(input, { 'BEN-1': 1,'BEN-2': 1,'BEN-3': 1 }, 4).state).toBe('feasible-bound-only');
    const boundary = certifyFeasibility(input, { 'BEN-1': 2, 'BEN-2': 3, 'BEN-3': 1 }, 6);
    expect(boundary.state).toBe('feasible-bound-only'); expect(boundary.requiredRelaxationDays).toBe(0);
    input.dependencies.push({ predecessor: 'BEN-1', successor: 'OUT-1', relation: 'relates-to', source: 'jira-issue-link', assumptionId: null });
    expect(certifyFeasibility(input, { 'BEN-1': 2, 'BEN-2': 3, 'BEN-3': 1 }, 4).state).toBe('proven-infeasible-under-explicit-lower-bounds');
  });

  it('round-trips canonical JSON receipts and detects numeric, seed, graph, and result tampering', async () => {
    const input = synthetic(3); const analysis = await analyzeGraph(input, { seed: 77, retrieval: { ...retrieval, issueCount: 3 }, evidence: [] });
    const receipt = await createMathReceipt(input, analysis, 77);
    const reversed = structuredClone(input); reversed.issues.reverse(); reversed.dependencies.reverse();
    const analysis2 = await analyzeGraph(reversed, { seed: 77, retrieval: { ...retrieval, issueCount: 3 }, evidence: [] });
    const receipt2 = await createMathReceipt(reversed, analysis2, 77);
    expect(receipt.graphSnapshotSha256).toBe(receipt2.graphSnapshotSha256);
    expect(receipt.mathematicalResultHash).toBe(receipt2.mathematicalResultHash);
    const imported = JSON.parse(JSON.stringify(receipt));
    expect(await verifyMathReceipt(imported, { ...retrieval, issueCount: 3 }, ['BEN-1','BEN-2','BEN-3'], ['BEN'])).toMatchObject({ status: 'verified' });
    const duplicateEdgeInput = structuredClone(input); duplicateEdgeInput.dependencies.push(structuredClone(duplicateEdgeInput.dependencies[0]));
    const duplicateAnalysis = await analyzeGraph(duplicateEdgeInput, { seed: 77, retrieval: { ...retrieval, issueCount: 3 }, evidence: [] });
    const duplicateReceipt = await createMathReceipt(duplicateEdgeInput, duplicateAnalysis, 77);
    expect(duplicateReceipt.normalizedInput.dependencies).toHaveLength(duplicateAnalysis.evidence.dependencies.length);
    expect(await verifyMathReceipt(duplicateReceipt, { ...retrieval, issueCount: 3 }, ['BEN-1','BEN-2','BEN-3'], ['BEN'])).toMatchObject({ status: 'verified' });
    expect(await verifyMathReceipt(receipt, { ...retrieval, issueCount: 3 }, ['OTHER-1'], ['BEN'])).toMatchObject({ status: 'failed' });
    const numeric = structuredClone(receipt); numeric.result.monteCarlo!.completionDays!.p50Days += 1;
    const seed = structuredClone(receipt); seed.normalizedInput.seed += 1;
    const graph = structuredClone(receipt); graph.graphSnapshotSha256 = `${graph.graphSnapshotSha256[0] === '0' ? '1' : '0'}${graph.graphSnapshotSha256.slice(1)}`;
    const result = structuredClone(receipt); result.mathematicalResultHash = `${result.mathematicalResultHash[0] === '0' ? '1' : '0'}${result.mathematicalResultHash.slice(1)}`;
    for (const tampered of [numeric, seed, graph, result]) expect(await verifyMathReceipt(tampered, { ...retrieval, issueCount: 3 }, ['BEN-1','BEN-2','BEN-3'], ['BEN'])).toMatchObject({ status: 'tampered' });
    expect(await verifyMathReceipt('{bad json' as never, { ...retrieval, issueCount: 3 })).toMatchObject({ status: 'invalid' });
    expect(await verifyMathReceipt({}, { ...retrieval, issueCount: 3 })).toMatchObject({ status: 'invalid' });
    const unsupported = structuredClone(receipt); unsupported.algorithmVersion = 'future-version';
    expect(await verifyMathReceipt(unsupported, { ...retrieval, issueCount: 3 })).toMatchObject({ status: 'unsupported-version' });
    const oversized = { ...receipt, extraEvidence: 'x'.repeat(512 * 1024) };
    expect(await verifyMathReceipt(oversized as never, { ...retrieval, issueCount: 3 })).toMatchObject({ status: 'invalid' });
  });

  it('stops at a zero computation budget and reports every skipped candidate explicitly', async () => {
    const input = synthetic(4); const result = await analyzeSensitivity(input, { seed: 2, retrieval: { ...retrieval, issueCount: 4 }, budgetMs: 0, candidateLimit: 4 });
    expect(result.state).toBe('partial'); expect(result.completion).toBe('budget-exhausted'); expect(result.evaluated).toHaveLength(0); expect(result.skipped.length).toBe(4);
  });
});

const benchmarkRows: Record<string, unknown>[] = [];
describe('Phase 3B local sensitivity and five-shock benchmark', () => {
  for (const count of [200, 500, 1000]) it(`benchmarks ${count} nodes with bounded sensitivity and five shocks`, async () => {
    const input = synthetic(count); const edges = input.dependencies.length; const before = process.memoryUsage(); const started = performance.now();
    const sensitivity = await analyzeSensitivity(input, { seed: 20261212, retrieval: { ...retrieval, issueCount: count }, candidateLimit: 2, budgetMs: 15_000, issueIds: issueIds(input) });
    const scenarios = ['key-engineer-absence','upstream-api-delay','critical-qa-regression','mid-sprint-scope-creep','review-bottleneck'] as const;
    const assumptions = Object.fromEntries(scenarios.map((id, index) => [id, { issueKeys: [`BEN-${index + 1}`], delayDays: 1, rationale: 'Synthetic benchmark shock', source: 'explicit-user-assumption' as const }]));
    const chaos = await analyzeChaos(input, { seed: 20261212, retrieval: { ...retrieval, issueCount: count }, assumptions, budgetMs: 15_000 });
    const after = process.memoryUsage(); const measuredMs = performance.now() - started;
    expect(sensitivity.evaluated.length).toBeGreaterThan(0); expect(chaos.result?.scenarios.filter((item) => item.state === 'computed').length).toBe(5);
    benchmarkRows.push({ environment: { node: process.version, platform: process.platform, arch: process.arch }, nodes: count, edges, iterationsPerCompleteSimulation: 1000, sensitivityEvaluated: sensitivity.evaluated.length, sensitivityStatus: sensitivity.state, chaosEvaluated: chaos.evaluated.length, chaosStatus: chaos.state, combinedWallMs: Number(measuredMs.toFixed(2)), heapDeltaBytes: after.heapUsed - before.heapUsed, rssDeltaBytes: after.rss - before.rss, phase3bBudgetMs: 15_000, completion: sensitivity.completion === 'complete' && chaos.completion === 'complete' ? 'complete' : 'partial' });
  }, 20_000);
});

afterAll(() => { for (const row of benchmarkRows) console.info(`PHASE3B_BENCHMARK ${JSON.stringify(row)}`); });

it('separates an inapplicable duration shift from incomplete evidence and does not spend a candidate slot on it', async () => {
  const input = synthetic(2);
  input.durationsByIssue['BEN-1'] = { ...distribution('BEN-1'), optimisticDays: 0 };
  const options = { seed: 314159, retrieval: { ...retrieval, issueCount: 2 }, candidateLimit: 1 };
  const result = await analyzeSensitivity(input, options);
  expect(result).toMatchObject({
    state: 'partial', completion: 'inapplicable-intervention', eligibleCount: 1, evaluated: ['BEN-2'],
    skippedDetails: [{ issueKey: 'BEN-1', reason: 'no-positive-uniform-reduction' }],
  });
  input.durationsByIssue['BEN-2'].optimisticDays = 0;
  expect(await analyzeSensitivity(input, options)).toMatchObject({
    state: 'unavailable', completion: 'inapplicable-intervention', eligibleCount: 0, evaluated: [],
  });
  delete input.durationsByIssue['BEN-1'];
  expect(await analyzeSensitivity(input, options)).toMatchObject({
    state: 'insufficient-evidence', result: null, skippedDetails: [{ issueKey: 'BEN-1', reason: 'duration-unavailable' }],
  });
});
