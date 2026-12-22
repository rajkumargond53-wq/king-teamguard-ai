import { describe, expect, it, vi } from 'vitest';
// Enterprise precision round (local only): L1 exact workload boundary, L2 key-range semantics, and the allocation-free
// byte counting of the job store. Every input is invented; nothing here reaches Jira or Forge storage.
vi.mock('@forge/api', () => ({ default: {}, route: () => '', getAppContext: () => { throw new Error('no runtime'); } }));
import { analyzeGraph } from '../../../../src/quant/engine';
import {
  acceptBoundaryCheck, acceptPage, cancelJob, JOB_LIMITS, jobStatus, jobStorageReport, MemoryJobStore, nextPageRequest, readResult, runAnalysisStep, splitUtf8, startJob, utf8Bytes,
  type BoundaryCheck, type JobCaller, type JobIssue, type JobKeyRange, type JobPorts, type SealedSnapshot,
} from '../../../../src/quant/scale-job';
import { engineAnalyzer, scaleWorkload } from '../../../../src/scenario/scale-workload.js';

const T0 = Date.UTC(2026, 11, 20, 12);
const alice: JobCaller = { tenant: 'site-a', requester: 'alice' };
const LIMIT = 1_000; // the authorized hosted limit (JOB_ISSUE_LIMIT)
const analyze = engineAnalyzer(analyzeGraph) as (snapshot: SealedSnapshot) => Promise<any>;
const ports = (extra: Partial<JobPorts> = {}): JobPorts => ({ authorize: async () => true, analyze, ...extra });

/**
 * A Jira stand-in with the enhanced-search semantics observed on the Development site (20 Dec 2026):
 *   - it returns at most maxResults issues, in key order, with an opaque token while it has not proven the end;
 *   - 'lazy': a full page that happens to end the selection still says isLast false (the next request returns
 *     nothing and isLast true): this is what the host did, and why exactly 1,000 used to end partial;
 *   - 'eager': the last page says isLast true at once.
 * `short` makes pages shorter than asked (Jira may do this) without changing the issues returned overall.
 * `mutate` changes the dataset between requests (issues added or deleted while the job runs).
 */
function jira(initial: JobIssue[], { mode = 'lazy', short = 0, mutate }: { mode?: 'lazy' | 'eager'; short?: number; mutate?: (call: number, issues: JobIssue[]) => void } = {}) {
  let issues = [...initial]; let calls = 0; const asked: number[] = []; let delivered = 0;
  const page = (token: string | null, maxResults: number) => {
    calls += 1; mutate?.(calls, issues); asked.push(maxResults);
    const offset = token ? Number(token.slice(1)) : 0;
    const size = short > 0 ? Math.min(maxResults, short) : maxResults;
    const slice = issues.slice(offset, offset + size); delivered += slice.length;
    const end = offset + slice.length;
    // lazy: only a page with fewer issues than it could hold proves the end (as on the host); eager: Jira knows at once.
    const isLast = mode === 'eager' ? end >= issues.length : slice.length < size;
    return { issues: slice, nextToken: isLast ? null : `t${end}`, isLast };
  };
  return {
    asked, delivered: () => delivered, setIssues: (next: JobIssue[]) => { issues = next; },
    page,
    /** The end-of-selection check: the same continuation, one issue, and only whether one exists is passed on. */
    boundary: (token: string | null): BoundaryCheck => { const answer = page(token, 1); return { more: answer.issues.length > 0, isLast: answer.isLast }; },
  };
}

/** Drive a job the way the service does: ask the job what to read next, read it, hand it over. */
async function drive(store: MemoryJobStore, p: JobPorts, source: ReturnType<typeof jira>, options: { keyRange?: JobKeyRange | null; boundary?: (token: string | null) => BoundaryCheck | null; key?: string } = {}) {
  const { jobId } = await startJob(store, p, alice, { projectKeys: ['SCALE'], idempotencyKey: options.key ?? 'precision-1', keyRange: options.keyRange ?? null }, T0, { issueLimit: LIMIT });
  let boundaryChecks = 0;
  for (let guard = 0; guard < 50; guard += 1) {
    const next = await nextPageRequest(store, alice, jobId, T0 + 1);
    if (!next) break;
    if (next.boundaryCheck) { boundaryChecks += 1; await acceptBoundaryCheck(store, p, alice, jobId, (options.boundary ?? source.boundary)(next.nextToken), T0 + 1); continue; }
    expect(next.maxResults).toBeGreaterThan(0);
    const answer = source.page(next.nextToken, next.maxResults);
    await acceptPage(store, p, alice, jobId, { index: next.index, issues: answer.issues, nextToken: answer.nextToken, isLast: answer.isLast }, T0 + 1);
  }
  const record = await runAnalysisStep(store, p, alice.tenant, jobId, T0 + 2);
  return { jobId, record, boundaryChecks };
}

/** n issues SCALE-1..SCALE-n with estimates and blocking links inside the set only. */
const work = (n: number, estimated = true) => (n === 0 ? [] : scaleWorkload(n, { boundary: false }).map((issue: any) => ({ ...issue, durationDays: estimated ? issue.durationDays : null, blocks: issue.blocks.filter((key: string) => Number(key.split('-')[1]) <= n) }))) as JobIssue[];

describe('L1: the exact workload boundary', () => {
  for (const mode of ['lazy', 'eager'] as const) {
    it(`0, 1, 999, 1,000 and 1,001 issues (${mode} isLast)`, async () => {
      for (const [size, state, gap] of [[0, 'complete', null], [1, 'complete', null], [999, 'complete', null], [1000, 'complete', null], [1001, 'partial', 'SELECTION_EXCEEDS_LIMIT']] as const) {
        const store = new MemoryJobStore(); const source = jira(work(size), { mode });
        const { record, boundaryChecks, jobId } = await drive(store, ports(), source);
        expect({ size, state: record.state, gap: record.gaps?.retrieval ?? null }).toEqual({ size, state, gap });
        expect(record.issueCount, `issues kept at ${size}`).toBe(Math.min(size, LIMIT));
        // Never more than the limit is delivered as issues; the end-of-selection check asks for one and keeps none.
        expect(source.delivered() - (boundaryChecks && size > LIMIT ? 1 : 0)).toBeLessThanOrEqual(LIMIT);
        expect(Math.max(...source.asked)).toBeLessThanOrEqual(100);
        // The check runs only at exactly the limit, and only when Jira had not yet said "last".
        expect(boundaryChecks).toBe(mode === 'lazy' && size >= LIMIT ? 1 : mode === 'eager' && size > LIMIT ? 1 : 0);
        if (size === 1000) {
          const read = await readResult(store, ports(), alice, jobId, T0 + 3, { revalidate: true });
          expect(read).toMatchObject({ state: 'complete', revalidated: true }); expect((read.result as any).state).toBe('complete');
        }
      }
    }, 60_000);
  }

  it('exactly 1,000 used to end partial; now Jira confirms the end and the forecast runs', async () => {
    const store = new MemoryJobStore(); const { record, boundaryChecks } = await drive(store, ports(), jira(work(1000)));
    expect(boundaryChecks).toBe(1);
    expect(record).toMatchObject({ state: 'complete', issueCount: 1000, boundaryCheck: 'complete', gaps: { retrieval: null } });
  }, 30_000);

  it('never infers completeness from reaching the limit: a missing or contradictory answer abstains', async () => {
    for (const [check, gap] of [[null, 'COMPLETENESS_UNCONFIRMED'], [{ more: false, isLast: false }, 'COMPLETENESS_UNCONFIRMED'], [{ more: true, isLast: true }, 'SELECTION_EXCEEDS_LIMIT']] as const) {
      const store = new MemoryJobStore();
      const { record } = await drive(store, ports(), jira(work(1000)), { boundary: () => check });
      expect(record).toMatchObject({ state: 'partial', gaps: { retrieval: gap } });
      expect(record.resultChunks).toEqual([]);
    }
  }, 30_000);

  it('refuses a malformed check, a page while the check is pending, and is idempotent once settled', async () => {
    const store = new MemoryJobStore(); const source = jira(work(1000));
    const { jobId } = await startJob(store, ports(), alice, { projectKeys: ['SCALE'], idempotencyKey: 'precision-2' }, T0, { issueLimit: LIMIT });
    let next = await nextPageRequest(store, alice, jobId, T0);
    while (next && !next.boundaryCheck) { const a = source.page(next.nextToken, next.maxResults); await acceptPage(store, ports(), alice, jobId, { index: next.index, ...a }, T0); next = await nextPageRequest(store, alice, jobId, T0); }
    expect(next).toMatchObject({ boundaryCheck: true, maxResults: 0, index: 10 });
    expect((await jobStatus(store, alice, jobId, T0)).boundaryCheck).toBe('pending');
    await expect(acceptPage(store, ports(), alice, jobId, { index: 10, issues: work(1001).slice(1000), nextToken: null, isLast: true }, T0)).rejects.toMatchObject({ code: 'BOUNDARY_CHECK_PENDING' });
    await expect(acceptBoundaryCheck(store, ports(), alice, jobId, { more: 'no' } as any, T0)).rejects.toMatchObject({ code: 'INVALID_PAGE' });
    expect((await acceptBoundaryCheck(store, ports(), alice, jobId, { more: false, isLast: true }, T0)).outcome).toBe('sealed');
    expect((await acceptBoundaryCheck(store, ports(), alice, jobId, { more: true, isLast: false }, T0)).outcome).toBe('duplicate');
    expect((await jobStatus(store, alice, jobId, T0))).toMatchObject({ state: 'sealed', boundaryCheck: 'complete', issueCount: 1000 });
    expect((await jobStorageReport(store, alice.tenant)).snapshotChunks).toBe(10);
  }, 30_000);

  it('re-checks access at the boundary, and cancellation still wins', async () => {
    for (const action of ['revoke', 'cancel'] as const) {
      const store = new MemoryJobStore(); let allowed = true; const p = ports({ authorize: async () => allowed }); const source = jira(work(1000));
      const { jobId } = await startJob(store, p, alice, { projectKeys: ['SCALE'], idempotencyKey: `precision-${action}` }, T0, { issueLimit: LIMIT });
      let next = await nextPageRequest(store, alice, jobId, T0);
      while (next && !next.boundaryCheck) { const a = source.page(next.nextToken, next.maxResults); await acceptPage(store, p, alice, jobId, { index: next.index, ...a }, T0); next = await nextPageRequest(store, alice, jobId, T0); }
      if (action === 'revoke') { allowed = false; await expect(acceptBoundaryCheck(store, p, alice, jobId, { more: false, isLast: true }, T0)).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' }); }
      else { await cancelJob(store, alice, jobId); await expect(acceptBoundaryCheck(store, p, alice, jobId, { more: false, isLast: true }, T0)).rejects.toMatchObject({ code: 'JOB_CANCELLED' }); }
      const report = await jobStorageReport(store, alice.tenant);
      expect([report.snapshotChunks, report.resultParts]).toEqual([0, 0]);
    }
  }, 30_000);

  it('inconsistent counts: the up-front count never decides completeness', async () => {
    // Count says 1,000, the selection grew to 1,001: the check finds it.
    let store = new MemoryJobStore(); let run = await drive(store, ports({ count: async () => 1000 }), jira(work(1001)));
    expect(run.record).toMatchObject({ state: 'partial', preCount: 1000, gaps: { retrieval: 'SELECTION_EXCEEDS_LIMIT' } });
    // Count says 5, the selection holds 1,000: read in full and confirmed.
    store = new MemoryJobStore(); run = await drive(store, ports({ count: async () => 5 }), jira(work(1000)));
    expect(run.record).toMatchObject({ state: 'complete', preCount: 5, gaps: { retrieval: null } });
    // Count says 1,001: refused before anything is read (fail-safe even if the count is off by one).
    store = new MemoryJobStore();
    await expect(startJob(store, ports({ count: async () => 1001 }), alice, { projectKeys: ['SCALE'], idempotencyKey: 'precision-3' }, T0, { issueLimit: LIMIT })).rejects.toMatchObject({ code: 'SELECTION_TOO_LARGE' });
    expect(store.data.size).toBe(0);
  }, 30_000);

  it('partial (short) pages: asks only for what is left and reaches the boundary exactly', async () => {
    const source = jira(work(1000), { short: 37 }); const store = new MemoryJobStore();
    const { record, boundaryChecks } = await drive(store, ports(), source);
    expect(record).toMatchObject({ state: 'complete', issueCount: 1000 });
    expect(boundaryChecks).toBe(1);
    // 37-issue pages: the job asks for what is left (75, 38, then 1), reaches exactly 1,000, then one one-issue check.
    expect(source.asked.slice(-3)).toEqual([38, 1, 1]);
  }, 30_000);

  it('changing datasets: an issue added before the check is caught; one deleted while reading just ends sooner', async () => {
    let source = jira(work(1000), { mutate: (call, issues) => { if (call === 11) issues.push(work(1001)[1000]); } });
    let run = await drive(new MemoryJobStore(), ports(), source);
    expect(run.record).toMatchObject({ state: 'partial', issueCount: 1000, gaps: { retrieval: 'SELECTION_EXCEEDS_LIMIT' } });
    source = jira(work(1000), { mutate: (call, issues) => { if (call === 5) issues.splice(999, 1); } });
    run = await drive(new MemoryJobStore(), ports(), source);
    expect(run.record).toMatchObject({ state: 'complete', issueCount: 999 });
  }, 30_000);

  it('dependency completeness still applies at exactly 1,000', async () => {
    const issues = work(1000); issues[10].blocks = [...issues[10].blocks, 'SCALE-1500'];
    const { record } = await drive(new MemoryJobStore(), ports(), jira(issues));
    expect(record).toMatchObject({ state: 'partial', gaps: { retrieval: null, unresolvedEndpoints: ['SCALE-1500'] } });
  }, 30_000);
});

describe('L2: key-range semantics', () => {
  const start = (p: JobPorts, keyRange: JobKeyRange, key = 'range-key-1') => startJob(new MemoryJobStore(), p, alice, { projectKeys: ['SCALE'], idempotencyKey: key, keyRange }, T0, { issueLimit: LIMIT });

  it('an invalid range is INVALID_RANGE, before Jira is asked anything', async () => {
    const resolveIssueKey = vi.fn(async () => 'found' as const);
    for (const keyRange of [{ from: 'SCALE-10', to: 'SCALE-1' }, { from: 'OTHER-1', to: 'SCALE-5' }, { from: 'SCALE-1', to: 'SCALE-5000' }, { from: 'SCALE-01', to: 'SCALE-5' }, { from: 'x', to: 'y' }]) {
      await expect(start(ports({ resolveIssueKey }), keyRange)).rejects.toMatchObject({ code: 'INVALID_RANGE' });
    }
    expect(resolveIssueKey).not.toHaveBeenCalled();
  });

  it('a missing or invisible endpoint is refused with one combined answer, and nothing is stored', async () => {
    const store = new MemoryJobStore();
    const resolveIssueKey = vi.fn(async (_caller: JobCaller, key: string) => (key === 'SCALE-1' ? 'not-found' as const : 'found' as const));
    const error = await startJob(store, ports({ resolveIssueKey }), alice, { projectKeys: ['SCALE'], idempotencyKey: 'range-key-2', keyRange: { from: 'SCALE-1', to: 'SCALE-500' } }, T0).catch((e) => e);
    expect(error).toMatchObject({ code: 'RANGE_ENDPOINT_NOT_FOUND' });
    // The message names only the key the user typed, and does not say whether it exists.
    expect(error.message).toContain('SCALE-1 does not exist, or your Jira account cannot see it');
    expect(store.data.size).toBe(0);
  });

  it('a moved endpoint and an unanswerable check are refused; a denied project is refused before any issue is opened', async () => {
    await expect(start(ports({ resolveIssueKey: async () => 'moved' }), { from: 'SCALE-1', to: 'SCALE-5' })).rejects.toMatchObject({ code: 'RANGE_ENDPOINT_MOVED' });
    for (const answer of [async () => { throw new Error('jira down'); }, async () => 'maybe' as any]) {
      await expect(start(ports({ resolveIssueKey: answer }), { from: 'SCALE-1', to: 'SCALE-5' })).rejects.toMatchObject({ code: 'RANGE_UNVERIFIED' });
    }
    const resolveIssueKey = vi.fn(async () => 'found' as const);
    await expect(start(ports({ authorize: async () => false, resolveIssueKey }), { from: 'SCALE-1', to: 'SCALE-5' })).rejects.toMatchObject({ code: 'PROJECT_ACCESS_DENIED' });
    expect(resolveIssueKey).not.toHaveBeenCalled();
  });

  it('a valid non-contiguous range is complete', async () => {
    const issues = work(40).filter((issue) => !['SCALE-5', 'SCALE-6', 'SCALE-7', 'SCALE-8', 'SCALE-9'].includes(issue.key))
      .map((issue) => ({ ...issue, blocks: issue.blocks.filter((key) => !['SCALE-5', 'SCALE-6', 'SCALE-7', 'SCALE-8', 'SCALE-9'].includes(key)) }));
    const { record } = await drive(new MemoryJobStore(), ports({ resolveIssueKey: async () => 'found' }), jira(issues), { keyRange: { from: 'SCALE-1', to: 'SCALE-40' } });
    expect(record).toMatchObject({ state: 'complete', issueCount: 35, gaps: { retrieval: null } });
  });

  it('an endpoint that vanishes after the start makes the evidence incomplete, never empty', async () => {
    // The last key is deleted (or hidden) between the start and the read.
    let run = await drive(new MemoryJobStore(), ports({ resolveIssueKey: async () => 'found' }), jira(work(40).slice(0, 39)), { keyRange: { from: 'SCALE-1', to: 'SCALE-40' } });
    expect(run.record).toMatchObject({ state: 'partial', gaps: { retrieval: 'RANGE_ENDPOINT_MISSING', rangeEndpointsMissing: ['SCALE-40'] } });
    // Jira returns nothing at all for the range (the host behaviour behind L2): incomplete, not "empty".
    run = await drive(new MemoryJobStore(), ports(), jira([]), { keyRange: { from: 'SCALE-1', to: 'SCALE-500' }, key: 'range-empty' });
    expect(run.record).toMatchObject({ state: 'partial', gaps: { retrieval: 'RANGE_ENDPOINT_MISSING', rangeEndpointsMissing: ['SCALE-1', 'SCALE-500'] } });
    expect(run.record.resultChunks).toEqual([]);
  });

  it('a whole project with no issues is a valid empty selection', async () => {
    const store = new MemoryJobStore(); const { record, jobId } = await drive(store, ports(), jira([]));
    expect(record).toMatchObject({ state: 'complete', issueCount: 0 });
    expect(((await readResult(store, ports(), alice, jobId, T0 + 3)).result as any).state).toBe('empty');
  });
});

describe('allocation-free byte counting gives exactly the old answers', () => {
  // The previous implementations, kept here as the oracle.
  const legacyBytes = (text: string) => new TextEncoder().encode(text).length;
  const legacySplit = (text: string, maxBytes: number) => {
    const parts: string[] = []; let start = 0; let bytes = 0; let index = 0;
    while (index < text.length) {
      const code = text.codePointAt(index)!; const units = code > 0xFFFF ? 2 : 1;
      const width = legacyBytes(JSON.stringify(text.slice(index, index + units))) - 2;
      if (bytes + width > maxBytes) { parts.push(text.slice(start, index)); start = index; bytes = 0; }
      bytes += width; index += units;
    }
    if (start < text.length) parts.push(text.slice(start));
    return parts;
  };
  // Every class of code unit: ASCII, escapes, other controls, DEL, 2- and 3-byte, U+2028/9, pairs, lone surrogates.
  const alphabet = ['a', '"', '\\', '\b', '\t', '\n', '\f', '\r', '\u0000', '\u001f', '\u007f', 'é', '߿', 'ࠀ', '€', ' ', ' ', '￿', '😀', '\u{10ffff}', '\ud800', '\udfff', '\udc00x', 'z\ud83d'];
  let seed = 7; const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const sample = (length: number) => Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');

  it('utf8Bytes equals TextEncoder on every code-unit class, including lone surrogates', () => {
    for (const piece of alphabet) expect(utf8Bytes(piece), JSON.stringify(piece)).toBe(legacyBytes(piece));
    for (let trial = 0; trial < 400; trial += 1) { const text = sample(1 + Math.floor(random() * 60)); expect(utf8Bytes(text)).toBe(legacyBytes(text)); }
  });

  it('splitUtf8 cuts at exactly the same places as before, for every part size', () => {
    for (let trial = 0; trial < 300; trial += 1) {
      const text = sample(1 + Math.floor(random() * 120));
      for (const max of [6, 7, 8, 11, 16, 33, 200]) expect(splitUtf8(text, max), `${JSON.stringify(text)} @${max}`).toEqual(legacySplit(text, max));
    }
  });

  it('a real 1,000-issue result splits identically and stays within the storage limit', async () => {
    const issues = work(1000); const sorted = [...issues].sort((a, b) => (a.key < b.key ? -1 : 1)); const keys = new Set(sorted.map((i) => i.key));
    const snapshot: SealedSnapshot = { projectKeys: ['SCALE'], issues: sorted, dependencies: sorted.flatMap((i) => [...new Set(i.blocks)].sort().filter((k) => keys.has(k)).map((successor) => ({ predecessor: i.key, successor }))), boundaryEdges: [], snapshotDigest: 'x'.repeat(64) };
    const text = JSON.stringify(await analyze(snapshot));
    expect(splitUtf8(text, JOB_LIMITS.maxResultChunkBytes)).toEqual(legacySplit(text, JOB_LIMITS.maxResultChunkBytes));
    expect(utf8Bytes(text)).toBe(legacyBytes(text));
  }, 30_000);
});
