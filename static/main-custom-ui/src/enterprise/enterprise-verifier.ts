/**
 * Enterprise Release Verification Coordinator (local; zero egress by default).
 *
 * Composes:
 *   - `github-adapter.ts` (`collectGitHubReleaseEvidence`, default `DISABLED_GITHUB_TRANSPORT`)
 *   - Existing `src/release/evidence.ts` (`verifyReleaseEvidence`, `releaseGate`)
 *   - Existing `src/release/revalidate.ts` (`revalidateRelease`)
 *   - Existing `assurance/continuous-assurance.ts` (`ReleaseWatchTarget` adapter factory)
 *
 * Fail-closed: any disabled egress, tenant mismatch, allowlist refusal, commit mismatch,
 * stale timestamp, rate limit, timeout, or gate failure returns `decision: 'FAIL'` with
 * explicit provenance and never presents simulated evidence as live.
 */
import {
  DEFAULT_RELEASE_POLICY,
  releaseGate,
  verifyReleaseEvidence,
  type EvidenceVerification,
  type PassportFacts,
  type Problem,
  type ReleaseDecision,
  type ReleaseEvidence,
  type ReleasePolicy,
} from '../../../../src/release/evidence';
import { revalidateRelease, type Revalidation } from '../../../../src/release/revalidate';
import type { AssuranceAdapters, ReleaseWatchTarget } from '../assurance/continuous-assurance';
import {
  collectGitHubReleaseEvidence,
  DISABLED_GITHUB_TRANSPORT,
  GITHUB_LIMITS,
  GitHubAdapterError,
  provenanceOf,
  redactSecrets,
  type CollectedGitHubEvidence,
  type EnterpriseProvenance,
  type GitHubReadOnlyTransport,
} from './github-adapter';

export interface VerifyEnterpriseReleaseInput {
  tenantId: string;
  passport: PassportFacts;
  repository: string;
  commit: string;
  allowedRepositories: readonly string[];
  now: string;
  pullNumber?: number;
  environment?: string;
  policy?: ReleasePolicy;
  previousEvidence?: ReleaseEvidence | null;
  maxAgeHours?: number;
  requireTrustedSigner?: boolean;
  transport?: GitHubReadOnlyTransport;
}

export interface EnterpriseVerificationResult {
  decision: 'PASS' | 'FAIL';
  provenance: EnterpriseProvenance;
  isLive: boolean;
  providerVerified: boolean;
  reasons: Problem[];
  collected: CollectedGitHubEvidence | null;
  verification: EvidenceVerification | null;
  gate: ReleaseDecision | null;
  revalidation: Revalidation | null;
  requestCount: number;
  notes: string[];
}

export async function verifyEnterpriseRelease(input: VerifyEnterpriseReleaseInput): Promise<EnterpriseVerificationResult> {
  const transport = input.transport ?? DISABLED_GITHUB_TRANSPORT;
  const fallbackProvenance = provenanceOf(transport);
  const policy = input.policy ?? DEFAULT_RELEASE_POLICY;
  const maxAgeHours = input.maxAgeHours ?? GITHUB_LIMITS.maxEvidenceAgeHours;

  if (!input.tenantId || !input.tenantId.trim()) {
    return failResult(fallbackProvenance, [{ code: 'TENANT_REQUIRED', explanation: 'Expected tenant is required for enterprise verification.' }], 0);
  }
  if (!input.passport.intact) {
    return failResult(fallbackProvenance, [{ code: 'PASSPORT_NOT_INTACT', explanation: 'The Passport did not pass its own integrity check.' }], 0);
  }

  let collected: CollectedGitHubEvidence;
  try {
    collected = await collectGitHubReleaseEvidence({
      tenantId: input.tenantId,
      passportRoot: input.passport.root,
      repository: input.repository,
      commit: input.commit,
      allowedRepositories: input.allowedRepositories,
      now: input.now,
      pullNumber: input.pullNumber,
      environment: input.environment,
      transport,
    });
  } catch (err) {
    const code = err instanceof GitHubAdapterError ? err.code : 'HTTP_ERROR';
    const explanation = redactSecrets(err instanceof Error ? err.message : 'Enterprise verification failed.');
    return failResult(err instanceof GitHubAdapterError ? err.provenance : fallbackProvenance, [{ code, explanation }], 0);
  }

  // Reuse the existing cryptographic verifier and policy gate unchanged.
  const verification = verifyReleaseEvidence(collected.evidence, {
    passport: input.passport,
    expectTenant: input.tenantId,
    now: input.now,
    maxAgeHours,
    expect: {
      commit: input.commit,
      repository: collected.repository.fullName,
      ...(input.environment !== undefined ? { environment: input.environment } : {}),
    },
    requireTrustedSigner: input.requireTrustedSigner === true,
  });

  const gate = releaseGate(verification, policy);
  let revalidation: Revalidation | null = null;
  if (input.previousEvidence) {
    const accepted = verification.verdict === 'ACCEPTED' && !!verification.record;
    revalidation = revalidateRelease(input.previousEvidence, accepted ? verification.record : null, {
      now: input.now,
      passportCreatedAt: input.passport.createdAt,
      maxSnapshotAgeHours: maxAgeHours,
      policy,
      currentRejected: accepted ? undefined : (verification.problems.length ? verification.problems : [{ code: 'EVIDENCE_REJECTED', explanation: 'The collected evidence was rejected.' }]),
    });
  }

  const reasons: Problem[] = [];
  for (const r of gate.reasons) {
    if (!reasons.some((existing) => existing.code === r.code)) reasons.push(r);
  }
  if (revalidation) {
    for (const inv of revalidation.invalidations) {
      if (inv.code === 'CURRENT_EVIDENCE_REJECTED' || reasons.some((existing) => existing.code === inv.code)) continue;
      reasons.push({ code: inv.code, explanation: `${inv.reason} Next: ${inv.nextAction}` });
    }
  }

  const decision: 'PASS' | 'FAIL' = reasons.length === 0 && verification.verdict === 'ACCEPTED' && revalidation?.status !== 'INVALIDATED' ? 'PASS' : 'FAIL';
  return {
    decision,
    provenance: collected.provenance,
    isLive: collected.isLive,
    providerVerified: collected.providerVerified,
    reasons,
    collected,
    verification,
    gate,
    revalidation,
    requestCount: collected.requestCount,
    notes: [...collected.notes, ...verification.notes].map(redactSecrets),
  };
}

function failResult(provenance: EnterpriseProvenance, reasons: Problem[], requestCount: number): EnterpriseVerificationResult {
  return {
    decision: 'FAIL',
    provenance,
    isLive: false,
    providerVerified: false,
    reasons,
    collected: null,
    verification: null,
    gate: { decision: 'FAIL', reasons },
    revalidation: null,
    requestCount,
    notes: provenance === 'UNVERIFIED_DISABLED'
      ? ['External egress is disabled. No provider was contacted.']
      : ['Verification failed closed. No recommendation is authorized.'],
  };
}

/**
 * Connects read-only GitHub evidence collection to the existing Continuous Assurance coordinator
 * (`kind: 'release'` watches). Uses `DISABLED_GITHUB_TRANSPORT` unless an approved transport is supplied.
 */
export function createEnterpriseReleaseAssuranceAdapter(options: {
  allowedRepositoriesByTenant: Readonly<Record<string, readonly string[]>>;
  transport?: GitHubReadOnlyTransport;
  now?: () => string;
}): Pick<AssuranceAdapters, 'checkRelease'> {
  const transport = options.transport ?? DISABLED_GITHUB_TRANSPORT;
  const nowFn = options.now ?? (() => new Date().toISOString());

  return {
    checkRelease: async (tenantId: string, target: ReleaseWatchTarget) => {
      const allowed = options.allowedRepositoriesByTenant[tenantId] ?? [];
      const prev = target.previous.sections;
      try {
        const collected = await collectGitHubReleaseEvidence({
          tenantId,
          passportRoot: prev.subject.passportRoot,
          repository: prev.subject.repository,
          commit: prev.subject.commit,
          allowedRepositories: allowed,
          now: nowFn(),
          pullNumber: prev.pullRequest?.number,
          environment: prev.deployment?.environment,
          transport,
        });
        return { current: collected.evidence };
      } catch (err) {
        const code = err instanceof GitHubAdapterError ? err.code : 'EVIDENCE_UNAVAILABLE';
        const explanation = redactSecrets(err instanceof Error ? err.message : 'GitHub evidence check failed.');
        return { current: null, currentRejected: [{ code, explanation }] };
      }
    },
  };
}
