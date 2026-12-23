import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

const modules = [
  { name: 'Executive Command Center', marker: (page: Page) => page.getByRole('heading', { name: 'Signals worth a closer look' }) },
  { name: 'Decision Lab', marker: (page: Page) => page.getByRole('region', { name: 'Schedule and dependency analysis' }) },
  { name: 'Governance & Execution', marker: (page: Page) => page.getByRole('region', { name: 'Administrator controlled workflow' }) },
  { name: 'Decision DNA & Trust Center', marker: (page: Page) => page.getByRole('region', { name: 'Evidence lineage' }) },
];

async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'Dashboard navigation' }).getByRole('button', { name }).click();
}

async function switchProject(page: Page, from: string, to: string) {
  await page.getByRole('button', { name: /projects? selected/ }).click();
  await page.getByRole('checkbox', { name: to }).click();
  await page.getByRole('checkbox', { name: from }).click();
  await page.keyboard.press('Escape');
}

for (const viewport of [{ width: 1920, height: 1080 }, { width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 820, height: 1100 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`each workspace renders alone, survives reload and fits ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await installWorkspaceFixture(page);
    await page.goto('/teamguard-dashboard.html');
    await expect(page.getByText('Build settlement service').first()).toBeVisible();
    for (const [index, module] of modules.entries()) {
      if (index) await open(page, module.name);
      for (const reloaded of [false, true]) {
        if (reloaded) await page.reload();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(module.name);
        await expect(page).toHaveTitle(`${module.name} · TeamGuard AI`);
        for (const other of modules) await expect(other.marker(page)).toHaveCount(other === module ? 1 : 0);
        await expect(page.locator('.nav-item[aria-current="page"]')).toHaveAttribute('aria-label', module.name);
      }
      const overflow = await page.evaluate(() => {
        const pane = document.querySelector('.workspace-scroll')!;
        return { document: document.documentElement.scrollWidth - innerWidth, pane: pane.scrollWidth - pane.clientWidth, documentHeight: document.documentElement.scrollHeight - innerHeight };
      });
      expect(overflow.document).toBeLessThanOrEqual(0);
      expect(overflow.pane).toBeLessThanOrEqual(0);
      expect(overflow.documentHeight).toBeLessThanOrEqual(0); // Only the workspace pane scrolls.
    }
  });
}

test('workspaces keep their own scroll position and lab results across navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const calls = await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Decision Lab');
  await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await expect(page.getByLabel('Analysis measurements')).toBeVisible();
  const pane = page.locator('.workspace-scroll');
  await pane.evaluate((element) => { element.scrollTop = 400; });
  await open(page, 'Governance & Execution');
  expect(await pane.evaluate((element) => element.scrollTop)).toBe(0);
  await open(page, 'Decision Lab');
  await expect(page.getByLabel('Analysis measurements')).toHaveCount(1);
  expect(await pane.evaluate((element) => element.scrollTop)).toBe(400);
  expect(calls.filter((call) => call === 'runDecisionAnalysis')).toHaveLength(1);
});

test('nested Decision Lab and Command Center tabs preserve scroll position without jumping to top', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  const pane = page.locator('.workspace-scroll');
  await open(page, 'Decision Lab');
  await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await expect(page.getByLabel('Analysis measurements')).toBeVisible();

  const labTabs = ['Release Rescue', 'Policy Playground', 'Decision intelligence', 'What-if', 'History & accuracy', 'Cross-project', 'Schedule model'];
  for (const label of labTabs) {
    const beforeMax = await pane.evaluate((el) => Math.max(0, el.scrollHeight - el.clientHeight));
    const target = Math.min(260, beforeMax);
    await pane.evaluate((el, y) => { el.scrollTop = y; }, target);
    const prevTop = await pane.evaluate((el) => el.scrollTop);
    await page.getByRole('tab', { name: label }).click();
    await expect(page.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
    const afterMax = await pane.evaluate((el) => Math.max(0, el.scrollHeight - el.clientHeight));
    const afterTop = await pane.evaluate((el) => el.scrollTop);
    expect(afterTop).toBe(Math.min(prevTop, afterMax));
  }

  // Keyboard arrow navigation preserves focus and logical scroll position
  const schedTab = page.getByRole('tab', { name: 'Schedule model' });
  await schedTab.focus();
  await pane.evaluate((el) => { el.scrollTop = Math.min(200, Math.max(0, el.scrollHeight - el.clientHeight)); });
  const keyPrev = await pane.evaluate((el) => el.scrollTop);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Release Rescue' })).toBeFocused();
  const keyMax = await pane.evaluate((el) => Math.max(0, el.scrollHeight - el.clientHeight));
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(Math.min(keyPrev, keyMax));

  // Command Center nested tabs (Overview <-> Decision brief)
  await open(page, 'Executive Command Center');
  const ccMax = await pane.evaluate((el) => Math.max(0, el.scrollHeight - el.clientHeight));
  await pane.evaluate((el, y) => { el.scrollTop = y; }, Math.min(240, ccMax));
  const ccPrev = await pane.evaluate((el) => el.scrollTop);
  await page.getByRole('tab', { name: 'Decision brief' }).click();
  await expect(page.getByRole('tab', { name: 'Decision brief' })).toHaveAttribute('aria-selected', 'true');
  const ccAfterMax = await pane.evaluate((el) => Math.max(0, el.scrollHeight - el.clientHeight));
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(Math.min(ccPrev, ccAfterMax));
});

test('a project switch in another workspace discards the in-flight analysis and re-checks authorization', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let authorized = true;
  const calls = await installWorkspaceFixture(page, {
    authorized: () => authorized,
    beforeAnalysis: (payload) => payload.projectKeys.includes('ATLAS') ? held : undefined,
  });
  await page.goto('/teamguard-dashboard.html');
  await expect(page.getByRole('button', { name: /^Execution authorized until/ })).toBeVisible();
  await open(page, 'Decision Lab');
  await page.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await open(page, 'Governance & Execution');
  authorized = false;
  const statusCalls = calls.filter((call) => call === 'getGovernanceCapabilities').length;
  await switchProject(page, 'Atlas Payments (ATLAS)', 'Beta Onboarding (BETA)');
  await expect(page.getByRole('button', { name: 'Execution disabled' })).toBeVisible();
  expect(calls.filter((call) => call === 'getGovernanceCapabilities').length).toBeGreaterThan(statusCalls);
  await expect(page.getByRole('button', { name: 'Create annotation proposal' })).toBeDisabled();

  release();
  await open(page, 'Decision Lab');
  const run = page.getByRole('button', { name: 'Run quantitative analysis' });
  await expect(run).toBeEnabled();
  await expect(page.getByLabel('Analysis measurements')).toHaveCount(0);
  await run.click();
  await expect(page.getByRole('button', { name: /BETA-1, critical path/ })).toBeVisible();
  await expect(page.getByText('ATLAS-2')).toHaveCount(0);
  // Navigation, analysis and switching never reach a mutating resolver.
  expect(calls.filter((call) => /^(execute|rollback|approve|propose|authorize|configure)/.test(call))).toEqual([]);
});

test('sidebar collapses persistently and the mobile drawer closes with Escape', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  expect((await page.locator('.sidebar').boundingBox())!.width).toBeLessThan(90);

  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole('button', { name: 'Open navigation' });
  const navigation = page.getByRole('navigation', { name: 'Dashboard navigation' });
  await expect(navigation).toBeHidden();
  await menu.click();
  await expect(navigation.getByText('Decision Lab')).toBeVisible();
  await expect(navigation.locator('[aria-current="page"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(menu).toBeFocused();
});

test('an embedded frame that sizes itself from content keeps a usable height', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/teamguard-dashboard.html?demo=1');
  // Reproduce a host that starts small and follows the body height.
  await page.setContent(`<iframe src="${new URL('/teamguard-dashboard.html?demo=1', page.url())}" style="width:1200px;height:150px;border:0"></iframe>`);
  const frame = page.frames()[1];
  await frame.waitForSelector('.workspace-scroll');
  const bodyHeight = () => frame.evaluate(() => document.body.offsetHeight);
  await expect.poll(bodyHeight).toBeGreaterThanOrEqual(560);
  const first = await bodyHeight();
  await page.locator('iframe').evaluate((element, height) => { (element as HTMLElement).style.height = `${height}px`; }, first);
  expect(await bodyHeight()).toBe(first); // Stable, so the host cannot enter a resize loop.
});

test('Command Center shows the same engine results as the Decision Lab and drops them on a project switch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await expect(page.getByText('None for this selection')).toBeVisible();
  await expect(page.getByRole('img', { name: /P50/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Run analysis' }).click();
  const chart = page.getByRole('img', { name: /P50/ });
  const label = await chart.getAttribute('aria-label');
  expect(label).toContain('P50 12.00');
  expect(await chart.locator('.percentile-bar').evaluateAll((bars) => bars.map((bar) => Number(bar.getAttribute('width'))))).toEqual([350, 350, 350]);
  await expect(page.locator('.critical-list li')).toHaveText([/ATLAS-1/, /ATLAS-2/, /ATLAS-5/, /ATLAS-6/]);
  await expect(page.getByRole('heading', { name: 'Protect ATLAS-2' })).toBeVisible();
  await expect(page.getByLabel('Analysis evidence')).toContainText('6 Jira · 0 assumed · 0 missing');
  await open(page, 'Decision Lab');
  await expect(page.getByRole('img', { name: label! })).toBeVisible();
  await open(page, 'Decision DNA & Trust Center');
  await expect(page.locator('.lineage-present')).toHaveCount(3);
  await page.getByRole('button', { name: 'Verify audit integrity' }).click();
  await expect(page.getByText('Audit chain verified')).toBeVisible();

  await open(page, 'Executive Command Center');
  await switchProject(page, 'Atlas Payments (ATLAS)', 'Beta Onboarding (BETA)');
  await expect(page.getByText('Map onboarding journey').first()).toBeVisible();
  await expect(page.getByText('None for this selection')).toBeVisible();
  await expect(page.locator('.critical-list')).toHaveCount(0);
  await expect(page.getByText(/ATLAS-/)).toHaveCount(0);
  expect(calls.filter((call) => call === 'runDecisionAnalysis')).toHaveLength(1);

  // A reload keeps the chosen project, but never a result or an authorization.
  const capabilityChecks = calls.filter((call) => call === 'getGovernanceCapabilities').length;
  await page.reload();
  await expect(page.getByText('Map onboarding journey').first()).toBeVisible();
  await expect(page.getByText('None for this selection')).toBeVisible();
  await expect(page.getByText(/ATLAS-/)).toHaveCount(0);
  expect(calls.filter((call) => call === 'runDecisionAnalysis')).toHaveLength(1);
  expect(calls.filter((call) => call === 'getGovernanceCapabilities').length).toBeGreaterThan(capabilityChecks);
});

test('fresh sites and incomplete evidence get instructions instead of numbers', async ({ page }) => {
  await installWorkspaceFixture(page, { projects: ['EMPTY', 'RAW'] });
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Run analysis' }).click();
  await expect(page.getByRole('heading', { name: 'Estimate 1 issue' })).toBeVisible();
  await expect(page.getByRole('img', { name: /P50/ })).toHaveCount(0);
  await switchProject(page, 'Raw Discovery (RAW)', 'Empty Project (EMPTY)');
  await expect(page.getByRole('heading', { name: 'This project has no issues yet' })).toBeVisible();
  await expect(page.getByText(/No special project key is required/)).toBeVisible();
  await expect(page.getByLabel('Executive project metrics')).toHaveCount(0);
  await open(page, 'Governance & Execution');
  await page.getByText('Setting up governance on a fresh Jira site').click();
  await expect(page.getByText(/creates a project with the exact key/)).toBeVisible();
});

test('wheel input scrolls every workspace inside a cross-origin frame and passes to the host page at the end', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await installWorkspaceFixture(page);
  // Jira embeds the app from another site. localhost and 127.0.0.1 are different
  // sites, so the browser isolates this frame in the same way.
  const host = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<body style="margin:0;height:2400px"><iframe src="http://127.0.0.1:4174/teamguard-dashboard.html" style="display:block;border:0;width:1200px;height:600px"></iframe></body>');
  });
  await new Promise<void>((resolve) => { host.listen(0, '127.0.0.1', resolve); });
  await page.goto(`http://localhost:${(host.address() as AddressInfo).port}/`);
  const frame = page.frameLocator('iframe');
  const pane = frame.locator('.workspace-scroll');
  await expect(frame.getByText('Build settlement service').first()).toBeVisible();
  await page.mouse.move(700, 400);
  for (const module of modules) {
    await frame.getByRole('navigation', { name: 'Dashboard navigation' }).getByRole('button', { name: module.name }).click();
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, 240);
    const range = await pane.evaluate((element) => element.scrollHeight - element.clientHeight);
    expect(range).toBeGreaterThan(0);
    await expect.poll(() => pane.evaluate((element) => Math.round(element.scrollTop))).toBe(Math.min(240, range));
    expect(await page.evaluate(() => scrollY)).toBe(0); // The app scrolls before the host does.
  }
  await pane.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.waitForTimeout(600); // A browser treats an unbroken wheel burst as one gesture.
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  host.close();
});

test('governance steps share one top edge per row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Governance & Execution');
  const tops = await page.locator('.governance-steps > li').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
  expect(tops[1]).toBe(tops[0]);
  expect(tops[3]).toBe(tops[2]);
});

test('project context is named, automatic selection is disclosed and a search never selects or hides', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  const notice = page.getByText('ATLAS was selected automatically because it is the first project Jira returned.');
  await expect(notice).toBeVisible();
  await expect(page.locator('.selection-note')).toBeVisible();
  await expect(page.locator('.selection-note')).toHaveText('ATLAS');

  await page.getByRole('button', { name: '1 project selected' }).click();
  const search = page.getByRole('textbox', { name: 'Search projects' });
  await search.fill('no such project');
  await search.press('Enter');
  await expect(page.getByText('No matching loaded projects.')).toBeVisible();
  await expect(page.getByText('Build settlement service').first()).toBeVisible(); // The loaded project stays.

  await search.fill('');
  await search.press('Enter');
  await page.getByRole('checkbox', { name: 'Atlas Payments (ATLAS)' }).click();
  await expect(notice).toHaveCount(0);
  await search.fill('beta');
  await search.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Beta Onboarding (BETA)' })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Choose projects' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Choose a project to begin' })).toBeVisible();
});

test('a historical receipt verifies and a changed copy fails, using the real verifier', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const calls = await installWorkspaceFixture(page, { projects: ['EDGE'] });
  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Decision DNA & Trust Center');
  const legacy = JSON.parse(readFileSync('src/quant/fixtures/legacy-deadline-receipt.json', 'utf8'));
  const input = page.getByRole('textbox', { name: 'External receipt JSON' });
  await input.fill(JSON.stringify(legacy));
  await page.getByRole('button', { name: 'Verify external receipt' }).click();
  await expect(page.getByText('Receipt verified')).toBeVisible();
  legacy.result.cpm.projectDurationDays += 1;
  await input.fill(JSON.stringify(legacy));
  await expect(page.getByText('Receipt verified')).toHaveCount(0);
  await page.getByRole('button', { name: 'Verify external receipt' }).click();
  await expect(page.getByText('Receipt integrity check failed')).toBeVisible();
  // getAnalysisJobActivation is the background-analysis panel asking, read-only, whether jobs are on.
  expect([...new Set(calls)].sort()).toEqual(['getAnalysisJobActivation', 'getGovernanceCapabilities', 'getIssuePage', 'getProjects', 'runDecisionAnalysis']);
});

// 654, 814 and 974 are app frame widths measured inside Jira.
for (const width of [1440, 1280, 974, 901, 814, 654, 390, 320]) {
  test(`the header shows the whole project key and fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await installWorkspaceFixture(page);
    await page.goto('/teamguard-dashboard.html');
    const note = page.locator('.selection-note');
    await expect(note).toHaveText('ATLAS');
    await expect(page.getByRole('button', { name: 'Execution disabled' })).toBeVisible();
    expect(await note.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    expect(await page.locator('.topbar').evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    const boxes = await page.locator('.topbar button:visible, .topbar .selection-note, .topbar .source-pill').evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map(({ left, right, top, bottom }) => ({ left, right, top, bottom })));
    for (const [index, a] of boxes.entries()) for (const b of boxes.slice(index + 1)) {
      expect(a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).toBe(false); // No overlap.
    }
  });
}
