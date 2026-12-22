import { describe, expect, it } from 'vitest';
import { analyzeGraph, canonicalJson } from '../../../../src/quant/engine';
import {
  acceptPage, cancelJob, JOB_LIMITS, KVS_MAX_VALUE_BYTES, jobStatus, MemoryJobStore, readResult, runAnalysisStep, splitUtf8, startJob, sweepOrphans, utf8Bytes,
  type JobCaller, type JobPage, type JobPorts, type SealedSnapshot, type StoreOp,
} from '../../../../src/quant/scale-job';
import { engineAnalyzer, pagesOf, scaleWorkload } from '../../../../src/scenario/scale-workload.js';

// Stage B: job storage semantics, in memory. Forge KVS is replaced by MemoryJobStore, which copies values through
// JSON and applies transactions all-or-nothing, as KVS does. Nothing touches hosted storage.
const T0 = Date.UTC(2026, 11, 19, 9);
const alice: JobCaller = { tenant: 'site-a', requester: 'user-alice' };
const analyze = engineAnalyzer(analyzeGraph) as (snapshot: SealedSnapshot) => Promise<unknown>;
const ports = (overrides: Partial<JobPorts> = {}): JobPorts => ({ authorize: async () => true, analyze, ...overrides });
const keysOf = (store: MemoryJobStore, part: string) => [...store.data.keys()].filter((key) => key.includes(part));

async function sealed(store: MemoryJobStore, size: number, caller = alice, key = 'storage-0001') {
  const { jobId } = await startJob(store, ports(), caller, { projectKeys: ['SCALE'], idempotencyKey: key }, T0);
  for (const page of pagesOf(scaleWorkload(size), 100) as JobPage[]) await acceptPage(store, ports(), caller, jobId, page, T0);
  return jobId;
}

describe('result parts', () => {
  it('splits text into parts within the byte limit, never inside a character, and joins back exactly', () => {
    const text = `${'a'.repeat(1000)}é漢😀"\\\n\u0001${'b'.repeat(999)}😀z`;
    for (const max of [6, 7, 9, 10, 64, 4096]) {
      const parts = splitUtf8(text, max);
      expect(parts.join('')).toBe(text);
      for (const part of parts) { expect(utf8Bytes(JSON.stringify(part)) - 2).toBeLessThanOrEqual(max); expect(part).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/); }
    }
    // Greedy: plain ASCII fills every part but the last exactly.
    expect(splitUtf8('x'.repeat(25), 10).map((part) => part.length)).toEqual([10, 10, 5]);
  });

  it('stores a 1,000-issue result in several hashed parts and rebuilds it exactly', async () => {
    const store = new MemoryJobStore(); const jobId = await sealed(store, 1000);
    const record = await runAnalysisStep(store, ports(), alice.tenant, jobId, T0);
    expect(record.state).toBe('complete');
    expect(record.resultChunks.length).toBeGreaterThanOrEqual(Math.ceil(record.resultBytes / JOB_LIMITS.maxResultChunkBytes));
    expect(record.resultChunks.length).toBeGreaterThan(1);
    // Every stored value, escapes and envelope included, is within the Forge KVS value limit.
    for (const key of store.data.keys()) expect(utf8Bytes(store.data.get(key)!)).toBeLessThanOrEqual(KVS_MAX_VALUE_BYTES);
    const read = await readResult(store, ports(), alice, jobId, T0 + 1);
    expect(utf8Bytes(canonicalJson(read.result))).toBe(record.resultBytes);
    expect((read.result as any).monteCarlo.runCount).toBe(1000);
  });
});

describe('atomic publication', () => {
  it('shows no result when the step dies after writing parts but before publishing, and finishes cleanly when run again', async () => {
    const store = new MemoryJobStore(); const jobId = await sealed(store, 300);
    const transact = store.transact.bind(store); let fail = true;
    store.transact = async (ops: StoreOp[]) => { if (fail) { fail = false; throw new Error('worker killed at publication'); } return transact(ops); };
    await expect(runAnalysisStep(store, ports(), alice.tenant, jobId, T0)).rejects.toThrow('worker killed');
    expect((await jobStatus(store, alice, jobId, T0)).state).toBe('sealed');
    await expect(readResult(store, ports(), alice, jobId, T0)).rejects.toMatchObject({ code: 'RESULT_UNAVAILABLE' });
    const announced = keysOf(store, ':result:').length; expect(announced).toBeGreaterThan(0);
    const record = await runAnalysisStep(store, ports(), alice.tenant, jobId, T0);
    expect(record.state).toBe('complete'); expect(keysOf(store, ':result:')).toHaveLength(record.resultChunks.length);
    expect((await readResult(store, ports(), alice, jobId, T0)).state).toBe('complete');
  });

  it('deletes announced parts when a job that died mid-publication is cancelled', async () => {
    const store = new MemoryJobStore(); const jobId = await sealed(store, 500); let writes = 0;
    const set = store.set.bind(store);
    store.set = async (key, value) => { if (key.includes(':result:') && ++writes === 2) throw new Error('worker killed between parts'); return set(key, value); };
    await expect(runAnalysisStep(store, ports(), alice.tenant, jobId, T0)).rejects.toThrow('between parts');
    expect(keysOf(store, ':result:')).toHaveLength(1);
    await cancelJob(store, alice, jobId);
    expect(keysOf(store, ':result:')).toHaveLength(0); expect(keysOf(store, ':chunk:')).toHaveLength(0);
  });

  it('refuses, without truncating, any value above the 240 KiB storage limit', async () => {
    const store = new MemoryJobStore();
    await expect(store.set('job:a:big', 'x'.repeat(KVS_MAX_VALUE_BYTES))).rejects.toMatchObject({ code: 'STORE_VALUE_TOO_LARGE' });
    await expect(store.transact([{ set: ['job:a:ok', 1] }, { set: ['job:a:big', '"'.repeat(KVS_MAX_VALUE_BYTES / 2)] }])).rejects.toMatchObject({ code: 'STORE_VALUE_TOO_LARGE' });
    expect(store.data.size).toBe(0);
  });

  it('applies a transaction all or nothing', async () => {
    const store = new MemoryJobStore(); await store.set('job:a:x', 1);
    await expect(store.transact([{ set: ['job:a:y', 2] }, { set: ['bad key!', 3] }])).rejects.toMatchObject({ code: 'STORE_KEY_INVALID' });
    await expect(store.transact([{ set: ['job:a:y', 2] }, { delete: 'job:a:y' }])).rejects.toMatchObject({ code: 'STORE_TRANSACTION_INVALID' });
    await expect(store.transact(Array.from({ length: 26 }, (_, n) => ({ delete: `job:a:${n}` })))).rejects.toMatchObject({ code: 'STORE_TRANSACTION_INVALID' });
    expect([...store.data.keys()]).toEqual(['job:a:x']);
  });
});

describe('integrity of stored results', () => {
  for (const [name, damage] of [
    ['an altered part', (value: any) => ({ ...value, part: value.part.replace('"', "'") })],
    ['a part with a forged hash', (value: any) => ({ ...value, part: `${value.part} `, digest: 'f'.repeat(64) })],
    ['a part from another snapshot', (value: any) => ({ ...value, snapshotDigest: '0'.repeat(64) })],
    ['a missing part', () => null],
  ] as const) {
    it(`refuses and deletes the result when it finds ${name}`, async () => {
      const store = new MemoryJobStore(); const jobId = await sealed(store, 500); await runAnalysisStep(store, ports(), alice.tenant, jobId, T0);
      const key = keysOf(store, ':result:1')[0]; const changed = damage(JSON.parse(store.data.get(key)!));
      if (changed === null) store.data.delete(key); else store.data.set(key, JSON.stringify(changed));
      await expect(readResult(store, ports(), alice, jobId, T0)).rejects.toMatchObject({ code: 'RESULT_CORRUPT' });
      expect(keysOf(store, ':result:')).toHaveLength(0);
    });
  }

  it('refuses a result too large to store, and publishes nothing', async () => {
    const store = new MemoryJobStore(); const jobId = await sealed(store, 30);
    const huge = { filler: 'x'.repeat(JOB_LIMITS.maxResultChunks * JOB_LIMITS.maxResultChunkBytes + 1) };
    const record = await runAnalysisStep(store, ports({ analyze: async () => huge }), alice.tenant, jobId, T0);
    expect(record).toMatchObject({ state: 'failed', failure: { code: 'RESULT_TOO_LARGE' }, resultChunks: [] });
    expect(keysOf(store, ':result:')).toHaveLength(0); expect(keysOf(store, ':chunk:')).toHaveLength(0);
  });
});

describe('orphan sweep', () => {
  it('deletes only what no live job needs, and never another site’s data', async () => {
    const store = new MemoryJobStore();
    const live = await sealed(store, 200, alice, 'live-0001'); await runAnalysisStep(store, ports(), alice.tenant, live, T0);
    const other = await sealed(store, 200, { tenant: 'site-b', requester: 'user-b' }, 'other-0001');
    const keepOther = keysOf(store, other).length;
    const liveKeys = keysOf(store, live).sort();
    const tagged = liveKeys[0].split(':')[1];
    // Orphans: parts of a job without a record, a chunk beyond its job's count, and a slot for a finished job.
    const ghost = 'a'.repeat(64);
    await store.set(`job:${tagged}:${ghost}:chunk:0`, { x: 1 }); await store.set(`job:${tagged}:${ghost}:result:0`, { x: 1 });
    await store.set(`job:${tagged}:${live}:chunk:99`, { x: 1 }); await store.set(`jobs-active:${tagged}:${'b'.repeat(32)}`, live);
    const report = await sweepOrphans(store, alice.tenant, T0);
    expect(report.deleted).toBe(4);
    expect(keysOf(store, live).sort()).toEqual(liveKeys); expect(keysOf(store, ghost)).toHaveLength(0);
    expect(keysOf(store, other)).toHaveLength(keepOther);
    expect((await readResult(store, ports(), alice, live, T0)).state).toBe('complete');
  });

  it('expires stale results and overdue jobs, and removes their data', async () => {
    const store = new MemoryJobStore();
    const done = await sealed(store, 100, alice, 'done-0001'); await runAnalysisStep(store, ports(), alice.tenant, done, T0);
    const running = (await startJob(store, ports(), { ...alice, requester: 'user-2' }, { projectKeys: ['SCALE'], idempotencyKey: 'run-0001' }, T0)).jobId;
    await acceptPage(store, ports(), { ...alice, requester: 'user-2' }, running, pagesOf(scaleWorkload(200), 100)[0] as JobPage, T0);
    const report = await sweepOrphans(store, alice.tenant, T0 + JOB_LIMITS.resultTtlMs + 1);
    expect(report.expired).toBe(2);
    expect(keysOf(store, ':chunk:').length + keysOf(store, ':result:').length).toBe(0);
    expect((await jobStatus(store, alice, done, T0)).state).toBe('expired');
  });
});
