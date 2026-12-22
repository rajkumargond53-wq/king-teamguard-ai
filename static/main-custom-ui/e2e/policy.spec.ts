import { expect, test, type Page } from '@playwright/test';
import { open, populate, start, tab } from '../capture/pages';
import { measureContrast } from './contrast';

/** The synthetic release at 80%, with no recorded reason for the overlap. */
async function withhold(page: Page) {
  await open(page, 'Scenario Lab'); await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click(); await expect(page.getByRole('region', { name: 'Recommended for review' })).toBeVisible();
  await page.getByLabel(/Required chance of meeting it/).fill('80');
  if (!await page.getByLabel(/SYNTH_LAB-15 can start before SYNTH_LAB-10/).isVisible()) await page.getByText(/^Why the work can overlap/).click();
  await page.getByLabel(/SYNTH_LAB-15 can start before SYNTH_LAB-10/).fill(''); await page.getByRole('button', { name: 'Find recovery options' }).click();
  await expect(check(page)).toBeVisible();
}
const check = (page: Page) => page.locator('.policy-check');

test('the 92.9% plan is withheld and the 86.7% plan is eligible, with the rule that decides it', async ({ page }) => {
  await start(page); await withhold(page); const policy = check(page);
  const held = policy.getByRole('region', { name: 'Withheld plan' }); const eligible = policy.getByRole('region', { name: 'Eligible plan' });
  await expect(held).toContainText('Chance of 92.9%'); await expect(held).toContainText('No person has recorded why the linked work can overlap.');
  await expect(eligible).toContainText('Chance of 86.7%'); await expect(eligible).toContainText('Not given yet. One person other than the proposer must approve it.');
  await policy.getByText('Every rule, plan by plan').click(); const row = policy.getByRole('row', { name: /Every overlap has a recorded reason/ });
  await expect(row).toContainText('king.overlap-confirmed'); await expect(row).toContainText('at most 0'); await expect(row).toContainText('Found: 1'); await expect(row).toContainText('Not met');
  // The chance rule is met by the same plan, so probability did not decide this.
  await expect(policy.getByRole('row', { name: /The plan reaches the required chance/ })).toContainText('Met');
  await policy.getByRole('combobox', { name: /^Plan/ }).selectOption({ label: (await policy.locator('option', { hasText: /^Eligible: / }).first().textContent())! }); await expect(row).toContainText('Found: 0');
  await expect(policy).toContainText('No policy rule contradicts another.');

  await open(page, 'Executive Command Center'); await tab(page, 'Decision brief');
  const brief = page.getByRole('article', { name: 'Decision brief' }); await expect(brief).toContainText(/Withheld: .*92\.9%/); await expect(brief).toContainText(/Eligible for review: .*86\.7%/);
  await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click(); const drawer = page.getByRole('dialog', { name: 'Evidence Inspector' });
  await expect(drawer).toContainText('Policy check SHA-256'); await expect(drawer.getByRole('row', { name: /Every overlap has a recorded reason/ })).toContainText('Not met'); await expect(drawer).toContainText('Passing the policy is not an approval');
});

test('the open rule table is readable in every theme and fits a phone', async ({ page }) => {
  test.setTimeout(90_000); await start(page); await withhold(page); await check(page).getByText('Every rule, plan by plan').click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  for (const theme of ['Professional Light', 'Obsidian Dark', 'Midnight Navy', 'High Contrast']) {
    await open(page, 'Settings'); await settings.getByRole('radio', { name: theme, exact: true }).check(); await settings.getByRole('group', { name: 'Motion' }).getByRole('radio', { name: 'Off', exact: true }).check(); await page.keyboard.press('Escape'); await page.mouse.move(700, 5);
    expect((await measureContrast(page)).findings, theme).toEqual([]);
  }
  for (const width of [1280, 768, 390, 320]) { await page.setViewportSize({ width, height: 800 }); expect(await page.evaluate(() => { const pane = document.querySelector('.workspace-scroll')!; return Math.max(document.documentElement.scrollWidth - innerWidth, pane.scrollWidth - pane.clientWidth); }), String(width)).toBeLessThanOrEqual(0); }
});

test('with a recorded reason nothing is withheld by the overlap rule', async ({ page }) => {
  await start(page); await populate(page); await expect(check(page).getByRole('region', { name: 'Withheld plan' })).toHaveCount(0);
  await expect(check(page).getByRole('region', { name: 'Eligible plan' })).toContainText('Chance of 77.1%');
});

test('Jira evidence that became too old on an open page stops the proposal', async ({ page }) => {
  await page.clock.install(); await start(page, { clock: 'now' }); await open(page, 'Decision Lab'); await tab(page, 'Release Rescue');
  await page.getByRole('button', { name: 'Find recovery options' }).click(); const propose = page.getByRole('button', { name: 'Propose for approval' }); await expect(propose).toBeEnabled();
  await page.clock.fastForward('25:00:00'); await tab(page, 'What-if'); await tab(page, 'Release Rescue');
  await expect(check(page)).toContainText('The Jira evidence is too old. Run the search again.'); await expect(propose).toBeDisabled();
});

test('Evidence Inspector presents the checked model and its limits in a read-only disclosure', async ({ page }) => {
  await start(page);
  await populate(page);
  await open(page, 'Decision DNA & Trust Center');
  await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const assurance = page.getByRole('region', { name: 'Formal Assurance' });
  await expect(assurance).toContainText(/\d+ kernel-checked model theorems · Lean 4\.37\.0/);
  await assurance.getByText('Proof coverage and limits').click();
  await expect(assurance).toContainText('Eligibility requires a valid policy and no withholding row.');
  await expect(assurance).toContainText('Forecast accuracy, Jira writes and receipt authenticity are outside the proofs.');
  await expect(assurance).toContainText('KDPL parsing and conflict detection are tested against fixtures.');
  await expect(assurance).toContainText('Jira identity and permissions, evidence freshness, replay protection and storage transactions depend on runtime checks.');
  await expect(assurance.getByRole('button')).toHaveCount(0);
});

test('Evidence Inspector keeps proofs, bounded checks, observed audit evidence and assumptions apart', async ({ page }) => {
  await start(page);
  await populate(page);
  await open(page, 'Decision DNA & Trust Center');
  await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const temporal = page.getByRole('region', { name: 'Temporal Verification' });
  await expect(temporal.getByRole('heading', { name: '1. Mathematical proofs' })).toBeVisible();
  await expect(temporal.getByRole('heading', { name: '2. Bounded verification' })).toBeVisible();
  await expect(temporal.getByRole('heading', { name: '3. Observed audit evidence' })).toBeVisible();
  await expect(temporal.getByRole('heading', { name: '4. Runtime assumptions and limits' })).toBeVisible();
  await expect(temporal).toContainText(/\d+ kernel-checked theorems about a model of the decision lifecycle/);
  await expect(temporal).toContainText('No counterexample was found.');
  await expect(temporal).toContainText('Liveness holds only under the stated fairness');
  await expect(temporal).toContainText('Approval policy eligibility does not authorize execution.');
  await temporal.getByText('Example counterexample, found in a broken copy').click();
  await expect(temporal.getByLabel('Machine-readable counterexample')).toContainText('king-temporal-counterexample-1');
  await expect(temporal).toContainText('This came from a deliberately broken copy. The real code produced none.');
  // The Formal Assurance wording is unchanged and counts only the original policy and approval theorems.
  await expect(page.getByRole('region', { name: 'Formal Assurance' })).toContainText('16 kernel-checked model theorems · Lean 4.37.0');
  await temporal.getByRole('button', { name: 'Check stored audit trace' }).click();
  await expect(temporal.getByRole('status')).toContainText('NOT VERIFIED. No rule was broken in 4 events across 1 decisions');
  await expect(temporal.getByRole('status')).toContainText('This is not a pass.');
  await expect(temporal.getByRole('status')).toContainText('1 sandbox-authorization event(s) are not part of the approval lifecycle and were set aside.');
  await expect(temporal.getByRole('status')).not.toContainText('PASS.');
  await expect(temporal.getByRole('status')).toContainText('The saved expiry is not in the audit ledger');
});

test('A stored trace violation is shown with its explanation', async ({ page }) => {
  const violation = { property: { id: 'T2', code: 'APPROVAL_BYPASS', name: 'Execution needs approval' }, decisionId: 'decision-9', atIndex: 1, explanation: 'Execution started while the decision was still waiting for approval.' };
  await start(page, { temporal: { ledger: { valid: true, complete: true, sequence: 2, issue: null }, temporal: { verdict: 'VIOLATION', valid: false, eventsChecked: 2, decisions: [{}], violations: [violation], notVerified: [] } } });
  await populate(page);
  await open(page, 'Decision DNA & Trust Center');
  await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const temporal = page.getByRole('region', { name: 'Temporal Verification' });
  await temporal.getByRole('button', { name: 'Check stored audit trace' }).click();
  await expect(temporal.getByRole('status')).toContainText('VIOLATION. 1 violation(s) found.');
  await expect(temporal.getByRole('status')).toContainText('Execution started while the decision was still waiting for approval.');
});

test('A PASS is shown only when the resolver decided every applicable rule, and a broken chain is NOT VERIFIED', async ({ page }) => {
  await start(page, { temporal: { ledger: { valid: true, complete: true, sequence: 4, issue: null }, temporal: { verdict: 'PASS', valid: true, eventsChecked: 4, decisions: [{}], violations: [], notVerified: [] } } });
  await populate(page); await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const temporal = page.getByRole('region', { name: 'Temporal Verification' });
  await temporal.getByRole('button', { name: 'Check stored audit trace' }).click();
  await expect(temporal.getByRole('status')).toContainText('PASS. 4 events across 1 decisions follow the lifecycle rules, and every rule that applies was decided.');
});
test('A broken audit chain makes no order claim', async ({ page }) => {
  await start(page, { temporal: { ledger: { valid: false, complete: false, sequence: 4, issue: 'Audit sequence, linkage, tenant or event digest is invalid.' }, temporal: null } });
  await populate(page); await open(page, 'Decision DNA & Trust Center'); await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const temporal = page.getByRole('region', { name: 'Temporal Verification' });
  await temporal.getByRole('button', { name: 'Check stored audit trace' }).click();
  await expect(temporal.getByRole('status')).toContainText('NOT VERIFIED. The audit hash chain did not verify');
  await expect(temporal.getByRole('status')).toContainText('No claim is made about order.');
});
