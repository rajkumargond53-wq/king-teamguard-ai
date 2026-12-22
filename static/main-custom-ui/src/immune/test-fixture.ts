import { analyzeGraph } from '../../../../src/quant/engine';
import { createMathReceipt } from '../../../../src/quant/phase3b';
import type { DecisionGraphInputV1 } from '../../../../src/quant/contracts';
export async function fixture(days = 1, link = false) {
  const keys = ['SYN-1', 'SYN-2'];
  const input: DecisionGraphInputV1 = { schemaVersion: '1.0.0', tenantSnapshotId: 'synthetic-immune', capturedAt: '2026-12-20T00:00:00.000Z', projectKeys: ['SYN'],
    issues: keys.map(issueKey => ({ issueKey, projectKey: 'SYN', summary: 'Synthetic fixture', status: 'Open', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null, provenance: { state: 'synthetic', source: 'bundled-scenario', scenarioId: 'immune' } })),
    dependencies: link ? [{ predecessor: keys[0], successor: keys[1], relation: 'blocks', source: 'jira-issue-link', assumptionId: null }] : [],
    durationsByIssue: Object.fromEntries(keys.map(key => [key, { kind: 'triangular', optimisticDays: days, mostLikelyDays: days, pessimisticDays: days, source: 'human-estimate', assumptionId: key }])), deadline: '2026-12-22T23:59:59.000Z' };
  const result = await analyzeGraph(input, { seed: 314159, evidence: keys.map((key, index) => ({ id: String(index + 1), key, projectKey: 'SYN', summary: 'Synthetic fixture', estimateSeconds: days * 28800, durationSource: 'synthetic-scenario', durationAssumptionId: key, durationDays: { optimisticDays: days, mostLikelyDays: days, pessimisticDays: days } })), retrieval: { state: 'complete', issueCount: 2, pageCount: 1, warning: null } });
  return { ...result, engineLatencyMs: 0, evidenceSource: 'synthetic-scenario' as const, phase3b: { mode: 'receipt' as const, state: 'complete', result: await createMathReceipt(input, result, 314159), elapsedMs: 0 } };
}
