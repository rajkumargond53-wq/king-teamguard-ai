// Hosted Digital Twin acceptance on Development 4.8.0 through CDP.
// Reads no cookies, storage values or tokens; prints URLs without their query strings.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const REPO = '<local-home>/Desktop/KING-TeamGuard-AI/KING-TeamGuard-AI-2';
const require = createRequire(`${REPO}/static/main-custom-ui/package.json`);
const { chromium } = require('playwright-core');
const OUT = `${REPO}/docs/competitive-upgrade/hosted-4.8.0`;
const APP = 'https://one-atlas-iytd.atlassian.net/jira/apps/a8565ed0-6897-4be6-8e19-860b24c956a7/176974b9-2f5e-405f-beab-f6e44a36e3b6';
const file = (path, name) => ({ name: name ?? path.split('/').pop(), mimeType: 'application/json', buffer: readFileSync(`${REPO}/${path}`) });
const VALID = 'verifier/samples/passport-valid.json', TAMPERED = 'verifier/samples/passport-tampered-receipt.json';
const HOSTED = 'static/main-custom-ui/src/quant/fixtures/hosted-dev-4.6.0-decision-assurance-1.2.0.json';
const bare = (url) => url.split('?')[0].split('#')[0];

const results = []; const log = [];
const check = (test, assertion, ok, detail = '') => { results.push({ test, assertion, result: ok ? 'PASS' : 'FAIL', detail }); console.log(`${ok ? 'PASS' : 'FAIL'} [${test}] ${assertion}${detail ? ` — ${detail}` : ''}`); };

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const context = browser.contexts()[0];
const page = await context.newPage();
await page.setViewportSize({ width: 1400, height: 900 });
const appErrors = []; const appRequests = [];
page.on('console', (msg) => { if (msg.type() === 'error') appErrors.push({ at: new Date().toISOString(), source: bare(msg.location().url || ''), text: msg.text().slice(0, 300) }); });
page.on('pageerror', (err) => appErrors.push({ at: new Date().toISOString(), source: 'pageerror', text: String(err).slice(0, 300) }));
let recording = false;
page.on('request', (req) => { if (recording && ['fetch', 'xhr', 'websocket', 'eventsource'].includes(req.resourceType())) appRequests.push({ type: req.resourceType(), method: req.method(), host: new URL(req.url()).host, path: new URL(req.url()).pathname.slice(0, 80), fromApp: req.frame()?.url().includes('cdn.prod.atlassian-dev.net') ?? false }); });

try {
  await page.goto(APP, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(8000);
  if (!bare(page.url()).startsWith(APP)) throw new Error(`Not on the app page; landed on ${new URL(page.url()).host}. Sign-in may be needed.`);
  const frameEl = page.locator('iframe[title^="Embedded app content"]');
  await frameEl.waitFor({ timeout: 60_000 });
  const app = page.frameLocator('iframe[title^="Embedded app content"]');
  const appFrame = await (await frameEl.elementHandle()).contentFrame();
  log.push(`App frame host: ${new URL(appFrame.url()).host}`);

  // Synthetic scenario first, so no Jira data is shown.
  await app.getByRole('button', { name: 'Scenario Lab' }).or(app.getByRole('link', { name: 'Scenario Lab' })).first().click();
  await page.waitForTimeout(3000);
  await app.getByRole('button', { name: 'Decision DNA & Trust Center' }).or(app.getByRole('link', { name: 'Decision DNA & Trust Center' })).first().click();
  const twin = app.getByTestId('decision-twin');
  await twin.waitFor({ timeout: 30_000 });
  await twin.scrollIntoViewIfNeeded();
  check('setup', 'Scenario Lab is active (synthetic data)', await app.getByText('SYNTHETIC SCENARIO').first().isVisible());
  const storageKeys = async () => appFrame.evaluate(() => ({ local: Object.keys(localStorage).sort(), session: Object.keys(sessionStorage).sort() }));
  const keysBefore = await storageKeys();
  await twin.screenshot({ path: `${OUT}/10-hosted-before-file-selection.png` });
  const input = twin.getByLabel('Evidence files');
  const heading = (name) => twin.getByRole('heading', { name, exact: true });
  recording = true;

  // TEST A — genuine and tampered evidence.
  await input.setInputFiles([file(VALID), file(TAMPERED)]);
  await heading('Decision timeline').waitFor({ timeout: 60_000 });
  check('A', 'Decision timeline appears', await heading('Decision timeline').isVisible());
  const filesA = await twin.getByTestId('twin-files').innerText();
  check('A', 'Genuine Passport accepted', filesA.includes('passport-valid.json: passport, accepted.'), filesA.replace(/\n/g, ' | '));
  check('A', 'Tampered Passport rejected and not used', filesA.includes('passport-tampered-receipt.json: passport, not used (REJECTED)'));
  const events = await twin.getByTestId('twin-timeline').locator('li').allInnerTexts();
  check('A', 'Exactly one valid decision record', events.filter((text) => text.includes('Decision record (Passport)')).length === 1 && events.length === 1, events.join(' | ').slice(0, 300));
  const rows = await twin.getByTestId('twin-trajectory').locator('tbody tr').allInnerTexts();
  check('A', 'One forecast dated 2026-12-12 at 100.0%', rows.length === 1 && rows[0].includes('2026-12-12') && rows[0].includes('100.0%'), rows.join(' | '));
  check('A', 'Currency reported as current', (await twin.getByTestId('twin-currency').innerText()).startsWith('Current.'));
  await twin.screenshot({ path: `${OUT}/11-hosted-A-genuine-timeline-tampered-rejected.png` });

  // TEST B — mixed project isolation (also checks that a new selection replaces the old twin).
  await input.setInputFiles([file(VALID), file(HOSTED)]);
  await heading('Files about different projects').waitFor({ timeout: 90_000 });
  check('B', 'Files about different projects are refused', await heading('Files about different projects').isVisible());
  const reasonB = await twin.getByRole('status').locator('p').first().innerText();
  check('B', 'Refusal names both scopes', reasonB.includes('BEN') && reasonB.includes('SYNTH_LAB'), reasonB);
  check('B', 'No combined timeline or forecast table', (await twin.getByTestId('twin-timeline').count()) === 0 && (await twin.getByTestId('twin-trajectory').count()) === 0);
  check('C', 'Stale result cleared: Test A timeline is gone after a new selection', (await heading('Decision timeline').count()) === 0);
  await twin.screenshot({ path: `${OUT}/12-hosted-B-mixed-project-refusal.png` });

  // TEST C — corrupted JSON.
  await input.setInputFiles([{ name: 'corrupted.json', mimeType: 'application/json', buffer: Buffer.from('{"schema":"king-passport-1",') }]);
  await heading('No file was accepted').waitFor({ timeout: 30_000 });
  const filesC1 = await twin.getByTestId('twin-files').innerText();
  check('C', 'Corrupted JSON refused', filesC1.includes('corrupted.json: unrecognized, not used (invalid). The file is not JSON.'), filesC1);
  await twin.screenshot({ path: `${OUT}/13-hosted-C-corrupted-json.png` });

  // Duplicate evidence.
  await input.setInputFiles([file(VALID), file(VALID, 'passport-valid-copy.json')]);
  await heading('Decision timeline').waitFor({ timeout: 60_000 });
  const reasonDup = await twin.getByRole('status').locator('p').first().innerText();
  check('C', 'Duplicate counted once', reasonDup.includes('1 duplicate file was counted once.') && (await twin.getByTestId('twin-timeline').locator('li').count()) === 1, reasonDup);
  await twin.screenshot({ path: `${OUT}/14-hosted-C-duplicate.png` });

  // Hostile file name.
  const hostile = '<img src=x onerror="window.__owned=1">.json';
  await input.setInputFiles([{ name: hostile, mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') }]);
  await heading('No file was accepted').waitFor({ timeout: 30_000 });
  const filesH = await twin.getByTestId('twin-files').innerText();
  const owned = await appFrame.evaluate(() => window.__owned);
  const injected = await appFrame.evaluate(() => document.querySelectorAll('[data-testid="decision-twin"] img').length);
  check('C', 'Hostile file name shown as plain text, not executed', filesH.includes(hostile) && owned === undefined && injected === 0, `owned=${owned} imgs=${injected}`);
  await twin.screenshot({ path: `${OUT}/15-hosted-C-hostile-filename.png` });

  // More than 12 files.
  await input.setInputFiles([file(VALID), file(TAMPERED)]);
  await heading('Decision timeline').waitFor({ timeout: 60_000 });
  await input.setInputFiles(Array.from({ length: 13 }, (_, i) => file(VALID, `copy-${i + 1}.json`)));
  const alert = twin.getByRole('alert');
  await alert.waitFor({ timeout: 15_000 });
  const alertText = await alert.innerText();
  check('C', 'More than 12 files refused as a whole, nothing read', alertText.includes('at most 12 files') && alertText.includes('You chose 13 files') && alertText.includes('Nothing was read.'), alertText);
  check('C', 'No silent truncation and the earlier twin is cleared', (await twin.getByTestId('twin-files').count()) === 0 && (await heading('Decision timeline').count()) === 0);
  await twin.screenshot({ path: `${OUT}/16-hosted-C-too-many-files.png` });

  // Input reset: the same file can be chosen again after a refusal.
  await input.setInputFiles([file(VALID)]);
  await heading('Decision timeline').waitFor({ timeout: 60_000 });
  check('C', 'Input resets: the same file opens again after a refusal', (await twin.getByRole('alert').count()) === 0 && await heading('Decision timeline').isVisible());
  recording = false;

  // Storage and network attributable to the twin.
  const keysAfter = await storageKeys();
  check('C', 'No new localStorage or sessionStorage keys', JSON.stringify(keysBefore) === JSON.stringify(keysAfter), `local ${keysAfter.local.length} keys, session ${keysAfter.session.length} keys (names compared, values not read)`);
  const fromApp = appRequests.filter((r) => r.fromApp);
  check('C', 'No network requests from the app frame during the twin tests', fromApp.length === 0, `${fromApp.length} from app frame; ${appRequests.length - fromApp.length} from Jira's own page`);

  // Existing offline verification behaviour (Passport panel), unchanged.
  const passportPanel = app.getByRole('region', { name: 'Evidence you can check anywhere' });
  await passportPanel.scrollIntoViewIfNeeded();
  const verifyPasted = async (path) => {
    await passportPanel.getByLabel('Or paste its text').fill(readFileSync(`${REPO}/${path}`, 'utf8'));
    await passportPanel.getByRole('button', { name: 'Verify pasted passport' }).click();
    const result = passportPanel.getByTestId('passport-result'); await result.waitFor({ timeout: 60_000 }); await page.waitForTimeout(1500);
    return result.innerText();
  };
  const validText = await verifyPasted(VALID);
  check('C', 'Existing Passport verifier still accepts the genuine sample', /ACCEPTED WITH LIMITS|Accepted with limits/i.test(validText), validText.split('\n')[0]);
  await passportPanel.getByTestId('passport-result').screenshot({ path: `${OUT}/17-hosted-C-passport-verifier-genuine.png` });
  const tamperedText = await verifyPasted(TAMPERED);
  check('C', 'Existing Passport verifier still rejects the tampered sample', /REJECTED|Rejected/i.test(tamperedText), tamperedText.split('\n')[0]);
  await passportPanel.getByTestId('passport-result').screenshot({ path: `${OUT}/18-hosted-C-passport-verifier-tampered.png` });

  const appOnlyErrors = appErrors.filter((e) => e.source.includes('cdn.prod.atlassian-dev.net') || e.source === 'pageerror');
  check('logs', 'No console errors or page errors from the app', appOnlyErrors.length === 0, `${appErrors.length} console errors in total, ${appOnlyErrors.length} from the app`);
  writeFileSync(`${OUT}/hosted-acceptance-4.8.0.json`, JSON.stringify({ deployment: { environment: 'development', version: '4.8.0', commit: '5cd93ee75d0d85f7a472d0c85255899b0f20b432' }, ranAt: new Date().toISOString(), method: 'Playwright connectOverCDP to a temporary signed-in Chrome profile; files set with setInputFiles inside the Forge frame', results, consoleErrors: appErrors, requestsDuringTwinTests: appRequests, notes: log }, null, 2));
} catch (error) {
  console.log(`ERROR ${String(error).slice(0, 400)}`);
  await page.screenshot({ path: `${OUT}/19-hosted-error.png` }).catch(() => {});
  writeFileSync(`${OUT}/hosted-acceptance-4.8.0.json`, JSON.stringify({ deployment: { version: '4.8.0', commit: '5cd93ee75d0d85f7a472d0c85255899b0f20b432' }, error: String(error).slice(0, 400), results, consoleErrors: appErrors }, null, 2));
} finally {
  console.log(`SUMMARY ${results.filter((r) => r.result === 'PASS').length} pass, ${results.filter((r) => r.result === 'FAIL').length} fail`);
  await page.close().catch(() => {});
  await browser.close(); // Disconnects only; the temporary Chrome is closed separately.
}
