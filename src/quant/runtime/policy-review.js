/**
 * Applies the symbolic policy core to the plans of one recovery search.
 *
 * Nothing is simulated or ranked here. The optimizer has tested the plans and the
 * overlap gate has chosen among them. This file turns their results into facts,
 * checks each plan against the rules, and keeps the trace. A plan that fails a
 * rule is withheld. A plan that passes is not promoted.
 */
import { canonicalJson, sha256 } from './engine.js';
import { unconfirmedLinks } from './gate.js';
import { percentText } from './interpretation.js';
import { interventionParts } from './phase4a.js';
import { enforceRules, evaluateFacts, POLICY_SCHEMA, SYMBOLIC_VERSION } from './symbolic.js';
/** The user's limits, as rules. They come from the same policy object the optimizer used. */
export function limitsPolicy(policy) {
    const rule = (id, title, priority, require, fact, failure, stage = 'eligibility') => ({ id, title, stage, priority, require, evidence: [fact], failure });
    const most = (fact, value) => ({ op: 'lte', fact, value });
    const yes = (fact) => ({ op: 'eq', fact, value: true });
    const { minDeadlineProbability: chance, maxOvertimeDays: overtime, maxCostExposure: cost, requiredApproval } = policy;
    const approvals = requiredApproval === 'dual' ? 2 : 1;
    return {
        schemaVersion: POLICY_SCHEMA, id: 'limits.search', version: policy.schemaVersion, provenance: { source: 'user-limits', description: 'Limits chosen for this search.' },
        rules: [
            ...(policy.requireVerifiedReceipt ? [rule('limits.receipt', 'The receipt was verified', 590, yes('receiptVerified'), 'receiptVerified', 'A verified receipt is required.')] : []),
            ...(chance !== null ? [rule('limits.chance', 'The plan reaches the required chance', 580, { op: 'gte', fact: 'chanceOnPlanDate', value: chance }, 'chanceOnPlanDate', `The chance is below the required ${percentText(chance)}.`)] : []),
            ...(policy.protectMandatoryScope ? [rule('limits.mandatory-scope', 'Only optional work is deferred', 570, yes('mandatoryScopeKept'), 'mandatoryScopeKept', 'The plan defers work that nobody marked optional.')] : []),
            ...(overtime !== null ? [rule('limits.capacity', 'Extra capacity stays within the limit', 560, most('overtimeDays', overtime), 'overtimeDays', 'The plan needs more extra capacity than allowed.')] : []),
            ...(cost !== null ? [rule('limits.cost', 'The cost stays within the limit', 550, most('cost', cost), 'cost', 'The plan costs more than allowed.')] : []),
            ...(requiredApproval !== 'none' ? [rule('limits.approval', approvals === 2 ? 'Two people approve the plan' : 'One person approves the plan', 480, { op: 'gte', fact: 'approvalsRecorded', value: approvals }, 'approvalsRecorded', approvals === 2 ? 'Two people must approve this plan.' : 'One person must approve this plan.', 'authorization')] : []),
        ],
    };
}
/** Where the same fact was recorded twice, both records must agree. */
const agreed = (a, b) => b === undefined || a === b ? a : a === null || b === null ? null : { conflicting: [a, b] };
export function planFacts(plan, input) {
    const parts = interventionParts(plan.intervention);
    const { scope, gate } = input;
    const named = parts.flatMap((part) => part.kind === 'defer-scope' ? part.issueKeys : part.kind === 'unblock-dependency' ? [part.predecessor, part.successor] : 'issueKey' in part ? [part.issueKey] : []);
    const affected = (plan.affectedIssues ?? []).map((item) => item.issueKey);
    const deferred = parts.flatMap((part) => part.kind === 'defer-scope' ? part.issueKeys : []);
    const links = unconfirmedLinks(plan.intervention, input.confirmed).length;
    return {
        chanceOnPlanDate: agreed(plan.outcome?.deadlineProbability ?? null, plan.adjustedDeadlineProbability), chanceOnOriginalDate: plan.originalDeadlineProbability ?? null,
        deadlineMoveDays: parts.reduce((days, part) => days + (part.kind === 'adjust-deadline' ? part.businessDays : 0), 0), changeCount: parts.length,
        // Counted here and by the overlap gate. A difference withholds the plan.
        unconfirmedOverlaps: agreed(links, gate ? gate.unconfirmed.find((item) => item.id === plan.id)?.links.length ?? 0 : undefined),
        overtimeDays: plan.overtimeDays ?? null, cost: plan.costImpact ?? null,
        scopeAuthorized: [...named, ...affected].every((key) => Object.hasOwn(scope, key)), mandatoryScopeKept: deferred.every((key) => Object.hasOwn(scope, key) && scope[key] === 'optional'),
        withinEngineLimits: Array.isArray(plan.violations) ? plan.violations.length === 0 : null,
        evidenceComplete: input.retrievalState === 'complete', evidenceIsLive: input.live, evidenceAgeHours: input.ageHours, receiptVerified: null,
        // A search is not an approval. Approvals exist only in the approval service.
        approvalsRecorded: 0, proposerApproved: false,
    };
}
export async function reviewPlans(input) {
    const rules = enforceRules(limitsPolicy(input.policy), input.organization ?? []);
    const basis = { algorithmVersion: SYMBOLIC_VERSION, ...rules };
    const inForce = await sha256(canonicalJson(basis));
    const plans = [];
    for (const plan of input.plans) {
        const facts = planFacts(plan, input);
        const evaluation = evaluateFacts(rules, facts);
        plans.push({ id: plan.id, facts, ...evaluation, digest: await sha256(canonicalJson({ rules: inForce, id: plan.id, facts, ...evaluation })) });
    }
    // The order of the plans carries no meaning, so it does not change the digest.
    const digests = plans.map(({ id, digest }) => ({ id, digest })).sort((a, b) => a.id < b.id ? -1 : 1);
    return { ...basis, plans, digest: await sha256(canonicalJson({ rules: inForce, plans: digests })) };
}
