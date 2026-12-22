import { test } from '@playwright/test';
import { open, populate, start } from './pages';

for (const [label, width] of [['desktop', 1280], ['phone', 390]] as const) {
  test(`formal assurance on ${label}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 1500 : 1000 });
    await start(page);
    await populate(page);
    await open(page, 'Decision DNA & Trust Center');
    await page.getByRole('button', { name: 'Inspect evidence' }).click();
    const section = page.getByRole('region', { name: 'Formal Assurance' });
    await section.getByText('Proof coverage and limits').click();
    await section.screenshot({ path: `../../docs/formal-assurance/${label}.png`, animations: 'disabled' });
  });
}
