/** Negative preservation tests run on disposable local source copies, never the working tree. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '../..');
const inventory = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'feature-inventory.json'), 'utf8'));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'king-preservation-negative-'));
let cases = 0;
try {
  const files = [...new Set([...inventory.sources.map(item => item.path), ...inventory.dependencyDigests.map(item => item.path), ...inventory.subsystems.flatMap(item => item.paths), 'package.json', 'manifest.yml', 'static/main-custom-ui/src/lib/formalAssurance.generated.json', 'docs/preservation/check.mjs', 'docs/preservation/feature-inventory.json'])];
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(temporary, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(temporary, file));
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(temporary, 'node_modules'), 'dir');
  const run = () => spawnSync(process.execPath, ['docs/preservation/check.mjs'], { cwd: temporary, encoding: 'utf8' });
  assert.equal(run().status, 0, 'Unmodified isolated copy passes'); cases++;
  const reject = (file, change, expected) => {
    const target = path.join(temporary, file);
    const previous = fs.readFileSync(target, 'utf8');
    fs.writeFileSync(target, change(previous));
    const outcome = run();
    assert.equal(outcome.status, 1, outcome.stderr || outcome.stdout);
    assert.ok(JSON.parse(outcome.stdout).problems.some(problem => problem.includes(expected)), outcome.stdout);
    fs.writeFileSync(target, previous);
    cases++;
  };
  reject('src/quant/engine.ts', text => `${text}\n// altered legacy source\n`, 'Legacy semantic source changed');
  reject('src/pqc/spec.ts', text => text.replace("'ML-DSA-65';", "'ML-DSA-44';"), 'Legacy semantic source changed');
  reject('manifest.yml', text => text.replace('actionVerb: GET', 'actionVerb: POST'), 'Changed module contract');
  reject('manifest.yml', text => text.replace('    - storage:app', '    - storage:app\n    - read:graph:repository:external'), 'Unapproved scope');
  reject('manifest.yml', text => text.replace('memoryMB: 256', 'memoryMB: 512'), 'App identity or runtime changed');
  reject('formal-assurance/Assurance/Policy.lean', text => text.replace('theorem eligibilitySoundness', 'theorem weakerEligibility'), 'Changed theorem statement');
  reject('static/main-custom-ui/src/lib/formalAssurance.generated.json', text => { const data = JSON.parse(text); data.theorems[0].statement = 'forged'; return JSON.stringify(data); }, 'Changed published theorem');
  reject('static/main-custom-ui/src/lib/workspaces.ts', text => text.replace('export const workspaces', 'const workspaces'), 'Removed public name');
  reject('package.json', text => `${text}\n`, 'Dependency or toolchain changed');
  // The approved @forge/events exception is exact: any other edit to the root package files still fails.
  reject('package-lock.json', text => text.replace('"version": "3.0.12"', '"version": "3.0.13"'), 'Dependency or toolchain changed');
  reject('package.json', text => text.replace('"@forge/events": "3.0.12"', '"@forge/events": "^3.0.12"'), 'Dependency or toolchain changed');
  // An exception cannot be forged for another file, or point at a different baseline.
  reject('docs/preservation/feature-inventory.json', text => { const data = JSON.parse(text); data.approvedDependencyChanges.push({ ...data.approvedDependencyChanges[0], path: 'pqc/package.json' }); return JSON.stringify(data); }, 'Unapproved dependency exception');
  reject('docs/preservation/feature-inventory.json', text => { const data = JSON.parse(text); data.approvedDependencyChanges[0].baselineSha256 = '0'.repeat(64); return JSON.stringify(data); }, 'Unapproved dependency exception');
  reject('docs/preservation/feature-inventory.json', text => { const data = JSON.parse(text); delete data.approvedDependencyChanges[1].approval; return JSON.stringify(data); }, 'Unapproved dependency exception');
  for (const change of inventory.approvedSourceChanges) {
    reject(change.path, text => `${text}\n// Unreviewed edit after the Phase 1 approval.\n`, 'Legacy semantic source changed');
  }
  reject('docs/preservation/feature-inventory.json', text => {
    const data = JSON.parse(text);
    data.approvedSourceChanges.push({ ...data.approvedSourceChanges[0], path: 'src/quant/engine.ts' });
    return JSON.stringify(data);
  }, 'Unapproved source exception');
  reject('docs/preservation/feature-inventory.json', text => {
    const data = JSON.parse(text);
    data.approvedSourceChanges[0].approvalBaseline = '0'.repeat(40);
    return JSON.stringify(data);
  }, 'Unapproved source exception');
  reject('docs/preservation/feature-inventory.json', text => {
    const data = JSON.parse(text);
    data.approvedSourceChanges.pop();
    return JSON.stringify(data);
  }, 'Legacy semantic source changed');
  reject('docs/preservation/feature-inventory.json', text => {
    const data = JSON.parse(text);
    data.approvedVersionChanges[0].approvalBaseline = '0'.repeat(40);
    return JSON.stringify(data);
  }, 'Unapproved version exception');
  reject('docs/preservation/feature-inventory.json', text => {
    const data = JSON.parse(text);
    data.approvedVersionChanges.push({ ...data.approvedVersionChanges[0], path: 'src/quant/engine.ts', name: 'ALGORITHM_VERSION' });
    return JSON.stringify(data);
  }, 'Unapproved version exception');
  const append = path.join(temporary, 'src/quant/additive-example.ts');
  fs.writeFileSync(append, 'export const newEvidence = true;\n');
  assert.equal(run().status, 0, 'New isolated modules are allowed'); cases++;
  console.log(JSON.stringify({ total: cases, passed: cases, failed: 0, skipped: 0, kind: 'isolated-preservation-negative-tests' }));
} finally {
  // Only this process-created temporary fixture is removed.
  fs.rmSync(temporary, { recursive: true });
}
