import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const pane = page.locator('.workspace-scroll');
  expect(await pane.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
}

test('settings apply at once, survive reload, reject damaged values and restore only after confirmation', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('radio', { name: 'Obsidian Dark' }).check();
  await dialog.getByRole('radio', { name: 'Compact' }).first().check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');

  await page.getByRole('button', { name: 'Settings' }).click();
  await dialog.getByRole('button', { name: 'Restore defaults' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await dialog.getByRole('button', { name: 'Restore defaults' }).click();
  await confirm.getByRole('button', { name: 'Restore defaults' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.evaluate(() => { localStorage.setItem('teamguard-preferences', '{"density":"<img>","startup":7}'); localStorage.setItem('teamguard-theme', 'neon'); });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
});

test('notifications and activity history report only finished work', async ({ page }) => {
  let release = () => {};
  await installWorkspaceFixture(page, { beforeAnalysis: () => new Promise<void>((resolve) => { release = resolve; }) });
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByRole('button', { name: 'Analyzing Jira…' })).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect.poll(() => { release(); return page.locator('.toast').count(); }).toBe(1);
  await expect(page.locator('.toast')).toContainText('Analysis complete');
  await page.getByRole('button', { name: 'Activity history' }).click();
  await expect(page.getByRole('dialog', { name: 'Activity history' })).toContainText('6 issues, 6 blocking links');
});

test('typed assumptions are not discarded by a project switch without confirmation', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.locator('.toast')).toContainText('Analysis complete');
  await page.getByRole('navigation', { name: 'Dashboard navigation' }).getByRole('button', { name: 'Decision Lab' }).click();
  await page.getByText(/Adjust O\/M\/P assumptions/).click();
  await page.getByRole('button', { name: 'Override ATLAS-2 duration' }).click();
  await page.getByRole('button', { name: /project selected/ }).click();
  await page.getByRole('checkbox', { name: /Beta/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('checkbox', { name: /Beta/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Reset ATLAS-2 to Jira estimate' })).toBeAttached();
  await page.getByRole('checkbox', { name: /Beta/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard and change' }).click();
  await expect(page.getByRole('checkbox', { name: /Beta/ })).toBeChecked();
});

test('the automatic sidebar becomes compact when width is limited and the choice overrides it', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.setViewportSize({ width: 1054, height: 705 });
  await page.goto('/teamguard-dashboard.html');
  await expect(page.locator('.app-shell')).toHaveClass(/is-collapsed/);
  await fits(page);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await page.reload();
  await expect(page.locator('.app-shell')).not.toHaveClass(/is-collapsed/);
});

async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.locator('#workspace-sidebar').getByRole('button', { name }).click();
}
const widths = [{ width: 1920, height: 1080 }, { width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 820, height: 1100 }, { width: 654, height: 569 }, { width: 390, height: 844 }, { width: 320, height: 640 }];

test('the synthetic scenario runs detect, predict, rescue, govern and prove on the shipped resolver', async ({ page }) => {
  const calls = await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Scenario Lab');
  await expect(page.getByRole('note', { name: 'Synthetic scenario' })).toContainText('No figure on this page comes from Jira');
  await expect(page.locator('.source-pill')).toHaveText('SYNTHETIC SCENARIO');
  const before = calls.length;

  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Release Rescue' }).click();
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'The current plan is below your target' })).toContainText('40.1%');
  await expect(page.getByRole('region', { name: 'Which tasks drive the finish date' })).toContainText('SYNTH_LAB-28');
  const rescue = page.getByRole('region', { name: 'Recommended for review' });
  await expect(rescue).toContainText('Start SYNTH_LAB-15 without waiting for SYNTH_LAB-10');
  await expect(rescue).toContainText('+37.0 points');
  await expect(rescue).toContainText('Not assessed');
  await expect(page.getByRole('region', { name: 'One person must approve it.' })).toBeVisible();
  await page.getByRole('button', { name: 'Verify receipt' }).click();
  await expect(page.getByText('Receipt verified', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Open Governance & Execution' }).click();
  await expect(page.getByText('Synthetic plans cannot be approved.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Execute|Authorize|Approve|roll back/ })).toHaveCount(0);

  await open(page, 'Executive Command Center');
  await expect(page.getByRole('region', { name: 'Release forecast indicators' })).toContainText('40.1%');
  await page.getByRole('tab', { name: 'Decision brief' }).click();
  for (const question of ['What happened?', 'Why does it matter?', 'What should management do?', 'What evidence supports the decision?']) await expect(page.getByRole('heading', { name: question })).toBeVisible();
  await expect(page.getByRole('article')).toContainText('from 40.1% to 77.1% (+37.0 points)');
  await expect(page.getByRole('article')).toContainText('The forecast receipt was verified by recalculating it.');
  // Nothing synthetic reaches a Jira or governance write method.
  expect(new Set(calls.slice(before))).toEqual(new Set(['runScenarioAnalysis']));

  await page.getByRole('button', { name: 'Return to Jira data' }).click();
  await expect(page.locator('.source-pill')).toHaveText('LIVE JIRA DATA');
  await expect(page.getByRole('heading', { name: 'No decision to brief yet' })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('SYNTH_LAB');
  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Schedule model' }).click();
  await expect(page.getByLabel('Analysis deadline UTC')).toHaveValue('');
});

test('rescue reports an unreachable target honestly and drops results when an option changes', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Scenario Lab'); await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Release Rescue' }).click();
  await page.getByLabel('Required chance of meeting it (%)').fill('95');
  // A combination does reach 95%. Without one, the target is out of reach.
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toContainText('No single change meets your limits.');
  await page.getByLabel(/Test changes together/).uncheck();
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'No tested change meets your limits' })).toContainText('is not a recommendation');
  await expect(page.getByText('Recommended', { exact: true })).toHaveCount(0);
  await page.getByLabel('Finish one task sooner (days)').fill('3');
  await expect(page.getByRole('region', { name: 'No tested change meets your limits' })).toHaveCount(0);
  await page.getByLabel('Finish one task sooner (days)').fill('0');
  await page.getByLabel(/Consider overlapping/).uncheck();
  await page.getByText(/Issues that may be deferred/).click();
  while (await page.locator('.check-grid input:checked').count()) await page.locator('.check-grid input:checked').first().uncheck();
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('alert')).toContainText('Choose at least one kind of change');
});

test('what-if groups rapid edits, sends one request at a time and never shows a reply for older inputs', async ({ page }) => {
  const held: Array<() => void> = []; let hold = false; const sent: any[] = [];
  await installWorkspaceFixture(page, { beforeAnalysis: (payload) => { if (!hold) return; sent.push(payload.phase4a.request.interventions); return new Promise<void>((resolve) => held.push(resolve)); } });
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.locator('.toast')).toContainText('Analysis complete');
  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'What-if' }).click();
  hold = true;
  await page.getByRole('button', { name: 'Shorten a task' }).click();
  const slider = page.getByRole('slider');
  for (const value of ['1.5', '2', '2.5']) await slider.fill(value);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual([expect.objectContaining({ kind: 'reduce-duration', issueKey: 'ATLAS-2', days: 2.5 })]);
  // Edit twice while the first request is running. Nothing new may be sent yet.
  await slider.fill('3'); await page.waitForTimeout(800); await slider.fill('4'); await page.waitForTimeout(800);
  expect(sent).toHaveLength(1);
  held.shift()!();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1][0].days).toBe(4);
  await expect(page.locator('.lever-headline')).toHaveCount(0);
  held.shift()!();
  // ATLAS path 1-2-5-6 is 12 days. Taking 4 days off task 2 leaves 8.
  await expect(page.locator('.lever-headline')).toContainText('−4.0 days at P80');
  expect(sent).toHaveLength(2);
});

test('what-if covers links, deadline and scope, refuses an unsafe deferral and can run on request', async ({ page }) => {
  const calls = await installWorkspaceFixture(page);
  await page.addInitScript(() => localStorage.setItem('teamguard-preferences', '{"autoWhatIf":false}'));
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Scenario Lab');
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'What-if' }).click();
  for (const name of ['Remove a blocking link', 'Move the deadline', 'Defer an issue']) await page.getByRole('button', { name, exact: true }).click();
  await page.getByRole('listitem').filter({ hasText: 'Defer an issue' }).getByRole('combobox').selectOption('SYNTH_LAB-17');
  const before = calls.length;
  await page.waitForTimeout(900);
  expect(calls.length).toBe(before);
  await page.getByRole('button', { name: 'Run simulation' }).click();
  await expect(page.locator('.lever-headline')).toHaveCount(2);
  await expect(page.locator('.lever').filter({ hasText: 'Defer an issue' })).toContainText('Not evaluated');
  await expect(page.locator('.lever').filter({ hasText: 'Move the deadline' })).toContainText('The work does not finish sooner');
  await page.getByRole('button', { name: 'Remove all changes' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove all', exact: true }).click();
  await expect(page.locator('.lever')).toHaveCount(0);
});

test('a project switch during a recovery search discards the late reply', async ({ page }) => {
  let release = () => {};
  await installWorkspaceFixture(page, { beforeAnalysis: () => new Promise<void>((resolve) => { release = resolve; }) });
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Release Rescue' }).click();
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('button', { name: 'Calculating…' })).toBeVisible();
  await page.getByRole('button', { name: /project selected/ }).click();
  await page.getByRole('checkbox', { name: /Beta/ }).click();
  await page.getByRole('checkbox', { name: /Atlas/ }).click();
  await page.keyboard.press('Escape');
  release();
  await page.waitForTimeout(400);
  await expect(page.locator('.stage')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('live recovery without a deadline compares finish times and invents no probability', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Release Rescue' }).click();
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  const rescue = page.getByRole('region', { name: 'Recommended for review' });
  await expect(rescue).toContainText('days');
  await expect(rescue.locator('.probability-pair')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'No deadline to compare against' })).toBeVisible();
  // ATLAS-1 is done, so it is never proposed for change.
  for (const table of [/Every tested change/, /Combinations/]) await expect(rescue.getByRole('table', { name: table })).not.toContainText('ATLAS-1 ');
});

for (const viewport of widths) {
  test(`new views fit ${viewport.width}px in light and dark themes`, async ({ page }) => {
    await installWorkspaceFixture(page);
    await page.setViewportSize(viewport);
    await page.goto('/teamguard-dashboard.html');
    await open(page, 'Scenario Lab');
    await fits(page);
    await open(page, 'Decision Lab');
    await page.getByRole('tab', { name: 'Release Rescue' }).click();
    await page.getByRole('button', { name: 'Find recovery options' }).click();
    await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
    await fits(page);
    await page.getByRole('tab', { name: 'What-if' }).click();
    await page.getByRole('button', { name: 'Shorten a task' }).click();
    await expect(page.locator('.lever-headline')).toBeVisible();
    await fits(page);
    await page.getByRole('button', { name: /Switch to dark theme/ }).click();
    await open(page, 'Executive Command Center');
    await page.getByRole('tab', { name: 'Decision brief' }).click();
    await fits(page);
    await open(page, 'Settings');
    const box = (await page.getByRole('dialog', { name: 'Settings' }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(viewport.width); expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  });
}

/** ATLAS needs 12 days. Eight or nine days are left, so one 2 day change (10) is too late and two (8) are in time. */
const businessDate = (days: number) => { const date = new Date(); while (days) { date.setUTCDate(date.getUTCDate() + 1); if (date.getUTCDay() % 6) days -= 1; } return date.toISOString().slice(0, 10); };

async function findCombinedPlan(page: Page, approval = 'human') {
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.locator('.toast').first()).toContainText('Analysis complete');
  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Release Rescue' }).click();
  await page.getByLabel('Deadline (UTC)').fill(businessDate(8));
  await page.getByLabel('Finish one task sooner (days)').fill('2');
  await page.getByLabel(/Consider overlapping/).uncheck();
  await page.getByLabel(/^Approval/).selectOption(approval);
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
}

test('a combined plan is proposed, refused to its proposer and approved by another person', async ({ page }) => {
  let account = 'lee';
  const calls = await installWorkspaceFixture(page, { account: () => account, clock: 'now' });
  await findCombinedPlan(page);
  const rescue = page.getByRole('region', { name: 'Recommended for review' });
  await expect(rescue).toContainText('No single change meets your limits. These changes were simulated together');
  await expect(rescue.getByRole('table', { name: /Combinations/ }).locator('.row-recommended')).toHaveCount(1);
  await expect(rescue.getByRole('table', { name: /Every tested change/ }).locator('.row-recommended')).toHaveCount(0);

  await page.getByRole('button', { name: 'Propose for approval' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  expect(calls).not.toContain('proposeRecoveryPlan');
  await page.getByRole('button', { name: 'Propose for approval' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Propose plan' }).click();
  await expect(page.getByRole('region', { name: 'One person must approve it.' })).toContainText('Waiting for approval');
  await expect(page.getByRole('button', { name: 'Propose for approval' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Open Governance & Execution' }).click();
  const panel = page.getByRole('region', { name: 'Plan proposals and approvals' });
  await expect(panel.locator('.plan-item')).toHaveCount(1);
  await expect(panel.getByRole('button', { name: 'Approve modeled plan' })).toBeDisabled();
  await expect(panel).toContainText('The person who proposed a plan cannot approve it.');
  await panel.getByRole('button', { name: 'Check current evidence' }).click();
  await expect(panel).toContainText('Current Jira evidence gives the same plan and outcome.');

  account = 'sam';
  await panel.getByRole('button', { name: 'Reload list' }).click();
  await panel.getByRole('button', { name: 'Approve modeled plan' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('does not authorize or make any Jira change');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve modeled plan' }).click();
  await expect(panel.locator('.plan-status')).toHaveText('Modeled plan approved');
  await panel.getByText('History and evidence').click();
  await expect(panel.locator('.plan-history li')).toHaveCount(2);
  await expect(panel.locator('.plan-history')).toContainText('1 of 1 approvals.');
  for (const viewport of widths) { await page.setViewportSize(viewport); await fits(page); }
  // Nothing about a plan is kept in the browser.
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toMatch(/plan|receipt|digest/i);
  expect(calls.filter((call) => /execute|rollback|createGovernance|approveGovernance/i.test(call))).toEqual([]);
});

test('a late proposal reply is not shown in another project', async ({ page }) => {
  let release = () => {}; let hold = true;
  await installWorkspaceFixture(page, { clock: 'now', beforePlan: (key) => key === 'proposeRecoveryPlan' && hold ? new Promise<void>((resolve) => { release = resolve; }) : undefined });
  await findCombinedPlan(page);
  await page.getByRole('button', { name: 'Propose for approval' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Propose plan' }).click();
  await expect(page.getByRole('button', { name: 'Proposing…' })).toBeDisabled();
  await open(page, 'Scenario Lab');
  await expect(page.getByRole('note', { name: 'Synthetic scenario' })).toBeVisible();
  hold = false; release();
  await expect(page.locator('.toast').filter({ hasText: 'finished after you switched context' })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Waiting for approval');
  await open(page, 'Governance');
  await expect(page.getByRole('region', { name: 'Plan proposals and approvals' })).toHaveCount(0);
});

test('the plan list reports failure, loading and an empty history', async ({ page }) => {
  let fail = true; let release = () => {};
  await installWorkspaceFixture(page, { beforePlan: () => { if (fail) throw new Error('offline'); return new Promise<void>((resolve) => { release = resolve; }); } });
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Governance');
  const panel = page.getByRole('region', { name: 'Plan proposals and approvals' });
  await expect(panel.getByRole('alert')).toContainText('could not be loaded');
  fail = false;
  await panel.getByRole('button', { name: 'Reload list' }).click();
  await expect(panel.getByRole('status')).toContainText('Loading plan proposals');
  await expect.poll(async () => { release(); return panel.textContent(); }).toContain('No plan has been proposed');
});

test('the scenario rehearses approval with the live rules and sends nothing', async ({ page }) => {
  const calls = await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Scenario Lab'); await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Release Rescue' }).click();
  await page.getByLabel('Required chance of meeting it (%)').fill('80');
  await page.getByLabel(/^Approval/).selectOption('dual');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  const rescue = page.getByRole('region', { name: 'Recommended for review' });
  await expect(rescue.locator('.stage-lead')).toContainText(', and ');
  await expect(page.getByRole('button', { name: 'Propose for approval' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Governance & Execution' }).click();
  const before = calls.length;
  const rehearsal = page.getByRole('region', { name: 'Practice the approval rules' });
  await rehearsal.getByRole('button', { name: 'Start approval rehearsal' }).click();
  await rehearsal.getByRole('button', { name: 'Approve as Delivery lead' }).click();
  await expect(rehearsal).toContainText('refused. The person who proposed a plan cannot approve it.');
  await rehearsal.getByRole('button', { name: 'Approve as Release manager' }).click();
  await rehearsal.getByRole('button', { name: 'Approve as Release manager' }).click();
  await expect(rehearsal).toContainText('You already approved this plan.');
  await rehearsal.getByRole('button', { name: 'Approve as Security lead' }).click();
  await expect(rehearsal).toContainText('Rehearsal approved');
  expect(calls.length).toBe(before);
  for (const viewport of widths) { await page.setViewportSize(viewport); await fits(page); }
});

test('what-if simulates every change as one plan and explains a conflict', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.locator('.toast')).toContainText('Analysis complete');
  await open(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'What-if' }).click();
  const shorten = page.getByRole('button', { name: 'Shorten a task', exact: true });
  await shorten.click(); await shorten.click();
  const together = page.getByRole('region', { name: 'All 2 changes together' });
  await expect(together).toContainText('The same change is listed twice.');
  await page.locator('.lever').nth(1).getByRole('combobox').selectOption('ATLAS-5');
  await page.locator('.lever').nth(0).getByRole('slider').fill('3');
  await page.locator('.lever').nth(1).getByRole('slider').fill('3');
  // Path 1-2-5-6 is 12 days and path 1-3-4-6 is 7. Taking 3 and 3 leaves 7, not 6.
  await expect(together).toContainText('−5.0 days at P80');
  await expect(page.locator('.lever-headline').first()).toContainText('−3.0 days at P80');
  for (const viewport of widths) { await page.setViewportSize(viewport); await fits(page); }
});
