import { describe, expect, it, vi } from 'vitest';
import { analyzeGraph, canonicalJson, sha256 } from '../../../../src/quant/engine';
import {
  acceptBoundaryCheck, acceptPage, cancelJob, JOB_LIMITS, jobStatus, MemoryJobStore, readResult, runAnalysisStep, startJob,
  type JobCaller, type JobPage, type JobPorts, type SealedSnapshot,
} from '../../../../src/quant/scale-job';
import { engineAnalyzer, pagesOf, scaleWorkload } from '../../../../src/scenario/scale-workload.js';

// Local tests of the NOT-ACTIVATED bounded analysis job. Every input is synthetic; nothing calls Jira or Forge storage.
const T0 = Date.UTC(2026, 11, 19, 9);
const alice: JobCaller = { tenant: 'site-a', requester: 'user-alice' };
const analyze = engineAnalyzer(analyzeGraph) as (snapshot: SealedSnapshot) => Promise<unknown>;
const ports = (overrides: Partial<JobPorts> = {}): JobPorts => ({ authorize: async () => true, analyze, ...overrides });
const request = (idempotencyKey = 'request-0001') => ({ projectKeys: ['SCALE'], idempotencyKey });

/** Run a whole job: start, send every page, run the analysis step. */
async function runJob(store: MemoryJobStore, issues: ReturnType<typeof scaleWorkload>, pageSize: number, p = ports(), caller = alice, key = 'request-0001') {
  const { jobId } = await startJob(store, p, caller, request(key), T0);
  for (const page of pagesOf(issues, pageSize) as JobPage[]) await acceptPage(store, p, caller, jobId, page, T0 + 1);
  await runAnalysisStep(store, p, caller.tenant, jobId, T0 + 2);
  return jobId;
}

/**
 * Independent oracle: the snapshot built straight from the issue list, without the job module, and the
 * engine run on it once. The job must reproduce both exactly.
 */
async function direct(issues: ReturnType<typeof scaleWorkload>) {
  const sorted = [...issues].sort((a, b) => (a.key < b.key ? -1 : 1));
  const keys = new Set(sorted.map((issue) => issue.key));
  const edges = sorted.flatMap((issue) => [...new Set(issue.blocks)].sort().map((successor) => ({ predecessor: issue.key, successor })));
  const snapshot: SealedSnapshot = { projectKeys: ['SCALE'], issues: sorted,
    dependencies: edges.filter((edge) => keys.has(edge.successor)), boundaryEdges: edges.filter((edge) => !edge.successor.startsWith('SCALE-')),
    snapshotDigest: await sha256(canonicalJson({ projectKeys: ['SCALE'], issues: sorted })) };
  return { snapshot, result: await analyze(snapshot) };
}

describe('bounded analysis job: correctness', () => {
  it('gives exactly the result of one direct engine run, however the snapshot was paged', async () => {
    const issues = scaleWorkload(200);
    const once = await direct(issues);
    for (const pageSize of [17, 50, 100]) {
      const store = new MemoryJobStore(); const jobId = await runJob(store, issues, pageSize);
      const read = await readResult(store, ports(), alice, jobId, T0 + 3);
      expect(read.state).toBe('complete');
      expect(read.snapshotDigest).toBe(once.snapshot.snapshotDigest);
      expect(read.result).toEqual(once.result);
    }
    expect((once.result as any).state).toBe('complete');
    expect((once.result as any).monteCarlo.runCount).toBe(1000);
  });

  it('records edges to other projects as boundary edges and never treats them as missing', async () => {
    const { snapshot } = await direct(scaleWorkload(200));
    expect(snapshot.boundaryEdges).toHaveLength(4);
    expect(snapshot.boundaryEdges.every((edge) => edge.successor.startsWith('EXTERN-'))).toBe(true);
    expect(snapshot.dependencies.every((edge) => edge.successor.startsWith('SCALE-'))).toBe(true);
  });

  it('reports an in-scope issue that was never read as a gap, and gives no figures', async () => {
    const issues = scaleWorkload(60); issues[3].blocks.push('SCALE-999');
    const store = new MemoryJobStore(); const spy = vi.fn(analyze); const jobId = await runJob(store, issues, 20, ports({ analyze: spy }));
    const read = await readResult(store, ports(), alice, jobId, T0 + 3);
    expect(read).toMatchObject({ state: 'partial', result: null, gaps: { retrieval: null, unresolvedEndpoints: ['SCALE-999'] } });
    expect(spy).not.toHaveBeenCalled();
  });

  it('keeps the first copy of an issue that appears in two pages, and says so', async () => {
    const issues = scaleWorkload(40); const pages = pagesOf(issues, 20) as JobPage[];
    pages[1] = { ...pages[1], issues: [issues[0], ...pages[1].issues] };
    const store = new MemoryJobStore(); const { jobId } = await startJob(store, ports(), alice, request(), T0);
    for (const page of pages) await acceptPage(store, ports(), alice, jobId, page, T0);
    const record = await runAnalysisStep(store, ports(), alice.tenant, jobId, T0);
    expect(record.state).toBe('complete'); expect(record.gaps?.duplicateIssues).toBe(1);
  });
});

describe('bounded analysis job: budgets and incomplete evidence', () => {
  it('stops at a missing or repeated page token and says why', async () => {
    for (const [mutate, reason] of [[(page: JobPage) => ({ ...page, nextToken: null }), 'MISSING_NEXT_PAGE_TOKEN'], [(page: JobPage) => ({ ...page, nextToken: 'token-1' }), 'REPEATED_TOKEN']] as const) {
      const pages = pagesOf(scaleWorkload(60), 20) as JobPage[]; const store = new MemoryJobStore(); const { jobId } = await startJob(store, ports(), alice, request(), T0);
      await acceptPage(store, ports(), alice, jobId, pages[0], T0);
      expect((await acceptPage(store, ports(), alice, jobId, mutate(pages[1]), T0)).outcome).toBe('sealed');
      const record = await runAnalysisStep(store, ports(), alice.tenant, jobId, T0);
      expect(record).toMatchObject({ state: 'partial', gaps: { retrieval: reason } });
    }
  });

  it('stops reading when the selection grows past the workload limit', async () => {
    const pages = pagesOf(scaleWorkload(JOB_LIMITS.maxIssues + 300), 100) as JobPage[]; const store = new MemoryJobStore();
    const { jobId } = await startJob(store, ports(), alice, request(), T0); let last;
    for (const page of pages) { last = await acceptPage(store, ports(), alice, jobId, page, T0); if (last.outcome !== 'accepted') break; }
    // Changed in the gap-closure round: reading now stops exactly at the limit (20 pages of 100 = 2,000 issues). It used
    // to store a 21st page first, which is the hosted overshoot (2,100 issues read) this round fixes.
    // Changed in the precision round (L1): at exactly the limit the job no longer seals as incomplete at once; it asks
    // Jira once whether anything follows. Here something does, so the evidence is incomplete with that reason.
    expect(last!).toMatchObject({ outcome: 'boundary-check', record: { state: 'acquiring', boundaryCheck: 'pending', pagesDone: 20, issueCount: JOB_LIMITS.maxIssues } });
    await expect(acceptPage(store, ports(), alice, jobId, pages[20], T0)).rejects.toMatchObject({ code: 'BOUNDARY_CHECK_PENDING' });
    expect((await acceptBoundaryCheck(store, ports(), alice, jobId, { more: true, isLast: false }, T0)).record).toMatchObject({ state: 'sealed', retrievalGap: 'SELECTION_EXCEEDS_LIMIT' });
    await expect(acceptPage(store, ports(), alice, jobId, pages[21], T0)).rejects.toMatchObject({ code: 'SNAPSHOT_SEALED' });
    expect((await runAnalysisStep(store, ports(), alice.tenant, jobId, T0)).state).toBe('partial');
  });

  it('reads a complete graph above the engine limit, but reports it instead of analysing it', async () => {
    const store = new MemoryJobStore(); const spy = vi.fn(analyze);
    const jobId = await runJob(store, scaleWorkload(JOB_LIMITS.engineNodeLimit + 1), 100, ports({ analyze: spy }));
    expect(await readResult(store, ports(), alice, jobId, T0 + 3)).toMatchObject({ state: 'exceeds-supported-limit', result: null, issueCount: 1001 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses malformed pages and pages too large to store', async () => {
    const store = new MemoryJobStore(); const { jobId } = await startJob(store, ports(), alice, request(), T0);
    await expect(acceptPage(store, ports(), alice, jobId, { index: 0, issues: scaleWorkload(101), nextToken: 'x', isLast: false }, T0)).rejects.toMatchObject({ code: 'INVALID_PAGE' });
    const huge = scaleWorkload(100).map((issue) => ({ ...issue, blocks: Array.from({ length: 300 }, (_, n) => `SCALE-${n + 2000}`) }));
    await expect(acceptPage(store, ports(), alice, jobId, { index: 0, issues: huge, nextToken: 'x', isLast: false }, T0)).rejects.toMatchObject({ code: 'CHUNK_TOO_LARGE' });
    expect((await jobStatus(store, alice, jobId, T0)).state).toBe('acquiring');
  });
});

describe('bounded analysis job: idempotency and duplicates', () => {
  it('returns the same job for a repeated start, and refuses a reused key with another selection', async () => {
    const store = new MemoryJobStore(); const first = await startJob(store, ports(), alice, request(), T0);
    const again = await startJob(store, ports(), alice, request(), T0 + 5);
    expect(again).toMatchObject({ jobId: first.jobId, created: false });
    await expect(startJob(store, ports(), alice, { projectKeys: ['SCALE', 'OTHER'], idempotencyKey: 'request-0001' }, T0)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('allows one active job per user, and another once it has finished', async () => {
    const store = new MemoryJobStore(); await startJob(store, ports(), alice, request('request-0001'), T0);
    await expect(startJob(store, ports(), alice, request('request-0002'), T0)).rejects.toMatchObject({ code: 'ACTIVE_JOB_EXISTS' });
    expect((await startJob(store, ports(), { ...alice, requester: 'user-bob' }, request('request-0002'), T0)).created).toBe(true);
    const done = new MemoryJobStore(); await runJob(done, scaleWorkload(30), 30);
    expect((await startJob(done, ports(), alice, request('request-0002'), T0 + 10)).created).toBe(true);
  });

  it('ignores a page delivered twice, refuses a different page at a used position, and refuses gaps in order', async () => {
    const pages = pagesOf(scaleWorkload(60), 20) as JobPage[]; const store = new MemoryJobStore(); const { jobId } = await startJob(store, ports(), alice, request(), T0);
    await acceptPage(store, ports(), alice, jobId, pages[0], T0); const writes = store.writes;
    expect((await acceptPage(store, ports(), alice, jobId, pages[0], T0)).outcome).toBe('duplicate'); expect(store.writes).toBe(writes);
    await expect(acceptPage(store, ports(), alice, jobId, { ...pages[1], index: 0 }, T0)).rejects.toMatchObject({ code: 'REPLAY_CONFLICT' });
    await expect(acceptPage(store, ports(), alice, jobId, pages[2], T0)).rejects.toMatchObject({ code: 'OUT_OF_ORDER' });
    expect((await jobStatus(store, alice, jobId, T0)).pagesDone).toBe(1);
  });

  it('leaves a finished job unchanged when the analysis step is delivered again', async () => {
    const store = new MemoryJobStore(); const spy = vi.fn(analyze); const jobId = await runJob(store, scaleWorkload(50), 25, ports({ analyze: spy }));
    const before = JSON.stringify([...store.data]);
    await runAnalysisStep(store, ports({ analyze: spy }), alice.tenant, jobId, T0 + 5);
    expect(JSON.stringify([...store.data])).toBe(before); expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('bounded analysis job: isolation and authorization', () => {
  it('hides a job from another site and another user exactly like a job that does not exist', async () => {
    const store = new MemoryJobStore(); const jobId = await runJob(store, scaleWorkload(30), 30);
    const missing = '0'.repeat(64);
    const errors = await Promise.all([
      readResult(store, ports(), { tenant: 'site-b', requester: alice.requester }, jobId, T0).catch((error) => error),
      readResult(store, ports(), { tenant: alice.tenant, requester: 'user-mallory' }, jobId, T0).catch((error) => error),
      readResult(store, ports(), alice, missing, T0).catch((error) => error),
      cancelJob(store, { tenant: 'site-b', requester: alice.requester }, jobId).catch((error) => error),
    ]);
    for (const error of errors) expect(error).toMatchObject({ code: 'JOB_NOT_FOUND', message: errors[2].message });
    expect((await jobStatus(store, alice, jobId, T0)).state).toBe('complete');
    expect([...store.data.keys()].some((key) => key.includes('site-a') || key.includes('user-alice'))).toBe(false);
  });

  it('refuses to start without access, and treats a failing permission service as a refusal', async () => {
    for (const authorize of [async () => false, async () => { throw new Error('permission service down'); }]) {
      const store = new MemoryJobStore();
      await expect(startJob(store, ports({ authorize }), alice, request(), T0)).rejects.toMatchObject({ code: 'PROJECT_ACCESS_DENIED' });
      expect(store.data.size).toBe(0);
    }
  });

  it('stops and deletes the job when access is removed half-way through reading', async () => {
    const pages = pagesOf(scaleWorkload(60), 20) as JobPage[]; const store = new MemoryJobStore(); let allowed = true;
    const p = ports({ authorize: async () => allowed }); const { jobId } = await startJob(store, p, alice, request(), T0);
    await acceptPage(store, p, alice, jobId, pages[0], T0); allowed = false;
    await expect(acceptPage(store, p, alice, jobId, pages[1], T0)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
    expect(await jobStatus(store, alice, jobId, T0)).toMatchObject({ state: 'failed', failure: { code: 'AUTHORIZATION_REVOKED' } });
    expect([...store.data.keys()].filter((key) => key.includes(':chunk:'))).toHaveLength(0);
  });

  it('checks access again when a result is read, for complete and for incomplete results', async () => {
    const store = new MemoryJobStore(); const jobId = await runJob(store, scaleWorkload(30), 30);
    await expect(readResult(store, ports({ authorize: async () => false }), alice, jobId, T0 + 3)).rejects.toMatchObject({ code: 'RESULT_ACCESS_DENIED' });
    const issues = scaleWorkload(30); issues[0].blocks.push('SCALE-500');
    const partial = new MemoryJobStore(); const partialId = await runJob(partial, issues, 30);
    await expect(readResult(partial, ports({ authorize: async () => false }), alice, partialId, T0 + 3)).rejects.toMatchObject({ code: 'RESULT_ACCESS_DENIED' });
    expect((await readResult(store, ports(), alice, jobId, T0 + 3)).state).toBe('complete');
  });
});

describe('bounded analysis job: cancellation, expiry and staleness', () => {
  it('deletes every chunk and result on cancellation, and refuses further work', async () => {
    const store = new MemoryJobStore(); const jobId = await runJob(store, scaleWorkload(80), 20);
    await cancelJob(store, alice, jobId); await cancelJob(store, alice, jobId);
    expect([...store.data.keys()]).toHaveLength(1);
    await expect(readResult(store, ports(), alice, jobId, T0)).rejects.toMatchObject({ code: 'RESULT_UNAVAILABLE' });
    await expect(acceptPage(store, ports(), alice, jobId, pagesOf(scaleWorkload(80), 20)[0] as JobPage, T0)).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
  });

  it('expires a job that runs past its deadline', async () => {
    const store = new MemoryJobStore(); const { jobId } = await startJob(store, ports(), alice, request(), T0);
    const page = pagesOf(scaleWorkload(40), 20)[0] as JobPage;
    await expect(acceptPage(store, ports(), alice, jobId, page, T0 + JOB_LIMITS.jobDeadlineMs)).rejects.toMatchObject({ code: 'JOB_EXPIRED' });
    expect((await startJob(store, ports(), alice, request('request-0002'), T0 + JOB_LIMITS.jobDeadlineMs)).created).toBe(true);
  });

  it('deletes a result older than its time-to-live instead of showing it', async () => {
    const store = new MemoryJobStore(); const jobId = await runJob(store, scaleWorkload(30), 30);
    await expect(readResult(store, ports(), alice, jobId, T0 + 2 + JOB_LIMITS.resultTtlMs + 1)).rejects.toMatchObject({ code: 'RESULT_STALE' });
    expect([...store.data.keys()]).toHaveLength(1);
  });
});
