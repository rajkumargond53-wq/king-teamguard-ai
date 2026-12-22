/**
 * Trust policy for Decision Passport verification.
 *
 * The verifier (src/passport/verify.ts, preservation-locked) answers three separate questions, and this module keeps
 * them apart instead of letting one stand in for another:
 *
 *   1. Is there a cryptographically valid signature?   The ML-DSA signature verifies for these exact bytes and the
 *                                                       key carried in the file. Anyone can produce this.
 *   2. Is the signer trusted?                           The key is in a trust store the verifier chose, valid for the
 *                                                       claimed time, not revoked, and bound to the passport's tenant.
 *   3. Is the evidence accepted under the required      The verdict is ACCEPTED_WITH_LIMITS *and* the policy the
 *      trust policy?                                    caller asked for is met.
 *
 * Why this exists: `--require-signature` (policy.requireSignature) only rejects a passport that carries no signature.
 * A valid signature by a key outside the trust store is still ACCEPTED_WITH_LIMITS, exit code 0. That is documented,
 * but easy to mistake for "a trusted signer is required". The TRUSTED_SIGNER requirement closes that gap: anything
 * short of TRUSTED_SIGNER_VERIFIED is REJECTED.
 *
 * Compatibility: with requirement NONE or SIGNATURE_PRESENT the verdict is never changed, so existing exit codes and
 * callers behave exactly as before. A note is added when a signature-only requirement met an untrusted signer.
 *
 * Nothing here checks a signature or a digest itself: it only reads what the locked verifier established.
 */
import { verifyPassportText, type Component, type Verification, type VerifyOptions } from './verify';
import { describeChoice, optionsForPassport } from './formal-history';

export const TRUST_POLICY_VERSION = 'king-trust-policy.1.0.0';

/** What the caller requires. Ordered from weakest to strongest. */
export type TrustRequirement = 'NONE' | 'SIGNATURE_PRESENT' | 'TRUSTED_SIGNER';

export interface TrustPolicyResult {
  version: typeof TRUST_POLICY_VERSION;
  requirement: TrustRequirement;
  /** Question 1. ABSENT: no signature. VALID: verifies for the key in the file. REJECTED: present but refused. NOT_CHECKED: no ML-DSA library. */
  signature: 'ABSENT' | 'VALID' | 'REJECTED' | 'NOT_CHECKED';
  /** Question 2. TRUSTED only when the verifier reported TRUSTED_SIGNER_VERIFIED. */
  signer: 'TRUSTED' | 'NOT_ESTABLISHED';
  /** The requirement is met (question 1 or 2, depending on the requirement). */
  satisfied: boolean;
  /** Question 3: the verdict is ACCEPTED_WITH_LIMITS and the requirement is met. Automation should gate on this. */
  acceptedUnderPolicy: boolean;
  explanation: string;
}

export type PolicyVerification = Verification & { summary: Verification['summary'] & { trustPolicy: TrustPolicyResult } };

/** The problem code added when a TRUSTED_SIGNER requirement is not met. */
export const SIGNER_NOT_TRUSTED = 'SIGNER_NOT_TRUSTED';

const POLICY_REJECTED_MEANING = 'The required trust policy is not met: no signer is established by the trust store you gave. Do not rely on this file as authenticated evidence.';
export const SIGNATURE_ONLY_NOTE = 'A required signature was present and valid, but that only shows which key signed these bytes. It does not establish the signer: require a trusted signer (--require-trusted-signer) for that.';

/** The requirement named by the two settings. A trusted signer includes a present signature. */
export function trustRequirement(settings: { requireSignature?: boolean; requireTrustedSigner?: boolean }): TrustRequirement {
  return settings.requireTrustedSigner ? 'TRUSTED_SIGNER' : settings.requireSignature ? 'SIGNATURE_PRESENT' : 'NONE';
}

/**
 * The verifier options a requirement needs. Any requirement above NONE makes the verifier reject a missing signature,
 * so a stripped signature is always SIGNATURE_REQUIRED, never "unsigned but fine".
 */
export function optionsForRequirement(options: VerifyOptions, requirement: TrustRequirement): VerifyOptions {
  if (requirement === 'NONE') return options;
  const signature = options.signature ?? { engine: null, trust: null };
  return { ...options, signature: { ...signature, policy: { ...signature.policy, requireSignature: true } } };
}

function classify(result: Verification): Pick<TrustPolicyResult, 'signature' | 'signer'> {
  const component = result.components.find((item) => item.id === 'signature');
  const signer = result.summary.authenticity === 'TRUSTED_SIGNER_VERIFIED' ? 'TRUSTED' : 'NOT_ESTABLISHED';
  if (!component) return { signature: 'ABSENT', signer };
  if (component.problems.some((problem) => problem.code === 'SIGNATURE_REQUIRED')) return { signature: 'ABSENT', signer };
  if (component.status === 'VERIFIED' || component.status === 'NOT_ESTABLISHED') return { signature: 'VALID', signer };
  if (component.status === 'NOT_VERIFIED') return { signature: 'NOT_CHECKED', signer };
  return { signature: 'REJECTED', signer };
}

/**
 * Apply a requirement to a finished verification. Returns a new object; the input is not changed.
 * Only TRUSTED_SIGNER can lower a verdict, and only to REJECTED. Nothing ever raises a verdict.
 */
export function applyTrustPolicy(result: Verification, requirement: TrustRequirement): PolicyVerification {
  const copy = JSON.parse(JSON.stringify(result)) as Verification;
  const { signature, signer } = classify(copy);
  const satisfied = requirement === 'NONE' ? true : requirement === 'SIGNATURE_PRESENT' ? signature === 'VALID' : signer === 'TRUSTED';
  let component = copy.components.find((item) => item.id === 'signature');
  let explanation: string;
  if (requirement === 'TRUSTED_SIGNER' && !satisfied) {
    const why = signature === 'ABSENT' ? 'The passport carries no signature.'
      : signature === 'NOT_CHECKED' ? 'The signature could not be checked here (no ML-DSA library).'
        : signature === 'REJECTED' ? 'The signature was refused.'
          : copy.summary.verdict === 'REJECTED' ? 'Another check failed, so no signer can be established.'
            : 'The signature is valid, but its key is not in the trust store you gave for this tenant.';
    explanation = `Required: a trusted signer. Not met. ${why}`;
    if (!component) { component = { id: 'signature', title: 'Signature (ML-DSA)', status: 'FAILED', basis: 'trust policy', checked: [], problems: [], notes: [] } as Component; copy.components.push(component); }
    if (!component.problems.some((problem) => problem.code === SIGNER_NOT_TRUSTED)) component.problems.push({ code: SIGNER_NOT_TRUSTED, explanation: `${why} A trusted signer was required, so the passport is rejected.` });
    component.status = 'FAILED';
    if (copy.summary.verdict !== 'REJECTED') { copy.summary.verdict = 'REJECTED'; copy.summary.verdictMeaning = POLICY_REJECTED_MEANING; }
  } else if (requirement === 'SIGNATURE_PRESENT' && signature === 'VALID' && signer !== 'TRUSTED') {
    explanation = 'Required: a signature. Met. The signer is not established; this requirement does not ask for that.';
    if (component && !component.notes.includes(SIGNATURE_ONLY_NOTE)) component.notes.push(SIGNATURE_ONLY_NOTE);
  } else {
    explanation = requirement === 'NONE' ? 'No signature requirement was set.' : satisfied ? `Required: ${requirement === 'TRUSTED_SIGNER' ? 'a trusted signer' : 'a signature'}. Met.` : 'Required: a signature. Not met.';
  }
  const trustPolicy: TrustPolicyResult = {
    version: TRUST_POLICY_VERSION, requirement, signature, signer, satisfied,
    acceptedUnderPolicy: satisfied && copy.summary.verdict === 'ACCEPTED_WITH_LIMITS', explanation,
  };
  return { ...copy, summary: { ...copy.summary, trustPolicy } };
}

/**
 * Verify text under a requirement: the locked verifier, then the policy. The one entry point for CLI, page and app.
 * The formal-proof manifest is chosen by release (formal-history.ts): a Passport made by an earlier supported release is
 * compared with that release's manifest, which this verifier carries. A kernel replay on this machine checks today's
 * proofs only, so it is not applied to a historical manifest.
 */
export async function verifyUnderPolicy(text: string, options: VerifyOptions, requirement: TrustRequirement): Promise<PolicyVerification> {
  const { options: chosen, choice } = optionsForPassport(text, options);
  return applyTrustPolicy(describeChoice(await verifyPassportText(text, optionsForRequirement(chosen, requirement)), choice), requirement);
}
