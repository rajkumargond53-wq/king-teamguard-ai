import { test, type Page } from '@playwright/test';
import { installWorkspaceFixture } from '../e2e/workspace-fixture';

/**
 * Time from a click on a workspace to its first painted frame, with the synthetic
 * release open. The processor is slowed four times to stand in for an ordinary
 * laptop. It uses no helper that newer tests added, so it also runs on older builds.
 * It measures the development server's build and makes no claim about Forge.
 */
test('workspace navigation', async ({ page }: { page: Page }) => {
  test.setTimeout(180_000); await installWorkspaceFixture(page); await page.addInitScript(() => localStorage.setItem('teamguard-welcome', 'closed'));
  await page.goto('/teamguard-dashboard.html'); const nav = (name: string) => page.locator('#workspace-sidebar').getByRole('button', { name, exact: true });
  await nav('Scenario Lab').click(); await nav('Decision Lab').click(); await page.getByRole('tab', { name: 'Release Rescue' }).click();
  await page.getByRole('button', { name: 'Find recovery options' }).click(); await page.getByRole('button', { name: 'Verify receipt' }).waitFor();
  const session = await page.context().newCDPSession(page); await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const names = ['Executive Command Center', 'Decision Lab', 'Governance & Execution', 'Decision DNA & Trust Center']; const seen: Record<string, number[]> = {};
  for (let round = 0; round < 16; round += 1) for (const name of names) {
    const ms = await nav(name).evaluate((button: HTMLElement) => new Promise<number>((done) => { const from = performance.now(); button.click(); requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => done(performance.now() - from); channel.port2.postMessage(0); }); }));
    if (round) (seen[name] ??= []).push(ms); // The first round warms up the code.
  }
  for (const [name, values] of Object.entries(seen)) { values.sort((a, b) => a - b); console.log(`${name}: median ${values[7].toFixed(0)} ms, ${values[0].toFixed(0)} to ${values[14].toFixed(0)} ms`); }
});
