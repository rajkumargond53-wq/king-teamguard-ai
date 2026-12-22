/**
 * Advanced information intelligence.
 *
 * Before committing resources it is useful to know which unknown is worth resolving first. This module extends the
 * existing value-of-information calculation (cross-fitted EVPI and EVPPI, phase4a.ts) in three ways:
 *
 *   1. The actions compared are the plans that are ELIGIBLE under every limit, not every plan that was simulated.
 *      The all-plans figure is kept beside it, so the difference is visible.
 *   2. All plans use the same seeded draws, run by run, so a difference between plans is never noise from a different sample.
 *   3. Issues whose duration is an assumption, or missing, are examined first. They are exactly the information a person could go and get.
 *
 * Nothing is invented. Without a utility from the person, value is measured as the chance of meeting each plan's date.
 * That is a probability, not money. Costs are never estimated. A link's value is shown only as a conditional ("if it holds"),
 * because nobody has said how likely it is to hold.
 */
import type { CriticalityResult } from './criticality.js';
import { graphInputOf, judgePlans, rankPlans, round, type IntelligenceInput, type Judged, type PlanEval } from './intel-kernel.js';
import { sampleInformationIssueDurations, valueOfInformation, type PolicyOutcome } from './phase4a.js';

export const INFORMATION_VERSION = 'king-information.1.0.0';
const MAX_ACTIONS = 13;

export interface InformationIssue { issueKey: string; source: string; assumed: boolean; value: number | null; state: string; lowerBound: number | null; upperBound: number | null }
export interface ConfirmationValue { predecessor: string; successor: string; bestChanceNow: number | null; bestChanceIfConfirmed: number; gain: number; planId: string }
export interface InformationResult {
  state: 'computed' | 'unavailable' | 'insufficient-evidence' | 'no-admissible-alternative' | 'forced-choice';
  algorithmVersion: string; reason: string | null;
  unit: string;
  /** Value if the unknowns were revealed before choosing, among eligible plans. An upper bound on what any investigation can be worth. */
  evpi: number | null;
  /** The same, among every simulated plan, eligible or not. Shown so the effect of the limits is visible. */
  evpiAllPlans: number | null;
  actions: { eligible: number; total: number };
  /** Issues ranked by what learning their true duration is worth. Assumed and missing durations come first. */
  issues: InformationIssue[];
  /** Missing information worth collecting, from the list above, only for durations that are assumed or missing. */
  missing: InformationIssue[];
  /** What confirming a link would unlock, if it held. No likelihood is assigned and none is implied. */
  confirmations: ConfirmationValue[];
  notes: string[];
}

export async function runInformation(input: IntelligenceInput, plans: PlanEval[], judged: Judged[], criticality: CriticalityResult): Promise<InformationResult> {
  const unit = input.utility ? 'explicit utility units (supplied by you)' : 'probability of meeting each plan\'s date (no money, no invented weights)';
  const empty = (state: InformationResult['state'], reason: string): InformationResult => ({ state, algorithmVersion: INFORMATION_VERSION, reason, unit, evpi: null, evpiAllPlans: null, actions: { eligible: 0, total: 0 }, issues: [], missing: [], confirmations: [], notes: [] });
  if (input.retrievalState !== 'complete') return empty('unavailable', 'The Jira evidence is partial, so information value was not computed.');
  const live = plans.filter((plan) => plan.refused === null && plan.completion !== null);
  const eligibleIds = new Set(judged.filter((item) => item.eligible).map((item) => item.plan.id));
  const baseline = live.find((plan) => plan.id === 'plan-00');
  const eligible = rankPlans(live.filter((plan) => eligibleIds.has(plan.id)), input.objective);
  // At most 13 actions: the eligible ones first, the baseline, then the most promising ineligible plans.
  const chosen = new Map<string, PlanEval>();
  for (const plan of eligible.slice(0, MAX_ACTIONS - 1)) chosen.set(plan.id, plan);
  if (baseline) chosen.set(baseline.id, baseline);
  for (const plan of rankPlans(live.filter((item) => !chosen.has(item.id)), 'max-chance')) { if (chosen.size >= MAX_ACTIONS) break; chosen.set(plan.id, plan); }
  const actions = [...chosen.values()];
  if (actions.length < 2) return empty('insufficient-evidence', 'Fewer than two alternatives were simulated, so there is no choice that information could change.');
  const utility = input.utility ?? { deadlineSuccess: 1, completionDayPenalty: 0, retainedIssue: 0 };
  const done = new Set(input.graph.doneKeys);
  const openKeys = input.graph.issueKeys.filter((key) => !done.has(key));
  const crit = new Map(criticality.state === 'computed' ? criticality.items.map((item) => [item.issueKey, item.criticalityIndex] as const) : []);
  const assumed = (key: string) => input.evidenceSources[key] !== 'jira-original-estimate';
  // Lower number means examined sooner. Assumed durations first, then by how often the issue sits on the longest path.
  const issuePriority = Object.fromEntries(openKeys.map((key) => [key, (assumed(key) ? 0 : 10) + (1 - (crit.get(key) ?? 0))]));
  const graph = graphInputOf(input.graph);
  const issueDurations = sampleInformationIssueDurations(graph, input.seed, openKeys, { issuePriority });
  const asActions = actions.map((plan) => ({ completionDays: plan.completion!, deadline: plan.deadline, id: plan.id, scopeRetained: plan.scopeRetained, cost: null, policyOutcome: (eligibleIds.has(plan.id) ? 'REQUIRE_APPROVAL' : 'DENY') as PolicyOutcome }));
  const value = valueOfInformation(issueDurations, openKeys, asActions, utility, { issuePriority }) as any;
  if (value.state === 'no-admissible-alternative') return { ...empty('no-admissible-alternative', value.reason), evpiAllPlans: value.unconstrained?.state === 'computed' ? round(value.unconstrained.evpi) : null, actions: { eligible: 0, total: actions.length } };
  if (value.state !== 'computed') return empty('insufficient-evidence', String(value.reason ?? 'The calculation could not be completed.'));
  const actionable = value.actionable;
  const rows: InformationIssue[] = (actionable.issueEVPPI ?? []).map((row: any): InformationIssue => ({
    issueKey: row.issueKey, source: input.evidenceSources[row.issueKey] ?? 'missing', assumed: assumed(row.issueKey), value: typeof row.evppi === 'number' ? round(row.evppi) : null, state: String(row.state),
    lowerBound: typeof row.lowerBound === 'number' ? row.lowerBound : null, upperBound: typeof row.upperBound === 'number' ? round(row.upperBound) : null,
  }));
  const missing = rows.filter((row) => row.assumed && row.value !== null && row.value > 0).sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || (a.issueKey < b.issueKey ? -1 : 1)).slice(0, 5);

  // What would confirming a link unlock? Recompute eligibility with that one link confirmed. Conditional by construction.
  const confirmations: ConfirmationValue[] = [];
  const bestNow = eligible[0]?.chanceOriginal ?? null;
  const pending = new Map<string, { predecessor: string; successor: string }>();
  for (const item of judged) for (const part of item.plan.parts) if (part.kind === 'unblock-dependency' && item.needsConfirmation) pending.set(`${part.predecessor} ${part.successor}`, { predecessor: part.predecessor, successor: part.successor });
  for (const link of [...pending.values()].sort((a, b) => (`${a.predecessor} ${a.successor}` < `${b.predecessor} ${b.successor}` ? -1 : 1)).slice(0, 3)) {
    const withLink = [...input.constraints.confirmedOverlaps, { ...link, evidence: 'Assumed true for this what-if only.' }];
    const touching = live.filter((plan) => plan.parts.some((part) => part.kind === 'unblock-dependency' && part.predecessor === link.predecessor && part.successor === link.successor));
    const { judged: again } = await judgePlans(touching, input, withLink);
    const opened = rankPlans(again.filter((item) => item.eligible).map((item) => item.plan), 'max-chance')[0];
    if (opened && opened.chanceOriginal !== null && (bestNow === null || opened.chanceOriginal > bestNow)) confirmations.push({ ...link, bestChanceNow: bestNow, bestChanceIfConfirmed: opened.chanceOriginal, gain: round(opened.chanceOriginal - (bestNow ?? 0)), planId: opened.id });
  }
  const notes = [
    'Value is measured over the plans that are eligible under every limit. Eligible plans are the only ones that could be chosen.',
    'All plans use the same seeded draws, run by run.',
    'EVPI is an upper bound: no investigation can be worth more. EVPPI per issue is an approximation by cross-fitting and can be zero for an issue that matters, when no choice would change.',
    'Costs are not estimated. A link\'s value is conditional: how likely it is to hold has not been stated, so none is assumed.',
    ...(input.utility ? [] : ['No utility was supplied, so value is a difference in probability of meeting the date. It is not money.']),
  ];
  return {
    state: actionable.state === 'forced-choice' ? 'forced-choice' : 'computed', algorithmVersion: INFORMATION_VERSION, reason: actionable.state === 'forced-choice' ? 'Only one plan is eligible, so no information can change the choice.' : null, unit,
    evpi: typeof actionable.evpi === 'number' ? round(actionable.evpi) : null, evpiAllPlans: value.unconstrained?.state === 'computed' ? round(value.unconstrained.evpi) : null,
    actions: { eligible: asActions.filter((action) => action.policyOutcome !== 'DENY').length, total: asActions.length }, issues: rows, missing, confirmations, notes,
  };
}
