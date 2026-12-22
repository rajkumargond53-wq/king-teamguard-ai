import { describe, expect, it, vi } from 'vitest';
// Enterprise activation gates (local, synthetic): Development-only activation, the atomic site-wide limit, bounded key
// ranges, external blockers as gaps, revocation, deletion and the storage report. Nothing here reaches Atlassian.
vi.mock('@forge/api', () => ({ default: {}, route: () => '', getAppContext: () => { throw new Error('no runtime'); } }));
import { analyzeGraph } from '../../../../src/quant/engine';
import { jobsActivation, kvsJobStore } from '../../../../src/analysis-jobs.js';
import {
  acceptPage, deleteJob, findActiveJob, jobStorageReport, MemoryJobStore, readResult, runAnalysisStep, startJob,
  type JobCaller, type JobPage, type JobPorts, type SealedSnapshot,
} from '../../../../src/quant/scale-job';
import { engineAnalyzer, pagesOf, scaleWorkload } from '../../../../src/scenario/scale-workload.js';

const T0 = Date.UTC(2026, 11, 19, 9);
const site = 'site-a';
const user = (n: number): JobCaller => ({ tenant: site, requester: `user-${n}` });
const analyze = engineAnalyzer(analyzeGraph) as (snapshot: SealedSnapshot) => Promise<unknown>;
const ports = (overrides: Partial<JobPorts> = {}): JobPorts => ({ authorize: async () => true, analyze, ...overrides });
const start = (store: MemoryJobStore, caller: JobCaller, limit = 1, extra: object = {}) => startJob(store, ports(), caller, { projectKeys: ['SCALE'], idempotencyKey: `key-${caller.requester}`, ...extra }, T0, { siteLimit: limit });

describe('activation is Development-only and decided on the server', () => {
  it('is on only for DEVELOPMENT with the variable exactly "on"', () => {
    const at = (environmentType: string | null, value?: string) => jobsActivation({ env: { TEAMGUARD_ANALYSIS_JOBS: value }, appContext: () => ({ environmentType }) }).enabled;
    expect(at('DEVELOPMENT', 'on')).toBe(true);
    for (const [env, value] of [['PRODUCTION', 'on'], ['STAGING', 'on'], ['DEVELOPMENT', 'ON'], ['DEVELOPMENT', 'true'], ['DEVELOPMENT', undefined], [null, 'on']] as const) expect(at(env, value), `${env} ${value}`).toBe(false);
    expect(jobsActivation({ env: { TEAMGUARD_ANALYSIS_JOBS: 'on' }, appContext: () => { throw new Error('x'); } }).enabled).toBe(false);
    expect(jobsActivation({ env: { TEAMGUARD_ANALYSIS_JOBS: 'on' } }).enabled).toBe(false);
  });
});

describe('site-wide limit (atomic)', () => {
  it('lets exactly one of many concurrent starts through at limit 1, and exactly three at limit 3', async () => {
    for (const limit of [1, 3]) {
      const store = new MemoryJobStore();
      const outcomes = await Promise.allSettled(Array.from({ length: 10 }, (_, n) => start(store, user(n), limit)));
      expect(outcomes.filter((item) => item.status === 'fulfilled')).toHaveLength(limit);
      for (const item of outcomes) if (item.status === 'rejected') expect(item.reason.code).toBe('SITE_CAPACITY_REACHED');
    }
  });
  it('frees the slot when a job finishes, and after a crash only through the time-to-live', async () => {
    const store = new MemoryJobStore(); store.clock = () => T0;
    const { jobId } = await start(store, user(1));
    await expect(start(store, user(2))).rejects.toMatchObject({ code: 'SITE_CAPACITY_REACHED' });
    for (const page of pagesOf(scaleWorkload(40), 40) as JobPage[]) await acceptPage(store, ports(), user(1), jobId, page, T0 + 1);
    await runAnalysisStep(store, ports(), site, jobId, T0 + 2);
    const second = await start(store, user(2));
    // A crash: the record is lost but the slot remains. Only the time-to-live frees it.
    store.data.delete([...store.data.keys()].find((key) => key.endsWith(second.jobId))!);
    await expect(start(store, user(3))).rejects.toMatchObject({ code: 'SITE_CAPACITY_REACHED' });
    store.clock = () => T0 + 16 * 60_000; await expect(start(store, user(3))).resolves.toMatchObject({ created: true });
  });
  it('refuses a bad limit or a store that cannot create atomically', async () => {
    for (const limit of [0, 4, 1.5]) await expect(start(new MemoryJobStore(), user(1), limit)).rejects.toMatchObject({ code: 'SITE_LIMIT_INVALID' });
    const store = new MemoryJobStore(); (store as any).create = undefined;
    await expect(start(store, user(1))).rejects.toMatchObject({ code: 'SITE_LIMIT_UNAVAILABLE' });
  });
  it('maps create onto FAIL_IF_EXISTS with a time-to-live, and never guesses on an unknown failure', async () => {
    const values = new Map<string, unknown>(); const calls: any[] = [];
    const client = { get: async (k: string) => values.get(k), set: async (k: string, v: unknown, o: any) => { calls.push(o); if (o?.keyPolicy === 'FAIL_IF_EXISTS' && values.has(k)) throw new Error('exists'); values.set(k, v); } };
    const kv = kvsJobStore(client as any, {} as any);
    expect(await kv.create('jobs-site:t:0', 'a', 960)).toBe(true);
    expect(await kv.create('jobs-site:t:0', 'a', 960)).toBe(true);
    expect(await kv.create('jobs-site:t:0', 'b', 960)).toBe(false);
    expect(calls[0]).toEqual({ keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 960, unit: 'SECONDS' } });
    const broken = kvsJobStore({ get: async () => undefined, set: async () => { throw new Error('down'); } } as any, {} as any);
    await expect(broken.create('jobs-site:t:0', 'a', 960)).rejects.toThrow('down');
  });
});

describe('bounded selection and incomplete evidence', () => {
  it('validates key ranges and refuses evidence outside the range', async () => {
    const store = new MemoryJobStore();
    for (const keyRange of [{ from: 'SCALE-10', to: 'SCALE-1' }, { from: 'OTHER-1', to: 'SCALE-5' }, { from: 'SCALE-1', to: 'SCALE-5000' }, { from: 'x', to: 'y' }]) await expect(start(store, user(1), 1, { keyRange })).rejects.toMatchObject({ code: 'INVALID_RANGE' }); // was INVALID_JOB before the precision round
    const { jobId } = await start(store, user(1), 1, { keyRange: { from: 'SCALE-1', to: 'SCALE-20' } });
    const page = pagesOf(scaleWorkload(30), 30)[0] as JobPage;
    await expect(acceptPage(store, ports(), user(1), jobId, page, T0 + 1)).rejects.toMatchObject({ code: 'INVALID_EVIDENCE' });
  });
  it('reports links leaving the range and blockers in other projects as gaps, and gives no figures', async () => {
    for (const change of [(issues: any[]) => issues[2].blocks.push('SCALE-500'), (issues: any[]) => { issues[2].blockedBy = ['EXTERN-9']; }]) {
      const store = new MemoryJobStore(); const issues = scaleWorkload(20, { boundary: false }); change(issues);
      const { jobId } = await start(store, user(1), 1, { keyRange: { from: 'SCALE-1', to: 'SCALE-20' } });
      await acceptPage(store, ports(), user(1), jobId, pagesOf(issues, 20)[0] as JobPage, T0 + 1);
      await runAnalysisStep(store, ports(), site, jobId, T0 + 2);
      const read = await readResult(store, ports(), user(1), jobId, T0 + 3);
      expect(read.state).toBe('partial'); expect(read.result).toBeNull();
      expect([...read.gaps!.unresolvedEndpoints, ...(read.gaps!.externalBlockers ?? [])]).toHaveLength(1);
    }
  });
  it('fails a job whose access is revoked mid-way, frees capacity, and re-checks access on every result read', async () => {
    const store = new MemoryJobStore(); let allowed = true; const p = ports({ authorize: async () => allowed });
    const { jobId } = await startJob(store, p, user(1), { projectKeys: ['SCALE'], idempotencyKey: 'key-revoke' }, T0, { siteLimit: 1 });
    const pages = pagesOf(scaleWorkload(60), 30) as JobPage[];
    await acceptPage(store, p, user(1), jobId, pages[0], T0 + 1); allowed = false;
    await expect(acceptPage(store, p, user(1), jobId, pages[1], T0 + 1)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
    await expect(start(store, user(2))).resolves.toMatchObject({ created: true });
  });
});

describe('resume, deletion and the storage report', () => {
  it('finds the running job for its owner only, and deletes every key of a job', async () => {
    const store = new MemoryJobStore();
    const { jobId } = await start(store, user(1));
    expect(await findActiveJob(store, user(1), T0)).toBe(jobId);
    expect(await findActiveJob(store, user(2), T0)).toBeNull();
    await expect(deleteJob(store, user(2), jobId)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
    for (const page of pagesOf(scaleWorkload(150), 100) as JobPage[]) await acceptPage(store, ports(), user(1), jobId, page, T0 + 1);
    await runAnalysisStep(store, ports(), site, jobId, T0 + 2);
    expect((await jobStorageReport(store, site)).resultParts).toBeGreaterThan(0);
    await deleteJob(store, user(1), jobId);
    expect(await jobStorageReport(store, site)).toEqual({ records: 0, snapshotChunks: 0, resultParts: 0, userSlots: 0, siteSlots: 0, capped: false });
    expect(store.data.size).toBe(0);
  });
});
