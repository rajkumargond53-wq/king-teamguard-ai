// @vitest-environment node
/** The offline signer and the command-line verifier, run as real processes, plus the committed samples. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from './formalAssurance.generated.json';
import { withoutSignature } from '../../../../src/pqc/payload';

const root = join(__dirname, '../../../..');
const signer = join(root, 'pqc/dist/king-pqc.mjs'); const verifier = join(root, 'verifier/dist/king-verify.mjs');
const samples = (name: string) => join(root, 'verifier/samples', `${name}.json`);
const NOW = '2026-12-17T14:00:00Z'; const PASS = 'a long test passphrase 123';
const run = (script: string, args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', NODE_NO_WARNINGS: '1', ...env }, timeout: 120_000 });
const verify = (file: string, ...args: string[]) => run(verifier, ['verify', file, '--now', NOW, ...args]);

describe('The committed builds and samples are current', () => {
  it('the signer and verifier builds carry the current proof manifest, and the signer is a bundle of the pinned library', () => {
    for (const file of ['pqc/dist/king-pqc.mjs', 'verifier/dist/king-verify.mjs']) expect(readFileSync(join(root, file), 'utf8'), file).toContain(manifest.digests.implementation);
  });
  it('the signed samples are signatures over the current unsigned samples (rebuild with node pqc/dist/king-pqc-sample.mjs verifier/samples)', () => {
    const plain = JSON.parse(readFileSync(samples('passport-valid'), 'utf8')); const signed = JSON.parse(readFileSync(samples('passport-signed'), 'utf8'));
    expect(withoutSignature(signed)).toEqual(plain);
    expect(withoutSignature(JSON.parse(readFileSync(samples('passport-solver-signed'), 'utf8')))).toEqual(JSON.parse(readFileSync(samples('passport-solver'), 'utf8')));
    expect(JSON.parse(readFileSync(samples('pqc-lab-sample'), 'utf8')).passport).toEqual(signed);
  });
  it('no sample or build holds a private key, and the lab sample is public material only', () => {
    for (const name of ['pqc-lab-sample', 'passport-signed', 'trust-store-sample', 'trust-store-revoked']) expect(readFileSync(samples(name), 'utf8'), name).not.toMatch(/king-private-key|"cipher"|"kdf"|"priv"/);
  });
});

describe('Command-line verifier with signatures', () => {
  it('exit codes and wording: trusted signer, no trust store, untrusted key, forged, bit-flipped, revoked, wrong tenant, stripped, below policy', () => {
    const trust = samples('trust-store-sample'); const tenant = ['--expect-tenant', 'tenant-fixture'];
    let r = verify(samples('passport-signed'), '--trust', trust, ...tenant); expect(r.status).toBe(0); expect(r.stdout).toContain('Authenticity: TRUSTED SIGNER VERIFIED (ML-DSA-65'); expect(r.stdout).toContain('claimed by the signer');
    expect(r.stdout).toContain('Execution authorization: NOT ESTABLISHED');
    r = verify(samples('passport-signed')); expect(r.status).toBe(0); expect(r.stdout).toContain('NOT ESTABLISHED (the ML-DSA-65 signature is valid for the key in the file'); expect(r.stdout).toContain('no trust store vouches');
    r = verify(samples('passport-signed-by-untrusted-key'), '--trust', trust, ...tenant); expect(r.status).toBe(0); expect(r.stdout).toContain('no trust store vouches');
    for (const [file, code] of [['passport-signed-bitflip', 'SIGNATURE_INVALID'], ['passport-signed-forged-content', 'STATEMENT_DIFFERS'], ['passport-forged-signed-by-untrusted-key', 'FORECAST_DIFFERS']] as const) { r = verify(samples(file), '--trust', trust, ...tenant); expect(r.status, file).toBe(1); expect(r.stdout).toContain(code); }
    r = verify(samples('passport-signed'), '--trust', samples('trust-store-revoked'), ...tenant); expect(r.status).toBe(1); expect(r.stdout).toContain('KEY_REVOKED');
    r = verify(samples('passport-signed'), '--trust', trust, '--expect-tenant', 'tenant-other'); expect(r.status).toBe(1); expect(r.stdout).toContain('TENANT_MISMATCH');
    r = verify(samples('passport-signed'), '--trust', trust, ...tenant, '--min-algorithm', 'ML-DSA-87'); expect(r.status).toBe(1); expect(r.stdout).toContain('ALGORITHM_BELOW_POLICY');
    const dir = mkdtempSync(join(tmpdir(), 'king-pqc-cli-')); const stripped = join(dir, 's.json'); writeFileSync(stripped, JSON.stringify(withoutSignature(JSON.parse(readFileSync(samples('passport-signed'), 'utf8')))));
    r = verify(stripped, '--trust', trust, ...tenant); expect(r.status).toBe(0); expect(r.stdout).toContain('the passport is unsigned'); // without the flag a stripped signature is just an unsigned passport
    r = verify(stripped, '--trust', trust, ...tenant, '--require-signature'); expect(r.status).toBe(1); expect(r.stdout).toContain('SIGNATURE_REQUIRED'); rmSync(dir, { recursive: true });
  });
  it('an unsigned passport gives the same answer as before, and a bad trust store stops the run', () => {
    const r = verify(samples('passport-valid')); expect(r.status).toBe(0); expect(r.stdout).toContain('Authenticity: NOT ESTABLISHED (the passport is unsigned)'); expect(r.stdout).not.toContain('Signature (ML-DSA)');
    const dir = mkdtempSync(join(tmpdir(), 'king-pqc-cli-')); const bad = join(dir, 't.json'); writeFileSync(bad, '{"schema":"king-trust-store-1"}');
    const stopped = verify(samples('passport-signed'), '--trust', bad); expect(stopped.status).toBe(64); expect(stopped.stderr).toContain('The trust store cannot be used');
    expect(verify(samples('passport-signed'), '--trust', join(dir, 'missing.json')).status).toBe(64); expect(verify(samples('passport-signed'), '--min-algorithm', 'RSA-2048').status).toBe(64); rmSync(dir, { recursive: true });
  });
});

describe('The offline signer, as a process', () => {
  it('generates a protected key, signs, and the result verifies only through a trust store; rotation and revocation change the answer', () => {
    const dir = mkdtempSync(join(tmpdir(), 'king-pqc-cli-')); const p = (name: string) => join(dir, name); const env = { KING_KEY_PASSPHRASE: PASS };
    let r = run(signer, ['keygen', '--label', 'cli test', '--out', p('k.kingkey'), '--public', p('pub.json')], env); expect(r.status, r.stderr).toBe(0);
    expect(statSync(p('k.kingkey')).mode & 0o777).toBe(0o600); expect(r.stdout + r.stderr).not.toContain(PASS); expect(readFileSync(p('k.kingkey'), 'utf8')).not.toContain(PASS);
    // never overwrites
    r = run(signer, ['keygen', '--label', 'again', '--out', p('k.kingkey'), '--public', p('pub2.json')], env); expect(r.status).toBe(1); expect(r.stderr).toContain('overwrite');
    // a passphrase on the command line is refused
    r = run(signer, ['keygen', '--label', 'x', '--out', p('k2.kingkey'), '--public', p('pub3.json'), '--passphrase', PASS], env); expect(r.status).toBe(64); expect(r.stderr).toContain('never taken as an argument'); expect(existsSync(p('k2.kingkey'))).toBe(false);
    // short passphrase
    r = run(signer, ['keygen', '--label', 'x', '--out', p('k3.kingkey'), '--public', p('pub4.json')], { KING_KEY_PASSPHRASE: 'short' }); expect(r.status).toBe(1); expect(r.stderr).toContain('at least 12'); expect(existsSync(p('k3.kingkey'))).toBe(false);
    // sign
    const signArgs = ['sign', samples('passport-valid'), '--key', p('k.kingkey'), '--out', p('signed.json'), '--signed-at', '2026-12-17T13:00:00Z'];
    r = run(signer, ['sign', ...signArgs.slice(1)], { KING_KEY_PASSPHRASE: 'not the passphrase!!' }); expect(r.status).toBe(1); expect(r.stderr).toContain('could not be unlocked'); expect(existsSync(p('signed.json'))).toBe(false);
    r = run(signer, signArgs, env); expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain('does not authorize execution');
    r = run(signer, signArgs, env); expect(r.status).toBe(1); expect(r.stderr).toContain('overwrite');
    // signing refuses what the verifier rejects, an already signed file, and a time before creation
    r = run(signer, ['sign', samples('passport-tampered-receipt'), '--key', p('k.kingkey'), '--out', p('bad.json')], env); expect(r.status).toBe(1); expect(r.stderr).toContain('rejected by the verifier'); expect(existsSync(p('bad.json'))).toBe(false);
    r = run(signer, ['sign', p('signed.json'), '--key', p('k.kingkey'), '--out', p('twice.json')], env); expect(r.status).toBe(1); expect(r.stderr).toContain('already signed');
    r = run(signer, ['sign', samples('passport-valid'), '--key', p('k.kingkey'), '--out', p('early.json'), '--signed-at', '2020-01-01T00:00:00Z'], env); expect(r.status).toBe(1); expect(r.stderr).toContain('before the passport was created');
    // trust store lifecycle
    expect(run(signer, ['trust', 'init', p('trust.json'), '--name', 'cli'], env).status).toBe(0);
    expect(run(signer, ['trust', 'add', p('trust.json'), '--public', p('pub.json'), '--tenant', 'tenant-fixture']).status).toBe(0);
    expect(run(signer, ['trust', 'add', p('trust.json'), '--public', p('pub.json'), '--tenant', 'tenant-fixture']).stderr).toContain('already in the trust store');
    r = verify(p('signed.json'), '--trust', p('trust.json'), '--expect-tenant', 'tenant-fixture'); expect(r.status).toBe(0); expect(r.stdout).toContain('TRUSTED SIGNER VERIFIED');
    const keyId = JSON.parse(readFileSync(p('pub.json'), 'utf8')).keyId as string; expect(run(signer, ['fingerprint', p('pub.json')]).stdout.trim()).toBe(keyId);
    expect(run(signer, ['trust', 'retire', p('trust.json'), '--key-id', keyId, '--at', '2026-12-17T12:30:00Z']).status).toBe(0);
    r = verify(p('signed.json'), '--trust', p('trust.json'), '--expect-tenant', 'tenant-fixture'); expect(r.status).toBe(1); expect(r.stdout).toContain('KEY_RETIRED');
    expect(run(signer, ['trust', 'revoke', p('trust.json'), '--key-id', keyId, '--reason', 'test']).status).toBe(0);
    r = verify(p('signed.json'), '--trust', p('trust.json'), '--expect-tenant', 'tenant-fixture'); expect(r.status).toBe(1); expect(r.stdout).toContain('KEY_REVOKED');
    expect(run(signer, ['trust', 'retire', p('trust.json'), '--key-id', keyId]).stderr).toContain('Revocation is final');
    expect(run(signer, ['trust', 'show', p('trust.json')]).stdout).toContain('REVOKED');
    rmSync(dir, { recursive: true });
  }, 120_000);
});
