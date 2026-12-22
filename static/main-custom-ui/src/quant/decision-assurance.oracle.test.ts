// Independent oracles for the robust decision layer (reviewed 19 December 2026).
// Nothing here calls the implementation's arithmetic to compute an expected value:
// each expectation is recomputed from first principles or from the published table.
import { describe, expect, it } from 'vitest';
import { analyzeDecisionAssurance, DECLARED_SCENARIOS, DEFAULT_ACCEPTANCE_POLICY, empiricalCvar, minimaxRegrets, robustPareto, scenarioLabel, validateAcceptancePolicy, type AssurancePlan, type DecisionAssuranceResult } from '../../../../src/quant/decision-assurance';
import { graphInputOf, makeKernel, type IntelligenceInput } from '../../../../src/quant/intel-kernel';
import { perturbGraph, realizedParts } from '../../../../src/quant/intel-robust';

// A small seeded generator so every random case is reproducible.
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 2 ** 32); }

/** Exact CVaR for integer losses and alpha = 1 - k/m, as a fraction num/den (no floating point). */
function exactCvar(losses: number[], k: number, m: number): [bigint, bigint] {
  const sorted = [...losses].sort((a, b) => b - a).map(BigInt);
  const n = BigInt(sorted.length);
  // Tail mass is (k/m)*n observations: take whole ones, then the fraction of the next.
  const massNum = BigInt(k) * n; const massDen = BigInt(m);
  const whole = massNum / massDen; const fracNum = massNum % massDen;
  let total = 0n;
  for (let i = 0n; i < whole; i++) total += sorted[Number(i)] * massDen;
  if (whole < n) total += fracNum * sorted[Number(whole)];
  // CVaR = (total/massDen) / (massNum/massDen) = total / massNum
  return [total, massNum];
}

describe('CVaR against exact rational arithmetic', () => {
  it('agrees at realistic sizes, including tail masses that are not whole in floating point', () => {
    const next = rng(7);
    for (const scenarios of [1, 13, 16, 17, 20]) for (const [k, m] of [[5, 100], [1, 10], [1, 3], [7, 40]]) {
      const n = scenarios * 1000;
      const losses = Array.from({ length: n }, () => Math.floor(next() * 12) * (next() < 0.3 ? 0 : 1));
      const [num, den] = exactCvar(losses, k, m);
      const alpha = 1 - k / m;
      expect(Math.abs(empiricalCvar(losses, alpha) - Number(num) / Number(den))).toBeLessThan(1e-9);
    }
  });
  it('gives the maximum when the tail holds less than one observation', () => {
    expect(empiricalCvar([3, 9, 1, 4], 0.95)).toBe(9);
  });
  it('handles ties at the quantile boundary by probability mass, not by counting ties', () => {
    // n=10, tail mass 2.5: 7 + 5 + 0.5*5 over 2.5 = 5.8. Averaging every value >= VaR (7,5,5,5,5) would give 5.4.
    const losses = [7, 5, 5, 5, 5, 0, 0, 0, 0, 0];
    expect(empiricalCvar(losses, 0.75)).toBeCloseTo(5.8, 12);
  });
});

describe('minimax regret against a brute-force definition', () => {
  it('matches for random matrices and eligibility masks', () => {
    const next = rng(11);
    for (let trial = 0; trial < 400; trial++) {
      const actions = 1 + Math.floor(next() * 6); const scenarios = 1 + Math.floor(next() * 8);
      const losses = Array.from({ length: actions }, () => Array.from({ length: scenarios }, () => Math.round(next() * 50) / 10));
      const eligible = Array.from({ length: actions }, () => Array.from({ length: scenarios }, () => next() < 0.7));
      for (let s = 0; s < scenarios; s++) if (!eligible.some(row => row[s])) eligible[Math.floor(next() * actions)][s] = true;
      // Definition: regret(a) = max over s of max(0, loss(a,s) - min over admissible b of loss(b,s)).
      const expected = losses.map(row => {
        let worst = 0;
        for (let s = 0; s < scenarios; s++) {
          let best = Infinity;
          for (let b = 0; b < actions; b++) if (eligible[b][s] && losses[b][s] < best) best = losses[b][s];
          worst = Math.max(worst, row[s] - best);
        }
        return worst;
      });
      expect(minimaxRegrets(losses, eligible)).toEqual(expected);
    }
  });
});

describe('Pareto set against a brute-force definition', () => {
  it('keeps exactly the admissible plans no admissible plan dominates', () => {
    const next = rng(23);
    for (let trial = 0; trial < 300; trial++) {
      const plans: AssurancePlan[] = Array.from({ length: 1 + Math.floor(next() * 7) }, (_, i) => ({
        id: `p${i}`, label: `p${i}`, nominalProbability: 1, worstTestedProbability: Math.floor(next() * 4) / 4, bestTestedProbability: 1, nominalPlanDateProbability: 1, worstTestedPlanDateProbability: 0,
        cvarDays: Math.floor(next() * 3), maxRegretDays: 0, meanLatenessDays: 0, scenarioCount: 1, changeCount: Math.floor(next() * 3),
        reductionDays: Math.floor(next() * 3), scopeRetention: Math.floor(next() * 2), policyEligibleInAllScenarios: true, approvalRequired: 'human', stableShare: 0,
        classification: next() < 0.8 ? 'ROBUST_ELIGIBLE' : 'NOMINALLY_ELIGIBLE', carriedOutInAllScenarios: true, failedMandatory: [], failedDiagnostic: [],
      }));
      // Better = higher worst chance, lower CVaR, fewer changes, less capacity, more scope.
      const v = (p: AssurancePlan) => [p.worstTestedProbability!, -p.cvarDays!, -p.changeCount, -p.reductionDays, p.scopeRetention];
      const dominates = (q: AssurancePlan, p: AssurancePlan) => v(q).every((x, i) => x >= v(p)[i]) && v(q).some((x, i) => x > v(p)[i]);
      const robust = (p: AssurancePlan) => p.classification === 'ROBUST_ELIGIBLE';
      const expected = plans.filter(p => robust(p) && !plans.some(q => q !== p && robust(q) && dominates(q, p))).map(p => p.id).sort();
      expect(robustPareto(plans)).toEqual(expected);
    }
  });
});

function fixture(candidateOrder: number[] = [0, 1, 2]): IntelligenceInput {
  const keys = ['TGEXEC-1', 'TGEXEC-2', 'TGEXEC-3', 'TGEXEC-4'];
  const values = [[1, 2, 4], [2, 3, 5], [1, 2, 4], [1, 1, 3]];
  const candidates = [
    { kind: 'reduce-duration', issueKey: 'TGEXEC-1', days: 1, rationale: 'oracle' },
    { kind: 'reduce-duration', issueKey: 'TGEXEC-2', days: 1, rationale: 'oracle' },
    { kind: 'reduce-duration', issueKey: 'TGEXEC-4', days: 1, rationale: 'oracle' },
  ];
  return {
    graph: { capturedAt: '2026-12-01T09:00:00.000Z', issueKeys: keys, doneKeys: [], deadline: '2026-12-09T09:00:00.000Z',
      dependencies: [[keys[0], keys[1]], [keys[1], keys[3]]].map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
      durationsByIssue: Object.fromEntries(keys.map((key, i) => [key, { kind: 'triangular', optimisticDays: values[i][0], mostLikelyDays: values[i][1], pessimisticDays: values[i][2], source: 'human-estimate', assumptionId: key }])) },
    scope: Object.fromEntries(keys.map(key => [key, 'mandatory'])), seed: 314159,
    candidates: candidateOrder.map(i => candidates[i]), maxSetSize: 2, objective: 'max-chance',
    constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false } as any,
      resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [] },
    evidenceSources: Object.fromEntries(keys.map(key => [key, 'human-estimate'])), criticalKeys: [keys[0], keys[1], keys[3]], retrievalState: 'complete', live: true, utility: null,
  } as unknown as IntelligenceInput;
}

/** Read plan i's column out of the published, aligned scenario table. */
const column = (r: DecisionAssuranceResult, i: number) => r.testedScenarios.map(t => ({ probability: t.probabilities[i], lateness: t.expectedLatenessDays[i], eligible: t.eligible[i], role: t.role }));

describe('end-to-end result recomputed from its own published scenario table', () => {
  it('every plan figure, every class and the recommendation follow from the tested scenarios', async () => {
    const result = await analyzeDecisionAssurance(fixture());
    expect(result.state).toBe('complete');
    expect(result.evaluatedScenarios).toBe(result.testedScenarios.length);
    expect(result.plans.length).toBeGreaterThan(2);
    for (const t of result.testedScenarios) for (const values of [t.probabilities, t.expectedLatenessDays, t.eligible]) expect(values).toHaveLength(result.plans.length);
    const table = result.testedScenarios;
    const carriedEverywhere = result.plans.map((_, i) => column(result, i).every(c => c.probability !== null));
    const comparable = table.filter(t => t.eligible.some((ok, j) => ok && carriedEverywhere[j]));
    expect(result.regretScenarioCount).toBe(comparable.length);
    for (const [i, plan] of result.plans.entries()) {
      const col = column(result, i);
      const failed = col.map((c, s) => c.probability === null || !c.eligible ? s : -1).filter(s => s >= 0);
      expect(plan.failedMandatory).toEqual(failed.filter(s => table[s].role === 'mandatory'));
      expect(plan.failedDiagnostic).toEqual(failed.filter(s => table[s].role === 'diagnostic'));
      expect(plan.classification).toBe(carriedEverywhere[i] && !plan.failedMandatory.length ? 'ROBUST_ELIGIBLE' : 'NOMINALLY_ELIGIBLE');
      expect(plan.policyEligibleInAllScenarios).toBe(failed.length === 0);
      const probabilities = col.flatMap(c => c.probability === null ? [] : [c.probability]);
      expect(plan.worstTestedProbability).toBe(Math.min(...probabilities));
      expect(plan.bestTestedProbability).toBe(Math.max(...probabilities));
      expect(plan.scenarioCount).toBe(probabilities.length);
      const planDate = result.testedScenarios.map(t => t.planDateProbabilities[i]).filter((x): x is number => x !== null);
      expect(plan.worstTestedPlanDateProbability).toBe(Math.min(...planDate));
      // No candidate in this fixture moves the date, so both chances coincide.
      expect(result.testedScenarios.every(t => t.planDateProbabilities[i] === t.probabilities[i])).toBe(true);
      if (!carriedEverywhere[i]) { expect([plan.cvarDays, plan.maxRegretDays, plan.meanLatenessDays, plan.stableShare]).toEqual([null, null, null, null]); continue; }
      let regret = 0; let wins = 0;
      for (const t of comparable) {
        const best = Math.min(...t.expectedLatenessDays.flatMap((x, j) => t.eligible[j] && carriedEverywhere[j] ? [x!] : []));
        regret = Math.max(regret, t.expectedLatenessDays[i]! - best);
        if (t.eligible[i] && t.expectedLatenessDays[i] === best) wins++;
      }
      expect(plan.maxRegretDays).toBe(regret);
      expect(plan.stableShare).toBe(wins / table.length);
      expect(plan.meanLatenessDays).toBeCloseTo(col.reduce((a, c) => a + c.lateness!, 0) / col.length, 12);
      // CVaR of lateness can never be below the mean lateness.
      expect(plan.cvarDays! + 1e-9).toBeGreaterThanOrEqual(plan.meanLatenessDays!);
    }
    const robust = result.plans.filter(p => p.classification === 'ROBUST_ELIGIBLE');
    expect(robust.length).toBeGreaterThan(0);
    const chosen = result.plans.find(p => p.id === result.recommendedId)!;
    expect(result.decision).toBe('ROBUST_ELIGIBLE');
    expect(chosen.classification).toBe('ROBUST_ELIGIBLE');
    expect(chosen.maxRegretDays).toBe(Math.min(...robust.map(p => p.maxRegretDays!)));
  });

  it('matches a fresh kernel evaluation of every plan in every scenario, so evaluation reuse is exact', async () => {
    const input = fixture(); const result = await analyzeDecisionAssurance(input);
    const kernel = makeKernel(graphInputOf(input.graph), input.seed, input.scope)!;
    for (const t of result.testedScenarios) {
      const group = DECLARED_SCENARIOS.find(g => scenarioLabel(g) === t.label)!;
      let graph = input.graph; for (const sc of group) graph = perturbGraph(graph, sc, input.criticalKeys);
      const shift = group.reduce((x, sc) => x + (sc.axis === 'deadline-shift' ? sc.value : 0), 0);
      const stressed = kernel.stressed(graph.durationsByIssue, shift)!;
      result.plans.forEach((plan, i) => {
        // Recover the plan's own parts from its label, then evaluate it alone with no reuse.
        const parts = partsOf(input, plan.label);
        const realized = group.reduce((p, sc) => realizedParts(p, sc).parts, parts);
        const fresh = stressed.evaluate(realized, plan.id);
        const carried = !fresh.refused && !!fresh.completion;
        expect(t.probabilities[i]).toBe(carried ? fresh.chanceOriginal : null);
        if (carried) expect(t.expectedLatenessDays[i]).toBe(Array.from(fresh.completion!, d => Math.max(0, d - stressed.baseDeadline!)).reduce((a, b) => a + b, 0) / 1000);
      });
    }
    expect(result.search.reusedEvaluations).toBeGreaterThan(0);
    expect(result.search.scenarioEvaluations + result.search.reusedEvaluations).toBe(result.plans.length * result.testedScenarios.length);
  });

  it('keeps a plan that cannot be carried out under one stress as NOMINALLY_ELIGIBLE and names it (review defect D1)', async () => {
    // Under "All estimates 10% shorter" TGEXEC-4 (1 day) becomes 0.9 days, so a 1-day cut of it is refused.
    const result = await analyzeDecisionAssurance(fixture());
    expect(result.state).toBe('complete');
    expect(result.skippedScenarios).toBe(0);
    const excluded = result.notes.filter(note => note.startsWith('Not in the regret comparison:'));
    expect(excluded).toHaveLength(2);
    expect(excluded.every(note => note.includes('All estimates 10% shorter') && note.includes('TGEXEC-4'))).toBe(true);
    expect(result.plans).toHaveLength(result.evaluatedCandidates);
    const shorter = result.testedScenarios.findIndex(t => t.label === 'All estimates 10% shorter');
    const refused = result.plans.filter(p => !p.carriedOutInAllScenarios);
    expect(refused).toHaveLength(2);
    for (const p of refused) { expect(p.classification).toBe('NOMINALLY_ELIGIBLE'); expect(p.failedMandatory).toContain(shorter); }
  });

  it('keeps the required chance in every mandatory scenario and abstains rather than relax it (decision D2)', async () => {
    const strict = fixture(); (strict as any).constraints.policy.minDeadlineProbability = 0.6;
    const result = await analyzeDecisionAssurance(strict);
    expect(result.state).toBe('complete');
    expect(result.skippedScenarios).toBe(0);
    expect(result.decision).toBe('ABSTAIN');
    expect(result.recommendedId).toBeNull();
    expect(result.reason).toMatch(/No plan is ROBUST_ELIGIBLE/);
    expect(result.requiredEvidence.length).toBeGreaterThan(0);
    // Nominal alternatives, their failures, worst chance and CVaR stay visible for human review.
    expect(result.plans.length).toBeGreaterThan(0);
    expect(result.plans.every(p => p.classification === 'NOMINALLY_ELIGIBLE' && p.failedMandatory.length > 0)).toBe(true);
    expect(result.plans.some(p => p.cvarDays !== null && p.worstTestedProbability !== null)).toBe(true);
  });

  it('never makes more plans robust when the required chance rises, and every robust plan meets it in every mandatory scenario', async () => {
    let previous: Set<string> | null = null;
    for (const required of [0, 0.2, 0.4, 0.5, 0.6, 0.8, 1]) {
      const input = fixture(); (input as any).constraints.policy.minDeadlineProbability = required;
      const r = await analyzeDecisionAssurance(input);
      const robust = new Set(r.plans.filter(p => p.classification === 'ROBUST_ELIGIBLE').map(p => p.label));
      if (previous) for (const label of robust) expect(previous.has(label)).toBe(true);
      previous = robust;
      for (const [i, p] of r.plans.entries()) if (p.classification === 'ROBUST_ELIGIBLE') {
        // No candidate here moves the date, so the plan-date chance equals the published original-date chance.
        for (const c of column(r, i)) if (c.role === 'mandatory') expect(c.probability!).toBeGreaterThanOrEqual(required);
      }
      expect(r.decision === 'ROBUST_ELIGIBLE').toBe(robust.size > 0);
    }
  });

  it('uses an explicit acceptance policy: diagnostic scenarios are reported but cannot decide the class', async () => {
    expect(DEFAULT_ACCEPTANCE_POLICY.diagnostic).toEqual([]);
    const strict = fixture(); (strict as any).constraints.policy.minDeadlineProbability = 0.6;
    const base = await analyzeDecisionAssurance(strict);
    expect(base.acceptancePolicy).toEqual({ id: DEFAULT_ACCEPTANCE_POLICY.id, diagnostic: [] });
    expect(base.testedScenarios.every(t => t.role === 'mandatory')).toBe(true);
    const diagnostic = ['All estimates 50% longer', 'Uncertainty twice as wide'];
    const custom = await analyzeDecisionAssurance(strict, { acceptancePolicy: { id: 'test-policy.1', diagnostic } });
    expect(custom.acceptancePolicy.diagnostic).toEqual(diagnostic);
    // The same evaluations are made; only the role, and so possibly the class, changes.
    expect(custom.testedScenarios.map(t => [t.label, t.probabilities, t.eligible])).toEqual(base.testedScenarios.map(t => [t.label, t.probabilities, t.eligible]));
    for (const [i, p] of custom.plans.entries()) {
      const was = base.plans[i];
      expect([...p.failedMandatory, ...p.failedDiagnostic].sort((a, b) => a - b)).toEqual(was.failedMandatory);
      expect(p.failedDiagnostic.every(s => diagnostic.includes(custom.testedScenarios[s].label))).toBe(true);
    }
    for (const bad of [null, {}, { id: 'x', diagnostic: [] }, { id: 'ok-id', diagnostic: ['Not declared'] }, { id: 'ok-id', diagnostic: ['All estimates 50% longer', 'All estimates 50% longer'] },
      { id: 'ok-id', diagnostic: DECLARED_SCENARIOS.map(scenarioLabel) }, { id: 'ok-id', diagnostic: [], extra: true }]) {
      expect(validateAcceptancePolicy(bad)).not.toBeNull();
      // An absent policy (undefined or null) means the shipped all-mandatory policy; any other malformed one is refused.
      if (bad !== null) expect((await analyzeDecisionAssurance(fixture(), { acceptancePolicy: bad as any })).state).toBe('invalid-input');
    }
  });

  it('is deterministic and does not depend on the order the candidates were listed in', async () => {
    const a = await analyzeDecisionAssurance(fixture([0, 1, 2]));
    const b = await analyzeDecisionAssurance(fixture([0, 1, 2]));
    const c = await analyzeDecisionAssurance(fixture([2, 0, 1]));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const byLabel = (r: typeof a) => Object.fromEntries(r.plans.map(p => [p.label, [p.maxRegretDays, p.cvarDays, p.worstTestedProbability, p.classification]]));
    expect(byLabel(c)).toEqual(byLabel(a));
    const label = (r: typeof a) => r.plans.find(p => p.id === r.recommendedId)?.label;
    expect(label(c)).toBe(label(a));
  });

  it('withholds everything when the evidence is incomplete or the deadline is missing', async () => {
    const partial = fixture(); (partial as any).retrievalState = 'partial';
    const r1 = await analyzeDecisionAssurance(partial);
    expect([r1.state, r1.recommendedId, r1.plans.length, r1.decision]).toEqual(['unavailable', null, 0, 'ABSTAIN']);
    const undated = fixture(); (undated as any).graph = { ...undated.graph, deadline: null };
    const r2 = await analyzeDecisionAssurance(undated);
    expect([r2.recommendedId, r2.plans.length]).toEqual([null, 0]);
  });

  it('never recommends when the budget ends, and reports the search as incomplete', async () => {
    let t = 0; const r = await analyzeDecisionAssurance(fixture(), { budgetMs: 50, now: () => (t += 1) });
    expect(r.recommendedId).toBeNull();
    expect(r.decision).toBe('ABSTAIN');
    expect(r.search.complete).toBe(false);
    expect(['partial', 'unavailable']).toContain(r.state);
  });
});

describe('plan-date chance (finding F1, 1.2.1)', () => {
  it("judges the required chance on the plan's own date, and reports it beside the original-date chance", async () => {
    const input = fixture();
    (input as any).candidates = [...input.candidates, { kind: 'adjust-deadline', businessDays: 3, rationale: 'oracle' }];
    (input as any).constraints.policy.minDeadlineProbability = 0.6;
    const r = await analyzeDecisionAssurance(input);
    expect(r.state).toBe('complete');
    const movers = r.plans.filter(p => p.label.includes('Move the deadline'));
    expect(movers.length).toBeGreaterThan(0);
    for (const [i, p] of r.plans.entries()) {
      const own = r.testedScenarios.map(t => t.planDateProbabilities[i]).filter((x): x is number => x !== null);
      const original = r.testedScenarios.map(t => t.probabilities[i]).filter((x): x is number => x !== null);
      expect(p.worstTestedPlanDateProbability).toBe(own.length ? Math.min(...own) : null);
      // A later own date can only help: the same draws are compared with a date that is no earlier.
      own.forEach((x, k) => expect(x).toBeGreaterThanOrEqual(original[k]));
      if (p.classification === 'ROBUST_ELIGIBLE') for (const [s, t] of r.testedScenarios.entries()) if (t.role === 'mandatory') expect(t.planDateProbabilities[i]!).toBeGreaterThanOrEqual(0.6);
      if (!p.label.includes('Move the deadline')) expect(own).toEqual(original);
    }
    expect(movers.some(p => p.worstTestedPlanDateProbability! > p.worstTestedProbability!)).toBe(true);
  });
});

describe('search completeness', () => {
  it('evaluates every nominally eligible plan of the largest supported enumeration, with no silent cap', async () => {
    // Eight issues in a chain and eight distinct speed-ups: 1 + 8 + 28 + 56 = 93 plans, the kernel maximum.
    const keys = Array.from({ length: 8 }, (_, i) => `TGEXEC-${i + 1}`);
    const input = fixture();
    (input as any).graph = { ...input.graph, issueKeys: keys, deadline: '2026-12-31T09:00:00.000Z',
      dependencies: keys.slice(1).map((k, i) => ({ predecessor: keys[i], successor: k, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
      durationsByIssue: Object.fromEntries(keys.map(k => [k, { kind: 'triangular', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4, source: 'human-estimate', assumptionId: k }])) };
    (input as any).scope = Object.fromEntries(keys.map(k => [k, 'mandatory'])); (input as any).evidenceSources = Object.fromEntries(keys.map(k => [k, 'human-estimate']));
    (input as any).criticalKeys = keys; (input as any).maxSetSize = 3;
    (input as any).candidates = keys.map(k => ({ kind: 'reduce-duration', issueKey: k, days: 0.5, rationale: 'oracle' }));
    const r = await analyzeDecisionAssurance(input, { budgetMs: 18_000 });
    expect(r.state).toBe('complete');
    expect(r.search.enumeratedPlans).toBe(93);
    expect(r.search.evaluatedPlans).toBe(r.search.nominallyEligiblePlans);
    expect(r.plans).toHaveLength(r.search.nominallyEligiblePlans);
    expect(r.plans.length).toBeGreaterThan(12);
    expect(r.skippedCandidates).toBe(0);
    expect(r.search.complete).toBe(true);
    expect(r.search.statement).toMatch(/global optimality over all possible plans is not established/);
  }, 60_000);
});

/** The kernel labels a plan by joining its parts' labels with " + "; rebuild the parts from the fixture's own pool. */
function partsOf(input: IntelligenceInput, label: string) {
  if (label === 'No change') return [];
  const kernel = makeKernel(graphInputOf(input.graph), input.seed, input.scope)!;
  const pool = [...input.candidates];
  for (let a = 0; a < pool.length; a++) {
    if (kernel.evaluate([pool[a]], 'p').label === label) return [pool[a]];
    for (let b = 0; b < pool.length; b++) if (a !== b) {
      const pair = [pool[a], pool[b]];
      if (kernel.evaluate(pair, 'p').label === label) return pair;
    }
  }
  throw new Error(`No parts for ${label}`);
}
