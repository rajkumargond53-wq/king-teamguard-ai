import { describe, expect, it, vi } from 'vitest';
vi.mock('@forge/api', () => ({ default: {}, route: () => '' }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { handler } from '../../../../src/jira-admin-page';
import { packReview, unpackReview } from '../../../../src/quant/policy-pack';
import { compileKdpl } from '../../../../src/quant/kdpl';
import { canonicalJson, sha256 } from '../../../../src/quant/engine';
import { enforceRules, evaluateFacts, FACTS, permitted, withheldReasons, type Facts } from '../../../../src/quant/symbolic';

const scenario = async () => (await (handler as any)({ call: { functionKey: 'runScenarioAnalysis', payload: { seed: 314159, deadline: '2026-04-10T23:59:59.000Z', recovery: { targetProbability: 0.8, shortenDays: 2, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human', combineChanges: true } } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } })).data;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

describe('packed policy review', () => {
  it('gives back the full trace, and the digests still match it', async () => {
    const packed = clone((await scenario()).recovery.policy); const review = unpackReview(packed)!;
    expect(packed.plans).toEqual([]); expect(review.plans.length).toBe(packed.ids.length); expect(review.plans.length).toBeGreaterThan(30);
    // Recalculated from the facts, not read from the packed letters.
    const rules = { policies: review.policies, problems: review.problems, report: review.report };
    const inForce = await sha256(canonicalJson({ algorithmVersion: review.algorithmVersion, ...rules }));
    for (const plan of review.plans) { const { id, facts, digest, ...evaluation } = plan; expect(evaluation).toEqual(evaluateFacts(rules, facts)); expect(Object.keys(facts).sort()).toEqual(Object.keys(FACTS).sort()); expect(digest).toBe(await sha256(canonicalJson({ rules: inForce, id, facts, ...evaluation }))); }
    expect(packReview(review)).toEqual(packed); expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(review).length / 4);
  });

  it('keeps every possible rule result, also where a rule may not apply', () => {
    const { policy } = compileKdpl(`kdpl 1.0 policy t version 1.0.0 "T" { rule a "A" { when cost.total > 1 require changes.count >= 3 otherwise "x" } rule b "B" { require changes.count <= 2 otherwise "x" } rule c "C" { when receipt.verified is yes require chance.plan >= 1% otherwise "x" } }`);
    const rules = enforceRules(null, [policy!]); const base = Object.fromEntries(Object.keys(FACTS).map((key) => [key, null])) as Facts;
    const all = [base, { ...base, cost: 5, changeCount: 1 }, { ...base, cost: 0, changeCount: 1 }, { ...base, cost: 0, changeCount: 4, receiptVerified: { conflicting: [true, false] } }, { ...base, receiptVerified: false }] as Facts[];
    const review: any = { algorithmVersion: 'x', ...rules, digest: 'a'.repeat(64), plans: all.map((facts, index) => ({ id: String(index), facts, ...evaluateFacts(rules, facts), digest: 'b'.repeat(64) })) };
    expect(unpackReview(clone(packReview(review)))).toEqual(clone(review)); expect(new Set(packReview(review).traces.join(''))).toEqual(new Set('SVUC-uc'));
  });

  it('still reads the long form and a result without a review', async () => {
    const full = unpackReview((await scenario()).recovery.policy)!; expect(unpackReview(full)).toBe(full); expect(unpackReview(undefined)).toBeUndefined(); expect(unpackReview(null)).toBeUndefined();
  });

  it('withholds every plan when it cannot be read', async () => {
    const good = clone((await scenario()).recovery.policy);
    const broken: unknown[] = ['x', 7, {}, [], { ...good, format: 'king-review.2' }, { ...good, ids: good.ids.slice(1) }, { ...good, ids: good.ids.map(() => 'same') }, { ...good, traces: good.traces.map((item: string) => item.slice(1)) }, { ...good, traces: good.traces.map((item: string) => `X${item.slice(1)}`) },
      { ...good, traces: good.traces.slice(1) }, { ...good, digests: [] }, { ...good, digest: 'no' }, { ...good, problems: undefined }, { ...good, report: null }, { ...good, policies: null }, { ...good, policies: good.policies.slice(1) }, { ...good, facts: null }, { ...good, facts: { same: {}, each: { cost: [1] } } }];
    for (const value of broken) { const review = unpackReview(value)!; expect(review, JSON.stringify(value)?.slice(0, 80)).toBeDefined(); expect(review.problems.length).toBeGreaterThan(0); for (const id of good.ids) expect(permitted(id, review)).toBeNull(); expect(withheldReasons(review, good.ids[1]).length).toBeGreaterThan(0); }
    // A page from before this form finds no checked plan in it, so it withholds too.
    expect(permitted(good.ids[0], good)).toBeNull();
  });
});
