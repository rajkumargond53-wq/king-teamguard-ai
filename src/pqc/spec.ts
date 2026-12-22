/**
 * KING Decision Passport signatures: the format and the rules.
 *
 * What a signature adds
 *   A valid signature shows that someone who holds one private key approved these exact
 *   passport bytes. It becomes "trusted signer authenticity" only when the verifier already
 *   trusts that key through a trust store it was given. A public key that merely sits inside
 *   the passport proves nothing about who signed.
 *
 * What a signature does NOT add
 *   - It is not execution authorization. The server decides live.
 *   - It is not a mathematical or Lean proof. Those are checked by their own components.
 *   - It does not say the contents are true. It says the signer vouched for them.
 *   - It is not a claim of absolute or permanent security. ML-DSA (FIPS 204) is designed to
 *     resist known quantum attacks on its lattice assumptions. Those assumptions can fail.
 *
 * No cryptographic primitive is written here. Signing and verification are done by a pinned
 * ML-DSA library that is passed in (`MlDsaEngine`). The passport code stays free of imports so
 * that it runs unchanged in the Forge backend, a browser and a terminal.
 */
export const SIGNATURE_SCHEMA = 'king-passport-signature-1' as const;
export const TRUST_STORE_SCHEMA = 'king-trust-store-1' as const;
export const PUBLIC_KEY_SCHEMA = 'king-public-key-1' as const;
export const PRIVATE_KEY_SCHEMA = 'king-private-key-1' as const;

/** Domain separation. A signature made for a passport can never be valid for any other message type. */
export const SIGN_DOMAIN = 'KING-TEAMGUARD-PASSPORT-SIGNATURE-v1';
export const KEY_FINGERPRINT_DOMAIN = 'KING-TEAMGUARD-KEY-FINGERPRINT-v1';
/** The FIPS 204 context string. It is a second, separate domain tag inside the algorithm itself. */
export const FIPS204_CONTEXT = 'king.passport.signature.v1';

export const ALGORITHMS = {
  'ML-DSA-44': { level: 2, publicKeyBytes: 1312, signatureBytes: 2420, secretKeyBytes: 2560, oid: '2.16.840.1.101.3.4.3.17' },
  'ML-DSA-65': { level: 3, publicKeyBytes: 1952, signatureBytes: 3309, secretKeyBytes: 4032, oid: '2.16.840.1.101.3.4.3.18' },
  'ML-DSA-87': { level: 5, publicKeyBytes: 2592, signatureBytes: 4627, secretKeyBytes: 4896, oid: '2.16.840.1.101.3.4.3.19' },
} as const;
export type AlgorithmId = keyof typeof ALGORITHMS;
export const isAlgorithm = (value: unknown): value is AlgorithmId => typeof value === 'string' && Object.prototype.hasOwnProperty.call(ALGORITHMS, value);

/**
 * The default for new keys. ML-DSA-65 is NIST security category 3. Its signatures are 3,309 bytes,
 * which is small beside a passport of about 120 KB, and the benchmark in the register shows it is
 * fast enough that cost never matters here. ML-DSA-44 is category 2 and is not accepted by the
 * default verifier policy. ML-DSA-87 (category 5) is available for higher assurance.
 */
export const DEFAULT_ALGORITHM: AlgorithmId = 'ML-DSA-65';
export const DEFAULT_MINIMUM_ALGORITHM: AlgorithmId = 'ML-DSA-65';

export const SIGNATURE_LIMITS = { envelopeBytes: 16 * 1024, trustStoreBytes: 256 * 1024, keys: 64, text: 200, ids: 16 } as const;

export interface SignatureStatement {
  domain: typeof SIGN_DOMAIN;
  signatureSchema: typeof SIGNATURE_SCHEMA;
  passport: {
    schema: string; version: string; canonicalization: string; createdAt: string; tenantId: string | null;
    auditHead: { sequence: number; headHash: string } | null;
    root: string; passportDigest: string; sectionDigests: Record<string, string>; sectionsPresent: string[];
  };
  /** Engine, receipt, policy language and governance versions, so a signature cannot be moved to another version set. */
  versions: Record<string, string>;
  solverEvidence: { schema: string; encoding: string; queriesDigest: string; inputDigest: string } | null;
  key: { algorithm: AlgorithmId; fingerprint: string };
  /** Claimed by the signer. Nobody certifies this clock. */
  signedAt: string;
}

export interface SignatureEnvelope {
  schema: typeof SIGNATURE_SCHEMA;
  algorithm: AlgorithmId;
  keyId: string;
  /** Included for convenience. Never trusted: trust comes only from a trust store. */
  publicKey: string;
  statement: SignatureStatement;
  signature: string;
}

export type KeyStatus = 'ACTIVE' | 'RETIRED' | 'REVOKED';
export interface TrustedKey {
  keyId: string; algorithm: AlgorithmId; publicKey: string; label: string;
  /** Tenants this key may sign for. Empty means no tenant is allowed. */
  tenantIds: string[];
  status: KeyStatus;
  notBefore?: string; notAfter?: string;
  /** For RETIRED: signatures claimed at or before this time are still accepted. */
  retiredAt?: string; successor?: string;
  /** For REVOKED: every signature by this key is rejected, whatever its claimed time. */
  revokedAt?: string; reason?: string;
}
export interface TrustStore { schema: typeof TRUST_STORE_SCHEMA; name: string; updatedAt: string; keys: TrustedKey[] }

export interface PublicKeyFile { schema: typeof PUBLIC_KEY_SCHEMA; algorithm: AlgorithmId; keyId: string; publicKey: string; label: string; createdAt: string }

/** The only thing the verifier needs from a cryptography library. */
export interface MlDsaEngine {
  verify(algorithm: AlgorithmId, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array, context: Uint8Array): boolean;
}
/** Used by the offline signer only. It never runs in the app, a browser or Forge. */
export interface MlDsaSigner {
  sign(algorithm: AlgorithmId, secretKey: Uint8Array, message: Uint8Array, context: Uint8Array): Uint8Array;
}
