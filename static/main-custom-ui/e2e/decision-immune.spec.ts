import { expect, test } from '@playwright/test';
import { start, open } from '../capture/pages';

test('coordinates existing scenario engines, verifies evidence, and preserves human control', async ({ page }) => {
  await start(page); await open(page, 'Scenario Lab');
  const immune = page.getByTestId('decision-immune');
  await expect(immune).toBeVisible();
  await immune.getByRole('button', { name: 'Refresh and assess decision' }).click();
  await expect(immune).toHaveAttribute('aria-busy', 'false', { timeout: 20000 });
  await expect(immune.getByTestId('immune-state')).toHaveText(/healthy|human approval required|no safe recommendation|risk detected|insufficient evidence/);
  await expect(immune).not.toContainText('The coordinated read failed');
  await expect(immune.getByRole('button', { name: /approve|execute/i })).toHaveCount(0);
  await immune.getByText('Assessment boundaries').click(); await expect(immune).toContainText('No continuous monitoring is active');
  await immune.getByRole('button', { name: 'Review recovery analysis' }).click();
  await expect(page.getByRole('tab', { name: 'Decision intelligence' })).toHaveAttribute('aria-selected', 'true');
});

test('keeps the read-only assessment inside a phone viewport and clears it on context change', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await start(page); await open(page, 'Scenario Lab');
  const immune = page.getByTestId('decision-immune'); await expect(immune).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await immune.getByRole('button', { name: 'Refresh and assess decision' }).click();
  await expect(immune).toHaveAttribute('aria-busy', 'false', { timeout: 20000 });
  await open(page, 'Scenario Lab');
  await expect(immune).not.toContainText('For human review');
});
