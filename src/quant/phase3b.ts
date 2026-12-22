import { ALGORITHM_VERSION, LEGACY_ALGORITHM_VERSION, MONTE_CARLO_RUNS, analyzeGraph, canonicalJson, newDrawCache, sha256, type DrawCache } from './engine.js';
import type { DecisionGraphInputV1, DurationDistribution, QuantitativeAnalysisV1 } from './contracts';

export const PHASE3B_VERSION = 'king-phase3b.1.0.0';
export const ANALYSIS_BUDGET_MS = 6_000;
const MAX_CANDIDATES = 20;
const MAX_RECEIPT_BYTES = 512 * 1024;
const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const now = () => performance.now();

function evidenceFor(input: DecisionGraphInputV1) {
  return input.issues.map((item) => {
    const duration = input.durationsByIssue[item.issueKey];
    return { id: item.issueKey, key: item.issueKey, projectKey: item.projectKey, summary: item.summary,
      estimateSeconds: null, durationSource: duration?.source === 'human-estimate' ? 'human-estimate' as const : duration ? 'jira-original-estimate' as const : 'missing' as const,
      durationDays: duration ? { optimisticDays: duration.optimisticDays, mostLikelyDays: duration.mostLikelyDays, pessimisticDays: duration.pessimisticDays } : null,
      durationAssumptionId: duration?.assumptionId ?? null };
  });
}

async function calculate(input: DecisionGraphInputV1, seed: number, retrieval: QuantitativeAnalysisV1['retrieval'], draws?: DrawCache) {
  return analyzeGraph(input, { seed, retrieval, evidence: evidenceFor(input), draws });
}

export interface SensitivityItem {
  issueKey: string;
  baseline: { p50Days: number; deadlineProbability: number | null };
  intervention: { label: string; durationReductionDays: number; p50Days: number; deadlineProbability: number | null };
  impact: { p50Days: number; deadlineProbabilityPoints: number | null };
  critical: boolean;
  slackDays: number | null;
  jiraIssueId: string | null;
  explanation: string;
}
export interface BoundedAnalysis<T> { state: 'complete' | 'partial' | 'unavailable' | 'invalid-input' | 'insufficient-evidence'; result: T | null; evaluated: string[]; skipped: string[]; skippedDetails?: Array<{ issueKey: string; reason: 'slack-threshold' | 'candidate-limit' | 'budget-exhausted' | 'duration-unavailable' | 'counterfactual-unavailable' | 'no-positive-uniform-reduction' }>; eligibleCount?: number; completion: 'complete' | 'budget-exhausted' | 'bounded-candidate-limit' | 'slack-threshold' | 'inapplicable-intervention' | 'unsupported-input' | 'insufficient-evidence'; elapsedMs: number }

/** Controlled one-day counterfactuals; rankings are model sensitivity, not causal attribution. */
export async function analyzeSensitivity(input: DecisionGraphInputV1, options: { seed: number; retrieval: QuantitativeAnalysisV1['retrieval']; baseline?: QuantitativeAnalysisV1; issueIds?: Record<string, string>; budgetMs?: number; candidateLimit?: number }): Promise<BoundedAnalysis<{ baseline: SensitivityItem['baseline']; items: SensitivityItem[]; method: string }>> {
  const started = now(); const budget = options.budgetMs ?? ANALYSIS_BUDGET_MS; const limit = Math.min(MAX_CANDIDATES, Math.max(1, options.candidateLimit ?? MAX_CANDIDATES));
  const base = options.baseline ?? await calculate(input, options.seed, options.retrieval);
  if (base.state !== 'complete' || !base.monteCarlo?.completionDays) {
    const skipped = [...new Set(base.validationIssues.filter(issue => issue.code === 'MISSING_DURATION').flatMap(issue => issue.issueKeys))].sort(lexical);
    const insufficient = base.state === 'insufficient-evidence';
    return { state: insufficient ? 'insufficient-evidence' : base.state === 'invalid-input' ? 'invalid-input' : 'unavailable',
      result: null, evaluated: [], skipped, skippedDetails: skipped.map(issueKey => ({ issueKey, reason: 'duration-unavailable' })),
      completion: insufficient ? 'insufficient-evidence' : 'unsupported-input', elapsedMs: now() - started };
  }
  const baseOutcome = { p50Days: base.monteCarlo.completionDays.p50Days, deadlineProbability: base.monteCarlo.deadlineSuccessProbability };
  const timing = new Map(base.cpm?.state === 'computed' ? base.cpm.nodeTimings.map(x => [x.issueKey, x]) : []);
  const skippedDetails: NonNullable<BoundedAnalysis<unknown>['skippedDetails']> = [];
  const candidates = input.issues.filter(({ issueKey }) => {
    const duration = input.durationsByIssue[issueKey];
    const reason = !duration ? 'duration-unavailable'
      : (timing.get(issueKey)?.slackDays ?? Infinity) > 2 ? 'slack-threshold'
      : duration.optimisticDays <= 0 ? 'no-positive-uniform-reduction' : null;
    if (reason) skippedDetails.push({ issueKey, reason });
    return reason === null;
  }).sort((a, b) => {
    const aa = timing.get(a.issueKey); const bb = timing.get(b.issueKey);
    return Number(bb?.critical) - Number(aa?.critical) || (aa?.slackDays ?? Infinity) - (bb?.slackDays ?? Infinity) || lexical(a.issueKey, b.issueKey);
  });
  const candidateLimitReached = candidates.length > limit;
  const boundedCandidates = candidates.slice(0, limit);
  skippedDetails.push(...candidates.slice(limit).map(item => ({ issueKey: item.issueKey, reason: 'candidate-limit' as const })));
  const skipped = skippedDetails.map(item => item.issueKey);
  const items: SensitivityItem[] = []; const evaluated: string[] = [];
  let budgetExhausted = false;
  const draws = newDrawCache(); // Each case changes one estimate, so every other draw is the same.
  for (const candidate of boundedCandidates) {
    if (now() - started >= budget) { budgetExhausted = true; for (const item of boundedCandidates.slice(boundedCandidates.indexOf(candidate))) { skipped.push(item.issueKey); skippedDetails.push({ issueKey: item.issueKey, reason: 'budget-exhausted' }); } break; }
    const original = input.durationsByIssue[candidate.issueKey];
    const reduction = Math.min(1, original.optimisticDays);
    const changed: DurationDistribution = { ...original, optimisticDays: original.optimisticDays - reduction, mostLikelyDays: original.mostLikelyDays - reduction, pessimisticDays: original.pessimisticDays - reduction, assumptionId: `${original.assumptionId}:counterfactual-minus-${reduction}` };
    const scenario: DecisionGraphInputV1 = { ...input, durationsByIssue: { ...input.durationsByIssue, [candidate.issueKey]: changed } };
    const calculated = await calculate(scenario, options.seed, options.retrieval, draws);
    if (calculated.state !== 'complete' || !calculated.monteCarlo?.completionDays) { skipped.push(candidate.issueKey); skippedDetails.push({ issueKey: candidate.issueKey, reason: 'counterfactual-unavailable' }); continue; }
    const p50 = calculated.monteCarlo.completionDays.p50Days;
    const deadlineProbability = calculated.monteCarlo.deadlineSuccessProbability;
    items.push({ issueKey: candidate.issueKey, baseline: baseOutcome,
      intervention: { label: `Reduce all ${candidate.issueKey} duration quantiles by ${reduction} business day(s)`, durationReductionDays: reduction, p50Days: p50, deadlineProbability },
      impact: { p50Days: p50 - baseOutcome.p50Days, deadlineProbabilityPoints: deadlineProbability === null || baseOutcome.deadlineProbability === null ? null : (deadlineProbability - baseOutcome.deadlineProbability) * 100 },
      critical: timing.get(candidate.issueKey)?.critical ?? false, slackDays: timing.get(candidate.issueKey)?.slackDays ?? null,
      jiraIssueId: options.issueIds?.[candidate.issueKey] ?? null, explanation: 'Common issue-keyed random samples; bounded one-day model intervention. This is sensitivity, not causal attribution.' });
    evaluated.push(candidate.issueKey);
  }
  items.sort((a, b) => (b.impact.deadlineProbabilityPoints ?? -Infinity) - (a.impact.deadlineProbabilityPoints ?? -Infinity) || a.impact.p50Days - b.impact.p50Days || lexical(a.issueKey, b.issueKey));
  const complete = skipped.length === 0;
  const completion = complete ? 'complete' : budgetExhausted ? 'budget-exhausted' : candidateLimitReached ? 'bounded-candidate-limit' : skippedDetails.some((item) => item.reason === 'duration-unavailable' || item.reason === 'counterfactual-unavailable') ? 'insufficient-evidence'
    : skippedDetails.some(item => item.reason === 'no-positive-uniform-reduction') ? 'inapplicable-intervention' : 'slack-threshold';
  return { state: complete ? 'complete' : candidates.length ? 'partial' : 'unavailable', result: { baseline: baseOutcome, items, method: 'Stable issue-keyed common random numbers; at most 20 critical/near-critical candidates; one-day duration reduction counterfactual; no causal or additive attribution.' }, evaluated, skipped: [...new Set(skipped)].sort(), skippedDetails: skippedDetails.sort((a, b) => lexical(a.issueKey, b.issueKey)), eligibleCount: candidates.length, completion, elapsedMs: now() - started };
}

export type ChaosScenarioId = 'key-engineer-absence' | 'upstream-api-delay' | 'critical-qa-regression' | 'mid-sprint-scope-creep' | 'review-bottleneck';
export interface ChaosAssumption { issueKeys: string[]; delayDays: number; rationale: string; source: 'explicit-user-assumption' }
export interface ChaosScenarioResult { id: ChaosScenarioId; state: 'computed' | 'insufficient-evidence' | 'invalid-input'; assumption: ChaosAssumption | null; affectedIssues: Array<{ issueKey: string; jiraIssueId: string | null; dependencies: string[] }>; baseline: { p50Days: number; p80Days: number; p95Days: number; deadlineProbability: number | null } | null; shocked: { p50Days: number; p80Days: number; p95Days: number; deadlineProbability: number | null } | null; deltas: { p50Days: number; p80Days: number; p95Days: number; deadlineProbabilityPoints: number | null } | null; recoveryProposals: Array<{ issueKey: string; basis: string; requiresHumanValidation: true }> }
const CHAOS_IDS: ChaosScenarioId[] = ['key-engineer-absence', 'upstream-api-delay', 'critical-qa-regression', 'mid-sprint-scope-creep', 'review-bottleneck'];

/** All shocks require explicit user assumptions; no staffing or capacity data is invented. */
export async function analyzeChaos(input: DecisionGraphInputV1, options: { seed: number; retrieval: QuantitativeAnalysisV1['retrieval']; baseline?: QuantitativeAnalysisV1; assumptions: Partial<Record<ChaosScenarioId, ChaosAssumption>>; issueIds?: Record<string, string>; budgetMs?: number }): Promise<BoundedAnalysis<{ scenarios: ChaosScenarioResult[]; note: string }>> {
  const started = now(); const budget = options.budgetMs ?? ANALYSIS_BUDGET_MS; const base = options.baseline ?? await calculate(input, options.seed, options.retrieval);
  if (base.state !== 'complete' || !base.monteCarlo?.completionDays) return { state: base.state === 'partial' ? 'unavailable' : base.state === 'insufficient-evidence' ? 'insufficient-evidence' : 'invalid-input', result: null, evaluated: [], skipped: CHAOS_IDS, completion: base.state === 'partial' ? 'unsupported-input' : 'insufficient-evidence', elapsedMs: now() - started };
  const baseline = { p50Days: base.monteCarlo.completionDays.p50Days, p80Days: base.monteCarlo.completionDays.p80Days, p95Days: base.monteCarlo.completionDays.p95Days, deadlineProbability: base.monteCarlo.deadlineSuccessProbability };
  const scenarios: ChaosScenarioResult[] = []; const evaluated: string[] = []; const skipped: string[] = [];
  for (const id of CHAOS_IDS) {
    const assumption = options.assumptions[id];
    if (!assumption) { scenarios.push({ id, state: 'insufficient-evidence', assumption: null, affectedIssues: [], baseline: null, shocked: null, deltas: null, recoveryProposals: [] }); continue; }
    if (now() - started >= budget) { skipped.push(id); continue; }
    if (assumption.source !== 'explicit-user-assumption' || !Number.isFinite(assumption.delayDays) || assumption.delayDays <= 0 || assumption.delayDays > 3650 || !Array.isArray(assumption.issueKeys) || !assumption.issueKeys.length || assumption.issueKeys.length > 20 || !assumption.rationale.trim() || assumption.issueKeys.some((key) => !input.durationsByIssue[key])) {
      scenarios.push({ id, state: 'invalid-input', assumption, affectedIssues: [], baseline, shocked: null, deltas: null, recoveryProposals: [] }); continue;
    }
    const shockedInput: DecisionGraphInputV1 = { ...input, durationsByIssue: { ...input.durationsByIssue } };
    for (const key of new Set(assumption.issueKeys)) {
      const duration = shockedInput.durationsByIssue[key];
      shockedInput.durationsByIssue[key] = { ...duration, optimisticDays: duration.optimisticDays + assumption.delayDays, mostLikelyDays: duration.mostLikelyDays + assumption.delayDays, pessimisticDays: duration.pessimisticDays + assumption.delayDays, assumptionId: `${duration.assumptionId}:shock:${id}` };
    }
    const shock = await calculate(shockedInput, options.seed, options.retrieval);
    if (shock.state !== 'complete' || !shock.monteCarlo?.completionDays) { scenarios.push({ id, state: 'invalid-input', assumption, affectedIssues: [], baseline, shocked: null, deltas: null, recoveryProposals: [] }); continue; }
    const result = shock.monteCarlo.completionDays;
    const affected = [...new Set(assumption.issueKeys)].sort().map((issueKey) => ({ issueKey, jiraIssueId: options.issueIds?.[issueKey] ?? null, dependencies: input.dependencies.filter((edge) => edge.predecessor === issueKey || edge.successor === issueKey).map((edge) => `${edge.predecessor} → ${edge.successor}`).sort() }));
    const criticalKeys = base.cpm?.state === 'computed' ? base.cpm.criticalPath : [];
    const recoveryProposals = criticalKeys.filter((key) => !assumption.issueKeys.includes(key)).slice(0, 3).map((issueKey) => ({ issueKey, basis: 'Critical-path issue in the live snapshot; consider a human-reviewed sequencing or duration intervention.', requiresHumanValidation: true as const }));
    scenarios.push({ id, state: 'computed', assumption, affectedIssues: affected, baseline, shocked: { p50Days: result.p50Days, p80Days: result.p80Days, p95Days: result.p95Days, deadlineProbability: shock.monteCarlo.deadlineSuccessProbability }, deltas: { p50Days: result.p50Days - baseline.p50Days, p80Days: result.p80Days - baseline.p80Days, p95Days: result.p95Days - baseline.p95Days, deadlineProbabilityPoints: baseline.deadlineProbability === null || shock.monteCarlo.deadlineSuccessProbability === null ? null : (shock.monteCarlo.deadlineSuccessProbability - baseline.deadlineProbability) * 100 }, recoveryProposals });
    evaluated.push(id);
  }
  const allDone = skipped.length === 0 && scenarios.every((scenario) => scenario.state === 'computed');
  const anyComputed = scenarios.some((scenario) => scenario.state === 'computed');
  return { state: allDone ? 'complete' : anyComputed || skipped.length ? 'partial' : 'unavailable', result: { scenarios, note: 'Read-only modeled shocks. Workforce, PR and capacity facts are not inferred. Assumptions are user-supplied; recovery proposals require human validation.' }, evaluated, skipped, completion: skipped.length ? 'budget-exhausted' : allDone ? 'complete' : 'insufficient-evidence', elapsedMs: now() - started };
}

export interface FeasibilityCertificate { state: 'proven-infeasible-under-explicit-lower-bounds' | 'feasible-bound-only' | 'not-proven' | 'invalid-input'; availableDeadlineDays: number | null; minimumPathDays: number | null; requiredRelaxationDays: number | null; criticalLowerBoundPath: string[]; arithmetic: string; assumptions: string[]; limitation: string }
/** Only explicitly supplied guaranteed lower bounds can produce a model-bounded proof. */
export function certifyFeasibility(input: DecisionGraphInputV1, guaranteedMinimumDays: Record<string, number> | null, availableDeadlineDays: number | null): FeasibilityCertificate {
  const fail = (limitation: string, state: 'not-proven' | 'invalid-input' = 'not-proven'): FeasibilityCertificate => ({ state, availableDeadlineDays, minimumPathDays: null, requiredRelaxationDays: null, criticalLowerBoundPath: [], arithmetic: 'No valid lower-bound calculation available.', assumptions: [], limitation });
  if (availableDeadlineDays === null) return fail('A non-negative available deadline capacity is required as an explicit input.');
  if (!Number.isFinite(availableDeadlineDays) || availableDeadlineDays < 0) return fail('Available deadline capacity is malformed or outside valid bounds.', 'invalid-input');
  if (!guaranteedMinimumDays) return fail('Explicit guaranteed per-issue minimum durations are required; ordinary Jira estimates are not guaranteed lower bounds.');
  const keys = input.issues.map((x) => x.issueKey).sort();
  if (typeof guaranteedMinimumDays !== 'object' || Array.isArray(guaranteedMinimumDays) || Object.keys(guaranteedMinimumDays).some((key) => !keys.includes(key))) return fail('Minimum-duration input must be an issue-keyed object within the retrieved issue set.', 'invalid-input');
  if (keys.some((key) => guaranteedMinimumDays[key] === undefined)) return fail('An explicit guaranteed minimum for every retrieved issue is required.');
  if (keys.some((key) => !Number.isFinite(guaranteedMinimumDays[key]) || guaranteedMinimumDays[key] < 0 || guaranteedMinimumDays[key] > 3650)) return fail('One or more explicit guaranteed minimums are malformed or outside valid bounds.', 'invalid-input');
  const outgoing = new Map(keys.map((key) => [key, [] as string[]])); const incoming = new Map(keys.map((key) => [key, [] as string[]]));
  for (const edge of input.dependencies) {
    if (edge.relation !== 'blocks') continue;
    if (!outgoing.has(edge.predecessor) || !incoming.has(edge.successor)) return fail('External blocking dependencies prevent a complete lower-bound proof.');
    outgoing.get(edge.predecessor)!.push(edge.successor); incoming.get(edge.successor)!.push(edge.predecessor);
  }
  const indegree = new Map(keys.map((key) => [key, incoming.get(key)!.length])); const queue = keys.filter((key) => indegree.get(key) === 0); const order: string[] = [];
  while (queue.length) { const key = queue.shift()!; order.push(key); for (const next of outgoing.get(key)!) { indegree.set(next, indegree.get(next)! - 1); if (indegree.get(next) === 0) queue.push(next); } }
  if (order.length !== keys.length) return fail('Cyclic dependencies invalidate a directed-path lower bound.');
  const dist = new Map<string, number>(); const prior = new Map<string, string>();
  for (const key of order) { const predecessor = incoming.get(key)!.sort().reduce((best, candidate) => (dist.get(candidate) ?? 0) > (dist.get(best) ?? -1) ? candidate : best, ''); dist.set(key, (predecessor ? dist.get(predecessor)! : 0) + guaranteedMinimumDays[key]); if (predecessor) prior.set(key, predecessor); }
  const end = [...keys].sort((a, b) => (dist.get(b)! - dist.get(a)!) || lexical(a, b))[0]; const path: string[] = []; let cursor = end; while (cursor) { path.unshift(cursor); cursor = prior.get(cursor) ?? ''; }
  const minimum = keys.length ? dist.get(end)! : 0; const relaxation = Math.max(0, minimum - availableDeadlineDays);
  return { state: relaxation > 0 ? 'proven-infeasible-under-explicit-lower-bounds' : 'feasible-bound-only', availableDeadlineDays, minimumPathDays: minimum, requiredRelaxationDays: relaxation, criticalLowerBoundPath: path, arithmetic: `${path.map((key) => guaranteedMinimumDays[key]).join(' + ') || '0'} = ${minimum}; capacity ${availableDeadlineDays}; relaxation ${relaxation}.`, assumptions: path.map((key) => `${key} minimum ${guaranteedMinimumDays[key]} business days (explicit user-declared guaranteed lower bound)`), limitation: 'This certificate is bounded to the supplied complete DAG and asserted hard lower bounds. It is not a global solver proof or a complete Minimal Unsatisfiable Core.' };
}

export interface MathReceiptV1 { schemaVersion: '1.0.0'; algorithmVersion: string; engineVersion: string; normalizedInput: { capturedAt: string; projectKeys: string[]; issueKeys: string[]; dependencies: DecisionGraphInputV1['dependencies']; durationsByIssue: DecisionGraphInputV1['durationsByIssue']; deadline: string | null; seed: number; runCount: 1000; calendar: string; percentileMethod: string }; graphSnapshotSha256: string; mathematicalResultHash: string; result: { state: string; cpm: QuantitativeAnalysisV1['cpm']; monteCarlo: QuantitativeAnalysisV1['monteCarlo'] } }
export async function createMathReceipt(input: DecisionGraphInputV1, analysis: QuantitativeAnalysisV1, seed: number): Promise<MathReceiptV1> {
  // Capture the normalized, deduplicated dependency graph actually consumed by CPM and simulation.
  const normalizedInput = { capturedAt: input.capturedAt, projectKeys: [...input.projectKeys].sort(), issueKeys: input.issues.map((x) => x.issueKey).sort(), dependencies: [...analysis.evidence.dependencies].sort((a, b) => lexical(canonicalJson(a), canonicalJson(b))), durationsByIssue: Object.fromEntries(Object.entries(input.durationsByIssue).sort(([a], [b]) => lexical(a, b))), deadline: input.deadline, seed: seed >>> 0, runCount: MONTE_CARLO_RUNS as 1000, calendar: 'UTC weekdays Monday-Friday; 8 hours/business day; no holidays', percentileMethod: 'nearest-rank ceil(p*n)-1' };
  const graphSnapshotSha256 = await sha256(canonicalJson({ issueKeys: normalizedInput.issueKeys, dependencies: normalizedInput.dependencies }));
  const result = { state: analysis.state, cpm: analysis.cpm, monteCarlo: analysis.monteCarlo };
  const mathematicalResultHash = await sha256(canonicalJson({ schemaVersion: '1.0.0', algorithmVersion: analysis.algorithmVersion, normalizedInput, graphSnapshotSha256, result }));
  return { schemaVersion: '1.0.0', algorithmVersion: PHASE3B_VERSION, engineVersion: analysis.algorithmVersion, normalizedInput, graphSnapshotSha256, mathematicalResultHash, result };
}

/** Verification checks hashes and recomputes the analysis; matching data does not prove evidence authenticity. */
export type MathReceiptVerification = { status: 'verified' | 'tampered' | 'invalid' | 'unsupported-version' | 'failed'; reason: string };

/** Validate the bounded wire shape before hashing or running the simulation. */
function validReceiptShape(value: unknown): value is MathReceiptV1 {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    const receipt = value as MathReceiptV1;
    if (new TextEncoder().encode(JSON.stringify(receipt)).byteLength > MAX_RECEIPT_BYTES) return false;
    const normalized = receipt.normalizedInput;
    if (!normalized || typeof normalized !== 'object' || !Array.isArray(normalized.projectKeys) || !Array.isArray(normalized.issueKeys) || !Array.isArray(normalized.dependencies) || !normalized.durationsByIssue || typeof normalized.durationsByIssue !== 'object' || Array.isArray(normalized.durationsByIssue)) return false;
    if (normalized.projectKeys.length < 1 || normalized.projectKeys.length > 5 || normalized.issueKeys.length < 1 || normalized.issueKeys.length > 1000 || normalized.dependencies.length > 12000 || Object.keys(normalized.durationsByIssue).length > 1000) return false;
    if (normalized.projectKeys.some((key) => typeof key !== 'string' || !/^[A-Z][A-Z0-9_]{0,49}$/.test(key)) || new Set(normalized.projectKeys).size !== normalized.projectKeys.length) return false;
    if (normalized.issueKeys.some((key) => typeof key !== 'string' || !/^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/.test(key)) || new Set(normalized.issueKeys).size !== normalized.issueKeys.length) return false;
    if (normalized.projectKeys.some((key, index) => index > 0 && lexical(normalized.projectKeys[index - 1], key) > 0) || normalized.issueKeys.some((key, index) => index > 0 && lexical(normalized.issueKeys[index - 1], key) > 0)) return false;
    if (normalized.issueKeys.some((key) => !normalized.projectKeys.includes(key.slice(0, key.lastIndexOf('-'))))) return false;
    if (normalized.dependencies.some((edge) => !edge || typeof edge !== 'object' || !normalized.issueKeys.includes(edge.predecessor) || !normalized.issueKeys.includes(edge.successor) || !['blocks', 'is-blocked-by', 'relates-to', 'duplicates', 'clones', 'other'].includes(edge.relation) || !['jira-issue-link', 'human-assumption'].includes(edge.source))) return false;
    if (normalized.dependencies.some((edge, index) => index > 0 && lexical(canonicalJson(normalized.dependencies[index - 1]), canonicalJson(edge)) > 0)) return false;
    const durationKeys = Object.keys(normalized.durationsByIssue);
    if (durationKeys.length !== normalized.issueKeys.length || durationKeys.some((key, index) => key !== normalized.issueKeys[index])) return false;
    if (Object.entries(normalized.durationsByIssue).some(([key, duration]) => !normalized.issueKeys.includes(key) || !duration || typeof duration !== 'object' || duration.kind !== 'triangular' || !['jira-original-estimate', 'human-estimate'].includes(duration.source) || typeof duration.assumptionId !== 'string' || !duration.assumptionId.length || duration.assumptionId.length > 160 || ![duration.optimisticDays, duration.mostLikelyDays, duration.pessimisticDays].every((n) => Number.isFinite(n) && n >= 0 && n <= 3650) || duration.optimisticDays > duration.mostLikelyDays || duration.mostLikelyDays > duration.pessimisticDays)) return false;
    if (durationKeys.some((key, index) => index > 0 && lexical(durationKeys[index - 1], key) > 0)) return false;
    const canonicalUtc = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
    if (!canonicalUtc(normalized.capturedAt) || typeof normalized.seed !== 'number' || !Number.isSafeInteger(normalized.seed) || normalized.seed < 0 || normalized.seed > 0xffffffff) return false;
    if (normalized.deadline !== null && !canonicalUtc(normalized.deadline)) return false;
    if (!/^[a-f0-9]{64}$/.test(receipt.graphSnapshotSha256) || !/^[a-f0-9]{64}$/.test(receipt.mathematicalResultHash) || !receipt.result || typeof receipt.result !== 'object') return false;
    return true;
  } catch { return false; }
}

export async function verifyMathReceipt(receipt: unknown, retrieval: QuantitativeAnalysisV1['retrieval'], authorizedIssueKeys?: string[], authorizedProjectKeys?: string[]): Promise<MathReceiptVerification> {
  try {
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return { status: 'invalid', reason: 'Receipt must be a JSON object.' };
    const candidate = receipt as Partial<MathReceiptV1>;
    if (typeof candidate.schemaVersion !== 'string' || typeof candidate.algorithmVersion !== 'string' || typeof candidate.engineVersion !== 'string' || !candidate.normalizedInput || typeof candidate.normalizedInput.runCount !== 'number') return { status: 'invalid', reason: 'Receipt is missing required version or normalized-input fields.' };
    if (candidate.schemaVersion !== '1.0.0' || candidate.algorithmVersion !== PHASE3B_VERSION || (candidate.engineVersion !== ALGORITHM_VERSION && candidate.engineVersion !== LEGACY_ALGORITHM_VERSION) || candidate.normalizedInput?.runCount !== MONTE_CARLO_RUNS) return { status: 'unsupported-version', reason: 'Receipt schema, algorithm or simulation version is not supported.' };
    if (!validReceiptShape(receipt)) return { status: 'invalid', reason: 'Receipt structure is malformed or exceeds supported bounds.' };
    if (retrieval.state !== 'complete') return { status: 'failed', reason: 'Current Jira retrieval is partial; authorization scope cannot be checked completely.' };
    const validReceipt = receipt;
    const keys = [...validReceipt.normalizedInput.issueKeys].sort();
    if (authorizedIssueKeys && keys.some((key) => !authorizedIssueKeys.includes(key))) return { status: 'failed', reason: 'Receipt contains issues outside the current authorized Jira snapshot.' };
    if (authorizedProjectKeys && validReceipt.normalizedInput.projectKeys.some((key) => !authorizedProjectKeys.includes(key))) return { status: 'failed', reason: 'Receipt contains projects outside the current authorized selection.' };
    const input: DecisionGraphInputV1 = { schemaVersion: '1.0.0', tenantSnapshotId: 'receipt-verification', capturedAt: validReceipt.normalizedInput.capturedAt, projectKeys: validReceipt.normalizedInput.projectKeys, issues: keys.map((issueKey) => ({ issueKey, projectKey: issueKey.slice(0, issueKey.lastIndexOf('-')), summary: '', status: '', statusCategory: 'unknown', priority: null, dueDate: null, updatedAt: null, provenance: { state: 'unavailable', source: 'jira', fetchedAt: validReceipt.normalizedInput.capturedAt, code: 'UPSTREAM_ERROR', retryable: false } })), dependencies: validReceipt.normalizedInput.dependencies, durationsByIssue: validReceipt.normalizedInput.durationsByIssue, deadline: validReceipt.normalizedInput.deadline };
    const graphHash = await sha256(canonicalJson({ issueKeys: keys, dependencies: [...input.dependencies].sort((a, b) => lexical(canonicalJson(a), canonicalJson(b))) }));
    if (graphHash !== validReceipt.graphSnapshotSha256) return { status: 'tampered', reason: 'Graph snapshot SHA-256 does not match the canonical issue and dependency input.' };
    const recomputed = await analyzeGraph(input, { seed: validReceipt.normalizedInput.seed, retrieval, evidence: evidenceFor(input), version: candidate.engineVersion });
    const result = { state: recomputed.state, cpm: recomputed.cpm, monteCarlo: recomputed.monteCarlo };
    if (canonicalJson(result) !== canonicalJson(validReceipt.result)) return { status: 'tampered', reason: 'Canonical mathematical input hash or deterministic recomputed CPM/Monte Carlo results differ from the receipt.' };
    const mathHash = await sha256(canonicalJson({ schemaVersion: validReceipt.schemaVersion, algorithmVersion: validReceipt.engineVersion, normalizedInput: validReceipt.normalizedInput, graphSnapshotSha256: graphHash, result }));
    return mathHash === validReceipt.mathematicalResultHash ? { status: 'verified', reason: 'Canonical input and result hashes match; algorithm versions and deterministic recomputation verified. This does not authenticate the source evidence.' } : { status: 'tampered', reason: 'Mathematical result SHA-256 does not match the canonical receipt.' };
  } catch { return { status: 'invalid', reason: 'Receipt verification failed safely; its fields are malformed or outside supported bounds.' }; }
}
