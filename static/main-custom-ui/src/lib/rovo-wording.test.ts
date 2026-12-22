import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { handler } from '../../../../src/jira-admin-page';
import { explainDecision as answerRovo } from '../../../../src/rovo-answer';
import { chancesAsText, countCoverage, countOverlaps, deadlineChances, explainDecision } from '../../../../src/rovo-read';

const trusted = { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } };
const issue = (n: number, blocks: number[]) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: (3 + n) * 28_800, issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}`, fields: {} } })) } });
const ask = (extra: object = {}) => explainDecision({ projectKey: 'LIVE', seed: 7, mode: 'recovery', ...extra }, trusted) as Promise<any>;
const deadline = '2030-01-01T00:00:00.000Z';

beforeEach(() => {
  const issues = [1, 2, 3, 4, 5, 6].map((n) => issue(n, n < 6 ? [n + 1] : []));
  requestJira.mockReset();
  requestJira.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues, isLast: true } : { key: 'LIVE' } }));
});

describe('Rovo overlap counts', () => {
  const plans = Array.from({ length: 13 }, (_, n) => ({ id: `p${n}` })); const listed = plans.slice(0, 9);
  const restricted = [0, 1, 2, 3, 4, 5, 6, 9, 10, 11].map((n) => ({ id: `p${n}` }));
  const coverage = { singleChanges: countCoverage(plans, listed, 13, 0), combinations: countCoverage([], [], 0, 0) };

  it('keeps 10 of 13 tested plans apart from 7 of 9 listed plans', () => {
    expect(countOverlaps(plans, listed, restricted, coverage)).toEqual({
      state: 'counted', allTestedPlans: { total: 13, withUnconfirmedOverlap: 10 }, plansInThisResult: { total: 9, withUnconfirmedOverlap: 7 },
      statement: 'Plans that rely on an unconfirmed overlap: 10 of 13 among all tested plans, and 7 of 9 among the plans in this result. None of them can be recommended until a person records why the work can overlap.',
    });
    expect(countOverlaps(plans, listed, [], coverage).statement).toBe('No tested plan relies on an unconfirmed overlap.');
  });

  it('gives no count when the overlap list is missing or does not match the tested plans', () => {
    const unsure = { ...coverage, combinations: countCoverage([], [], 1, 0) };
    for (const result of [countOverlaps(plans, listed, undefined, coverage), countOverlaps(plans, listed, [{ id: 'unknown' }], coverage), countOverlaps(plans, listed, [{ id: 'p1' }, { id: 'p1' }], coverage), countOverlaps(plans, listed, restricted, unsure)]) {
      expect(result).toMatchObject({ state: 'unconfirmed', allTestedPlans: null, plansInThisResult: null }); expect(result.statement).not.toMatch(/\d/);
    }
  });

  it('agrees with the overlap gate and with the listed entries', async () => {
    const { recovery } = await ask({ deadline });
    const app = await (handler as any)({ call: { functionKey: 'runDecisionAnalysis', payload: { projectKeys: ['LIVE'], seed: 7, deadline, recovery: { targetProbability: null, shortenDays: 1, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human', combineChanges: true } } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } });
    const { allTestedPlans: all, plansInThisResult: inResult } = recovery.unconfirmedOverlaps; const entries = [...recovery.testedChanges, ...recovery.testedCombinations];
    expect(all).toEqual({ total: recovery.coverage.singleChanges.tested + recovery.coverage.combinations.tested, withUnconfirmedOverlap: app.data.recovery.gate.unconfirmed.length });
    expect(inResult).toEqual({ total: entries.length, withUnconfirmedOverlap: entries.filter((entry) => entry.overlapNotConfirmed.length).length });
    // The fixture must leave restricted plans out of the list, or this proves nothing.
    expect(all.withUnconfirmedOverlap).toBeGreaterThan(inResult.withUnconfirmedOverlap); expect(inResult.withUnconfirmedOverlap).toBeGreaterThan(0);
  });
});

describe('Rovo chances', () => {
  it('writes a share as a percentage, so 1 is never read as 1%', () => {
    expect(chancesAsText({ chance: 1, deadlineSuccessProbability: 0.401, requiredProbability: 0.999, noGoBelow: 0.5, list: [{ deadlineProbability: 0 }, { deadlineProbability: 0.01 }, { deadlineProbability: null }] }))
      .toEqual({ chance: '100.0%', deadlineSuccessProbability: '40.1%', requiredProbability: '99.9%', noGoBelow: '50.0%', list: [{ deadlineProbability: '0.0%' }, { deadlineProbability: '1.0%' }, { deadlineProbability: null }] });
    expect(chancesAsText({ p50Days: 1, deadlineProbabilityPoints: 100, seed: 7, cost: null, on: true })).toEqual({ p50Days: 1, deadlineProbabilityPoints: 100, seed: 7, cost: null, on: true });
  });

  it('leaves no bare share in any answer', async () => {
    const bare: string[] = []; const texts: string[] = [];
    const walk = (value: any, path: string) => { if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { if (/chance$|probability$|noGoBelow/i.test(key)) { if (typeof item === 'number') bare.push(`${path}.${key}`); else if (typeof item === 'string') texts.push(item); } walk(item, `${path}.${key}`); } };
    for (const mode of ['baseline', 'sensitivity', 'recovery']) walk(await ask({ mode, deadline, requiredChancePercent: 80 }), mode);
    expect(bare).toEqual([]); expect(texts.length).toBeGreaterThan(20);
    for (const text of texts) expect(text).toMatch(/^\d+(?:\.\d+)?%$/);
  });
});

describe('Rovo wording', () => {
  // camelCase, snake_case, CONSTANT_CASE, dotted paths and ids such as proposal-01.
  const INTERNAL = /\b[a-z]+[A-Z]\w*|\b\w+_\w+|\b[a-z]+\.[a-z]+\b|\b(?:proposal|combo)-\w+|recommended-for|not-recommended|blocked-overlap/;

  it('uses business words in every text that a user may read', async () => {
    for (const extra of [{}, { deadline }, { deadline, requiredChancePercent: 80 }]) {
      const { recovery, policyVerdict, remainingForecast } = await ask(extra);
      const entries = [...recovery.testedChanges, ...recovery.testedCombinations]; expect(entries.length).toBeGreaterThan(5);
      const texts = [recovery.coverage.statement, recovery.unconfirmedOverlaps.statement, recovery.searchMeaning, recovery.limits, recovery.cost, recovery.currentPlan.meaning, recovery.decision.title, recovery.decision.reason, recovery.decision.note,
        policyVerdict.meaning, policyVerdict.reason, remainingForecast.meaning, recovery.heldBackPlan?.reason,
        ...entries.flatMap((entry) => [entry.entry, entry.summary, entry.recommendation, entry.approval, entry.warning, ...entry.chancesOfMeetingDeadline.map((item: any) => item.label)])].filter((text) => text != null);
      for (const text of texts) expect(text).not.toMatch(INTERNAL);
      for (const entry of entries) { expect(entry).not.toHaveProperty('deadlineChance'); expect(entry).not.toHaveProperty('policyOutcome'); }
    }
  });

  it('never gives the agent a plan id, anywhere in the result', async () => {
    for (const extra of [{}, { deadline }, { deadline, requiredChancePercent: 80 }, { deadline: '2020-01-01T00:00:00.000Z', requiredChancePercent: 95 }]) {
      const answer = await ask(extra); expect(JSON.stringify(answer)).not.toMatch(/\b(?:proposal|combo)-\d+/);
      const entries = [...answer.recovery.testedChanges, ...answer.recovery.testedCombinations]; const { recommendedPlan } = answer.recovery.decision;
      // Without ids, the words alone must still single out one plan.
      expect(new Set(entries.map((entry) => entry.summary)).size).toBe(entries.length);
      expect(entries.filter((entry) => entry.recommendation === 'Recommended for human review').map((entry) => entry.summary)).toEqual(recommendedPlan ? [recommendedPlan] : []);
    }
  });

  it('shows the proposed date only when a change moves it', () => {
    expect(deadlineChances(0.4, 0.5, 0.5, 0)).toEqual([{ label: 'Current plan, without this change', chance: 0.4 }, { label: 'With this change, original deadline', chance: 0.5 }]);
    expect(deadlineChances(0.4, 0.5, 0.9, 3)[2]).toEqual({ label: 'With this change, deadline moved by 3 business days', chance: 0.9 });
  });

  it('tells the agent to use the fields that exist, and to hide internal names', async () => {
    const manifest = readFileSync('../../manifest.yml', 'utf8');
    for (const name of ['currentPlanWithoutThisChange', 'withThisChangeOn', 'entriesWithUnconfirmedOverlap', 'recommended-for-human-review']) expect(manifest).not.toContain(name);
    expect(manifest).toContain('Never show code-like names');
    // Since KDPL the agent receives labels instead of field names, so the prompt names those.
    const { Recovery: recovery } = await answerRovo({ projectKey: 'LIVE', seed: 7, mode: 'recovery', deadline }, trusted) as any;
    for (const name of ['Plans tested', 'Unconfirmed overlaps', 'What the search covers', 'Policy result', 'Single changes', 'Combinations', 'Recommendation']) {
      expect(manifest).toContain(`"${name}"`); expect(recovery[name]).toBeTruthy();
    }
  });
});
