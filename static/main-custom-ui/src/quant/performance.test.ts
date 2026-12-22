import { describe, expect, it } from 'vitest';
import { searchCombinations } from '../../../../src/quant/combined';
import { optimizeDecisionPlans } from '../../../../src/quant/phase4a';

const build = (size: number) => { const keys = Array.from({ length: size }, (_, index) => `BIG-${index + 1}`);
  return { keys, input: { schemaVersion: '1.0.0', tenantSnapshotId: 'x', capturedAt: '2026-03-02T09:00:00.000Z', projectKeys: ['BIG'], deadline: '2026-06-30T23:59:59.000Z', issues: keys.map((issueKey) => ({ issueKey, projectKey: 'BIG' })), dependencies: keys.slice(1).flatMap((key, index) => (index + 1) % 10 ? [{ predecessor: keys[index], successor: key, relation: 'blocks', source: 'jira-issue-link', assumptionId: null }] : []), durationsByIssue: Object.fromEntries(keys.map((key, index) => [key, { kind: 'triangular', optimisticDays: 1 + index % 2, mostLikelyDays: 2 + index % 4, pessimisticDays: 6 + index % 5, source: 'human-estimate', assumptionId: key }])) } as any,
    request: { schemaVersion: '1.0.0', seed: 7, retrievalState: 'complete', scopeClassifications: Object.fromEntries(keys.map((key) => [key, 'unclassified'])), interventions: keys.slice(0, 5).map((issueKey) => ({ kind: 'reduce-duration', issueKey, days: 1, rationale: 'x' })), maxOvertimeDays: 0, deadlinePriority: 0.6, scopePriority: 0.2, policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0.8, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false } } as any }; };
const still = { budgetMs: 1e9, clock: () => 0, retrievalState: 'complete' as const };

describe('reused samples', () => {
  it('give the same result as a first run, also after an estimate or the seed changes', async () => {
    const { input, request } = build(40); const first = await optimizeDecisionPlans(input, request, still);
    expect(await optimizeDecisionPlans(input, request, still)).toEqual(first); expect(await optimizeDecisionPlans(structuredClone(input), request, still)).toEqual(first);
    input.durationsByIssue['BIG-1'] = { ...input.durationsByIssue['BIG-1'], pessimisticDays: 30 };
    const changed = await optimizeDecisionPlans(input, request, still); expect(changed).toEqual(await optimizeDecisionPlans(structuredClone(input), request, still)); expect(changed.evidence.digest).not.toBe(first.evidence.digest);
    const seeded = { ...request, seed: 8 }; expect(await optimizeDecisionPlans(input, seeded, still)).toEqual(await optimizeDecisionPlans(structuredClone(input), seeded, still));
  });
});

describe('large and interrupted searches', () => {
  it('evaluates a graph at the 1,000 issue limit in full', async () => {
    const { input, request } = build(1000); const singles = await optimizeDecisionPlans(input, request, still); const search = await searchCombinations(input, request, singles, still);
    expect(singles).toMatchObject({ state: 'complete', evaluated: 6 }); expect(search.state).toBe('complete'); expect(search.evaluated).toBeGreaterThan(10);
  }, 30_000);
  it('says "partial", names what it left out, and keeps finished figures unchanged', async () => {
    const { input, request } = build(60); const full = await optimizeDecisionPlans(input, request, still); let ticks = 0;
    const cut = await optimizeDecisionPlans(input, request, { ...still, budgetMs: 3, clock: () => ticks++ });
    expect(cut.state).toBe('partial'); expect(cut.evaluated + cut.skippedDetails.length).toBe(full.evaluated); expect(cut.evaluated).toBeLessThan(full.evaluated);
    for (const plan of cut.evaluatedPlans) expect(plan.outcome).toEqual(full.evaluatedPlans.find((item: any) => item.id === plan.id).outcome);
  });
});
