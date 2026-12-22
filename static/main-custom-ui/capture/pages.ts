import { expect, type Page } from '@playwright/test';
import { installWorkspaceFixture, type FixtureOptions } from '../e2e/workspace-fixture';

/** Open a workspace through the real navigation, including the mobile drawer. */
export async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.locator('#workspace-sidebar').getByRole('button', { name, exact: true }).click();
}
export const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
export async function start(page: Page, options: FixtureOptions = {}, stored: Record<string, string> = {}) {
  await installWorkspaceFixture(page, options);
  await page.addInitScript((values) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value); } }, { 'teamguard-welcome': 'closed', ...stored });
  await page.goto('/teamguard-dashboard.html');
}
/** The synthetic release with a finished recovery search and a verified receipt. */
export async function populate(page: Page) {
  await open(page, 'Scenario Lab');
  await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
  await page.getByRole('button', { name: 'Verify receipt' }).click();
  await expect(page.getByText('Receipt verified', { exact: true })).toBeVisible();
  // Finished notices would cover part of each picture.
  const notice = page.getByRole('button', { name: /Dismiss notification/ }).first();
  while (await notice.count()) await notice.click({ timeout: 1000 }).catch(() => {});
}
/** A real recovery search on the synthetic release at 80%, without a reason for the overlap. */
export async function searched(page: Page) {
  await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click(); await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
  await page.getByLabel(/Required chance of meeting it/).fill('80');
  if (!await page.getByLabel(/SYNTH_LAB-15 can start before SYNTH_LAB-10/).isVisible()) await page.getByText(/^Why the work can overlap/).click();
  await page.getByLabel(/SYNTH_LAB-15 can start before SYNTH_LAB-10/).fill(''); await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(page.locator('.policy-check')).toBeVisible(); await tab(page, 'Policy Playground');
}
