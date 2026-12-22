import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

// The views added by the competitive upgrade, at phone and tablet width.
const go = async (page: Page, name: string) => { const menu = page.getByRole('button', { name: 'Open navigation' }); if (await menu.isVisible()) await menu.click(); await page.locator('#workspace-sidebar').getByRole('button', { name }).click(); };
for (const width of [360, 768]) test(`new views fit a ${width} pixel wide screen`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await installWorkspaceFixture(page); await page.goto('/teamguard-dashboard.html');
  const fits = async (view: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), view).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Open Enterprise Crisis Lab' }).click(); await expect(page.getByRole('heading', { name: 'AT RISK' })).toBeVisible(); await fits('verdict');
  await go(page, 'Decision Lab');
  await page.getByRole('tab', { name: 'Cross-project' }).click(); await page.getByRole('button', { name: 'Check other projects' }).click(); await expect(page.getByRole('row').filter({ hasText: 'SYNTH_VENDOR-31' })).toBeVisible(); await fits('cross-project');
  await page.getByRole('tab', { name: 'History & accuracy' }).click(); await fits('history');
  await go(page, 'Decision DNA & Trust Center'); await fits('trust center');
});
