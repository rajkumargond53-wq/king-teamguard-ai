// Test-mode-only bridge shim. Production and Forge tunnel builds always use
// @forge/bridge; Playwright must explicitly install a fixture resolver.
declare global { interface Window { __FORGE_TEST_RESOLVER__?: (key: string, payload: unknown) => Promise<unknown> } }
export async function invoke<T>(functionKey: string, payload?: unknown): Promise<T> {
  const resolver = window.__FORGE_TEST_RESOLVER__;
  if (!resolver) throw new Error('Forge Bridge is unavailable in the browser-test harness.');
  return await resolver(functionKey, payload) as T;
}
/** Outside Jira there is no theme to follow. A test can install one that behaves like the host. */
declare global { interface Window { __FORGE_TEST_THEME__?: () => Promise<void> } }
export const view = { theme: { enable: async () => { if (!window.__FORGE_TEST_THEME__) throw new Error('No host theme.'); await window.__FORGE_TEST_THEME__(); } } };

export const events = { on: async (topic: string, listener: () => void) => {
  window.addEventListener(topic, listener);
  return { unsubscribe: async () => window.removeEventListener(topic, listener) };
} };

export const router = { navigate: async (destination: unknown) => {
  window.dispatchEvent(new CustomEvent('FORGE_TEST_NAVIGATE', { detail: destination }));
} };

/** Test-only stand-in for requestJira. A test must install a fixture; without one every Jira read fails closed. */
declare global { interface Window { __FORGE_TEST_JIRA__?: (path: string, init?: unknown) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> } }
export async function requestJira(path: string, init?: unknown) {
  const handler = window.__FORGE_TEST_JIRA__;
  if (!handler) throw new Error('Jira is unavailable in the browser-test harness.');
  return await handler(path, init);
}
