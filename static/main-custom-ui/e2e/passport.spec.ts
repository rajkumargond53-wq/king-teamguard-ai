import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open, populate, start } from '../capture/pages';
import { measureContrast } from './contrast';

const sample = (name: string) => readFileSync(fileURLToPath(new URL(`../../../verifier/samples/passport-${name}.json`, import.meta.url)), 'utf8');
const panel = (page: Page) => page.getByRole('region', { name: 'Evidence you can check anywhere' });

async function trust(page: Page) {
  await start(page); await populate(page); await open(page, 'Decision DNA & Trust Center');
  await page.getByRole('button', { name: 'Create math receipt' }).click(); await expect(page.getByText('Receipt generated from this analysis.')).toBeVisible();
}
async function importText(page: Page, text: string) {
  const area = panel(page).getByLabel('Or paste its text'); await area.fill(text);
  await panel(page).getByRole('button', { name: 'Verify pasted passport' }).click();
}

test('creates a passport from the current receipt and says what it left out and what it does not establish', async ({ page }) => {
  await trust(page);
  await expect(panel(page)).toContainText('A passport is not signed.');
  await panel(page).getByRole('button', { name: 'Create passport' }).click();
  const summary = panel(page).getByTestId('passport-summary');
  await expect(summary).toContainText('Mathematical receipt'); await expect(summary).toContainText('Formal proof references');
  await expect(summary).toContainText('16 policy and authorization theorems and 10 temporal model theorems are referenced, not re-proved.');
  await expect(summary).toContainText('Left out:'); await expect(summary).toContainText('Root digest');
  await panel(page).getByRole('button', { name: 'Verify this passport' }).click();
  const result = panel(page).getByTestId('passport-result');
  await expect(result).toContainText('Authenticity'); await expect(result).toContainText('Not established. The passport is not signed.');
  await expect(result).toContainText('Execution authorization'); await expect(result).toContainText('Not established. A passport records history; the server decides live.');
  await expect(result).toContainText('referenced only. The Lean kernel was not run in this page.');
  // Missing sections are reported as missing, so the result cannot be read as a pass.
  await expect(result).not.toContainText('Accepted with limits');
});

test('verifies a passport that somebody sent, and explains each rejection in plain words', async ({ page }) => {
  test.setTimeout(90_000); await trust(page);
  await importText(page, sample('valid')); let result = panel(page).getByTestId('passport-result');
  await expect(result).toContainText('Accepted with limits'); await expect(result).toContainText('calculations recomputed'.replace('c', 'C'));
  await expect(result).toContainText('mathematics, forecast, policy, temporal, approvals');
  await expect(result).toContainText('Evidence integrity'); await expect(result).toContainText('intact');
  await importText(page, sample('tampered-receipt')); result = panel(page).getByTestId('passport-result');
  await expect(result).toContainText('Rejected'); await expect(result).toContainText('RECEIPT_TAMPERED'); await expect(result).toContainText('does not recompute');
  await importText(page, sample('tampered-audit')); await expect(panel(page).getByTestId('passport-result')).toContainText('EVENT_HASH_DIFFERS');
  await importText(page, sample('edited-without-resealing')); await expect(panel(page).getByTestId('passport-result')).toContainText('SECTION_DIGEST_DIFFERS');
  await importText(page, sample('incomplete')); await expect(panel(page).getByTestId('passport-result')).toContainText('Incomplete'); await expect(panel(page).getByTestId('passport-result')).toContainText('This is not a pass');
  await importText(page, '{ not json'); await expect(panel(page).getByTestId('passport-result')).toContainText('NOT_JSON');
});

test('shows hostile text as text and refuses an oversized file before reading it', async ({ page }) => {
  await trust(page);
  const hostile = JSON.parse(sample('valid')); hostile.limitations = ['<img src=x onerror="window.__owned=1">', '<script>window.__owned=1</script>'];
  await importText(page, JSON.stringify(hostile));
  expect(await page.evaluate(() => (window as unknown as { __owned?: number }).__owned)).toBeUndefined();
  await panel(page).getByLabel('Passport file').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 32) });
  await expect(panel(page)).toContainText('The limit is 4,194,304.');
});

test('keeps nothing in browser storage', async ({ page }) => {
  await trust(page); await panel(page).getByRole('button', { name: 'Create passport' }).click(); await expect(panel(page).getByTestId('passport-summary')).toBeVisible();
  await importText(page, sample('valid'));
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toMatch(/king-passport|digests|mathematicalResultHash|eventHash/);
});

test('the Tamper Lab rejects a re-sealed change to a copy and leaves the passport untouched', async ({ page }) => {
  await trust(page); await panel(page).getByRole('button', { name: 'Create passport' }).click(); await expect(panel(page).getByTestId('passport-summary')).toBeVisible();
  const root = await panel(page).getByTestId('passport-summary').locator('code').textContent();
  const lab = page.getByRole('region', { name: 'Can a receipt be changed unnoticed?' });
  const passportLab = lab.locator('.passport-tamper');
  await expect(passportLab).toContainText('Can a passport be changed unnoticed?');
  for (const [label, caught] of [['Change one estimate in the receipt', 'Mathematical receipt'], ['Inflate the deadline probability', 'Forecast claims'], ['Weaken a theorem statement', 'Formal proof references']] as const) {
    await passportLab.getByLabel('Change to make').selectOption({ label });
    await passportLab.getByRole('button', { name: 'Run passport tamper test' }).click();
    await expect(passportLab.getByRole('status').filter({ hasText: 'The verifier rejected the changed copy even though its digests agreed' })).toContainText(caught);
    await expect(passportLab.locator('.integrity-tampered')).toHaveCount(1);
  }
  expect(await panel(page).getByTestId('passport-summary').locator('code').textContent()).toBe(root);
  await passportLab.getByLabel('Change to make').selectOption({ label: 'Edit an audit event' });
  await passportLab.getByRole('button', { name: 'Run passport tamper test' }).click();
  await expect(passportLab).toContainText('nothing of that kind to change');
});

test('the Evidence Inspector offers the same passport panel', async ({ page }) => {
  await trust(page); await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const drawer = page.getByRole('dialog', { name: 'Evidence Inspector' });
  await expect(drawer.getByRole('region', { name: 'Decision Passport' })).toContainText('Evidence you can check anywhere');
  await drawer.getByRole('button', { name: 'Create passport' }).click(); await expect(drawer.getByTestId('passport-summary')).toContainText('Mathematical receipt');
  await expect(drawer.getByRole('region', { name: 'Temporal Verification' })).toBeVisible(); await expect(drawer.getByRole('region', { name: 'Formal Assurance' })).toContainText('16 kernel-checked model theorems');
});

test('is readable in every theme and fits a phone', async ({ page }) => {
  test.setTimeout(120_000); await trust(page); await panel(page).getByRole('button', { name: 'Create passport' }).click(); await importText(page, sample('tampered-receipt'));
  await expect(panel(page).getByTestId('passport-result')).toBeVisible();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  for (const theme of ['Professional Light', 'Obsidian Dark', 'Midnight Navy', 'High Contrast']) {
    await open(page, 'Settings'); await settings.getByRole('radio', { name: theme, exact: true }).check(); await settings.getByRole('group', { name: 'Motion' }).getByRole('radio', { name: 'Off', exact: true }).check(); await page.keyboard.press('Escape'); await page.mouse.move(700, 5);
    expect((await measureContrast(page)).findings, theme).toEqual([]);
  }
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => { const pane = document.querySelector('.workspace-scroll')!; return Math.max(document.documentElement.scrollWidth - innerWidth, pane.scrollWidth - pane.clientWidth); }), String(width)).toBeLessThanOrEqual(1);
  }
});
