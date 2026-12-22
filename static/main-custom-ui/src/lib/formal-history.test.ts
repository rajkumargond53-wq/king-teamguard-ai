import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyPassportText } from '../../../../src/passport/verify';
import { verifyUnderPolicy } from '../../../../src/passport/trust-policy';
import { chooseManifest, rebuild, supportedReleases } from '../../../../src/passport/formal-history';
import registry from '../../../../src/passport/formal-history.json';
import manifestJson from './formalAssurance.generated.json';
import type { FormalManifest } from '../../../../src/passport/spec';

// F2: a Passport made by Development 3.32.0 (commit 2b252f4), never regenerated.
const root = join(__dirname, '../../../..');
const historical = readFileSync(join(__dirname, '../quant/fixtures/passport-intelligence-1.0.0.json'), 'utf8');
const manifest = manifestJson as unknown as FormalManifest;
const formalOf = (result: any) => result.components.find((item: any) => item.id === 'formal');
const codes = (component: any) => component.problems.map((problem: any) => problem.code);

describe('historical proof manifests (F2)', () => {
  it('the locked verifier alone still reports the old Passport as differing: the fix is outside it', async () => {
    const formal = formalOf(await verifyPassportText(historical, { manifest }));
    expect(formal.status).toBe('FAILED'); expect(codes(formal)).toContain('FORMAL_FIELD_DIFFERS');
  });

  it('checks a 3.32.0 Passport against the 3.32.0 manifest the verifier carries, and says so', async () => {
    const result = await verifyUnderPolicy(historical, { manifest }, 'NONE');
    const formal = formalOf(result);
    expect(formal.status).toBe('REFERENCED'); expect(formal.problems).toEqual([]);
    expect(formal.basis).toContain('released version 3.32.0'); expect(formal.notes.join(' ')).toContain('never taken from the file');
    // Everything else about the file is verified exactly as before.
    const direct = await verifyPassportText(historical, { manifest });
    for (const item of result.components.filter((c: any) => c.id !== 'formal')) expect(item.status, item.id).toBe(direct.components.find((c: any) => c.id === item.id)!.status);
  });

  it('still rejects an edited claim in a historical Passport', async () => {
    const passport = JSON.parse(historical); passport.sections.formal.policyTheorems[0].statement += ' (edited)';
    const result = await verifyUnderPolicy(JSON.stringify(passport), { manifest }, 'NONE');
    expect(formalOf(result).status).toBe('FAILED'); expect(codes(formalOf(result))).toContain('THEOREM_CLAIM_DIFFERS'); expect(result.summary.verdict).toBe('REJECTED');
  });

  it('refuses digests that match no supported release, and says why', async () => {
    const passport = JSON.parse(historical); passport.sections.formal.digests.implementation = 'f'.repeat(64);
    const result = await verifyUnderPolicy(JSON.stringify(passport), { manifest }, 'NONE');
    expect(formalOf(result).status).toBe('FAILED'); expect(formalOf(result).notes.join(' ')).toContain('match no release this verifier supports');
  });

  it('uses a release only if its manifest is reproduced exactly, and a malformed registry supports nothing', () => {
    const entry = { ...supportedReleases()[0] };
    expect(rebuild(manifest, entry)).not.toBeNull();
    expect(rebuild(manifest, { ...entry, formalDigest: 'a'.repeat(64) })).toBeNull();
    expect(rebuild(manifest, { ...entry, explorationDigest: 'b'.repeat(64) })).toBeNull();
    const forged = { ...registry, entries: [{ ...entry, digests: JSON.parse(historical).sections.formal.digests, formalDigest: 'c'.repeat(64) }] };
    expect(chooseManifest(historical, manifest, forged)?.kind).toBe('unsupported');
    expect(supportedReleases({ schema: 'other', entries: registry.entries })).toEqual([]);
    expect(supportedReleases({ ...registry, entries: [{ ...entry, digests: { implementation: 'not hex' } }] })).toEqual([]);
  });

  it('never applies a kernel replay of today\'s proofs to a historical manifest', async () => {
    const replay = { passed: true, detail: 'replayed', manifestMatches: true };
    expect(formalOf(await verifyUnderPolicy(historical, { manifest, kernelReplay: replay }, 'NONE')).status).toBe('REFERENCED');
  });

  it('keeps the current release on the current manifest', () => {
    const current = JSON.stringify({ sections: { formal: { digests: manifest.digests } } });
    expect(chooseManifest(current, manifest)?.kind).toBe('current');
    expect(chooseManifest('not json', manifest)?.kind).toBe('current');
  });

  it('matches the repository history it was generated from', () => {
    expect(registry.entries.some((entry: any) => entry.releases.includes('3.32.0'))).toBe(true);
    const out = execFileSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'tools/formal-history/build.mjs', '--check'], { cwd: root, encoding: 'utf8' });
    expect(out).toContain('is current');
  }, 60_000);
});
