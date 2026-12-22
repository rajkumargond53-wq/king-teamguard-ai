// Local scale benchmark of the bounded analysis job (src/quant/scale-job.ts), NOT ACTIVATED on Forge.
// Usage (from static/main-custom-ui): node --expose-gc scripts/benchmark-scale.mjs [sizes] [--out file]   (default sizes 200,500,1000,2000)
//
// The job is not part of the deployed runtime, so this script compiles it, with the unchanged engine, into a temporary
// folder using the same compiler flags as `npm run build:engine`. No file in the repository is written.
//
// Every size runs in its own child process, so peak memory belongs to that size alone.
// Inputs are synthetic (src/scenario/scale-workload.js). Nothing calls Jira or Forge storage.
// Local timings only: a Forge function has less memory and a slower processor. These numbers say nothing about hosted capacity.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { engineAnalyzer, pagesOf, scaleWorkload } from '../../../src/scenario/scale-workload.js';

const args = process.argv.slice(2);
const here = fileURLToPath(new URL('..', import.meta.url));

/** Compile scale-job.ts into a temporary folder (parent process), or use the folder it passed (child). */
function compiled() {
  if (args[0] === '--child') return args[2];
  const out = mkdtempSync(join(tmpdir(), 'king-scale-bench-'));
  execFileSync(join(here, 'node_modules/.bin/tsc'), ['--ignoreConfig', '--target', 'ES2022', '--module', 'ESNext', '--lib', 'ES2022,DOM', '--skipLibCheck', '--strict', '--types', 'node',
    '--rootDir', join(here, '../../src/quant'), '--outDir', out, join(here, '../../src/quant/scale-job.ts')], { stdio: 'inherit', timeout: 120_000 });
  // scale-job.ts imports the deployed compiled engine by a relative path; point the temporary copy at the real file.
  const compiledJob = join(out, 'scale-job.js');
  writeFileSync(compiledJob, readFileSync(compiledJob, 'utf8').replace("from './runtime/engine.js';", `from '${engineUrl}';`));
  return out;
}
const engineUrl = pathToFileURL(join(here, '../../src/quant/runtime/engine.js')).href;
const build = compiled();
// The same compiled engine the app deploys, for the job and for the independent direct run.
const { analyzeGraph, canonicalJson, sha256 } = await import(engineUrl);
const { acceptPage, JOB_LIMITS, jobStatus, MemoryJobStore, readResult, runAnalysisStep, startJob } = await import(pathToFileURL(join(build, 'scale-job.js')).href);
const caller = { tenant: 'bench-site', requester: 'bench-user' };
const round = (value) => Math.round(value * 10) / 10;

/** One whole job with the given page size. `crash` makes the first analysis attempt fail, to measure recovery. */
async function runJob(issues, pageSize, { crash = false } = {}) {
  const store = new MemoryJobStore(); let engineMs = 0; let crashed = !crash; let slowestStepMs = 0;
  const analyze = engineAnalyzer(analyzeGraph);
  const ports = { authorize: async () => true, analyze: async (snapshot) => {
    if (!crashed) { crashed = true; throw new Error('injected crash'); }
    const started = performance.now(); const result = await analyze(snapshot); engineMs += performance.now() - started; return result;
  } };
  const step = async (work) => { const started = performance.now(); const value = await work(); slowestStepMs = Math.max(slowestStepMs, performance.now() - started); return value; };
  const t0 = performance.now();
  const { jobId } = await startJob(store, ports, caller, { projectKeys: ['SCALE'], idempotencyKey: `bench-${pageSize}` }, 0);
  const pages = pagesOf(issues, pageSize);
  for (const page of pages) {
    const status = await jobStatus(store, caller, jobId, 1);
    if (status.state !== 'acquiring') break;
    await step(() => acceptPage(store, ports, caller, jobId, pages[status.pagesDone], 1));
  }
  const acquireMs = performance.now() - t0;
  const t1 = performance.now(); let attempts = 0;
  for (; attempts < 5; attempts += 1) { try { await step(() => runAnalysisStep(store, ports, caller.tenant, jobId, 2)); break; } catch (error) { if (error.code !== 'ANALYSIS_INTERRUPTED') throw error; } }
  const stepMs = performance.now() - t1;
  const t2 = performance.now(); const read = await readResult(store, ports, caller, jobId, 3); const readMs = performance.now() - t2;
  const digest = read.result ? await sha256(canonicalJson(read.result)) : null;
  return { state: read.state, gaps: read.gaps, issueCount: read.issueCount, snapshotDigest: read.snapshotDigest, digest, revalidated: read.revalidated,
    acquireMs, snapshotAndGraphMs: stepMs - engineMs, engineMs, readMs, slowestStepMs, storeBytes: store.bytes(), storeWrites: store.writes, pages: pages.length, attempts: attempts + 1 };
}

/** Child process: measure one size and print one JSON line. */
async function child(size) {
  const issues = scaleWorkload(size); const edges = issues.reduce((sum, issue) => sum + issue.blocks.length, 0);
  globalThis.gc?.();
  const heapBefore = process.memoryUsage().heapUsed;
  const main = await runJob(issues, 100);
  const peakHeapMb = (process.memoryUsage().heapUsed - heapBefore) / 2 ** 20;
  // Determinism and paging independence: other page sizes must give the same snapshot and result.
  const paged50 = await runJob(issues, 50); const again = await runJob(issues, 100);
  // Recovery: an analysis crash, resumed and revalidated on read.
  const recovered = await runJob(issues, 100, { crash: true });
  // Independent oracle: the engine run once, directly, on the whole selection (only within the engine limit).
  let directDigest = null; let directMs = null;
  if (size <= JOB_LIMITS.engineNodeLimit) {
    const sorted = [...issues].sort((a, b) => (a.key < b.key ? -1 : 1)); const keys = new Set(sorted.map((issue) => issue.key));
    const all = sorted.flatMap((issue) => [...new Set(issue.blocks)].sort().map((successor) => ({ predecessor: issue.key, successor })));
    const snapshot = { projectKeys: ['SCALE'], issues: sorted, dependencies: all.filter((edge) => keys.has(edge.successor)), boundaryEdges: all.filter((edge) => !edge.successor.startsWith('SCALE-')),
      snapshotDigest: await sha256(canonicalJson({ projectKeys: ['SCALE'], issues: sorted })) };
    const started = performance.now(); directDigest = await sha256(canonicalJson(await engineAnalyzer(analyzeGraph)(snapshot))); directMs = performance.now() - started;
  }
  const usage = process.resourceUsage();
  console.log(JSON.stringify({
    size, edges, state: main.state, gaps: main.gaps, pages: main.pages,
    timingsMs: { acquireAllPages: round(main.acquireMs), snapshotVerifyAndGraph: round(main.snapshotAndGraphMs), engineCpmMonteCarlo: round(main.engineMs), readWithReauthorization: round(main.readMs), slowestSingleStep: round(main.slowestStepMs), directEngineRun: directMs == null ? null : round(directMs) },
    memory: { peakRssMb: round(usage.maxRSS / 1024), heapGrowthMb: round(peakHeapMb) },
    storage: { bytes: main.storeBytes, writes: main.storeWrites, largestAllowedChunkBytes: JOB_LIMITS.maxChunkBytes },
    graphComplete: main.gaps ? main.gaps.retrieval === null && main.gaps.unresolvedEndpoints.length === 0 : null,
    equivalence: { snapshotSameAcrossPageSizes: main.snapshotDigest === paged50.snapshotDigest, resultSameAcrossPageSizes: main.digest === paged50.digest, deterministicRepeat: main.digest === again.digest, equalsDirectEngineRun: directDigest == null ? null : main.digest === directDigest },
    recovery: { state: recovered.state, attempts: recovered.attempts, revalidatedOnRead: recovered.revalidated, sameResult: recovered.digest === main.digest },
  }));
}

if (args[0] === '--child') {
  await child(Number(args[1]));
} else {
  const sizes = (args.find((arg) => /^\d/.test(arg)) ?? '200,500,1000,2000').split(',').map(Number);
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
  const self = fileURLToPath(import.meta.url); const rows = [];
  console.error(`node ${process.version} · ${cpus()[0].model} · ${Math.round(totalmem() / 2 ** 30)} GB · local synthetic benchmark, not hosted`);
  for (const size of sizes) {
    // Bounded: each size must finish within two minutes, or the benchmark stops with an error.
    const line = execFileSync(process.execPath, ['--expose-gc', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', self, '--child', String(size), build], { encoding: 'utf8', timeout: 120_000 });
    const row = JSON.parse(line.trim().split('\n').pop()); rows.push(row);
    console.error(`${String(size).padStart(5)} issues · ${row.state} · engine ${row.timingsMs.engineCpmMonteCarlo} ms · snapshot+graph ${row.timingsMs.snapshotVerifyAndGraph} ms · peak RSS ${row.memory.peakRssMb} MB`);
  }
  const report = { generatedBy: 'scripts/benchmark-scale.mjs', node: process.version, cpu: cpus()[0].model, memoryGb: Math.round(totalmem() / 2 ** 30), scope: 'Local synthetic benchmark. Not a hosted measurement.', rows };
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`); else console.log(JSON.stringify(report, null, 2));
}
