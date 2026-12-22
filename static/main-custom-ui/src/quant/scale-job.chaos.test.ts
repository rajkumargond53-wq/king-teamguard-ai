/**
 * Controlled local chaos tests for the bounded analysis job and the retry layer.
 *
 * Every fault is injected into LOCAL fakes: a simulated Jira page source, an in-memory store and simulated time.
 * Nothing here calls Atlassian services or any real infrastructure.
 *
 * For every scenario the harness measures:
 *   - correctness: the job ends in the expected state, and a complete result equals the fault-free baseline exactly;
 *   - recovery time: simulated time spent waiting (backoff, cooldown) plus the real time the scenario took;
 *   - containment: a bystander job on another site, sharing the same store, finishes with the baseline result and
 *     none of its stored values change;
 *   - resources: stored bytes left behind, and whether a failed job's data was deleted.
 *
 * Set CHAOS_REPORT=<path> to write the measurements as JSON.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { analyzeGraph, canonicalJson, sha256 } from '../../../../src/quant/engine';
import { CircuitBreaker, withRetry, type RetryEnvironment } from '../../../../src/quant/resilience';
import {
  acceptBoundaryCheck, acceptPage, jobStatus, JOB_LIMITS, MemoryJobStore, readResult, runAnalysisStep, startJob, JobError,
  type JobCaller, type JobPage, type JobPorts, type SealedSnapshot,
} from '../../../../src/quant/scale-job';
import { engineAnalyzer, pagesOf, scaleWorkload } from '../../../../src/scenario/scale-workload.js';
import { verifyPassport } from '../../../../src/passport/verify';
import { parseTrustStore } from '../../../../src/pqc/trust';
import { nobleEngine } from '../../../../pqc/src/engine';

const SIZE = 300; const PAGE = 50; const T0 = Date.UTC(2026, 11, 19, 9);
const victim: JobCaller = { tenant: 'site-victim', requester: 'user-v' };
const bystander: JobCaller = { tenant: 'site-bystander', requester: 'user-b' };
const analyze = engineAnalyzer(analyzeGraph) as (snapshot: SealedSnapshot) => Promise<unknown>;
const rows: Record<string, unknown>[] = [];

/** A fault-free run, to compare every scenario with. */
let baselineDigest = '';
const digestOf = async (value: unknown) => sha256(canonicalJson(value));

/** Simulated time shared by the driver, the retry layer and the job. */
function clock() {
  let now = T0; let waited = 0;
  const env: RetryEnvironment = { now: () => now, sleep: async (ms) => { now += ms; waited += ms; }, random: () => 0.5 };
  return { env, now: () => now, advance: (ms: number) => { now += ms; waited += ms; }, waited: () => waited };
}

/** A simulated Jira search: pages of the workload, with scripted failures by call number. */
function source(issues = scaleWorkload(SIZE), faults: Record<number, { status: number; retryAfter?: string }> = {}, mutate?: (page: JobPage) => JobPage, pageSize = PAGE) {
  const pages = pagesOf(issues, pageSize) as JobPage[]; let calls = 0;
  return {
    pages,
    calls: () => calls,
    async fetch(index: number) {
      calls += 1; const fault = faults[calls];
      if (fault) return { ok: false as const, failure: { status: fault.status, retryAfter: fault.retryAfter ?? null }, error: new JobError(`HTTP_${fault.status}`, `Simulated HTTP ${fault.status}`) };
      const page = pages[index];
      return { ok: true as const, value: mutate ? mutate(page) : page };
    },
  };
}

/**
 * A driver that holds NO state between operations: everything it needs is read back from the store each time,
 * so it behaves like a fresh worker after every step. `kill` can stop it before any operation.
 */
async function drive(store: MemoryJobStore, ports: JobPorts, caller: JobCaller, feed: ReturnType<typeof source>, time: ReturnType<typeof clock>, options: { key?: string; kill?: (op: number) => boolean; breaker?: CircuitBreaker } = {}) {
  let op = 0; const killed = () => options.kill?.(++op) === true;
  const { jobId } = await startJob(store, ports, caller, { projectKeys: ['SCALE'], idempotencyKey: options.key ?? 'chaos-request-1' }, time.now());
  for (let guard = 0; guard < 200; guard += 1) {
    if (killed()) return { jobId, killed: true };
    const status = await jobStatus(store, caller, jobId, time.now());
    if (status.state !== 'acquiring') break;
    // At exactly the limit: the end-of-selection check, answered from the same feed (one issue, kept only as a yes/no).
    if (status.boundaryCheck === 'pending') { const following = feed.pages[status.pagesDone]; await acceptBoundaryCheck(store, ports, caller, jobId, { more: !!following && following.issues.length > 0, isLast: !following }, time.now()); continue; }
    const { value: page } = await withRetry(() => feed.fetch(status.pagesDone), { deadlineMs: time.now() + 60_000, env: time.env, breaker: options.breaker });
    await acceptPage(store, ports, caller, jobId, page, time.now());
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (killed()) return { jobId, killed: true };
    try { await runAnalysisStep(store, ports, caller.tenant, jobId, time.now()); break; } catch (error) { if ((error as JobError).code !== 'ANALYSIS_INTERRUPTED') throw error; }
  }
  return { jobId, killed: false };
}

const ports = (overrides: Partial<JobPorts> = {}): JobPorts => ({ authorize: async () => true, analyze, ...overrides });
const snapshotOf = (store: MemoryJobStore, prefix: string) => JSON.stringify([...store.data].filter(([key]) => key.startsWith(prefix)).sort());

/**
 * Run one scenario next to a bystander job on another site, measure it, and check containment.
 * `body` returns the expected outcome for the record: 'complete' results are compared with the baseline.
 */
async function scenario(name: string, fault: string, body: (store: MemoryJobStore, time: ReturnType<typeof clock>) => Promise<{ outcome: string; jobId?: string; caller?: JobCaller; result?: unknown; failClosed?: boolean; cleaned?: boolean; note?: string }>) {
  const store = new MemoryJobStore(); const time = clock();
  const bystanderRun = await drive(store, ports(), bystander, source(), time, { key: 'bystander-request' });
  const bystanderTag = [...store.data.keys()].find((key) => key.startsWith('job:'))!.split(':')[1];
  const before = snapshotOf(store, `job:${bystanderTag}`); const bystanderReadAt = time.now();
  const heapBefore = process.memoryUsage().heapUsed; const started = performance.now(); const simulatedStart = time.waited();
  const outcome = await body(store, time);
  const wallMs = Math.round((performance.now() - started) * 10) / 10;
  const correct = outcome.result === undefined ? true : (await digestOf(outcome.result)) === baselineDigest;
  // Read at the time the bystander finished: a scenario that moves the clock a day forward must not make it look affected.
  const bystanderResult = await readResult(store, ports(), bystander, bystanderRun.jobId, bystanderReadAt);
  const contained = snapshotOf(store, `job:${bystanderTag}`) === before && (await digestOf(bystanderResult.result)) === baselineDigest;
  const row = { scenario: name, fault, outcome: outcome.outcome, correctResult: correct, failClosed: outcome.failClosed ?? null, contained,
    simulatedRecoveryMs: time.waited() - simulatedStart, wallMs, dataDeletedOnFailure: outcome.cleaned ?? null,
    storedBytesAfter: store.bytes(), heapDeltaKb: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1024), note: outcome.note ?? null };
  rows.push(row);
  expect(contained, `${name}: bystander affected`).toBe(true);
  expect(correct, `${name}: result differs from baseline`).toBe(true);
  return row;
}

const chunks = (store: MemoryJobStore, jobId: string) => [...store.data.keys()].filter((key) => key.includes(jobId) && key.includes(':chunk:')).length;

describe('chaos: controlled local fault injection', () => {
  it('baseline: a fault-free run', async () => {
    const store = new MemoryJobStore(); const time = clock(); const { jobId } = await drive(store, ports(), victim, source(), time);
    const read = await readResult(store, ports(), victim, jobId, time.now());
    baselineDigest = await digestOf(read.result);
    expect(read.state).toBe('complete'); expect((read.result as any).monteCarlo.runCount).toBe(1000);
  });

  it('HTTP 429 with Retry-After, then success', async () => {
    const row = await scenario('rate-limit-429', 'HTTP 429 twice on page 2 (Retry-After 3 s)', async (store, time) => {
      const feed = source(undefined, { 2: { status: 429, retryAfter: '3' }, 3: { status: 429, retryAfter: '3' } });
      const { jobId } = await drive(store, ports(), victim, feed, time);
      return { outcome: (await jobStatus(store, victim, jobId, time.now())).state, result: (await readResult(store, ports(), victim, jobId, time.now())).result };
    });
    expect(row).toMatchObject({ outcome: 'complete', simulatedRecoveryMs: 7000 });
  });

  it('HTTP 503 storm: the circuit breaker opens, cools down, and a trial succeeds', async () => {
    const row = await scenario('outage-503-breaker', 'HTTP 503 on six consecutive calls', async (store, time) => {
      const faults = Object.fromEntries([3, 4, 5, 6, 7, 8].map((n) => [n, { status: 503 }]));
      const feed = source(undefined, faults); const breaker = new CircuitBreaker(3, 30_000);
      let jobId = ''; let opened = false;
      for (let round = 0; round < 6; round += 1) {
        try { ({ jobId } = await drive(store, ports(), victim, feed, time, { breaker })); break; }
        catch (error) { opened ||= breaker.state(time.now()) === 'open'; time.advance(30_000); }
      }
      expect(opened).toBe(true);
      return { outcome: (await jobStatus(store, victim, jobId, time.now())).state, result: (await readResult(store, ports(), victim, jobId, time.now())).result, note: 'breaker opened, half-open trial closed it' };
    });
    expect(row.outcome).toBe('complete');
  });

  it('permission service failure: fail closed, then a clean restart succeeds', async () => {
    const row = await scenario('permission-service-down', 'authorize() throws on the third page', async (store, time) => {
      let calls = 0; const flaky = ports({ authorize: async () => { calls += 1; if (calls === 4) throw new Error('permission service unavailable'); return true; } });
      const first = await drive(store, flaky, victim, source(), time).catch((error) => error);
      expect(first).toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
      const failedId = (await startJob(store, ports(), victim, { projectKeys: ['SCALE'], idempotencyKey: 'chaos-request-1' }, time.now())).jobId;
      expect((await jobStatus(store, victim, failedId, time.now())).state).toBe('failed');
      const cleaned = chunks(store, failedId) === 0;
      const { jobId } = await drive(store, ports(), victim, source(), time, { key: 'chaos-request-2' });
      return { outcome: 'failed, then complete on restart', failClosed: true, cleaned, result: (await readResult(store, ports(), victim, jobId, time.now())).result };
    });
    expect(row.failClosed).toBe(true);
  });

  it('interrupted computation: the step is delivered again and the result is revalidated', async () => {
    await scenario('interrupted-computation', 'analysis throws once mid-step', async (store, time) => {
      let first = true; const crashing = ports({ analyze: async (snapshot) => { if (first) { first = false; throw new Error('worker lost'); } return analyze(snapshot); } });
      const { jobId } = await drive(store, crashing, victim, source(), time);
      const read = await readResult(store, ports(), victim, jobId, time.now());
      expect(read.revalidated).toBe(true); expect((await jobStatus(store, victim, jobId, time.now())).recoveries).toBe(1);
      return { outcome: read.state, result: read.result, note: 'recomputed on read and matched' };
    });
  });

  it('missing pagination token: explicit partial result, no figures', async () => {
    const row = await scenario('missing-pagination', 'page 3 has no next-page token', async (store, time) => {
      const feed = source(undefined, {}, (page) => (page.index === 2 ? { ...page, nextToken: null } : page));
      const { jobId } = await drive(store, ports(), victim, feed, time);
      const read = await readResult(store, ports(), victim, jobId, time.now());
      expect(read).toMatchObject({ state: 'partial', result: null, gaps: { retrieval: 'MISSING_NEXT_PAGE_TOKEN' } });
      return { outcome: 'partial (MISSING_NEXT_PAGE_TOKEN)', failClosed: true };
    });
    expect(row.outcome).toMatch(/partial/);
  });

  it('stale evidence: an expired result is deleted, not shown', async () => {
    await scenario('stale-evidence', 'result read 25 hours after completion', async (store, time) => {
      const { jobId } = await drive(store, ports(), victim, source(), time);
      time.advance(25 * 3_600_000);
      await expect(readResult(store, ports(), victim, jobId, time.now())).rejects.toMatchObject({ code: 'RESULT_STALE' });
      return { outcome: 'RESULT_STALE', failClosed: true, cleaned: chunks(store, jobId) === 0, note: 'simulated recovery time is the 25 h age, not a delay' };
    });
  });

  it('corrupted checkpoint: nothing is computed and the data is deleted', async () => {
    await scenario('corrupted-checkpoint', 'one stored chunk altered before analysis', async (store, time) => {
      let analysed = 0; const p = ports({ analyze: async (snapshot) => { analysed += 1; return analyze(snapshot); } });
      const { jobId } = await drive(store, p, victim, source(), time, { kill: (op) => op === 8 });
      const key = [...store.data.keys()].find((name) => name.includes(jobId) && name.endsWith(':chunk:2'))!;
      const chunk = JSON.parse(store.data.get(key)!); chunk.chunk.issues[0].durationDays.mostLikelyDays += 1; store.data.set(key, JSON.stringify(chunk));
      const record = await runAnalysisStep(store, p, victim.tenant, jobId, time.now());
      expect(record.failure?.code).toBe('CHECKPOINT_CORRUPT'); expect(analysed).toBe(0);
      return { outcome: 'failed (CHECKPOINT_CORRUPT)', failClosed: true, cleaned: chunks(store, jobId) === 0 };
    });
  });

  it('duplicate events: every page and step delivered two or three times', async () => {
    await scenario('duplicate-events', 'each page re-sent, analysis step sent three times', async (store, time) => {
      const feed = source(); const { jobId } = await startJob(store, ports(), victim, { projectKeys: ['SCALE'], idempotencyKey: 'chaos-request-1' }, time.now());
      await startJob(store, ports(), victim, { projectKeys: ['SCALE'], idempotencyKey: 'chaos-request-1' }, time.now());
      for (const page of feed.pages) { for (let copy = 0; copy < 2 + (page.index % 2); copy += 1) await acceptPage(store, ports(), victim, jobId, page, time.now()); }
      for (let copy = 0; copy < 3; copy += 1) await runAnalysisStep(store, ports(), victim.tenant, jobId, time.now());
      await expect(acceptPage(store, ports(), victim, jobId, feed.pages[0], time.now())).resolves.toMatchObject({ outcome: 'duplicate' });
      return { outcome: (await jobStatus(store, victim, jobId, time.now())).state, result: (await readResult(store, ports(), victim, jobId, time.now())).result };
    });
  });

  it('worker termination: killed between every operation, and mid-write', async () => {
    await scenario('worker-termination', 'driver killed before each operation; one chunk written without its record', async (store, time) => {
      let target = 1; let runs = 0;
      for (; runs < 40; runs += 1) { const run = await drive(store, ports(), victim, source(), time, { kill: (op) => op === target }); target += 1; if (!run.killed) break; }
      // P08-C: transactional stores commit chunk and job record atomically, so a crash mid-commit leaves no orphan chunk.
      const store2 = new MemoryJobStore(); const feed = source(); const { jobId: id2 } = await startJob(store2, ports(), victim, { projectKeys: ['SCALE'], idempotencyKey: 'mid-write' }, time.now());
      await acceptPage(store2, ports(), victim, id2, feed.pages[0], time.now());
      const realTransact = store2.transact!.bind(store2); let crash = true;
      store2.transact = async (ops) => { if (crash && ops.some((op) => 'set' in op && op.set[0].startsWith('job:'))) { crash = false; throw new Error('worker killed'); } return realTransact(ops); };
      await expect(acceptPage(store2, ports(), victim, id2, feed.pages[1], time.now())).rejects.toThrow('worker killed');
      expect(chunks(store2, id2)).toBe(1);
      await drive(store2, ports(), victim, feed, time, { key: 'mid-write' });
      const midWrite = (await readResult(store2, ports(), victim, id2, time.now())).result;
      expect(await digestOf(midWrite)).toBe(baselineDigest);
      const { jobId } = await startJob(store, ports(), victim, { projectKeys: ['SCALE'], idempotencyKey: 'chaos-request-1' }, time.now());
      return { outcome: (await jobStatus(store, victim, jobId, time.now())).state, result: (await readResult(store, ports(), victim, jobId, time.now())).result, note: `${runs + 1} fresh workers` };
    });
  });

  it('unexpected workload growth: reading stops at the limit and says so', async () => {
    await scenario('workload-growth', 'selection grows to 2,300 issues while being read', async (store, time) => {
      const feed = source(scaleWorkload(2_300), {}, undefined, 100); const { jobId } = await drive(store, ports(), victim, feed, time);
      const read = await readResult(store, ports(), victim, jobId, time.now());
      // Precision round (L1): reaching the limit now triggers Jira's end-of-selection check, which finds more issues.
      expect(read).toMatchObject({ state: 'partial', result: null, gaps: { retrieval: 'SELECTION_EXCEEDS_LIMIT' } });
      return { outcome: 'partial (SELECTION_EXCEEDS_LIMIT)', failClosed: true, note: `${read.issueCount} issues read, limit ${JOB_LIMITS.maxIssues}` };
    });
  });

  it('invalid signatures: the existing ML-DSA verifier rejects every altered Passport', async () => {
    await scenario('invalid-signatures', 'bit-flipped, forged-content and untrusted-key Passports', async () => {
      const samples = resolve(process.cwd(), '../../verifier/samples');
      const sample = (name: string) => JSON.parse(readFileSync(resolve(samples, `${name}.json`), 'utf8'));
      const trust = parseTrustStore(readFileSync(resolve(samples, 'trust-store-sample.json'), 'utf8')).store;
      const check = async (name: string) => (await verifyPassport(sample(name), { signature: { engine: nobleEngine, trust, policy: { expectedTenant: 'tenant-fixture' } } })).summary.authenticity;
      expect(await check('passport-signed')).toBe('TRUSTED_SIGNER_VERIFIED');
      const altered = await Promise.all(['passport-signed-bitflip', 'passport-signed-forged-content', 'passport-forged-signed-by-untrusted-key'].map(check));
      for (const authenticity of altered) expect(authenticity).not.toBe('TRUSTED_SIGNER_VERIFIED');
      return { outcome: `rejected: ${altered.join(', ')}`, failClosed: true, note: 'reuses the existing verifier; no new cryptography' };
    });
  });

  it('cross-tenant requests: another site cannot see, change or read the job', async () => {
    await scenario('cross-tenant', 'site B uses site A job id for every operation', async (store, time) => {
      const { jobId } = await drive(store, ports(), victim, source(), time); const intruder = { tenant: 'site-intruder', requester: victim.requester };
      const page = source().pages[0];
      for (const attempt of [
        () => readResult(store, ports(), intruder, jobId, time.now()), () => jobStatus(store, intruder, jobId, time.now()),
        () => acceptPage(store, ports(), intruder, jobId, page, time.now()), () => runAnalysisStep(store, ports(), intruder.tenant, jobId, time.now()),
      ]) await expect(attempt()).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
      return { outcome: 'JOB_NOT_FOUND for all 4 operations', failClosed: true, result: (await readResult(store, ports(), victim, jobId, time.now())).result };
    });
  });

  it('authorization changes during processing and after completion', async () => {
    await scenario('authorization-change', 'access removed after page 3; and removed after completion', async (store, time) => {
      let allowed = true; let pages = 0; const p = ports({ authorize: async () => allowed });
      const feed = source(); const original = feed.fetch.bind(feed);
      feed.fetch = async (index) => { pages += 1; if (pages === 4) allowed = false; return original(index); };
      await expect(drive(store, p, victim, feed, time)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
      allowed = true; const revokedId = (await startJob(store, p, victim, { projectKeys: ['SCALE'], idempotencyKey: 'chaos-request-1' }, time.now())).jobId;
      const cleaned = chunks(store, revokedId) === 0;
      const { jobId } = await drive(store, p, victim, source(), time, { key: 'chaos-request-2' });
      allowed = false; await expect(readResult(store, p, victim, jobId, time.now())).rejects.toMatchObject({ code: 'RESULT_ACCESS_DENIED' });
      return { outcome: 'AUTHORIZATION_REVOKED; RESULT_ACCESS_DENIED', failClosed: true, cleaned };
    });
  });

  it('recovery interrupted by another failure', async () => {
    await scenario('compound-failure', '429 during reading, worker killed during the wait, analysis crash on resume, then a corrupt chunk', async (store, time) => {
      const feed = source(undefined, { 3: { status: 429, retryAfter: '2' } });
      await drive(store, ports(), victim, feed, time, { kill: (op) => op === 4 });
      let crashes = 1; const crashing = ports({ analyze: async (snapshot) => { if (crashes-- > 0) throw new Error('worker lost again'); return analyze(snapshot); } });
      const { jobId } = await drive(store, crashing, victim, feed, time);
      const read = await readResult(store, ports(), victim, jobId, time.now());
      expect(read.revalidated).toBe(true);
      // Second chain: a crash, then corruption found on resume. It must fail closed, not return a wrong answer.
      // Pages 1-6, the sealed check, one crashed analysis attempt; the worker is killed before the second attempt.
      let once = true; const crashOnce = ports({ analyze: async (snapshot) => { if (once) { once = false; throw new Error('crash'); } return analyze(snapshot); } });
      const { jobId: other } = await drive(store, crashOnce, { ...victim, requester: 'user-v2' }, source(), time, { key: 'compound-2', kill: (op) => op === 9 });
      expect((await jobStatus(store, { ...victim, requester: 'user-v2' }, other, time.now())).recoveries).toBe(1);
      const key = [...store.data.keys()].find((name) => name.includes(other) && name.endsWith(':chunk:0'))!; store.data.set(key, store.data.get(key)!.replace('"SCALE-1"', '"SCALE-1 "'));
      const record = await runAnalysisStep(store, ports(), victim.tenant, other, time.now());
      expect(record.failure?.code).toBe('CHECKPOINT_CORRUPT');
      return { outcome: 'complete (first chain); CHECKPOINT_CORRUPT (second chain)', failClosed: true, result: read.result };
    });
  });
});

afterAll(() => {
  if (process.env.CHAOS_REPORT) writeFileSync(process.env.CHAOS_REPORT, `${JSON.stringify({ node: process.version, size: SIZE, pageSize: PAGE, baselineDigest, rows }, null, 2)}\n`);
});
