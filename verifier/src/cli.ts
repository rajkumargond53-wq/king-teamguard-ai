/**
 * king-verify: check a KING Decision Passport offline.
 *
 *   node king-verify.mjs verify <passport.json> [options]
 *
 * It reads one file and writes to the terminal. It opens no network connection, writes
 * no file, and needs no Jira or Forge. Exit codes: 0 accepted with limits, 1 rejected,
 * 2 incomplete, 3 findings (the history breaks a rule), 64 wrong usage.
 *
 *   node king-verify.mjs evidence <release-evidence.json> --passport <passport.json> --trust <store.json> --expect-tenant <id> [options]
 *     Checks a connected release evidence record (src/release/evidence.ts) against its Passport and decides PASS or FAIL.
 *     Exit codes: 0 PASS, 1 FAIL, 64 wrong usage. It fails closed: anything it cannot establish fails.
 *
 * Trust: --require-signature only rejects a missing signature. --require-trusted-signer rejects anything short of a
 * signer established by your --trust store (src/passport/trust-policy.ts). Gate automation on the latter.
 */
import { readFileSync, statSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import manifest from '../../static/main-custom-ui/src/lib/formalAssurance.generated.json';
import { canonical } from '../../src/passport/canonical';
import { PASSPORT_LIMITS, pickFormal, type FormalManifest } from '../../src/passport/spec';
import { type VerifyOptions } from '../../src/passport/verify';
import { trustRequirement, verifyUnderPolicy } from '../../src/passport/trust-policy';
import { renderText } from './report';
import { nobleEngine } from '../../pqc/src/engine';
import { parseTrustStore } from '../../src/pqc/trust';
import { ALGORITHMS, isAlgorithm, type TrustStore } from '../../src/pqc/spec';
import { EVIDENCE_LIMITS, type Mandatory } from '../../src/release/evidence';
import { checkRelease } from '../../src/release/check';

const bundled = manifest as unknown as FormalManifest;
const USAGE = `Usage: king-verify verify <passport.json> [--json] [--expect-root <sha256>] [--expect-head <sha256>] [--expect-tenant <id>]
                           [--expect-policy <sha256>] [--max-age-hours <n>] [--now <time>] [--lean <repo-dir>]
                           [--trust <trust-store.json>] [--min-algorithm ML-DSA-65] [--require-signature]
                           [--require-trusted-signer]

  --expect-root    A root digest you got some other way. Without it, a matching digest only shows the file is unchanged.
  --expect-head    The audit head hash from a source you trust. It is the only way to notice a cut-off tail.
  --lean <dir>     Replay the Lean kernel using <dir>/formal-assurance/verify.sh. Slow, and needs the pinned Lean toolchain.
  --max-age-hours  Reject a passport older than this. The age is measured against --now, or this machine's clock.
  --trust          A trust store you chose (king-trust-store-1). A signed passport's signer is established only by a key in it. Keys that
                   merely travel inside the passport are never trusted. Use --expect-tenant to bind the check to one tenant.
  --min-algorithm  Lowest ML-DSA parameter set accepted (default ML-DSA-65).
  --require-signature  Reject a passport that carries no signature (a stripped signature otherwise leaves a valid unsigned passport).
                   It does NOT establish who signed: a valid signature by any key, trusted or not, still passes.
  --require-trusted-signer  Reject unless the signer is established by the --trust store: signed, valid, key in the store,
                   not revoked or expired, and bound to the passport's tenant. Needs --trust. Use this to gate automation.
  --json           Print the full result as JSON.`;

const EXIT = { ACCEPTED_WITH_LIMITS: 0, REJECTED: 1, INCOMPLETE: 2, FINDINGS: 3 } as const;

function replayLean(directory: string): NonNullable<VerifyOptions['kernelReplay']> {
  const script = join(resolve(directory), 'formal-assurance', 'verify.sh');
  if (!existsSync(script)) return { passed: false, detail: `${script} does not exist.`, manifestMatches: false };
  const run = spawnSync('sh', [script], { encoding: 'utf8', timeout: 600_000 });
  if (run.status !== 0) return { passed: false, detail: `verify.sh exited with ${run.status}. ${(run.stderr || run.stdout || '').trim().split('\n').slice(-2).join(' ')}`, manifestMatches: false };
  // verify.sh compares the manifest byte for byte with a fresh replay, so the manifest on disk is the replayed one.
  const onDisk = JSON.parse(readFileSync(join(resolve(directory), 'static', 'main-custom-ui', 'src', 'lib', 'formalAssurance.generated.json'), 'utf8')) as FormalManifest;
  return { passed: true, detail: 'The Lean kernel replay and the manifest comparison passed.', manifestMatches: canonical(pickFormal(onDisk)) === canonical(pickFormal(bundled)) };
}

const EVIDENCE_USAGE = `Usage: king-verify evidence <release-evidence.json> --passport <passport.json> --trust <trust-store.json> --expect-tenant <id>
                           [--expect-commit <sha>] [--expect-repository <owner/name>] [--expect-environment <name>]
                           [--require build,deployment,approval,pull-request] [--min-approvals <n>] [--max-age-hours <n>]
                           [--previous <accepted-release-evidence.json>] [--max-snapshot-age-hours <n>] [--allow-unsigned] [--now <time>] [--json]

  Exit 0 only when the record is intact, bound to this Passport and tenant, fresh, signed by a key in YOUR trust store (unless
  --allow-unsigned), consistent with every --expect value, and meets the policy (default: --require build,approval --min-approvals 1).
  With --previous, the decision accepted on that earlier record must still stand: any change to required evidence fails.
  A trusted signature shows who vouches for the record. It does not show that a build ran or an approval was given.`;

const readBounded = (path: string, limit: number): string | null => { try { if (statSync(path).size > limit) return null; return readFileSync(path, 'utf8'); } catch { return null; } };

async function evidenceMain(file: string | undefined, rest: string[]): Promise<number> {
  if (!file) { console.error(EVIDENCE_USAGE); return 64; }
  const v: Record<string, string> = {}; let json = false; let allowUnsigned = false;
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]; const value = rest[i + 1];
    if (flag === '--json') json = true; else if (flag === '--allow-unsigned') allowUnsigned = true;
    else if (['--passport', '--trust', '--expect-tenant', '--expect-commit', '--expect-repository', '--expect-environment', '--require', '--min-approvals', '--max-age-hours', '--previous', '--max-snapshot-age-hours', '--now'].includes(flag) && value !== undefined) { v[flag.slice(2)] = value; i++; }
    else { console.error(`Unknown or incomplete option: ${flag}\n${EVIDENCE_USAGE}`); return 64; }
  }
  if (!v.passport || !v['expect-tenant'] || (!v.trust && !allowUnsigned)) { console.error(`evidence needs --passport, --expect-tenant and --trust (or --allow-unsigned).\n${EVIDENCE_USAGE}`); return 64; }
  const now = v.now ? (Number.isFinite(Date.parse(v.now)) ? new Date(v.now).toISOString() : null) : new Date().toISOString();
  if (!now) { console.error('--now needs a time such as 2026-12-19T12:00:00Z.'); return 64; }
  const required = (v.require ?? 'build,approval').split(',').map((item) => item.trim()).filter(Boolean);
  if (required.some((item) => !['build', 'deployment', 'approval', 'pull-request'].includes(item))) { console.error('--require takes build, deployment, approval and pull-request, separated by commas.'); return 64; }
  const numbers = Object.fromEntries((['min-approvals', 'max-age-hours', 'max-snapshot-age-hours'] as const).filter((key) => v[key] !== undefined).map((key) => [key, Number(v[key])]));
  if (Object.values(numbers).some((value) => !Number.isFinite(value) || value < 0)) { console.error('--min-approvals, --max-age-hours and --max-snapshot-age-hours need non-negative numbers.'); return 64; }
  let trust: TrustStore | null = null;
  if (v.trust) { const text = readBounded(v.trust, 256 * 1024); const parsed = text === null ? null : parseTrustStore(text); if (!parsed?.store) { console.error(`The trust store cannot be used${parsed ? `: ${parsed.problem}` : '.'}`); return 64; } trust = parsed.store; }
  const passportText = readBounded(v.passport, PASSPORT_LIMITS.bytes); if (passportText === null) { console.error(`Cannot read ${v.passport} (or it is larger than ${PASSPORT_LIMITS.bytes} bytes).`); return 64; }
  const recordText = readBounded(file, EVIDENCE_LIMITS.bytes); if (recordText === null) { console.error(`Cannot read ${file} (or it is larger than ${EVIDENCE_LIMITS.bytes} bytes).`); return 1; }
  const previousText = v.previous ? readBounded(v.previous, EVIDENCE_LIMITS.bytes) : null;
  // A named earlier record that cannot be read fails the check: the decision it carried cannot be shown to stand.
  if (v.previous && previousText === null) { console.error(`Release evidence: FAIL · cannot read ${v.previous} (or it is larger than ${EVIDENCE_LIMITS.bytes} bytes).`); return 1; }
  const result = await checkRelease({ passportText, evidenceText: recordText, previousText,
    manifest: bundled, now, expectTenant: v['expect-tenant'], trust, engine: nobleEngine, requireTrustedSigner: !allowUnsigned,
    expect: { commit: v['expect-commit'], repository: v['expect-repository'], environment: v['expect-environment'] },
    policy: { required: required as Mandatory[], minApprovals: numbers['min-approvals'] ?? 1 }, maxAgeHours: numbers['max-age-hours'], maxSnapshotAgeHours: numbers['max-snapshot-age-hours'] });
  const { decision, reasons, verification, revalidation } = result; const passport = { root: result.passportRoot ?? '' };
  if (json) console.log(JSON.stringify({ kind: 'king-release-evidence-check', decision, reasons, verification: { ...verification, record: undefined }, revalidation, passportRoot: passport.root, evidenceRoot: verification.evidenceRoot }, null, 2));
  else {
    console.log(`Release evidence: ${decision}${verification.evidenceRoot ? ` · record ${verification.evidenceRoot.slice(0, 16)}…` : ''} · Passport ${passport.root.slice(0, 16)}… · signer ${verification.signer.trust.toLowerCase().replace(/_/g, ' ')}`);
    for (const item of verification.items) console.log(`  ${item.basis === 'CHECKED_HERE' ? 'checked here ' : item.basis === 'SIGNED_CLAIM' ? 'signed claim ' : 'unsigned claim'}  ${item.title}`);
    for (const reason of reasons) console.log(`  FAIL ${reason.code}: ${reason.explanation}`);
    if (revalidation) console.log(`  Decision: ${revalidation.recommendation.status.toLowerCase().replace(/_/g, ' ')}. ${revalidation.recommendation.explanation}`);
    console.log('  A trusted signature shows who vouches for the record. It does not show that a build ran or an approval was given.');
    console.log('  Provider-verified: none. No code host, CI or deployment system is contacted; signed items remain claims.');
  }
  return decision === 'PASS' ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const [command, file, ...rest] = argv;
  if (command === 'evidence') return evidenceMain(file, rest);
  if (command !== 'verify' || !file) { console.error(USAGE); return 64; }
  const options: VerifyOptions = { manifest: bundled, now: new Date().toISOString() }; let json = false; let lean: string | null = null; let trust: TrustStore | null = null; let requireSignature = false; let requireTrustedSigner = false; let minimum: (keyof typeof ALGORITHMS) | undefined;
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]; const value = rest[i + 1];
    if (flag === '--json') json = true;
    else if (flag === '--require-signature') requireSignature = true;
    else if (flag === '--require-trusted-signer') requireTrustedSigner = true;
    else if (['--expect-root', '--expect-head', '--expect-tenant', '--expect-policy', '--max-age-hours', '--lean', '--now', '--trust', '--min-algorithm'].includes(flag) && value !== undefined) {
      i++;
      if (flag === '--expect-root') options.expectRoot = value; else if (flag === '--expect-head') options.expectHead = value; else if (flag === '--expect-tenant') options.expectTenant = value;
      else if (flag === '--now') { if (!Number.isFinite(Date.parse(value))) { console.error('--now needs a time such as 2026-12-17T12:00:00Z.'); return 64; } options.now = new Date(value).toISOString(); }
      else if (flag === '--expect-policy') options.expectPolicyDigest = value; else if (flag === '--lean') lean = value;
      else if (flag === '--trust') {
        let text: string; try { if (statSync(value).size > 256 * 1024) { console.error('The trust store is too large.'); return 64; } text = readFileSync(value, 'utf8'); } catch { console.error(`Cannot read ${value}.`); return 64; }
        const parsed = parseTrustStore(text); if (!parsed.store) { console.error(`The trust store cannot be used: ${parsed.problem}`); return 64; } trust = parsed.store;
      } else if (flag === '--min-algorithm') { if (!isAlgorithm(value)) { console.error(`--min-algorithm needs one of ${Object.keys(ALGORITHMS).join(', ')}.`); return 64; } minimum = value; }
      else { options.maxAgeHours = Number(value); if (!Number.isFinite(options.maxAgeHours) || options.maxAgeHours <= 0) { console.error('--max-age-hours needs a positive number.'); return 64; } }
    } else { console.error(`Unknown or incomplete option: ${flag}\n${USAGE}`); return 64; }
  }
  // A trusted signer can only be established by a store you chose. Without one the requirement could never be met.
  if (requireTrustedSigner && !trust) { console.error('--require-trusted-signer needs --trust <trust-store.json>.'); return 64; }
  let size: number;
  try { size = statSync(file).size; } catch { console.error(`Cannot read ${file}.`); return 64; }
  // The limit is checked on the file size, before the file is read into memory.
  if (size > PASSPORT_LIMITS.bytes) { console.error(`${file} is ${size} bytes. The limit is ${PASSPORT_LIMITS.bytes}.`); return 1; }
  if (lean) options.kernelReplay = replayLean(lean);
  options.signature = { engine: nobleEngine, trust, policy: { minimumAlgorithm: minimum, expectedTenant: options.expectTenant, requireSignature } };
  const result = await verifyUnderPolicy(readFileSync(file, 'utf8'), options, trustRequirement({ requireSignature, requireTrustedSigner }));
  console.log(json ? JSON.stringify(result, null, 2) : renderText(result));
  return EXIT[result.summary.verdict];
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(`The verifier stopped: ${error instanceof Error ? error.message : 'unknown error'}`); process.exitCode = 1; });
