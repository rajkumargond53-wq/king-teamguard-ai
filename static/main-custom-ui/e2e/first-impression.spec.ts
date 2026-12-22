import { expect, test } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

// S1 (Staging acceptance, 20 December 2026): on a fresh site the Command Center said
// "Jira returned no projects your account can browse" while project discovery was
// still running. Four states must stay apart: loading, found, none and failed.

const NO_PROJECTS = 'Connect TeamGuard to your first project';

test('S1: no empty-project conclusion is shown while project discovery is still running', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await installWorkspaceFixture(page, { beforeProjects: () => held });
  await page.goto('/teamguard-dashboard.html');

  // Loading: a status names what is happening, and no conclusion is drawn.
  await expect(page.getByRole('status').filter({ hasText: 'Finding the Jira projects your account can browse' })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByRole('heading', { name: NO_PROJECTS })).toHaveCount(0);
  await expect(page.getByText('Jira returned no projects your account can browse')).toHaveCount(0);

  // Found: the first project is chosen and disclosed; the loading status goes away.
  release();
  await expect(page.getByText('ATLAS was selected automatically because it is the first project Jira returned.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Finding the Jira projects your account can browse' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: NO_PROJECTS })).toHaveCount(0);
});

test('S1: the no-project guidance appears only after discovery succeeds with no projects', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await installWorkspaceFixture(page, { projects: [], beforeProjects: () => held });
  await page.goto('/teamguard-dashboard.html');
  await expect(page.getByRole('status').filter({ hasText: 'Finding the Jira projects your account can browse' })).toBeVisible();
  await expect(page.getByRole('heading', { name: NO_PROJECTS })).toHaveCount(0);

  release();
  await expect(page.getByRole('heading', { name: NO_PROJECTS })).toBeVisible();
  await expect(page.getByText('Jira returned no projects your account can browse')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Finding the Jira projects your account can browse' })).toHaveCount(0);
});

test('S1: a discovery failure is reported as a failure, never as an empty site', async ({ page }) => {
  await installWorkspaceFixture(page, { projectsReply: () => ({ ok: false, error: { code: 'JIRA_UNAVAILABLE', message: 'Jira did not answer.', retryable: true } }) });
  await page.goto('/teamguard-dashboard.html');
  await expect(page.getByText('Jira did not answer.').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: NO_PROJECTS })).toHaveCount(0);
  await expect(page.getByText('Jira returned no projects your account can browse')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Finding the Jira projects your account can browse' })).toHaveCount(0);
});

// First-impression review (20 December 2026), measured at the hosted iframe width.
test('before analysis, question 3 leads to the single primary action, which starts below the fold', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 900 });
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  const strip = page.getByTestId('release-answers');
  await expect(strip.getByText('NOT ANALYSED')).toBeVisible();
  const primary = page.locator('.action-panel .button-primary');
  await expect(primary).not.toBeInViewport(); // The reproduced defect: the action the answer names is off-screen.

  const show = strip.locator('li[data-question="next"]').getByRole('button', { name: 'Show me' });
  await expect(show).toBeVisible();
  await expect(strip.locator('.button-primary')).toHaveCount(0); // Still one primary action on the page.
  await show.click();
  await expect(primary).toBeInViewport();
  await expect(primary).toBeFocused();
  await expect(page.getByText('NOT ANALYSED')).toBeVisible(); // It led there; it ran nothing.
});

test('the five answers fill their rows on a wide strip and stack on a phone', async ({ page }) => {
  await installWorkspaceFixture(page);
  for (const [width, height, columns] of [[1040, 900, 3], [390, 844, 1]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/teamguard-dashboard.html');
    const items = page.getByTestId('release-answers').locator('.release-answer-list > li');
    await expect(items).toHaveCount(5);
    const boxes = await items.evaluateAll((list) => list.map((item) => { const box = item.getBoundingClientRect(); return { top: Math.round(box.top), left: Math.round(box.left), right: Math.round(box.right) }; }));
    const list = await page.getByTestId('release-answers').locator('.release-answer-list').evaluate((element) => { const box = element.getBoundingClientRect(); return { left: Math.round(box.left), right: Math.round(box.right) }; });
    // Answers in one row can start a few pixels apart (heading line boxes), so a row is a band of 40px.
    const rows = boxes.map((box) => box.top).filter((top, index, all) => all.findIndex((other) => Math.abs(other - top) < 40) === index);
    const inRow = (row: number) => boxes.filter((box) => Math.abs(box.top - row) < 40);
    if (columns === 3) {
      expect(rows).toHaveLength(2);
      expect(inRow(rows[0])).toHaveLength(3);
      // The second row has no empty cell: its last answer reaches the right edge.
      const second = inRow(rows[1]);
      expect(second).toHaveLength(2);
      expect(Math.abs(second[1].right - list.right)).toBeLessThanOrEqual(1);
      expect(Math.abs(second[0].left - list.left)).toBeLessThanOrEqual(1);
    } else {
      expect(rows).toHaveLength(5);
      for (const box of boxes) expect(box.right - box.left).toBeGreaterThan(list.right - list.left - 2);
    }
  }
});
