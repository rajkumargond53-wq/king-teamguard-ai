import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

// Judge Experience (deployed in Development 5.0.0): a three-minute guided path over the existing engines.
// The synthetic scenario is answered by the shipped resolver code through the workspace fixture.

const drawer = (page: Page) => page.getByRole('dialog', { name: 'Judge Experience' });
const step = (page: Page, id: string) => drawer(page).locator(`[data-step="${id}"]`);

/** Records whether the dialog ever entered its closing state, without racing the animation. */
async function watchClosing(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __closing: boolean }).__closing = false;
    new MutationObserver(() => { if (document.querySelector('.modal-backdrop.is-closing')) (window as unknown as { __closing: boolean }).__closing = true; })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
  });
}

test('one click from the welcome card gives a verdict inside the judge drawer, from synthetic data only', async ({ page }) => {
  const calls = await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Start the 3-minute evaluation' }).click();
  await expect(drawer(page)).toBeVisible();
  await expect(step(page, 'verdict').locator('.judge-status')).toHaveText('Done', { timeout: 20_000 });
  await expect(drawer(page).getByText('SYNTHETIC SCENARIO OPEN')).toBeVisible();
  const verdict = drawer(page).locator('.judge-outcome:has(dt:text-is("Verdict")) strong');
  await expect(verdict).toHaveText(/^(GO|AT RISK|NO-GO|INSUFFICIENT EVIDENCE)$/);
  // The drawer repeats the engine's verdict; it does not compute its own.
  await expect(page.locator('.app-shell').getByRole('heading', { name: (await verdict.textContent())! })).toBeAttached();
  await expect(drawer(page).locator('.judge-outcome', { hasText: 'Time to verdict' })).toBeVisible();
  await expect(step(page, 'rescue').locator('.judge-status')).toHaveText('Done');
  expect(calls).not.toContain('runDecisionAnalysis');

  // Verify the receipt in place: the drawer stays open and shows the engine's answer.
  await step(page, 'receipt').getByRole('button', { name: /Verify now/ }).click();
  await expect(step(page, 'receipt').locator('.judge-status')).toHaveText('Done', { timeout: 20_000 });
  await expect(step(page, 'receipt')).toContainText(/Verified|Rejected/);
  expect(calls).not.toContain('runDecisionAnalysis');
});

test('popups animate both opening and closing, and close at once with reduced motion', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Open the 3-minute Judge Experience' }).click();
  await expect(drawer(page)).toBeVisible();
  const opening = await drawer(page).evaluate((el) => getComputedStyle(el).animationName);
  expect(opening).toContain('motion-drawer-in');
  await watchClosing(page);
  await drawer(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __closing: boolean }).__closing)).toBe(true);
  await expect(page.getByRole('button', { name: /Open the Judge Experience:/ })).toBeVisible();

  // Escape on another existing dialog uses the same exit.
  await page.getByRole('button', { name: 'Command palette' }).click();
  await watchClosing(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __closing: boolean }).__closing)).toBe(true);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: /Open the Judge Experience:/ }).click();
  await watchClosing(page);
  await drawer(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __closing: boolean }).__closing)).toBe(false);
});

for (const theme of ['light', 'dark', 'midnight', 'contrast'] as const) {
  test(`fits a 390 px phone in the ${theme} theme with no horizontal overflow`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((value) => localStorage.setItem('teamguard-theme', value), theme);
    await installWorkspaceFixture(page);
    await page.goto('/teamguard-dashboard.html');
    await page.getByRole('button', { name: 'Open the 3-minute Judge Experience' }).click();
    await expect(drawer(page)).toBeVisible();
    // Measure the settled layout, not a frame of the slide-in transform.
    await drawer(page).evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    const box = (await drawer(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390.5);
    const overflow = await drawer(page).locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    for (const label of ['Verified', 'Experimental', 'Unavailable', 'Simulated']) await expect(drawer(page).locator('.judge-badge', { hasText: label })).toBeAttached();
    // The primary step action is reachable and readable.
    const run = step(page, 'verdict').getByRole('button');
    await run.scrollIntoViewIfNeeded();
    await expect(run).toBeInViewport();
    const contrast = await run.evaluate((el) => { const s = getComputedStyle(el); return { fg: s.color, bg: s.backgroundColor }; });
    expect(contrast.fg).not.toBe(contrast.bg);
  });
}

test('live mode reads Jira through the existing analysis call and never opens the scenario', async ({ page }) => {
  const calls = await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  await page.getByRole('button', { name: 'Open the 3-minute Judge Experience' }).click();
  await drawer(page).getByRole('radio', { name: /Live Jira/ }).check();
  await expect(drawer(page).getByText('LIVE JIRA DATA')).toBeVisible();
  await step(page, 'verdict').getByRole('button', { name: /Run it/ }).click();
  await expect.poll(() => calls.filter((key) => key === 'runDecisionAnalysis').length).toBe(1);
  expect(calls).not.toContain('loadScenario');
});

for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }] as const) {
  test(`P19-1: minimized Judge dock never overlaps controls or overflows at ${vp.width}x${vp.height}`, async ({ page }) => {
    await page.setViewportSize(vp);
    await installWorkspaceFixture(page);
    await page.goto('/teamguard-dashboard.html');
    await page.getByRole('button', { name: 'Open the 3-minute Judge Experience' }).click();
    await expect(drawer(page)).toBeVisible();
    await drawer(page).getByRole('button', { name: 'Close', exact: true }).click();
    const dock = page.getByRole('button', { name: /Open the Judge Experience:/ });
    await expect(dock).toBeVisible();
    const pos = await dock.evaluate((el) => getComputedStyle(el).position);
    expect(pos).not.toBe('fixed');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const footerBox = (await page.locator('.app-footer').boundingBox())!;
    const dockBox = (await dock.boundingBox())!;
    expect(dockBox.y).toBeGreaterThanOrEqual(footerBox.y + footerBox.height - 1);
    expect(dockBox.x).toBeGreaterThanOrEqual(0);
    expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(vp.width + 1);
  });
}
