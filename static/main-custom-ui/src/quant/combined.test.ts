import { describe, expect, it } from 'vitest';
import { optimizeDecisionPlans, type Intervention, type SingleIntervention } from '../../../../src/quant/phase4a';
import { searchCombinations } from '../../../../src/quant/combined';
import { parseRecoveryChange, recoveryRequest, type RecoveryOptions } from '../../../../src/quant/recovery';
import { expectOutcome, oracle, type Spread } from './oracle';

const start = '2026-03-02T09:00:00.000Z'; const deadline = '2026-03-17T23:59:59.000Z';
// Two chains meet at A-5. A-6 is separate, optional work.
const durations: Record<string, Spread> = { 'A-1': [2, 4, 8], 'A-2': [3, 5, 9], 'A-3': [3, 4, 9], 'A-4': [2, 5, 8], 'A-5': [1, 2, 4], 'A-6': [1, 3, 9] };
const links: [string, string][] = [['A-1', 'A-2'], ['A-2', 'A-5'], ['A-3', 'A-4'], ['A-4', 'A-5']];
const build = (days = durations, edges = links, due: string | null = deadline): any => ({
  schemaVersion: '1.0.0', tenantSnapshotId: 't', capturedAt: start, projectKeys: ['A'], deadline: due, issues: Object.keys(days).map((issueKey) => ({ issueKey, projectKey: 'A' })),
  dependencies: edges.map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
  durationsByIssue: Object.fromEntries(Object.entries(days).map(([key, [optimisticDays, mostLikelyDays, pessimisticDays]]) => [key, { kind: 'triangular', optimisticDays, mostLikelyDays, pessimisticDays, source: 'human-estimate', assumptionId: key }])),
});
const options: RecoveryOptions = { targetProbability: null, shortenDays: 1, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: ['A-6'], requiredApproval: 'human' };
const shorten = (issueKey: string, days: number): SingleIntervention => ({ kind: 'reduce-duration', issueKey, days, rationale: 'r' });
const unlink = (predecessor: string, successor: string): SingleIntervention => ({ kind: 'unblock-dependency', predecessor, successor, rationale: 'r' });
const later = (businessDays: number): SingleIntervention => ({ kind: 'adjust-deadline', businessDays, rationale: 'r' });
const defer = (...issueKeys: string[]): SingleIntervention => ({ kind: 'defer-scope', issueKeys, rationale: 'r' });
const together = (...interventions: SingleIntervention[]): Intervention => ({ kind: 'combined', interventions, rationale: 'r' });
const run = (changes: Intervention[], { seed = 21, input = build(), limits = options, budgetMs = 5000 } = {}) => optimizeDecisionPlans(input, recoveryRequest(Object.keys(input.durationsByIssue), limits, changes, { seed, deadline: input.deadline, retrievalState: 'complete' }), { budgetMs, retrievalState: 'complete', generateScope: false });

/** Apply changes to the oracle's own plain data, not to the engine's graph. */
const expected = (parts: SingleIntervention[], seed: number) => {
  const days = structuredClone(durations); let edges = [...links]; let extraDays = 0;
  for (const part of parts) {
    if (part.kind === 'reduce-duration') days[part.issueKey] = days[part.issueKey].map((value) => Math.max(0, value - part.days)) as Spread;
    if (part.kind === 'unblock-dependency') edges = edges.filter(([from, to]) => from !== part.predecessor || to !== part.successor);
    if (part.kind === 'adjust-deadline') extraDays = part.businessDays;
    if (part.kind === 'defer-scope') for (const key of part.issueKeys) { delete days[key]; edges = edges.filter((edge) => !edge.includes(key)); }
  }
  return oracle({ durations: days, links: edges, start, deadline, extraDays }, seed);
};

describe('combined changes', () => {
  it.each([
    ['two tasks on one path', [shorten('A-1', 2), shorten('A-2', 2)]], ['two tasks on parallel paths', [shorten('A-1', 2), shorten('A-4', 2)]],
    ['a link and a duration', [unlink('A-3', 'A-4'), shorten('A-2', 3)]], ['both links into one task', [unlink('A-2', 'A-5'), unlink('A-4', 'A-5')]],
    ['a deferral and a duration', [defer('A-6'), shorten('A-2', 1.5)]], ['every supported kind', [unlink('A-1', 'A-2'), shorten('A-4', 1), shorten('A-5', 1), defer('A-6'), later(2)]],
  ] as Array<[string, SingleIntervention[]]>)('matches an independent simulation of %s', async (_name, parts) => {
    for (const seed of [21, 314159]) {
      const result = await run([together(...parts)], { seed });
      const plan = result.evaluatedPlans[1];
      expectOutcome(plan.outcome, expected(parts, seed));
      expect(plan.outcome.meanDays).toBeCloseTo(expected(parts, seed).meanDays, 8);
      expect((await run([together(...[...parts].reverse())], { seed })).evaluatedPlans[1].outcome).toEqual(plan.outcome);
    }
  });

  it('measures interactions that adding single effects would miss, in both directions', async () => {
    const point = (days: Record<string, number>) => Object.fromEntries(Object.entries(days).map(([key, value]) => [key, [value, value, value] as Spread]));
    const gains = async (input: any, parts: SingleIntervention[]) => { const { evaluatedPlans: [base, ...plans] } = await run([...parts, together(...parts)], { input, limits: { ...options, optionalIssueKeys: [] } }); return plans.map((plan: any) => base.outcome.p80Days - plan.outcome.p80Days); };
    // Equal parallel tasks: neither change helps alone, both together save 2 days.
    expect(await gains(build(point({ 'A-1': 5, 'A-2': 5 }), []), [shorten('A-1', 2), shorten('A-2', 2)])).toEqual([0, 0, 2]);
    // A second 4 day path caps the pair at 1 day, though each saves 1 alone.
    expect(await gains(build(point({ 'A-1': 3, 'A-2': 2, 'A-3': 4 }), [['A-1', 'A-2']]), [shorten('A-1', 1), shorten('A-2', 1)])).toEqual([1, 1, 1]);
  });

  it('gives a combined reduction the same result as one reduction of the same schedule', async () => {
    const single = (await run([shorten('A-2', 2)])).evaluatedPlans[1].outcome;
    const changed = build({ ...durations, 'A-2': [2, 4, 8] });
    const combined = (await run([together(shorten('A-2', 1), later(1))], { input: changed })).evaluatedPlans[1];
    expect(combined.outcome.p80Days).toBe(single.p80Days);
    // The finish is the same. Only the date it is compared with moved.
    expect(combined.originalDeadlineProbability).toBe(single.deadlineProbability);
    expect(combined.adjustedDeadlineProbability).toBeGreaterThan(combined.originalDeadlineProbability);
  });

  it.each([
    ['the same change twice', [shorten('A-1', 1), shorten('A-1', 1)], 'listed twice'], ['two sizes for one task', [shorten('A-1', 1), shorten('A-1', 2)], 'shortened twice'],
    ['two deadline moves', [later(1), later(2)], 'only once'], ['shortening deferred work', [defer('A-6'), shorten('A-6', 1)], 'both shortened and deferred'],
    ['a reduction longer than the task', [shorten('A-5', 3), shorten('A-1', 1)], 'shorter than'], ['deferring required work', [defer('A-5'), shorten('A-1', 1)], 'mandatory or unclassified'],
    ['a link to deferred work', [defer('A-5'), unlink('A-4', 'A-5')], 'is deferred'],
    ['shared capacity', [shorten('A-1', 1), { kind: 'resource-reallocation', issueKey: 'A-2', days: 1, availableCapacityDays: 5, capacityEvidence: 'x', rationale: 'r' }], 'cannot be combined'],
  ] as Array<[string, SingleIntervention[], string]>)('refuses %s, and still tests the others', async (_name, parts, reason) => {
    const result = await run([together(...parts), shorten('A-1', 1)]);
    expect(result.skippedDetails).toEqual([{ id: 'proposal-01', reason: expect.stringContaining(reason) }]);
    expect(result.evaluatedPlans.map((plan: any) => plan.id)).toEqual(['baseline', 'proposal-02']);
  });

  it('rejects malformed combinations', async () => {
    const nested: any = together(together(shorten('A-1', 1), later(1)) as any, later(1));
    for (const change of [together(shorten('A-1', 1)), nested, { kind: 'combined', rationale: 'r' } as any, together(...Array.from({ length: 7 }, () => later(1))), together(shorten('B-1', 1), later(1))]) expect((await run([change])).state).toBe('invalid-input');
    expect(parseRecoveryChange(nested)).toBeNull();
    expect(parseRecoveryChange({ kind: 'combined', interventions: [{ ...shorten('A-1', 1), note: 'x' }, later(2)] })).toMatchObject({ interventions: [{ kind: 'reduce-duration' }, { kind: 'adjust-deadline' }] });
  });

  it('keeps the version and digest of requests that hold single changes only', async () => {
    const single = await run([shorten('A-1', 1), unlink('A-1', 'A-2')], { limits: { ...options, optionalIssueKeys: [] } });
    expect(single.algorithmVersion).toBe('king-phase4a.1.1.0');
    // Recorded from the engine at tag rollback/pre-refinement-3.15.0.
    expect(single.evidence.digest).toBe('fd9cde0b7d565d0c1b3493d8f786e2ef599e0fb87caf9e2d754e5a4f64b92944');
    expect((await run([together(shorten('A-1', 1), later(1))])).algorithmVersion).toBe('king-phase4a.1.2.0');
  });
});

describe('combination search', () => {
  const search = async (limits: Partial<RecoveryOptions>, changes: SingleIntervention[], context: { budgetMs: number; clock?: () => number } = { budgetMs: 5000 }) => {
    const request = recoveryRequest(Object.keys(durations), { ...options, ...limits }, changes, { seed: 21, deadline, retrievalState: 'complete' });
    const singles = await optimizeDecisionPlans(build(), request, { budgetMs: 5000, retrievalState: 'complete' });
    return { singles, result: await searchCombinations(build(), request, singles, context) };
  };
  const pool = [shorten('A-1', 2), shorten('A-2', 2), shorten('A-3', 2), shorten('A-4', 2), shorten('A-5', 1)];

  it('recommends a combination only when no single change is enough, with the fewest changes', async () => {
    const { singles, result } = await search({ targetProbability: 0.5 }, pool);
    expect(singles.policyRecommendation).toBeNull();
    const chosen = result.plans.find((plan) => plan.id === result.recommendation!.id);
    expect(chosen.outcome.deadlineProbability).toBeGreaterThanOrEqual(0.5);
    const smaller = result.plans.filter((plan) => plan.intervention.interventions.length < chosen.intervention.interventions.length);
    expect(smaller.every((plan) => plan.policy.outcome === 'DENY')).toBe(true);
    for (const plan of result.plans) expectOutcome(plan.outcome, expected(plan.intervention.interventions, 21));
    const enough = await search({ targetProbability: singles.evaluatedPlans[1].outcome.deadlineProbability }, pool);
    expect(enough.result).toMatchObject({ recommendation: null, withheldReason: 'A smaller plan already meets your limits.' });
    expect((await search({ targetProbability: 1 }, pool)).result.withheldReason).toContain('No tested combination');
  });

  it('stays inside its simulation limit, never repeats a set, and reproduces its digest', async () => {
    const { result } = await search({ targetProbability: 1 }, [...pool, unlink('A-1', 'A-2'), unlink('A-3', 'A-4'), later(1)]);
    expect(result.evaluated + result.refused.length).toBeLessThanOrEqual(28);
    const sets = result.plans.map((plan) => plan.intervention.interventions.map((part: any) => JSON.stringify(part)).sort().join());
    expect(new Set(sets).size).toBe(sets.length);
    expect(new Set(result.plans.map((plan) => plan.id)).size).toBe(result.plans.length);
    expect((await search({ targetProbability: 1 }, [...pool, unlink('A-1', 'A-2'), unlink('A-3', 'A-4'), later(1)])).result).toEqual(result);
  });

  it('tests a later date once, and prefers a plan that keeps the date', async () => {
    const moved = (plan: any) => plan.intervention.interventions.some((part: any) => part.kind === 'adjust-deadline');
    const { result } = await search({ targetProbability: 0.5 }, [...pool, later(3)]);
    expect(result.plans.filter(moved)).toHaveLength(1);
    expect(moved(result.plans.find((plan) => plan.id === result.recommendation!.id))).toBe(false);
  });

  it('withholds its recommendation when the budget ends early or single results are partial', async () => {
    let now = 0;
    const { result } = await search({ targetProbability: 0.9 }, pool, { budgetMs: 100, clock: () => (now += 4) });
    expect(result).toMatchObject({ state: 'partial', recommendation: null, withheldReason: expect.stringContaining('stopped before') });
    expect((await search({ targetProbability: 0.9, optionalIssueKeys: [] }, [pool[0]])).result).toMatchObject({ state: 'unavailable', plans: [], recommendation: null });
  });
});
