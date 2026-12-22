import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import kvs from '@forge/kvs';
import { analyzeGraph, createJiraDuration, jiraBlockingEdge, sha256 } from './quant/runtime/engine.js';
import { receiptSemanticDigest } from './receipt-equivalence.ts';
import { parseUtcDeadline } from './rovo-read.js';
import { analyzeChaos, analyzeSensitivity, certifyFeasibility, createMathReceipt, verifyMathReceipt } from './quant/runtime/phase3b.js';
import { bindInformationEvidence, interventionParts, optimizeDecisionPlans, sampleInformationIssueDurations, valueOfInformation } from './quant/runtime/phase4a.js';
import { intelligenceInputFrom, parseIntelligenceOptions, refuseIntelligence, runIntelligence } from './quant/runtime/intelligence.js';
import { BENCHMARK_BUDGET_MS, BENCHMARK_PROJECT_KEY, BENCHMARK_QUESTION, BENCHMARK_SIZES, BudgetExceeded, HOSTED_INTELLIGENCE_ISSUES, INTELLIGENCE_BUDGET_MS, TIME_REFUSAL, benchmarkEvidence, hostTimer, referenceWorkMs, sizeRefusal } from './intelligence-host.js';
import { parseRecoveryOptions, parseRecoveryChange, planRecovery, recoveryRequest } from './quant/runtime/recovery.js';
import { searchCombinations } from './quant/runtime/combined.js';
import { gateRecommendations, unconfirmedLinks } from './quant/runtime/gate.js';
import { reviewPlans } from './quant/runtime/policy-review.js';
import { packReview } from './quant/runtime/policy-pack.js';
import { forecastRemaining } from './quant/runtime/remaining.js';
import { forecastFromHistory } from './quant/runtime/history.js';
import { observeOutcome } from './quant/runtime/outcome.js';
import { analyzeCrossProject } from './quant/runtime/cross-project.js';
import { scenarioCrossProject } from './scenario/cross-project.js';
import { backtest } from './quant/runtime/backtest.js';
import { buildCalibrationBundle, summarizeHistoryForStatus, summarizeScopeChanges } from './historical-calibration.js';
import { ScheduledAssuranceError, buildServerSealedSnapshot, createPersistentScheduledAssurance, kvsAssuranceStore } from './scheduled-assurance.js';
import { mapHistoryIssue, mapReleases, mapStatuses } from './history-map.js';
import { scenarioHistory } from './scenario/release-history.js';
import { scenario, scenarioDurations, scenarioIssues, scenarioRemaining } from './scenario/release-crisis.js';
import { ForgeGovernanceRepository, configureSandbox, authorizeSandboxExecution, revokeSandboxExecution, hasCurrentSandboxLease, createForgeGovernanceService, proposeGovernanceAnnotation } from './governance/forge-adapters.ts';
import { DevelopmentOnlyJiraExecutionAdapter, acceptanceIssueScope, assertAcceptanceIssue, assertFencedJiraDispatch, assertJiraMutationEnvironment, isFencedJiraDispatchEnabled, jiraMutationEnvironment, requireAcceptanceIssueScope } from './jira-write-environment.ts';
import { GovernanceError, verifiedRollbackChanges, verifyPagedLedger, verifyPagedTemporal } from './governance/core.ts';
import { assertPlanIntegrity, PlanApprovalService, readPlanFacts } from './governance/plan-approvals.ts';
import { planApprovalProblem, requiredPlanApprovals } from './governance/plan-rules.ts';
import { ForgeStorageDiagnosticService } from './governance/storage-diagnostics.ts';
import { readTeamworkGraphPilot } from './teamwork-graph-pilot.js';
import { readConfluenceReleaseEvidence } from './confluence-evidence.js';
import { discoverConfluenceRemoteLinks } from './confluence-discovery.js';
import { getAuthoritativeReleaseStatus } from './release-status.js';
import { ForgeMultiRoleRepository, ServerMultiRoleGovernanceService } from './governance/multi-role-server.ts';
import { CircuitBreaker, RETRYABLE_STATUSES, withRetry } from './quant/resilience.ts';
import { analysisQueue, callerFrom, createAnalysisJobService, jobErrorResponse, kvsJobStore, memoryNow } from './analysis-jobs.js';
import { ENGINE_BENCHMARK_SIZES, runEngineBenchmark } from './scenario/engine-scale-benchmark.js';
import { JobError } from './quant/scale-job.ts';

const resolver = new Resolver();
const governanceRepository = new ForgeGovernanceRepository();
// The real adapter, with every Jira write refused outside Development (src/jira-write-environment.ts).
const governanceJira = new DevelopmentOnlyJiraExecutionAdapter();
const storageDiagnostic = new ForgeStorageDiagnosticService(kvs);
// Plans get a permission check only. The adapter's write methods are not reachable.
const planApprovals = new PlanApprovalService(governanceRepository, { hasPermission: (actor, key, permission) => governanceJira.hasPermission(actor, key, permission) });
const governanceService = createForgeGovernanceService(governanceRepository, governanceJira);
const multiRoleRepository = new ForgeMultiRoleRepository(kvs);
const multiRoleGovernance = new ServerMultiRoleGovernanceService(multiRoleRepository, {
  hasGlobalAdminPermission: (actor) => governanceJira.hasGlobalAdminPermission(actor),
  canManagePolicyLifecycle: () => jiraMutationEnvironment().allowed,
  requireTwoAdminRoleGrants: true,
  isOtherCurrentGlobalAdmin: async (_actor, accountId) => {
    // A read-only permission query under the confirming user's own Jira authorization.
    // Jira requires global ADMINISTER to check a different account.
    const response = await api.asUser().requestJira(route`/rest/api/3/permissions/check`, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, globalPermissions: ['ADMINISTER'], projectPermissions: [] }),
    });
    if (!response.ok) return false;
    const grants = await response.json();
    return Array.isArray(grants?.globalPermissions) && grants.globalPermissions.includes('ADMINISTER');
  },
});
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;
const PROJECT_ISSUE_KEY = /^([A-Z][A-Z0-9_]{0,49})-[1-9][0-9]{0,9}$/;
const MAX_PROJECTS = 5;
const MAX_PAGE_SIZE = 50;
const MAX_START_AT = 1_000_000;
const MAX_PROJECT_DISCOVERY_PAGES = 20;
const MAX_RETRIEVAL_PAGES = 20;
const MAX_PAGE_TOKEN_LENGTH = 4096;
const MAX_SEEN_ISSUES = MAX_RETRIEVAL_PAGES * MAX_PAGE_SIZE;
const MAX_MATH_RECEIPT_BYTES = 512 * 1024;
const MAX_ANALYSIS_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_ANALYSIS_LINKS = 12_000;
const ANALYSIS_RETRIEVAL_BUDGET_MS = 10_000;
// History pages carry every change of an issue, so they are larger and slower.
const HISTORY_PAGE_SIZE = 100;
const MAX_HISTORY_PAGES = 10;
const HISTORY_RETRIEVAL_BUDGET_MS = 12_000;
// Cross-project reads follow blockers outward from the selection, within hard limits.
const CROSS_PAGES = 10;
const CROSS_HOPS = 3;
const CROSS_EXTERNAL_LIMIT = 300;
const CROSS_BATCH = 100;
const CROSS_BUDGET_MS = 14_000;
const CROSS_FIELDS = 'summary,status,duedate,timeoriginalestimate,issuelinks';
const HISTORY_FIELDS = 'created,status,fixVersions,timeoriginalestimate,issuelinks';
const PAGE_SIZE_DEFAULT = 20;
const ISSUE_FIELDS = [
  'summary', 'status', 'priority', 'issuetype', 'assignee', 'duedate',
  'created', 'updated', 'resolutiondate', 'issuelinks', 'timeoriginalestimate', 'timeestimate',
].join(',');

class RequestError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function requireTenantContext(req) {
  // Forge supplies the tenant context for every invocation. Reject malformed
  // calls early so no resolver can accidentally become a cross-tenant proxy.
  if (![req?.context?.cloudId, req?.context?.accountId].every(id => typeof id === 'string' && id.trim().length > 0 && id.length <= 256)) {
    throw new RequestError('CONTEXT_UNAVAILABLE', 'Open this page from your Jira site.', 401);
  }
}

function diagnosticBinding(req) {
  const context = req?.context;
  const installationId = context?.installation?.ari?.installationId;
  if (typeof context?.environmentId !== 'string' || !context.environmentId) throw new RequestError('DIAGNOSTIC_ENVIRONMENT_UNAVAILABLE', 'Forge environment context is required for storage diagnostics.');
  if (typeof installationId !== 'string' || !installationId) throw new RequestError('DIAGNOSTIC_INSTALLATION_UNAVAILABLE', 'Forge installation context is required for storage diagnostics.');
  if (typeof context?.installContext !== 'string' || !context.installContext) throw new RequestError('DIAGNOSTIC_INSTALL_CONTEXT_UNAVAILABLE', 'Forge install context is required for storage diagnostics.');
  return { tenantId: context.cloudId, accountId: context.accountId, environmentId: context.environmentId, installationId, installContext: context.installContext };
}

async function requireJiraAdministrator(actor) {
  if (!await governanceJira.hasGlobalAdminPermission(actor)) throw new GovernanceError('SANDBOX_ADMIN_REQUIRED', 'Only a Jira administrator can use governance storage and sandbox controls.');
}

// Execution and rollback need the same project authority as approval, on top of the lease and Jira edit permission.
async function requireProjectAdministrator(actor) {
  if (!await governanceJira.hasPermission(actor, 'TGEXEC', 'ADMINISTER_PROJECTS')) throw new GovernanceError('PROJECT_ADMIN_REQUIRED', 'Executing or rolling back a governance change needs project administration of TGEXEC.');
}

// Refuse before any intent: the saved decision must name only the configured disposable issue (key and immutable ID).
async function requireAcceptanceDecision(actor, decisionId) {
  const scope = requireAcceptanceIssueScope();
  await requireProjectAdministrator(actor);
  const decision = await governanceService.get(actor, decisionId);
  assertAcceptanceIssue(scope, decision.envelope.issueKeys, decision.envelope.issueIds);
}

function audit(event, details = {}) {
  // Keep audit records useful while excluding issue content, user names, and
  // tenant identifiers. Forge's invocation context already isolates tenants.
  console.info(JSON.stringify({ event, ...details, at: new Date().toISOString() }));
}

function mapProject(project) {
  return {
    id: String(project.id),
    key: String(project.key),
    name: String(project.name || project.key),
    projectTypeKey: typeof project.projectTypeKey === 'string' ? project.projectTypeKey : 'unknown',
    avatarUrl: typeof project.avatarUrls?.['48x48'] === 'string' ? project.avatarUrls['48x48'] : null,
  };
}

function mapIssue(issue) {
  const fields = issue.fields || {};
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks.filter(link => link && typeof link === 'object') : [];
  return {
    id: String(issue.id),
    key: String(issue.key),
    summary: typeof fields.summary === 'string' ? fields.summary : 'Untitled issue',
    projectKey: String(issue.key).split('-')[0],
    status: fields.status?.name || 'Unknown',
    statusCategory: fields.status?.statusCategory?.key || 'unknown',
    priority: fields.priority?.name || 'Unprioritized',
    issueType: fields.issuetype?.name || 'Issue',
    assignee: fields.assignee?.displayName || null,
    dueDate: typeof fields.duedate === 'string' ? fields.duedate : null,
    created: typeof fields.created === 'string' ? fields.created : null,
    updated: typeof fields.updated === 'string' ? fields.updated : null,
    resolved: typeof fields.resolutiondate === 'string' ? fields.resolutiondate : null,
    estimateSeconds: Number.isFinite(fields.timeoriginalestimate) && fields.timeoriginalestimate >= 0 ? fields.timeoriginalestimate : null,
    // Jira calls the work still to do "timeestimate". Null means Jira holds no value.
    remainingSeconds: Number.isFinite(fields.timeestimate) && fields.timeestimate >= 0 ? fields.timeestimate : null,
    links: links.map((link) => ({
      type: String(link.type?.name || 'relates to'),
      direction: link.outwardIssue ? 'outward' : 'inward',
      issueKey: String(link.outwardIssue?.key || link.inwardIssue?.key || ''),
      summary: String(link.outwardIssue?.fields?.summary || link.inwardIssue?.fields?.summary || ''),
    })).filter((link) => link.issueKey),
  };
}

function validScopedJiraIssue(row, projectKeys) {
  if (!row || !/^\d+$/.test(String(row.id)) || typeof row.key !== 'string') return false;
  const match = PROJECT_ISSUE_KEY.exec(row.key);
  return !!match && projectKeys.includes(match[1]);
}

function parseProjectKeys(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PROJECTS) {
    throw new RequestError('INVALID_PROJECT_SELECTION', 'Select between 1 and 5 Jira projects.');
  }
  const keys = [...new Set(value)];
  if (keys.length !== value.length || keys.some((key) => typeof key !== 'string' || !PROJECT_KEY.test(key))) {
    throw new RequestError('INVALID_PROJECT_SELECTION', 'One or more selected project keys are invalid.');
  }
  return keys;
}

function parsePage(value) {
  const requestedSize = Number.isInteger(value?.pageSize) ? value.pageSize : PAGE_SIZE_DEFAULT;
  if (requestedSize < 1) throw new RequestError('INVALID_PAGE', 'Page size must be positive.');
  return { pageSize: Math.min(requestedSize, MAX_PAGE_SIZE) };
}

function parseCursor(value) {
  const pageIndex = Number.isInteger(value?.pageIndex) ? value.pageIndex : 0;
  const nextPageToken = value?.nextPageToken == null ? null : value.nextPageToken;
  const seenTokens = value?.seenTokens == null ? [] : value.seenTokens;
  if (pageIndex < 0 || pageIndex >= MAX_RETRIEVAL_PAGES) {
    throw new RequestError('PAGINATION_LIMIT', 'The maximum issue page limit has been reached.');
  }
  if (nextPageToken !== null && (typeof nextPageToken !== 'string' || !nextPageToken.length || nextPageToken.length > MAX_PAGE_TOKEN_LENGTH)) {
    throw new RequestError('INVALID_PAGE_TOKEN', 'Jira returned an invalid pagination cursor.');
  }
  if (!Array.isArray(seenTokens) || seenTokens.length > MAX_RETRIEVAL_PAGES || seenTokens.some((token) => typeof token !== 'string' || !token.length || token.length > MAX_PAGE_TOKEN_LENGTH) || new Set(seenTokens).size !== seenTokens.length) {
    throw new RequestError('INVALID_PAGE_TOKEN', 'The pagination history is invalid.');
  }
  if ((pageIndex === 0 && nextPageToken !== null) || (pageIndex > 0 && (nextPageToken === null || !seenTokens.includes(nextPageToken)))) {
    throw new RequestError('INVALID_PAGE_TOKEN', 'The pagination cursor does not match its page history.');
  }
  return { pageIndex, nextPageToken, seenTokens };
}

function parseSeenIssueIds(value) {
  const ids = value == null ? [] : value;
  if (!Array.isArray(ids) || ids.length > MAX_SEEN_ISSUES || ids.some((id) => typeof id !== 'string' || !id.length || id.length > 64) || new Set(ids).size !== ids.length) {
    throw new RequestError('INVALID_PAGE', 'The issue deduplication history is invalid.');
  }
  return ids;
}

async function readJson(response, action) {
  if (!response.ok) {
    audit('jira_request_failed', { action, status: response.status });
    if (response.status === 401 || response.status === 403) {
      throw new RequestError('JIRA_ACCESS_DENIED', 'Jira did not authorize this request. Check your project access.', response.status);
    }
    if (response.status === 410) {
      throw new RequestError('JIRA_ENDPOINT_REMOVED', 'Jira search endpoint is no longer available.', response.status);
    }
    if (response.status === 429) {
      throw new RequestError('JIRA_RATE_LIMITED', 'Jira is temporarily rate limiting requests. Try again shortly.', response.status);
    }
    if (response.status === 400) {
      throw new RequestError('JIRA_REQUEST_INVALID', `Jira rejected the ${action} request.`, response.status);
    }
    throw new RequestError('JIRA_REQUEST_FAILED', `Jira could not complete the ${action} request. Try again shortly.`, response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new RequestError('JIRA_RESPONSE_INVALID', `Jira returned an unreadable ${action} response.`, 502);
  }
}

/**
 * Clock, sleep and randomness for retries. Uses the same clock as the retrieval budget (performance.now).
 * Exported only so tests can run retries in simulated time; production code never replaces it.
 */
export const retryEnvironment = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
};

/**
 * Send one Jira READ as the signed-in user, retrying HTTP 429 and 503 the way Atlassian recommends
 * (Retry-After respected, about 2 s doubled with jitter, at most 4 retries). See src/quant/resilience.ts.
 *
 * - Only for GET requests, which are safe to repeat. Never use it for a write.
 * - A wait that would end after `deadlineAt` is not started. The last response is returned instead, so the
 *   caller's readJson reports exactly the error it reported before retries existed.
 * - `breaker` belongs to one request. It is never shared between sites or users.
 */
async function readJiraWithRetry(send, action, deadlineAt, breaker) {
  let last = null;
  try {
    const { value } = await withRetry(async () => {
      const response = await send();
      last = response;
      if (!RETRYABLE_STATUSES.has(response.status)) return { ok: true, value: response };
      return { ok: false, failure: { status: response.status, retryAfter: response.headers?.get?.('Retry-After') ?? null }, error: response };
    }, { deadlineMs: deadlineAt, env: retryEnvironment, breaker, onReport: (report) => {
      // Logged only: counts, statuses and waits. No issue content.
      if (report.attempts > 1) audit('jira_read_retried', { action, attempts: report.attempts, statuses: report.statuses, waitedMs: report.waitedMs, outcome: report.stoppedBecause });
    } });
    return value;
  } catch (error) {
    // Retrying stopped: hand back the last real response so the usual error handling applies unchanged.
    if (last && error === last) return last;
    // The breaker refused before sending. Report it like the rate limit that opened it.
    if (error?.code === 'CIRCUIT_OPEN') throw new RequestError('JIRA_RATE_LIMITED', 'Jira is temporarily rate limiting requests. Try again shortly.', 429);
    throw error;
  }
}

function handleError(error, event) {
  const known = error instanceof RequestError || error instanceof GovernanceError;
  audit(event, { code: known ? error.code : 'INTERNAL_ERROR' });
  return {
    ok: false,
    error: {
      code: known ? error.code : 'INTERNAL_ERROR',
      message: known ? error.message : 'TeamGuard could not load Jira data. Try again.',
      retryable: !known || error.status === 429 || error.status >= 500,
    },
  };
}

resolver.define('getProjects', async (req) => {
  try {
    requireTenantContext(req);
    const query = typeof req.payload?.query === 'string' ? req.payload.query.trim().slice(0, 100) : '';
    const startAt = Number.isSafeInteger(req.payload?.startAt) && req.payload.startAt >= 0 && req.payload.startAt <= MAX_START_AT ? req.payload.startAt : 0;
    if (startAt >= MAX_PROJECT_DISCOVERY_PAGES * 50) {
      throw new RequestError('INVALID_PAGE', 'The requested project page is outside the supported retrieval limit.');
    }
    const params = new URLSearchParams({ startAt: String(startAt), maxResults: '50', orderBy: 'name' });
    if (query) params.set('query', query);
    const response = await api.asUser().requestJira(route`/rest/api/3/project/search?${params}`);
    const body = await readJson(response, 'project discovery');
    if (!Array.isArray(body.values) || typeof body.isLast !== 'boolean') {
      throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected project-search response.', 502);
    }
    const projectIds = new Set();
    const projectKeys = new Set();
    let duplicatesDropped = 0;
    const projects = body.values.filter((project) => {
      if (!project || project.id == null || typeof project.key !== 'string' || typeof project.name !== 'string') return false;
      const id = String(project.id);
      const key = project.key.toLowerCase();
      if (projectIds.has(id) || projectKeys.has(key)) { duplicatesDropped += 1; return false; }
      projectIds.add(id);
      projectKeys.add(key);
      return true;
    }).map(mapProject);
    const nextStartAt = startAt + body.values.length;
    const pageLimitReached = !body.isLast && nextStartAt >= MAX_PROJECT_DISCOVERY_PAGES * 50;
    const hasMore = !body.isLast && body.values.length > 0 && !pageLimitReached;
    audit('project_discovery', { returned: projects.length, duplicatesDropped, startAt, hasMore, pageLimitReached });
    return { ok: true, data: { projects, total: Number.isFinite(body.total) ? body.total : null, startAt, hasMore, nextStartAt: hasMore ? nextStartAt : null, pageLimitReached } };
  } catch (error) {
    return handleError(error, 'project_discovery_failed');
  }
});

// Execution remains disabled until a Jira administrator binds the existing
// TGEXEC project ID and the Forge Custom Entity conditional-write probe passes.
resolver.define('getGovernanceCapabilities', async (req) => {
  try {
    requireTenantContext(req);
    const sandbox = await governanceRepository.getSandboxConfiguration(req.context.cloudId);
    // Writes need both the administrator gate and the Development environment. Outside Development every flag below is false.
    const environment = jiraMutationEnvironment();
    const dispatchEnabled = isFencedJiraDispatchEnabled();
    const scopeValid = acceptanceIssueScope() !== null;
    const storageValidated = hasCurrentSandboxLease(sandbox, req.context.cloudId) && environment.allowed && dispatchEnabled && scopeValid;
    return { ok: true, data: {
      liveExecutionEnabled: storageValidated,
      recoveryNamespace: await sha256(JSON.stringify([req.context.cloudId, req.context.accountId, req.context.environmentId, req.context.installation?.ari?.installationId])),
      // This is the server-recorded diagnostic receipt expiry. Sandbox
      // authorization is valid only while that bound receipt remains current.
      authorizationExpiresAt: sandbox?.executionAuthorized ? sandbox.storageDiagnosticExpiresAt : null,
      serverNow: new Date().toISOString(),
      writeScopeActive: storageValidated,
      durableStorageEnabled: storageValidated,
      rollbackEnabled: storageValidated && typeof governanceJira.removeOwnedLabelAsUser === 'function',
      blockers: [
        ...(!environment.allowed ? ['Jira writes are disabled in this environment. They run only in Development, on the reserved TGEXEC sandbox.'] : []),
        ...(environment.allowed && !dispatchEnabled ? ['Fenced Jira dispatch is disabled in this environment (TEAMGUARD_FENCED_DISPATCH is OFF).'] : []),
        ...(environment.allowed && dispatchEnabled && !scopeValid ? ['One valid disposable acceptance issue (TEAMGUARD_ACCEPTANCE_ISSUE) must be configured; protected fixtures are refused.'] : []),
        ...(!sandbox ? ['A Jira administrator must configure the existing dedicated TGEXEC project.'] : []),
        ...(sandbox && !storageValidated ? ['A Jira administrator must separately authorize execution after conditional storage validation succeeds.'] : []),
        ...(!storageValidated ? ['Jira mutations and rollback remain disabled until the administrator authorization gate passes.'] : []),
        'Only the explicit governance annotation is executable; it is not scope deferral or sprint removal.',
      ],
    } };
  } catch (error) { return handleError(error, 'governance_capabilities_failed'); }
});

resolver.define('beginGovernanceStorageDiagnostic', async (req) => {
  try {
    const runtimeStarted = performance.now();
    requireTenantContext(req);
    const binding = diagnosticBinding(req); const actor = { tenantId: binding.tenantId, accountId: binding.accountId };
    await requireJiraAdministrator(actor);
    const result = await storageDiagnostic.begin(actor, binding);
    audit('governance_storage_diagnostic_started', { checks: 13 });
    return { ok: true, data: { ...result, resolverElapsedMs: Number((performance.now() - runtimeStarted).toFixed(2)) } };
  } catch (error) { return handleError(error, 'governance_storage_diagnostic_start_failed'); }
});

resolver.define('completeGovernanceStorageDiagnostic', async (req) => {
  try {
    const runtimeStarted = performance.now();
    requireTenantContext(req);
    const binding = diagnosticBinding(req); const actor = { tenantId: binding.tenantId, accountId: binding.accountId };
    await requireJiraAdministrator(actor);
    const id = req.payload?.diagnosticId;
    if (typeof id !== 'string' || id.length > 64) throw new RequestError('INVALID_DIAGNOSTIC_ID', 'Storage diagnostic identifier is invalid.');
    const receipt = await storageDiagnostic.complete(actor, binding, id);
    audit('governance_storage_diagnostic_completed', { status: receipt.status, cleanupVerified: true, elapsedMs: receipt.elapsedMs, checks: Object.keys(receipt.checks).length });
    return { ok: true, data: { ...receipt, cleanupVerified: true, resolverElapsedMs: Number((performance.now() - runtimeStarted).toFixed(2)) } };
  } catch (error) { return handleError(error, 'governance_storage_diagnostic_completion_failed'); }
});

resolver.define('configureGovernanceSandbox', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    // The key is fixed server-side. Client payload cannot choose a project or identity.
    const configured = await configureSandbox(actor, governanceRepository, governanceJira);
    return { ok: true, data: { projectKey: configured.projectKey, configured: true } };
  } catch (error) { return handleError(error, 'governance_sandbox_config_failed'); }
});

resolver.define('authorizeGovernanceSandboxExecution', async (req) => {
  try {
    requireTenantContext(req);
    // Jira writes run only in Development (see assertJiraMutationEnvironment). Checked before any payload is read.
    assertJiraMutationEnvironment();
    assertFencedJiraDispatch();
    requireAcceptanceIssueScope();
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const binding = diagnosticBinding(req);
    const diagnosticId = req.payload?.diagnosticId;
    if (typeof diagnosticId !== 'string' || diagnosticId.length > 64) throw new RequestError('DIAGNOSTIC_RECEIPT_REQUIRED', 'Select a current verified storage diagnostic receipt.');
    const configured = await authorizeSandboxExecution(actor, governanceRepository, governanceJira, storageDiagnostic, binding, diagnosticId);
    return { ok: true, data: { projectKey: configured.projectKey, executionAuthorized: configured.executionAuthorized, storageValidatedAt: configured.storageValidatedAt, diagnosticId: configured.storageDiagnosticId } };
  } catch (error) { return handleError(error, 'governance_sandbox_authorization_failed'); }
});

resolver.define('revokeGovernanceSandboxExecution', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const revoked = await revokeSandboxExecution(actor, governanceRepository, governanceJira);
    audit('governance_sandbox_execution_revoked', { revision: revoked.revision });
    return { ok: true, data: { projectKey: revoked.projectKey, executionAuthorized: revoked.executionAuthorized, revision: revoked.revision } };
  } catch (error) { return handleError(error, 'governance_sandbox_revocation_failed'); }
});

resolver.define('listGovernanceSandboxIssues', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    await requireJiraAdministrator(actor);
    const config = await governanceRepository.getSandboxConfiguration(actor.tenantId);
    if (!config || !await governanceJira.hasPermission(actor, 'TGEXEC', 'BROWSE_PROJECTS') || !await governanceJira.hasPermission(actor, 'TGEXEC', 'EDIT_ISSUES')) throw new GovernanceError('PERMISSION_DENIED', 'The configured sandbox is unavailable or current Jira permissions do not allow issue selection.');
    const resolved = await governanceJira.resolveProjectAsUser(actor, config.projectId);
    if (resolved.id !== config.projectId || resolved.key !== 'TGEXEC') throw new GovernanceError('SANDBOX_IDENTITY_CHANGED', 'The configured sandbox project ID no longer resolves to TGEXEC.');
    const params = new URLSearchParams({ jql: `project = ${config.projectId} ORDER BY key ASC`, maxResults: '100', fields: 'project,summary,labels' });
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`);
    const body = await readJson(response, 'sandbox issue discovery');
    if (!Array.isArray(body.issues)) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected sandbox issue-search response.', 502);
    const issues = [];
    const acceptanceScope = acceptanceIssueScope();
    for (const issue of body.issues.slice(0, 100)) {
      if (!issue?.id || !/^TGEXEC-\d+$/.test(issue.key) || String(issue.fields?.project?.id) !== config.projectId) continue;
      const metadataResponse = await api.asUser().requestJira(route`/rest/api/3/issue/${issue.key}/editmeta`);
      if (!metadataResponse.ok) continue;
      const metadata = await metadataResponse.json(); const labelMeta = metadata.fields?.labels;
      const labels = Array.isArray(issue.fields?.labels) ? issue.fields.labels.filter((label) => typeof label === 'string') : [];
      // With live dispatch on, only the one configured disposable issue is selectable. Listing stays read-only.
      const inAcceptanceScope = !isFencedJiraDispatchEnabled() || (acceptanceScope !== null && issue.key === acceptanceScope.key && String(issue.id) === acceptanceScope.id);
      issues.push({ id: String(issue.id), key: issue.key, summary: typeof issue.fields.summary === 'string' ? issue.fields.summary : '(no summary)', annotationPresent: labels.includes('teamguard-deferral-candidate'), eligible: !labels.includes('teamguard-deferral-candidate') && Array.isArray(labelMeta?.operations) && labelMeta.operations.includes('add') && inAcceptanceScope, outOfAcceptanceScope: !inAcceptanceScope, labelEditable: Array.isArray(labelMeta?.operations) && labelMeta.operations.includes('add') });
    }
    const truncated = body.isLast === false || body.nextPageToken != null;
    return { ok: true, data: { issues, projectKey: 'TGEXEC', projectId: config.projectId, retrievalState: truncated ? 'partial' : issues.length ? 'complete' : 'empty', truncated } };
  } catch (error) { return handleError(error, 'governance_sandbox_issue_discovery_failed'); }
});

resolver.define('getGovernanceDispatchOwnership', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    await requireJiraAdministrator(actor);
    const issueId = req.payload?.issueId;
    if (typeof issueId !== 'string' || !/^[1-9][0-9]{0,31}$/.test(issueId)) throw new RequestError('INVALID_ISSUE_ID', 'Provide the immutable Jira issue ID.');
    const config = await governanceRepository.getSandboxConfiguration(actor.tenantId);
    if (!config || config.tenantId !== actor.tenantId || config.projectKey !== 'TGEXEC'
      || !await governanceJira.hasPermission(actor, 'TGEXEC', 'BROWSE_PROJECTS')) {
      throw new GovernanceError('PROJECT_NOT_ALLOWLISTED', 'The configured sandbox is unavailable.');
    }
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}?fields=project`);
    const issue = await readJson(response, 'sandbox issue identity');
    if (String(issue?.id) !== issueId || issue?.fields?.project?.key !== config.projectKey || String(issue?.fields?.project?.id) !== config.projectId) {
      throw new GovernanceError('PROJECT_NOT_ALLOWLISTED', 'The issue is outside the configured sandbox.');
    }
    return { ok: true, data: { state: await governanceRepository.getDispatchOwnership(actor.tenantId, issueId) } };
  } catch (error) { return handleError(error, 'governance_dispatch_ownership_read_failed'); }
});

resolver.define('verifyGovernanceAuditLedger', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    await requireJiraAdministrator(actor);
    return { ok: true, data: await verifyPagedLedger(governanceRepository, actor.tenantId) };
  } catch (error) { return handleError(error, 'governance_audit_verification_failed'); }
});

// Atlassian-native read-only Confluence evidence retrieval (asUser(), zero-copy SHA-256, Runs on Atlassian eligible).
resolver.define('readConfluenceReleaseEvidence', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const result = await readConfluenceReleaseEvidence({ actor, payload: req.payload ?? {} });
    if (!result.ok) return result;
    audit('confluence_evidence_read', { pageId: result.pageId, spaceId: result.spaceId, pageVersion: result.pageVersion });
    return { ok: true, data: result };
  } catch (error) { return handleError(error, 'confluence_evidence_read_failed'); }
});

// Genuine server-side multi-role governance (reuses locked `governance` entity & global Jira ADMINISTER).
resolver.define('getMultiRolePolicy', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    return { ok: true, data: await multiRoleGovernance.getPolicy(actor) };
  } catch (error) { return handleError(error, 'multirole_policy_read_failed'); }
});

resolver.define('setMultiRolePolicy', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const policy = await multiRoleGovernance.setPolicy(actor, req.payload ?? {});
    audit('multirole_policy_updated', { revision: policy.revision });
    return { ok: true, data: policy };
  } catch (error) { return handleError(error, 'multirole_policy_update_failed'); }
});

resolver.define('getMultiRolePolicyTransition', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const transition = await multiRoleGovernance.getPolicyTransition(actor);
    return { ok: true, data: transition ? {
      ...transition, canConfirm: transition.status === 'pending' && transition.request.expiresAt > Date.now()
        && transition.request.requestedBy !== actor.accountId,
    } : null };
  } catch (error) { return handleError(error, 'multirole_policy_transition_read_failed'); }
});

resolver.define('proposeMultiRolePolicyTransition', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const transition = await multiRoleGovernance.proposePolicyTransition(actor, req.payload ?? {});
    return { ok: true, data: { ...transition, canConfirm: false } };
  } catch (error) { return handleError(error, 'multirole_policy_transition_proposal_failed'); }
});

resolver.define('confirmMultiRolePolicyTransition', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const policy = await multiRoleGovernance.confirmPolicyTransition(actor, req.payload ?? {});
    return { ok: true, data: policy };
  } catch (error) { return handleError(error, 'multirole_policy_transition_confirmation_failed'); }
});

resolver.define('cancelMultiRolePolicyTransition', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const transition = await multiRoleGovernance.cancelPolicyTransition(actor, req.payload ?? {});
    audit('multirole_policy_transition_cancelled', { revision: transition.revision });
    return { ok: true, data: { ...transition, canConfirm: false } };
  } catch (error) { return handleError(error, 'multirole_policy_transition_cancel_failed'); }
});

resolver.define('getMultiRoleAssignmentTransition', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const targetAccountId = typeof req.payload?.targetAccountId === 'string' ? req.payload.targetAccountId : '';
    const transition = await multiRoleGovernance.getRoleAssignmentTransition(actor, targetAccountId);
    return { ok: true, data: transition ? {
      ...transition, canConfirm: transition.status === 'pending' && transition.request.expiresAt > Date.now()
        && transition.request.requestedBy !== actor.accountId && transition.request.targetAccountId !== actor.accountId,
    } : null };
  } catch (error) { return handleError(error, 'multirole_role_transition_read_failed'); }
});

resolver.define('proposeMultiRoleAssignment', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const transition = await multiRoleGovernance.proposeRoleAssignment(actor, req.payload ?? {});
    audit('multirole_role_grant_proposed', { revision: transition.revision });
    return { ok: true, data: { ...transition, canConfirm: false } };
  } catch (error) { return handleError(error, 'multirole_role_grant_proposal_failed'); }
});

resolver.define('confirmMultiRoleAssignment', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const assignment = await multiRoleGovernance.confirmRoleAssignment(actor, req.payload ?? {});
    audit('multirole_role_assigned', { revision: assignment.revision, roleCount: assignment.roles.length });
    return { ok: true, data: assignment };
  } catch (error) { return handleError(error, 'multirole_role_grant_confirm_failed'); }
});

resolver.define('cancelMultiRoleAssignmentTransition', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const transition = await multiRoleGovernance.cancelRoleAssignmentTransition(actor, req.payload ?? {});
    audit('multirole_role_grant_cancelled', { revision: transition.revision });
    return { ok: true, data: { ...transition, canConfirm: false } };
  } catch (error) { return handleError(error, 'multirole_role_grant_cancel_failed'); }
});

resolver.define('setMultiRoleAssignment', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const assignment = await multiRoleGovernance.assignRole(actor, req.payload ?? {});
    audit('multirole_role_assigned', { revision: assignment.revision, roleCount: assignment.roles.length });
    return { ok: true, data: assignment };
  } catch (error) { return handleError(error, 'multirole_role_assign_failed'); }
});

resolver.define('revokeMultiRoleAssignment', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const assignment = await multiRoleGovernance.revokeRole(actor, req.payload ?? {});
    audit('multirole_role_revoked', { revision: assignment.revision });
    return { ok: true, data: assignment };
  } catch (error) { return handleError(error, 'multirole_role_revoke_failed'); }
});

// The subject's digest, tenant, project scope and proposer always come from the server record the caller can see.
async function multiRoleSubject(actor, subjectType, subjectId) {
  if (subjectType === 'governance' && typeof subjectId === 'string' && subjectId.length <= 64) {
    const record = await governanceService.get(actor, subjectId);
    const paired = record.envelope.projectKeys
      .map((key, idx) => ({ key, id: String(record.envelope.projectIds[idx]) }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return {
      subject: `governance:${record.envelope.decisionId}`,
      bindingDigest: record.decisionDigest,
      revision: record.revision,
      proposedBy: record.envelope.proposedByAccountId,
      tenantId: record.envelope.tenantId,
      projectKeys: paired.map((project) => project.key),
      projectIds: paired.map((project) => project.id),
      subjectExpiresAt: record.envelope.expiresAt,
    };
  }
  if (subjectType === 'plan' && typeof subjectId === 'string' && PLAN_ID.test(subjectId)) {
    // Direct tenant-scoped lookup avoids the 25-plan list truncation while keeping the same non-probing refusal.
    const missing = new GovernanceError('NOT_FOUND', 'The plan does not exist or is not visible to you.');
    const record = await governanceRepository.transact(actor.tenantId, (tx) => tx.getPlan(subjectId));
    if (!record || record.envelope?.tenantId !== actor.tenantId || record.envelope.planId !== subjectId) throw missing;
    const projects = record.envelope.projects;
    if (!Array.isArray(projects) || projects.length === 0) throw missing;
    for (const project of projects) {
      if (!project || typeof project.key !== 'string' || !PROJECT_KEY.test(project.key) || !/^\d+$/.test(String(project.id ?? ''))) throw missing;
      const allowed = await governanceJira.hasPermission(actor, project.key, 'BROWSE_PROJECTS').catch(() => false);
      if (!allowed) throw missing;
    }
    // Check integrity only after project browse authorization so unauthorized callers cannot distinguish corrupted plans.
    assertPlanIntegrity(record);
    const paired = projects
      .map((project) => ({ key: project.key, id: String(project.id) }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return {
      subject: `plan:${record.envelope.planId}`,
      bindingDigest: record.digest,
      revision: record.revision,
      proposedBy: record.envelope.proposedBy,
      tenantId: record.envelope.tenantId,
      projectKeys: paired.map((project) => project.key),
      projectIds: paired.map((project) => project.id),
      subjectExpiresAt: record.envelope.expiresAt,
    };
  }
  throw new RequestError('INVALID_SUBJECT', 'Choose a governance proposal or a recovery plan.');
}

resolver.define('recordMultiRoleApproval', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const { subjectType, subjectId, role, decision, idempotencyKey } = req.payload ?? {};
    const approval = await multiRoleGovernance.recordApproval(actor, await multiRoleSubject(actor, subjectType, subjectId), { role, decision, idempotencyKey });
    audit('multirole_approval_recorded', { decision: approval.decision, role: approval.role });
    return { ok: true, data: approval };
  } catch (error) { return handleError(error, 'multirole_approval_failed'); }
});

// Read-only, administrators only (as the decision ledger check): the multi-role chain's hash links.
resolver.define('verifyMultiRoleAuditLedger', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const result = await multiRoleGovernance.verifyAuditChain(actor);
    audit('multirole_audit_verified', {
      valid: result?.valid === true,
      complete: result?.complete === true,
      sequence: Number.isSafeInteger(result?.sequence) ? result.sequence : 0,
    });
    return { ok: true, data: result };
  } catch (error) {
    console.info(JSON.stringify({ event: 'multirole_audit_verify_refused', code: error?.code ?? 'ERROR', at: new Date().toISOString() }));
    return handleError(error, 'multirole_audit_verification_failed');
  }
});

// Bounded server-side Confluence remote-link discovery (uses existing read:jira-work asUser()).
resolver.define('discoverConfluenceRemoteLinks', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const result = await discoverConfluenceRemoteLinks({ actor, payload: req.payload ?? {} });
    // The UI's ApiResult contract: { ok: true, data } on success, { ok: false, error } on refusal.
    // Returning the scan flat left `data.candidates` undefined, so the dossier never saw a found page.
    return result.ok ? { ok: true, data: result } : result;
  } catch (error) { return handleError(error, 'confluence_discovery_failed'); }
});

/**
 * The ONE set of server readers behind the release-status verdict. The UI resolver and the Rovo/MCP
 * handler (src/release-status-handler.js) both call this, so the same verified caller and project
 * produce the same sources, verdict and statusDigest. `context` must already hold the server-verified
 * cloudId and accountId.
 */
export function releaseStatusDeps(context) {
  const seedOf = (input) => (Number.isSafeInteger(input?.seed) && input.seed >= 0 && input.seed <= 0xffffffff ? input.seed : 314159);
  // Same normalization as the Rovo/MCP handler (parseUtcDeadline), so '...00Z' and '...00.000Z' read the same
  // analysis on every entry point. An invalid value is passed on unchanged and refused by the analysis reader.
  const deadlineOf = (input) => (typeof input?.deadline === 'string' ? (parseUtcDeadline(input.deadline) ?? input.deadline) : null);
  return {
    readJiraStatus: async (_actor, projectKey, input) => {
      const res = await readDecisionAnalysis({
        context,
        payload: { projectKeys: [projectKey], seed: seedOf(input), deadline: deadlineOf(input), phase3b: { mode: 'receipt' } },
      });
      if (!res?.ok) return { ok: false, code: res?.error?.code ?? 'JIRA_UNAVAILABLE' };
      const data = res.data;
      const receipt = data?.phase3b?.mode === 'receipt' ? data.phase3b.result : null;
      return {
        ok: true,
        capturedAt: data?.capturedAt ?? null,
        issueCount: data?.evidence?.issues?.length ?? 0,
        edgeCount: data?.evidence?.dependencies?.length ?? 0,
        receiptState: data?.phase3b?.state ?? null,
        receiptDigest: receipt?.mathematicalResultHash ?? null,
        // Comparison key without capturedAt (src/receipt-equivalence.ts); the receipt hash above stays the integrity record.
        receiptSemanticDigest: receipt ? receiptSemanticDigest(receipt) : null,
        runCount: data?.monteCarlo?.runCount,
      };
    },
    readGovernanceStatus: async (govActor) => {
      const policy = await multiRoleGovernance.getPolicy(govActor);
      let auditStatus = 'failed';
      let ledger = null;
      try {
        ledger = await multiRoleGovernance.verifyAuditChain(govActor);
        auditStatus = ledger?.valid === true && ledger?.complete === true ? 'verified' : 'failed';
      } catch (error) {
        if (error instanceof GovernanceError && error.code === 'TENANT_ADMIN_REQUIRED') {
          auditStatus = 'requires-admin';
        } else {
          throw error;
        }
      }
      return {
        tenantId: govActor.tenantId,
        policyConfigured: Boolean(policy),
        policyRevision: policy?.revision ?? null,
        policyDigest: policy?.policyDigest ?? null,
        auditVerified: auditStatus === 'verified',
        auditStatus,
        auditSequence: ledger?.sequence ?? 0,
        auditHeadHash: ledger?.headHash ?? null,
        // Release-status does not evaluate per-decision sign-offs, so it never claims them.
        serverAuthorizationVerified: false,
      };
    },
    readHistoryStatus: async (_actor, projectKey, input) => readHistoricalStatus({
      context,
      payload: { projectKeys: [projectKey], seed: seedOf(input), deadline: deadlineOf(input) },
    }),
  };
}

// Shared authoritative read-only release-status resolver (same service and readers as Rovo & MCP).
resolver.define('getAuthoritativeReleaseStatus', async (req) => {
  try {
    requireTenantContext(req);
    const context = { cloudId: req.context.cloudId, accountId: req.context.accountId };
    return await getAuthoritativeReleaseStatus({ actor: { tenantId: context.cloudId, accountId: context.accountId }, payload: req.payload ?? {}, deps: releaseStatusDeps(context) });
  } catch (error) { return handleError(error, 'release_status_failed'); }
});

resolver.define('verifyMultiRoleApprovalsServer', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const { subjectType, subjectId } = req.payload ?? {};
    return { ok: true, data: await multiRoleGovernance.verifyApprovals(actor, await multiRoleSubject(actor, subjectType, subjectId)) };
  } catch (error) { return handleError(error, 'multirole_verify_failed'); }
});

// Read-only. Verifies the audit hash chain, then checks the verified events against the
// temporal lifecycle rules. It writes nothing and needs no scope beyond the ledger read.
resolver.define('verifyGovernanceTemporalTrace', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    await requireJiraAdministrator(actor);
    return { ok: true, data: await verifyPagedTemporal(governanceRepository, actor.tenantId) };
  } catch (error) { return handleError(error, 'governance_temporal_verification_failed'); }
});

resolver.define('proposeGovernanceAnnotation', async (req) => {
  try {
    requireTenantContext(req);
    // Jira writes run only in Development (see assertJiraMutationEnvironment). Checked before any payload is read.
    assertJiraMutationEnvironment();
    const issueKey = req.payload?.issueKey;
    const requireDualApproval = req.payload?.requireDualApproval ?? false;
    if (typeof requireDualApproval !== 'boolean') throw new RequestError('INVALID_APPROVAL_MODE', 'Choose standard or dual approval.');
    if (typeof issueKey !== 'string' || issueKey.length > 64) throw new RequestError('INVALID_ISSUE_KEY', 'Provide one TGEXEC issue key.');
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    if (isFencedJiraDispatchEnabled()) {
      const scope = requireAcceptanceIssueScope();
      const issue = await governanceJira.readIssueAsUser(actor, issueKey);
      assertAcceptanceIssue(scope, [issue.issueKey], [issue.issueId]);
    }
    const proposal = await proposeGovernanceAnnotation(actor, issueKey, governanceRepository, governanceJira, requireDualApproval);
    return { ok: true, data: proposal };
  } catch (error) { return handleError(error, 'governance_proposal_failed'); }
});

resolver.define('getGovernanceProposal', async (req) => {
  try {
    requireTenantContext(req);
    const decisionId = req.payload?.decisionId;
    if (typeof decisionId !== 'string' || decisionId.length > 64) throw new RequestError('INVALID_DECISION_ID', 'Proposal identifier is invalid.');
    const proposal = await governanceService.get({ tenantId: req.context.cloudId, accountId: req.context.accountId }, decisionId);
    const changes = verifiedRollbackChanges(proposal);
    const rollbackRequiresManualReconciliation = changes.some(change =>
      change.field === 'labels' && (change.operation !== 'add-label' || typeof governanceJira.removeOwnedLabelAsUser !== 'function'));
    return { ok: true, data: { ...publicGovernanceDecision(proposal),
      rollbackEligible: changes.length > 0 && !rollbackRequiresManualReconciliation, rollbackRequiresManualReconciliation } };
  } catch (error) { return handleError(error, 'governance_proposal_read_failed'); }
});

resolver.define('approveGovernanceProposal', async (req) => {
  try {
    requireTenantContext(req);
    const { decisionId, replayKey } = req.payload ?? {};
    if (typeof decisionId !== 'string' || decisionId.length > 64 || typeof replayKey !== 'string' || replayKey.length < 16 || replayKey.length > 128) throw new RequestError('INVALID_APPROVAL', 'Approval request is malformed.');
    return { ok: true, data: await governanceService.approve({ tenantId: req.context.cloudId, accountId: req.context.accountId }, decisionId, replayKey) };
  } catch (error) { return handleError(error, 'governance_approval_failed'); }
});

resolver.define('rejectGovernanceProposal', async (req) => {
  try {
    requireTenantContext(req);
    const decisionId = req.payload?.decisionId;
    if (typeof decisionId !== 'string' || decisionId.length > 64) throw new RequestError('INVALID_DECISION_ID', 'Proposal identifier is invalid.');
    return { ok: true, data: await governanceService.reject({ tenantId: req.context.cloudId, accountId: req.context.accountId }, decisionId) };
  } catch (error) { return handleError(error, 'governance_rejection_failed'); }
});

function publicGovernanceDecision(record) {
  if (!record.execution) return record;
  const { authorization: _serverAuthorization, ...execution } = record.execution;
  return { ...record, execution };
}

function handleGovernanceWriteError(error, event) {
  if (error instanceof RequestError || error instanceof GovernanceError) return handleError(error, event);
  return handleError(new GovernanceError('GOVERNANCE_OUTCOME_UNVERIFIED', 'Reopen the saved proposal and reconcile if it is pending. The Jira outcome could not be confirmed.'), event);
}

resolver.define('executeGovernanceProposal', async (req) => {
  try {
    requireTenantContext(req);
    // Jira writes run only in Development (see assertJiraMutationEnvironment). Checked before any payload is read.
    assertJiraMutationEnvironment();
    const { decisionId, confirmationDigest, idempotencyKey } = req.payload ?? {};
    if (typeof decisionId !== 'string' || decisionId.length > 64 || !/^[a-f0-9]{64}$/.test(confirmationDigest) || !/^[a-f0-9]{64}$/.test(idempotencyKey)) throw new RequestError('INVALID_EXECUTION', 'Execution confirmation is malformed.');
    const executor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const authorization = await multiRoleGovernance.prepareAuthorization(executor, () => multiRoleSubject(executor, 'governance', decisionId), confirmationDigest);
    assertFencedJiraDispatch();
    await requireAcceptanceDecision(executor, decisionId);
    return { ok: true, data: publicGovernanceDecision(await governanceService.execute(executor, decisionId, confirmationDigest, idempotencyKey, authorization)) };
  } catch (error) { return handleGovernanceWriteError(error, 'governance_execution_failed'); }
});

resolver.define('rollbackGovernanceProposal', async (req) => {
  try {
    requireTenantContext(req);
    // Jira writes run only in Development (see assertJiraMutationEnvironment). Checked before any payload is read.
    assertJiraMutationEnvironment();
    assertFencedJiraDispatch();
    const { decisionId, confirmationDigest } = req.payload ?? {};
    if (typeof decisionId !== 'string' || decisionId.length > 64 || !/^[a-f0-9]{64}$/.test(confirmationDigest)) throw new RequestError('INVALID_ROLLBACK', 'Rollback confirmation is malformed.');
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    await requireAcceptanceDecision(actor, decisionId);
    return { ok: true, data: publicGovernanceDecision(await governanceService.rollback(actor, decisionId, confirmationDigest)) };
  } catch (error) { return handleGovernanceWriteError(error, 'governance_rollback_failed'); }
});

resolver.define('reconcileGovernanceProposal', async (req) => {
  try {
    requireTenantContext(req);
    // Jira writes run only in Development (see assertJiraMutationEnvironment). Checked before any payload is read.
    assertJiraMutationEnvironment();
    const decisionId = req.payload?.decisionId;
    if (typeof decisionId !== 'string' || decisionId.length > 64) throw new RequestError('INVALID_DECISION_ID', 'Proposal identifier is invalid.');
    return { ok: true, data: publicGovernanceDecision(await governanceService.reconcile({ tenantId: req.context.cloudId, accountId: req.context.accountId }, decisionId)) };
  } catch (error) { return handleError(error, 'governance_reconciliation_failed'); }
});

resolver.define('getIssuePage', async (req) => {
  try {
    requireTenantContext(req);
    const projectKeys = parseProjectKeys(req.payload?.projectKeys);
    const { pageSize } = parsePage(req.payload);
    const { pageIndex, nextPageToken, seenTokens } = parseCursor(req.payload);
    const seenIssueIds = parseSeenIssueIds(req.payload?.seenIssueIds);

    // Recheck every selected project using the caller's Jira identity. This
    // prevents a forged client payload from querying projects the user cannot browse.
    const projectChecks = await Promise.all(projectKeys.map(async (key) => {
      const response = await api.asUser().requestJira(route`/rest/api/3/project/${key}`);
      if (response.status === 404 || response.status === 403) return false;
      await readJson(response, 'project authorization');
      return true;
    }));
    if (projectChecks.some((allowed) => !allowed)) {
      throw new RequestError('PROJECT_ACCESS_DENIED', 'A selected project is no longer available to your Jira account.', 403);
    }

    // The validated project keys are safely quoted for JQL. Use Jira's enhanced
    // search route: the legacy /search endpoint returns HTTP 410 on this tenant.
    // URLSearchParams is passed as a route parameter so the route helper preserves
    // query boundaries and encodes the opaque nextPageToken without logging it.
    const projectClause = projectKeys.map((key) => `"${key}"`).join(', ');
    const jql = `project in (${projectClause}) ORDER BY updated DESC`;
    const params = new URLSearchParams({
      jql,
      maxResults: String(pageSize),
      fields: ISSUE_FIELDS,
    });
    if (nextPageToken) params.set('nextPageToken', nextPageToken);
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`);
    const body = await readJson(response, 'issue retrieval');
    if (!Array.isArray(body.issues) || typeof body.isLast !== 'boolean') {
      throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected enhanced-search response.', 502);
    }

    const issueIds = new Set();
    let duplicatesDropped = 0;
    const issues = body.issues.filter((issue) => {
      if (!validScopedJiraIssue(issue, projectKeys)) {
        throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned a malformed issue record.', 502);
      }
      const id = String(issue.id);
      if (issueIds.has(id) || seenIssueIds.includes(id)) { duplicatesDropped += 1; return false; }
      issueIds.add(id);
      return true;
    }).map(mapIssue);

    if (body.nextPageToken != null && (typeof body.nextPageToken !== 'string' || !body.nextPageToken.length || body.nextPageToken.length > MAX_PAGE_TOKEN_LENGTH)) {
      throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an invalid pagination cursor.', 502);
    }
    const returnedToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : null;
    const repeatedToken = !body.isLast && returnedToken !== null && (returnedToken === nextPageToken || seenTokens.includes(returnedToken));
    const pageLimitReached = !body.isLast && pageIndex + 1 >= MAX_RETRIEVAL_PAGES;
    const missingNextToken = !body.isLast && returnedToken === null;
    const paginationWarning = repeatedToken ? 'REPEATED_TOKEN'
      : pageLimitReached ? 'PAGE_LIMIT_REACHED'
        : missingNextToken ? 'MISSING_NEXT_PAGE_TOKEN'
          : null;
    const hasMore = !body.isLast && returnedToken !== null && !repeatedToken && !pageLimitReached;
    const retrievalState = body.isLast
      ? (pageIndex === 0 && issues.length === 0 ? 'empty' : 'complete')
      : 'partial';

    audit('issue_page_read', {
      projectCount: projectKeys.length,
      pageIndex,
      returned: issues.length,
      duplicatesDropped,
      isLast: body.isLast,
      hasMore,
      paginationWarning,
    });
    return {
      ok: true,
      data: { issues, pageIndex, pageSize, retrievalState, hasMore, nextPageToken: hasMore ? returnedToken : null, paginationWarning },
    };
  } catch (error) {
    return handleError(error, 'issue_page_failed');
  }
});

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function parseAnalysisRequest(payload) {
  const projectKeys = parseProjectKeys(payload?.projectKeys);
  const seed = payload?.seed;
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RequestError('INVALID_ANALYSIS', 'Seed must be an integer between 0 and 4294967295.');
  }
  let deadline = payload?.deadline ?? null;
  if (deadline !== null) {
    const parsedDeadline = typeof deadline === 'string' ? new Date(deadline) : null;
    if (typeof deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(deadline)
      || !parsedDeadline || !Number.isFinite(parsedDeadline.getTime()) || parsedDeadline.toISOString() !== deadline) {
      throw new RequestError('INVALID_ANALYSIS', 'Deadline must be an RFC 3339 UTC timestamp.');
    }
  }
  const assumptions = payload?.durationAssumptions ?? [];
  if (!Array.isArray(assumptions) || assumptions.length > MAX_SEEN_ISSUES) {
    throw new RequestError('INVALID_ANALYSIS', 'Duration assumptions must be a bounded list.');
  }
  const parsedAssumptions = new Map();
  for (const assumption of assumptions) {
    const key = assumption?.issueKey;
    const values = [assumption?.optimisticDays, assumption?.mostLikelyDays, assumption?.pessimisticDays];
    if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/.test(key)
      || values.some((value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 3650)
      || values[0] > values[1] || values[1] > values[2] || parsedAssumptions.has(key)) {
      throw new RequestError('INVALID_ANALYSIS', 'One or more duration assumptions are malformed.');
    }
    parsedAssumptions.set(key, {
      kind: 'triangular', optimisticDays: values[0], mostLikelyDays: values[1], pessimisticDays: values[2],
      source: 'human-estimate', assumptionId: `user-estimate:${key}`,
    });
  }
  const phase3b = payload?.phase3b ?? null;
  if (phase3b !== null && (!isRecord(phase3b) || typeof phase3b.mode !== 'string')) throw new RequestError('INVALID_ANALYSIS', 'Phase 3B must specify an analysis mode.');
  const mode = phase3b?.mode ?? null;
  if (mode === 'chaos' && phase3b.assumptions != null && !isRecord(phase3b.assumptions)) throw new RequestError('INVALID_ANALYSIS', 'Chaos assumptions must be keyed by scenario.');
  if (mode === 'feasibility' && ((phase3b.guaranteedMinimumDays != null && !isRecord(phase3b.guaranteedMinimumDays))
    || (phase3b.availableDeadlineDays != null && (!Number.isFinite(phase3b.availableDeadlineDays) || phase3b.availableDeadlineDays < 0)))) {
    throw new RequestError('INVALID_ANALYSIS', 'Feasibility requires a duration map and non-negative deadline capacity when supplied.');
  }
  if (mode !== null && !['sensitivity', 'chaos', 'feasibility', 'receipt'].includes(mode)) throw new RequestError('INVALID_ANALYSIS', 'Unsupported Phase 3B analysis mode.');
  if (mode === 'receipt' && Object.hasOwn(payload.phase3b, 'receipt')) {
    let receiptBytes;
    try { receiptBytes = Buffer.byteLength(JSON.stringify(payload.phase3b.receipt), 'utf8'); }
    catch { throw new RequestError('INVALID_RECEIPT', 'Math receipt must be a bounded JSON object.'); }
    if (!payload.phase3b.receipt || typeof payload.phase3b.receipt !== 'object' || Array.isArray(payload.phase3b.receipt) || receiptBytes > MAX_MATH_RECEIPT_BYTES) {
      throw new RequestError('INVALID_RECEIPT', 'Math receipt must be a JSON object no larger than 512 KiB.');
    }
  }
  const phase4a = payload?.phase4a ?? null;
  if (phase4a !== null) {
    let requestBytes;
    try { requestBytes = Buffer.byteLength(JSON.stringify(phase4a), 'utf8'); } catch { throw new RequestError('INVALID_DECISION_REQUEST', 'Decision request must be bounded JSON.'); }
    if (!isRecord(phase4a) || phase4a.mode !== 'optimize' || requestBytes > 64 * 1024) throw new RequestError('INVALID_DECISION_REQUEST', 'Phase 4A request must be an optimize object no larger than 64 KiB.');
    const request = phase4a.request;
    if (!isRecord(request) || !isRecord(request.scopeClassifications) || !Array.isArray(request.interventions)
      || request.interventions.length > 12 || request.interventions.some(item => !isRecord(item))
      || ['utility', 'policy', 'costEvidence'].some(key => request[key] !== undefined && !isRecord(request[key]))
      || (request.costEvidence && typeof request.costEvidence.rationale !== 'string')) {
      throw new RequestError('INVALID_DECISION_REQUEST', 'Decision request contains malformed scope, intervention, policy, cost, or utility inputs.');
    }
  }
  const recovery = payload?.recovery == null ? null : parseRecoveryOptions(payload.recovery);
  if (payload?.recovery != null && (recovery === null || phase3b !== null || phase4a !== null)) {
    throw new RequestError('INVALID_RECOVERY_REQUEST', 'Choose at least one recovery option with values inside the supported limits.');
  }
  // Decision intelligence reads the same evidence as recovery. It is its own request and never combined with the others.
  const intelligence = payload?.intelligence == null ? null : parseIntelligenceOptions(payload.intelligence);
  if (payload?.intelligence != null && (intelligence === null || phase3b !== null || phase4a !== null || recovery !== null)) {
    throw new RequestError('INVALID_INTELLIGENCE_REQUEST', 'Choose limits and options inside the supported bounds. Decision intelligence cannot be combined with another analysis request.');
  }
  return { projectKeys, seed: seed >>> 0, deadline, assumptions: parsedAssumptions, phase3b: mode ? payload.phase3b : null, phase4a, recovery, intelligence };
}

/**
 * Run the engine on evidence that was already collected. Live Jira analysis and
 * the bundled scenario both end here, so they use identical mathematics. This
 * function never reads Jira and never decides who may see the evidence.
 */
async function evaluateEvidence({ retrieved, durationMap, remainingEvidence, assumptions, dependencies, provenance, estimateSource, tenantSnapshotId, capturedAt, projectKeys, deadline, seed, retrievalState, pageCount, warning, phase3b, phase4a, recovery, intelligence = null, plan = null, executionStarted, benchmark = null }) {
  // `benchmark` is passed only by the administrator benchmark, which has its own sizes and a shorter time budget.
  const timer = intelligence ? benchmark ?? hostTimer(executionStarted, INTELLIGENCE_BUDGET_MS) : null; timer?.lap('read');
  const snapshots = retrieved.map((item) => ({
    issueKey: item.key,
    projectKey: item.projectKey,
    summary: item.summary,
    status: item.status,
    statusCategory: ['new', 'indeterminate', 'done'].includes(item.statusCategory) ? item.statusCategory : 'unknown',
    priority: item.priority,
    dueDate: item.dueDate,
    updatedAt: item.updated,
    provenance,
  }));
  const input = { schemaVersion: '1.0.0', tenantSnapshotId, capturedAt, projectKeys, issues: snapshots, dependencies, durationsByIssue: durationMap, deadline };
  const evidenceIssues = retrieved.map((item) => {
    const duration = durationMap[item.key] ?? null;
    return { id: item.id, key: item.key, projectKey: item.projectKey, summary: item.summary, estimateSeconds: item.estimateSeconds, durationSource: assumptions.has(item.key) ? 'human-estimate' : item.estimateSeconds == null ? 'missing' : estimateSource, durationDays: duration ? { optimisticDays: duration.optimisticDays, mostLikelyDays: duration.mostLikelyDays, pessimisticDays: duration.pessimisticDays } : null, durationAssumptionId: duration?.assumptionId ?? null };
  });
  const engineStarted = performance.now();
  const result = await analyzeGraph(input, { seed, retrieval: { state: retrievalState, issueCount: retrieved.length, pageCount, warning }, evidence: evidenceIssues });
  result.engineLatencyMs = Math.max(0, performance.now() - engineStarted);
  timer?.lap('forecast');
  result.graph.unrelatedLinkCount = retrieved.reduce((count, item) => count + item.links.filter((link) => !jiraBlockingEdge(item.key, link.issueKey, link.type, link.direction)).length, 0);
  // A receipt check needs only the verdict, so it skips the second forecast.
  if (!(phase3b?.mode === 'receipt' && Object.hasOwn(phase3b, 'receipt'))) {
    result.remaining = await forecastRemaining(input, remainingEvidence, { seed, retrieval: result.retrieval });
  }
  timer?.lap('remaining');
  if (intelligence && result.state === 'complete' && !benchmark && retrieved.length > HOSTED_INTELLIGENCE_ISSUES) {
    // Refused before any plan is built. The forecast above is complete and stays.
    result.intelligence = refuseIntelligence(sizeRefusal(retrieved.length));
    phase3b = { mode: 'receipt' };
    audit('intelligence_refused', { reason: 'size', issueCount: retrieved.length, limit: HOSTED_INTELLIGENCE_ISSUES });
  } else if (intelligence && result.state === 'complete') {
    if (intelligence.recovery.optionalIssueKeys.some((key) => !Object.hasOwn(durationMap, key))) {
      throw new RequestError('INVALID_INTELLIGENCE_REQUEST', 'Optional issues must belong to the current selection.');
    }
    // Candidates come from the same proposal logic as recovery. The search over them is exhaustive and bounded.
    const planned = await planRecovery(input, result, intelligence.recovery, { seed, issueIds: Object.fromEntries(retrieved.map((item) => [item.key, item.id])),
      budgetMs: Math.max(0, Math.min(2500, 10_000 - (performance.now() - executionStarted))) });
    const proposals = (planned.request.interventions ?? []).filter((part) => part.kind !== 'combined');
    const doneKeys = retrieved.filter((item) => item.statusCategory === 'done').map((item) => item.key);
    timer.lap('proposals');
    const intelligenceInput = intelligenceInputFrom(result, { capturedAt, deadline, seed, doneKeys, durationsByIssue: durationMap }, intelligence, proposals, provenance.state === 'live');
    try {
      result.intelligence = await runIntelligence(intelligenceInput, { guard: timer.guard, onStage: timer.onStage });
      result.intelligenceInput = intelligenceInput;
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) throw error;
      // All or nothing: a search that was cut short is not shown.
      result.intelligence = refuseIntelligence(TIME_REFUSAL); timer.stoppedAt = error.stage;
      audit('intelligence_refused', { reason: 'time', issueCount: retrieved.length, stage: error.stage });
    }
    // A receipt from the same snapshot lets a passport tie the run to the evidence it used.
    phase3b = { mode: 'receipt' };
  }
  timer?.lap('other');
  if (recovery && result.state === 'complete') {
    if (recovery.optionalIssueKeys.some((key) => !Object.hasOwn(durationMap, key))) {
      throw new RequestError('INVALID_RECOVERY_REQUEST', 'Optional issues must belong to the current selection.');
    }
    // One snapshot feeds the forecast, sensitivity, proposals and receipt, so
    // every figure in the recovery view describes the same evidence.
    const planned = await planRecovery(input, result, recovery, { seed, issueIds: Object.fromEntries(retrieved.map((item) => [item.key, item.id])),
      budgetMs: Math.max(0, Math.min(2500, 10_000 - (performance.now() - executionStarted))) });
    result.recovery = planned.plan;
    phase3b = { mode: 'receipt' };
    phase4a = { mode: 'optimize', request: planned.request };
  }
  // Set only by plan governance on the server, never read from a client request.
  if (plan && result.state === 'complete') {
    if (plan.options.optionalIssueKeys.some((key) => !Object.hasOwn(durationMap, key))) throw new GovernanceError('PLAN_REFUSED', 'An optional issue in this plan is no longer in the selection.');
    phase4a = { mode: 'optimize', request: recoveryRequest(retrieved.map((item) => item.key), plan.options, [plan.change], { seed, deadline, retrievalState }) };
  }
  if (phase3b) {
    const started3b = performance.now();
    const remainingBudgetMs = Math.max(0, Math.min(6000, 15_000 - (performance.now() - executionStarted) - 1000));
    const context = { seed, retrieval: result.retrieval, baseline: result, issueIds: Object.fromEntries(retrieved.map((item) => [item.key, item.id])), budgetMs: remainingBudgetMs };
    let outcome;
    if (phase3b.mode === 'sensitivity') outcome = await analyzeSensitivity(input, context);
    else if (phase3b.mode === 'chaos') outcome = await analyzeChaos(input, { ...context, assumptions: phase3b.assumptions && typeof phase3b.assumptions === 'object' ? phase3b.assumptions : {} });
    else if (phase3b.mode === 'feasibility') outcome = result.retrieval.state !== 'complete'
      ? { state: 'unavailable', result: null, evaluated: [], skipped: [], completion: 'unsupported-input', elapsedMs: performance.now() - started3b }
      : { state: 'complete', result: certifyFeasibility(input, phase3b.guaranteedMinimumDays && typeof phase3b.guaranteedMinimumDays === 'object' ? phase3b.guaranteedMinimumDays : null, Number.isFinite(phase3b.availableDeadlineDays) ? phase3b.availableDeadlineDays : null), evaluated: [], skipped: [], completion: 'complete', elapsedMs: performance.now() - started3b };
    else if (Object.hasOwn(phase3b, 'receipt')) {
      const verification = await verifyMathReceipt(phase3b.receipt, result.retrieval, retrieved.map((item) => item.key), projectKeys);
      outcome = { state: verification.status === 'verified' ? 'complete' : verification.status, result: null, verification, evaluated: [], skipped: [], completion: verification.status, elapsedMs: performance.now() - started3b };
    } else {
      const receipt = result.state === 'complete' ? await createMathReceipt(input, result, seed) : null;
      const oversized = receipt && Buffer.byteLength(JSON.stringify(receipt), 'utf8') > MAX_MATH_RECEIPT_BYTES;
      outcome = { state: receipt && !oversized ? 'complete' : 'unavailable', result: oversized ? null : receipt,
        evaluated: [], skipped: [], completion: oversized ? 'receipt-size-limit' : receipt ? 'complete' : 'unsupported-input',
        elapsedMs: performance.now() - started3b };
    }
    result.phase3b = { mode: phase3b.mode, ...outcome };
  }
  timer?.lap('receipt');
  if (phase4a) {
    const started4a = performance.now();
    const authorizedKeys = new Set(retrieved.map((item) => item.key));
    const request = { ...phase4a.request, retrievalState: result.retrieval.state };
    if (!request || typeof request !== 'object' || !request.scopeClassifications || typeof request.scopeClassifications !== 'object'
      || Object.keys(request.scopeClassifications).some((key) => !authorizedKeys.has(key))
      || !Array.isArray(request.interventions) || request.interventions.length > 12) {
      throw new RequestError('INVALID_DECISION_REQUEST', 'Decision inputs must reference only this authorized Jira retrieval and at most 12 explicit proposals.');
    }
    if (request.interventions.some((item) => item.kind === 'combined' && (!Array.isArray(item.interventions) || item.interventions.some((part) => !isRecord(part))))) {
      throw new RequestError('INVALID_DECISION_REQUEST', 'A combined change must list its separate changes.');
    }
    for (const intervention of request.interventions.flatMap(interventionParts)) {
      const referenced = intervention?.kind === 'defer-scope' ? intervention.issueKeys
        : intervention?.kind === 'unblock-dependency' ? [intervention.predecessor, intervention.successor]
          : intervention && 'issueKey' in intervention ? [intervention.issueKey] : [];
      if (!Array.isArray(referenced) || referenced.some((key) => typeof key !== 'string' || !authorizedKeys.has(key))) {
        throw new RequestError('INVALID_DECISION_REQUEST', 'Every proposed intervention must refer only to issues in this authorized Jira retrieval.');
      }
    }
    const remainingBudgetMs = Math.max(0, Math.min(6000, 15_000 - (performance.now() - executionStarted) - 1000));
    // Retain only the run-ordered completion vectors, privately in this invocation.
    const simulations = new Map();
    const context = { retrievalState: result.retrieval.state, issueIds: Object.fromEntries(retrieved.map((item) => [item.key, item.id])), budgetMs: Math.max(0, remainingBudgetMs - 1000),
      onPlanSimulation: request.utility ? (id, simulation) => simulations.set(id, simulation) : undefined };
    const optimized = await optimizeDecisionPlans(input, request, context);
    let information = { state: 'unavailable', reason: optimized.state === 'partial' ? 'Information value was withheld because bounded candidate evaluation was partial.' : !request.utility ? 'No explicit utility function was supplied.' : 'Information value requires a complete evaluated action set.' };
    if (optimized.state === 'complete' && request.utility && optimized.evaluatedPlans.length >= 1) {
      if (performance.now() - executionStarted + 1000 >= 14_000) information = { state: 'unavailable', reason: 'Information-value simulation was not started because the response reserve would be exceeded.' };
      else if (optimized.evaluatedPlans.some((item) => !simulations.has(item.id))) {
        information = { state: 'unavailable', reason: 'Completion draws are missing for an evaluated alternative.' };
      } else {
        // Summary dominance does not imply utility dominance in every run.
        const actions = optimized.evaluatedPlans.map((item) => ({
          ...simulations.get(item.id), id: item.id, scopeRetained: item.scopeRetained, cost: item.costImpact, policyOutcome: item.policy.outcome,
        }));
        const issueKeys = retrieved.map((item) => item.key);
        const issuePriority = Object.fromEntries((result.cpm?.state === 'computed' ? result.cpm.nodeTimings : []).map((item) => [item.issueKey, item.critical ? 0 : 1 + item.slackDays]));
        const issueDurations = sampleInformationIssueDurations(input, request.seed, issueKeys, { issuePriority });
        information = valueOfInformation(issueDurations, issueKeys, actions, request.utility, { issuePriority });
      }
    }
    const evidence = optimized.evidence ? await bindInformationEvidence(optimized.evidence, information) : optimized.evidence;
    if (recovery?.combineChanges && result.recovery) {
      result.recovery.combined = await searchCombinations(input, request, optimized, { issueIds: context.issueIds,
        budgetMs: Math.max(0, Math.min(2500, 14_000 - (performance.now() - executionStarted))),
        mayRecommend: (part) => unconfirmedLinks(part, recovery.confirmedOverlaps).length === 0 });
    }
    // Decide what may be recommended. No simulated figure changes here.
    if (recovery && result.recovery) result.recovery.gate = await gateRecommendations(optimized, result.recovery.combined, recovery.confirmedOverlaps) ?? undefined;
    // Check every tested plan against the rules. This can withhold a plan. It cannot
    // choose another one, and it approves nothing. The evidence was read in this
    // request, so its age is zero. Synthetic evidence has no meaningful age.
    if (recovery && result.recovery && optimized.evaluatedPlans) {
      const policyStarted = performance.now();
      // Packed: every plan shares the same rules, so their names are sent once.
      result.recovery.policy = packReview(await reviewPlans({ plans: [...optimized.evaluatedPlans, ...result.recovery.combined?.plans ?? []], policy: request.policy, gate: result.recovery.gate, confirmed: recovery.confirmedOverlaps,
        scope: request.scopeClassifications, retrievalState: result.retrieval.state, live: provenance.state === 'live', ageHours: provenance.state === 'live' ? 0 : null }));
      // Logged only. A response holds nothing that differs between two equal runs, except known timings.
      audit('policy_check', { planCount: result.recovery.policy.ids.length, latencyMs: Math.max(0, performance.now() - policyStarted) });
    }
    result.phase4a = { state: optimized.state, result: { ...optimized, evidence, information }, elapsedMs: Math.max(0, performance.now() - started4a) };
  }
  const responseBytes = Buffer.byteLength(JSON.stringify(result), 'utf8');
  if (responseBytes > MAX_ANALYSIS_RESPONSE_BYTES) {
    throw new RequestError('ANALYSIS_RESPONSE_LIMIT', 'Jira evidence exceeds the supported analysis response size. Select fewer projects.');
  }
  if (timer && result.intelligence) {
    timer.lap('serialize'); timer.responseBytes = responseBytes;
    // Logged only. Counts and times, no issue content. The answer itself holds nothing that differs between two equal runs.
    audit('intelligence_run', { state: result.intelligence.state, decision: result.intelligence.decision.kind, plans: result.intelligence.certificate.plansEvaluated, issueCount: retrieved.length,
      latencyMs: Math.round(performance.now() - executionStarted), stages: timer.stages, ...timer.usage(), responseBytes });
  }
  return result;
}

/**
 * Read Jira as the calling user and analyze it. Both the dashboard analysis and
 * plan governance use this one path, so a plan is always judged on evidence the
 * server read itself, never on figures sent by the browser.
 */
async function analyzeLive(req, payload, plan = null) {
    const started = Date.now();
    const executionStarted = performance.now();
    const { projectKeys, seed, deadline, assumptions, phase3b, phase4a, recovery, intelligence } = parseAnalysisRequest(payload);
    const projects = [];
    // One breaker for this request only: after five rate-limited or unavailable answers in a row, stop asking.
    const breaker = new CircuitBreaker(5, 30_000);
    const retrievalDeadline = executionStarted + ANALYSIS_RETRIEVAL_BUDGET_MS;
    const projectChecks = await Promise.all(projectKeys.map(async (key) => {
      const response = await readJiraWithRetry(() => api.asUser().requestJira(route`/rest/api/3/project/${key}`), 'project authorization', retrievalDeadline, breaker);
      if (response.status === 404 || response.status === 403) return false;
      const project = await readJson(response, 'project authorization');
      projects.push({ id: String(project?.id ?? ''), key });
      return true;
    }));
    if (projectChecks.some((allowed) => !allowed)) {
      throw new RequestError('PROJECT_ACCESS_DENIED', 'A selected project is no longer available to your Jira account.', 403);
    }

    if (performance.now() - executionStarted >= ANALYSIS_RETRIEVAL_BUDGET_MS) {
      throw new RequestError('RETRIEVAL_BUDGET_EXHAUSTED', 'Jira authorization used the analysis retrieval budget. Retry with fewer projects.', 503);
    }
    const capturedAt = new Date().toISOString();
    const tenantSnapshotId = await sha256(`forge-tenant-snapshot:${req.context.cloudId}:${capturedAt}`);
    const issuesById = new Map();
    const dependencies = [];
    let rawLinkCount = 0;
    const seenTokens = new Set();
    let token = null;
    let pageCount = 0;
    let retrievalState = 'complete';
    let warning = null;
    const jql = `project in (${projectKeys.map((key) => `"${key}"`).join(', ')}) ORDER BY key ASC`;
    while (pageCount < MAX_RETRIEVAL_PAGES) {
      const params = new URLSearchParams({ jql, maxResults: String(MAX_PAGE_SIZE), fields: ISSUE_FIELDS });
      if (token) params.set('nextPageToken', token);
      const response = await readJiraWithRetry(() => api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`), 'quantitative issue retrieval', retrievalDeadline, breaker);
      const body = await readJson(response, 'quantitative issue retrieval');
      if (!Array.isArray(body.issues) || body.issues.length > MAX_PAGE_SIZE || typeof body.isLast !== 'boolean') {
        throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected enhanced-search response.', 502);
      }
      pageCount += 1;
      for (const raw of body.issues) {
        if (!validScopedJiraIssue(raw, projectKeys)) {
          throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned a malformed issue record.', 502);
        }
        const id = String(raw.id);
        if (issuesById.has(id)) continue;
        rawLinkCount += Array.isArray(raw.fields?.issuelinks) ? raw.fields.issuelinks.length : 0;
        if (rawLinkCount > MAX_ANALYSIS_LINKS) {
          throw new RequestError('ANALYSIS_GRAPH_LIMIT', 'Jira returned too many issue links for bounded analysis. Select fewer projects.');
        }
        const links = raw.fields?.issuelinks;
        if (!Array.isArray(links) || links.some(link =>
          !link || typeof link.type?.name !== 'string' || !link.type.name
          || !!link.outwardIssue === !!link.inwardIssue
          || !PROJECT_ISSUE_KEY.test((link.outwardIssue ?? link.inwardIssue)?.key ?? ''))) {
          throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned unreadable dependency evidence for a selected issue.', 502);
        }
        if (typeof raw.fields?.summary === 'string' && Buffer.byteLength(raw.fields.summary) > MAX_ANALYSIS_RESPONSE_BYTES) {
          throw new RequestError('ANALYSIS_RESPONSE_LIMIT', 'Jira evidence exceeds the supported analysis response size.');
        }
        const mapped = mapIssue(raw);
        issuesById.set(id, mapped);
        for (const link of mapped.links) {
          const edge = jiraBlockingEdge(mapped.key, link.issueKey, link.type, link.direction);
          if (edge) dependencies.push(edge);
          else dependencies.push({ predecessor: mapped.key, successor: link.issueKey, relation: 'relates-to', source: 'jira-issue-link', assumptionId: null });
        }
      }
      if (performance.now() - executionStarted >= ANALYSIS_RETRIEVAL_BUDGET_MS) {
        if (issuesById.size === 0) throw new RequestError('RETRIEVAL_BUDGET_EXHAUSTED', 'Jira did not return usable issues within the analysis retrieval budget.', 503);
        retrievalState = 'partial';
        warning = 'RETRIEVAL_BUDGET_EXHAUSTED';
        break;
      }
      if (body.isLast) break;
      if (typeof body.nextPageToken !== 'string' || !body.nextPageToken || body.nextPageToken.length > MAX_PAGE_TOKEN_LENGTH || seenTokens.has(body.nextPageToken)) {
        retrievalState = 'partial';
        warning = !body.nextPageToken ? 'MISSING_NEXT_PAGE_TOKEN' : seenTokens.has(body.nextPageToken) ? 'REPEATED_TOKEN' : 'INVALID_NEXT_PAGE_TOKEN';
        break;
      }
      seenTokens.add(body.nextPageToken);
      token = body.nextPageToken;
      if (pageCount >= MAX_RETRIEVAL_PAGES) { retrievalState = 'partial'; warning = 'PAGE_LIMIT_REACHED'; }
    }
    const retrieved = [...issuesById.values()].sort((a, b) => a.key.localeCompare(b.key));
    const retrievedKeys = new Set(retrieved.map((item) => item.key));
    if ([...assumptions.keys()].some((key) => !retrievedKeys.has(key))) {
      throw new RequestError('INVALID_ANALYSIS', 'A duration assumption does not match an issue in this authorized retrieval.');
    }
    const durationMap = {};
    for (const item of retrieved) {
      const duration = assumptions.get(item.key) ?? (item.estimateSeconds == null ? null : createJiraDuration(item.estimateSeconds));
      if (duration) durationMap[item.key] = duration;
    }
    const provenance = { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: capturedAt, snapshotId: tenantSnapshotId };
    const remainingEvidence = Object.fromEntries(retrieved.filter((item) => item.remainingSeconds !== null)
      .map((item) => [item.key, { source: 'jira-remaining-estimate', seconds: item.remainingSeconds }]));
    const result = await evaluateEvidence({ retrieved, durationMap, remainingEvidence, assumptions, dependencies, provenance, estimateSource: 'jira-original-estimate', tenantSnapshotId, capturedAt, projectKeys, deadline, seed, retrievalState, pageCount, warning, phase3b, phase4a, recovery, intelligence, plan, executionStarted });
    audit('decision_analysis', { state: result.state, issueCount: retrieved.length, edgeCount: result.graph.edgeCount, pageCount, retrievalState, warning, latencyMs: Date.now() - started, runCount: result.monteCarlo?.runCount ?? 0, phase3bMode: result.phase3b?.mode ?? null, phase3bState: result.phase3b?.state ?? null, phase3bLatencyMs: result.phase3b?.elapsedMs ?? null, phase4aState: result.phase4a?.state ?? null, phase4aLatencyMs: result.phase4a?.elapsedMs ?? null });
    return { result, projects };
}

export async function readDecisionAnalysis(req) {
  try {
    requireTenantContext(req);
    return { ok: true, data: (await analyzeLive(req, req.payload)).result };
  } catch (error) {
    return handleError(error, 'decision_analysis_failed');
  }
}

resolver.define('runDecisionAnalysis', readDecisionAnalysis);

// ---------------------------------------------------------------------------
// Modeled plan governance. These resolvers read Jira and write only to Forge
// Storage. They are separate from the sandbox label workflow above.
// ---------------------------------------------------------------------------
/** Confirm that the caller can browse every selected project right now. */
export async function requireProjects(projectKeys) {
  const allowed = await Promise.all(projectKeys.map(async (key) => {
    const response = await api.asUser().requestJira(route`/rest/api/3/project/${key}`);
    if (response.status === 404 || response.status === 403) return false;
    await readJson(response, 'project authorization');
    return true;
  }));
  if (!allowed.every(Boolean)) throw new RequestError('PROJECT_ACCESS_DENIED', 'A selected project is no longer available to your Jira account.', 403);
}

/** Read issues with their change history as the calling user. Nothing is stored. */
async function readHistory(projectKeys, started) {
  const [statusBody, ...versionBodies] = await Promise.all([
    api.asUser().requestJira(route`/rest/api/3/status`).then((response) => readJson(response, 'status list')),
    ...projectKeys.map((key) => api.asUser().requestJira(route`/rest/api/3/project/${key}/versions`).then((response) => readJson(response, 'version list'))),
  ]);
  const categories = mapStatuses(statusBody);
  if (!categories) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unreadable status list.', 502);
  const issues = new Map(); const tokens = new Set(); let token = null; let pages = 0; let complete = false; let warning = null;
  // Newest changes first: if a limit stops the read, recent history is kept.
  const jql = `project in (${projectKeys.map((key) => `"${key}"`).join(', ')}) ORDER BY updated DESC`;
  while (pages < MAX_HISTORY_PAGES) {
    const params = new URLSearchParams({ jql, maxResults: String(HISTORY_PAGE_SIZE), fields: HISTORY_FIELDS, expand: 'changelog' });
    if (token) params.set('nextPageToken', token);
    const body = await readJson(await api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`), 'history retrieval');
    if (!Array.isArray(body.issues) || typeof body.isLast !== 'boolean') throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected history response.', 502);
    pages += 1;
    for (const raw of body.issues) {
      const issue = validScopedJiraIssue(raw, projectKeys) ? mapHistoryIssue(raw, categories) : null;
      if (!issue) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unreadable issue history.', 502);
      issues.set(issue.key, issue);
    }
    if (body.isLast) { complete = true; break; }
    if (typeof body.nextPageToken !== 'string' || !body.nextPageToken || body.nextPageToken.length > MAX_PAGE_TOKEN_LENGTH || tokens.has(body.nextPageToken)) { warning = 'Jira did not return a usable next page.'; break; }
    tokens.add(body.nextPageToken); token = body.nextPageToken;
    if (performance.now() - started >= HISTORY_RETRIEVAL_BUDGET_MS) { warning = 'The time limit for reading Jira was reached.'; break; }
  }
  if (!complete && !warning) warning = `Only the ${issues.size} most recently changed issues were read.`;
  return { issues: [...issues.values()], releases: versionBodies.flatMap(mapReleases), retrieval: { state: complete ? 'complete' : 'partial', issueCount: issues.size, pageCount: pages, warning } };
}

/** Forecast from history and check past forecasts. Shared by Jira and the scenario. */
async function evaluateHistory({ issues, releases, retrieval, evidenceSource }, { capturedAt, deadline, seed }, started) {
  const calculation = performance.now();
  const forecast = await forecastFromHistory(issues, { asOf: capturedAt, deadline, seed, retrievalComplete: retrieval.state === 'complete' });
  // Leave room to answer inside the 25 second resolver limit.
  const accuracy = await backtest(issues, releases, { asOf: capturedAt, seed, budgetMs: Math.max(0, Math.min(6000, 20_000 - (performance.now() - started))) });
  const calibration = buildCalibrationBundle({ accuracy, evidenceSource, retrievalComplete: retrieval.state === 'complete' });
  const scopeChange = summarizeScopeChanges(issues, capturedAt);
  return { evidenceSource, capturedAt, deadline, retrieval, forecast, accuracy, calibration, scopeChange, elapsedMs: performance.now() - calculation };
}

/**
 * Shared read-only historical forecasting & calibration summary for Rovo/MCP `get-release-status`.
 * Reuses `readHistory` and `evaluateHistory` with zero Jira writes and bounded time budget.
 */
export async function readHistoricalStatus(req) {
  const started = performance.now();
  try {
    requireTenantContext(req);
    const { projectKeys, seed, deadline } = parseHistoryRequest(req.payload);
    await requireProjects(projectKeys);
    const capturedAt = new Date().toISOString();
    const history = await readHistory(projectKeys, started);
    const data = await evaluateHistory({ ...history, evidenceSource: 'jira-history' }, { capturedAt, deadline, seed }, started);
    audit('history_status', {
      issueCount: history.issues.length,
      retrievalState: history.retrieval.state,
      releases: data.accuracy.releases.found,
      accuracyState: data.accuracy.state,
      calibrationState: data.calibration.state,
      miscalibratedCount: data.calibration.miscalibratedMethods.length,
      latencyMs: Math.round(performance.now() - started),
    });
    return { ok: true, summary: summarizeHistoryForStatus(data) };
  } catch (error) {
    const code = error instanceof RequestError ? error.code : 'HISTORY_UNAVAILABLE';
    audit('history_status_refused', { code, latencyMs: Math.round(performance.now() - started) });
    return { ok: false, code };
  }
}

const parseHistoryRequest = (payload) => {
  // The shared parser checks projects, seed and deadline the same way everywhere.
  const { projectKeys, seed, deadline } = parseAnalysisRequest({ projectKeys: payload?.projectKeys, seed: payload?.seed, deadline: payload?.deadline });
  return { projectKeys, seed, deadline };
};

resolver.define('runHistoryAnalysis', async (req) => {
  const started = performance.now();
  try {
    requireTenantContext(req);
    const { projectKeys, seed, deadline } = parseHistoryRequest(req.payload);
    await requireProjects(projectKeys);
    const capturedAt = new Date().toISOString();
    const history = await readHistory(projectKeys, started);
    const data = await evaluateHistory({ ...history, evidenceSource: 'jira-history' }, { capturedAt, deadline, seed }, started);
    audit('history_analysis', {
      issueCount: history.issues.length,
      retrievalState: history.retrieval.state,
      releases: data.accuracy.releases.found,
      accuracyState: data.accuracy.state,
      calibrationState: data.calibration.state,
      miscalibratedCount: data.calibration.miscalibratedMethods.length,
      latencyMs: Math.round(performance.now() - started),
    });
    return { ok: true, data };
  } catch (error) { return handleError(error, 'history_analysis_failed'); }
});

resolver.define('runScenarioHistory', async (req) => {
  const started = performance.now();
  try {
    requireTenantContext(req);
    const { seed, deadline } = parseHistoryRequest({ ...req.payload, projectKeys: [scenario.projectKey] });
    const retrieval = { state: 'complete', issueCount: scenarioHistory.issues.length, pageCount: 0, warning: null };
    return { ok: true, data: await evaluateHistory({ ...scenarioHistory, retrieval, evidenceSource: 'synthetic-scenario' }, { capturedAt: scenario.capturedAt, deadline, seed }, started) };
  } catch (error) { return handleError(error, 'scenario_history_failed'); }
});

/** One issue for the cross-project view, with its blocking links in both directions. */
function mapCrossIssue(raw) {
  const fields = raw?.fields ?? {}; const category = fields.status?.statusCategory?.key; const seconds = fields.timeoriginalestimate;
  const edges = [];
  for (const link of Array.isArray(fields.issuelinks) ? fields.issuelinks : []) {
    const other = (link?.outwardIssue ?? link?.inwardIssue)?.key;
    if (typeof link?.type?.name !== 'string' || !PROJECT_ISSUE_KEY.test(other ?? '')) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unreadable issue link.', 502);
    const edge = jiraBlockingEdge(raw.key, other, link.type.name, link.outwardIssue ? 'outward' : 'inward');
    if (edge) edges.push([edge.predecessor, edge.successor]);
  }
  return { edges, issue: { key: raw.key, summary: String(fields.summary ?? '').slice(0, 200), category: ['new', 'indeterminate', 'done'].includes(category) ? category : 'unknown',
    estimateDays: typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds / 28_800 : null, dueDate: /^\d{4}-\d{2}-\d{2}$/.test(fields.duedate ?? '') ? fields.duedate : null } };
}

/** Read the selection, then the issues that block it. Every request runs as the user. */
async function readCrossProject(projectKeys, started) {
  const issues = new Map(); const edges = []; const warnings = []; let complete = true;
  const late = () => performance.now() - started >= CROSS_BUDGET_MS;
  const keep = (raw) => { const mapped = mapCrossIssue(raw); issues.set(mapped.issue.key, mapped.issue); edges.push(...mapped.edges); };
  const jql = `project in (${projectKeys.map((key) => `"${key}"`).join(', ')}) ORDER BY key ASC`; const seen = new Set(); let token = null;
  for (let page = 0; ; page += 1) {
    if (page >= CROSS_PAGES || late()) { complete = false; warnings.push(`Only the first ${issues.size} issues of the selection were read.`); break; }
    const params = new URLSearchParams({ jql, maxResults: String(CROSS_BATCH), fields: CROSS_FIELDS }); if (token) params.set('nextPageToken', token);
    const body = await readJson(await api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`), 'cross-project retrieval');
    if (!Array.isArray(body.issues) || typeof body.isLast !== 'boolean' || body.issues.some((raw) => !validScopedJiraIssue(raw, projectKeys))) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected search response.', 502);
    body.issues.forEach(keep);
    if (body.isLast) break;
    if (typeof body.nextPageToken !== 'string' || !body.nextPageToken || seen.has(body.nextPageToken)) { complete = false; warnings.push('Jira did not return a usable next page.'); break; }
    seen.add(body.nextPageToken); token = body.nextPageToken;
  }
  // Follow blockers outward. An issue that Jira leaves out of the reply stays out of
  // the map, and the engine then reports it as not visible.
  const selected = new Set(projectKeys); const outside = (key) => !selected.has(PROJECT_ISSUE_KEY.exec(key)[1]);
  const asked = new Set(); const refused = new Set();
  for (let hop = 0; hop < CROSS_HOPS; hop += 1) {
    const wanted = [...new Set(edges.flatMap(([before, after]) => hop === 0 ? [before, after] : [before]))].filter((key) => outside(key) && !asked.has(key)).sort();
    if (!wanted.length) break;
    const room = late() ? 0 : Math.max(0, CROSS_EXTERNAL_LIMIT - asked.size); const now = wanted.slice(0, room);
    if (now.length < wanted.length) { complete = false; warnings.push(`${wanted.length - now.length} linked issues in other projects were not read, because a limit was reached.`); }
    for (let index = 0; index < now.length; index += CROSS_BATCH) {
      const batch = now.slice(index, index + CROSS_BATCH); batch.forEach((key) => asked.add(key));
      const params = new URLSearchParams({ jql: `key in (${batch.map((key) => `"${key}"`).join(', ')})`, maxResults: String(CROSS_BATCH), fields: CROSS_FIELDS });
      const response = await api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`);
      // Jira can refuse a list that names an issue the user cannot see.
      if (response.status === 400) { complete = false; warnings.push(`Jira refused to look up ${batch.length} linked issues, so their state is unknown.`); batch.forEach((key) => refused.add(key)); continue; }
      const body = await readJson(response, 'linked issue retrieval'); const allowed = new Set(batch);
      if (!Array.isArray(body.issues)) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected search response.', 502);
      // A moved issue comes back under its new key. It is kept only under a key we asked for.
      body.issues.filter((raw) => allowed.has(raw?.key)).forEach(keep);
    }
    if (now.length < wanted.length) break;
  }
  // "Not read" is kept apart from "not visible": only Jira's reply can show the second.
  const unread = new Set([...refused, ...edges.map(([before]) => before).filter((key) => outside(key) && !asked.has(key))]);
  if (unread.size && complete) { complete = false; warnings.push(`Blockers were followed ${CROSS_HOPS} steps. ${unread.size} more lie beyond that.`); }
  return { input: { projectKeys, issues: [...issues.values()], edges, complete, unread: [...unread] }, warnings };
}

resolver.define('analyzeCrossProject', async (req) => {
  const started = performance.now();
  try {
    requireTenantContext(req);
    const projectKeys = parseProjectKeys(req.payload?.projectKeys);
    await requireProjects(projectKeys);
    const capturedAt = new Date().toISOString();
    const { input, warnings } = await readCrossProject(projectKeys, started);
    const result = analyzeCrossProject(input);
    audit('cross_project_analysis', { issueCount: result.counts.issues, links: result.counts.links, notVisible: result.counts.notVisible, state: result.state, latencyMs: Math.round(performance.now() - started) });
    return { ok: true, data: { evidenceSource: 'jira', capturedAt, warnings, result } };
  } catch (error) { return handleError(error, 'cross_project_failed'); }
});

resolver.define('analyzeScenarioCrossProject', async (req) => {
  try {
    requireTenantContext(req);
    return { ok: true, data: { evidenceSource: 'synthetic-scenario', capturedAt: scenario.capturedAt, warnings: [], result: analyzeCrossProject(scenarioCrossProject) } };
  } catch (error) { return handleError(error, 'scenario_cross_project_failed'); }
});

/** Accept a receipt only when its projects are readable strings in the known form. */
function receiptProjects(receipt) {
  const size = Buffer.byteLength(JSON.stringify(receipt ?? null));
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || size > 512 * 1024) throw new RequestError('INVALID_RECEIPT', 'Receipt is missing or too large.');
  return parseProjectKeys(receipt.normalizedInput?.projectKeys);
}

/** Check the receipt against what this user can see, then look up what happened. */
async function describeOutcome(receipt, issues, projectKeys, retrieval) {
  const observedAt = new Date().toISOString();
  const verification = await verifyMathReceipt(receipt, { state: 'complete', issueCount: issues.length, pageCount: retrieval.pageCount, warning: null }, issues.map((issue) => issue.key), projectKeys);
  // With a partial read, an issue may only be missing from these pages.
  if (retrieval.state !== 'complete' && verification.status === 'failed') return { observedAt, retrieval, verification, outcome: null };
  return { observedAt, retrieval, verification, outcome: verification.status === 'verified' ? observeOutcome(receipt, issues, observedAt) : null };
}

resolver.define('observeDecisionOutcome', async (req) => {
  const started = performance.now();
  try {
    requireTenantContext(req);
    const projectKeys = receiptProjects(req.payload?.receipt);
    await requireProjects(projectKeys);
    const { issues, retrieval } = await readHistory(projectKeys, started);
    return { ok: true, data: await describeOutcome(req.payload.receipt, issues, projectKeys, retrieval) };
  } catch (error) { return handleError(error, 'outcome_check_failed'); }
});

resolver.define('observeScenarioOutcome', async (req) => {
  try {
    requireTenantContext(req);
    receiptProjects(req.payload?.receipt);
    return { ok: true, data: await describeOutcome(req.payload.receipt, scenarioHistory.issues, [scenario.projectKey], { state: 'complete', issueCount: scenarioHistory.issues.length, pageCount: 0, warning: null }) };
  } catch (error) { return handleError(error, 'scenario_outcome_failed'); }
});

const PLAN_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const planActor = (req) => ({ tenantId: req.context.cloudId, accountId: req.context.accountId });

/** Validate the repeatable inputs of a plan. Every outcome is recalculated. */
function parsePlanRequest(payload) {
  const options = parseRecoveryOptions(payload?.options);
  const change = parseRecoveryChange(payload?.change);
  if (!options || !change) throw new RequestError('INVALID_PLAN_REQUEST', 'Choose a tested change from Release Rescue before proposing it.');
  // The shared parser checks projects, seed, deadline and durations.
  const { projectKeys, seed, deadline, assumptions } = parseAnalysisRequest({ projectKeys: payload.projectKeys, seed: payload.seed, deadline: payload.deadline, durationAssumptions: payload.durationAssumptions });
  return { projectKeys: [...projectKeys].sort(), seed, deadline, options, change,
    durationAssumptions: [...assumptions].map(([issueKey, { optimisticDays, mostLikelyDays, pessimisticDays }]) => ({ issueKey, optimisticDays, mostLikelyDays, pessimisticDays })).sort((a, b) => a.issueKey < b.issueKey ? -1 : 1) };
}

/** Recalculate one plan from Jira, as the calling user. */
async function evaluatePlan(req, request) {
  const { result, projects } = await analyzeLive(req, { projectKeys: request.projectKeys, seed: request.seed, deadline: request.deadline, durationAssumptions: request.durationAssumptions, phase3b: { mode: 'receipt' } }, { options: request.options, change: request.change });
  if (projects.some(({ id }) => !/^\d+$/.test(id))) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned a project without an ID.', 502);
  return readPlanFacts(result, projects);
}

/** Add what the viewer may do. The server checks every action again. */
async function describePlan(actor, record) {
  const approvedBy = record.approvals.map((item) => item.accountId);
  const reviewer = await planApprovals.canReview(actor, record);
  const problem = planApprovalProblem({ status: record.status, proposedBy: record.envelope.proposedBy, approvedBy, expiresAt: record.envelope.expiresAt }, actor.accountId, Date.now());
  return { ...record, approvals: record.approvals.map(({ authorization: _serverAuthorization, ...approval }) => approval), required: requiredPlanApprovals(record.envelope.policyOutcome), viewer: {
    isProposer: actor.accountId === record.envelope.proposedBy, canReject: reviewer && record.status === 'PENDING_APPROVAL', canApprove: reviewer && problem === null,
    blockedReason: problem?.message ?? (reviewer ? null : 'Only an administrator of every project in this plan can review it.'),
  } };
}

function parsePlanAction(payload, needsReplayKey) {
  const { planId, confirmationDigest, replayKey } = payload ?? {};
  if (typeof planId !== 'string' || !PLAN_ID.test(planId) || typeof confirmationDigest !== 'string' || !/^[a-f0-9]{64}$/.test(confirmationDigest)
    || (needsReplayKey && (typeof replayKey !== 'string' || !/^[a-f0-9]{64}$/.test(replayKey)))) throw new RequestError('INVALID_PLAN_REQUEST', 'The plan request is malformed.');
  return { planId, confirmationDigest, replayKey };
}

resolver.define('proposeRecoveryPlan', async (req) => {
  try {
    requireTenantContext(req);
    const actor = planActor(req);
    const request = parsePlanRequest(req.payload);
    const { receipt, requestKey } = req.payload;
    if (!isRecord(receipt) || Buffer.byteLength(JSON.stringify(receipt), 'utf8') > MAX_MATH_RECEIPT_BYTES || typeof requestKey !== 'string' || !/^[a-f0-9]{64}$/.test(requestKey)) {
      throw new RequestError('INVALID_PLAN_REQUEST', 'A proposal needs the forecast receipt it was calculated with.');
    }
    const facts = await evaluatePlan(req, request);
    // Recalculate the submitted receipt before trusting that it is the one shown.
    const verification = await verifyMathReceipt(receipt, { state: 'complete', issueCount: facts.issueKeys.length, pageCount: 1, warning: null }, facts.issueKeys, request.projectKeys);
    if (verification.status !== 'verified') throw new GovernanceError('RECEIPT_NOT_VERIFIED', `The forecast receipt was not accepted (${verification.status}). ${verification.reason}`);
    const record = await planApprovals.propose(actor, request, receipt, facts, requestKey);
    audit('plan_proposed', { planDigest: record.digest });
    return { ok: true, data: await describePlan(actor, record) };
  } catch (error) { return handleError(error, 'plan_proposal_failed'); }
});

resolver.define('listRecoveryPlans', async (req) => {
  try {
    requireTenantContext(req);
    const actor = planActor(req);
    const records = await planApprovals.list(actor);
    return { ok: true, data: { plans: await Promise.all(records.map((record) => describePlan(actor, record))) } };
  } catch (error) { return handleError(error, 'plan_list_failed'); }
});

resolver.define('checkRecoveryPlan', async (req) => {
  try {
    requireTenantContext(req);
    const planId = req.payload?.planId;
    if (typeof planId !== 'string' || !PLAN_ID.test(planId)) throw new RequestError('INVALID_PLAN_REQUEST', 'The plan request is malformed.');
    const { current, reason, changes } = await planApprovals.check(planActor(req), planId, (request) => evaluatePlan(req, request));
    return { ok: true, data: { current, reason, changes: changes ?? [], checkedAt: new Date().toISOString() } };
  } catch (error) { return handleError(error, 'plan_check_failed'); }
});

resolver.define('approveRecoveryPlan', async (req) => {
  try {
    requireTenantContext(req);
    const actor = planActor(req);
    const { planId, confirmationDigest, replayKey } = parsePlanAction(req.payload, true);
    const authorization = await multiRoleGovernance.prepareAuthorization(actor, async () => {
      try { return await multiRoleSubject(actor, 'plan', planId); }
      catch (error) {
        if (error instanceof GovernanceError && error.code === 'NOT_FOUND') throw new GovernanceError('PLAN_NOT_FOUND', 'No plan with this ID is available to your account.');
        throw error;
      }
    }, confirmationDigest);
    const record = await planApprovals.approve(actor, planId, confirmationDigest, replayKey, (request) => evaluatePlan(req, request), authorization);
    audit('plan_approval_recorded', { status: record.status });
    return { ok: true, data: await describePlan(actor, record) };
  } catch (error) { return handleError(error, 'plan_approval_failed'); }
});

resolver.define('rejectRecoveryPlan', async (req) => {
  try {
    requireTenantContext(req);
    const actor = planActor(req);
    const { planId, confirmationDigest } = parsePlanAction(req.payload, false);
    return { ok: true, data: await describePlan(actor, await planApprovals.reject(actor, planId, confirmationDigest)) };
  } catch (error) { return handleError(error, 'plan_rejection_failed'); }
});

// The Scenario Lab reads bundled synthetic data. These two resolvers make no
// Jira request, take no project key from the client and store nothing.
resolver.define('loadScenario', async (req) => {
  try {
    requireTenantContext(req);
    return { ok: true, data: { ...scenario, issues: scenarioIssues } };
  } catch (error) { return handleError(error, 'scenario_load_failed'); }
});

resolver.define('runScenarioAnalysis', async (req) => {
  const executionStarted = performance.now();
  try {
    requireTenantContext(req);
    // Override any client-supplied project, then apply the normal validation.
    const { projectKeys, seed, deadline, assumptions, phase3b, phase4a, recovery, intelligence } = parseAnalysisRequest({ ...req.payload, projectKeys: [scenario.projectKey] });
    if ([...assumptions.keys()].some((key) => !Object.hasOwn(scenarioDurations, key))) {
      throw new RequestError('INVALID_ANALYSIS', 'A duration assumption does not match an issue in the scenario.');
    }
    const dependencies = scenarioIssues.flatMap((item) => item.links.map((link) => jiraBlockingEdge(item.key, link.issueKey, link.type, link.direction)).filter(Boolean));
    const result = await evaluateEvidence({
      retrieved: [...scenarioIssues].sort((a, b) => a.key.localeCompare(b.key)), durationMap: { ...scenarioDurations, ...Object.fromEntries(assumptions) }, assumptions, dependencies, remainingEvidence: scenarioRemaining,
      provenance: { state: 'synthetic', source: 'bundled-scenario', scenarioId: scenario.id }, estimateSource: 'synthetic-scenario',
      tenantSnapshotId: `synthetic-scenario:${scenario.id}`, capturedAt: scenario.capturedAt, projectKeys, deadline, seed,
      retrievalState: 'complete', pageCount: 0, warning: null, phase3b, phase4a, recovery, intelligence, executionStarted,
    });
    result.evidenceSource = 'synthetic-scenario';
    if (result.phase4a?.result?.evidence) result.phase4a.result.evidence.evidenceProvenance = 'Bundled synthetic scenario. Not Jira evidence.';
    audit('scenario_analysis', { state: result.state, issueCount: scenarioIssues.length });
    return { ok: true, data: result };
  } catch (error) { return handleError(error, 'scenario_analysis_failed'); }
});

// Administrator-only performance check on invented data. It makes one Jira request, to ask whether the caller is a Jira
// administrator. It reads no issue, stores nothing, and runs one fixed size per call inside its own time budget.
resolver.define('runIntelligenceBenchmark', async (req) => {
  const executionStarted = performance.now();
  try {
    requireTenantContext(req);
    const size = req.payload?.size;
    if (!BENCHMARK_SIZES.includes(size) || Object.keys(req.payload).length !== 1) throw new RequestError('INVALID_BENCHMARK', `Choose one of these sizes: ${BENCHMARK_SIZES.join(', ')}.`);
    if (!await governanceJira.hasGlobalAdminPermission({ tenantId: req.context.cloudId, accountId: req.context.accountId })) throw new RequestError('ADMIN_REQUIRED', 'Only a Jira administrator can run the performance check.', 403);
    const referenceMs = referenceWorkMs();
    const { retrieved, durationMap, dependencies, capturedAt, deadline, seed } = benchmarkEvidence(size);
    const started = performance.now(); const timer = hostTimer(started, BENCHMARK_BUDGET_MS);
    const result = await evaluateEvidence({
      retrieved, durationMap, dependencies, assumptions: new Map(), remainingEvidence: {}, provenance: { state: 'synthetic', source: 'bundled-scenario', scenarioId: 'performance-check' }, estimateSource: 'synthetic-scenario',
      tenantSnapshotId: 'synthetic-benchmark', capturedAt, projectKeys: [BENCHMARK_PROJECT_KEY], deadline, seed, retrievalState: 'complete', pageCount: 0, warning: null,
      phase3b: null, phase4a: null, recovery: null, intelligence: BENCHMARK_QUESTION, executionStarted: started, benchmark: timer,
    });
    const run = result.intelligence;
    const data = {
      size, state: run?.state === 'complete' ? 'complete' : 'stopped', stoppedAt: timer.stoppedAt ?? null, budgetMs: BENCHMARK_BUDGET_MS, synthetic: true,
      totalMs: Math.round(performance.now() - started), beforeMs: Math.round(started - executionStarted), referenceMs, stages: timer.stages, ...timer.usage(), responseBytes: timer.responseBytes,
      decision: run?.decision.kind ?? null, plans: run?.certificate.plansEvaluated ?? 0, eligible: run?.certificate.plansEligible ?? 0, stressScenarios: run?.robustness.summary?.scenarios ?? 0, changesSearched: run?.counterfactual.evaluations ?? 0,
      // Equal digests on two machines mean equal answers, so a faster host cannot be a less careful one.
      resultDigest: run?.resultDigest ?? null,
    };
    audit('intelligence_benchmark', data);
    return { ok: true, data };
  } catch (error) { return handleError(error, 'intelligence_benchmark_failed'); }
});

// Administrator-only engine scale check on invented estimates (src/scenario/engine-scale-benchmark.js). Like the
// performance check above, its only Jira request asks whether the caller is a Jira administrator. It reads no issue,
// stores nothing and runs one fixed size per call. It measures CPM and Monte Carlo in this runtime, nothing else.
resolver.define('runEngineScaleBenchmark', async (req) => {
  try {
    requireTenantContext(req);
    const size = req.payload?.size;
    if (!ENGINE_BENCHMARK_SIZES.includes(size) || Object.keys(req.payload).length !== 1) throw new RequestError('INVALID_BENCHMARK', `Choose one of these sizes: ${ENGINE_BENCHMARK_SIZES.join(', ')}.`);
    if (!await governanceJira.hasGlobalAdminPermission({ tenantId: req.context.cloudId, accountId: req.context.accountId })) throw new RequestError('ADMIN_REQUIRED', 'Only a Jira administrator can run the engine scale check.', 403);
    const data = await runEngineBenchmark(analyzeGraph, size);
    audit('engine_scale_benchmark', { size: data.size, state: data.state, edges: data.edges, ...data.timingsMs, rssMb: data.rssMb });
    return { ok: true, data };
  } catch (error) { return handleError(error, 'engine_scale_benchmark_failed'); }
});

resolver.define('readTeamworkGraphPilot', readTeamworkGraphPilot);

// ---------------------------------------------------------------------------------------------------------------------
// Enterprise analysis jobs (src/analysis-jobs.js). OFF unless this is the Development environment AND the variable
// TEAMGUARD_ANALYSIS_JOBS is "on" (jobsActivation). While off, every call below except getAnalysisJobActivation and the
// administrators' read-only storage report answers JOBS_DISABLED before reading Jira or storage.

const JOB_PAGE_SIZE = 100;
const JOB_FIELDS = 'issuelinks,timeoriginalestimate';

/** True only if the signed-in user can browse every project right now (asUser). Any other failure is a refusal. */
async function jobAuthorize(_caller, projectKeys) {
  try { await requireProjects(projectKeys); return true; } catch (error) {
    if (error instanceof RequestError && error.code === 'PROJECT_ACCESS_DENIED') return false;
    throw error;
  }
}

/**
 * Read one page of up to 100 issues as the signed-in user, with the same bounded retries as the live analysis.
 * An optional key range (already validated by the job: both keys match ISSUE_KEY in the one selected project) bounds
 * the query. Links leaving the range are still read from each issue and become gaps, never silently dropped.
 */
/** The JQL of a job's selection. Keys are validated by the job (PROJECT_KEY, ISSUE_KEY) before they reach here. */
const jobJql = (projectKeys, keyRange) => `project in (${projectKeys.map((key) => `"${key}"`).join(', ')})${keyRange ? ` AND issuekey >= "${keyRange.from}" AND issuekey <= "${keyRange.to}"` : ''}`;

/**
 * Size a job's selection as the user before any page is read (Jira's approximate count, same read:jira-work scope).
 * The count is approximate and only used to refuse early; the limit is still enforced page by page. null if unknown.
 */
/** @param {string[]} projectKeys @param {{ from: string, to: string } | null} [keyRange] @returns {Promise<number | null>} */
export async function countJobIssues(projectKeys, keyRange = null) {
  const started = performance.now();
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/approximate-count`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ jql: jobJql(projectKeys, keyRange) }) });
    if (!response.ok) { audit('job_selection_count', { ok: false, status: response.status, ms: Math.round(performance.now() - started) }); return null; }
    const body = await response.json();
    const count = Number.isSafeInteger(body?.count) && body.count >= 0 ? body.count : null;
    audit('job_selection_count', { ok: count !== null, count, ms: Math.round(performance.now() - started) });
    return count;
  } catch { audit('job_selection_count', { ok: false, ms: Math.round(performance.now() - started) }); return null; }
}

/** @param {string[]} projectKeys @param {string | null} nextToken @param {{ from: string, to: string } | null} [keyRange] @param {number} [maxResults] */
export async function readJobPage(projectKeys, nextToken, keyRange = null, maxResults = JOB_PAGE_SIZE) {
  const breaker = new CircuitBreaker(5, 30_000);
  const started = performance.now();
  const deadline = started + ANALYSIS_RETRIEVAL_BUDGET_MS;
  // Ask for no more than the job may still read (the job computes it), and never more than a page.
  // A job with nothing left to read never asks for a page (it asks for the end-of-selection check instead). A request
  // for zero or fewer issues is a caller error, refused here rather than rounded up into a read past the limit.
  if (Number.isSafeInteger(maxResults) && maxResults < 1) throw new RequestError('INVALID_PAGE', 'No issue may be read for this job any more.', 400);
  const size = Math.max(1, Math.min(JOB_PAGE_SIZE, Number.isSafeInteger(maxResults) ? maxResults : JOB_PAGE_SIZE));
  const params = new URLSearchParams({ jql: `${jobJql(projectKeys, keyRange)} ORDER BY key ASC`, maxResults: String(size), fields: JOB_FIELDS });
  if (nextToken) params.set('nextPageToken', nextToken);
  const response = await readJiraWithRetry(() => api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`), 'job issue retrieval', deadline, breaker);
  const body = await readJson(response, 'job issue retrieval');
  if (!Array.isArray(body.issues) || typeof body.isLast !== 'boolean') throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected enhanced-search response.', 502);
  if (!body.issues.every((issue) => validScopedJiraIssue(issue, projectKeys))) throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned a malformed issue record.', 502);
  const token = typeof body.nextPageToken === 'string' && body.nextPageToken.length <= MAX_PAGE_TOKEN_LENGTH ? body.nextPageToken : null;
  audit('job_page_read', { projectCount: projectKeys.length, ranged: Boolean(keyRange), returned: body.issues.length, isLast: body.isLast, ms: Math.round(performance.now() - started), ...memoryNow() });
  return { issues: body.issues.map(mapIssue), nextToken: token, isLast: body.isLast };
}

/**
 * The end-of-selection check of a job that holds exactly its issue limit (L1 of the hosted benchmark). It continues the
 * same search as the user with Jira's token, asking for at most ONE issue and NO fields (`fields=id`). Jira's answer
 * decides: no issue and isLast is a complete selection; an issue means the selection is larger than the limit.
 * Only those two facts leave this function. The returned issue (an id) is never returned, stored or logged, so no
 * issue past the limit is kept. Jira's semantics were checked on the Development site before this was written.
 * @param {string[]} projectKeys @param {string} nextToken @param {{ from: string, to: string } | null} [keyRange]
 * @returns {Promise<{ more: boolean, isLast: boolean }>}
 */
export async function readJobBoundary(projectKeys, nextToken, keyRange = null) {
  if (typeof nextToken !== 'string' || !nextToken) throw new RequestError('JIRA_RESPONSE_INVALID', 'The end-of-selection check needs Jira\'s page token.', 502);
  const started = performance.now();
  const params = new URLSearchParams({ jql: `${jobJql(projectKeys, keyRange)} ORDER BY key ASC`, maxResults: '1', fields: 'id', nextPageToken: nextToken });
  const response = await readJiraWithRetry(() => api.asUser().requestJira(route`/rest/api/3/search/jql?${params}`), 'job boundary check', started + ANALYSIS_RETRIEVAL_BUDGET_MS, new CircuitBreaker(5, 30_000));
  const body = await readJson(response, 'job boundary check');
  if (!Array.isArray(body.issues) || body.issues.length > 1 || typeof body.isLast !== 'boolean') throw new RequestError('JIRA_RESPONSE_INVALID', 'Jira returned an unexpected enhanced-search response.', 502);
  const answer = { more: body.issues.length > 0, isLast: body.isLast };
  audit('job_boundary_check', { ...answer, ms: Math.round(performance.now() - started) });
  return answer;
}

/**
 * Open one end of a key range as the user (L2). Jira answers 404 both for a key that does not exist and for an issue
 * the user may not see, deliberately; this keeps that single answer ('not-found') and never tries to tell them apart.
 * A key that opens as another key (a moved issue, a renamed project) is 'moved'. Anything else is thrown, and the job
 * then refuses the range. Only the project field is requested; nothing from the issue is returned.
 * @param {string} key @returns {Promise<'found' | 'not-found' | 'moved'>}
 */
export async function resolveJobIssueKey(key) {
  const started = performance.now();
  const response = await readJiraWithRetry(() => api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=project`, { headers: { Accept: 'application/json' } }), 'job range check', started + ANALYSIS_RETRIEVAL_BUDGET_MS, new CircuitBreaker(5, 30_000));
  if (response.status === 404) { audit('job_range_check', { answer: 'not-found', ms: Math.round(performance.now() - started) }); return 'not-found'; }
  const body = await readJson(response, 'job range check');
  const answer = body?.key === key ? 'found' : 'moved';
  audit('job_range_check', { answer, ms: Math.round(performance.now() - started) });
  return answer;
}

const analysisJobs = createAnalysisJobService({
  store: kvsJobStore(), queue: analysisQueue, authorize: jobAuthorize, readPage: readJobPage,
  readBoundary: readJobBoundary, resolveIssueKey: resolveJobIssueKey, countIssues: countJobIssues,
  // P08-D: Strictly numeric timing metrics only; zero tenant, account, project, job, or issue identifiers.
  onAdvanceTiming: (metrics) => audit('analysis_job_advance_timing', metrics),
});

/** Whether background jobs are on here. Decided on the server; answers even when off, and reads no Jira or storage. */
resolver.define('getAnalysisJobActivation', async (req) => {
  // Reveals only whether jobs are on and their limits, so the tenant context check is enough; every job call checks more.
  try { requireTenantContext(req); return { ok: true, data: analysisJobs.activation() }; } catch (error) {
    if (error instanceof RequestError) return handleError(error, 'analysis_job_failed');
    return jobErrorResponse(error);
  }
});

const ADMIN_JOB_CALLS = new Set(['cleanup', 'storageReport']);
for (const [name, call] of [['startAnalysisJob', 'start'], ['advanceAnalysisJob', 'advance'], ['getAnalysisJobStatus', 'status'], ['cancelAnalysisJob', 'cancel'], ['readAnalysisJobResult', 'result'],
  ['deleteAnalysisJob', 'remove'], ['getCurrentAnalysisJob', 'current'], ['cleanupAnalysisJobs', 'cleanup'], ['getAnalysisJobStorage', 'storageReport']]) {
  resolver.define(name, async (req) => {
    try {
      requireTenantContext(req);
      const caller = callerFrom(req);
      // While off, nothing is asked of Jira: only the read-only storage report may still run (it checks the admin first).
      if (call !== 'storageReport' && !analysisJobs.activation().enabled) throw new JobError('JOBS_DISABLED', 'Background analysis jobs are not enabled on this site.');
      // Site-wide cleanup and the storage report concern every user's jobs, so only a Jira administrator may use them.
      if (ADMIN_JOB_CALLS.has(call) && !await governanceJira.hasGlobalAdminPermission({ tenantId: req.context.cloudId, accountId: req.context.accountId })) throw new RequestError('ADMIN_REQUIRED', 'Only a Jira administrator can clean up or inspect job storage.', 403);
      const started = performance.now();
      const data = await analysisJobs[call](caller, req.payload);
      if (call === 'advance' || call === 'start') audit('analysis_job_call', { call, state: data?.state ?? null, pagesDone: data?.pagesDone ?? null, issueCount: data?.issueCount ?? null, ms: Math.round(performance.now() - started) });
      return { ok: true, data };
    } catch (error) {
      if (error instanceof RequestError) return handleError(error, 'analysis_job_failed');
      audit('analysis_job_refused', { call, code: error?.code ?? 'INTERNAL_ERROR' });
      return jobErrorResponse(error);
    }
  });
}

// Phase D: Scheduled Continuous Assurance controls (OFF by default; sealed-snapshot-only).
const scheduledAssurance = createPersistentScheduledAssurance({
  store: kvsAssuranceStore(),
  onAudit: (entry) => audit(entry.event ?? 'scheduled_assurance', entry),
});

function scheduledErrorResponse(error) {
  if (error instanceof ScheduledAssuranceError) {
    const status = ['GLOBAL_ADMIN_REQUIRED', 'TENANT_MISMATCH', 'IDENTITY_REQUIRED', 'PROJECT_NOT_OPTED_IN', 'OPT_IN_REQUIRED', 'SCHEDULED_ASSURANCE_ENVIRONMENT_REFUSED', 'CLIENT_SNAPSHOT_NOT_ACCEPTED'].includes(error.code) ? 403 : 400;
    return { ok: false, error: { code: error.code, message: error.message, status, retryable: false } };
  }
  return handleError(error, 'scheduled_assurance_failed');
}

/** Non-throwing single-project browse check (asUser) used to filter scheduled-assurance status. */
async function canBrowseProject(projectKey) {
  try { await requireProjects([projectKey]); return true; } catch { return false; }
}

/** Opt-in and sealing write app storage, so they run only where scheduled ticks can run: Development. */
function requireScheduledAssuranceEnvironment(event) {
  const { allowed, environmentType } = jiraMutationEnvironment();
  if (allowed) return;
  audit(event, { code: 'SCHEDULED_ASSURANCE_ENVIRONMENT_REFUSED', environmentType });
  throw new ScheduledAssuranceError('SCHEDULED_ASSURANCE_ENVIRONMENT_REFUSED', 'Scheduled assurance can be configured only in the Development environment.');
}

resolver.define('getScheduledAssuranceStatus', async (req) => {
  try {
    requireTenantContext(req);
    const data = await scheduledAssurance.getStatus(
      { tenantId: req.context.cloudId, accountId: req.context.accountId },
      { canViewProject: canBrowseProject },
    );
    return { ok: true, data };
  } catch (error) { return scheduledErrorResponse(error); }
});

resolver.define('setScheduledAssuranceOptIn', async (req) => {
  try {
    requireTenantContext(req);
    requireScheduledAssuranceEnvironment('scheduled_assurance_opt_in_refused');
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const isGlobalAdmin = await governanceJira.hasGlobalAdminPermission(actor);
    if (!isGlobalAdmin) {
      audit('scheduled_assurance_opt_in_refused', { code: 'GLOBAL_ADMIN_REQUIRED' });
      throw new ScheduledAssuranceError('GLOBAL_ADMIN_REQUIRED', 'Only a server-verified global Jira administrator may configure scheduled assurance opt-in.');
    }
    const data = await scheduledAssurance.configureOptIn({ ...actor, verifiedGlobalAdmin: true }, req.payload);
    return { ok: true, data };
  } catch (error) { return scheduledErrorResponse(error); }
});

// Disabling stays available in every environment so an administrator can always turn it off.
resolver.define('disableScheduledAssurance', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const isGlobalAdmin = await governanceJira.hasGlobalAdminPermission(actor);
    if (!isGlobalAdmin) {
      audit('scheduled_assurance_disable_refused', { code: 'GLOBAL_ADMIN_REQUIRED' });
      throw new ScheduledAssuranceError('GLOBAL_ADMIN_REQUIRED', 'Only a server-verified global Jira administrator may disable scheduled assurance.');
    }
    const data = await scheduledAssurance.disableOptIn({ ...actor, verifiedGlobalAdmin: true });
    return { ok: true, data };
  } catch (error) { return scheduledErrorResponse(error); }
});

resolver.define('sealScheduledAssuranceWatch', async (req) => {
  try {
    requireTenantContext(req);
    requireScheduledAssuranceEnvironment('scheduled_assurance_seal_refused');
    const context = { cloudId: req.context.cloudId, accountId: req.context.accountId };
    const actor = { tenantId: context.cloudId, accountId: context.accountId };
    if (req.payload?.snapshot !== undefined) {
      // Digests, timestamps and flags from the page are never sealed: the server reads them itself.
      audit('scheduled_assurance_seal_refused', { code: 'CLIENT_SNAPSHOT_NOT_ACCEPTED' });
      throw new ScheduledAssuranceError('CLIENT_SNAPSHOT_NOT_ACCEPTED', 'Snapshots are sealed from server reads only; do not send one.');
    }
    const projectKey = typeof req.payload?.projectKey === 'string' ? req.payload.projectKey.trim() : '';
    if (!projectKey) throw new ScheduledAssuranceError('INVALID_PROJECT_KEY', 'A Jira project key is required.');
    // Verify the calling user can actually read this project before sealing a watch.
    await requireProjects([projectKey]);
    const kind = req.payload?.kind ?? 'receipt';
    const deps = releaseStatusDeps(context);
    const snapshot = await buildServerSealedSnapshot({
      tenantId: actor.tenantId,
      projectKey,
      kind,
      readers: {
        readReceipt: (key) => deps.readJiraStatus(actor, key, {}),
        readHistory: (key) => deps.readHistoryStatus(actor, key, {}),
      },
    });
    const data = await scheduledAssurance.sealAndRegisterWatch(actor, { projectKey, kind, snapshot });
    return { ok: true, data };
  } catch (error) { return scheduledErrorResponse(error); }
});

resolver.define('cancelScheduledAssuranceWatch', async (req) => {
  try {
    requireTenantContext(req);
    const actor = { tenantId: req.context.cloudId, accountId: req.context.accountId };
    const result = await scheduledAssurance.cancelWatch(actor, req.payload?.watchId, {
      authorizeProject: (projectKey) => requireProjects([projectKey]),
    });
    return result.ok ? { ok: true, data: result.watch } : { ok: false, error: { code: result.code, message: 'Watch not found for this tenant.', status: 404, retryable: false } };
  } catch (error) { return scheduledErrorResponse(error); }
});

export const handler = resolver.getDefinitions();
