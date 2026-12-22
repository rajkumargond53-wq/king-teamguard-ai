import { expect, test } from '@playwright/test';

test('the Jira issue panel renders bounded read-only impact at mobile width', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 340, height: 720 });
  await page.addInitScript(() => {
    window.__FORGE_TEST_RESOLVER__ = async (action) => {
      if (action === 'fetchLabels') return ['release-fixture'];
      if (action !== 'readIssueIntelligence') throw new Error('Unexpected action');
      return {
        state: 'complete', issueKey: 'TGEXEC-2',
        evidence: { capturedAt: '2026-12-17T00:00:00.000Z', additionalContext: { reason: 'Graph context unavailable.' } },
        evidenceConfidence: { estimateSource: 'jira-original-estimate', projectMissingEstimates: 0 },
        blastRadius: { upstream: 1, downstream: 1 }, schedule: { critical: true, slackDays: 0 },
        directLinks: [{ predecessor: 'TGEXEC-1', successor: 'TGEXEC-2' }], omittedLinks: 0,
        sensitivity: { state: 'evaluated', impact: { p50Days: -1 } },
        alternatives: [{ summary: 'Shorten TGEXEC-2', policyCheck: 'Policy review is required.', approval: 'Needs approval', p80Days: 5 }],
        limitations: ['Model results are advisory.'],
      };
    };
    window.addEventListener('FORGE_TEST_NAVIGATE', (event) => document.body.dataset.target = (event as CustomEvent).detail.moduleKey);
  });
  await page.goto('/jira-issue-panel.html');
  await expect(page.getByText('release-fixture')).toBeVisible();
  await page.getByRole('button', { name: 'Analyze release impact' }).click();
  await expect(page.getByText('Critical work')).toBeVisible();
  await expect(page.getByText('1 upstream, 1 downstream')).toBeVisible();
  await expect(page.getByText('Modeled change to typical finish: -1 business days')).toBeVisible();
  await page.getByText('Direct blocking links', { exact: true }).click();
  await expect(page.getByText('TGEXEC-1 blocks TGEXEC-2')).toBeVisible();
  await page.getByText('Recovery alternatives and policy').click();
  await expect(page.getByText('Needs approval', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(340);
  await page.screenshot({ path: testInfo.outputPath('issue-panel-local.png'), fullPage: true });
  await page.getByRole('button', { name: 'Open TeamGuard AI' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-target', 'teamguard-global-dashboard');
  await page.evaluate(() => window.dispatchEvent(new Event('JIRA_ISSUE_CHANGED')));
  await expect(page.getByText('Critical work')).toHaveCount(0);
});
