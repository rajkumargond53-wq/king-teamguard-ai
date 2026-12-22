/**
 * Minimal, pure-Node.js BigInt arithmetic for secp256k1 (SEC 2 v2.0).
 *
 * ISOLATED LOCAL ZKP PROTOTYPE ONLY — zero external dependencies.
 * NOT constant-time: variable-time BigInt arithmetic is unsuitable for side-channel-exposed
 * production secrets. NOT quantum-resistant: Shor's algorithm breaks ECDLP.
 */
import { createHash, randomBytes } from 'node:crypto';

export const CURVE_NAME = 'secp256k1';
export const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
export const Q = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
export const B = 7n;
const SQRT_EXP = (P + 1n) >> 2n; // p ≡ 3 (mod 4)

/** Point in affine coordinates; `null` represents the point at infinity (O). */
export const INFINITY = null;

export const G = Object.freeze({
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
});

export function mod(a, m = P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

export function modPow(base, exp, m = P) {
  if (m === 1n) return 0n;
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    e >>= 1n;
    b = (b * b) % m;
  }
  return result;
}

export function modInv(a, m = P) {
  const n = mod(a, m);
  if (n === 0n) throw new Error('Division by zero in modular inverse.');
  let t = 0n;
  let newT = 1n;
  let r = m;
  let newR = n;
  while (newR !== 0n) {
    const quotient = r / newR;
    [t, newT] = [newT, t - quotient * newT];
    [r, newR] = [newR, r - quotient * newR];
  }
  if (r > 1n) throw new Error('Value is not invertible.');
  return t < 0n ? t + m : t;
}

export function modSqrt(a) {
  const v = mod(a, P);
  if (v === 0n) return 0n;
  const r = modPow(v, SQRT_EXP, P);
  return (r * r) % P === v ? r : null;
}

export function isOnCurve(pt) {
  if (pt === INFINITY) return false;
  if (typeof pt.x !== 'bigint' || typeof pt.y !== 'bigint') return false;
  if (pt.x < 0n || pt.x >= P || pt.y < 0n || pt.y >= P) return false;
  const lhs = (pt.y * pt.y) % P;
  const rhs = (pt.x * pt.x * pt.x + B) % P;
  return lhs === rhs;
}

export function pointEquals(a, b) {
  if (a === INFINITY || b === INFINITY) return a === b;
  return a.x === b.x && a.y === b.y;
}

export function pointNeg(pt) {
  if (pt === INFINITY) return INFINITY;
  return { x: pt.x, y: mod(-pt.y, P) };
}

// Jacobian coordinates (X, Y, Z) representing affine (X/Z^2, Y/Z^3); Z === 0 is infinity.
const J_INF = { x: 0n, y: 1n, z: 0n };

function toJacobian(pt) {
  return pt === INFINITY ? J_INF : { x: pt.x, y: pt.y, z: 1n };
}

function fromJacobian(jp) {
  if (jp.z === 0n) return INFINITY;
  const zInv = modInv(jp.z, P);
  const zInv2 = (zInv * zInv) % P;
  const zInv3 = (zInv2 * zInv) % P;
  return { x: (jp.x * zInv2) % P, y: (jp.y * zInv3) % P };
}

function jDouble(jp) {
  if (jp.z === 0n || jp.y === 0n) return J_INF;
  const y2 = (jp.y * jp.y) % P;
  const s = (4n * jp.x * y2) % P;
  const m = (3n * jp.x * jp.x) % P; // a = 0 for secp256k1
  const x3 = mod(m * m - 2n * s, P);
  const y4 = (y2 * y2) % P;
  const y3 = mod(m * (s - x3) - 8n * y4, P);
  const z3 = (2n * jp.y * jp.z) % P;
  return { x: x3, y: y3, z: z3 };
}

function jAdd(p1, p2) {
  if (p1.z === 0n) return p2;
  if (p2.z === 0n) return p1;
  const z1z1 = (p1.z * p1.z) % P;
  const z2z2 = (p2.z * p2.z) % P;
  const u1 = (p1.x * z2z2) % P;
  const u2 = (p2.x * z1z1) % P;
  const s1 = (((p1.y * p2.z) % P) * z2z2) % P;
  const s2 = (((p2.y * p1.z) % P) * z1z1) % P;
  if (u1 === u2) {
    if (s1 !== s2) return J_INF;
    return jDouble(p1);
  }
  const h = mod(u2 - u1, P);
  const i = mod((2n * h) * (2n * h), P);
  const j = (h * i) % P;
  const r = mod(2n * (s2 - s1), P);
  const v = (u1 * i) % P;
  const x3 = mod(r * r - j - 2n * v, P);
  const y3 = mod(r * (v - x3) - 2n * s1 * j, P);
  const z3 = mod(((p1.z + p2.z) * (p1.z + p2.z) - z1z1 - z2z2) * h, P);
  return { x: x3, y: y3, z: z3 };
}

export function pointAdd(a, b) {
  return fromJacobian(jAdd(toJacobian(a), toJacobian(b)));
}

export function pointSub(a, b) {
  return pointAdd(a, pointNeg(b));
}

export function scalarMul(pt, k) {
  const s = mod(k, Q);
  if (s === 0n || pt === INFINITY) return INFINITY;
  let result = J_INF;
  let addend = toJacobian(pt);
  let n = s;
  while (n > 0n) {
    if (n & 1n) result = jAdd(result, addend);
    n >>= 1n;
    if (n > 0n) addend = jDouble(addend);
  }
  return fromJacobian(result);
}

/** Computes aG + bH cleanly using Jacobian accumulation. */
export function pedersenCommit(value, blinding, H) {
  const vG = scalarMul(G, value);
  const rH = scalarMul(H, blinding);
  return pointAdd(vG, rH);
}

export function bigintToBytes32(n) {
  if (typeof n !== 'bigint' || n < 0n || n >= (1n << 256n)) {
    throw new Error('Scalar out of 256-bit unsigned range.');
  }
  return Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
}

export function scalarToHex(n) {
  if (typeof n !== 'bigint' || n < 0n || n >= Q) {
    throw new Error('Scalar must be strictly in [0, q - 1].');
  }
  return n.toString(16).padStart(64, '0');
}

/** Strictly parses a canonical 64-char lowercase hex scalar in [0, q - 1]. */
export function hexToScalar(hex) {
  if (typeof hex !== 'string' || !/^[a-f0-9]{64}$/.test(hex)) return null;
  const n = BigInt(`0x${hex}`);
  return n < Q ? n : null;
}

/** Encodes a finite affine point as canonical 33-byte SEC 1 compressed hex. */
export function encodeCompressed(pt) {
  if (!isOnCurve(pt)) throw new Error('Cannot encode infinity or off-curve point.');
  const prefix = (pt.y & 1n) === 0n ? '02' : '03';
  return prefix + pt.x.toString(16).padStart(64, '0');
}

/** Strictly decodes a canonical 66-char lowercase compressed SEC 1 point; rejects infinity & off-curve. */
export function decodeCompressed(hex) {
  if (typeof hex !== 'string' || !/^0[23][a-f0-9]{64}$/.test(hex)) return null;
  const prefix = hex.slice(0, 2);
  const x = BigInt(`0x${hex.slice(2)}`);
  if (x >= P) return null;
  const y2 = mod(x * x * x + B, P);
  let y = modSqrt(y2);
  if (y === null) return null;
  const wantOdd = prefix === '03';
  if ((y & 1n) === 1n !== wantOdd) y = mod(-y, P);
  const pt = { x, y };
  return isOnCurve(pt) ? pt : null;
}

/**
 * Upper bound on rejection-sampling draws. A healthy CSPRNG needs a second draw with probability
 * about 2^-128, so reaching this bound means the source is broken: fail closed instead of spinning.
 */
export const RANDOM_SCALAR_MAX_ATTEMPTS = 64;

/**
 * Uniform cryptographically secure scalar in [1, q - 1] via bounded rejection sampling.
 * `source(32)` must return 32 CSPRNG bytes; it defaults to `node:crypto.randomBytes` and is
 * injectable only so adversarial tests can model a failing generator.
 */
export function randomScalar(source = randomBytes) {
  for (let attempt = 0; attempt < RANDOM_SCALAR_MAX_ATTEMPTS; attempt++) {
    const bytes = source(32);
    if (!(bytes instanceof Uint8Array) || bytes.length !== 32) {
      throw new Error('RNG_FAILURE: random source must return exactly 32 bytes.');
    }
    const n = BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
    if (n >= 1n && n < Q) return n;
  }
  throw new Error(`RNG_FAILURE: no scalar in [1, q - 1] after ${RANDOM_SCALAR_MAX_ATTEMPTS} draws.`);
}

export const H_DOMAIN = 'KING-ZKP-SECP256K1-H-v1';

/**
 * Verifiably nothing-up-my-sleeve (NUMS) second generator H via SHA-256 try-and-increment.
 * Nobody knows log_G(H), so no trusted setup is required.
 */
export function deriveGeneratorH(domain = H_DOMAIN) {
  for (let counter = 0; counter < 10_000; counter++) {
    const counterBuf = Buffer.alloc(4);
    counterBuf.writeUInt32BE(counter, 0);
    const digest = createHash('sha256').update(domain, 'utf8').update(counterBuf).digest();
    const x = BigInt(`0x${digest.toString('hex')}`);
    if (x >= P) continue;
    const y2 = mod(x * x * x + B, P);
    let y = modSqrt(y2);
    if (y === null) continue;
    if ((y & 1n) === 1n) y = mod(-y, P);
    const pt = { x, y };
    if (isOnCurve(pt) && !pointEquals(pt, G) && !pointEquals(pt, pointNeg(G))) {
      return Object.freeze({ point: Object.freeze(pt), compressed: encodeCompressed(pt), domain, counter });
    }
  }
  throw new Error('Failed to derive NUMS generator H.');
}

export const H_INFO = deriveGeneratorH();
export const H = H_INFO.point;
