import { test } from '@playwright/test';
import { open, populate, start } from './pages';

/**
 * Time the same interactions on two versions of the interface. It reports numbers
 * and judges nothing. The fixture answers locally, so this measures the browser only.
 */
test('interface timing', async ({ page }) => {
  test.setTimeout(120_000);
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];
  await page.setViewportSize({ width: 1280, height: 900 });
  await start(page); await populate(page);
  const switches: Record<string, number> = {};
  for (const name of ['Executive Command Center', 'Decision Lab', 'Governance & Execution', 'Decision DNA & Trust Center']) {
    const times: number[] = [];
    for (let round = 0; round < 15; round += 1) {
      await open(page, name === 'Decision Lab' ? 'Governance & Execution' : 'Decision Lab');
      times.push(await page.evaluate((label) => new Promise<number>((resolve) => {
        const from = performance.now(); document.querySelector<HTMLElement>(`#workspace-sidebar [aria-label="${label}"]`)!.click();
        requestAnimationFrame(() => { void document.body.offsetHeight; setTimeout(() => resolve(performance.now() - from)); });
      }), name));
    }
    switches[name] = Number(median(times).toFixed(1));
  }
  const loads: number[] = [];
  for (let round = 0; round < 7; round += 1) { await page.reload(); await page.locator('.kpi-grid, .trust-grid').first().waitFor(); loads.push(await page.evaluate(() => new Promise<number>((resolve) => new PerformanceObserver((list) => list.getEntriesByName('first-contentful-paint').forEach((entry) => resolve(entry.startTime))).observe({ type: 'paint', buffered: true })))); }
  console.log('TIMING', JSON.stringify({ switchMs: switches, firstPaintMs: Number(median(loads).toFixed(0)), nodes: await page.evaluate(() => document.querySelectorAll('*').length) }));
});
