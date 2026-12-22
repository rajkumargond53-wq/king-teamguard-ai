/**
 * Measures the solver on synthetic workloads. One workload per process, so that peak memory belongs to it.
 *   node dist/king-z3-benchmark.mjs <workload> [runs]
 * Workloads: mandatory, rules-8, rules-24, rules-64, plans-50, graph-50, graph-300, timelines-50.
 * Everything measured is made up. It says how long Z3 takes on this machine for inputs of this size.
 */
import { enforceRules, type Condition } from '../../src/quant/symbolic.js';
import { buildQueries } from '../../src/solver/smt';
import { checkEvidence } from '../../src/solver/check';
import type { SolverInput } from '../../src/solver/spec';
import { analyze } from './analyze';

const [name = 'mandatory', runsText = '5'] = process.argv.slice(2); const runs = Number(runsText);
let seed = 12345; const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const FACTS = ['chanceOnPlanDate', 'changeCount', 'overtimeDays', 'cost', 'receiptVerified', 'mandatoryScopeKept'] as const;
const leaf = (): Condition => {
  const fact = FACTS[Math.floor(next() * FACTS.length)];
  if (fact === 'receiptVerified' || fact === 'mandatoryScopeKept') return { op: 'eq', fact, value: next() < 0.5 } as Condition;
  const value = fact === 'chanceOnPlanDate' ? Math.floor(next() * 9) / 8 : fact === 'changeCount' ? Math.floor(next() * 6) : Math.floor(next() * 20) / 2;
  return { op: (['gte', 'lte', 'gt', 'lt'] as const)[Math.floor(next() * 4)], fact, value } as Condition;
};
const condition = (depth: number): Condition => depth && next() < 0.45 ? { op: next() < 0.5 ? 'all' : 'any', of: [condition(depth - 1), condition(depth - 1)] } : leaf();
const names = (c: Condition, into = new Set<string>()): Set<string> => { if (c.op === 'not') names(c.of, into); else if (c.op === 'all' || c.op === 'any') c.of.forEach((item) => names(item, into)); else into.add(c.fact); return into; };
const policyOf = (count: number) => ({ schemaVersion: 'king-policy.1.0.0', id: 'org.bench', version: '1.0.0', provenance: { source: 'organization', description: 'Synthetic benchmark policy.' },
  rules: Array.from({ length: count }, (_, n) => { const require = condition(2); const when = next() < 0.3 ? condition(1) : undefined; return { id: `b${n}`, title: `Rule ${n}`, stage: 'eligibility', priority: 10, require, evidence: [...names(require, when ? names(when) : new Set<string>())].sort(), failure: 'Not met.', ...(when ? { when } : {}) }; }) });
const base = (rules: number): SolverInput => { const force = enforceRules(null, rules ? [policyOf(rules)] : []); return { policies: force.policies, policyProblems: force.problems.length, plans: [], schedule: null, lifecycle: [] }; };
const graph = (count: number): SolverInput => {
  const issues = Array.from({ length: count }, (_, n) => `TG-${n + 1}`); const edges: Array<[string, string]> = [];
  for (let j = 1; j < count; j++) for (let k = 0; k < 3; k++) { const i = Math.floor(next() * j); if (!edges.some(([a, b]) => a === issues[i] && b === issues[j])) edges.push([issues[i], issues[j]]); }
  const durations = Object.fromEntries(issues.map((key) => { const a = Math.floor(next() * 8) / 4; const m = a + Math.floor(next() * 8) / 4; return [key, { optimistic: a, mostLikely: m, pessimistic: m + Math.floor(next() * 8) / 4 }]; }));
  return { ...base(0), policies: [], schedule: { issues, edges, durations, remainingDays: 60 } };
};
const workloads: Record<string, () => SolverInput> = {
  mandatory: () => base(0), 'rules-8': () => base(8), 'rules-24': () => base(24), 'rules-64': () => base(56),
  'plans-50': () => { const input = base(6); input.plans = Array.from({ length: 50 }, (_, n) => ({ id: `plan-${n}`, eligibility: 'WITHHELD' as const, facts: { chanceOnPlanDate: Math.floor(next() * 17) / 16, changeCount: Math.floor(next() * 8), overtimeDays: Math.floor(next() * 12) / 4, cost: Math.floor(next() * 400), scopeAuthorized: true, evidenceComplete: true, withinEngineLimits: true, unconfirmedOverlaps: 0, deadlineMoveDays: 0, evidenceIsLive: false, proposerApproved: false, approvalsRecorded: 0, mandatoryScopeKept: next() < 0.5, receiptVerified: next() < 0.5 } })); return input; },
  'graph-50': () => graph(50), 'graph-300': () => graph(300),
  'timelines-50': () => ({ ...base(0), lifecycle: Array.from({ length: 50 }, (_, n) => ({ decisionId: `d${n}`, finalStatus: 'PENDING_APPROVAL', expiresAt: 100_000, requiredApprovals: 2, asOf: 10, events: Array.from({ length: 6 }, (__, k) => ({ sequence: k + 1, eventType: k === 0 ? 'PROPOSED' : 'APPROVAL_RECORDED', at: 1000 * (k + 1) })) })) }),
};
const make = workloads[name]; if (!make) { console.error(`Unknown workload. Choose one of: ${Object.keys(workloads).join(', ')}`); process.exit(2); }
const input = make(); const encodeStart = performance.now(); const plan = buildQueries(input); const encodeMs = performance.now() - encodeStart;
const latencies: number[] = []; const cpus: number[] = []; let last: Awaited<ReturnType<typeof analyze>> | null = null; const startedAt = performance.now();
for (let run = 0; run < runs; run++) {
  const cpu = process.cpuUsage(); const t = performance.now();
  last = await analyze(input, { workerUrl: new URL('./king-z3-worker.mjs', import.meta.url), timeoutMs: 20_000 });
  latencies.push(performance.now() - t); const used = process.cpuUsage(cpu); cpus.push((used.user + used.system) / 1000);
}
const checkStart = performance.now(); const report = checkEvidence(last!.evidence, input); const checkMs = performance.now() - checkStart;
const sorted = [...latencies].sort((a, b) => a - b); const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
const statuses = Object.fromEntries(['S', 'U', '?', 'T', 'X', 'E'].map((code) => [code, [...last!.evidence.statuses].filter((c) => c === code).length]));
console.log(JSON.stringify({ workload: name, questions: plan.queries.length, runs, encodeMs: Math.round(encodeMs * 10) / 10, firstRunMs: Math.round(latencies[0]), medianMs: Math.round(pick(0.5)), p95Ms: Math.round(pick(0.95)), maxMs: Math.round(sorted[sorted.length - 1]), cpuMsPerRun: Math.round(cpus.reduce((a, b) => a + b, 0) / cpus.length), checkMs: Math.round(checkMs * 10) / 10, checkOk: report.ok, statuses, wallMs: Math.round(performance.now() - startedAt), node: process.version }));
process.exit(0);
