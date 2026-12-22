import { expect, test } from '@playwright/test';
import { open, start, tab } from '../capture/pages';

test('challenges an authorized synthetic snapshot and invalidates results when the question changes', async ({ page }) => {
  await start(page); await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await tab(page, 'Decision intelligence');
  await page.getByLabel(/Required chance of meeting it/).fill('50');
  await page.getByTestId('intel-run').click();
  const room = page.getByTestId('decision-war-room'); await expect(room).toBeVisible();
  await room.getByRole('button', { name: 'Run decision challenge' }).click();
  await expect(room.getByRole('status')).toContainText(/Challenge (complete|partial|unavailable)/);
  await room.getByText('Structured decision challenge and evidence').click();
  await expect(room).toContainText('Advice cannot approve or execute a change');
  await expect(room).toContainText('scenario weights describe the test design');
  await page.getByLabel(/Required chance of meeting it/).fill('60');
  await expect(room).toHaveCount(0);
});

test('keeps the challenge responsive and preserves phone page bounds', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page); await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await tab(page, 'Decision intelligence');
  await page.getByTestId('intel-run').click();
  const room = page.getByTestId('decision-war-room'); await expect(room).toBeVisible();
  await room.getByRole('button', { name: 'Run decision challenge' }).click();
  await expect(room.getByRole('status')).toContainText(/Challenge (complete|partial|unavailable)/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await room.getByRole('button', { name: 'Run decision challenge' }).click();
  await expect(room.getByRole('button', { name: 'Run decision challenge' })).toBeEnabled();
});
