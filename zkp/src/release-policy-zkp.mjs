/**
 * Genuine Non-Interactive Zero-Knowledge Proof (NIZK) prototype for release-policy compliance.
 *
 * Established proof system (NO hash-only tricks, NO signatures, NO Lean/Z3 substitution):
 *   - Pedersen commitments (Pedersen, CRYPTO 1991) on secp256k1 with NUMS generator H (transparent; no trusted setup)
 *   - Cramer-Damgård-Schoenmakers (CDS) 1-out-of-2 Sigma OR-proofs (CRYPTO 1994) for bit commitments b ∈ {0, 1}
 *   - Schnorr proofs of discrete-log knowledge (CRYPTO 1989 / JoC 1991) for homomorphic opening differences
 *   - Single simultaneous Fiat-Shamir transform (CRYPTO 1986) using length-prefixed SHA-256
 *
 * Proven release-policy statement (private witness kept secret):
 *   There exist private integers (a, f) and blindings (r_a, r_f) such that:
 *     1. C_a = a*G + r_a*H  and  C_f = f*G + r_f*H
 *     2. a - T ∈ [0, 2^k - 1]   ==>  a >= T  (meets minimum independent approval threshold)
 *     3. f ∈ [0, 2^k - 1]       ==>  f >= 0  (eliminates modular wrap-around!)
 *     4. F_max - f ∈ [0, 2^k - 1] ==> f <= F_max (within failed-test budget)
 *
 * Protocol v2 hardening (input boundary only; the relations and equations above are unchanged):
 *   - Strict schemas: exact key sets for statement, proof, bit entries, opening proofs, witness and options.
 *   - Freshness: a verifier-chosen 32-byte nonce plus issuedAt / expiresAt are part of the statement and of
 *     the Fiat-Shamir transcript; the verifier must supply the expected nonce and checks the validity window.
 *   - Witness types: counts are safe non-negative JS integers (no string / boolean coercion); blindings are
 *     bigints in [1, q - 1] (a zero blinding would make the commitment non-hiding).
 *   - Payload limits: byte limits for the JSON entry point; exact array lengths are checked before iteration.
 *   - Immutable parsing: every input is read exactly once from own data properties of plain objects/arrays
 *     (accessors, proxies and exotic prototypes are refused) into a frozen snapshot; all later steps use it.
 *   - Randomness: bounded rejection sampling, per-proof uniqueness of every fresh scalar, fail closed on RNG faults.
 *
 * Security notice:
 *   - Classical security only (ECDLP on secp256k1 + SHA-256 Random Oracle Model).
 *   - NOT quantum-resistant (Shor's algorithm breaks ECDLP).
 *   - Local isolated prototype only; variable-time BigInt math is not side-channel hardened.
 *   - Does NOT attest that private inputs originated truthfully from Jira/GitHub, and the context roots
 *     (passportRoot, evidenceRoot) are bound into the proof but NOT checked against any trusted source.
 */
import { createHash, randomBytes } from 'node:crypto';
import { types } from 'node:util';
import {
  CURVE_NAME,
  decodeCompressed,
  encodeCompressed,
  G,
  H,
  H_INFO,
  hexToScalar,
  INFINITY,
  mod,
  pedersenCommit,
  pointAdd,
  pointEquals,
  pointSub,
  Q,
  randomScalar,
  scalarMul,
  scalarToHex,
} from './secp256k1.mjs';

export const ZKP_PROTOCOL_VERSION = 'king-zkp-release-policy-2';
export const DEFAULT_BIT_WIDTH = 8;
export const MAX_BIT_WIDTH = 32;

export const ZKP_LIMITS = Object.freeze({
  /** Largest accepted statement JSON (UTF-8 bytes). A maximal valid statement is well under 1 KiB. */
  maxStatementBytes: 4 * 1024,
  /** Largest accepted proof JSON (UTF-8 bytes). A bitWidth = 32 proof is about 52 KiB. */
  maxProofBytes: 64 * 1024,
  /** Longest allowed validity window (expiresAt - issuedAt). */
  maxLifetimeMs: 24 * 60 * 60 * 1000,
  /** Default validity window used by createReleasePolicyInputs when expiresAt is omitted. */
  defaultLifetimeMs: 15 * 60 * 1000,
  /** Largest tolerated clock skew for an issuedAt in the verifier's future. */
  maxClockSkewMs: 5 * 60 * 1000,
});

const HEX64 = /^[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9_.:@/#+-]{1,128}$/;
const ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const STATEMENT_KEYS = Object.freeze([
  'protocol', 'curve', 'generatorH', 'bitWidth', 'tenantId', 'policyId', 'passportRoot', 'evidenceRoot',
  'minApprovals', 'maxFailedTests', 'approvalsCommitment', 'failedTestsCommitment', 'nonce', 'issuedAt', 'expiresAt',
]);
const PROOF_KEYS = Object.freeze([
  'protocol', 'curve', 'bitWidth', 'excessApprovalsBits', 'failedTestsBits', 'failedSlackBits', 'openingDiffs',
]);
const BIT_KEYS = Object.freeze(['commitment', 'a0', 'a1', 'e0', 'e1', 'z0', 'z1']);
const OPENING_KEYS = Object.freeze(['approvals', 'failedTests', 'failedSlack']);
const SCHNORR_KEYS = Object.freeze(['a', 'z']);
const WITNESS_KEYS = Object.freeze(['actualApprovals', 'approvalsBlinding', 'actualFailedTests', 'failedTestsBlinding']);
const INPUT_REQUIRED = Object.freeze([
  'tenantId', 'policyId', 'passportRoot', 'evidenceRoot', 'minApprovals', 'maxFailedTests',
  'actualApprovals', 'actualFailedTests', 'nonce',
]);
const INPUT_OPTIONAL = Object.freeze(['bitWidth', 'issuedAt', 'expiresAt', 'randomSource']);
const VERIFY_OPTIONS = Object.freeze(['expectedNonce', 'now', 'maxClockSkewMs', 'seenNonces']);
const PROVE_OPTIONS = Object.freeze(['now', 'randomSource']);
const BIT_GROUPS = Object.freeze(['excessApprovalsBits', 'failedTestsBits', 'failedSlackBits']);

/** Error carrying a stable machine-readable code; the message starts with the code. */
export class ZkpError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = 'ZkpError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new ZkpError(code, message); };

// ---------------------------------------------------------------------------------------------
// Immutable, strict, read-once parsing
// ---------------------------------------------------------------------------------------------

/**
 * Reads a plain record exactly once. Only own, enumerable data properties with string keys are
 * accepted; accessors, proxies, symbols, non-plain prototypes, unknown and missing keys are refused.
 */
function readRecord(value, required, optional, path) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('MALFORMED_INPUT', `${path} must be a plain object.`);
  }
  if (types.isProxy(value)) fail('UNSAFE_INPUT', `${path} must not be a Proxy.`);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail('UNSAFE_INPUT', `${path} must be a plain object.`);
  const keys = Reflect.ownKeys(value);
  if (keys.length > required.length + optional.length) {
    fail('SCHEMA_VIOLATION', `${path} has unexpected fields.`);
  }
  const out = {};
  for (const key of keys) {
    if (typeof key !== 'string') fail('SCHEMA_VIOLATION', `${path} must not have symbol keys.`);
    if (!required.includes(key) && !optional.includes(key)) {
      fail('SCHEMA_VIOLATION', `${path} has unknown field "${key.slice(0, 64)}".`);
    }
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !('value' in d) || !d.enumerable) {
      fail('UNSAFE_INPUT', `${path}.${key} must be an enumerable data property (accessors are refused).`);
    }
    out[key] = d.value;
  }
  for (const key of required) {
    if (!Object.hasOwn(out, key)) fail('SCHEMA_VIOLATION', `${path} is missing field "${key}".`);
  }
  return out;
}

/** Reads a dense array of exactly `length` elements once; length is checked before enumerating keys. */
function readArray(value, length, path) {
  if (!Array.isArray(value)) fail('MALFORMED_PROOF', `${path} must be an array.`);
  if (types.isProxy(value)) fail('UNSAFE_INPUT', `${path} must not be a Proxy.`);
  if (Object.getPrototypeOf(value) !== Array.prototype) fail('UNSAFE_INPUT', `${path} must be a plain array.`);
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (lengthDescriptor.value !== length) {
    fail('MALFORMED_PROOF', `${path} must contain exactly ${length} bit proofs.`);
  }
  if (Reflect.ownKeys(value).length !== length + 1) fail('SCHEMA_VIOLATION', `${path} has extra properties.`);
  const out = [];
  for (let i = 0; i < length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !('value' in d)) fail('UNSAFE_INPUT', `${path}[${i}] must be a data element (holes and accessors are refused).`);
    out.push(d.value);
  }
  return out;
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

function parseTimestamp(value, field) {
  if (typeof value !== 'string' || !ISO_MS.test(value)) {
    fail('INVALID_TIMESTAMP', `${field} must be a canonical UTC timestamp (YYYY-MM-DDTHH:MM:SS.sssZ).`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) {
    fail('INVALID_TIMESTAMP', `${field} is not a real calendar instant.`);
  }
  return ms;
}

function parseUint(value, max, code, field) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
    fail(code, `${field} must be an integer in [0, ${max}].`);
  }
  return value;
}

/** Parses and validates a public statement into a frozen snapshot plus decoded points. */
function parseStatement(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail('MALFORMED_STATEMENT', 'Public statement must be an object.');
  }
  const s = readRecord(input, STATEMENT_KEYS, [], 'statement');
  if (s.protocol !== ZKP_PROTOCOL_VERSION) fail('PROTOCOL_MISMATCH', `Unsupported protocol "${String(s.protocol).slice(0, 64)}".`);
  if (s.curve !== CURVE_NAME) fail('CURVE_MISMATCH', `Unsupported curve "${String(s.curve).slice(0, 64)}".`);
  if (s.generatorH !== H_INFO.compressed) fail('GENERATOR_MISMATCH', 'Generator H does not match the canonical NUMS point.');
  const k = s.bitWidth;
  if (typeof k !== 'number' || !Number.isSafeInteger(k) || k < 1 || k > MAX_BIT_WIDTH) {
    fail('INVALID_BIT_WIDTH', `bitWidth must be an integer in [1, ${MAX_BIT_WIDTH}].`);
  }
  if (typeof s.tenantId !== 'string' || !SAFE_ID.test(s.tenantId)) fail('INVALID_TENANT', 'Invalid tenantId in statement.');
  if (typeof s.policyId !== 'string' || !SAFE_ID.test(s.policyId)) fail('INVALID_POLICY', 'Invalid policyId in statement.');
  if (typeof s.passportRoot !== 'string' || !HEX64.test(s.passportRoot)) {
    fail('INVALID_PASSPORT_ROOT', 'passportRoot must be a 64-char lowercase SHA-256 hex string.');
  }
  if (typeof s.evidenceRoot !== 'string' || !HEX64.test(s.evidenceRoot)) {
    fail('INVALID_EVIDENCE_ROOT', 'evidenceRoot must be a 64-char lowercase SHA-256 hex string.');
  }
  const maxVal = 2 ** k - 1; // exact for k <= 32
  parseUint(s.minApprovals, maxVal, 'INVALID_THRESHOLD', 'minApprovals');
  parseUint(s.maxFailedTests, maxVal, 'INVALID_THRESHOLD', 'maxFailedTests');
  if (typeof s.nonce !== 'string' || !HEX64.test(s.nonce)) fail('INVALID_NONCE', 'nonce must be 64 lowercase hex characters (32 bytes).');
  const issuedAtMs = parseTimestamp(s.issuedAt, 'issuedAt');
  const expiresAtMs = parseTimestamp(s.expiresAt, 'expiresAt');
  if (expiresAtMs <= issuedAtMs) fail('INVALID_LIFETIME', 'expiresAt must be after issuedAt.');
  if (expiresAtMs - issuedAtMs > ZKP_LIMITS.maxLifetimeMs) {
    fail('INVALID_LIFETIME', `Validity window exceeds ${ZKP_LIMITS.maxLifetimeMs} ms.`);
  }
  const cA = decodeCompressed(s.approvalsCommitment);
  const cF = decodeCompressed(s.failedTestsCommitment);
  if (!cA || !cF) fail('INVALID_COMMITMENT', 'Statement commitment point is invalid or non-canonical.');
  return { fields: Object.freeze(s), cA, cF, bitWidth: k, issuedAtMs, expiresAtMs };
}

function parseBitEntry(value, path) {
  const e = readRecord(value, BIT_KEYS, [], path);
  const C = decodeCompressed(e.commitment);
  const A0 = decodeCompressed(e.a0);
  const A1 = decodeCompressed(e.a1);
  if (!C || !A0 || !A1) fail('INVALID_PROOF_POINT', `${path} contains an invalid, off-curve, non-canonical, or infinity point.`);
  const e0 = hexToScalar(e.e0);
  const e1 = hexToScalar(e.e1);
  const z0 = hexToScalar(e.z0);
  const z1 = hexToScalar(e.z1);
  if (e0 === null || e1 === null || z0 === null || z1 === null) {
    fail('INVALID_PROOF_SCALAR', `${path} contains a non-canonical or out-of-range scalar.`);
  }
  return Object.freeze({ hex: Object.freeze(e), C, A0, A1, e0, e1, z0, z1 });
}

function parseSchnorr(value, path) {
  const s = readRecord(value, SCHNORR_KEYS, [], path);
  const A = decodeCompressed(s.a);
  const z = hexToScalar(s.z);
  if (!A) fail('INVALID_PROOF_POINT', `${path}.a is an invalid point.`);
  if (z === null) fail('INVALID_PROOF_SCALAR', `${path}.z is a non-canonical or out-of-range scalar.`);
  return Object.freeze({ hex: Object.freeze(s), A, z });
}

/** Parses a proof into a frozen snapshot of decoded points and scalars (each input field read once). */
function parseProof(input, bitWidth) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) fail('MALFORMED_PROOF', 'Proof must be an object.');
  const p = readRecord(input, PROOF_KEYS, [], 'proof');
  if (p.protocol !== ZKP_PROTOCOL_VERSION || p.curve !== CURVE_NAME || p.bitWidth !== bitWidth) {
    fail('PROOF_HEADER_MISMATCH', 'Proof protocol, curve, or bitWidth does not match statement.');
  }
  const groups = {};
  for (const name of BIT_GROUPS) {
    groups[name] = Object.freeze(readArray(p[name], bitWidth, `proof.${name}`).map((v, i) => parseBitEntry(v, `${name}[${i}]`)));
  }
  const o = readRecord(p.openingDiffs, OPENING_KEYS, [], 'proof.openingDiffs');
  const openings = Object.freeze({
    approvals: parseSchnorr(o.approvals, 'openingDiffs.approvals'),
    failedTests: parseSchnorr(o.failedTests, 'openingDiffs.failedTests'),
    failedSlack: parseSchnorr(o.failedSlack, 'openingDiffs.failedSlack'),
  });
  return Object.freeze({ groups: Object.freeze(groups), openings });
}

function parseWitness(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_WITNESS_TYPE', 'Witness must be an object.');
  let w;
  try {
    w = readRecord(input, WITNESS_KEYS, [], 'witness');
  } catch (err) {
    fail('INVALID_WITNESS_TYPE', err.message);
  }
  for (const key of ['actualApprovals', 'actualFailedTests']) {
    if (typeof w[key] !== 'number' || !Number.isSafeInteger(w[key]) || w[key] < 0) {
      fail('INVALID_WITNESS_TYPE', `${key} must be a non-negative safe integer of type number.`);
    }
  }
  for (const key of ['approvalsBlinding', 'failedTestsBlinding']) {
    if (typeof w[key] !== 'bigint' || w[key] < 0n || w[key] >= Q) {
      fail('INVALID_WITNESS_TYPE', `${key} must be a bigint scalar in [1, q - 1].`);
    }
    if (w[key] === 0n) fail('WEAK_BLINDING', `${key} must not be zero (the commitment would not hide the value).`);
  }
  return Object.freeze(w);
}

function parseOptions(input, allowed, path) {
  if (input === undefined) return {};
  return readRecord(input, [], allowed, path);
}

// ---------------------------------------------------------------------------------------------
// Randomness
// ---------------------------------------------------------------------------------------------

/**
 * Per-proof fresh-scalar source. Every scalar drawn for one proof (and the witness blindings) must
 * be distinct: a repeated Schnorr/CDS nonce under two challenges reveals the blinding difference,
 * so any repetition is treated as a broken generator and the proof is refused.
 */
function freshScalarSource(source, reserved = []) {
  if (typeof source !== 'function') fail('INVALID_OPTIONS', 'randomSource must be a function.');
  const seen = new Set(reserved);
  return () => {
    let n;
    try {
      n = randomScalar(source);
    } catch (err) {
      fail('RNG_FAILURE', err.message.replace(/^RNG_FAILURE: /, ''));
    }
    if (seen.has(n)) fail('RNG_FAILURE', 'random source repeated a scalar within one proof.');
    seen.add(n);
    return n;
  };
}

/** Fresh 32-byte verifier challenge (lowercase hex) to place in the statement before proving. */
export function createVerifierNonce() {
  return randomBytes(32).toString('hex');
}

// ---------------------------------------------------------------------------------------------
// Fiat-Shamir
// ---------------------------------------------------------------------------------------------

/** Length-prefixed canonical update to prevent concatenation ambiguity in Fiat-Shamir. */
function hashField(hash, label, value) {
  const labelBuf = Buffer.from(label, 'utf8');
  const valueBuf = Buffer.from(String(value), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(labelBuf.length, 0);
  hash.update(len);
  hash.update(labelBuf);
  len.writeUInt32BE(valueBuf.length, 0);
  hash.update(len);
  hash.update(valueBuf);
}

function computeChallenge(fields, bitGroups, schnorrAnnouncements) {
  const h = createHash('sha256');
  hashField(h, 'domain', ZKP_PROTOCOL_VERSION);
  hashField(h, 'curve', CURVE_NAME);
  hashField(h, 'G', encodeCompressed(G));
  hashField(h, 'H', H_INFO.compressed);
  hashField(h, 'H_domain', H_INFO.domain);
  hashField(h, 'H_counter', H_INFO.counter);
  hashField(h, 'bitWidth', fields.bitWidth);
  hashField(h, 'tenantId', fields.tenantId);
  hashField(h, 'policyId', fields.policyId);
  hashField(h, 'passportRoot', fields.passportRoot);
  hashField(h, 'evidenceRoot', fields.evidenceRoot);
  hashField(h, 'minApprovals', fields.minApprovals);
  hashField(h, 'maxFailedTests', fields.maxFailedTests);
  hashField(h, 'C_a', fields.approvalsCommitment);
  hashField(h, 'C_f', fields.failedTestsCommitment);
  hashField(h, 'nonce', fields.nonce);
  hashField(h, 'issuedAt', fields.issuedAt);
  hashField(h, 'expiresAt', fields.expiresAt);

  for (const [name, entries] of bitGroups) {
    hashField(h, `${name}_len`, entries.length);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      hashField(h, `${name}[${i}].C`, e.commitment);
      hashField(h, `${name}[${i}].A0`, e.a0);
      hashField(h, `${name}[${i}].A1`, e.a1);
    }
  }
  hashField(h, 'A_a', schnorrAnnouncements.aA);
  hashField(h, 'A_f', schnorrAnnouncements.aF);
  hashField(h, 'A_s', schnorrAnnouncements.aS);
  const digest = h.digest();
  return mod(BigInt(`0x${digest.toString('hex')}`), Q);
}

// ---------------------------------------------------------------------------------------------
// Prover
// ---------------------------------------------------------------------------------------------

/**
 * Helper creating Pedersen commitments and the corresponding public statement + private witness.
 * The witness MUST stay strictly on the prover side and is never included in the proof.
 * `nonce` is the verifier's challenge (see createVerifierNonce); `issuedAt` defaults to now and
 * `expiresAt` to issuedAt + ZKP_LIMITS.defaultLifetimeMs.
 */
export function createReleasePolicyInputs(input) {
  const i = readRecord(input, INPUT_REQUIRED, INPUT_OPTIONAL, 'inputs');
  const bitWidth = Object.hasOwn(i, 'bitWidth') ? i.bitWidth : DEFAULT_BIT_WIDTH;
  if (typeof bitWidth !== 'number' || !Number.isSafeInteger(bitWidth) || bitWidth < 1 || bitWidth > MAX_BIT_WIDTH) {
    fail('INVALID_BIT_WIDTH', `bitWidth must be in [1, ${MAX_BIT_WIDTH}].`);
  }
  const maxVal = 2 ** bitWidth - 1;
  parseUint(i.minApprovals, maxVal, 'INVALID_THRESHOLD', 'minApprovals');
  parseUint(i.maxFailedTests, maxVal, 'INVALID_THRESHOLD', 'maxFailedTests');
  for (const key of ['actualApprovals', 'actualFailedTests']) {
    if (typeof i[key] !== 'number' || !Number.isSafeInteger(i[key]) || i[key] < 0) {
      fail('INVALID_WITNESS_TYPE', `${key} must be a non-negative safe integer of type number.`);
    }
  }
  const issuedAt = Object.hasOwn(i, 'issuedAt') ? i.issuedAt : new Date().toISOString();
  const issuedAtMs = parseTimestamp(issuedAt, 'issuedAt');
  const expiresAt = Object.hasOwn(i, 'expiresAt')
    ? i.expiresAt
    : new Date(issuedAtMs + ZKP_LIMITS.defaultLifetimeMs).toISOString();

  const fresh = freshScalarSource(Object.hasOwn(i, 'randomSource') ? i.randomSource : randomBytes);
  const approvalsBlinding = fresh();
  const failedTestsBlinding = fresh();
  const cA = pedersenCommit(BigInt(i.actualApprovals), approvalsBlinding, H);
  const cF = pedersenCommit(BigInt(i.actualFailedTests), failedTestsBlinding, H);

  const statement = {
    protocol: ZKP_PROTOCOL_VERSION,
    curve: CURVE_NAME,
    generatorH: H_INFO.compressed,
    bitWidth,
    tenantId: i.tenantId,
    policyId: i.policyId,
    passportRoot: i.passportRoot,
    evidenceRoot: i.evidenceRoot,
    minApprovals: i.minApprovals,
    maxFailedTests: i.maxFailedTests,
    approvalsCommitment: encodeCompressed(cA),
    failedTestsCommitment: encodeCompressed(cF),
    nonce: i.nonce,
    issuedAt,
    expiresAt,
  };
  parseStatement(statement); // throws ZkpError with a stable code on any invalid public field

  const witness = Object.freeze({
    actualApprovals: i.actualApprovals,
    approvalsBlinding,
    actualFailedTests: i.actualFailedTests,
    failedTestsBlinding,
  });
  return { statement: deepFreeze(statement), witness };
}

/** Step 1 of bit-vector proof: generate bit commitments and CDS first-round announcements. */
function prepareBitRange(valueBigInt, bitWidth, fresh) {
  const bits = [];
  let sumR = 0n;
  for (let i = 0; i < bitWidth; i++) {
    const bit = Number((valueBigInt >> BigInt(i)) & 1n);
    const r = fresh();
    sumR = mod(sumR + (r << BigInt(i)), Q);
    const C = pedersenCommit(BigInt(bit), r, H);
    if (C === INFINITY) throw new Error('Degenerate commitment encountered.');
    const P1 = pointSub(C, G);
    const w = fresh();
    if (bit === 0) {
      const e1 = fresh();
      const z1 = fresh();
      const A0 = scalarMul(H, w);
      const A1 = pointSub(scalarMul(H, z1), scalarMul(P1, e1));
      if (A0 === INFINITY || A1 === INFINITY) throw new Error('Degenerate CDS announcement.');
      bits.push({ bit, r, w, eSim: e1, zSim: z1, commitment: encodeCompressed(C), a0: encodeCompressed(A0), a1: encodeCompressed(A1) });
    } else {
      const e0 = fresh();
      const z0 = fresh();
      const A0 = pointSub(scalarMul(H, z0), scalarMul(C, e0));
      const A1 = scalarMul(H, w);
      if (A0 === INFINITY || A1 === INFINITY) throw new Error('Degenerate CDS announcement.');
      bits.push({ bit, r, w, eSim: e0, zSim: z0, commitment: encodeCompressed(C), a0: encodeCompressed(A0), a1: encodeCompressed(A1) });
    }
  }
  return { bits, sumR };
}

/** Step 2 of bit-vector proof: finalize CDS responses under the global Fiat-Shamir challenge. */
function finalizeBitRange(prepared, challenge) {
  return prepared.bits.map((b) => {
    if (b.bit === 0) {
      const e0 = mod(challenge - b.eSim, Q);
      const z0 = mod(b.w + e0 * b.r, Q);
      return {
        commitment: b.commitment,
        a0: b.a0,
        a1: b.a1,
        e0: scalarToHex(e0),
        e1: scalarToHex(b.eSim),
        z0: scalarToHex(z0),
        z1: scalarToHex(b.zSim),
      };
    }
    const e1 = mod(challenge - b.eSim, Q);
    const z1 = mod(b.w + e1 * b.r, Q);
    return {
      commitment: b.commitment,
      a0: b.a0,
      a1: b.a1,
      e0: scalarToHex(b.eSim),
      e1: scalarToHex(e1),
      z0: scalarToHex(b.zSim),
      z1: scalarToHex(z1),
    };
  });
}

/**
 * Generates a genuine NIZK proof for the release-policy claim.
 * Fails closed (throws ZkpError) if the inputs are malformed, the statement is outside its validity
 * window, the witness violates the policy, or it does not open the public commitments.
 * Options: `now` (ms, default Date.now()), `randomSource` (testing only; must be a CSPRNG).
 */
export function proveReleasePolicy(statementInput, witnessInput, optionsInput) {
  const options = parseOptions(optionsInput, PROVE_OPTIONS, 'options');
  const now = Object.hasOwn(options, 'now') ? options.now : Date.now();
  if (typeof now !== 'number' || !Number.isFinite(now)) fail('INVALID_OPTIONS', 'now must be a finite number of milliseconds.');
  const { fields, cA, cF, bitWidth, issuedAtMs, expiresAtMs } = parseStatement(statementInput);
  if (now > expiresAtMs) fail('EXPIRED', 'Statement validity window has ended; request a fresh nonce.');
  if (issuedAtMs > now + ZKP_LIMITS.maxClockSkewMs) fail('NOT_YET_VALID', 'Statement issuedAt is in the future.');
  const witness = parseWitness(witnessInput);

  const a = BigInt(witness.actualApprovals);
  const f = BigInt(witness.actualFailedTests);
  const rA = witness.approvalsBlinding;
  const rF = witness.failedTestsBlinding;
  const T = BigInt(fields.minApprovals);
  const Fmax = BigInt(fields.maxFailedTests);
  const maxRange = (1n << BigInt(bitWidth)) - 1n;

  if (!pointEquals(pedersenCommit(a, rA, H), cA)) {
    fail('WITNESS_COMMITMENT_MISMATCH', 'approvals witness does not open approvalsCommitment.');
  }
  if (!pointEquals(pedersenCommit(f, rF, H), cF)) {
    fail('WITNESS_COMMITMENT_MISMATCH', 'failedTests witness does not open failedTestsCommitment.');
  }
  const d = a - T;
  if (d < 0n || d > maxRange) {
    fail('INVALID_WITNESS', `actualApprovals violates threshold [${T}, ${T + maxRange}].`);
  }
  if (f < 0n || f > maxRange) {
    fail('INVALID_WITNESS', `actualFailedTests outside range [0, ${maxRange}].`);
  }
  const s = Fmax - f;
  if (s < 0n || s > maxRange) {
    fail('INVALID_WITNESS', `actualFailedTests exceeds maxFailedTests (${Fmax}).`);
  }

  const source = Object.hasOwn(options, 'randomSource') ? options.randomSource : randomBytes;
  for (let attempt = 0; attempt < 5; attempt++) {
    const fresh = freshScalarSource(source, [rA, rF]);
    const prepD = prepareBitRange(d, bitWidth, fresh);
    const prepF = prepareBitRange(f, bitWidth, fresh);
    const prepS = prepareBitRange(s, bitWidth, fresh);

    // Homomorphic opening differences (all must be pure multiples of H).
    const deltaRA = mod(rA - prepD.sumR, Q);
    const deltaRF = mod(rF - prepF.sumR, Q);
    const deltaRS = mod(-(rF + prepS.sumR), Q);

    const wA = fresh();
    const wF = fresh();
    const wS = fresh();
    const AA = scalarMul(H, wA);
    const AF = scalarMul(H, wF);
    const AS = scalarMul(H, wS);
    if (AA === INFINITY || AF === INFINITY || AS === INFINITY) continue;

    const schnorrAnnouncements = {
      aA: encodeCompressed(AA),
      aF: encodeCompressed(AF),
      aS: encodeCompressed(AS),
    };
    const e = computeChallenge(
      fields,
      [['excessApprovalsBits', prepD.bits], ['failedTestsBits', prepF.bits], ['failedSlackBits', prepS.bits]],
      schnorrAnnouncements,
    );
    if (e === 0n) continue;

    return deepFreeze({
      protocol: ZKP_PROTOCOL_VERSION,
      curve: CURVE_NAME,
      bitWidth,
      excessApprovalsBits: finalizeBitRange(prepD, e),
      failedTestsBits: finalizeBitRange(prepF, e),
      failedSlackBits: finalizeBitRange(prepS, e),
      openingDiffs: {
        approvals: { a: schnorrAnnouncements.aA, z: scalarToHex(mod(wA + e * deltaRA, Q)) },
        failedTests: { a: schnorrAnnouncements.aF, z: scalarToHex(mod(wF + e * deltaRF, Q)) },
        failedSlack: { a: schnorrAnnouncements.aS, z: scalarToHex(mod(wS + e * deltaRS, Q)) },
      },
    });
  }
  fail('DEGENERATE_CHALLENGE', 'Failed to generate non-degenerate Fiat-Shamir challenge.');
}

// ---------------------------------------------------------------------------------------------
// Verifier
// ---------------------------------------------------------------------------------------------

function verifyBitGroup(entries, challenge, label) {
  let weightedSum = INFINITY;
  for (let i = 0; i < entries.length; i++) {
    const { C, A0, A1, e0, e1, z0, z1 } = entries[i];
    if (mod(e0 + e1, Q) !== challenge) {
      return { ok: false, code: 'CHALLENGE_SPLIT_MISMATCH', message: `${label}[${i}] CDS challenges do not sum to the Fiat-Shamir challenge.` };
    }
    // Branch 0: z0*H == A0 + e0*C
    if (!pointEquals(scalarMul(H, z0), pointAdd(A0, scalarMul(C, e0)))) {
      return { ok: false, code: 'BIT_PROOF_INVALID', message: `${label}[${i}] branch 0 failed verification.` };
    }
    // Branch 1: z1*H == A1 + e1*(C - G)
    if (!pointEquals(scalarMul(H, z1), pointAdd(A1, scalarMul(pointSub(C, G), e1)))) {
      return { ok: false, code: 'BIT_PROOF_INVALID', message: `${label}[${i}] branch 1 failed verification.` };
    }
    weightedSum = pointAdd(weightedSum, scalarMul(C, 1n << BigInt(i)));
  }
  return { ok: true, weightedSum };
}

function verifySchnorr(targetPoint, entry, challenge, label) {
  if (!pointEquals(scalarMul(H, entry.z), pointAdd(entry.A, scalarMul(targetPoint, challenge)))) {
    return { ok: false, code: 'OPENING_DIFF_INVALID', message: `Schnorr opening-difference proof failed for ${label}.` };
  }
  return { ok: true };
}

function verifyParsed(statementInput, proofInput, optionsInput) {
  const options = parseOptions(optionsInput, VERIFY_OPTIONS, 'options');
  if (!Object.hasOwn(options, 'expectedNonce')) {
    fail('NONCE_REQUIRED', 'Verifier must supply the nonce it issued (options.expectedNonce).');
  }
  const expectedNonce = options.expectedNonce;
  if (typeof expectedNonce !== 'string' || !HEX64.test(expectedNonce)) fail('INVALID_OPTIONS', 'expectedNonce must be 64 lowercase hex characters.');
  const now = Object.hasOwn(options, 'now') ? options.now : Date.now();
  if (typeof now !== 'number' || !Number.isFinite(now)) fail('INVALID_OPTIONS', 'now must be a finite number of milliseconds.');
  const skew = Object.hasOwn(options, 'maxClockSkewMs') ? options.maxClockSkewMs : ZKP_LIMITS.maxClockSkewMs;
  parseUint(skew, ZKP_LIMITS.maxClockSkewMs, 'INVALID_OPTIONS', 'maxClockSkewMs');
  const seen = Object.hasOwn(options, 'seenNonces') ? options.seenNonces : undefined;
  if (seen !== undefined && !(seen instanceof Set)) fail('INVALID_OPTIONS', 'seenNonces must be a Set.');

  const { fields, cA, cF, bitWidth, issuedAtMs, expiresAtMs } = parseStatement(statementInput);
  if (fields.nonce !== expectedNonce) fail('NONCE_MISMATCH', 'Statement nonce is not the nonce this verifier issued.');
  if (issuedAtMs > now + skew) fail('NOT_YET_VALID', 'Statement issuedAt is in the verifier\'s future beyond the allowed clock skew.');
  if (now > expiresAtMs) fail('EXPIRED', 'Statement validity window has ended.');
  if (seen?.has(fields.nonce)) fail('REPLAYED', 'This nonce has already been accepted once.');

  const { groups, openings } = parseProof(proofInput, bitWidth);

  // Recompute single simultaneous Fiat-Shamir challenge from the frozen snapshots only.
  const e = computeChallenge(
    fields,
    BIT_GROUPS.map((name) => [name, groups[name].map((g) => g.hex)]),
    { aA: openings.approvals.hex.a, aF: openings.failedTests.hex.a, aS: openings.failedSlack.hex.a },
  );
  if (e === 0n) fail('DEGENERATE_CHALLENGE', 'Fiat-Shamir challenge evaluated to zero.');

  // Verify all 3*bitWidth CDS 1-out-of-2 bit proofs.
  const gD = verifyBitGroup(groups.excessApprovalsBits, e, 'excessApprovalsBits');
  if (!gD.ok) return { valid: false, code: gD.code, message: gD.message };
  const gF = verifyBitGroup(groups.failedTestsBits, e, 'failedTestsBits');
  if (!gF.ok) return { valid: false, code: gF.code, message: gF.message };
  const gS = verifyBitGroup(groups.failedSlackBits, e, 'failedSlackBits');
  if (!gS.ok) return { valid: false, code: gS.code, message: gS.message };

  // Recompute homomorphic opening-difference target points and verify all 3 Schnorr proofs.
  const T = BigInt(fields.minApprovals);
  const Fmax = BigInt(fields.maxFailedTests);
  const targetA = pointSub(pointSub(cA, scalarMul(G, T)), gD.weightedSum);
  const targetF = pointSub(cF, gF.weightedSum);
  const targetS = pointSub(pointSub(scalarMul(G, Fmax), cF), gS.weightedSum);

  const vA = verifySchnorr(targetA, openings.approvals, e, 'approvals');
  if (!vA.ok) return { valid: false, code: vA.code, message: vA.message };
  const vF = verifySchnorr(targetF, openings.failedTests, e, 'failedTests');
  if (!vF.ok) return { valid: false, code: vF.code, message: vF.message };
  const vS = verifySchnorr(targetS, openings.failedSlack, e, 'failedSlack');
  if (!vS.ok) return { valid: false, code: vS.code, message: vS.message };

  seen?.add(fields.nonce);
  return {
    valid: true,
    protocol: ZKP_PROTOCOL_VERSION,
    curve: CURVE_NAME,
    quantumResistant: false,
    contextRootsTrusted: false,
    nonce: fields.nonce,
    expiresAt: fields.expiresAt,
    provenClaim: `actualApprovals >= ${fields.minApprovals} (excess in [0, ${(1n << BigInt(bitWidth)) - 1n}]) AND 0 <= actualFailedTests <= ${fields.maxFailedTests}`,
  };
}

/**
 * Verifies a NIZK release-policy proof strictly against the verifier-supplied public statement.
 * Options: `expectedNonce` (required; the nonce this verifier issued), `now` (ms, default Date.now()),
 * `maxClockSkewMs` (default and maximum ZKP_LIMITS.maxClockSkewMs), `seenNonces` (optional Set used
 * as a replay guard; the nonce is added only after a successful verification).
 * Fail-closed: returns `{ valid: false, code, message }` on any error and never throws.
 */
export function verifyReleasePolicyProof(statement, proof, options) {
  try {
    return verifyParsed(statement, proof, options);
  } catch (err) {
    if (err instanceof ZkpError) return { valid: false, code: err.code, message: err.message };
    return { valid: false, code: 'INTERNAL_ERROR', message: 'Verification failed closed on an unexpected error.' };
  }
}

/**
 * JSON entry point with payload limits applied before parsing. Use this for proofs received from
 * outside the process. Same options and fail-closed result as verifyReleasePolicyProof.
 */
export function verifyReleasePolicyProofJson(statementJson, proofJson, options) {
  for (const [label, text, limit] of [
    ['statement', statementJson, ZKP_LIMITS.maxStatementBytes],
    ['proof', proofJson, ZKP_LIMITS.maxProofBytes],
  ]) {
    if (typeof text !== 'string') return { valid: false, code: 'MALFORMED_JSON', message: `${label} must be a JSON string.` };
    // Every UTF-16 code unit needs at least one UTF-8 byte, so a long string is refused before it is measured.
    if (text.length > limit || Buffer.byteLength(text, 'utf8') > limit) {
      return { valid: false, code: 'PAYLOAD_TOO_LARGE', message: `${label} exceeds ${limit} bytes.` };
    }
  }
  let statement;
  let proof;
  try {
    statement = JSON.parse(statementJson);
    proof = JSON.parse(proofJson);
  } catch {
    return { valid: false, code: 'MALFORMED_JSON', message: 'Statement or proof is not valid JSON.' };
  }
  return verifyReleasePolicyProof(statement, proof, options);
}
