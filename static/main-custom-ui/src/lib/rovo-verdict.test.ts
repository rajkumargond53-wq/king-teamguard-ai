import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { handler } from '../../../../src/jira-admin-page';
import { explainDecision } from '../../../../src/rovo-read';
import { DEFAULT_VERDICT_POLICY } from '../../../../src/quant/verdict';
import { buildExecutiveDecision } from './executiveDecision';

const trusted = { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } };
const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const issue = (n: number, days: number, blocks: number[] = []) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: days * 28_800, issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}` } })) } });
const assumptions = [1, 2, 3].map((n) => ({ issueKey: `LIVE-${n}`, optimisticDays: 2, mostLikelyDays: 4, pessimisticDays: 9 }));
const base = { projectKey: 'LIVE', seed: 7, durationAssumptionsJson: JSON.stringify(assumptions) };
const ask = (extra: object) => explainDecision({ ...base, ...extra }, trusted) as Promise<any>;

describe('Rovo forecast verdict', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T09:00:00Z') }); requestJira.mockReset(); requestJira.mockImplementation(async (url: string) => reply(url.includes('/search/jql') ? { issues: [issue(1, 4, [2]), issue(2, 4, [3]), issue(3, 4)], isLast: true } : { key: 'LIVE' })); });
  afterEach(() => { vi.useRealTimers(); });

  it('equals the dashboard verdict for the same evidence and limit', async () => {
    const seen = new Set<string>();
    for (const day of ['06', '18', '20', '24', '31']) for (const target of [50, 75, 95]) {
      const deadline = `2026-03-${day}T23:59:59.000Z`; const rovo = await ask({ mode: 'recovery', deadline, requiredChancePercent: target });
      const app = await (handler as any)({ call: { functionKey: 'runDecisionAnalysis', payload: { projectKeys: ['LIVE'], seed: 7, deadline, durationAssumptions: assumptions, recovery: { combineChanges: true, targetProbability: target / 100, shortenDays: 1, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human' } } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } });
      const shown = buildExecutiveDecision(app.data, null as any, { ...DEFAULT_VERDICT_POLICY, goProbability: target / 100 }, null, Date.now())!;
      expect([day, target, rovo.policyVerdict.verdict]).toEqual([day, target, shown.verdict]); seen.add(shown.verdict);
    }
    expect([...seen].sort()).toEqual(['AT RISK', 'GO', 'NO-GO']);
  });
  it('gives no verdict unless a person states a limit and a deadline', async () => {
    expect((await ask({ mode: 'recovery', deadline: '2026-03-20T00:00:00Z' })).policyVerdict.state).toBe('not-requested');
    expect((await ask({ requiredChancePercent: 80 })).policyVerdict).toMatchObject({ verdict: 'INSUFFICIENT EVIDENCE' });
  });
  it('accepts a low limit and refuses an impossible one', async () => {
    for (const requiredChancePercent of [0, 30, 100]) expect((await ask({ mode: 'recovery', deadline: '2026-03-20T00:00:00Z', requiredChancePercent })).policyVerdict).toMatchObject({ state: 'decided', noGoBelow: `${Math.min(50, requiredChancePercent)}.0%`, verdict: expect.not.stringContaining('INSUFFICIENT') });
    for (const requiredChancePercent of [-1, 101, '80', NaN]) expect(await ask({ requiredChancePercent })).toMatchObject({ code: 'INVALID_INPUT' });
  });
  it('treats a partial Jira read as insufficient evidence', async () => {
    // Jira says that more issues exist, but gives no token to reach them.
    requestJira.mockImplementation(async (url: string) => reply(url.includes('/search/jql') ? { issues: [issue(1, 4)], isLast: false } : { key: 'LIVE' }));
    const result = await explainDecision({ projectKey: 'LIVE', deadline: '2030-01-01T00:00:00Z', requiredChancePercent: 50 }, trusted) as any;
    expect(result.policyVerdict?.verdict ?? 'refused').not.toBe('GO');
  });
});
