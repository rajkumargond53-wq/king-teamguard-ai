import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
let buildCommit = 'unknown';
try {
  buildCommit = execSync('git rev-parse --short HEAD', { cwd: here, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim() || 'unknown';
} catch { /* Non-git archive builds report "unknown" truthfully. */ }

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: {
    __TEAMGUARD_BUILD_COMMIT__: JSON.stringify(buildCommit),
  },
  // Playwright runs outside Atlassian and cannot initialize Forge Bridge.
  // The test alias is never used by the production bundle or tunnel mode.
  resolve: {
    alias: {
      // The passport verifier reuses the engine, which asks node:crypto for SHA-256. A browser has no
      // node:crypto, so the page gets a small stand-in that uses the passport's own SHA-256 instead.
      'node:crypto': resolve(here, '../../verifier/src/shim-crypto.ts'),
      ...(mode === 'test' ? { '@forge/bridge': resolve(here, 'src/lib/test-bridge.ts') } : {}),
    },
  },
  base: './',
  build: {
    outDir: 'build',
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        'entry': `${here}jira-admin-page.html`,
        'entry-2': `${here}jira-issue-panel.html`,
        'entry-3': `${here}teamguard-dashboard.html`,
      },
    },
  },
}));
