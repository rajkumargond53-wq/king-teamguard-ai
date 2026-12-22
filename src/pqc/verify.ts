/**
 * Checks the signature envelope of a passport. It answers three separate questions and never merges them:
 *   1. Is the signature valid for this exact passport and this exact key?       (cryptographic validity)
 *   2. Does the verifier trust that key, for this tenant, at this time?        (signer authenticity)
 *   3. Is the passport's content right?   Not this function's business: the other components check that.
 * A valid signature from a key that is not in the trust store is reported as "key not trusted". It is never promoted.
 */
import { canonical } from '../passport/canonical';
import { ALGORITHMS, DEFAULT_MINIMUM_ALGORITHM, SIGNATURE_LIMITS, SIGNATURE_SCHEMA, isAlgorithm, type AlgorithmId, type MlDsaEngine, type SignatureEnvelope, type TrustedKey, type TrustStore } from './spec';
import { HEX64, buildStatement, fipsContext, fromBase64, keyFingerprint, signedMessage, withoutSignature } from './payload';

export type SignatureTrust = 'TRUSTED' | 'KEY_NOT_TRUSTED' | 'REJECTED' | 'NOT_CHECKED';
export interface SignatureResult {
  /** REJECTED means the envelope is invalid or the key may not be used: the passport must not be relied on. */
  trust: SignatureTrust;
  /** True only when the cryptographic check passed. It says nothing about who the signer is. */
  cryptographicallyValid: boolean;
  problems: Array<{ code: string; explanation: string }>;
  notes: string[];
  signer: { algorithm: AlgorithmId; fingerprint: string; label: string | null; signedAt: string; status: TrustedKey['status'] | null } | null;
}
export interface SignaturePolicy {
  /** Lowest algorithm accepted. Default ML-DSA-65. A key below it is rejected even if the store lists it. */
  minimumAlgorithm?: AlgorithmId;
  /** The tenant the verifier expects. A key and a passport for another tenant are rejected. */
  expectedTenant?: string;
  /** The verifier's clock, for validity windows and for refusing a signature dated in the future. */
  now?: string;
  /** Reject a passport with no signature. Without this, stripping the signature leaves a valid unsigned passport. */
  requireSignature?: boolean;
}
const isRecord = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
const ENVELOPE_FIELDS = ['schema', 'algorithm', 'keyId', 'publicKey', 'statement', 'signature'];

export function checkSignature(passport: Record<string, any>, engine: MlDsaEngine | null, store: TrustStore | null, policy: SignaturePolicy = {}): SignatureResult {
  const result: SignatureResult = { trust: 'REJECTED', cryptographicallyValid: false, problems: [], notes: [], signer: null };
  const reject = (code: string, explanation: string): SignatureResult => { result.problems.push({ code, explanation }); result.trust = 'REJECTED'; return result; };
  const envelope = passport.signature as unknown;
  if (envelope === undefined) return reject('SIGNATURE_REQUIRED', 'The passport carries no signature, and this verifier was told to require one. A signature may have been removed.');
  if (!isRecord(envelope)) return reject('SIGNATURE_MALFORMED', 'The signature field is not an object.');
  for (const key of Object.keys(envelope)) if (!ENVELOPE_FIELDS.includes(key)) return reject('SIGNATURE_MALFORMED', `The signature has an unexpected field "${key.slice(0, 40)}".`);
  if (envelope.schema !== SIGNATURE_SCHEMA) return reject('SIGNATURE_SCHEMA', `The signature schema is not ${SIGNATURE_SCHEMA}.`);
  let size = 0; try { size = new TextEncoder().encode(JSON.stringify(envelope)).length; } catch { return reject('SIGNATURE_MALFORMED', 'The signature cannot be read.'); }
  if (size > SIGNATURE_LIMITS.envelopeBytes) return reject('SIGNATURE_TOO_LARGE', `The signature is ${size} bytes. The limit is ${SIGNATURE_LIMITS.envelopeBytes}.`);
  // The algorithm must be one this verifier knows by name. "none" or an unknown name is refused, never skipped.
  if (!isAlgorithm(envelope.algorithm)) return reject('ALGORITHM_UNSUPPORTED', `The algorithm "${String(envelope.algorithm).slice(0, 40)}" is not supported. This verifier accepts ${Object.keys(ALGORITHMS).join(', ')}.`);
  const algorithm: AlgorithmId = envelope.algorithm; const spec = ALGORITHMS[algorithm];
  const minimum = policy.minimumAlgorithm ?? DEFAULT_MINIMUM_ALGORITHM;
  if (spec.level < ALGORITHMS[minimum].level) return reject('ALGORITHM_BELOW_POLICY', `${algorithm} is below the minimum this verifier accepts (${minimum}). A signature cannot lower the bar.`);
  const publicKey = fromBase64(envelope.publicKey, spec.publicKeyBytes); const signature = fromBase64(envelope.signature, spec.signatureBytes);
  if (!publicKey || publicKey.length !== spec.publicKeyBytes) return reject('KEY_MALFORMED', `The public key is not a ${algorithm} key (${spec.publicKeyBytes} bytes in canonical base64).`);
  if (!signature || signature.length !== spec.signatureBytes) return reject('SIGNATURE_LENGTH', `The signature is not ${spec.signatureBytes} bytes for ${algorithm}.`);
  const fingerprint = keyFingerprint(algorithm, publicKey);
  if (typeof envelope.keyId !== 'string' || !HEX64.test(envelope.keyId) || envelope.keyId !== fingerprint) return reject('KEY_ID_MISMATCH', 'The key id is not the fingerprint of the included public key.');
  const statementIn = envelope.statement as any;
  if (!isRecord(statementIn) || typeof statementIn.signedAt !== 'string' || !Number.isFinite(Date.parse(statementIn.signedAt))) return reject('STATEMENT_MALFORMED', 'The signed statement has no readable signing time.');
  // Rebuild what should have been signed from the passport itself. A statement about other content is refused.
  const rebuilt = buildStatement(passport, algorithm, fingerprint, statementIn.signedAt);
  let same = false; try { same = canonical(rebuilt) === canonical(statementIn); } catch { same = false; }
  if (!same) return reject('STATEMENT_DIFFERS', 'The signed statement does not describe this passport and this key. The passport, its digests, its versions or the key were changed after signing.');
  if (!engine) { result.trust = 'NOT_CHECKED'; result.notes.push('This environment has no ML-DSA library, so the signature was not checked.'); return result; }
  let valid = false;
  try { valid = engine.verify(algorithm, publicKey, signedMessage(rebuilt), signature, fipsContext()); } catch { valid = false; }
  if (!valid) return reject('SIGNATURE_INVALID', `The ${algorithm} signature does not verify for this passport. It was altered, or the signature was not made by the holder of this key.`);
  result.cryptographicallyValid = true;
  result.signer = { algorithm, fingerprint, label: null, signedAt: rebuilt.signedAt, status: null };

  const now = policy.now ?? null;
  const signedAt = Date.parse(rebuilt.signedAt);
  if (signedAt < Date.parse(rebuilt.passport.createdAt)) return reject('SIGNED_BEFORE_CREATED', 'The signature claims a time before the passport was made.');
  if (now && signedAt > Date.parse(now) + 5 * 60_000) return reject('SIGNED_IN_FUTURE', 'The signature claims a time later than this verifier\'s clock.');
  result.notes.push(`Signing time ${rebuilt.signedAt} is claimed by the signer. Nobody certifies it.`);

  // Trust. The key inside the passport is only a candidate until the store vouches for it.
  const entry = store?.keys.find((item) => item.keyId === fingerprint) ?? null;
  if (!entry) { result.trust = 'KEY_NOT_TRUSTED'; result.notes.push(store ? 'The key is not in the trust store, so the signer is not established.' : 'No trust store was given, so the signer is not established.'); return result; }
  result.signer.label = entry.label; result.signer.status = entry.status;
  // Cross-checks between the store and the envelope. The store wins; any disagreement is an attack or an error.
  if (entry.algorithm !== algorithm) return reject('ALGORITHM_DOWNGRADE', `The trust store pins this key to ${entry.algorithm}, but the signature names ${algorithm}.`);
  if (entry.publicKey !== envelope.publicKey) return reject('KEY_SUBSTITUTED', 'The public key in the passport is not the one in the trust store under this key id.');
  if (entry.status === 'REVOKED') return reject('KEY_REVOKED', `This key was revoked${entry.revokedAt ? ` at ${entry.revokedAt}` : ''}${entry.reason ? ` (${entry.reason})` : ''}. Every signature by it is rejected, whatever time it claims.`);
  if (entry.status === 'RETIRED') {
    if (!entry.retiredAt || signedAt > Date.parse(entry.retiredAt)) return reject('KEY_RETIRED', `This key was retired at ${entry.retiredAt ?? 'an unknown time'}. A signature claimed after that is not accepted.`);
    result.notes.push(`The key is retired${entry.successor ? ` (successor ${entry.successor.slice(0, 12)}…)` : ''}. This signature claims a time before the retirement.`);
  }
  if (entry.notBefore && signedAt < Date.parse(entry.notBefore)) return reject('KEY_NOT_YET_VALID', `The key was not valid before ${entry.notBefore}.`);
  if (entry.notAfter && signedAt > Date.parse(entry.notAfter)) return reject('KEY_EXPIRED', `The key was not valid after ${entry.notAfter}.`);
  if (now && entry.notAfter && Date.parse(now) > Date.parse(entry.notAfter) && entry.status === 'ACTIVE') result.notes.push('The key\'s validity period has ended by this verifier\'s clock.');
  const tenant = rebuilt.passport.tenantId;
  if (policy.expectedTenant !== undefined && tenant !== policy.expectedTenant) return reject('TENANT_MISMATCH', `The passport is for tenant ${tenant === null ? '(none recorded)' : tenant.slice(0, 40)}, not the expected ${policy.expectedTenant.slice(0, 40)}.`);
  if (tenant === null) return reject('TENANT_UNBOUND', 'The passport records no tenant, so a key bound to tenants cannot be matched to it.');
  if (!entry.tenantIds.includes(tenant)) return reject('KEY_NOT_FOR_TENANT', `This key is not authorized to sign for tenant ${tenant.slice(0, 40)}.`);
  result.trust = 'TRUSTED';
  result.notes.push('The key is in the trust store, for this tenant, and valid for the claimed time. That establishes the signer only as far as the store itself is trusted.');
  return result;
}

export { withoutSignature };
