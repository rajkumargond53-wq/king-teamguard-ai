/**
 * The two Rovo actions, with their results in plain words.
 *
 * rovo-read.js calculates nothing new: it selects and checks engine output, and its
 * field names suit code. The agent repeats field names to users, although its prompt
 * forbids it. Hosted 3.23.0 showed names such as "remainingForecast". So this file
 * gives the agent labels and sentences only. If it repeats one, the user can read it.
 *
 * No figure is calculated or rounded a second time, except that days are cut to two
 * decimals. Anything without a known wording is left out or described in general words,
 * never passed on as a code.
 */
import { explainDecision as readDecision, verifyDecisionReceipt as readReceipt } from './rovo-read.js';

const STATES = {
  complete: 'Complete', partial: 'Partial', computed: 'Complete', 'insufficient-evidence': 'Not enough evidence', unavailable: 'Not available', 'invalid-input': 'The input is not valid',
  verified: 'Verified', tampered: 'Integrity check failed', invalid: 'Not a valid receipt', 'unsupported-version': 'This receipt version is not supported', failed: 'Could not be verified',
};
const PROBLEMS = {
  MISSING_DURATION: 'Some issues have no estimate.', CYCLE: 'Blocking links form a circle.', MISSING_ENDPOINT: 'A blocking link leads to an issue outside this evidence.', DUPLICATE_ISSUE: 'An issue appears twice.',
  SELF_DEPENDENCY: 'An issue blocks itself.', INVALID_DURATION: 'An estimate is not valid.', INVALID_INPUT: 'Part of the input is not valid.', DURATION_UNCERTAINTY_NOT_MODELED: 'The estimates carry no range, so the forecast shows no uncertainty.',
};
const READING = { RETRIEVAL_BUDGET_EXHAUSTED: 'The time limit for reading Jira was reached.', PAGE_LIMIT_REACHED: 'The limit of pages was reached.' };
const ESTIMATES = { 'jira-original-estimate': 'Jira original estimate', 'human-estimate': 'Estimate supplied by the user', missing: 'No estimate' };
const stateText = (state) => STATES[state] ?? 'Not available';
const daysText = (value) => typeof value === 'number' ? `${Number(value.toFixed(2))} business ${value === 1 ? 'day' : 'days'}` : 'Not available';
const list = (items, empty) => items?.length ? items : empty;
const NO_CANDIDATE_POLICY = 'The policy was not evaluated because no candidate was evaluated.';
/** Leave out what does not exist. An empty label would invite a guess. */
const present = (entries) => Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null && value !== undefined));

const finish = (days) => days ? { '50% of runs finish within': daysText(days.p50Days), '80% of runs finish within': daysText(days.p80Days), '95% of runs finish within': daysText(days.p95Days) } : {};
const range = (days) => days ? `${daysText(days.optimisticDays)} at best, ${daysText(days.mostLikelyDays)} most likely, ${daysText(days.pessimisticDays)} at worst` : 'No estimate';

function changeText(entry) {
  return present({
    Entry: entry.entry, Plan: entry.summary,
    'Chances of meeting the deadline': entry.chancesOfMeetingDeadline.filter((item) => item.chance !== null).map((item) => `${item.label}: ${item.chance}`),
    'Finish with this change': finish(entry.outcomeWithThisChange),
    'Policy result': entry.policyCheck, Recommendation: entry.recommendation, Limits: entry.approval, Warning: entry.warning ?? 'None',
    'Why it was tested': entry.testedBecause ?? null,
  });
}

function recoveryText(recovery) {
  if (!recovery.testedChanges) return { Result: 'No change was tested', Reason: recovery.reason, 'Policy result': NO_CANDIDATE_POLICY };
  const { decision, policyCheck, coverage } = recovery;
  const noneEvaluated = coverage.singleChanges.tested === 0 && coverage.combinations.tested === 0;
  const policyResult = noneEvaluated ? NO_CANDIDATE_POLICY
    : policyCheck ? [policyCheck.coverage, policyCheck.conflicts, policyCheck.heldBack, policyCheck.chosen, policyCheck.meaning].filter(Boolean)
      : 'Candidates were evaluated, but no policy result is available.';
  return present({
    Recommendation: present({ Result: decision.title, Plan: decision.recommendedPlan ?? 'No plan is recommended', Reason: decision.reason, Note: decision.note, 'Optional improvement, not recommended': decision.optionalPlan }),
    'Plans tested': recovery.coverage.statement,
    'Unconfirmed overlaps': recovery.unconfirmedOverlaps.statement,
    'What the search covers': recovery.searchMeaning,
    'Policy result': policyResult,
    'Current plan, with no change': { 'Chance of meeting the deadline': recovery.currentPlan.outcome.deadlineProbability ?? 'No deadline was given', ...finish(recovery.currentPlan.outcome) },
    'Single changes': list(recovery.testedChanges.map(changeText), 'None was tested'),
    Combinations: list(recovery.testedCombinations.map(changeText), 'None was tested'),
    Approval: 'Every plan needs approval by a person.', Cost: recovery.cost, 'What this does not say': recovery.limits,
    'Receipt SHA-256': recovery.receiptDigest, 'Evidence SHA-256': recovery.evidenceDigest,
  });
}

/** The decision intelligence answer. Every label is a sentence the agent can repeat. The three kinds of confidence stay apart. */
function intelligenceText(run) {
  if (run.state !== 'complete') return { Recommendation: run.recommendation, Reason: run.reason };
  const change = run.smallestChangeThatWouldSucceed;
  return present({
    Recommendation: run.recommendation, Summary: run.headline, Reasons: run.reasons,
    'Chance of meeting the date, as modeled': run.deliveryChance.value,
    'Evidence confidence': `${run.evidenceConfidence.value}. This is a rubric, not a probability. ${run.evidenceConfidence.openIssuesWithJiraEstimate} open issues use a Jira estimate.`,
    'Evidence confidence drivers': list(run.evidenceConfidence.drivers, null),
    'Stress scenarios the plan still survives': run.robustness.value === 'Not applicable' ? `Not applicable. ${run.robustness.reason}` : `${run.robustness.value}. The worst case is ${run.robustness.worstCase} (${run.robustness.worstScenario}).`,
    'Smallest change that would succeed': change.change ? { Change: change.change, 'Chance before': change.chanceBefore, 'Chance after': change.chanceAfter, Why: change.why, Note: 'The team must confirm that this is possible. It is a hypothesis.' } : (change.none ?? change.note),
    'What to find out first': run.findOutFirst.estimatesWorthConfirming?.length ? { 'Estimates worth confirming': run.findOutFirst.estimatesWorthConfirming, Note: run.findOutFirst.note } : run.findOutFirst.note,
    'Plans evaluated': run.plansEvaluated, 'Plans eligible': run.plansEligible, 'What the search covers': run.optimalityNote,
    Computed: run.computed, Assumed: run.assumed, 'What this does not establish': run.notEstablished,
    Approval: 'Every plan needs approval by a person. Nothing was executed.',
  });
}

function sensitivityText(sensitivity) {
  return { Result: stateText(sensitivity.state), 'Effect of shortening one issue': list(sensitivity.items.map((item) => present({
    Issue: item.issueKey, Change: typeof item.intervention?.durationReductionDays === 'number' ? `${daysText(item.intervention.durationReductionDays)} shorter` : null,
    'Typical finish before': daysText(item.baseline?.p50Days), 'Typical finish after': daysText(item.intervention?.p50Days),
    'On the critical path': item.critical ? 'Yes' : 'No', 'Schedule slack': daysText(item.slackDays),
  })), 'None was tested') };
}

/** Exported for tests. `result` is what rovo-read.js returns. */
export function readableDecision(result) {
  // A refusal carries a code and, for developers, the categories of unexpected fields.
  if (result.state === 'unavailable' && result.message) return { Result: 'Not available', Reason: result.message, 'Jira was read': 'No', 'Forecast verdict': 'No forecast verdict is available.', 'Policy result': NO_CANDIDATE_POLICY };
  const { retrieval, monteCarlo, remainingForecast: remaining, cpm, policyVerdict: verdict, methodology } = result;
  return present({
    Result: stateText(result.state), Project: result.projectKey, Source: 'Jira, read with the permissions of this user', 'Read at': result.fetchedAt,
    Deadline: methodology.deadline ?? 'None given',
    Evidence: `${retrieval?.issueCount ?? result.issues.length + result.issuesOmittedFromOutput} issues. Reading Jira: ${stateText(retrieval?.state).toLowerCase()}.${retrieval?.warning ? ` ${READING[retrieval.warning] ?? 'Jira returned only part of the evidence.'}` : ''}`,
    Problems: list(result.validationCodes.map((code) => PROBLEMS[code] ?? 'Part of the evidence could not be used.'), null),
    'Issues without an estimate': list(result.missingEstimateIssueKeys, null), 'Number of issues without an estimate': result.missingEstimateCount || null,
    'Next step': result.nextStep,
    'Forecast verdict': verdict.state === 'decided' ? present({ Result: verdict.verdict, Reasons: verdict.reasons, Cautions: list(verdict.cautions, null), 'Required chance': verdict.requiredProbability, 'NO-GO below': verdict.noGoBelow, Meaning: verdict.meaning }) : 'Not given, because the user named no required chance.',
    'Policy result': result.recovery || result.decisionIntelligence ? null : NO_CANDIDATE_POLICY,
    'Total schedule': monteCarlo.state === 'computed' ? present({ Meaning: 'The current plan with no change. It counts every issue in full, finished or not.', 'Chance of meeting the deadline': monteCarlo.deadlineSuccessProbability ?? 'No deadline was given', ...finish(monteCarlo.completionDays),
      'Critical path': cpm.criticalPath, 'Critical path length': daysText(cpm.projectDurationDays) }) : 'No forecast, because the evidence is not complete.',
    'Remaining work': remaining ? present({ Meaning: 'Time still needed for open work, counted from the time Jira was read.', Result: stateText(remaining.state), Reason: remaining.reason,
      'Chance of meeting the deadline': remaining.deadlineSuccessProbability, ...finish(remaining.completionDays), Assumptions: list(remaining.assumptions, null) }) : null,
    Recovery: result.recovery ? recoveryText(result.recovery) : null,
    'Decision intelligence': result.decisionIntelligence ? intelligenceText(result.decisionIntelligence) : null,
    'Effect of single issues': result.sensitivity ? sensitivityText(result.sensitivity) : null,
    Receipt: result.receipt ? present({ Result: stateText(result.receipt.state), 'Receipt SHA-256': result.receipt.digest, 'Dependency graph SHA-256': result.receipt.graphHash }) : null,
    Issues: result.issues.map((issue) => ({ Issue: issue.key, 'Estimate from': ESTIMATES[issue.durationSource] ?? 'No estimate', Estimate: range(issue.modeledDurationDays) })),
    'Further issues not listed': result.issuesOmittedFromOutput || null,
    'Blocking links': list(result.dependencies.map((link) => `${link.predecessor} blocks ${link.successor}`), 'None'), 'Further links not listed': result.dependenciesOmittedFromOutput || null,
    'User estimates': result.assumptions, 'Estimates supplied by the user': list(result.appliedAssumptions.map((item) => `${item.issueKey}: ${range(item)}`), null),
    Limitations: result.limitations, Method: `${methodology.runCount} simulated runs with seed ${methodology.seed}. Business days from Monday to Friday, without holidays.`,
  });
}

export async function explainDecision(payload, context) { return readableDecision(await readDecision(payload, context)); }

export async function verifyDecisionReceipt(payload, context) {
  const result = await readReceipt(payload, context);
  if (result.message) return { Result: 'Not available', Reason: result.message, 'Jira was read': 'No' };
  return { 'Receipt check': stateText(result.state), Reason: result.reason, Project: result.projectKey, 'Read at': result.fetchedAt, Source: 'Jira, read with the permissions of this user', Limitation: result.limitation };
}
