// @vitest-environment node
/**
 * Connected release evidence (src/release): binding, tampering, freshness, tenant isolation, trusted signers, the
 * fail-closed CI decision and evidence-change revalidation. Keys are made here in memory and discarded.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nobleEngine } from '../../../../pqc/src/engine';
import { generateKey, signPassport } from '../../../../pqc/src/signer';
import { verifyPassportText } from '../../../../src/passport/verify';
import { addKey, emptyStore, revokeKey } from '../../../../src/pqc/trust';
import type { FormalManifest } from '../../../../src/passport/spec';
import { DEFAULT_RELEASE_POLICY, EVIDENCE_LIMITS, evidenceDigest, releaseGate, sealEvidence, verifyReleaseEvidence, type EvidenceDraft, type EvidenceOptions, type ReleaseEvidence } from '../../../../src/release/evidence';
import { revalidateRelease } from '../../../../src/release/revalidate';
import { checkRelease } from '../../../../src/release/check';
import manifest from './formalAssurance.generated.json';
import history from '../../../../src/passport/formal-history.json';
import { seal } from '../../../../src/passport/tools';

const root = join(__dirname, '../../../..');
const passportText = readFileSync(join(root, 'verifier/samples/passport-valid.json'), 'utf8');
const passport = JSON.parse(passportText);
const TENANT: string = passport.sections.audit.tenantId;
const CREATED: string = passport.createdAt;
const at = (hours: number) => new Date(Date.parse(CREATED) + hours * 3_600_000).toISOString();
const NOW = at(6);
const COMMIT = 'a'.repeat(40); const OTHER = 'b'.repeat(40);
const FAST = { N: 2 ** 14, r: 8, p: 1 }; const PASS = 'a long test passphrase 123';
const signer = generateKey('ML-DSA-65', PASS, 'ci signer (test)', CREATED, FAST);
const stranger = generateKey('ML-DSA-65', PASS, 'stranger (test)', CREATED, FAST);
const trust = addKey(emptyStore('test store', CREATED), { keyId: signer.publicFile.keyId, algorithm: 'ML-DSA-65', publicKey: signer.publicFile.publicKey, label: 'ci signer', tenantIds: [TENANT] }, CREATED);

let facts: EvidenceOptions['passport'];
const passportFacts = async () => {
  if (facts) return facts;
  const checked = await verifyPassportText(passportText, { manifest: manifest as unknown as FormalManifest, now: NOW });
  expect(checked.summary.verdict).not.toBe('REJECTED');
  facts = { root: checked.passportRoot!, tenantId: TENANT, createdAt: checked.summary.asOf.createdAt!, intact: checked.summary.evidenceIntegrity === 'INTACT' };
  return facts;
};
const draft = (change: (d: EvidenceDraft) => void = () => {}): EvidenceDraft => {
  const value: EvidenceDraft = {
    schema: 'king-release-evidence-1', createdAt: at(3), generator: { evidenceVersion: '1.0.0' },
    sections: {
      subject: { passportRoot: passport.digests.root, repository: 'acme/payments', commit: COMMIT },
      pullRequest: { number: 42, headCommit: COMMIT, state: 'merged' },
      build: { id: 'build-100', status: 'passed', commit: COMMIT, finishedAt: at(2), tests: { passed: 1195, failed: 0, skipped: 0 } },
      deployment: { id: 'deploy-7', environment: 'staging', commit: COMMIT, status: 'succeeded', deployedAt: at(2.5) },
      approvals: [{ id: 'ap-1', approver: 'release-manager', role: 'Release manager', decision: 'approved', at: at(2.8) }],
      provider: { name: 'Example CI', reference: 'run 100' },
      audit: { tenantId: TENANT },
    },
  };
  change(value); return value;
};
const sign = (record: ReleaseEvidence, key = signer) => signPassport(record as never, key.privateFile, PASS, at(3.1)) as unknown as ReleaseEvidence;
const options = async (extra: Partial<EvidenceOptions> = {}): Promise<EvidenceOptions> => ({
  passport: await passportFacts(), expectTenant: TENANT, now: NOW, signature: { engine: nobleEngine, trust }, requireTrustedSigner: true, ...extra,
});
const check = async (record: unknown, extra: Partial<EvidenceOptions> = {}) => verifyReleaseEvidence(typeof record === 'string' ? record : JSON.stringify(record), await options(extra));
const codes = (result: { problems: Array<{ code: string }> }) => result.problems.map((item) => item.code);

describe('release evidence: acceptance and the claim/checked distinction', () => {
  it('accepts a sealed, signed record bound to the Passport and tenant, and labels every item by what was actually checked', async () => {
    const signed = sign(sealEvidence(draft()));
    const result = await check(signed, { expect: { commit: COMMIT, repository: 'acme/payments', environment: 'staging' } });
    expect(result.verdict).toBe('ACCEPTED'); expect(result.signer.trust).toBe('TRUSTED');
    const basis = Object.fromEntries(result.items.map((item) => [item.id, item.basis]));
    expect(basis).toMatchObject({ passport: 'CHECKED_HERE', commit: 'CHECKED_HERE', build: 'SIGNED_CLAIM', deployment: 'SIGNED_CLAIM', 'approval:ap-1': 'SIGNED_CLAIM', 'pull-request': 'SIGNED_CLAIM' });
    // A signature is never presented as proof that the build ran or the approval happened.
    for (const item of result.items.filter((entry) => entry.basis === 'SIGNED_CLAIM')) expect(item.detail).toMatch(/not that it happened/);
    expect(result.notes.join(' ')).toMatch(/No provider was contacted/);
    expect(releaseGate(result, { required: ['build', 'deployment', 'approval', 'pull-request'], minApprovals: 1 })).toEqual({ decision: 'PASS', reasons: [] });
  });

  it('without CI-supplied values the commit is only a claim, and an unsigned record is an unsigned claim', async () => {
    const sealed = sealEvidence(draft());
    expect((await check(sign(sealed))).items.find((item) => item.id === 'commit')!.basis).toBe('SIGNED_CLAIM');
    const unsigned = await check(sealed, { requireTrustedSigner: false });
    expect(unsigned.verdict).toBe('ACCEPTED'); expect(unsigned.signer.trust).toBe('UNSIGNED');
    expect(unsigned.items.filter((item) => item.id !== 'passport').every((item) => item.basis === 'UNSIGNED_CLAIM')).toBe(true);
  });
});

describe('release evidence: adversarial rejection (fail closed)', () => {
  it('rejects a record modified after sealing, and a record modified after signing', async () => {
    const sealed = sealEvidence(draft());
    const edited = structuredClone(sealed); edited.sections.build!.tests.failed = 0; edited.sections.build!.status = 'passed'; edited.sections.build!.tests.passed = 9999;
    expect(codes(await check(edited, { requireTrustedSigner: false }))).toEqual(['EVIDENCE_DIGEST_DIFFERS']);
    // Re-sealed after the edit, under the original signature: the signature no longer describes the bytes.
    const signed = sign(sealed); const resealed = { ...sealEvidence({ ...structuredClone(signed), sections: { ...signed.sections, build: { ...signed.sections.build!, status: 'failed' as const } } } as never), signature: signed.signature };
    expect(codes(await check(resealed))).toEqual(['STATEMENT_DIFFERS']);
  });

  it('rejects a commit mismatch inside the record and against the commit CI supplied', async () => {
    expect(codes(await check(sign(sealEvidence(draft((d) => { d.sections.build!.commit = OTHER; })))))).toEqual(['COMMIT_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft((d) => { d.sections.deployment!.commit = OTHER; })))))).toEqual(['COMMIT_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft())), { expect: { commit: OTHER } }))).toEqual(['COMMIT_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft())), { expect: { repository: 'acme/other' } }))).toEqual(['REPOSITORY_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft())), { expect: { environment: 'production' } }))).toEqual(['ENVIRONMENT_MISMATCH']);
  });

  it('isolates tenants: wrong record tenant, wrong expected tenant, a key not bound to the tenant, and no tenant at all', async () => {
    expect(codes(await check(sign(sealEvidence(draft((d) => { d.sections.audit.tenantId = 'tenant-other'; })))))).toEqual(['TENANT_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft())), { expectTenant: 'tenant-other' }))).toEqual(['TENANT_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft())), { passport: { ...(await passportFacts()), tenantId: 'tenant-other' } }))).toEqual(['TENANT_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft())), { expectTenant: '' }))).toEqual(['TENANT_REQUIRED']);
    const otherTenantStore = addKey(emptyStore('other', CREATED), { keyId: signer.publicFile.keyId, algorithm: 'ML-DSA-65', publicKey: signer.publicFile.publicKey, label: 'ci', tenantIds: ['tenant-other'] }, CREATED);
    expect(codes(await check(sign(sealEvidence(draft())), { signature: { engine: nobleEngine, trust: otherTenantStore } }))).toEqual(['KEY_NOT_FOR_TENANT']);
  });

  it('binds to one Passport: another root, or a Passport that failed its own check, is refused', async () => {
    expect(codes(await check(sign(sealEvidence(draft((d) => { d.sections.subject.passportRoot = 'c'.repeat(64); })))))).toEqual(['PASSPORT_ROOT_MISMATCH']);
    expect(codes(await check(sign(sealEvidence(draft())), { passport: { ...(await passportFacts()), intact: false } }))).toEqual(['PASSPORT_NOT_INTACT']);
  });

  it('enforces freshness and time order', async () => {
    expect(codes(await check(sign(sealEvidence(draft())), { now: at(3 + 169) }))).toEqual(['EVIDENCE_STALE']);
    expect(codes(await check(sign(sealEvidence(draft())), { now: at(5), maxAgeHours: 1 }))).toEqual(['EVIDENCE_STALE']);
    expect(codes(await check(sealEvidence(draft((d) => { d.createdAt = at(30); })), { requireTrustedSigner: false }))).toEqual(['EVIDENCE_IN_FUTURE']);
    expect(codes(await check(sealEvidence(draft((d) => { d.createdAt = at(-1); d.sections.build!.finishedAt = at(-2); d.sections.deployment!.deployedAt = at(-2); d.sections.approvals![0].at = at(-2); })), { requireTrustedSigner: false }))).toEqual(['EVIDENCE_PREDATES_PASSPORT']);
    expect(codes(await check(sealEvidence(draft((d) => { d.sections.approvals![0].at = at(4); })), { requireTrustedSigner: false }))).toEqual(['EVIDENCE_TIME_ORDER']);
    expect(codes(await check(sign(sealEvidence(draft())), { maxAgeHours: 0 }))).toEqual(['EVIDENCE_POLICY_INVALID']);
  });

  it('rejects unsupported schemas, versions, unknown fields and oversize records', async () => {
    const sealed = sealEvidence(draft());
    expect(codes(await check({ ...sealed, schema: 'king-release-evidence-2' }, { requireTrustedSigner: false }))).toEqual(['EVIDENCE_SCHEMA_UNSUPPORTED']);
    expect(codes(await check({ ...sealed, generator: { evidenceVersion: '9.0.0' } }, { requireTrustedSigner: false }))).toEqual(['EVIDENCE_SCHEMA_UNSUPPORTED']);
    expect(codes(await check({ ...sealed, sections: { ...sealed.sections, build: { ...sealed.sections.build, verifiedByProvider: true } } }, { requireTrustedSigner: false }))).toEqual(['EVIDENCE_MALFORMED']);
    expect(codes(await check({ ...sealed, extra: 1 }, { requireTrustedSigner: false }))).toEqual(['EVIDENCE_MALFORMED']);
    expect(codes(await check('{not json', { requireTrustedSigner: false }))).toEqual(['EVIDENCE_UNREADABLE']);
    expect(codes(await check(' '.repeat(EVIDENCE_LIMITS.bytes + 1), { requireTrustedSigner: false }))).toEqual(['EVIDENCE_TOO_LARGE']);
    expect(() => sealEvidence(draft((d) => { d.sections.approvals = Array.from({ length: 17 }, (_, i) => ({ id: `a${i}`, approver: `p${i}`, role: 'Owner', decision: 'approved', at: at(1) })); }))).toThrow(/at most 16/);
    expect(() => sealEvidence(draft((d) => { d.sections.subject.commit = 'ABC'; }))).toThrow(/full lowercase commit/);
  });

  it('rejects untrusted, revoked and missing signatures when a trusted signer is required', async () => {
    const sealed = sealEvidence(draft());
    expect(codes(await check(sign(sealed, stranger)))).toEqual(['SIGNER_NOT_TRUSTED']);
    expect(codes(await check(sealed))).toEqual(['SIGNER_NOT_TRUSTED']);
    expect(codes(await check(sign(sealed), { signature: { engine: null, trust } }))).toEqual(['SIGNER_NOT_TRUSTED']);
    expect(codes(await check(sign(sealed), { signature: { engine: nobleEngine, trust: revokeKey(trust, signer.publicFile.keyId, at(1), 'test') } }))).toEqual(['KEY_REVOKED']);
    const flipped = structuredClone(sign(sealed)) as any; flipped.signature.signature = flipped.signature.signature.replace(/^./, (c: string) => (c === 'A' ? 'B' : 'A'));
    expect(codes(await check(flipped))).toEqual(['SIGNATURE_INVALID']);
  });

  it('cannot be confused with a Passport signature: the record schema is inside the signed statement', async () => {
    const signed = sign(sealEvidence(draft())) as any;
    expect(signed.signature.statement.passport.schema).toBe('king-release-evidence-1');
    const asPassport = await verifyPassportText(JSON.stringify(signed), { manifest: manifest as unknown as FormalManifest, now: NOW });
    expect(asPassport.summary.verdict).toBe('REJECTED');
  });
});

describe('release gate: fail-closed CI decision', () => {
  it('fails on missing mandatory evidence, a failed build, a failed deployment and a revoked approval', async () => {
    const result = async (change: (d: EvidenceDraft) => void) => releaseGate(await check(sign(sealEvidence(draft(change)))), { required: ['build', 'deployment', 'approval'], minApprovals: 1 });
    expect((await result((d) => { delete d.sections.build; })).reasons.map((r) => r.code)).toEqual(['MANDATORY_EVIDENCE_MISSING']);
    expect((await result((d) => { d.sections.build!.status = 'failed'; d.sections.build!.tests.failed = 3; })).reasons.map((r) => r.code)).toEqual(['BUILD_NOT_PASSED']);
    expect((await result((d) => { d.sections.build!.tests.failed = 1; })).decision).toBe('FAIL');
    expect((await result((d) => { d.sections.deployment!.status = 'rolled-back'; })).reasons.map((r) => r.code)).toEqual(['DEPLOYMENT_NOT_SUCCEEDED']);
    const revoked = await result((d) => { d.sections.approvals!.push({ id: 'ap-2', approver: 'release-manager', role: 'Release manager', decision: 'revoked', at: at(2.9) }); });
    expect(revoked.reasons.map((r) => r.code)).toEqual(['APPROVAL_REVOKED']);
    expect((await result((d) => { d.sections.approvals = []; })).reasons.map((r) => r.code)).toEqual(['MANDATORY_EVIDENCE_MISSING', 'APPROVAL_MISSING']);
  });
  it('a rejected record always fails, and an invalid policy fails rather than passing', async () => {
    const rejected = await check(sealEvidence(draft()));
    expect(releaseGate(rejected)).toMatchObject({ decision: 'FAIL', reasons: [{ code: 'SIGNER_NOT_TRUSTED' }] });
    expect(releaseGate(await check(sign(sealEvidence(draft()))), { required: [], minApprovals: -1 }).decision).toBe('FAIL');
    expect(DEFAULT_RELEASE_POLICY).toEqual({ required: ['build', 'approval'], minApprovals: 1 });
  });
});

describe('continuous release assurance: evidence-change revalidation', () => {
  const policy = { required: ['build', 'deployment', 'approval'] as const, minApprovals: 1 };
  const context = { now: NOW, passportCreatedAt: CREATED, policy: { ...policy, required: [...policy.required] } };
  const base = sealEvidence(draft());
  const next = (change: (d: EvidenceDraft) => void) => sealEvidence(draft((d) => { d.createdAt = at(4); change(d); }));

  it('unchanged evidence keeps the recommendation standing', () => {
    const result = revalidateRelease(base, next(() => {}), context);
    expect(result).toMatchObject({ status: 'CURRENT', invalidations: [], recommendation: { status: 'STANDS', passportRoot: passport.digests.root } });
  });
  it.each([
    ['changed commit', (d: EvidenceDraft) => { d.sections.subject.commit = OTHER; d.sections.build!.commit = OTHER; d.sections.deployment!.commit = OTHER; d.sections.pullRequest!.headCommit = OTHER; }, ['COMMIT_CHANGED', 'DEPLOYMENT_CHANGED']],
    ['failed build', (d: EvidenceDraft) => { d.sections.build!.status = 'failed'; d.sections.build!.tests.failed = 2; }, ['BUILD_FAILED']],
    ['superseded build', (d: EvidenceDraft) => { d.sections.build!.id = 'build-101'; }, ['BUILD_SUPERSEDED']],
    ['revoked approval', (d: EvidenceDraft) => { d.sections.approvals!.push({ id: 'ap-2', approver: 'release-manager', role: 'Release manager', decision: 'revoked', at: at(3.5) }); }, ['APPROVAL_REVOKED']],
    ['changed deployment', (d: EvidenceDraft) => { d.sections.deployment!.environment = 'production'; }, ['DEPLOYMENT_CHANGED']],
    ['missing mandatory evidence', (d: EvidenceDraft) => { delete d.sections.deployment; }, ['DEPLOYMENT_CHANGED', 'MANDATORY_EVIDENCE_MISSING']],
  ])('%s invalidates the dependent recommendation with exact reasons and a next action', (_name, change, expected) => {
    const result = revalidateRelease(base, next(change), context);
    expect(result.status).toBe('INVALIDATED'); expect(result.recommendation.status).toBe('WITHDRAWN_PENDING_REVALIDATION');
    expect(result.invalidations.map((item) => item.code)).toEqual(expected);
    for (const item of result.invalidations) { expect(item.reason.length).toBeGreaterThan(10); expect(item.nextAction.length).toBeGreaterThan(10); }
  });
  it('a stale decision snapshot invalidates even when the evidence is unchanged; no current evidence means every requirement is missing', () => {
    expect(revalidateRelease(base, next(() => {}), { ...context, now: at(200) }).invalidations.map((item) => item.code)).toEqual(['SNAPSHOT_STALE']);
    expect(revalidateRelease(base, null, context).invalidations.map((item) => item.code)).toEqual(['MANDATORY_EVIDENCE_MISSING']);
  });
  it('is deterministic: the same inputs give byte-identical results', () => {
    const current = next((d) => { d.sections.build!.id = 'build-101'; d.sections.build!.status = 'failed'; });
    expect(JSON.stringify(revalidateRelease(base, current, context))).toBe(JSON.stringify(revalidateRelease(structuredClone(base), structuredClone(current), structuredClone(context))));
    expect(evidenceDigest(base)).toBe(base.digests.root);
  });
});

describe('defect D1 and duplicate reasons: checkRelease with an earlier accepted record', () => {
  const policy = { required: ['build', 'deployment', 'approval'] as Array<'build' | 'deployment' | 'approval'>, minApprovals: 1 };
  const previous = JSON.stringify(sign(sealEvidence(draft())));
  const run = (evidenceText: string, extra: Partial<Parameters<typeof checkRelease>[0]> = {}) => checkRelease({ passportText, evidenceText, previousText: previous,
    manifest: manifest as unknown as FormalManifest, now: NOW, expectTenant: TENANT, trust, engine: nobleEngine, policy, ...extra });
  const current = (change: (d: EvidenceDraft) => void = () => {}, key = signer) =>
    JSON.stringify(signPassport(sealEvidence(draft((d) => { d.createdAt = at(4); change(d); })) as never, key.privateFile, PASS, at(4.1)));
  const tampered = () => { const value = JSON.parse(current()); value.sections.build.tests.failed = 0; value.sections.build.id = 'build-edited'; return JSON.stringify(value); };

  it.each([
    ['an expected-commit mismatch', () => run(current(), { expect: { commit: OTHER } }), 'COMMIT_MISMATCH'],
    ['an expected-environment mismatch', () => run(current(), { expect: { environment: 'production' } }), 'ENVIRONMENT_MISMATCH'],
    ['a record edited after sealing', () => run(tampered()), 'EVIDENCE_DIGEST_DIFFERS'],
    ['an untrusted signer', () => run(current(() => {}, stranger)), 'SIGNER_NOT_TRUSTED'],
    ['a record for another tenant', () => run(current((d) => { d.sections.audit.tenantId = 'tenant-other'; })), 'TENANT_MISMATCH'],
  ])('%s is reported as a rejected current record with its own code, never as missing evidence', async (_name, go, code) => {
    const result = await go();
    expect(result.decision).toBe('FAIL');
    expect(result.recordReasons.map((item) => item.code)).toContain(code);
    expect(result.revalidation!.recommendation.status).toBe('WITHDRAWN_PENDING_REVALIDATION');
    expect(result.revalidation!.invalidations.map((item) => item.code)).toEqual(['CURRENT_EVIDENCE_REJECTED']);
    expect(result.revalidation!.invalidations[0].reason).toContain(code);
    expect(JSON.stringify(result)).not.toContain('MANDATORY_EVIDENCE_MISSING');
    // Each code once in the combined reasons.
    const all = result.reasons.map((item) => item.code); expect(new Set(all).size).toBe(all.length);
  });
  it('a rejected current record on a stale snapshot reports both, and still never claims missing evidence', async () => {
    const result = await run(current(), { expect: { commit: OTHER }, now: at(200), maxAgeHours: 1000 });
    expect(result.revalidation!.invalidations.map((item) => item.code)).toEqual(['CURRENT_EVIDENCE_REJECTED', 'SNAPSHOT_STALE']);
    expect(result.reasons.map((item) => item.code)).toEqual(['COMMIT_MISMATCH', 'SNAPSHOT_STALE']);
  });
  it('genuinely missing evidence is still reported, once, and an accepted unchanged record still passes', async () => {
    const missing = await run(current((d) => { delete d.sections.deployment; }));
    expect(missing.decision).toBe('FAIL');
    expect(missing.reasons.map((item) => item.code)).toEqual(['MANDATORY_EVIDENCE_MISSING', 'DEPLOYMENT_CHANGED']);
    expect(missing.revalidation!.invalidations.map((item) => item.code)).toEqual(['DEPLOYMENT_CHANGED', 'MANDATORY_EVIDENCE_MISSING']);
    const same = await run(current());
    expect(same).toMatchObject({ decision: 'PASS', reasons: [], recordReasons: [], revalidation: { status: 'CURRENT', recommendation: { status: 'STANDS' } } });
  });
  it('names the commit in a deployment comparison, so a redeploy of another commit under the same id is visible', async () => {
    const moved = await run(current((d) => { d.sections.subject.commit = OTHER; d.sections.build!.commit = OTHER; d.sections.deployment!.commit = OTHER; d.sections.pullRequest!.headCommit = OTHER; }));
    const deployment = moved.revalidation!.invalidations.find((item) => item.code === 'DEPLOYMENT_CHANGED')!;
    expect(deployment.reason).toContain(`deploy-7 of ${COMMIT.slice(0, 12)} to staging`); expect(deployment.reason).toContain(`deploy-7 of ${OTHER.slice(0, 12)} to staging`);
  });
  it('distinguishes a signature that was never evaluated from an unsigned record', async () => {
    expect((await check(JSON.parse(tampered()))).signer.trust).toBe('NOT_EVALUATED');
    expect((await check(sign(sealEvidence(draft())), { expect: { commit: OTHER } })).signer.trust).toBe('NOT_EVALUATED');
    const unsigned = await check(sealEvidence(draft()));
    expect(codes(unsigned)).toEqual(['SIGNER_NOT_TRUSTED']); expect(unsigned.signer.trust).toBe('UNSIGNED');
    expect((await check(sign(sealEvidence(draft())))).signer.trust).toBe('TRUSTED');
  });
});


describe('defect R1: release evidence for a Passport made by an earlier supported release', () => {
  // The verifier's own manifest is the current one. A Passport from an earlier release records that release's proof
  // digests. The Passport panel and `king-verify verify` already pick that release's manifest from the compiled-in
  // registry; the release check must do the same, and must still reject digests that match no supported release.
  const current = manifest as unknown as FormalManifest;
  const earlier = (history as any).entries.find((entry: any) => JSON.stringify(entry.digests) !== JSON.stringify(current.digests));
  const resealed = (digests: Record<string, string>) => {
    const { digests: _old, ...body } = structuredClone(passport); body.sections.formal.digests = digests;
    return JSON.stringify(seal(body as never));
  };
  const evidenceFor = (text: string) => JSON.stringify(sign(sealEvidence(draft((d) => { d.sections.subject.passportRoot = JSON.parse(text).digests.root; }))));
  const run = (text: string, extra: Partial<Parameters<typeof checkRelease>[0]> = {}) => checkRelease({ passportText: text, evidenceText: evidenceFor(text),
    manifest: current, now: NOW, expectTenant: TENANT, trust, engine: nobleEngine, ...extra });

  it('the registry holds an earlier release with different digests, and the plain verifier alone rejects its Passport', async () => {
    expect(earlier).toBeTruthy();
    const plain = await verifyPassportText(resealed(earlier.digests), { manifest: current, now: NOW });
    expect(plain.summary.verdict).toBe('REJECTED');
    expect(JSON.stringify(plain.components.find((item) => item.id === 'formal'))).toContain('FORMAL_FIELD_DIFFERS');
  });
  it('passes the release check, exactly as the Passport panel accepts it', async () => {
    const text = resealed(earlier.digests);
    const result = await run(text);
    expect(result).toMatchObject({ decision: 'PASS', reasons: [], passportRoot: JSON.parse(text).digests.root });
    const again = await run(text, { previousText: evidenceFor(text) });
    expect(again).toMatchObject({ decision: 'PASS', revalidation: { recommendation: { status: 'STANDS' } } });
  });
  it('still rejects proof digests that match no supported release', async () => {
    const unknown = Object.fromEntries(Object.keys(earlier.digests).map((key) => [key, 'f'.repeat(64)]));
    const result = await run(resealed(unknown));
    expect(result.decision).toBe('FAIL');
    expect(result.reasons.map((item) => item.code)).toEqual(['PASSPORT_NOT_INTACT']);
  });
  it('still rejects an earlier-release Passport edited after sealing', async () => {
    const edited = JSON.parse(resealed(earlier.digests)); edited.createdAt = at(1);
    const text = JSON.stringify(edited);
    const result = await checkRelease({ passportText: text, evidenceText: evidenceFor(resealed(earlier.digests)), manifest: current, now: NOW, expectTenant: TENANT, trust, engine: nobleEngine });
    expect(result.decision).toBe('FAIL');
    expect(result.reasons.map((item) => item.code)).toContain('PASSPORT_NOT_INTACT');
  });
});
