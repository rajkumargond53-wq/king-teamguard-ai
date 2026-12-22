import { expect, test, type Page } from '@playwright/test';
import { open, populate, start, tab } from '../capture/pages';
import { measureContrast } from './contrast';

const accents = ['Royal Indigo', 'Ocean Blue', 'Emerald Teal', 'Amethyst Violet', 'Cyan', 'Graphite'];
const modes = [['Professional Light', 'light'], ['Obsidian Dark', 'dark'], ['Midnight Navy', 'midnight'], ['High Contrast', 'contrast']] as const;
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
const pick = (page: Page, group: string, name: string) => settings(page).getByRole('group', { name: group }).getByRole('radio', { name, exact: true }).check();
const token = (page: Page, name: string) => page.evaluate((key) => getComputedStyle(document.documentElement).getPropertyValue(key).trim(), name);
const scrollWidth = (page: Page) => page.evaluate(() => { const pane = document.querySelector('.workspace-scroll')!; return Math.max(document.documentElement.scrollWidth - innerWidth, pane.scrollWidth - pane.clientWidth); });

for (const [name, id] of modes) test(`${name} keeps every text readable with all six accents`, async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 900 }); await start(page); await populate(page);
  const status: string[] = []; let checked = 0; let lowest = 21;
  for (const accent of accents) {
    await open(page, 'Settings'); await pick(page, 'Theme', name); await pick(page, 'Accent', accent); await pick(page, 'Motion', 'Off');
    await expect(page.locator('html')).toHaveAttribute('data-appearance', id);
    status.push(await Promise.all(['--critical', '--warning', '--positive'].map((key) => token(page, key))).then((all) => all.join()));
    const inspect = async (where: string) => { const result = await measureContrast(page); checked += result.checked; lowest = Math.min(lowest, result.lowest); expect(result.findings, `${accent}, ${where}`).toEqual([]); };
    await inspect('settings');
    await page.keyboard.press('Escape');
    for (const workspace of ['Executive Command Center', 'Decision Lab', 'Governance & Execution', 'Decision DNA & Trust Center']) { await open(page, workspace); await page.mouse.move(700, 5); await inspect(workspace); }
  }
  // A status color never follows the accent.
  expect(new Set(status).size).toBe(1);
  test.info().annotations.push({ type: 'contrast', description: `${name}: ${checked} texts, lowest ${lowest}:1` }); console.log(`CONTRAST ${name}: ${checked} texts, lowest ${lowest}:1`);
});

test('the app follows the Jira theme, and uses the light one when Jira reports none', async ({ page }) => {
  await page.addInitScript(() => { window.__FORGE_TEST_THEME__ = async () => { document.documentElement.setAttribute('data-color-mode', 'dark'); document.documentElement.setAttribute('data-theme', 'dark:dark light:light'); }; });
  await start(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-appearance', 'dark');
  // Jira owns this attribute now, so the app leaves its value alone.
  await expect(html).toHaveAttribute('data-theme', 'dark:dark light:light');
  await page.evaluate(() => document.documentElement.setAttribute('data-color-mode', 'light'));
  await expect(html).toHaveAttribute('data-appearance', 'light');
  await open(page, 'Settings'); await pick(page, 'Theme', 'Midnight Navy');
  await page.evaluate(() => document.documentElement.setAttribute('data-color-mode', 'dark'));
  await expect(html).toHaveAttribute('data-appearance', 'midnight');
});

test('without a host theme the default is the light palette, and Settings says so', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' }); await start(page);
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'light');
  await open(page, 'Settings'); await expect(settings(page)).toContainText('Jira reported no theme here');
  await pick(page, 'Theme', 'System Auto'); await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark');
  await page.emulateMedia({ colorScheme: 'light' }); await expect(page.locator('html')).toHaveAttribute('data-appearance', 'light');
  await page.emulateMedia({ contrast: 'more' }); await expect(page.locator('html')).toHaveAttribute('data-appearance', 'contrast');
});

test('each layout setting changes the page, survives a reload and keeps the analysis', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 }); await start(page); await populate(page);
  await open(page, 'Executive Command Center');
  const panel = page.locator('.brief-panel'); const measure = () => panel.evaluate((node) => ({ pad: parseFloat(getComputedStyle(node).paddingTop), text: parseFloat(getComputedStyle(node.querySelector('.brief-copy p')!).fontSize) }));
  const seen: Record<string, { pad: number; text: number }> = {};
  for (const [group, name] of [['Density', 'Compact'], ['Density', 'Spacious'], ['Density', 'Comfortable'], ['Text size', 'Small'], ['Text size', 'Large']]) { await open(page, 'Settings'); await pick(page, group, name); await page.keyboard.press('Escape'); seen[name] = await measure(); }
  expect(seen.Compact.pad).toBeLessThan(seen.Comfortable.pad); expect(seen.Comfortable.pad).toBeLessThan(seen.Spacious.pad);
  expect(seen.Small.text).toBeLessThan(seen.Comfortable.text); expect(seen.Comfortable.text).toBeLessThan(seen.Large.text);
  // Executive folds the detail. The verdict and the evidence strip stay.
  await open(page, 'Settings'); await pick(page, 'Analytics view', 'Executive'); await pick(page, 'Sidebar', 'Compact'); await pick(page, 'Motion', 'Off'); await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Signals worth a closer look' })).toBeHidden();
  await expect(page.getByRole('region', { name: 'Forecast verdict' })).toBeVisible(); await expect(page.getByLabel('Analysis evidence')).toBeVisible();
  await page.getByText(/^Project detail/).click(); await expect(page.getByRole('heading', { name: 'Signals worth a closer look' })).toBeVisible();
  expect((await page.locator('.sidebar').boundingBox())!.width).toBeLessThan(90);
  expect(await page.locator('.button').first().evaluate((node) => getComputedStyle(node).transitionDuration)).toBe('0s');
  // The result, the plan and the checked receipt were never touched.
  await expect(page.locator('.kpi-grid')).toContainText('77.1%');
  await open(page, 'Decision DNA & Trust Center'); await expect(page.getByText('Receipt verified', { exact: true })).toBeVisible();
  await page.reload();
  const html = page.locator('html'); await expect(html).toHaveAttribute('data-type', 'large'); await expect(html).toHaveAttribute('data-motion', 'off'); await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
});

for (const width of [320, 390, 480, 640, 737, 768, 900, 1024, 1280, 1440]) test(`every workspace and dialog fits ${width}px, also at the largest settings`, async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width, height: 800 }); await start(page); await populate(page);
  const visit = async () => {
    for (const workspace of ['Executive Command Center', 'Decision Lab', 'Governance & Execution', 'Decision DNA & Trust Center']) {
      await open(page, workspace); expect(await scrollWidth(page), workspace).toBeLessThanOrEqual(0);
      if (workspace === 'Decision Lab') for (const view of ['Schedule model', 'Release Rescue', 'What-if', 'History & accuracy', 'Cross-project']) { await tab(page, view); expect(await scrollWidth(page), view).toBeLessThanOrEqual(0); }
      if (workspace === 'Executive Command Center') for (const view of ['Decision brief', 'Overview']) { await tab(page, view); expect(await scrollWidth(page), view).toBeLessThanOrEqual(0); }
    }
    for (const [tool, title] of [['Settings', 'Settings'], ['Guide', 'Guide'], ['Activity history', 'Activity history']]) {
      await open(page, tool); await fits(title); await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: 'Command palette' }).click(); await fits('Command palette'); await page.keyboard.press('Escape');
    await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click(); await fits('Evidence Inspector'); await page.keyboard.press('Escape');
  };
  const fits = async (title: string) => {
    const dialog = page.getByRole('dialog', { name: title }); await expect(dialog).toBeVisible();
    await expect.poll(() => dialog.evaluate((node) => { const box = node.getBoundingClientRect(); return box.left >= -0.5 && box.right <= innerWidth + 0.5 && box.top >= -0.5 && box.bottom <= innerHeight + 0.5; }), title).toBe(true);
    expect(await dialog.locator('.dialog-body').evaluate((node) => node.scrollWidth - node.clientWidth), title).toBeLessThanOrEqual(0);
  };
  await visit();
  await open(page, 'Settings'); await pick(page, 'Text size', 'Large'); await pick(page, 'Density', 'Spacious'); await pick(page, 'Sidebar', 'Expanded'); await page.keyboard.press('Escape');
  await visit();
});

test('a device that asks for less motion wins, and forced colors keep the selected states visible', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' }); await start(page); await expect(page.locator('.kpi-grid')).toBeVisible();
  const seconds = await page.locator('button, .nav-item, .dialog').evaluateAll((nodes) => Math.max(...nodes.map((node) => Math.max(parseFloat(getComputedStyle(node).transitionDuration), parseFloat(getComputedStyle(node).animationDuration)))));
  expect(seconds).toBeLessThanOrEqual(0.001);
  expect(await page.locator('.nav-item.active').evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid');
  await open(page, 'Settings'); expect(await page.locator('.choice:has(input:checked)').first().evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid');
});

test('the appearance settings work with the keyboard alone and keep a visible focus', async ({ page }) => {
  await start(page); await expect(page.locator('.kpi-grid')).toBeVisible(); await page.locator('#workspace-sidebar').getByRole('button', { name: 'Settings' }).focus(); await page.keyboard.press('Enter');
  const reach = async (name: string) => { for (let index = 0; index < 60; index += 1) { if (await settings(page).getByRole('radio', { name, exact: true }).evaluate((node) => node === document.activeElement)) return; await page.keyboard.press('Tab'); } throw new Error(`${name} was not reached with Tab.`); };
  await reach('Match Jira Theme'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark');
  expect(await page.locator('.choice:has(input:focus-visible)').evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid');
  await reach('Royal Indigo'); await page.keyboard.press('ArrowRight'); await expect(page.locator('html')).toHaveAttribute('data-accent', 'blue');
  await page.keyboard.press('Escape'); await expect(page.locator('#workspace-sidebar').getByRole('button', { name: 'Settings' })).toBeFocused();
});
