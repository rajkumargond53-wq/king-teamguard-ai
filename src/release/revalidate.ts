/**
 * Continuous release assurance: is a decision that was accepted on earlier evidence still standing on today's evidence?
 *
 * This is the release-evidence half of the on-open revalidation the Decision Replay already does for Jira snapshots
 * (src/quant/replay.ts: "current" or "stale"). It runs when someone checks, never on a schedule: it reads no Jira, stores
 * nothing and starts no job. Both records must already have been accepted by verifyReleaseEvidence; this module compares
 * their content only.
 *
 * The comparison is deterministic: the same two records, policy and clock always give the same findings in the same order.
 * When required evidence changed, the recommendation recorded in the Passport is withdrawn pending revalidation. It is never
 * silently kept, and never replaced by a new recommendation made here.
 */
import { standingApprovals, type Mandatory, type Problem, type ReleaseEvidence, type ReleasePolicy } from './evidence';

export const REVALIDATION_VERSION = 'king-release-revalidation.1.0.0';
export type InvalidationCode =
  | 'CURRENT_EVIDENCE_REJECTED' | 'PASSPORT_CHANGED' | 'COMMIT_CHANGED' | 'BUILD_FAILED' | 'BUILD_SUPERSEDED' | 'APPROVAL_REVOKED'
  | 'DEPLOYMENT_CHANGED' | 'SNAPSHOT_STALE' | 'MANDATORY_EVIDENCE_MISSING';
export interface Invalidation { code: InvalidationCode; reason: string; nextAction: string }
export interface Revalidation {
  algorithmVersion: typeof REVALIDATION_VERSION;
  status: 'CURRENT' | 'INVALIDATED';
  invalidations: Invalidation[];
  /** The Passport's recommendation and what happens to it. */
  recommendation: { passportRoot: string; status: 'STANDS' | 'WITHDRAWN_PENDING_REVALIDATION'; explanation: string };
  before: { evidenceRoot: string; createdAt: string };
  after: { evidenceRoot: string; createdAt: string } | null;
}
export interface RevalidationContext {
  now: string;
  /** When the Passport (the decision snapshot) was created, from the Passport verifier. */
  passportCreatedAt: string;
  /** A decision older than this is stale whatever the evidence says. Default 168 hours. */
  maxSnapshotAgeHours?: number;
  policy: ReleasePolicy;
  /**
   * Set when CI did produce a current record but verifyReleaseEvidence rejected it (tampered, wrong commit, untrusted
   * signer, ...). A rejected record is neither trusted nor missing: the decision cannot be confirmed against it, and the
   * reason given is the rejection itself, never "evidence is missing". Its content is not compared.
   */
  currentRejected?: Problem[];
}

const ORDER: InvalidationCode[] = ['CURRENT_EVIDENCE_REJECTED', 'PASSPORT_CHANGED', 'COMMIT_CHANGED', 'BUILD_FAILED', 'BUILD_SUPERSEDED', 'APPROVAL_REVOKED', 'DEPLOYMENT_CHANGED', 'SNAPSHOT_STALE', 'MANDATORY_EVIDENCE_MISSING'];
const present = (record: ReleaseEvidence, item: Mandatory) => {
  const s = record.sections;
  return item === 'pull-request' ? !!s.pullRequest : item === 'build' ? !!s.build : item === 'deployment' ? !!s.deployment : (s.approvals?.length ?? 0) > 0;
};

/** How a deployment is named in a comparison: the commit is part of its identity, so a redeploy of another commit shows. */
const deploymentText = (item: NonNullable<ReleaseEvidence['sections']['deployment']>) => `${item.id} of ${item.commit.slice(0, 12)} to ${item.environment} (${item.status})`;

/**
 * previous: the record the decision was accepted on. current: the accepted record CI produced now, or null. With null,
 * context.currentRejected says whether CI produced a record that was rejected (CURRENT_EVIDENCE_REJECTED, with the
 * rejection codes) or produced none (then every required item is missing).
 */
export function revalidateRelease(previous: ReleaseEvidence, current: ReleaseEvidence | null, context: RevalidationContext): Revalidation {
  const found: Invalidation[] = [];
  const add = (code: InvalidationCode, reason: string, nextAction: string) => found.push({ code, reason, nextAction });
  const a = previous.sections; const b = current?.sections ?? null;
  const rejected = !current && context.currentRejected ? context.currentRejected : null;
  if (rejected) {
    const codes = [...new Set(rejected.map((item) => item.code))];
    add('CURRENT_EVIDENCE_REJECTED', `The current record was rejected (${codes.length ? codes.join(', ') : 'EVIDENCE_REJECTED'}), so the earlier decision cannot be confirmed against it. Its content was not compared.`,
      'Resolve the rejection reasons for the current record, then check again. Do not release on the earlier record alone.');
  }

  if (b && b.subject.passportRoot !== a.subject.passportRoot) add('PASSPORT_CHANGED', 'The current evidence describes a different Passport.', 'Check the decision for the current Passport, or produce evidence for the Passport that was approved.');
  if (b && (b.subject.commit !== a.subject.commit || b.subject.repository !== a.subject.repository)) {
    add('COMMIT_CHANGED', `The release moved from ${a.subject.repository}@${a.subject.commit.slice(0, 12)} to ${b.subject.repository}@${b.subject.commit.slice(0, 12)}.`, 'Re-run the analysis for the new commit and create a new Passport before releasing.');
  }
  if (b?.build && (b.build.status !== 'passed' || b.build.tests.failed > 0)) add('BUILD_FAILED', `Build ${b.build.id} is ${b.build.status} with ${b.build.tests.failed} failed tests.`, 'Fix the failing build and produce new evidence. Do not release on the earlier build.');
  if (a.build && b?.build && b.build.id !== a.build.id) add('BUILD_SUPERSEDED', `Build ${a.build.id} was superseded by build ${b.build.id}.`, 'Confirm the decision against the new build\'s results.');
  if (b) {
    const was = new Set(standingApprovals(a.approvals).map((item) => item.approver));
    const still = new Set(standingApprovals(b.approvals).map((item) => item.approver));
    const withdrawn = [...was].filter((approver) => !still.has(approver)).sort();
    if (withdrawn.length) add('APPROVAL_REVOKED', `Approval no longer stands for: ${withdrawn.join(', ')}.`, 'Ask the approver why, and obtain a fresh approval before releasing.');
  }
  if (a.deployment && b && (!b.deployment || b.deployment.id !== a.deployment.id || b.deployment.environment !== a.deployment.environment || b.deployment.commit !== a.deployment.commit || b.deployment.status !== a.deployment.status)) {
    add('DEPLOYMENT_CHANGED', b.deployment ? `Deployment ${deploymentText(a.deployment)} is now ${deploymentText(b.deployment)}.` : `Deployment ${a.deployment.id} is no longer in the evidence.`,
      'Check what is actually deployed before relying on the decision.');
  }
  const now = Date.parse(context.now); const maxAge = context.maxSnapshotAgeHours ?? 168;
  if (!Number.isFinite(now) || !(maxAge > 0) || now - Date.parse(context.passportCreatedAt) > maxAge * 3_600_000) {
    add('SNAPSHOT_STALE', Number.isFinite(now) && maxAge > 0 ? `The decision snapshot is ${Math.floor((now - Date.parse(context.passportCreatedAt)) / 3_600_000)} hours old. The limit is ${maxAge}.` : 'The age of the decision snapshot cannot be judged.', 'Re-run the analysis on current Jira data and create a new Passport.');
  }
  // A rejected record is not a missing one: only an accepted record, or none at all, is checked for required items.
  const missing = rejected ? [] : context.policy.required.filter((item) => !current || !present(current, item));
  if (missing.length) add('MANDATORY_EVIDENCE_MISSING', `Required evidence is missing: ${missing.join(', ')}.`, 'Produce the missing evidence in CI. Until then the release gate fails.');

  const invalidations = found.sort((x, y) => ORDER.indexOf(x.code) - ORDER.indexOf(y.code));
  const status = invalidations.length ? 'INVALIDATED' : 'CURRENT';
  return {
    algorithmVersion: REVALIDATION_VERSION, status, invalidations,
    recommendation: { passportRoot: a.subject.passportRoot, status: status === 'CURRENT' ? 'STANDS' : 'WITHDRAWN_PENDING_REVALIDATION',
      explanation: status === 'CURRENT' ? 'The evidence the decision depends on has not changed.' : 'Evidence the decision depends on changed. The Passport\'s recommendation is withdrawn until the decision is checked again; no replacement is made here.' },
    before: { evidenceRoot: previous.digests.root, createdAt: previous.createdAt },
    after: current ? { evidenceRoot: current.digests.root, createdAt: current.createdAt } : null,
  };
}
