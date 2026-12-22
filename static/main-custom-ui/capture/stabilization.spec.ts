import { test } from '@playwright/test';
import { open, start, tab } from './pages';
/** Pictures of the four fixes, on the synthetic scenario and the test fixture. */
const out = '../../docs/stabilization/local';
for (const width of [320, 390]) test('header ' + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await start(page, {}, { 'teamguard-preferences': JSON.stringify({ type: 'large', density: 'spacious' }) });
  await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox').fill('cross'); await page.getByRole('option', { name: /Cross-project/ }).first().click();
  await page.waitForTimeout(400); await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: out + '/header-and-tab-' + width + '.png' });
});
test('search and scale', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 }); await start(page); await page.locator('.kpi-grid').waitFor();
  await page.locator('.project-picker').click(); await page.waitForTimeout(300); await page.screenshot({ path: out + '/project-search.png' }); await page.keyboard.press('Escape');
  await open(page, 'Decision Lab'); await tab(page, 'History & accuracy'); await page.getByRole('button', { name: 'Read history' }).click();
  await page.getByRole('figure').filter({ hasText: 'Range of each forecast' }).screenshot({ path: out + '/withheld-without-scale.png' });
});
