import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });

import { handler } from '../../../../src/jira-admin-page';
import { countCoverage, coverageStatement, explainDecision } from '../../../../src/rovo-read';
import { PlanApprovalService } from '../../../../src/governance/plan-approvals';
import { parseRecoveryOptions } from '../../../../src/quant/recovery';
import { describeAudit } from './audit';
import { buildDecisionBrief } from './decisionBrief';
import { buildRecoveryView, deadlineBasis, describeSearch } from './recoveryView';

const call = async (recovery?: Record<string, unknown>) => ((await (handler as any)({ call: { functionKey: 'runScenarioAnalysis', payload: { seed: 314159, deadline: '2026-04-10T23:59:59.000Z', ...(recovery ? { recovery } : {}) } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } })));
const options = { targetProbability: 0.75, shortenDays: 2, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human', combineChanges: true };
const confirmed = [{ predecessor: 'SYNTH_LAB-10', successor: 'SYNTH_LAB-15', evidence: 'Both teams agreed in the planning call.' }];
/** Read removed links straight from a plan, without the gate's own helper. */
const removed = (plan: any): string[] => (plan.intervention?.interventions ?? [plan.intervention]).filter((part: any) => part?.kind === 'unblock-dependency').map((part: any) => `${part.predecessor}>${part.successor}`);

describe('overlap gate', () => {
  it('never recommends removing a link without a recorded reason, and says what it held back', async () => {
    for (const targetProbability of [null, 0.5, 0.75, 0.8, 0.95]) {
      const { data } = await call({ ...options, targetProbability });
      const { gate, combined } = data.recovery; const all = [...data.phase4a.result.evaluatedPlans, ...combined.plans];
      for (const pick of [gate.recommendation, gate.combined]) if (pick) expect(removed(all.find((plan: any) => plan.id === pick.id))).toEqual([]);
      const raw = [data.phase4a.result.policyRecommendation, combined.recommendation].filter(Boolean).map(({ id }: any) => all.find((plan: any) => plan.id === id));
      expect(Boolean(gate.heldBack)).toBe(raw.some((plan: any) => removed(plan).length > 0));
      expect(gate.unconfirmed.map((item: any) => item.id).sort()).toEqual(all.filter((plan) => removed(plan).length).map((plan) => plan.id).sort());
    }
  });

  it('recommends the overlap once a reason exists, and changes no simulated figure', async () => {
    const without = (await call(options)).data; const withReason = (await call({ ...options, confirmedOverlaps: confirmed })).data;
    expect(without.phase4a.result.evidence.digest).toBe(withReason.phase4a.result.evidence.digest);
    expect(buildRecoveryView(without)!.heldBack!.label).toContain('SYNTH_LAB-15');
    const view = buildRecoveryView(withReason)!;
    expect(view.heldBack).toBeNull(); expect(view.plan!.label).toBe('Start SYNTH_LAB-15 without waiting for SYNTH_LAB-10'); expect(view.plan!.outcome.deadlineProbability).toBe(0.771);
  });

  it('a usable combination is searched for even when held-back changes fill the pool', async () => {
    const view = buildRecoveryView((await call(options)).data)!;
    expect(view.plan).not.toBeNull(); expect(removed(view.plan)).toEqual([]);
    expect(view.plan!.outcome.deadlineProbability).toBeGreaterThanOrEqual(0.75);
  });

  it.each([['a tick without text', { evidence: '' }], ['a short reason', { evidence: 'yes' }], ['a long reason', { evidence: 'x'.repeat(301) }], ['a bad key', { predecessor: '__proto__', evidence: 'Both teams agreed to it.' }]])('rejects %s', (_name, change) => {
    expect(parseRecoveryOptions({ ...options, confirmedOverlaps: [{ ...confirmed[0], ...change }] })).toBeNull();
    expect(parseRecoveryOptions({ ...options, confirmedOverlaps: [confirmed[0], confirmed[0]] })).toBeNull();
  });

  it('the server refuses a proposal whose overlap has no reason, before any record is stored', async () => {
    const transact = vi.fn(); const service = new PlanApprovalService({ transact, listPlans: async () => [] }, { hasPermission: async () => true });
    const change = { kind: 'unblock-dependency', predecessor: 'A-1', successor: 'A-2', rationale: '' };
    await expect(service.propose({ tenantId: 't', accountId: 'u' }, { options } as any, {} as any, { change } as any, 'k')).rejects.toMatchObject({ code: 'PLAN_NEEDS_OVERLAP_EVIDENCE' });
    expect(transact).not.toHaveBeenCalled();
  });
});

describe('search and deadline wording', () => {
  it('separates complete, partial and insufficient searches', () => {
    expect(describeSearch({ singles: 3, combinations: 1 }, 2, false)).toMatchObject({ state: 'complete', detail: expect.stringContaining('3 single changes and 1 combination were simulated, and 2 were refused') });
    expect(describeSearch({ singles: 3, combinations: 0 }, 0, true).state).toBe('partial');
    expect(describeSearch({ singles: 0, combinations: 0 }, 4, false).state).toBe('insufficient-evidence');
  });

  it('a later date never passes as meeting the original date', async () => {
    const { data } = await call({ ...options, shortenDays: 0, allowParallel: false, extendDeadlineDays: 5, combineChanges: false });
    const view = buildRecoveryView(data)!; const later = view.alternatives[0];
    expect(deadlineBasis(later, 0.75)).toEqual({ moved: true, original: 0.401, proposed: later.outcome.deadlineProbability, meetsOriginal: false, meetsProposed: true });
    expect(buildDecisionBrief(data, null)!.action.points.join(' ')).toContain('does not meet it on the original date');
  });
});

describe('receipt and audit status', () => {
  it('the brief reports each verification result, and never calls a failed check verified', async () => {
    const { data } = await call(options); const line = (status: any) => buildDecisionBrief(data, status)!.evidence.at(-1)!;
    expect(line(null)).toContain('not been verified'); expect(line({ status: 'verified' })).toContain('was verified');
    for (const [status, text] of [['loading', 'being checked'], ['tampered', 'failed its integrity check'], ['invalid', 'could not be read'], ['unsupported-version', 'cannot check'], ['failed', 'did not finish']]) {
      expect(line({ status })).toContain(text); expect(line({ status })).not.toContain('was verified');
    }
  });

  it('tells a verified ledger, a broken one and an unfinished check apart', () => {
    expect(describeAudit({ valid: true, complete: true, sequence: 14 })).toMatchObject({ tone: 'positive', detail: expect.stringContaining('14') });
    expect(describeAudit({ valid: false, complete: false, sequence: 14, issue: 'Audit sequence, linkage, tenant or event digest is invalid.' })).toMatchObject({ tone: 'critical' });
    expect(describeAudit({ valid: false, complete: false, stopped: true, sequence: 1400, verifiedThrough: 0, issue: 'Limit.' })).toMatchObject({ tone: 'warning' });
    expect(describeAudit({}).tone).toBe('warning');
  });
});

describe('Rovo disclosure', () => {
  beforeEach(() => { requestJira.mockReset(); });
  const issue = (n: number, blocks: number[]) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: (3 + n) * 28_800, issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}`, fields: {} } })) } });

  it('counts tested, returned and omitted entries, and marks unconfirmed overlaps', async () => {
    const issues = [1, 2, 3, 4, 5, 6].map((n) => issue(n, n < 6 ? [n + 1] : []));
    requestJira.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues, isLast: true } : { key: 'LIVE' } }));
    const { recovery } = await explainDecision({ projectKey: 'LIVE', mode: 'recovery', deadline: '2030-01-01T00:00:00Z' }, { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } }) as any;
    const { singleChanges, combinations } = recovery.coverage;
    expect(recovery.searchCompleteness).toBe('complete');
    expect(combinations.tested).toBeGreaterThan(5);
    expect(combinations).toMatchObject({ returned: recovery.testedCombinations.length, omitted: combinations.tested - recovery.testedCombinations.length });
    expect(singleChanges).toMatchObject({ tested: recovery.testedChanges.length, returned: recovery.testedChanges.length, omitted: 0 });
    expect(recovery.testedChanges.find((item: any) => item.change.kind === 'unblock-dependency').overlapNotConfirmed).toHaveLength(1);
    const named = [...recovery.testedChanges, ...recovery.testedCombinations].filter((item: any) => [recovery.recommendedSingleChange, recovery.recommendedCombination].includes(item.summary));
    expect(named).toHaveLength(1);
    for (const item of named) expect(item.overlapNotConfirmed).toEqual([]);
  });

  it('gives the counts as one sentence that agrees with the lists, with and without a deadline', async () => {
    const issues = [1, 2, 3, 4, 5, 6].map((n) => issue(n, n < 6 ? [n + 1] : []));
    requestJira.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues, isLast: true } : { key: 'LIVE' } }));
    for (const extra of [{}, { deadline: '2030-01-01T00:00:00Z' }, { deadline: '2030-01-01T00:00:00Z', requiredChancePercent: 80 }]) {
      const { recovery } = await explainDecision({ projectKey: 'LIVE', mode: 'recovery', ...extra }, { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } }) as any;
      const { singleChanges, combinations, statement } = recovery.coverage; const listed = recovery.testedChanges.length + recovery.testedCombinations.length;
      for (const item of [singleChanges, combinations]) expect(item.returned + item.omitted).toBe(item.tested);
      expect(statement).toBe(`${singleChanges.tested + combinations.tested} plans were tested: ${singleChanges.tested} single changes and ${combinations.tested} combinations. This result holds ${recovery.testedChanges.length} single changes and ${recovery.testedCombinations.length} combinations. ${singleChanges.tested + combinations.tested - listed} tested plans are not in it.`);
      expect(recovery.testedCombinations.map((item: any) => item.entry)).toEqual(recovery.testedCombinations.map((_: unknown, index: number) => `Combination ${index + 1} of ${recovery.testedCombinations.length} in this result`));
      expect(recovery.combinationsTested).toBe(combinations.tested);
    }
  });

  it('gives no count when the numbers do not agree', () => {
    const plans = ['a', 'b', 'c'].map((id) => ({ id })); const good = countCoverage(plans, plans.slice(0, 2), 3, 1);
    expect(good).toEqual({ state: 'counted', tested: 3, returned: 2, omitted: 1, refused: 1 });
    const wrong = [countCoverage(plans, plans, 4, 0), countCoverage(plans, [{ id: 'x' }], 3, 0), countCoverage(plans, [plans[0], plans[0]], 3, 0), countCoverage([...plans, plans[0]], [], 4, 0), countCoverage(plans, plans, 3, -1)];
    for (const item of wrong) { expect(item).toEqual({ state: 'unconfirmed', tested: null, returned: null, omitted: null, refused: null }); expect(coverageStatement({ singleChanges: good, combinations: item })).not.toMatch(/\d/); }
    const none = countCoverage([], [], 0, 0); const one = countCoverage([plans[0]], [plans[0]], 1, 0);
    expect(coverageStatement({ singleChanges: one, combinations: none })).toBe('1 plans were tested: 1 single change and 0 combinations. This result holds 1 single change and 0 combinations. No tested plan was left out.'.replace('1 plans were', '1 plan was'));
  });
});
