import { graphInputOf, judgePlans, rankPlans, round } from './intel-kernel.js';
import { sampleInformationIssueDurations, valueOfInformation } from './phase4a.js';
export const INFORMATION_VERSION = 'king-information.1.0.0';
const MAX_ACTIONS = 13;
export async function runInformation(input, plans, judged, criticality) {
    const unit = input.utility ? 'explicit utility units (supplied by you)' : 'probability of meeting each plan\'s date (no money, no invented weights)';
    const empty = (state, reason) => ({ state, algorithmVersion: INFORMATION_VERSION, reason, unit, evpi: null, evpiAllPlans: null, actions: { eligible: 0, total: 0 }, issues: [], missing: [], confirmations: [], notes: [] });
    if (input.retrievalState !== 'complete')
        return empty('unavailable', 'The Jira evidence is partial, so information value was not computed.');
    const live = plans.filter((plan) => plan.refused === null && plan.completion !== null);
    const eligibleIds = new Set(judged.filter((item) => item.eligible).map((item) => item.plan.id));
    const baseline = live.find((plan) => plan.id === 'plan-00');
    const eligible = rankPlans(live.filter((plan) => eligibleIds.has(plan.id)), input.objective);
    // At most 13 actions: the eligible ones first, the baseline, then the most promising ineligible plans.
    const chosen = new Map();
    for (const plan of eligible.slice(0, MAX_ACTIONS - 1))
        chosen.set(plan.id, plan);
    if (baseline)
        chosen.set(baseline.id, baseline);
    for (const plan of rankPlans(live.filter((item) => !chosen.has(item.id)), 'max-chance')) {
        if (chosen.size >= MAX_ACTIONS)
            break;
        chosen.set(plan.id, plan);
    }
    const actions = [...chosen.values()];
    if (actions.length < 2)
        return empty('insufficient-evidence', 'Fewer than two alternatives were simulated, so there is no choice that information could change.');
    const utility = input.utility ?? { deadlineSuccess: 1, completionDayPenalty: 0, retainedIssue: 0 };
    const done = new Set(input.graph.doneKeys);
    const openKeys = input.graph.issueKeys.filter((key) => !done.has(key));
    const crit = new Map(criticality.state === 'computed' ? criticality.items.map((item) => [item.issueKey, item.criticalityIndex]) : []);
    const assumed = (key) => input.evidenceSources[key] !== 'jira-original-estimate';
    // Lower number means examined sooner. Assumed durations first, then by how often the issue sits on the longest path.
    const issuePriority = Object.fromEntries(openKeys.map((key) => [key, (assumed(key) ? 0 : 10) + (1 - (crit.get(key) ?? 0))]));
    const graph = graphInputOf(input.graph);
    const issueDurations = sampleInformationIssueDurations(graph, input.seed, openKeys, { issuePriority });
    const asActions = actions.map((plan) => ({ completionDays: plan.completion, deadline: plan.deadline, id: plan.id, scopeRetained: plan.scopeRetained, cost: null, policyOutcome: (eligibleIds.has(plan.id) ? 'REQUIRE_APPROVAL' : 'DENY') }));
    const value = valueOfInformation(issueDurations, openKeys, asActions, utility, { issuePriority });
    if (value.state === 'no-admissible-alternative')
        return { ...empty('no-admissible-alternative', value.reason), evpiAllPlans: value.unconstrained?.state === 'computed' ? round(value.unconstrained.evpi) : null, actions: { eligible: 0, total: actions.length } };
    if (value.state !== 'computed')
        return empty('insufficient-evidence', String(value.reason ?? 'The calculation could not be completed.'));
    const actionable = value.actionable;
    const rows = (actionable.issueEVPPI ?? []).map((row) => ({
        issueKey: row.issueKey, source: input.evidenceSources[row.issueKey] ?? 'missing', assumed: assumed(row.issueKey), value: typeof row.evppi === 'number' ? round(row.evppi) : null, state: String(row.state),
        lowerBound: typeof row.lowerBound === 'number' ? row.lowerBound : null, upperBound: typeof row.upperBound === 'number' ? round(row.upperBound) : null,
    }));
    const missing = rows.filter((row) => row.assumed && row.value !== null && row.value > 0).sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || (a.issueKey < b.issueKey ? -1 : 1)).slice(0, 5);
    // What would confirming a link unlock? Recompute eligibility with that one link confirmed. Conditional by construction.
    const confirmations = [];
    const bestNow = eligible[0]?.chanceOriginal ?? null;
    const pending = new Map();
    for (const item of judged)
        for (const part of item.plan.parts)
            if (part.kind === 'unblock-dependency' && item.needsConfirmation)
                pending.set(`${part.predecessor} ${part.successor}`, { predecessor: part.predecessor, successor: part.successor });
    for (const link of [...pending.values()].sort((a, b) => (`${a.predecessor} ${a.successor}` < `${b.predecessor} ${b.successor}` ? -1 : 1)).slice(0, 3)) {
        const withLink = [...input.constraints.confirmedOverlaps, { ...link, evidence: 'Assumed true for this what-if only.' }];
        const touching = live.filter((plan) => plan.parts.some((part) => part.kind === 'unblock-dependency' && part.predecessor === link.predecessor && part.successor === link.successor));
        const { judged: again } = await judgePlans(touching, input, withLink);
        const opened = rankPlans(again.filter((item) => item.eligible).map((item) => item.plan), 'max-chance')[0];
        if (opened && opened.chanceOriginal !== null && (bestNow === null || opened.chanceOriginal > bestNow))
            confirmations.push({ ...link, bestChanceNow: bestNow, bestChanceIfConfirmed: opened.chanceOriginal, gain: round(opened.chanceOriginal - (bestNow ?? 0)), planId: opened.id });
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
