import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture, type FixtureOptions } from './workspace-fixture';

// Regressions for defects that hosted acceptance of 3.17.0 confirmed.
async function open(page: Page, name: string) { await page.locator('#workspace-sidebar').getByRole('button', { name }).click(); }
async function start(page: Page, options: FixtureOptions = {}) {
  const calls = await installWorkspaceFixture(page, options); await page.goto('/teamguard-dashboard.html'); return calls;
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();

test('the measured time disappears when a later search replaces its verdict', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Open Enterprise Crisis Lab' }).click();
  await expect(page.getByText(/This verdict took/)).toBeVisible();
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByLabel('Required chance of meeting it (%)').fill('60');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByText(/Complete search|Partial search/)).toBeVisible();
  await open(page, 'Executive Command Center');
  await expect(page.getByRole('heading', { name: 'AT RISK' })).toBeVisible();
  await expect(page.getByText(/This verdict took/)).toHaveCount(0);
});

test('the overlap section stays open while other fields are edited, and the user can close it', async ({ page }) => {
  await start(page); await open(page, 'Scenario Lab');
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByText(/Why the work can overlap/).click();
  const reason = page.getByLabel(/SYNTH_LAB-15 can start before SYNTH_LAB-10/); await reason.fill('');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByText(/would reach/)).toBeVisible();
  await expect(reason).toBeVisible();
  await page.getByLabel('Required chance of meeting it (%)').fill('70');
  await expect(reason).toBeVisible(); await reason.fill('Both teams agreed on the interface.');
  await expect(reason).toBeVisible(); await expect(reason).toBeFocused();
  await page.getByText(/Why the work can overlap/).click(); await expect(reason).toBeHidden();
});

test('a 99.9 percent requirement is sent without a rounding error', async ({ page }) => {
  const sent: unknown[] = [];
  await start(page, { beforeAnalysis: (payload) => { if (payload?.recovery) sent.push(payload.recovery.targetProbability); } }); await open(page, 'Scenario Lab');
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByLabel('Required chance of meeting it (%)').fill('99.9');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByText(/Complete search|Partial search/)).toBeVisible();
  expect(sent).toEqual([0.999]);
});

test('a partial cross-project read never claims that nothing was found', async ({ page }) => {
  await start(page, { crossProject: { evidenceSource: 'jira', capturedAt: '2026-12-15T09:00:00.000Z', warnings: ['Two projects could not be read.'],
    result: { algorithmVersion: 't', state: 'partial', blockers: [], finishedBlockers: 0, cycles: [], waiting: [], counts: { issues: 2, links: 1 }, digest: 'd' } } });
  await open(page, 'Decision Lab'); await tab(page, 'Cross-project');
  await page.getByRole('button', { name: 'Check other projects' }).click();
  await expect(page.getByText('This check is incomplete.')).toBeVisible();
  await expect(page.getByText(/in the part that was read/)).toHaveCount(3);
  await expect(page.getByText('None found.', { exact: true })).toHaveCount(0);
  const button = (await page.getByRole('button', { name: 'Check again' }).boundingBox())!; const warning = (await page.locator('.cross-project .decision-warning').boundingBox())!;
  expect(warning.y - (button.y + button.height)).toBeGreaterThanOrEqual(10);
});

test('activity entries keep the title and the scope apart', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await start(page); await open(page, 'Scenario Lab');
  await expect(page.locator('.scenario-banner')).toBeVisible();
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.locator('.kpi-grid')).toContainText('40.1%');
  await tab(page, 'Decision brief'); await page.getByRole('button', { name: /Copy/ }).first().click();
  await open(page, 'Activity history');
  const entries = page.locator('.activity-list li > div'); await expect(entries.first()).toBeVisible();
  // What a screen reader or a copied selection receives between title and scope.
  const joined = await entries.evaluateAll((items) => items.filter((item) => !item.querySelector('p') && item.querySelector('small')).map((item) => item.textContent!.slice(item.querySelector('strong')!.textContent!.length, -item.querySelector('small')!.textContent!.length)));
  expect(joined.length).toBeGreaterThan(0); for (const gap of joined) expect(gap).toBe(' ');
});

test('without a deadline, every page names the same plan and no page claims a chance', async ({ page }) => {
  await start(page); await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  const lead = page.locator('.stage-lead'); await expect(lead).toBeVisible(); const plan = (await lead.textContent())!;
  await open(page, 'Executive Command Center'); await expect(page.getByRole('heading', { name: plan })).toBeVisible();
  await tab(page, 'Decision brief');
  const verdict = page.getByRole('region', { name: 'INSUFFICIENT EVIDENCE' });
  await expect(verdict).toContainText(plan); await expect(verdict).toContainText('compared by finish time');
  await expect(verdict).not.toContainText('used a different required chance'); await verdict.getByText(/tested plans were not chosen/).click();
  await expect(verdict).toContainText('earliest P80 finish'); await expect(verdict).not.toContainText('highest chance');
  await expect(page.locator('.decision-brief')).toContainText(plan);
});
