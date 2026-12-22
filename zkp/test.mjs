import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import {
  CURVE_NAME,
  decodeCompressed,
  deriveGeneratorH,
  encodeCompressed,
  G,
  H,
  H_INFO,
  INFINITY,
  isOnCurve,
  mod,
  pedersenCommit,
  pointAdd,
  pointEquals,
  pointSub,
  Q,
  RANDOM_SCALAR_MAX_ATTEMPTS,
  randomScalar,
  scalarMul,
  scalarToHex,
} from './src/secp256k1.mjs';
import {
  createReleasePolicyInputs,
  createVerifierNonce,
  proveReleasePolicy,
  verifyReleasePolicyProof,
  verifyReleasePolicyProofJson,
  ZKP_LIMITS,
  ZKP_PROTOCOL_VERSION,
  ZkpError,
} from './src/release-policy-zkp.mjs';

const PASSPORT_ROOT = '1'.repeat(64);
const EVIDENCE_ROOT = '2'.repeat(64);
const clone = (v) => structuredClone(v);
const MIN = 60 * 1000;

function baseInputs(overrides = {}) {
  return createReleasePolicyInputs({
    tenantId: 'tenant-acme',
    policyId: 'release-policy-v1',
    passportRoot: PASSPORT_ROOT,
    evidenceRoot: EVIDENCE_ROOT,
    minApprovals: 2,
    maxFailedTests: 0,
    actualApprovals: 5,
    actualFailedTests: 0,
    bitWidth: 8,
    nonce: createVerifierNonce(),
    ...overrides,
  });
}

/** Verifies with the nonce the statement carries (the verifier issued it) unless overridden. */
const verify = (statement, proof, extra = {}) =>
  verifyReleasePolicyProof(statement, proof, { expectedNonce: statement.nonce, ...extra });

function flipHexChar(hex, index = hex.length - 1) {
  const ch = hex[index];
  const replacement = ch === '0' ? '1' : '0';
  return hex.slice(0, index) + replacement + hex.slice(index + 1);
}

const expectCode = (fn, code) => assert.throws(fn, (err) => err instanceof ZkpError && err.code === code, `expected ${code}`);

// --------------------------------------------------------------------------------------------
// Original soundness / completeness / privacy suite (adapted to protocol v2)
// --------------------------------------------------------------------------------------------

test('secp256k1 curve parameters, group order, NUMS generator H, and strict decoding', () => {
  assert.equal(isOnCurve(G), true);
  assert.equal(scalarMul(G, Q), INFINITY);
  assert.equal(isOnCurve(H), true);
  assert.equal(pointEquals(H, G), false);

  const recomputed = deriveGeneratorH(H_INFO.domain);
  assert.equal(recomputed.compressed, H_INFO.compressed);
  assert.equal(recomputed.counter, H_INFO.counter);

  const encoded = encodeCompressed(G);
  assert.deepEqual(decodeCompressed(encoded), G);
  assert.equal(pointAdd(G, scalarMul(G, Q - 1n)), INFINITY);
  assert.equal(decodeCompressed('00'.repeat(33)), null);
  assert.equal(decodeCompressed('04' + '00'.repeat(64)), null);
  assert.equal(decodeCompressed('02' + 'ff'.repeat(32)), null); // x >= P
  assert.equal(decodeCompressed(encoded.toUpperCase()), null);
});

test('valid proof verifies for standard, non-zero slack, and exact boundary private witnesses', () => {
  const cases = [
    { minApprovals: 2, maxFailedTests: 0, actualApprovals: 5, actualFailedTests: 0 },
    { minApprovals: 3, maxFailedTests: 4, actualApprovals: 7, actualFailedTests: 2 },
    { minApprovals: 2, maxFailedTests: 3, actualApprovals: 2, actualFailedTests: 3 },
  ];
  for (const cfg of cases) {
    const { statement, witness } = baseInputs(cfg);
    const proof = proveReleasePolicy(statement, witness);
    const result = verify(statement, proof);
    assert.equal(result.valid, true, JSON.stringify(result));
    assert.equal(result.quantumResistant, false);
    assert.equal(result.contextRootsTrusted, false);
    assert.equal(result.protocol, 'king-zkp-release-policy-2');
  }
});

test('proof and statement do not contain plaintext witness values or blindings', () => {
  const { statement, witness } = baseInputs({ minApprovals: 2, maxFailedTests: 5, actualApprovals: 173, actualFailedTests: 3 });
  const proof = proveReleasePolicy(statement, witness);
  const serialized = JSON.stringify({ statement, proof });
  for (const word of ['actualApprovals', 'actualFailedTests', 'approvalsBlinding', 'failedTestsBlinding']) {
    assert.equal(serialized.includes(word), false);
  }
  assert.equal(serialized.includes(scalarToHex(witness.approvalsBlinding)), false);
  assert.equal(serialized.includes(scalarToHex(witness.failedTestsBlinding)), false);
  assert.equal(verify(statement, proof).valid, true);
});

test('rejects invalid witnesses (below approvals, above failed tests, wrong opening, overflow, negative)', () => {
  const lowApprovals = baseInputs({ minApprovals: 3, actualApprovals: 2 });
  expectCode(() => proveReleasePolicy(lowApprovals.statement, lowApprovals.witness), 'INVALID_WITNESS');

  const tooManyFails = baseInputs({ minApprovals: 2, actualApprovals: 4, maxFailedTests: 1, actualFailedTests: 2 });
  expectCode(() => proveReleasePolicy(tooManyFails.statement, tooManyFails.witness), 'INVALID_WITNESS');

  const excessOverflow = baseInputs({ minApprovals: 2, actualApprovals: 300 });
  expectCode(() => proveReleasePolicy(excessOverflow.statement, excessOverflow.witness), 'INVALID_WITNESS');

  const wrongBlinding = baseInputs();
  expectCode(
    () => proveReleasePolicy(wrongBlinding.statement, { ...wrongBlinding.witness, approvalsBlinding: randomScalar() }),
    'WITNESS_COMMITMENT_MISMATCH',
  );

  // Negative failedTests (-1 mod q): the witness type check refuses it, and no non-negative count opens C(q-1).
  const valid = baseInputs({ maxFailedTests: 5, actualFailedTests: 2 });
  const rNeg = randomScalar();
  const negStatement = { ...valid.statement, failedTestsCommitment: encodeCompressed(pedersenCommit(Q - 1n, rNeg, H)) };
  expectCode(() => proveReleasePolicy(negStatement, { ...valid.witness, actualFailedTests: -1, failedTestsBlinding: rNeg }), 'INVALID_WITNESS_TYPE');
  for (const f of [0, 1, 2, 5]) {
    expectCode(() => proveReleasePolicy(negStatement, { ...valid.witness, actualFailedTests: f, failedTestsBlinding: rNeg }), 'WITNESS_COMMITMENT_MISMATCH');
  }
});

test('rejects tampered proofs (commitments, announcements, challenges, responses, malleability, truncation)', () => {
  const { statement, witness } = baseInputs({ minApprovals: 2, maxFailedTests: 2, actualApprovals: 5, actualFailedTests: 1 });
  const proof = proveReleasePolicy(statement, witness);
  assert.equal(verify(statement, proof).valid, true);

  const tamperCases = [
    ['bit commitment', (p) => { p.excessApprovalsBits[0].commitment = encodeCompressed(G); }],
    ['CDS announcement a0', (p) => { p.failedTestsBits[0].a0 = encodeCompressed(G); }],
    ['CDS challenge e0', (p) => { p.excessApprovalsBits[1].e0 = flipHexChar(p.excessApprovalsBits[1].e0); }],
    ['CDS response z0', (p) => { p.failedSlackBits[2].z0 = flipHexChar(p.failedSlackBits[2].z0); }],
    ['Schnorr announcement A', (p) => { p.openingDiffs.approvals.a = encodeCompressed(G); }],
    ['Schnorr response z', (p) => { p.openingDiffs.failedTests.z = flipHexChar(p.openingDiffs.failedTests.z); }],
    ['non-canonical scalar >= q', (p) => { p.openingDiffs.approvals.z = 'ff'.repeat(32); }],
    ['infinity point', (p) => { p.openingDiffs.failedSlack.a = '00'.repeat(33); }],
    ['truncated bit vector', (p) => { p.excessApprovalsBits.pop(); }],
  ];
  for (const [label, mutate] of tamperCases) {
    const copy = clone(proof);
    mutate(copy);
    const res = verify(statement, copy);
    assert.equal(res.valid, false, `Expected tamper "${label}" to be rejected`);
  }
});

test('rejects every public-input mismatch (tenant, policy, roots, thresholds, commitments, bitWidth, H)', () => {
  const { statement, witness } = baseInputs({ minApprovals: 2, maxFailedTests: 2, actualApprovals: 5, actualFailedTests: 1 });
  const proof = proveReleasePolicy(statement, witness);
  const other = baseInputs({ minApprovals: 2, maxFailedTests: 2, actualApprovals: 5, actualFailedTests: 1 });

  const mismatches = [
    ['tenantId', { ...statement, tenantId: 'tenant-other' }],
    ['policyId', { ...statement, policyId: 'release-policy-v2' }],
    ['passportRoot', { ...statement, passportRoot: '9'.repeat(64) }],
    ['evidenceRoot', { ...statement, evidenceRoot: '8'.repeat(64) }],
    ['minApprovals', { ...statement, minApprovals: 1 }],
    ['maxFailedTests', { ...statement, maxFailedTests: 3 }],
    ['approvalsCommitment', { ...statement, approvalsCommitment: other.statement.approvalsCommitment }],
    ['failedTestsCommitment', { ...statement, failedTestsCommitment: other.statement.failedTestsCommitment }],
    ['bitWidth', { ...statement, bitWidth: 16 }],
    ['generatorH', { ...statement, generatorH: encodeCompressed(G) }],
  ];
  for (const [field, badStmt] of mismatches) {
    const res = verify(badStmt, proof);
    assert.equal(res.valid, false, `Expected public-input mismatch "${field}" to be rejected`);
  }
});

// --------------------------------------------------------------------------------------------
// Finding 1 — strict schemas
// --------------------------------------------------------------------------------------------

test('F1 strict schemas: unknown, missing, symbol and inherited fields are refused everywhere', () => {
  const { statement, witness } = baseInputs({ maxFailedTests: 2, actualFailedTests: 1 });
  const proof = proveReleasePolicy(statement, witness);
  const code = (st, pf) => verify(st, pf).code;

  // Baseline 957c595 accepted all of these as valid.
  assert.equal(code({ ...statement, approved: true }, proof), 'SCHEMA_VIOLATION');
  assert.equal(code(statement, { ...proof, verdict: 'PASS' }), 'SCHEMA_VIOLATION');
  const extraBit = clone(proof); extraBit.excessApprovalsBits[0].note = 'x';
  assert.equal(code(statement, extraBit), 'SCHEMA_VIOLATION');
  const extraOpening = clone(proof); extraOpening.openingDiffs.extra = { a: proof.openingDiffs.approvals.a, z: proof.openingDiffs.approvals.z };
  assert.equal(code(statement, extraOpening), 'SCHEMA_VIOLATION');
  const extraSchnorr = clone(proof); extraSchnorr.openingDiffs.approvals.w = '00';
  assert.equal(code(statement, extraSchnorr), 'SCHEMA_VIOLATION');

  const { tenantId, ...missing } = statement;
  assert.equal(tenantId, 'tenant-acme');
  assert.equal(code(missing, proof), 'SCHEMA_VIOLATION');
  const { openingDiffs, ...noOpenings } = proof;
  assert.ok(openingDiffs);
  assert.equal(code(statement, noOpenings), 'SCHEMA_VIOLATION');

  assert.equal(code({ ...statement, [Symbol('x')]: 1 }, proof), 'SCHEMA_VIOLATION');
  assert.equal(code(Object.create(statement), proof), 'UNSAFE_INPUT'); // fields only on the prototype
  class Stmt { constructor() { Object.assign(this, statement); } }
  assert.equal(code(new Stmt(), proof), 'UNSAFE_INPUT');
  const extraArrayProp = clone(proof); extraArrayProp.failedTestsBits.extra = 1;
  assert.equal(code(statement, extraArrayProp), 'SCHEMA_VIOLATION');

  // JSON "__proto__" becomes an own unknown key and is refused rather than altering the prototype.
  const polluted = JSON.parse(JSON.stringify(statement).replace('{', '{"__proto__":{"minApprovals":0},'));
  assert.equal(code(polluted, proof), 'SCHEMA_VIOLATION');

  // Type-confused numeric fields are not coerced.
  assert.equal(code({ ...statement, minApprovals: '2' }, proof), 'INVALID_THRESHOLD');
  assert.equal(code({ ...statement, bitWidth: '8' }, proof), 'INVALID_BIT_WIDTH');
  assert.equal(code(statement, { ...clone(proof), bitWidth: '8' }), 'PROOF_HEADER_MISMATCH');

  // Old v1 statements and proofs are refused by protocol version.
  assert.equal(code({ ...statement, protocol: 'king-zkp-release-policy-1' }, proof), 'PROTOCOL_MISMATCH');
  assert.equal(code(statement, { ...clone(proof), protocol: 'king-zkp-release-policy-1' }), 'PROOF_HEADER_MISMATCH');

  // Options are strict too.
  assert.equal(verifyReleasePolicyProof(statement, proof, { expectedNonce: statement.nonce, debug: true }).code, 'SCHEMA_VIOLATION');
  assert.equal(verify(statement, proof).valid, true);
});

// --------------------------------------------------------------------------------------------
// Finding 2 — expiry and nonce binding
// --------------------------------------------------------------------------------------------

test('F2 freshness: verifier nonce required and matched, replay guard, expiry and future issuance', () => {
  const t0 = Date.parse('2026-12-20T10:00:00.000Z');
  const issuedAt = new Date(t0).toISOString();
  const expiresAt = new Date(t0 + 10 * MIN).toISOString();
  const { statement, witness } = baseInputs({ issuedAt, expiresAt });
  const proof = proveReleasePolicy(statement, witness, { now: t0 + MIN });
  const at = (now, extra = {}) => verifyReleasePolicyProof(statement, proof, { expectedNonce: statement.nonce, now, ...extra });

  assert.equal(at(t0 + 5 * MIN).valid, true);
  assert.equal(verifyReleasePolicyProof(statement, proof, { now: t0 }).code, 'NONCE_REQUIRED');
  assert.equal(verifyReleasePolicyProof(statement, proof).code, 'NONCE_REQUIRED');
  assert.equal(at(t0, { expectedNonce: createVerifierNonce() }).code, 'NONCE_MISMATCH');
  assert.equal(at(t0, { expectedNonce: statement.nonce.toUpperCase() }).code, 'INVALID_OPTIONS');

  assert.equal(at(t0 + 10 * MIN).valid, true); // inclusive end
  assert.equal(at(t0 + 10 * MIN + 1).code, 'EXPIRED');
  assert.equal(at(t0 - 5 * MIN).valid, true); // within default 5 min skew
  assert.equal(at(t0 - 5 * MIN - 1).code, 'NOT_YET_VALID');
  assert.equal(at(t0 - 2 * MIN, { maxClockSkewMs: 60_000 }).code, 'NOT_YET_VALID');
  assert.equal(at(t0, { maxClockSkewMs: ZKP_LIMITS.maxClockSkewMs + 1 }).code, 'INVALID_OPTIONS');
  assert.equal(at(Number.NaN).code, 'INVALID_OPTIONS');

  const seenNonces = new Set();
  assert.equal(at(t0 + MIN, { seenNonces }).valid, true);
  assert.equal(at(t0 + MIN, { seenNonces }).code, 'REPLAYED');
  assert.equal(at(t0 + MIN, { seenNonces: [] }).code, 'INVALID_OPTIONS');
  // A failed verification does not consume the nonce; the next genuine attempt still succeeds once.
  const guard = new Set();
  const bad = clone(proof); bad.openingDiffs.failedTests.z = flipHexChar(bad.openingDiffs.failedTests.z);
  assert.equal(verifyReleasePolicyProof(statement, bad, { expectedNonce: statement.nonce, now: t0 + MIN, seenNonces: guard }).valid, false);
  assert.equal(guard.size, 0);
  assert.equal(at(t0 + MIN, { seenNonces: guard }).valid, true);
  assert.equal(at(t0 + MIN, { seenNonces: guard }).code, 'REPLAYED');

  // The nonce and the validity window are in the Fiat-Shamir transcript: changing any of them, even
  // to values the verifier would accept, invalidates the proof (no transplanting onto a fresh nonce).
  const newNonce = createVerifierNonce();
  const rebound = [
    ['nonce', { ...statement, nonce: newNonce }, newNonce],
    ['expiresAt', { ...statement, expiresAt: new Date(t0 + 20 * MIN).toISOString() }, statement.nonce],
    ['issuedAt', { ...statement, issuedAt: new Date(t0 + MIN).toISOString() }, statement.nonce],
  ];
  for (const [field, st, nonce] of rebound) {
    const res = verifyReleasePolicyProof(st, proof, { expectedNonce: nonce, now: t0 + 2 * MIN });
    assert.equal(res.valid, false, `${field} must be bound into the proof`);
    assert.equal(res.code, 'CHALLENGE_SPLIT_MISMATCH', field);
  }

  // Statement-level window validation.
  expectCode(() => baseInputs({ issuedAt, expiresAt: issuedAt }), 'INVALID_LIFETIME');
  expectCode(() => baseInputs({ issuedAt, expiresAt: new Date(t0 + ZKP_LIMITS.maxLifetimeMs + 1).toISOString() }), 'INVALID_LIFETIME');
  for (const bad of ['2026-02-30T00:00:00.000Z', '2026-12-20T10:00:00Z', '2026-12-20T10:00:00.000+00:00', 1766224800000]) {
    expectCode(() => baseInputs({ issuedAt: bad, expiresAt }), 'INVALID_TIMESTAMP');
  }
  expectCode(() => baseInputs({ nonce: 'abc' }), 'INVALID_NONCE');
  expectCode(() => baseInputs({ nonce: 'A'.repeat(64) }), 'INVALID_NONCE');

  // The prover refuses to prove an expired or future statement.
  expectCode(() => proveReleasePolicy(statement, witness, { now: t0 + 11 * MIN }), 'EXPIRED');
  expectCode(() => proveReleasePolicy(statement, witness, { now: t0 - 6 * MIN }), 'NOT_YET_VALID');

  // Defaults: issuedAt = now, expiresAt = now + 15 min.
  const d = baseInputs();
  assert.equal(Date.parse(d.statement.expiresAt) - Date.parse(d.statement.issuedAt), ZKP_LIMITS.defaultLifetimeMs);
});

// --------------------------------------------------------------------------------------------
// Finding 3 — witness types
// --------------------------------------------------------------------------------------------

test('F3 witness types: no coercion of strings, booleans, fractions, bigints or zero blindings', () => {
  const { statement, witness } = baseInputs();
  const badCounts = ['5', '0x5', true, 5.5, -1, Number.NaN, Infinity, 2 ** 53, 5n, null, undefined, {}, [5]];
  for (const v of badCounts) {
    expectCode(() => proveReleasePolicy(statement, { ...witness, actualApprovals: v }), 'INVALID_WITNESS_TYPE');
    expectCode(() => proveReleasePolicy(statement, { ...witness, actualFailedTests: v }), 'INVALID_WITNESS_TYPE');
  }
  for (const v of [1, '1', Number(witness.approvalsBlinding), scalarToHex(witness.approvalsBlinding), Q, Q + 1n, -1n]) {
    expectCode(() => proveReleasePolicy(statement, { ...witness, approvalsBlinding: v }), 'INVALID_WITNESS_TYPE');
  }
  expectCode(() => proveReleasePolicy(statement, { ...witness, failedTestsBlinding: 0n }), 'WEAK_BLINDING');
  expectCode(() => proveReleasePolicy(statement, null), 'INVALID_WITNESS_TYPE');
  expectCode(() => proveReleasePolicy(statement, [witness]), 'INVALID_WITNESS_TYPE');
  expectCode(() => proveReleasePolicy(statement, { ...witness, extra: 1 }), 'INVALID_WITNESS_TYPE');
  const { failedTestsBlinding, ...partial } = witness;
  assert.equal(typeof failedTestsBlinding, 'bigint');
  expectCode(() => proveReleasePolicy(statement, partial), 'INVALID_WITNESS_TYPE');

  // Same rules at input creation.
  expectCode(() => baseInputs({ actualApprovals: '5' }), 'INVALID_WITNESS_TYPE');
  expectCode(() => baseInputs({ actualFailedTests: 0.5 }), 'INVALID_WITNESS_TYPE');
  expectCode(() => baseInputs({ minApprovals: '2' }), 'INVALID_THRESHOLD');
  expectCode(() => baseInputs({ bitWidth: '8' }), 'INVALID_BIT_WIDTH');
  expectCode(() => baseInputs({ unexpected: true }), 'SCHEMA_VIOLATION');

  // Zero blinding was accepted by baseline 957c595 and made the count recoverable by brute force.
  const cZero = encodeCompressed(pedersenCommit(5n, 0n, H));
  expectCode(() => proveReleasePolicy({ ...statement, approvalsCommitment: cZero }, { ...witness, approvalsBlinding: 0n }), 'WEAK_BLINDING');

  assert.equal(verify(statement, proveReleasePolicy(statement, witness)).valid, true);
});

// --------------------------------------------------------------------------------------------
// Finding 4 — payload limits
// --------------------------------------------------------------------------------------------

test('F4 payload limits: JSON byte limits before parsing, exact lengths before iteration', () => {
  const { statement, witness } = baseInputs({ maxFailedTests: 2, actualFailedTests: 1 });
  const proof = proveReleasePolicy(statement, witness);
  const sJson = JSON.stringify(statement);
  const pJson = JSON.stringify(proof);
  const opts = { expectedNonce: statement.nonce };
  assert.ok(Buffer.byteLength(sJson) < ZKP_LIMITS.maxStatementBytes);
  assert.equal(verifyReleasePolicyProofJson(sJson, pJson, opts).valid, true);

  const bigProof = JSON.stringify({ ...proof, padding: 'A'.repeat(ZKP_LIMITS.maxProofBytes) });
  let t = performance.now();
  assert.equal(verifyReleasePolicyProofJson(sJson, bigProof, opts).code, 'PAYLOAD_TOO_LARGE');
  const huge = 'x'.repeat(16 * 1024 * 1024);
  assert.equal(verifyReleasePolicyProofJson(sJson, huge, opts).code, 'PAYLOAD_TOO_LARGE');
  assert.ok(performance.now() - t < 250, 'oversized payloads must be refused without parsing');
  // Multi-byte characters are counted in UTF-8 bytes, not string length.
  const wide = JSON.stringify({ ...statement, tenantId: 'é'.repeat(ZKP_LIMITS.maxStatementBytes / 2 + 1) });
  assert.ok(wide.length < ZKP_LIMITS.maxStatementBytes * 2);
  assert.equal(verifyReleasePolicyProofJson(wide, pJson, opts).code, 'PAYLOAD_TOO_LARGE');
  assert.equal(verifyReleasePolicyProofJson(JSON.stringify({ ...statement, x: 'A'.repeat(5000) }), pJson, opts).code, 'PAYLOAD_TOO_LARGE');

  // Under the limit, junk is still refused by the schema; baseline 957c595 accepted a 16 MiB junk field.
  assert.equal(verifyReleasePolicyProofJson(sJson, JSON.stringify({ ...proof, padding: 'A'.repeat(1000) }), opts).code, 'SCHEMA_VIOLATION');
  assert.equal(verify(statement, { ...proof, padding: huge }).code, 'SCHEMA_VIOLATION');

  assert.equal(verifyReleasePolicyProofJson(sJson, '{', opts).code, 'MALFORMED_JSON');
  assert.equal(verifyReleasePolicyProofJson(statement, pJson, opts).code, 'MALFORMED_JSON');
  assert.equal(verifyReleasePolicyProofJson(sJson, Buffer.from(pJson), opts).code, 'MALFORMED_JSON');

  // A sparse array claiming 2^31 entries is refused by its length before any enumeration.
  const sparse = clone(proof); sparse.excessApprovalsBits = []; sparse.excessApprovalsBits.length = 2 ** 31;
  t = performance.now();
  assert.equal(verify(statement, sparse).code, 'MALFORMED_PROOF');
  const holey = clone(proof); delete holey.failedSlackBits[3];
  assert.equal(verify(statement, holey).code, 'SCHEMA_VIOLATION');
  assert.ok(performance.now() - t < 250);

  // A maximal (bitWidth = 32) proof fits within the limit and verifies via the JSON path.
  const wideInputs = baseInputs({ bitWidth: 32, minApprovals: 10, actualApprovals: 4_000_000_000, maxFailedTests: 4_294_967_295, actualFailedTests: 7 });
  const wideProof = JSON.stringify(proveReleasePolicy(wideInputs.statement, wideInputs.witness));
  assert.ok(Buffer.byteLength(wideProof) < ZKP_LIMITS.maxProofBytes, `bitWidth 32 proof is ${Buffer.byteLength(wideProof)} bytes`);
  assert.equal(verifyReleasePolicyProofJson(JSON.stringify(wideInputs.statement), wideProof, { expectedNonce: wideInputs.statement.nonce }).valid, true);
  console.log(JSON.stringify({ proofBytesBitWidth32: Buffer.byteLength(wideProof), limit: ZKP_LIMITS.maxProofBytes }));
});

// --------------------------------------------------------------------------------------------
// Finding 5 — immutable, read-once input parsing (Fiat-Shamir TOCTOU forgery)
// --------------------------------------------------------------------------------------------

/** Independent re-implementation of the v2 transcript, used only to build the forgery attempt. */
function hashField(h, label, value) {
  const l = Buffer.from(label, 'utf8'); const v = Buffer.from(String(value), 'utf8'); const n = Buffer.alloc(4);
  n.writeUInt32BE(l.length, 0); h.update(n); h.update(l); n.writeUInt32BE(v.length, 0); h.update(n); h.update(v);
}
function transcript(st, groups, ann) {
  const h = createHash('sha256');
  hashField(h, 'domain', ZKP_PROTOCOL_VERSION); hashField(h, 'curve', CURVE_NAME); hashField(h, 'G', encodeCompressed(G));
  hashField(h, 'H', H_INFO.compressed); hashField(h, 'H_domain', H_INFO.domain); hashField(h, 'H_counter', H_INFO.counter);
  for (const k of ['bitWidth', 'tenantId', 'policyId', 'passportRoot', 'evidenceRoot', 'minApprovals', 'maxFailedTests']) hashField(h, k, st[k]);
  hashField(h, 'C_a', st.approvalsCommitment); hashField(h, 'C_f', st.failedTestsCommitment);
  for (const k of ['nonce', 'issuedAt', 'expiresAt']) hashField(h, k, st[k]);
  for (const [name, es] of groups) {
    hashField(h, `${name}_len`, es.length);
    es.forEach((e, i) => { hashField(h, `${name}[${i}].C`, e.commitment); hashField(h, `${name}[${i}].A0`, e.a0); hashField(h, `${name}[${i}].A1`, e.a1); });
  }
  hashField(h, 'A_a', ann.aA); hashField(h, 'A_f', ann.aF); hashField(h, 'A_s', ann.aS);
  return mod(BigInt(`0x${h.digest('hex')}`), Q);
}
function honestBits(v, k) {
  const bits = []; let sumR = 0n; const pts = [];
  for (let i = 0; i < k; i++) {
    const bit = Number((v >> BigInt(i)) & 1n); const r = randomScalar(); sumR = mod(sumR + (r << BigInt(i)), Q);
    const C = pedersenCommit(BigInt(bit), r, H); const w = randomScalar(); const eS = randomScalar(); const zS = randomScalar();
    const A0 = bit === 0 ? scalarMul(H, w) : pointSub(scalarMul(H, zS), scalarMul(C, eS));
    const A1 = bit === 0 ? pointSub(scalarMul(H, zS), scalarMul(pointSub(C, G), eS)) : scalarMul(H, w);
    bits.push({ bit, r, w, eS, zS, commitment: encodeCompressed(C), a0: encodeCompressed(A0), a1: encodeCompressed(A1) }); pts.push(C);
  }
  return { bits, sumR, pts };
}
function finishBits(p, e) {
  return p.bits.map((b) => {
    const eR = mod(e - b.eS, Q); const zR = mod(b.w + eR * b.r, Q);
    const [e0, e1, z0, z1] = b.bit === 0 ? [eR, b.eS, zR, b.zS] : [b.eS, eR, b.zS, zR];
    return { commitment: b.commitment, a0: b.a0, a1: b.a1, e0: scalarToHex(e0), e1: scalarToHex(e1), z0: scalarToHex(z0), z1: scalarToHex(z1) };
  });
}
/**
 * Builds the attack confirmed against baseline 957c595: a policy-VIOLATING witness (5 failed tests,
 * maxFailedTests 2) whose slack Schnorr announcement is served by a getter, one value to Fiat-Shamir
 * and another to the verification equation.
 */
function buildTocTouForgery() {
  const k = 8; const a = 5n; const f = 5n; const rA = randomScalar(); const rF = randomScalar();
  const { statement } = baseInputs({ maxFailedTests: 2, actualFailedTests: 1 });
  const st = { ...statement, approvalsCommitment: encodeCompressed(pedersenCommit(a, rA, H)), failedTestsCommitment: encodeCompressed(pedersenCommit(f, rF, H)) };
  const pD = honestBits(a - 2n, k); const pF = honestBits(f, k); const pS = honestBits(0n, k);
  const wA = randomScalar(); const wF = randomScalar(); const zS = randomScalar();
  const dummyAS = encodeCompressed(scalarMul(H, randomScalar()));
  const ann = { aA: encodeCompressed(scalarMul(H, wA)), aF: encodeCompressed(scalarMul(H, wF)), aS: dummyAS };
  const e = transcript(st, [['excessApprovalsBits', pD.bits], ['failedTestsBits', pF.bits], ['failedSlackBits', pS.bits]], ann);
  let sumS = INFINITY; pS.pts.forEach((C, i) => { sumS = pointAdd(sumS, scalarMul(C, 1n << BigInt(i))); });
  const targetS = pointSub(pointSub(scalarMul(G, 2n), pedersenCommit(f, rF, H)), sumS);
  const forgedAS = encodeCompressed(pointSub(scalarMul(H, zS), scalarMul(targetS, e)));
  const body = {
    protocol: ZKP_PROTOCOL_VERSION, curve: CURVE_NAME, bitWidth: k,
    excessApprovalsBits: finishBits(pD, e), failedTestsBits: finishBits(pF, e), failedSlackBits: finishBits(pS, e),
  };
  const approvals = { a: ann.aA, z: scalarToHex(mod(wA + e * mod(rA - pD.sumR, Q), Q)) };
  const failedTests = { a: ann.aF, z: scalarToHex(mod(wF + e * mod(rF - pF.sumR, Q), Q)) };
  return { st, body, approvals, failedTests, dummyAS, forgedAS, z: scalarToHex(zS) };
}

test('F5 immutable parsing: getter/Proxy Fiat-Shamir forgery of a violating witness is refused', () => {
  // The attack's transcript replica reproduces the real v2 challenge of an honest proof, so the forgery is faithful.
  {
    const { statement, witness } = baseInputs();
    const p = proveReleasePolicy(statement, witness);
    const e = transcript(statement, [['excessApprovalsBits', p.excessApprovalsBits], ['failedTestsBits', p.failedTestsBits], ['failedSlackBits', p.failedSlackBits]],
      { aA: p.openingDiffs.approvals.a, aF: p.openingDiffs.failedTests.a, aS: p.openingDiffs.failedSlack.a });
    assert.equal(mod(BigInt(`0x${p.failedSlackBits[0].e0}`) + BigInt(`0x${p.failedSlackBits[0].e1}`), Q), e);
  }
  const f = buildTocTouForgery();
  let reads = 0;
  const failedSlack = { get a() { reads += 1; return reads <= 3 ? f.dummyAS : f.forgedAS; }, z: f.z };
  const getterProof = { ...f.body, openingDiffs: { approvals: f.approvals, failedTests: f.failedTests, failedSlack } };
  const res = verify(f.st, getterProof);
  assert.equal(res.valid, false);
  assert.equal(res.code, 'UNSAFE_INPUT');
  assert.equal(reads, 0, 'accessor must never be invoked');

  // Neither value alone verifies once the proof is a plain read-once snapshot: the forgery depended on the TOCTOU.
  for (const a of [f.dummyAS, f.forgedAS]) {
    const plain = { ...f.body, openingDiffs: { approvals: f.approvals, failedTests: f.failedTests, failedSlack: { a, z: f.z } } };
    assert.equal(verify(f.st, plain).valid, false);
  }

  // Proxies (which can lie through traps) are refused at every level.
  const { statement, witness } = baseInputs();
  const proof = proveReleasePolicy(statement, witness);
  assert.equal(verify(new Proxy(statement, {}), proof).code, 'UNSAFE_INPUT');
  assert.equal(verify(statement, new Proxy(clone(proof), {})).code, 'UNSAFE_INPUT');
  const proxBits = clone(proof); proxBits.failedTestsBits = new Proxy(proxBits.failedTestsBits, {});
  assert.equal(verify(statement, proxBits).code, 'UNSAFE_INPUT');
  const proxEntry = clone(proof); proxEntry.failedTestsBits[0] = new Proxy(proxEntry.failedTestsBits[0], {});
  assert.equal(verify(statement, proxEntry).code, 'UNSAFE_INPUT');
  const getterStmt = { ...statement }; Object.defineProperty(getterStmt, 'minApprovals', { get: () => 2, enumerable: true });
  assert.equal(verify(getterStmt, proof).code, 'UNSAFE_INPUT');
  const getterElem = clone(proof); Object.defineProperty(getterElem.excessApprovalsBits, '0', { get: () => proof.excessApprovalsBits[0], enumerable: true });
  assert.equal(verify(statement, getterElem).code, 'UNSAFE_INPUT');
  const hidden = clone(proof); Object.defineProperty(hidden.openingDiffs.approvals, 'z', { value: proof.openingDiffs.approvals.z, enumerable: false });
  assert.equal(verify(statement, hidden).code, 'UNSAFE_INPUT');

  // Outputs are deeply frozen, so a holder cannot mutate them after creation.
  assert.ok(Object.isFrozen(statement) && Object.isFrozen(witness) && Object.isFrozen(proof));
  assert.ok(Object.isFrozen(proof.failedTestsBits[0]) && Object.isFrozen(proof.openingDiffs.approvals));
  assert.throws(() => { statement.minApprovals = 0; }, TypeError);
  assert.throws(() => { proof.openingDiffs.approvals.z = '00'; }, TypeError);
  assert.equal(verify(statement, proof).valid, true);
});

// --------------------------------------------------------------------------------------------
// Finding 6 — randomness handling
// --------------------------------------------------------------------------------------------

test('F6 randomness: bounded sampling, malformed sources and repeated scalars fail closed', () => {
  let calls = 0;
  const zeros = () => { calls += 1; return Buffer.alloc(32); };
  assert.throws(() => randomScalar(zeros), /RNG_FAILURE/);
  assert.equal(calls, RANDOM_SCALAR_MAX_ATTEMPTS);
  assert.throws(() => randomScalar(() => Buffer.alloc(32, 0xff)), /RNG_FAILURE/); // always >= q
  assert.throws(() => randomScalar(() => Buffer.alloc(16, 1)), /RNG_FAILURE/);
  assert.throws(() => randomScalar(() => 'not bytes'), /RNG_FAILURE/);
  const s = randomScalar();
  assert.ok(s >= 1n && s < Q);

  const constant = () => Buffer.alloc(32, 7);
  expectCode(() => baseInputs({ randomSource: constant }), 'RNG_FAILURE');
  expectCode(() => baseInputs({ randomSource: zeros }), 'RNG_FAILURE');
  expectCode(() => baseInputs({ randomSource: 'crypto' }), 'INVALID_OPTIONS');

  const { statement, witness } = baseInputs();
  expectCode(() => proveReleasePolicy(statement, witness, { randomSource: constant }), 'RNG_FAILURE');
  // A source that replays the witness blinding as a nonce is refused too.
  const blindBytes = Buffer.from(scalarToHex(witness.approvalsBlinding), 'hex');
  expectCode(() => proveReleasePolicy(statement, witness, { randomSource: () => Buffer.from(blindBytes) }), 'RNG_FAILURE');
  // A late repetition (after many good draws) is still caught.
  let n = 0; const late = (len) => { n += 1; return n > 20 ? Buffer.alloc(len, 9) : Buffer.from(scalarToHex(BigInt(n) * 7919n + 1n), 'hex'); };
  expectCode(() => proveReleasePolicy(statement, witness, { randomSource: late }), 'RNG_FAILURE');

  // Two honest proofs of the same statement share no announcement or response.
  const p1 = proveReleasePolicy(statement, witness);
  const p2 = proveReleasePolicy(statement, witness);
  const values = (p) => [...p.excessApprovalsBits, ...p.failedTestsBits, ...p.failedSlackBits].flatMap((b) => [b.commitment, b.a0, b.a1, b.z0, b.z1])
    .concat(Object.values(p.openingDiffs).flatMap((o) => [o.a, o.z]));
  const v1 = new Set(values(p1));
  assert.equal(values(p2).filter((v) => v1.has(v)).length, 0);
  assert.equal(verify(statement, p1).valid, true);
  assert.equal(verify(statement, p2).valid, true);
});

// --------------------------------------------------------------------------------------------
// Fail-closed fuzzing and benchmark
// --------------------------------------------------------------------------------------------

test('seeded random single-character damage to proof JSON never verifies and never throws', () => {
  const { statement, witness } = baseInputs({ maxFailedTests: 3, actualFailedTests: 1 });
  const sJson = JSON.stringify(statement);
  const pJson = JSON.stringify(proveReleasePolicy(statement, witness));
  let seed = 0x5eed;
  const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
  const alphabet = '0123456789abcdef"{}[],:xA';
  const codes = new Map();
  for (let i = 0; i < 40; i++) {
    const pos = next() % pJson.length;
    let ch = alphabet[next() % alphabet.length];
    if (ch === pJson[pos]) ch = ch === '0' ? '1' : '0';
    const damaged = pJson.slice(0, pos) + ch + pJson.slice(pos + 1);
    const res = verifyReleasePolicyProofJson(sJson, damaged, { expectedNonce: statement.nonce });
    assert.equal(res.valid, false, `damage at ${pos} accepted`);
    assert.equal(typeof res.code, 'string');
    codes.set(res.code, (codes.get(res.code) ?? 0) + 1);
  }
  assert.ok(!codes.has('INTERNAL_ERROR'), JSON.stringify([...codes]));
  console.log(JSON.stringify({ fuzzCases: 40, rejectionCodes: Object.fromEntries(codes) }));
});

test('measured proof generation, verification time, proof size, and memory usage (10 trials, bitWidth=8)', () => {
  const { statement, witness } = baseInputs({ minApprovals: 2, maxFailedTests: 2, actualApprovals: 5, actualFailedTests: 1 });
  const opts = { expectedNonce: statement.nonce };
  const sJson = JSON.stringify(statement);
  const proveMs = [];
  const verifyMs = [];
  const verifyJsonMs = [];
  let proofBytes = 0;

  const warm = proveReleasePolicy(statement, witness);
  assert.equal(verifyReleasePolicyProof(statement, warm, opts).valid, true);

  const memBefore = process.memoryUsage();
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    const proof = proveReleasePolicy(statement, witness);
    const t1 = performance.now();
    const res = verifyReleasePolicyProof(statement, proof, opts);
    const t2 = performance.now();
    const pJson = JSON.stringify(proof);
    const t3 = performance.now();
    const resJson = verifyReleasePolicyProofJson(sJson, pJson, opts);
    const t4 = performance.now();
    assert.equal(res.valid, true);
    assert.equal(resJson.valid, true);
    proveMs.push(t1 - t0);
    verifyMs.push(t2 - t1);
    verifyJsonMs.push(t4 - t3);
    proofBytes = Buffer.byteLength(pJson, 'utf8');
  }
  const memAfter = process.memoryUsage();
  const stats = (arr) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const mean = arr.reduce((x, y) => x + y, 0) / arr.length;
    return {
      min: Number(sorted[0].toFixed(2)),
      p50: Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)),
      mean: Number(mean.toFixed(2)),
      max: Number(sorted.at(-1).toFixed(2)),
    };
  };
  console.log(JSON.stringify({
    benchmark: 'zkp-release-policy-v2-bitWidth-8-10-trials',
    proofJsonBytes: proofBytes,
    statementJsonBytes: Buffer.byteLength(sJson, 'utf8'),
    proveMs: stats(proveMs),
    verifyMs: stats(verifyMs),
    verifyJsonMs: stats(verifyJsonMs),
    rssMbBefore: Number((memBefore.rss / (1024 * 1024)).toFixed(2)),
    rssMbAfter: Number((memAfter.rss / (1024 * 1024)).toFixed(2)),
    heapUsedMbBefore: Number((memBefore.heapUsed / (1024 * 1024)).toFixed(2)),
    heapUsedMbAfter: Number((memAfter.heapUsed / (1024 * 1024)).toFixed(2)),
  }, null, 2));
});
