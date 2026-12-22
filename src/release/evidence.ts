/**
 * Connected release evidence: a small, bounded record that ties one Decision Passport to the release it was made for.
 *
 * A record says which repository and commit the decision is about, and may add a pull request, one build with its test
 * counts, one deployment and up to 16 approval entries. CI writes it, seals it (a SHA-256 digest over the canonical JSON) and
 * may sign it offline with the existing ML-DSA signer. Nothing here talks to a provider: there is no network call, no
 * Forge scope and no paid service.
 *
 * What the checks can and cannot show, kept apart on purpose:
 *   - CHECKED_HERE    the verifier compared the item with something it holds itself: the Passport's own root and tenant,
 *                     or a value the operator passed in from their own system (for example the commit CI is building).
 *   - SIGNED_CLAIM    the item is covered by a valid signature from a key in the operator's trust store. That shows who
 *                     vouches for these exact bytes. It does NOT show that the build ran, the tests passed or the approval
 *                     was given: the signer could be wrong or dishonest.
 *   - UNSIGNED_CLAIM  nobody vouches for the item. It is only what the file says.
 *
 * The signature is the passport signature format (src/pqc), unchanged. The record keeps its tenant in sections.audit.tenantId
 * and its digest in digests.root because that is where the shared signature statement reads them, and its schema name is
 * part of the signed statement, so a signature over a record can never be presented as a signature over a Passport.
 */
import { CANONICAL_ID, canonical } from '../passport/canonical';
import { sha256Hex } from '../passport/sha256';
import { checkSignature, type SignatureResult } from '../pqc/verify';
import type { AlgorithmId, MlDsaEngine, TrustStore } from '../pqc/spec';

export const EVIDENCE_SCHEMA = 'king-release-evidence-1' as const;
export const EVIDENCE_VERSION = '1.0.0' as const;
export const EVIDENCE_LIMITS = { bytes: 64 * 1024, approvals: 16, text: 200, count: 10_000_000 } as const;

export interface ReleaseApproval { id: string; approver: string; role: string; decision: 'approved' | 'revoked'; at: string }
export interface ReleaseEvidenceSections {
  /** What the decision is about. Every other commit in the record must be this one. */
  subject: { passportRoot: string; repository: string; commit: string };
  pullRequest?: { number: number; headCommit: string; state: 'open' | 'merged' | 'closed' };
  build?: { id: string; status: 'passed' | 'failed' | 'cancelled'; commit: string; finishedAt: string; tests: { passed: number; failed: number; skipped: number } };
  deployment?: { id: string; environment: string; commit: string; status: 'succeeded' | 'failed' | 'rolled-back'; deployedAt: string };
  approvals?: ReleaseApproval[];
  /** A pointer for people (a CI run address). Never checked and never trusted. */
  provider?: { name: string; reference: string };
  /** The tenant. Named "audit" because the shared signature statement binds the tenant from sections.audit.tenantId. */
  audit: { tenantId: string };
}
export interface ReleaseEvidence {
  schema: typeof EVIDENCE_SCHEMA; createdAt: string;
  generator: { evidenceVersion: typeof EVIDENCE_VERSION };
  digests: { canonicalization: typeof CANONICAL_ID; root: string };
  sections: ReleaseEvidenceSections;
  signature?: unknown;
}
export type EvidenceDraft = Omit<ReleaseEvidence, 'digests' | 'signature'>;
export type Problem = { code: string; explanation: string };

const HEX64 = /^[a-f0-9]{64}$/; const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/; const ID = /^[A-Za-z0-9_.:@/#+-]{1,200}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const isRecord = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
const time = (value: unknown) => typeof value === 'string' && ISO.test(value) && Number.isFinite(Date.parse(value));
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= EVIDENCE_LIMITS.count;
const text = (value: unknown, pattern: RegExp = ID) => typeof value === 'string' && value.length <= EVIDENCE_LIMITS.text && pattern.test(value);

/** The digest a record carries: SHA-256 of the canonical record without its digests and signature. */
export function evidenceDigest(record: EvidenceDraft | ReleaseEvidence): string {
  const { digests: _d, signature: _s, ...body } = record as ReleaseEvidence;
  return sha256Hex(canonical(body));
}
/** Seals a draft. Used by CI tooling and the tests; the verifier never seals anything. */
export function sealEvidence(draft: EvidenceDraft): ReleaseEvidence {
  const problem = shapeProblem({ ...draft, digests: { canonicalization: CANONICAL_ID, root: '0'.repeat(64) } });
  if (problem) throw new Error(problem.explanation);
  return { ...draft, digests: { canonicalization: CANONICAL_ID, root: evidenceDigest(draft) } };
}

/** Exact keys only: an unknown field is refused rather than ignored, so nothing unchecked can ride along under a signature. */
function exact(value: unknown, name: string, required: string[], optional: string[] = []): Problem | null {
  if (!isRecord(value)) return { code: 'EVIDENCE_MALFORMED', explanation: `${name} is not an object.` };
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) return { code: 'EVIDENCE_MALFORMED', explanation: `${name} has an unexpected field "${key.slice(0, 40)}".` };
  for (const key of required) if (!(key in value)) return { code: 'EVIDENCE_MALFORMED', explanation: `${name} has no "${key}".` };
  return null;
}
const bad = (explanation: string): Problem => ({ code: 'EVIDENCE_MALFORMED', explanation });

/** The first structural problem, or null. Schema and version problems get their own code so CI can tell them apart. */
export function shapeProblem(record: unknown): Problem | null {
  if (!isRecord(record)) return bad('The record is not a JSON object.');
  if (record.schema !== EVIDENCE_SCHEMA) return { code: 'EVIDENCE_SCHEMA_UNSUPPORTED', explanation: `The schema is not ${EVIDENCE_SCHEMA}.` };
  if (!isRecord(record.generator) || record.generator.evidenceVersion !== EVIDENCE_VERSION) return { code: 'EVIDENCE_SCHEMA_UNSUPPORTED', explanation: `The evidence version is not ${EVIDENCE_VERSION}.` };
  const top = exact(record, 'The record', ['schema', 'createdAt', 'generator', 'digests', 'sections'], ['signature']) ?? exact(record.generator, 'generator', ['evidenceVersion'])
    ?? exact(record.digests, 'digests', ['canonicalization', 'root']);
  if (top) return top;
  if (record.digests.canonicalization !== CANONICAL_ID || !HEX64.test(record.digests.root)) return bad('The digests are not a king-canonical-json-1 SHA-256 digest.');
  if (!time(record.createdAt)) return bad('createdAt is not a UTC time such as 2026-12-19T10:00:00Z.');
  const s = record.sections;
  const sections = exact(s, 'sections', ['subject', 'audit'], ['pullRequest', 'build', 'deployment', 'approvals', 'provider']);
  if (sections) return sections;
  const subject = exact(s.subject, 'subject', ['passportRoot', 'repository', 'commit']);
  if (subject) return subject;
  if (!HEX64.test(s.subject.passportRoot)) return bad('subject.passportRoot is not a SHA-256 digest.');
  if (!text(s.subject.repository, REPOSITORY)) return bad('subject.repository is not "owner/name".');
  if (typeof s.subject.commit !== 'string' || !COMMIT.test(s.subject.commit)) return bad('subject.commit is not a full lowercase commit id (40 or 64 hexadecimal characters).');
  const audit = exact(s.audit, 'audit', ['tenantId']);
  if (audit) return audit;
  if (!text(s.audit.tenantId)) return bad('audit.tenantId is not a short identifier.');
  if (s.pullRequest !== undefined) {
    const problem = exact(s.pullRequest, 'pullRequest', ['number', 'headCommit', 'state']); if (problem) return problem;
    if (!Number.isSafeInteger(s.pullRequest.number) || s.pullRequest.number < 1 || s.pullRequest.number > 1e9) return bad('pullRequest.number is not a positive whole number.');
    if (typeof s.pullRequest.headCommit !== 'string' || !COMMIT.test(s.pullRequest.headCommit)) return bad('pullRequest.headCommit is not a full commit id.');
    if (!['open', 'merged', 'closed'].includes(s.pullRequest.state)) return bad('pullRequest.state is not open, merged or closed.');
  }
  if (s.build !== undefined) {
    const problem = exact(s.build, 'build', ['id', 'status', 'commit', 'finishedAt', 'tests']) ?? exact(s.build.tests, 'build.tests', ['passed', 'failed', 'skipped']); if (problem) return problem;
    if (!text(s.build.id)) return bad('build.id is not a short identifier.');
    if (!['passed', 'failed', 'cancelled'].includes(s.build.status)) return bad('build.status is not passed, failed or cancelled.');
    if (typeof s.build.commit !== 'string' || !COMMIT.test(s.build.commit)) return bad('build.commit is not a full commit id.');
    if (!time(s.build.finishedAt)) return bad('build.finishedAt is not a UTC time.');
    if (!count(s.build.tests.passed) || !count(s.build.tests.failed) || !count(s.build.tests.skipped)) return bad('build.tests holds counts that are not whole numbers from 0 to 10,000,000.');
  }
  if (s.deployment !== undefined) {
    const problem = exact(s.deployment, 'deployment', ['id', 'environment', 'commit', 'status', 'deployedAt']); if (problem) return problem;
    if (!text(s.deployment.id) || !text(s.deployment.environment, /^[a-z][a-z0-9-]{0,39}$/)) return bad('deployment.id or deployment.environment is not a short identifier (environment: lowercase, for example "staging").');
    if (typeof s.deployment.commit !== 'string' || !COMMIT.test(s.deployment.commit)) return bad('deployment.commit is not a full commit id.');
    if (!['succeeded', 'failed', 'rolled-back'].includes(s.deployment.status)) return bad('deployment.status is not succeeded, failed or rolled-back.');
    if (!time(s.deployment.deployedAt)) return bad('deployment.deployedAt is not a UTC time.');
  }
  if (s.approvals !== undefined) {
    if (!Array.isArray(s.approvals) || s.approvals.length > EVIDENCE_LIMITS.approvals) return bad(`approvals is not a list of at most ${EVIDENCE_LIMITS.approvals} entries.`);
    const ids = new Set<string>();
    for (const item of s.approvals) {
      const problem = exact(item, 'An approval', ['id', 'approver', 'role', 'decision', 'at']); if (problem) return problem;
      if (!text(item.id) || !text(item.approver) || !text(item.role, /^[A-Za-z][A-Za-z0-9 _-]{0,59}$/)) return bad('An approval has an id, approver or role that is not a short identifier.');
      if (ids.has(item.id)) return bad(`Approval id "${item.id}" appears twice.`); ids.add(item.id);
      if (!['approved', 'revoked'].includes(item.decision)) return bad('An approval decision is not approved or revoked.');
      if (!time(item.at)) return bad('An approval time is not a UTC time.');
    }
  }
  if (s.provider !== undefined) {
    const problem = exact(s.provider, 'provider', ['name', 'reference']); if (problem) return problem;
    if (!text(s.provider.name, /^[A-Za-z0-9 ._-]{1,60}$/) || typeof s.provider.reference !== 'string' || s.provider.reference.length > EVIDENCE_LIMITS.text || /[\u0000-\u001f]/.test(s.provider.reference)) return bad('provider.name or provider.reference is not short plain text.');
  }
  return null;
}

/** Approvers whose latest entry is "approved", in time order. A later revocation by the same approver withdraws theirs. */
export function standingApprovals(approvals: ReleaseApproval[] = []): ReleaseApproval[] {
  const latest = new Map<string, ReleaseApproval>();
  for (const item of [...approvals].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id))) latest.set(item.approver, item);
  return [...latest.values()].filter((item) => item.decision === 'approved').sort((a, b) => a.approver.localeCompare(b.approver));
}

/** What the caller established about the Passport with the existing Passport verifier. This module never re-verifies it. */
export interface PassportFacts { root: string; tenantId: string | null; createdAt: string; intact: boolean }
export interface EvidenceOptions {
  passport: PassportFacts;
  /** The tenant the operator expects. Required: evidence is never accepted for "any tenant". */
  expectTenant: string;
  now: string;
  /** Default 168 hours (7 days). Older evidence is stale. */
  maxAgeHours?: number;
  /** Values the operator got from their own system. Each one that is given is compared, and the item is then CHECKED_HERE. */
  expect?: { commit?: string; repository?: string; environment?: string };
  signature?: { engine: MlDsaEngine | null; trust: TrustStore | null; minimumAlgorithm?: AlgorithmId };
  /** Fail unless the record is signed by a key the trust store vouches for, for this tenant. */
  requireTrustedSigner?: boolean;
}
export type Basis = 'CHECKED_HERE' | 'SIGNED_CLAIM' | 'UNSIGNED_CLAIM';
export interface EvidenceItem { id: string; title: string; basis: Basis; detail: string }
export interface EvidenceVerification {
  verdict: 'ACCEPTED' | 'REJECTED';
  problems: Problem[];
  evidenceRoot: string | null;
  record: ReleaseEvidence | null;
  /**
   * NOT_EVALUATED: verification stopped before the signature step (for example a digest or binding failure), so nothing is
   * known about the signature. UNSIGNED: the signature step was reached and the record carries no signature.
   */
  signer: { trust: SignatureResult['trust'] | 'UNSIGNED' | 'NOT_EVALUATED'; fingerprint: string | null; label: string | null };
  items: EvidenceItem[];
  notes: string[];
}

const HOUR = 3_600_000; const SKEW = 5 * 60_000;

/** Parses and checks one record against the Passport it claims to describe. Every failure rejects; nothing is skipped. */
export function verifyReleaseEvidence(input: string | unknown, options: EvidenceOptions): EvidenceVerification {
  const out: EvidenceVerification = { verdict: 'REJECTED', problems: [], evidenceRoot: null, record: null, signer: { trust: 'NOT_EVALUATED', fingerprint: null, label: null }, items: [], notes: [] };
  const reject = (code: string, explanation: string) => { out.problems.push({ code, explanation }); return out; };
  let record: unknown = input;
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > EVIDENCE_LIMITS.bytes) return reject('EVIDENCE_TOO_LARGE', `The record is larger than ${EVIDENCE_LIMITS.bytes} bytes.`);
    try { record = JSON.parse(input); } catch { return reject('EVIDENCE_UNREADABLE', 'The record is not valid JSON.'); }
  } else {
    let size = 0; try { size = new TextEncoder().encode(JSON.stringify(input)).length; } catch { return reject('EVIDENCE_UNREADABLE', 'The record cannot be read.'); }
    if (size > EVIDENCE_LIMITS.bytes) return reject('EVIDENCE_TOO_LARGE', `The record is larger than ${EVIDENCE_LIMITS.bytes} bytes.`);
  }
  const shape = shapeProblem(record); if (shape) return reject(shape.code, shape.explanation);
  const value = record as ReleaseEvidence; const s = value.sections;
  let digest: string; try { digest = evidenceDigest(value); } catch { return reject('EVIDENCE_UNREADABLE', 'The record cannot be put in canonical form.'); }
  if (digest !== value.digests.root) return reject('EVIDENCE_DIGEST_DIFFERS', 'The record was changed after it was sealed: its digest does not match its content.');
  out.evidenceRoot = digest; out.record = value;

  // Binding to the Passport and the tenant. These are checked here, against the Passport the operator supplied.
  if (!options.expectTenant) return reject('TENANT_REQUIRED', 'No expected tenant was given. Evidence is never accepted for any tenant.');
  if (!options.passport.intact) return reject('PASSPORT_NOT_INTACT', 'The Passport did not pass its own integrity check, so nothing can be bound to it.');
  if (s.subject.passportRoot !== options.passport.root) return reject('PASSPORT_ROOT_MISMATCH', 'The record is for a different Passport: its passport root does not match the Passport given.');
  if (s.audit.tenantId !== options.expectTenant) return reject('TENANT_MISMATCH', `The record is for tenant ${s.audit.tenantId.slice(0, 40)}, not the expected ${options.expectTenant.slice(0, 40)}.`);
  if (options.passport.tenantId !== options.expectTenant) return reject('TENANT_MISMATCH', `The Passport is for tenant ${(options.passport.tenantId ?? '(none recorded)').slice(0, 40)}, not the expected ${options.expectTenant.slice(0, 40)}.`);

  // Internal consistency: one commit throughout.
  for (const [name, commit] of [['pull request head', s.pullRequest?.headCommit], ['build', s.build?.commit], ['deployment', s.deployment?.commit]] as const) {
    if (commit !== undefined && commit !== s.subject.commit) return reject('COMMIT_MISMATCH', `The ${name} commit ${commit.slice(0, 12)} is not the release commit ${s.subject.commit.slice(0, 12)}.`);
  }
  // Operator-supplied expectations.
  const expect = options.expect ?? {};
  if (expect.commit !== undefined && expect.commit !== s.subject.commit) return reject('COMMIT_MISMATCH', `The record is for commit ${s.subject.commit.slice(0, 12)}, not the expected ${String(expect.commit).slice(0, 12)}.`);
  if (expect.repository !== undefined && expect.repository !== s.subject.repository) return reject('REPOSITORY_MISMATCH', `The record is for ${s.subject.repository}, not the expected ${String(expect.repository).slice(0, 100)}.`);
  if (expect.environment !== undefined && expect.environment !== s.deployment?.environment) return reject('ENVIRONMENT_MISMATCH', s.deployment ? `The deployment is to ${s.deployment.environment}, not the expected ${String(expect.environment).slice(0, 40)}.` : `The expected environment ${String(expect.environment).slice(0, 40)} was given, but the record has no deployment.`);

  // Freshness and time order. Every time in the record is a claim; these checks only refuse impossible or old ones.
  const now = Date.parse(options.now); const created = Date.parse(value.createdAt);
  if (!Number.isFinite(now)) return reject('CLOCK_REQUIRED', 'The verifier has no readable clock.');
  const maxAge = options.maxAgeHours ?? 168;
  if (!(maxAge > 0)) return reject('EVIDENCE_POLICY_INVALID', 'The maximum age must be a positive number of hours.');
  if (created > now + SKEW) return reject('EVIDENCE_IN_FUTURE', 'The record claims a creation time later than the verifier\'s clock.');
  if (now - created > maxAge * HOUR) return reject('EVIDENCE_STALE', `The record is ${Math.floor((now - created) / HOUR)} hours old. The limit is ${maxAge}.`);
  if (created < Date.parse(options.passport.createdAt)) return reject('EVIDENCE_PREDATES_PASSPORT', 'The record claims to be created before the Passport it describes existed.');
  const later = [['build', s.build?.finishedAt], ['deployment', s.deployment?.deployedAt], ...(s.approvals ?? []).map((item) => [`approval ${item.id}`, item.at])].find(([, at]) => at !== undefined && Date.parse(at as string) > created + SKEW);
  if (later) return reject('EVIDENCE_TIME_ORDER', `The ${later[0]} time is after the record was created. A record cannot describe its own future.`);

  // Signature, with the existing passport signature check. Its tenant binding reads sections.audit.tenantId.
  let signedTrusted = false;
  if (value.signature === undefined) out.signer = { trust: 'UNSIGNED', fingerprint: null, label: null };
  else {
    const result = checkSignature(value as unknown as Record<string, any>, options.signature?.engine ?? null, options.signature?.trust ?? null,
      { expectedTenant: options.expectTenant, now: options.now, minimumAlgorithm: options.signature?.minimumAlgorithm, requireSignature: false });
    out.signer = { trust: result.trust, fingerprint: result.signer?.fingerprint ?? null, label: result.signer?.label ?? null };
    if (result.trust === 'REJECTED') { for (const problem of result.problems) out.problems.push(problem); return out; }
    signedTrusted = result.trust === 'TRUSTED';
    out.notes.push(...result.notes);
  }
  if (options.requireTrustedSigner && !signedTrusted) {
    return reject('SIGNER_NOT_TRUSTED', value.signature === undefined ? 'A trusted signer is required, but the record is not signed.'
      : out.signer.trust === 'NOT_CHECKED' ? 'A trusted signer is required, but this environment could not check the signature.' : 'A trusted signer is required, but no key in your trust store vouches for this record.');
  }

  const claim: Basis = signedTrusted ? 'SIGNED_CLAIM' : 'UNSIGNED_CLAIM';
  const claimed = signedTrusted ? 'Claimed by the trusted signer. The signature shows who vouches for it, not that it happened.' : 'Claimed by the record. Nobody vouches for it.';
  out.items.push({ id: 'passport', title: 'Bound to this Passport and tenant', basis: 'CHECKED_HERE', detail: `Passport root ${options.passport.root.slice(0, 16)}… and tenant ${options.expectTenant.slice(0, 40)} match the Passport you gave.` });
  out.items.push({ id: 'commit', title: `Release commit ${s.subject.commit.slice(0, 12)} in ${s.subject.repository}`, basis: expect.commit !== undefined && expect.repository !== undefined ? 'CHECKED_HERE' : claim,
    detail: expect.commit !== undefined && expect.repository !== undefined ? 'Matches the commit and repository your CI supplied.' : `${claimed}${expect.commit !== undefined ? ' The commit matches the one your CI supplied; the repository was not compared.' : ''}` });
  if (s.pullRequest) out.items.push({ id: 'pull-request', title: `Pull request #${s.pullRequest.number} (${s.pullRequest.state})`, basis: claim, detail: claimed });
  if (s.build) out.items.push({ id: 'build', title: `Build ${s.build.id}: ${s.build.status}, ${s.build.tests.passed} passed, ${s.build.tests.failed} failed, ${s.build.tests.skipped} skipped`, basis: claim, detail: claimed });
  if (s.deployment) out.items.push({ id: 'deployment', title: `Deployment ${s.deployment.id} to ${s.deployment.environment}: ${s.deployment.status}`, basis: claim,
    detail: expect.environment !== undefined ? `${claimed} The environment matches the one you expected.` : claimed });
  for (const item of s.approvals ?? []) out.items.push({ id: `approval:${item.id}`, title: `${item.decision === 'approved' ? 'Approval' : 'Revocation'} by ${item.approver} (${item.role})`, basis: claim, detail: claimed });
  if (s.provider) out.notes.push(`Provider reference "${s.provider.reference}" is shown for people to follow up. It was not opened or checked.`);
  out.notes.push('No provider was contacted. A record shows what its maker states; only items marked "checked here" were compared with something this verifier holds.');
  out.verdict = 'ACCEPTED';
  return out;
}

export type Mandatory = 'pull-request' | 'build' | 'deployment' | 'approval';
export interface ReleasePolicy { required: Mandatory[]; minApprovals: number }
export const DEFAULT_RELEASE_POLICY: ReleasePolicy = { required: ['build', 'approval'], minApprovals: 1 };
export interface ReleaseDecision { decision: 'PASS' | 'FAIL'; reasons: Problem[] }

/** The CI decision. Fail-closed: a rejected record, missing mandatory evidence or any failing item fails, and nothing passes by default. */
export function releaseGate(verification: EvidenceVerification, policy: ReleasePolicy = DEFAULT_RELEASE_POLICY): ReleaseDecision {
  const reasons: Problem[] = [];
  if (verification.verdict !== 'ACCEPTED' || !verification.record) return { decision: 'FAIL', reasons: verification.problems.length ? verification.problems : [{ code: 'EVIDENCE_REJECTED', explanation: 'The record was not accepted.' }] };
  if (!Number.isSafeInteger(policy.minApprovals) || policy.minApprovals < 0) return { decision: 'FAIL', reasons: [{ code: 'EVIDENCE_POLICY_INVALID', explanation: 'The minimum number of approvals must be a whole number from 0.' }] };
  const s = verification.record.sections;
  for (const item of policy.required) {
    const present = item === 'pull-request' ? !!s.pullRequest : item === 'build' ? !!s.build : item === 'deployment' ? !!s.deployment : (s.approvals?.length ?? 0) > 0;
    if (!present) reasons.push({ code: 'MANDATORY_EVIDENCE_MISSING', explanation: `The policy requires ${item} evidence and the record has none.` });
  }
  if (s.build && (s.build.status !== 'passed' || s.build.tests.failed > 0)) reasons.push({ code: 'BUILD_NOT_PASSED', explanation: `Build ${s.build.id} is ${s.build.status} with ${s.build.tests.failed} failed tests.` });
  if (s.deployment && s.deployment.status !== 'succeeded') reasons.push({ code: 'DEPLOYMENT_NOT_SUCCEEDED', explanation: `Deployment ${s.deployment.id} is ${s.deployment.status}.` });
  const standing = standingApprovals(s.approvals);
  if (policy.required.includes('approval') || policy.minApprovals > 0) {
    const revoked = (s.approvals ?? []).filter((item) => item.decision === 'revoked').map((item) => item.approver);
    if (standing.length < Math.max(policy.minApprovals, policy.required.includes('approval') ? 1 : 0)) {
      reasons.push({ code: revoked.length ? 'APPROVAL_REVOKED' : 'APPROVAL_MISSING', explanation: `${standing.length} standing approval${standing.length === 1 ? '' : 's'}; the policy needs ${Math.max(policy.minApprovals, 1)}.${revoked.length ? ` Revoked by: ${[...new Set(revoked)].join(', ')}.` : ''}` });
    }
  }
  return { decision: reasons.length ? 'FAIL' : 'PASS', reasons };
}
