import { describe, expect, it } from 'vitest';
import { analyzeGraph } from '../../../../src/quant/engine';
import { createMathReceipt, verifyMathReceipt } from '../../../../src/quant/phase3b';
import type { DecisionGraphInputV1 } from '../../../../src/quant/contracts';
import { receiptSemanticDigest } from '../../../../src/receipt-equivalence';

const retrieval = { state: 'complete' as const, issueCount: 3, pageCount: 1, warning: null };
const graph = (capturedAt: string, days: number[] = [2, 3, 1], deadline: string | null = '2027-02-15T00:00:00.000Z'): DecisionGraphInputV1 => ({
  schemaVersion: '1.0.0', tenantSnapshotId: 'synthetic', capturedAt, deadline, projectKeys: ['EQ'],
  issues: ['EQ-1', 'EQ-2', 'EQ-3'].map((issueKey) => ({ issueKey, projectKey: 'EQ', summary: '', status: 'Open', statusCategory: 'new',
    priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: capturedAt, snapshotId: 'synthetic' } })) as DecisionGraphInputV1['issues'],
  durationsByIssue: Object.fromEntries(['EQ-1', 'EQ-2', 'EQ-3'].map((key, i) => [key, { kind: 'triangular', optimisticDays: days[i], mostLikelyDays: days[i] + 1, pessimisticDays: days[i] + 3, source: 'human-estimate', assumptionId: `a-${key}` }])) as DecisionGraphInputV1['durationsByIssue'],
  dependencies: [{ predecessor: 'EQ-1', successor: 'EQ-2', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }] as DecisionGraphInputV1['dependencies'],
});
const receiptOf = async (input: DecisionGraphInputV1, seed = 314159) => createMathReceipt(input, await analyzeGraph(input, { seed, retrieval, evidence: [] }), seed);

describe('Receipt semantic equivalence', () => {
  it('two captures of the same analysis share a semantic digest while each receipt keeps its own verified hash', async () => {
    const a = await receiptOf(graph('2026-12-20T14:00:00.000Z'));
    const b = await receiptOf(graph('2026-12-20T14:00:45.000Z'));
    const frozen = JSON.stringify(a);
    expect(a.mathematicalResultHash).not.toBe(b.mathematicalResultHash);
    expect(await verifyMathReceipt(a, retrieval)).toMatchObject({ status: 'verified' });
    expect(await verifyMathReceipt(b, retrieval)).toMatchObject({ status: 'verified' });
    expect(receiptSemanticDigest(a)).toMatch(/^[a-f0-9]{64}$/);
    expect(receiptSemanticDigest(a)).toBe(receiptSemanticDigest(b));
    expect(JSON.stringify(a)).toBe(frozen);
  });

  it('any change to inputs, seed, engine version or result changes the semantic digest', async () => {
    const base = await receiptOf(graph('2026-12-20T14:00:00.000Z'));
    const digest = receiptSemanticDigest(base);
    expect(receiptSemanticDigest(await receiptOf(graph('2026-12-20T14:00:00.000Z', [2, 4, 1])))).not.toBe(digest);
    expect(receiptSemanticDigest(await receiptOf(graph('2026-12-20T14:00:00.000Z'), 7))).not.toBe(digest);
    expect(receiptSemanticDigest(await receiptOf(graph('2026-12-20T14:00:00.000Z', [2, 3, 1], null)))).not.toBe(digest);
    expect(receiptSemanticDigest({ ...base, engineVersion: 'other' })).not.toBe(digest);
    const tampered = structuredClone(base);
    tampered.result.monteCarlo = { ...tampered.result.monteCarlo, deadlineSuccessProbability: 0.01 } as typeof tampered.result.monteCarlo;
    expect(receiptSemanticDigest(tampered)).not.toBe(digest);
    expect(receiptSemanticDigest({ ...base, normalizedInput: { ...base.normalizedInput, issueKeys: ['EQ-1'] } })).not.toBe(digest);
    // Capture-bound identity hashes are not analysis content; receipt verification still guards them.
    const rehashed = structuredClone(base);
    (rehashed.result.monteCarlo as { resultHash: string }).resultHash = 'f'.repeat(64);
    expect(receiptSemanticDigest(rehashed)).toBe(digest);
    expect(await verifyMathReceipt(rehashed, retrieval)).not.toMatchObject({ status: 'verified' });
  });

  it('returns null for anything that is not a well-formed receipt', () => {
    for (const bad of [null, undefined, 'x', [], {}, { schemaVersion: '1.0.0' }, { schemaVersion: '1.0.0', algorithmVersion: 'a', engineVersion: 'e', normalizedInput: {}, result: {}, graphSnapshotSha256: 'nothex' }]) {
      expect(receiptSemanticDigest(bad)).toBeNull();
    }
  });
});
