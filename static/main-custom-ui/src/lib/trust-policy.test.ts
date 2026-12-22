// @vitest-environment node
/**
 * Trust policy (src/passport/trust-policy.ts): a valid signature, a trusted signer and acceptance under the required
 * policy are three different facts. These tests use the committed samples, the pinned ML-DSA engine and the built
 * command-line verifier as a real process. Nothing here signs anything or holds a private key.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifestJson from './formalAssurance.generated.json';
import { nobleEngine } from '../../../../pqc/src/engine';
import { parseTrustStore } from '../../../../src/pqc/trust';
import { verifyPassportText, type VerifyOptions } from '../../../../src/passport/verify';
import { applyTrustPolicy, SIGNATURE_ONLY_NOTE, SIGNER_NOT_TRUSTED, trustRequirement, verifyUnderPolicy, type TrustRequirement } from '../../../../src/passport/trust-policy';
import type { FormalManifest } from '../../../../src/passport/spec';
import { NO_SIGNATURE_SETTINGS, verifyWithSignature } from './passportRuntime';

const root = join(__dirname, '../../../..');
const sample = (name: string) => join(root, 'verifier/samples', `${name}.json`);
const text = (name: string) => readFileSync(sample(name), 'utf8');
const store = (name: string) => parseTrustStore(text(name)).store!;
const NOW = '2026-12-17T14:00:00Z';
const options = (trust: string | null = 'trust-store-sample', tenant = 'tenant-fixture'): VerifyOptions => ({
  manifest: manifestJson as unknown as FormalManifest, now: NOW, expectTenant: tenant,
  signature: { engine: nobleEngine, trust: trust ? store(trust) : null, policy: { expectedTenant: tenant } },
});
const strict = (name: string, trust: string | null = 'trust-store-sample', tenant = 'tenant-fixture') => verifyUnderPolicy(text(name), options(trust, tenant), 'TRUSTED_SIGNER');
const problems = (result: Awaited<ReturnType<typeof strict>>) => result.components.flatMap((item) => item.problems.map((problem) => problem.code));

describe('trust policy: requirement names', () => {
  it('maps the settings to the strongest requirement asked for', () => {
    expect(trustRequirement({})).toBe('NONE');
    expect(trustRequirement({ requireSignature: true })).toBe('SIGNATURE_PRESENT');
    expect(trustRequirement({ requireTrustedSigner: true })).toBe('TRUSTED_SIGNER');
    expect(trustRequirement({ requireSignature: true, requireTrustedSigner: true })).toBe('TRUSTED_SIGNER');
  });
});

describe('trust policy: a trusted signer is required', () => {
  it('accepts a passport signed by a trusted key for the right tenant', async () => {
    const result = await strict('passport-signed');
    expect(result.summary.verdict).toBe('ACCEPTED_WITH_LIMITS');
    expect(result.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED');
    expect(result.summary.trustPolicy).toMatchObject({ requirement: 'TRUSTED_SIGNER', signature: 'VALID', signer: 'TRUSTED', satisfied: true, acceptedUnderPolicy: true });
  });

  it('rejects a valid signature by an untrusted key, and still says the signature itself is valid', async () => {
    const result = await strict('passport-signed-by-untrusted-key');
    expect(result.summary.verdict).toBe('REJECTED');
    expect(problems(result)).toContain(SIGNER_NOT_TRUSTED);
    // The three facts stay apart: valid signature, signer not established, not accepted under the policy.
    expect(result.summary.authenticity).toBe('SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED');
    expect(result.summary.trustPolicy).toMatchObject({ signature: 'VALID', signer: 'NOT_ESTABLISHED', satisfied: false, acceptedUnderPolicy: false });
  });

  it('rejects a revoked key, a wrong tenant, a missing signature and tampered evidence, each with its own reason', async () => {
    const revoked = await strict('passport-signed', 'trust-store-revoked');
    expect(revoked.summary.verdict).toBe('REJECTED'); expect(problems(revoked)).toContain('KEY_REVOKED');
    const tenant = await strict('passport-signed', 'trust-store-sample', 'tenant-other');
    expect(tenant.summary.verdict).toBe('REJECTED'); expect(problems(tenant)).toContain('TENANT_MISMATCH');
    const missing = await strict('passport-valid');
    expect(missing.summary.verdict).toBe('REJECTED'); expect(problems(missing)).toContain('SIGNATURE_REQUIRED');
    expect(missing.summary.trustPolicy).toMatchObject({ signature: 'ABSENT', signer: 'NOT_ESTABLISHED', acceptedUnderPolicy: false });
    for (const name of ['passport-signed-bitflip', 'passport-signed-forged-content', 'passport-forged-signed-by-untrusted-key']) {
      const result = await strict(name);
      expect(result.summary.verdict, name).toBe('REJECTED');
      expect(result.summary.trustPolicy.acceptedUnderPolicy, name).toBe(false);
    }
  });

  it('cannot be met without a trust store: a key in the file is never trusted for being there', async () => {
    const result = await strict('passport-signed', null);
    expect(result.summary.verdict).toBe('REJECTED');
    expect(result.summary.trustPolicy).toMatchObject({ signature: 'VALID', signer: 'NOT_ESTABLISHED', acceptedUnderPolicy: false });
  });
});

describe('trust policy: compatibility with the existing flags', () => {
  it('--require-signature alone keeps its verdict for an untrusted signer, and now says it did not check who signed', async () => {
    const before = await verifyPassportText(text('passport-signed-by-untrusted-key'), { ...options(), signature: { ...options().signature!, policy: { expectedTenant: 'tenant-fixture', requireSignature: true } } });
    const after = await verifyUnderPolicy(text('passport-signed-by-untrusted-key'), options(), 'SIGNATURE_PRESENT');
    expect(before.summary.verdict).toBe('ACCEPTED_WITH_LIMITS');
    expect(after.summary.verdict).toBe(before.summary.verdict);
    expect(after.summary.trustPolicy).toMatchObject({ requirement: 'SIGNATURE_PRESENT', signature: 'VALID', signer: 'NOT_ESTABLISHED' });
    expect(after.components.find((item) => item.id === 'signature')!.notes).toContain(SIGNATURE_ONLY_NOTE);
  });

  it('with no requirement the verification is exactly the locked verifier output, plus the policy statement', async () => {
    for (const name of ['passport-signed', 'passport-signed-by-untrusted-key', 'passport-valid', 'passport-signed-bitflip']) {
      const base = await verifyPassportText(text(name), options());
      const { summary: { trustPolicy, ...summary }, ...rest } = await verifyUnderPolicy(text(name), options(), 'NONE');
      expect({ ...rest, summary }, name).toEqual(base);
      expect(trustPolicy.requirement).toBe('NONE');
    }
  });

  it('never raises a verdict and never changes its input', async () => {
    const base = await verifyPassportText(text('passport-signed-bitflip'), options());
    const frozen = JSON.stringify(base);
    for (const requirement of ['NONE', 'SIGNATURE_PRESENT', 'TRUSTED_SIGNER'] as TrustRequirement[]) expect(applyTrustPolicy(base, requirement).summary.verdict).toBe('REJECTED');
    expect(JSON.stringify(base)).toBe(frozen);
  });
});

describe('trust policy: the in-app Passport check', () => {
  it('refuses a trusted-signer requirement without a trust store, and applies it with one', async () => {
    const none = await verifyWithSignature(text('passport-signed'), { ...NO_SIGNATURE_SETTINGS, requireTrustedSigner: true });
    expect(none).toEqual({ result: null, problem: 'A trusted signer was required, but no trust store was given.' });
    const settings = { ...NO_SIGNATURE_SETTINGS, trustText: text('trust-store-sample'), tenant: 'tenant-fixture', requireTrustedSigner: true };
    const untrusted = await verifyWithSignature(text('passport-signed-by-untrusted-key'), settings);
    expect(untrusted.result?.summary.verdict).toBe('REJECTED');
    // The page uses the machine clock; the trusted sample must pass with it as well.
    const trusted = await verifyWithSignature(text('passport-signed'), settings);
    expect((trusted.result?.summary as any).trustPolicy).toMatchObject({ signer: 'TRUSTED', acceptedUnderPolicy: true });
  });
});

describe('trust policy: the command-line verifier, as a real process', () => {
  const verifier = join(root, 'verifier/dist/king-verify.mjs');
  const run = (...args: string[]) => spawnSync(process.execPath, [verifier, 'verify', ...args, '--now', NOW], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', NODE_NO_WARNINGS: '1' }, timeout: 60_000 });
  const trust = ['--trust', sample('trust-store-sample'), '--expect-tenant', 'tenant-fixture'];
  it('exits 1 for an untrusted signer under --require-trusted-signer, and 0 under --require-signature as before', () => {
    const strictRun = run(sample('passport-signed-by-untrusted-key'), ...trust, '--require-trusted-signer');
    expect(strictRun.status).toBe(1); expect(strictRun.stdout).toContain(SIGNER_NOT_TRUSTED); expect(strictRun.stdout).toContain('accepted under this policy: NO');
    const legacy = run(sample('passport-signed-by-untrusted-key'), ...trust, '--require-signature');
    expect(legacy.status).toBe(0); expect(legacy.stdout).toContain('does not establish the signer');
  });
  it('exits 0 for a trusted signer and 1 for revoked, unsigned or wrong-tenant input under --require-trusted-signer', () => {
    expect(run(sample('passport-signed'), ...trust, '--require-trusted-signer').status).toBe(0);
    expect(run(sample('passport-signed'), '--trust', sample('trust-store-revoked'), '--expect-tenant', 'tenant-fixture', '--require-trusted-signer').status).toBe(1);
    expect(run(sample('passport-valid'), ...trust, '--require-trusted-signer').status).toBe(1);
    expect(run(sample('passport-signed'), '--trust', sample('trust-store-sample'), '--expect-tenant', 'tenant-other', '--require-trusted-signer').status).toBe(1);
  });
  it('is a usage error without a trust store', () => {
    const result = run(sample('passport-signed'), '--require-trusted-signer');
    expect(result.status).toBe(64); expect(result.stderr).toContain('--require-trusted-signer needs --trust');
  });
  it('reports the three facts separately in JSON', () => {
    const result = JSON.parse(run(sample('passport-signed-by-untrusted-key'), ...trust, '--require-trusted-signer', '--json').stdout);
    expect(result.summary.trustPolicy).toMatchObject({ requirement: 'TRUSTED_SIGNER', signature: 'VALID', signer: 'NOT_ESTABLISHED', acceptedUnderPolicy: false });
  });
});
