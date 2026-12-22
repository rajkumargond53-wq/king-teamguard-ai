/**
 * Controlled A/B memory investigation of the job pipeline (local, synthetic, invented issues).
 * Same flow as static/main-custom-ui/scripts/benchmark-job-pipeline.mjs, plus:
 *   - array-buffer / external / heap / RSS samples at every stage, both WITHOUT gc (as the benchmark does)
 *     and immediately AFTER a forced gc (retained bytes);
 *   - counted typed-array allocations (constructor calls and bytes) via a transparent subclass installed
 *     before the engine is imported.
 * Usage:
 *   node --experimental-transform-types --expose-gc ab-memory.mjs --rounds 30 --a <rootA> --b <rootB> --out file.json
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const self = fileURLToPath(import.meta.url);
const arg = (n, f) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : f; };
const MB = (b) => Math.round((b / 1048576) * 100) / 100;

if (arg('child')) {
  const root = arg('child'); const mode = arg('mode'); const size = Number(arg('size'));
  const alloc = { calls: 0, bytes: 0 };
  for (const name of ['Float64Array', 'Float32Array', 'Int32Array', 'Uint32Array', 'Uint8Array', 'Uint16Array', 'Int16Array', 'Int8Array']) {
    const Base = globalThis[name];
    const Counted = class extends Base { constructor(...a) { super(...a); alloc.calls += 1; alloc.bytes += this.byteLength; } };
    Object.defineProperty(Counted, 'name', { value: name });
    globalThis[name] = Counted;
  }
  const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
  const { MemoryJobStore, startJob, acceptPage, runAnalysisStep, readResult } = await imp('src/quant/scale-job.ts');
  const { jobAnalyzer } = await imp('src/analysis-jobs.js');
  const { scaleWorkload, pagesOf } = await imp('src/scenario/scale-workload.js');
  const T0 = Date.UTC(2026, 11, 20, 9);
  const caller = { tenant: 'bench-site', requester: 'bench-user' };
  const issues = scaleWorkload(size, { boundary: false }).map((i) => (mode === 'estimated' ? i : { ...i, durationDays: null }));
  const pages = pagesOf(issues, 100);
  const engine = jobAnalyzer();
  const ports = { authorize: async () => true, analyze: async (s) => engine(s) };
  const store = new MemoryJobStore();
  const snap = (label, forceGc) => { if (forceGc) globalThis.gc(); const m = process.memoryUsage(); return { label, gc: forceGc, ab: m.arrayBuffers, ext: m.external, heap: m.heapUsed, rss: m.rss }; };
  const settle = async () => { for (let i = 0; i < 3; i += 1) { globalThis.gc(); await new Promise((r) => setTimeout(r, 50)); } };
  globalThis.gc();
  const samples = [snap('base', true)];
  const a0 = { ...alloc };
  const started = await startJob(store, ports, caller, { projectKeys: ['SCALE'], idempotencyKey: 'bench-request-1' }, T0);
  for (const page of pages) await acceptPage(store, ports, caller, started.jobId, page, T0 + 1);
  samples.push(snap('afterPages', false), snap('afterPagesGc', true));
  const a1 = { ...alloc };
  const t = performance.now();
  const record = await runAnalysisStep(store, ports, caller.tenant, started.jobId, T0 + 2);
  const stepMs = performance.now() - t;
  samples.push(snap('afterStep', false), snap('afterStepGc', true));
  await settle(); samples.push(snap('afterStepSettled', true));
  const a2 = { ...alloc };
  const read = await readResult(store, ports, caller, started.jobId, T0 + 3, { revalidate: true });
  samples.push(snap('afterRead', false), snap('afterReadGc', true));
  await settle(); samples.push(snap('afterReadSettled', true));
  const a3 = { ...alloc };
  console.log(JSON.stringify({
    mode, size, resultDigest: record.resultDigest, revalidated: read.revalidated, stepMs,
    peakRss: process.resourceUsage().maxRSS * 1024,
    alloc: { pages: { calls: a1.calls - a0.calls, bytes: a1.bytes - a0.bytes }, step: { calls: a2.calls - a1.calls, bytes: a2.bytes - a1.bytes }, read: { calls: a3.calls - a2.calls, bytes: a3.bytes - a2.bytes } },
    samples,
  }));
  process.exit(0);
}

const rounds = Number(arg('rounds', '30'));
const roots = { A: arg('a'), B: arg('b') };
const cells = (arg('cells', 'estimated:1000,estimated:200,unestimated:1000')).split(',').map((c) => c.split(':'));
const runs = [];
for (let r = 0; r < rounds; r += 1) for (const [mode, size] of cells) {
  const order = r % 2 === 0 ? ['A', 'B'] : ['B', 'A'];
  for (const v of order) {
    const out = execFileSync(process.execPath, [...(arg('flags') ? arg('flags').split(' ') : []), '--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--expose-gc', self, '--child', roots[v], '--mode', mode, '--size', size], { encoding: 'utf8', maxBuffer: 16 << 20 });
    runs.push({ variant: v, round: r, ...JSON.parse(out.trim().split('\n').pop()) });
  }
}
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil(p * s.length) - 1)]; };
const stat = (xs) => { const n = xs.length; const mean = xs.reduce((a, b) => a + b, 0) / n; const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1)); return { n, p50: q(xs, 0.5), p95: q(xs, 0.95), max: Math.max(...xs), min: Math.min(...xs), mean, sd }; };
const summary = [];
for (const [mode, size] of cells) for (const v of ['A', 'B']) {
  const rs = runs.filter((x) => x.variant === v && x.mode === mode && x.size === Number(size));
  const s = (label, key) => stat(rs.map((x) => x.samples.find((y) => y.label === label)[key]));
  const sampledPeakAb = stat(rs.map((x) => Math.max(...x.samples.filter((y) => !y.gc && y.label !== 'base').map((y) => y.ab))));
  const modes = { low: rs.filter((x) => Math.max(...x.samples.filter((y) => !y.gc && y.label !== 'base').map((y) => y.ab)) < 8 << 20).length };
  modes.high = rs.length - modes.low;
  summary.push({
    variant: v, root: roots[v], mode, size: Number(size), n: rs.length,
    digests: [...new Set(rs.map((x) => x.resultDigest))], allRevalidated: rs.every((x) => x.revalidated),
    stepMs: stat(rs.map((x) => x.stepMs)), peakRss: stat(rs.map((x) => x.peakRss)),
    sampledPeakArrayBuffers: sampledPeakAb, sampledPeakModes: modes,
    afterStepAb: s('afterStep', 'ab'), afterStepGcAb: s('afterStepGc', 'ab'), afterReadAb: s('afterRead', 'ab'), afterReadGcAb: s('afterReadGc', 'ab'),
    afterStepGcHeap: s('afterStepGc', 'heap'), afterStepSettledAb: s('afterStepSettled', 'ab'), afterReadSettledAb: s('afterReadSettled', 'ab'), afterReadSettledHeap: s('afterReadSettled', 'heap'), afterReadGcRss: s('afterReadGc', 'rss'),
    alloc: { step: [...new Set(rs.map((x) => `${x.alloc.step.calls}:${x.alloc.step.bytes}`))], read: [...new Set(rs.map((x) => `${x.alloc.read.calls}:${x.alloc.read.bytes}`))], pages: [...new Set(rs.map((x) => `${x.alloc.pages.calls}:${x.alloc.pages.bytes}`))] },
  });
}
const result = { flags: arg('flags') ?? null, schema: 'king-ab-memory.1', synthetic: true, node: process.version, platform: `${process.platform}-${process.arch}`, rounds, note: 'Local only. Invented issues; in-memory store. Variants interleaved with alternating order, one fresh process per trial. Bytes are raw (divide by 1048576 for MiB).', summary, runs };
fs.writeFileSync(arg('out', 'ab-memory.json'), JSON.stringify(result, null, 1));
for (const s of summary) console.log(`${s.variant} ${s.mode}:${s.size} n=${s.n} step p50 ${s.stepMs.p50.toFixed(1)} | sampledAB p50 ${MB(s.sampledPeakArrayBuffers.p50)} p95 ${MB(s.sampledPeakArrayBuffers.p95)} max ${MB(s.sampledPeakArrayBuffers.max)} modes lo/hi ${s.sampledPeakModes.low}/${s.sampledPeakModes.high} | afterStepGc AB p50 ${MB(s.afterStepGcAb.p50)} max ${MB(s.afterStepGcAb.max)} | settled step max ${MB(s.afterStepSettledAb.max)} read max ${MB(s.afterReadSettledAb.max)} | RSS p50 ${MB(s.peakRss.p50)} p95 ${MB(s.peakRss.p95)} | alloc step ${s.alloc.step.join(',')} read ${s.alloc.read.join(',')} | digests ${s.digests.length}`);
