import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

/**
 * Incident recurrence in History & accuracy. Synthetic mode uses the labelled synthetic history. Live mode reads a
 * fixture Jira installed on the page; every request is recorded so the test can prove the read is GET-only and bounded.
 */
async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.locator('#workspace-sidebar').getByRole('button', { name }).click();
}
async function history(page: Page) { await open(page, 'Decision Lab'); await page.getByRole('tab', { name: 'History & accuracy' }).click(); }

test('synthetic incident history: patterns, correlation versus recorded cause, and review-only advice', async ({ page }) => {
  await installWorkspaceFixture(page, {}); await page.goto('/teamguard-dashboard.html');
  await open(page, 'Scenario Lab'); await history(page);
  const panel = page.getByTestId('incident-recurrence');
  await expect(panel).toContainText('Nothing here comes from Jira.');
  await panel.getByRole('button', { name: 'Check the synthetic incident history' }).click();
  const result = panel.getByTestId('recurrence-result');
  await expect(result).toContainText('Repeated patterns found');
  await expect(result.getByRole('group', { name: 'Repeated incident patterns' })).toContainText('Cause recorded in Jira');
  await expect(result.getByTestId('recurrence-recommendations')).toContainText('nothing is changed in Jira');
  await expect(result).toContainText('recomputed from the same incidents: identical');
  await result.getByRole('button', { name: 'Open Decision intelligence and War Room' }).first().click();
  await expect(page.getByRole('tab', { name: 'Decision intelligence', selected: true })).toBeVisible();
});

test('live incident history is read only on request, with GET only, and a refusal concludes nothing', async ({ page }) => {
  await installWorkspaceFixture(page, {});
  await page.addInitScript(() => {
    const now = Date.now(); const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
    const issue = (n: number, days: number) => ({ key: `OPS-${n}`, fields: { summary: 'Gateway timeout at checkout', issuetype: { name: 'Incident' }, status: { statusCategory: { key: n === 6 ? 'indeterminate' : 'done' } },
      created: ago(days), resolutiondate: n === 6 ? null : ago(days - 1), resolution: n === 6 ? null : { name: 'Done' }, components: [{ name: 'Gateway' }], labels: ['timeout'], issuelinks: [] } });
    const calls: Array<{ path: string; method: string }> = []; (window as any).__JIRA_CALLS__ = calls;
    (window as any).__FORGE_TEST_JIRA__ = async (path: string, init: { method?: string } = {}) => {
      calls.push({ path, method: init.method ?? 'GET' });
      if ((window as any).__JIRA_REFUSE__) return { ok: false, status: 403, json: async () => ({}) };
      if (path.startsWith('/rest/api/3/project/')) return { ok: true, status: 200, json: async () => ({ key: 'OPS', issueTypes: [{ name: 'Incident' }, { name: 'Bug' }] }) };
      return { ok: true, status: 200, json: async () => ({ issues: [issue(1, 300), issue(2, 220), issue(3, 150), issue(4, 80), issue(5, 40), issue(6, 5)], isLast: true }) };
    };
  });
  await page.goto('/teamguard-dashboard.html'); await history(page);
  const panel = page.getByTestId('incident-recurrence');
  expect(await page.evaluate(() => (window as any).__JIRA_CALLS__.length)).toBe(0);
  await panel.getByRole('button', { name: 'Check incident recurrence' }).click();
  await expect(panel.getByTestId('recurrence-result')).toContainText('Repeated patterns found');
  await expect(panel).toContainText('Jira incidents · read-only');
  const calls = await page.evaluate(() => (window as any).__JIRA_CALLS__ as Array<{ path: string; method: string }>);
  expect(calls).toHaveLength(2);
  for (const call of calls) expect(call.method).toBe('GET');
  expect(calls[0].path.startsWith('/rest/api/3/project/')).toBe(true); expect(calls[1].path.startsWith('/rest/api/3/search/jql?')).toBe(true);
  await page.evaluate(() => { (window as any).__JIRA_REFUSE__ = true; });
  await panel.getByRole('button', { name: 'Check incident recurrence' }).click();
  // A refusal now stops at the first read, the project's issue types (R2), and concludes nothing.
  await expect(panel.getByRole('alert')).toContainText('could not be read with your permissions');
  await expect(panel.getByTestId('recurrence-result')).toHaveCount(0);
});

test('R2: an unknown issue type is named and not searched; a valid type with no incidents says so plainly', async ({ page }) => {
  await installWorkspaceFixture(page, {});
  await page.addInitScript(() => {
    const calls: Array<{ path: string; method: string }> = []; (window as any).__JIRA_CALLS__ = calls;
    (window as any).__FORGE_TEST_JIRA__ = async (path: string, init: { method?: string } = {}) => {
      calls.push({ path, method: init.method ?? 'GET' });
      if (path.startsWith('/rest/api/3/project/')) return { ok: true, status: 200, json: async () => ({ issueTypes: [{ name: 'Bug' }, { name: 'Task' }] }) };
      return { ok: true, status: 200, json: async () => ({ issues: [], isLast: true }) };
    };
  });
  await page.goto('/teamguard-dashboard.html'); await history(page);
  const panel = page.getByTestId('incident-recurrence');
  const types = panel.getByLabel('Incident issue types');
  await types.fill('NoSuchTypeXYZ');
  await panel.getByRole('button', { name: 'Check incident recurrence' }).click();
  await expect(panel.getByRole('alert')).toContainText('“NoSuchTypeXYZ” is not an issue type');
  await expect(panel.getByRole('alert')).toContainText('Bug, Task');
  await expect(panel.getByTestId('recurrence-result')).toHaveCount(0);
  let calls = await page.evaluate(() => (window as any).__JIRA_CALLS__ as Array<{ path: string; method: string }>);
  expect(calls.some((call) => call.path.includes('/search/jql'))).toBe(false);
  await types.fill('Incident, Bug');
  await panel.getByRole('button', { name: 'Check incident recurrence' }).click();
  await expect(panel.getByTestId('recurrence-none')).toContainText('No incidents found. Bug is a valid issue type here');
  await expect(panel.getByTestId('recurrence-type-notes')).toContainText('“Incident” is not an issue type in the selected projects');
  await expect(panel.getByTestId('recurrence-result')).toHaveCount(0);
  calls = await page.evaluate(() => (window as any).__JIRA_CALLS__ as Array<{ path: string; method: string }>);
  for (const call of calls) expect(call.method).toBe('GET');
});
