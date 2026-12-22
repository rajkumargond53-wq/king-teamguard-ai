import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.locator('#workspace-sidebar').getByRole('button', { name }).click();
}
const rescue = async (page: Page) => { await open(page, 'Decision Lab'); await page.getByRole('tab', { name: 'Release Rescue' }).click(); };

test('scenario recovery inputs never reach live Jira analysis, and live inputs never reach the scenario', async ({ page }) => {
  const sent: any[] = [];
  await installWorkspaceFixture(page, { beforeAnalysis: (payload) => { if (payload?.recovery) sent.push(payload); } });
  await page.goto('/teamguard-dashboard.html');
  await rescue(page);
  const target = page.getByLabel('Required chance of meeting it (%)'); const shorten = page.getByLabel('Finish one task sooner (days)');
  await expect(target).toHaveValue('80'); await expect(shorten).toHaveValue('1');
  await target.fill('66'); await shorten.fill('4'); await page.getByLabel('Approval').selectOption('dual');

  await open(page, 'Scenario Lab');
  await expect(target).toHaveValue('75'); await expect(shorten).toHaveValue('2');
  await expect(page.getByLabel('Approval')).toHaveValue('human');
  await shorten.fill('5'); await page.getByLabel(/Consider overlapping/).uncheck();

  await page.getByRole('button', { name: 'Return to Jira data' }).click();
  await expect(target).toHaveValue('80'); await expect(shorten).toHaveValue('1');
  await expect(page.getByLabel(/Consider overlapping/)).toBeChecked();
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ projectKeys: ['ATLAS'], deadline: null, recovery: { targetProbability: 0.8, shortenDays: 1, allowParallel: true, optionalIssueKeys: [], requiredApproval: 'human' } });
});

test('a scenario that loads late does not replace a project chosen in the meantime', async ({ page }) => {
  let release = () => {};
  await installWorkspaceFixture(page, { beforeAnalysis: () => new Promise<void>((resolve) => { release = resolve; }) });
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Scenario Lab');
  await page.getByRole('button', { name: /project selected/ }).click();
  await page.getByRole('checkbox', { name: /Beta/ }).click();
  release();
  await page.waitForTimeout(300);
  await expect(page.locator('.source-pill')).toHaveText('LIVE JIRA DATA');
});

test('every workspace names both forecasts and shows the same figures', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Scenario Lab');
  await rescue(page);
  await page.getByRole('button', { name: 'Find recovery options' }).click();
  const table = page.getByRole('group', { name: 'Total and remaining forecast' });
  await expect(table.getByRole('columnheader', { name: 'Remaining time to release' })).toBeVisible();
  const expected = await table.innerText();
  expect(expected).toContain('32.7 days'); expect(expected).toContain('40.1%');
  await page.getByRole('tab', { name: 'Schedule model' }).click();
  expect(await table.innerText()).toBe(expected);
  await open(page, 'Executive Command Center');
  expect(await table.innerText()).toBe(expected);
  await page.getByRole('tab', { name: 'Decision brief' }).click();
  expect(await table.innerText()).toBe(expected);
});

// The hosted defect was measured at 737 px. Check both sides of every breakpoint.
for (const width of [320, 390, 560, 640, 641, 660, 680, 700, 720, 737, 760, 780, 800, 820, 840, 860, 880, 900, 901, 940, 1024, 1180, 1181, 1280, 1440, 1920]) {
  test(`KPI labels stay inside their cards at ${width}px`, async ({ page }) => {
    await installWorkspaceFixture(page);
    await page.setViewportSize({ width, height: 760 });
    await page.goto('/teamguard-dashboard.html');
    await open(page, 'Scenario Lab');
    await page.getByRole('button', { name: 'Run analysis' }).click();
    const cards = page.locator('.kpi-grid .metric-card');
    await expect(cards.first()).toContainText('40.1%');
    // The widest value the card can show.
    await cards.first().locator('.metric-value').evaluate((node) => { node.textContent = '100.0%'; });
    const overflow = await page.locator('.metric-card').evaluateAll((nodes) => nodes.flatMap((card) => {
      const box = card.getBoundingClientRect();
      return [...card.children].flatMap((child) => {
        const range = document.createRange(); range.selectNodeContents(child);
        return [...range.getClientRects()].some((text) => text.right > box.right + 0.5 || text.left < box.left - 0.5) ? [child.textContent] : [];
      });
    }));
    expect(overflow).toEqual([]);
    expect(await page.locator('.workspace-scroll').evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  });
}
