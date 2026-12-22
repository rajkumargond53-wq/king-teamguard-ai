/**
 * What gets signed, and how keys are named.
 *
 * The signed statement is rebuilt from the passport by the verifier. The envelope's copy is only compared
 * with it, so an envelope cannot claim a statement about content the passport does not have.
 */
import { canonical, CANONICAL_ID } from '../passport/canonical';
import { sha256Bytes } from '../passport/sha256';
import { FIPS204_CONTEXT, KEY_FINGERPRINT_DOMAIN, SIGNATURE_SCHEMA, SIGN_DOMAIN, type AlgorithmId, type SignatureEnvelope, type SignatureStatement } from './spec';

const text = (value: string) => new TextEncoder().encode(value);
export const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
export const HEX64 = /^[a-f0-9]{64}$/;

/* ---------- strict base64: one canonical spelling per byte string ---------- */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] + (i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? ALPHABET[n & 63] : '=');
  }
  return out;
}
/** Null unless the text is canonical base64 with the exact padding. Whitespace, URL-safe letters and stray bits are refused. */
export function fromBase64(value: unknown, maxBytes: number): Uint8Array | null {
  if (typeof value !== 'string' || value.length % 4 !== 0 || value.length > Math.ceil(maxBytes / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  const out: number[] = [];
  for (let i = 0; i < value.length; i += 4) {
    const chunk = value.slice(i, i + 4); const pad = chunk.endsWith('==') ? 2 : chunk.endsWith('=') ? 1 : 0;
    if (pad && i + 4 !== value.length) return null;
    const n = [...chunk].reduce((acc, char) => (acc << 6) | (char === '=' ? 0 : ALPHABET.indexOf(char)), 0);
    out.push((n >> 16) & 255); if (pad < 2) out.push((n >> 8) & 255); if (pad < 1) out.push(n & 255);
  }
  const bytes = Uint8Array.from(out);
  return bytes.length <= maxBytes && toBase64(bytes) === value ? bytes : null;
}

/** The name of a key: SHA-256 over a domain tag, the algorithm name and the public key. The same key under another algorithm has another name. */
export function keyFingerprint(algorithm: AlgorithmId, publicKey: Uint8Array): string {
  const head = text(`${KEY_FINGERPRINT_DOMAIN}\0${algorithm}\0`);
  const all = new Uint8Array(head.length + publicKey.length); all.set(head); all.set(publicKey, head.length);
  return hex(sha256Bytes(all));
}

/** A passport without its signature. This is what the root digest and the signature both describe. */
export function withoutSignature<T extends Record<string, unknown>>(passport: T): Omit<T, 'signature'> {
  const { signature: _ignored, ...rest } = passport; return rest;
}

const asString = (value: unknown, fallback = ''): string => typeof value === 'string' ? value : fallback;
const isRecord = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The statement for one passport and one key. It names the passport's digests, the audit head, the tenant, every version
 * the generator recorded, and the key. Each section digest covers its section, including mathematical receipts, policy
 * traces, formal evidence, temporal results and solver evidence.
 */
export function buildStatement(passport: Record<string, any>, algorithm: AlgorithmId, fingerprint: string, signedAt: string): SignatureStatement {
  const body = withoutSignature(passport) as Record<string, any>;
  const sections = isRecord(body.sections) ? body.sections : {};
  const digests = isRecord(body.digests) ? body.digests : {};
  const generator = isRecord(body.generator) ? body.generator : {};
  const solver = isRecord(sections.solver?.evidence) ? sections.solver.evidence : null;
  const audit = isRecord(sections.audit) ? sections.audit : null;
  const versions: Record<string, string> = {};
  for (const key of Object.keys(generator).sort()) versions[key] = asString(generator[key]);
  return {
    domain: SIGN_DOMAIN, signatureSchema: SIGNATURE_SCHEMA,
    passport: {
      schema: asString(body.schema), version: asString(generator.passportVersion), canonicalization: asString(digests.canonicalization, CANONICAL_ID), createdAt: asString(body.createdAt),
      tenantId: audit && typeof audit.tenantId === 'string' ? audit.tenantId : null,
      auditHead: audit && isRecord(audit.head) ? { sequence: Number(audit.head.sequence), headHash: asString(audit.head.headHash) } : null,
      root: asString(digests.root), passportDigest: hex(sha256Bytes(text(canonical(body)))),
      sectionDigests: isRecord(digests.sections) ? Object.fromEntries(Object.keys(digests.sections).sort().map((key) => [key, asString(digests.sections[key])])) : {},
      sectionsPresent: Object.keys(sections).sort(),
    },
    versions,
    solverEvidence: solver ? { schema: asString(solver.schema), encoding: asString(solver.encoding?.version), queriesDigest: asString(solver.encoding?.queriesDigest), inputDigest: asString(solver.inputDigest) } : null,
    key: { algorithm, fingerprint }, signedAt,
  };
}

/** The exact bytes handed to ML-DSA: a domain tag, a zero byte, then the canonical statement. */
export const signedMessage = (statement: SignatureStatement): Uint8Array => text(`${SIGN_DOMAIN}\0${canonical(statement)}`);
export const fipsContext = (): Uint8Array => text(FIPS204_CONTEXT);

/** A signed copy. The passport body is not changed, so its digests and all its other checks stay as they were. */
export function attachSignature<T extends Record<string, unknown>>(passport: T, envelope: SignatureEnvelope): T & { signature: SignatureEnvelope } {
  return { ...withoutSignature(passport), signature: envelope } as T & { signature: SignatureEnvelope };
}
