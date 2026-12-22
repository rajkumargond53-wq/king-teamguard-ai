import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from './workspace-fixture';

// Multi-role administration and Confluence evidence in the browser. The multi-role replies come from the
// fixture's contract stand-in (the real resolvers run in src/lib/admin-panels.integration.test.tsx);
// Confluence without a stand-in reply goes to the shipped resolver, which outside Forge cannot reach Confluence.

async function open(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'Dashboard navigation' }).getByRole('button', { name }).click();
}
async function openAdmin(page: Page) {
  await open(page, 'Governance & Execution');
  const panel = page.getByTestId('multirole-admin');
  await panel.locator('summary').click();
  await expect(panel.getByTestId('multirole-policy-current')).toBeVisible();
  return panel;
}
async function openConfluence(page: Page) {
  await open(page, 'Decision DNA & Trust Center');
  const passport = page.getByRole('region', { name: 'Evidence you can check anywhere' });
  await passport.getByText('Release evidence (optional)').click();
  await passport.getByText(/^Live enterprise integration/).click();
  return page.getByTestId('confluence-evidence-panel');
}
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('the multi-role policy panel is reachable without a proposal and shows the server refusal to a non-administrator', async ({ page }) => {
  const calls = await installWorkspaceFixture(page, { multiRole: { account: () => 'mallory', isAdmin: () => false } });
  await page.goto('/teamguard-dashboard.html');
  const panel = await openAdmin(page);
  await expect(panel.getByTestId('multirole-policy-current')).toHaveText(/No multi-role policy is configured/);
  const create = panel.getByRole('button', { name: 'Create policy' });
  await panel.getByRole('group', { name: 'Required roles' }).getByLabel('Security reviewer').check();
  await expect(create).toBeDisabled();
  await panel.getByLabel(/I understand that while a policy exists/).check();
  await create.click();
  await expect(panel.getByRole('alert')).toContainText('Refused by the server: TENANT_ADMIN_REQUIRED');
  await expect(panel.getByTestId('multirole-policy-current')).toHaveText(/No multi-role policy is configured/);
  await panel.getByRole('button', { name: /^Propose role grant$/ }).click();
  await expect(panel.getByRole('alert').last()).toContainText('Nothing was sent');
  expect(calls.filter((key) => key === 'proposeMultiRoleAssignment' || key === 'setMultiRoleAssignment')).toHaveLength(0);
});

test('an administrator creates a policy, assigns (via two-admin confirmation) and revokes roles, and the audit chain covers each change', async ({ page }) => {
  let currentAccount = 'admin-1';
  const calls = await installWorkspaceFixture(page, { multiRole: { account: () => currentAccount, isAdmin: () => true } });
  await page.goto('/teamguard-dashboard.html');
  const panel = await openAdmin(page);
  const required = panel.getByRole('group', { name: 'Required roles' });
  await required.getByLabel('Engineering reviewer').check();
  await required.getByLabel('Release manager').check();
  await panel.getByLabel(/I understand that while a policy exists/).check();
  await panel.getByRole('button', { name: 'Create policy' }).click();
  await expect(panel.getByText('Policy revision 1 saved by account admin-1, as identified by the server.')).toBeVisible();
  await expect(panel.getByTestId('multirole-policy-current')).toContainText('Revision 1: Engineering reviewer, Release manager, from at least 2 different people');
  await expect(panel.getByRole('button', { name: 'Save policy revision 2' })).toBeDisabled();

  const assign = panel.getByRole('group', { name: 'Roles to assign' });
  await panel.getByLabel('Atlassian account ID').fill('admin-1');
  await assign.getByLabel('Engineering reviewer').check();
  await panel.getByRole('button', { name: /^Propose role grant$/ }).click();
  await expect(panel.getByRole('alert')).toContainText('SELF_ROLE_GRANT_CONFLICT');

  await panel.getByLabel('Atlassian account ID').fill('bob-1');
  await panel.getByRole('button', { name: /^Propose role grant$/ }).click();
  await expect(panel.getByText(/Role grant request revision 1 saved for bob-1\. A different global Jira administrator must confirm it\./)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Confirm role grant' })).toHaveCount(0);

  currentAccount = 'admin-2';
  await panel.getByRole('button', { name: 'Review role grant' }).click();
  await expect(panel.getByRole('button', { name: 'Confirm role grant' })).toBeDisabled();
  await panel.getByLabel('I confirm this exact role grant.').check();
  await panel.getByRole('button', { name: 'Confirm role grant' }).click();
  await expect(panel.getByText(/Assigned Engineering reviewer to account bob-1 \(revision 1\), confirmed by account admin-2/)).toBeVisible();
  await expect(panel.getByLabel('Current revision')).toHaveValue('1');

  await panel.getByLabel('Current revision').fill('4');
  await panel.getByRole('button', { name: 'Revoke this account’s roles' }).click();
  await expect(panel.getByRole('alert')).toContainText('CONCURRENT_MODIFICATION');
  await panel.getByLabel('Current revision').fill('1');
  await panel.getByRole('button', { name: 'Revoke this account’s roles' }).click();
  await expect(panel.getByText(/Roles revoked for account bob-1 \(revision 2\) by account admin-2/)).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Assignments changed in this session' })).toContainText('Revoked');

  await page.getByRole('button', { name: 'Verify multi-role audit chain' }).click();
  await expect(page.getByText('Multi-role audit: verified')).toBeVisible();
  await expect(page.getByText('All 4 recorded events are present and linked in order.')).toBeVisible();
  expect(calls.filter((key) => /MultiRole/.test(key))).toEqual(['getMultiRolePolicy', 'setMultiRolePolicy', 'proposeMultiRoleAssignment', 'proposeMultiRoleAssignment', 'getMultiRoleAssignmentTransition', 'confirmMultiRoleAssignment', 'revokeMultiRoleAssignment', 'revokeMultiRoleAssignment', 'verifyMultiRoleAuditLedger']);
});

test('Confluence evidence: bad input is never sent, an empty reply is not evidence, and a read shows only metadata and the digest', async ({ page }) => {
  const sent: unknown[] = [];
  let reachable = false;
  const body = '<p>sign-off</p>';
  const calls = await installWorkspaceFixture(page, {
    confluence: (payload) => {
      sent.push(payload);
      if (!reachable) return undefined as never;
      return { ok: true, data: { ok: true, isLiveAtlassian: true, source: 'ATLASSIAN_CONFLUENCE_NATIVE_READ_ONLY', pageId: payload.pageId, spaceId: '98765', title: 'Release checklist', pageVersion: 4, updatedAt: '2026-12-20T09:00:00.000Z', contentSha256: createHash('sha256').update(body).digest('hex'), fetchedAt: '2026-12-20T12:00:00.000Z' } };
    },
  });
  await page.goto('/teamguard-dashboard.html');
  const panel = await openConfluence(page);
  await panel.getByLabel('Page ID').fill('123456');
  await panel.getByLabel('Allowed space IDs').fill('ENG');
  await panel.getByRole('button', { name: 'Read page evidence' }).click();
  await expect(panel.getByRole('alert')).toContainText('"ENG" is not a space ID');
  expect(calls).not.toContain('readConfluenceReleaseEvidence');

  // No reply from the stand-in: an empty reply is treated as unverified, never as evidence.
  await panel.getByLabel('Allowed space IDs').fill('98765');
  await panel.getByRole('button', { name: 'Read page evidence' }).click();
  await expect(panel.getByRole('alert')).toContainText('Not verified · no evidence recorded');
  await expect(panel.getByTestId('confluence-evidence-result')).toHaveCount(0);

  reachable = true;
  await panel.getByRole('button', { name: 'Read page evidence' }).click();
  const result = panel.getByTestId('confluence-evidence-result');
  await expect(result).toContainText('Live Confluence read · read-only');
  await expect(result).toContainText('Release checklist · ID 123456 · version 4');
  await expect(result).toContainText(createHash('sha256').update(body).digest('hex'));
  await expect(panel).not.toContainText('sign-off');
  expect(sent.at(-1)).toEqual({ pageId: '123456', allowedSpaceIds: ['98765'], maxAgeHours: 168 });
});

test('first click on Verify multi-role audit chain during focus revalidation preserves result, scroll and focus', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 });
  const calls = await installWorkspaceFixture(page, { multiRole: { account: () => 'admin-1', isAdmin: () => true } });
  await page.addInitScript(() => {
    const base = window.__FORGE_TEST_RESOLVER__;
    let capCount = 0;
    let verifyCount = 0;
    window.__FORGE_TEST_RESOLVER__ = async (key, payload) => {
      if (key === 'getGovernanceCapabilities') {
        capCount++;
        if (capCount > 1) await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (key === 'verifyMultiRoleAuditLedger') {
        verifyCount++;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return base ? base(key, payload) : { ok: false, error: { code: 'UNAVAILABLE', message: 'Missing fixture.', retryable: false } };
    };
    Object.defineProperty(window, '__auditVerifyCount', { get: () => verifyCount });
  });

  await page.goto('/teamguard-dashboard.html');
  await open(page, 'Governance & Execution');
  const auditButton = page.getByRole('button', { name: 'Verify multi-role audit chain' });
  await auditButton.scrollIntoViewIfNeeded();
  const scrollBefore = await page.locator('.workspace-scroll').evaluate((el) => el.scrollTop);

  // Trigger background focus revalidation concurrently with the first click.
  await auditButton.focus();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await auditButton.click();

  // Mutation controls stay disabled while background revalidation is in flight.
  await expect(page.getByRole('button', { name: 'Configure authorized sandbox' })).toBeDisabled();
  await expect(page.getByText('Multi-role audit: verified')).toBeVisible();
  await expect(page.getByText('The ledger holds no events yet.')).toBeVisible();
  await expect(auditButton).toBeFocused();
  expect(await page.evaluate(() => (window as any).__auditVerifyCount)).toBe(1);

  // After revalidation completes, result stays visible and scroll did not jump upward.
  await expect(page.getByRole('button', { name: 'Configure authorized sandbox' })).toBeEnabled();
  const scrollAfter = await page.locator('.workspace-scroll').evaluate((el) => el.scrollTop);
  expect(scrollAfter).toBeGreaterThanOrEqual(scrollBefore - 2);
  expect(calls.filter((key) => key === 'verifyMultiRoleAuditLedger')).toHaveLength(1);
});

test('outside Forge the shipped Confluence resolver cannot read and the panel fails closed', async ({ page }) => {
  await installWorkspaceFixture(page);
  await page.goto('/teamguard-dashboard.html');
  const panel = await openConfluence(page);
  await panel.getByLabel('Page ID').fill('123456');
  await panel.getByLabel('Allowed space IDs').fill('98765');
  await panel.getByRole('button', { name: 'Read page evidence' }).click();
  await expect(panel.getByRole('alert')).toContainText('Not verified · no evidence recorded');
  await expect(panel.getByRole('alert')).toContainText(/CONFLUENCE_[A-Z_]+/);
  await expect(page.getByText(/scope not yet granted|no scope in manifest/)).toHaveCount(0);
  await expect(page.getByText('Atlassian Confluence REST (asUser, read:page:confluence)')).toBeVisible();
});

for (const width of [390, 320]) {
  test(`both panels and a long project key fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await installWorkspaceFixture(page, {
      multiRole: { account: () => 'admin-1', isAdmin: () => true },
      projectsReply: () => ({ ok: true, data: { projects: [{ id: '1', key: 'ENTERPRISE_PLATFORM', name: 'Platform', projectTypeKey: 'software', avatarUrls: {} }], total: 1, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } }),
    });
    await page.goto('/teamguard-dashboard.html');
    const note = page.locator('.topbar .selection-note');
    await expect(note).toHaveText('ENTERPRISE_PLATFORM');
    expect(await note.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByRole('button', { name: '1 project selected' })).toBeVisible();
    await openAdmin(page);
    await noOverflow(page);
    await openConfluence(page);
    await noOverflow(page);
  });
}
