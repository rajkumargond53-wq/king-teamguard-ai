import { expect, test, type Page } from '@playwright/test';
import { open, populate, start, tab } from '../capture/pages';

const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });

test('the command palette opens with the keyboard, searches, runs the real action and gives the focus back', async ({ page }) => {
  await start(page); await expect(page.locator('.kpi-grid')).toBeVisible();
  const opener = page.getByRole('button', { name: 'Command palette' }); await opener.focus();
  await page.keyboard.press('ControlOrMeta+k');
  const box = palette(page).getByRole('combobox'); await expect(box).toBeFocused();
  // Tab cannot leave the dialog.
  for (let index = 0; index < 4; index += 1) { await page.keyboard.press('Tab'); expect(await palette(page).evaluate((node) => node.contains(document.activeElement))).toBe(true); }
  await box.fill('zzz'); await expect(palette(page).getByRole('status')).toContainText('Nothing matches');
  await page.keyboard.press('Escape'); await expect(palette(page)).toHaveCount(0); await expect(opener).toBeFocused();

  await page.keyboard.press('ControlOrMeta+k'); await box.fill('what');
  await expect(palette(page).getByRole('option', { name: /What-if/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'What-if' })).toHaveAttribute('aria-selected', 'true'); await expect(page.getByRole('heading', { level: 1 })).toHaveText('Decision Lab');
  await page.keyboard.press('ControlOrMeta+k'); await box.fill('settings'); await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  // Another dialog is never replaced by the shortcut.
  await page.keyboard.press('ControlOrMeta+k'); await expect(palette(page)).toHaveCount(0);
});

test('the palette offers no analysis where the page offers none, and starts one where it does', async ({ page }) => {
  const asked: string[] = []; await start(page, { beforeAnalysis: () => { asked.push('run'); return undefined; } });
  await expect(page.getByRole('button', { name: 'Run analysis' })).toBeEnabled();
  await page.keyboard.press('ControlOrMeta+k'); await palette(page).getByRole('combobox').fill('run the'); await page.keyboard.press('Enter');
  await expect(page.locator('.kpi-grid')).toContainText('%'); expect(asked).toHaveLength(1);
  await page.goto('/teamguard-dashboard.html?demo=1'); await expect(page.getByText('ISOLATED DEMO DATA', { exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k'); await palette(page).getByRole('combobox').fill('run the'); await expect(palette(page).getByRole('option')).toHaveCount(0);
});

test('Command Center shows engine values only, and says what is missing before there are any', async ({ page }) => {
  await start(page); const kpis = page.locator('.kpi-grid');
  await expect(kpis.locator('.metric-value')).toHaveText(['—', '—', '—', '—', '—']); await expect(kpis).toContainText('Not searched yet');
  await expect(page.getByRole('region', { name: 'What this plan would change' })).toHaveCount(0);
  await populate(page); await open(page, 'Executive Command Center');
  await expect(kpis.locator('.metric-value')).toHaveText(['40.1%', '77.1%', '32.7d', '29.4d', '0']);
  await expect(page.getByRole('region', { name: 'What this plan would change' })).toContainText('Modeled, not approved');
  await expect(page.locator('.action-gate')).toContainText('One person must approve the plan');
  await page.getByRole('button', { name: 'What is P80?' }).click(); const note = page.getByText('80% of the simulated runs finish'); await expect(note).toBeVisible();
  await page.keyboard.press('Escape'); await expect(note).toBeHidden();
});

test('the Evidence Inspector shows the identifiers of this result, filters its inputs and never claims accuracy', async ({ page }) => {
  await start(page); await populate(page); await open(page, 'Executive Command Center');
  await page.getByRole('button', { name: 'Inspect evidence' }).click(); const drawer = page.getByRole('dialog', { name: 'Evidence Inspector' });
  await expect(drawer).toContainText('e4361102'); await expect(drawer).toContainText('f72836b4'); await expect(drawer).toContainText('Receipt verified');
  await expect(drawer).toContainText('It does not show that the forecast will come true');
  await expect(drawer.getByText('28 of 28 issues', { exact: true })).toBeVisible(); await drawer.getByLabel('Find an issue').fill('SYNTH_LAB-15'); await expect(drawer.getByText('1 of 28 issues')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByRole('button', { name: 'Inspect evidence' })).toBeFocused();
});

test('evaluated plans can be read by keyboard, and every drawn chart has its numbers in a table', async ({ page }) => {
  await start(page); await populate(page); await open(page, 'Decision Lab'); await tab(page, 'Schedule model');
  await page.getByText('Decision optimizer and information value').click();
  const map = page.getByRole('figure', { name: /^Finish time against/ }); await expect(map).toBeVisible();
  const points = map.getByRole('button'); expect(await points.count()).toBeGreaterThan(3); await expect(map.getByRole('button', { name: /^Current plan\. P80 finish 32\.7 days, 40\.1%/ })).toHaveCount(1);
  await points.last().focus(); expect(await map.locator('.chart-reading strong').textContent()).toBe((await points.last().getAttribute('aria-label'))!.split('. P80')[0]);
  await tab(page, 'History & accuracy'); await page.getByRole('button', { name: 'Read history' }).click();
  const past = page.getByRole('table', { name: /forecast and real finish/ }); await expect(past).toBeVisible(); await expect(past.locator('tbody tr')).toHaveCount(12);
  const row = past.locator('tbody tr').first(); const value = async (index: number) => Number(await row.locator('td').nth(index).textContent());
  expect(await value(1)).toBeLessThanOrEqual(await value(2)); expect(await value(2)).toBeLessThanOrEqual(await value(3)); expect(await value(4)).toBeGreaterThan(0);
  // The drawing uses the same number as the text: both bars share one scale.
  const mark = await row.locator('.chart-p80').evaluate((node) => parseFloat((node as HTMLElement).style.left)); const real = await row.locator('.chart-actual').evaluate((node) => parseFloat((node as HTMLElement).style.left));
  expect(mark / real).toBeCloseTo(await value(2) / await value(4), 0);
  await page.getByLabel('Method shown').selectOption('throughput'); await expect(page.getByRole('table', { name: /^Throughput: forecast and real finish/ })).toBeVisible();
});

test('plan events come from the server record, can be filtered, and separate approval from execution', async ({ page }) => {
  let account = 'lee'; await start(page, { account: () => account, clock: 'now' });
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByLabel(/Target probability|Required chance|target/i).first().fill('60'); await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
  await page.getByRole('button', { name: 'Propose for approval' }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Propose plan' }).click();
  await open(page, 'Governance & Execution');
  const track = page.getByRole('list', { name: 'Approval progress' }); await expect(track.locator('li')).toHaveText([/^Proposed/, /^ApprovalWaiting/, /^Modeled plan approvedWaiting/]);
  account = 'sam'; await page.getByRole('button', { name: 'Reload list' }).click(); await page.getByRole('button', { name: 'Approve modeled plan' }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Approve modeled plan' }).click();
  await expect(track.locator('.track-done')).toHaveCount(3);
  const events = page.getByRole('region', { name: 'Plan events' }); await expect(events.locator('tbody tr')).toHaveCount(2);
  await events.getByRole('combobox', { name: 'Event' }).selectOption({ label: 'Proposed' }); await expect(events.locator('tbody tr')).toHaveCount(1); await expect(events).toContainText('None of them authorizes or makes a Jira change');
});

test('quick start marks a step as done only when the page holds its result', async ({ page }) => {
  await start(page); await expect(page.locator('.kpi-grid')).toBeVisible(); await open(page, 'Guide');
  const steps = page.getByRole('list', { name: 'Quick start' }).locator('li'); const done = page.locator('.quick-done');
  await expect(steps).toHaveCount(4); await expect(done).toHaveCount(1);
  await steps.getByRole('button', { name: 'Run' }).click(); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.locator('.kpi-grid')).toContainText('%');
  await open(page, 'Guide'); await expect(done).toHaveCount(2); await page.keyboard.press('Escape');
  await populate(page); await open(page, 'Guide'); await expect(done).toHaveCount(4);
});

test('a slow cross-project check can be left, and its late answer is dropped', async ({ page }) => {
  await start(page); await populate(page); await open(page, 'Decision Lab'); await tab(page, 'Cross-project');
  let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
  await page.exposeFunction('__holdReply', () => held);
  await page.evaluate(() => { const original = window.__FORGE_TEST_RESOLVER__!; window.__FORGE_TEST_RESOLVER__ = async (key, payload) => { if (/cross/i.test(key)) await (window as unknown as { __holdReply: () => Promise<void> }).__holdReply(); return original(key, payload); }; });
  await page.getByRole('button', { name: 'Check other projects' }).click(); await page.getByRole('button', { name: 'Stop waiting' }).click();
  await expect(page.getByRole('button', { name: 'Check other projects' })).toBeEnabled(); release(); await page.waitForTimeout(300);
  await expect(page.getByText('SYNTH_VENDOR-31')).toHaveCount(0);
});
