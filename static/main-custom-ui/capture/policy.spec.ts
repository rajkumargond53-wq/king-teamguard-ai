import { test } from '@playwright/test';
import { open, start, tab } from './pages';
/** The policy check on the synthetic release at 80%, without a recorded overlap reason. */
const out = '../../docs/symbolic-core';
for (const [name, width, stored] of [['light', 1280, {}], ['dark', 1280, { 'teamguard-theme': 'dark' }], ['mobile', 390, {}]] as const) test(name, async ({ page }) => {
  await page.setViewportSize({ width, height: width < 600 ? 4200 : 2200 }); await start(page, {}, stored as Record<string, string>);
  if (name === 'dark') { await open(page, 'Settings'); await page.getByRole('dialog', { name: 'Settings' }).getByRole('radio', { name: 'Obsidian Dark', exact: true }).check(); await page.keyboard.press('Escape'); }
  await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await tab(page, 'Release Rescue'); const find = page.getByRole('button', { name: 'Find recovery options' });
  await find.click(); await page.locator('.policy-check').waitFor(); await page.getByLabel(/Required chance of meeting it/).fill('80');
  const reason = page.getByLabel(/SYNTH_LAB-15 can start before SYNTH_LAB-10/); if (!await reason.isVisible()) await page.getByText(/^Why the work can overlap/).click();
  await reason.fill(''); await find.click(); const panel = page.locator('.policy-check'); await panel.waitFor();
  const notice = page.getByRole('button', { name: /Dismiss notification/ }).first(); while (await notice.count()) await notice.click({ timeout: 1000 }).catch(() => {});
  await panel.screenshot({ path: `${out}/release-rescue-${name}.png` });
  await panel.getByText('Every rule, plan by plan').click(); await panel.screenshot({ path: `${out}/rule-trace-${name}.png` });
  if (name !== 'light') return;
  await open(page, 'Executive Command Center'); await tab(page, 'Decision brief'); await page.locator('.verdict').screenshot({ path: `${out}/executive-brief.png` });
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click(); await page.locator('#inspect-policy').scrollIntoViewIfNeeded(); await page.setViewportSize({ width, height: 900 }); await page.locator('#inspect-policy').scrollIntoViewIfNeeded(); await page.locator('.policy-trace tbody tr').nth(4).scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: `${out}/evidence-inspector.png` });
});
