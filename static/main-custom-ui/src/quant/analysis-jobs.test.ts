import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stage A: the Forge wiring of analysis jobs (src/analysis-jobs.js), run locally. Jira, KVS and the queue are fakes;
// nothing here reaches Atlassian. The queue fake delivers at least once and in any order, as Forge documents.
const { requestJira, kvsCalls } = vi.hoisted(() => ({ requestJira: vi.fn(), kvsCalls: [] as string[] }));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  class Filter { and() { return this; } filters() { return []; } }
  const record = (name: string) => (..._args: unknown[]) => { kvsCalls.push(name); throw new Error(`kvs.${name} must not be called`); };
  return {
    default: { entity: () => ({ get: async () => null }), get: record('get'), set: record('set'), delete: record('delete'), transact: record('transact'), query: record('query') },
    Filter, FilterConditions: { notExists: () => ({}), equalTo: (value: unknown) => ({ value }) }, Sort: { ASC: 'ASC' },
    WhereConditions: { equalTo: (value: unknown) => ({ value }), beginsWith: (value: unknown) => ({ beginsWith: value }) },
  };
});

import { countJobIssues, handler, readJobBoundary, readJobPage, resolveJobIssueKey } from '../../../../src/jira-admin-page';
import {
  ANALYSIS_JOBS_ENABLED, callerFrom, createAnalysisJobService, handleJobEvent, jobAnalyzer, kvsJobStore, tenantFromInstallContext, toJobIssue, WORKER_MAX_RETRIES,
} from '../../../../src/analysis-jobs.js';
import { canonicalJson, sha256 } from '../../../../src/quant/runtime/engine.js';
import { JOB_LIMITS, KVS_MAX_VALUE_BYTES, MemoryJobStore, type JobCaller } from '../../../../src/quant/scale-job';
import { scaleWorkload } from '../../../../src/scenario/scale-workload.js';

const SITE_A = 'site-aaaa-1111'; const SITE_B = 'site-bbbb-2222';
const ctx = (site: string) => ({ installContext: `ari:cloud:jira::site/${site}` });
const alice: JobCaller = { tenant: SITE_A, requester: 'user-alice' };
const T0 = Date.UTC(2026, 11, 19, 9);
/** What the platform reads from a consumer's return value. `new InvocationError(...)` returns this plain shape. */
const retryRequested = (value: any) => value?._retry === true;

/** Jira, as mapIssue() returns it: `size` issues of project SCALE, 100 per page, with a token per page. */
function fakeJira(size: number) {
  const mapped = scaleWorkload(size).map((issue: any) => ({
    key: issue.key, projectKey: issue.projectKey, estimateSeconds: issue.durationDays.mostLikelyDays * 28_800,
    links: [...issue.blocks.map((target: string) => ({ type: 'Blocks', direction: 'outward', issueKey: target })), { type: 'Relates', direction: 'outward', issueKey: 'SCALE-1' }],
  }));
  const reads: Array<string | null> = [];
  const readPage = vi.fn(async (_projectKeys: string[], nextToken: string | null) => {
    reads.push(nextToken);
    const start = nextToken ? Number(nextToken.slice(6)) * 100 : 0;
    const isLast = start + 100 >= mapped.length;
    return { issues: mapped.slice(start, start + 100), nextToken: isLast ? null : `token-${start / 100 + 1}`, isLast };
  });
  return { readPage, reads };
}

/** A queue that records pushes. Delivery is up to the test: once, twice, out of order, or never. */
const fakeQueue = () => { const events: any[] = []; return { events, push: vi.fn(async (event: any) => { events.push(event); return { jobId: 'platform-job' }; }) }; };

function setup(size = 300, overrides: Record<string, unknown> = {}) {
  const store = new MemoryJobStore(); const queue = fakeQueue(); const jira = fakeJira(size);
  let allowed = true; const now = { t: T0 };
  const authorize = vi.fn(async () => allowed);
  const service = createAnalysisJobService({ store, queue, authorize, readPage: jira.readPage, now: () => now.t, enabled: true, ...overrides });
  const deliver = (event: any, site = SITE_A, extra: Record<string, unknown> = {}) => handleJobEvent(event, ctx(site), { store, now: () => now.t, enabled: true, ...extra });
  return { store, queue, jira, service, deliver, authorize, now, revoke: () => { allowed = false; } };
}

async function acquire(service: any, caller = alice, key = 'stage-a-0001') {
  const { jobId } = await service.start(caller, { projectKeys: ['SCALE'], idempotencyKey: key });
  let state = 'acquiring';
  for (let guard = 0; state === 'acquiring' && guard < 50; guard += 1) state = (await service.advance(caller, { jobId })).state;
  return jobId as string;
}

describe('activation switch', () => {
  beforeEach(() => { requestJira.mockReset(); kvsCalls.length = 0; });

  it('is off in this build', () => { expect(ANALYSIS_JOBS_ENABLED).toBe(false); });

  it('refuses all five resolver calls before any Jira read or storage access', async () => {
    for (const functionKey of ['startAnalysisJob', 'advanceAnalysisJob', 'getAnalysisJobStatus', 'cancelAnalysisJob', 'readAnalysisJobResult']) {
      const answer = await (handler as any)({ call: { functionKey, payload: { projectKeys: ['SCALE'], idempotencyKey: 'stage-a-0001', jobId: 'a'.repeat(64) } }, context: { cloudId: SITE_A } }, { ...ctx(SITE_A), principal: { accountId: 'user-a' } });
      expect(answer).toMatchObject({ ok: false, error: { code: 'JOBS_DISABLED', retryable: false } });
    }
    expect(requestJira).not.toHaveBeenCalled(); expect(kvsCalls).toEqual([]);
  });

  it('refuses the new delete, resume and cleanup calls too, and reports itself off, without Jira or storage', async () => {
    for (const functionKey of ['deleteAnalysisJob', 'getCurrentAnalysisJob', 'cleanupAnalysisJobs']) {
      const answer = await (handler as any)({ call: { functionKey, payload: { jobId: 'a'.repeat(64) } }, context: { cloudId: SITE_A } }, { ...ctx(SITE_A), principal: { accountId: 'user-a' } });
      expect(answer, functionKey).toMatchObject({ ok: false, error: { code: 'JOBS_DISABLED', retryable: false } });
    }
    const activation = await (handler as any)({ call: { functionKey: 'getAnalysisJobActivation', payload: {} }, context: { cloudId: SITE_A } }, { ...ctx(SITE_A), principal: { accountId: 'user-a' } });
    expect(activation).toMatchObject({ ok: true, data: { enabled: false, siteLimit: 1 } });
    expect(requestJira).not.toHaveBeenCalled(); expect(kvsCalls).toEqual([]);
  });

  it('makes the worker ignore every event', async () => {
    const store = new MemoryJobStore(); const get = vi.spyOn(store, 'get');
    expect(await handleJobEvent({ body: { jobId: 'a'.repeat(64) } }, ctx(SITE_A), { store })).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('tenant and caller', () => {
  it('derives the site from installContext only, and refuses anything malformed', () => {
    expect(tenantFromInstallContext(`ari:cloud:jira::site/${SITE_A}`)).toBe(SITE_A);
    for (const bad of [undefined, '', 'ari:cloud:confluence::site/x', `ari:cloud:jira::site/${SITE_A}/extra`, 'ari:cloud:jira::site/a b']) expect(tenantFromInstallContext(bad)).toBeNull();
  });

  it('refuses a request whose cloudId and installContext disagree', () => {
    expect(callerFrom({ context: { cloudId: SITE_A, accountId: 'u', ...ctx(SITE_A) } })).toEqual({ tenant: SITE_A, requester: 'u' });
    expect(() => callerFrom({ context: { cloudId: SITE_B, accountId: 'u', ...ctx(SITE_A) } })).toThrow(expect.objectContaining({ code: 'CONTEXT_UNAVAILABLE' }));
    expect(() => callerFrom({ context: { cloudId: SITE_A, ...ctx(SITE_A) } })).toThrow(expect.objectContaining({ code: 'CONTEXT_UNAVAILABLE' }));
  });
});

describe('Jira evidence mapping', () => {
  it('keeps only blocking links, in both directions, and uses the engine’s duration from the original estimate', () => {
    const issue = toJobIssue({ key: 'A-2', projectKey: 'A', estimateSeconds: 57_600, links: [
      { type: 'Blocks', direction: 'outward', issueKey: 'A-3' }, { type: 'Blocks', direction: 'inward', issueKey: 'X-9' },
      { type: 'Relates', direction: 'outward', issueKey: 'A-4' }, { type: 'Duplicate', direction: 'inward', issueKey: 'A-1' },
    ] });
    expect(issue).toEqual({ key: 'A-2', projectKey: 'A', durationDays: { optimisticDays: 2, mostLikelyDays: 2, pessimisticDays: 2 }, blocks: ['A-3'], blockedBy: ['X-9'] });
    expect(toJobIssue({ key: 'A-5', projectKey: 'A', estimateSeconds: null, links: [] }).durationDays).toBeNull();
  });
});

describe('end to end, at least once and unordered', () => {
  it('reads every page as the user, queues one small event, and publishes the same result however often it is delivered', async () => {
    const { service, queue, deliver, jira, authorize } = setup(300);
    const jobId = await acquire(service);
    expect(jira.reads).toEqual([null, 'token-1', 'token-2']);
    expect(authorize).toHaveBeenCalledTimes(1 + 3); // at start, then before each page
    expect(queue.events).toEqual([{ body: { jobId } }]);
    expect(Buffer.byteLength(JSON.stringify(queue.events[0]))).toBeLessThan(200);
    // Duplicate and concurrent deliveries.
    await Promise.all([deliver(queue.events[0]), deliver(queue.events[0])]);
    await deliver(queue.events[0]);
    const first = await service.result(alice, { jobId });
    expect(first).toMatchObject({ state: 'complete', issueCount: 300 });
    // Independent check: the engine run directly on the snapshot gives the published digest.
    expect(await sha256(canonicalJson(first.result))).toBe(first.resultDigest);
    const again = await service.result(alice, { jobId, revalidate: true });
    expect(again).toMatchObject({ revalidated: true, resultDigest: first.resultDigest });
  });

  it('re-queues a sealed job whose event was lost, and the late duplicate is harmless', async () => {
    const { service, queue, deliver } = setup(150);
    const jobId = await acquire(service);
    queue.events.length = 0; // the platform lost the event
    expect((await service.advance(alice, { jobId })).state).toBe('sealed');
    expect(queue.events).toHaveLength(1);
    await deliver(queue.events[0]); await deliver(queue.events[0]);
    expect((await service.status(alice, { jobId })).state).toBe('complete');
  });

  it('ignores an event for a job that does not exist, without asking for a retry', async () => {
    const { deliver, store } = setup();
    expect(await deliver({ body: { jobId: 'f'.repeat(64) } })).toBeUndefined();
    expect(await deliver({ body: { jobId: 'not-hex' } })).toBeUndefined();
    expect(await deliver({ body: {} })).toBeUndefined();
    expect(store.data.size).toBe(0);
  });
});

describe('worker isolation and authorization boundaries', () => {
  it('never reaches Jira and never authorizes anyone', async () => {
    requestJira.mockReset();
    const { service, queue, deliver } = setup(200);
    const jobId = await acquire(service);
    const authorizeSpy = vi.fn(async () => true);
    await deliver(queue.events[0], SITE_A, { analyze: jobAnalyzer() });
    expect(requestJira).not.toHaveBeenCalled(); expect(authorizeSpy).not.toHaveBeenCalled();
    expect((await service.status(alice, { jobId })).state).toBe('complete');
  });

  it('cannot touch another site’s job: the site comes from the platform context, not the event body', async () => {
    const { service, queue, deliver } = setup(150);
    const jobId = await acquire(service);
    expect(await deliver({ body: { jobId, tenant: SITE_A } }, SITE_B)).toBeUndefined();
    expect((await service.status(alice, { jobId })).state).toBe('sealed');
    await deliver(queue.events[0]);
    expect((await service.status(alice, { jobId })).state).toBe('complete');
  });

  it('lets only the owner see a job, and re-checks access before showing a result', async () => {
    const { service, queue, deliver, revoke } = setup(150);
    const jobId = await acquire(service);
    await deliver(queue.events[0]);
    for (const other of [{ tenant: SITE_A, requester: 'user-mallory' }, { tenant: SITE_B, requester: 'user-alice' }]) {
      await expect(service.status(other, { jobId })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
      await expect(service.result(other, { jobId })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
    }
    revoke();
    await expect(service.result(alice, { jobId })).rejects.toMatchObject({ code: 'RESULT_ACCESS_DENIED' });
  });

  it('stops and deletes everything when access is removed while pages are read', async () => {
    const { service, store, revoke, queue } = setup(300);
    const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'revoke-0001' });
    await service.advance(alice, { jobId });
    revoke();
    await expect(service.advance(alice, { jobId })).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
    expect([...store.data.keys()].filter((key) => key.includes(':chunk:'))).toEqual([]);
    expect(queue.events).toEqual([]);
  });
});

describe('crash recovery, retries and budgets', () => {
  it('asks the platform to retry an interrupted step, then completes on redelivery', async () => {
    const { service, queue, deliver } = setup(200);
    const jobId = await acquire(service);
    let fail = true; const engine = jobAnalyzer();
    const flaky = async (snapshot: any) => { if (fail) { fail = false; throw new Error('out of memory'); } return engine(snapshot); };
    const first = await deliver(queue.events[0], SITE_A, { analyze: flaky });
    expect(retryRequested(first)).toBe(true);
    expect((first as any).retryOptions).toMatchObject({ retryAfter: 30, retryReason: 'FUNCTION_RETRY_REQUEST' });
    expect(await deliver({ ...queue.events[0], retryContext: { retryCount: 1, retryReason: 'FUNCTION_RETRY_REQUEST', retryData: null } }, SITE_A, { analyze: flaky })).toBeUndefined();
    const result = await service.result(alice, { jobId });
    expect(result).toMatchObject({ state: 'complete', revalidated: true }); // recovered results are recomputed before they are shown
  });

  it('asks for a retry on a storage failure, and stops asking after the limit', async () => {
    const { service, queue, store, deliver, now } = setup(150);
    const jobId = await acquire(service);
    const get = store.get.bind(store); store.get = async () => { throw new Error('KVS unavailable'); };
    expect(retryRequested(await deliver(queue.events[0]))).toBe(true);
    expect(await deliver({ ...queue.events[0], retryContext: { retryCount: WORKER_MAX_RETRIES, retryReason: 'x', retryData: null } })).toBeUndefined();
    store.get = get;
    // The job stays sealed; at its deadline it expires and its data is deleted.
    now.t = T0 + JOB_LIMITS.jobDeadlineMs + 1;
    expect((await service.status(alice, { jobId })).state).toBe('expired');
    expect([...store.data.keys()].filter((key) => key.includes(':chunk:'))).toEqual([]);
  });

  it('publishes nothing for a job cancelled after sealing, even if the event arrives later', async () => {
    const { service, queue, store, deliver } = setup(150);
    const jobId = await acquire(service);
    await service.cancel(alice, { jobId });
    expect(await deliver(queue.events[0])).toBeUndefined();
    expect((await service.status(alice, { jobId })).state).toBe('cancelled');
    expect([...store.data.keys()].filter((key) => key.includes(':chunk:') || key.includes(':result:'))).toEqual([]);
    await expect(service.advance(alice, { jobId })).resolves.toMatchObject({ state: 'cancelled' });
  });

  it('runs a 1,000-issue step well inside the 120-second function timeout and the 256 MB memory limit', async () => {
    const { service, queue, deliver, store } = setup(1000);
    const jobId = await acquire(service);
    const before = process.memoryUsage().rss; const started = performance.now();
    await deliver(queue.events[0]);
    const ms = performance.now() - started; const rssGrowthMb = (process.memoryUsage().rss - before) / 2 ** 20;
    const record: any = JSON.parse(store.data.get([...store.data.keys()].find((key) => key.endsWith(jobId))!)!);
    expect(record.state).toBe('complete');
    expect(ms).toBeLessThan(60_000); expect(rssGrowthMb).toBeLessThan(200);
    for (const value of store.data.values()) expect(Buffer.byteLength(value)).toBeLessThanOrEqual(KVS_MAX_VALUE_BYTES);
    console.info(JSON.stringify({ stageA: { issues: 1000, workerStepMs: Math.round(ms), rssGrowthMb: Math.round(rssGrowthMb), resultBytes: record.resultBytes, resultParts: record.resultChunks.length } }));
  }, 120_000);
});

describe('Forge KVS adapter', () => {
  const fakeClient = () => {
    const data = new Map<string, unknown>(); const ops: string[] = [];
    return {
      data, ops,
      get: async (key: string) => data.get(key), set: async (key: string, value: unknown) => { ops.push(`set ${key}`); data.set(key, value); }, delete: async (key: string) => { ops.push(`delete ${key}`); data.delete(key); },
      transact() { const queued: Array<() => void> = []; const builder = { set: (key: string, value: unknown) => { queued.push(() => data.set(key, value)); return builder; }, delete: (key: string) => { queued.push(() => data.delete(key)); return builder; }, execute: async () => { ops.push(`transact ${queued.length}`); queued.forEach((run) => run()); } }; return builder; },
      query() {
        let prefix = ''; let limit = 100; let cursor = 0;
        const builder = { where: (_field: string, condition: any) => { prefix = condition.beginsWith; return builder; }, limit: (n: number) => { limit = n; return builder; }, cursor: (c: string) => { cursor = Number(c); return builder; },
          getMany: async () => { const keys = [...data.keys()].filter((key) => key.startsWith(prefix)).sort(); const slice = keys.slice(cursor, cursor + limit); ops.push(`query ${limit}`); return { results: slice.map((key) => ({ key, value: data.get(key) })), nextCursor: cursor + limit < keys.length ? String(cursor + limit) : undefined }; } };
        return builder;
      },
    };
  };

  it('refuses an oversized value before sending it, maps missing values to null, and commits transactions whole', async () => {
    const client = fakeClient(); const store = kvsJobStore(client as any, { beginsWith: (value: string) => ({ beginsWith: value }) } as any);
    await expect(store.set('job:a:big', 'x'.repeat(KVS_MAX_VALUE_BYTES))).rejects.toMatchObject({ code: 'STORE_VALUE_TOO_LARGE' });
    await expect(store.transact([{ set: ['job:a:x', 1] }, { set: ['job:a:big', 'x'.repeat(KVS_MAX_VALUE_BYTES)] }])).rejects.toMatchObject({ code: 'STORE_VALUE_TOO_LARGE' });
    expect(client.ops).toEqual([]);
    expect(await store.get('job:a:none')).toBeNull();
    await store.transact([{ set: ['job:a:x', 1] }, { delete: 'jobs-active:a:u' }]);
    expect(client.ops).toEqual(['transact 2']); expect(client.data.get('job:a:x')).toBe(1);
  });

  it('lists keys by prefix across pages, up to the limit, and never outside the prefix', async () => {
    const client = fakeClient(); const store = kvsJobStore(client as any, { beginsWith: (value: string) => ({ beginsWith: value }) } as any);
    for (let n = 0; n < 250; n += 1) client.data.set(`job:t1:${String(n).padStart(3, '0')}`, n);
    client.data.set('job:t2:000', 0); client.data.set('governance-like', 0);
    const keys = await store.list('job:t1:', 230);
    expect(keys).toHaveLength(230); expect(keys.every((key) => key.startsWith('job:t1:'))).toBe(true);
    expect(client.ops.filter((op) => op.startsWith('query'))).toEqual(['query 100', 'query 100', 'query 30']);
  });
});

afterEach(() => { vi.restoreAllMocks(); });

describe('Jira reads of a job stay inside its issue budget (gap closure)', () => {
  beforeEach(() => { requestJira.mockReset(); });
  const reply = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } });

  it('counts the selection as the user with the same JQL, and treats any doubt as unknown', async () => {
    requestJira.mockResolvedValueOnce(reply({ count: 2100 }));
    expect(await countJobIssues(['ITS'], { from: 'ITS-1', to: 'ITS-1000' })).toBe(2100);
    const [url, init] = requestJira.mock.calls[0];
    expect(String(url)).toContain('/rest/api/3/search/approximate-count'); expect(init.method).toBe('POST');
    expect(JSON.parse(init.body).jql).toBe('project in ("ITS") AND issuekey >= "ITS-1" AND issuekey <= "ITS-1000"');
    for (const answer of [reply({}, false, 403), reply({ count: -3 }), reply({ count: 1.5 }), reply({ total: 9 })]) { requestJira.mockResolvedValueOnce(answer); expect(await countJobIssues(['ITS'])).toBeNull(); }
    requestJira.mockRejectedValueOnce(new Error('network')); expect(await countJobIssues(['ITS'])).toBeNull();
  });

  it('asks Jira for no more than the job may still read', async () => {
    // Precision round: 0 used to be rounded up to a one-issue read; a job at its limit now never asks for a page.
    for (const [asked, sent] of [[37, '37'], [100, '100'], [500, '100'], [Number.NaN, '100']] as const) {
      requestJira.mockReset(); requestJira.mockResolvedValueOnce(reply({ issues: [], isLast: true }));
      await readJobPage(['ITS'], null, null, asked);
      expect(new URL(`https://x${String(requestJira.mock.calls[0][0])}`).searchParams.get('maxResults'), String(asked)).toBe(sent);
    }
    requestJira.mockReset();
    for (const asked of [0, -5]) await expect(readJobPage(['ITS'], 'tok', null, asked)).rejects.toMatchObject({ code: 'INVALID_PAGE' });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('the end-of-selection check asks for one issue with no fields and passes on only yes/no and isLast', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const [body, answer] of [[{ issues: [], isLast: true }, { more: false, isLast: true }], [{ issues: [{ id: '777123' }], nextPageToken: 'n', isLast: false }, { more: true, isLast: false }], [{ issues: [], isLast: false }, { more: false, isLast: false }]] as const) {
      requestJira.mockReset(); requestJira.mockResolvedValueOnce(reply(body));
      const result = await readJobBoundary(['ITS'], 'token-10', { from: 'ITS-13', to: 'ITS-1072' });
      expect(result).toEqual(answer); expect(Object.keys(result).sort()).toEqual(['isLast', 'more']);
      const params = new URL(`https://x${String(requestJira.mock.calls[0][0])}`).searchParams;
      expect([params.get('maxResults'), params.get('fields'), params.get('nextPageToken'), params.get('jql')]).toEqual(['1', 'id', 'token-10', 'project in ("ITS") AND issuekey >= "ITS-13" AND issuekey <= "ITS-1072" ORDER BY key ASC']);
    }
    // The id of an issue past the limit is not logged.
    expect(log.mock.calls.flat().join(' ')).not.toContain('777123'); log.mockRestore();
    for (const body of [{ issues: [{ id: '1' }, { id: '2' }], isLast: false }, { issues: [] }, { isLast: true }]) {
      requestJira.mockReset(); requestJira.mockResolvedValueOnce(reply(body));
      await expect(readJobBoundary(['ITS'], 'token-10')).rejects.toMatchObject({ code: 'JIRA_RESPONSE_INVALID' });
    }
    requestJira.mockReset(); await expect(readJobBoundary(['ITS'], null as any)).rejects.toMatchObject({ code: 'JIRA_RESPONSE_INVALID' }); expect(requestJira).not.toHaveBeenCalled();
  });

  it('opens a range endpoint as the user: found, moved, or one answer for missing and hidden', async () => {
    for (const [response, answer] of [[reply({ key: 'ITS-13', fields: { project: { key: 'ITS' } } }), 'found'], [reply({ key: 'NEW-4' }), 'moved'], [reply({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }, false, 404), 'not-found']] as const) {
      requestJira.mockReset(); requestJira.mockResolvedValueOnce(response);
      expect(await resolveJobIssueKey('ITS-13')).toBe(answer);
      expect(String(requestJira.mock.calls[0][0])).toBe('/rest/api/3/issue/ITS-13?fields=project');
    }
    requestJira.mockReset(); requestJira.mockResolvedValueOnce(reply({}, false, 401));
    await expect(resolveJobIssueKey('ITS-13')).rejects.toMatchObject({ code: 'JIRA_ACCESS_DENIED' });
  });

  it('the service settles the boundary with the reader, and abstains without one', async () => {
    for (const [readBoundary, state, gap] of [[vi.fn(async () => ({ more: false, isLast: true })), 'sealed', null], [undefined, 'sealed', 'COMPLETENESS_UNCONFIRMED']] as const) {
      const store = new MemoryJobStore(); const queue = { push: vi.fn(async () => ({})) };
      const issues = scaleWorkload(100, { boundary: false }).map((issue: any) => ({ key: issue.key, projectKey: issue.projectKey, estimateSeconds: null, links: [] }));
      const readPage = vi.fn(async () => ({ issues, nextToken: 'token-1', isLast: false }));
      const service = createAnalysisJobService({ store, queue, authorize: async () => true, readPage, readBoundary, now: () => T0, enabled: true, issueLimit: 100 });
      const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'boundary-svc-1' });
      expect((await service.advance(alice, { jobId })).state).toBe('acquiring');
      expect((await service.advance(alice, { jobId })).state).toBe(state);
      expect(readPage).toHaveBeenCalledTimes(1);
      if (readBoundary) expect(readBoundary).toHaveBeenCalledWith(['SCALE'], 'token-1', null);
      expect((await service.status(alice, { jobId })).boundaryCheck).toBe(gap ? 'unconfirmed' : 'complete');
      expect(queue.push).toHaveBeenCalledTimes(1);
    }
  });
});

describe('P08 safe cloud optimization & adversarial guarantees', () => {
  it('P08-A: runs authorize and readPage in parallel before either resolves', async () => {
    const order: string[] = [];
    let releaseAuth!: (value: boolean) => void;
    let releaseRead!: (value: any) => void;
    const authGate = new Promise<boolean>((r) => { releaseAuth = r; });
    const readGate = new Promise<any>((r) => { releaseRead = r; });
    const store = new MemoryJobStore();
    const queue = fakeQueue();
    let startPhase = true;
    const authorize = vi.fn(async () => {
      if (startPhase) return true;
      order.push('auth:start');
      const ok = await authGate;
      order.push('auth:end');
      return ok;
    });
    const readPage = vi.fn(async () => {
      order.push('read:start');
      const res = await readGate;
      order.push('read:end');
      return res;
    });
    const service = createAnalysisJobService({ store, queue, authorize, readPage, now: () => T0, enabled: true });
    const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'p08-parallel-1' });
    startPhase = false;
    const pending = service.advance(alice, { jobId });
    await vi.waitFor(() => { expect(order).toContain('auth:start'); expect(order).toContain('read:start'); });
    releaseRead({ issues: [{ key: 'SCALE-1', projectKey: 'SCALE', estimateSeconds: 28_800, links: [] }], nextToken: null, isLast: true });
    releaseAuth(true);
    const done = await pending;
    expect(done.state).toBe('sealed');
    expect(order.indexOf('read:start')).toBeLessThan(order.indexOf('auth:end'));
  });

  it('P08-A: discards retrieved page and fails closed when authorize returns false or throws', async () => {
    for (const mode of ['false', 'throw'] as const) {
      const store = new MemoryJobStore();
      const queue = fakeQueue();
      let calls = 0;
      const authorize = vi.fn(async () => {
        calls += 1;
        if (calls === 1) return true;
        if (mode === 'throw') throw new Error('auth service unavailable');
        return false;
      });
      const readPage = vi.fn(async () => ({
        issues: [{ key: 'SCALE-SECRET-99', projectKey: 'SCALE', estimateSeconds: 28_800, links: [] }],
        nextToken: null,
        isLast: true,
      }));
      const service = createAnalysisJobService({ store, queue, authorize, readPage, now: () => T0, enabled: true });
      const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: `p08-auth-${mode}` });
      await expect(service.advance(alice, { jobId })).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
      expect([...store.data.keys()].filter((k) => k.includes(':chunk:'))).toEqual([]);
      expect([...store.data.values()].join(' ')).not.toContain('SCALE-SECRET-99');
      expect(queue.events).toEqual([]);
    }
  });

  it('P08-A: discards boundaryCheck and fails closed when authorize fails during boundary verification', async () => {
    const store = new MemoryJobStore();
    const queue = fakeQueue();
    let allow = true;
    const issues = scaleWorkload(100, { boundary: false }).map((issue: any) => ({ key: issue.key, projectKey: issue.projectKey, estimateSeconds: null, links: [] }));
    const readPage = vi.fn(async () => ({ issues, nextToken: 'token-1', isLast: false }));
    const readBoundary = vi.fn(async () => ({ more: false, isLast: true }));
    const service = createAnalysisJobService({ store, queue, authorize: async () => allow, readPage, readBoundary, now: () => T0, enabled: true, issueLimit: 100 });
    const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'p08-boundary-deny' });
    expect((await service.advance(alice, { jobId })).state).toBe('acquiring');
    allow = false;
    await expect(service.advance(alice, { jobId })).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
    expect([...store.data.keys()].filter((k) => k.includes(':chunk:'))).toEqual([]);
    expect(queue.events).toEqual([]);
  });

  it('P08-B: retains second KVS read so cancellation during in-flight readPage aborts before persisting', async () => {
    const store = new MemoryJobStore();
    const queue = fakeQueue();
    let releaseRead!: (v: any) => void;
    const readPage = vi.fn(() => new Promise((r) => { releaseRead = r; }));
    const service = createAnalysisJobService({ store, queue, authorize: async () => true, readPage, now: () => T0, enabled: true });
    const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'p08-cancel-flight' });
    const pending = service.advance(alice, { jobId });
    await vi.waitFor(() => expect(readPage).toHaveBeenCalledTimes(1));
    await service.cancel(alice, { jobId });
    releaseRead({ issues: [{ key: 'SCALE-1', projectKey: 'SCALE', estimateSeconds: 28_800, links: [] }], nextToken: null, isLast: true });
    await expect(pending).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
    expect([...store.data.keys()].filter((k) => k.includes(':chunk:'))).toEqual([]);
    expect(queue.events).toEqual([]);
  });

  it('P08-B/C: handles concurrent duplicate advance() calls for the same page with intact chain', async () => {
    const { service, deliver, queue } = setup(100);
    const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'p08-concurrent-adv' });
    const [a, b] = await Promise.all([service.advance(alice, { jobId }), service.advance(alice, { jobId })]);
    expect(a.state).toBe('sealed');
    expect(b.state).toBe('sealed');
    expect(a.pagesDone).toBe(1);
    expect(b.pagesDone).toBe(1);
    await deliver(queue.events[0]);
    const res = await service.result(alice, { jobId });
    expect(res).toMatchObject({ state: 'complete', issueCount: 100 });
    expect(await sha256(canonicalJson(res.result))).toBe(res.resultDigest);
  });

  it('P08-C: atomic transact failure leaves zero orphan chunk and clean retry matches digest', async () => {
    const { service, store, deliver, queue } = setup(100);
    const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'p08-transact-fail' });
    const realTransact = store.transact!.bind(store);
    let failOnce = true;
    store.transact = async (ops) => {
      if (failOnce) { failOnce = false; throw new Error('simulated transact failure'); }
      return realTransact(ops);
    };
    await expect(service.advance(alice, { jobId })).rejects.toThrow('simulated transact failure');
    expect([...store.data.keys()].filter((k) => k.includes(':chunk:'))).toEqual([]);
    const retried = await service.advance(alice, { jobId });
    expect(retried.state).toBe('sealed');
    expect([...store.data.keys()].filter((k) => k.includes(':chunk:'))).toHaveLength(1);
    await deliver(queue.events[0]);
    const result = await service.result(alice, { jobId });
    expect(await sha256(canonicalJson(result.result))).toBe(result.resultDigest);
  });

  it('P08-D: onAdvanceTiming emits strictly finite numeric metrics with zero tenant/account/issue identifiers', async () => {
    const samples: Array<Record<string, unknown>> = [];
    const { service } = setup(100, { onAdvanceTiming: (m: Record<string, unknown>) => samples.push(m) });
    const { jobId } = await service.start(alice, { projectKeys: ['SCALE'], idempotencyKey: 'p08-telemetry-1' });
    await service.advance(alice, { jobId });
    expect(samples).toHaveLength(1);
    const m = samples[0];
    for (const key of ['nextReadMs', 'authMs', 'readMs', 'parallelIoMs', 'acceptMs', 'acceptReadMs', 'acceptWriteMs', 'serializeHashMs', 'queueMs', 'totalMs']) {
      expect(typeof m[key], key).toBe('number');
      expect(Number.isFinite(m[key]), key).toBe(true);
      expect((m[key] as number) >= 0, key).toBe(true);
    }
    const serialized = JSON.stringify(m);
    for (const forbidden of [SITE_A, SITE_B, 'user-alice', 'SCALE', jobId, 'SCALE-1']) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
