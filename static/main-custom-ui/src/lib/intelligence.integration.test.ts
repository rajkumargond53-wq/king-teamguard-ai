import { describe, expect, it } from 'vitest';
import { handler } from '../../../../src/jira-admin-page';

const options = (over: Record<string, unknown> = {}) => ({
  recovery: { targetProbability: 0.8, shortenDays: 2, allowParallel: true, extendDeadlineDays: 3, optionalIssueKeys: [], requiredApproval: 'human' },
  resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, requireMeasuredEstimates: false, objective: 'least-change', maxSetSize: 2, utility: null, ...over,
});
const run = async (intelligence: unknown, deadline = '2026-04-10T23:59:59.000Z') => (await (handler as any)({ call: { functionKey: 'runScenarioAnalysis', payload: { seed: 314159, deadline, intelligence } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } }));

describe('decision intelligence through the resolver', () => {
  it('returns a complete, human-gated, non-executing result for the bundled scenario', async () => {
    const out = (await run(options())).data.intelligence;
    expect(out.state).toBe('complete'); expect(out.decision.requiresHumanApproval).toBe(true); expect(out.decision.executes).toBe(false);
    expect(out.certificate.exhaustive).toBe(true); expect(out.statements.notEstablished.length).toBeGreaterThan(0);
    expect(out.evidence.level).toBe('SYNTHETIC');
    expect(out.review.plans.length).toBeGreaterThan(0);
  });
  it('is repeatable: the same request gives the same result', async () => {
    const a = (await run(options())).data.intelligence; const b = (await run(options())).data.intelligence;
    expect(a.resultDigest).toBe(b.resultDigest);
  });
  it('honors a limit of no changes by abstaining or proceeding, never by changing something', async () => {
    const out = (await run(options({ resources: { reductionDaysBudget: 0, maxChanges: 0, maxDeadlineMoveDays: 0 } }))).data.intelligence;
    if (out.decision.kind === 'RECOMMEND') throw new Error('recommended a change under a no-change limit');
    expect(out.certificate.plansEligible).toBeLessThanOrEqual(1);
  });
  it('refuses malformed or combined requests', async () => {
    for (const bad of [{ ...options(), objective: 'profit' }, { ...options(), maxSetSize: 7 }, { ...options(), resources: { reductionDaysBudget: -1, maxChanges: null, maxDeadlineMoveDays: null } }, 'text', [], { ...options(), requireMeasuredEstimates: 'yes' }]) {
      const response = await run(bad); expect(response.data?.intelligence).toBeUndefined();
    }
    const both = await (handler as any)({ call: { functionKey: 'runScenarioAnalysis', payload: { seed: 1, deadline: '2026-04-10T23:59:59.000Z', intelligence: options(), recovery: options().recovery } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } });
    expect(both.data?.intelligence).toBeUndefined();
  });
});
