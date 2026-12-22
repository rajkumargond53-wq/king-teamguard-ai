import { test } from '@playwright/test';
import { open, start, tab } from './pages';
/** Decision intelligence on the synthetic release. Pictures show no account, site or email. */
const out = '../../docs/intelligence';
const dismiss = async (page: import('@playwright/test').Page) => { const notice = page.getByRole('button', { name: /Dismiss notification/ }).first(); while (await notice.count()) await notice.click({ timeout: 1000 }).catch(() => {}); };
const go = async (page: import('@playwright/test').Page) => { await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await tab(page, 'Decision intelligence'); };

for (const [name, width, stored] of [['light', 1280, {}], ['dark', 1280, { 'teamguard-theme': 'dark' }], ['mobile', 390, {}]] as const) test(name, async ({ page }) => {
  await page.setViewportSize({ width, height: width < 600 ? 5200 : 2600 }); await start(page, {}, stored as Record<string, string>);
  if (name === 'dark') { await open(page, 'Settings'); await page.getByRole('dialog', { name: 'Settings' }).getByRole('radio', { name: 'Obsidian Dark', exact: true }).check(); await page.keyboard.press('Escape'); }
  await go(page); await page.getByLabel(/Required chance of meeting it/).fill('80'); await page.getByTestId('intel-run').click(); await page.getByTestId('intel-decision').waitFor(); await dismiss(page);
  await page.getByTestId('intel-decision').screenshot({ path: `${out}/decision-${name}.png` });
  if (name !== 'light') return;
  await page.locator('#intel-robust').locator('xpath=ancestor::section').screenshot({ path: `${out}/robustness.png` });
  await page.getByTestId('intel-counterfactual').screenshot({ path: `${out}/counterfactual.png` });
  await page.getByTestId('intel-information').screenshot({ path: `${out}/information.png` });
  // An abstention: limits that no plan can meet.
  await page.getByLabel(/Required chance of meeting it/).fill('100'); await page.getByLabel(/Most changes in one plan/).fill('0'); await page.getByLabel(/Largest deadline move allowed/).fill('0');
  await page.getByTestId('intel-run').click(); await page.getByTestId('intel-decision').waitFor(); await dismiss(page);
  await page.getByTestId('intel-decision').screenshot({ path: `${out}/abstention.png` });
  await page.getByTestId('intel-counterfactual').screenshot({ path: `${out}/abstention-counterfactual.png` });
  await open(page, 'Executive Command Center'); await tab(page, 'Decision brief'); await page.getByTestId('intel-summary').screenshot({ path: `${out}/executive-summary.png` });
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click(); await page.setViewportSize({ width, height: 1000 });
  await page.getByTestId('inspect-intelligence').scrollIntoViewIfNeeded(); await page.getByTestId('inspect-intelligence').screenshot({ path: `${out}/evidence-inspector.png` });
});

test('passport', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1280, height: 2400 }); await start(page); await go(page);
  await page.getByLabel(/Required chance of meeting it/).fill('80'); await page.getByTestId('intel-run').click(); await page.getByTestId('intel-decision').waitFor();
  await open(page, 'Decision DNA & Trust Center'); const panel = page.getByRole('region', { name: 'Evidence you can check anywhere' });
  await panel.getByRole('button', { name: 'Create passport' }).click(); await panel.getByRole('button', { name: 'Verify this passport' }).click(); await panel.getByTestId('passport-result').waitFor(); await dismiss(page);
  await panel.getByTestId('passport-result').screenshot({ path: `${out}/passport-verified.png` });
  const lab = page.locator('.passport-tamper'); await lab.getByLabel('Change to make').selectOption('intelligence-decision'); await lab.getByRole('button', { name: 'Run passport tamper test' }).click();
  await lab.getByText('rejected the changed copy').waitFor({ timeout: 60_000 }); await dismiss(page); await lab.screenshot({ path: `${out}/passport-tamper-rejected.png` });
});
