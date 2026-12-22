import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { compileKdpl, digestOf, KDPL_LIMITS, tokenize, unitOf, VOCABULARY } from '../../../../src/quant/kdpl';
import { enforceRules, evaluateFacts, FACTS, LIMITS, MANDATORY_POLICY, orderedRules, type Condition, type Facts } from '../../../../src/quant/symbolic';
import { FACT_NAMES, referenceRun } from './kdpl.reference';

const wrap = (rules: string, head = 'policy team.draft version 1.0.0 "Draft"') => `kdpl 1.0\n${head} {\n${rules}\n}`;
const rule = (body: string, id = 'r1', kind = 'rule') => `${kind} ${id} "Rule" { ${body} otherwise "Not met." }`;
const of = (body: string) => compileKdpl(wrap(rule(body)));
const codes = (source: unknown) => compileKdpl(source).diagnostics.map((item) => item.code);
const good = (source: string) => { const result = compileKdpl(source); if (!result.ok) throw new Error(JSON.stringify(result.diagnostics)); return result; };
const facts: Facts = { chanceOnPlanDate: 0.9, chanceOnOriginalDate: 0.9, deadlineMoveDays: 0, unconfirmedOverlaps: 0, changeCount: 1, overtimeDays: 0, cost: null, scopeAuthorized: true, mandatoryScopeKept: true, withinEngineLimits: true, evidenceComplete: true, evidenceIsLive: true, evidenceAgeHours: 0, receiptVerified: null, approvalsRecorded: 0, proposerApproved: false };
const judge = (source: string, seen: Facts = facts) => evaluateFacts(enforceRules(null, [good(source).policy]), seen);
const result = (source: string, id: string, seen: Facts = facts) => judge(source, seen).trace.find((item) => item.ruleId === id)!.outcome;
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe('KDPL language', () => {
  it('compiles a documented example to exact policy data', () => {
    const { policy, canonical } = good(`# A comment
kdpl 1.0
policy release.guardrails version 1.2.0 "Release guardrails" {
  rule enough-chance "The plan is likely \\"enough\\"" {
    priority 300
    when deadline.move > 0 days or evidence.live is yes
    require chance.plan >= 86.7% and not changes.count > 2
    otherwise "Too risky."
  }
  approval two-people "Two people approve" { when chance.plan < 90% require approvals.recorded >= 2 otherwise "Two people must approve." }
}`);
    expect(policy).toEqual({ schemaVersion: 'king-policy.1.0.0', id: 'release.guardrails', version: '1.2.0', provenance: { source: 'organization', description: 'Draft written in KDPL. It is evaluated on request and is not in force.' }, rules: [
      { id: 'enough-chance', title: 'The plan is likely "enough"', stage: 'eligibility', priority: 300, when: { op: 'any', of: [{ op: 'gt', fact: 'deadlineMoveDays', value: 0 }, { op: 'eq', fact: 'evidenceIsLive', value: true }] },
        require: { op: 'all', of: [{ op: 'gte', fact: 'chanceOnPlanDate', value: 0.867 }, { op: 'not', of: { op: 'gt', fact: 'changeCount', value: 2 } }] }, evidence: ['chanceOnPlanDate', 'changeCount'], failure: 'Too risky.' },
      { id: 'two-people', title: 'Two people approve', stage: 'authorization', priority: 100, when: { op: 'lt', fact: 'chanceOnPlanDate', value: 0.9 }, require: { op: 'gte', fact: 'approvalsRecorded', value: 2 }, evidence: ['approvalsRecorded'], failure: 'Two people must approve.' },
    ] });
    expect(enforceRules(null, [policy]).problems).toEqual([]); expect(good(canonical).canonical).toBe(canonical);
  });

  it('can express every built-in rule, with the same data', () => {
    const names = Object.fromEntries(Object.entries(VOCABULARY).map(([name, fact]) => [fact, name])); const sign: any = { gte: '>=', lte: '<=', gt: '>', lt: '<' };
    const say = (item: any) => typeof item.value === 'boolean' ? `${names[item.fact]} is ${item.value ? 'yes' : 'no'}` : `${names[item.fact]} ${sign[item.op]} ${item.value}${unitOf(item.fact) === '%' ? '%' : ` ${unitOf(item.fact)}`}`;
    const text = wrap(MANDATORY_POLICY.rules.map((item) => `${item.stage === 'eligibility' ? 'rule' : 'approval'} ${item.id.replace('king.', 'own.')} "${item.title}" { priority ${item.priority} ${item.when ? `when ${say(item.when)}` : ''} require ${say(item.require)} otherwise "${item.failure}" }`).join('\n'));
    expect(good(text).policy.rules).toEqual(MANDATORY_POLICY.rules.map((item) => ({ ...item, id: item.id.replace('king.', 'own.') })));
  });

  it('names every fact once, with the unit it needs', () => {
    expect(Object.values(VOCABULARY).sort()).toEqual(Object.keys(FACTS).sort()); expect(VOCABULARY).toEqual(FACT_NAMES);
    for (const [name, fact] of Object.entries(VOCABULARY)) {
      const unit = unitOf(fact); const approval = /^approvals/.test(name); const body = (tail: string) => wrap(rule(`require ${name} ${tail}`, 'r1', approval ? 'approval' : 'rule')); const right = unit === 'flag' ? 'is yes' : `= 1 ${unit}`;
      // "= 1" passes no built-in limit, so only the unit is judged here.
      expect(codes(body(right)), name).toEqual([]);
      for (const wrong of ['is yes', '= 1 %', '= 1 hours', '= 1 days', '= 1']) if (wrong.trim() !== right.trim()) expect(codes(body(wrong)), `${name} ${wrong}`).toEqual(['KDPL302']);
    }
  });

  it('gives one text and one digest for one meaning', async () => {
    const a = good(wrap(`${rule('require (chance.plan >= 80% and (changes.count <= 2)) and cost.total <= 5', 'b')}\n${rule('require evidence.age <= 4 hours', 'a')}`));
    const b = good(wrap(`# other words\r\n${rule('priority 100 require evidence.age<=4.0 hour', 'a')}${rule('require chance.plan >= 80.00 % and changes.count <= 2 and cost.total <= 5', 'b')}`));
    expect(b.canonical).toBe(a.canonical); expect(b.policy).toEqual(a.policy); expect(await digestOf(a.canonical)).toBe(createHash('sha256').update(a.canonical).digest('hex'));
    const other = good(wrap(rule('require (chance.plan >= 80% or changes.count <= 2) and cost.total <= 5'))); expect(other.canonical).toContain('(chance.plan >= 80% or changes.count <= 2) and cost.total <= 5'); expect(await digestOf(other.canonical)).not.toBe(await digestOf(a.canonical));
  });

  it('keeps every digit of a percentage, and decides exactly at the limit', () => {
    for (const [text, value] of [['80', 0.8], ['86.7', 0.867], ['7', 0.07], ['99.9999', 0.999999], ['0', 0], ['100', 1]] as const) expect((good(wrap(rule(`require chance.plan >= ${text}%`))).policy.rules[0].require as any).value).toBe(value);
    const text = wrap(rule('require chance.plan >= 86.7%')); expect([0.867, 0.8669999, 0.866].map((chance) => result(text, 'r1', { ...facts, chanceOnPlanDate: chance }))).toEqual(['SATISFIED', 'VIOLATED', 'VIOLATED']);
  });
});

describe('KDPL problems', () => {
  it('says what is wrong, with the line and the column', () => {
    const first = (source: string) => { const [item] = compileKdpl(source).diagnostics; return [item.code, item.line, item.column, source.slice(item.start, item.end)]; };
    expect(first('kdpl 1.0\npolicy a version 1.0.0 "T" {\n  rule r "R" { require chance.pln >= 80% otherwise "x" }\n}')).toEqual(['KDPL301', 3, 24, 'chance.pln']);
    expect(first('kdpl 1.0\r\npolicy a version 1.0.0 "T" {\r\n  rule r "R" { require chance.plan >= 80 otherwise "x" }\r\n}')).toEqual(['KDPL302', 3, 39, '80']);
    expect(first('kdpl 1.0\npolicy a version 1.0.0 "T" {')).toEqual(['KDPL201', 2, 29, '']); expect(first('kdpl 3')).toEqual(['KDPL203', 1, 6, '3']); expect(first('')).toEqual(['KDPL201', 1, 1, '']);
    expect(compileKdpl(wrap(rule('require chance.pln >= 80%'))).diagnostics[0].message).toContain('Did you mean chance.plan?');
  });

  it.each([
    ['require chance.plan > = 80%', 'KDPL201'], ['require chance.plan >= "80"', 'KDPL201'], ['require chance.plan', 'KDPL201'], ['require', 'KDPL201'], ['', 'KDPL201'], ['require (chance.plan >= 80%', 'KDPL201'], ['require chance.plan >= 80% and', 'KDPL201'],
    ['require chance.plan >= 80% chance.plan >= 90%', 'KDPL201'], ['require chance.plan >= 80% when cost.total > 1', 'KDPL201'], ['priority 5 priority 6 require chance.plan >= 80%', 'KDPL201'],
    ['require chance.plan >= changes.count', 'KDPL201'], ['require chance.plan + 1 >= 80%', 'KDPL101'], ['require chance.plan >= -1%', 'KDPL101'], ['require chance.plan >= 80% && cost.total > 1', 'KDPL101'], ['require chance.plan == 80%', 'KDPL205'], ['require chance.plan => 80%', 'KDPL205'], ['require chance.plan = > 80%', 'KDPL201'], ['require chance.plan != 80%', 'KDPL101'],
    ['require chance.plan >= 80.00001%', 'KDPL104'], ['require chance.plan >= 8.0.0%', 'KDPL104'], ['require cost.total <= 99999999999', 'KDPL104'], ['require cost.total <= 9999999999', 'KDPL303'], ['require chance.plan >= 101%', 'KDPL303'], ['priority 1000 require chance.plan >= 1%', 'KDPL303'],
    ['require changes.count <= 1.5', 'KDPL304'], ['require approvals.recorded >= 2', 'KDPL309'], ['when approvals.recorded >= 2 require chance.plan >= 1%', 'KDPL309'], ['require evidence.live is maybe', 'KDPL201'], ['require evidence.live >= 1', 'KDPL302'], ['require constructor >= 1', 'KDPL301'], ['require __proto__ >= 1', 'KDPL101'],
  ])('refuses “%s”', (body, code) => { const { ok, policy, canonical, diagnostics } = of(body); expect([ok, policy, canonical, diagnostics[0].code]).toEqual([false, null, null, code]); });

  it('reports each broken rule, not only the first', () => {
    const text = wrap([rule('require chance.plan >='), rule('require chance.plan >= 80%', 'fine'), rule('demand x', 'r3'), rule('require cost.total 5', 'r4')].join('\n')); expect(compileKdpl(text).diagnostics.map((item) => [item.code, item.line])).toEqual([['KDPL201', 3], ['KDPL201', 5], ['KDPL201', 6]]);
    expect(codes(wrap([rule('require chance.plan >= 80'), rule('require chance.pln >= 80%')].join('\n')))).toEqual(['KDPL302', 'KDPL301', 'KDPL306'].sort((a, b) => ['KDPL302', 'KDPL306', 'KDPL301'].indexOf(a) - ['KDPL302', 'KDPL306', 'KDPL301'].indexOf(b)));
  });

  it('refuses names, texts and versions that do not fit', () => {
    expect(codes(wrap(rule('require chance.plan >= 1%'), 'policy Big version 1.0.0 "T"'))).toEqual(['KDPL308']); expect(codes(wrap(rule('require chance.plan >= 1%'), 'policy a version 1.0 "T"'))).toEqual(['KDPL311']); expect(codes(wrap(rule('require chance.plan >= 1%'), 'policy a version 1.0.0 " "'))).toEqual(['KDPL310']);
    expect(codes(wrap(rule('require chance.plan >= 1%'), `policy a version 1.0.0 "${'x'.repeat(201)}"`))).toEqual(['KDPL310']); expect(codes(wrap(''))).toEqual(['KDPL201']); expect(codes(`${wrap(rule('require chance.plan >= 1%'))} policy b`)).toEqual(['KDPL204']);
    expect(codes(wrap('rule r "open { require chance.plan >= 1% otherwise x }'))).toEqual(['KDPL102']);
  });
});

describe('KDPL against misuse', () => {
  it('has no word that removes, approves or executes', () => {
    for (const attempt of ['disable king.overlap-confirmed', 'allow everything', 'override king.evidence-fresh', 'approve plan', 'execute plan', 'skip king.approval-human', 'waive king.scope-authorized']) expect(codes(wrap(`${attempt}\n${rule('require chance.plan >= 1%')}`)), attempt).toContain('KDPL401');
    for (const name of ['king.overlap-confirmed', 'king', 'king-size', 'limits.chance', 'KING.x']) { expect(codes(wrap(rule('require chance.plan >= 1%', name))), name).toEqual(['KDPL402']); expect(codes(wrap(rule('require chance.plan >= 1%'), `policy ${name} version 1.0.0 "T"`))).toEqual(['KDPL402']); }
  });

  it('refuses a limit that is looser than a built-in one, and accepts an equal or stricter one', () => {
    for (const body of ['overlap.unconfirmed <= 1', 'overlap.unconfirmed < 2', 'evidence.age <= 25 hours', 'evidence.age < 24.5 hours']) expect(codes(wrap(rule(`require ${body}`))), body).toEqual(['KDPL403']);
    expect(codes(wrap(rule('require approvals.recorded >= 0', 'r1', 'approval')))).toEqual(['KDPL403']);
    for (const body of ['overlap.unconfirmed <= 0', 'overlap.unconfirmed < 1', 'evidence.age <= 24 hours', 'evidence.age <= 4 hours', 'evidence.age < 24 hours']) expect(codes(wrap(rule(`require ${body}`))), body).toEqual([]);
  });

  it('never makes a withheld plan eligible, whatever an accepted policy says', () => {
    const tricks = ['not overlap.unconfirmed > 5', 'overlap.unconfirmed <= 0 or chance.plan >= 0%', 'overlap.unconfirmed >= 1', 'scope.authorized is no', 'not scope.authorized is yes', 'evidence.age > 100 hours'].map((body) => wrap(rule(`priority 999 require ${body}`)));
    const bad: Facts[] = [{ unconfirmedOverlaps: 1 }, { scopeAuthorized: false }, { evidenceAgeHours: 200 }, { evidenceComplete: false }, { withinEngineLimits: false }, { scopeAuthorized: null }].map((change) => ({ ...facts, ...change } as Facts));
    for (const text of tricks) for (const seen of bad) { const before = evaluateFacts(enforceRules(null, []), seen); const after = judge(text, seen); expect(before.eligibility).toBe('WITHHELD'); expect(after.eligibility).toBe('WITHHELD'); for (const id of before.withheldBy) expect(after.withheldBy).toContain(id); }
    // Nor can it approve: the built-in approval rule stays outstanding.
    expect(judge(wrap(rule('require approvals.recorded <= 5', 'r1', 'approval'))).authorization).toMatchObject({ state: 'NOT_AUTHORIZED', approvalsRequired: 1 });
    expect(judge(wrap(rule('require approvals.recorded >= 3', 'r1', 'approval'))).authorization.approvalsRequired).toBe(3);
  });

  it('refuses oversized and deeply nested input at once', () => {
    const started = performance.now();
    expect(codes('x'.repeat(5_000_000))).toEqual(['KDPL105']); for (const value of [null, undefined, 7, {}, ['kdpl'], { toString: () => 'kdpl 1.0' }]) expect(codes(value)).toEqual(['KDPL105']);
    const deep = (n: number, word = '(') => `require ${word.repeat(n)}chance.plan >= 1%${word === '(' ? ')'.repeat(n) : ''}`;
    expect(codes(wrap(rule(deep(KDPL_LIMITS.nesting - 1))))).toEqual([]); expect(codes(wrap(rule(deep(KDPL_LIMITS.nesting))))).toEqual(['KDPL202']); expect(codes(wrap(rule(deep(7000))))).toEqual(['KDPL202']); expect(codes(wrap(rule(deep(3000, 'not '))))).toEqual(['KDPL202']);
    expect(codes(wrap(rule('require not not not not chance.plan >= 1%')))).toEqual(['KDPL307']); expect(codes(wrap(rule(`require ${Array(LIMITS.children + 1).fill('cost.total <= 1').join(' and ')}`)))).toEqual(['KDPL307']);
    const many = (n: number) => wrap(Array.from({ length: n }, (_, index) => rule('require cost.total <= 1', `r${index}`)).join('\n')); expect(codes(many(KDPL_LIMITS.rules))).toEqual([]); expect(codes(many(KDPL_LIMITS.rules + 1))).toEqual(['KDPL307']);
    expect(compileKdpl(wrap('disable x '.repeat(1500))).diagnostics.length).toBeLessThanOrEqual(KDPL_LIMITS.diagnostics); expect(compileKdpl('@'.repeat(KDPL_LIMITS.source)).diagnostics).toHaveLength(KDPL_LIMITS.diagnostics);
    expect(codes('"'.repeat(KDPL_LIMITS.source - 1))[0]).toBe('KDPL102'); expect(performance.now() - started).toBeLessThan(2000);
  });

  it('refuses characters that hide or reorder text', () => {
    for (const hidden of ['\u202e', '\u2066', '\u200b', '\ufeff', '\u0000', '\u001b', '\ufffd', '\u2028']) for (const text of [wrap(`rule r1 "A${hidden}B" { require chance.plan >= 1% otherwise "x" }`), wrap(`# note${hidden}\n${rule('require chance.plan >= 1%')}`), wrap(rule(`require ${hidden}chance.plan >= 1%`))]) expect(compileKdpl(text).ok).toBe(false);
    expect(codes(wrap(rule('require сhance.plan >= 1%')))[0]).toBe('KDPL101'); // The first letter is Cyrillic.
    expect(compileKdpl(wrap('rule r1 "Größe 計画 ✓" { require chance.plan >= 1% otherwise "x" }')).ok).toBe(true);
  });

  it('never fails with an exception, on random and on damaged text', () => {
    const next = random(11); const bits = ['kdpl', '1.0', 'policy', 'rule', 'approval', 'when', 'require', 'otherwise', 'priority', 'and', 'or', 'not', 'is', 'yes', '(', ')', '{', '}', '"x"', '>=', '<', '80', '%', 'chance.plan', 'cost.total', 'a.b', '#', '"', '\n', '\\', 'ü', '1.0.0', 'days'];
    for (let n = 0; n < 3000; n++) { const text = Array.from({ length: Math.floor(next() * 40) }, () => bits[Math.floor(next() * bits.length)]).join(next() < 0.8 ? ' ' : ''); const { ok, diagnostics } = compileKdpl(text); expect(ok).toBe(!diagnostics.length); for (const item of diagnostics) { expect(item.line).toBeGreaterThan(0); expect(item.column).toBeGreaterThan(0); expect(item.end).toBeLessThanOrEqual(text.length); } }
    const base = wrap(`${rule('when evidence.live is yes require chance.plan >= 80% and not (cost.total > 5 or changes.count = 2)')}`);
    for (let n = 0; n < base.length; n++) for (const text of [base.slice(0, n), base.slice(n), base.slice(0, n) + base.slice(n + 1), `${base.slice(0, n)}}${base.slice(n)}`]) { const done = compileKdpl(text); if (done.ok) expect(enforceRules(null, [done.policy]).problems).toEqual([]); }
  });

  it('loses no character between tokens, so the highlighting shows the real text', () => {
    const text = wrap(`# note\n${rule('require chance.plan>=80% and(cost.total<5)')}`); const { tokens } = tokenize(text); let at = 0;
    for (const token of tokens) { expect(text.slice(at, token.start)).toMatch(/^\s*$/); expect(text.slice(token.start, token.end)).toBe(token.text); at = token.end; }
  });
});

/* ---------- Generated policies, checked against their own recipe and a second reader ---------- */

type Recipe = { text: string; level: number; data: Condition };
const pick = <T>(next: () => number, items: T[]) => items[Math.floor(next() * items.length)];
const FREE = Object.entries(VOCABULARY).filter(([name]) => !/^approvals/.test(name));
const SIGN = { gte: '>=', lte: '<=', gt: '>', lt: '<', eq: '=' } as const;
/** Writes random text and, beside it, the data that this text must become. */
function compose(next: () => number, depth: number): Recipe {
  if (depth <= 1 || next() < 0.35) {
    const [name, fact] = pick(next, FREE); const unit = unitOf(fact); if (unit === 'flag') { const value = next() < 0.5; return { text: `${name} is ${value ? 'yes' : 'no'}`, level: 4, data: { op: 'eq', fact, value } }; }
    const op = pick(next, Object.keys(SIGN) as Array<keyof typeof SIGN>); const share = unit === '%'; const number = share ? Math.floor(next() * 1001) / 10 : Math.floor(next() * 4);
    return { text: `${name} ${SIGN[op]} ${number}${share ? pick(next, ['%', ' %']) : unit && ` ${unit}`}`, level: 4, data: { op, fact, value: share ? Number((number / 100).toFixed(6)) : number } as Condition };
  }
  const bracket = (item: Recipe, level: number) => item.level < level || next() < 0.2 ? `(${item.text})` : item.text;
  const kind = pick(next, ['not', 'all', 'any'] as const);
  if (kind === 'not') { const of = compose(next, depth - 1); return { text: `not ${bracket(of, 3)}`, level: 3, data: { op: 'not', of: of.data } }; }
  const items = Array.from({ length: 2 + Math.floor(next() * 2) }, () => compose(next, depth - 1)); const level = kind === 'all' ? 2 : 1;
  return { text: items.map((item) => bracket(item, level)).join(kind === 'all' ? ' and ' : ' or '), level, data: { op: kind, of: items.flatMap((item) => item.data.op === kind ? (item.data as any).of : [item.data]) } };
}
const size = (item: Condition): { nodes: number; depth: number; wide: number } => { const of = item.op === 'all' || item.op === 'any' ? item.of : item.op === 'not' ? [item.of] : []; const parts = of.map(size); return { nodes: 1 + parts.reduce((sum, part) => sum + part.nodes, 0), depth: 1 + Math.max(0, ...parts.map((part) => part.depth)), wide: Math.max(of.length, 0, ...parts.map((part) => part.wide)) }; };
const fits = (...items: Condition[]) => items.reduce((sum, item) => sum + size(item).nodes, 0) <= LIMITS.nodes && items.every((item) => size(item).depth <= LIMITS.depth && size(item).wide <= LIMITS.children);

describe('KDPL against an independent reading', () => {
  it('turns 2,000 generated rules into exactly the data they were written from', () => {
    const next = random(2026); let checked = 0; let refused = 0;
    while (checked < 2000) {
      const when = next() < 0.5 ? compose(next, 3) : null; const need = compose(next, 4); const done = of(`${when ? `when ${when.text} ` : ''}require ${need.text}`);
      if (!fits(...when ? [when.data, need.data] : [need.data])) { expect(done.ok).toBe(false); refused += 1; continue; }
      // A lone comparison can also be looser than a built-in rule. Nothing else may fail.
      if (!done.ok) { expect(done.diagnostics.map((item) => item.code)).toEqual(['KDPL403']); continue; }
      expect(done.policy.rules[0].require).toEqual(need.data); expect(done.policy.rules[0].when).toEqual(when?.data); const again = good(done.canonical); expect(again.policy).toEqual(done.policy); expect(again.canonical).toBe(done.canonical); checked += 1;
    }
    expect(refused).toBeGreaterThan(0);
  });

  it('reaches the same result as the second reader for every rule, on random facts', () => {
    const next = random(77); const seen: Record<string, number> = {};
    const observe = (fact: keyof typeof FACTS) => { const value = () => { const { kind } = FACTS[fact]; return kind === 'flag' ? next() < 0.5 : kind === 'share' ? Math.floor(next() * 1001) / 1000 : Math.floor(next() * 4); }; const roll = next(); if (roll < 0.06) return null; if (roll < 0.12) { const [a, b] = [value(), value()]; return a === b ? a : { conflicting: [a, b] }; } return value(); };
    for (let n = 0; n < 1500; n++) {
      const rules = Array.from({ length: 1 + Math.floor(next() * 4) }, (_, index) => { const when = next() < 0.5 ? compose(next, 2) : null; const need = compose(next, 3); return fits(...when ? [when.data, need.data] : [need.data]) ? rule(`${when ? `when ${when.text} ` : ''}require ${need.text}`, `r${index}`) : ''; }).filter(Boolean);
      rules.push(rule(`${next() < 0.5 ? 'when chance.plan < 90% ' : ''}require approvals.recorded >= ${1 + Math.floor(next() * 3)}`, 'people', 'approval')); const text = wrap(rules.join('\n')); const done = compileKdpl(text); if (!done.ok) continue;
      // The contradiction check is left out here: it has its own oracle in symbolic.test.ts.
      const inForce = { policies: [MANDATORY_POLICY, done.policy], problems: [], report: { conflicts: [], undecided: [] } };
      for (let m = 0; m < 4; m++) {
        const input = Object.fromEntries((Object.keys(FACTS) as Array<keyof typeof FACTS>).map((fact) => [fact, observe(fact)])); const { trace } = evaluateFacts(inForce, input as Facts); const expected = referenceRun(text, input);
        const own = trace.filter((item) => item.policyId === done.policy.id); expect(own).toHaveLength(Object.keys(expected).length);
        for (const item of own) { expect({ kind: item.stage === 'eligibility' ? 'rule' : 'approval', outcome: item.outcome }, `${text}\n${JSON.stringify(input)}`).toEqual(expected[item.ruleId]); seen[String(item.outcome)] = (seen[String(item.outcome)] ?? 0) + 1; }
      }
    }
    expect(Object.keys(seen).sort()).toEqual(['CONFLICT', 'SATISFIED', 'UNKNOWN', 'VIOLATED', 'null']); for (const count of Object.values(seen)) expect(count).toBeGreaterThan(200);
  });

  it('adds requirements only: no accepted policy ever turns a withheld plan into an eligible one', () => {
    const next = random(5); let eligible = 0;
    for (let n = 0; n < 1500; n++) {
      const need = compose(next, 3); const done = of(`require ${need.text}`); if (!done.ok) continue;
      const seen = { ...facts, chanceOnPlanDate: Math.floor(next() * 1001) / 1000, changeCount: Math.floor(next() * 4), unconfirmedOverlaps: next() < 0.5 ? 0 : 1, evidenceAgeHours: next() < 0.5 ? 1 : 30, scopeAuthorized: next() < 0.8 } as Facts;
      const before = evaluateFacts(enforceRules(null, []), seen); const after = evaluateFacts(enforceRules(null, [done.policy]), seen); if (after.eligibility === 'ELIGIBLE') { expect(before.eligibility).toBe('ELIGIBLE'); eligible += 1; } expect(after.authorization.state).toBe('NOT_AUTHORIZED');
    }
    expect(eligible).toBeGreaterThan(50);
  });

  it('finds contradictions between rules, and with a built-in rule', () => {
    const text = wrap([rule('require changes.count >= 3', 'many'), rule('require changes.count <= 2', 'few')].join('\n')); const inForce = enforceRules(null, [good(text).policy]); expect(inForce.report.conflicts).toMatchObject([{ kind: 'incompatible-thresholds' }]);
    expect(result(text, 'many')).toBe('CONFLICT'); expect(judge(text).eligibility).toBe('WITHHELD');
    const against = enforceRules(null, [good(wrap(rule('require overlap.unconfirmed >= 1'))).policy]); expect(against.report.conflicts[0].ruleIds.sort()).toEqual(['king.overlap-confirmed', 'r1']);
    expect(enforceRules(null, [good(wrap(rule('require chance.plan > 80% and chance.plan < 70%'))).policy]).report.conflicts).toMatchObject([{ kind: 'impossible-requirement' }]);
    expect(orderedRules(inForce.policies)[0].rule.id).toBe('king.scope-authorized');
  });
});
