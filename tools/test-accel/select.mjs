import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

export const ROOT = resolve(import.meta.dirname, '../..');
export const UI_DIR = join(ROOT, 'static/main-custom-ui');
export const EVIDENCE_PATH = join(ROOT, '.test-accel/evidence.json');

/** Changes to any of these paths always escalate to full-release-equivalent testing. */
const FULL_ESCALATION_PATTERNS = [
  /^manifest\.yml$/,
  /^package(-lock)?\.json$/,
  /^static\/main-custom-ui\/package(-lock)?\.json$/,
  /^static\/main-custom-ui\/(vite|vitest|playwright|tsconfig).*\.ts$/,
  /^static\/main-custom-ui\/tsconfig\.json$/,
  /^tsconfig\.json$/,
  /^formal-assurance\//,
  /^docs\/preservation\//,
  /^pqc\//,
  /^z3\//,
  /^verifier\//,
  /^tools\/ci\//,
  /^src\/quant\/(engine|phase3b|phase4a|verdict|policy-review|intel-kernel|intel-robust|decision-assurance)\.ts$/,
  /^src\/governance\//,
  /^src\/passport\//,
  /^src\/pqc\//,
  /^src\/solver\//,
  /^static\/main-custom-ui\/src\/jira-admin-page\/App\.tsx$/,
  /^static\/main-custom-ui\/src\/(styles\.css|types\.ts)$/,
  /^static\/main-custom-ui\/src\/lib\/(api|test-bridge|passportRuntime|solverRuntime|executiveDecision)\.ts$/,
];

/** Curated feature slices mapped to existing Vitest and Playwright paths. */
export const FEATURES = {
  immune: {
    vitest: ['src/immune', 'src/components/DecisionPassport.test.tsx', 'src/components/ReleaseEvidence.test.tsx', 'src/components/IncidentRecurrence.test.tsx'],
    e2e: ['e2e/decision-immune.spec.ts', 'e2e/decision-war-room.spec.ts'],
  },
  passport: {
    vitest: ['src/components/DecisionPassport.test.tsx', 'src/components/ReleaseEvidence.test.tsx', 'src/passport.adversarial.test.ts', 'src/lib/cross-release.test.ts', 'src/lib/release-evidence.test.ts'],
    e2e: ['e2e/passport.spec.ts', 'e2e/signature.spec.ts'],
  },
  'release-evidence': {
    vitest: ['src/components/ReleaseEvidence.test.tsx', 'src/lib/release-evidence.test.ts', 'src/lib/cross-release.test.ts'],
    e2e: ['e2e/passport.spec.ts'],
  },
  incident: {
    vitest: ['src/components/IncidentRecurrence.test.tsx'],
    e2e: ['e2e/incident-recurrence.spec.ts'],
  },
  jobs: {
    vitest: ['src/quant/scale-job.test.ts', 'src/quant/scale-job.storage.test.ts', 'src/quant/scale-job.chaos.test.ts', 'src/quant/job-limits.test.ts', 'src/quant/job-precision.test.ts', 'src/quant/analysis-jobs.test.ts', 'src/quant/enterprise-activation.test.ts'],
    e2e: [],
  },
  twin: {
    vitest: ['src/quant/decision-twin.test.ts', 'src/quant/twin-comparison.test.ts'],
    e2e: ['e2e/decision-twin.spec.ts'],
  },
  'war-room': {
    vitest: ['src/quant/decision-assurance.test.ts', 'src/quant/decision-assurance.oracle.test.ts'],
    e2e: ['e2e/decision-war-room.spec.ts'],
  },
  quant: {
    vitest: ['src/quant'],
    e2e: ['e2e/decision-intelligence.spec.ts', 'e2e/calibration.spec.ts'],
  },
  solver: {
    vitest: ['src/lib/solver.differential.test.ts'],
    e2e: ['e2e/solver.spec.ts'],
  },
  pqc: {
    vitest: ['src/lib/pqc.test.ts', 'src/lib/pqc.cli.test.ts'],
    e2e: ['e2e/signature.spec.ts'],
  },
  'first-impression': {
    vitest: ['src/components/ReleaseAnswers.test.tsx'],
    e2e: ['e2e/first-impression.spec.ts', 'e2e/release-answers.spec.ts'],
  },
  appearance: {
    vitest: [],
    e2e: ['e2e/appearance.spec.ts', 'e2e/responsive-new-views.spec.ts'],
  },
  'ui-shell': {
    vitest: ['src/components'],
    e2e: ['e2e/workspaces.spec.ts', 'e2e/stabilization.spec.ts', 'e2e/experience.spec.ts'],
  },
};

/** Direct path-prefix hints for E2E specs when Vitest files alone don't capture browser impact. */
const E2E_PATH_MAP = [
  [/^static\/main-custom-ui\/src\/immune\//, ['e2e/decision-immune.spec.ts']],
  [/^static\/main-custom-ui\/src\/components\/(DecisionPassport|usePassport)\./, ['e2e/passport.spec.ts', 'e2e/decision-immune.spec.ts']],
  [/^static\/main-custom-ui\/src\/components\/ReleaseEvidence\./, ['e2e/passport.spec.ts', 'e2e/decision-immune.spec.ts']],
  [/^static\/main-custom-ui\/src\/components\/IncidentRecurrence\./, ['e2e/incident-recurrence.spec.ts', 'e2e/decision-immune.spec.ts']],
  [/^static\/main-custom-ui\/src\/components\/(useDecisionLab|useRecovery)\./, ['e2e/decision-immune.spec.ts', 'e2e/decision-intelligence.spec.ts']],
  [/^static\/main-custom-ui\/src\/components\/DecisionTwin/, ['e2e/decision-twin.spec.ts']],
  [/^static\/main-custom-ui\/src\/components\/(DecisionWarRoom|IntelligencePanel)/, ['e2e/decision-war-room.spec.ts', 'e2e/decision-intelligence.spec.ts']],
  [/^static\/main-custom-ui\/src\/components\/(CommandCenter|ReleaseAnswers)/, ['e2e/first-impression.spec.ts', 'e2e/release-answers.spec.ts']],
  [/^static\/main-custom-ui\/e2e\/([^/]+\.spec\.ts)$/, null],
  [/^static\/main-custom-ui\/src\/quant\/(.+)\.test\.tsx?$/, []],
];

function normalizePosix(p) {
  return normalize(p).replace(/\\/g, '/').replace(/^\.\//, '');
}

function isDocOnly(file) {
  return (file.endsWith('.md') || file.startsWith('docs/')) && !file.startsWith('docs/preservation/');
}

function walkFiles(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'build' || entry.name === '.git' || entry.name === 'test-results') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(normalizePosix(relative(ROOT, full)));
  }
  return out;
}

function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(ROOT, dirname(fromFile), spec);
  const candidates = [
    base,
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
  ];
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) return normalizePosix(relative(ROOT, c));
  }
  return null;
}

const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Build reverse dependency map (imported file -> set of importing files) across UI and backend source. */
export function buildReverseGraph(root = ROOT) {
  const files = [
    ...walkFiles(join(root, 'static/main-custom-ui/src'), ['.ts', '.tsx', '.js', '.jsx']),
    ...walkFiles(join(root, 'src'), ['.ts', '.js']),
  ];
  const reverse = new Map();
  for (const file of files) {
    const abs = join(root, file);
    let text;
    try { text = readFileSync(abs, 'utf8'); } catch { continue; }
    IMPORT_RE.lastIndex = 0;
    let m;
    while ((m = IMPORT_RE.exec(text)) !== null) {
      const spec = m[1] || m[2];
      if (!spec || !spec.startsWith('.')) continue;
      const target = resolveImport(file, spec);
      if (!target) continue;
      if (!reverse.has(target)) reverse.set(target, new Set());
      reverse.get(target).add(file);
    }
  }
  return reverse;
}

function isUiTest(rel) {
  return rel.startsWith('static/main-custom-ui/src/') && /\.test\.tsx?$/.test(rel);
}

/** Collect all changed files (branch diff vs base + working tree + untracked). */
export function detectChangedFiles(base = null, root = ROOT) {
  const changed = new Set();
  const runGit = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (base) {
    const diff = runGit(['diff', '--name-only', `${base}...HEAD`]);
    if (diff.status === 0) {
      for (const line of diff.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) changed.add(normalizePosix(line));
    }
  }
  for (const args of [['diff', '--name-only'], ['diff', '--cached', '--name-only'], ['ls-files', '--others', '--exclude-standard']]) {
    const res = runGit(args);
    if (res.status === 0) {
      for (const line of res.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) changed.add(normalizePosix(line));
    }
  }
  return [...changed].sort();
}

/**
 * Decide minimal safe test plan from changed files.
 * Escalates to 'full' whenever impact is uncertain or touches shared/critical paths.
 */
export function planSmart(changedFiles, { reverseGraph = null } = {}) {
  const files = [...new Set(changedFiles.map(normalizePosix))].filter(Boolean).sort();
  if (!files.length) {
    return { tier: 'clean', reason: 'No changed files detected.', files, vitest: [], e2e: [], runFull: false, docsCheck: false };
  }
  if (files.every(isDocOnly)) {
    return { tier: 'docs-only', reason: 'Documentation-only changes detected; skip heavy test suites and run lightweight link/diff/preservation checks.', files, vitest: [], e2e: [], runFull: false, docsCheck: true };
  }
  const escalated = files.filter((file) => FULL_ESCALATION_PATTERNS.some((re) => re.test(file)));
  if (escalated.length) {
    return {
      tier: 'full',
      reason: `High-impact or shared files changed: ${escalated.join(', ')}`,
      files,
      vitest: [],
      e2e: [],
      runFull: true,
      docsCheck: false,
    };
  }
  const graph = reverseGraph ?? buildReverseGraph();
  const vitestSet = new Set();
  const e2eSet = new Set();
  const unmapped = [];

  for (const file of files) {
    if (isDocOnly(file)) continue;
    if (file.startsWith('static/main-custom-ui/build/')) continue; // derived UI output
    if (file.startsWith('tools/test-accel/')) {
      vitestSet.add('__TOOL_SELF_TEST__');
      continue;
    }
    if (file.startsWith('static/main-custom-ui/e2e/')) {
      if (file.endsWith('.spec.ts')) {
        e2eSet.add(normalizePosix(relative('static/main-custom-ui', file)));
        continue;
      }
      // Shared E2E fixture/helper -> escalate
      return {
        tier: 'full',
        reason: `Shared E2E helper changed: ${file}`,
        files,
        vitest: [],
        e2e: [],
        runFull: true,
        docsCheck: false,
      };
    }

    let matched = false;
    // Reverse transitive closure to find affected Vitest files
    const seen = new Set([file]);
    const queue = [file];
    while (queue.length) {
      const cur = queue.shift();
      if (isUiTest(cur)) {
        vitestSet.add(normalizePosix(relative('static/main-custom-ui', cur)));
        matched = true;
      }
      const parents = graph.get(cur);
      if (!parents) continue;
      for (const p of parents) {
        if (!seen.has(p)) {
          seen.add(p);
          queue.push(p);
        }
      }
    }

    for (const [re, specs] of E2E_PATH_MAP) {
      if (re.test(file)) {
        matched = true;
        if (specs) for (const s of specs) e2eSet.add(s);
      }
    }

    if (!matched) unmapped.push(file);
  }

  if (unmapped.length) {
    return {
      tier: 'full',
      reason: `Unmapped or uncertain impact for: ${unmapped.join(', ')}`,
      files,
      vitest: [],
      e2e: [],
      runFull: true,
      docsCheck: false,
    };
  }

  return {
    tier: 'targeted',
    reason: 'All changed files mapped cleanly through dependency graph and E2E path rules.',
    files,
    vitest: [...vitestSet].sort(),
    e2e: [...e2eSet].sort(),
    runFull: false,
    docsCheck: false,
  };
}

/** Resolve a named feature or explicit path to a test slice. */
export function planFeature(target) {
  if (FEATURES[target]) {
    return {
      tier: 'feature',
      feature: target,
      reason: `Feature slice "${target}"`,
      vitest: [...FEATURES[target].vitest],
      e2e: [...FEATURES[target].e2e],
      runFull: false,
    };
  }
  const norm = normalizePosix(target);
  if (existsSync(join(ROOT, norm)) || existsSync(join(UI_DIR, norm))) {
    const isE2e = norm.includes('e2e/') && norm.endsWith('.spec.ts');
    const relUi = norm.startsWith('static/main-custom-ui/') ? normalizePosix(relative('static/main-custom-ui', norm)) : norm;
    return {
      tier: 'feature',
      feature: target,
      reason: `Explicit path slice "${relUi}"`,
      vitest: isE2e ? [] : [relUi],
      e2e: isE2e ? [relUi] : [],
      runFull: false,
    };
  }
  throw new Error(`Unknown feature "${target}". Available: ${Object.keys(FEATURES).sort().join(', ')}`);
}

/** Compute deterministic commit- and working-tree-bound fingerprint for evidence validation. */
export function computeFingerprint({ mode, vitest = [], e2e = [], workers = 1 }, root = ROOT) {
  const git = (args) => {
    const res = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    return res.status === 0 ? res.stdout : '';
  };
  const head = git(['rev-parse', 'HEAD']).trim();
  const status = git(['status', '--porcelain']);
  const diff = git(['diff']) + git(['diff', '--cached']);
  const dirtyDigest = createHash('sha256').update(`${status}\n---\n${diff}`).digest('hex');
  return {
    head,
    dirtyDigest,
    mode,
    targets: { vitest: [...vitest].sort(), e2e: [...e2e].sort() },
    workers,
  };
}

export function validateEvidence(record, current) {
  if (!record) return { valid: false, reason: 'No stored evidence found.' };
  if (record.status !== 'PASS') return { valid: false, reason: `Stored run status is ${record.status ?? 'unknown'}.` };
  if (record.head !== current.head) return { valid: false, reason: `HEAD changed (${record.head?.slice(0, 7)} -> ${current.head?.slice(0, 7)}).` };
  if (record.dirtyDigest !== current.dirtyDigest) return { valid: false, reason: 'Working tree contents changed since the recorded run.' };
  if (record.mode !== current.mode) return { valid: false, reason: `Mode differs (${record.mode} -> ${current.mode}).` };
  const prevTargets = JSON.stringify(record.targets ?? {});
  const curTargets = JSON.stringify(current.targets ?? {});
  if (prevTargets !== curTargets) return { valid: false, reason: 'Selected test targets changed.' };
  return { valid: true, reason: `Valid PASS evidence recorded at ${record.recordedAt}.` };
}

/** Static audit of explicit waits and long per-test timeouts in E2E specs. */
export function auditE2E(e2eDir = join(UI_DIR, 'e2e')) {
  const waits = [];
  const timeouts = [];
  for (const name of readdirSync(e2eDir).filter((f) => f.endsWith('.spec.ts')).sort()) {
    const lines = readFileSync(join(e2eDir, name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const w = line.match(/waitForTimeout\((\d[\d_]*)\)/);
      if (w) waits.push({ file: `e2e/${name}`, line: i + 1, ms: Number(w[1].replace(/_/g, '')), snippet: line.trim() });
      const t = line.match(/test\.setTimeout\((\d[\d_]*)\)/);
      if (t) timeouts.push({ file: `e2e/${name}`, line: i + 1, ms: Number(t[1].replace(/_/g, '')), snippet: line.trim() });
    });
  }
  const totalWaitMs = waits.reduce((acc, w) => acc + w.ms, 0);
  return { totalWaitMs, waitCount: waits.length, waits, timeoutCount: timeouts.length, timeouts };
}
