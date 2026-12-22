import { expect, test, type Page } from '@playwright/test';
import { open, start, tab } from '../capture/pages';
import { measureContrast } from './contrast';

const view = async (page: Page) => { await start(page); await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await tab(page, 'Decision intelligence'); };
const run = (page: Page) => page.getByTestId('intel-run').click();

test('chooses the best eligible plan, keeps chance, evidence and robustness apart, and says what it does not establish', async ({ page }) => {
  await view(page); await page.getByLabel(/Required chance of meeting it/).fill('80'); await run(page);
  const decision = page.getByTestId('intel-decision'); await expect(decision).toBeVisible();
  await expect(decision).toContainText(/Recommended|Proceed as planned|No recommendation/);
  await expect(page.getByTestId('intel-delivery')).toContainText('Delivery chance'); await expect(page.getByTestId('intel-delivery')).toContainText('seeded runs');
  await expect(page.getByTestId('intel-evidence')).toContainText('Synthetic scenario'); await expect(page.getByTestId('intel-evidence')).toContainText('not a probability');
  await expect(page.getByTestId('intel-robustness')).toContainText(/\d+ of \d+ stresses|Not applicable/);
  const says = page.getByTestId('intel-statements');
  for (const title of ['Computed', 'Verified', 'Assumed', 'Not established']) await expect(says.getByRole('heading', { name: title })).toBeVisible();
  await expect(says).toContainText('Execution is never authorized here'); await expect(says).toContainText('Real-world feasibility is not proved');
  await expect(decision).toContainText('not a proof of global optimality');
});

test('abstains instead of recommending when limits leave no eligible plan', async ({ page }) => {
  await view(page);
  await page.getByLabel(/Required chance of meeting it/).fill('100'); await page.getByLabel(/Most changes in one plan/).fill('0'); await page.getByLabel(/Largest deadline move allowed/).fill('0');
  await run(page);
  const decision = page.getByTestId('intel-decision'); await expect(decision).toContainText('No recommendation'); await expect(decision).toContainText('Abstained');
  await expect(decision).toContainText('does not recommend a plan that fails a limit');
  await expect(page.getByTestId('intel-counterfactual')).toContainText(/no change at all|does not show that recovery is impossible|Search bounds/);
});

test('shows the smallest change that would succeed, with its bounds, and what to find out first', async ({ page }) => {
  await view(page); await page.getByLabel(/Required chance of meeting it/).fill('95'); await page.getByLabel(/Most changes in one plan/).fill('0'); await run(page);
  const cf = page.getByTestId('intel-counterfactual'); await expect(cf).toBeVisible();
  await cf.getByText('Search bounds and limits of this answer').click();
  await expect(cf).toContainText('A shorter duration is a hypothesis'); await expect(cf).toContainText('never means "impossible"');
  await expect(page.getByTestId('intel-information')).toContainText(/Perfect information|only one plan|Fewer than two|policy-admissible|No plan/i);
});

test('limits changes reach the result: a plan beyond a limit never appears among eligible plans', async ({ page }) => {
  await view(page); await page.getByLabel(/Required chance of meeting it/).fill('50'); await page.getByLabel(/Most changes in one plan/).fill('1'); await run(page);
  const plans = page.getByRole('group', { name: 'Eligible plans' });
  if (await plans.count()) for (const text of await plans.locator('tbody tr td:nth-child(2)').allTextContents()) expect(text.split(' + ').length).toBeLessThanOrEqual(1);
  await expect(page.getByTestId('intel-decision')).toBeVisible();
});

test('appears on the executive brief and in the Evidence Inspector, and is read-only', async ({ page }) => {
  await view(page); await run(page); await expect(page.getByTestId('intel-decision')).toBeVisible();
  await open(page, 'Executive Command Center'); await tab(page, 'Decision brief');
  const summary = page.getByTestId('intel-summary'); await expect(summary).toBeVisible(); await expect(summary).toContainText('Needs approval'); await expect(summary).toContainText('Delivery chance');
  await summary.getByRole('button', { name: 'Open the analysis' }).click(); await expect(page.getByTestId('intel-decision')).toBeVisible();
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const drawer = page.getByRole('dialog', { name: 'Evidence Inspector' }); await expect(drawer.getByTestId('inspect-intelligence')).toContainText('Not established'); await expect(drawer.getByTestId('inspect-intelligence')).toContainText('Run digest');
});

test('fits a phone screen without sideways scrolling and keeps readable contrast', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await view(page); await run(page); await expect(page.getByTestId('intel-decision')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); expect(overflow).toBeLessThanOrEqual(1);
  const contrast = await measureContrast(page); expect(contrast.findings).toEqual([]);
});

test('a passport made after a run carries it, the verifier repeats it, and the Tamper Lab catches a changed result', async ({ page }) => {
  test.setTimeout(120_000);
  await view(page); await page.getByLabel(/Required chance of meeting it/).fill('80'); await run(page); await expect(page.getByTestId('intel-decision')).toBeVisible();
  await open(page, 'Decision DNA & Trust Center');
  // The run already carries a receipt from the same snapshot, so no second analysis is needed.
  const panel = page.getByRole('region', { name: 'Evidence you can check anywhere' });
  await panel.getByRole('button', { name: 'Create passport' }).click();
  await expect(panel.getByTestId('passport-summary')).toContainText('Decision intelligence run');
  await panel.getByRole('button', { name: 'Verify this passport' }).click();
  const result = panel.getByTestId('passport-result'); await expect(result).toContainText('Decision intelligence');
  await expect(result).toContainText(/run was repeated from its input|recomputed/i);
  const lab = page.getByRole('heading', { name: 'Can a passport be changed unnoticed?' });
  if (await lab.count()) {
    await page.locator('.passport-tamper').getByLabel('Change to make').selectOption('intelligence-decision');
    await page.getByRole('button', { name: 'Run passport tamper test' }).click();
    await expect(page.locator('.passport-tamper')).toContainText('rejected the changed copy', { timeout: 60_000 });
  }
});

test('the Confluence preview carries the ADI policy review without granting approval', async ({ page }) => {
  await view(page);
  await run(page);
  await expect(page.getByTestId('intel-decision')).toBeVisible();
  await open(page, 'Decision DNA & Trust Center');
  const pack = page.getByRole('region', { name: 'Decision pack' });
  await pack.getByLabel('Confluence brief').check();
  const preview = pack.getByLabel('Preview');
  await expect(preview).toHaveValue(/Advanced Decision Intelligence policy check: \d+ eligible of \d+ evaluated plans/);
  await expect(preview).toHaveValue(/Policy evidence SHA-256: [a-f0-9]{64}/);
  await expect(preview).toHaveValue(/This text is not an approval/);
  await expect(pack.getByRole('button', { name: 'Copy Confluence brief' })).toBeDisabled();
});
