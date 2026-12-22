/**
 * The ML-DSA implementation. It is the pinned @noble/post-quantum library: no custom cryptography lives in this repository.
 * Verification is used by the offline verifier and the browser pages. Signing is used by the offline signer only, and is not
 * exported to any browser bundle (see `signer.ts`).
 */
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import type { AlgorithmId, MlDsaEngine } from '../../src/pqc/spec';

export const IMPLEMENTATIONS = { 'ML-DSA-44': ml_dsa44, 'ML-DSA-65': ml_dsa65, 'ML-DSA-87': ml_dsa87 } as const;

export const nobleEngine: MlDsaEngine = {
  verify: (algorithm: AlgorithmId, publicKey, message, signature, context) => IMPLEMENTATIONS[algorithm].verify(signature, message, publicKey, { context }),
};
