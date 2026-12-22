/**
 * Everything that makes and checks a Decision Passport, in one lazily loaded chunk.
 * The page imports this only when a person opens the passport panel, so the engine and
 * the reference evaluators are not part of the first load.
 */
import manifestJson from './formalAssurance.generated.json';
import type { FormalManifest } from '../../../../src/passport/spec';

export { buildPassport, attachSolver, solverInputOfPassport } from '../../../../src/passport/build';
export { alterSolver, SOLVER_ATTACKS, type SolverAttackId } from '../../../../src/passport/solver-attacks';
export { alterIntelligence, INTELLIGENCE_ATTACKS, type IntelligenceAttackId } from '../../../../src/passport/intelligence-attacks';
export { checkEvidence, parseEvidence } from '../../../../src/solver/check';
export { alterPassport, ATTACKS, type AttackId } from '../../../../src/passport/attacks';
export { verifyPassportText, type Verification, type Component as PassportComponent } from '../../../../src/passport/verify';
export { PASSPORT_LIMITS, type Passport } from '../../../../src/passport/spec';
export const manifest = manifestJson as unknown as FormalManifest;

// ML-DSA signatures. Verification only: this page holds no private key and cannot sign. Signing is done offline with pqc/dist/king-pqc.mjs.
import { nobleEngine } from '../../../../pqc/src/engine';
import { parseTrustStore } from '../../../../src/pqc/trust';
import { trustRequirement, verifyUnderPolicy } from '../../../../src/passport/trust-policy';
export type { PolicyVerification, TrustPolicyResult } from '../../../../src/passport/trust-policy';
import { isAlgorithm } from '../../../../src/pqc/spec';
export { alterSigned, SIGNATURE_ATTACKS, type SignatureAttackId } from '../../../../src/pqc/attacks';
export { parseTrustStore } from '../../../../src/pqc/trust';

/**
 * requireSignature rejects only a missing signature. requireTrustedSigner rejects anything short of a signer established by
 * the trust store given here (see src/passport/trust-policy.ts). Optional so that existing settings keep their meaning.
 */
export interface SignatureSettings { trustText: string; minimum: string; requireSignature: boolean; tenant: string; requireTrustedSigner?: boolean }
export const NO_SIGNATURE_SETTINGS: SignatureSettings = { trustText: '', minimum: 'ML-DSA-65', requireSignature: false, tenant: '', requireTrustedSigner: false };
export const TRUST_TEXT_LIMIT = 256 * 1024;

/** Checks text with the trust settings a person typed. A trust store that cannot be used stops the check rather than being ignored. */
export async function verifyWithSignature(text: string, settings: SignatureSettings): Promise<{ result: import('../../../../src/passport/verify').Verification | null; problem: string | null }> {
  let trust = null;
  if (settings.trustText.trim()) { const parsed = parseTrustStore(settings.trustText); if (!parsed.store) return { result: null, problem: `The trust store cannot be used: ${parsed.problem}` }; trust = parsed.store; }
  // A trusted signer can only be established by a store given here. Without one the requirement can never be met.
  if (settings.requireTrustedSigner && !trust) return { result: null, problem: 'A trusted signer was required, but no trust store was given.' };
  const tenant = settings.tenant.trim() || undefined;
  const result = await verifyUnderPolicy(text, { manifest, expectTenant: tenant, signature: { engine: nobleEngine, trust, policy: { minimumAlgorithm: isAlgorithm(settings.minimum) ? settings.minimum : undefined, expectedTenant: tenant, requireSignature: settings.requireSignature } } }, trustRequirement(settings));
  return { result, problem: null };
}
/** Integrity only, no signature requirement, with the manifest chosen by release exactly as the Passport panel chooses it. Used by the tamper lab. */
export const verifyIntegrity = (text: string) => verifyUnderPolicy(text, { manifest }, 'NONE');
/** The bundled synthetic signed sample, its public trust store and one other public key. No private material. Loaded only for the lab. */
export const loadSignedSample = async () => (await import('../../../../verifier/samples/pqc-lab-sample.json')).default as { passport: Record<string, any>; trustStore: import('../../../../src/pqc/spec').TrustStore; otherPublicKey: string };

// Connected release evidence. The same check as `king-verify evidence` (src/release/check.ts), with the trust store and
// tenant typed in the signature settings above. A trusted signer is required unless the person visibly turns that off.
import { checkRelease, type ReleaseCheck } from '../../../../src/release/check';
import type { Mandatory } from '../../../../src/release/evidence';
export type { ReleaseCheck } from '../../../../src/release/check';
export interface ReleaseSettings { required: Mandatory[]; minApprovals: number; allowUnsigned: boolean; commit: string; repository: string; environment: string; previousText: string }
export async function checkReleaseText(passportText: string, evidenceText: string, settings: SignatureSettings, release: ReleaseSettings): Promise<{ result: ReleaseCheck | null; problem: string | null }> {
  const tenant = settings.tenant.trim();
  if (!tenant) return { result: null, problem: 'Enter the expected tenant under Signature trust. Release evidence is never accepted for any tenant.' };
  let trust = null;
  if (settings.trustText.trim()) { const parsed = parseTrustStore(settings.trustText); if (!parsed.store) return { result: null, problem: `The trust store cannot be used: ${parsed.problem}` }; trust = parsed.store; }
  if (!trust && !release.allowUnsigned) return { result: null, problem: 'A trusted signer is required, so give a trust store under Signature trust, or choose to accept unsigned evidence.' };
  const result = await checkRelease({ passportText, evidenceText, previousText: release.previousText.trim() || null, manifest, now: new Date().toISOString(), expectTenant: tenant, trust, engine: nobleEngine,
    minimumAlgorithm: isAlgorithm(settings.minimum) ? settings.minimum : undefined, requireTrustedSigner: !release.allowUnsigned,
    expect: { commit: release.commit.trim(), repository: release.repository.trim(), environment: release.environment.trim() }, policy: { required: release.required, minApprovals: release.minApprovals } });
  return { result, problem: null };
}
