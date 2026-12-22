/**
 * Self-test of the optional CI gate (tools/ci/verify-passport.sh) on the repository's sample Passports.
 * Every case runs with a hard timeout and an exact expected exit code. Temporary inputs are written to a fresh
 * temporary folder and deleted afterwards. Nothing here uses the network.
 *
 *   node tools/ci/self-test.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const samples = path.join(root, 'verifier/samples');
const gate = path.join(root, 'tools/ci/verify-passport.sh');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'king-ci-selftest-'));
const sample = (name) => path.join(samples, name);
// The samples are dated 17 December 2026, so a 10-year age limit isolates each case from the clock.
const AGE = String(24 * 365 * 10);
const write = (name, change) => {
  const value = JSON.parse(fs.readFileSync(sample('passport-signed.json'), 'utf8')); change(value);
  const file = path.join(temporary, name); fs.writeFileSync(file, JSON.stringify(value, null, 2)); return file;
};
const cases = [
  ['trusted signed evidence passes', [sample('passport-signed.json'), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 0],
  ['tampered evidence fails (signature bit flip)', [sample('passport-signed-bitflip.json'), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1],
  ['tampered evidence fails (content forged under a signature)', [sample('passport-signed-forged-content.json'), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1],
  ['a missing required signature fails', [sample('passport-valid.json'), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1],
  ['a revoked key fails', [sample('passport-signed.json'), sample('trust-store-revoked.json'), 'tenant-fixture', AGE], 1],
  ['an untrusted signer fails', [sample('passport-signed-by-untrusted-key.json'), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1],
  ['a valid signature forged by an untrusted key fails', [sample('passport-forged-signed-by-untrusted-key.json'), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1],
  ['an incorrect tenant binding fails', [sample('passport-signed.json'), sample('trust-store-sample.json'), 'tenant-other', AGE], 1],
  ['an unsupported Passport version fails safely', () => [write('unsupported-version.json', (value) => { value.schema = 'king-passport-9'; }), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1],
  ['an unsupported receipt version inside fails safely', () => [write('unsupported-receipt.json', (value) => { value.sections.mathematics.receipt.schemaVersion = '9.0.0'; }), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1],
  ['a Passport older than the age limit fails', [sample('passport-signed.json'), sample('trust-store-sample.json'), 'tenant-fixture', '1'], 1],
  ['a missing argument is a usage error', [sample('passport-signed.json')], 64],
];
/** A copy of the gate whose verifier was modified: the checksum pin must refuse to run it. */
function tamperedGate() {
  const copy = path.join(temporary, 'tampered-repo');
  fs.mkdirSync(path.join(copy, 'tools/ci'), { recursive: true }); fs.mkdirSync(path.join(copy, 'verifier/dist'), { recursive: true });
  fs.copyFileSync(gate, path.join(copy, 'tools/ci/verify-passport.sh'));
  for (const name of ['SHA256SUMS', 'king-verify.mjs', 'king-verify.html']) fs.copyFileSync(path.join(root, 'verifier/dist', name), path.join(copy, 'verifier/dist', name));
  fs.appendFileSync(path.join(copy, 'verifier/dist/king-verify.mjs'), '\n// modified\n');
  return path.join(copy, 'tools/ci/verify-passport.sh');
}
// Connected release evidence (tools/ci/verify-release-evidence.sh). The samples are synthetic and signed by the discarded sample key.
const evidenceGate = path.join(root, 'tools/ci/verify-release-evidence.sh');
const COMMIT = '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c';
const OLD = ['--max-age-hours', AGE, '--max-snapshot-age-hours', AGE];
const ev = (record, tenant = 'tenant-fixture', commit = COMMIT, ...extra) => [record, sample('passport-signed.json'), sample('trust-store-sample.json'), tenant, commit, ...OLD, ...extra];
const writeEvidence = (name, change) => { const value = JSON.parse(fs.readFileSync(sample('release-evidence-signed.json'), 'utf8')); change(value); const file = path.join(temporary, name); fs.writeFileSync(file, JSON.stringify(value)); return file; };
const historical = (name) => path.join(samples, 'historical/4.18.0', name);
const HIST_COMMIT = 'aa11bb22cc33dd44ee55ff6600112233445566aa'; const HIST_NOW = '2026-12-19T14:00:00Z';
const hist = (record, commit) => [historical(record), historical('passport-valid.json'), historical('trust-store.json'), 'tenant-fixture', commit, '--now', HIST_NOW];
const writeHistorical = (name, change) => { const value = JSON.parse(fs.readFileSync(historical('passport-valid.json'), 'utf8')); change(value); const file = path.join(temporary, name); fs.writeFileSync(file, JSON.stringify(value)); return file; };
const evidenceCases = [
  ['release evidence: trusted, bound and consistent passes', ev(sample('release-evidence-signed.json'), 'tenant-fixture', COMMIT, '--require', 'build,deployment,approval', '--expect-repository', 'example/synthetic-release', '--expect-environment', 'staging'), 0],
  ['release evidence: unchanged against the accepted record passes', ev(sample('release-evidence-signed.json'), 'tenant-fixture', COMMIT, '--previous', sample('release-evidence-signed.json')), 0],
  ['release evidence: a record modified after signing fails', () => ev(writeEvidence('ev-edited.json', (v) => { v.sections.build.tests.failed = 1; })), 1, 'EVIDENCE_DIGEST_DIFFERS'],
  ['release evidence: a mismatched commit fails', ev(sample('release-evidence-signed.json'), 'tenant-fixture', '0'.repeat(40)), 1, 'COMMIT_MISMATCH'],
  ['release evidence: the wrong tenant fails', ev(sample('release-evidence-signed.json'), 'tenant-other'), 1, 'TENANT_MISMATCH'],
  ['release evidence: an untrusted signature fails', ev(sample('release-evidence-signed-by-untrusted-key.json')), 1, 'SIGNER_NOT_TRUSTED'],
  ['release evidence: an unsigned record fails', () => ev(writeEvidence('ev-unsigned.json', (v) => { delete v.signature; })), 1, 'SIGNER_NOT_TRUSTED'],
  ['release evidence: an unsupported schema fails', () => ev(writeEvidence('ev-schema.json', (v) => { v.schema = 'king-release-evidence-9'; })), 1, 'EVIDENCE_SCHEMA_UNSUPPORTED'],
  ['release evidence: stale evidence fails', [sample('release-evidence-signed.json'), sample('passport-signed.json'), sample('trust-store-sample.json'), 'tenant-fixture', COMMIT, '--max-age-hours', '1'], 1, 'EVIDENCE_STALE'],
  ['release evidence: evidence for another Passport fails', [sample('release-evidence-signed.json'), sample('passport-solver-signed.json'), sample('trust-store-sample.json'), 'tenant-fixture', COMMIT, ...OLD], 1, 'PASSPORT_ROOT_MISMATCH'],
  ['release evidence: a failed build fails', ev(sample('release-evidence-build-failed.json')), 1, 'BUILD_NOT_PASSED'],
  ['release evidence: a revoked approval invalidates the accepted decision', ev(sample('release-evidence-approval-revoked.json'), 'tenant-fixture', COMMIT, '--previous', sample('release-evidence-signed.json')), 1, 'APPROVAL_REVOKED'],
  ['release evidence: a revoked signing key fails', [sample('release-evidence-signed.json'), sample('passport-signed.json'), sample('trust-store-revoked.json'), 'tenant-fixture', COMMIT, ...OLD], 1, 'KEY_REVOKED'],
  // Defect D1 (found in hosted acceptance of 4.18.0): a rejected current record checked against an accepted earlier one
  // must fail for its own reason, and must not be reported as missing evidence.
  ['release evidence: a rejected current record under revalidation names its rejection, not missing evidence', ev(sample('release-evidence-signed.json'), 'tenant-fixture', '0'.repeat(40), '--require', 'build,deployment,approval', '--previous', sample('release-evidence-signed.json')), 1, 'COMMIT_MISMATCH', 'MANDATORY_EVIDENCE_MISSING'],
  ['release evidence: a missing argument is a usage error', [sample('release-evidence-signed.json')], 64],
  // Cross-release (finding R1): genuine files made by release 4.18.0, checked by this release with a fixed clock.
  // The gate must accept them through the release's own bundled manifest, and must still reject every forgery.
  ['release evidence: genuine evidence for a 4.18.0 Passport passes', hist('release-evidence-signed.json', HIST_COMMIT), 0],
  ['release evidence: 4.18.0 evidence with an untrusted signature fails', hist('release-evidence-signed-by-untrusted-key.json', HIST_COMMIT), 1, 'SIGNER_NOT_TRUSTED', 'PASSPORT_NOT_INTACT'],
  ['release evidence: 4.18.0 evidence edited after signing fails', hist('release-evidence-tampered.json', HIST_COMMIT), 1, 'EVIDENCE_DIGEST_DIFFERS', 'PASSPORT_NOT_INTACT'],
  ['release evidence: 4.18.0 evidence with a revoked key fails', [historical('release-evidence-signed.json'), historical('passport-valid.json'), historical('trust-store-revoked.json'), 'tenant-fixture', HIST_COMMIT, '--now', HIST_NOW], 1, 'KEY_REVOKED'],
  ['release evidence: a 4.18.0 Passport edited after sealing fails as not intact', () => [historical('release-evidence-signed.json'), writeHistorical('passport-edited.json', (v) => { v.createdAt = '2026-12-17T11:00:00.000Z'; }), historical('trust-store.json'), 'tenant-fixture', HIST_COMMIT, '--now', HIST_NOW], 1, 'PASSPORT_NOT_INTACT'],
];
// Each failing evidence case must fail for its own reason, named in the gate's summary line, not merely exit 1.
for (const [name, args, expected, reason, forbidden] of evidenceCases) cases.push([name, args, expected, () => evidenceGate, reason, forbidden]);
cases.push(['a modified verifier copy is refused before it runs', [sample('passport-signed.json'), sample('trust-store-sample.json'), 'tenant-fixture', AGE], 1, tamperedGate]);
let failed = 0;
try {
  for (const [name, args, expected, gateOf, reason, forbidden] of cases) {
    const started = Date.now();
    const run = spawnSync('sh', [gateOf ? gateOf() : gate, ...(typeof args === 'function' ? args() : args)], { encoding: 'utf8', timeout: 60_000 });
    const status = run.error ? `error ${run.error.code}` : run.status;
    const ok = status === expected && (!reason || (run.stdout + run.stderr).includes(reason)) && (!forbidden || !(run.stdout + run.stderr).includes(forbidden));
    if (!ok) failed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: exit ${status} (expected ${expected}${reason ? `, reason ${reason}` : ''}${forbidden ? `, never ${forbidden}` : ''}, ${Date.now() - started} ms)`);
    if (!ok) console.log((run.stdout + run.stderr).split('\n').slice(0, 6).map((line) => `      ${line}`).join('\n'));
  }
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
console.log(JSON.stringify({ kind: 'ci-passport-gate-self-test', total: cases.length, passed: cases.length - failed, failed }));
process.exitCode = failed ? 1 : 0;
