import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { open, populate, searched, start } from '../capture/pages';
import { measureContrast } from './contrast';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const cli = join(root, 'z3/dist/king-z3.mjs');
const installed = existsSync(join(root, 'z3/node_modules/z3-solver/package.json')) && existsSync(cli);
const sample = (name: string) => readFileSync(join(root, 'verifier/samples', name), 'utf8');
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const panel = (page: Page) => page.getByRole('region', { name: 'Ask the Z3 solver about this draft' });

/** Runs the real Z3 command line on the input the page offered, the way a person would. */
function solve(input: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'king-z3-')); const inFile = join(folder, 'solver-input.json'); const outFile = join(folder, 'solver-evidence.json');
  try { writeFileSync(inFile, input); execFileSync('node', [cli, 'analyze', inFile, '--out', outFile], { env: { ...process.env, NODE_NO_WARNINGS: '1' }, timeout: 90_000 }); return readFileSync(outFile, 'utf8'); }
  finally { rmSync(folder, { recursive: true, force: true }); }
}
async function evaluated(page: Page) { await start(page); await searched(page); await press(page, 'Evaluate'); await expect(panel(page)).toBeVisible(); }
async function paste(page: Page, text: string) { await panel(page).getByLabel('Or paste its text').fill(text); await panel(page).getByRole('button', { name: 'Check pasted evidence' }).click(); }

test('shows the questions Z3 would be asked, states where it runs, and offers no way to run it here', async ({ page }) => {
  await evaluated(page);
  await expect(panel(page)).toContainText('Runs outside Forge'); await expect(panel(page)).toContainText('It does not run in this page.');
  await expect(panel(page)).toContainText('A solver answer never authorizes execution.'); await expect(panel(page)).toContainText('The mandatory rules are always part of every question.');
  await expect(panel(page)).toContainText(/\d+ questions? would be asked/);
  await panel(page).getByText(/Show the first \d+ questions as SMT-LIB text/).click();
  await expect(panel(page).getByLabel(/SMT-LIB text of policy.together/)).toContainText('(check-sat-assuming');
  await expect(panel(page).getByRole('button', { name: /^(run|solve|start|analy[sz]e)\b/i })).toHaveCount(0);
});

test('checks real Z3 evidence for the draft, explains each answer and rejects altered evidence', async ({ page, context }) => {
  test.skip(!installed, 'The z3/ package is not installed here.'); test.setTimeout(180_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']); await evaluated(page);
  await panel(page).getByRole('button', { name: 'Copy solver input' }).click();
  const input = await page.evaluate(() => navigator.clipboard.readText()); expect(JSON.parse(input).policies.length).toBeGreaterThan(0);
  const evidence = solve(input);
  await paste(page, evidence); const result = panel(page).getByTestId('solver-result');
  await expect(result).toContainText('The evidence holds up'); await expect(result).toContainText('Z3 5.'); await expect(result).toContainText('Passed · The questions asked are the questions rebuilt from the input');
  await expect(result).toContainText('Mandatory rules are part of every policy question'); await expect(result).toContainText('Plans');
  await expect(panel(page)).toContainText('A solver answer never authorizes execution.'); await expect(result).toContainText('How far each claim can be trusted');
  // Altered evidence is rejected with a reason, and a different input is not mistaken for this one.
  const altered = JSON.parse(evidence); altered.statuses = (altered.statuses[0] === 'S' ? 'U' : 'S') + altered.statuses.slice(1);
  await paste(page, JSON.stringify(altered)); await expect(panel(page).getByTestId('solver-result')).toContainText('does not hold up'); await expect(panel(page).getByTestId('solver-result')).toContainText('Failed');
  const foreign = JSON.parse(evidence); foreign.inputDigest = 'f'.repeat(64);
  await paste(page, JSON.stringify(foreign)); await expect(panel(page)).toContainText('was not made from the input on this page');
  await paste(page, '{ not json'); await expect(panel(page)).toContainText('The file is not JSON.');
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toMatch(/king-solver-evidence|statuses|inputDigest/);
});

test('shows hostile evidence text as text and refuses an oversized file before reading it', async ({ page }) => {
  await evaluated(page);
  await paste(page, JSON.stringify({ schema: 'king-solver-evidence-1', solver: { name: '<img src=x onerror="window.__owned=1">' } }));
  expect(await page.evaluate(() => (window as unknown as { __owned?: number }).__owned)).toBeUndefined();
  await panel(page).getByLabel('Evidence file').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(1_048_577, 32) });
  await expect(panel(page)).toContainText('The limit is 1,048,576.');
});

test('verifies a passport that carries solver evidence, and rejects an altered one with the digests recomputed', async ({ page }) => {
  test.setTimeout(120_000); await start(page); await populate(page); await open(page, 'Decision DNA & Trust Center');
  const passport = page.getByRole('region', { name: 'Evidence you can check anywhere' });
  const check = async (text: string) => { await passport.getByLabel('Or paste its text').fill(text); await passport.getByRole('button', { name: 'Verify pasted passport' }).click(); return passport.getByTestId('passport-result'); };
  let result = await check(sample('passport-solver.json'));
  await expect(result).toContainText('Accepted with limits'); await expect(result).toContainText('Constraint solver evidence'); await expect(result).toContainText('Solver answers are not Lean proofs.');
  await expect(result).toContainText('Execution authorization'); await expect(result).toContainText('Not established.');
  result = await check(sample('passport-solver-tampered.json'));
  await expect(result).toContainText('Rejected'); await expect(result).toContainText('SOLVER_WITNESSES');
  // A passport made before the solver existed is judged exactly as before.
  result = await check(sample('passport-valid.json')); await expect(result).toContainText('Accepted with limits'); await expect(result).not.toContainText('Constraint solver evidence');
});

test('the Evidence Inspector holds the solver section and fits every width without clipped text', async ({ page }) => {
  test.setTimeout(120_000); await start(page); await populate(page); await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const drawer = page.getByRole('dialog', { name: 'Evidence Inspector' });
  await expect(drawer.getByRole('heading', { name: 'Constraint solver (Z3)' })).toBeVisible();
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => { const pane = document.querySelector('[role=dialog]')!; return Math.max(document.documentElement.scrollWidth - innerWidth, pane.scrollWidth - pane.clientWidth); }), String(width)).toBeLessThanOrEqual(0);
  }
  expect((await measureContrast(page)).findings).toEqual([]);
});
