// Local benchmark of decision intelligence on synthetic graphs. Usage: node scripts/benchmark-intelligence.mjs [sizes]
// Reports latency (median, worst), CPU time and the process's peak resident memory. Local timings only: Forge has less memory and a slower processor.
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { runIntelligence } from '../../../src/quant/runtime/intelligence.js';
import { mulberry32 } from '../../../src/quant/runtime/engine.js';

const sizes = (process.argv[2] ?? '10,30,100,300').split(',').map(Number);
const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
const make = (size, pool) => {
  const random = mulberry32(size); const keys = Array.from({ length: size }, (_, i) => `BEN-${i + 1}`); const dependencies = [];
  for (let i = 1; i < size; i++) for (const step of [1, 5]) if (i % 8 && i - step >= 0 && random() < 0.6) dependencies.push({ predecessor: keys[i - step], successor: keys[i], relation: 'blocks', source: 'jira-issue-link', assumptionId: null });
  const durationsByIssue = Object.fromEntries(keys.map((key) => { const a = 1 + random() * 3; return [key, { kind: 'triangular', optimisticDays: a, mostLikelyDays: a * 1.5, pessimisticDays: a * 3, source: 'jira-original-estimate', assumptionId: 'bench' }]; }));
  const optional = keys.slice(-3);
  const candidates = [...keys.slice(0, 3).map((issueKey) => ({ kind: 'reduce-duration', issueKey, days: 1, rationale: 'bench' })), { kind: 'adjust-deadline', businessDays: 3, rationale: 'bench' }, ...(dependencies.length ? [{ kind: 'unblock-dependency', predecessor: dependencies[0].predecessor, successor: dependencies[0].successor, rationale: 'bench' }] : []), { kind: 'defer-scope', issueKeys: [optional[2]], rationale: 'bench' }].slice(0, pool);
  return { graph: { capturedAt: '2026-03-02T09:00:00.000Z', issueKeys: keys, doneKeys: [], dependencies, durationsByIssue, deadline: new Date(Date.UTC(2026, 2, 2) + size * 0.6 * 86_400_000).toISOString() },
    seed: 314159, scope: Object.fromEntries(keys.map((key) => [key, optional.includes(key) ? 'optional' : 'mandatory'])), candidates, maxSetSize: 3, objective: 'least-change',
    constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0.8, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false }, resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [] },
    evidenceSources: Object.fromEntries(keys.map((key) => [key, 'jira-original-estimate'])), criticalKeys: keys.slice(0, 5), retrievalState: 'complete', live: true, utility: null };
};
console.log(`node ${process.version} · ${cpus()[0].model} · ${(await import('node:os')).totalmem() / 2 ** 30 | 0} GB`);
for (const size of sizes) {
  const times = []; let digest = ''; let plans = 0; let decision = ''; const cpuStart = process.cpuUsage();
  const trials = size > 100 ? 3 : 5;
  for (let trial = 0; trial < trials; trial++) { const input = make(size, 6); const t = performance.now(); const out = await runIntelligence(input); times.push(performance.now() - t); digest = createHash('sha256').update(out.resultDigest).digest('hex').slice(0, 12); plans = out.certificate.plansEvaluated; decision = out.decision.kind; }
  const cpu = process.cpuUsage(cpuStart); const rss = process.resourceUsage().maxRSS / 1024;
  console.log(`${String(size).padStart(4)} issues · ${plans} plans · ${decision} · median ${median(times).toFixed(0)} ms, worst ${Math.max(...times).toFixed(0)} ms · cpu ${((cpu.user + cpu.system) / 1000 / trials).toFixed(0)} ms/run · peak RSS so far ${rss.toFixed(0)} MB · digest ${digest}`);
}
