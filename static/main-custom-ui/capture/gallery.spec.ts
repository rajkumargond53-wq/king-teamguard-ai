import { test } from '@playwright/test';
import { open, populate, start, tab } from './pages';

/** One picture for each appearance mode and accent, and the panels that only exist in this version. Synthetic data. */
const out = process.env.OUT ?? 'test-results/capture';
test('appearance gallery', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1180, height: 800 }); await start(page); await populate(page); await open(page, 'Executive Command Center');
  const choose = async (group: string, name: string) => { await open(page, 'Settings'); await page.getByRole('dialog').getByRole('group', { name: group }).getByRole('radio', { name, exact: true }).check(); await page.keyboard.press('Escape'); await page.mouse.move(600, 5); await page.waitForTimeout(250); };
  for (const mode of ['Professional Light', 'Obsidian Dark', 'Midnight Navy', 'High Contrast']) { await choose('Theme', mode); await page.screenshot({ path: `${out}/mode-${mode.toLowerCase().replace(' ', '-')}.png` }); }
  await choose('Theme', 'Professional Light');
  for (const accent of ['Ocean Blue', 'Emerald Teal', 'Amethyst Violet', 'Cyan', 'Graphite']) { await choose('Accent', accent); await page.screenshot({ path: `${out}/accent-${accent.toLowerCase().replace(' ', '-')}.png`, clip: { x: 0, y: 0, width: 1180, height: 560 } }); }
  await choose('Accent', 'Royal Indigo'); await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click(); await page.waitForTimeout(300); await page.screenshot({ path: `${out}/new-evidence-inspector.png` }); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Command palette' }).click(); await page.screenshot({ path: `${out}/new-command-palette.png` }); await page.keyboard.press('Escape');
  await open(page, 'Guide'); await page.screenshot({ path: `${out}/new-quick-start.png` }); await page.keyboard.press('Escape');
  await open(page, 'Decision Lab'); await tab(page, 'Schedule model'); await page.getByText('Decision optimizer and information value').click(); await page.getByRole('figure', { name: /^Finish time against/ }).scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/new-plan-map.png` });
});
