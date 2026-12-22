import { expect, it } from 'vitest';
import { analyzeGraph, businessDaysRemaining, meetsDeadline } from '../../../../src/quant/engine';
import { createMathReceipt, verifyMathReceipt } from '../../../../src/quant/phase3b';
import { optimizeDecisionPlans, valueOfInformation, type PlanSimulation } from '../../../../src/quant/phase4a';
import type { DecisionGraphInputV1 } from '../../../../src/quant/contracts';
import legacy from './fixtures/legacy-deadline-receipt.json';

it('counts inclusive UTC weekdays in bounded work and preserves the timestamp cutoff', () => {
  const monday = '2026-12-14T13:00:00.000Z';
  expect(businessDaysRemaining(monday, null)).toBeNull();
  expect(businessDaysRemaining(monday, 'invalid')).toBeNull();
  expect(businessDaysRemaining(monday, '2026-12-14T12:59:59.000Z')).toBe(0);
  expect(businessDaysRemaining(monday, '2026-12-14T13:00:01.000Z')).toBe(1);
  expect(businessDaysRemaining('2026-12-18T00:00:00.000Z', '2026-12-21T00:00:00.000Z')).toBe(2);
  expect(businessDaysRemaining('2026-12-19T00:00:00.000Z', '2026-12-20T00:00:00.000Z')).toBe(0);
  // 400 Gregorian years are 146,097 days, an exact multiple of seven.
  expect(businessDaysRemaining('2000-01-01T00:00:00.000Z', '2399-12-31T00:00:00.000Z')).toBe(104355);
  expect(meetsDeadline(1 + 1e-10, 1)).toBe(false);
  expect(meetsDeadline(Number.EPSILON, 0)).toBe(false);
});

it('agrees at the floating point boundary without invalidating an original legacy receipt', async () => {
  const { capturedAt, deadline, seed, dependencies, issueKeys } = legacy.normalizedInput;
  const input: DecisionGraphInputV1 = {
    schemaVersion: '1.0.0', tenantSnapshotId: 'synthetic', capturedAt, deadline, projectKeys: ['EDGE'],
    issues: issueKeys.map(issueKey => ({ issueKey, projectKey: 'EDGE', summary: '', status: '', statusCategory: 'unknown',
      priority: null, dueDate: null, updatedAt: null, provenance: { state: 'unavailable', source: 'jira', fetchedAt: capturedAt, code: 'UPSTREAM_ERROR', retryable: false } })),
    durationsByIssue: Object.fromEntries(Object.entries(legacy.normalizedInput.durationsByIssue).map(([key, row]) =>
      [key, { ...row, kind: 'triangular', source: 'human-estimate' }])),
    dependencies: dependencies.map(edge => ({ ...edge, relation: 'blocks', source: 'jira-issue-link' })),
  };
  const retrieval = { state: 'complete' as const, issueCount: issueKeys.length, pageCount: 1, warning: null };
  expect(legacy.result.cpm.deadlineMet).toBe(false);
  expect(legacy.result.monteCarlo.deadlineSuccessProbability).toBe(0);
  expect(await verifyMathReceipt(legacy, retrieval, issueKeys, ['EDGE'])).toMatchObject({ status: 'verified' });
  const fresh = await analyzeGraph(input, { seed, retrieval, evidence: [] });
  expect(fresh.cpm).toMatchObject({ projectDurationDays: 1.0000000000000002, deadlineMet: true });
  expect(fresh.monteCarlo).toMatchObject({ deadlineSuccessProbability: 1 });
  const receipt = await createMathReceipt(input, fresh, seed);
  expect(await verifyMathReceipt(receipt, retrieval, issueKeys, ['EDGE'])).toMatchObject({ status: 'verified' });
  expect(await verifyMathReceipt({ ...receipt, engineVersion: legacy.engineVersion }, retrieval, issueKeys, ['EDGE'])).toMatchObject({ status: 'tampered' });

  const simulations = new Map<string, PlanSimulation>();
  const result = await optimizeDecisionPlans(input, {
    schemaVersion:'1.0.0', seed, retrievalState:'complete',
    scopeClassifications: Object.fromEntries(issueKeys.map(key => [key, 'mandatory'])),
    interventions: [{ kind: 'adjust-deadline', businessDays: 1, rationale: 'Fixture' }],
    maxOvertimeDays: 0, deadlinePriority: .5, scopePriority: .3,
  }, { budgetMs: 6000, retrievalState: 'complete', onPlanSimulation: (id, sim) => simulations.set(id, sim) });
  expect(result.evaluatedPlans[0].outcome.deadlineProbability).toBe(1);
  const actions = [...simulations].map(([id, sim]) => ({ ...sim, id, scopeRetained: 4, cost: null }));
  expect(valueOfInformation({}, [], actions, { deadlineSuccess: 1, completionDayPenalty: 0, retainedIssue: 0 })).toMatchObject({
    unconstrained: { evpi: 0, bestCurrentAlternatives: ['baseline', 'baseline'] },
  });
});
