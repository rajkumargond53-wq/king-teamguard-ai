/**
 * Robustness envelope.
 *
 * A recommendation is only as good as the estimates behind it. This module asks: what if the estimates are wrong
 * in specific, declared ways? Every scenario below is a real re-simulation: the graph is changed, the seeded draws
 * are replayed, and the plans are judged again. Nothing is extrapolated and nothing is random beyond the one seed,
 * so the same input always gives the same envelope.
 *
 * Three things are kept apart and never merged into one number:
 *   - delivery probability: the chance of meeting the date under the model, as estimated;
 *   - evidence confidence: how much of the model rests on Jira estimates and not on assumptions (a rubric, not a probability);
 *   - robustness: whether the decision still holds when the model is stressed.
 */
import { graphInputOf, makeKernel, rankPlans, round, summaryOf, type GraphData, type IntelligenceInput, type Kernel, type PlanEval, type PlanSummary } from './intel-kernel.js';
import type { SingleIntervention } from './phase4a.js';

export type Axis = 'estimate-scale' | 'estimate-spread' | 'critical-slip' | 'capacity-realized' | 'overlap-fails' | 'deadline-shift';
export interface Scenario { axis: Axis; value: number; label: string }

/** The declared grid. It is part of the algorithm version: changing it changes the version. Ordered from mild to severe within each axis. */
export const ROBUSTNESS_GRID: Scenario[] = [
  { axis: 'estimate-scale', value: 1.1, label: 'All estimates 10% longer' }, { axis: 'estimate-scale', value: 1.25, label: 'All estimates 25% longer' }, { axis: 'estimate-scale', value: 1.5, label: 'All estimates 50% longer' },
  { axis: 'estimate-scale', value: 0.9, label: 'All estimates 10% shorter' },
  { axis: 'estimate-spread', value: 1.25, label: 'Uncertainty around each estimate 25% wider' }, { axis: 'estimate-spread', value: 1.5, label: 'Uncertainty 50% wider' }, { axis: 'estimate-spread', value: 2, label: 'Uncertainty twice as wide' },
  { axis: 'critical-slip', value: 1.25, label: 'Critical-path issues 25% longer' }, { axis: 'critical-slip', value: 1.5, label: 'Critical-path issues 50% longer' },
  { axis: 'capacity-realized', value: 0.75, label: 'Only 75% of the planned speed-up is achieved' }, { axis: 'capacity-realized', value: 0.5, label: 'Only half of the planned speed-up is achieved' }, { axis: 'capacity-realized', value: 0.25, label: 'Only a quarter of the speed-up is achieved' }, { axis: 'capacity-realized', value: 0, label: 'None of the planned speed-up is achieved' },
  { axis: 'overlap-fails', value: 1, label: 'The overlap turns out not to be possible (the link stays)' },
  { axis: 'deadline-shift', value: -1, label: 'The date is one business day earlier' }, { axis: 'deadline-shift', value: -2, label: 'The date is two business days earlier' }, { axis: 'deadline-shift', value: 1, label: 'The date is one business day later' },
];
export const ROBUSTNESS_VERSION = 'king-robustness.1.0.0';

export interface RobustnessRow {
  axis: Axis; value: number; label: string;
  /** Chance of meeting the original date for the recommended plan under this scenario. */
  chanceOriginal: number | null; chancePlan: number | null;
  holds: boolean; bestId: string | null; stillBest: boolean;
}
export interface RobustnessResult {
  state: 'computed' | 'not-applicable';
  algorithmVersion: string; reason: string | null;
  subjectId: string | null; subject: PlanSummary | null;
  nominalChance: number | null;
  rows: RobustnessRow[];
  summary: null | {
    scenarios: number; holds: number; holdShare: number; stableShare: number; worstChance: number | null; worstScenario: string | null;
    breakpoints: Array<{ axis: Axis; firstFailingValue: number | null; label: string }>;
  };
  note: string;
}

const scaleDuration = (d: GraphData['durationsByIssue'][string], factor: number) => ({ ...d, optimisticDays: d.optimisticDays * factor, mostLikelyDays: d.mostLikelyDays * factor, pessimisticDays: d.pessimisticDays * factor });
const widenDuration = (d: GraphData['durationsByIssue'][string], width: number) => ({ ...d, optimisticDays: Math.max(0, d.mostLikelyDays - (d.mostLikelyDays - d.optimisticDays) * width), pessimisticDays: d.mostLikelyDays + (d.pessimisticDays - d.mostLikelyDays) * width });

export function perturbGraph(graph: GraphData, scenario: Scenario, criticalKeys: string[]): GraphData {
  const critical = new Set(criticalKeys);
  const durationsByIssue = Object.fromEntries(graph.issueKeys.map((key) => {
    const d = graph.durationsByIssue[key];
    const next = scenario.axis === 'estimate-scale' ? scaleDuration(d, scenario.value)
      : scenario.axis === 'estimate-spread' ? widenDuration(d, scenario.value)
        : scenario.axis === 'critical-slip' && critical.has(key) ? scaleDuration(d, scenario.value) : d;
    return [key, next];
  }));
  return { ...graph, durationsByIssue };
}

/** The change set that is realized under a scenario. Capacity and overlap scenarios change what a plan achieves, not what it asks. */
export function realizedParts(parts: SingleIntervention[], scenario: Scenario): { parts: SingleIntervention[]; applicable: boolean } {
  if (scenario.axis === 'capacity-realized') {
    const applicable = parts.some((part) => part.kind === 'reduce-duration');
    return { applicable, parts: parts.flatMap((part): SingleIntervention[] => part.kind !== 'reduce-duration' ? [part] : scenario.value === 0 ? [] : [{ ...part, days: part.days * scenario.value }]) };
  }
  if (scenario.axis === 'overlap-fails') {
    const applicable = parts.some((part) => part.kind === 'unblock-dependency');
    return { applicable, parts: parts.filter((part) => part.kind !== 'unblock-dependency') };
  }
  return { applicable: true, parts };
}

/**
 * Stress the recommended plan, and the other eligible plans too, so the envelope can say whether the recommendation
 * would still be the one chosen. Only plans that were eligible before the stress are considered: a stress cannot
 * make a plan eligible for a reason other than its chance.
 */
export function runRobustness(input: IntelligenceInput, subject: PlanEval | null, eligible: PlanEval[], nominal: Kernel | null = null): RobustnessResult {
  const target = input.constraints.policy.minDeadlineProbability;
  const none = (reason: string): RobustnessResult => ({ state: 'not-applicable', algorithmVersion: ROBUSTNESS_VERSION, reason, subjectId: null, subject: null, nominalChance: null, rows: [], summary: null, note: reason });
  if (!subject) return none('There is no recommended plan to stress. The decision was to abstain.');
  if (target === null) return none('No required chance was set, so there is nothing for a stressed plan to fall below.');
  if (subject.chancePlan === null) return none('The plan has no deadline to be stressed against.');
  const field = eligible.slice(0, 12); if (!field.some((plan) => plan.id === subject.id)) field.push(subject);
  const rows: RobustnessRow[] = []; const base = nominal ?? makeKernel(graphInputOf(input.graph), input.seed, input.scope);
  for (const scenario of ROBUSTNESS_GRID) {
    const { applicable } = realizedParts(subject.parts, scenario);
    if (!applicable) continue;
    // Only three axes change the estimates. The others keep the simulated base and change the date or the plan.
    const estimates = ['estimate-scale', 'estimate-spread', 'critical-slip'].includes(scenario.axis) ? perturbGraph(input.graph, scenario, input.criticalKeys).durationsByIssue : null;
    const kernel = base?.stressed(estimates, scenario.axis === 'deadline-shift' ? scenario.value : 0);
    if (!kernel) continue;
    const stressed = field.map((plan) => kernel.evaluate(realizedParts(plan.parts, scenario).parts, plan.id));
    const mine = stressed.find((plan) => plan.id === subject.id)!;
    const meeting = stressed.filter((plan) => plan.refused === null && plan.chancePlan !== null && plan.chancePlan >= target);
    const best = rankPlans(meeting, input.objective)[0] ?? null;
    rows.push({ axis: scenario.axis, value: scenario.value, label: scenario.label, chanceOriginal: mine.chanceOriginal, chancePlan: mine.chancePlan, holds: mine.chancePlan !== null && mine.chancePlan >= target, bestId: best?.id ?? null, stillBest: best?.id === subject.id });
  }
  const holds = rows.filter((row) => row.holds).length; const stable = rows.filter((row) => row.stillBest).length;
  const worst = rows.reduce<RobustnessRow | null>((low, row) => (low === null || (row.chancePlan ?? 1) < (low.chancePlan ?? 1)) ? row : low, null);
  const axes = [...new Set(rows.map((row) => row.axis))];
  const breakpoints = axes.map((axis) => {
    // Within an axis the grid runs from mild to severe, except the shorter-estimates row, which is a relief and is skipped.
    const ordered = rows.filter((row) => row.axis === axis && !(axis === 'estimate-scale' && row.value < 1));
    const failing = ordered.find((row) => !row.holds);
    return { axis, firstFailingValue: failing ? failing.value : null, label: failing ? failing.label : 'Holds at every tested value.' };
  });
  return {
    state: 'computed', algorithmVersion: ROBUSTNESS_VERSION, reason: null, subjectId: subject.id, subject: summaryOf(subject), nominalChance: subject.chancePlan, rows,
    summary: { scenarios: rows.length, holds, holdShare: round(holds / Math.max(1, rows.length)), stableShare: round(stable / Math.max(1, rows.length)), worstChance: worst?.chancePlan ?? null, worstScenario: worst?.label ?? null, breakpoints },
    note: 'Each row is a full re-simulation with the same seed. Robustness is the share of the declared scenarios in which the plan still meets the required chance. It is not a probability, and it says nothing about scenarios that were not tested.',
  };
}
