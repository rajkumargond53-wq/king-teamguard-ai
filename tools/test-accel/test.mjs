import assert from 'node:assert/strict';
import test from 'node:test';
import { auditE2E, planFeature, planSmart, validateEvidence } from './select.mjs';

test('docs-only changes select docs-only tier without heavy tests', () => {
  const plan = planSmart(['AGENTS.md', 'docs/AGENT_HANDOVER.md', 'docs/PROGRESS_REGISTER.md']);
  assert.equal(plan.tier, 'docs-only');
  assert.equal(plan.runFull, false);
  assert.equal(plan.docsCheck, true);
  assert.deepEqual(plan.vitest, []);
  assert.deepEqual(plan.e2e, []);
});

test('clean tree selects clean tier', () => {
  const plan = planSmart([]);
  assert.equal(plan.tier, 'clean');
  assert.equal(plan.runFull, false);
});

test('targeted immune coordinator change selects only dependent tests and immune E2E', () => {
  const plan = planSmart(['static/main-custom-ui/src/immune/coordinator.ts']);
  assert.equal(plan.tier, 'targeted');
  assert.equal(plan.runFull, false);
  assert.ok(plan.vitest.some((t) => t.includes('coordinator.test.ts')));
  assert.ok(plan.vitest.some((t) => t.includes('DecisionImmune.test.tsx')));
  assert.ok(plan.vitest.some((t) => t.includes('audit-fixes.test.tsx')));
  assert.deepEqual(plan.e2e, ['e2e/decision-immune.spec.ts']);
});

test('shared EvidenceSignals change propagates reverse dependencies to all affected suites', () => {
  const plan = planSmart(['static/main-custom-ui/src/immune/EvidenceSignals.tsx']);
  assert.equal(plan.tier, 'targeted');
  assert.ok(plan.vitest.some((t) => t.includes('ReleaseEvidence.test.tsx')));
  assert.ok(plan.vitest.some((t) => t.includes('IncidentRecurrence.test.tsx')));
  assert.ok(plan.vitest.some((t) => t.includes('DecisionPassport.test.tsx')));
  assert.ok(plan.vitest.some((t) => t.includes('DecisionImmune.test.tsx')));
  assert.ok(plan.e2e.includes('e2e/decision-immune.spec.ts'));
});

test('high-impact config, manifest, locked engine, and shared shell changes escalate to full', () => {
  for (const file of [
    'manifest.yml',
    'static/main-custom-ui/package.json',
    'static/main-custom-ui/vite.config.ts',
    'static/main-custom-ui/playwright.config.ts',
    'src/quant/engine.ts',
    'src/governance/contracts.ts',
    'static/main-custom-ui/src/jira-admin-page/App.tsx',
    'docs/preservation/check.mjs',
  ]) {
    const plan = planSmart([file]);
    assert.equal(plan.tier, 'full', `${file} should escalate to full`);
    assert.equal(plan.runFull, true, `${file} should set runFull=true`);
  }
});

test('unmapped source file or shared E2E fixture escalates conservatively to full', () => {
  assert.equal(planSmart(['src/unmapped-new-module.js']).tier, 'full');
  assert.equal(planSmart(['static/main-custom-ui/e2e/workspace-fixture.ts']).tier, 'full');
});

test('feature planner resolves named features and rejects unknown ones', () => {
  const immune = planFeature('immune');
  assert.equal(immune.tier, 'feature');
  assert.ok(immune.vitest.includes('src/immune'));
  assert.ok(immune.e2e.includes('e2e/decision-immune.spec.ts'));
  assert.throws(() => planFeature('nonexistent-feature'), /Unknown feature/);
});

test('commit-bound evidence invalidates on HEAD, dirty tree, mode, target, or status change', () => {
  const base = {
    head: 'abc1234',
    dirtyDigest: 'hash-a',
    mode: 'smart',
    targets: { vitest: ['src/immune/coordinator.test.ts'], e2e: ['e2e/decision-immune.spec.ts'] },
    status: 'PASS',
    recordedAt: '2026-12-20T07:00:00.000Z',
  };
  assert.equal(validateEvidence(base, base).valid, true);
  assert.equal(validateEvidence(base, { ...base, head: 'def5678' }).valid, false);
  assert.equal(validateEvidence(base, { ...base, dirtyDigest: 'hash-b' }).valid, false);
  assert.equal(validateEvidence(base, { ...base, mode: 'feature' }).valid, false);
  assert.equal(validateEvidence(base, { ...base, targets: { vitest: [], e2e: [] } }).valid, false);
  assert.equal(validateEvidence({ ...base, status: 'FAIL' }, base).valid, false);
  assert.equal(validateEvidence(null, base).valid, false);
});

test('E2E audit detects explicit waitForTimeout calls without modifying specs', () => {
  const report = auditE2E();
  assert.ok(report.waitCount >= 1);
  assert.ok(report.totalWaitMs >= 1000);
  assert.ok(report.waits.some((w) => w.file === 'e2e/workspaces.spec.ts'));
});
