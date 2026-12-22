import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture, type FixtureOptions } from './workspace-fixture';

async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.locator('#workspace-sidebar').getByRole('button', { name }).click();
}
async function start(page: Page, options: FixtureOptions = {}, scenario = true) {
  const calls = await installWorkspaceFixture(page, options);
  await page.goto('/teamguard-dashboard.html');
  if (scenario) await open(page, 'Scenario Lab');
  return calls;
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();

test('the schedule panel never calls synthetic data live', async ({ page }) => {
  await start(page);
  await open(page, 'Decision Lab'); await tab(page, 'Schedule model');
  const tag = page.locator('.decision-heading .panel-tag');
  await expect(tag).toHaveText('Synthetic data');
  await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await expect(tag).toHaveText('Synthetic data · complete');
  await page.getByRole('button', { name: 'Return to Jira data' }).click();
  await expect(tag).toHaveText('Live analysis');
});

test('an audit check reports its verdict, not only that the server replied', async ({ page }) => {
  await start(page, { audit: { valid: false, complete: false, sequence: 9, verifiedThrough: 3, issue: 'Audit sequence, linkage, tenant or event digest is invalid.' } }, false);
  await open(page, 'Decision DNA & Trust Center');
  await page.getByRole('button', { name: 'Verify audit integrity' }).click();
  const notice = page.getByLabel('Notifications');
  await expect(notice).toContainText('Audit check: failed');
  await expect(notice).not.toContainText('server replied');
});

test('an overlap is recommended only while its reason is recorded', async ({ page }) => {
  await start(page);
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  const rescue = page.getByRole('region', { name: 'Recommended for review' });
  await expect(rescue.locator('.stage-lead')).toHaveText('Start SYNTH_LAB-15 without waiting for SYNTH_LAB-10');
  await expect(rescue).toContainText('Complete search.');
  await page.getByText(/Why the work can overlap/).click();
  await page.getByLabel(/SYNTH_LAB-15 can start before SYNTH_LAB-10/).fill('');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(rescue).toContainText('Not recommended: “Start SYNTH_LAB-15 without waiting for SYNTH_LAB-10”');
  await expect(rescue.locator('.stage-lead')).not.toContainText('without waiting');
});

test('checking a pasted receipt does not change what the brief says about the current one', async ({ page }) => {
  await start(page);
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await page.getByRole('button', { name: 'Verify receipt' }).click();
  await expect(page.getByText('Receipt verified')).toBeVisible();
  await open(page, 'Decision DNA & Trust Center');
  await page.getByLabel('External receipt JSON').fill('{"schemaVersion":"1.0.0"}');
  await page.getByRole('button', { name: 'Verify external receipt' }).click();
  await expect(page.getByText('Invalid receipt')).toBeVisible();
  await open(page, 'Executive Command Center'); await tab(page, 'Decision brief');
  await expect(page.getByText('The forecast receipt was verified by recalculating it.')).toBeVisible();
});

test('history shows every method with its source, and labels synthetic accuracy', async ({ page }) => {
  await start(page);
  await open(page, 'Decision Lab'); await tab(page, 'History & accuracy');
  await page.getByRole('button', { name: 'Read history' }).click();
  const table = page.getByRole('group', { name: 'Forecasts of the open work' });
  for (const name of ['Your estimates (O/M/P)', 'Cycle time', 'Throughput', 'Hybrid']) await expect(table.getByRole('rowheader', { name })).toBeVisible();
  await expect(table).toContainText('Run the Schedule model');
  await expect(page.getByText('these scores are a demonstration only')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Accuracy on past releases' })).toContainText('Same 21 releases for every method');
  // Changing the context removes the result.
  await page.getByRole('button', { name: 'Return to Jira data' }).click();
  await expect(table).toHaveCount(0);
});

test('a project without history gets reasons and no figures', async ({ page }) => {
  await start(page, {}, false);
  await open(page, 'Decision Lab'); await tab(page, 'History & accuracy');
  await page.getByRole('button', { name: 'Read history' }).click();
  await expect(page.getByText('Withheld.')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Past accuracy cannot be measured yet' })).toBeVisible();
  await expect(page.getByText('No accuracy figure is shown.')).toBeVisible();
});

test('the executive verdict follows the policy and explains the alternatives', async ({ page }) => {
  await start(page);
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
  await open(page, 'Executive Command Center'); await tab(page, 'Decision brief');
  const verdict = page.getByRole('region', { name: 'AT RISK' });
  await expect(verdict).toContainText('still needs approval');
  await expect(verdict).toContainText('Start SYNTH_LAB-15 without waiting for SYNTH_LAB-10');
  await verdict.getByText(/tested plans were not chosen/).click();
  await expect(verdict).toContainText(/Nobody has recorded why|below the required/);
  // A policy that needs a checked receipt withholds the verdict until it is checked.
  await verdict.getByText('Change the policy').click();
  await page.getByLabel('Require a verified receipt').check();
  await expect(page.getByRole('heading', { name: 'INSUFFICIENT EVIDENCE' })).toBeVisible();
});

test('the decision pack is previewed, needs consent and posts nothing', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const calls = await start(page);
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
  await open(page, 'Decision DNA & Trust Center');
  const pack = page.getByRole('region', { name: 'Decision pack' }); const before = calls.length;
  await expect(pack.getByLabel('Preview')).toHaveValue(/SYNTHETIC DATA, NOT FROM JIRA[\s\S]*Verdict: AT RISK[\s\S]*not checked in this session/);
  await expect(pack.getByRole('button', { name: 'Copy Jira comment' })).toBeDisabled();
  await pack.getByLabel(/readers may see/).check();
  await pack.getByRole('button', { name: 'Copy Jira comment' }).click();
  await expect(page.getByLabel('Notifications')).toContainText('Jira comment copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Verdict: AT RISK');
  const saved = page.waitForEvent('download'); await pack.getByRole('button', { name: 'Download Markdown' }).click();
  expect((await saved).suggestedFilename()).toBe('teamguard-decision.md');
  await pack.getByLabel(/Leave out project/).check();
  await expect(pack.getByRole('button', { name: 'Copy Jira comment' })).toBeDisabled();
  await expect(pack.getByLabel('Preview')).not.toHaveValue(/SYNTH_LAB/);
  expect(calls.length).toBe(before);
});

test('the tamper test uses the real verifier and leaves the receipt and its status alone', async ({ page }) => {
  const calls = await start(page);
  await open(page, 'Decision Lab'); await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Create math receipt' }).click();
  const lab = page.getByRole('region', { name: 'Can a receipt be changed unnoticed?' }); const json = page.getByLabel('Current receipt JSON');
  await expect(json).toBeVisible(); const before = await json.inputValue(); const count = calls.length;
  for (const change of ['estimate', 'result', 'link', 'digest']) {
    await lab.getByLabel('Change to make').selectOption(change); await lab.getByRole('button', { name: 'Run tamper test' }).click();
    await expect(lab.getByRole('listitem').filter({ hasText: '3. Restored' })).toContainText('Accepted');
    await expect(lab.getByRole('listitem').filter({ hasText: '2. Changed' })).toContainText('Rejected');
    await expect(lab.getByRole('status')).toContainText('Your receipt was not modified.');
  }
  expect(calls.length - count).toBe(12);
  expect(await json.inputValue()).toBe(before); await expect(page.getByText('Receipt verified')).toHaveCount(0);
});

test('a new user reaches a labeled verdict with one click, and the time shown is measured', async ({ page }) => {
  const calls = await start(page, {}, false); const clicked = Date.now();
  await page.getByRole('button', { name: 'Open Enterprise Crisis Lab' }).click();
  await expect(page.getByRole('heading', { name: 'AT RISK' })).toBeVisible();
  const shown = Number((await page.getByText(/This verdict took/).textContent())!.match(/[\d.]+/)![0]);
  expect(shown).toBeGreaterThan(0); expect(shown).toBeLessThanOrEqual((Date.now() - clicked) / 1000 + 0.1);
  await expect(page.getByText('No figure on this page comes from Jira.')).toBeVisible();
  expect(calls.filter((key) => key === 'runScenarioAnalysis')).toHaveLength(1); expect(calls).not.toContain('runDecisionAnalysis');
});

test('the guide walks through all four workspaces and checks the setup without requests', async ({ page }) => {
  const calls = await start(page, {}, false);
  await page.getByRole('button', { name: 'Take the tour' }).click(); const guide = page.getByRole('dialog', { name: 'Guide' });
  for (const title of ['Executive Command Center', 'Decision Lab', 'Governance & Execution', 'Decision DNA & Trust Center']) { await guide.getByRole('button', { name: 'Next' }).click(); await expect(guide.getByRole('heading', { name: title })).toBeVisible(); }
  await expect(page).toHaveTitle(/Trust Center/); const before = calls.length;
  await guide.getByRole('button', { name: 'Next' }).click();
  const check = page.getByRole('dialog', { name: 'Check my setup' });
  await expect(check.getByRole('listitem').filter({ hasText: 'Rovo agent' })).toContainText('Not known');
  await expect(check.getByRole('listitem').filter({ hasText: 'Jira access' })).toContainText('Ready');
  expect(calls.length).toBe(before);
  await check.getByRole('button', { name: 'Done' }).click();
  await open(page, 'Executive Command Center'); await page.getByRole('button', { name: 'Dismiss', exact: true }).click(); await page.reload();
  await expect(page.locator('.metrics-grid').first()).toBeVisible(); await expect(page.getByRole('button', { name: 'Take the tour' })).toHaveCount(0);
});

test('replay verifies an earlier receipt, names what changed and reports no invented outcome', async ({ page }) => {
  await start(page);
  await open(page, 'Decision Lab'); await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Create math receipt' }).click();
  const earlier = await page.getByLabel('Current receipt JSON').inputValue();
  const replay = page.getByRole('region', { name: 'Does an earlier decision still hold?' });
  await replay.getByLabel('Earlier receipt JSON').fill(earlier); await replay.getByRole('button', { name: 'Compare with today' }).click();
  await expect(replay.getByRole('heading', { name: 'Current: the evidence is the same' })).toBeVisible();
  await replay.getByRole('button', { name: 'Look up what happened' }).click(); await expect(replay.getByRole('heading', { name: 'Not finished yet' })).toBeVisible();
  // A changed deadline makes the earlier decision stale. An altered receipt is refused.
  await open(page, 'Decision Lab'); await page.locator('input[type="date"]').first().fill('2026-04-20'); await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Create math receipt' }).click();
  await replay.getByLabel('Earlier receipt JSON').fill(earlier); await replay.getByRole('button', { name: 'Compare with today' }).click();
  await expect(replay.getByRole('heading', { name: 'Stale: the evidence has changed' })).toBeVisible(); await expect(replay).toContainText('2026-04-10 to 2026-04-20.');
  await replay.getByLabel('Earlier receipt JSON').fill(earlier.replace('"seed": 314159', '"seed": 314158')); await replay.getByRole('button', { name: 'Compare with today' }).click();
  await expect(replay.getByRole('alert')).toContainText('was not accepted');
});

test('opening a saved receipt checks it again at once, and withholds a receipt that fails', async ({ page }) => {
  await start(page);
  await open(page, 'Decision Lab'); await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Create math receipt' }).click();
  const saved = await page.getByLabel('Current receipt JSON').inputValue();
  const replay = page.getByRole('region', { name: 'Does an earlier decision still hold?' });
  const file = (text: string) => ({ name: 'saved-receipt.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  // No button is pressed: opening the file runs the check with the receipt's own projects, seed and deadline.
  await replay.getByLabel('Open a saved receipt file').setInputFiles(file(saved));
  const verdict = replay.getByRole('status', { name: 'Revalidation on open' });
  await expect(verdict.getByRole('heading', { name: 'Checked on open: still current' })).toBeVisible();
  await expect(verdict).toContainText('still match the evidence');
  // A changed page deadline does not matter: the saved receipt is checked with its own settings.
  await open(page, 'Decision Lab'); await page.locator('input[type="date"]').first().fill('2026-04-20'); await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await open(page, 'Decision DNA & Trust Center');
  await replay.getByLabel('Open a saved receipt file').setInputFiles(file(saved));
  await expect(verdict.getByRole('heading', { name: 'Checked on open: still current' })).toBeVisible();
  // An altered receipt is not supported, and nothing built on it may be used.
  await replay.getByLabel('Open a saved receipt file').setInputFiles(file(saved.replace('"seed": 314159', '"seed": 314158')));
  await expect(verdict.getByRole('heading', { name: 'Checked on open: not supported' })).toBeVisible();
  await expect(verdict).toContainText('Do not use the saved forecast, or any recommendation or plan built on it');
  await expect(replay.getByRole('heading', { name: /^Current: the evidence is the same$/ })).toHaveCount(0);
});

test('cross-project blockers show what is unknown instead of hiding it', async ({ page }) => {
  await start(page); await open(page, 'Decision Lab'); await tab(page, 'Cross-project');
  await page.getByRole('button', { name: 'Check other projects' }).click();
  const row = (key: string) => page.getByRole('row').filter({ hasText: key });
  await expect(row('SYNTH_VENDOR-31')).toContainText('Not visible to you'); await expect(row('SYNTH_VENDOR-31')).toContainText('Unknown');
  await expect(row('SYNTH_NET-4')).toContainText('5.0 days');
  await expect(page.getByText(/wait for each other, across/)).toBeVisible();
});

test('a search can be left, and its late answer is ignored', async ({ page }) => {
  let release = () => {}; let hold = false;
  await start(page, { beforeAnalysis: () => hold ? new Promise<void>((resolve) => { release = resolve; }) : undefined });
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue'); hold = true;
  await page.getByRole('button', { name: 'Find recovery options' }).click(); await page.getByRole('button', { name: 'Stop waiting' }).click();
  await expect(page.getByRole('button', { name: 'Find recovery options' })).toBeEnabled();
  release(); await page.waitForTimeout(1500);
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toHaveCount(0);
});

test('background analysis is off unless the server says otherwise, and asks Jira for nothing', async ({ page }) => {
  const calls = await start(page, {}, false);
  await open(page, 'Decision DNA & Trust Center');
  const panel = page.getByTestId('enterprise-jobs'); await panel.scrollIntoViewIfNeeded();
  // The shipped resolver answers; outside Forge's Development environment it reports jobs off.
  await expect(panel.getByTestId('jobs-off')).toContainText('Background analysis is off on this site');
  await expect(panel.getByRole('button', { name: 'Start background analysis' })).toHaveCount(0);
  expect(calls.filter((key) => /AnalysisJob/.test(key) && key !== 'getAnalysisJobActivation')).toEqual([]);
});
