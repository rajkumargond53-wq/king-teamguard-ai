import { strict as assert } from 'node:assert';
import { test } from 'node:test';

// Test-only reference model. It has no Forge, Jira, or application imports.
// One synchronous transition models successful storage CAS. Its clock is
// conceptual commit time. Forge does not expose this clock to a condition.
const proofFields = [
  'tenant', 'actor', 'kind', 'subject', 'subjectRevision', 'bindingDigest',
  'decisionDigest', 'epoch', 'policyRevision', 'sandboxRevision', 'validBefore',
];

function fixture(kind = 'execution') {
  const state = {
    tenant: 'tenant-a',
    actor: 'reviewer-a',
    kind,
    subject: 'subject-a',
    subjectRevision: 2,
    bindingDigest: 'binding-a',
    decisionDigest: 'decision-a',
    epoch: 7,
    policyRevision: 3,
    sandboxRevision: kind === 'execution' ? 2 : null,
    eligible: true,
    now: 999,
    // Minimum of the applicable approval, assignment, subject and lease expiries.
    validBefore: 1000,
    attempts: new Map(),
    audit: [],
  };
  const proof = Object.fromEntries(proofFields.map(key => [key, state[key]]));
  return { state, proof };
}

function consume(state, proof, requestKey, persist = true) {
  if (!proof || !state.eligible || !Number.isFinite(state.now) ||
      !Number.isFinite(state.validBefore) || state.now >= state.validBefore ||
      proofFields.some(key => state[key] !== proof[key]) ||
      state.attempts.has(requestKey) ||
      (state.kind === 'execution' && state.attempts.size > 0) || !persist) {
    return false;
  }
  state.attempts.set(requestKey, state.kind === 'execution' ? 'intent' : 'approved');
  if (state.kind === 'execution') state.durableProof = { ...proof };
  state.subjectRevision += 1;
  state.audit.push(state.kind === 'execution' ? 'intent committed' : 'approval committed');
  return true;
}

function startDispatch(state, requestKey) {
  const proof = state.durableProof;
  if (state.attempts.get(requestKey) !== 'intent' || !state.eligible ||
      !proof || proofFields.some(key => key === 'subjectRevision'
        ? state[key] !== proof[key] + 1 : state[key] !== proof[key]) ||
      !Number.isFinite(state.now) || state.now >= proof.validBefore) return false;
  state.attempts.set(requestKey, 'outcome unknown');
  state.audit.push('dispatch reserved');
  return true;
}

function observe(state, requestKey, observation) {
  if (state.attempts.get(requestKey) !== 'outcome unknown') return;
  // Observation of issue state alone does not prove authorship or that an in-flight request ended.
  if (observation !== 'terminal result with attribution') return;
  state.attempts.set(requestKey, 'reconciled');
  state.audit.push('result recorded');
}

for (const kind of ['plan', 'execution']) {
  for (const [reason, invalidate] of [
    ['approval withdrawn', state => { state.epoch++; state.eligible = false; }],
    ['role revoked', state => { state.epoch++; state.eligible = false; }],
    ['policy revised', state => { state.epoch++; state.policyRevision++; }],
    ['first policy installed', state => { state.epoch++; state.policyRevision = 1; }],
    ['decision revision changed', state => { state.subjectRevision++; }],
    ['decision digest changed', state => { state.decisionDigest = 'decision-b'; }],
    ['binding digest changed', state => { state.bindingDigest = 'binding-b'; }],
    ['another tenant', state => { state.tenant = 'tenant-b'; }],
  ]) {
    test(`${kind} refuses a stale proof after ${reason}`, () => {
      const { state, proof } = fixture(kind);
      if (reason === 'first policy installed') state.policyRevision = proof.policyRevision = null;
      invalidate(state);
      assert.equal(consume(state, proof, 'request-a'), false);
      assert.equal(state.attempts.size, 0);
      assert.deepEqual(state.audit, []);
    });
  }

  for (const [now, allowed] of [[999, true], [1000, false], [1001, false]]) {
    test(`${kind} uses the model storage boundary at time ${now}`, () => {
      const { state, proof } = fixture(kind);
      state.now = now;
      assert.equal(consume(state, proof, 'request-a'), allowed);
      assert.equal(state.audit.length, Number(allowed));
    });
  }
}

test('either ordering of two execution claims commits one intent', () => {
  for (const keys of [['first', 'second'], ['second', 'first']]) {
    const { state, proof } = fixture();
    assert.deepEqual(keys.map(key => consume(state, proof, key)), [true, false]);
    assert.deepEqual(state.audit, ['intent committed']);
  }
});

test('plan replay is refused even with a fresh subject revision', () => {
  const { state, proof } = fixture('plan');
  assert.equal(consume(state, proof, 'request-a'), true);
  assert.equal(consume(state, { ...proof, subjectRevision: state.subjectRevision }, 'request-a'), false);
  assert.deepEqual(state.audit, ['approval committed']);
});

test('failure to persist leaves the uniqueness claim, intent and audit untouched', () => {
  const { state, proof } = fixture();
  assert.equal(consume(state, proof, 'request-a', false), false);
  assert.equal(startDispatch(state, 'request-a'), false);
  assert.equal(state.attempts.size, 0);
  assert.equal(state.subjectRevision, proof.subjectRevision);
  assert.deepEqual(state.audit, []);
});

test('missing or incomplete proof is refused', () => {
  const { state, proof } = fixture();
  assert.equal(consume(state, null, 'request-a'), false);
  delete proof.epoch;
  assert.equal(consume(state, proof, 'request-a'), false);
  assert.deepEqual(state.audit, []);
});

test('a withdrawal committed before dispatch reservation blocks dispatch', () => {
  const { state, proof } = fixture();
  assert.equal(consume(state, proof, 'request-a'), true);
  state.epoch++;
  state.eligible = false;
  assert.equal(startDispatch(state, 'request-a'), false);
  assert.deepEqual(state.audit, ['intent committed']);
});

test('a rotated sandbox lease or elapsed approval blocks dispatch reservation', () => {
  for (const invalidate of [state => { state.sandboxRevision++; }, state => { state.now = 1000; }]) {
    const { state, proof } = fixture();
    assert.equal(consume(state, proof, 'request-a'), true);
    invalidate(state);
    assert.equal(startDispatch(state, 'request-a'), false);
    assert.deepEqual(state.audit, ['intent committed']);
  }
});

test('ambiguous and partial observations never enable automatic redispatch', () => {
  const { state, proof } = fixture();
  assert.equal(consume(state, proof, 'request-a'), true);
  assert.equal(startDispatch(state, 'request-a'), true);
  for (const observation of ['unreadable', 'partial', 'before observed', 'after observed']) {
    observe(state, 'request-a', observation);
    assert.equal(state.attempts.get('request-a'), 'outcome unknown');
    assert.equal(startDispatch(state, 'request-a'), false);
  }
  observe(state, 'request-a', 'terminal result with attribution');
  assert.equal(state.attempts.get('request-a'), 'reconciled');
  assert.equal(startDispatch(state, 'request-a'), false);
  assert.deepEqual(state.audit, ['intent committed', 'dispatch reserved', 'result recorded']);
});
