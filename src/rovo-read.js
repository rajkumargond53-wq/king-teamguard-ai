import { handler as jiraResolvers } from './jira-admin-page.js';
import { decide, DEFAULT_VERDICT_POLICY } from './quant/runtime/verdict.js';
import { deadlineMove, describeIntervention, interpretDecision, percentText, shareFromPercent } from './quant/runtime/interpretation.js';
import { unpackReview } from './quant/runtime/policy-pack.js';
import { permitted, summarizeReview, withheldReasons } from './quant/runtime/symbolic.js';

const KEY = /^[A-Z][A-Z0-9_]{0,49}$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
const MODES = new Set(['baseline', 'sensitivity', 'receipt', 'recovery', 'intelligence']);
// Fixed options for the read-only recovery mode. The model cannot widen them:
// it cannot declare work optional, move the deadline or lower the approval rule.
// The deadline target is left to a person, so every tested change is compared.
/** Limits for the agent's decision intelligence answer. A person who wants other limits uses Decision Lab. Blank limits are stated as "not limited". */
const ROVO_INTELLIGENCE = { resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, requireMeasuredEstimates: false, objective: 'least-change', maxSetSize: 2, utility: null };
const ROVO_RECOVERY = { targetProbability: null, shortenDays: 1, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human', combineChanges: true };
const MAX_ROVO_ASSUMPTIONS = 50;
const MAX_ROVO_ASSUMPTION_BYTES = 16 * 1024;
const ASSUMPTION_FIELDS = ['issueKey', 'optimisticDays', 'mostLikelyDays', 'pessimisticDays'];
export { KEY, ISSUE_KEY, ROVO_INTELLIGENCE, ROVO_RECOVERY, validateActionPayload, parseUtcDeadline, parseDurationAssumptions };
const fail = (code, message, diagnostic) => ({ state: 'unavailable', code, message, live: false, ...(diagnostic ? { diagnostic } : {}) });
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Rovo documents direct action inputs beside an optional platform context. Its
// fields are never treated as authority; the second Forge argument is trusted.
function validateActionPayload(payload, fields) {
  if (!isObject(payload)) return fail('INVALID_INPUT_SHAPE', 'Action inputs must be an object.', { payloadKind: Array.isArray(payload) ? 'array' : payload === null ? 'null' : typeof payload });
  // Hosted Rovo supplied orgId outside the documented inputs. Its value is
  // never read; only the trusted Forge context selects the Jira user/site.
  const unknownFields = Object.keys(payload).filter((key) => key !== 'orgId' && !fields.has(key));
  const unknownFieldCount = unknownFields.length;
  if (unknownFieldCount) {
    const fieldCategories = [...new Set(unknownFields.map((key) =>
      ['cloudId', 'moduleKey', 'jira', 'confluence'].includes(key) ? 'documented-context-member-at-top-level'
        : ['inputs', 'payload'].includes(key) ? 'input-envelope'
          : ['principal', 'actorAccountId', 'installation', 'installContext'].includes(key) ? 'forge-invocation-context-member-at-top-level'
            : 'other'))].sort();
    return fail('UNEXPECTED_ACTION_FIELD', 'Action inputs contain an unexpected top-level field.', {
    unknownFieldCount: Math.min(unknownFieldCount, 100),
    hasInputsEnvelope: Object.hasOwn(payload, 'inputs'),
    hasPayloadEnvelope: Object.hasOwn(payload, 'payload'),
    // Only fixed category names are returned. Unknown key names and all values
    // remain private, including any model-generated text that resembles a key.
    fieldCategories,
  });
  }
  if (payload.context !== undefined && !isObject(payload.context)) return fail('INVALID_PLATFORM_CONTEXT', 'Action context must be an object.');
  return null;
}

function parseUtcDeadline(value) {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return undefined;
  const normalized = `${match[1]}.${(match[2] ?? '000').padEnd(3, '0')}Z`;
  return Number.isNaN(Date.parse(normalized)) || new Date(normalized).toISOString() !== normalized ? undefined : normalized;
}

// Native actions accept scalar parameters. Decode the JSON string at the Rovo
// boundary, then let the shared dashboard resolver validate duration values and
// check that each named issue was actually retrieved with Jira asUser.
function parseDurationAssumptions(value, projectKey) {
  if (value === undefined) return [];
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_ROVO_ASSUMPTION_BYTES) return null;
  let items;
  try { items = JSON.parse(value); } catch { return null; }
  if (!Array.isArray(items) || items.length > MAX_ROVO_ASSUMPTIONS) return null;
  for (const item of items) {
    if (!isObject(item) || Object.keys(item).length !== ASSUMPTION_FIELDS.length || !ASSUMPTION_FIELDS.every((field) => Object.hasOwn(item, field))
      || typeof item.issueKey !== 'string' || !ISSUE_KEY.test(item.issueKey) || !item.issueKey.startsWith(`${projectKey}-`)) return null;
  }
  return items;
}

const ROVO_CHANGE_LIMIT = 12;
const ROVO_COMBINATION_LIMIT = 5;

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * Count one list of tested plans, from the plans themselves. `reported` is the number
 * the search says it evaluated. If that differs, or if the shown entries are not
 * distinct members of the tested ones, no number is given: a wrong count is worse
 * than none. `returned` and `omitted` always add up to `tested`.
 */
export function countCoverage(tested, shown, reported, refused) {
  const known = new Set(tested.map((plan) => plan.id));
  const listed = new Set(shown.map((plan) => plan.id));
  const consistent = known.size === tested.length && listed.size === shown.length && shown.every((plan) => known.has(plan.id))
    && reported === tested.length && Number.isInteger(refused) && refused >= 0;
  return consistent ? { state: 'counted', tested: tested.length, returned: shown.length, omitted: tested.length - shown.length, refused }
    : { state: 'unconfirmed', tested: null, returned: null, omitted: null, refused: null };
}

/** The counts as one sentence that the agent can quote, so it has no arithmetic to do. */
export function coverageStatement({ singleChanges: single, combinations }) {
  if (single.state !== 'counted' || combinations.state !== 'counted') return 'The number of tested changes could not be confirmed, so no count is given.';
  const omitted = single.omitted + combinations.omitted;
  const total = single.tested + combinations.tested;
  return `${total === 1 ? '1 plan was' : `${total} plans were`} tested: ${plural(single.tested, 'single change')} and ${plural(combinations.tested, 'combination')}. `
    + `This result holds ${plural(single.returned, 'single change')} and ${plural(combinations.returned, 'combination')}. `
    + (omitted ? `${omitted === 1 ? '1 tested plan is' : `${omitted} tested plans are`} not in it.` : 'No tested plan was left out.');
}

/**
 * Count the plans that rely on an overlap nobody has confirmed, once for every tested
 * plan and once for the plans in this result. Both counts carry their own total, because
 * "10" beside a list of nine plans once read as ten of those nine. `restricted` is the
 * list from the overlap gate. Null counts mean that it does not match the tested plans.
 */
export function countOverlaps(tested, shown, restricted, coverage) {
  const known = new Set(tested.map((plan) => plan.id));
  const ids = new Set((restricted ?? []).map((item) => item.id));
  const counted = coverage.singleChanges.state === 'counted' && coverage.combinations.state === 'counted';
  if (!counted || !Array.isArray(restricted) || ids.size !== restricted.length || ![...ids].every((id) => known.has(id))) {
    return { state: 'unconfirmed', allTestedPlans: null, plansInThisResult: null, statement: 'The number of plans with an unconfirmed overlap could not be confirmed, so no count is given.' };
  }
  const count = (plans) => ({ total: plans.length, withUnconfirmedOverlap: plans.filter((plan) => ids.has(plan.id)).length });
  const all = count(tested); const listed = count(shown);
  const say = ({ total, withUnconfirmedOverlap: some }) => `${some} of ${total}`;
  return {
    state: 'counted', allTestedPlans: all, plansInThisResult: listed,
    statement: !all.withUnconfirmedOverlap ? 'No tested plan relies on an unconfirmed overlap.'
      : `Plans that rely on an unconfirmed overlap: ${say(all)} among all tested plans, and ${say(listed)} among the plans in this result. None of them can be recommended until a person records why the work can overlap.`,
  };
}

// Rovo repeats field names and codes as they are. These words replace them.
const RECOMMENDATION = { recommended: 'Recommended for human review', blocked: 'Blocked because an overlap is not confirmed', none: 'Not recommended' };
const APPROVAL = {
  ALLOW_PROPOSAL: 'Meets the limits', REQUIRE_APPROVAL: 'Meets the limits and needs human approval', REQUIRE_DUAL_APPROVAL: 'Meets the limits and needs approval by two people',
  DENY: 'Does not meet the limits', INSUFFICIENT_EVIDENCE: 'Not enough evidence to check the limits',
};

/**
 * The chances for one change, each with a label that can be shown to a user. The date
 * moves only if the change moves it, so the last chance is left out when it stays.
 */
export function deadlineChances(current, original, proposed, movedDays) {
  const chances = [{ label: 'Current plan, without this change', chance: current }, { label: 'With this change, original deadline', chance: original }];
  if (movedDays > 0) chances.push({ label: `With this change, deadline moved by ${plural(movedDays, 'business day')}`, chance: proposed });
  return chances;
}

/** The same reading of the search as the dashboard. It decides if any plan is put forward. */
function interpret(data) {
  const { gate, combined, policy } = data.recovery ?? {};
  return interpretDecision({
    deadline: data.evidence?.deadline ?? null, target: data.recovery?.options?.targetProbability ?? null,
    plans: [...(data.phase4a?.result?.evaluatedPlans ?? []), ...(combined?.plans ?? [])],
    recommendedId: permitted(gate?.recommendation?.id ?? null, policy), combinedId: permitted(gate?.combined?.id ?? null, policy), heldBackId: gate?.heldBack?.id ?? null,
  });
}

/** The same verdict rules as the dashboard. It exists only when a person named the required chance. */
function policyVerdict(data, required) {
  if (required === null) return { state: 'not-requested', reason: 'A verdict needs a required chance from the user. Do not choose one.' };
  const complete = data.state === 'complete' && data.retrieval?.state === 'complete';
  const { planId } = interpret(data);
  const plan = planId && [...(data.recovery?.combined?.plans ?? []), ...(data.phase4a?.result?.evaluatedPlans ?? [])].find((item) => item.id === planId);
  // A Rovo user cannot edit the NO-GO level, so it never sits above their own number.
  const floorProbability = Math.min(DEFAULT_VERDICT_POLICY.floorProbability, required);
  // Rovo never moves the deadline, so both chances refer to the original date.
  // Decision intelligence tests changes too. Say so, and let the verdict name its plan when that plan keeps the original date.
  const run = data.intelligence?.state === 'complete' ? data.intelligence : null; const chosen = run?.decision.kind === 'RECOMMEND' ? run.recommended : null;
  const result = decide({
    analysisState: complete ? 'complete' : data.state === 'complete' ? data.retrieval?.state ?? 'unavailable' : data.state, deadline: data.evidence?.deadline ?? null, probability: data.monteCarlo?.deadlineSuccessProbability ?? null, runCount: data.monteCarlo?.runCount ?? 0,
    ageHours: 0, receipt: 'unchecked', plan: plan ? { label: describeIntervention(plan.intervention).label, originalProbability: plan.outcome.deadlineProbability, moved: false }
      : chosen ? { label: chosen.label, originalProbability: chosen.chanceOriginal, moved: chosen.deadlineMoveDays > 0 } : null, searched: Boolean(data.recovery || run),
  }, { ...DEFAULT_VERDICT_POLICY, floorProbability, goProbability: required });
  return { state: 'decided', ...result, requiredProbability: required, noGoBelow: floorProbability, meaning: 'It compares the current plan with the stated limit. It is not an approval.' };
}

// Return only engine output, in a bounded shape the agent can quote directly.
export function summarizeRecovery(data, required) {
  const result = data.phase4a?.result;
  const plans = result?.evaluatedPlans ?? [];
  const baseline = plans.find((plan) => plan.id === 'baseline');
  if (!data.recovery || !baseline) return { state: 'unavailable', searchCompleteness: 'insufficient-evidence', reason: 'A complete analysis is required before changes can be compared.' };
  const basis = new Map(data.recovery.candidates.map((item) => [item.id, item.basis]));
  const { combined, gate, policy } = data.recovery;
  const unconfirmed = new Map((gate?.unconfirmed ?? []).map((item) => [item.id, item.links]));
  const changes = plans.filter((plan) => plan !== baseline);
  const combinations = combined?.plans ?? [];
  // The list is cut to a fixed size. Keep the recommended plan in it, so the
  // agent never names a plan that it cannot describe.
  const decision = interpret(data);
  const recommendedCombination = combinations.find((plan) => plan.id === decision.planId);
  // Plan ids stay inside the app. The agent showed them to users although its prompt
  // forbids it, so every reference to a plan is the plan's description.
  const nameOf = (id) => { const plan = plans.concat(combinations).find((item) => item.id === id); return id && plan ? describeIntervention(plan.intervention).label : null; };
  const shown = combinations.slice(0, ROVO_COMBINATION_LIMIT);
  if (recommendedCombination && !shown.includes(recommendedCombination)) shown.splice(-1, 1, recommendedCombination);
  const shownChanges = changes.slice(0, ROVO_CHANGE_LIMIT);
  const coverage = {
    singleChanges: countCoverage(changes, shownChanges, changes.length, result.skippedDetails?.length ?? 0),
    combinations: countCoverage(combinations, shown, combined?.evaluated ?? 0, combined?.refused?.length ?? 0),
  };
  const overlaps = countOverlaps([...changes, ...combinations], [...shownChanges, ...shown], gate?.unconfirmed, coverage);
  const stopped = result.state !== 'complete' || combined?.state === 'partial';
  // The result of the rules, in the words of the dashboard. Rule identifiers stay inside the app.
  const evaluatedPolicy = policy?.plans.some((plan) => [...changes, ...combinations].some((candidate) => candidate.id === plan.id)) ? policy : null;
  const policyCheck = (id) => !evaluatedPolicy?.plans.some((plan) => plan.id === id) ? 'The policy was not evaluated for this candidate.' : permitted(id, evaluatedPolicy) ? 'Passes every policy rule. This is not an approval.' : `Withheld by policy. ${withheldReasons(evaluatedPolicy, id).join(' ')}`;
  const named = (id) => { const plan = plans.concat(combinations).find((item) => item.id === id); if (!plan) return null; const { deadlineProbability: chance, p80Days } = plan.outcome; return { id, label: nameOf(id), measure: chance === null ? `a P80 finish of ${p80Days.toFixed(1)} days` : `a chance of ${percentText(chance)}` }; };
  // Every entry says what it is. An agent once set a plan's 100% beside the 0% of
  // the current plan under one "baseline" heading, because both fields had short names.
  const describe = (plan) => {
    const links = unconfirmed.get(plan.id) ?? []; const moved = deadlineMove(plan.intervention) > 0;
    const admissible = ['ALLOW_PROPOSAL', 'REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(plan.policy.outcome);
    return {
      summary: describeIntervention(plan.intervention).label,
      outcomeWithThisChange: plan.outcome,
      chancesOfMeetingDeadline: deadlineChances(baseline.outcome.deadlineProbability, moved ? plan.originalDeadlineProbability ?? null : plan.outcome.deadlineProbability, plan.outcome.deadlineProbability, deadlineMove(plan.intervention)),
      overlapNotConfirmed: links,
      recommendation: plan.id === decision.planId ? RECOMMENDATION.recommended : links.length ? RECOMMENDATION.blocked : RECOMMENDATION.none,
      approval: APPROVAL[plan.policy.outcome] ?? 'The limits could not be checked',
      policyCheck: policyCheck(plan.id),
      warning: links.length ? `Not recommended. Nobody has recorded why ${links.map((link) => `${link.successor} can start before ${link.predecessor} finishes`).join(', or why ')}.`
        : !admissible ? 'Not recommended. It does not meet the limits.' : null,
    };
  };
  return {
    state: result.state,
    searchCompleteness: !changes.length ? 'insufficient-evidence' : stopped ? 'partial' : 'complete',
    searchMeaning: !changes.length ? 'No change could be simulated, so nothing can be concluded about recovery.'
      : stopped ? 'The search stopped early. A better plan may be among the untested ones.' : 'Every listed candidate was simulated. This does not cover every possible plan.',
    coverage: { ...coverage, statement: coverageStatement(coverage) },
    // What the rules allow. It is kept apart from the chances, and it approves nothing.
    policyCheck: evaluatedPolicy ? { ...summarizeReview(evaluatedPolicy, named(gate?.heldBack?.id), named(decision.planId)), meaning: 'A chance is a model result. The policy check says whether a plan may be put forward. Neither is an approval.' } : null,
    // What to say about the whole search, in the words the dashboard uses.
    decision: { standing: decision.standing, title: decision.title, reason: decision.reason, note: decision.note, recommendedPlan: nameOf(decision.planId), optionalPlan: nameOf(decision.optionalPlanId) },
    currentPlan: { meaning: 'Baseline. The plan as it is now, with no change applied.', deadline: data.evidence?.deadline ?? null, outcome: baseline.outcome },
    unconfirmedOverlaps: overlaps,
    testedChanges: shownChanges.map((plan, index) => ({
      entry: `Single change ${index + 1} of ${shownChanges.length} in this result`, change: plan.intervention, testedBecause: basis.get(plan.id) ?? null,
      costImpact: plan.costImpact, ...describe(plan),
    })),
    recommendedSingleChange: changes.some((plan) => plan.id === decision.planId) ? nameOf(decision.planId) : null,
    requiresHumanApproval: true,
    // Each entry is its own simulation of several changes at once.
    testedCombinations: shown.map((plan, index) => ({ entry: `Combination ${index + 1} of ${shown.length} in this result`, changes: plan.intervention.interventions, ...describe(plan) })),
    combinationsTested: coverage.combinations.tested,
    recommendedCombination: recommendedCombination ? nameOf(recommendedCombination.id) : null,
    // Meets the limits, but removes a link that nobody confirmed can be removed.
    heldBackPlan: gate?.heldBack ? { summary: nameOf(gate.heldBack.id), links: gate.heldBack.links, reason: 'No person has recorded why this work can overlap, so it is not recommended.' } : null,
    combinationDigest: combined?.digest ?? null,
    cost: 'Not assessed. No cost evidence was supplied.',
    evidenceDigest: result.evidence?.digest ?? null,
    receiptDigest: data.phase3b?.result?.mathematicalResultHash ?? null,
    optionsTested: { shortenOneTaskByDays: ROVO_RECOVERY.shortenDays, overlapCriticalWork: ROVO_RECOVERY.allowParallel },
    skippedCount: result.skippedDetails?.length ?? 0,
    limits: 'Each single change was simulated alone and effects do not add up. Each combination was simulated with its changes made together. ' + (required === null ? 'No probability target was applied.' : `Plans below the required ${percentText(required)} are not recommended.`) + ' No proposal was created and Jira was not changed. A person must confirm that a change is possible and approve it.',
  };
}

const CHANCE_FIELD = /^(?:chance|noGoBelow|\w*[pP]robability)$/;

/**
 * Write every chance as text, such as "100.0%". The engine stores a share from 0 to 1,
 * and a hosted answer once showed the share 1 as "1%" instead of 100%. Differences in
 * percentage points have other field names and stay numbers.
 */
export function chancesAsText(value, field = '') {
  if (typeof value === 'number') return CHANCE_FIELD.test(field) ? percentText(value) : value;
  if (Array.isArray(value)) return value.map((item) => chancesAsText(item));
  return isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, chancesAsText(item, key)])) : value;
}

/** Rovo has one strictly read-only entry point; it never dispatches a client-supplied resolver name. */
export async function explainDecision(payload, context) {
  const cloudId = context?.installation?.contexts?.[0]?.cloudId;
  const accountId = context?.principal?.accountId;
  const installedCloudIds = context?.installation?.contexts?.map((item) => item.cloudId).filter(Boolean) ?? [];
  if (typeof cloudId !== 'string' || !cloudId || typeof accountId !== 'string' || !accountId || installedCloudIds.length !== 1 || (payload?.context?.cloudId && payload.context.cloudId !== cloudId)) return fail('CONTEXT_UNAVAILABLE', 'Verified Jira user and site context are required.');
  const invalidPayload = validateActionPayload(payload, new Set(['projectKey', 'seed', 'deadline', 'durationAssumptionsJson', 'mode', 'requiredChancePercent', 'context']));
  if (invalidPayload) return invalidPayload;
  const projectKey = payload.projectKey;
  const seed = payload.seed ?? 314159;
  const mode = payload.mode ?? 'baseline';
  const deadline = parseUtcDeadline(payload.deadline ?? null);
  if (typeof projectKey !== 'string' || !KEY.test(projectKey) || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff || !MODES.has(mode)
    || deadline === undefined) return fail('INVALID_INPUT', 'Provide an authorized project key, valid seed and optional UTC deadline.');
  const durationAssumptions = parseDurationAssumptions(payload.durationAssumptionsJson, projectKey);
  if (durationAssumptions === null) {
    return fail('INVALID_DURATION_ASSUMPTIONS', 'Clarify the estimates. Supply a JSON array string with up to 50 issue keys from the selected project and all three named duration values in business days. The limit is 16 KiB.');
  }
  const percent = payload.requiredChancePercent ?? null;
  if (percent !== null && (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100)) return fail('INVALID_INPUT', 'The required chance must be a number from 0 to 100.');
  const required = percent === null ? null : shareFromPercent(percent);
  const request = { projectKeys: [projectKey], seed, deadline, durationAssumptions, ...(mode === 'baseline' ? {} : mode === 'recovery' ? { recovery: { ...ROVO_RECOVERY, targetProbability: deadline === null ? null : required } } : mode === 'intelligence' ? { intelligence: { ...ROVO_INTELLIGENCE, recovery: { ...ROVO_RECOVERY, combineChanges: false, targetProbability: deadline === null ? null : required } } } : { phase3b: { mode } }) };
  try {
    const response = await jiraResolvers({ call: { functionKey: 'runDecisionAnalysis', payload: request }, context: { cloudId, accountId } }, { principal: { accountId } });
    if (!response?.ok) {
      const code = response?.error?.code ?? 'JIRA_UNAVAILABLE';
      const message = response?.error?.message ?? 'Authorized Jira analysis is unavailable.';
      const guidance = code === 'INVALID_ANALYSIS' && durationAssumptions.length
        ? ' Confirm each issue key is unique and visible in the selected project, and provide finite values with 0 ≤ optimistic ≤ most likely ≤ pessimistic ≤ 3650 business days.'
        : '';
      return fail(code, message + guidance);
    }
    const data = response.data;
    if (data.recovery) data.recovery.policy = unpackReview(data.recovery.policy);
    const evidenceIssues = data.evidence?.issues ?? [];
    const issues = evidenceIssues.slice(0, 50).map((issue) => ({
      id: issue.id, key: issue.key, projectKey: issue.projectKey, durationSource: issue.durationSource,
      jiraOriginalEstimateSeconds: issue.estimateSeconds, modeledDurationDays: issue.durationDays,
    }));
    const appliedAssumptions = evidenceIssues.filter((issue) => issue.durationSource === 'human-estimate').map((issue) => ({
      issueKey: issue.key, source: issue.durationSource, assumptionId: issue.durationAssumptionId, ...issue.durationDays,
    }));
    const validation = data.validationIssues ?? [];
    const missingEstimates = validation.filter((item) => item.code === 'MISSING_DURATION').flatMap((item) => item.issueKeys);
    const dependencies = (data.evidence?.dependencies ?? []).slice(0, 100).map((edge) => ({ predecessor: edge.predecessor, successor: edge.successor, relation: edge.relation }));
    return chancesAsText({
      state: data.state, live: true, source: 'Jira asUser', projectKey,
      fetchedAt: data.capturedAt,
      retrieval: data.retrieval, graph: { nodeCount: data.graph?.nodeCount, edgeCount: data.graph?.edgeCount, cycleComponents: (data.graph?.cycleComponents ?? []).slice(0, 10) },
      issues, issuesOmittedFromOutput: Math.max(0, (data.evidence?.issues?.length ?? 0) - issues.length),
      dependencies, dependenciesOmittedFromOutput: Math.max(0, (data.evidence?.dependencies?.length ?? 0) - dependencies.length),
      cpm: data.cpm?.state === 'computed' ? { state: 'computed', projectDurationDays: data.cpm.projectDurationDays, criticalPath: data.cpm.criticalPath.slice(0, 50), criticalPathTruncated: data.cpm.criticalPath.length > 50 } : { state: data.cpm?.state ?? 'unavailable' },
      // Named apart from the figures above, which are the total modeled schedule.
      remainingForecast: data.remaining ? {
        meaning: 'Time still needed for open work, from the snapshot. The critical path and the baseline forecast describe the total modeled schedule, which counts every issue in full, finished or not.',
        state: data.remaining.state, reason: data.remaining.reason, completionDays: data.remaining.completionDays, deadlineSuccessProbability: data.remaining.deadlineSuccessProbability,
        criticalPathDays: data.remaining.criticalPathDays, issueCounts: data.remaining.counts, assumptions: data.remaining.assumptions, digest: data.remaining.digest, algorithmVersion: data.remaining.algorithmVersion,
      } : null,
      monteCarlo: data.monteCarlo?.state === 'computed' ? { state: 'computed', describes: 'Baseline: the current plan with no change applied, total modeled schedule.', completionDays: data.monteCarlo.completionDays, deadlineSuccessProbability: data.monteCarlo.deadlineSuccessProbability, resultHash: data.monteCarlo.resultHash } : { state: data.monteCarlo?.state ?? 'unavailable' },
      sensitivity: mode === 'sensitivity' ? { state: data.phase3b?.state, baseline: data.phase3b?.result?.baseline ?? null, items: (data.phase3b?.result?.items ?? []).slice(0, 10).map((item) => ({ issueKey: item.issueKey, jiraIssueId: item.jiraIssueId, baseline: item.baseline, intervention: item.intervention, impact: item.impact, critical: item.critical, slackDays: item.slackDays })), evaluatedCount: data.phase3b?.evaluated?.length ?? 0, skippedCount: data.phase3b?.skipped?.length ?? 0, method: data.phase3b?.result?.method ?? null } : null,
      receipt: mode === 'receipt' ? { state: data.phase3b?.state, digest: data.phase3b?.result?.mathematicalResultHash ?? null, graphHash: data.phase3b?.result?.graphSnapshotSha256 ?? null } : null,
      recovery: mode === 'recovery' ? summarizeRecovery(data, deadline === null ? null : required) : null,
      decisionIntelligence: mode === 'intelligence' ? summarizeIntelligence(data) : null,
      policyVerdict: policyVerdict(data, required),
      assumptions: appliedAssumptions.length
        ? 'User-supplied estimates override only the listed issues for this run. Other issues use available authorized Jira original estimates.'
        : 'No user duration assumptions were supplied. Only available authorized Jira original estimates were used.',
      appliedAssumptions,
      missingEstimateIssueKeys: missingEstimates.slice(0, 50),
      missingEstimateCount: missingEstimates.length,
      validationCodes: [...new Set(validation.map((item) => item.code))],
      nextStep: data.state === 'insufficient-evidence'
        ? 'Ask for complete duration assumptions in business days for unresolved issues, or obtain Jira original estimates before forecasting.'
        : data.state === 'complete'
          ? 'Review the critical path and duration assumptions before acting on the modeled forecast.'
          : 'Resolve the reported retrieval or graph limitations before using a forecast.',
      limitations: ['Missing estimates, cyclic graphs and partial retrieval can prevent a forecast.', 'Pareto alternatives and feasibility certificates require explicit validated decision inputs in Decision Lab. AI explanations are advisory.'],
      methodology: { seed, deadline, runCount: data.monteCarlo?.runCount ?? 0, engineVersion: data.algorithmVersion ?? null, calendar: data.evidence?.calendar, percentileMethod: data.evidence?.percentileMethod },
    });
  } catch { return fail('ANALYSIS_UNAVAILABLE', 'Authorized Jira analysis did not complete.'); }
}

/**
 * A plain-words account of a decision intelligence run. Every chance is already text, so the agent quotes it and never converts it.
 * Nothing here approves or applies a change, and an abstention is reported as an abstention.
 */
function summarizeIntelligence(data) {
  const run = data.intelligence;
  if (!run || run.state !== 'complete') return { state: run?.state ?? 'unavailable', recommendation: 'No recommendation.', reason: run?.reason ?? 'A complete analysis is required before plans can be chosen.' };
  const chance = (value) => (value === null || value === undefined ? 'unknown' : percentText(value));
  const robust = run.robustness.summary; const cf = run.counterfactual; const info = run.information;
  return {
    state: 'complete',
    recommendation: run.decision.kind === 'RECOMMEND' ? `Recommended for human review: ${run.decision.label}.` : run.decision.kind === 'NO_CHANGE' ? 'Proceed as planned. No change is needed.' : 'No recommendation. No plan is eligible under the limits.',
    headline: run.headline.replace(/(\d+(?:\.\d+)?)%/g, '$1 percent'),
    reasons: run.decision.reasons,
    deliveryChance: { label: 'Chance of meeting the date, as modeled', value: chance(run.delivery?.chancePlan) },
    evidenceConfidence: { label: 'Evidence confidence (a rubric, not a probability)', value: run.evidence.level, openIssuesWithJiraEstimate: `${run.evidence.measuredOpenIssues} of ${run.evidence.openIssues}`, drivers: run.evidence.drivers },
    robustness: robust ? { label: 'Stress scenarios the plan still survives', value: `${robust.holds} of ${robust.scenarios}`, worstCase: chance(robust.worstChance), worstScenario: robust.worstScenario } : { value: 'Not applicable', reason: run.robustness.reason },
    smallestChangeThatWouldSucceed: cf.state === 'computed' ? (cf.items[0] ? { change: cf.items[0].changes.join(' and '), chanceBefore: chance(cf.items[0].chanceBefore), chanceAfter: chance(cf.items[0].chanceAfter), why: cf.items[0].why, mustBeConfirmedByTheTeam: true } : { none: cf.none }) : { note: cf.reason },
    findOutFirst: info.state === 'computed' || info.state === 'forced-choice' ? { estimatesWorthConfirming: info.missing.slice(0, 3).map((row) => row.issueKey), note: info.state === 'forced-choice' ? info.reason : 'Only assumed or missing estimates are listed. No cost or probability was invented.' } : { note: info.reason },
    plansEvaluated: run.certificate.plansEvaluated, plansEligible: run.certificate.plansEligible, optimalityNote: run.certificate.optimality,
    computed: run.statements.computed, assumed: run.statements.assumed, notEstablished: run.statements.notEstablished,
  };
}

/** Verify a bounded user-provided receipt by re-reading authorized Jira evidence. */
export async function verifyDecisionReceipt(payload, context) {
  const cloudId = context?.installation?.contexts?.[0]?.cloudId;
  const accountId = context?.principal?.accountId;
  if (typeof cloudId !== 'string' || !cloudId || typeof accountId !== 'string' || !accountId || context.installation.contexts.filter((item) => item.cloudId).length !== 1 || (payload?.context?.cloudId && payload.context.cloudId !== cloudId)) return fail('CONTEXT_UNAVAILABLE', 'Verified Jira user and site context are required.');
  const invalidPayload = validateActionPayload(payload, new Set(['projectKey', 'seed', 'receiptJson', 'context']));
  if (invalidPayload) return invalidPayload;
  if (typeof payload.projectKey !== 'string' || !KEY.test(payload.projectKey) || !Number.isSafeInteger(payload.seed) || payload.seed < 0 || payload.seed > 0xffffffff
    || typeof payload.receiptJson !== 'string' || Buffer.byteLength(payload.receiptJson, 'utf8') > 64 * 1024) return fail('INVALID_INPUT', 'A bounded receipt, authorized project and seed are required.');
  let receipt;
  try { receipt = JSON.parse(payload.receiptJson); } catch { return fail('INVALID_RECEIPT', 'Receipt JSON is malformed.'); }
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return fail('INVALID_RECEIPT', 'Receipt must be a JSON object.');
  try {
    const response = await jiraResolvers({ call: { functionKey: 'runDecisionAnalysis', payload: { projectKeys: [payload.projectKey], seed: payload.seed, durationAssumptions: [], phase3b: { mode: 'receipt', receipt } } }, context: { cloudId, accountId } }, { principal: { accountId } });
    if (!response?.ok) return fail(response?.error?.code ?? 'JIRA_UNAVAILABLE', response?.error?.message ?? 'Receipt verification unavailable.');
    return { state: response.data.phase3b?.verification?.status ?? 'failed', live: true, source: 'Jira asUser', projectKey: payload.projectKey, fetchedAt: response.data.capturedAt, reason: response.data.phase3b?.verification?.reason ?? 'Verification returned no reason.', limitation: 'Integrity and reproducibility do not establish estimate accuracy or evidence authenticity.' };
  } catch { return fail('VERIFICATION_UNAVAILABLE', 'Receipt verification did not complete.'); }
}
