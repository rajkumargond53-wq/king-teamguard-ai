import { expect, test, type Page } from '@playwright/test';
import { open, populate, start } from '../capture/pages';

// The first-time path on the overview: five questions answered in order, one primary action, the mathematics one step away.
const strip = (page: Page) => page.getByRole('region', { name: 'Forecast verdict' });
const overflow = (page: Page) => page.evaluate(() => { const pane = document.querySelector('.workspace-scroll'); return Math.max(document.documentElement.scrollWidth - innerWidth, pane ? pane.scrollWidth - pane.clientWidth : 0); });
const QUESTIONS = ['Is the release safe?', 'Why is it at risk?', 'What should I do next?', 'What improvement is expected?', 'How can the decision be checked independently?'];

test('before any analysis the five questions say so plainly, and keep one primary action', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 }); await start(page);
  await open(page, 'Executive Command Center');
  const region = strip(page); await expect(region).toBeVisible();
  for (const question of QUESTIONS) await expect(region.getByRole('heading', { name: question, level: 3 })).toBeVisible();
  await expect(region).toContainText(/NOT ANALYSED|CALCULATING/);
  await expect(region.locator('.button-primary')).toHaveCount(0);
  // No percentage is shown before there is a result.
  expect(await region.locator('li[data-question="safe"]').innerText()).not.toMatch(/\d%/);
});

for (const width of [360, 1280]) test(`after analysis the answers are complete, keyboard reachable and fit ${width} pixels`, async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width, height: 900 }); await start(page); await populate(page);
  await open(page, 'Executive Command Center');
  const region = strip(page); await expect(region).toBeVisible();
  await expect(region.locator('ol > li')).toHaveCount(5);
  await expect(region.locator('li[data-question="safe"]')).toContainText(/GO|AT RISK|NO-GO|INSUFFICIENT EVIDENCE/);
  await expect(region.locator('li[data-question="safe"]')).toContainText('%');
  await expect(region.locator('li[data-question="gain"]')).toContainText('Modeled, not approved');
  await expect(region.locator('li[data-question="verify"]')).toContainText('king-verify');
  // The synthetic data is never presented as live.
  await expect(region.locator('li[data-question="verify"]')).toContainText('made-up inputs');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Keyboard: the drill-down for "why" is a real button and opens the Decision brief.
  const why = region.getByRole('button', { name: 'See why' }); await why.focus(); await expect(why).toBeFocused(); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Decision brief' })).toBeVisible();
});

test('the mathematics stays one step away and every advanced view is still reachable from it', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 900 }); await start(page); await populate(page);
  await open(page, 'Executive Command Center');
  const region = strip(page);
  const advanced = region.getByText('The mathematics behind these answers'); await advanced.focus(); await page.keyboard.press('Enter');
  for (const name of ['Schedule model', 'Decision intelligence and War Room', 'History and accuracy', 'Decision brief']) await expect(region.getByRole('button', { name })).toBeVisible();
  await region.getByRole('button', { name: 'Decision intelligence and War Room' }).click();
  await expect(page.getByRole('tab', { name: 'Decision intelligence', selected: true })).toBeVisible();
  // The existing overview content was not replaced: the KPI row, the verdict and the next action are all still there.
  await open(page, 'Executive Command Center');
  await expect(page.getByRole('region', { name: 'Release forecast indicators' })).toBeVisible();
  await expect(page.getByText('Recommended next action', { exact: true })).toBeVisible();
});
