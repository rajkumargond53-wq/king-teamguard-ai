import { describe, expect, it } from 'vitest';
import { analyzeDecisionAssurance, empiricalCvar, minimaxRegrets, robustPareto, type AssurancePlan } from '../../../../src/quant/decision-assurance';
import { graphInputOf, makeKernel, type IntelligenceInput } from '../../../../src/quant/intel-kernel';

function fixture(): IntelligenceInput {
  const keys = ['TGEXEC-1', 'TGEXEC-2', 'TGEXEC-3', 'TGEXEC-4'];
  const values = [[1, 2, 4], [2, 3, 5], [1, 2, 4], [1, 1, 3]];
  return {
    graph: { capturedAt: '2026-12-01T09:00:00.000Z', issueKeys: keys, doneKeys: [], deadline: '2026-12-15T09:00:00.000Z',
      dependencies: [[keys[0], keys[1]], [keys[1], keys[3]]].map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
      durationsByIssue: Object.fromEntries(keys.map((key, i) => [key, { kind: 'triangular', optimisticDays: values[i][0], mostLikelyDays: values[i][1], pessimisticDays: values[i][2], source: 'human-estimate', assumptionId: key }])) },
    scope: Object.fromEntries(keys.map(key => [key, 'mandatory'])), seed: 314159,
    candidates: [{ kind: 'reduce-duration', issueKey: 'TGEXEC-1', days: 1, rationale: 'Explicit scenario assumption' }],
    maxSetSize: 1, objective: 'max-chance', constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'dual', requireCompleteEvidence: true, requireVerifiedReceipt: false }, resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [] },
    evidenceSources: Object.fromEntries(keys.map(key => [key, 'human-estimate'])), criticalKeys: [keys[0], keys[1], keys[3]], retrievalState: 'complete', live: true, utility: null,
  };
}
function row(id: string, overrides: Partial<AssurancePlan> = {}): AssurancePlan {
  return { id, label: id, classification: 'ROBUST_ELIGIBLE', carriedOutInAllScenarios: true, failedMandatory: [], failedDiagnostic: [], nominalProbability: 1, worstTestedProbability: 0.5, bestTestedProbability: 1, nominalPlanDateProbability: 1, worstTestedPlanDateProbability: 0.5, cvarDays: 2, maxRegretDays: 1, meanLatenessDays: 0.5, scenarioCount: 2, changeCount: 1, reductionDays: 1, scopeRetention: 1, policyEligibleInAllScenarios: true, approvalRequired: 'dual', stableShare: 0.5, ...overrides };
}

// Independent finite-tail oracle uses the Rockafellar-Uryasev convex objective at every sample breakpoint.
function cvarOracle(xs: number[], alpha: number) {
  return Math.min(...xs.map(threshold => threshold + xs.reduce((sum, x) => sum + Math.max(0, x - threshold), 0) / (xs.length * (1 - alpha))));
}
describe('independent robust loss mathematics', () => {
  it('integrates fractional quantile mass instead of averaging every sample at or above VaR', () => {
    expect(empiricalCvar([0, 1, 10], 0.5)).toBe(7);
    expect(empiricalCvar([1, 1, 1, 9], 0.5)).toBe(5);
  });
  it('matches a separate convex-objective oracle exhaustively for small discrete samples', () => {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) {
      for (const alpha of [0, 0.1, 0.5, 0.75, 0.95]) expect(empiricalCvar([a, b, c], alpha)).toBeCloseTo(cvarOracle([a, b, c], alpha), 12);
    }
  });
  it('preserves constant distributions, mean at alpha zero and order invariance', () => {
    expect(empiricalCvar([2, 2, 2], 0.95)).toBe(2);
    expect(empiricalCvar([0, 3, 6], 0)).toBe(3);
    expect(empiricalCvar([6, 0, 3], 0.4)).toBe(empiricalCvar([0, 3, 6], 0.4));
  });
  it.each([[], [-1], [NaN], [Infinity]].map(losses => ({ losses })))('rejects invalid loss samples $losses', ({ losses }) => expect(() => empiricalCvar(losses)).toThrow());
  it.each([-1, 1, NaN, Infinity])('rejects invalid confidence %s', alpha => expect(() => empiricalCvar([1], alpha)).toThrow());
  it('matches independently enumerated scenario regret and preserves crossing actions', () => {
    const matrix = [[0, 6], [4, 0], [2, 2]];
    // Each plan minus column minimum [0,0], then its maximum.
    expect(minimaxRegrets(matrix)).toEqual([6, 4, 2]);
    expect(minimaxRegrets([[3, 3]])).toEqual([0]);
    expect(minimaxRegrets([])).toEqual([]);
  });
  it('excludes scenario-ineligible comparators and withholds empty comparator sets', () => {
    expect(minimaxRegrets([[0, 0], [3, 2]], [[false, true], [true, true]])).toEqual([0, 2]);
    expect(() => minimaxRegrets([[1]], [[false]])).toThrow('No admissible comparator');
  });
  it('rejects misaligned and non-finite regret matrices', () => {
    for (const matrix of [[[]], [[1], [1, 2]], [[NaN]], [[-1]]]) expect(() => minimaxRegrets(matrix)).toThrow();
  });
  it('keeps tradeoffs and prevents withheld alternatives from dominating admissible plans', () => {
    const plans = [row('low-tail', { cvarDays: 1, changeCount: 2 }), row('few-changes', { changeCount: 0 }), row('dominated', { cvarDays: 3 }), row('withheld', { cvarDays: 0, changeCount: 0, policyEligibleInAllScenarios: false, classification: 'NOMINALLY_ELIGIBLE', failedMandatory: [0] })];
    expect(robustPareto(plans)).toEqual(['few-changes', 'low-tail']);
  });
});

describe('additive decision assurance uses actual shipped simulation and policy', () => {
  it('preserves nominal kernel parity, 1,000 draws, dual approval and deterministic outputs', async () => {
    const input = fixture(); const result = await analyzeDecisionAssurance(input);
    expect(result.state).toBe('complete'); expect(result.iterations).toBe(1000);
    expect(result.evaluatedScenarios).toBeGreaterThan(12); expect(result.skippedScenarios).toBe(0);
    const kernel = makeKernel(graphInputOf(input.graph), input.seed, input.scope)!;
    expect(result.plans[0].nominalProbability).toBe(kernel.evaluate([], 'baseline').chanceOriginal);
    expect(result.plans.every(plan => plan.approvalRequired === 'dual')).toBe(true);
    expect(result.plans.find(plan => plan.id === result.recommendedId)?.classification).toBe('ROBUST_ELIGIBLE');
    expect(result.decision).toBe('ROBUST_ELIGIBLE'); expect(result.search.complete).toBe(true);
    expect(await analyzeDecisionAssurance(input)).toEqual(result);
    expect(input).toEqual(fixture());
  });
  it('preserves equivalent candidate and issue ordering', async () => {
    const input = fixture(); input.candidates.push({ kind: 'reduce-duration', issueKey: 'TGEXEC-2', days: 1, rationale: 'test' });
    const reordered = structuredClone(input); reordered.candidates.reverse(); reordered.graph.issueKeys.reverse(); reordered.graph.dependencies.reverse();
    expect(await analyzeDecisionAssurance(reordered)).toEqual(await analyzeDecisionAssurance(input));
  });
  it('withholds unavailable deadline and partial retrieval without inventing zero risk', async () => {
    const input = fixture(); input.graph.deadline = null;
    expect(await analyzeDecisionAssurance(input)).toMatchObject({ state: 'unavailable', plans: [], recommendedId: null });
    input.graph.deadline = fixture().graph.deadline; input.retrievalState = 'partial';
    expect(await analyzeDecisionAssurance(input)).toMatchObject({ state: 'unavailable', plans: [] });
  });
  it('rejects malformed input and unsupported budgets', async () => {
    expect((await analyzeDecisionAssurance(fixture(), { budgetMs: 18_001 })).state).toBe('invalid-input');
    const input = fixture(); input.graph.durationsByIssue['TGEXEC-1'].optimisticDays = -1;
    expect((await analyzeDecisionAssurance(input)).state).toBe('invalid-input');
  });
  it('fails closed on cycles and empty admissible action sets', async () => {
    const cyclic = fixture(); cyclic.graph.dependencies.push({ predecessor: 'TGEXEC-4', successor: 'TGEXEC-1', relation: 'blocks', source: 'jira-issue-link', assumptionId: null });
    expect((await analyzeDecisionAssurance(cyclic)).state).toBe('unavailable');
    const input = fixture(); input.constraints.policy.requireVerifiedReceipt = true;
    expect(await analyzeDecisionAssurance(input)).toMatchObject({ state: 'unavailable', recommendedId: null, plans: [] });
  });
  it('does not revive nominally denied mandatory deferral under a stress', async () => {
    const input = fixture(); input.candidates = [{ kind: 'defer-scope', issueKeys: ['TGEXEC-1'], rationale: 'test' }];
    const result = await analyzeDecisionAssurance(input);
    expect(result.plans).toHaveLength(1); expect(result.plans[0].changeCount).toBe(0);
  });
  it('reports budget exhaustion without partial scenario recommendations', async () => {
    let tick = 0;
    const result = await analyzeDecisionAssurance(fixture(), { budgetMs: 40, now: () => tick += 10 });
    expect(result.state).toBe('partial'); expect(result.recommendedId).toBeNull();
  });
  it('matches an independent deterministic schedule, tail-loss and regret oracle under every composed stress', async () => {
    const input = fixture();
    input.graph.issueKeys = ['TGEXEC-1']; input.graph.dependencies = []; input.criticalKeys = ['TGEXEC-1'];
    input.graph.deadline = '2026-12-03T09:00:00.000Z';
    input.graph.durationsByIssue = { 'TGEXEC-1': { kind: 'triangular', optimisticDays: 4, mostLikelyDays: 4, pessimisticDays: 4, source: 'human-estimate', assumptionId: 'test' } };
    input.scope = { 'TGEXEC-1': 'mandatory' }; input.evidenceSources = { 'TGEXEC-1': 'human-estimate' };
    const result = await analyzeDecisionAssurance(input);
    expect(result.state).toBe('complete');
    const oracleLoss: number[][] = [[], []];
    for (const scenario of result.testedScenarios) {
      // Existing receipt calendar counts Dec 1, 2, and 3 inclusively.
      let duration = 4; let reduction = 1; let capacity = 3;
      for (const shock of scenario.assumptions) {
        if (shock.axis === 'estimate-scale' || shock.axis === 'critical-slip') duration *= shock.value;
        if (shock.axis === 'capacity-realized') reduction *= shock.value;
        if (shock.axis === 'deadline-shift') capacity = Math.max(0, capacity + shock.value);
      }
      for (let i = 0; i < 2; i++) {
        const completion = Math.max(0, duration - (i === 1 ? reduction : 0));
        const lateness = Math.max(0, completion - capacity);
        oracleLoss[i].push(lateness);
        expect(scenario.expectedLatenessDays[i]).toBeCloseTo(lateness, 12);
        expect(scenario.probabilities[i]).toBe(completion <= capacity ? 1 : 0);
      }
    }
    const bestPerScenario = oracleLoss[0].map((x, i) => Math.min(x, oracleLoss[1][i]));
    for (let i = 0; i < 2; i++) {
      expect(result.plans[i].maxRegretDays).toBeCloseTo(Math.max(...oracleLoss[i].map((x, j) => x - bestPerScenario[j])), 12);
      expect(result.plans[i].cvarDays).toBeCloseTo(cvarOracle(oracleLoss[i], 0.95), 12);
    }
    expect(result.testedScenarios.some(scenario => scenario.assumptions.length > 1)).toBe(true);
  });
  it('does not treat unknown cost as zero', async () => {
    const input = fixture(); input.constraints.policy.maxCostExposure = 0;
    const result = await analyzeDecisionAssurance(input);
    expect(result.recommendedId).toBeNull(); expect(result.plans).toEqual([]);
  });
});
