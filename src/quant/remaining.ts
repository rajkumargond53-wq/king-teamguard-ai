/**
 * Remaining Time to Release.
 *
 * The engine's original forecast is the Total Modeled Schedule: it lays out
 * every issue at its full duration, as if no work had started. That figure and
 * its receipts stay exactly as they were. This module answers a second question:
 * how long does the work that is still open need, counted from the snapshot?
 *
 * It does not subtract finished days from the total, because finished work may
 * never have been on the longest path. It builds a second schedule instead and
 * runs the same verified engine on it:
 *
 *   1. A completed issue needs 0 days and no longer holds anything back.
 *   2. An open issue uses a recorded remaining estimate, when one exists.
 *   3. Any other open issue counts in full. "In progress" does not say how much
 *      is done, so progress is never guessed. Each such issue is listed.
 */
import type { DecisionGraphInputV1, DurationDistribution, MonteCarloResultV1 } from './contracts';
import { analyzeGraph, canonicalJson, createJiraDuration, sha256 } from './engine.js';

export const REMAINING_VERSION = 'king-remaining.1.0.0';

/** What was recorded about the work left on one open issue. */
export type RemainingEvidence =
  | { source: 'jira-remaining-estimate'; seconds: number }
  | { source: 'synthetic-scenario'; optimisticDays: number; mostLikelyDays: number; pessimisticDays: number };

export type RemainingBasis =
  | 'completed'
  | 'jira-remaining-estimate'
  | 'synthetic-scenario'
  /** Open work with no usable remaining estimate. It counts at its full duration. */
  | 'assumed-full-duration'
  /** A person typed this duration. It is taken as the work still to do. */
  | 'user-estimate-in-full'
  | 'missing';

export interface RemainingIssue {
  issueKey: string;
  basis: RemainingBasis;
  /** Most likely days in the total schedule. Null when no estimate exists. */
  totalDays: number | null;
  remainingDays: number | null;
}

export interface RemainingForecast {
  algorithmVersion: string;
  engineVersion: string;
  state: 'complete' | 'unavailable';
  reason: string | null;
  completionDays: MonteCarloResultV1['completionDays'];
  deadlineSuccessProbability: number | null;
  /** Longest open path using most likely durations. */
  criticalPathDays: number | null;
  criticalPath: string[];
  issues: RemainingIssue[];
  counts: { completed: number; recorded: number; assumed: number; missing: number };
  assumptions: string[];
  /** Covers the method, each issue's basis, the input and the result. Unsigned. */
  digest: string;
}

const lexical = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

function recordedDuration(evidence: RemainingEvidence): DurationDistribution | null {
  if (evidence.source === 'jira-remaining-estimate') return createJiraDuration(evidence.seconds);
  const { optimisticDays, mostLikelyDays, pessimisticDays } = evidence;
  return { kind: 'triangular', optimisticDays, mostLikelyDays, pessimisticDays, source: 'human-estimate', assumptionId: 'synthetic-scenario' };
}

/**
 * Build the schedule of work that is still open. The graph keeps every issue, so
 * the issue-keyed random draws stay aligned with the total schedule.
 */
export function deriveRemainingInput(input: DecisionGraphInputV1, evidence: Record<string, RemainingEvidence>): { input: DecisionGraphInputV1; issues: RemainingIssue[]; ignoredZero: string[] } {
  const completed = new Set(input.issues.filter((item) => item.statusCategory === 'done').map((item) => item.issueKey));
  const durationsByIssue: DecisionGraphInputV1['durationsByIssue'] = {};
  const ignoredZero: string[] = [];
  const issues = input.issues.map(({ issueKey }): RemainingIssue => {
    const total = input.durationsByIssue[issueKey];
    const recorded = Object.hasOwn(evidence, issueKey) ? evidence[issueKey] : null;
    const totalDays = total?.mostLikelyDays ?? null;
    const use = (basis: RemainingBasis, duration: DurationDistribution): RemainingIssue => {
      // The engine accepts two source labels, so the ID carries the real basis.
      durationsByIssue[issueKey] = { ...duration, assumptionId: `${REMAINING_VERSION}:${basis}` };
      return { issueKey, basis, totalDays, remainingDays: duration.mostLikelyDays };
    };
    if (completed.has(issueKey)) return use('completed', { kind: 'triangular', optimisticDays: 0, mostLikelyDays: 0, pessimisticDays: 0, source: total?.source ?? 'jira-original-estimate', assumptionId: '' });
    // A typed duration replaces Jira evidence in both schedules.
    const typed = total?.source === 'human-estimate' && total.assumptionId.startsWith('user-estimate:');
    if (typed) return use('user-estimate-in-full', total);
    const duration = recorded && recordedDuration(recorded);
    if (recorded && duration && duration.pessimisticDays > 0) return use(recorded.source, duration);
    // Zero days left on open work contradicts its status. Trusting it would make
    // the release look closer than the evidence supports.
    if (recorded && duration) ignoredZero.push(issueKey);
    return total ? use('assumed-full-duration', total) : { issueKey, basis: 'missing', totalDays, remainingDays: null };
  }).sort((a, b) => lexical(a.issueKey, b.issueKey));
  return {
    issues, ignoredZero: ignoredZero.sort(),
    input: { ...input, durationsByIssue,
      // Finished work blocks nothing, and a finished issue no longer waits for an
      // open blocker. Links between open issues all stay.
      dependencies: input.dependencies.filter((edge) => !completed.has(edge.predecessor) && !completed.has(edge.successor)) },
  };
}

export async function forecastRemaining(input: DecisionGraphInputV1, evidence: Record<string, RemainingEvidence>, context: { seed: number; retrieval: { state: 'complete' | 'partial'; issueCount: number; pageCount: number; warning: string | null } }): Promise<RemainingForecast> {
  const derived = deriveRemainingInput(input, evidence);
  const analysis = await analyzeGraph(derived.input, { ...context, evidence: [] });
  const of = (...bases: RemainingBasis[]) => derived.issues.filter((item) => bases.includes(item.basis)).length;
  const counts = { completed: of('completed'), recorded: of('jira-remaining-estimate', 'synthetic-scenario'), assumed: of('assumed-full-duration', 'user-estimate-in-full'), missing: of('missing') };
  const complete = analysis.state === 'complete';
  const result = {
    completionDays: complete ? analysis.monteCarlo!.completionDays : null,
    deadlineSuccessProbability: complete ? analysis.monteCarlo!.deadlineSuccessProbability : null,
    criticalPathDays: complete && analysis.cpm?.state === 'computed' ? analysis.cpm.projectDurationDays : null,
    criticalPath: complete && analysis.cpm?.state === 'computed' ? analysis.cpm.criticalPath.filter((key) => derived.issues.find((item) => item.issueKey === key)!.basis !== 'completed') : [],
  };
  const noEvidence = of('assumed-full-duration') - derived.ignoredZero.length; const typed = of('user-estimate-in-full');
  const assumptions = [
    'Work starts again at the snapshot time, with the same calendar and dependencies as the total schedule.',
    ...(counts.completed ? [`${plural(counts.completed, 'completed issue')} counted as 0 days.`] : []),
    ...(counts.recorded ? [`${plural(counts.recorded, 'open issue')} used a recorded remaining estimate.`] : []),
    ...(noEvidence ? [`${plural(noEvidence, 'open issue')} had no remaining estimate and counted in full.`] : []),
    ...(typed ? [`${plural(typed, 'open issue')} used your typed duration as the work still to do.`] : []),
    ...(derived.ignoredZero.length ? [`${plural(derived.ignoredZero.length, 'open issue')} recorded 0 days left. That conflicts with the open status, so ${derived.ignoredZero.length === 1 ? 'it' : 'each'} counted in full.`] : []),
  ];
  const digest = await sha256(canonicalJson({ algorithmVersion: REMAINING_VERSION, engineVersion: analysis.algorithmVersion, inputHash: analysis.inputHash, resultHash: analysis.monteCarlo?.resultHash ?? null, issues: derived.issues, assumptions }));
  return {
    algorithmVersion: REMAINING_VERSION, engineVersion: analysis.algorithmVersion, state: complete ? 'complete' : 'unavailable',
    reason: complete ? null : counts.missing ? `${plural(counts.missing, 'open issue')} had no estimate.` : analysis.state === 'partial' ? 'Jira returned only part of the work.' : analysis.state === 'empty' ? 'No issues were found.' : 'The open work does not form a valid schedule.',
    ...result, issues: derived.issues, counts, assumptions, digest,
  };
}
