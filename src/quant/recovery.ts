/**
 * Release recovery planner.
 *
 * It adds no new scoring. It turns evidence the engine already produced into
 * bounded proposals, then hands them to the existing policy-aware optimizer:
 *
 *   baseline forecast -> sensitivity ranking -> candidate proposals -> optimizer
 *
 * Every candidate is a "what if the team could do this" case. The engine can
 * say what it would change, but only a person can say whether it is possible.
 */
import type { DecisionGraphInputV1, QuantitativeAnalysisV1 } from './contracts';
import { analyzeCriticality, type CriticalityResult } from './criticality.js';
import { analyzeSensitivity, type BoundedAnalysis, type SensitivityItem } from './phase3b.js';
import type { CombinedSearch } from './combined';
import type { ConfirmedOverlap, OverlapGate } from './gate';
import type { PolicyReview } from './policy-review';
import { MAX_COMBINED_PARTS, type Intervention, type Phase4ARequest, type SingleIntervention } from './phase4a.js';

export const RECOVERY_VERSION = 'king-recovery.1.0.0';
// Four kinds of proposal share the optimizer's limit of 12 candidates.
const LIMITS = { duration: 4, dependency: 3, deadline: 1, scope: 4 };

export interface RecoveryOptions {
  /** Deadline probability the plan must reach, 0 to 1. Null applies no target. */
  targetProbability: number | null;
  /** Business days to take off one task. 0 leaves this option out. */
  shortenDays: number;
  /** Consider starting critical work before its blocker finishes. */
  allowParallel: boolean;
  /** Business days to move the deadline. 0 leaves this option out. */
  extendDeadlineDays: number;
  /** Issues the user declared optional. Nothing else may be deferred. */
  optionalIssueKeys: string[];
  requiredApproval: 'human' | 'dual';
  /** Also simulate combinations of the tested changes. Absent means no. */
  combineChanges?: boolean;
  /**
   * Links the user says can overlap, each with a reason. A plan that removes any
   * other link is tested and shown, but never recommended or proposed.
   */
  confirmedOverlaps?: ConfirmedOverlap[];
}
export interface RecoveryPlan {
  algorithmVersion: string;
  options: RecoveryOptions;
  candidates: Array<{ id: string; basis: string }>;
  excludedDoneIssues: number;
  sensitivity: BoundedAnalysis<{ baseline: SensitivityItem['baseline']; items: SensitivityItem[]; method: string }>;
  criticality: CriticalityResult;
  combined?: CombinedSearch;
  /** What may be recommended, after links without recorded evidence are held back. */
  gate?: OverlapGate;
  /**
   * Every tested plan checked against the rules in force. It can withhold a plan, never add one.
   * The server sends it in the packed form, so read it through unpackReview.
   */
  policy?: PolicyReview;
}

/** Check untrusted options. Returns null when anything is missing or out of bounds. */
export function parseRecoveryOptions(value: unknown): RecoveryOptions | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const options = value as RecoveryOptions;
  const within = (number: unknown, maximum: number): number is number => typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= maximum;
  if (options.targetProbability !== null && !within(options.targetProbability, 1)) return null;
  if (!within(options.shortenDays, 30) || !within(options.extendDeadlineDays, 365) || !Number.isInteger(options.extendDeadlineDays)) return null;
  if (typeof options.allowParallel !== 'boolean' || !['human', 'dual'].includes(options.requiredApproval)) return null;
  if (options.combineChanges !== undefined && typeof options.combineChanges !== 'boolean') return null;
  const keys = options.optionalIssueKeys;
  if (!Array.isArray(keys) || keys.length > 1000 || keys.some((key) => typeof key !== 'string') || new Set(keys).size !== keys.length) return null;
  const confirmed = options.confirmedOverlaps === undefined ? [] : parseOverlaps(options.confirmedOverlaps);
  if (confirmed === null) return null;
  if (!options.shortenDays && !options.allowParallel && !options.extendDeadlineDays && !keys.length) return null;
  // Copy known fields only, so no other client value travels further.
  return { targetProbability: options.targetProbability, shortenDays: options.shortenDays, allowParallel: options.allowParallel, extendDeadlineDays: options.extendDeadlineDays, optionalIssueKeys: [...keys].sort(), requiredApproval: options.requiredApproval, ...(options.combineChanges ? { combineChanges: true } : {}), ...(confirmed.length ? { confirmedOverlaps: confirmed } : {}) };
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
export const OVERLAP_EVIDENCE = { minimum: 10, maximum: 300, links: 12 };

/** A bare tick is not evidence, so each link needs a short written reason. */
function parseOverlaps(value: unknown): ConfirmedOverlap[] | null {
  if (!Array.isArray(value) || value.length > OVERLAP_EVIDENCE.links) return null;
  const seen = new Set<string>(); const result: ConfirmedOverlap[] = [];
  for (const item of value as Array<Partial<ConfirmedOverlap> | null>) {
    if (!item || typeof item !== 'object' || typeof item.predecessor !== 'string' || typeof item.successor !== 'string' || typeof item.evidence !== 'string') return null;
    // Control characters have no place in a one-line reason shown to an approver.
    const evidence = item.evidence.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(); const id = `${item.predecessor} ${item.successor}`;
    if (!ISSUE_KEY.test(item.predecessor) || !ISSUE_KEY.test(item.successor) || seen.has(id) || evidence.length < OVERLAP_EVIDENCE.minimum || evidence.length > OVERLAP_EVIDENCE.maximum) return null;
    seen.add(id); result.push({ predecessor: item.predecessor, successor: item.successor, evidence });
  }
  return result.sort((a, b) => `${a.predecessor} ${a.successor}` < `${b.predecessor} ${b.successor}` ? -1 : 1);
}

/**
 * Copy one untrusted change, keeping known fields only. The text is written here,
 * so a saved proposal never carries wording supplied by a client. Whether the
 * issues and links exist is checked later, against the evidence.
 */
export function parseRecoveryChange(value: unknown): Intervention | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { kind, interventions } = value as { kind?: unknown; interventions?: unknown };
  if (kind !== 'combined') return parseSingleChange(value);
  if (!Array.isArray(interventions) || interventions.length < 2 || interventions.length > MAX_COMBINED_PARTS) return null;
  const parts = interventions.map(parseSingleChange);
  return parts.some((part) => part === null) ? null : { kind: 'combined', interventions: parts as SingleIntervention[], rationale: 'Modeled together. The people doing the work must confirm each change.' };
}

function parseSingleChange(value: unknown): SingleIntervention | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const change = value as Record<string, unknown>;
  const key = (item: unknown): item is string => typeof item === 'string' && ISSUE_KEY.test(item);
  const rationale = 'Modeled change. The people doing the work must confirm it is possible.';
  if (change.kind === 'reduce-duration' && key(change.issueKey) && typeof change.days === 'number' && change.days > 0 && change.days <= 30) return { kind: 'reduce-duration', issueKey: change.issueKey, days: change.days, rationale };
  if (change.kind === 'unblock-dependency' && key(change.predecessor) && key(change.successor)) return { kind: 'unblock-dependency', predecessor: change.predecessor, successor: change.successor, rationale };
  if (change.kind === 'adjust-deadline' && Number.isInteger(change.businessDays) && (change.businessDays as number) >= 1 && (change.businessDays as number) <= 365) return { kind: 'adjust-deadline', businessDays: change.businessDays as number, rationale };
  if (change.kind === 'defer-scope' && Array.isArray(change.issueKeys) && change.issueKeys.length > 0 && change.issueKeys.length <= 12 && change.issueKeys.every(key) && new Set(change.issueKeys).size === change.issueKeys.length) return { kind: 'defer-scope', issueKeys: [...change.issueKeys].sort(), rationale };
  return null;
}

/** Turn the user's limits and a list of changes into one optimizer request. */
export function recoveryRequest(issueKeys: string[], options: RecoveryOptions, interventions: Intervention[], context: { seed: number; deadline: string | null; retrievalState: 'complete' | 'partial' }): Phase4ARequest {
  const optional = new Set(options.optionalIssueKeys);
  return {
    schemaVersion: '1.0.0', seed: context.seed, retrievalState: context.retrievalState,
    // The optimizer itself proposes deferrals, and only for issues marked optional.
    scopeClassifications: Object.fromEntries(issueKeys.map((issueKey) => [issueKey, optional.has(issueKey) ? 'optional' : 'unclassified'])),
    interventions, maxOvertimeDays: 0, deadlinePriority: 0.6, scopePriority: 0.2,
    policy: {
      schemaVersion: '1.0.0', minDeadlineProbability: context.deadline === null ? null : options.targetProbability, protectMandatoryScope: true,
      maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: options.requiredApproval, requireCompleteEvidence: true, requireVerifiedReceipt: false,
    },
  };
}

/** Build the optimizer request. The caller runs it, so budgets stay in one place. */
export async function planRecovery(input: DecisionGraphInputV1, baseline: QuantitativeAnalysisV1, options: RecoveryOptions, context: { seed: number; issueIds?: Record<string, string>; budgetMs: number }): Promise<{ plan: RecoveryPlan; request: Phase4ARequest }> {
  const sensitivity = await analyzeSensitivity(input, { ...context, retrieval: baseline.retrieval, baseline });
  const criticality = baseline.state === 'complete' ? analyzeCriticality(input, context.seed) : { state: 'unavailable' as const, reason: 'A complete analysis is required.' };
  const done = new Set(input.issues.filter((issue) => issue.statusCategory === 'done').map((issue) => issue.issueKey));
  const timings = new Map(baseline.cpm?.state === 'computed' ? baseline.cpm.nodeTimings.map((timing) => [timing.issueKey, timing]) : []);
  const proposals: Array<{ intervention: Intervention; basis: string }> = [];

  if (options.shortenDays > 0) {
    const days = options.shortenDays;
    // Sensitivity is already ordered by measured effect. Keep tasks that are long enough to shorten.
    const eligible = (sensitivity.result?.items ?? []).filter((item) => !done.has(item.issueKey)
      && item.impact.p50Days < 0 && input.durationsByIssue[item.issueKey].mostLikelyDays > days).slice(0, LIMITS.duration);
    for (const { issueKey, impact, intervention } of eligible) proposals.push({
      intervention: { kind: 'reduce-duration', issueKey, days, rationale: `Finish ${issueKey} ${days} business day(s) sooner. The owner must confirm this is achievable.` },
      basis: `Sensitivity: taking ${intervention.durationReductionDays} day(s) off ${issueKey} moves the median finish by ${impact.p50Days.toFixed(2)} days.`,
    });
  }

  if (options.allowParallel) {
    // Only a link that actually holds back critical work can recover time.
    const binding = baseline.evidence.dependencies.filter(({ predecessor, successor }) => {
      const before = timings.get(predecessor); const after = timings.get(successor);
      return before?.critical && after?.critical && !done.has(predecessor) && !done.has(successor)
        && before.earliestFinishDays > before.earliestStartDays && Math.abs(before.earliestFinishDays - after.earliestStartDays) < 1e-9;
    }).sort((a, b) => {
      const length = (key: string) => timings.get(key)!.earliestFinishDays - timings.get(key)!.earliestStartDays;
      // The most time two tasks can share is the shorter of the two.
      const overlap = (edge: typeof a) => Math.min(length(edge.predecessor), length(edge.successor));
      return overlap(b) - overlap(a) || (`${a.predecessor} ${a.successor}` < `${b.predecessor} ${b.successor}` ? -1 : 1);
    }).slice(0, LIMITS.dependency);
    for (const { predecessor, successor } of binding) proposals.push({
      intervention: { kind: 'unblock-dependency', predecessor, successor, rationale: `Start ${successor} without waiting for ${predecessor}. Both teams must confirm the work can overlap.` },
      basis: `Critical path: ${successor} starts only when ${predecessor} finishes.`,
    });
  }

  if (options.extendDeadlineDays > 0 && input.deadline !== null) proposals.push({
    intervention: { kind: 'adjust-deadline', businessDays: options.extendDeadlineDays, rationale: `Move the deadline by ${options.extendDeadlineDays} business day(s). The finish date does not change.` },
    basis: 'You asked to compare a later deadline.',
  });

  const request = recoveryRequest(input.issues.map(({ issueKey }) => issueKey), options, proposals.map(({ intervention }) => intervention), { seed: context.seed, deadline: input.deadline, retrievalState: baseline.retrieval.state });
  const candidates = [
    // The optimizer numbers explicit proposals in request order.
    ...proposals.map(({ basis }, index) => ({ id: `proposal-${String(index + 1).padStart(2, '0')}`, basis })),
    ...options.optionalIssueKeys.slice(0, LIMITS.scope).map((key) => ({ id: `scope-${key}`, basis: 'You marked this issue optional.' })),
  ];
  return { request, plan: { algorithmVersion: RECOVERY_VERSION, options, candidates, excludedDoneIssues: done.size, sensitivity, criticality } };
}
