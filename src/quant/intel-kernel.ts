/**
 * Advanced Decision Intelligence: shared kernel.
 *
 * Everything in the intelligence modules is built on three things that already exist:
 *   - the optimizer's own graph surgery and seeded simulation (phase4a.ts),
 *   - the symbolic policy core that decides whether a plan is ELIGIBLE (symbolic.ts, policy-review.ts),
 *   - the overlap rule: a dependency may be removed only when a person recorded why (gate.ts).
 * This file adds no new mathematics. It evaluates a set of changes the same way the optimizer does, applies the
 * limits a person declared (capacity, number of changes, evidence), and keeps every answer inspectable.
 *
 * Nothing here executes anything, writes to Jira, or approves a plan.
 */
import type { DecisionGraphInputV1 } from './contracts';
import { canonicalJson, sha256 } from './engine.js';
import { unconfirmedLinks, type ConfirmedOverlap } from './gate.js';
import { applyChange, makeSimulator, newSampleCache, prepareGraph, sampleCacheFor, sortedSamples, summarizeSamples, withDurations, type Intervention, type Phase4ARequest, type PolicyV1, type PreparedGraph, type SampleCache, type SingleIntervention } from './phase4a.js';
import { reviewPlans, type PolicyReview } from './policy-review.js';

export const INTELLIGENCE_VERSION = 'king-intelligence.1.1.0';
/**
 * 1.0.0 is kept so that a passport made with it can still be recomputed. The mathematics of both versions is the same.
 * 1.1.0 changed wording only (why the engine abstained) and the evidence rubric (single-value estimates are named and capped).
 */
export const LEGACY_INTELLIGENCE_VERSION = 'king-intelligence.1.0.0';
export type IntelligenceVersion = typeof INTELLIGENCE_VERSION | typeof LEGACY_INTELLIGENCE_VERSION;
export const isIntelligenceVersion = (value: unknown): value is IntelligenceVersion => value === INTELLIGENCE_VERSION || value === LEGACY_INTELLIGENCE_VERSION;
export const INTEL_LIMITS = { pool: 8, setSize: 3, issues: 200, candidatesDays: 30, deadlineDays: 365, resultPlans: 12 } as const;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
const lex = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export type ScopeClass = 'mandatory' | 'optional' | 'unclassified';
export type EvidenceSource = 'jira-original-estimate' | 'human-estimate' | 'missing' | 'synthetic-scenario';
export type Objective = 'least-change' | 'max-chance';

/** What a person declares about the resources and evidence a plan may rely on. A null limit means "not limited", and is shown as such. */
export interface Constraints {
  /** The limits every plan must meet. The same object the optimizer and the symbolic core already use. */
  policy: PolicyV1;
  resources: { reductionDaysBudget: number | null; maxChanges: number | null; maxDeadlineMoveDays: number | null };
  /** When true, a change may name only issues whose duration comes from a Jira estimate and not from an assumption. */
  evidence: { requireMeasuredEstimates: boolean };
  confirmedOverlaps: ConfirmedOverlap[];
}

/** The graph as the mathematical receipt stores it, plus the issues that are already done. */
export interface GraphData {
  capturedAt: string; issueKeys: string[]; doneKeys: string[];
  dependencies: DecisionGraphInputV1['dependencies']; durationsByIssue: DecisionGraphInputV1['durationsByIssue']; deadline: string | null;
}

export interface IntelligenceInput {
  graph: GraphData; seed: number;
  scope: Record<string, ScopeClass>;
  /** The explicit pool of changes the search may combine. At most 8. */
  candidates: SingleIntervention[];
  maxSetSize: 1 | 2 | 3;
  objective: Objective;
  constraints: Constraints;
  evidenceSources: Record<string, EvidenceSource>;
  /** Issues on the critical path of the most-likely schedule. Used for evidence confidence and stress scenarios. */
  criticalKeys: string[];
  retrievalState: 'complete' | 'partial';
  live: boolean;
  /** An explicit utility, if the person gave one. Without it, information is valued in probability of meeting the date only. */
  utility: { deadlineSuccess: number; completionDayPenalty: number; retainedIssue: number } | null;
}

export interface PlanSummary {
  id: string; label: string; changes: string[]; changeCount: number; deadlineMoveDays: number; reductionDays: number; deferredCount: number;
  meanDays: number; p50Days: number; p80Days: number;
  /** Chance of meeting the original date. Comparable across plans, including plans that move the date. */
  chanceOriginal: number | null;
  /** Chance of meeting the date the plan itself uses. */
  chancePlan: number | null;
}
export interface PlanEval extends PlanSummary {
  parts: SingleIntervention[]; refused: string | null;
  // The shape the symbolic core reads (the same fields the optimizer produces).
  intervention: Intervention | null; affectedIssues: Array<{ issueKey: string; jiraIssueId: null }>;
  outcome: ReturnType<typeof summarizeSamples>; originalDeadlineProbability: number | null; adjustedDeadlineProbability: number | null;
  scopeRetained: number; scopeRetention: number; overtimeDays: number; costImpact: number | null; violations: string[];
  completion: Float64Array | null; deadline: number | null;
}

export const labelOf = (part: SingleIntervention): string => {
  switch (part.kind) {
    case 'reduce-duration': return `Shorten ${part.issueKey} by ${part.days} day${part.days === 1 ? '' : 's'}`;
    case 'unblock-dependency': return `Let ${part.successor} start without waiting for ${part.predecessor}`;
    case 'adjust-deadline': return `Move the deadline by ${part.businessDays} business day${part.businessDays === 1 ? '' : 's'}`;
    case 'defer-scope': return `Defer ${part.issueKeys.join(', ')}`;
    case 'resource-reallocation': return `Reallocate ${part.days} day(s) to ${part.issueKey}`;
  }
};
const partKey = (part: SingleIntervention): string => { const { rationale: _r, ...rest } = part; return canonicalJson(rest); };
export const withoutRationale = partKey;
const RATIONALE = 'Modeled change. The people doing the work must confirm it is possible.';

/** Build the graph input the optimizer reads. Snapshots are minimal: the math uses only keys, links, durations and dates. */
export function graphInputOf(graph: GraphData): DecisionGraphInputV1 {
  const done = new Set(graph.doneKeys);
  return {
    schemaVersion: '1.0.0', tenantSnapshotId: 'intelligence', capturedAt: graph.capturedAt, projectKeys: [...new Set(graph.issueKeys.map((key) => key.slice(0, key.lastIndexOf('-'))))].sort(),
    issues: graph.issueKeys.map((issueKey) => ({ issueKey, projectKey: issueKey.slice(0, issueKey.lastIndexOf('-')), summary: '', status: '', statusCategory: done.has(issueKey) ? 'done' as const : 'indeterminate' as const, priority: null, dueDate: null, updatedAt: null, provenance: { state: 'synthetic' as const, source: 'bundled-scenario' as const, scenarioId: 'intelligence' } })),
    dependencies: graph.dependencies, durationsByIssue: graph.durationsByIssue, deadline: graph.deadline,
  };
}

/** Returns a problem in plain words, or null. Untrusted input never reaches the math without passing this. */
export function validateIntelligenceInput(input: unknown): string | null {
  const bad = (message: string) => message;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return bad('The request is not an object.');
  const value = input as IntelligenceInput; const { graph, constraints } = value;
  if (!graph || typeof graph !== 'object' || !Array.isArray(graph.issueKeys) || !Array.isArray(graph.dependencies) || !graph.durationsByIssue || typeof graph.durationsByIssue !== 'object' || !Array.isArray(graph.doneKeys)) return bad('The graph is incomplete.');
  if (graph.issueKeys.length < 1 || graph.issueKeys.length > INTEL_LIMITS.issues) return bad(`The graph must hold between 1 and ${INTEL_LIMITS.issues} issues.`);
  if (graph.issueKeys.some((key) => typeof key !== 'string' || !ISSUE_KEY.test(key)) || new Set(graph.issueKeys).size !== graph.issueKeys.length) return bad('Issue keys must be distinct Jira keys.');
  const keys = new Set(graph.issueKeys);
  if (!Number.isFinite(Date.parse(graph.capturedAt)) || (graph.deadline !== null && !Number.isFinite(Date.parse(graph.deadline as string)))) return bad('A date is not readable.');
  if (graph.doneKeys.some((key) => !keys.has(key))) return bad('A done issue is not in the graph.');
  if (Object.keys(graph.durationsByIssue).some((key) => !keys.has(key)) || graph.issueKeys.some((key) => !Object.hasOwn(graph.durationsByIssue, key))) return bad('Every issue needs exactly one duration.');
  for (const key of graph.issueKeys) {
    const d = graph.durationsByIssue[key];
    if (!d || d.kind !== 'triangular' || ![d.optimisticDays, d.mostLikelyDays, d.pessimisticDays].every(finite) || d.optimisticDays < 0 || d.optimisticDays > d.mostLikelyDays || d.mostLikelyDays > d.pessimisticDays || d.pessimisticDays > 3650) return bad(`The duration of ${key} is not usable.`);
  }
  if (graph.dependencies.some((edge) => !edge || !keys.has(edge.predecessor) || !keys.has(edge.successor) || edge.predecessor === edge.successor)) return bad('A dependency names an unknown issue.');
  // Only "blocks" links delay work in the model. Any other relation would be silently ignored, so it is refused instead.
  if (graph.dependencies.some((edge) => edge.relation !== 'blocks')) return bad('Only "blocks" dependencies are supported.');
  if (!Number.isSafeInteger(value.seed) || value.seed < 0 || value.seed > 0xffffffff) return bad('The seed is not valid.');
  if (!['least-change', 'max-chance'].includes(value.objective) || ![1, 2, 3].includes(value.maxSetSize)) return bad('The objective or search size is not supported.');
  if (!value.scope || typeof value.scope !== 'object' || Object.keys(value.scope).some((key) => !keys.has(key) || !['mandatory', 'optional', 'unclassified'].includes(value.scope[key])) || graph.issueKeys.some((key) => !Object.hasOwn(value.scope, key))) return bad('Every issue needs a scope label.');
  if (!value.evidenceSources || typeof value.evidenceSources !== 'object' || Object.keys(value.evidenceSources).some((key) => !keys.has(key))) return bad('Evidence sources must belong to this graph.');
  if (!Array.isArray(value.criticalKeys) || value.criticalKeys.some((key) => !keys.has(key))) return bad('Critical issues must belong to this graph.');
  if (!['complete', 'partial'].includes(value.retrievalState) || typeof value.live !== 'boolean') return bad('The retrieval state is not valid.');
  if (!Array.isArray(value.candidates) || value.candidates.length > INTEL_LIMITS.pool) return bad(`At most ${INTEL_LIMITS.pool} candidate changes can be combined.`);
  const seen = new Set<string>();
  for (const part of value.candidates) {
    if (!part || typeof part !== 'object') return bad('A candidate change is malformed.');
    const known = (key: unknown): key is string => typeof key === 'string' && keys.has(key);
    const ok = part.kind === 'reduce-duration' ? known(part.issueKey) && finite(part.days) && part.days > 0 && part.days <= INTEL_LIMITS.candidatesDays
      : part.kind === 'unblock-dependency' ? known(part.predecessor) && known(part.successor) && graph.dependencies.some((edge) => edge.predecessor === part.predecessor && edge.successor === part.successor)
        : part.kind === 'adjust-deadline' ? Number.isInteger(part.businessDays) && part.businessDays >= 1 && part.businessDays <= INTEL_LIMITS.deadlineDays
          : part.kind === 'defer-scope' ? Array.isArray(part.issueKeys) && part.issueKeys.length >= 1 && part.issueKeys.length <= 12 && part.issueKeys.every(known) && new Set(part.issueKeys).size === part.issueKeys.length : false;
    if (!ok) return bad('A candidate change is not supported or does not match this graph.');
    const id = partKey(part); if (seen.has(id)) return bad('A candidate change is listed twice.'); seen.add(id);
  }
  if (!constraints || typeof constraints !== 'object' || !constraints.policy || constraints.policy.schemaVersion !== '1.0.0' || !constraints.resources || !constraints.evidence || !Array.isArray(constraints.confirmedOverlaps)) return bad('The constraints are incomplete.');
  const { policy, resources } = constraints;
  if (policy.minDeadlineProbability !== null && (!finite(policy.minDeadlineProbability) || policy.minDeadlineProbability < 0 || policy.minDeadlineProbability > 1)) return bad('The required chance must be between 0 and 1.');
  for (const limit of [resources.reductionDaysBudget, resources.maxChanges, resources.maxDeadlineMoveDays]) if (limit !== null && (!finite(limit) || limit < 0 || limit > 10_000)) return bad('A resource limit is not valid.');
  if (typeof constraints.evidence.requireMeasuredEstimates !== 'boolean') return bad('The evidence requirement is not valid.');
  if (value.utility !== null && (!value.utility || !finite(value.utility.deadlineSuccess) || !finite(value.utility.completionDayPenalty) || !finite(value.utility.retainedIssue) || value.utility.completionDayPenalty < 0)) return bad('The utility is not valid.');
  return null;
}

/** The evaluation kernel for one graph and one seed. */
export interface Kernel {
  prepared: PreparedGraph; baseDeadline: number | null; issueCount: number; cache: SampleCache;
  evaluate(parts: SingleIntervention[], id: string): PlanEval;
  /** The same graph under a stress: other estimates, another date, or both. Null when those estimates cannot be used. */
  stressed(durationsByIssue: DecisionGraphInputV1['durationsByIssue'] | null, deadlineShift: number): Kernel | null;
}

/** `guard` runs before each plan. It can stop the work by throwing. It can never change a result. */
export function makeKernel(graphInput: DecisionGraphInputV1, seed: number, scope: Record<string, ScopeClass>, deadlineShift = 0, guard?: () => void): Kernel | null {
  const prepared = prepareGraph(graphInput); if (!prepared) return null;
  const cache = sampleCacheFor(graphInput);
  return kernelOf(prepared, seed, scope, deadlineShift, cache, makeSimulator(prepared, seed, cache), guard);
}

function kernelOf(prepared: PreparedGraph, seed: number, scope: Record<string, ScopeClass>, deadlineShift: number, cache: SampleCache, simulate: ReturnType<typeof makeSimulator>, guard?: () => void): Kernel {
  const issueCount = prepared.keys.length;
  const baseDeadline = prepared.deadlineDays === null ? null : Math.max(0, prepared.deadlineDays + deadlineShift);
  const request = { schemaVersion: '1.0.0', seed, retrievalState: 'complete', scopeClassifications: scope, interventions: [], maxOvertimeDays: 0, deadlinePriority: 0.6, scopePriority: 0.2 } as Phase4ARequest;
  return {
    prepared, baseDeadline, issueCount, cache,
    stressed(durationsByIssue, shift) {
      // Only the date moves: the schedule is the same, so the simulated base is shared.
      if (!durationsByIssue) return kernelOf(prepared, seed, scope, shift, cache, simulate, guard);
      const graph = withDurations(prepared, durationsByIssue); if (!graph) return null;
      // Uniform draws depend on the seed and the issue only, so the stress uses the same ones.
      const own = newSampleCache(cache); return kernelOf(graph, seed, scope, shift, own, makeSimulator(graph, seed, own), guard);
    },
    evaluate(parts, id) {
      guard?.();
      const intervention: Intervention | null = parts.length === 0 ? null : parts.length === 1 ? parts[0] : { kind: 'combined', interventions: parts, rationale: RATIONALE };
      const applied = intervention ? applyChange(prepared, intervention, request) : { graph: prepared, affected: [] as string[], violations: [] as string[], scopeRetained: issueCount, overtimeDays: 0, costImpact: null as number | null };
      const moves = parts.reduce((sum, part) => sum + (part.kind === 'adjust-deadline' ? part.businessDays : 0), 0);
      const reduction = parts.reduce((sum, part) => sum + (part.kind === 'reduce-duration' ? part.days : 0), 0);
      const deferred = parts.reduce((sum, part) => sum + (part.kind === 'defer-scope' ? part.issueKeys.length : 0), 0);
      const base: Omit<PlanEval, 'meanDays' | 'p50Days' | 'p80Days' | 'chanceOriginal' | 'chancePlan' | 'outcome' | 'originalDeadlineProbability' | 'adjustedDeadlineProbability' | 'completion' | 'deadline'> = {
        id, label: parts.length ? parts.map(labelOf).join(' + ') : 'No change', changes: parts.map(labelOf), changeCount: parts.length, deadlineMoveDays: moves, reductionDays: reduction, deferredCount: deferred,
        parts, refused: applied.violations.length ? applied.violations[0] : null, intervention, affectedIssues: applied.affected.map((issueKey) => ({ issueKey, jiraIssueId: null })),
        scopeRetained: applied.scopeRetained, scopeRetention: applied.scopeRetained / issueCount, overtimeDays: applied.overtimeDays, costImpact: applied.costImpact, violations: applied.violations,
      };
      if (applied.violations.length) {
        const empty = { meanDays: NaN, p50Days: NaN, p80Days: NaN, p95Days: NaN, deadlineProbability: null };
        return { ...base, meanDays: NaN, p50Days: NaN, p80Days: NaN, chanceOriginal: null, chancePlan: null, outcome: empty, originalDeadlineProbability: null, adjustedDeadlineProbability: null, completion: null, deadline: baseDeadline };
      }
      const completion = simulate(applied.graph); const sorted = sortedSamples(completion);
      const deadline = baseDeadline === null ? null : baseDeadline + moves;
      const outcome = sorted.summary(deadline); const original = sorted.summary(baseDeadline);
      return { ...base, meanDays: outcome.meanDays, p50Days: outcome.p50Days, p80Days: outcome.p80Days, chanceOriginal: original.deadlineProbability, chancePlan: outcome.deadlineProbability, outcome, originalDeadlineProbability: original.deadlineProbability, adjustedDeadlineProbability: outcome.deadlineProbability, completion, deadline };
    },
  };
}

/** Every subset of the pool of size 0..max, in a fixed order, so the same input always yields the same plan numbering. */
export function* subsetsOf<T>(items: T[], max: number): Generator<T[]> {
  const pick = function* (start: number, size: number, chosen: T[]): Generator<T[]> {
    if (chosen.length === size) { yield [...chosen]; return; }
    for (let index = start; index < items.length; index++) { chosen.push(items[index]); yield* pick(index + 1, size, chosen); chosen.pop(); }
  };
  for (let size = 0; size <= max; size++) yield* pick(0, size, []);
}

/** Order candidates canonically, so the input order never changes the answer. */
export const orderedPool = (pool: SingleIntervention[]): SingleIntervention[] => [...pool].sort((a, b) => lex(partKey(a), partKey(b)));

const SIZE_TOLERANCE = 1e-9;
/** Plain reasons a plan may not be used, from the limits the person declared. Empty means every limit is met. */
export function limitReasons(plan: PlanEval, constraints: Constraints, sources: Record<string, EvidenceSource>): string[] {
  const reasons: string[] = []; const { resources, evidence } = constraints;
  if (resources.maxChanges !== null && plan.changeCount > resources.maxChanges) reasons.push(`It makes ${plan.changeCount} changes and the limit is ${resources.maxChanges}.`);
  if (resources.reductionDaysBudget !== null && plan.reductionDays > resources.reductionDaysBudget + SIZE_TOLERANCE) reasons.push(`It needs ${plan.reductionDays} days of faster work and the capacity is ${resources.reductionDaysBudget}.`);
  if (resources.maxDeadlineMoveDays !== null && plan.deadlineMoveDays > resources.maxDeadlineMoveDays) reasons.push(`It moves the date by ${plan.deadlineMoveDays} days and the limit is ${resources.maxDeadlineMoveDays}.`);
  if (evidence.requireMeasuredEstimates) {
    const named = plan.parts.flatMap((part) => part.kind === 'reduce-duration' ? [part.issueKey] : part.kind === 'unblock-dependency' ? [part.predecessor, part.successor] : []);
    const unmeasured = [...new Set(named)].filter((key) => sources[key] !== 'jira-original-estimate').sort();
    if (unmeasured.length) reasons.push(`The duration of ${unmeasured.join(', ')} is assumed, not taken from a Jira estimate.`);
  }
  if (plan.refused) reasons.push(plan.refused);
  return reasons;
}

/** Titles of the rules that withheld a plan, in the order the symbolic core ranks them. */
export function withheldTitles(review: PolicyReview, planId: string): string[] {
  return titlesOf(ruleTitles(review), review.plans.find((item) => item.id === planId));
}
const ruleTitles = (review: PolicyReview) => new Map(review.policies.flatMap((policy) => policy.rules.map((rule) => [rule.id, rule.title] as const)));
const titlesOf = (rules: ReturnType<typeof ruleTitles>, entry: PolicyReview['plans'][number] | undefined) => (entry?.withheldBy ?? []).map((id) => `Rule not met: ${rules.get(id) ?? id}`);

export interface Judged { plan: PlanEval; eligible: boolean; reasons: string[]; needsConfirmation: boolean }

/** Judge plans with the symbolic core first and then with the declared limits. A plan is eligible only when both agree. */
export async function judgePlans(plans: PlanEval[], input: IntelligenceInput, confirmed: ConfirmedOverlap[] = input.constraints.confirmedOverlaps): Promise<{ judged: Judged[]; review: PolicyReview }> {
  const review = await reviewPlans({ plans, policy: input.constraints.policy, gate: null, confirmed, scope: input.scope, retrievalState: input.retrievalState, live: input.live, ageHours: input.live ? 0 : null });
  const rules = ruleTitles(review); const entries = new Map(review.plans.map((item) => [item.id, item] as const));
  const judged = plans.map((plan): Judged => {
    const entry = entries.get(plan.id);
    const reasons = [...(entry && entry.eligibility !== 'ELIGIBLE' ? titlesOf(rules, entry) : []), ...limitReasons(plan, input.constraints, input.evidenceSources)];
    const links = unconfirmedLinks(plan.intervention, confirmed);
    return { plan, eligible: plan.refused === null && entry?.eligibility === 'ELIGIBLE' && reasons.length === 0 && links.length === 0, reasons: [...new Set(reasons)], needsConfirmation: links.length > 0 };
  });
  return { judged, review };
}

const objectiveKey = (a: PlanEval, b: PlanEval, objective: Objective): number => {
  const chance = (b.chanceOriginal ?? 0) - (a.chanceOriginal ?? 0);
  if (objective === 'max-chance') return chance || a.changeCount - b.changeCount || a.deadlineMoveDays - b.deadlineMoveDays || a.p80Days - b.p80Days || lex(a.id, b.id);
  // Ask the team for as little as possible: no date move, then fewest changes, then least extra capacity, then least deferred scope.
  return a.deadlineMoveDays - b.deadlineMoveDays || a.changeCount - b.changeCount || a.reductionDays - b.reductionDays || a.deferredCount - b.deferredCount || chance || a.p80Days - b.p80Days || lex(a.id, b.id);
};
export const rankPlans = (plans: PlanEval[], objective: Objective): PlanEval[] => [...plans].sort((a, b) => objectiveKey(a, b, objective));

/** The record kept about a plan. It holds no draws, so a result stays small and serializable. */
export const summaryOf = (plan: PlanEval): PlanSummary => ({
  id: plan.id, label: plan.label, changes: plan.changes, changeCount: plan.changeCount, deadlineMoveDays: plan.deadlineMoveDays, reductionDays: plan.reductionDays, deferredCount: plan.deferredCount,
  meanDays: round(plan.meanDays), p50Days: round(plan.p50Days), p80Days: round(plan.p80Days), chanceOriginal: plan.chanceOriginal, chancePlan: plan.chancePlan,
});
export function round(value: number): number { return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : value; }

/** A binomial 95% half-width for a chance estimated from n seeded runs. It is sampling error only, not model error. */
export const samplingHalfWidth = (chance: number, runs = 1000): number => 1.96 * Math.sqrt(Math.max(0, chance * (1 - chance)) / runs);

export async function digestOf(value: unknown): Promise<string> { return sha256(canonicalJson(value)); }
