import { expect, test, type Page } from '@playwright/test';

/** Open a workspace through the real navigation, including the mobile drawer. */
async function openWorkspace(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'Dashboard navigation' }).getByRole('button', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('demo dashboard clearly labels data and opens an issue dependency detail', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/teamguard-dashboard.html?demo=1');
  await expect(page.getByText('ISOLATED DEMO DATA', { exact: true })).toBeVisible();
  await expect(page.getByText('These sample Jira-shaped records are local fixtures')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Signals worth a closer look' })).toBeVisible();
  await expect(page.getByText('NOVA-184', { exact: true }).first()).toBeVisible();
  await page.locator('.graph-node').first().click();
  await expect(page.getByRole('dialog')).toContainText('Rotate customer signing certificates');
  await expect(page.getByRole('dialog')).toContainText('Past due date');
  await page.getByRole('button', { name: 'Close issue details' }).click();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('mobile navigation responds to keyboard input and dashboard fits a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/jira-admin-page.html?demo=1');
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).focus();
  await page.getByRole('button', { name: 'Open navigation' }).press('Enter');
  await expect(page.getByRole('navigation', { name: 'Dashboard navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Governance & Execution' }).click();
  await expect(page.getByRole('heading', { name: 'Administrator controlled workflow' })).toBeVisible();
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
});

test('recovers from a transient isolated demo failure through retry', async ({ page }) => {
  await page.goto('/jira-admin-page.html?demo=1&recovery=1');
  await expect(page.locator('.alert')).toContainText('temporarily unavailable');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('NOVA-184', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.alert')).toHaveCount(0);
});

test('project picker escapes shell clipping, searches keys and names, and loads scoped individual and combined selections', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/jira-admin-page.html?demo=1');
  await page.getByRole('button', { name: '1 project selected' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose Jira projects' });
  await expect(picker).toBeVisible();
  expect(await page.locator('.app-shell').locator('#project-picker-popover').count()).toBe(0);

  const input = page.getByRole('textbox', { name: 'Search projects' });
  await input.fill('ktg');
  const kingProject = page.getByRole('checkbox', { name: 'KING TeamGuard (KTG)' });
  await expect(kingProject).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Customer Experience (CX)' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Search Jira' }).click();
  await kingProject.click();
  await expect(page.getByText('KTG-7', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: '2 projects selected' })).toBeVisible();

  await input.fill('');
  await page.getByRole('checkbox', { name: 'Nova Platform (NOVA)' }).click();
  await expect(page.getByText('KTG-7', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('NOVA-184', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '1 project selected' })).toBeVisible();

  await input.fill('customer');
  await page.getByRole('button', { name: 'Search Jira' }).click();
  const cxProject = page.getByRole('checkbox', { name: 'Customer Experience (CX)' });
  await expect(cxProject).toBeVisible();
  await cxProject.click();
  await expect(page.getByText('CX-3', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('KTG-7', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: '2 projects selected' })).toBeVisible();

  await input.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('button', { name: '2 projects selected' })).toBeFocused();
});

test('project picker stays inside a narrow mobile viewport and remains clickable', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/jira-admin-page.html?demo=1');
  await page.getByRole('button', { name: '1 project selected' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose Jira projects' });
  await expect(picker).toBeVisible();
  const bounds = await picker.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(360);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(640);
  const projectList = page.locator('.project-options');
  const listDimensions = await projectList.evaluate((element) => ({ clientHeight: element.clientHeight, scrollHeight: element.scrollHeight }));
  expect(listDimensions.scrollHeight).toBeGreaterThan(listDimensions.clientHeight);
  await page.getByRole('checkbox', { name: 'Demo Project 30 (DEMO30)' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('checkbox', { name: 'Demo Project 30 (DEMO30)' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search projects' }).fill('cx');
  const cxProject = page.getByRole('checkbox', { name: 'Customer Experience (CX)' });
  await expect(cxProject).toBeVisible();
  await cxProject.click();
  await expect(page.getByText('CX-3', { exact: true }).first()).toBeVisible();
});

test('Decision Lab remains explicitly isolated in demo mode and fits a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/jira-admin-page.html?demo=1');
  await openWorkspace(page, 'Decision Lab');
  const lab = page.getByRole('region', { name: 'Schedule and dependency analysis' });
  await expect(lab).toBeVisible();
  await expect(lab.getByRole('button', { name: 'Run quantitative analysis' })).toBeDisabled();
  await expect(lab.getByRole('status')).toContainText('disabled in isolated demo mode');
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
  await openWorkspace(page, 'Executive Command Center');
  await expect(lab).toHaveCount(0);
  await expect(page).toHaveURL(/jira-admin-page/);
});

test('live-analysis test fixture keeps Decision Lab charts inside a phone viewport and renders bounded sensitivity', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const issue = { id: '101', key: 'CLSD-101', summary: 'Synthetic test-only issue', projectKey: 'CLSD', status: 'Open', statusCategory: 'new', priority: 'Medium', issueType: 'Task', assignee: null, dueDate: null, created: null, resolved: null, links: [] };
    const analysis = { schemaVersion: '1.0.0', algorithmVersion: 'king-quant-3b.1.0.0', state: 'complete', capturedAt: '2026-12-12T09:00:00.000Z', retrieval: { state: 'complete', issueCount: 1, pageCount: 1, warning: null }, inputHash: 'a'.repeat(64), graph: { nodeCount: 1, edgeCount: 0, unrelatedLinkCount: 0, externalDependencyCount: 0, missingNodes: [], cycleComponents: [], topologicalOrder: ['CLSD-101'], blastRadiusByIssue: { 'CLSD-101': { upstream: 0, downstream: 0 } } }, cpm: { state: 'computed', inputHash: 'a'.repeat(64), algorithmVersion: 'king-quant-3b.1.0.0', projectDurationDays: 2, deadlineMet: null, criticalPath: ['CLSD-101'], nodeTimings: [{ issueKey: 'CLSD-101', earliestStartDays: 0, earliestFinishDays: 2, latestStartDays: 0, latestFinishDays: 2, slackDays: 0, critical: true }] }, monteCarlo: { state: 'computed', inputHash: 'a'.repeat(64), resultHash: 'b'.repeat(64), algorithmVersion: 'king-quant-3b.1.0.0', seed: 314159, runCount: 1000, completionDays: { p50Days: 2.5, p80Days: 3.4, p95Days: 4.2 }, deadlineSuccessProbability: 0.8, validationIssues: [] }, validationIssues: [], evidence: { issues: [{ id: '101', key: 'CLSD-101', projectKey: 'CLSD', summary: 'Synthetic test-only issue', estimateSeconds: null, durationSource: 'human-estimate', durationDays: { optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 }, durationAssumptionId: 'test-only' }], dependencies: [], durationAssumptions: ['test-only'], deadline: null, calendar: 'UTC business days, Monday-Friday, 8 hours per day; no holiday calendar', durationConversion: 'test fixture', percentileMethod: 'nearest-rank: sorted[ceil(p*n)-1]' }, engineLatencyMs: 1 };
    window.__FORGE_TEST_RESOLVER__ = async (key, payload) => {
      if (key === 'getProjects') return { ok: true, data: { projects: [{ id: '1', key: 'CLSD', name: 'Cloud Service Delivery', projectTypeKey: 'software', avatarUrl: null }], total: 1, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } };
      if (key === 'getIssuePage') return { ok: true, data: { issues: [issue], pageIndex: 0, pageSize: 20, retrievalState: 'complete', hasMore: false, nextPageToken: null, paginationWarning: null } };
      if (key === 'runDecisionAnalysis') {
        const data = { ...analysis }; const phase3b = (payload as { phase3b?: { mode?: string; receipt?: { schemaVersion?: string; graphSnapshotSha256?: string } }; phase4a?: { mode?: string } }).phase3b;
        if ((payload as { phase4a?: { mode?: string } }).phase4a?.mode === 'optimize') (data as any).phase4a = { state: 'complete', elapsedMs: 6.4, result: { state: 'complete', runCount: 1000, evaluated: 2, skipped: [], ranking: { explanation: 'Explicit weighted score over the bounded test candidate set.' }, highestWeightedProposalId: 'baseline', policyRecommendation: { id: 'baseline', outcome: 'REQUIRE_APPROVAL', requiresHumanApproval: true }, pareto: [{ id: 'baseline', intervention: null, affectedIssues: [], outcome: { meanDays: 2.6, p50Days: 2.5, p80Days: 3.4, p95Days: 4.2, deadlineProbability: 0.8 }, originalDeadlineProbability: 0.8, adjustedDeadlineProbability: 0.8, scopeRetention: 1, overtimeDays: 0, costImpact: null, violations: [], policy: { outcome: 'REQUIRE_APPROVAL', reasons: ['Human review required.'] }, rankScore: 0.88 }], information: { state: 'computed', unconstrained: { state: 'computed', evpi: 0.2, unit: 'explicit utility units' }, actionable: { state: 'computed', evpi: 0.2, unit: 'explicit utility units', issueEVPPI: [{ issueKey: 'CLSD-101', state: 'approximated', evppi: 0.1 }] }, limitations: [] }, evidence: { digest: 'c'.repeat(64), hashKind: 'unsigned SHA-256 integrity digest; not a digital signature', assumptions: [] } } };
        if (phase3b?.mode === 'sensitivity') data.phase3b = { mode: 'sensitivity', state: 'complete', completion: 'complete', elapsedMs: 18.3, evaluated: ['CLSD-101'], skipped: [], result: { baseline: { p50Days: 2.5, deadlineProbability: 0.8 }, items: [{ issueKey: 'CLSD-101', jiraIssueId: '101', critical: true, slackDays: 0, intervention: { p50Days: 1.8, deadlineProbability: 0.9 }, impact: { p50Days: -0.7, deadlineProbabilityPoints: 10 }, explanation: 'Fixture-only bounded intervention.' }] } };
        if (phase3b?.mode === 'receipt' && !phase3b.receipt) data.phase3b = { mode: 'receipt', state: 'complete', completion: 'complete', elapsedMs: 4, result: { schemaVersion: '1.0.0', algorithmVersion: 'king-phase3b.1.0.0', engineVersion: 'king-quant-3b.1.0.0', normalizedInput: { capturedAt: '2026-12-12T09:00:00.000Z', projectKeys: ['CLSD'], issueKeys: ['CLSD-101'], dependencies: [], durationsByIssue: {}, deadline: null, seed: 314159, runCount: 1000, calendar: 'test fixture', percentileMethod: 'nearest-rank' }, graphSnapshotSha256: 'a'.repeat(64), mathematicalResultHash: 'b'.repeat(64), result: { state: 'complete' } } };
        if (phase3b?.mode === 'receipt' && phase3b.receipt) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          const status = phase3b.receipt.schemaVersion !== '1.0.0' ? 'unsupported-version' : phase3b.receipt.graphSnapshotSha256 === 'tampered' ? 'tampered' : 'verified';
          data.phase3b = { mode: 'receipt', state: status === 'verified' ? 'complete' : status, completion: status, elapsedMs: 8, result: null, verification: { status, reason: `Fixture-only ${status} result; live cryptographic validation is not represented by this browser test.` } };
        }
        return { ok: true, data };
      }
      return { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown test resolver method', retryable: false } };
    };
  });
  await page.goto('/jira-admin-page.html');
  await openWorkspace(page, 'Decision Lab');
  const lab = page.getByRole('region', { name: 'Schedule and dependency analysis' });
  await lab.getByRole('button', { name: 'Run quantitative analysis' }).click();
  const percentileChart = await lab.getByRole('img', { name: /P50 2.50/ });
  const chartBounds = await percentileChart.boundingBox();
  expect(chartBounds).not.toBeNull();
  expect(chartBounds!.x + chartBounds!.width).toBeLessThanOrEqual(390);
  await lab.locator('details.phase3b-tools > summary').click();
  await lab.getByRole('button', { name: 'Sensitivity & impact leverage' }).click();
  // The chart is a table with a drawn column, so its numbers are readable without seeing it.
  const tornado = await lab.getByRole('table', { name: 'Issue sensitivity tornado chart' });
  await expect(tornado).toBeVisible();
  const tornadoBounds = await tornado.boundingBox();
  expect(tornadoBounds).not.toBeNull();
  expect(tornadoBounds!.x + tornadoBounds!.width).toBeLessThanOrEqual(390);
  await expect(lab.getByText(/Baseline P50 2\.50 days/)).toBeVisible();
  await lab.locator('details.phase4a-tools > summary').click();
  await lab.getByRole('button', { name: 'Evaluate bounded proposals' }).click();
  await expect(lab.getByText('Bounded alternatives')).toBeVisible();
  await expect(lab.getByRole('heading', { name: 'Highest weighted proposal · ranking only' })).toBeVisible();
  await expect(lab.getByText(/Policy-admissible recommendation: baseline · REQUIRE APPROVAL · human approval required/)).toBeVisible();
  await expect(lab.getByText(/Unconstrained theoretical EVPI: 0\.2000 explicit utility units/)).toBeVisible();
  await expect(lab.getByText(/Policy-admissible EVPI: 0\.2000 explicit utility units/)).toBeVisible();
  const decisionBounds = await lab.locator('.phase4a-results').boundingBox();
  expect(decisionBounds).not.toBeNull();
  expect(decisionBounds!.x + decisionBounds!.width).toBeLessThanOrEqual(390);
  await lab.locator('details.assumption-editor > summary').click();
  await lab.getByRole('button', { name: 'Override CLSD-101 duration' }).click();
  await expect(lab.getByLabel('Analysis measurements')).toHaveCount(0);
  const editorScroll = await lab.locator('.assumption-rows').evaluate((element) => ({ client: element.clientWidth, content: element.scrollWidth }));
  expect(editorScroll.content).toBeGreaterThan(editorScroll.client);
  const afterEdit = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(afterEdit.scroll).toBeLessThanOrEqual(afterEdit.width + 1);
});

test('receipt creation, verification feedback, unsupported and malformed input states are explicit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } }); });
  await page.addInitScript(() => {
    window.__FORGE_TEST_RESOLVER__ = async (key, payload) => {
      if (key === 'getProjects') return { ok: true, data: { projects: [{ id: '1', key: 'CLSD', name: 'Cloud Service Delivery', projectTypeKey: 'software', avatarUrl: null }], total: 1, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } };
      if (key === 'getIssuePage') return { ok: true, data: { issues: [{ id: '101', key: 'CLSD-101', summary: 'Synthetic test-only issue', projectKey: 'CLSD', status: 'Open', statusCategory: 'new', priority: 'Medium', issueType: 'Task', assignee: null, dueDate: null, created: null, resolved: null, links: [] }], pageIndex: 0, pageSize: 20, retrievalState: 'complete', hasMore: false, nextPageToken: null, paginationWarning: null } };
      if (key === 'runDecisionAnalysis') {
        const phase3b = (payload as { phase3b?: { mode?: string; receipt?: { schemaVersion?: string; graphSnapshotSha256?: string; forceFailure?: boolean } } }).phase3b;
        const data = { schemaVersion: '1.0.0', algorithmVersion: 'king-quant-3b.1.0.0', state: 'complete', capturedAt: '2026-12-12T09:00:00.000Z', retrieval: { state: 'complete', issueCount: 1, pageCount: 1, warning: null }, inputHash: 'a'.repeat(64), graph: { nodeCount: 1, edgeCount: 0, unrelatedLinkCount: 0, externalDependencyCount: 0, missingNodes: [], cycleComponents: [], topologicalOrder: ['CLSD-101'], blastRadiusByIssue: { 'CLSD-101': { upstream: 0, downstream: 0 } } }, cpm: { state: 'computed', inputHash: 'a'.repeat(64), algorithmVersion: 'king-quant-3b.1.0.0', projectDurationDays: 2, deadlineMet: null, criticalPath: ['CLSD-101'], nodeTimings: [] }, monteCarlo: { state: 'computed', inputHash: 'a'.repeat(64), resultHash: 'b'.repeat(64), algorithmVersion: 'king-quant-3b.1.0.0', seed: 314159, runCount: 1000, completionDays: { p50Days: 2.5, p80Days: 3.4, p95Days: 4.2 }, deadlineSuccessProbability: 0.8, validationIssues: [] }, validationIssues: [], evidence: { issues: [], dependencies: [], durationAssumptions: [], deadline: null, calendar: 'UTC business days, Monday-Friday, 8 hours per day; no holiday calendar', durationConversion: 'test fixture', percentileMethod: 'nearest-rank' }, engineLatencyMs: 1 };
        if (phase3b?.mode === 'receipt' && !phase3b.receipt) data.phase3b = { mode: 'receipt', state: 'complete', completion: 'complete', elapsedMs: 4, result: { schemaVersion: '1.0.0', algorithmVersion: 'king-phase3b.1.0.0', engineVersion: 'king-quant-3b.1.0.0', normalizedInput: { capturedAt: '2026-12-12T09:00:00.000Z', projectKeys: ['CLSD'], issueKeys: ['CLSD-101'], dependencies: [], durationsByIssue: {}, deadline: null, seed: 314159, runCount: 1000, calendar: 'test fixture', percentileMethod: 'nearest-rank' }, graphSnapshotSha256: 'a'.repeat(64), mathematicalResultHash: 'b'.repeat(64), result: { state: 'complete' } } };
        if (phase3b?.mode === 'receipt' && phase3b.receipt) { if (phase3b.receipt.forceFailure) return { ok: false, error: { code: 'JIRA_UNAVAILABLE', message: 'Fixture resolver unavailable.', retryable: true } }; const status = phase3b.receipt.schemaVersion !== '1.0.0' ? 'unsupported-version' : phase3b.receipt.graphSnapshotSha256 === 'tampered' ? 'tampered' : 'verified'; data.phase3b = { mode: 'receipt', state: status === 'verified' ? 'complete' : status, completion: status, elapsedMs: 8, result: null, verification: { status, reason: `Fixture-only ${status}; this test does not model live verification.` } }; }
        return { ok: true, data };
      }
      return { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown test resolver method', retryable: false } };
    };
  });
  await page.goto('/jira-admin-page.html');
  await openWorkspace(page, 'Decision Lab');
  const lab = page.getByRole('region', { name: 'Schedule and dependency analysis' });
  await page.getByRole('button', { name: /project selected/ }).click();
  const clsdProject = page.getByRole('checkbox', { name: 'Cloud Service Delivery (CLSD)' });
  if (!(await clsdProject.isChecked())) await clsdProject.click();
  await page.keyboard.press('Escape');
  await lab.getByRole('button', { name: 'Run quantitative analysis' }).click();
  await lab.locator('details.phase3b-tools > summary').click();
  await lab.getByRole('button', { name: 'Create math receipt' }).click();
  const generated = lab.getByRole('textbox', { name: 'Current receipt JSON' });
  await expect(generated).not.toBeEditable();
  await expect(generated).toHaveValue(/"schemaVersion": "1.0.0"/);
  await lab.getByRole('button', { name: 'Copy receipt' }).click();
  await expect(lab.getByRole('status').filter({ hasText: 'copied to clipboard' })).toBeVisible();
  const current = lab.getByRole('region', { name: 'Current analysis receipt' });
  await current.getByRole('button', { name: 'Verify current receipt' }).click();
  await expect(current.getByText('Receipt verified')).toBeVisible();
  await expect(current.getByText(/Jira evidence and forecast accuracy require separate validation/)).toBeVisible();
  await current.getByText('Receipt hashes and versions').click();
  await expect(current.getByText('Graph snapshot SHA-256')).toBeVisible();
  await expect(current.getByText('Mathematical receipt SHA-256')).toBeVisible();
  await lab.locator('details > summary').filter({ hasText: /^Verify external receipt$/ }).click();
  const receipt = lab.getByRole('textbox', { name: 'External receipt JSON' });
  await expect(receipt).toHaveValue('');
  const savedReceipt = await generated.inputValue();
  await receipt.fill(savedReceipt);
  await lab.getByRole('button', { name: 'Verify external receipt' }).click();
  // The current receipt keeps its own verdict, so the pasted one is the last of two.
  await expect(lab.getByText('Receipt verified')).toHaveCount(2);
  await receipt.fill('{"schemaVersion":"1.0.0","graphSnapshotSha256":"tampered"}');
  await lab.getByRole('button', { name: 'Verify external receipt' }).click();
  await expect(lab.getByText('Receipt integrity check failed')).toBeVisible();
  await receipt.fill('{"schemaVersion":"99.0.0"}');
  await lab.getByRole('button', { name: 'Verify external receipt' }).click();
  await expect(lab.getByText('Unsupported receipt version')).toBeVisible();
  await receipt.fill('{bad json');
  await lab.getByRole('button', { name: 'Verify external receipt' }).click();
  await expect(lab.getByRole('alert').filter({ hasText: 'not valid JSON' })).toBeVisible();
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
  await receipt.fill('{"schemaVersion":"1.0.0","forceFailure":true}');
  await lab.getByRole('button', { name: 'Verify external receipt' }).click();
  await expect(lab.getByText('Verification failed')).toBeVisible();
  await expect(generated).toHaveValue(savedReceipt);
  await page.reload();
  await expect(lab.getByText('No deadline set.')).toBeVisible();
  await expect(generated).toHaveCount(0);
  await expect(lab.getByText('Verification failed')).toHaveCount(0);
});

test('administrator governance workflow uses sequential diagnostic calls and requires each explicit gate', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let diagnosticCalls = 0; let lifecycle = 'PENDING_APPROVAL'; let annotated = false; let activated = false;
    const envelope = { decisionId: 'fixture-decision', proposedByAccountId: 'fixture-admin', changes: [{ issueKey: 'TGEXEC-3', field: 'labels', operation: 'add-label', before: ['triage'], after: ['triage', 'teamguard-deferral-candidate'] }], projectIds: ['fixture-project'], issueIds: ['fixture-issue'], snapshotHash: 'a'.repeat(64), policyVersion: 'fixture-policy' };
    const record = () => ({ envelope, decisionDigest: 'b'.repeat(64), revision: 1, status: lifecycle, approvals: lifecycle === 'PENDING_APPROVAL' ? [] : [{ accountId: 'fixture-admin' }] });
    window.__FORGE_TEST_RESOLVER__ = async (key) => {
      if (key === 'getProjects') return { ok: true, data: { projects: [], total: 0, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } };
      if (key === 'getGovernanceCapabilities') return { ok: true, data: { liveExecutionEnabled: activated, serverNow: new Date().toISOString(), authorizationExpiresAt: activated ? new Date(Date.now() + 60_000).toISOString() : null, writeScopeActive: activated, durableStorageEnabled: activated, rollbackEnabled: activated, blockers: ['Fixture only; no live integration is represented.'] } };
      if (key === 'beginGovernanceStorageDiagnostic') { diagnosticCalls++; return { ok: true, data: { diagnosticId: 'fixture-diagnostic', state: 'awaiting-independent-read', resolverElapsedMs: 12 } }; }
      if (key === 'completeGovernanceStorageDiagnostic') { diagnosticCalls++; return { ok: true, data: { diagnosticId: 'fixture-diagnostic', status: 'verified', elapsedMs: 27, resolverElapsedMs: 15, checks: { writeReadIntegrity: 'passed', atomicity: 'passed' }, expiresAt: '2026-12-13T18:00:00Z', hashKind: 'unsigned SHA-256 integrity digest; not a digital signature', digest: 'd'.repeat(64) } }; }
      if (key === 'configureGovernanceSandbox') return { ok: true, data: { configured: true, projectKey: 'TGEXEC' } };
      if (key === 'authorizeGovernanceSandboxExecution') { activated = true; return { ok: true, data: { executionAuthorized: true } }; }
      if (key === 'listGovernanceSandboxIssues') return { ok: true, data: { issues: [{ id: 'fixture-issue', key: 'TGEXEC-3', summary: 'Optional UI Enhancement', eligible: !annotated, annotationPresent: annotated, labelEditable: true }] } };
      if (key === 'proposeGovernanceAnnotation') return { ok: true, data: record() };
      if (key === 'approveGovernanceProposal') { lifecycle = 'APPROVED'; return { ok: true, data: record() }; }
      if (key === 'getGovernanceProposal') return { ok: true, data: { ...record(), rollbackEligible: lifecycle === 'EXECUTED' } };
      if (key === 'executeGovernanceProposal') { lifecycle = 'EXECUTED'; annotated = true; return { ok: true, data: record() }; }
      if (key === 'rollbackGovernanceProposal') { lifecycle = 'ROLLED_BACK'; annotated = false; return { ok: true, data: record() }; }
      if (key === 'verifyGovernanceAuditLedger') return { ok: true, data: { valid: true, complete: true, sequence: 4, issue: null } };
      return { ok: false, error: { code: 'UNAVAILABLE', message: 'Fixture resolver unavailable.', retryable: false } };
    };
    Object.defineProperty(window, '__diagnosticInvocationCount', { get: () => diagnosticCalls });
  });
  await page.goto('/jira-admin-page.html');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Governance & Execution' }).click();
  const workspace = page.getByRole('region', { name: 'Administrator controlled workflow' });
  await workspace.getByRole('button', { name: 'Run live storage self-check' }).click();
  await expect(workspace.getByText('Storage checks verified')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__diagnosticInvocationCount)).toBe(2);
  await workspace.getByRole('button', { name: 'Configure authorized sandbox' }).click();
  await workspace.getByRole('checkbox', { name: /I separately authorize/ }).check();
  await workspace.getByRole('button', { name: 'Authorize sandbox execution' }).click();
  await expect(workspace.getByText('Sandbox authorization succeeded.')).toBeVisible();
  await workspace.getByRole('button', { name: 'Load eligible sandbox issues' }).click();
  await workspace.getByLabel('Eligible issue').selectOption('TGEXEC-3');
  await workspace.getByRole('button', { name: 'Create annotation proposal' }).click();
  await expect(workspace.getByText('PENDING_APPROVAL', { exact: true })).toBeVisible();
  await workspace.getByRole('button', { name: 'Approve proposal under server policy' }).click();
  await expect(workspace.getByText('APPROVED', { exact: true })).toBeVisible();
  await workspace.getByRole('checkbox', { name: /I confirm the exact before\/after/ }).check();
  await workspace.getByRole('button', { name: 'Execute approved annotation' }).click();
  await expect(workspace.getByText('EXECUTED', { exact: true })).toBeVisible();
  await expect(workspace.getByText(/Jira read-back.*governance annotation present/)).toBeVisible();
  await workspace.getByRole('checkbox', { name: /I confirm rollback may remove only/ }).check();
  await workspace.getByRole('button', { name: 'Safely roll back annotation' }).click();
  await expect(workspace.getByText('ROLLED_BACK', { exact: true })).toBeVisible();
  await expect(workspace.getByText(/Jira read-back.*governance annotation absent/)).toBeVisible();
  await workspace.getByRole('button', { name: 'Verify audit integrity' }).click();
  await expect(workspace.getByText('Audit chain verified')).toBeVisible();
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
});

test('governance authorization refreshes after server-reported expiry without page reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let statusCalls = 0;
    window.__FORGE_TEST_RESOLVER__ = async (key) => {
      if (key === 'getProjects') return { ok: true, data: { projects: [], total: 0, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } };
      if (key === 'getGovernanceCapabilities') {
        statusCalls++;
        const serverNow = new Date().toISOString();
        const authorized = statusCalls <= 2;
        return { ok: true, data: { liveExecutionEnabled: authorized, authorizationExpiresAt: authorized ? new Date(Date.now() + 2000).toISOString() : null, serverNow, writeScopeActive: authorized, durableStorageEnabled: authorized, rollbackEnabled: authorized, blockers: [] } };
      }
      return { ok: false, error: { code: 'UNAVAILABLE', message: 'Fixture only.', retryable: false } };
    };
  });
  await page.goto('/jira-admin-page.html');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Governance & Execution' }).click();
  const workspace = page.getByRole('region', { name: 'Administrator controlled workflow' });
  await expect(workspace.getByText(/Sandbox execution separately authorized until/)).toBeVisible();
  await expect(workspace.getByText('Live execution disabled')).toBeVisible({ timeout: 3000 });
});

test('P11: historical expired authorizationExpiresAt does not show emergency revoke panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.__FORGE_TEST_RESOLVER__ = async (key) => {
      if (key === 'getProjects') return { ok: true, data: { projects: [], total: 0, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } };
      if (key === 'getGovernanceCapabilities') {
        return {
          ok: true,
          data: {
            liveExecutionEnabled: false,
            serverNow: '2026-12-22T07:00:00.000Z',
            authorizationExpiresAt: '2026-12-21T18:37:51.231Z',
            writeScopeActive: false,
            durableStorageEnabled: false,
            rollbackEnabled: false,
            blockers: ['Fenced Jira dispatch is disabled in this environment (TEAMGUARD_FENCED_DISPATCH is OFF).'],
          },
        };
      }
      return { ok: false, error: { code: 'UNAVAILABLE', message: 'Fixture only.', retryable: false } };
    };
  });
  await page.goto('/jira-admin-page.html');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Governance & Execution' }).click();
  const workspace = page.getByRole('region', { name: 'Administrator controlled workflow' });
  await expect(workspace.getByText('Live execution disabled')).toBeVisible();
  await expect(workspace.getByTestId('lease-state-notice')).toHaveAttribute('data-lease-state', 'expired');
  await expect(workspace.getByTestId('emergency-revoke-panel')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Lease expired' })).toBeVisible();
});

test('P15: read-only dispatch ownership panel checks valid ID, rejects malformed input, and shows sanitized refusal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.__FORGE_TEST_RESOLVER__ = async (key, payload: any) => {
      if (key === 'getProjects') return { ok: true, data: { projects: [], total: 0, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } };
      if (key === 'getGovernanceCapabilities') {
        return {
          ok: true,
          data: { liveExecutionEnabled: false, serverNow: '2026-12-22T09:00:00.000Z', authorizationExpiresAt: null, writeScopeActive: false, durableStorageEnabled: false, rollbackEnabled: false, blockers: ['Fenced Jira dispatch is disabled in this environment (TEAMGUARD_FENCED_DISPATCH is OFF).'] },
        };
      }
      if (key === 'getGovernanceDispatchOwnership') {
        if (payload?.issueId === '66409') return { ok: true, data: { state: 'unowned' } };
        return { ok: false, error: { code: 'PROJECT_NOT_ALLOWLISTED', message: 'The issue is outside the configured sandbox.', retryable: false } };
      }
      return { ok: false, error: { code: 'UNAVAILABLE', message: 'Fixture only.', retryable: false } };
    };
  });
  await page.goto('/jira-admin-page.html');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Governance & Execution' }).click();
  const workspace = page.getByRole('region', { name: 'Administrator controlled workflow' });
  await expect(workspace).not.toContainText('hosted revoke acceptance pending');
  const panel = workspace.getByTestId('dispatch-ownership-panel');
  await panel.locator('summary').click();
  await panel.getByLabel('Jira issue ID').fill('bad');
  await panel.getByRole('button', { name: 'Check dispatch ownership' }).click();
  await expect(panel.getByTestId('dispatch-ownership-validation')).toBeVisible();
  await panel.getByLabel('Jira issue ID').fill('66409');
  await panel.getByRole('button', { name: 'Check dispatch ownership' }).click();
  await expect(panel.getByTestId('dispatch-ownership-result')).toHaveAttribute('data-ownership-state', 'unowned');
  await panel.getByLabel('Jira issue ID').fill('66400');
  await panel.getByRole('button', { name: 'Check dispatch ownership' }).click();
  await expect(panel.getByTestId('dispatch-ownership-error')).toContainText('PROJECT_NOT_ALLOWLISTED');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
