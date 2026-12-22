/** Preservation gate. It reads source and Git only; it never executes Forge or writes to Jira. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(path.join(root, 'package.json'));
const { parse } = require('yaml');
const baseline = '4482e5b2153daf769af9b2187d8004b18e446f97';
const file = path.join(import.meta.dirname, 'feature-inventory.json');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const canonical = value => JSON.stringify(value, (_, item) => item && !Array.isArray(item) && typeof item === 'object' ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const exported = source => [...source.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|function|class|interface|type|enum)\s+(\w+)/gm)].map(match => match[1]).sort();
const statements = source => [...source.matchAll(/^theorem\s+(\w+)([\s\S]*?):=/gm)].map(match => ({ id: match[1], statement: match[0].replace(/:=$/, '').trim() }));
const versionConstants = source => [...source.matchAll(/^export const ([A-Z_]*(?:SCHEMA|VERSION|DOMAIN|ALGORITHM)[A-Z_]*)\s*=\s*(['"])(.*?)\2/gm)].map(match => ({ name: match[1], value: match[3] }));
const groups = [
  ['schedule', 'CPM, DAG, cycle detection, issue-keyed seeded Monte Carlo, percentiles, deadline calendars, 1,000 draws, criticality, graph surgery and Pareto/EVPI/EVPPI', ['src/quant/engine.ts', 'src/quant/contracts.ts', 'src/quant/calendar.ts', 'src/quant/phase4a.ts', 'src/quant/criticality.ts']],
  ['recovery', 'Recovery, eligibility, counterfactuals, declared 17-scenario robustness grid, information value, unknown costs and aligned draws', ['src/quant/recovery.ts', 'src/quant/intelligence.ts', 'src/quant/intel-kernel.ts', 'src/quant/intel-counter.ts', 'src/quant/intel-info.ts', 'src/quant/intel-robust.ts']],
  ['receipt', 'Sensitivity, five chaos scenarios, lower-bound feasibility, canonical historical receipts, SHA-256 and authorized replay', ['src/quant/phase3b.ts']],
  ['historical', 'Point-in-time replay, chronological backtesting, Brier scores, forecast coverage, calibration withholding and empirical/parametric comparison', ['src/quant/history.ts', 'src/quant/backtest.ts', 'src/quant/replay.ts', 'src/quant/outcome.ts', 'src/history-map.js']],
  ['policy', 'Symbolic four-valued evidence, mandatory policy pack, KDPL parsing/validation, conflicts and human approval requirements', ['src/quant/symbolic.ts', 'src/quant/policy-pack.ts', 'src/quant/policy-review.ts', 'src/quant/kdpl.ts']],
  ['formal', 'Pinned Lean kernel model proofs and axiom reporting, negative tests, provenance, conformance and formal limitation disclosures', ['formal-assurance/Assurance/Policy.lean', 'formal-assurance/Assurance/Governance.lean', 'formal-assurance/Assurance/Temporal.lean', 'formal-assurance/verify.sh', 'formal-assurance/check.mjs']],
  ['temporal', 'Büchi/temporal governance model and verification', ['src/governance/temporal.ts']],
  ['smt', 'Z3 SMT serialization, exact witness checking, SAT/UNSAT/UNKNOWN/TIMEOUT, solver evidence and offline tools', ['src/solver/spec.ts', 'src/solver/adapt.ts', 'src/solver/exact.ts', 'src/solver/check.ts', 'src/solver/smt.ts', 'src/solver/findings.ts']],
  ['cryptography', 'ML-DSA-44/65/87, default minimum ML-DSA-65, external trust stores, revocation, retirement, signatures and key isolation', ['src/pqc/spec.ts', 'src/pqc/trust.ts', 'src/pqc/payload.ts', 'src/pqc/verify.ts']],
  ['passport', 'Version-1 signed/unsigned Passport, canonical sections, audit, formal/SMT/ADI evidence, browser/CLI verifiers and tamper labs', ['src/passport/spec.ts', 'src/passport/build.ts', 'src/passport/verify.ts', 'src/passport/canonical.ts', 'src/passport/tools.ts']],
  ['governance', 'Server authorization, proposals, human/dual approvals, expiry, durable audit, idempotency, annotation execution and conflict-aware rollback', ['src/governance/core.ts', 'src/governance/contracts.ts', 'src/governance/forge-adapters.ts', 'src/governance/plan-approvals.ts', 'src/governance/plan-rules.ts', 'src/governance/storage-diagnostics.ts']],
  ['atlassian', 'Jira asUser, project discovery/pagination, issue panels, ten native read-only MCP tools, Rovo agent, Confluence-ready report export', ['src/jira-admin-page.js', 'src/jira-issue-panel.js', 'src/rovo-read.js', 'src/atlassian-intelligence.js', 'static/main-custom-ui/src/lib/decisionPack.ts']],
  ['freshness', 'Explicit read-only receipt drift and canonical comparison; no autonomous background monitoring claim', ['src/atlassian-intelligence.js', 'static/main-custom-ui/src/components/DecisionEvents.tsx', 'static/main-custom-ui/src/lib/lineage.ts']],
  ['experience', 'Four workspaces, Decision DNA, Evidence Inspector, graph layouts, charts, scenario/crisis and tamper labs, Quick Start, themes, settings, accessibility and responsive layouts', ['static/main-custom-ui/src/lib/workspaces.ts', 'static/main-custom-ui/src/styles.css', 'static/main-custom-ui/src/components/EvidenceInspector.tsx', 'static/main-custom-ui/src/components/ScenarioLab.tsx', 'static/main-custom-ui/src/components/Guide.tsx', 'static/main-custom-ui/src/components/SettingsCenter.tsx', 'static/main-custom-ui/src/components/DependencyGraph.tsx', 'static/main-custom-ui/src/components/graphLayout.ts']],
];
if (process.argv.includes('--capture')) {
  // Capture only the named historical commit, never newly added experimental source.
  const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', baseline], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  const selected = paths.filter(name => /^(src\/|static\/main-custom-ui\/src\/|formal-assurance\/|verifier\/|pqc\/|z3\/)/.test(name) && /\.(?:ts|tsx|js|mjs|lean|css)$/.test(name) && !/\/(?:runtime|dist|build|samples|node_modules|\.lake)\/|(?:\.test\.|\.spec\.|\.generated\.)/.test(name));
  const source = selected.map(name => {
    const text = execFileSync('git', ['show', `${baseline}:${name}`], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    return { path: name, sha256: hash(text), exportedNames: exported(text), versions: versionConstants(text), theorems: statements(text), requireExactSource: /^(?:src\/(?:quant|governance|passport|pqc|solver)\/|formal-assurance\/.*\.lean$)/.test(name) };
  });
  const manifest = parse(execFileSync('git', ['show', `${baseline}:manifest.yml`], { cwd: root, encoding: 'utf8' }));
  const publishedTheorems = JSON.parse(execFileSync('git', ['show', `${baseline}:static/main-custom-ui/src/lib/formalAssurance.generated.json`], { cwd: root, encoding: 'utf8' })).theorems;
  const dependencyDigests = paths.filter(name => /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|lean-toolchain|lake-manifest\.json)$/.test(name) && !/node_modules/.test(name)).map(name => ({ path: name, sha256: hash(execFileSync('git', ['show', `${baseline}:${name}`], { cwd: root, encoding: 'utf8' })) }));
  const { scopes: _scopes, ...permissionDeclarations } = manifest.permissions;
  const inventory = { dependencyDigests, permissionDeclarations, publishedTheorems, schema: 'king-feature-preservation-1', baseline, capturedFrom: 'Git object bytes at baseline; Graph pending files separately fingerprinted', verificationLimits: ['Exported-name checks establish retained names and file presence, not complete call-signature or behavioral equivalence.', 'Exact legacy semantic source digests guard implementations. Existing regression suites, mathematical oracles and kernel replay remain mandatory.', 'Evidence provenance is historical and does not establish complete hosted acceptance or software security.'], modules: manifest.modules, appId: manifest.app.id, runtime: manifest.app.runtime, baselineScopes: manifest.permissions.scopes, allowedScopeAdditions: ['read:graph:issue:jira', 'read:graph:project:jira'], subsystems: groups.map(([id, capability, paths]) => ({ id, capability, paths, status: 'existing-preserve' })), theoremCount: source.reduce((count, item) => count + item.theorems.length, 0), sources: source, pendingGraphPilot: ['src/teamwork-graph-pilot.js', 'static/main-custom-ui/src/lib/teamwork-graph-pilot.integration.test.ts'].map(name => ({ path: name, sha256: hash(read(name)), status: 'locally-tested-pending-hosted-activation' })), quantumOptimization: { status: 'not-established', finding: 'No QUBO, Ising or simulated-annealing optimization source found in existing source review. ML-DSA is preserved independently and is not evidence of quantum computation.' }, releaseLimits: { forgeMemoryMB: 256, adiHostedIssues: 100, adiBudgetMilliseconds: 18000, monteCarloDraws: 1000 }, outstandingHostedGates: ['positive EVPI/EVPPI', 'all applicable 17 stress scenarios', 'over-100 refusal', 'non-admin benchmark refusal', 'computation-budget termination', 'larger real Jira workloads', 'denied user', 'missing-estimate fixture', 'cross tenant', 'independent dual approval', 'fresh-site production installation', 'real-world calibration', 'independent security review'], outstandingReportedDefects: ['Passport download', 'signed-sample future timestamp', 'Z3 confirmation counter wording', 'load-sensitive signature browser test'] };
  fs.writeFileSync(file, JSON.stringify(inventory, null, 2) + '\n');
}
const inventory = JSON.parse(fs.readFileSync(file, 'utf8'));
const problems = [];
const published = JSON.parse(read('static/main-custom-ui/src/lib/formalAssurance.generated.json')).theorems;
for (const theorem of inventory.publishedTheorems) if (!published.some(item => canonical(item) === canonical(theorem))) problems.push(`Changed published theorem ${theorem.id}`);
const changedSources = [];
// Approved dependency changes are exact: one file, its baseline digest and the one new digest that was approved.
// Any other content of that file fails, and only the root package files may carry an exception at all.
const EXCEPTION_PATHS = new Set(['package.json', 'package-lock.json']);
const approvedChanges = new Map();
for (const change of inventory.approvedDependencyChanges ?? []) {
  const pinned = inventory.dependencyDigests.find(item => item.path === change.path);
  if (!EXCEPTION_PATHS.has(change.path) || !pinned || change.baselineSha256 !== pinned.sha256 || !/^[0-9a-f]{64}$/.test(change.sha256 ?? '') || !change.approval || approvedChanges.has(change.path)) problems.push(`Unapproved dependency exception ${change.path}`);
  else approvedChanges.set(change.path, change.sha256);
}
for (const item of inventory.dependencyDigests) {
  const digest = fs.existsSync(path.join(root, item.path)) ? hash(read(item.path)) : null;
  if (digest !== item.sha256 && !(digest !== null && approvedChanges.get(item.path) === digest)) problems.push(`Dependency or toolchain changed ${item.path}`);
}
// The Phase 1 approval covers plan-approvals.ts at b45e0509; the Phase 1/2 remediation approval
// covers only core.ts, contracts.ts, forge-adapters.ts, and storage-diagnostics.ts at 12ef2e5e.
const phaseOneApproval = 'b45e05091698c8bdfb4055348b9cca12c62e2564';
const remediationApproval = '12ef2e5ee66e25c258077a0cb6324fff9de91b30';
// Security Closure Batch authorizes only the three files for lease fencing, outcome handling and ownership.
const securityClosureApproval = '25a57255ea1cf8b691bda980b9473741272aac4a';
const approvedSourceBaselines = new Map([
  ['src/governance/plan-approvals.ts', phaseOneApproval],
  ['src/governance/core.ts', securityClosureApproval],
  ['src/governance/contracts.ts', securityClosureApproval],
  ['src/governance/forge-adapters.ts', securityClosureApproval],
  ['src/governance/storage-diagnostics.ts', remediationApproval],
]);
const approvedSources = new Map();
for (const change of inventory.approvedSourceChanges ?? []) {
  const pinned = inventory.sources.find(item => item.path === change.path);
  const expectedApproval = approvedSourceBaselines.get(change.path);
  if (!expectedApproval || !pinned?.requireExactSource || change.baselineSha256 !== pinned.sha256
    || !/^[a-f0-9]{64}$/.test(change.sha256 ?? '') || change.sha256 === pinned.sha256
    || change.approvalBaseline !== expectedApproval || approvedSources.has(change.path)) {
    problems.push(`Unapproved source exception ${change.path}`);
  } else approvedSources.set(change.path, change.sha256);
}
// Exact approved version-constant bumps (M2 compatibility fencing in storage-diagnostics.ts only).
const approvedVersionPaths = new Set(['src/governance/storage-diagnostics.ts']);
const approvedVersions = new Map();
for (const change of inventory.approvedVersionChanges ?? []) {
  const pinned = inventory.sources.find(item => item.path === change.path)?.versions.find(item => item.name === change.name);
  const key = `${change.path}#${change.name}`;
  if (!approvedVersionPaths.has(change.path) || !pinned || change.baselineValue !== pinned.value
    || typeof change.value !== 'string' || !change.value || change.value === pinned.value
    || change.approvalBaseline !== remediationApproval || approvedVersions.has(key)) {
    problems.push(`Unapproved version exception ${key}`);
  } else approvedVersions.set(key, change.value);
}
for (const entry of inventory.sources) {
  if (!fs.existsSync(path.join(root, entry.path))) { problems.push(`Missing preserved source ${entry.path}`); continue; }
  const current = read(entry.path);
  const digest = hash(current);
  if (digest !== entry.sha256) changedSources.push(entry.path);
  if (entry.requireExactSource && digest !== (approvedSources.get(entry.path) ?? entry.sha256)) problems.push(`Legacy semantic source changed ${entry.path}`);
  const names = new Set(exported(current));
  for (const name of entry.exportedNames) if (!names.has(name)) problems.push(`Removed public name ${entry.path}#${name}`);
  for (const version of entry.versions) {
    const allowedValue = approvedVersions.get(`${entry.path}#${version.name}`) ?? version.value;
    if (!versionConstants(current).some(item => item.name === version.name && item.value === allowedValue)) problems.push(`Changed version constant ${entry.path}#${version.name}`);
  }
  const proofs = statements(current);
  for (const theorem of entry.theorems) if (!proofs.some(item => canonical(item) === canonical(theorem))) problems.push(`Changed theorem statement ${entry.path}#${theorem.id}`);
}
const manifest = parse(read('manifest.yml'));
const { scopes: _scopes, ...permissionDeclarations } = manifest.permissions;
if (canonical(permissionDeclarations) !== canonical(inventory.permissionDeclarations)) problems.push('Non-scope permissions, CSP or egress changed');
if (manifest.app.id !== inventory.appId || canonical(manifest.app.runtime) !== canonical(inventory.runtime)) problems.push('App identity or runtime changed');
for (const [kind, entries] of Object.entries(inventory.modules)) {
  for (const entry of entries) if (!(manifest.modules[kind] ?? []).some(item => canonical(item) === canonical(entry))) problems.push(`Changed module contract ${kind}/${entry.key}`);
}
for (const scope of inventory.baselineScopes) if (!manifest.permissions.scopes.includes(scope)) problems.push(`Removed scope ${scope}`);
for (const scope of manifest.permissions.scopes) if (![...inventory.baselineScopes, ...inventory.allowedScopeAdditions].includes(scope)) problems.push(`Unapproved scope ${scope}`);
for (const group of inventory.subsystems) for (const name of group.paths) if (!fs.existsSync(path.join(root, name))) problems.push(`Missing subsystem source ${name}`);
console.log(JSON.stringify({ schema: inventory.schema, baseline, approvedDependencyChanges: [...approvedChanges.keys()], approvedSourceChanges: [...approvedSources.keys()], approvedVersionChanges: [...approvedVersions.keys()], sourcesChecked: inventory.sources.length, sourceTheoremStatementsChecked: inventory.theoremCount, publishedTheoremRecordsChecked: inventory.publishedTheorems.length, subsystemCount: inventory.subsystems.length, changedSources, problems, status: problems.length ? 'FAIL' : 'PASS' }, null, 2));
process.exitCode = problems.length ? 1 : 0;
