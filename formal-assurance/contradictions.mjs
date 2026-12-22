import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const coreUrl = new URL('../src/quant/runtime/symbolic.js', import.meta.url);
const flag = (fact, value = true) => ({ op: 'eq', fact, value });
const any = (...of) => ({ op: 'any', of });
const rule = (id, require, evidence, when, stage = 'eligibility') =>
  ({ id, title: id, stage, priority: 100, require, evidence, failure: 'Not met.', ...(when ? { when } : {}) });
const policy = (rules) => ({
  id: 'team.assurance', schemaVersion: 'king-policy.1.0.0', version: '1.0.0',
  provenance: { source: 'organization', description: 'Synthetic assurance fixture' }, rules,
});
const x = 'receiptVerified';
const y = 'mandatoryScopeKept';
const z = 'evidenceIsLive';
const three = [
  rule('first', any(flag(x), flag(y)), [x, y]),
  rule('second', { op: 'all', of: [flag(x, false), flag(z)] }, [x, z]),
  rule('third', flag(y, false), [y], flag(z)),
];
const four = [
  rule('first', any(flag(x), flag(y), flag(z)), [x, y, z]),
  rule('second', flag(x, false), [x]),
  rule('third', flag(y, false), [y]),
  rule('fourth', flag(z, false), [z]),
];
const row = (id, applies, outcome) => ({ ruleId: id, applies, outcome });
const conflict = (id) => row(id, true, 'CONFLICT');
const core = (rules) => rules.map(({ id }) => id);

export const contradictionCases = [
  {
    id: 'conditional-three-with-inactive-guard', raw: [policy(three)], expected: 'CONFLICT',
    override: { [x]: true, [y]: true, [z]: false },
    expectedGroup: core(three),
    expectedRows: [conflict('first'), conflict('second'), row('third', false, null)],
  },
  {
    id: 'conditional-three-with-unknown-guard', raw: [policy(three)], expected: 'CONFLICT',
    override: { [x]: false, [y]: true, [z]: null },
    expectedGroup: core(three),
    expectedRows: [conflict('first'), conflict('second'), row('third', null, 'UNKNOWN')],
  },
  {
    id: 'four-way-contradiction', raw: [policy(four)], expected: 'CONFLICT',
    override: { [x]: false, [y]: false, [z]: false },
    expectedGroup: core(four), expectedRows: core(four).map(conflict),
  },
];

export function checkConflictOracle() {
  // Independent Boolean formulas for the fixture. Every proper one-rule deletion
  // has a witness, while no assignment satisfies the whole group.
  for (const [fields, tests] of [
    [[x, y, z], [(a, b) => a || b, (a, _b, c) => !a && c, (_a, b, c) => !c || !b]],
    [[x, y, z], [(a, b, c) => a || b || c, (a) => !a, (_a, b) => !b, (_a, _b, c) => !c]],
  ]) {
    const assignments = Array.from({ length: 2 ** fields.length }, (_, n) => fields.map((_, bit) => !!(n & (1 << bit))));
    assert.equal(assignments.some((values) => tests.every((test) => test(...values))), false);
    for (const [i] of tests.entries()) {
      assert.equal(assignments.some((values) => tests.every((test, j) => i === j || test(...values))), true);
    }
  }
}

export function assertCase(force, result, witness) {
  if (witness.expectedGroup) {
    assert.ok(force.report.conflicts.some((group) =>
      group.kind === 'contradictory-rules' &&
      JSON.stringify([...group.ruleIds].sort()) === JSON.stringify([...witness.expectedGroup].sort())), witness.id);
    assert.equal(force.report.conflicts.some((group) => group.ruleIds.length <= 2
      && group.ruleIds.every((id) => witness.expectedGroup.includes(id))), false, witness.id);
  }
  if (witness.expectedRows) for (const expected of witness.expectedRows) {
    const trace = result.trace.find(({ ruleId }) => ruleId === expected.ruleId);
    assert.ok(trace, witness.id);
    assert.deepEqual(row(trace.ruleId, trace.applies, trace.outcome), expected, witness.id);
  }
  if (witness.expected) assert.equal(result.outcome, witness.expected, witness.id);
  if (witness.expectedAuthorization) assert.equal(result.authorization.state, witness.expectedAuthorization, witness.id);
}

export async function testMutations(facts) {
  const extra = [
    {
      id: 'missing-explicit-evidence', raw: [policy([rule('probe', any(flag(x), flag(y)), [x, y])])],
      override: { [x]: true, [y]: null }, expected: 'UNKNOWN',
    },
    {
      id: 'unknown-approval', raw: [policy([rule('probe', flag('proposerApproved', false),
        ['proposerApproved'], undefined, 'authorization')])],
      override: { proposerApproved: null }, expectedAuthorization: 'NOT_AUTHORIZED',
    },
    { id: 'absent-mandatory-scope', raw: [], override: { scopeAuthorized: null }, expected: 'UNKNOWN' },
  ];
  const cases = [...contradictionCases, ...extra];
  const clean = await import(coreUrl);
  const mismatches = (engine) => {
    const failed = [];
    for (const witness of cases) {
      const force = engine.enforceRules(null, witness.raw);
      const result = engine.evaluateFacts(force, { ...facts, ...witness.override });
      try { assertCase(force, result, witness); }
      catch (error) {
        if (!(error instanceof assert.AssertionError)) throw error;
        failed.push(witness.id);
      }
    }
    return failed;
  };
  assert.deepEqual(mismatches(clean), []);
  const source = readFileSync(coreUrl, 'utf8').replace("'./interpretation.js'", JSON.stringify(new URL('./interpretation.js', coreUrl).href));
  const mutations = [
    ['omit-large-contradictions', 'if (group.length < 3)', 'if (group.length >= 3)'],
    ['require-every-guard-for-large-group', 'item.ruleIds.length > 2 || item.ruleIds.every', 'item.ruleIds.every'],
    ['mark-inactive-conflict-rows', 'outcome: applies && clashing.has', 'outcome: clashing.has'],
    ['unknown-guard-becomes-inactive', "if (applies !== 'true')\n        return { applies: null, outcome: OUTCOME[applies] };", "if (applies !== 'true')\n        return { applies: false, outcome: null };"],
    ['ignore-missing-explicit-evidence', "needed.includes('missing') ? 'UNKNOWN' : OUTCOME", 'OUTCOME'],
    ['ignore-unresolved-approval', 'eligible && !outstanding.length ?', 'eligible ?'],
    ['omit-built-in-rules', 'const policies = [MANDATORY_POLICY];', 'const policies = [];'],
  ];
  const killed = [];
  for (const [id, before, after] of mutations) {
    assert.equal(source.split(before).length, 2, id + ' must replace exactly one expression');
    const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(before, after)).toString('base64'));
    const witnesses = mismatches(mutant);
    assert.ok(witnesses.length > 0, id + ' survived');
    killed.push({ id, witnesses });
  }
  return killed;
}
