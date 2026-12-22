/**
 * Signature attacks for the Tamper Lab and the tests. They change a COPY of a signed passport, or of the trust settings, and
 * never need a private key: an attacker does not have the signer's key, so none of these can re-sign.
 * Each result says what to hand to the verifier. The verifier judges; nothing here decides.
 */
import { alterPassport, type AttackId } from '../passport/attacks';
import type { Passport } from '../passport/spec';
import { fromBase64, keyFingerprint, toBase64, withoutSignature } from './payload';
import { ALGORITHMS, type TrustStore } from './spec';
import type { SignaturePolicy } from './verify';

export type SignatureAttackId = 'sig-bitflip' | 'sig-edit-reseal' | 'sig-downgrade' | 'sig-key-swap' | 'sig-strip' | 'sig-revoked' | 'sig-wrong-tenant';
export const SIGNATURE_ATTACKS: Array<{ id: SignatureAttackId; label: string }> = [
  { id: 'sig-bitflip', label: 'Flip one bit of the signature' },
  { id: 'sig-edit-reseal', label: 'Edit the content and re-seal the digests, keeping the signature' },
  { id: 'sig-downgrade', label: 'Claim a weaker algorithm (ML-DSA-44)' },
  { id: 'sig-key-swap', label: 'Replace the signer\'s public key with another key' },
  { id: 'sig-strip', label: 'Remove the signature (verifier requires one)' },
  { id: 'sig-revoked', label: 'Verify against a trust store where the key is revoked' },
  { id: 'sig-wrong-tenant', label: 'Verify as another tenant' },
];

export interface SignatureAttack { id: SignatureAttackId; label: string; detail: string; passport: Record<string, any>; store: TrustStore; policy: SignaturePolicy }

/** `otherPublicKey` is any other real ML-DSA-65 public key (base64). Only its bytes are used. */
export function alterSigned(signed: Record<string, any>, store: TrustStore, id: SignatureAttackId, otherPublicKey: string): SignatureAttack | null {
  const copy = structuredClone(signed); const label = SIGNATURE_ATTACKS.find((item) => item.id === id)!.label;
  const envelope = copy.signature; if (!envelope) return null;
  let detail: string; let nextStore = store; let policy: SignaturePolicy = {};
  if (id === 'sig-bitflip') {
    const bytes = fromBase64(envelope.signature, ALGORITHMS['ML-DSA-65'].signatureBytes); if (!bytes) return null;
    bytes[100] ^= 1; envelope.signature = toBase64(bytes); detail = 'One bit in the middle of the signature was flipped.';
  } else if (id === 'sig-edit-reseal') {
    const altered = alterPassport(withoutSignature(copy) as unknown as Passport, 'inflated-probability', true); if (!altered) return null;
    return { id, label, detail: `${altered.detail} The digests were recomputed so that they agree. The old signature was kept.`, passport: { ...altered.passport, signature: envelope }, store, policy };
  } else if (id === 'sig-downgrade') { envelope.algorithm = 'ML-DSA-44'; detail = 'The algorithm name in the signature was changed to ML-DSA-44.'; policy = { minimumAlgorithm: 'ML-DSA-44' }; }
  else if (id === 'sig-key-swap') {
    const other = fromBase64(otherPublicKey, ALGORITHMS['ML-DSA-65'].publicKeyBytes); if (!other) return null;
    envelope.publicKey = toBase64(other); detail = `The public key in the file was replaced by a different key (${keyFingerprint('ML-DSA-65', other).slice(0, 12)}…). The key id still names the original.`;
  } else if (id === 'sig-strip') { delete copy.signature; detail = 'The signature was removed. The verifier was told that a signature is required.'; policy = { requireSignature: true }; }
  else if (id === 'sig-revoked') {
    nextStore = { ...store, keys: store.keys.map((key) => ({ ...key, status: 'REVOKED' as const, revokedAt: '2026-12-17T12:30:00Z', reason: 'demonstration' })) };
    detail = 'The signer\'s key was marked revoked in the trust store. The passport itself is unchanged.';
  } else { policy = { expectedTenant: 'tenant-someone-else' }; detail = 'The verifier was told to expect a different tenant. The passport is unchanged.'; }
  return { id, label, detail, passport: copy, store: nextStore, policy };
}
