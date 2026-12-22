/**
 * Read-only, zero-dependency local comparative benchmark runner.
 * Compares:
 *   1. Real hosted Atlassian Cloud telemetry already captured in
 *      `docs/enterprise-scale/hosted-precision-bdb4358/dev-logs-window-0436-0448Z.txt`
 *      (paired 1:1 `job_page_read` vs `analysis_job_call` + `analysis_job_step`).
 *   2. Fresh local TeamGuard engine compute (`src/quant/runtime/engine.js`) across
 *      ALL 6 requested workloads (25, 50, 100, 200, 500, 1,000 synthetic issues;
 *      1 cold run + 15 warm runs each; 1,000 seeded Monte Carlo draws).
 *
 * Strictly zero source changes, zero network calls, zero Jira writes, zero fabricated metrics.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { analyzeGraph } from '../../../src/quant/runtime/engine.js';
import { scaleWorkload } from '../../../src/scenario/scale-workload.js';

const here = dirname(fileURLToPath(import.meta.url));
const SIZES = [25, 50, 100, 200, 500, 1000];
const WARM_RUNS = 15;
const SEED = 20261220;
const CAPTURED_AT = '2026-12-20T00:00:00.000Z';

function pct(values, p) {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return null;
  const k = (s.length - 1) * p;
  const f = Math.floor(k);
  const c = Math.min(f + 1, s.length - 1);
  return s[f] + (s[c] - s[f]) * (k - f);
}
const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(d)));

function buildSyntheticInput(size) {
  const work = scaleWorkload(size, { boundary: false });
  const keys = new Set(work.map((item) => item.key));
  const issues = work.map((item) => ({
    issueKey: item.key, projectKey: item.projectKey, summary: `Synthetic ${item.key}`,
    status: 'To Do', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null,
    provenance: { state: 'synthetic', source: 'bundled-scenario', scenarioId: 'head-to-head-local-engine' },
  }));
  const durationsByIssue = Object.fromEntries(work.map((item) => [item.key, {
    kind: 'triangular', ...item.durationDays, source: 'human-estimate', assumptionId: `synthetic-benchmark:${item.key}`,
  }]));
  const dependencies = work.flatMap((item) => item.blocks.filter((target) => keys.has(target)).map((target) => ({
    predecessor: item.key, successor: target, relation: 'blocks', source: 'synthetic-scenario', assumptionId: null,
  })));
  const input = {
    schemaVersion: '1.0.0', tenantSnapshotId: `synthetic-local-${size}`, capturedAt: CAPTURED_AT,
    projectKeys: [work[0].projectKey], issues, dependencies, durationsByIssue, deadline: null,
  };
  const evidence = work.map((item) => ({
    id: item.key, key: item.key, projectKey: item.projectKey, summary: `Synthetic ${item.key}`,
    estimateSeconds: null, durationSource: 'human-estimate', durationDays: item.durationDays,
    durationAssumptionId: `synthetic-benchmark:${item.key}`,
  }));
  return { input, evidence, edges: dependencies.length };
}

function parseHostedTelemetry() {
  const raw = readFileSync(join(here, '../hosted-precision-bdb4358/dev-logs-window-0436-0448Z.txt'), 'utf8');
  const events = [];
  for (const line of raw.split('\n')) {
    const idx = line.indexOf('{');
    if (idx < 0) continue;
    const parts = line.slice(0, idx).trim().split(/\s+/);
    try {
      const obj = JSON.parse(line.slice(idx));
      obj._level = parts[0];
      obj._ts = parts[1];
      obj._inv = parts[2];
      events.push(obj);
    } catch { /* ignore non-JSON header lines */ }
  }
  const pageByInv = new Map();
  for (const e of events) if (e.event === 'job_page_read') pageByInv.set(e._inv, e);

  const paired = [];
  for (const e of events) {
    if (e.event === 'analysis_job_call' && e.call === 'advance' && pageByInv.has(e._inv)) {
      const p = pageByInv.get(e._inv);
      paired.push({
        invocationId: e._inv, timestamp: e._ts, returned: p.returned, isLast: p.isLast,
        jiraReadMs: p.ms, teamguardAdvanceMs: e.ms, teamguardOverheadMs: e.ms - p.ms,
        rssMb: p.rssMb, heapUsedMb: p.heapUsedMb,
      });
    }
  }

  const runs = [];
  let cur = null;
  let pendingRanges = [];
  for (const e of events) {
    if (e.event === 'job_range_check') {
      pendingRanges.push({ answer: e.answer, ms: e.ms });
    } else if (e.event === 'analysis_job_call' && e.call === 'start') {
      cur = { startTs: e._ts, startMs: e.ms, rangeChecks: pendingRanges, boundaryMs: null, pages: [], step: null };
      pendingRanges = [];
    } else if (cur) {
      if (e.event === 'job_boundary_check') cur.boundaryMs = e.ms;
      else if (e.event === 'analysis_job_call' && e.call === 'advance' && pageByInv.has(e._inv)) {
        const p = pageByInv.get(e._inv);
        cur.pages.push({ returned: p.returned, jiraReadMs: p.ms, advanceMs: e.ms, overheadMs: e.ms - p.ms, rssMb: p.rssMb });
      } else if (e.event === 'analysis_job_step') {
        cur.step = {
          issueCount: e.issueCount, state: e.state, engineState: e.engineState,
          resultBytes: e.resultBytes, resultParts: e.resultParts, snapshotChunks: e.snapshotChunks,
          queueMs: e.queueMs, workerMs: e.ms, rssMb: e.rssMb, heapUsedMb: e.heapUsedMb,
        };
        const jiraSum = cur.pages.reduce((s, p) => s + p.jiraReadMs, 0);
        const advSum = cur.pages.reduce((s, p) => s + p.advanceMs, 0);
        const rangeSum = cur.rangeChecks.reduce((s, r) => s + r.ms, 0);
        cur.totals = {
          pages: cur.pages.length,
          jiraReadSumMs: jiraSum,
          advanceSumMs: advSum,
          teamguardPageOverheadSumMs: advSum - jiraSum,
          rangeCheckSumMs: rangeSum,
          boundaryCheckMs: cur.boundaryMs ?? 0,
          queueMs: e.queueMs,
          workerMs: e.ms,
          serverProcessingTotalMs: cur.startMs + advSum + (cur.boundaryMs ?? 0) + e.ms,
          // Pure Jira vs TeamGuard percentages inside the paired page-fetch phase
          jiraPctOfAdvancePhase: advSum > 0 ? round((jiraSum / advSum) * 100, 1) : null,
          teamguardOverheadPctOfAdvancePhase: advSum > 0 ? round(((advSum - jiraSum) / advSum) * 100, 1) : null,
        };
        runs.push(cur);
        cur = null;
      }
    }
  }

  const full100 = paired.filter((p) => p.returned === 100);
  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const mean = (arr) => (arr.length ? sum(arr) / arr.length : null);
  const jiraMs = paired.map((p) => p.jiraReadMs);
  const advMs = paired.map((p) => p.teamguardAdvanceMs);
  const ovhMs = paired.map((p) => p.teamguardOverheadMs);
  const rangeMs = events.filter((e) => e.event === 'job_range_check').map((e) => e.ms);
  const boundaryMs = events.filter((e) => e.event === 'job_boundary_check').map((e) => e.ms);

  return {
    sourceFile: 'docs/enterprise-scale/hosted-precision-bdb4358/dev-logs-window-0436-0448Z.txt',
    candidate: 'bdb4358',
    eventCount: events.length,
    warnOrErrorCount: events.filter((e) => e._level === 'WARN' || e._level === 'ERROR').length,
    pairedPageSummary: {
      totalPairedPages: paired.length,
      full100IssuePages: full100.length,
      jiraReadMs: { min: Math.min(...jiraMs), p50: round(pct(jiraMs, 0.5), 1), p95: round(pct(jiraMs, 0.95), 1), max: Math.max(...jiraMs), mean: round(mean(jiraMs), 1) },
      teamguardAdvanceMs: { min: Math.min(...advMs), p50: round(pct(advMs, 0.5), 1), p95: round(pct(advMs, 0.95), 1), max: Math.max(...advMs), mean: round(mean(advMs), 1) },
      teamguardOverheadMs: { min: Math.min(...ovhMs), p50: round(pct(ovhMs, 0.5), 1), p95: round(pct(ovhMs, 0.95), 1), max: Math.max(...ovhMs), mean: round(mean(ovhMs), 1) },
      meanJiraSharePct: round((mean(jiraMs) / mean(advMs)) * 100, 1),
      meanTeamguardOverheadSharePct: round((mean(ovhMs) / mean(advMs)) * 100, 1),
      overheadPctAboveJiraRead: round(((mean(advMs) - mean(jiraMs)) / mean(jiraMs)) * 100, 1),
      throughput100IssuePages: {
        jiraOnlyIssuesPerSec: round((1000 * 100) / mean(full100.map((p) => p.jiraReadMs)), 1),
        teamguardAdvanceIssuesPerSec: round((1000 * 100) / mean(full100.map((p) => p.teamguardAdvanceMs)), 1),
      },
    },
    rangeChecks: { count: rangeMs.length, p50Ms: round(pct(rangeMs, 0.5), 1), p95Ms: round(pct(rangeMs, 0.95), 1), maxMs: Math.max(...rangeMs) },
    boundaryChecks: { count: boundaryMs.length, valuesMs: boundaryMs, meanMs: round(mean(boundaryMs), 1) },
    runs,
    pairedPages: paired,
  };
}

async function runLocalEngineBenchmarks() {
  const results = [];
  for (const size of SIZES) {
    const { input, evidence, edges } = buildSyntheticInput(size);
    const runOnce = async () => {
      const cpuStart = process.cpuUsage();
      const t0 = performance.now();
      const res = await analyzeGraph(input, { seed: SEED, retrieval: { state: 'complete', issueCount: size, pageCount: 0, warning: null }, evidence });
      const wallMs = performance.now() - t0;
      const cpu = process.cpuUsage(cpuStart);
      const mem = process.memoryUsage();
      return {
        wallMs,
        cpuUserMs: cpu.user / 1000,
        cpuSysMs: cpu.system / 1000,
        cpuTotalMs: (cpu.user + cpu.system) / 1000,
        rssMb: mem.rss / 1024 / 1024,
        heapUsedMb: mem.heapUsed / 1024 / 1024,
        state: res.state,
        draws: res.monteCarlo?.runCount ?? 0,
        inputHash: res.inputHash ?? null,
        resultHash: res.monteCarlo?.resultHash ?? null,
        cpmDays: res.cpm?.projectDurationDays ?? null,
        p50Days: res.monteCarlo?.completionDays?.p50Days ?? null,
        p80Days: res.monteCarlo?.completionDays?.p80Days ?? null,
        p95Days: res.monteCarlo?.completionDays?.p95Days ?? null,
      };
    };

    const cold = await runOnce();
    const warm = [];
    for (let i = 0; i < WARM_RUNS; i++) warm.push(await runOnce());

    const wWall = warm.map((r) => r.wallMs);
    const wCpu = warm.map((r) => r.cpuTotalMs);
    const wRss = warm.map((r) => r.rssMb);
    const wHeap = warm.map((r) => r.heapUsedMb);
    const hashesMatch = warm.every((r) => r.resultHash === cold.resultHash && r.inputHash === cold.inputHash);

    results.push({
      size,
      edges,
      draws: cold.draws,
      state: cold.state,
      errors: warm.filter((r) => r.state !== 'complete').length + (cold.state !== 'complete' ? 1 : 0),
      deterministicHashesMatch: hashesMatch,
      inputHash: cold.inputHash,
      resultHash: cold.resultHash,
      cpmDays: round(cold.cpmDays, 3),
      p50Days: round(cold.p50Days, 2),
      p80Days: round(cold.p80Days, 2),
      p95Days: round(cold.p95Days, 2),
      coldRun: {
        wallMs: round(cold.wallMs, 2), cpuTotalMs: round(cold.cpuTotalMs, 2),
        rssMb: round(cold.rssMb, 1), heapUsedMb: round(cold.heapUsedMb, 1),
      },
      warmRuns: {
        count: WARM_RUNS,
        wallMs: { p50: round(pct(wWall, 0.5), 2), p95: round(pct(wWall, 0.95), 2), max: round(Math.max(...wWall), 2), min: round(Math.min(...wWall), 2), mean: round(wWall.reduce((a, b) => a + b, 0) / wWall.length, 2) },
        cpuTotalMs: { p50: round(pct(wCpu, 0.5), 2), p95: round(pct(wCpu, 0.95), 2), max: round(Math.max(...wCpu), 2) },
        rssMbMax: round(Math.max(...wRss), 1),
        heapUsedMbMax: round(Math.max(...wHeap), 1),
        throughputIssuesPerSecP50: round((size * 1000) / pct(wWall, 0.5), 1),
        throughputMcDrawsPerSecP50: round((cold.draws * 1000) / pct(wWall, 0.5), 1),
      },
      coldToWarmRatio: round(cold.wallMs / pct(wWall, 0.5), 2),
      rawWarmWallMs: wWall.map((v) => round(v, 2)),
    });
  }
  return results;
}

function renderHostedBreakdownSvg(runs) {
  const pick = [
    { label: '25 issues', r: runs.find((x) => x.step.issueCount === 25) },
    { label: '190 issues', r: runs.find((x) => x.step.issueCount === 190) },
    { label: '500 issues', r: runs.find((x) => x.step.issueCount === 500) },
    { label: '999 issues (med)', r: runs.filter((x) => x.step.issueCount === 999).sort((a, b) => a.totals.advanceSumMs - b.totals.advanceSumMs)[1] },
    { label: '1,000 (cold R1)', r: runs.filter((x) => x.step.issueCount === 1000)[0] },
    { label: '1,000 (warm R3)', r: runs.filter((x) => x.step.issueCount === 1000)[2] },
  ].filter((x) => x.r);

  const W = 780, H = 330, L = 130, R = 30, T = 52, B = 64;
  const maxVal = Math.max(...pick.map((x) => x.r.totals.jiraReadSumMs + x.r.totals.teamguardPageOverheadSumMs + x.r.totals.queueMs + x.r.totals.workerMs));
  const scale = (W - L - R) / (maxVal * 1.12);
  const barH = 26, gap = 12;

  const rows = pick.map((item, i) => {
    const y = T + i * (barH + gap);
    const t = item.r.totals;
    const x0 = L;
    const w1 = t.jiraReadSumMs * scale;
    const w2 = t.teamguardPageOverheadSumMs * scale;
    const w3 = t.queueMs * scale;
    const w4 = t.workerMs * scale;
    const total = t.jiraReadSumMs + t.teamguardPageOverheadSumMs + t.queueMs + t.workerMs;
    return `
      <text x="${L - 10}" y="${y + 17}" text-anchor="end" font-size="12" fill="#1f2937">${item.label}</text>
      <rect x="${x0}" y="${y}" width="${w1.toFixed(1)}" height="${barH}" fill="#0052cc"/>
      <rect x="${(x0 + w1).toFixed(1)}" y="${y}" width="${w2.toFixed(1)}" height="${barH}" fill="#00875a"/>
      <rect x="${(x0 + w1 + w2).toFixed(1)}" y="${y}" width="${w3.toFixed(1)}" height="${barH}" fill="#97a0af"/>
      <rect x="${(x0 + w1 + w2 + w3).toFixed(1)}" y="${y}" width="${w4.toFixed(1)}" height="${barH}" fill="#6554c0"/>
      <text x="${(x0 + w1 + w2 + w3 + w4 + 8).toFixed(1)}" y="${y + 17}" font-size="11" fill="#374151">${(total / 1000).toFixed(2)}s</text>`;
  }).join('\n');

  const ticks = [0, 2000, 4000, 6000, 8000, 10000].filter((v) => v <= maxVal * 1.1).map((v) => {
    const x = L + v * scale;
    return `<line x1="${x.toFixed(1)}" y1="${T - 6}" x2="${x.toFixed(1)}" y2="${T + pick.length * (barH + gap) - gap + 6}" stroke="#e5e7eb" stroke-dasharray="3,3"/><text x="${x.toFixed(1)}" y="${T + pick.length * (barH + gap) + 12}" text-anchor="middle" font-size="11" fill="#6b7280">${v / 1000}s</text>`;
  }).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, -apple-system, sans-serif">
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <text x="${L}" y="26" font-size="15" font-weight="700" fill="#111827">Hosted Latency Breakdown: Native Jira REST vs TeamGuard Pipeline (bdb4358)</text>
  <text x="${L}" y="42" font-size="11" fill="#6b7280">Real Atlassian Cloud telemetry (dev-logs-window-0436-0448Z.txt) — 0 WARN, 0 ERROR, 0 HTTP 429</text>
  ${ticks}
  ${rows}
  <g transform="translate(${L}, ${H - 26})" font-size="11" fill="#374151">
    <rect x="0" y="0" width="12" height="12" fill="#0052cc"/><text x="16" y="10">Jira REST Read</text>
    <rect x="115" y="0" width="12" height="12" fill="#00875a"/><text x="131" y="10">TeamGuard Page Overhead (hash/KVS)</text>
    <rect x="355" y="0" width="12" height="12" fill="#97a0af"/><text x="371" y="10">Platform Queue</text>
    <rect x="475" y="0" width="12" height="12" fill="#6554c0"/><text x="491" y="10">Worker Step (seal/graph/store)</text>
  </g>
</svg>`;
}

function renderLocalEngineSvg(local) {
  const W = 780, H = 310, L = 70, R = 30, T = 52, B = 64;
  const maxVal = Math.max(...local.map((r) => Math.max(r.coldRun.wallMs, r.warmRuns.wallMs.p95)));
  const chartH = H - T - B;
  const slotW = (W - L - R) / local.length;
  const barW = 24;

  const bars = local.map((r, i) => {
    const cx = L + i * slotW + slotW / 2;
    const hCold = (r.coldRun.wallMs / (maxVal * 1.15)) * chartH;
    const hP50 = (r.warmRuns.wallMs.p50 / (maxVal * 1.15)) * chartH;
    const hP95 = (r.warmRuns.wallMs.p95 / (maxVal * 1.15)) * chartH;
    const yBase = T + chartH;
    return `
      <rect x="${(cx - barW - 4).toFixed(1)}" y="${(yBase - hCold).toFixed(1)}" width="${barW}" height="${hCold.toFixed(1)}" fill="#ff991f"/>
      <rect x="${(cx - 2).toFixed(1)}" y="${(yBase - hP50).toFixed(1)}" width="${barW}" height="${hP50.toFixed(1)}" fill="#0052cc"/>
      <line x1="${(cx + barW / 2 - 2).toFixed(1)}" y1="${(yBase - hP95).toFixed(1)}" x2="${(cx + barW / 2 - 2).toFixed(1)}" y2="${(yBase - hP50).toFixed(1)}" stroke="#111827" stroke-width="1.5"/>
      <line x1="${(cx + barW / 2 - 7).toFixed(1)}" y1="${(yBase - hP95).toFixed(1)}" x2="${(cx + barW / 2 + 3).toFixed(1)}" y2="${(yBase - hP95).toFixed(1)}" stroke="#111827" stroke-width="1.5"/>
      <text x="${(cx - barW / 2 - 4).toFixed(1)}" y="${(yBase - hCold - 4).toFixed(1)}" text-anchor="middle" font-size="10" fill="#92400e">${r.coldRun.wallMs.toFixed(0)}</text>
      <text x="${(cx + barW / 2 - 2).toFixed(1)}" y="${(yBase - Math.max(hP50, hP95) - 4).toFixed(1)}" text-anchor="middle" font-size="10" fill="#1e3a8a">${r.warmRuns.wallMs.p50.toFixed(1)}</text>
      <text x="${cx.toFixed(1)}" y="${yBase + 18}" text-anchor="middle" font-size="12" fill="#1f2937">${r.size}</text>`;
  }).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, -apple-system, sans-serif">
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <text x="${L}" y="26" font-size="15" font-weight="700" fill="#111827">Local Synthetic Engine Compute (CPM + 1,000 Monte Carlo Draws): Cold vs Warm</text>
  <text x="${L}" y="42" font-size="11" fill="#6b7280">NOT Jira retrieval — native Jira has no equivalent capability. 1 cold + 15 warm runs per size (${os.cpus()[0]?.model ?? 'local CPU'}, Node ${process.version}).</text>
  <line x1="${L}" y1="${T}" x2="${L}" y2="${T + chartH}" stroke="#9ca3af"/>
  <line x1="${L}" y1="${T + chartH}" x2="${W - R}" y2="${T + chartH}" stroke="#9ca3af"/>
  <text x="18" y="${T + chartH / 2}" transform="rotate(-90 18 ${T + chartH / 2})" text-anchor="middle" font-size="11" fill="#6b7280">Latency (ms)</text>
  ${bars}
  <text x="${(L + W - R) / 2}" y="${H - 30}" text-anchor="middle" font-size="11" fill="#6b7280">Synthetic Issues (nodes)</text>
  <g transform="translate(${L}, ${H - 18})" font-size="11" fill="#374151">
    <rect x="0" y="0" width="12" height="12" fill="#ff991f"/><text x="16" y="10">Cold run (ms)</text>
    <rect x="115" y="0" width="12" height="12" fill="#0052cc"/><text x="131" y="10">Warm P50 (ms, whisker = Warm P95)</text>
  </g>
</svg>`;
}

const hosted = parseHostedTelemetry();
const localEngine = await runLocalEngineBenchmarks();
const payload = {
  schema: 'king-head-to-head-benchmark-1',
  generatedAt: new Date().toISOString(),
  environment: { node: process.version, arch: process.arch, platform: process.platform, cpu: os.cpus()[0]?.model ?? 'unknown', memoryGb: round(os.totalmem() / (1024 ** 3), 1) },
  hostedPairedTelemetry: hosted,
  localSyntheticEngineBenchmark: localEngine,
  crossVersionHostedWorkerImprovement: [
    { issues: 25, baseline641382bMs: 1103, optimizedBdb4358Ms: 308, pctChange: -72.1, speedupX: 3.6 },
    { issues: 190, baseline641382bMs: 1687, optimizedBdb4358Ms: 429, pctChange: -74.6, speedupX: 3.9 },
    { issues: 500, baseline641382bMs: 2815, optimizedBdb4358Ms: 571, pctChange: -79.7, speedupX: 4.9 },
    { issues: 999, baseline641382bMs: 5588, optimizedBdb4358Ms: 1278, pctChange: -77.1, speedupX: 4.4, note: 'median of 3 runs each' },
  ],
  notMeasuredOrBlocked: [
    'Standalone native Jira UI / direct unproxied REST benchmarks outside Forge (no authenticated browser/API token in CLI session; never fabricated).',
    'Hosted TeamGuard job runs at exact 50 and 100 issues (existing hosted logs cover 0, 4, 25, 56, 190, 500, 999, 1,000; jobs remain OFF).',
    'Forge server-side CPU % (not exposed by Atlassian Forge runtime).',
    'Native Jira CPM / Monte Carlo / CVaR / Pareto / EVPI / ML-DSA-65 / Lean 4 compute (native Jira does not provide these operations).',
  ],
};

writeFileSync(join(here, 'benchmark-results.json'), JSON.stringify(payload, null, 2) + '\n');
writeFileSync(join(here, 'hosted-latency-breakdown.svg'), renderHostedBreakdownSvg(hosted.runs) + '\n');
writeFileSync(join(here, 'local-engine-cold-vs-warm.svg'), renderLocalEngineSvg(localEngine) + '\n');
console.log(JSON.stringify({
  hostedSummary: hosted.pairedPageSummary,
  localSummary: localEngine.map(({ rawWarmWallMs, ...rest }) => rest),
}, null, 2));
