import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4174', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev -- --mode test --host 127.0.0.1 --port 4174',
    url: 'http://127.0.0.1:4174/jira-admin-page.html',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
