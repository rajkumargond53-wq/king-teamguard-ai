import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.locator('#workspace-sidebar').getByRole('button', { name }).click();
}
async function history(page: Page, scenario: boolean) {
  await installWorkspaceFixture(page, {}); await page.goto('/teamguard-dashboard.html');
  if (scenario) await open(page, 'Scenario Lab');
  await open(page, 'Decision Lab'); await page.getByRole('tab', { name: 'History & accuracy' }).click();
  await page.getByRole('button', { name: 'Read history' }).click();
}

test('the calibration check reports coverage with intervals and labels generated history', async ({ page }) => {
  await history(page, true);
  const check = page.getByTestId('calibration-check');
  await expect(check.getByRole('heading', { name: 'Calibration check: Hybrid' })).toBeVisible();
  await expect(check).toContainText('No miscalibration detected at P50, P80 or P95 over 21 releases.');
  await expect(check).toContainText('says nothing about real forecast accuracy');
  const coverage = check.getByTestId('calibration-coverage');
  await expect(coverage.getByRole('row', { name: /P80/ })).toContainText('17 of 21');
  await expect(coverage.getByRole('row', { name: /P80/ })).toContainText('Consistent');
  await expect(check.getByTestId('calibration-brier').getByRole('row', { name: /within 5 weekdays/ })).toContainText('Not defined');
  // A point-estimate method is caught: its ranges are too narrow.
  await page.getByLabel('Method shown').selectOption({ label: 'Jira estimates only' });
  await expect(check).toContainText('Miscalibration detected at P80 (ranges too narrow) and P95 (ranges too narrow) over 24 releases.');
  await expect(coverage.getByRole('row', { name: /P95/ })).toContainText('Too narrow');
  // Finding F3: a tiny p-value reads "p < 0.001", never "p = < 0.001".
  await expect(coverage.getByRole('row', { name: /P80/ })).toContainText('(p < 0.001)');
  await expect(coverage).not.toContainText('p = <');
  await expect(coverage.getByRole('row', { name: /P50/ })).toContainText('(p = 0.307)');
});

test('no calibration figures appear without scored releases', async ({ page }) => {
  await history(page, false);
  await expect(page.getByRole('heading', { name: 'Past accuracy cannot be measured yet' })).toBeVisible();
  await expect(page.getByTestId('calibration-check')).toHaveCount(0);
});
