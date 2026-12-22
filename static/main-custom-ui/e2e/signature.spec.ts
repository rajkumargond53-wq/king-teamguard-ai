import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open, populate, start } from '../capture/pages';
import { measureContrast } from './contrast';

const sample = (name: string) => readFileSync(fileURLToPath(new URL(`../../../verifier/samples/${name}.json`, import.meta.url)), 'utf8');
const verifierUrl = new URL('../../../verifier/dist/king-verify.html', import.meta.url).href;
const panel = (page: Page) => page.getByRole('region', { name: 'Evidence you can check anywhere' });

async function trust(page: Page) { await start(page); await populate(page); await open(page, 'Decision DNA & Trust Center'); }
async function check(page: Page, passport: string, trustStore: string | null, extra: { tenant?: string; require?: boolean } = {}) {
  const p = panel(page); const settings = p.getByTestId('passport-signature-settings'); if (!(await settings.evaluate((element) => (element as HTMLDetailsElement).open))) await settings.locator('summary').click();
  await p.getByLabel('Trust store text').fill(trustStore ?? ''); await p.getByLabel('Expected tenant').fill(extra.tenant ?? 'tenant-fixture');
  const box = p.getByRole('checkbox', { name: /Reject a passport with no signature/ }); if ((await box.isChecked()) !== !!extra.require) await box.click();
  await p.getByLabel('Or paste its text').fill(passport); await p.getByRole('button', { name: 'Verify pasted passport' }).click();
  return p.getByTestId('passport-result');
}

test('the app tells a trusted signer from a valid signature by an unknown key, and neither from authorization', async ({ page }) => {
  test.setTimeout(300_000); await trust(page);
  let result = await check(page, sample('passport-signed'), sample('trust-store-sample'));
  await expect(result.getByTestId('passport-authenticity')).toContainText('Trusted signer verified: ML-DSA-65 key');
  await expect(result).toContainText('Signature (ML-DSA)'); await expect(result).toContainText('Execution authorization'); await expect(result).toContainText('Not established. A passport records history; the server decides live.');
  await expect(result).toContainText('Accepted with limits');
  // No trust store: the signature is valid and the signer is not established.
  result = await check(page, sample('passport-signed'), null);
  await expect(result.getByTestId('passport-authenticity')).toContainText('Not established. The ML-DSA-65 signature is valid for the key in the file'); await expect(result.getByTestId('passport-authenticity')).toContainText('no trust store you supplied vouches');
  // A key nobody trusts signs honest content: content checks pass, signer is not established.
  result = await check(page, sample('passport-signed-by-untrusted-key'), sample('trust-store-sample'));
  await expect(result.getByTestId('passport-authenticity')).toContainText('Not established'); await expect(result).toContainText('Accepted with limits');
  // The same, with forged content re-sealed.
  result = await check(page, sample('passport-forged-signed-by-untrusted-key'), sample('trust-store-sample')); await expect(result).toContainText('Rejected'); await expect(result).toContainText('FORECAST_DIFFERS');
  // Altered signature, forged re-sealed content with the old signature, revoked key, wrong tenant, stripped signature.
  result = await check(page, sample('passport-signed-bitflip'), sample('trust-store-sample')); await expect(result).toContainText('SIGNATURE_INVALID');
  result = await check(page, sample('passport-signed-forged-content'), sample('trust-store-sample')); await expect(result).toContainText('STATEMENT_DIFFERS');
  result = await check(page, sample('passport-signed'), sample('trust-store-revoked')); await expect(result).toContainText('KEY_REVOKED'); await expect(result).toContainText('Rejected');
  result = await check(page, sample('passport-signed'), sample('trust-store-sample'), { tenant: 'tenant-other' }); await expect(result).toContainText('TENANT_MISMATCH');
  const stripped = JSON.parse(sample('passport-signed')); delete stripped.signature;
  result = await check(page, JSON.stringify(stripped), sample('trust-store-sample'), { require: true }); await expect(result).toContainText('SIGNATURE_REQUIRED'); await expect(result).toContainText('Rejected');
  // An unsigned passport is judged exactly as before.
  result = await check(page, sample('passport-valid'), null); await expect(result.getByTestId('passport-authenticity')).toHaveText('Not established. The passport is not signed.');
});

test('a malformed or oversized trust store stops the check and a hostile label is only text', async ({ page }) => {
  // Two full Passport checks in a dev-mode page take about 27 s, near the 30 s default; the Tamper Lab test below uses the same limit.
  test.setTimeout(180_000); await trust(page); let result = await check(page, sample('passport-signed'), '{ not json');
  await expect(panel(page)).toContainText('The trust store cannot be used: The trust store is not valid JSON.'); await expect(result).toHaveCount(0);
  const hostile = JSON.parse(sample('trust-store-sample')); hostile.keys[0].label = '<img src=x onerror="window.__owned=1">';
  result = await check(page, sample('passport-signed'), JSON.stringify(hostile));
  await expect(result.getByTestId('passport-authenticity')).toContainText('Trusted signer verified');
  expect(await page.evaluate(() => (window as unknown as { __owned?: number }).__owned)).toBeUndefined();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })); expect(stored).not.toMatch(/ML-DSA|king-trust-store|signature/);
});

test('the Tamper Lab rejects each forgery of a signed sample and holds no private key', async ({ page }) => {
  test.setTimeout(180_000); await trust(page); await panel(page).getByRole('button', { name: 'Create passport' }).click(); await expect(panel(page).getByTestId('passport-summary')).toBeVisible();
  const lab = page.getByTestId('signature-lab'); await lab.scrollIntoViewIfNeeded(); await expect(lab).toContainText('cannot sign');
  for (const [label, code] of [['Flip one bit of the signature', 'SIGNATURE_INVALID'], ['Edit the content and re-seal the digests, keeping the signature', 'STATEMENT_DIFFERS'], ['Claim a weaker algorithm (ML-DSA-44)', 'ALGORITHM_UNSUPPORTED|KEY_MALFORMED|ALGORITHM_BELOW'],
    ["Replace the signer's public key with another key", 'KEY_ID_MISMATCH'], ['Remove the signature (verifier requires one)', 'SIGNATURE_REQUIRED'], ['Verify against a trust store where the key is revoked', 'KEY_REVOKED'], ['Verify as another tenant', 'TENANT_MISMATCH']] as const) {
    await lab.getByLabel('Forgery to try').selectOption({ label }); await lab.getByRole('button', { name: 'Run signature tamper test' }).click();
    await expect(lab.getByRole('status').filter({ hasText: 'The verifier rejected the changed copy' })).toContainText(new RegExp(code));
    await expect(lab.locator('.integrity-tampered')).toHaveCount(1); await expect(lab.locator('.integrity-verified')).toHaveCount(2);
  }
  const html = await page.content(); expect(html).not.toMatch(/king-private-key|\.kingkey/);
});

test('the offline verifier page checks signatures with a trust store and never trusts a key for being in the file', async ({ page }) => {
  test.setTimeout(120_000); await page.goto(verifierUrl);
  const run = async (passport: string, store: string, opts: { tenant?: string; require?: boolean } = {}) => {
    await page.locator('#trust').fill(store); await page.locator('#expect-tenant').fill(opts.tenant ?? 'tenant-fixture');
    if ((await page.locator('#require-signature').isChecked()) !== !!opts.require) await page.locator('#require-signature').click();
    await page.locator('#paste').fill(passport); await page.locator('#paste-run').click(); await expect(page.locator('#status')).toHaveText(''); return page.locator('#full');
  };
  await page.locator('details').filter({ hasText: 'Full text report' }).locator('summary').click();
  let full = await run(sample('passport-signed'), sample('trust-store-sample')); await expect(full).toContainText('TRUSTED SIGNER VERIFIED (ML-DSA-65'); await expect(page.locator('#verdict')).toHaveText('ACCEPTED WITH LIMITS');
  full = await run(sample('passport-signed'), ''); await expect(full).toContainText('NOT ESTABLISHED (the ML-DSA-65 signature is valid for the key in the file'); await expect(full).toContainText('no trust store vouches');
  full = await run(sample('passport-signed-bitflip'), sample('trust-store-sample')); await expect(full).toContainText('SIGNATURE_INVALID'); await expect(page.locator('#verdict')).toHaveText('REJECTED');
  full = await run(sample('passport-signed-forged-content'), sample('trust-store-sample')); await expect(full).toContainText('STATEMENT_DIFFERS');
  full = await run(sample('passport-signed'), sample('trust-store-revoked')); await expect(full).toContainText('KEY_REVOKED');
  const stripped = JSON.parse(sample('passport-signed')); delete stripped.signature; full = await run(JSON.stringify(stripped), sample('trust-store-sample'), { require: true }); await expect(full).toContainText('SIGNATURE_REQUIRED');
  await page.locator('#trust').fill('{'); await page.locator('#paste').fill(sample('passport-signed')); await page.locator('#paste-run').click(); await expect(page.locator('#status')).toContainText('The trust store cannot be used');
  const requests: string[] = []; page.on('request', (request) => { if (!request.url().startsWith('file:') && !request.url().startsWith('data:')) requests.push(request.url()); });
  await page.locator('#trust').fill(sample('trust-store-sample')); await page.locator('#paste-run').click(); expect(requests).toEqual([]);
});

test('the offline verifier page rejects an untrusted signer when a trusted signer is required', async ({ page }) => {
  test.setTimeout(120_000); await page.goto(verifierUrl);
  await page.locator('details').filter({ hasText: 'Full text report' }).locator('summary').click();
  const run = async (passport: string, store: string, strict: boolean) => {
    await page.locator('#trust').fill(store); await page.locator('#expect-tenant').fill('tenant-fixture');
    if ((await page.locator('#require-trusted-signer').isChecked()) !== strict) await page.locator('#require-trusted-signer').click();
    await page.locator('#paste').fill(passport); await page.locator('#paste-run').click();
  };
  // Without the requirement the verdict is unchanged; with it, the same valid-but-untrusted signature is rejected.
  await run(sample('passport-signed-by-untrusted-key'), sample('trust-store-sample'), false); await expect(page.locator('#verdict')).toHaveText('ACCEPTED WITH LIMITS');
  await run(sample('passport-signed-by-untrusted-key'), sample('trust-store-sample'), true); await expect(page.locator('#verdict')).toHaveText('REJECTED');
  await expect(page.locator('#full')).toContainText('SIGNER_NOT_TRUSTED'); await expect(page.locator('#full')).toContainText('accepted under this policy: NO');
  await run(sample('passport-signed'), sample('trust-store-sample'), true); await expect(page.locator('#verdict')).toHaveText('ACCEPTED WITH LIMITS'); await expect(page.locator('#full')).toContainText('accepted under this policy: yes');
  await run(sample('passport-signed'), '', true); await expect(page.locator('#status')).toHaveText('A trusted signer was required, but no trust store was given.');
});

test('the signature settings fit narrow screens and are readable', async ({ page }) => {
  test.setTimeout(90_000); await trust(page); const p = panel(page); await p.getByText('Signature trust (optional)').click();
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 }); await expect(p.getByLabel('Trust store text')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
  expect((await measureContrast(page)).findings).toEqual([]);
});
