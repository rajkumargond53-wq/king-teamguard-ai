import { expect, test } from '@playwright/test';
import { searched, start } from './pages';
const out = '../../docs/kdpl';
const examples = [['Release guardrails', '01-met-and-not-met'], ['Cost limit without cost evidence', '02-unknown'], ['Two rules that contradict each other', '03-conflict'], ['Text with mistakes', '04-syntax-refused'], ['Attempt to bypass a built-in rule', '05-bypass-refused']];
const tall = (page: any) => page.locator('.kdpl').evaluate((node: HTMLElement) => node.getBoundingClientRect().height);
test('playground pictures', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1280, height: 900 }); await start(page); await searched(page);
  for (const [name, file] of examples) {
    await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: name }); await page.getByRole('button', { name: 'Evaluate', exact: true }).click(); await expect(page.locator('#kdpl-state')).toContainText(/alid/);
    await page.setViewportSize({ width: 1280, height: Math.ceil(await tall(page)) + 400 }); const notice = page.getByRole('button', { name: /Dismiss notification/ }).first(); while (await notice.count()) await notice.click({ timeout: 1000 }).catch(() => {}); await page.locator('.kdpl').screenshot({ path: `${out}/${file}.png` });
  }
  await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'Release guardrails' }); await page.getByRole('button', { name: 'Evaluate', exact: true }).click(); await page.getByText('Parsed policy', { exact: true }).click();
  await page.evaluate(() => { document.documentElement.dataset.appearance = 'midnight'; }); await page.setViewportSize({ width: 1280, height: 2600 }); await page.waitForTimeout(400); await page.locator('.kdpl > .panel').first().screenshot({ path: `${out}/06-parsed-midnight.png` });
  await page.evaluate(() => { document.documentElement.dataset.appearance = 'light'; }); await page.getByText('Parsed policy', { exact: true }).click(); await page.setViewportSize({ width: 390, height: 1900 }); await page.locator('.kdpl > .panel').first().screenshot({ path: `${out}/07-phone.png` });
});
