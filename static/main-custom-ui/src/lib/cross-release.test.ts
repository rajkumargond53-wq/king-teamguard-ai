// @vitest-environment node
/**
 * Cross-release compatibility (finding R1). Every Passport verification path picks the proof manifest with the one
 * existing mechanism, optionsForPassport/chooseManifest (src/passport/formal-history.ts):
 *   - the Passport panel, `king-verify verify` and king-verify.html, through verifyUnderPolicy;
 *   - release evidence on the page, `king-verify evidence` and the CI gate, through checkRelease;
 *   - the offline signer's pre-signing check (pqc/src/cli.ts) and the tamper lab (verifyIntegrity).
 * The fixtures in verifier/samples/historical/4.18.0 were made by release 4.18.0 and are never regenerated.
 * Compatibility must never cost integrity: tampering, unknown versions, altered manifests or registries and untrusted
 * signers are all still rejected. Keys made here are in memory and discarded.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nobleEngine } from '../../../../pqc/src/engine';
import { generateKey, signPassport } from '../../../../pqc/src/signer';
import { alterPassport, ATTACKS } from '../../../../src/passport/attacks';
import { chooseManifest, optionsForPassport } from '../../../../src/passport/formal-history';
import type { FormalManifest } from '../../../../src/passport/spec';
import { seal } from '../../../../src/passport/tools';
import { verifyUnderPolicy } from '../../../../src/passport/trust-policy';
import { verifyPassportText } from '../../../../src/passport/verify';
import { addKey, emptyStore, parseTrustStore } from '../../../../src/pqc/trust';
import { checkRelease } from '../../../../src/release/check';
import history from '../../../../src/passport/formal-history.json';
import manifestJson from './formalAssurance.generated.json';
import { verifyIntegrity } from './passportRuntime';

const root = join(__dirname, '../../../..');
const dir = join(root, 'verifier/samples/historical/4.18.0');
const fixture = (name: string) => readFileSync(join(dir, name), 'utf8');
const current = manifestJson as unknown as FormalManifest;
const passportText = fixture('passport-valid.json');
const passport = JSON.parse(passportText);
const TENANT = 'tenant-fixture';
const NOW = '2026-12-19T14:00:00.000Z';
const trust = parseTrustStore(fixture('trust-store.json')).store!;
const revoked = parseTrustStore(fixture('trust-store-revoked.json')).store!;
const release418 = (history as any).entries.find((entry: any) => entry.releases.includes('4.18.0'));
const resealed = (change: (body: any) => void) => { const { digests: _d, ...body } = structuredClone(passport); change(body); return JSON.stringify(seal(body as never)); };
const formalOf = (result: { components: Array<{ id: string }> }) => JSON.stringify(result.components.find((item) => item.id === 'formal'));
const evidence = (evidenceText: string, extra: Partial<Parameters<typeof checkRelease>[0]> = {}) =>
  checkRelease({ passportText, evidenceText, manifest: current, now: NOW, expectTenant: TENANT, trust, engine: nobleEngine, ...extra });

describe('genuine 4.18.0 artifacts on the current release', () => {
  it('the fixture really is from an earlier release: its digests are the 4.18.0 entry and differ from the current manifest', () => {
    expect(release418).toBeTruthy();
    expect(passport.sections.formal.digests).toEqual(release418.digests);
    expect(passport.sections.formal.digests).not.toEqual(current.digests);
    expect(chooseManifest(passportText, current)).toMatchObject({ kind: 'historical', release: { releases: ['4.18.0'] } });
  });
  it('without the release choice the current manifest alone rejects it, which was R1', async () => {
    const plain = await verifyPassportText(passportText, { manifest: current, now: NOW });
    expect(plain.summary.verdict).toBe('REJECTED'); expect(formalOf(plain)).toContain('FORMAL_FIELD_DIFFERS');
  });
  it('Passport panel, CLI and single-page verifier path (verifyUnderPolicy): accepted with limits, and says which release', async () => {
    const result = await verifyUnderPolicy(passportText, { manifest: current, now: NOW }, 'NONE');
    expect(result.summary.verdict).toBe('ACCEPTED_WITH_LIMITS');
    expect(formalOf(result)).toContain('made by an earlier release (4.18.0)');
  });
  it('tamper-lab path (verifyIntegrity): the original is accepted, so a tamper run on it is meaningful', async () => {
    expect((await verifyIntegrity(passportText)).summary.verdict).toBe('ACCEPTED_WITH_LIMITS');
  });
  it('offline-signer path (optionsForPassport): the pre-signing check accepts it, and a kernel replay is never applied to an old manifest', async () => {
    const replay = { passed: true, detail: 'replayed on this machine', manifestMatches: true };
    const chosen = optionsForPassport(passportText, { manifest: current, now: NOW, kernelReplay: replay });
    expect(chosen.choice?.kind).toBe('historical'); expect(chosen.options.kernelReplay).toBeUndefined();
    expect((await verifyPassportText(passportText, chosen.options)).summary.verdict).toBe('ACCEPTED_WITH_LIMITS');
    const now = optionsForPassport(JSON.stringify({ ...passport, sections: { ...passport.sections, formal: { ...passport.sections.formal, digests: current.digests } } }), { manifest: current, kernelReplay: replay });
    expect(now.choice?.kind).toBe('current'); expect(now.options.kernelReplay).toBe(replay);
  });
  it('release-evidence path (checkRelease): genuine 4.18.0 evidence passes with a trusted signer, and still stands on revalidation', async () => {
    const result = await evidence(fixture('release-evidence-signed.json'), { expect: { commit: 'aa11bb22cc33dd44ee55ff6600112233445566aa' } });
    expect(result).toMatchObject({ decision: 'PASS', reasons: [], passportRoot: passport.digests.root });
    expect(result.verification.signer.trust).toBe('TRUSTED');
    const again = await evidence(fixture('release-evidence-signed.json'), { previousText: fixture('release-evidence-signed.json') });
    expect(again.revalidation?.recommendation.status).toBe('STANDS');
    const moved = await evidence(fixture('release-evidence-commit-changed.json'), { previousText: fixture('release-evidence-signed.json') });
    expect(moved.decision).toBe('FAIL'); expect(moved.reasons.map((item) => item.code)).toContain('COMMIT_CHANGED');
  });
});

describe('trusted-signer enforcement is unchanged for earlier-release Passports', () => {
  it('release evidence: untrusted key, revoked key, no trust store, edited record and wrong tenant all fail for their own reason', async () => {
    const codes = async (text: string, extra: Partial<Parameters<typeof checkRelease>[0]> = {}) => (await evidence(text, extra)).reasons.map((item) => item.code);
    expect(await codes(fixture('release-evidence-signed-by-untrusted-key.json'))).toEqual(['SIGNER_NOT_TRUSTED']);
    expect(await codes(fixture('release-evidence-signed.json'), { trust: revoked })).toEqual(['KEY_REVOKED']);
    expect(await codes(fixture('release-evidence-signed.json'), { trust: null })).toEqual(['SIGNER_NOT_TRUSTED']);
    expect(await codes(fixture('release-evidence-tampered.json'))).toEqual(['EVIDENCE_DIGEST_DIFFERS']);
    expect(await codes(fixture('release-evidence-signed.json'), { expectTenant: 'tenant-other' })).toContain('TENANT_MISMATCH');
  });
  it('a signed 4.18.0 Passport: trusted signer accepted; stranger, revoked, stripped and bit-flipped signatures rejected under TRUSTED_SIGNER', async () => {
    const PASS = 'a long test passphrase 123'; const FAST = { N: 2 ** 14, r: 8, p: 1 };
    const key = generateKey('ML-DSA-65', PASS, 'historical signer (test)', '2026-12-17T00:00:00Z', FAST);
    const store = addKey(emptyStore('test', '2026-12-17T00:00:00Z'), { keyId: key.publicFile.keyId, algorithm: 'ML-DSA-65', publicKey: key.publicFile.publicKey, label: 'h', tenantIds: [TENANT] }, '2026-12-17T00:00:00Z');
    const signed = signPassport(passport, key.privateFile, PASS, '2026-12-17T13:00:00Z');
    const under = (text: string, trustStore: typeof store | null) => verifyUnderPolicy(text, { manifest: current, now: NOW, expectTenant: TENANT, signature: { engine: nobleEngine, trust: trustStore, policy: { expectedTenant: TENANT } } }, 'TRUSTED_SIGNER');
    const good = await under(JSON.stringify(signed), store);
    expect(good.summary.verdict).toBe('ACCEPTED_WITH_LIMITS'); expect(good.summary.trustPolicy.acceptedUnderPolicy).toBe(true); expect(good.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED');
    expect((await under(JSON.stringify(signed), emptyStore('empty', '2026-12-17T00:00:00Z'))).summary.verdict).toBe('REJECTED');
    expect((await under(JSON.stringify(signed), null)).summary.verdict).toBe('REJECTED');
    expect((await under(passportText, store)).summary.verdict).toBe('REJECTED'); // signature stripped: a trusted signer was required
    const flipped = structuredClone(signed) as any; const sig: string = flipped.signature.signature; flipped.signature.signature = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    expect((await under(JSON.stringify(flipped), store)).summary.verdict).toBe('REJECTED');
  }, 60_000);
});

describe('compatibility never weakens integrity', () => {
  it.each(ATTACKS.map((attack) => [attack.id]))('a 4.18.0 Passport altered by "%s" and fully resealed is rejected under its own release manifest', async (id) => {
    const altered = alterPassport(passport, id as never, true);
    if (!altered) return; // this Passport has nothing of that kind to change
    const text = JSON.stringify(altered.passport);
    expect(chooseManifest(text, current)?.kind).toBe('historical');
    expect((await verifyUnderPolicy(text, { manifest: current, now: NOW }, 'NONE')).summary.verdict).toBe('REJECTED');
    expect((await verifyIntegrity(text)).summary.verdict).toBe('REJECTED');
  });
  it('a byte edited after sealing is rejected, and release evidence for it fails as not intact', async () => {
    const edited = JSON.parse(passportText); edited.createdAt = '2026-12-17T11:00:00.000Z'; const text = JSON.stringify(edited);
    expect((await verifyUnderPolicy(text, { manifest: current, now: NOW }, 'NONE')).summary.verdict).toBe('REJECTED');
    expect((await evidence(fixture('release-evidence-signed.json'), { passportText: text })).reasons.map((item) => item.code)).toContain('PASSPORT_NOT_INTACT');
  });
  it('an unsupported version (digests of no compiled-in release) is compared with the current manifest and rejected everywhere', async () => {
    const text = resealed((body) => { body.sections.formal.digests = Object.fromEntries(Object.keys(release418.digests).map((key) => [key, 'e'.repeat(64)])); });
    expect(chooseManifest(text, current)).toMatchObject({ kind: 'unsupported' });
    const panel = await verifyUnderPolicy(text, { manifest: current, now: NOW }, 'NONE');
    expect(panel.summary.verdict).toBe('REJECTED'); expect(formalOf(panel)).toContain('match no release this verifier supports');
    expect((await verifyIntegrity(text)).summary.verdict).toBe('REJECTED');
    const bound = JSON.parse(fixture('release-evidence-signed.json'));
    expect((await evidence(JSON.stringify(bound), { passportText: text })).reasons.map((item) => item.code)).toContain('PASSPORT_NOT_INTACT');
  });
  it('a tampered registry entry (altered formal digest) is not reproduced, so the Passport is not accepted', async () => {
    const registry = structuredClone(history) as any;
    for (const entry of registry.entries) if (entry.releases.includes('4.18.0')) entry.formalDigest = 'd'.repeat(64);
    const chosen = optionsForPassport(passportText, { manifest: current, now: NOW }, registry);
    expect(chosen.choice).toMatchObject({ kind: 'unsupported' }); expect(chosen.options.manifest).toBe(current);
    expect((await verifyPassportText(passportText, chosen.options)).summary.verdict).toBe('REJECTED');
  });
  it('a malformed registry supports no earlier release', () => {
    expect(chooseManifest(passportText, current, { schema: 'something-else', entries: (history as any).entries })).toMatchObject({ kind: 'unsupported' });
    expect(chooseManifest(passportText, current, { schema: (history as any).schema, entries: [{ releases: ['4.18.0'], commits: ['x'], digests: { model: 'not hex' }, formalDigest: 'x', explorationDigest: 'x' }] })).toMatchObject({ kind: 'unsupported' });
  });
  it('a tampered verifier manifest cannot reproduce an earlier release, so its Passports are rejected rather than trusted', async () => {
    const altered = structuredClone(current) as any;
    const formalKey = Object.keys(altered).find((key) => key !== 'digests' && Array.isArray(altered[key]) && altered[key].length > 0);
    expect(formalKey).toBeTruthy(); altered[formalKey!] = altered[formalKey!].slice(1);
    const chosen = optionsForPassport(passportText, { manifest: altered, now: NOW });
    expect(chosen.choice?.kind).not.toBe('historical');
    expect((await verifyPassportText(passportText, chosen.options)).summary.verdict).toBe('REJECTED');
  });
  it('a Passport cannot bring its own manifest: extra manifest fields are ignored and only compiled-in releases count', () => {
    const text = resealed((body) => { body.manifest = { digests: { model: 'f'.repeat(64) } }; body.sections.formal.manifest = current; });
    const choice = chooseManifest(text, current);
    expect(choice?.kind === 'historical' ? choice.manifest : null).toEqual({ ...current, digests: release418.digests });
  });
});

describe('the built command-line tools on genuine 4.18.0 files (run as processes)', () => {
  const verifier = join(root, 'verifier/dist/king-verify.mjs'); const signer = join(root, 'pqc/dist/king-pqc.mjs');
  const run = (script: string, args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', NODE_NO_WARNINGS: '1', ...env }, timeout: 120_000 });
  const f = (name: string) => join(dir, name);
  const evidenceArgs = (record: string, ...extra: string[]) => ['evidence', f(record), '--passport', f('passport-valid.json'), '--trust', f('trust-store.json'), '--expect-tenant', TENANT, '--now', NOW, ...extra];

  it('king-verify verify accepts the 4.18.0 Passport and names the release', () => {
    const r = run(verifier, ['verify', f('passport-valid.json'), '--now', NOW]);
    expect(r.status, r.stdout + r.stderr).toBe(0); expect(r.stdout).toContain('ACCEPTED WITH LIMITS'); expect(r.stdout).toContain('4.18.0');
  });
  it('king-verify evidence: genuine passes; untrusted, revoked and edited records fail with their own code', () => {
    let r = run(verifier, evidenceArgs('release-evidence-signed.json', '--expect-commit', 'aa11bb22cc33dd44ee55ff6600112233445566aa'));
    expect(r.status, r.stdout + r.stderr).toBe(0); expect(r.stdout).toContain('Release evidence: PASS'); expect(r.stdout).not.toContain('PASSPORT_NOT_INTACT');
    r = run(verifier, evidenceArgs('release-evidence-signed-by-untrusted-key.json')); expect(r.status).toBe(1); expect(r.stdout).toContain('SIGNER_NOT_TRUSTED');
    r = run(verifier, ['evidence', f('release-evidence-signed.json'), '--passport', f('passport-valid.json'), '--trust', f('trust-store-revoked.json'), '--expect-tenant', TENANT, '--now', NOW]); expect(r.status).toBe(1); expect(r.stdout).toContain('KEY_REVOKED');
    r = run(verifier, evidenceArgs('release-evidence-tampered.json')); expect(r.status).toBe(1); expect(r.stdout).toContain('EVIDENCE_DIGEST_DIFFERS');
  });
  it('king-pqc sign accepts a genuine 4.18.0 Passport for signing, and still refuses an edited one', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'king-cross-release-')); const p = (name: string) => join(tmp, name); const env = { KING_KEY_PASSPHRASE: 'a long test passphrase 123' };
    try {
      expect(run(signer, ['keygen', '--label', 'cross-release test', '--out', p('k.kingkey'), '--public', p('pub.json')], env).status).toBe(0);
      let r = run(signer, ['sign', f('passport-valid.json'), '--key', p('k.kingkey'), '--out', p('signed.json'), '--signed-at', '2026-12-17T13:00:00Z'], env);
      expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain('verdict before signing: ACCEPTED_WITH_LIMITS');
      const edited = JSON.parse(passportText); edited.createdAt = '2026-12-17T11:00:00.000Z'; writeFileSync(p('edited.json'), JSON.stringify(edited));
      r = run(signer, ['sign', p('edited.json'), '--key', p('k.kingkey'), '--out', p('bad.json'), '--signed-at', '2026-12-17T13:00:00Z'], env);
      expect(r.status).toBe(1); expect(r.stderr).toContain('rejected by the verifier'); expect(existsSync(p('bad.json'))).toBe(false);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }, 120_000);
});
