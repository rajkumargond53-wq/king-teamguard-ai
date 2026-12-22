import { test } from '@playwright/test';
import { open, populate, start, tab } from './pages';

/**
 * Pictures of every workspace with synthetic data, for the record. These are not
 * checks. Run with: OUT=/some/folder npx playwright test -c playwright.capture.config.ts
 */
const out = process.env.OUT ?? 'test-results/capture';
for (const [name, width, height] of [['desktop', 1440, 1000], ['jira', 1024, 900], ['phone', 390, 844]] as const) for (const theme of ['light', 'dark']) {
  if (name === 'jira' && theme === 'dark') continue;
  test(`${name} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height }); await start(page, {}, { 'teamguard-theme': theme });
    const shot = async (id: string) => { await page.waitForTimeout(250); await page.screenshot({ path: `${out}/${name}-${theme}-${id}.png` }); };
    await page.locator('.kpi-grid').waitFor(); await shot('01-command-center-empty');
    await populate(page); await shot('03-release-rescue');
    await open(page, 'Executive Command Center'); await shot('02-command-center');
    await page.locator('.workspace-scroll').evaluate((node) => { node.scrollTop = 620; }); await shot('02b-command-center-lower');
    await tab(page, 'Decision brief'); await shot('04-decision-brief');
    await open(page, 'Decision Lab'); await tab(page, 'Schedule model'); await page.locator('.workspace-scroll').evaluate((node) => { node.scrollTop = 0; }); await shot('05-schedule-model');
    await page.locator('.workspace-scroll').evaluate((node) => { node.scrollTop = 520; }); await shot('05b-schedule-lower');
    await page.getByText('Decision optimizer and information value').click(); await page.getByRole('figure', { name: /^Finish time against/ }).scrollIntoViewIfNeeded(); await shot('05c-plan-map');
    await tab(page, 'History & accuracy'); await page.getByRole('button', { name: 'Read history' }).click(); await page.getByText('How close were these methods before?').waitFor(); await shot('06-history');
    await page.getByText('Method shown').scrollIntoViewIfNeeded(); await page.locator('.workspace-scroll').evaluate((node) => { node.scrollTop += 420; }); await shot('06b-history-lower');
    await tab(page, 'Cross-project'); await page.getByRole('button', { name: 'Check other projects' }).click(); await page.getByText('SYNTH_VENDOR-31').first().waitFor(); await shot('07-cross-project');
    await open(page, 'Governance & Execution'); await shot('08-governance');
    await open(page, 'Decision DNA & Trust Center'); await shot('09-trust');
    await page.getByRole('button', { name: 'Inspect evidence' }).click(); await page.waitForTimeout(300); await shot('11-evidence-inspector'); await page.keyboard.press('Escape');
    await open(page, 'Settings'); await shot('10-settings'); await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Command palette' }).click(); await shot('12-command-palette');
  });
}
