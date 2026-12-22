import type { CpmNodeTiming, CpmResultV1, DecisionGraphInputV1, DependencyEdge, DurationDistribution, GraphValidationIssue, MonteCarloResultV1, PercentileEstimate, QuantitativeAnalysisV1 } from './contracts';
import { createHash } from 'node:crypto';
import { businessDaysRemaining } from './calendar.js';

export { businessDaysRemaining };

export const LEGACY_ALGORITHM_VERSION = 'king-quant-3b.1.0.0';
export const ALGORITHM_VERSION = 'king-quant-3b.1.0.1';
export type ScheduleVersion = typeof ALGORITHM_VERSION | typeof LEGACY_ALGORITHM_VERSION;
export const MONTE_CARLO_RUNS = 1000 as const;
const MAX_NODES = 1000;
const MAX_EDGES = 12000;
const MAX_DURATION_DAYS = 3650;
const lexical = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

type Graph = { nodes: string[]; edges: DependencyEdge[]; order: string[]; cycles: string[][]; missing: string[]; issues: GraphValidationIssue[]; unrelated: number; incoming: Map<string, string[]>; outgoing: Map<string, string[]>; blastRadius: Record<string, { upstream: number; downstream: number }> };

const issue = (code: GraphValidationIssue['code'], keys: string[], message: string): GraphValidationIssue => ({ code, issueKeys: [...new Set(keys)].sort(), message });
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Stable JSON serialization for reproducible hashes and order-independent inputs. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`;
}

export async function sha256(value: string): Promise<string> {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Mulberry32 is deliberately versioned; the same seed and input reproduce every sample. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exact issue-link relation/direction adapter: only Jira's Blocks link is schedule-bearing. */
export function jiraBlockingEdge(currentKey: string, linkedKey: string, linkName: string, direction: 'inward' | 'outward'): DependencyEdge | null {
  if (linkName.trim().toLocaleLowerCase('en-US') !== 'blocks') return null;
  return { predecessor: direction === 'outward' ? currentKey : linkedKey, successor: direction === 'outward' ? linkedKey : currentKey, relation: 'blocks', source: 'jira-issue-link', assumptionId: null };
}

function normalizeGraph(input: DecisionGraphInputV1): Graph {
  const issues = Array.isArray(input?.issues) ? input.issues : [];
  const nodes = issues.map((item) => item?.issueKey).filter((key): key is string => typeof key === 'string').sort();
  const validation: GraphValidationIssue[] = [];
  const counts = new Map<string, number>();
  for (const key of nodes) counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const [key, count] of counts) if (count > 1) validation.push(issue('DUPLICATE_ISSUE', [key], `Issue ${key} appears more than once.`));
  if (nodes.length > MAX_NODES || (input?.dependencies?.length ?? 0) > MAX_EDGES) validation.push(issue('INVALID_INPUT', [], 'Graph exceeds the supported node or edge bound.'));
  const nodeSet = new Set(nodes);
  const missing = new Set<string>();
  const edgeMap = new Map<string, DependencyEdge>();
  let unrelated = 0;
  for (const edge of Array.isArray(input?.dependencies) ? input.dependencies : []) {
    if (!edge || edge.relation !== 'blocks') { unrelated += 1; continue; }
    if (typeof edge.predecessor !== 'string' || typeof edge.successor !== 'string') {
      validation.push(issue('INVALID_INPUT', [], 'A dependency edge has invalid endpoint keys.'));
      continue;
    }
    if (edge.predecessor === edge.successor) { validation.push(issue('SELF_DEPENDENCY', [edge.predecessor], 'An issue cannot block itself.')); continue; }
    for (const endpoint of [edge.predecessor, edge.successor]) if (!nodeSet.has(endpoint)) missing.add(endpoint);
    const key = `${edge.predecessor}\u0000${edge.successor}`;
    if (!edgeMap.has(key)) edgeMap.set(key, edge);
  }
  for (const endpoint of missing) validation.push(issue('MISSING_ENDPOINT', [endpoint], `Dependency endpoint ${endpoint} is outside the retrieved issue set.`));
  const edges = [...edgeMap.values()].sort((a, b) => lexical(a.predecessor, b.predecessor) || lexical(a.successor, b.successor));
  const outgoing = new Map(nodes.map((key) => [key, [] as string[]]));
  const incoming = new Map(nodes.map((key) => [key, [] as string[]]));
  for (const edge of edges) {
    if (!nodeSet.has(edge.predecessor) || !nodeSet.has(edge.successor)) continue;
    outgoing.get(edge.predecessor)!.push(edge.successor);
    incoming.get(edge.successor)!.push(edge.predecessor);
  }
  for (const list of [...outgoing.values(), ...incoming.values()]) list.sort();

  // Tarjan SCC identifies every cyclic component, including self loops already diagnosed above.
  let index = 0;
  const indices = new Map<string, number>(); const low = new Map<string, number>();
  const stack: string[] = []; const onStack = new Set<string>(); const cycles: string[][] = [];
  const visit = (node: string) => {
    indices.set(node, index); low.set(node, index); index += 1; stack.push(node); onStack.add(node);
    for (const next of outgoing.get(node) ?? []) {
      if (!indices.has(next)) { visit(next); low.set(node, Math.min(low.get(node)!, low.get(next)!)); }
      else if (onStack.has(next)) low.set(node, Math.min(low.get(node)!, indices.get(next)!));
    }
    if (low.get(node) === indices.get(node)) {
      const component: string[] = []; let member = '';
      do { member = stack.pop()!; onStack.delete(member); component.push(member); } while (member !== node);
      if (component.length > 1) cycles.push(component.sort());
    }
  };
  for (const node of nodes) if (!indices.has(node)) visit(node);
  cycles.sort((a, b) => lexical(a[0], b[0]));
  for (const component of cycles) validation.push(issue('CYCLE', component, `Blocking dependency cycle: ${component.join(' → ')}.`));

  const indegree = new Map(nodes.map((key) => [key, (incoming.get(key) ?? []).length]));
  const ready = nodes.filter((key) => indegree.get(key) === 0); const order: string[] = [];
  while (ready.length) {
    const node = ready.shift()!; order.push(node);
    for (const next of outgoing.get(node) ?? []) {
      indegree.set(next, indegree.get(next)! - 1);
      if (indegree.get(next) === 0) { ready.push(next); ready.sort(); }
    }
  }
  const reachCount = (start: string, adjacency: Map<string, string[]>) => {
    const reached = new Set<string>(); const pending = [...(adjacency.get(start) ?? [])];
    while (pending.length) { const next = pending.pop()!; if (reached.has(next)) continue; reached.add(next); pending.push(...(adjacency.get(next) ?? [])); }
    return reached.size;
  };
  const blastRadius = Object.fromEntries(nodes.map((key) => [key, { upstream: reachCount(key, incoming), downstream: reachCount(key, outgoing) }]));
  return { nodes: [...new Set(nodes)], edges, order, cycles, missing: [...missing].sort(), issues: validation, unrelated, incoming, outgoing, blastRadius };
}

function validDuration(value: unknown): value is DurationDistribution {
  if (!value || typeof value !== 'object') return false;
  const duration = value as DurationDistribution;
  return duration.kind === 'triangular' && finite(duration.optimisticDays) && finite(duration.mostLikelyDays) && finite(duration.pessimisticDays)
    && duration.optimisticDays >= 0 && duration.optimisticDays <= duration.mostLikelyDays && duration.mostLikelyDays <= duration.pessimisticDays
    && duration.pessimisticDays <= MAX_DURATION_DAYS && (duration.source === 'jira-original-estimate' || duration.source === 'human-estimate')
    && typeof duration.assumptionId === 'string' && duration.assumptionId.length > 0 && duration.assumptionId.length <= 160;
}

function computeCpm(graph: Graph, durations: Record<string, DurationDistribution>, inputHash: string, deadlineMet: boolean | null, version: ScheduleVersion): CpmResultV1 {
  const timing = new Map<string, { es: number; ef: number; ls: number; lf: number }>();
  for (const key of graph.order) {
    const es = Math.max(0, ...(graph.incoming.get(key) ?? []).map((predecessor) => timing.get(predecessor)?.ef ?? 0));
    timing.set(key, { es, ef: es + durations[key].mostLikelyDays, ls: 0, lf: 0 });
  }
  const durationDays = Math.max(0, ...[...timing.values()].map((item) => item.ef));
  for (const key of [...graph.order].reverse()) {
    const item = timing.get(key)!;
    const successors = (graph.outgoing.get(key) ?? []).map((successor) => timing.get(successor)!.ls);
    item.lf = successors.length ? Math.min(...successors) : durationDays;
    item.ls = item.lf - durations[key].mostLikelyDays;
  }
  const nodeTimings: CpmNodeTiming[] = graph.nodes.map((issueKey) => {
    const item = timing.get(issueKey)!; const slackDays = Math.max(0, item.ls - item.es);
    return { issueKey, earliestStartDays: item.es, earliestFinishDays: item.ef, latestStartDays: item.ls, latestFinishDays: item.lf, slackDays, critical: slackDays < 1e-9 };
  });
  const criticalSinks = graph.order.filter((key) => timing.get(key)!.ef === durationDays && nodeTimings.find((node) => node.issueKey === key)?.critical);
  const criticalPath: string[] = [];
  let pathCursor = criticalSinks[0];
  while (pathCursor) {
    criticalPath.push(pathCursor);
    const prior = (graph.incoming.get(pathCursor) ?? []).filter((key) => nodeTimings.find((node) => node.issueKey === key)?.critical && Math.abs(timing.get(key)!.ef - timing.get(pathCursor)!.es) < 1e-9).sort();
    pathCursor = prior[0];
  }
  criticalPath.reverse();
  return { state: 'computed', inputHash, algorithmVersion: version, projectDurationDays: durationDays, deadlineMet, criticalPath, nodeTimings };
}

function sampleTriangularValue(value: number, duration: DurationDistribution): number {
  const { optimisticDays: min, mostLikelyDays: mode, pessimisticDays: max } = duration;
  if (max === min) return min;
  const split = (mode - min) / (max - min);
  return value < split ? min + Math.sqrt(value * (max - min) * (mode - min)) : max - Math.sqrt((1 - value) * (max - min) * (max - mode));
}

function firstMulberry32(seed: number): number {
  let value = ((seed >>> 0) + 0x6D2B79F5) >>> 0;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
}

export function meetsDeadline(completion: number, capacity: number, version: ScheduleVersion = ALGORITHM_VERSION): boolean {
  if (completion <= capacity) return true;
  if (version === LEGACY_ALGORITHM_VERSION || capacity === 0) return false;
  // Allow only the binary64 rounding of at most MAX_NODES nonnegative additions.
  return completion - capacity <= (MAX_NODES + 8) * Number.EPSILON * capacity;
}

export function nearestRankPercentile(sorted: ArrayLike<number>, percentile: number): number {
  if (!sorted.length || !Number.isFinite(percentile) || percentile <= 0 || percentile > 1) throw new Error('Percentile requires a non-empty sample and p in (0, 1].');
  return sorted[Math.max(0, Math.ceil(percentile * sorted.length) - 1)];
}

/**
 * Draws that can be reused while the same seed and issue are analyzed again, for example in sensitivity analysis, where
 * each case changes one estimate. It belongs to one request and must not be kept between requests.
 */
export type DrawCache = { uniforms: Map<string, Float64Array>; samples: Map<string, Float64Array> };
export const newDrawCache = (): DrawCache => ({ uniforms: new Map(), samples: new Map() });

/** One uniform per run. FNV-1a gives each canonical issue/run pair a stable Mulberry32 stream (common random numbers). */
function issueUniforms(seed: number, issueKey: string, cache: DrawCache): Float64Array {
  const id = `${seed} ${issueKey}`; const known = cache.uniforms.get(id); if (known) return known;
  const codes = Array.from(issueKey, (char) => char.charCodeAt(0)); const out = new Float64Array(MONTE_CARLO_RUNS);
  for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) {
    let hash = (seed ^ run) >>> 0;
    for (let index = 0; index < codes.length; index += 1) hash = Math.imul(hash ^ codes[index], 0x01000193);
    out[run] = firstMulberry32(hash >>> 0);
  }
  cache.uniforms.set(id, out); return out;
}

function durationSamples(seed: number, issueKey: string, duration: DurationDistribution, cache: DrawCache): Float64Array {
  const id = `${seed} ${issueKey} ${duration.optimisticDays} ${duration.mostLikelyDays} ${duration.pessimisticDays}`;
  const known = cache.samples.get(id); if (known) return known;
  const uniforms = issueUniforms(seed, issueKey, cache); const out = new Float64Array(MONTE_CARLO_RUNS);
  for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) out[run] = sampleTriangularValue(uniforms[run], duration);
  cache.samples.set(id, out); return out;
}

function simulate(graph: Graph, durations: Record<string, DurationDistribution>, remainingDays: number | null, inputHash: string, seed: number, version: ScheduleVersion, cache: DrawCache): MonteCarloResultV1 {
  // All runs of one issue, then the next issue. Each value is the same maximum and the same single addition as a
  // run-by-run loop would compute, so the bits are equal. The short loops are much cheaper on a slow processor.
  const samples = new Float64Array(MONTE_CARLO_RUNS); const finishes = new Map<string, Float64Array>();
  for (const key of graph.order) {
    const finish = new Float64Array(MONTE_CARLO_RUNS);
    for (const predecessor of graph.incoming.get(key) ?? []) {
      const before = finishes.get(predecessor)!;
      for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) if (before[run] > finish[run]) finish[run] = before[run];
    }
    const duration = durationSamples(seed, key, durations[key], cache);
    for (let run = 0; run < MONTE_CARLO_RUNS; run += 1) { finish[run] += duration[run]; if (finish[run] > samples[run]) samples[run] = finish[run]; }
    finishes.set(key, finish);
  }
  samples.sort(); // A typed array sorts by number.
  const completionDays: PercentileEstimate = { p50Days: nearestRankPercentile(samples, 0.5), p80Days: nearestRankPercentile(samples, 0.8), p95Days: nearestRankPercentile(samples, 0.95) };
  const deadlineSuccessProbability = remainingDays === null ? null : samples.filter((duration) => meetsDeadline(duration, remainingDays, version)).length / MONTE_CARLO_RUNS;
  const resultBody = { inputHash, algorithmVersion: version, seed: seed >>> 0, runCount: MONTE_CARLO_RUNS, completionDays, deadlineSuccessProbability };
  // Hash is filled by analyzeGraph after this deterministic body is returned.
  return { state: 'computed', ...resultBody, resultHash: '', validationIssues: [] };
}

export interface AnalyzeOptions { /** Draws to reuse within one request. It changes the time taken, never a value. */ draws?: DrawCache; version?: ScheduleVersion; seed: number; retrieval: { state: 'complete' | 'partial'; issueCount: number; pageCount: number; warning: string | null }; evidence: QuantitativeAnalysisV1['evidence']['issues'] }

/** Pure graph/schedule analysis. The only platform primitive used is Web Crypto for SHA-256. */
export async function analyzeGraph(input: DecisionGraphInputV1, options: AnalyzeOptions): Promise<QuantitativeAnalysisV1> {
  const version = options.version ?? ALGORITHM_VERSION;
  const graph = normalizeGraph(input);
  const issueKeys = graph.nodes;
  const durations: Record<string, DurationDistribution> = {};
  for (const key of issueKeys) {
    const duration = input?.durationsByIssue?.[key];
    if (!duration) graph.issues.push(issue('MISSING_DURATION', [key], `No duration evidence or user assumption exists for ${key}.`));
    else if (!validDuration(duration)) graph.issues.push(issue('INVALID_DURATION', [key], `Duration for ${key} is outside the validated business-day bounds.`));
    else durations[key] = duration;
  }
  const modeledDurations = Object.values(durations);
  if (modeledDurations.length > 0 && modeledDurations.every((duration) => duration.optimisticDays === duration.pessimisticDays)) {
    graph.issues.push(issue('DURATION_UNCERTAINTY_NOT_MODELED', issueKeys, 'All durations are point estimates; percentile spread and deadline probability do not model duration uncertainty.'));
  }
  // Keep mathematical identity independent of summaries, status and tenant metadata.
  const normalized = { schemaVersion: input.schemaVersion, capturedAt: input.capturedAt, projectKeys: [...input.projectKeys].sort(), issues: [...input.issues].map((item) => ({ issueKey: item.issueKey, projectKey: item.projectKey })).sort((a, b) => lexical(a.issueKey, b.issueKey)), dependencies: graph.edges, durationsByIssue: Object.fromEntries(Object.entries(durations).sort(([a], [b]) => lexical(a, b))), deadline: input.deadline };
  const inputHash = await sha256(canonicalJson(normalized));
  const issues = [...graph.issues].sort((a, b) => lexical(a.code, b.code) || lexical(a.issueKeys.join(), b.issueKeys.join()));
  const partial = options.retrieval.state === 'partial';
  const empty = graph.nodes.length === 0;
  const structurallyInvalid = graph.nodes.length > MAX_NODES || graph.edges.length > MAX_EDGES || graph.cycles.length > 0 || graph.missing.length > 0 || issues.some((item) => ['DUPLICATE_ISSUE', 'SELF_DEPENDENCY', 'INVALID_INPUT'].includes(item.code));
  const allDurations = graph.nodes.length > 0 && graph.nodes.every((key) => Boolean(durations[key]));
  let cpm: CpmResultV1 | null = null; let monteCarlo: MonteCarloResultV1 | null = null;
  if (!partial && !empty && !structurallyInvalid && allDurations) {
    const pointDurations = Object.fromEntries(Object.entries(durations).map(([key, value]) => [key, { ...value, optimisticDays: value.mostLikelyDays, pessimisticDays: value.mostLikelyDays }]));
    const remainingDays = businessDaysRemaining(input.capturedAt, input.deadline);
    cpm = computeCpm(graph, pointDurations, inputHash, null, version);
    if (remainingDays !== null && cpm.state === 'computed') cpm.deadlineMet = meetsDeadline(cpm.projectDurationDays, remainingDays, version);
    const seed = options.seed >>> 0;
    monteCarlo = simulate(graph, durations, remainingDays, inputHash, seed, version, options.draws ?? newDrawCache());
    monteCarlo.resultHash = await sha256(canonicalJson({ inputHash, algorithmVersion: version, seed, runCount: MONTE_CARLO_RUNS, completionDays: monteCarlo.completionDays, deadlineSuccessProbability: monteCarlo.deadlineSuccessProbability }));
  }
  const state: QuantitativeAnalysisV1['state'] = empty ? 'empty' : partial ? 'partial' : structurallyInvalid ? 'invalid-input' : !allDurations ? 'insufficient-evidence' : 'complete';
  return {
    schemaVersion: '1.0.0', algorithmVersion: version, state, capturedAt: input.capturedAt,
    retrieval: options.retrieval, inputHash,
    graph: { nodeCount: graph.nodes.length, edgeCount: graph.edges.length, unrelatedLinkCount: graph.unrelated, externalDependencyCount: graph.missing.length, missingNodes: graph.missing, cycleComponents: graph.cycles, topologicalOrder: graph.order, blastRadiusByIssue: graph.blastRadius },
    cpm, monteCarlo, validationIssues: issues,
    evidence: { issues: [...options.evidence].sort((a, b) => lexical(a.key, b.key)), dependencies: graph.edges, durationAssumptions: Object.values(durations).filter((duration) => duration.source === 'human-estimate').map((duration) => duration.assumptionId).sort(), deadline: input.deadline, calendar: 'UTC business days, Monday-Friday, 8 hours per day; no holiday calendar', durationConversion: 'Jira original estimate seconds ÷ 28,800 = business days; effort is treated as elapsed task duration without a resource calendar', percentileMethod: 'nearest-rank: sorted[ceil(p*n)-1]' },
  };
}

export function createJiraDuration(estimateSeconds: number): DurationDistribution | null {
  if (!finite(estimateSeconds) || estimateSeconds < 0 || estimateSeconds > MAX_DURATION_DAYS * 28800) return null;
  const days = estimateSeconds / 28800;
  return { kind: 'triangular', optimisticDays: days, mostLikelyDays: days, pessimisticDays: days, source: 'jira-original-estimate', assumptionId: `jira-original-estimate:${days}` };
}
