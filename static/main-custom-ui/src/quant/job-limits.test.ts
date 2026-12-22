import { describe, expect, it, vi } from 'vitest';
// Gap closure: a job never reads past its issue limit (the hosted run read 2,100 issues against an authorized 1,000).
vi.mock('@forge/api', () => ({ default: {}, route: () => '', getAppContext: () => { throw new Error('no runtime'); } }));
import { JOB_ISSUE_LIMIT, createAnalysisJobService } from '../../../../src/analysis-jobs.js';
import { acceptPage, jobStorageReport, JOB_LIMITS, MemoryJobStore, nextPageRequest, startJob, type JobCaller, type JobPage, type JobPorts } from '../../../../src/quant/scale-job';
import { pagesOf, scaleWorkload } from '../../../../src/scenario/scale-workload.js';

const T0 = Date.UTC(2026, 11, 20, 9);
const alice: JobCaller = { tenant: 'site-a', requester: 'alice' };
const ports = (extra: Partial<JobPorts> = {}): JobPorts => ({ authorize: async () => true, analyze: async () => ({}), ...extra });
const start = (store: MemoryJobStore, p: JobPorts, issueLimit?: number) => startJob(store, p, alice, { projectKeys: ['SCALE'], idempotencyKey: 'limit-test-1' }, T0, { issueLimit });

/** A Jira stand-in that honours maxResults, like the real enhanced search. */
function jira(total: number) {
  const issues = scaleWorkload(total, { boundary: false }); const requests: number[] = [];
  const read = (offset: number, maxResults: number) => { requests.push(maxResults); const slice = issues.slice(offset, offset + maxResults); return { issues: slice, isLast: offset + slice.length >= issues.length }; };
  return { issues, requests, read };
}

describe('the issue limit is enforced before reading', () => {
  it('stops exactly at the limit, asks only for what is left, and never requests a page past it', async () => {
    const store = new MemoryJobStore(); const { jobId } = await start(store, ports(), 250); const source = jira(1_500); let offset = 0; let last;
    for (;;) {
      const next = await nextPageRequest(store, alice, jobId, T0); if (!next || next.boundaryCheck) break;
      const page = source.read(offset, next.maxResults); offset += page.issues.length;
      last = await acceptPage(store, ports(), alice, jobId, { index: next.index, issues: page.issues as any, nextToken: page.isLast ? null : `t${offset}`, isLast: page.isLast }, T0);
    }
    expect(source.requests).toEqual([100, 100, 50]);
    // Precision round (L1): at exactly the limit, with more to come, the job waits for the end-of-selection check
    // instead of sealing as incomplete. nextPageRequest then asks for no page (maxResults 0), only the check.
    expect(last!.record).toMatchObject({ state: 'acquiring', issueCount: 250, boundaryCheck: 'pending' });
  });

  it('a selection of exactly the limit is complete, not cut short', async () => {
    const store = new MemoryJobStore(); const { jobId } = await start(store, ports(), 200); let last;
    for (const page of pagesOf(scaleWorkload(200, { boundary: false }), 100) as JobPage[]) last = await acceptPage(store, ports(), alice, jobId, page, T0);
    expect(last!.record).toMatchObject({ state: 'sealed', issueCount: 200, retrievalGap: null });
  });

  it('refuses a page holding more than the remaining budget, without storing it', async () => {
    const store = new MemoryJobStore(); const { jobId } = await start(store, ports(), 150);
    const pages = pagesOf(scaleWorkload(300, { boundary: false }), 100) as JobPage[];
    await acceptPage(store, ports(), alice, jobId, pages[0], T0);
    await expect(acceptPage(store, ports(), alice, jobId, pages[1], T0)).rejects.toMatchObject({ code: 'INVALID_PAGE' });
    expect((await jobStorageReport(store, alice.tenant)).snapshotChunks).toBe(1);
  });

  it('refuses a selection counted over the limit before anything is read or stored', async () => {
    const store = new MemoryJobStore(); const count = vi.fn(async () => 2_100);
    await expect(start(store, ports({ count }), 1_000)).rejects.toMatchObject({ code: 'SELECTION_TOO_LARGE' });
    expect(count).toHaveBeenCalledWith(alice, ['SCALE'], null); expect(store.data.size).toBe(0);
  });

  it('goes ahead when the count is unknown or fails, and still stops at the limit', async () => {
    for (const count of [async () => null, async () => { throw new Error('count down'); }, async () => -1]) {
      const store = new MemoryJobStore(); const { record } = await start(store, ports({ count }), 100);
      expect(record).toMatchObject({ issueLimit: 100, preCount: null });
    }
    const store = new MemoryJobStore(); const { record } = await start(store, ports({ count: async () => 90 }), 100);
    expect(record.preCount).toBe(90);
  });

  it('accepts only limits inside the ceiling, and old records keep the ceiling', async () => {
    for (const limit of [0, -1, 1.5, JOB_LIMITS.maxIssues + 1]) await expect(start(new MemoryJobStore(), ports(), limit)).rejects.toMatchObject({ code: 'INVALID_JOB' });
    const store = new MemoryJobStore(); const { jobId, record } = await start(store, ports());
    expect(record.issueLimit).toBe(JOB_LIMITS.maxIssues);
    delete (record as any).issueLimit; await store.set([...store.data.keys()].find((key) => key.endsWith(jobId))!, record);
    expect((await nextPageRequest(store, alice, jobId, T0))!.maxResults).toBe(100);
  });

  it('the Forge service reads at most 1,000 issues, passes the budget to Jira and counts first', async () => {
    expect(JOB_ISSUE_LIMIT).toBe(JOB_LIMITS.engineNodeLimit);
    const store = new MemoryJobStore(); const source = jira(1_400); let offset = 0;
    const readPage = vi.fn(async (_keys: string[], _token: string | null, _range: unknown, maxResults: number) => { const page = source.read(offset, maxResults); offset += page.issues.length; return { ...page, issues: page.issues.map((i: any) => ({ key: i.key, fields: {} })), nextToken: page.isLast ? null : `t${offset}` }; });
    const countIssues = vi.fn(async () => null);
    const service = createAnalysisJobService({ store, queue: { push: async () => undefined }, authorize: async () => true, readPage, countIssues, now: () => T0, enabled: true, siteLimit: undefined as any });
    expect(service.activation().maxIssues).toBe(1_000);
    await expect(createAnalysisJobService({ store: new MemoryJobStore(), queue: { push: async () => undefined }, authorize: async () => true, readPage, countIssues: async () => 1_400, now: () => T0, enabled: true, siteLimit: undefined as any })
      .start({ tenant: 'site-a', requester: 'bob' }, { projectKeys: ['SCALE'], idempotencyKey: 'limit-test-2' })).rejects.toMatchObject({ code: 'SELECTION_TOO_LARGE' });
    expect(countIssues).not.toHaveBeenCalled();
  });
});
