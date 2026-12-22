import type { Page } from '@playwright/test';
// The browser fixture runs the real deterministic engine, so the executive
// figures asserted in these tests are computed rather than hand-written.
import { analyzeGraph, createJiraDuration, jiraBlockingEdge } from '../../../src/quant/engine';
import { verifyMathReceipt, createMathReceipt } from '../../../src/quant/phase3b';
import { optimizeDecisionPlans } from '../../../src/quant/phase4a';
import { forecastRemaining } from '../../../src/quant/remaining';
import { searchCombinations } from '../../../src/quant/combined';
import { backtest } from '../../../src/quant/backtest';
import { forecastFromHistory } from '../../../src/quant/history';
import { gateRecommendations, unconfirmedLinks } from '../../../src/quant/gate';
import { reviewPlans } from '../../../src/quant/policy-review';
import { parseRecoveryChange, parseRecoveryOptions, planRecovery, recoveryRequest } from '../../../src/quant/recovery';
import { PlanApprovalService, readPlanFacts, type PlanRecord } from '../../../src/governance/plan-approvals';
import { planApprovalProblem, requiredPlanApprovals } from '../../../src/governance/plan-rules';
// Scenario calls reach the shipped resolver. It makes no Jira request for them.
import { handler } from '../../../src/jira-admin-page';

const context = { cloudId: 'fixture-site', accountId: 'fixture-user' };
const shippedResolver = (functionKey: string, payload: unknown) => (handler as any)({ call: { functionKey, payload }, context }, { principal: { accountId: context.accountId } });

type Seed = { n: number; summary: string; status?: string; category?: string; priority?: string; assignee?: string | null; due?: string | null; days: number | null; blocks?: number[] };

/** Synthetic Jira-shaped issues, keyed by project. This never represents live Jira data. */
const PROJECT_ISSUES: Record<string, Seed[]> = {
  ATLAS: [
    { n: 1, summary: 'Define payment contract', status: 'Done', category: 'done', priority: 'High', assignee: 'Fixture One', days: 2, blocks: [2, 3] },
    { n: 2, summary: 'Build settlement service', status: 'In Progress', category: 'indeterminate', priority: 'Highest', assignee: 'Fixture One', due: '2026-01-10', days: 5, blocks: [5] },
    { n: 3, summary: 'Design reconciliation report', status: 'In Progress', category: 'indeterminate', priority: 'Medium', assignee: 'Fixture Two', days: 3, blocks: [4] },
    { n: 4, summary: 'Publish operator runbook', priority: 'Low', assignee: null, days: 1, blocks: [6] },
    { n: 5, summary: 'Run regression and load validation', priority: 'High', assignee: null, due: '2026-02-01', days: 4, blocks: [6] },
    { n: 6, summary: 'Release to first region', priority: 'High', assignee: 'Fixture Two', days: 1 },
  ],
  BETA: [
    { n: 1, summary: 'Map onboarding journey', priority: 'Medium', assignee: 'Fixture Two', days: 2, blocks: [2] },
    { n: 2, summary: 'Instrument onboarding funnel', priority: 'Medium', assignee: null, days: 3 },
  ],
  RAW: [{ n: 1, summary: 'Unestimated discovery work', priority: 'Medium', assignee: null, days: null }],
  EMPTY: [],
  // Matches the issue keys in the stored legacy receipt fixture.
  EDGE: [1, 2, 3, 4].map((n) => ({ n, summary: `Legacy receipt issue ${n}`, days: 1 })),
};

const PROJECTS = [
  { id: '1', key: 'ATLAS', name: 'Atlas Payments' },
  { id: '2', key: 'BETA', name: 'Beta Onboarding' },
  { id: '3', key: 'RAW', name: 'Raw Discovery' },
  { id: '4', key: 'EMPTY', name: 'Empty Project' },
  { id: '5', key: 'EDGE', name: 'Edge Receipts' },
].map((project) => ({ ...project, projectTypeKey: 'software', avatarUrl: null }));

function jiraIssues(projectKeys: string[]) {
  return projectKeys.flatMap((projectKey) => (PROJECT_ISSUES[projectKey] ?? []).map((seed, _index, all) => ({
    id: `${projectKey}-${seed.n}00`, key: `${projectKey}-${seed.n}`, summary: seed.summary, projectKey,
    status: seed.status ?? 'To Do', statusCategory: seed.category ?? 'new', priority: seed.priority ?? 'Medium', issueType: 'Task',
    assignee: seed.assignee ?? null, dueDate: seed.due ?? null, created: null,
    resolved: seed.category === 'done' ? '2026-01-02T00:00:00.000Z' : null,
    estimateSeconds: seed.days === null ? null : seed.days * 28_800,
    links: [
      ...(seed.blocks ?? []).map((target) => ({ type: 'Blocks', direction: 'outward' as const, issueKey: `${projectKey}-${target}`, summary: '' })),
      ...all.filter((other) => other.blocks?.includes(seed.n)).map((other) => ({ type: 'Blocks', direction: 'inward' as const, issueKey: `${projectKey}-${other.n}`, summary: other.summary })),
    ],
  })));
}

async function analyze(payload: any) {
  const capturedAt = payload.capturedAt ?? '2026-12-15T09:00:00.000Z';
  const issues = jiraIssues(payload.projectKeys);
  const assumptions = new Map<string, any>((payload.durationAssumptions ?? []).map((item: any) => [item.issueKey, item]));
  const durationsByIssue: Record<string, any> = {};
  for (const issue of issues) {
    const supplied = assumptions.get(issue.key);
    const duration = supplied
      ? { kind: 'triangular', optimisticDays: supplied.optimisticDays, mostLikelyDays: supplied.mostLikelyDays, pessimisticDays: supplied.pessimisticDays, source: 'human-estimate', assumptionId: `fixture:${issue.key}` }
      : issue.estimateSeconds === null ? null : createJiraDuration(issue.estimateSeconds);
    if (duration) durationsByIssue[issue.key] = duration;
  }
  const dependencies = issues.flatMap((issue) => issue.links.map((link) => jiraBlockingEdge(issue.key, link.issueKey, link.type, link.direction)).filter((edge) => edge !== null));
  const evidence = issues.map((issue) => {
    const duration = durationsByIssue[issue.key] ?? null;
    return { id: issue.id, key: issue.key, projectKey: issue.projectKey, summary: issue.summary, estimateSeconds: issue.estimateSeconds, durationSource: assumptions.has(issue.key) ? 'human-estimate' : issue.estimateSeconds === null ? 'missing' : 'jira-original-estimate', durationDays: duration && { optimisticDays: duration.optimisticDays, mostLikelyDays: duration.mostLikelyDays, pessimisticDays: duration.pessimisticDays }, durationAssumptionId: duration?.assumptionId ?? null };
  });
  const snapshots = issues.map((issue) => ({ issueKey: issue.key, projectKey: issue.projectKey, summary: issue.summary, status: issue.status, statusCategory: issue.statusCategory, priority: issue.priority, dueDate: issue.dueDate, updatedAt: null, provenance: { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: capturedAt, snapshotId: 'fixture' } }));
  const input = { schemaVersion: '1.0.0', tenantSnapshotId: 'fixture', capturedAt, projectKeys: payload.projectKeys, issues: snapshots, dependencies, durationsByIssue, deadline: payload.deadline } as any;
  const result = await analyzeGraph(input, { seed: payload.seed, retrieval: { state: 'complete', issueCount: issues.length, pageCount: 1, warning: null }, evidence: evidence as any });
  const data: any = { ...result, engineLatencyMs: 1.25, remaining: await forecastRemaining(input, {}, { seed: payload.seed, retrieval: result.retrieval }) };
  if (payload.phase3b?.receipt) {
    // The real verifier, so receipt verdicts in these tests are not hand-written.
    const verification = await verifyMathReceipt(payload.phase3b.receipt, result.retrieval as any, issues.map((issue) => issue.key), payload.projectKeys);
    data.phase3b = { mode: 'receipt', state: verification.status === 'verified' ? 'complete' : verification.status, completion: verification.status, elapsedMs: 1, result: null, verification, evaluated: [], skipped: [] };
  }
  let decision = payload.phase4a?.request;
  if (payload.plan) {
    decision = recoveryRequest(issues.map(({ key }) => key), payload.plan.options, [payload.plan.change], { seed: payload.seed, deadline: payload.deadline, retrievalState: 'complete' });
    data.phase3b = { mode: 'receipt', state: 'complete', completion: 'complete', elapsedMs: 1, result: await createMathReceipt(input, result, payload.seed), evaluated: [], skipped: [] };
  }
  if (payload.recovery && result.state === 'complete') {
    const { plan, request } = await planRecovery(input, result, parseRecoveryOptions(payload.recovery)!, { seed: payload.seed, budgetMs: 2500 });
    data.recovery = plan; decision = request;
    data.phase3b = { mode: 'receipt', state: 'complete', completion: 'complete', elapsedMs: 1, result: await createMathReceipt(input, result, payload.seed), evaluated: [], skipped: [] };
  }
  if (decision) {
    const optimized = await optimizeDecisionPlans(input, decision, { budgetMs: 5000, retrievalState: 'complete' });
    data.phase4a = { state: optimized.state, result: { ...optimized, information: { state: 'unavailable', reason: 'No explicit utility function was supplied.' } }, elapsedMs: 1 };
    if (payload.recovery?.combineChanges && data.recovery) data.recovery.combined = await searchCombinations(input, decision, optimized, { budgetMs: 2500, mayRecommend: (part) => unconfirmedLinks(part, payload.recovery.confirmedOverlaps).length === 0 });
    if (data.recovery) data.recovery.gate = await gateRecommendations(optimized, data.recovery.combined, payload.recovery.confirmedOverlaps);
    if (data.recovery) data.recovery.policy = await reviewPlans({ plans: [...optimized.evaluatedPlans, ...data.recovery.combined?.plans ?? []], policy: decision.policy, gate: data.recovery.gate, confirmed: payload.recovery.confirmedOverlaps, scope: decision.scopeClassifications, retrievalState: 'complete', live: true, ageHours: 0 });
  }
  return { ok: true, data };
}

/**
 * The shipped approval service over an in-memory store. Accounts are named by the
 * test, and any account except "viewer" administers every fixture project.
 */
function planStore(account: () => string) {
  const plans = new Map<string, PlanRecord>(); const replay = new Set<string>(); let ledger = { tenantId: context.cloudId, sequence: 0, headHash: '0'.repeat(64) };
  const tx: any = {
    getPlan: async (id: string) => structuredClone(plans.get(id) ?? null), putPlan: async (record: PlanRecord) => { plans.set(record.envelope.planId, structuredClone(record)); },
    getLedger: async () => ledger, putLedger: async (next: typeof ledger) => { ledger = next; },
    claimReplayKey: async (key: string) => !replay.has(key) && Boolean(replay.add(key)),
  };
  const service = new PlanApprovalService({ transact: (_tenant, work) => work(tx), listPlans: async () => [...plans.values()].reverse().map((plan) => structuredClone(plan)) },
    { hasPermission: async (actor, _project, permission) => permission === 'BROWSE_PROJECTS' || actor.accountId !== 'viewer' });
  const evaluate = async (request: any) => {
    const { data } = await analyze({ ...request, capturedAt: new Date().toISOString(), plan: { options: request.options, change: request.change } });
    return readPlanFacts(data, request.projectKeys.map((key: string) => ({ id: PROJECTS.find((project) => project.key === key)!.id, key })));
  };
  const describe = async (record: PlanRecord) => {
    const actor = { tenantId: context.cloudId, accountId: account() }; const reviewer = await service.canReview(actor, record);
    const problem = planApprovalProblem({ status: record.status, proposedBy: record.envelope.proposedBy, approvedBy: record.approvals.map((item) => item.accountId), expiresAt: record.envelope.expiresAt }, actor.accountId, Date.now());
    return { ...record, required: requiredPlanApprovals(record.envelope.policyOutcome), viewer: { isProposer: actor.accountId === record.envelope.proposedBy, canReject: reviewer && record.status === 'PENDING_APPROVAL', canApprove: reviewer && !problem, blockedReason: problem?.message ?? (reviewer ? null : 'Only an administrator of every project in this plan can review it.') } };
  };
  return async (key: string, payload: any) => {
    const actor = { tenantId: context.cloudId, accountId: account() };
    try {
      if (key === 'listRecoveryPlans') return { ok: true, data: { plans: await Promise.all((await service.list(actor)).map(describe)) } };
      if (key === 'checkRecoveryPlan') return { ok: true, data: { ...await service.check(actor, payload.planId, evaluate), checkedAt: new Date().toISOString() } };
      if (key === 'approveRecoveryPlan') return { ok: true, data: await describe(await service.approve(actor, payload.planId, payload.confirmationDigest, payload.replayKey, evaluate)) };
      if (key === 'rejectRecoveryPlan') return { ok: true, data: await describe(await service.reject(actor, payload.planId, payload.confirmationDigest)) };
      const { receipt, requestKey, ...rest } = payload;
      const request = { ...rest, options: parseRecoveryOptions(rest.options)!, change: parseRecoveryChange(rest.change)! };
      return { ok: true, data: await describe(await service.propose(actor, request, receipt, await evaluate(request), requestKey)) };
    } catch (error: any) { return { ok: false, error: { code: error.code ?? 'ERROR', message: error.message, retryable: false } }; }
  };
}

export type FixtureOptions = {
  /** Account that calls the plan resolvers. Read on every call. */
  account?: () => string;
  /** Projects visible to the fixture account. */
  projects?: string[];
  /** Server-reported sandbox authorization, read on every capability request. */
  authorized?: () => boolean;
  /** Awaited before each analysis response, so tests can hold one in flight. */
  beforeAnalysis?: (payload: any) => Promise<void> | void;
  /** "now" dates each analysis with the real clock, as approval checks need. */
  clock?: 'now';
  /** Reply of the audit check. The default is a verified ledger. */
  audit?: Record<string, unknown>;
  /** What the read-only temporal trace check returns. */
  temporal?: Record<string, unknown>;
  /** Reply of the cross-project check for Jira projects. */
  crossProject?: unknown;
  /** Awaited before each plan response. */
  beforePlan?: (key: string) => Promise<void> | void;
  /** Awaited before each project discovery response, so tests can hold discovery in flight. */
  beforeProjects?: () => Promise<void> | void;
  /** Replaces the project discovery reply, for example with a failure. */
  projectsReply?: () => unknown;
  /** Multi-role stand-in: who is signed in and whether the server would find them a global Jira administrator. */
  multiRole?: { account: () => string; isAdmin: () => boolean };
  /** Reply of readConfluenceReleaseEvidence. Without it the shipped resolver answers, which outside Forge cannot reach Confluence. */
  confluence?: (payload: any) => unknown;
};

/** Install a Node-side resolver and return the ordered list of resolver calls. */
/**
 * A stand-in that follows the server contract of the multi-role resolvers (src/governance/multi-role-server.ts):
 * identity comes from the session, never the payload; changes need administration; no self-grants; revisions must match.
 * The real resolvers run against these rules in src/lib/admin-panels.integration.test.tsx. This is not live data.
 */
function multiRoleStandIn(session: { account: () => string; isAdmin: () => boolean }) {
  let policy: any = null;
  const assignments = new Map<string, any>();
  const transitions = new Map<string, any>();
  const events: string[] = [];
  const refuse = (code: string, message: string) => ({ ok: false, error: { code, message, retryable: false } });
  const admin = () => session.isAdmin() ? null : refuse('TENANT_ADMIN_REQUIRED', 'Tenant-wide policy and role changes require verified global Jira ADMINISTER permission. Project-level administration is insufficient.');
  const now = () => new Date().toISOString();
  return (key: string, payload: any) => {
    if (key === 'getMultiRolePolicy') return { ok: true, data: policy };
    if (key === 'verifyMultiRoleAuditLedger') return admin() ?? { ok: true, data: { chain: 'multi-role', valid: true, complete: true, sequence: events.length, verifiedThrough: events.length, issue: null } };
    if (key === 'setMultiRolePolicy') {
      const denied = admin(); if (denied) return denied;
      if ((policy?.revision ?? null) !== payload.expectedRevision) return refuse('CONCURRENT_MODIFICATION', 'Role policy changed concurrently; reload before updating.');
      policy = { revision: (policy?.revision ?? 0) + 1, requiredRoles: payload.requiredRoles, minDistinctApprovers: payload.minDistinctApprovers, maxApprovalTtlMs: payload.maxApprovalTtlMs, updatedBy: session.account(), updatedAt: now(), policyDigest: 'd'.repeat(64) };
      events.push('ROLE_POLICY_UPDATED'); return { ok: true, data: policy };
    }
    if (key === 'getMultiRoleAssignmentTransition') {
      const denied = admin(); if (denied) return denied;
      const t = transitions.get(payload.targetAccountId) ?? null;
      return { ok: true, data: t ? { ...t, canConfirm: t.status === 'pending' && t.request.requestedBy !== session.account() && t.request.targetAccountId !== session.account() } : null };
    }
    if (key === 'proposeMultiRoleAssignment') {
      const denied = admin(); if (denied) return denied;
      if (payload.targetAccountId === session.account()) return refuse('SELF_ROLE_GRANT_CONFLICT', 'Administrators cannot grant approval roles to themselves.');
      const current = assignments.get(payload.targetAccountId);
      if ((current?.revision ?? null) !== payload.expectedRevision) return refuse('CONCURRENT_MODIFICATION', 'Role assignment changed concurrently; reload before updating.');
      const prev = transitions.get(payload.targetAccountId);
      const record = {
        revision: (prev?.revision ?? 0) + 1, confirmationDigest: 'c'.repeat(64), status: 'pending', canConfirm: false,
        request: { targetAccountId: payload.targetAccountId, roles: payload.roles, ttlMs: payload.ttlMs, expectedRevision: payload.expectedRevision, requestedBy: session.account(), expiresAt: Date.now() + 900_000 },
      };
      transitions.set(payload.targetAccountId, record); events.push('ROLE_ASSIGNMENT_PROPOSED'); return { ok: true, data: record };
    }
    if (key === 'confirmMultiRoleAssignment') {
      const denied = admin(); if (denied) return denied;
      const t = transitions.get(payload.targetAccountId);
      if (!t || t.status !== 'pending' || t.revision !== payload.expectedTransitionRevision || t.confirmationDigest !== payload.confirmationDigest) return refuse('INVALID_ROLE_CONFIRMATION', 'No matching pending role grant.');
      if (t.request.requestedBy === session.account()) return refuse('INDEPENDENT_ADMIN_REQUIRED', 'A different global Jira administrator must confirm this role grant.');
      if (payload.targetAccountId === session.account()) return refuse('SELF_ROLE_GRANT_CONFLICT', 'The role recipient cannot confirm their own role grant.');
      const current = assignments.get(payload.targetAccountId);
      const record = { accountId: payload.targetAccountId, revision: (current?.revision ?? 0) + 1, roles: t.request.roles, active: true, grantedBy: session.account(), grantedAt: now(), expiresAt: new Date(Date.now() + t.request.ttlMs).toISOString(), assignmentDigest: 'e'.repeat(64) };
      assignments.set(payload.targetAccountId, record); transitions.set(payload.targetAccountId, { ...t, revision: t.revision + 1, status: 'applied' }); events.push('ROLE_ASSIGNED'); return { ok: true, data: record };
    }
    if (key === 'cancelMultiRoleAssignmentTransition') {
      const denied = admin(); if (denied) return denied;
      const t = transitions.get(payload.targetAccountId);
      if (!t || t.status !== 'pending') return refuse('INVALID_ROLE_CONFIRMATION', 'No matching pending role grant.');
      const next = { ...t, revision: t.revision + 1, status: 'cancelled', canConfirm: false, cancelledBy: session.account() };
      transitions.set(payload.targetAccountId, next); events.push('ROLE_ASSIGNMENT_TRANSITION_CANCELLED'); return { ok: true, data: next };
    }
    if (key === 'setMultiRoleAssignment' || key === 'revokeMultiRoleAssignment') {
      const denied = admin(); if (denied) return denied;
      if (payload.targetAccountId === session.account() && key === 'setMultiRoleAssignment') return refuse('SELF_ROLE_GRANT_CONFLICT', 'Administrators cannot grant approval roles to themselves.');
      const current = assignments.get(payload.targetAccountId);
      if (key === 'revokeMultiRoleAssignment' && !current) return refuse('NOT_FOUND', 'Role assignment does not exist.');
      if ((current?.revision ?? null) !== payload.expectedRevision) return refuse('CONCURRENT_MODIFICATION', 'Role assignment changed concurrently; reload before updating.');
      const record = key === 'setMultiRoleAssignment'
        ? { accountId: payload.targetAccountId, revision: (current?.revision ?? 0) + 1, roles: payload.roles, active: true, grantedBy: session.account(), grantedAt: now(), expiresAt: new Date(Date.now() + payload.ttlMs).toISOString(), assignmentDigest: 'e'.repeat(64) }
        : { ...current, revision: current.revision + 1, active: false, revokedAt: now(), revokedBy: session.account() };
      assignments.set(payload.targetAccountId, record); events.push(key); return { ok: true, data: record };
    }
    return refuse('NOT_FOUND', 'Unknown multi-role method.');
  };
}

export async function installWorkspaceFixture(page: Page, options: FixtureOptions = {}) {
  const calls: string[] = [];
  const planCall = planStore(options.account ?? (() => 'fixture-user'));
  const multiRole = multiRoleStandIn(options.multiRole ?? { account: () => 'fixture-user', isAdmin: () => false });
  const visible = PROJECTS.filter((project) => (options.projects ?? PROJECTS.map(({ key }) => key)).includes(project.key));
  await page.exposeFunction('__workspaceFixture', async (key: string, payload: any) => {
    calls.push(key);
    if (key === 'getProjects') {
      await options.beforeProjects?.();
      if (options.projectsReply) return options.projectsReply();
      const needle = String(payload?.query ?? '').toLowerCase();
      const matches = visible.filter((project) => !needle || `${project.key} ${project.name}`.toLowerCase().includes(needle));
      return { ok: true, data: { projects: matches, total: matches.length, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } };
    }
    if (key === 'getIssuePage') {
      const issues = jiraIssues(payload.projectKeys);
      return { ok: true, data: { issues, pageIndex: 0, pageSize: 20, retrievalState: issues.length ? 'complete' : 'empty', hasMore: false, nextPageToken: null, paginationWarning: null } };
    }
    if (key === 'runDecisionAnalysis') { await options.beforeAnalysis?.(payload); return analyze(options.clock ? { ...payload, capturedAt: new Date().toISOString() } : payload); }
    if (key === 'loadScenario' || key === 'runScenarioAnalysis' || key === 'runScenarioHistory' || key === 'observeScenarioOutcome' || key === 'analyzeScenarioCrossProject') { await options.beforeAnalysis?.(payload); return shippedResolver(key, payload); }
    // The fixture projects have no recorded changes, like many real new projects.
    if (key === 'runHistoryAnalysis') {
      await options.beforeAnalysis?.(payload); const capturedAt = new Date().toISOString();
      const issues = jiraIssues(payload.projectKeys).map((issue: any) => ({ key: issue.key, created: '2026-01-01T00:00:00.000Z', category: issue.statusCategory, estimateDays: null, statusEvents: [], historyComplete: true, blocks: [], blockedBy: [] }));
      return { ok: true, data: { evidenceSource: 'jira-history', capturedAt, deadline: payload.deadline, elapsedMs: 0, retrieval: { state: 'complete', issueCount: issues.length, pageCount: 1, warning: null },
        forecast: await forecastFromHistory(issues, { asOf: capturedAt, deadline: payload.deadline, seed: payload.seed, retrievalComplete: true }), accuracy: await backtest(issues, [], { asOf: capturedAt, seed: payload.seed, budgetMs: 1000 }) } };
    }
    if (key === 'analyzeCrossProject' && options.crossProject) return { ok: true, data: options.crossProject };
    // Background jobs: the shipped resolver answers, and outside Forge it reports them off (no Development context).
    if (key === 'getAnalysisJobActivation') return shippedResolver(key, payload);
    if (key === 'getGovernanceCapabilities') {
      const live = options.authorized?.() ?? false;
      return { ok: true, data: { liveExecutionEnabled: live, serverNow: new Date().toISOString(), authorizationExpiresAt: live ? new Date(Date.now() + 600_000).toISOString() : null, recoveryNamespace: 'a'.repeat(64), writeScopeActive: live, durableStorageEnabled: live, rollbackEnabled: live, blockers: live ? [] : ['A Jira administrator must configure the existing dedicated TGEXEC project.'] } };
    }
    if (/^(list|check|approve|reject|propose)RecoveryPlans?$/.test(key)) { await options.beforePlan?.(key); return planCall(key, payload); }
    if (key === 'readConfluenceReleaseEvidence') return options.confluence ? options.confluence(payload) : shippedResolver(key, payload);
    if (options.multiRole && /MultiRole/.test(key)) return multiRole(key, payload);
    if (key === 'verifyGovernanceAuditLedger') return { ok: true, data: options.audit ?? { valid: true, complete: true, sequence: 4, issue: null } };
    if (key === 'verifyGovernanceTemporalTrace') return { ok: true, data: options.temporal ?? { ledger: { valid: true, complete: true, sequence: 4, issue: null }, temporal: { verdict: 'NOT_VERIFIED', valid: false, eventsChecked: 4, administrativeEvents: 1, decisions: [{ decisionId: 'decision-1' }], violations: [], notVerified: [{ decisionId: 'decision-1', check: 'APPROVAL_COUNT', reason: 'The saved number of required approvals is not in the audit ledger, so approval bypass by count was not decided.' }, { decisionId: 'decision-1', check: 'EXPIRY', reason: 'The saved expiry is not in the audit ledger, so approval or execution after expiry was not decided.' }] } } };
    return { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown fixture resolver method.', retryable: false } };
  });
  await page.addInitScript(() => {
    window.__FORGE_TEST_RESOLVER__ = (key, payload) => (window as any).__workspaceFixture(key, payload);
  });
  return calls;
}
