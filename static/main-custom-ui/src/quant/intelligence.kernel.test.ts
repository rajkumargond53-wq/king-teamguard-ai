import { describe, expect, it } from 'vitest';
import { graphInputOf, makeKernel } from '../../../../src/quant/intel-kernel';
import { optimizeDecisionPlans, type Phase4ARequest, type SingleIntervention } from '../../../../src/quant/phase4a';

/** The intelligence kernel and the shipped optimizer must score the same change identically, because both run the same surgery on the same draws. */
describe('intelligence kernel agrees with the existing optimizer', () => {
  const keys = ['K-1', 'K-2', 'K-3', 'K-4'];
  const tri = (o: number, m: number, p: number) => ({ kind: 'triangular' as const, optimisticDays: o, mostLikelyDays: m, pessimisticDays: p, source: 'jira-original-estimate' as const, assumptionId: 'a' });
  const graph = graphInputOf({ capturedAt: '2026-12-01T09:00:00.000Z', issueKeys: keys, doneKeys: [], dependencies: [{ predecessor: 'K-1', successor: 'K-2', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }, { predecessor: 'K-2', successor: 'K-3', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }], durationsByIssue: { 'K-1': tri(2, 4, 8), 'K-2': tri(3, 5, 9), 'K-3': tri(1, 3, 6), 'K-4': tri(1, 2, 4) }, deadline: '2026-12-15T00:00:00.000Z' });
  const scope = { 'K-1': 'mandatory', 'K-2': 'mandatory', 'K-3': 'mandatory', 'K-4': 'optional' } as const;
  const parts: SingleIntervention[] = [
    { kind: 'reduce-duration', issueKey: 'K-2', days: 2, rationale: 't' }, { kind: 'unblock-dependency', predecessor: 'K-1', successor: 'K-2', rationale: 't' },
    { kind: 'adjust-deadline', businessDays: 3, rationale: 't' }, { kind: 'defer-scope', issueKeys: ['K-4'], rationale: 't' },
  ];
  it('gives the same outcome for every single change', async () => {
    const request: Phase4ARequest = { schemaVersion: '1.0.0', seed: 99, retrievalState: 'complete', scopeClassifications: { ...scope }, interventions: parts, maxOvertimeDays: 0, deadlinePriority: 0.6, scopePriority: 0.2 };
    const shipped = await optimizeDecisionPlans(graph, request, { budgetMs: 6000, retrievalState: 'complete' });
    const kernel = makeKernel(graph, 99, { ...scope })!;
    for (const [index, part] of parts.entries()) {
      const theirs = shipped.evaluatedPlans.find((plan: any) => plan.id === `proposal-0${index + 1}`);
      const mine = kernel.evaluate([part], 'x');
      expect(theirs).toBeTruthy();
      expect(mine.outcome).toEqual(theirs.outcome); expect(mine.adjustedDeadlineProbability).toBe(theirs.adjustedDeadlineProbability); expect(mine.originalDeadlineProbability).toBe(theirs.originalDeadlineProbability);
      expect(mine.scopeRetained).toBe(theirs.scopeRetained);
    }
  });
});
