import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash as shimHash } from '../../../verifier/src/shim-crypto';
import { PASSPORT_LIMITS } from '../../../src/passport/spec';
import manifest from './lib/formalAssurance.generated.json';

const root = resolve(__dirname, '../../..'); const cli = join(root, 'verifier/dist/king-verify.mjs'); const sample = (name: string) => join(root, `verifier/samples/passport-${name}.json`);
const run = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...args], { encoding: 'utf8', timeout: 60_000 });

describe('the standalone command-line verifier', () => {
  it('returns exit code 0 for the valid sample and says what it did not establish', () => {
    const result = run('verify', sample('valid'));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Verdict: ACCEPTED WITH LIMITS');
    expect(result.stdout).toContain('Authenticity: NOT ESTABLISHED');
    expect(result.stdout).toContain('Execution authorization: NOT ESTABLISHED');
    expect(result.stdout).toContain('16 policy/authorization theorems and 10 temporal model theorems, referenced only');
    expect(result.stdout).toMatch(/Calculations recomputed here: mathematics, forecast, policy, temporal, approvals/);
  });
  it('rejects every altered sample, with the reason, and flags the incomplete one', () => {
    for (const name of ['tampered-receipt', 'tampered-audit', 'edited-without-resealing']) { const result = run('verify', sample(name)); expect(result.status, name).toBe(1); expect(result.stdout).toContain('Verdict: REJECTED'); }
    expect(run('verify', sample('tampered-receipt')).stdout).toContain('RECEIPT_TAMPERED');
    expect(run('verify', sample('tampered-audit')).stdout).toContain('EVENT_HASH_DIFFERS');
    expect(run('verify', sample('edited-without-resealing')).stdout).toContain('SECTION_DIGEST_DIFFERS');
    const incomplete = run('verify', sample('incomplete')); expect(incomplete.status).toBe(2); expect(incomplete.stdout).toContain('Verdict: INCOMPLETE');
  });
  it('honors pinned values and prints JSON on request', () => {
    const valid = JSON.parse(readFileSync(sample('valid'), 'utf8'));
    expect(run('verify', sample('valid'), '--expect-root', valid.digests.root).status).toBe(0);
    expect(run('verify', sample('valid'), '--expect-root', 'a'.repeat(64)).status).toBe(1);
    expect(run('verify', sample('valid'), '--expect-head', valid.sections.audit.head.headHash).status).toBe(0);
    expect(run('verify', sample('valid'), '--expect-head', 'b'.repeat(64)).status).toBe(1);
    const json = JSON.parse(run('verify', sample('valid'), '--json').stdout); expect(json.summary.verdict).toBe('ACCEPTED_WITH_LIMITS'); expect(json.summary.authenticity).toBe('NOT_ESTABLISHED');
    expect(run('verify', sample('valid'), '--max-age-hours', '24', '--now', '2026-12-17T13:00:00Z').status).toBe(0);
    expect(run('verify', sample('valid'), '--max-age-hours', '24', '--now', '2027-06-01T00:00:00Z').stdout).toContain('STALE');
    expect(run('verify', sample('valid'), '--max-age-hours', '24', '--now', '2026-12-01T00:00:00Z').stdout).toContain('FROM_THE_FUTURE');
    expect(run('verify', sample('valid'), '--now', 'yesterday').status).toBe(64);
  });
  it('reports wrong usage, missing files and oversized files without reading them', () => {
    expect(run().status).toBe(64); expect(run('verify').status).toBe(64); expect(run('verify', '/no/such/file.json').status).toBe(64);
    expect(run('verify', sample('valid'), '--bogus').status).toBe(64); expect(run('verify', sample('valid'), '--max-age-hours', 'soon').status).toBe(64); expect(run('verify', sample('valid'), '--expect-root').status).toBe(64);
    const dir = mkdtempSync(join(tmpdir(), 'king-passport-')); const big = join(dir, 'big.json'); writeFileSync(big, Buffer.alloc(PASSPORT_LIMITS.bytes + 1, 32));
    const result = run('verify', big); expect(result.status).toBe(1); expect(result.stderr).toContain('The limit is');
    const bad = join(dir, 'bad.json'); writeFileSync(bad, '{not json'); const parsed = run('verify', bad); expect(parsed.status).toBe(1); expect(parsed.stdout).toContain('NOT_JSON');
  });
  it('has no network code, in the command-line file or in the browser page', () => {
    for (const file of ['verifier/dist/king-verify.mjs', 'verifier/dist/king-verify.html']) {
      const text = readFileSync(join(root, file), 'utf8');
      expect(text, file).not.toMatch(/from ['"]node:(net|http|https|http2|dns|tls|dgram)['"]|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|importScripts/);
    }
    const page = readFileSync(join(root, 'verifier/dist/king-verify.html'), 'utf8');
    expect(page).toContain("connect-src 'none'"); expect(page).toContain("default-src 'none'"); expect(page).not.toMatch(/<script[^>]+src=/); expect(page).not.toMatch(/<link[^>]+href=/);
  });
  it('writes no file: the sample directory is unchanged after a run', () => {
    const before = readFileSync(sample('valid'), 'utf8'); run('verify', sample('valid')); expect(readFileSync(sample('valid'), 'utf8')).toBe(before);
  });
  it('uses a browser SHA-256 shim that equals node:crypto', () => {
    for (const text of ['', 'abc', 'é€𝄞'.repeat(30)]) expect(shimHash('sha256').update(text, 'utf8').digest('hex')).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
    expect(() => shimHash('md5')).toThrow();
  });
  it('keeps a failed kernel replay honest: the proofs stay referenced', () => {
    const result = run('verify', sample('valid'), '--lean', '/no/such/directory');
    expect(result.status).toBe(0); expect(result.stdout).toContain('[REFERENCED (not re-proved)] Formal proof references'); expect(result.stdout).toContain('does not exist');
    expect(result.stdout).toContain('referenced only; the Lean kernel was not run here');
  });
  it('was built from the current proof manifest and the samples carry it', () => {
    // A stale build would compare passports with an old manifest. Rebuild with: npm run build:verifier
    for (const file of ['verifier/dist/king-verify.mjs', 'verifier/dist/king-verify.html']) expect(readFileSync(join(root, file), 'utf8'), file).toContain(manifest.digests.implementation);
    expect(JSON.parse(readFileSync(sample('valid'), 'utf8')).sections.formal.digests.implementation).toBe(manifest.digests.implementation);
    const sums = readFileSync(join(root, 'verifier/dist/SHA256SUMS'), 'utf8');
    for (const file of ['king-verify.mjs', 'king-verify.html']) expect(sums).toContain(`${createHash('sha256').update(readFileSync(join(root, 'verifier/dist', file))).digest('hex')}  ${file}`);
  });
});
