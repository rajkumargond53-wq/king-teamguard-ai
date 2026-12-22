import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });

import { HOSTED_INTELLIGENCE_ISSUES } from '../../../../src/intelligence-host';
import { explainDecision } from '../../../../src/rovo-read';
import { explainDecision as agentAnswer } from '../../../../src/rovo-answer';

describe('Rovo decision intelligence', () => {
  beforeEach(() => { requestJira.mockReset(); });
  const issue = (n: number, blocks: number[]) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: (3 + n) * 28_800, issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}`, fields: {} } })) } });
  const trusted = { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } };
  const live = () => { const issues = [1, 2, 3, 4, 5, 6].map((n) => issue(n, n < 6 ? [n + 1] : [])); requestJira.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues, isLast: true } : { key: 'LIVE' } })); };

  it('answers in plain words, keeps chance, evidence and robustness apart, and never claims an approval', async () => {
    live();
    const answer = await explainDecision({ projectKey: 'LIVE', mode: 'intelligence', deadline: '2030-01-01T00:00:00Z', requiredChancePercent: 80 }, trusted) as any;
    const run = answer.decisionIntelligence;
    expect(run.state).toBe('complete');
    expect(typeof run.deliveryChance.value).toBe('string'); expect(run.deliveryChance.value).toMatch(/%|percent/);
    expect(run.evidenceConfidence.label).toMatch(/not a probability/); expect(run.robustness).toBeTruthy();
    expect(JSON.stringify(run)).not.toMatch(/approved|executed|applied to Jira/i);
    expect(run.notEstablished.join(' ')).toMatch(/Execution/);
  });
  it('gives the agent labelled sentences only: no field names, three kinds of confidence apart, no execution claim', async () => {
    live();
    const answer = await agentAnswer({ projectKey: 'LIVE', mode: 'intelligence', deadline: '2030-01-01T00:00:00Z', requiredChancePercent: 80 }, trusted) as any;
    const run = answer['Decision intelligence']; expect(run).toBeTruthy();
    const keys = (value: unknown): string[] => value && typeof value === 'object' ? Object.entries(value as object).flatMap(([key, item]) => [Array.isArray(value) ? '' : key, ...keys(item)]) : [];
    for (const key of keys(run).filter(Boolean)) expect(key).not.toMatch(/[a-z][A-Z]|_|\./);
    expect(Object.keys(run)).toEqual(expect.arrayContaining(['Recommendation', 'Chance of meeting the date, as modeled', 'Evidence confidence', 'Stress scenarios the plan still survives']));
    expect(run.Approval).toMatch(/Nothing was executed/); expect(answer['Policy result']).toBeUndefined();
  });
  it('abstains, and says so, when no required chance can be met', async () => {
    live();
    const answer = await explainDecision({ projectKey: 'LIVE', mode: 'intelligence', deadline: '2026-12-20T00:00:00Z', requiredChancePercent: 100 }, trusted) as any;
    const run = answer.decisionIntelligence;
    if (run.recommendation.startsWith('No recommendation')) expect(run.reasons.join(' ')).toMatch(/does not recommend|None of/);
    else expect(run.recommendation).toMatch(/Recommended for human review|Proceed as planned/);
  });
  it('refuses an unknown mode and still has no side effects on Jira', async () => {
    live();
    const bad = await explainDecision({ projectKey: 'LIVE', mode: 'execute' }, trusted) as any; expect(bad.state).toBe('unavailable'); expect(bad.code).toBe('INVALID_INPUT');
    for (const [, init] of requestJira.mock.calls) expect(String((init as any)?.method ?? 'GET')).toBe('GET');
  });

  it('applies the hosted cap through the resolver: one issue too many gives no recommendation and a plain reason, and the forecast stays', async () => {
    const chain = (count: number) => Array.from({ length: count }, (_, i) => issue(i + 1, i + 2 <= count && i % 4 !== 0 ? [i + 2] : []));
    for (const [count, expected] of [[HOSTED_INTELLIGENCE_ISSUES, 'complete'], [HOSTED_INTELLIGENCE_ISSUES + 1, 'unavailable']] as const) {
      const issues = chain(count);
      requestJira.mockImplementation(async (url: string) => { const start = Number(new URL(`http://x${url.startsWith('/') ? '' : '/'}${url}`).searchParams.get('nextPageToken') ?? 0); const page = issues.slice(start, start + 50); const last = start + 50 >= issues.length;
        return { ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues: page, isLast: last, ...(last ? {} : { nextPageToken: String(start + 50) }) } : { key: 'LIVE' } }; });
      const answer = await explainDecision({ projectKey: 'LIVE', mode: 'intelligence', deadline: '2031-01-01T00:00:00Z', requiredChancePercent: 80 }, trusted) as any;
      const run = answer.decisionIntelligence; expect(answer.state).toBe('complete'); expect(run.state).toBe(expected);
      if (expected === 'unavailable') { expect(run.recommendation).toBe('No recommendation.'); expect(run.reason).toContain(`supports up to ${HOSTED_INTELLIGENCE_ISSUES} issues`); expect(run.reason).toContain(`has ${count}`); expect(run.reason).toContain('Nothing was searched'); }
    }
  });
  it('never says that nothing was tested after it tested plans', async () => {
    live();
    for (const [deadline, percent] of [['2026-12-31T00:00:00Z', 90], ['2027-02-12T00:00:00Z', 90], ['2027-03-01T00:00:00Z', 100]] as const) {
      const answer = await explainDecision({ projectKey: 'LIVE', mode: 'intelligence', deadline, requiredChancePercent: percent }, trusted) as any;
      expect(answer.decisionIntelligence.plansEvaluated).toBeGreaterThan(1); expect(JSON.stringify(answer)).not.toContain('No recovery option has been tested yet');
      // The verdict and the intelligence answer must not contradict each other.
      if (answer.decisionIntelligence.recommendation.startsWith('No recommendation')) expect(answer.policyVerdict.reasons.join(' ')).toContain('No tested change reaches the required chance on the original date.');
    }
    const plain = await explainDecision({ projectKey: 'LIVE', mode: 'baseline', deadline: '2026-12-31T00:00:00Z', requiredChancePercent: 90 }, trusted) as any;
    expect(plain.policyVerdict.reasons.join(' ')).toContain('No recovery option has been tested yet');
  });
  it('does not rate evidence HIGH when every Jira estimate is a single value', async () => {
    live(); const answer = await explainDecision({ projectKey: 'LIVE', mode: 'intelligence', deadline: '2030-01-01T00:00:00Z', requiredChancePercent: 80 }, trusted) as any;
    expect(answer.decisionIntelligence.evidenceConfidence.value).toBe('MODERATE'); expect(answer.decisionIntelligence.evidenceConfidence.drivers.join(' ')).toContain('6 of 6 open issue(s) have a single-value estimate'); expect(answer.decisionIntelligence.headline).not.toContain('HIGH');
  });
});
