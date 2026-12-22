/**
 * Local differential benchmark of the bounded analysis-job pipeline (src/quant/scale-job.ts + src/analysis-jobs.js).
 *
 * It drives the real job functions (startJob, acceptPage, runAnalysisStep, readResult with revalidation) on the
 * in-memory store, which copies every value through JSON like Forge storage. Nothing here reads Jira, writes Forge
 * storage or touches a site: the issues are INVENTED (scale-workload.js) and every figure is a local measurement.
 *
 * Two workloads, kept separate, mirroring the hosted benchmark:
 *   - "unestimated": issues without estimates, like the real projects read on the host. The engine abstains, so this
 *     measures the job's own work: sealing, hashing, storing, splitting and reading back the result.
 *   - "estimated":   invented estimates, so CPM and the 1,000-draw Monte Carlo run. This is the synthetic computation.
 *
 * Each trial runs in its own child process, so peak RSS (process.resourceUsage().maxRSS) belongs to that trial only.
 *
 *   node --experimental-transform-types --expose-gc scripts/benchmark-job-pipeline.mjs [--trials 7] [--out file.json]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PerformanceObserver, performance } from 'node:perf_hooks';

const SIZES = [25, 200, 500, 1000];
const MODES = ['unestimated', 'estimated'];
const self = fileURLToPath(import.meta.url);
const arg = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };

if (arg('child')) {
  // ---- one trial, in a fresh process ----
  const [mode, sizeText] = arg('child').split(':'); const size = Number(sizeText);
  const { MemoryJobStore, startJob, acceptPage, runAnalysisStep, readResult } = await import('../../../src/quant/scale-job.ts');
  const { jobAnalyzer } = await import('../../../src/analysis-jobs.js');
  const { scaleWorkload, pagesOf } = await import('../../../src/scenario/scale-workload.js');
  const T0 = Date.UTC(2026, 11, 20, 9);
  const caller = { tenant: 'bench-site', requester: 'bench-user' };
  const issues = scaleWorkload(size, { boundary: false }).map((issue) => (mode === 'estimated' ? issue : { ...issue, durationDays: null }));
  const pages = pagesOf(issues, 100);
  const engine = jobAnalyzer();
  let analyzeMs = 0; let engineState = null;
  const ports = { authorize: async () => true, analyze: async (snapshot) => { const t = performance.now(); const r = await engine(snapshot); analyzeMs += performance.now() - t; engineState = r?.state ?? null; return r; } };
  let gcCount = 0; let gcMs = 0;
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) { gcCount += 1; gcMs += entry.duration; } }).observe({ entryTypes: ['gc'] });
  const store = new MemoryJobStore();
  globalThis.gc?.();
  const base = process.memoryUsage();
  const cpu0 = process.cpuUsage();
  const stage = async (fn) => { const t = performance.now(); const value = await fn(); return [performance.now() - t, value]; };
  const peakHeap = { heapUsed: 0, external: 0, arrayBuffers: 0 };
  const sample = () => { const m = process.memoryUsage(); peakHeap.heapUsed = Math.max(peakHeap.heapUsed, m.heapUsed); peakHeap.external = Math.max(peakHeap.external, m.external); peakHeap.arrayBuffers = Math.max(peakHeap.arrayBuffers, m.arrayBuffers); };
  const [startMs, started] = await stage(() => startJob(store, ports, caller, { projectKeys: ['SCALE'], idempotencyKey: 'bench-request-1' }, T0));
  const [pagesMs] = await stage(async () => { for (const page of pages) { await acceptPage(store, ports, caller, started.jobId, page, T0 + 1); sample(); } });
  analyzeMs = 0;
  const [stepMs, record] = await stage(() => runAnalysisStep(store, ports, caller.tenant, started.jobId, T0 + 2));
  sample();
  const stepAnalyzeMs = analyzeMs; analyzeMs = 0;
  const [readMs, read] = await stage(() => readResult(store, ports, caller, started.jobId, T0 + 3, { revalidate: true }));
  sample();
  const cpu = process.cpuUsage(cpu0);
  await new Promise((resolve) => setTimeout(resolve, 0)); // let the gc observer deliver
  const mb = (bytes) => Math.round((bytes / 1048576) * 10) / 10;
  console.log(JSON.stringify({
    mode, size, state: record.state, engineState, resultDigest: record.resultDigest, snapshotDigest: record.snapshotDigest, resultBytes: record.resultBytes, resultParts: record.resultChunks.length, revalidated: read.revalidated,
    ms: { start: startMs, pages: pagesMs, step: stepMs, stepEngine: stepAnalyzeMs, stepJobOverhead: stepMs - stepAnalyzeMs, readRevalidate: readMs, readEngine: analyzeMs, readJobOverhead: readMs - analyzeMs },
    cpuMs: (cpu.user + cpu.system) / 1000, gcCount, gcMs,
    memoryMb: { peakRss: mb(process.resourceUsage().maxRSS * 1024), baseHeap: mb(base.heapUsed), peakHeapSampled: mb(peakHeap.heapUsed), peakExternalSampled: mb(peakHeap.external), peakArrayBuffersSampled: mb(peakHeap.arrayBuffers) },
  }));
  process.exit(0);
}

// ---- parent: repeated trials, each in its own process ----
const trials = Number(arg('trials', '7'));
const runs = [];
for (const mode of MODES) for (const size of SIZES) for (let trial = 0; trial < trials; trial += 1) {
  const out = execFileSync(process.execPath, ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--expose-gc', self, '--child', `${mode}:${size}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  runs.push({ trial, ...JSON.parse(out.trim().split('\n').pop()) });
}
const quantile = (values, q) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]; };
const stats = (values) => { const mean = values.reduce((s, v) => s + v, 0) / values.length; const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, values.length - 1));
  const r = (v) => Math.round(v * 10) / 10; return { p50: r(quantile(values, 0.5)), p95: r(quantile(values, 0.95)), max: r(Math.max(...values)), mean: r(mean), sd: r(sd) }; };
const summary = [];
for (const mode of MODES) for (const size of SIZES) {
  const group = runs.filter((run) => run.mode === mode && run.size === size);
  const digests = new Set(group.map((run) => run.resultDigest));
  summary.push({ mode, size, trials: group.length, state: group[0].state, engineState: group[0].engineState, resultBytes: group[0].resultBytes, resultParts: group[0].resultParts,
    resultDigest: group[0].resultDigest, deterministic: digests.size === 1, revalidated: group.every((run) => run.revalidated),
    stepMs: stats(group.map((run) => run.ms.step)), stepEngineMs: stats(group.map((run) => run.ms.stepEngine)), stepJobOverheadMs: stats(group.map((run) => run.ms.stepJobOverhead)),
    pagesMs: stats(group.map((run) => run.ms.pages)), readRevalidateMs: stats(group.map((run) => run.ms.readRevalidate)), readJobOverheadMs: stats(group.map((run) => run.ms.readJobOverhead)),
    cpuMs: stats(group.map((run) => run.cpuMs)), gcCount: stats(group.map((run) => run.gcCount)), gcMs: stats(group.map((run) => run.gcMs)),
    peakRssMb: stats(group.map((run) => run.memoryMb.peakRss)), peakHeapMb: stats(group.map((run) => run.memoryMb.peakHeapSampled)),
    peakExternalMb: stats(group.map((run) => run.memoryMb.peakExternalSampled)), peakArrayBuffersMb: stats(group.map((run) => run.memoryMb.peakArrayBuffersSampled)) });
}
const report = { schema: 'king-job-pipeline-benchmark.1', label: arg('label', 'unlabelled'), node: process.version, platform: `${process.platform}-${process.arch}`, trials, synthetic: true,
  note: 'Local, invented issues, in-memory store with JSON copies. Not Jira retrieval and not a hosted measurement.', summary, runs };
const target = arg('out'); if (target) fs.writeFileSync(target, JSON.stringify(report, null, 2) + '\n');
for (const row of summary) console.log(`${row.mode.padEnd(11)} ${String(row.size).padStart(4)}  step p50 ${row.stepMs.p50} ms (engine ${row.stepEngineMs.p50}, job ${row.stepJobOverheadMs.p50})  read+recheck p50 ${row.readRevalidateMs.p50} ms  pages ${row.pagesMs.p50} ms  cpu ${row.cpuMs.p50} ms  gc ${row.gcCount.p50}/${row.gcMs.p50} ms  rss ${row.peakRssMb.p50} MB  heap ${row.peakHeapMb.p50} MB  ab ${row.peakArrayBuffersMb.p50} MB  ${row.state}/${row.engineState} ${row.resultBytes} B det=${row.deterministic}`);
