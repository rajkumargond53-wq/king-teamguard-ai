import { analyzeGraph } from '../../../src/quant/runtime/engine.js';

const startedAt = '2026-12-14T09:00:00.000Z';
const issueKeys = Array.from({ length: 500 }, (_, index) => `BEN-${index + 1}`);
const dependencies = [];
for (let index = 0; index < issueKeys.length - 1; index += 1) dependencies.push({ predecessor: issueKeys[index], successor: issueKeys[index + 1], relation: 'blocks', source: 'jira-issue-link', assumptionId: null });
let cursor = 0;
while (dependencies.length < 1200) {
  const from = cursor % (issueKeys.length - 2);
  const to = Math.min(issueKeys.length - 1, from + 2 + ((cursor * 17) % 31));
  if (!dependencies.some((edge) => edge.predecessor === issueKeys[from] && edge.successor === issueKeys[to])) dependencies.push({ predecessor: issueKeys[from], successor: issueKeys[to], relation: 'blocks', source: 'jira-issue-link', assumptionId: null });
  cursor += 1;
}
const issues = issueKeys.map((issueKey) => ({ issueKey, projectKey: 'BEN', summary: `Benchmark issue ${issueKey}`, status: 'Open', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: startedAt, snapshotId: 'local-benchmark' } }));
const durationsByIssue = Object.fromEntries(issueKeys.map((issueKey) => [issueKey, { kind: 'triangular', optimisticDays: 0.5, mostLikelyDays: 1, pessimisticDays: 2, source: 'human-estimate', assumptionId: `benchmark:${issueKey}` }]));
const input = { schemaVersion: '1.0.0', tenantSnapshotId: 'local-benchmark', capturedAt: startedAt, projectKeys: ['BEN'], issues, dependencies, durationsByIssue, deadline: null };
const evidence = issueKeys.map((key) => ({ id: key, key, projectKey: 'BEN', summary: `Benchmark issue ${key}`, estimateSeconds: null, durationSource: 'human-estimate', durationDays: { optimisticDays: 0.5, mostLikelyDays: 1, pessimisticDays: 2 }, durationAssumptionId: `benchmark:${key}` }));

if (typeof globalThis.gc === 'function') globalThis.gc();
const before = process.memoryUsage();
const started = performance.now();
const result = await analyzeGraph(input, { seed: 20261212, retrieval: { state: 'complete', issueCount: 500, pageCount: 10, warning: null }, evidence });
const elapsedMs = performance.now() - started;
const during = process.memoryUsage();
if (typeof globalThis.gc === 'function') globalThis.gc();
const afterGc = process.memoryUsage();
console.log(JSON.stringify({
  environment: { node: process.version, platform: process.platform, arch: process.arch, gcExposed: typeof globalThis.gc === 'function' },
  graph: { nodes: result.graph.nodeCount, edges: result.graph.edgeCount, iterations: result.monteCarlo?.runCount },
  runtime: { analysisWallMs: Number(elapsedMs.toFixed(2)) },
  memoryBytes: { heapBefore: before.heapUsed, heapDuringAfterCompute: during.heapUsed, heapAfterGc: afterGc.heapUsed, retainedHeapDeltaAfterGc: afterGc.heapUsed - before.heapUsed, rssBefore: before.rss, rssDuringAfterCompute: during.rss, rssDeltaAfterCompute: during.rss - before.rss },
}, null, 2));
