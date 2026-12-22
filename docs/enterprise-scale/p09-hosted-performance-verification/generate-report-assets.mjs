import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const readJsonLog = (filePath) => {
  const events = [];
  let infos = 0, warns = 0, errors = 0;
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    if (line.startsWith('INFO')) infos++;
    else if (line.startsWith('WARN')) warns++;
    else if (line.startsWith('ERROR')) errors++;
    const m = line.match(/^[A-Z]+\s+(\S+)\s+(\S+)\s+(\{.*\})$/);
    if (!m) continue;
    try { events.push({ ts: m[1], inv: m[2], ...JSON.parse(m[3]) }); } catch {}
  }
  return { events, infos, warns, errors };
};
const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  if (!s.length) return 0;
  const idx = (p / 100) * (s.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return Number((s[lo] + (s[hi] - s[lo]) * (idx - lo)).toFixed(1));
};
const stats = (arr) => {
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  return { n: arr.length, min: Number(Math.min(...arr).toFixed(1)), p50: pct(arr, 50), p95: pct(arr, 95), max: Number(Math.max(...arr).toFixed(1)), mean: Number(mean.toFixed(1)) };
};
const analyze = (filePath, label) => {
  const { events, infos, warns, errors } = readJsonLog(filePath);
  const byInv = new Map();
  for (const e of events) {
    if (!byInv.has(e.inv)) byInv.set(e.inv, []);
    byInv.get(e.inv).push(e);
  }
  const jira = [], adv = [], over = [], fullJira = [], fullAdv = [];
  const tKeys = ['nextReadMs', 'authMs', 'readMs', 'parallelIoMs', 'acceptMs', 'acceptReadMs', 'acceptWriteMs', 'serializeHashMs', 'queueMs', 'totalMs'];
  const timing = Object.fromEntries(tKeys.map((k) => [k, []]));
  const range = [], boundary = [], worker = [], rssWorker = [], rssResolver = [];
  for (const [, list] of byInv) {
    const pr = list.find((e) => e.event === 'job_page_read');
    const ad = list.find((e) => e.event === 'analysis_job_call' && e.call === 'advance');
    const tm = list.find((e) => e.event === 'analysis_job_advance_timing');
    if (pr && ad) {
      jira.push(pr.ms); adv.push(ad.ms); over.push(ad.ms - pr.ms);
      if (pr.returned === 100) { fullJira.push(pr.ms); fullAdv.push(ad.ms); }
      if (typeof pr.rssMb === 'number') rssResolver.push(pr.rssMb);
    }
    if (pr && tm) {
      for (const k of tKeys) if (typeof tm[k] === 'number') timing[k].push(tm[k]);
    }
    for (const e of list) {
      if (e.event === 'job_range_check') range.push(e.ms);
      if (e.event === 'job_boundary_check') boundary.push(e.ms);
      if (e.event === 'analysis_job_step') { worker.push(e.ms); if (typeof e.rssMb === 'number') rssWorker.push(e.rssMb); }
    }
  }
  return {
    label, infos, warns, errors, pairedCount: jira.length, fullPageCount: fullJira.length,
    jiraRead: stats(jira), advance: stats(adv), addedOverhead: stats(over),
    throughputIssuesPerSec: {
      jiraFullPages: Number(((fullJira.length * 100) / (fullJira.reduce((a, b) => a + b, 0) / 1000)).toFixed(1)),
      teamguardFullPages: Number(((fullAdv.length * 100) / (fullAdv.reduce((a, b) => a + b, 0) / 1000)).toFixed(1)),
    },
    rangeChecks: stats(range), boundaryChecks: stats(boundary),
    rssWorker: stats(rssWorker), rssResolver: stats(rssResolver),
    timing: timing.totalMs.length ? Object.fromEntries(tKeys.map((k) => [k, stats(timing[k])])) : null,
  };
};

const bdb = analyze(path.resolve(here, '../hosted-precision-bdb4358/dev-logs-window-0436-0448Z.txt'), 'bdb4358 (pre-P08)');
const p09 = analyze(path.resolve(here, 'dev-logs-p09.txt'), '4893c1d (P08 hosted)');
fs.writeFileSync(path.join(here, 'telemetry-comparison.json'), JSON.stringify({ bdb, p09 }, null, 2) + '\n');

// SVG 1: Before vs After Hosted Latency (ms)
const svg1 = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="360" viewBox="0 0 760 360" font-family="system-ui,-apple-system,sans-serif">
  <rect width="760" height="360" fill="#ffffff"/>
  <text x="24" y="30" font-size="16" font-weight="700" fill="#172b4d">Hosted Forge Per-Page Latency: Pre-P08 (bdb4358) vs P08 (4893c1d)</text>
  <text x="24" y="50" font-size="11.5" fill="#5e6c84">Real Atlassian Cloud telemetry (one-atlas-iytd.atlassian.net) · n=72 vs n=71 paired invocations · 0 WARN / 0 ERROR</text>
  <!-- Legend -->
  <rect x="24" y="66" width="12" height="12" fill="#4c9aff" rx="2"/><text x="41" y="76" font-size="11" fill="#172b4d">Pre-P08 (bdb4358)</text>
  <rect x="170" y="66" width="12" height="12" fill="#00875a" rx="2"/><text x="187" y="76" font-size="11" fill="#172b4d">P08 Optimized (4893c1d)</text>
  <!-- Grid (max 850 ms, plot x=190..710 => 520px) -->
  ${[0, 200, 400, 600, 800].map((v) => {
    const x = 190 + (v / 850) * 520;
    return `<line x1="${x.toFixed(1)}" y1="95" x2="${x.toFixed(1)}" y2="305" stroke="#ebecf0" stroke-width="1"/><text x="${x.toFixed(1)}" y="324" text-anchor="middle" font-size="10.5" fill="#5e6c84">${v} ms</text>`;
  }).join('\n  ')}
  ${[
    { label: 'Jira REST Read (P50)', a: bdb.jiraRead.p50, b: p09.jiraRead.p50 },
    { label: 'Added Overhead (P50)', a: bdb.addedOverhead.p50, b: p09.addedOverhead.p50 },
    { label: 'Added Overhead (Mean)', a: bdb.addedOverhead.mean, b: p09.addedOverhead.mean },
    { label: 'Added Overhead (P95)', a: bdb.addedOverhead.p95, b: p09.addedOverhead.p95 },
    { label: 'Total advance (P50)', a: bdb.advance.p50, b: p09.advance.p50 },
    { label: 'Total advance (Mean)', a: bdb.advance.mean, b: p09.advance.mean },
    { label: 'Total advance (P95)', a: bdb.advance.p95, b: p09.advance.p95 },
  ].map((row, i) => {
    const y = 102 + i * 29;
    const wa = (row.a / 850) * 520;
    const wb = (row.b / 850) * 520;
    const delta = (((row.b - row.a) / row.a) * 100).toFixed(1);
    const sign = Number(delta) > 0 ? '+' : '';
    return `<text x="180" y="${y + 13}" text-anchor="end" font-size="11" fill="#172b4d">${row.label}</text>
  <rect x="190" y="${y}" width="${wa.toFixed(1)}" height="10" fill="#4c9aff" rx="2"/>
  <rect x="190" y="${y + 11}" width="${wb.toFixed(1)}" height="10" fill="#00875a" rx="2"/>
  <text x="${(190 + Math.max(wa, wb) + 6).toFixed(1)}" y="${y + 15}" font-size="10" fill="#42526e">${row.a} → ${row.b} ms (${sign}${delta}%)</text>`;
  }).join('\n  ')}
</svg>
`;
fs.writeFileSync(path.join(here, 'p09-before-after-latency.svg'), svg1);

// SVG 2: P08-D Hosted Mean Breakdown
const t = p09.timing;
const svg2 = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="260" viewBox="0 0 760 260" font-family="system-ui,-apple-system,sans-serif">
  <rect width="760" height="260" fill="#ffffff"/>
  <text x="24" y="30" font-size="16" font-weight="700" fill="#172b4d">P08-D Hosted Advance Decomposition (Mean across n=71 invocations)</text>
  <text x="24" y="50" font-size="11.5" fill="#5e6c84">Measured privacy-safe telemetry from Forge logs · authMs (152.0 ms) is 99.2% hidden behind Jira readMs (269.5 ms)</text>
  ${(() => {
    const segs = [
      { label: 'KVS GET #1', val: t.nextReadMs.mean, color: '#6554c0' },
      { label: 'Parallel I/O (Jira + Auth)', val: t.parallelIoMs.mean, color: '#0052cc' },
      { label: 'KVS GET #2 (P08-B)', val: t.acceptReadMs.mean, color: '#ff991f' },
      { label: 'Atomic transact', val: t.acceptWriteMs.mean, color: '#00875a' },
      { label: 'Queue (final)', val: t.queueMs.mean, color: '#5e6c84' },
    ];
    const total = segs.reduce((s, x) => s + x.val, 0);
    let x = 24;
    const width = 712;
    const bars = segs.map((s) => {
      const w = (s.val / total) * width;
      const out = `<rect x="${x.toFixed(1)}" y="86" width="${w.toFixed(1)}" height="44" fill="${s.color}" rx="2"/>`;
      x += w;
      return out;
    }).join('\n  ');
    const legend = segs.map((s, i) => {
      const lx = 24 + (i % 3) * 240;
      const ly = 160 + Math.floor(i / 3) * 26;
      return `<rect x="${lx}" y="${ly}" width="12" height="12" fill="${s.color}" rx="2"/><text x="${lx + 18}" y="${ly + 10}" font-size="11" fill="#172b4d">${s.label}: ${s.val.toFixed(1)} ms (${((s.val/total)*100).toFixed(1)}%)</text>`;
    }).join('\n  ');
    return `${bars}
  ${legend}
  <rect x="24" y="218" width="712" height="24" fill="#f4f5f7" rx="4"/>
  <text x="34" y="234" font-size="11" fill="#172b4d">Serialization + SHA-256 (serializeHashMs): mean ${t.serializeHashMs.mean} ms · P50 ${t.serializeHashMs.p50} ms · max ${t.serializeHashMs.max} ms (0.09% of total advance ${t.totalMs.mean} ms)</text>`;
  })()}
</svg>
`;
fs.writeFileSync(path.join(here, 'p09-telemetry-breakdown.svg'), svg2);
console.log('Generated telemetry-comparison.json, p09-before-after-latency.svg, p09-telemetry-breakdown.svg');
