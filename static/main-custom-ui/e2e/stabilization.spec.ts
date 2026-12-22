import { expect, test, type Page } from '@playwright/test';
import { open, populate, start, tab } from '../capture/pages';

const look = (type: string, density: string) => ({ 'teamguard-preferences': JSON.stringify({ type, density }) });
/** Header controls that reach past the visible area. The shell hides overflow, so a scroll width cannot show this. */
const cutOff = (page: Page) => page.locator('.topbar :is(button, .source-pill, .status-pill):visible').evaluateAll((nodes) => nodes.flatMap((node) => {
  const box = node.getBoundingClientRect(); const bar = node.closest('.topbar')!.getBoundingClientRect();
  return box.left < bar.left - 0.5 || box.right > Math.min(bar.right, innerWidth) + 0.5 || box.bottom > bar.bottom + 0.5 || box.width < 24 ? [`${node.getAttribute('aria-label') ?? node.textContent} ${Math.round(box.left)}-${Math.round(box.right)}`] : [];
}));

for (const width of [320, 360, 390, 480, 640, 641, 700, 900, 901, 1024]) test(`no header control is cut off at ${width}px, at any text size or density`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await start(page); await expect(page.locator('.kpi-grid')).toBeVisible();
  const check = async (mode: string) => {
    for (const type of ['small', 'standard', 'large']) for (const density of ['compact', 'comfortable', 'spacious']) {
      await page.evaluate(([size, space]) => { document.documentElement.dataset.type = size; document.documentElement.dataset.density = space; }, [type, density]);
      expect(await cutOff(page), `${mode}, ${type}, ${density}`).toEqual([]);
    }
  };
  await check('Jira data');
  await open(page, 'Scenario Lab'); await expect(page.getByText('SYNTHETIC SCENARIO', { exact: true })).toBeVisible();
  await check('scenario');
  // The control that used to disappear can be used.
  const before = await page.locator('html').getAttribute('data-appearance');
  await page.getByRole('button', { name: /^Switch to (light|dark) theme$/ }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-appearance', before!);
});

test('project search starts empty and focused each time, and shows every project again', async ({ page }) => {
  await start(page); await expect(page.locator('.kpi-grid')).toBeVisible();
  const opener = page.locator('.project-picker'); const picker = page.getByRole('dialog', { name: 'Choose Jira projects' }); const field = picker.getByLabel('Search projects');
  await opener.click(); await expect(field).toBeFocused(); const all = await picker.getByRole('checkbox').count(); expect(all).toBeGreaterThan(2);
  await page.keyboard.type('beta'); await expect(picker.getByRole('checkbox')).toHaveCount(1);
  // Choosing a project keeps the search and the focus where the person is working.
  await picker.getByRole('checkbox').check(); await expect(field).toHaveValue('beta'); await expect(picker.getByRole('checkbox')).toBeFocused();
  await page.keyboard.press('Escape'); await expect(opener).toBeFocused();
  await page.keyboard.press('Enter'); await expect(field).toBeFocused(); await expect(field).toHaveValue(''); await expect(picker.getByRole('checkbox')).toHaveCount(all);
  // A search in Jira replaces the loaded list, so the next opening reads the full one again.
  await page.keyboard.type('beta'); await page.keyboard.press('Enter'); await expect(picker.getByRole('button', { name: 'Search Jira' })).toBeEnabled();
  await page.keyboard.press('Escape'); await opener.click(); await expect(field).toHaveValue(''); await expect(picker.getByRole('checkbox')).toHaveCount(all);
  await expect(picker.getByRole('checkbox', { name: /BETA/ })).toBeChecked();
});

for (const width of [320, 390, 640]) test(`the active tab is always in view at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await start(page, {}, look('large', 'spacious')); await expect(page.locator('.kpi-grid')).toBeVisible();
  const inView = (name: string) => expect.poll(() => page.getByRole('tab', { name }).evaluate((node) => { const box = node.getBoundingClientRect(); const strip = node.parentElement!.getBoundingClientRect(); return box.left >= strip.left - 1 && box.right <= strip.right + 1; }), name).toBe(true);
  // Opened from elsewhere, so no click has scrolled the tab into view.
  for (const [find, name] of [['cross', 'Cross-project'], ['schedule', 'Schedule model'], ['history', 'History & accuracy']]) {
    await page.keyboard.press('ControlOrMeta+k'); await page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox').fill(find); await page.getByRole('option', { name: new RegExp(name) }).first().click();
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true'); await inView(name);
  }
  // It stays in view after leaving the workspace, with the arrow keys and in a narrower window.
  await open(page, 'Governance & Execution'); await open(page, 'Decision Lab'); await inView('History & accuracy');
  await page.getByRole('tab', { name: 'History & accuracy' }).focus(); await page.keyboard.press('ArrowRight'); await inView('Cross-project');
  await page.setViewportSize({ width: 320, height: 700 }); await inView('Cross-project');
});

test('a chart scale is described only when something is drawn on it', async ({ page }) => {
  await start(page); await expect(page.locator('.kpi-grid')).toBeVisible(); await open(page, 'Decision Lab'); await tab(page, 'History & accuracy');
  await page.getByRole('button', { name: 'Read history' }).click();
  const chart = page.getByRole('figure').filter({ hasText: 'Range of each forecast' }); await expect(chart.getByText('Withheld')).toHaveCount(3);
  await expect(chart).not.toContainText('The scale starts at zero'); await expect(chart.locator('.chart-legend')).toHaveCount(0);
  await populate(page); await tab(page, 'History & accuracy'); await page.getByRole('button', { name: /^Read history/ }).click();
  await expect(chart).toContainText('The scale starts at zero and ends at 141.0'); await expect(chart.locator('.chart-legend')).toBeVisible();
});
