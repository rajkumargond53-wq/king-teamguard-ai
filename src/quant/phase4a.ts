/** Phase 4A decision intelligence. Pure deterministic math; proposals never execute Jira writes. */
import { createHash } from 'node:crypto';
import type { DecisionGraphInputV1, DurationDistribution } from './contracts';
import { businessDaysRemaining, canonicalJson, meetsDeadline, nearestRankPercentile } from './engine.js';

export const PHASE4A_VERSION = 'king-phase4a.1.1.0';
/** Used only when a request holds a combined change. Single-change results and digests keep 1.1.0. */
export const PHASE4A_COMBINED_VERSION = 'king-phase4a.1.2.0';
export const MAX_COMBINED_PARTS = 6;
const RUNS = 1000 as const;
const MAX_CANDIDATES = 12;
const MAX_INFORMATION_ACTIONS = MAX_CANDIDATES + 1; // Include the baseline.
const MAX_INFO_ISSUES = 8;
const MAX_NODES = 1000;
const DAY_LIMIT = 3650;
const lex = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export type SingleIntervention =
  | { kind: 'defer-scope'; issueKeys: string[]; rationale: string }
  | { kind: 'reduce-duration'; issueKey: string; days: number; rationale: string }
  | { kind: 'unblock-dependency'; predecessor: string; successor: string; rationale: string }
  | { kind: 'adjust-deadline'; businessDays: number; rationale: string }
  | { kind: 'resource-reallocation'; issueKey: string; days: number; availableCapacityDays: number; capacityEvidence: string; rationale: string };
/** Two or more changes applied to one schedule and simulated together. */
export type CombinedIntervention = { kind: 'combined'; interventions: SingleIntervention[]; rationale: string };
export type Intervention = SingleIntervention | CombinedIntervention;
export const interventionParts = (change: Intervention | null): SingleIntervention[] => !change ? [] : change.kind === 'combined' ? change.interventions : [change];

export interface Phase4ARequest {
  schemaVersion: '1.0.0'; seed: number; retrievalState: 'complete' | 'partial';
  scopeClassifications: Record<string, 'mandatory' | 'optional' | 'unclassified'>;
  interventions: Intervention[]; maxOvertimeDays: number; deadlinePriority: number; scopePriority: number;
  utility?: { deadlineSuccess: number; completionDayPenalty: number; retainedIssue: number; costUnit?: number };
  costEvidence?: { currency: string; amount: number; rationale: string; source: 'explicit-user-input' };
  policy?: PolicyV1;
}

export interface PolicyV1 {
  schemaVersion: '1.0.0'; minDeadlineProbability: number | null; protectMandatoryScope: boolean;
  maxOvertimeDays: number | null; maxCostExposure: number | null; requiredApproval: 'none' | 'human' | 'dual';
  requireCompleteEvidence: boolean; requireVerifiedReceipt: boolean;
}
export type PolicyOutcome = 'ALLOW_PROPOSAL' | 'REQUIRE_APPROVAL' | 'REQUIRE_DUAL_APPROVAL' | 'DENY' | 'INSUFFICIENT_EVIDENCE';

type Prepared = { keys: string[]; order: string[]; incoming: Map<string, string[]>; outgoing: Map<string, string[]>; durations: Record<string, DurationDistribution>; edges: Array<{ predecessor: string; successor: string }>; deadlineDays: number | null };
const hashSeed = (seed: number, key: string, run: number) => { let hash = (seed ^ run) >>> 0; for (const c of key) { hash ^= c.charCodeAt(0); hash = Math.imul(hash, 0x01000193); } return hash >>> 0; };
function randomFirst(seed: number): number { let value = ((seed >>> 0) + 0x6D2B79F5) >>> 0; value = Math.imul(value ^ (value >>> 15), value | 1); value ^= value + Math.imul(value ^ (value >>> 7), value | 61); return ((value ^ (value >>> 14)) >>> 0) / 4294967296; }
/** The same issue-keyed stream, for models that draw from something other than a triangle. */
export const issueUniform = (seed: number, key: string, run: number): number => randomFirst(hashSeed(seed >>> 0, key, run));
/** Every run's uniform draw for one issue. The same bits as calling issueUniform for each run, with the key read once. */
function uniformsFor(seed: number, key: string): Float64Array {
  const codes = Array.from(key, (c) => c.charCodeAt(0)); const out = new Float64Array(RUNS); const base = seed >>> 0;
  for (let run = 0; run < RUNS; run++) {
    let hash = (base ^ run) >>> 0;
    for (let index = 0; index < codes.length; index++) hash = Math.imul(hash ^ codes[index], 0x01000193);
    out[run] = randomFirst(hash >>> 0);
  }
  return out;
}
function triangular(u: number, d: DurationDistribution): number { const { optimisticDays: a, mostLikelyDays: m, pessimisticDays: b } = d; if (a === b) return a; const split = (m - a) / (b - a); return u < split ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m)); }
const usableDuration = (d: DurationDistribution | undefined): d is DurationDistribution => !!d && d.kind === 'triangular' && finite(d.optimisticDays) && finite(d.mostLikelyDays) && finite(d.pessimisticDays) && d.optimisticDays >= 0 && d.optimisticDays <= d.mostLikelyDays && d.mostLikelyDays <= d.pessimisticDays && d.pessimisticDays <= DAY_LIMIT;
function prepare(input: DecisionGraphInputV1): Prepared | null {
  if (!input || !Array.isArray(input.issues) || input.issues.length === 0 || input.issues.length > MAX_NODES || !Array.isArray(input.dependencies) || !input.durationsByIssue) return null;
  const keys = [...new Set(input.issues.map(x => x.issueKey))].sort(lex); if (keys.length !== input.issues.length) return null;
  const keySet = new Set(keys); const edgesMap = new Map<string, { predecessor: string; successor: string }>();
  for (const e of input.dependencies) if (e.relation === 'blocks') { if (!keySet.has(e.predecessor) || !keySet.has(e.successor) || e.predecessor === e.successor) return null; edgesMap.set(`${e.predecessor}\0${e.successor}`, { predecessor: e.predecessor, successor: e.successor }); }
  const edges = [...edgesMap.values()].sort((a,b) => lex(a.predecessor,b.predecessor) || lex(a.successor,b.successor));
  const incoming = new Map(keys.map(k => [k, [] as string[]])); const outgoing = new Map(keys.map(k => [k, [] as string[]]));
  for (const e of edges) { incoming.get(e.successor)!.push(e.predecessor); outgoing.get(e.predecessor)!.push(e.successor); }
  for (const x of incoming.values()) x.sort(lex); for (const x of outgoing.values()) x.sort(lex);
  const deg = new Map(keys.map(k => [k, incoming.get(k)!.length])); const ready = keys.filter(k => deg.get(k) === 0); const order: string[] = [];
  while (ready.length) { const key = ready.shift()!; order.push(key); for (const next of outgoing.get(key)!) { deg.set(next, deg.get(next)! - 1); if (deg.get(next) === 0) { ready.push(next); ready.sort(lex); } } }
  if (order.length !== keys.length) return null;
  const durations: Record<string, DurationDistribution> = {};
  for (const key of keys) { const d = input.durationsByIssue[key]; if (!usableDuration(d)) return null; durations[key] = d; }
  return { keys, order, incoming, outgoing, durations, edges, deadlineDays: businessDaysRemaining(input.capturedAt, input.deadline) };
}

export interface Draws { completionDays: Float64Array; issueDurations: Record<string, Float64Array> }
/** Same issue-keyed Mulberry32 triangular draws as Phase 3B; arrays align across counterfactual plans. */
export function samplePhase4ADraws(input: DecisionGraphInputV1, seed: number, cache: SampleCache = newSampleCache()): { state: 'computed'; draws: Draws } | { state: 'unavailable'; reason: string } {
  const graph = prepare(input); if (!graph) return { state: 'unavailable', reason: 'Graph is cyclic, incomplete, invalid, or outside supported bounds.' };
  // Columns are shared with the cache, so a caller reads them and never writes to them.
  return { state: 'computed', draws: { completionDays: simulate(graph, seed, cache), issueDurations: Object.fromEntries(graph.keys.map((key) => [key, sampledDuration(cache, seed, key, graph.durations[key])])) } };
}

/**
 * Reasons why changes cannot be simulated together. A conflict is refused and
 * named. It is never repaired, because a repair would test a different plan.
 */
function combinationConflicts(graph: Prepared, parts: SingleIntervention[]): string[] {
  const problems: string[] = []; const seen = new Set<string>(); const shortened = new Set<string>();
  const deferred = new Set<string>();
  for (const part of parts) if (part.kind === 'defer-scope') {
    const queue = [...part.issueKeys];
    for (const key of part.issueKeys) if (deferred.has(key)) problems.push(`${key} is deferred twice.`);
    while (queue.length) { const key = queue.shift()!; if (!deferred.has(key)) { deferred.add(key); queue.push(...(graph.outgoing.get(key) ?? [])); } }
  }
  let deadlineMoves = 0;
  for (const part of parts) {
    const { rationale: _rationale, ...change } = part; const id = canonicalJson(change);
    if (seen.has(id)) { problems.push('The same change is listed twice.'); continue; }
    seen.add(id);
    if (part.kind === 'resource-reallocation') problems.push('Moving capacity cannot be combined, because shared capacity is not modeled.');
    if (part.kind === 'adjust-deadline' && ++deadlineMoves > 1) problems.push('A plan can move the deadline only once.');
    if (part.kind === 'reduce-duration') {
      if (shortened.has(part.issueKey)) problems.push(`${part.issueKey} is shortened twice. Enter one total reduction.`);
      shortened.add(part.issueKey);
      if (deferred.has(part.issueKey)) problems.push(`${part.issueKey} cannot be both shortened and deferred.`);
      else if (part.days > graph.durations[part.issueKey].mostLikelyDays) problems.push(`${part.issueKey} is shorter than the ${part.days} day reduction.`);
    }
    if (part.kind === 'unblock-dependency') for (const key of [part.predecessor, part.successor]) if (deferred.has(key)) problems.push(`${key} is deferred, so its link cannot also be changed.`);
  }
  return problems;
}

type Applied = { graph: Prepared; affected: string[]; violations: string[]; scopeRetained: number; overtimeDays: number; costImpact: number | null };
function applyIntervention(graph: Prepared, intervention: Intervention, request: Phase4ARequest): Applied {
  if (intervention.kind !== 'combined') return applySingle(graph, intervention, request);
  const conflicts = combinationConflicts(graph, intervention.interventions);
  let state: Applied = { graph, affected: [], violations: conflicts, scopeRetained: graph.keys.length, overtimeDays: 0, costImpact: request.costEvidence?.amount ?? null };
  if (conflicts.length) return state;
  // Conflicts are excluded, so the order has no effect on the schedule.
  // Overlapping effects stay correct because each step changes one shared graph.
  const merged = intervention.interventions.flatMap((part) => part.kind === 'defer-scope' ? part.issueKeys : []);
  const steps: SingleIntervention[] = [...intervention.interventions.filter((part) => part.kind !== 'defer-scope'), ...(merged.length ? [{ kind: 'defer-scope' as const, issueKeys: merged, rationale: intervention.rationale }] : [])];
  for (const step of steps) {
    const next = applySingle(state.graph, step, request);
    state = { ...next, affected: [...new Set([...state.affected, ...next.affected])].sort(lex), violations: [...state.violations, ...next.violations] };
  }
  return { ...state, scopeRetained: state.graph.keys.length };
}

function applySingle(graph: Prepared, intervention: SingleIntervention, request: Phase4ARequest): { graph: Prepared; affected: string[]; violations: string[]; scopeRetained: number; overtimeDays: number; costImpact: number | null } {
  // Unchanged parts are shared with the original graph. Nothing below writes to a shared part: each change builds its own copy.
  const next: Prepared = { ...graph };
  const violations: string[]=[]; let affected: string[]=[]; let scopeRetained=graph.keys.length; let overtimeDays=0; let costImpact=request.costEvidence?.amount ?? null;
  if (intervention.kind==='defer-scope') {
    const closure=new Set(intervention.issueKeys); const queue=[...closure];
    while(queue.length) { for(const nextKey of next.outgoing.get(queue.shift()!) ?? []) if(!closure.has(nextKey)){closure.add(nextKey);queue.push(nextKey);} }
    affected=[...closure].sort(lex);
    for(const key of affected) if(request.scopeClassifications[key]!=='optional') violations.push(`${key} is mandatory or unclassified and cannot be deferred.`);
    if(!violations.length){scopeRetained=graph.keys.length-affected.length; next.keys=graph.keys.filter(k=>!closure.has(k)); if(!next.keys.length)violations.push('A proposal cannot defer the entire authorized scope.'); next.order=graph.order.filter(k=>!closure.has(k)); next.edges=graph.edges.filter(e=>!closure.has(e.predecessor)&&!closure.has(e.successor)); /* The closure holds every successor, so a kept issue never loses a predecessor. */ next.incoming=new Map(next.keys.map(k=>[k,graph.incoming.get(k)!])); next.outgoing=new Map(next.keys.map(k=>[k,graph.outgoing.get(k)!.filter(x=>!closure.has(x))])); next.durations=Object.fromEntries(next.keys.map(k=>[k,graph.durations[k]]));}
  } else if(intervention.kind==='reduce-duration'||intervention.kind==='resource-reallocation') {
    affected=[intervention.issueKey]; const d=next.durations[intervention.issueKey];
    if(!d) violations.push('Intervention issue is outside authorized evidence.');
    if(intervention.kind==='resource-reallocation'&&(!intervention.capacityEvidence.trim()||intervention.days>intervention.availableCapacityDays)) violations.push('Resource proposal requires explicit, sufficient capacity evidence.');
    if(d&&!violations.length){const reduction=intervention.days; const optimistic=Math.max(0,d.optimisticDays-reduction); const likely=Math.max(optimistic,d.mostLikelyDays-reduction); const pessimistic=Math.max(likely,d.pessimisticDays-reduction); next.durations={...next.durations,[intervention.issueKey]:{...d,optimisticDays:optimistic,mostLikelyDays:likely,pessimisticDays:pessimistic,assumptionId:`phase4a:${intervention.issueKey}`}}; if(intervention.kind==='resource-reallocation') overtimeDays=intervention.days;}
  } else if(intervention.kind==='unblock-dependency') {
    affected=[intervention.predecessor,intervention.successor].sort(lex); const found=next.edges.some(e=>e.predecessor===intervention.predecessor&&e.successor===intervention.successor);
    if(!found) violations.push('Dependency proposal does not match an authorized blocking edge.');
    else {next.edges=next.edges.filter(e=>!(e.predecessor===intervention.predecessor&&e.successor===intervention.successor)); next.incoming=new Map(graph.incoming).set(intervention.successor,graph.incoming.get(intervention.successor)!.filter(k=>k!==intervention.predecessor)); next.outgoing=new Map(graph.outgoing).set(intervention.predecessor,graph.outgoing.get(intervention.predecessor)!.filter(k=>k!==intervention.successor));}
  } else if(intervention.kind==='adjust-deadline') { affected=[]; if(!Number.isInteger(intervention.businessDays)||intervention.businessDays<1||intervention.businessDays>365) violations.push('Deadline adjustment must be 1–365 business days.'); }
  if(overtimeDays>request.maxOvertimeDays) violations.push('Proposal exceeds the configured overtime/capacity limit.');
  return {graph:next,affected,violations,scopeRetained,overtimeDays,costImpact};
}

/**
 * Sampled durations, kept while one input object is in use. Plans share most of
 * their tasks, so without this each plan would draw the same numbers again. The
 * values are the same bits as before: the key holds everything a draw depends on.
 * The cache hangs on the input, so it never reaches another request or tenant.
 *
 * Uniform draws depend only on the seed and the issue key, never on the estimate.
 * A stress scenario that changes estimates can therefore share them (`parent`).
 */
export interface SampleCache {
  samples: Map<string, Float64Array>; uniforms: Map<string, Float64Array>; parent: SampleCache | null;
  /** True once any sampled duration was below zero, which only rounding could cause. It turns a shortcut in `simulate` off. */
  negative: boolean;
}
export const newSampleCache = (parent: SampleCache | null = null): SampleCache => ({ samples: new Map(), uniforms: parent?.uniforms ?? new Map(), parent, negative: parent?.negative ?? false });
const sampleCache = new WeakMap<DecisionGraphInputV1, SampleCache>();
function uniformsOf(cache: SampleCache, seed: number, key: string): Float64Array {
  const id = `${seed >>> 0} ${key}`; let uniforms = cache.uniforms.get(id);
  if (!uniforms) { uniforms = uniformsFor(seed, key); cache.uniforms.set(id, uniforms); }
  return uniforms;
}
function sampledDuration(cache: SampleCache, seed: number, key: string, d: DurationDistribution): Float64Array {
  const id = `${seed >>> 0} ${key} ${d.optimisticDays} ${d.mostLikelyDays} ${d.pessimisticDays}`;
  let samples = cache.samples.get(id) ?? cache.parent?.samples.get(id);
  if (!samples) {
    const uniforms = uniformsOf(cache, seed, key); samples = new Float64Array(RUNS);
    for (let run = 0; run < RUNS; run++) { const value = triangular(uniforms[run], d); if (value < 0) cache.negative = true; samples[run] = value; }
    cache.samples.set(id, samples);
  }
  return samples;
}

/** finish = latest predecessor finish (or zero) + duration, for every run. One issue at a time, so the loops are short and predictable. */
function finishColumn(out: Float64Array, before: Float64Array[], duration: Float64Array): void {
  if (before.length === 0) { for (let run = 0; run < RUNS; run++) out[run] = 0 + duration[run]; return; }
  const first = before[0]; for (let run = 0; run < RUNS; run++) out[run] = first[run] > 0 ? first[run] : 0;
  for (let index = 1; index < before.length; index++) { const other = before[index]; for (let run = 0; run < RUNS; run++) if (other[run] > out[run]) out[run] = other[run]; }
  for (let run = 0; run < RUNS; run++) out[run] += duration[run];
}

/** The project finishes when its last issue does. With no negative duration, only issues that block nothing can be last. */
function projectFinish(graph: Prepared, columnOf: (key: string) => Float64Array, negative: boolean): Float64Array {
  const result = new Float64Array(RUNS);
  for (const key of graph.order) {
    if (!negative && graph.outgoing.get(key)!.length) continue;
    const column = columnOf(key); for (let run = 0; run < RUNS; run++) if (column[run] > result[run]) result[run] = column[run];
  }
  return result;
}

function finishColumns(graph: Prepared, seed: number, cache: SampleCache): Map<string, Float64Array> {
  const columns = new Map<string, Float64Array>();
  for (const key of graph.order) { const column = new Float64Array(RUNS); finishColumn(column, graph.incoming.get(key)!.map((item) => columns.get(item)!), sampledDuration(cache, seed, key, graph.durations[key])); columns.set(key, column); }
  return columns;
}

function simulate(graph: Prepared, seed: number, cache: SampleCache): Float64Array {
  const columns = finishColumns(graph, seed, cache);
  return projectFinish(graph, (key) => columns.get(key)!, cache.negative);
}

/**
 * Simulate many variations of one graph. A change can only move the issues it touches and the issues after them, so every
 * other finish column is reused from the base graph. The arithmetic for each issue is the same as in `simulate`: the same
 * maximum, then one addition. The result is therefore the same to the last bit, and no run is skipped.
 */
export function makeSimulator(base: Prepared, seed: number, cache: SampleCache): (graph: Prepared) => Float64Array {
  const baseColumns = finishColumns(base, seed, cache); const scratch = new Map<string, Float64Array>();
  return (graph) => {
    const moved = new Set<string>();
    for (const key of graph.order) {
      const before = graph.incoming.get(key)!;
      if (graph.durations[key] === base.durations[key] && before === base.incoming.get(key) && (moved.size === 0 || !before.some((item) => moved.has(item)))) continue;
      let column = scratch.get(key); if (!column) { column = new Float64Array(RUNS); scratch.set(key, column); }
      finishColumn(column, before.map((item) => moved.has(item) ? scratch.get(item)! : baseColumns.get(item)!), sampledDuration(cache, seed, key, graph.durations[key]));
      moved.add(key);
    }
    return projectFinish(graph, (key) => moved.has(key) ? scratch.get(key)! : baseColumns.get(key)!, cache.negative);
  };
}

/** The same graph with other estimates. It returns null exactly when `prepare` would refuse those estimates. */
export function withDurations(graph: Prepared, durationsByIssue: Record<string, DurationDistribution>): Prepared | null {
  const durations: Record<string, DurationDistribution> = {};
  for (const key of graph.keys) { const d = durationsByIssue[key]; if (!usableDuration(d)) return null; durations[key] = d; }
  return { ...graph, durations };
}

/** Sorted once, then read for any number of deadlines. The mean adds the values in sorted order, as it always has. */
export function sortedSamples(samples: Float64Array): { summary: (deadline: number | null) => Summary } {
  const sorted = Float64Array.from(samples).sort(); let sum = 0; for (let run = 0; run < sorted.length; run++) sum += sorted[run];
  const base = { meanDays: sum / sorted.length, p50Days: nearestRankPercentile(sorted, .5), p80Days: nearestRankPercentile(sorted, .8), p95Days: nearestRankPercentile(sorted, .95) };
  return { summary: (deadline) => {
    if (deadline === null) return { ...base, deadlineProbability: null };
    // Runs that meet the deadline come first, so the count is where the first late run stands.
    let low = 0; let high = sorted.length; while (low < high) { const mid = (low + high) >> 1; if (meetsDeadline(sorted[mid], deadline)) low = mid + 1; else high = mid; }
    return { ...base, deadlineProbability: low / sorted.length };
  } };
}
type Summary = { meanDays: number; p50Days: number; p80Days: number; p95Days: number; deadlineProbability: number | null };
const summarize = (samples: Float64Array, deadline: number | null): Summary => sortedSamples(samples).summary(deadline);
type FrontierPlan = {
  id: string;
  outcome: ReturnType<typeof summarize>;
  scopeRetention: number;
  overtimeDays: number;
  costImpact: number | null;
};

type CostComparison = 'unassessed' | 'mixed' | 'assessed';

function dominates(a: FrontierPlan, b: FrontierPlan, costComparison: CostComparison): boolean {
  const comparisons = [
    a.scopeRetention - b.scopeRetention,
    b.outcome.meanDays - a.outcome.meanDays,
    b.overtimeDays - a.overtimeDays,
  ];
  if (a.outcome.deadlineProbability !== null && b.outcome.deadlineProbability !== null) {
    comparisons.push(a.outcome.deadlineProbability - b.outcome.deadlineProbability);
  }
  if (costComparison !== 'unassessed') {
    // In a mixed set, an unknown cost cannot establish dominance in either direction.
    if (a.costImpact === null || b.costImpact === null) return false;
    comparisons.push(b.costImpact - a.costImpact);
  }
  return comparisons.every(value => value >= 0) && comparisons.some(value => value > 0);
}

/** Exported for the feasibility gate, which ranks a subset with the same rule. */
export function rankFrontier<T extends FrontierPlan>(plans: T[], weights: { deadline: number; scope: number; duration: number }) {
  const knownCount = plans.filter(plan => plan.costImpact !== null).length;
  const costComparison: CostComparison = knownCount === 0 ? 'unassessed' : knownCount === plans.length ? 'assessed' : 'mixed';
  const frontier = plans.filter(plan => !plans.some(other => plan !== other && dominates(other, plan, costComparison)));
  const minDuration = Math.min(...frontier.map(plan => plan.outcome.meanDays));
  const maxDuration = Math.max(...frontier.map(plan => plan.outcome.meanDays));
  const weightTotal = weights.deadline + weights.scope + weights.duration;
  const ranked = frontier.map(plan => {
    const durationScore = minDuration === maxDuration ? 1 : 1 - (plan.outcome.meanDays - minDuration) / (maxDuration - minDuration);
    const rankScore = (weights.deadline * (plan.outcome.deadlineProbability ?? 0)
      + weights.scope * plan.scopeRetention + weights.duration * durationScore) / weightTotal;
    return { ...plan, rankScore };
  }).sort((a, b) => b.rankScore - a.rankScore || lex(a.id, b.id));
  return { ranked, costComparison };
}
function validatePolicy(value: unknown): value is PolicyV1 { if(!value||typeof value!=='object')return false; const p=value as PolicyV1; return p.schemaVersion==='1.0.0'&&typeof p.protectMandatoryScope==='boolean'&&typeof p.requireCompleteEvidence==='boolean'&&typeof p.requireVerifiedReceipt==='boolean'&&['none','human','dual'].includes(p.requiredApproval)&& (p.minDeadlineProbability===null||finite(p.minDeadlineProbability)&&p.minDeadlineProbability>=0&&p.minDeadlineProbability<=1)&&(p.maxOvertimeDays===null||finite(p.maxOvertimeDays)&&p.maxOvertimeDays>=0)&&(p.maxCostExposure===null||finite(p.maxCostExposure)&&p.maxCostExposure>=0); }
export function evaluatePolicy(policy: unknown, facts: { retrievalState:'complete'|'partial'; deadlineProbability:number|null; mandatoryPreserved:boolean; overtimeDays:number; costImpact:number|null; verifiedReceipt?:boolean; constraintViolation:boolean }): { outcome:PolicyOutcome; reasons:string[] } {
  if(!validatePolicy(policy))return {outcome:'INSUFFICIENT_EVIDENCE',reasons:['Policy schema is malformed or unsupported.']}; const p=policy; const reasons:string[]=[];
  if(p.requireCompleteEvidence&&facts.retrievalState!=='complete')return {outcome:'INSUFFICIENT_EVIDENCE',reasons:['Complete authorized Jira retrieval is required.']};
  if(p.requireVerifiedReceipt&&facts.verifiedReceipt!==true)return {outcome:'INSUFFICIENT_EVIDENCE',reasons:['A verified mathematical receipt is required.']};
  if(p.minDeadlineProbability!==null&&facts.deadlineProbability===null)return {outcome:'INSUFFICIENT_EVIDENCE',reasons:['Deadline probability evidence is unavailable.']};
  if(p.maxCostExposure!==null&&facts.costImpact===null)return {outcome:'INSUFFICIENT_EVIDENCE',reasons:['Cost evidence is required by policy.']};
  if((p.protectMandatoryScope&&!facts.mandatoryPreserved)||facts.constraintViolation||(p.maxOvertimeDays!==null&&facts.overtimeDays>p.maxOvertimeDays)||(p.maxCostExposure!==null&&facts.costImpact!>p.maxCostExposure)||(p.minDeadlineProbability!==null&&facts.deadlineProbability!<p.minDeadlineProbability))return {outcome:'DENY',reasons:['A deny-precedence constitutional limit is violated.']};
  if(p.requiredApproval==='dual')return {outcome:'REQUIRE_DUAL_APPROVAL',reasons:['Dual approval is required by advisory policy.']}; if(p.requiredApproval==='human')return {outcome:'REQUIRE_APPROVAL',reasons:['Human approval is required by advisory policy.']}; return {outcome:'ALLOW_PROPOSAL',reasons:['Proposal satisfies configured advisory checks; this does not authorize execution.']};
}

export type PlanSimulation = { completionDays: Float64Array; deadline: number | null };

export async function optimizeDecisionPlans(input: DecisionGraphInputV1, request: Phase4ARequest, options: { budgetMs:number; clock?:()=>number; issueIds?:Record<string,string>; retrievalState:'complete'|'partial'; generateScope?: boolean; onPlanSimulation?: (id: string, simulation: PlanSimulation) => void }): Promise<any> {
  const started=(options.clock??(()=>performance.now()))(); const graph=prepare(input); const issues=input?.issues?.map(x=>x.issueKey).sort(lex)??[];
  if(!request||!graph||request.schemaVersion!=='1.0.0'||!Number.isSafeInteger(request.seed)||request.seed<0||request.seed>0xffffffff||!finite(request.maxOvertimeDays)||request.maxOvertimeDays<0||!finite(request.deadlinePriority)||!finite(request.scopePriority)||request.deadlinePriority<0||request.scopePriority<0||request.deadlinePriority>1||request.scopePriority>1||request.deadlinePriority+request.scopePriority>1||request.deadlinePriority+request.scopePriority===0||!Array.isArray(request.interventions)||request.interventions.some(x=>!x||typeof x.rationale!=='string'||x.rationale.trim().length===0||x.rationale.length>500))return {state:'unavailable',reason:'Invalid, cyclic, incomplete, or unsupported input.',evaluated:0,skipped:request?.interventions?.length??0};
  if(options.retrievalState!=='complete')return {state:'unavailable',reason:'Partial Jira retrieval cannot support a release decision.',evaluated:0,skipped:request.interventions.length};
  if(request.costEvidence&&(!finite(request.costEvidence.amount)||request.costEvidence.amount<0||request.costEvidence.amount>1_000_000_000||!/^[A-Z]{3}$/.test(request.costEvidence.currency)||typeof request.costEvidence.rationale!=='string'||!request.costEvidence.rationale.trim()||request.costEvidence.rationale.length>500||request.costEvidence.source!=='explicit-user-input'))return {state:'invalid-input',reason:'Cost impact requires a bounded amount, ISO currency code, rationale, and explicit user provenance.',evaluated:0,skipped:request.interventions.length};
  if(!request.scopeClassifications||typeof request.scopeClassifications!=='object'||Array.isArray(request.scopeClassifications)||issues.some(k=>!['mandatory','optional','unclassified'].includes(request.scopeClassifications[k]))||Object.keys(request.scopeClassifications).some(k=>!issues.includes(k))) return {state:'insufficient-evidence',reason:'Every authorized issue needs exactly one valid scope label, with no outside issue keys.',evaluated:0,skipped:request.interventions.length};
  const validSingle=(x:SingleIntervention)=>x.kind==='defer-scope'?Array.isArray(x.issueKeys)&&x.issueKeys.length>0&&x.issueKeys.every(k=>issues.includes(k)):x.kind==='reduce-duration'?issues.includes(x.issueKey)&&finite(x.days)&&x.days>0&&x.days<=DAY_LIMIT:x.kind==='unblock-dependency'?graph.edges.some(e=>e.predecessor===x.predecessor&&e.successor===x.successor):x.kind==='adjust-deadline'?graph.deadlineDays!==null&&Number.isInteger(x.businessDays)&&x.businessDays>=1&&x.businessDays<=365:x.kind==='resource-reallocation'?issues.includes(x.issueKey)&&finite(x.days)&&x.days>0&&finite(x.availableCapacityDays)&&x.availableCapacityDays>=0&&typeof x.capacityEvidence==='string':false;
  const validIntervention=(x:Intervention)=>x.kind!=='combined'?validSingle(x):Array.isArray(x.interventions)&&x.interventions.length>=2&&x.interventions.length<=MAX_COMBINED_PARTS&&x.interventions.every(part=>Boolean(part)&&typeof part==='object'&&validSingle(part));
  const sampled = sampleCacheFor(input);
  const version=request.interventions.some(x=>x.kind==='combined')?PHASE4A_COMBINED_VERSION:PHASE4A_VERSION;
  if(request.interventions.some(x=>!validIntervention(x)))return {state:'invalid-input',reason:'One or more intervention proposals are malformed, unsupported, or outside the current graph/deadline evidence.',evaluated:0,skipped:request.interventions.length};
  if(request.interventions.length>MAX_CANDIDATES)return {state:'invalid-input',reason:`At most ${MAX_CANDIDATES} explicit interventions are accepted per bounded evaluation.`,evaluated:0,skipped:request.interventions.length-MAX_CANDIDATES};
  const generatedScope=(options.generateScope===false?[]:issues).filter(key=>request.scopeClassifications[key]==='optional').slice(0,Math.min(4,MAX_CANDIDATES-request.interventions.length)).map(issueKey=>({id:`scope-${issueKey}`,intervention:{kind:'defer-scope' as const,issueKeys:[issueKey],rationale:'Candidate generated from this authorized Jira issue after explicit optional-scope classification.'}}));
  const proposals=[...request.interventions.map((intervention,index)=>({id:`proposal-${String(index+1).padStart(2,'0')}`,intervention})),...generatedScope];
  const candidates=[{id:'baseline',intervention:null as Intervention|null,graph,affected:[] as string[],violations:[] as string[],scopeRetained:graph.keys.length,overtimeDays:0,costImpact:null as number|null},...proposals.map(({id,intervention})=>{const applied=applyIntervention(graph,intervention,request);return {id,intervention, ...applied};})];
  const optionalKeys=(options.generateScope===false?[]:issues).filter(key=>request.scopeClassifications[key]==='optional');
  const evaluated:any[]=[]; const skippedDetails:Array<{id:string;reason:string}>=optionalKeys.slice(generatedScope.length).map(key=>({id:`scope-${key}`,reason:'Dynamic scope proposal was not evaluated because the candidate bound was reached.'})); const skipped:string[]=skippedDetails.map(item=>item.id); const baseDeadline=graph.deadlineDays; let budgetExhausted=false; let baselineOutcome:any=null;
  for(const candidate of candidates){if(options.budgetMs<=0||(options.clock??(()=>performance.now()))()-started>=Math.min(6000,options.budgetMs)){budgetExhausted=true;const pending=candidates.slice(candidates.indexOf(candidate));skipped.push(...pending.map(x=>x.id));skippedDetails.push(...pending.map(x=>({id:x.id,reason:'The complete 1,000-run simulation was not started because the computation budget was exhausted.'})));break;} if(candidate.violations.length){skipped.push(candidate.id);skippedDetails.push({id:candidate.id,reason:candidate.violations.join(' ')});continue;}
    const samples=simulate(candidate.graph,request.seed,sampled); const extraDays=interventionParts(candidate.intervention).reduce((sum,part)=>sum+(part.kind==='adjust-deadline'?part.businessDays:0),0); const deadline=baseDeadline!==null?baseDeadline+extraDays:baseDeadline; const outcome=summarize(samples,deadline); const original=summarize(samples,baseDeadline);
    options.onPlanSimulation?.(candidate.id, { completionDays: samples, deadline });
    if(candidate.id==='baseline')baselineOutcome=outcome;
    const mandatoryPreserved=issues.every(k=>request.scopeClassifications[k]!=='mandatory'||candidate.graph.keys.includes(k)); const violations=[...candidate.violations]; if(candidate.overtimeDays>request.maxOvertimeDays)violations.push('Overtime limit exceeded.');
    const policy=request.policy?evaluatePolicy(request.policy,{retrievalState:options.retrievalState,deadlineProbability:outcome.deadlineProbability,mandatoryPreserved,overtimeDays:candidate.overtimeDays,costImpact:candidate.costImpact,constraintViolation:violations.length>0}):{outcome:'INSUFFICIENT_EVIDENCE' as PolicyOutcome,reasons:['No validated advisory policy was supplied.']};
    evaluated.push({id:candidate.id,intervention:candidate.intervention,affectedIssues:candidate.affected.map(issueKey=>({issueKey,jiraIssueId:options.issueIds?.[issueKey]??null})),baselineOutcome:candidate.id==='baseline'?outcome:baselineOutcome,outcome,originalDeadlineProbability:original.deadlineProbability,adjustedDeadlineProbability:outcome.deadlineProbability,scopeRetained:candidate.scopeRetained,scopeRetention:candidate.scopeRetained/issues.length,overtimeDays:candidate.overtimeDays,costImpact:candidate.costImpact,violations,policy});
  }
  const effectiveDeadlineWeight=baseDeadline===null?0:request.deadlinePriority;
  const effectiveScopeWeight=baseDeadline===null?request.scopePriority:request.scopePriority;
  const effectiveDurationWeight=baseDeadline===null?Math.max(0,1-request.scopePriority):Math.max(0,1-request.deadlinePriority-request.scopePriority);
  const availableWeight=effectiveDeadlineWeight+effectiveScopeWeight+effectiveDurationWeight;
  const weights = { deadline: effectiveDeadlineWeight, scope: effectiveScopeWeight, duration: effectiveDurationWeight };
  const { ranked: rankedPareto, costComparison } = rankFrontier(evaluated, weights);
  const eligible = evaluated.filter(plan => POLICY_ADMISSIBLE.has(plan.policy.outcome as PolicyOutcome));
  const { ranked: policyPareto, costComparison: policyCostComparison } = rankFrontier(eligible, weights);
  const policyAdmissibleRecommendation = policyPareto[0] ?? null;
  const snapshotHash=await createHash('sha256').update(canonicalJson({schemaVersion:'phase4a-snapshot-1.0.0',tenantSnapshotId:input.tenantSnapshotId,projectKeys:[...input.projectKeys].sort(),issues:input.issues.map(x=>({issueKey:x.issueKey,projectKey:x.projectKey})).sort((a,b)=>lex(a.issueKey,b.issueKey)),edges:graph.edges,durations:graph.durations,deadline:input.deadline,retrievalState:options.retrievalState})).digest('hex');
  const digest=await createHash('sha256').update(canonicalJson({schemaVersion:'phase4a-evidence-1.1.0',snapshotHash,algorithmVersion:version,seed:request.seed,request,candidateSet:candidates.map(x=>x.id),results:evaluated,pareto:rankedPareto,highestWeightedProposalId:rankedPareto[0]?.id??null,policyRecommendation:policyAdmissibleRecommendation?{id:policyAdmissibleRecommendation.id,outcome:policyAdmissibleRecommendation.policy.outcome}:null,ranking:{effectiveWeights:{deadline:effectiveDeadlineWeight/availableWeight,scope:effectiveScopeWeight/availableWeight,duration:effectiveDurationWeight/availableWeight}},skipped,skippedDetails})).digest('hex');
  const candidateLimitReached=optionalKeys.length>generatedScope.length;
  const partial=budgetExhausted||candidateLimitReached;
  const policyFrontier = {
    state: partial ? 'partial' : policyPareto.length ? 'complete' : 'no-admissible-alternative',
    costComparison: policyCostComparison,
    plans: policyPareto,
  };
  return {state:partial?'partial':'complete',completion:budgetExhausted?'budget-exhausted':candidateLimitReached?'candidate-limit':'complete',algorithmVersion:version,runCount:RUNS,evaluated:evaluated.length,evaluatedPlans:evaluated,generatedScopeCandidates:generatedScope.length,skipped,skippedDetails,pareto:rankedPareto,costComparison,policyFrontier,highestWeightedProposalId:rankedPareto[0]?.id??null,policyRecommendation:policyAdmissibleRecommendation?{id:policyAdmissibleRecommendation.id,outcome:policyAdmissibleRecommendation.policy.outcome,requiresHumanApproval:['REQUIRE_APPROVAL','REQUIRE_DUAL_APPROVAL'].includes(policyAdmissibleRecommendation.policy.outcome)}:null,ranking:{deadlinePriority:request.deadlinePriority,scopePriority:request.scopePriority,durationWeight:Math.max(0,1-request.deadlinePriority-request.scopePriority),effectiveWeights:{deadline:effectiveDeadlineWeight/availableWeight,scope:effectiveScopeWeight/availableWeight,duration:effectiveDurationWeight/availableWeight},unavailableObjectives:baseDeadline===null?['deadline probability; no deadline was supplied']:[],explanation:'Weighted score normalizes expected duration across the bounded evaluated Pareto set; unavailable objectives are excluded and remaining weights are renormalized. The bounded score is not a global optimum.'},evidence:{digest,hashKind:'unsigned SHA-256 integrity digest; not a digital signature',tenantSnapshotId:input.tenantSnapshotId,projectKeys:[...input.projectKeys].sort(),inputHash:snapshotHash,algorithmVersion:version,policyVersion:request.policy?.schemaVersion??null,policy:request.policy??null,seed:request.seed,assumptions:request.interventions.map(x=>x.rationale),costEvidence:request.costEvidence??null,evidenceProvenance:'Current authorized Jira snapshot plus explicitly labeled user assumptions.'},elapsedMs:Math.max(0,(options.clock??(()=>performance.now()))()-started)};
}

type InformationAction = PlanSimulation & {id:string; scopeRetained:number; cost:number|null; policyOutcome?:PolicyOutcome};
type InformationOptions = {bins?:number; maximumIssues?:number; issuePriority?:Record<string,number>};
const POLICY_ADMISSIBLE = new Set<PolicyOutcome>(['ALLOW_PROPOSAL','REQUIRE_APPROVAL','REQUIRE_DUAL_APPROVAL']);

function informationIssueKeys(issueKeys: string[], options: InformationOptions): string[] {
  const priority = (key: string) => options.issuePriority?.[key] ?? Infinity;
  return [...new Set(issueKeys)].sort((a, b) => priority(a) - priority(b) || lex(a, b))
    .slice(0, Math.min(MAX_INFO_ISSUES, options.maximumIssues ?? MAX_INFO_ISSUES));
}

/** Condition on the original issue durations in the same run, even when a plan removes the issue. */
export function sampleInformationIssueDurations(input: Pick<DecisionGraphInputV1, 'durationsByIssue'>, seed: number, issueKeys: string[], options: InformationOptions): Draws['issueDurations'] {
  return Object.fromEntries(informationIssueKeys(issueKeys, options).flatMap(key => {
    const duration = input.durationsByIssue[key];
    return duration ? [[key, Float64Array.from(uniformsFor(seed, key), (u) => triangular(u, duration))]] : [];
  }));
}

function validDraws(samples: Float64Array | undefined): samples is Float64Array {
  return samples instanceof Float64Array && samples.length === RUNS && samples.every(value => finite(value) && value >= 0);
}

function estimateValueOfInformation(issueDurations: Draws['issueDurations'], issueKeys: string[], actions: InformationAction[], utility: Phase4ARequest['utility'], options: InformationOptions = {}) {
  if (!utility || !finite(utility.deadlineSuccess) || Math.abs(utility.deadlineSuccess)>1_000_000 || !finite(utility.completionDayPenalty) || utility.completionDayPenalty<0 || utility.completionDayPenalty>1_000_000 || !finite(utility.retainedIssue) || Math.abs(utility.retainedIssue)>1_000_000 || (utility.costUnit!==undefined&&(!finite(utility.costUnit)||utility.costUnit<0||utility.costUnit>1_000_000))) return {state:'insufficient-evidence', reason:'Explicit bounded utility functions are required.'};
  if (actions.length < 2 || actions.length > MAX_INFORMATION_ACTIONS) return {state:'insufficient-evidence', reason:'Information value requires 2–13 completed alternatives for a comparison.'};
  if(actions.some(action=>typeof action.id!=='string'||!action.id||!finite(action.scopeRetained)||action.scopeRetained<0||(action.deadline!==null&&(!finite(action.deadline)||action.deadline<0))||(action.cost!==null&&(!finite(action.cost)||action.cost<0))))return {state:'insufficient-evidence',reason:'Alternative actions contain malformed utility evidence.'};
  if (new Set(actions.map(action => action.id)).size !== actions.length || actions.some(action => !validDraws(action.completionDays))) {
    return {state:'insufficient-evidence', reason:'Each distinct alternative requires 1,000 valid, aligned completion draws.'};
  }
  const costUnit = utility.costUnit ?? 0;
  if (costUnit > 0 && actions.some(action => action.cost === null)) {
    return {state:'insufficient-evidence', reason:'Cost-weighted information value requires known cost for each compared alternative.'};
  }
  const n = RUNS;
  const values = actions.map(action => {
    const costPenalty = costUnit === 0 ? 0 : action.cost! * costUnit;
    return Float64Array.from(action.completionDays, completion =>
      (action.deadline !== null && meetsDeadline(completion, action.deadline) ? utility.deadlineSuccess : 0)
      - completion * utility.completionDayPenalty + action.scopeRetained * utility.retainedIssue - costPenalty);
  });
  if (values.some(samples => !samples.every(finite))) {
    return {state:'insufficient-evidence', reason:'Alternative utility exceeds the supported numerical range.'};
  }
  const fold = (train:number[], test:number[]) => {
    const means = values.map(v => train.reduce((sum, i) => sum + v[i], 0) / train.length);
    const selected = means.indexOf(Math.max(...means));
    const current = test.reduce((sum, i) => sum + values[selected][i], 0) / test.length;
    const perfect = test.reduce((sum, i) => sum + Math.max(...values.map(v => v[i])), 0) / test.length;
    return {evpi:perfect-current, current, selected:actions[selected].id};
  };
  // Deterministic pseudo-random folds avoid aligning cross-validation with draw ordering.
  const foldOrder = uniformsFor(0x4f1bbcdc, 'evpi-fold');
  const shuffled = Array.from({length:n}, (_, i) => i).sort((a,b) => foldOrder[a] - foldOrder[b] || a-b);
  const midpoint = Math.floor(n / 2); const even = shuffled.slice(0, midpoint); const odd = shuffled.slice(midpoint);
  const f1 = fold(even, odd); const f2 = fold(odd, even); const rawEvpi = (f1.evpi + f2.evpi) / 2;
  let utilityMin=Infinity; let utilityMax=-Infinity; for(const drawsForAction of values)for(const value of drawsForAction){utilityMin=Math.min(utilityMin,value);utilityMax=Math.max(utilityMax,value);}
  const theoreticalUtilityRangeBound=Math.max(0,utilityMax-utilityMin); const evpi=Math.min(theoreticalUtilityRangeBound,Math.max(0,rawEvpi));
  const requested = informationIssueKeys(issueKeys, options);
  const bins = Math.max(2, Math.min(10, options.bins ?? 5));
  const ranked = requested.map(issueKey => {
    const samples = issueDurations[issueKey];
    if (!validDraws(samples)) return {issueKey, state:'unavailable', evppi:null};
    if (n / bins < 40) return {issueKey, state:'insufficient-sample', evppi:null};
    if (samples.every(value => value === samples[0])) return {issueKey,state:'approximated',evppi:0,rawEVPPIEstimate:0,boundAdjustment:false,lowerBound:0,upperBound:evpi,bins:1,crossFitHalfDifference:0,uncertaintyNote:'Issue duration has no variation in the supplied draws; modeled issue-duration information cannot change the action.',method:'Exact constant-input check.'};
    const order = Array.from({length:n}, (_, i) => i).sort((a,b) => samples[a] - samples[b] || a-b);
    // Quantile boundaries must not split ties, or a perfectly informative
    // discrete uncertainty can appear irrelevant. Fold order is deterministic
    // and randomized within each stratum to avoid original run-order bias.
    const buckets:number[][]=[]; let bucketStart=0;
    for(let bin=1;bin<bins;bin++){
      let boundary=Math.max(bucketStart+1,Math.ceil(bin*n/bins));
      while(boundary<n&&samples[order[boundary-1]]===samples[order[boundary]])boundary++;
      if(boundary<n&&boundary>bucketStart){buckets.push(order.slice(bucketStart,boundary));bucketStart=boundary;}
    }
    if(bucketStart<n)buckets.push(order.slice(bucketStart));
    // Cross-fit action selection inside quantile strata, then score on held-out draws.
    const bucketOrder = uniformsFor(0x6a09e667, issueKey);
    const conditionalFold = (trainEven:boolean) => {
      let expected = 0;
      for (const rawBucket of buckets) {
        if(rawBucket.length<40)return null;
        const bucket=[...rawBucket].sort((a,b)=>bucketOrder[a]-bucketOrder[b]||a-b);
        const train = bucket.filter((_, position) => (position % 2 === 0) === trainEven);
        const test = bucket.filter((_, position) => (position % 2 === 0) !== trainEven);
        if (train.length < 20 || test.length < 20) return null;
        const selected = values.map(v => train.reduce((sum, index) => sum + v[index], 0) / train.length).reduce((best, value, index, all) => value > all[best] ? index : best, 0);
        expected += (test.reduce((sum, index) => sum + values[selected][index], 0) / test.length) * (rawBucket.length / n);
      }
      return expected;
    };
    const c1 = conditionalFold(true); const c2 = conditionalFold(false); const current = (f1.current + f2.current) / 2;
    const information = c1 === null || c2 === null ? null : (c1 + c2) / 2;
    const rawEstimate = information === null ? null : information - current;
    const estimate = rawEstimate === null ? null : Math.max(0, Math.min(evpi, rawEstimate));
    return {issueKey, state:estimate === null ? 'insufficient-sample' : 'approximated', evppi:estimate, rawEVPPIEstimate:rawEstimate, boundAdjustment:rawEstimate !== null && (rawEstimate < 0 || rawEstimate > evpi), lowerBound:0, upperBound:evpi, bins, crossFitHalfDifference:c1===null||c2===null?null:Math.abs(c1-c2)/2, uncertaintyNote:'Fold half-difference is a stability diagnostic, not a confidence interval.', method:'Issue-duration quantile strata; action choice on one fold, utility evaluated on held-out draws, reversed and averaged.'};
  }).sort((a,b) => (b.evppi ?? -1) - (a.evppi ?? -1) || lex(a.issueKey,b.issueKey));
  return {state:'computed', unit:'explicit utility units', evpi, rawEvpiEstimate:rawEvpi, evpiUpperBound:evpi, theoreticalUtilityRangeBound, boundAdjustment:rawEvpi<0||rawEvpi>theoreticalUtilityRangeBound, finiteSampleMethod:'Two-fold cross-fit selection and evaluation reduces in-sample optimization bias; approximation uncertainty remains.', crossFitUncertainty:{method:'Absolute difference between held-out fold EVPI estimates, divided by two; diagnostic only, not a formal confidence interval.', foldEstimates:[f1.evpi,f2.evpi], halfDifference:Math.abs(f1.evpi-f2.evpi)/2}, bestCurrentAlternatives:[f1.selected,f2.selected], issueEVPPI:ranked, skippedIssues:Math.max(0,new Set(issueKeys).size-requested.length), limitations:['EVPI is an upper bound on the value of any investigation, not an investigation valuation.','Utility units are not currency unless explicitly calibrated.','EVPPI is an approximation and is bounded by estimated EVPI.']};
}

/** Value the supplied alternatives and their policy-admissible subset separately. */
export function valueOfInformation(issueDurations: Draws['issueDurations'], issueKeys: string[], alternatives: InformationAction[], utility: Phase4ARequest['utility'], options: InformationOptions = {}) {
  const actions = [...alternatives].sort((a, b) => lex(a.id, b.id));
  const estimate = (choice: InformationAction[]) => {
    if (choice.length !== 1) return estimateValueOfInformation(issueDurations, issueKeys, choice, utility, options);
    const only = choice[0];
    const result = estimateValueOfInformation(issueDurations, issueKeys, [only, { ...only, id: `${only.id}:identical` }], utility, options);
    return result.state !== 'computed' ? result : {
      ...result, bestCurrentAlternatives: [only.id],
      limitations: [...(result.limitations ?? []), 'Only one modeled alternative exists. Information cannot change this choice.'],
    };
  };
  const unconstrained = estimate(actions);
  const hasPolicyOutcomes = actions.some(action => action.policyOutcome !== undefined);
  const admissible = actions.filter(action => action.policyOutcome === undefined
    ? !hasPolicyOutcomes // Pure-engine callers may omit policy for all actions.
    : POLICY_ADMISSIBLE.has(action.policyOutcome));
  if (actions.length > 0 && admissible.length === 0) {
    const reason = 'No policy-admissible alternative exists. Actionable information value is undefined.';
    return { state: 'no-admissible-alternative', reason, unconstrained, actionable: { state: 'no-admissible-alternative', evpi: null, reason } };
  }
  const supported = admissible.length === actions.length ? unconstrained : estimate(admissible);
  const theoreticalValues = unconstrained.state === 'computed'
    ? { evpi: unconstrained.evpi, evpiUpperBound: unconstrained.evpi, unit: unconstrained.unit, issueEVPPI: unconstrained.issueEVPPI } : {};
  if (supported.state !== 'computed') {
    return { state: supported.state, reason: supported.reason, unconstrained, actionable: { ...supported, evpi: null }, ...theoreticalValues };
  }
  const actionable = admissible.length === 1 ? {
    ...supported, state: 'forced-choice', evpi: 0, rawEvpiEstimate: 0, evpiUpperBound: 0, theoreticalUtilityRangeBound: 0, boundAdjustment: false,
    bestCurrentAlternatives: [admissible[0].id],
    issueEVPPI: informationIssueKeys(issueKeys, options).map(issueKey => ({
      issueKey, state: 'forced-choice', evppi: 0, rawEVPPIEstimate: 0, boundAdjustment: false, lowerBound: 0, upperBound: 0,
    })),
  } : supported;
  return { state: 'computed', unconstrained, actionable, ...theoreticalValues };
}

/** Bind derived information-value output into the unsigned decision evidence digest. */
export async function bindInformationEvidence(evidence: { digest:string }, information: unknown) {
  const informationDigest = await createHash('sha256').update(canonicalJson(information)).digest('hex');
  const digest = await createHash('sha256').update(canonicalJson({ schemaVersion:'phase4a-evidence-1.1.0', priorDigest:evidence.digest, informationDigest })).digest('hex');
  return { ...evidence, proposalDigest:evidence.digest, informationDigest, digest };
}

/**
 * Primitives for the constrained-decision modules. They are the same functions the optimizer above uses,
 * so a plan evaluated there and a plan evaluated by the intelligence modules cannot differ.
 */
export { prepare as prepareGraph, simulate as simulateGraph, summarize as summarizeSamples, applyIntervention as applyChange };
export type { Prepared as PreparedGraph };
export const SAMPLE_RUNS = RUNS;
/** The cache hangs on the input object, so a perturbed copy of an input never shares draws with the original. */
export function sampleCacheFor(input: DecisionGraphInputV1): SampleCache { const cache = sampleCache.get(input) ?? newSampleCache(); sampleCache.set(input, cache); return cache; }
