import { describe, expect, it } from 'vitest';
import { analyzeGraph, createJiraDuration } from '../../../../src/quant/engine';
import { createMathReceipt, verifyMathReceipt } from '../../../../src/quant/phase3b';
import { alterReceipt, type AlterationId } from './tamper';

const retrieval = { state: 'complete', issueCount: 2, pageCount: 1, warning: null } as const;
async function receipt() {
  const issue = (n: number) => ({ issueKey: `A-${n}`, projectKey: 'A', summary: '', status: '', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null, issueType: 'Task', estimateSeconds: 57_600 }) as any;
  const input = { schemaVersion: '1.0.0', tenantSnapshotId: 't', capturedAt: '2026-03-02T00:00:00.000Z', projectKeys: ['A'], issues: [issue(1), issue(2)], dependencies: [{ predecessor: 'A-1', successor: 'A-2', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }], durationsByIssue: { 'A-1': createJiraDuration(57_600), 'A-2': { kind: 'triangular', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4, source: 'human-estimate', assumptionId: 'x' } }, deadline: '2026-03-20T00:00:00.000Z' } as any;
  return createMathReceipt(input, await analyzeGraph(input, { seed: 5, retrieval, evidence: input.issues.map((item: any) => ({ id: item.issueKey, key: item.issueKey, projectKey: 'A', summary: '', estimateSeconds: 57_600, durationSource: 'jira-original-estimate', durationAssumptionId: null, durationDays: null })) } as any), 5);
}

describe('tamper demonstration', () => {
  it.each(['estimate', 'result', 'link', 'digest'] as AlterationId[])('the real verifier rejects "%s" and still accepts the untouched original', async (id) => {
    const original = await receipt(); const before = JSON.stringify(original);
    expect((await verifyMathReceipt(original, retrieval)).status).toBe('verified');
    const altered = alterReceipt(original, id)!;
    expect(JSON.stringify(altered.receipt)).not.toBe(before); expect((await verifyMathReceipt(altered.receipt, retrieval)).status).toBe('tampered');
    expect(JSON.stringify(original)).toBe(before); expect((await verifyMathReceipt(JSON.parse(before), retrieval)).status).toBe('verified');
  });
  it('reports nothing to change instead of inventing a change', async () => {
    const original = await receipt(); original.normalizedInput.dependencies = []; expect(alterReceipt(original, 'link')).toBeNull();
  });
});
