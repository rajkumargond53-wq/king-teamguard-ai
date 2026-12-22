import { describe, expect, it } from 'vitest';
// Phase 3: one comparison of baseline, best nominal, robust recommendation and a hypothetical plan.
import { analyzeDecisionAssurance } from '../../../../src/quant/decision-assurance';
import { graphInputOf, makeKernel, orderedPool, subsetsOf, type IntelligenceInput } from '../../../../src/quant/intel-kernel';
import { sourceBasis, twinComparison } from '../../../../src/quant/twin-comparison';
import { analyzeGraph } from '../../../../src/quant/runtime/engine.js';

const tri = (mostLikely: number) => ({ kind: 'triangular' as const, optimisticDays: mostLikely - 1, mostLikelyDays: mostLikely, pessimisticDays: mostLikely + 3, source: 'human-estimate' as const, assumptionId: `fixture:${mostLikely}` });
/** Four issues in a diamond (A blocks B and C, both block D), a deadline and three candidate changes. */
const fixture = (required = 0.3): IntelligenceInput => ({
  graph: { capturedAt: '2026-12-01T09:00:00.000Z', deadline: '2026-12-22T09:00:00.000Z', issueKeys: ['T-1', 'T-2', 'T-3', 'T-4'], doneKeys: [],
    dependencies: [['T-1', 'T-2'], ['T-1', 'T-3'], ['T-2', 'T-4'], ['T-3', 'T-4']].map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })) as any,
    durationsByIssue: { 'T-1': tri(3), 'T-2': tri(5), 'T-3': tri(4), 'T-4': tri(2) } as any },
  seed: 271828, scope: { 'T-1': 'mandatory', 'T-2': 'mandatory', 'T-3': 'optional', 'T-4': 'mandatory' },
  candidates: [
    { kind: 'reduce-duration', issueKey: 'T-2', days: 2, rationale: 'Fixture.' }, { kind: 'defer-scope', issueKeys: ['T-3'], rationale: 'Fixture.' },
    { kind: 'adjust-deadline', businessDays: 2, rationale: 'Fixture.' },
  ] as any, maxSetSize: 2, objective: 'max-chance',
  constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: required, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false },
    resources: { reductionDaysBudget: 4, maxChanges: 2, maxDeadlineMoveDays: 2 }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [] } as any,
  evidenceSources: { 'T-1': 'human-estimate', 'T-2': 'human-estimate', 'T-3': 'human-estimate', 'T-4': 'human-estimate' }, criticalKeys: ['T-1', 'T-2', 'T-4'], retrievalState: 'complete', live: false, utility: null,
});

describe('predictive twin comparison', () => {
  it('shows the four plans with forecasts that agree with the engine, the kernel and the challenge', async () => {
    const input = fixture(); const before = JSON.stringify(input);
    const result = await analyzeDecisionAssurance(input, { budgetMs: 5000 }); expect(result.state).toBe('complete');
    const hypothetical = result.plans[result.plans.length - 1].id;
    const twin = twinComparison(input, result, hypothetical)!;
    expect(twin.rows.map((row) => row.role)).toEqual(['baseline', 'nominal', 'robust', 'hypothetical']);
    const [baseline, nominal, robust, chosen] = twin.rows;
    // Baseline CPM: 3 + 5 + 2 on the most-likely diamond, and the deployed engine's own CPM agrees.
    // The fixture is not live, so its baseline is the synthetic source (corrected: this once expected 'jira-evidence').
    expect(baseline).toMatchObject({ planId: 'plan-00', label: 'No change', basis: 'synthetic-scenario', cpmDays: 10 }); expect(twin.source).toBe('synthetic-scenario');
    const engine: any = await analyzeGraph(graphInputOf(input.graph) as any, { seed: input.seed, retrieval: { state: 'complete', issueCount: 4, pageCount: 1, warning: null }, evidence: [] } as any);
    expect(engine.cpm.state).toBe('computed'); expect(baseline.cpmDays).toBeCloseTo(engine.cpm.projectDurationDays, 9);
    expect(nominal.planId).toBe(result.nominalBestId); expect(chosen).toMatchObject({ planId: hypothetical, basis: 'hypothetical-change' });
    if (result.recommendedId) expect(robust.planId).toBe(result.recommendedId);
    const kernel = makeKernel(graphInputOf(input.graph), input.seed, input.scope)!; const all = [...subsetsOf(orderedPool(input.candidates), input.maxSetSize)];
    for (const row of twin.rows.filter((r) => r.planId)) {
      const assured = result.plans.find((plan) => plan.id === row.planId); const own = kernel.evaluate(all[Number(row.planId!.slice(5))], row.planId!);
      expect([row.p50Days, row.p80Days, row.chanceOriginalDate, row.chancePlanDate]).toEqual([own.p50Days, own.p80Days, own.chanceOriginal, own.chancePlan]);
      expect(row.p50Days!).toBeLessThanOrEqual(row.p80Days!); expect(row.p80Days!).toBeLessThanOrEqual(row.p95Days!);
      if (assured) expect([row.cvarDays, row.maxRegretDays, row.worstTestedPlanDate, row.failedMandatory, row.classification]).toEqual([assured.cvarDays, assured.maxRegretDays, assured.worstTestedPlanDateProbability, assured.failedMandatory.length, assured.classification]);
    }
    // Shortening T-2 by 2 days shortens the critical path to 9 (T-3 then binds); deferring T-3 alone leaves 10.
    const shorten = all.findIndex((parts) => parts.length === 1 && parts[0].kind === 'reduce-duration');
    const id = `plan-${String(shorten).padStart(2, '0')}`; expect(twinComparison(input, result, id)!.rows[3].cpmDays).toBe(9);
    expect(JSON.stringify(input)).toBe(before);
    expect(twinComparison(input, result, hypothetical)).toEqual(twin);
  });

  it('never manufactures a robust plan when the challenge abstains', async () => {
    let found = false;
    for (const required of [0.6, 0.7, 0.8, 0.9, 0.95, 0.99]) {
      const input = fixture(required); const result = await analyzeDecisionAssurance(input, { budgetMs: 5000 });
      if (result.state !== 'complete' || result.decision !== 'ABSTAIN') continue;
      found = true; const twin = twinComparison(input, result, null)!;
      expect(twin.abstained).toBe(true);
      expect(twin.rows[2]).toMatchObject({ role: 'robust', planId: null, cpmDays: null, p80Days: null }); expect(twin.rows[2].absent).toMatch(/abstained.*none is made up/);
      expect(twin.rows[3]).toMatchObject({ planId: null, absent: 'Select a plan to compare.' });
      break;
    }
    expect(found).toBe(true);
  });

  it('shows nothing for an incomplete challenge, and refuses a plan it cannot match', async () => {
    const input = fixture(); const result = await analyzeDecisionAssurance(input, { budgetMs: 5000 });
    expect(twinComparison(input, { ...result, state: 'partial' }, null)).toBeNull();
    const relabelled = { ...result, plans: result.plans.map((plan) => ({ ...plan, label: `${plan.label} (other)` })) };
    expect(twinComparison(input, relabelled, result.plans[0].id)!.rows[3]).toMatchObject({ planId: null, absent: 'The plan could not be matched to the challenge result.' });
    expect(twinComparison(input, result, 'plan-99')!.rows[3].absent).toBe('This plan is not in the current enumeration.');
  });

  it('takes provenance from the source metadata: live Jira, synthetic, historical and hypothetical, each on its own', async () => {
    const live = { ...fixture(), live: true }; const synthetic = fixture();
    const scenarioEstimates = { ...live, evidenceSources: { ...live.evidenceSources, 'T-2': 'synthetic-scenario' as const } };
    expect(sourceBasis(live)).toBe('jira-evidence');
    expect(sourceBasis(synthetic)).toBe('synthetic-scenario');
    expect(sourceBasis(scenarioEstimates)).toBe('synthetic-scenario');
    expect(sourceBasis(live, { historical: { source: 'receipt', capturedAt: '2026-01-01T00:00:00.000Z' } })).toBe('historical-snapshot');
    expect(sourceBasis({ live: 'yes' as unknown as boolean, evidenceSources: {} })).toBe('synthetic-scenario');
    const result = await analyzeDecisionAssurance(live, { budgetMs: 5000 }); const pick = result.plans.find((plan) => plan.id !== 'plan-00')!.id;
    for (const [input, origin, expected] of [[live, {}, 'jira-evidence'], [synthetic, {}, 'synthetic-scenario'], [live, { historical: { source: 'passport' as const, capturedAt: 'x' } }, 'historical-snapshot']] as const) {
      const twin = twinComparison(input as any, result, pick, origin)!;
      expect(twin.source).toBe(expected); expect(twin.rows[0].basis).toBe(expected);
      // Every changed plan is hypothetical whatever the source, and provenance never changes a figure.
      for (const row of twin.rows.slice(1).filter((r) => r.planId && r.planId !== 'plan-00')) expect(row.basis).toBe('hypothetical-change');
      expect(twin.rows.map(({ basis: _b, ...rest }) => rest)).toEqual(twinComparison(live, result, pick)!.rows.map(({ basis: _b, ...rest }) => rest));
    }
  });
});
