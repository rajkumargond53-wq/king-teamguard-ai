import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open, populate, start } from '../capture/pages';

const sample = (name: string) => readFileSync(fileURLToPath(new URL(`../../../verifier/samples/passport-${name}.json`, import.meta.url)));
const twin = (page: Page) => page.getByTestId('decision-twin');
const files = (page: Page, list: Array<{ name: string; buffer: Buffer }>) => twin(page).getByLabel('Evidence files').setInputFiles(list.map((item) => ({ ...item, mimeType: 'application/json' })));

async function trust(page: Page) { await start(page); await populate(page); await open(page, 'Decision DNA & Trust Center'); }

test('builds a timeline from opened files, uses only accepted ones and stores nothing', async ({ page }) => {
  await trust(page);
  await expect(twin(page)).toContainText('Offline, nothing stored');
  await files(page, [{ name: 'passport-valid.json', buffer: sample('valid') }, { name: 'passport-tampered-receipt.json', buffer: sample('tampered-receipt') }]);
  await expect(twin(page).getByRole('heading', { name: 'Decision timeline' })).toBeVisible({ timeout: 20_000 });
  await expect(twin(page).getByTestId('twin-files')).toContainText('passport-tampered-receipt.json: passport, not used (REJECTED)');
  await expect(twin(page).getByTestId('twin-timeline')).toContainText('Decision record (Passport)');
  await expect(twin(page).getByTestId('twin-trajectory')).toContainText('2026-12-12');
  await expect(twin(page).getByTestId('twin-statements')).toContainText('does not authorize any change');
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => /twin|passport|receipt/i.test(key)))).toEqual([]);
});

test('shows hostile file names as text and refuses an oversized file before reading it', async ({ page }) => {
  await trust(page);
  await files(page, [{ name: '<img src=x onerror="window.__owned=1">.json', buffer: Buffer.from('{"hello":1}') }]);
  await expect(twin(page).getByRole('heading', { name: 'No file was accepted' })).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => (window as unknown as { __owned?: number }).__owned)).toBeUndefined();
  await files(page, [{ name: 'big.json', buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 32) }]);
  await expect(twin(page).getByRole('alert')).toContainText('Nothing was read.');
  await expect(twin(page).getByTestId('twin-files')).toHaveCount(0);
});
