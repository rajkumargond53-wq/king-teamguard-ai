import { readDecisionAnalysis, requireProjects } from './jira-admin-page.js';
import { KEY, ISSUE_KEY, ROVO_INTELLIGENCE, ROVO_RECOVERY, parseDurationAssumptions, parseUtcDeadline, summarizeRecovery, validateActionPayload } from './rovo-read.js';
import { percentText, shareFromPercent } from './quant/runtime/interpretation.js';
import { KDPL_LIMITS, KDPL_VERSION, compileKdpl, digestOf } from './quant/runtime/kdpl.js';
import { MANDATORY_POLICY, SYMBOLIC_VERSION, enforceRules } from './quant/runtime/symbolic.js';
import { unpackReview } from './quant/runtime/policy-pack.js';
import { verifyMathReceipt } from './quant/runtime/phase3b.js';
import { compareReceipts } from './quant/runtime/replay.js';

const VERSION = 'teamguard-atlassian-intelligence/1';
const DEFAULT_SEED = 314159;
const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_RECEIPT_BYTES = 64 * 1024;
const SCENARIO_FIELDS = ['projectKey', 'deadline', 'seed', 'durationAssumptionsJson'];
const TARGET_FIELDS = [...SCENARIO_FIELDS, 'requiredChancePercent'];
const APPROVAL_NOTICE = 'Advisory only. This result cannot authorize or apply a change.';
const GRAPH_CONTEXT = {
  source: 'Atlassian Teamwork Graph',
  state: 'unavailable',
  reason: 'The installation has no Graph read scopes. Connected repositories, pull requests and deployments were not read.',
};
const SAFE_READ_CODES = new Set(['PROJECT_ACCESS_DENIED', 'CONTEXT_UNAVAILABLE', 'INVALID_ANALYSIS', 'JIRA_RESPONSE_INVALID', 'RETRIEVAL_BUDGET_EXHAUSTED', 'ANALYSIS_GRAPH_LIMIT', 'ANALYSIS_RESPONSE_LIMIT']);

function answer(tool, state, message, fields = {}) {
  const result = { schemaVersion: VERSION, tool, state, message, live: false, evidence: null, result: null, limitations: [APPROVAL_NOTICE], ...fields };
  if (Buffer.byteLength(JSON.stringify(result)) <= MAX_OUTPUT_BYTES) return result;
  return { schemaVersion: VERSION, tool, state: 'abstained', code: 'OUTPUT_LIMIT', message: 'The result exceeds the supported output size. Use a smaller project or Decision Lab.', live: result.live, evidence: null, result: null, limitations: [APPROVAL_NOTICE] };
}

function actorOf(context) {
  const cloudIds = context?.installation?.contexts;
  const accountId = context?.principal?.accountId;
  if (!Array.isArray(cloudIds) || cloudIds.length !== 1) return null;
  const cloudId = cloudIds[0]?.cloudId;
  return [cloudId, accountId].every((id) => typeof id === 'string' && id.trim() && id.length <= 256) ? { accountId, cloudId } : null;
}

function scenario(payload) {
  const seed = payload.seed === undefined ? DEFAULT_SEED : payload.seed;
  const deadline = parseUtcDeadline(payload.deadline === undefined ? null : payload.deadline);
  const durationAssumptions = parseDurationAssumptions(payload.durationAssumptionsJson, payload.projectKey);
  const percent = payload.requiredChancePercent;
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff || deadline === undefined || durationAssumptions === null
    || (percent !== undefined && (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100))) return null;
  return { request: { projectKeys: [payload.projectKey], seed, deadline, durationAssumptions }, target: percent === undefined ? null : shareFromPercent(percent) };
}

function evidenceOf(data, request) {
  const sources = { jiraEstimates: 0, userAssumptions: 0, missing: 0 };
  const userAssumptions = [];
  for (const issue of data.evidence.issues) {
    if (issue.durationSource === 'human-estimate') {
      sources.userAssumptions++;
      userAssumptions.push({ issueKey: issue.key, provenance: 'human-estimate', ...issue.durationDays });
    } else if (issue.durationSource === 'jira-original-estimate') sources.jiraEstimates++;
    else sources.missing++;
  }
  const receipt = data.phase3b?.mode === 'receipt' ? data.phase3b.result : null;
  return {
    source: 'Jira asUser', projectKey: request.projectKeys[0], capturedAt: data.capturedAt,
    retrieval: data.retrieval, engineVersion: data.algorithmVersion, inputHash: data.inputHash,
    calendar: data.evidence.calendar, percentileMethod: data.evidence.percentileMethod,
    deadline: request.deadline, seed: request.seed, runs: data.monteCarlo?.state === 'computed' ? data.monteCarlo.runCount : 0,
    estimateProvenance: sources, userAssumptions,
    validationCodes: [...new Set(data.validationIssues.map(({ code }) => code))],
    mathReceiptHash: receipt?.mathematicalResultHash ?? null, graphSnapshotHash: receipt?.graphSnapshotSha256 ?? null,
    additionalContext: GRAPH_CONTEXT,
  };
}

function forecast(data) {
  if (data.monteCarlo?.state !== 'computed') return null;
  const chance = data.monteCarlo.deadlineSuccessProbability;
  return {
    meaning: 'Total modeled schedule in business days. Deadline probability is null when no deadline is set.',
    completionDays: data.monteCarlo.completionDays, deadlineSuccessProbability: chance,
    deadlineChanceLabel: chance === null ? 'No deadline was set.' : percentText(chance),
    resultHash: data.monteCarlo.resultHash, criticalPathDays: data.cpm?.projectDurationDays ?? null,
    remainingWork: data.remaining ? { state: data.remaining.state, completionDays: data.remaining.completionDays,
      deadlineSuccessProbability: data.remaining.deadlineSuccessProbability, assumptions: data.remaining.assumptions } : null,
  };
}

function authorizedBlockingLinks(data) {
  const visible = new Set(data.evidence.issues.map(({ key }) => key));
  const seen = new Set();
  return data.evidence.dependencies.filter(({ relation, predecessor, successor }) => {
    if (relation !== 'blocks' || !visible.has(predecessor) || !visible.has(successor)) return false;
    const pair = `${predecessor}:${successor}`;
    if (seen.has(pair)) return false;
    seen.add(pair);
    return true;
  }).map(({ predecessor, successor }) => ({ predecessor, successor, source: 'Jira Blocks link' }));
}

function criticalPath(data) {
  const links = authorizedBlockingLinks(data);
  return {
    nodeCount: data.graph.nodeCount, edgeCount: data.graph.edgeCount, externalDependencyCount: data.graph.externalDependencyCount,
    cycleCount: data.graph.cycleComponents.length, links: links.slice(0, 100), omittedVisibleLinks: Math.max(0, links.length - 100),
    schedule: data.cpm?.state === 'computed' ? {
      businessDays: data.cpm.projectDurationDays, criticalPath: data.cpm.criticalPath.slice(0, 100),
      omittedCriticalPathIssues: Math.max(0, data.cpm.criticalPath.length - 100),
    } : null,
  };
}

function draftConflicts(draft) {
  const policies = enforceRules(null, draft ? [draft.policy] : []);
  if (policies.problems.length) return { state: 'invalid', code: 'INVALID_DRAFT_POLICY', message: 'The draft conflicts with policy identifier or schema constraints.', result: { problems: policies.problems.map(({ code }) => code) } };
  const { conflicts, undecided } = policies.report;
  return {
    state: undecided.length ? 'partial' : 'complete',
    message: conflicts.length ? 'The symbolic checker found contradictory requirements.' : 'No contradiction was established within the supported conflict check.',
    result: { algorithmVersion: SYMBOLIC_VERSION, kdplVersion: KDPL_VERSION, mandatoryPolicyVersion: MANDATORY_POLICY.version,
      draft: Boolean(draft), draftIsActive: false, conflictCount: conflicts.length, undecidedCount: undecided.length,
      conflicts: conflicts.slice(0, 20).map(({ kind, ruleIds }) => ({ kind, ruleIds })), undecided: undecided.slice(0, 20).map(({ ruleIds }) => ({ ruleIds })) },
  };
}

const TOOLS = {
  'forecast-release': { fields: SCENARIO_FIELDS, project: forecast },
  'analyze-critical-path': { fields: SCENARIO_FIELDS, project: criticalPath },
  'find-recovery-plans': { fields: TARGET_FIELDS, mode: 'recovery', project: (data, target) => summarizeRecovery(data, target) },
  'simulate-what-if': { fields: TARGET_FIELDS, mode: 'intelligence', project: (data) => data.intelligence?.counterfactual },
  'evaluate-decision-policy': { fields: TARGET_FIELDS, mode: 'intelligence', project: (data) => {
    const review = data.intelligence?.review;
    return review?.plans.some(({ id }) => id !== 'baseline') ? {
      policyEvaluated: true, reviewDigest: review.digest, policyIds: review.policyIds, plans: review.plans,
      mandatoryPolicyVersion: MANDATORY_POLICY.version, recommendation: data.intelligence.decision,
    } : null;
  } },
  'detect-policy-conflicts': { fields: ['projectKey', 'policyText'] },
  'analyze-information-value': { fields: TARGET_FIELDS, mode: 'intelligence', project: (data) => data.intelligence?.information },
  'stress-test-decision': { fields: TARGET_FIELDS, mode: 'intelligence', project: (data) => data.intelligence?.robustness },
  'verify-decision-receipt': { fields: ['projectKey', 'receiptJson'] },
  'explain-decision-drift': { fields: [...SCENARIO_FIELDS, 'receiptJson'] },
};

function analysisRequest(request, target, mode) {
  const recovery = { ...ROVO_RECOVERY, targetProbability: request.deadline === null ? null : target };
  if (mode === 'recovery') return { ...request, recovery };
  if (mode === 'intelligence') return { ...request, intelligence: { ...ROVO_INTELLIGENCE, recovery: { ...recovery, combineChanges: false } } };
  return request;
}

export async function runIssueIntelligence(context) {
  const issueKey = context?.extension?.issue?.key;
  const accountId = context?.accountId;
  const cloudId = context?.cloudId;
  if (typeof issueKey !== 'string' || !ISSUE_KEY.test(issueKey)) return { state: 'unavailable', message: 'Open the panel on a Jira issue.' };
  const projectKey = issueKey.slice(0, issueKey.lastIndexOf('-'));
  const request = { projectKeys: [projectKey], seed: DEFAULT_SEED, deadline: null, durationAssumptions: [] };
  const response = await readDecisionAnalysis({ context: { accountId, cloudId }, payload: analysisRequest(request, null, 'recovery') });
  if (!response.ok) return { state: 'unavailable', message: 'Authorized project evidence could not be read.' };
  const data = response.data;
  const issue = data.evidence.issues.find(({ key }) => key === issueKey);
  if (!issue) return { state: 'unavailable', message: 'The current issue is not in the authorized snapshot.' };
  const schedule = data.state === 'complete' && data.cpm?.state === 'computed' ? data.cpm.nodeTimings.find((item) => item.issueKey === issueKey) : null;
  const sensitivity = data.recovery?.sensitivity;
  const item = sensitivity?.result?.items.find((row) => row.issueKey === issueKey);
  const links = authorizedBlockingLinks(data).filter(({ predecessor, successor }) => predecessor === issueKey || successor === issueKey);
  const alternatives = data.phase4a?.state === 'complete' && data.recovery?.policy && data.recovery.combined?.state !== 'partial'
    ? summarizeRecovery({ ...data, recovery: { ...data.recovery, policy: unpackReview(data.recovery.policy) } }, null) : null;
  const relevant = alternatives?.testedChanges?.filter(({ change }) => change.issueKey === issueKey || change.issueKeys?.includes(issueKey)
    || change.predecessor === issueKey || change.successor === issueKey) ?? [];
  const evidence = evidenceOf(data, request);
  return { state: data.state, issueKey, evidence, issueEstimate: issue.durationDays, schedule: schedule ?? null,
    blastRadius: schedule ? data.graph.blastRadiusByIssue[issueKey] : null, directLinks: links.slice(0, 20), omittedLinks: Math.max(0, links.length - 20),
    sensitivity: item ? { state: 'evaluated', impact: item.impact } : { state: 'not-evaluated', reason: sensitivity?.skippedDetails?.find((entry) => entry.issueKey === issueKey)?.reason ?? null },
    evidenceConfidence: { estimateSource: issue.durationSource, retrievalState: data.retrieval.state, projectMissingEstimates: evidence.estimateProvenance.missing },
    alternatives: relevant.slice(0, 5).map(({ summary, policyCheck, approval, warning, outcomeWithThisChange }) => ({ summary, policyCheck, approval, warning, p80Days: outcomeWithThisChange.p80Days })),
    limitations: ['Impact is measured on the selected project and accessible blocking links.', 'There is no deadline, so no deadline-risk probability is reported.', APPROVAL_NOTICE] };
}

async function invoke(tool, payload, context) {
  const spec = TOOLS[tool];
  const actor = actorOf(context);
  if (!actor) return answer(tool, 'unavailable', 'A verified Jira user and installation are required.', { code: 'CONTEXT_UNAVAILABLE' });
  const invalid = validateActionPayload(payload, new Set([...spec.fields, 'context']));
  if (invalid) return answer(tool, 'invalid', invalid.message, { code: invalid.code });
  if (payload.context?.cloudId !== undefined && payload.context.cloudId !== actor.cloudId) return answer(tool, 'unavailable', 'The requested site does not match the verified invocation.', { code: 'SITE_MISMATCH' });
  if (typeof payload.projectKey !== 'string' || !KEY.test(payload.projectKey)) return answer(tool, 'invalid', 'Provide one Jira project key.', { code: 'INVALID_PROJECT' });
  const parsed = scenario(payload);
  if (!parsed) return answer(tool, 'invalid', 'Clarify the seed, UTC deadline, chance or per-issue duration assumptions.', { code: 'INVALID_SCENARIO' });
  const { request, target } = parsed;
  if (target !== null && request.deadline === null) return answer(tool, 'abstained', 'A required chance needs an explicit UTC deadline.', { code: 'DECISION_TARGET_REQUIRED' });
  if ((tool === 'simulate-what-if' || tool === 'stress-test-decision') && (request.deadline === null || target === null)) {
    return answer(tool, 'abstained', 'Supply an explicit UTC deadline and the required chance to answer this question.', { code: 'DECISION_TARGET_REQUIRED' });
  }
  try {
    if (tool === 'detect-policy-conflicts') {
      const source = payload.policyText;
      if (source !== undefined && (typeof source !== 'string' || Buffer.byteLength(source) > KDPL_LIMITS.source)) return answer(tool, 'invalid', 'Provide bounded KDPL draft text.', { code: 'INVALID_DRAFT_POLICY' });
      await requireProjects([payload.projectKey]);
      const draft = source === undefined ? null : compileKdpl(source);
      if (draft && !draft.ok) return answer(tool, 'invalid', 'The draft could not be parsed.', { code: 'INVALID_DRAFT_POLICY', result: draft.diagnostics.map(({ code, line, column }) => ({ code, line, column })) });
      const { state, message, ...detail } = draftConflicts(draft);
      return answer(tool, state, message, { ...detail, live: true, evidence: { source: 'Built-in policy and optional user-supplied draft', projectKey: payload.projectKey, projectAccessCheckedAt: new Date().toISOString(), draftDigest: draft ? await digestOf(draft.canonical) : null } });
    }
    let receipt = null;
    if (tool === 'verify-decision-receipt' || tool === 'explain-decision-drift') {
      try {
        if (typeof payload.receiptJson === 'string' && Buffer.byteLength(payload.receiptJson) <= MAX_RECEIPT_BYTES) receipt = JSON.parse(payload.receiptJson);
      } catch { /* malformed JSON is rejected below */ }
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return answer(tool, 'invalid', 'Supply a Math Receipt JSON object up to 64 KiB.', { code: 'INVALID_RECEIPT' });
    }
    const response = await readDecisionAnalysis({ context: actor, payload: {
      ...analysisRequest(request, target, spec.mode),
      ...(tool === 'verify-decision-receipt' ? { phase3b: { mode: 'receipt', receipt } } : tool === 'explain-decision-drift' ? { phase3b: { mode: 'receipt' } } : {}),
    } });
    if (!response.ok) return answer(tool, 'unavailable', 'Authorized Jira analysis did not complete.', { code: SAFE_READ_CODES.has(response.error.code) ? response.error.code : 'ANALYSIS_UNAVAILABLE' });
    const data = response.data;
    const fields = { live: true, evidence: evidenceOf(data, request) };
    if (tool === 'verify-decision-receipt') {
      const verification = data.phase3b?.verification;
      const verified = verification?.status === 'verified';
      return answer(tool, verified ? 'complete' : 'abstained', verification?.reason ?? 'Receipt verification did not finish.', {
        ...fields, result: verified ? { ...verification, receiptSchemaVersion: receipt.schemaVersion, receiptAlgorithmVersion: receipt.algorithmVersion,
          engineVersion: receipt.engineVersion, mathReceiptHash: receipt.mathematicalResultHash, graphSnapshotHash: receipt.graphSnapshotSha256 } : verification ?? null,
      });
    }
    if (tool === 'explain-decision-drift') {
      const fresh = data.phase3b?.result;
      if (!fresh || data.phase3b.state !== 'complete') return answer(tool, 'abstained', 'A fresh complete Math Receipt is required to compare decisions.', fields);
      const historical = await verifyMathReceipt(receipt, data.retrieval, data.evidence.issues.map(({ key }) => key), request.projectKeys);
      if (historical.status !== 'verified') return answer(tool, 'abstained', historical.reason, { ...fields, result: { historical } });
      return answer(tool, 'complete', 'Compared the verified historical receipt with this authorized snapshot. Changed assumptions and deadlines are reported separately from Jira changes.',
        { ...fields, result: { historical, comparison: compareReceipts(receipt, fresh) } });
    }
    if (data.recovery?.policy) data.recovery.policy = unpackReview(data.recovery.policy);
    const result = spec.project(data, target) ?? null;
    if (tool === 'evaluate-decision-policy' && !result) return answer(tool, 'abstained', 'No candidate was evaluated. The policy was not evaluated.', { ...fields, result: { policyEvaluated: false } });
    const limitations = [APPROVAL_NOTICE, 'Model outputs describe the supplied evidence and assumptions. They do not establish real-world delivery or evidence authenticity.'];
    if (spec.mode === 'intelligence') limitations.push('Advanced analysis is bounded to 100 issues and the existing 18-second computation budget.');
    if (result?.searchCompleteness === 'partial') {
      return answer(tool, 'partial', 'The recovery search stopped early. No recommendation is offered.', { ...fields, result: { coverage: result.coverage }, limitations });
    }
    if (data.state !== 'complete' || (spec.mode === 'intelligence' && data.intelligence?.state !== 'complete') || !result || ['unavailable', 'not-applicable', 'insufficient-evidence', 'no-admissible-alternative'].includes(result.state)) {
      return answer(tool, 'abstained', result?.reason ?? data.intelligence?.reason ?? 'The authorized evidence does not support a complete result.', { ...fields, result, limitations });
    }
    return answer(tool, result.state === 'partial' ? 'partial' : 'complete', 'Computed from current authorized Jira evidence.', { ...fields, result, limitations });
  } catch (error) {
    return answer(tool, 'unavailable', 'Authorized decision intelligence did not complete.', { code: SAFE_READ_CODES.has(error?.code) ? error.code : 'ANALYSIS_UNAVAILABLE' });
  }
}

export const forecastRelease = (payload, context) => invoke('forecast-release', payload, context);
export const analyzeCriticalPath = (payload, context) => invoke('analyze-critical-path', payload, context);
export const findRecoveryPlans = (payload, context) => invoke('find-recovery-plans', payload, context);
export const simulateWhatIf = (payload, context) => invoke('simulate-what-if', payload, context);
export const evaluateDecisionPolicy = (payload, context) => invoke('evaluate-decision-policy', payload, context);
export const detectPolicyConflicts = (payload, context) => invoke('detect-policy-conflicts', payload, context);
export const analyzeInformationValue = (payload, context) => invoke('analyze-information-value', payload, context);
export const stressTestDecision = (payload, context) => invoke('stress-test-decision', payload, context);
export const verifyDecisionReceipt = (payload, context) => invoke('verify-decision-receipt', payload, context);
export const explainDecisionDrift = (payload, context) => invoke('explain-decision-drift', payload, context);
