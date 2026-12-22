import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The live analysis resolver, with Jira mocked. Retries run in simulated time: nothing really waits.
const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  class Filter { and() { return this; } filters() { return []; } }
  return { default: { entity: () => ({ get: async () => null }), transact: () => { throw new Error('unused'); } }, Filter, FilterConditions: { notExists: () => ({}), equalTo: (value: unknown) => ({ value }) }, Sort: { ASC: 'ASC' }, WhereConditions: { equalTo: (value: unknown) => ({ value }) } };
});

import { handler, retryEnvironment } from '../../../../src/jira-admin-page';

const invoke = (payload: unknown) => handler({ call: { functionKey: 'runDecisionAnalysis', payload }, context: { cloudId: 'tenant-a', accountId: 'user-a' } }, { principal: { accountId: 'user-a' } }) as Promise<any>;
const response = (body: unknown, status = 200, retryAfter: string | null = null) => ({ status, ok: status < 300, json: async () => body, headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter : null) } });
const issue = (n: number) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: 28_800, issuelinks: [] } });
const searches = () => requestJira.mock.calls.filter(([url]) => String(url).includes('/search/jql')).length;

/** Answer project checks normally, and search requests with the given responses in order (the last one repeats). */
const jira = (...searchAnswers: Array<ReturnType<typeof response>>) => {
  let call = 0;
  requestJira.mockImplementation(async (url: string) => (url.includes('/search/jql') ? searchAnswers[Math.min(call++, searchAnswers.length - 1)] : response({ id: '1', key: 'LIVE' })));
};

const original = { ...retryEnvironment }; let sleeps: number[] = [];
beforeEach(() => {
  requestJira.mockReset(); sleeps = [];
  // Simulated time: sleeping only moves the clock. The retrieval budget uses performance.now, so it moves too.
  let offset = 0; const base = performance.now.bind(performance);
  vi.spyOn(performance, 'now').mockImplementation(() => base() + offset);
  retryEnvironment.now = () => performance.now();
  retryEnvironment.sleep = async (ms: number) => { sleeps.push(ms); offset += ms; };
  retryEnvironment.random = () => 0.5;
});
afterEach(() => { Object.assign(retryEnvironment, original); vi.restoreAllMocks(); });

describe('live analysis retrieval: bounded retries', () => {
  it('completes after Jira rate-limits once, waiting as long as Retry-After asks', async () => {
    jira(response({}, 429, '1'), response({ issues: [issue(1), issue(2)], isLast: true }));
    const result = await invoke({ projectKeys: ['LIVE'], seed: 7 });
    expect(result.ok).toBe(true);
    expect(result.data.retrieval).toMatchObject({ state: 'complete', issueCount: 2 });
    expect(searches()).toBe(2); expect(sleeps).toEqual([2000]);
  });

  it('recovers from a transient 503 with the recommended backoff', async () => {
    jira(response({}, 503), response({}, 503), response({ issues: [issue(1)], isLast: true }));
    expect((await invoke({ projectKeys: ['LIVE'], seed: 7 })).ok).toBe(true);
    expect(sleeps).toEqual([2000, 4000]);
  });

  it('does not wait past the retrieval budget: a long Retry-After fails at once with the usual error', async () => {
    jira(response({}, 429, '60'), response({ issues: [issue(1)], isLast: true }));
    expect(await invoke({ projectKeys: ['LIVE'], seed: 7 })).toMatchObject({ ok: false, error: { code: 'JIRA_RATE_LIMITED', retryable: true } });
    expect(searches()).toBe(1); expect(sleeps).toEqual([]);
  });

  it('stops within the budget when Jira stays unavailable, and reports the real failure', async () => {
    jira(response({}, 503));
    expect(await invoke({ projectKeys: ['LIVE'], seed: 7 })).toMatchObject({ ok: false, error: { code: 'JIRA_REQUEST_FAILED', retryable: true } });
    expect(searches()).toBeLessThanOrEqual(5);
    expect(sleeps.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(10_000);
  });

  it('never retries a refusal: access denied is reported after one request', async () => {
    jira(response({}, 403), response({ issues: [issue(1)], isLast: true }));
    expect(await invoke({ projectKeys: ['LIVE'], seed: 7 })).toMatchObject({ ok: false, error: { code: 'JIRA_ACCESS_DENIED' } });
    expect(searches()).toBe(1); expect(sleeps).toEqual([]);
  });

  it('gives exactly the same analysis, hashes included, after a retry as without one', async () => {
    // Both runs read Jira at the same wall-clock time, so the capture time bound into every hash is the same.
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-19T09:00:00.000Z'));
    try {
      const strip = (data: any) => { const copy = structuredClone(data); delete copy.engineLatencyMs; return copy; };
      jira(response({ issues: [issue(1), issue(2), issue(3)], isLast: true }));
      const clean = await invoke({ projectKeys: ['LIVE'], seed: 7 });
      requestJira.mockReset(); jira(response({}, 429, '1'), response({ issues: [issue(1), issue(2), issue(3)], isLast: true }));
      const retried = await invoke({ projectKeys: ['LIVE'], seed: 7 });
      expect(sleeps).toEqual([2000]);
      expect(strip(retried.data)).toEqual(strip(clean.data));
    } finally { vi.useRealTimers(); }
  });
});
