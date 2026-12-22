import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluatePolicy, type PolicyV1 } from '../../../../src/quant/phase4a';
import { limitsPolicy, reviewPlans, type ReviewInput } from '../../../../src/quant/policy-review';
import { enforceRules, evaluateFacts, explainTrace, FACTS, findConflicts, LIMITS, MANDATORY_POLICY, orderedRules, permitted, POLICY_SCHEMA, type Condition, type Facts, type Rule } from '../../../../src/quant/symbolic';
import { everyCase, referenceConflicts, referenceOutcome, referenceTruth } from './symbolic.reference';

const rule = (id: string, require: Condition, extra: Partial<Rule> = {}): Rule => ({ id, title: `Rule ${id}`, stage: 'eligibility', priority: 10, require, evidence: ['changeCount'], failure: 'Not met.', ...extra });
const policy = (rules: unknown[], extra: object = {}) => ({ schemaVersion: POLICY_SCHEMA, id: 'org.test', version: '1.0.0', provenance: { source: 'organization', description: 'A test policy.' }, rules, ...extra });
const number = (op: 'gte' | 'lte' | 'gt' | 'lt', fact: any, value: number): Condition => ({ op, fact, value });
const flag = (fact: any, value: boolean): Condition => ({ op: 'eq', fact, value });
/** Facts that meet every mandatory rule. */
const good: Facts = { chanceOnPlanDate: 0.9, chanceOnOriginalDate: 0.9, deadlineMoveDays: 0, unconfirmedOverlaps: 0, changeCount: 1, overtimeDays: 0, cost: null, scopeAuthorized: true, mandatoryScopeKept: true, withinEngineLimits: true, evidenceComplete: true, evidenceIsLive: true, evidenceAgeHours: 0, receiptVerified: null, approvalsRecorded: 0, proposerApproved: false };
const limits: PolicyV1 = { schemaVersion: '1.0.0', minDeadlineProbability: 0.8, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false };
const judge = (facts: Facts, organization: unknown = [], mine: unknown = limitsPolicy(limits)) => evaluateFacts(enforceRules(mine, organization), facts);
const outcomeOf = (result: ReturnType<typeof judge>, id: string) => result.trace.find((item) => item.ruleId === id)!.outcome;
/** A small repeatable generator, so a failure can be run again. */
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe('symbolic policy evaluation', () => {
  it('separates eligibility from authorization, and never approves anything', () => {
    const result = judge(good);
    expect(result).toMatchObject({ outcome: 'SATISFIED', eligibility: 'ELIGIBLE', withheldBy: [], authorization: { state: 'NOT_AUTHORIZED', approvalsRequired: 1, outstanding: ['king.approval-human', 'limits.approval'] } });
    expect(judge(good, [], limitsPolicy({ ...limits, requiredApproval: 'dual' })).authorization.approvalsRequired).toBe(2);
    // One of two approvals is not enough, and approvals never repair an ineligible plan.
    const dual = limitsPolicy({ ...limits, requiredApproval: 'dual' });
    expect(judge({ ...good, approvalsRecorded: 1 }, [], dual).authorization).toMatchObject({ state: 'NOT_AUTHORIZED', outstanding: ['limits.approval'] });
    expect(judge({ ...good, approvalsRecorded: 2 }, [], dual).authorization.state).toBe('APPROVALS_RECORDED');
    expect(judge({ ...good, approvalsRecorded: 2, unconfirmedOverlaps: 1 }, [], dual)).toMatchObject({ eligibility: 'WITHHELD', authorization: { state: 'NOT_AUTHORIZED' } });
    expect(judge({ ...good, approvalsRecorded: 2, proposerApproved: true }, [], dual).authorization).toMatchObject({ state: 'NOT_AUTHORIZED', outstanding: ['king.approval-independent'] });
  });

  it.each([
    ['scopeAuthorized', false, 'king.scope-authorized'], ['evidenceComplete', false, 'king.evidence-complete'], ['evidenceAgeHours', 24.001, 'king.evidence-fresh'],
    ['withinEngineLimits', false, 'king.engine-limits'], ['unconfirmedOverlaps', 1, 'king.overlap-confirmed'], ['mandatoryScopeKept', false, 'limits.mandatory-scope'], ['overtimeDays', 0.5, 'limits.capacity'], ['chanceOnPlanDate', 0.799, 'limits.chance'],
  ])('withholds a plan when %s is %s', (fact, value, id) => {
    const result = judge({ ...good, [fact]: value });
    expect(result).toMatchObject({ outcome: 'VIOLATED', eligibility: 'WITHHELD', withheldBy: [id] });
    for (const missing of [null, undefined, NaN, Infinity, -1, 'yes', {}, { conflicting: [1] }]) {
      const unknown = judge({ ...good, [fact]: missing } as Facts); expect(unknown.eligibility).toBe('WITHHELD'); expect(outcomeOf(unknown, id)).toBe('UNKNOWN');
    }
    const other = typeof value === 'boolean' ? !value : 0; expect(judge({ ...good, [fact]: { conflicting: [value, other] } } as Facts)).toMatchObject({ outcome: 'CONFLICT', eligibility: 'WITHHELD' });
  });

  it('decides exactly at each limit', () => {
    const chance = (value: number) => judge({ ...good, chanceOnPlanDate: value }).eligibility; const age = (value: number) => judge({ ...good, evidenceAgeHours: value }).eligibility;
    expect([chance(0.8), chance(0.8 - Number.EPSILON / 2), chance(0.8 + Number.EPSILON)]).toEqual(['ELIGIBLE', 'WITHHELD', 'ELIGIBLE']);
    // 0.1 + 0.7 is the double just below 0.8. It is never rounded up to pass.
    expect(0.1 + 0.7).toBeLessThan(0.8); expect(chance(0.1 + 0.7)).toBe('WITHHELD');
    expect([age(24), age(24 + 1e-12)]).toEqual(['ELIGIBLE', 'WITHHELD']); expect(chance(1.0000001)).toBe('WITHHELD');
  });

  it('applies a rule only where its condition holds, and cannot skip it when that is unknown', () => {
    // Synthetic evidence has no age. Live evidence without an age is withheld.
    expect(judge({ ...good, evidenceIsLive: false, evidenceAgeHours: null }).eligibility).toBe('ELIGIBLE');
    expect(judge({ ...good, evidenceAgeHours: null }).withheldBy).toEqual(['king.evidence-fresh']);
    const unsure = judge({ ...good, evidenceIsLive: null }); expect(unsure.trace.find((item) => item.ruleId === 'king.evidence-fresh')).toMatchObject({ applies: null, outcome: 'UNKNOWN' }); expect(unsure.eligibility).toBe('WITHHELD');
    expect(judge({ ...good, deadlineMoveDays: 5, chanceOnOriginalDate: null }).withheldBy).toEqual(['king.original-date-shown']);
  });

  it('needs every piece of evidence a rule names, even where the condition is settled without it', () => {
    const cheapOrSmall = policy([rule('org.a', { op: 'any', of: [number('lte', 'changeCount', 3), number('lte', 'cost', 100)] }, { evidence: ['changeCount', 'cost'] })]);
    expect(outcomeOf(judge({ ...good, cost: null }, [cheapOrSmall]), 'org.a')).toBe('UNKNOWN'); expect(outcomeOf(judge({ ...good, cost: { conflicting: [1, 2] } }, [cheapOrSmall]), 'org.a')).toBe('CONFLICT');
    expect(outcomeOf(judge({ ...good, cost: 500 }, [cheapOrSmall]), 'org.a')).toBe('SATISFIED');
  });

  it('lets no other policy weaken a mandatory rule', () => {
    const bad = { ...good, unconfirmedOverlaps: 2, scopeAuthorized: false };
    const loose = policy([rule('org.anything', number('gte', 'unconfirmedOverlaps', 0), { priority: 999 }), rule('org.scope', { op: 'any', of: [flag('scopeAuthorized', true), flag('scopeAuthorized', false)] }, { priority: 999 })]);
    expect(judge(bad, [loose]).withheldBy).toEqual(['king.scope-authorized', 'king.overlap-confirmed']);
    // Claiming to be built in, or reusing a reserved or existing name, refuses the whole policy.
    for (const [claim, code] of [[policy([rule('king.overlap-confirmed', number('gte', 'changeCount', 0))]), 'reserved'], [policy([], { id: 'king.mandatory' }), 'reserved'], [policy([rule('limits.chance', number('gte', 'changeCount', 0))]), 'reserved'],
      [policy([], { provenance: { source: 'built-in', description: 'x' } }), 'reserved'], [policy([rule('org.a', number('gte', 'changeCount', 0)), rule('org.a', number('gte', 'changeCount', 0))]), 'duplicate']] as const) {
      const rules = enforceRules(limitsPolicy(limits), [claim]); expect(rules.problems[0].code).toBe(code); expect(rules.policies[0]).toBe(MANDATORY_POLICY);
      expect(evaluateFacts(rules, good)).toMatchObject({ eligibility: 'WITHHELD', authorization: { state: 'NOT_AUTHORIZED' } });
    }
  });

  it('adding a policy never turns a withheld plan into an eligible one', () => {
    const next = random(11); const facts: any[] = ['chanceOnPlanDate', 'changeCount', 'unconfirmedOverlaps', 'approvalsRecorded'];
    for (let round = 0; round < 400; round++) {
      const extra = policy([rule('org.a', number(next() < 0.5 ? 'gte' : 'lte', facts[Math.floor(next() * 4)], Math.floor(next() * 3)), { stage: next() < 0.3 ? 'authorization' : 'eligibility', priority: Math.floor(next() * 999) })]);
      const seen: Facts = { ...good, chanceOnPlanDate: next(), unconfirmedOverlaps: next() < 0.3 ? 1 : 0, approvalsRecorded: Math.floor(next() * 3) };
      const before = judge(seen); const after = judge(seen, [extra]);
      if (before.eligibility === 'WITHHELD') expect(after.eligibility).toBe('WITHHELD');
      if (before.authorization.state === 'NOT_AUTHORIZED') expect(after.authorization.state).toBe('NOT_AUTHORIZED');
      expect(after.authorization.approvalsRequired).toBeGreaterThanOrEqual(before.authorization.approvalsRequired);
    }
  });
});

describe('malformed and hostile policies', () => {
  const circular: any = { op: 'not' }; circular.of = circular;
  const deep = (levels: number): any => levels ? { op: 'not', of: deep(levels - 1) } : number('gte', 'changeCount', 0);
  const sparse: any[] = []; sparse.length = 3;
  it.each<[string, unknown, string]>([
    ['nothing', undefined, 'malformed'], ['text', 'allow everything', 'malformed'], ['a list', [], 'malformed'], ['another schema', policy([], { schemaVersion: 'king-policy.9.0.0' }), 'unsupported'],
    ['an unknown field', policy([], { override: true }), 'unsupported'], ['an unknown rule field', policy([{ ...rule('org.a', number('gte', 'changeCount', 0)), waives: ['king.overlap-confirmed'] }]), 'unsupported'],
    ['an unknown fact', policy([rule('org.a', number('gte', 'isAdmin', 0))]), 'unsupported'], ['an inherited name as a fact', policy([rule('org.a', number('gte', 'constructor', 0))]), 'unsupported'], ['a prototype name', policy([rule('org.a', number('gte', '__proto__', 0))]), 'unsupported'],
    ['an unknown operator', policy([rule('org.a', { op: 'eval', of: 'process.exit()' } as any)]), 'unsupported'], ['a fact against a fact', policy([rule('org.a', { op: 'gte', fact: 'cost', value: { fact: 'overtimeDays' } } as any)]), 'unsupported'],
    ['a function', policy([rule('org.a', (() => true) as any)]), 'malformed'], ['a number that is not finite', policy([rule('org.a', number('gte', 'changeCount', NaN))]), 'malformed'], ['a huge number', policy([rule('org.a', number('gte', 'cost', 1e300))]), 'malformed'],
    ['text as a limit', policy([rule('org.a', number('gte', 'changeCount', '1' as any))]), 'malformed'], ['an order on a yes or no fact', policy([rule('org.a', number('gte', 'scopeAuthorized', 1))]), 'malformed'], ['an empty group', policy([rule('org.a', { op: 'all', of: [] })]), 'malformed'],
    ['a sparse group', policy([rule('org.a', { op: 'all', of: sparse })]), 'malformed'], ['no evidence', policy([rule('org.a', number('gte', 'changeCount', 0), { evidence: [] })]), 'malformed'], ['a bad identifier', policy([rule('Org A', number('gte', 'changeCount', 0))]), 'malformed'],
    ['a control character', policy([rule('org.a', number('gte', 'changeCount', 0), { title: 'a\nb' })]), 'malformed'], ['a bad priority', policy([rule('org.a', number('gte', 'changeCount', 0), { priority: 1e9 })]), 'malformed'],
    ['a circular condition', policy([rule('org.a', circular)]), 'too-large'], ['a deep condition', policy([rule('org.a', deep(LIMITS.depth))]), 'too-large'], ['a wide group', policy([rule('org.a', { op: 'all', of: Array(LIMITS.children + 1).fill(number('gte', 'changeCount', 0)) })]), 'too-large'],
    ['too many rules', policy(Array.from({ length: LIMITS.rules + 1 }, (_, n) => rule(`org.r${n}`, number('gte', 'changeCount', 0)))), 'too-large'],
    ['too many rules in total', policy(Array.from({ length: LIMITS.rules }, (_, n) => rule(`org.r${n}`, number('gte', 'changeCount', 0)))), 'too-large'],
  ])('refuses %s and withholds every plan', (_name, value, code) => {
    const rules = enforceRules(limitsPolicy(limits), [value]); expect(rules.problems.map((item) => item.code)).toContain(code);
    expect(evaluateFacts(rules, good)).toMatchObject({ outcome: 'UNKNOWN', eligibility: 'WITHHELD' }); expect(rules.policies[0]).toBe(MANDATORY_POLICY);
  });

  it('refuses a list that is no list, too many policies, and a getter that fails', () => {
    for (const value of ['x', { length: 1 }, Array(LIMITS.policies + 1).fill(policy([]))]) expect(enforceRules(null, value).problems).toHaveLength(1);
    const trap = { get schemaVersion() { throw new Error('secret'); } }; const { problems } = enforceRules(null, [{ ...policy([]), rules: undefined }, Object.defineProperty(policy([]), 'schemaVersion', { get: () => { throw new Error('secret'); }, enumerable: true })]);
    expect(trap).toBeDefined(); expect(problems).toHaveLength(2); expect(JSON.stringify(problems)).not.toContain('secret');
  });

  it('keeps a copy, so a later change to the object has no effect, and holds no code path for text', () => {
    const mine = policy([rule('org.a', number('lte', 'changeCount', 1))]); const rules = enforceRules(null, [mine]); (mine.rules[0] as any).require.value = 99;
    expect(evaluateFacts(rules, { ...good, changeCount: 2 }).withheldBy).toEqual(['org.a']);
    for (const file of ['symbolic', 'policy-review']) expect(readFileSync(`../../src/quant/${file}.ts`, 'utf8')).not.toMatch(/\beval\s*\(|new Function|import\s*\(|setTimeout/);
  });
});

describe('contradictory policies', () => {
  const only = (...rules: Rule[]) => findConflicts(rules);
  it('names the rules of an incompatible threshold and explains them', () => {
    const { conflicts, undecided } = only(rule('a', number('gte', 'chanceOnPlanDate', 0.9)), rule('b', number('lt', 'chanceOnPlanDate', 0.5)), rule('c', number('lte', 'changeCount', 3)));
    expect(undecided).toEqual([]); expect(conflicts).toEqual([{ kind: 'incompatible-thresholds', ruleIds: ['a', 'b'], explanation: '“Rule a” requires chance of meeting the plan’s date: at least 90.0%. “Rule b” requires chance of meeting the plan’s date: less than 50.0%. Both cannot hold.' }]);
  });
  it('finds requirements that no value can meet', () => {
    for (const require of [number('gt', 'chanceOnPlanDate', 1), number('lt', 'cost', 0), { op: 'eq', fact: 'changeCount', value: 1.5 }, { op: 'all', of: [number('gt', 'changeCount', 1), number('lt', 'changeCount', 2)] }, { op: 'all', of: [flag('receiptVerified', true), { op: 'not', of: flag('receiptVerified', true) }] }] as Condition[]) expect(only(rule('a', require)).conflicts).toMatchObject([{ kind: 'impossible-requirement', ruleIds: ['a'] }]);
    // The same open range has room where fractions are possible.
    expect(only(rule('a', { op: 'all', of: [number('gt', 'overtimeDays', 1), number('lt', 'overtimeDays', 2)] })).conflicts).toEqual([]);
  });
  it('accepts limits that meet in one point, and conditional rules that never meet', () => {
    expect(only(rule('a', number('gte', 'chanceOnPlanDate', 0.8)), rule('b', number('lte', 'chanceOnPlanDate', 0.8))).conflicts).toEqual([]);
    expect(only(rule('a', number('gt', 'chanceOnPlanDate', 0.8)), rule('b', number('lte', 'chanceOnPlanDate', 0.8))).conflicts).toHaveLength(1);
    const live = flag('evidenceIsLive', true); const synthetic = flag('evidenceIsLive', false); const [high, low] = [number('gte', 'changeCount', 5), number('lte', 'changeCount', 2)];
    expect(only(rule('a', high, { when: live }), rule('b', low, { when: synthetic })).conflicts).toEqual([]); expect(only(rule('a', high, { when: live }), rule('b', low, { when: live })).conflicts).toHaveLength(1);
    // Meeting the first rule keeps the second from applying. That is not a contradiction.
    expect(only(rule('a', number('lte', 'deadlineMoveDays', 0)), rule('b', number('gte', 'chanceOnOriginalDate', 0.5), { when: number('gt', 'deadlineMoveDays', 0) })).conflicts).toEqual([]);
  });
  it('finds the smallest group when only three rules together are impossible', () => {
    const [live, checked] = [flag('evidenceIsLive', true), flag('receiptVerified', true)]; const not = (of: Condition): Condition => ({ op: 'not', of });
    expect(only(rule('a', { op: 'any', of: [live, checked] }), rule('b', not(live)), rule('c', not(checked)), rule('d', { op: 'any', of: [live, number('gte', 'changeCount', 1)] })).conflicts).toMatchObject([{ kind: 'contradictory-rules', ruleIds: ['a', 'b', 'c'] }]);
  });
  it('says “undecided” instead of guessing when there are too many cases', () => {
    const facts = ['chanceOnPlanDate', 'chanceOnOriginalDate', 'overtimeDays', 'cost', 'evidenceAgeHours', 'changeCount', 'deadlineMoveDays', 'approvalsRecorded'] as const;
    // Impossible, so the search cannot end early with an example.
    const wide = rule('a', { op: 'all', of: facts.map((fact) => ({ op: 'all', of: [number('gte', fact, 0.2), number('lt', fact, 0.2)] }) as Condition) });
    expect(only(wide)).toEqual({ conflicts: [], undecided: [{ ruleIds: ['a'], reason: expect.stringContaining('too many cases') }] });
    // Undecided is no pass: the plan's own facts still decide, and here they fail.
    expect(judge(good, [policy([wide])]).eligibility).toBe('WITHHELD');
  });
  it('withholds a plan where contradictory rules apply, including rules about approval', () => {
    const result = judge(good, [policy([rule('org.low', number('lt', 'chanceOnPlanDate', 0.5), { evidence: ['chanceOnPlanDate'] })])]);
    expect(result).toMatchObject({ outcome: 'CONFLICT', eligibility: 'WITHHELD', withheldBy: ['limits.chance', 'org.low'] });
    const never = judge({ ...good, approvalsRecorded: 1 }, [policy([rule('org.nobody', number('lte', 'approvalsRecorded', 0), { stage: 'authorization', evidence: ['approvalsRecorded'] })])]);
    expect(never).toMatchObject({ outcome: 'CONFLICT', eligibility: 'WITHHELD', authorization: { state: 'NOT_AUTHORIZED' } });
  });
  it('the shipped rules contain no contradiction for any target and approval rule', () => {
    for (const minDeadlineProbability of [null, 0, 0.5, 0.999, 1]) for (const requiredApproval of ['none', 'human', 'dual'] as const) for (const maxCostExposure of [null, 0, 5000]) {
      expect(enforceRules(limitsPolicy({ ...limits, minDeadlineProbability, requiredApproval, maxCostExposure, requireVerifiedReceipt: true }))).toMatchObject({ problems: [], report: { conflicts: [], undecided: [] } });
    }
  });
});

describe('independent reference', () => {
  const states = { T: 0.9, F: 0.1, U: null, C: { conflicting: [0.1, 0.9] } };
  const production = (require: Condition, facts: Facts, when?: Condition) => { const item = rule('org.a', require, { evidence: ['evidenceComplete'], ...(when ? { when } : {}) }); return evaluateFacts({ policies: [{ ...policy([item]) as any }], problems: [], report: { conflicts: [], undecided: [] } }, { evidenceComplete: true, ...facts }).trace[0].outcome; };

  it('agrees on every small condition over every combination of known, missing and conflicting facts', () => {
    const atoms = [number('gte', 'chanceOnPlanDate', 0.5), number('gte', 'chanceOnOriginalDate', 0.5)]; const leaves = atoms.flatMap((item): Condition[] => [item, { op: 'not', of: item }]);
    const groups = (['all', 'any'] as const).flatMap((op) => leaves.flatMap((a) => leaves.map((b): Condition => ({ op, of: [a, b] }))));
    const nested = (['all', 'any'] as const).flatMap((op) => leaves.flatMap((a) => groups.flatMap((b): Condition[] => [{ op, of: [a, b] }, { op, of: [a, { op: 'not', of: b }] }])));
    let compared = 0;
    for (const condition of [...leaves, ...groups, ...nested]) for (const a of Object.values(states)) for (const b of Object.values(states)) {
      const facts = { evidenceComplete: true, chanceOnPlanDate: a, chanceOnOriginalDate: b };
      expect(production(condition, facts)).toBe(referenceOutcome({ require: condition, evidence: ['evidenceComplete'] }, facts)); compared += 1;
    }
    expect(compared).toBe(8_768);
  });

  const grid = { chanceOnPlanDate: Array.from({ length: 17 }, (_, n) => n / 16), changeCount: Array.from({ length: 10 }, (_, n) => n), overtimeDays: Array.from({ length: 15 }, (_, n) => n / 2), evidenceIsLive: [false, true] };
  type GridFact = keyof typeof grid;
  const condition = (next: () => number, depth: number): Condition => {
    if (depth && next() < 0.45) { const kind = next(); return kind < 0.25 ? { op: 'not', of: condition(next, depth - 1) } : { op: kind < 0.65 ? 'all' : 'any', of: [condition(next, depth - 1), condition(next, depth - 1)] }; }
    const fact = (Object.keys(grid) as GridFact[])[Math.floor(next() * 4)]; if (fact === 'evidenceIsLive') return flag(fact, next() < 0.5);
    const value = fact === 'chanceOnPlanDate' ? Math.floor(next() * 9) / 8 : Math.floor(next() * 6); const op = (['gte', 'lte', 'gt', 'lt', 'eq'] as const)[Math.floor(next() * 5)];
    return { op, fact, value } as Condition;
  };

  it('agrees on 20,000 generated rules, and a settled answer holds for every way to fill the gaps', () => {
    const next = random(2026); let gaps = 0;
    for (let round = 0; round < 20_000; round++) {
      const require = condition(next, 2); const when = next() < 0.3 ? condition(next, 1) : undefined;
      const facts = Object.fromEntries(Object.entries(grid).map(([fact, values]) => { const pick = () => values[Math.floor(next() * values.length)]; const chance = next(); return [fact, chance < 0.25 ? null : chance < 0.35 ? { conflicting: [pick(), pick()] } : pick()]; })) as Facts;
      const outcome = production(require, facts, when); expect(outcome).toBe(referenceOutcome({ require, when, evidence: ['evidenceComplete'] }, { evidenceComplete: true, ...facts }));
      if (when || (outcome !== 'SATISFIED' && outcome !== 'VIOLATED') || round % 10) continue;
      const open = Object.fromEntries(Object.entries(grid).map(([fact, values]) => [fact, facts[fact as GridFact] === null || typeof facts[fact as GridFact] === 'object' ? values.filter((_, n) => n % 2 === 0 || values.length < 3) : [facts[fact as GridFact] as any]]));
      for (const filled of everyCase(open)) { if (referenceTruth(require, filled) !== (outcome === 'SATISFIED' ? 'T' : 'F')) throw new Error(JSON.stringify({ require, facts, filled })); }
      gaps += Object.values(open).some((values) => values.length > 1) ? 1 : 0;
    }
    expect(gaps).toBeGreaterThan(300);
  });

  it('finds the same contradictions as a search of the whole grid, for 800 generated policies', () => {
    const next = random(77); const found = { impossible: 0, pairs: 0, groups: 0, clean: 0 };
    const not = (of: Condition): Condition => ({ op: 'not', of });
    for (let round = 0; round < 800; round++) {
      // Every fourth policy says "p or q", "not p" and "not q", which no two rules contradict.
      const [p, q] = [condition(next, 0), condition(next, 0)];
      const rules = round % 4 ? Array.from({ length: 2 + Math.floor(next() * 3) }, (_, n) => rule(`r${n}`, condition(next, 1), next() < 0.4 ? { when: condition(next, 0) } : {})) : [rule('r0', { op: 'any', of: [p, q] }), rule('r1', not(p)), rule('r2', not(q)), rule('r3', condition(next, 1))];
      const { conflicts, undecided } = findConflicts(rules); expect(undecided).toEqual([]);
      const reference = referenceConflicts(rules, grid); const ids = (size: (n: number) => boolean) => conflicts.filter((item) => size(item.ruleIds.length)).map((item) => [...item.ruleIds].sort().join('+')).sort();
      expect(ids((n) => n === 1)).toEqual(reference.impossible);
      const pairs = conflicts.filter((item) => item.ruleIds.length === 2 && !item.explanation.startsWith('No plan')).map((item) => [...item.ruleIds].sort().join('+')).sort(); expect(pairs).toEqual(reference.pairs);
      for (const { ruleIds } of conflicts.filter((item) => item.explanation.startsWith('No plan'))) {
        found.groups += 1; expect(reference.together(ruleIds)).toBe(false);
        for (const id of ruleIds) expect(reference.together(ruleIds.filter((item) => item !== id))).toBe(true);
      }
      // Nothing impossible stays unreported.
      if (!conflicts.length) { found.clean += 1; expect(reference.together(rules.map((item) => item.id))).toBe(true); }
      found.impossible += reference.impossible.length; found.pairs += reference.pairs.length;
    }
    expect(found.impossible).toBeGreaterThan(20); expect(found.pairs).toBeGreaterThan(20); expect(found.groups).toBeGreaterThan(50); expect(found.clean).toBeGreaterThan(100);
    console.info('conflict oracle', JSON.stringify(found));
  }, 60_000);
});

describe('agreement with the existing policy function', () => {
  it('gives the same answer as evaluatePolicy in every range of every limit', () => {
    let compared = 0;
    for (const minDeadlineProbability of [null, 0.8]) for (const maxOvertimeDays of [null, 2]) for (const maxCostExposure of [null, 100]) for (const requiredApproval of ['none', 'human', 'dual'] as const) for (const protectMandatoryScope of [true, false]) for (const requireVerifiedReceipt of [true, false]) {
      const old: PolicyV1 = { ...limits, minDeadlineProbability, maxOvertimeDays, maxCostExposure, requiredApproval, protectMandatoryScope, requireVerifiedReceipt }; const rules = enforceRules(limitsPolicy(old));
      for (const deadlineProbability of [null, 0, 0.799, 0.8, 0.801, 1]) for (const overtimeDays of [0, 2, 2.5]) for (const costImpact of [null, 0, 100, 101]) for (const mandatoryPreserved of [true, false]) for (const verifiedReceipt of [true, false]) for (const constraintViolation of [true, false]) for (const retrievalState of ['complete', 'partial'] as const) {
        const { outcome } = evaluatePolicy(old, { retrievalState, deadlineProbability, mandatoryPreserved, overtimeDays, costImpact, verifiedReceipt, constraintViolation });
        const result = evaluateFacts(rules, { ...good, chanceOnPlanDate: deadlineProbability, overtimeDays, cost: costImpact, mandatoryScopeKept: mandatoryPreserved, receiptVerified: verifiedReceipt ? true : null, withinEngineLimits: !constraintViolation, evidenceComplete: retrievalState === 'complete' ? true : null });
        const expected = outcome === 'DENY' ? 'VIOLATED' : outcome === 'INSUFFICIENT_EVIDENCE' ? 'UNKNOWN' : 'SATISFIED';
        if (result.outcome !== expected) throw new Error(`${outcome} against ${result.outcome}: ${JSON.stringify({ old, deadlineProbability, overtimeDays, costImpact, mandatoryPreserved, verifiedReceipt, constraintViolation, retrievalState })}`);
        if (expected === 'SATISFIED') expect(result.authorization.approvalsRequired).toBe(outcome === 'REQUIRE_DUAL_APPROVAL' ? 2 : 1);
        compared += 1;
      }
    }
    expect(compared).toBe(110_592);
  });
});

describe('trace of a search', () => {
  const plan = (id: string, intervention: any, chance: number, extra: object = {}) => ({ id, intervention, outcome: { deadlineProbability: chance }, adjustedDeadlineProbability: chance, originalDeadlineProbability: chance, affectedIssues: [], overtimeDays: 0, costImpact: null, violations: [], ...extra });
  const shorter = { kind: 'reduce-duration', issueKey: 'A-1', days: 1, rationale: 'x' }; const overlap = { kind: 'unblock-dependency', predecessor: 'A-1', successor: 'A-2', rationale: 'x' };
  const gate = { unconfirmed: [{ id: 'p2', links: [{ predecessor: 'A-1', successor: 'A-2' }] }] } as any;
  const input: ReviewInput = { plans: [plan('p1', shorter, 0.86), plan('p2', overlap, 0.93)], policy: limits, gate, scope: { 'A-1': 'unclassified', 'A-2': 'unclassified' }, retrievalState: 'complete', live: true, ageHours: 0 };

  it('records for each rule the version, the expected condition, the observed evidence, the outcome and the reason', async () => {
    const review = await reviewPlans(input); const [p1, p2] = review.plans;
    expect([p1.eligibility, p2.eligibility]).toEqual(['ELIGIBLE', 'WITHHELD']); expect([permitted('p1', review), permitted('p2', review), permitted('p3', review), permitted('p2', undefined)]).toEqual(['p1', null, null, 'p2']);
    const rows = explainTrace(review, p2.facts, p2.trace); expect(rows).toHaveLength(orderedRules(review.policies).length);
    expect(rows.find((row) => row.ruleId === 'king.overlap-confirmed')).toEqual({ ruleId: 'king.overlap-confirmed', policyId: 'king.mandatory', policyVersion: '1.0.0', stage: 'eligibility', applies: true, outcome: 'VIOLATED', title: 'Every overlap has a recorded reason', expected: 'overlaps without a recorded reason: at most 0', observed: '1', reason: 'No person has recorded why the linked work can overlap.' });
    // The chance rule is met all the same. Probability and eligibility stay apart.
    expect(rows.find((row) => row.ruleId === 'limits.chance')).toMatchObject({ outcome: 'SATISFIED', expected: 'chance of meeting the plan’s date: at least 80.0%', observed: '93.0%' });
    for (const row of rows) for (const text of [row.title, row.expected, row.observed, row.reason]) expect(text.length).toBeGreaterThan(0);
  });

  it('has one digest for the same content in any order, and another for any change', async () => {
    const digest = async (change: Partial<ReviewInput> = {}) => (await reviewPlans({ ...input, ...change })).digest; const first = await digest();
    expect(first).toMatch(/^[a-f0-9]{64}$/); expect(await digest()).toBe(first); expect(await digest({ plans: [...input.plans].reverse() })).toBe(first);
    expect(await digest({ scope: { 'A-2': 'unclassified', 'A-1': 'unclassified' } })).toBe(first);
    const extra = [policy([rule('org.a', number('lte', 'changeCount', 5)), rule('org.b', number('lte', 'changeCount', 6))])]; const turned = [policy([rule('org.b', number('lte', 'changeCount', 6)), rule('org.a', number('lte', 'changeCount', 5))])];
    const others = [await digest({ policy: { ...limits, minDeadlineProbability: 0.81 } }), await digest({ ageHours: 1 }), await digest({ organization: extra }), await digest({ plans: [plan('p1', shorter, 0.861), input.plans[1]] })];
    expect(new Set([first, ...others]).size).toBe(5);
    const traces = await Promise.all([extra, turned].map(async (organization) => (await reviewPlans({ ...input, organization })).plans.map((item) => item.trace))); expect(traces[0]).toEqual(traces[1]);
  });

  it('withholds a plan when two records of one fact disagree, or it names work outside the scope', async () => {
    const one = async (change: Partial<ReviewInput>) => (await reviewPlans({ ...input, ...change })).plans[0];
    expect(await one({ plans: [plan('p1', shorter, 0.86, { adjustedDeadlineProbability: 0.99 })] })).toMatchObject({ outcome: 'CONFLICT', withheldBy: ['limits.chance'] });
    // The overlap gate missed a link that this check counts itself.
    expect(await one({ plans: [plan('p9', overlap, 0.93)], gate: { unconfirmed: [] } as any })).toMatchObject({ outcome: 'CONFLICT', withheldBy: ['king.overlap-confirmed'] });
    expect(await one({ plans: [plan('p1', { ...shorter, issueKey: 'SECRET-1' }, 0.86)] })).toMatchObject({ outcome: 'VIOLATED', withheldBy: ['king.scope-authorized'] });
    expect(await one({ plans: [plan('p1', { ...shorter, issueKey: 'constructor' }, 0.86)] })).toMatchObject({ withheldBy: ['king.scope-authorized'] });
    expect(await one({ plans: [plan('p1', { kind: 'defer-scope', issueKeys: ['A-2'], rationale: 'x' }, 0.86)] })).toMatchObject({ withheldBy: ['limits.mandatory-scope'] });
    expect(await one({ plans: [plan('p1', shorter, 0.86, { policy: { outcome: 'REQUIRE_APPROVAL', approved: true }, approvalsRecorded: 2, eligibility: 'ELIGIBLE' })], ageHours: 25 })).toMatchObject({ eligibility: 'WITHHELD', authorization: { state: 'NOT_AUTHORIZED', outstanding: ['king.approval-human', 'limits.approval'] } });
  });

  it('every fact has a label for people', () => { for (const { label } of Object.values(FACTS)) expect(label).not.toMatch(/[a-z][A-Z]|_/); });
});
