/**
 * One release-evidence check, shared by the command-line verifier (verifier/src/cli.ts) and the page (passportRuntime.ts),
 * so both reach the same decision from the same inputs.
 *
 *   1. The Passport is checked by the existing Passport verifier. Only its root, tenant and creation time are used, and only
 *      when it is intact. A Passport made by an earlier supported release is checked against that release's proof manifest,
 *      chosen exactly as the Passport panel and `king-verify verify` choose it (formal-history.ts). Without this, every
 *      release would make evidence for older, untouched Passports fail as "not intact" (defect R1). The choice is only among
 *      releases compiled into the verifier: a manifest is never taken from the Passport or from the user.
 *   2. The record is checked against that Passport (evidence.ts) and the CI policy is applied (releaseGate).
 *   3. With an earlier accepted record, the decision accepted on it must still stand (revalidate.ts). If the current record
 *      was rejected, revalidation says so with the rejection codes; a rejected record is never reported as a missing one.
 * The result is PASS only when all three say so. It reads two or three texts and writes nothing.
 */
import { verifyPassportText } from '../passport/verify';
import { optionsForPassport } from '../passport/formal-history';
import type { FormalManifest } from '../passport/spec';
import type { AlgorithmId, MlDsaEngine, TrustStore } from '../pqc/spec';
import { EVIDENCE_LIMITS, releaseGate, verifyReleaseEvidence, type EvidenceVerification, type Problem, type ReleasePolicy, DEFAULT_RELEASE_POLICY } from './evidence';
import { revalidateRelease, type Revalidation } from './revalidate';

export interface ReleaseCheckInput {
  passportText: string; evidenceText: string; previousText?: string | null;
  manifest: FormalManifest; now: string; expectTenant: string;
  trust: TrustStore | null; engine: MlDsaEngine | null; minimumAlgorithm?: AlgorithmId;
  /** Default true. Only an explicit, visible choice turns it off. */
  requireTrustedSigner?: boolean;
  expect?: { commit?: string; repository?: string; environment?: string };
  policy?: ReleasePolicy; maxAgeHours?: number; maxSnapshotAgeHours?: number;
}
export interface ReleaseCheck {
  /** Every reason, each code once: the record and gate reasons first, then revalidation findings not already listed. */
  decision: 'PASS' | 'FAIL'; reasons: Problem[];
  /** The reasons about the records themselves and the CI policy, without the revalidation findings. */
  recordReasons: Problem[];
  passportRoot: string | null; evidenceRoot: string | null;
  verification: EvidenceVerification; revalidation: Revalidation | null;
}

export async function checkRelease(input: ReleaseCheckInput): Promise<ReleaseCheck> {
  // Same manifest choice as verifyUnderPolicy (trust-policy.ts): the current manifest, or a supported earlier release's.
  const checked = await verifyPassportText(input.passportText, optionsForPassport(input.passportText, { manifest: input.manifest, now: input.now }).options);
  let tenantId: string | null = null;
  try { const value = JSON.parse(input.passportText); tenantId = typeof value?.sections?.audit?.tenantId === 'string' ? value.sections.audit.tenantId : null; } catch { tenantId = null; }
  const passport = { root: checked.passportRoot ?? '', tenantId, createdAt: checked.summary.asOf.createdAt ?? '', intact: checked.summary.verdict !== 'REJECTED' && checked.summary.evidenceIntegrity === 'INTACT' && !!checked.passportRoot };
  const expect = Object.fromEntries(Object.entries(input.expect ?? {}).filter(([, value]) => typeof value === 'string' && value !== ''));
  const options = { passport, expectTenant: input.expectTenant, now: input.now, maxAgeHours: input.maxAgeHours, expect,
    signature: { engine: input.engine, trust: input.trust, minimumAlgorithm: input.minimumAlgorithm }, requireTrustedSigner: input.requireTrustedSigner !== false };
  const policy = input.policy ?? DEFAULT_RELEASE_POLICY;
  const verification = verifyReleaseEvidence(input.evidenceText, options);
  const reasons = [...releaseGate(verification, policy).reasons];
  let revalidation: Revalidation | null = null;
  if (input.previousText) {
    // The earlier record passes the same checks apart from age (it is old by nature) and the current CI values.
    const previous = new TextEncoder().encode(input.previousText).length > EVIDENCE_LIMITS.bytes ? null
      : verifyReleaseEvidence(input.previousText, { ...options, maxAgeHours: Number.MAX_SAFE_INTEGER, expect: {} });
    if (!previous || previous.verdict !== 'ACCEPTED' || !previous.record) {
      reasons.push({ code: 'PREVIOUS_EVIDENCE_REJECTED', explanation: `The earlier record was not accepted${previous ? `: ${previous.problems.map((item) => item.code).join(', ')}` : ' (too large)'}.` });
    } else {
      // A rejected current record is reported as rejected, with its own codes: never as missing evidence.
      const accepted = verification.verdict === 'ACCEPTED' && !!verification.record;
      revalidation = revalidateRelease(previous.record, accepted ? verification.record : null, { now: input.now, passportCreatedAt: passport.createdAt, maxSnapshotAgeHours: input.maxSnapshotAgeHours, policy,
        currentRejected: accepted ? undefined : (verification.problems.length ? verification.problems : [{ code: 'EVIDENCE_REJECTED', explanation: 'The record was not accepted.' }]) });
    }
  }
  const recordReasons = [...reasons];
  // Revalidation findings join the reasons once. A code the gate already gave is not repeated in other words, and
  // CURRENT_EVIDENCE_REJECTED only restates the rejection codes listed above it.
  if (revalidation) for (const item of revalidation.invalidations) {
    if (item.code === 'CURRENT_EVIDENCE_REJECTED' || reasons.some((reason) => reason.code === item.code)) continue;
    reasons.push({ code: item.code, explanation: `${item.reason} Next: ${item.nextAction}` });
  }
  return { decision: reasons.length || revalidation?.status === 'INVALIDATED' ? 'FAIL' : 'PASS', reasons, recordReasons, passportRoot: passport.root || null, evidenceRoot: verification.evidenceRoot, verification, revalidation };
}
