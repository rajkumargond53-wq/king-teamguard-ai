/**
 * Advanced Decision Intelligence: the orchestrator.
 *
 *   1. Policy-constrained optimization:  every combination of a declared pool of changes, up to a stated size, is simulated
 *      on the same seeded draws, judged by the symbolic policy core and the declared limits, and the best eligible plan is
 *      chosen by a stated objective. When no plan is eligible the answer is to abstain.
 *   2. Robustness envelope:              the chosen plan is re-simulated under declared stresses (intel-robust.ts).
 *   3. Counterfactuals:                  the smallest supported change that would make an unsuccessful decision succeed (intel-counter.ts).
 *   4. Information value:                which unknown is worth resolving first (intel-info.ts).
 *
 * The whole computation is a pure function of its input: same input, same answer, byte for byte. That is what lets a Decision
 * Passport carry the input and let a verifier recompute the result instead of trusting it.
 *
 * It never executes, approves or writes anything. A recommendation here is advice that still needs a person.
 */
import type { QuantitativeAnalysisV1 } from './contracts';
import { analyzeCriticality } from './criticality.js';
import { runCounterfactual, type CounterfactualResult } from './intel-counter.js';
import { runInformation, type InformationResult } from './intel-info.js';
import {
  INTEL_LIMITS, INTELLIGENCE_VERSION, LEGACY_INTELLIGENCE_VERSION, digestOf, graphInputOf, judgePlans, makeKernel, orderedPool, rankPlans, round, samplingHalfWidth, subsetsOf, summaryOf, validateIntelligenceInput,
  type Constraints, type EvidenceSource, type IntelligenceInput, type IntelligenceVersion, type Judged, type Objective, type PlanEval, type PlanSummary, type ScopeClass,
} from './intel-kernel.js';
import { runRobustness, type RobustnessResult } from './intel-robust.js';
import { parseRecoveryOptions, type RecoveryOptions } from './recovery.js';
import type { SingleIntervention } from './phase4a.js';

export { INTELLIGENCE_VERSION };
export const INTELLIGENCE_SCHEMA = 'king-intelligence-result-1' as const;

export interface EvidenceConfidence {
  level: 'HIGH' | 'MODERATE' | 'LOW' | 'SYNTHETIC' | 'INSUFFICIENT';
  openIssues: number; measuredOpenIssues: number; assumedOpenIssues: number;
  /** Open issues whose estimate is one value, so the model gives them no spread. Absent in results made with version 1.0.0. */
  singleValueOpenIssues?: number;
  measuredShare: number | null; criticalOpen: number; criticalMeasured: number;
  retrievalComplete: boolean; live: boolean; drivers: string[];
  /** Says what this is: a rubric over the evidence behind the model, never a probability. */
  meaning: string;
}

export interface Decision {
  kind: 'RECOMMEND' | 'NO_CHANGE' | 'ABSTAIN';
  planId: string | null; label: string; reasons: string[];
  requiresHumanApproval: true; executes: false;
}

export interface IntelligenceResult {
  schema: typeof INTELLIGENCE_SCHEMA; algorithmVersion: string;
  state: 'complete' | 'unavailable' | 'invalid-input';
  reason: string | null;
  inputDigest: string; resultDigest: string;
  objective: Objective;
  headline: string;
  decision: Decision;
  certificate: { exhaustive: boolean; poolSize: number; maxSetSize: number; plansEvaluated: number; plansRefused: number; plansEligible: number; lattice: string; optimality: string };
  /** The three questions kept apart. Delivery chance is a model output. Evidence confidence is a rubric. Robustness is a stress result. */
  delivery: { chanceOriginal: number | null; chancePlan: number | null; samplingHalfWidth: number | null; runs: number; seed: number; basis: string } | null;
  evidence: EvidenceConfidence;
  baseline: PlanSummary | null; recommended: PlanSummary | null;
  eligible: PlanSummary[];
  nearest: Array<PlanSummary & { reasons: string[] }>;
  exclusions: Array<{ reason: string; count: number }>;
  refused: Array<{ label: string; reason: string }>;
  robustness: RobustnessResult; counterfactual: CounterfactualResult; information: InformationResult;
  /** The symbolic core's judgement of the most relevant plans, in the shape the Z3 evidence reads. */
  review: { digest: string; policyIds: string[]; plans: Array<{ id: string; eligibility: 'ELIGIBLE' | 'WITHHELD'; facts: Record<string, unknown> }> } | null;
  /** What was computed, verified, assumed or not established, in plain words. */
  statements: { computed: string[]; verified: string[]; assumed: string[]; notEstablished: string[] };
}

const percent = (value: number | null) => value === null ? 'unknown' : `${Math.round(value * 100)}%`;

export function assessEvidence(input: IntelligenceInput, version: IntelligenceVersion = INTELLIGENCE_VERSION): EvidenceConfidence {
  const done = new Set(input.graph.doneKeys); const open = input.graph.issueKeys.filter((key) => !done.has(key));
  const measured = open.filter((key) => input.evidenceSources[key] === 'jira-original-estimate');
  const critical = input.criticalKeys.filter((key) => !done.has(key)); const criticalMeasured = critical.filter((key) => input.evidenceSources[key] === 'jira-original-estimate');
  const share = open.length ? measured.length / open.length : null;
  const drivers: string[] = [];
  if (input.retrievalState !== 'complete') drivers.push('The Jira retrieval was partial.');
  if (!input.live) drivers.push('The evidence is a bundled synthetic scenario, not Jira.');
  if (open.length - measured.length > 0) drivers.push(`${open.length - measured.length} open issue(s) use an assumed or missing duration.`);
  if (critical.length > criticalMeasured.length) drivers.push(`${critical.length - criticalMeasured.length} critical-path issue(s) rest on an assumption.`);
  // One value per estimate gives a schedule with no spread. That is weaker evidence than a range, so the rating cannot be HIGH.
  const legacy = version === LEGACY_INTELLIGENCE_VERSION;
  const single = open.filter((key) => input.graph.durationsByIssue[key].optimisticDays === input.graph.durationsByIssue[key].pessimisticDays).length;
  if (!legacy && single > 0) drivers.push(`${single} of ${open.length} open issue(s) have a single-value estimate, so their uncertainty is not modeled.`);
  const ranged = legacy || single === 0;
  const level: EvidenceConfidence['level'] = input.retrievalState !== 'complete' || open.length === 0 ? 'INSUFFICIENT' : !input.live ? 'SYNTHETIC' : share === 1 && ranged ? 'HIGH' : share !== null && share >= 0.8 && critical.length === criticalMeasured.length ? 'MODERATE' : 'LOW';
  return { level, openIssues: open.length, measuredOpenIssues: measured.length, assumedOpenIssues: open.length - measured.length, ...(legacy ? {} : { singleValueOpenIssues: single }), measuredShare: share === null ? null : round(share), criticalOpen: critical.length, criticalMeasured: criticalMeasured.length, retrievalComplete: input.retrievalState === 'complete', live: input.live, drivers,
    meaning: legacy ? 'A rubric over how much of the model rests on Jira estimates and not on assumptions. It is not a probability and says nothing about whether the estimates are right.'
      : 'A rubric over how much of the model rests on Jira estimates, and whether those estimates carry a range. It is not a probability and says nothing about whether the estimates are right.' };
}

function emptyResult(input: IntelligenceInput | null, state: 'unavailable' | 'invalid-input', reason: string, inputDigest: string, version: IntelligenceVersion = INTELLIGENCE_VERSION): IntelligenceResult {
  const evidence: EvidenceConfidence = input ? assessEvidence(input, version) : { level: 'INSUFFICIENT', openIssues: 0, measuredOpenIssues: 0, assumedOpenIssues: 0, measuredShare: null, criticalOpen: 0, criticalMeasured: 0, retrievalComplete: false, live: false, drivers: [reason], meaning: '' };
  const na = (message: string) => ({ state: 'not-applicable' as const, algorithmVersion: '', reason: message, subjectId: null, subject: null, nominalChance: null, rows: [], summary: null, note: message });
  return {
    schema: INTELLIGENCE_SCHEMA, algorithmVersion: version, state, reason, inputDigest, resultDigest: '', objective: input?.objective ?? 'least-change',
    headline: `No recommendation. ${reason}`, decision: { kind: 'ABSTAIN', planId: null, label: 'No recommendation', reasons: [reason], requiresHumanApproval: true, executes: false },
    certificate: { exhaustive: false, poolSize: 0, maxSetSize: 0, plansEvaluated: 0, plansRefused: 0, plansEligible: 0, lattice: 'Nothing was searched.', optimality: 'Not applicable.' },
    delivery: null, evidence, baseline: null, recommended: null, eligible: [], nearest: [], exclusions: [], refused: [],
    robustness: na(reason), counterfactual: { state: 'not-applicable', algorithmVersion: '', reason, target: null, baselineChance: null, items: [], requiresConfirmation: [], none: null, bounds: {} as never, evaluations: 0, limitations: [] },
    information: { state: 'unavailable', algorithmVersion: '', reason, unit: '', evpi: null, evpiAllPlans: null, actions: { eligible: 0, total: 0 }, issues: [], missing: [], confirmations: [], notes: [] },
    review: null, statements: { computed: [], verified: [], assumed: [], notEstablished: ['Nothing was computed.', reason] },
  };
}

export type IntelligenceStage = 'validate' | 'simulate' | 'policy' | 'criticality' | 'robustness' | 'counterfactual' | 'information' | 'digest' | 'end';
export interface RunOptions {
  /** Which version of the wording and evidence rubric to produce. A verifier passes the version the stored result names. */
  version?: IntelligenceVersion;
  /** Called when a stage starts, for timing. Nothing it sees or does enters the result. */
  onStage?: (stage: IntelligenceStage) => void;
  /** Called before every plan and stage. It may throw to stop the run. A stopped run gives no result at all, never a partial one. */
  guard?: () => void;
}

/** The answer when a run was not made, for example because the release is larger than the host supports. */
export const refuseIntelligence = (reason: string): IntelligenceResult => emptyResult(null, 'unavailable', reason, '');

export async function runIntelligence(raw: IntelligenceInput, options: RunOptions = {}): Promise<IntelligenceResult> {
  const version = options.version ?? INTELLIGENCE_VERSION;
  const stage = (name: IntelligenceStage) => { options.guard?.(); options.onStage?.(name); };
  stage('validate');
  const problem = validateIntelligenceInput(raw);
  if (problem) return emptyResult(null, 'invalid-input', problem, '', version);
  const input = raw; const inputDigest = await digestOf({ version, input });
  if (input.retrievalState !== 'complete') return emptyResult(input, 'unavailable', 'The Jira retrieval was partial, and a partial picture cannot support a release decision.', inputDigest, version);
  const graphInput = graphInputOf(input.graph);
  stage('simulate');
  const kernel = makeKernel(graphInput, input.seed, input.scope, 0, options.guard);
  if (!kernel) return emptyResult(input, 'invalid-input', 'The dependency graph has a cycle or is outside the supported size.', inputDigest, version);
  const target = input.constraints.policy.minDeadlineProbability;

  // 1. Every subset of the pool, up to the stated size. The numbering is fixed, so the answer never depends on input order.
  const pool = orderedPool(input.candidates); const plans: PlanEval[] = []; let index = 0;
  for (const parts of subsetsOf(pool, input.maxSetSize)) plans.push(kernel.evaluate(parts, `plan-${String(index++).padStart(2, '0')}`));
  const baseline = plans[0];
  stage('policy');
  const { judged, review } = await judgePlans(plans, input);
  const refused = plans.filter((plan) => plan.refused !== null);
  const eligibleJudged = judged.filter((item) => item.eligible);
  const ranked = rankPlans(eligibleJudged.map((item) => item.plan), input.objective);
  const best = ranked[0] ?? null;

  const reasonCounts = new Map<string, number>();
  for (const item of judged) if (!item.eligible) for (const reason of item.reasons.length ? item.reasons : item.needsConfirmation ? ['A link has no recorded reason that it can overlap.'] : ['A policy rule withheld it.']) reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  const exclusions = [...reasonCounts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 8).map(([reason, count]) => ({ reason, count }));
  const nearest = judged.filter((item) => !item.eligible && item.plan.refused === null).map((item) => ({ item, plan: item.plan }))
    .sort((a, b) => (b.plan.chanceOriginal ?? 0) - (a.plan.chanceOriginal ?? 0) || a.plan.changeCount - b.plan.changeCount || (a.plan.id < b.plan.id ? -1 : 1)).slice(0, 5)
    .map(({ item, plan }) => ({ ...summaryOf(plan), reasons: item.reasons.length ? item.reasons.slice(0, 4) : item.needsConfirmation ? ['A link has no recorded reason that it can overlap.'] : ['A policy rule withheld it.'] }));

  let decision: Decision;
  if (!best) {
    const top = exclusions[0]?.reason;
    // The cause of an abstention and the most common reason a candidate was withheld are different things, so they are stated apart.
    // 1. The plan as it stands: does it reach the required chance?
    const baselineChance = baseline.chancePlan;
    const baselineFails = target !== null && baselineChance !== null && baselineChance < target;
    // 2. Candidates that do reach the required chance but were still withheld, and why.
    const reachers = judged.filter((item) => !item.eligible && item.plan.refused === null && target !== null && (item.plan.chancePlan ?? 0) >= target);
    const reacherReasons = new Map<string, number>();
    for (const item of reachers) for (const reason of item.reasons.length ? item.reasons : item.needsConfirmation ? ['A link has no recorded reason that it can overlap.'] : ['A policy rule withheld it.']) reacherReasons.set(reason, (reacherReasons.get(reason) ?? 0) + 1);
    const reacherTop = [...reacherReasons].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    const cause: string[] = [];
    if (baselineFails) cause.push(`The plan as it stands does not reach the required chance (${percent(baselineChance)}; ${percent(target)} is required).`);
    cause.push(reachers.length
      ? `${reachers.length} plan${reachers.length === 1 ? '' : 's'} would reach the required chance, but ${reachers.length === 1 ? `it is withheld: ${reacherTop}` : `each one fails at least one limit. The most common reason among them: ${reacherTop}`}`
      : 'No plan reaches the required chance within your limits.');
    decision = { kind: 'ABSTAIN', planId: null, label: 'No recommendation', requiresHumanApproval: true, executes: false,
      reasons: version === LEGACY_INTELLIGENCE_VERSION
        ? [`None of the ${plans.length - refused.length} plans that could be simulated is eligible under your limits.`, ...(top ? [`Most common reason: ${top}`] : []), 'TeamGuard does not recommend a plan that fails a limit.']
        : [`None of the ${plans.length - refused.length} plans that could be simulated is eligible under your limits.`, ...cause, ...(top && top !== reacherTop ? [`Most common reason a plan was withheld, across all candidates: ${top}`] : []), 'TeamGuard does not recommend a plan that fails a limit.'] };
  } else if (best.changeCount === 0) {
    decision = { kind: 'NO_CHANGE', planId: best.id, label: 'Proceed as planned', requiresHumanApproval: true, executes: false, reasons: ['The plan as it stands is eligible and meets the required chance. No change is needed.'] };
  } else {
    decision = { kind: 'RECOMMEND', planId: best.id, label: best.label, requiresHumanApproval: true, executes: false,
      reasons: [input.objective === 'least-change' ? 'It is the eligible plan that asks the least of the team: no date move first, then fewest changes, then least faster work.' : 'It is the eligible plan with the highest chance of meeting the original date.',
        `${ranked.length} of ${plans.length - refused.length} simulated plans are eligible.`] };
  }
  // Invariant, checked every time: a recommendation is always an eligible plan.
  if (best && !eligibleJudged.some((item) => item.plan.id === best.id)) throw new Error('Internal check failed: the chosen plan is not eligible.');

  stage('criticality'); const criticality = analyzeCriticality(graphInput, input.seed, kernel.cache);
  stage('robustness'); const robustness = runRobustness(input, best, ranked, kernel);
  stage('counterfactual'); const counterfactual = await runCounterfactual(input, kernel, baseline, criticality);
  stage('information'); const information = await runInformation(input, plans, judged, criticality);
  const evidence = assessEvidence(input, version);

  const reviewPlans = [...new Set([baseline.id, ...(best ? [best.id] : []), ...nearest.map((item) => item.id)])].slice(0, 8);
  const reviewOut = { digest: review.digest, policyIds: review.policies.map((policy) => policy.id), plans: reviewPlans.map((id) => { const entry = review.plans.find((item) => item.id === id)!; return { id, eligibility: entry.eligibility, facts: entry.facts as Record<string, unknown> }; }) };
  const shown = best ?? baseline;
  const delivery = shown.chancePlan === null && shown.chanceOriginal === null ? null : { chanceOriginal: shown.chanceOriginal, chancePlan: shown.chancePlan, samplingHalfWidth: shown.chancePlan === null ? null : round(samplingHalfWidth(shown.chancePlan)), runs: 1000, seed: input.seed, basis: best ? `Chance for ${best.id} under the model.` : 'Chance for the plan as it stands (no change), under the model.' };
  const headline = decision.kind === 'ABSTAIN'
    ? `No recommendation: no plan is eligible. As it stands the chance is ${percent(baseline.chancePlan)}${target === null ? '' : ` and ${percent(target)} is required`}.`
    : decision.kind === 'NO_CHANGE' ? `Proceed as planned: ${percent(baseline.chancePlan)} chance${target === null ? '' : ` against ${percent(target)} required`}, evidence confidence ${evidence.level}.`
      : `Recommended: ${best!.label}. ${percent(best!.chancePlan)} chance on its date${target === null ? '' : ` (${percent(target)} required)`}${robustness.summary ? `, holds in ${robustness.summary.holds} of ${robustness.summary.scenarios} stress scenarios` : ''}, evidence confidence ${evidence.level}.`;
  const partial = refused.length;
  const result: Omit<IntelligenceResult, 'resultDigest'> = {
    schema: INTELLIGENCE_SCHEMA, algorithmVersion: version, state: 'complete', reason: null, inputDigest, objective: input.objective, headline, decision,
    certificate: {
      exhaustive: true, poolSize: pool.length, maxSetSize: input.maxSetSize, plansEvaluated: plans.length - partial, plansRefused: partial, plansEligible: ranked.length,
      lattice: `Every combination of the ${pool.length} candidate change(s), from none up to ${input.maxSetSize} at a time (${plans.length} plans in all).`,
      optimality: best
        ? `The chosen plan is the best eligible plan inside this lattice, on these 1,000 seeded draws, by the objective "${input.objective}". Plans outside the lattice, other change sizes, and other draws were not searched, so it is not a proof of global optimality.`
        : `No plan inside this lattice is eligible on these 1,000 seeded draws. Plans outside the lattice, other change sizes, and other draws were not searched, so this does not show that no recovery exists.`,
    },
    delivery, evidence, baseline: summaryOf(baseline), recommended: best ? summaryOf(best) : null,
    eligible: ranked.slice(0, INTEL_LIMITS.resultPlans).map(summaryOf), nearest, exclusions,
    refused: refused.slice(0, 10).map((plan) => ({ label: plan.label, reason: plan.refused as string })),
    robustness, counterfactual, information, review: reviewOut,
    statements: {
      computed: [
        `${plans.length - partial} plans were simulated on the same 1,000 seeded draws (seed ${input.seed}).`,
        `${robustness.summary ? `${robustness.summary.scenarios} stress scenarios were re-simulated.` : 'No stress scenarios were run.'}`,
        `${counterfactual.state === 'computed' ? `${counterfactual.evaluations} counterfactual changes were simulated.` : 'No counterfactual search was needed or possible.'}`,
        information.state === 'computed' || information.state === 'forced-choice' ? `Information value was estimated over ${information.actions.total} alternatives.` : 'Information value was not computed.',
      ],
      verified: ['Eligibility was decided by the symbolic policy core, the same rules the policy review uses.', 'The chosen plan was checked to be eligible before it was named.', 'A Decision Passport lets a verifier recompute this whole result from its input.'],
      assumed: [
        'Durations follow a triangular distribution around each estimate.', 'Dependencies are the Jira Blocks links; no other relation delays work.',
        'A shorter duration, an overlapping link or a later date is a hypothesis the team must confirm.', ...(evidence.assumedOpenIssues ? [`${evidence.assumedOpenIssues} open issue(s) use an assumed or missing duration.`] : []),
      ],
      notEstablished: [
        'Execution is never authorized here. A person must approve any change.', 'Real-world feasibility is not proved: the model checks arithmetic on estimates, not whether the work can be done.',
        'Calibration against real past delivery is not established for these chances.', 'The stress grid is finite. A scenario that was not tested may break the plan.',
      ],
    },
  };
  stage('digest'); const resultDigest = await digestOf(result); stage('end');
  return { ...result, resultDigest };
}

// ---------------------------------------------------------------------------------------------------------------------
// Building the input from a live analysis, and checking what a person asked for.

export interface IntelligenceOptions {
  recovery: RecoveryOptions;
  resources: Constraints['resources'];
  requireMeasuredEstimates: boolean;
  objective: Objective; maxSetSize: 1 | 2 | 3;
  utility: IntelligenceInput['utility'];
}

const finiteOrNull = (value: unknown, maximum: number): number | null | undefined => value === null ? null : typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum ? value : undefined;

/** Check untrusted options. Returns null when anything is missing or out of bounds. Known fields only are copied. */
export function parseIntelligenceOptions(value: unknown): IntelligenceOptions | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, any>; const recovery = parseRecoveryOptions(raw.recovery);
  if (!recovery || !raw.resources || typeof raw.resources !== 'object') return null;
  const reductionDaysBudget = finiteOrNull(raw.resources.reductionDaysBudget, 1000); const maxChanges = finiteOrNull(raw.resources.maxChanges, 10); const maxDeadlineMoveDays = finiteOrNull(raw.resources.maxDeadlineMoveDays, 365);
  if (reductionDaysBudget === undefined || maxChanges === undefined || maxDeadlineMoveDays === undefined || (maxChanges !== null && !Number.isInteger(maxChanges)) || (maxDeadlineMoveDays !== null && !Number.isInteger(maxDeadlineMoveDays))) return null;
  if (typeof raw.requireMeasuredEstimates !== 'boolean' || !['least-change', 'max-chance'].includes(raw.objective) || ![1, 2, 3].includes(raw.maxSetSize)) return null;
  let utility: IntelligenceOptions['utility'] = null;
  if (raw.utility !== null && raw.utility !== undefined) {
    const u = raw.utility; if (!u || typeof u !== 'object' || ![u.deadlineSuccess, u.completionDayPenalty, u.retainedIssue].every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1_000_000) || u.completionDayPenalty < 0) return null;
    utility = { deadlineSuccess: u.deadlineSuccess, completionDayPenalty: u.completionDayPenalty, retainedIssue: u.retainedIssue };
  }
  return { recovery, resources: { reductionDaysBudget, maxChanges, maxDeadlineMoveDays }, requireMeasuredEstimates: raw.requireMeasuredEstimates, objective: raw.objective, maxSetSize: raw.maxSetSize, utility };
}

/** Pick at most eight candidates: the date, then the strongest speed-ups, links, and deferrals. The cap keeps the search exhaustive. */
export function candidatePool(proposed: SingleIntervention[]): SingleIntervention[] {
  const kinds = (kind: SingleIntervention['kind'], count: number) => proposed.filter((part) => part.kind === kind).slice(0, count);
  return [...kinds('adjust-deadline', 1), ...kinds('reduce-duration', 3), ...kinds('unblock-dependency', 2), ...kinds('defer-scope', 2)].slice(0, INTEL_LIMITS.pool);
}

export function intelligenceInputFrom(baseline: QuantitativeAnalysisV1, graph: { capturedAt: string; deadline: string | null; seed: number; doneKeys: string[]; durationsByIssue: IntelligenceInput['graph']['durationsByIssue'] }, options: IntelligenceOptions, proposed: SingleIntervention[], live: boolean): IntelligenceInput {
  const issueKeys = baseline.evidence.issues.map((item) => item.key).sort();
  const scope: Record<string, ScopeClass> = Object.fromEntries(issueKeys.map((key) => [key, options.recovery.optionalIssueKeys.includes(key) ? 'optional' : 'unclassified']));
  const evidenceSources: Record<string, EvidenceSource> = Object.fromEntries(baseline.evidence.issues.map((item) => [item.key, item.durationSource as EvidenceSource]));
  const { recovery } = options;
  const policy = { schemaVersion: '1.0.0' as const, minDeadlineProbability: graph.deadline === null ? null : recovery.targetProbability, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: recovery.requiredApproval, requireCompleteEvidence: true, requireVerifiedReceipt: false };
  return {
    graph: { capturedAt: graph.capturedAt, issueKeys, doneKeys: [...graph.doneKeys].sort(), dependencies: baseline.evidence.dependencies, durationsByIssue: graph.durationsByIssue, deadline: graph.deadline },
    seed: graph.seed, scope, candidates: candidatePool(proposed), maxSetSize: options.maxSetSize, objective: options.objective,
    constraints: { policy, resources: options.resources, evidence: { requireMeasuredEstimates: options.requireMeasuredEstimates }, confirmedOverlaps: recovery.confirmedOverlaps ?? [] },
    evidenceSources, criticalKeys: baseline.cpm?.state === 'computed' ? [...baseline.cpm.criticalPath] : [], retrievalState: baseline.retrieval.state, live, utility: options.utility,
  };
}

export type { Judged };
