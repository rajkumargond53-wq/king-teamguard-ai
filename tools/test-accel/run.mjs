#!/usr/bin/env node
/**
 * Lightweight local Intelligent Test Acceleration CLI (zero new dependencies).
 *
 * Commands:
 *   node tools/test-accel/run.mjs plan [--base <ref>]
 *   node tools/test-accel/run.mjs smart [--base <ref>] [--workers <n>] [--dry-run]
 *   node tools/test-accel/run.mjs feature <name|path> [--workers <n>] [--dry-run]
 *   node tools/test-accel/run.mjs full-release [--workers <n>] [--dry-run]
 *   node tools/test-accel/run.mjs status
 *   node tools/test-accel/run.mjs audit
 *   node tools/test-accel/run.mjs benchmark [--workers 1,2,3] [--specs <a,b>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  EVIDENCE_PATH,
  FEATURES,
  ROOT,
  auditE2E,
  computeFingerprint,
  detectChangedFiles,
  planFeature,
  planSmart,
  validateEvidence,
} from './select.mjs';

const args = process.argv.slice(2);
const command = args[0] ?? 'plan';

function flagValue(name, fallback = null) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}
const dryRun = args.includes('--dry-run');
const base = flagValue('--base');
const workers = Math.max(1, Math.min(4, Number(flagValue('--workers', '1')) || 1));

function runStep(label, cmd, cmdArgs, opts = {}) {
  const started = performance.now();
  process.stdout.write(`\n[test-accel] ${label}: ${cmd} ${cmdArgs.join(' ')}\n`);
  if (dryRun) return { label, exit: 0, elapsedMs: 0, skipped: true };
  const res = spawnSync(cmd, cmdArgs, { cwd: opts.cwd ?? ROOT, stdio: 'inherit', encoding: 'utf8' });
  const elapsedMs = Math.round(performance.now() - started);
  return { label, exit: res.status ?? 1, elapsedMs, skipped: false };
}

function saveEvidence(record) {
  if (dryRun) return;
  mkdirSync(dirname(EVIDENCE_PATH), { recursive: true });
  writeFileSync(EVIDENCE_PATH, `${JSON.stringify(record, null, 2)}\n`);
}

function loadEvidence() {
  if (!existsSync(EVIDENCE_PATH)) return null;
  try { return JSON.parse(readFileSync(EVIDENCE_PATH, 'utf8')); } catch { return null; }
}

if (command === 'plan') {
  const changed = detectChangedFiles(base);
  const plan = planSmart(changed);
  process.stdout.write(`${JSON.stringify({ ...plan, availableFeatures: Object.keys(FEATURES).sort() }, null, 2)}\n`);
  process.exit(0);
}

if (command === 'audit') {
  process.stdout.write(`${JSON.stringify(auditE2E(), null, 2)}\n`);
  process.exit(0);
}

if (command === 'status') {
  const record = loadEvidence();
  const current = computeFingerprint({
    mode: record?.mode ?? 'smart',
    vitest: record?.targets?.vitest ?? [],
    e2e: record?.targets?.e2e ?? [],
    workers: record?.workers ?? 1,
  });
  const check = validateEvidence(record, current);
  process.stdout.write(`${JSON.stringify({ ...check, head: current.head, recordedAt: record?.recordedAt ?? null, mode: record?.mode ?? null }, null, 2)}\n`);
  process.exit(check.valid ? 0 : 1);
}

if (command === 'benchmark') {
  const workerList = flagValue('--workers', '1,2,3').split(',').map((w) => Number(w.trim())).filter((w) => w >= 1 && w <= 4);
  const defaultSpecs = ['e2e/decision-immune.spec.ts', 'e2e/decision-war-room.spec.ts', 'e2e/decision-twin.spec.ts', 'e2e/incident-recurrence.spec.ts', 'e2e/calibration.spec.ts'];
  const specs = flagValue('--specs') ? flagValue('--specs').split(',').map((s) => s.trim()).filter(Boolean) : defaultSpecs;
  const results = [];
  for (const w of workerList) {
    const start = performance.now();
    const res = spawnSync(
      'npx',
      ['playwright', 'test', `--workers=${w}`, '--reporter=list', ...specs],
      { cwd: join(ROOT, 'static/main-custom-ui'), stdio: 'inherit', encoding: 'utf8' },
    );
    results.push({ workers: w, exit: res.status ?? 1, elapsedMs: Math.round(performance.now() - start), specs });
  }
  const summary = { kind: 'representative-e2e-worker-benchmark', specs, results };
  process.stdout.write(`\n${JSON.stringify(summary, null, 2)}\n`);
  process.exit(results.every((r) => r.exit === 0) ? 0 : 1);
}

if (command === 'smart' || command === 'feature' || command === 'full-release') {
  const steps = [];
  let mode = command;
  let vitestTargets = [];
  let e2eTargets = [];
  let runFull = command === 'full-release';

  if (command === 'smart') {
    const plan = planSmart(detectChangedFiles(base));
    process.stdout.write(`[test-accel] plan: ${plan.tier} — ${plan.reason}\n`);
    if (plan.tier === 'clean') {
      process.stdout.write('[test-accel] Working tree clean; nothing to run.\n');
      process.exit(0);
    }
    if (plan.tier === 'docs-only') {
      steps.push(runStep('preservation-check', 'node', ['docs/preservation/check.mjs']));
      steps.push(runStep('diff-check', 'git', ['diff', '--check']));
    } else if (plan.runFull) {
      runFull = true;
      mode = 'smart->full-release';
    } else {
      vitestTargets = plan.vitest;
      e2eTargets = plan.e2e;
    }
  } else if (command === 'feature') {
    const target = args[1];
    if (!target) {
      process.stderr.write(`Usage: node tools/test-accel/run.mjs feature <name|path>\nAvailable: ${Object.keys(FEATURES).sort().join(', ')}\n`);
      process.exit(64);
    }
    const plan = planFeature(target);
    process.stdout.write(`[test-accel] ${plan.reason}\n`);
    vitestTargets = plan.vitest;
    e2eTargets = plan.e2e;
  }

  if (runFull) {
    steps.push(runStep('ui-typecheck', 'npm', ['--prefix', 'static/main-custom-ui', 'run', 'typecheck']));
    steps.push(runStep('pqc-typecheck', 'npm', ['--prefix', 'pqc', 'run', 'typecheck']));
    steps.push(runStep('z3-typecheck', 'npm', ['--prefix', 'z3', 'run', 'typecheck']));
    steps.push(runStep('vitest-full', 'npm', ['--prefix', 'static/main-custom-ui', 'test']));
    steps.push(runStep('playwright-full', 'npm', ['--prefix', 'static/main-custom-ui', 'run', 'test:e2e', '--', `--workers=${workers}`]));
    steps.push(runStep('forge-lint', 'forge', ['lint', '--environment', 'development']));
    steps.push(runStep('preservation-check', 'node', ['docs/preservation/check.mjs']));
    steps.push(runStep('preservation-negatives', 'node', ['docs/preservation/test.mjs']));
    steps.push(runStep('ci-self-test', 'node', ['tools/ci/self-test.mjs']));
    steps.push(runStep('forge-bundle-check', 'node', ['tools/ci/verify-forge-bundle.mjs']));
    steps.push(runStep('build-and-lean', 'npm', ['--prefix', 'static/main-custom-ui', 'run', 'build']));
    steps.push(runStep('verifier-checksums', 'sh', ['-c', 'cd verifier/dist && shasum -a 256 -c SHA256SUMS']));
    steps.push(runStep('assurance-checksums', 'sh', ['-c', 'cd verifier/assurance/dist && shasum -a 256 -c SHA256SUMS']));
    steps.push(runStep('diff-check', 'git', ['diff', '--check']));
  } else if (vitestTargets.length || e2eTargets.length) {
    const runSelfTest = vitestTargets.includes('__TOOL_SELF_TEST__');
    const realVitest = vitestTargets.filter((t) => t !== '__TOOL_SELF_TEST__');
    if (runSelfTest) steps.push(runStep('test-accel-self-test', 'node', ['--test', 'tools/test-accel/test.mjs']));
    if (realVitest.length) {
      steps.push(runStep('ui-typecheck', 'npm', ['--prefix', 'static/main-custom-ui', 'run', 'typecheck']));
      steps.push(runStep('vitest-targeted', 'npm', ['--prefix', 'static/main-custom-ui', 'test', '--', ...realVitest]));
    }
    if (e2eTargets.length) {
      steps.push(runStep('playwright-targeted', 'npx', ['playwright', 'test', `--workers=${workers}`, ...e2eTargets], { cwd: join(ROOT, 'static/main-custom-ui') }));
    }
  }

  const failed = steps.some((s) => s.exit !== 0);
  const fp = computeFingerprint({ mode, vitest: vitestTargets, e2e: e2eTargets, workers });
  const record = {
    ...fp,
    recordedAt: new Date().toISOString(),
    status: dryRun ? 'DRY_RUN' : failed ? 'FAIL' : 'PASS',
    totalElapsedMs: steps.reduce((acc, s) => acc + s.elapsedMs, 0),
    steps,
  };
  saveEvidence(record);
  process.stdout.write(`\n[test-accel] ${record.status} in ${record.totalElapsedMs} ms\n`);
  process.exit(failed ? 1 : 0);
}

process.stderr.write(`Unknown command "${command}". Expected: plan | smart | feature | full-release | status | audit | benchmark\n`);
process.exit(64);
