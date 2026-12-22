import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// environment: what Forge reports through getAppContext. Development by default; the production tests change it.
const { requestJira, kvs, environment } = vi.hoisted(() => ({ requestJira: vi.fn(), kvs: { get: vi.fn(), query: vi.fn(), transact: vi.fn() }, environment: { type: 'DEVELOPMENT' as string | null } }));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  getAppContext: () => ({ environmentType: environment.type }),
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  class Filter { and() { return this; } filters() { return []; } }
  return {
    default: { entity: () => ({ get: (...args: unknown[]) => kvs.get(...args), query: (...args: unknown[]) => kvs.query(...args) }), transact: (...args: unknown[]) => kvs.transact(...args) },
    Filter, FilterConditions: { notExists: () => ({}), equalTo: (value: unknown) => ({ value }) }, Sort: { ASC: 'ASC' }, WhereConditions: { greaterThan: (value: unknown) => ({ value }) },
  };
});

import { handler } from '../../../../src/jira-admin-page';
import { explainDecision, verifyDecisionReceipt } from '../../../../src/rovo-read';
import { percentText } from '../../../../src/quant/interpretation';
import { ForgeJiraExecutionAdapter } from '../../../../src/governance/forge-adapters';
import { DevelopmentOnlyJiraExecutionAdapter } from '../../../../src/jira-write-environment';
import { sampleInformationIssueDurations } from '../../../../src/quant/phase4a';

const invoke = (functionKey: string, payload: unknown, context: Record<string, any> = { cloudId: 'tenant-a', accountId: 'user-a' }) => handler({ call: { functionKey, payload }, context }, { principal: { accountId: context.accountId ?? 'user-a' }, installation: context.installation, installContext: context.installContext }) as Promise<any>;
const response = (body: unknown, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const issue = (id: string, key: string): { id: string; key: string; fields: Record<string, any> } => ({ id, key, fields: { summary: 'Sanitized issue', status: { name: 'Open', statusCategory: { key: 'new' } }, priority: { name: 'High' }, issuetype: { name: 'Task' }, assignee: null, issuelinks: [] } });
const project = (id: string, key: string, name = key) => ({ id, key, name, projectTypeKey: 'software', avatarUrls: {} });

describe('Forge resolver integration', () => {
  beforeEach(() => { requestJira.mockReset(); kvs.get.mockReset().mockResolvedValue(null); kvs.query.mockReset().mockImplementation(() => { throw new Error('unused'); }); kvs.transact.mockReset().mockImplementation(() => { throw new Error('unused'); }); });
  afterEach(() => { vi.useRealTimers(); environment.type = 'DEVELOPMENT'; });

  describe('production Jira mutation routes stay disabled', () => {
    // Every route that can lead to a Jira write, invoked directly as an administrator would, with well-formed payloads.
    const ROUTES: Array<[string, Record<string, unknown>]> = [
      ['authorizeGovernanceSandboxExecution', { diagnosticId: 'diagnostic-1' }],
      ['proposeGovernanceAnnotation', { issueKey: 'TGEXEC-1', requireDualApproval: false }],
      ['executeGovernanceProposal', { decisionId: 'decision-1', confirmationDigest: 'a'.repeat(64), idempotencyKey: 'b'.repeat(64) }],
      ['rollbackGovernanceProposal', { decisionId: 'decision-1', confirmationDigest: 'a'.repeat(64) }],
      ['reconcileGovernanceProposal', { decisionId: 'decision-1' }],
    ];
    for (const type of ['PRODUCTION', 'STAGING', null]) it(`refuses every write route in ${type ?? 'an unidentified'} environment before reading Jira or storage`, async () => {
      environment.type = type;
      // An administrator with every permission, and Jira answering anything: the refusal must not depend on either.
      requestJira.mockResolvedValue(response({ permissions: { ADMINISTER: { havePermission: true }, BROWSE_PROJECTS: { havePermission: true }, EDIT_ISSUES: { havePermission: true } } }));
      for (const [route, payload] of ROUTES) {
        const result = await invoke(route, payload);
        expect(result, route).toMatchObject({ ok: false, error: { code: 'JIRA_WRITES_DISABLED_IN_ENVIRONMENT' } });
      }
      expect(requestJira).not.toHaveBeenCalled(); expect(kvs.get).not.toHaveBeenCalled(); expect(kvs.transact).not.toHaveBeenCalled();
    });
    it('reports writes as disabled outside Development, even with a current administrator lease', async () => {
      environment.type = 'PRODUCTION';
      const status = await invoke('getGovernanceCapabilities', {});
      expect(status).toMatchObject({ ok: true, data: { liveExecutionEnabled: false, writeScopeActive: false, rollbackEnabled: false } });
      expect(status.data.blockers[0]).toMatch(/disabled in this environment/);
    });
    it('the Forge adapter itself refuses to send a Jira write outside Development (defence in depth)', async () => {
      environment.type = 'PRODUCTION';
      const adapter = new DevelopmentOnlyJiraExecutionAdapter();
      await expect(adapter.addLabelAsUser({ tenantId: 'tenant', accountId: 'user' }, 'TGEXEC-1', 'teamguard-deferral-candidate')).rejects.toMatchObject({ code: 'JIRA_WRITES_DISABLED_IN_ENVIRONMENT' });
      await expect(adapter.removeLabelAsUser({ tenantId: 'tenant', accountId: 'user' }, 'TGEXEC-1', 'teamguard-deferral-candidate')).rejects.toMatchObject({ code: 'JIRA_WRITES_DISABLED_IN_ENVIRONMENT' });
      await expect(adapter.updateFieldsAsUser({ tenantId: 'tenant', accountId: 'user' }, 'TGEXEC-1', { labels: [] })).rejects.toMatchObject({ code: 'JIRA_WRITES_DISABLED_IN_ENVIRONMENT' });
      expect(requestJira).not.toHaveBeenCalled();
    });
    it('reads are unaffected in production: the governance capability check and storage-only reads still answer', async () => {
      environment.type = 'PRODUCTION';
      expect((await invoke('getGovernanceCapabilities', {})).ok).toBe(true);
    });
  });

  it('rejects a missing tenant or invoking user context without calling Jira', async () => {
    const result = await invoke('getProjects', {}, {});
    expect(result.ok).toBe(false);
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('reports Phase 4B capabilities as disabled and rejects missing Forge context', async () => {
    const status = await invoke('getGovernanceCapabilities', {});
    expect(status).toMatchObject({ ok: true, data: { liveExecutionEnabled: false, writeScopeActive: false, durableStorageEnabled: false, rollbackEnabled: false } });
    expect(Number.isFinite(Date.parse(status.data.serverNow))).toBe(true);
    expect(status.data.authorizationExpiresAt).toBeNull();
    expect(status.data.blockers.length).toBeGreaterThan(0);
    expect(status.data.blockers).toContain('Fenced Jira dispatch is disabled in this environment (TEAMGUARD_FENCED_DISPATCH is OFF).');
    expect(status.data.blockers.join(' ')).not.toMatch(/pending storage verification/i);
    const denied = await invoke('getGovernanceCapabilities', {}, {});
    expect(denied).toMatchObject({ ok: false, error: { code: 'CONTEXT_UNAVAILABLE' } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('rejects sandbox configuration without trusted Forge identity before Jira or storage access', async () => {
    const denied = await invoke('configureGovernanceSandbox', { projectKey: 'CLSD', projectId: '123' }, {});
    expect(denied).toMatchObject({ ok: false, error: { code: 'CONTEXT_UNAVAILABLE' } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('does not configure the sandbox from client identity or project values without Jira administrator permission', async () => {
    requestJira.mockResolvedValue(response({ permissions: { ADMINISTER: { havePermission: false } } }));
    const denied = await invoke('configureGovernanceSandbox', { tenantId: 'tenant-attacker', accountId: 'attacker', projectKey: 'CLSD', projectId: '123' });
    expect(denied).toMatchObject({ ok: false, error: { code: 'SANDBOX_ADMIN_REQUIRED' } });
    expect(requestJira).toHaveBeenCalledTimes(1);
    expect(requestJira.mock.calls[0][0]).toContain('ADMINISTER');
  });

  it('rejects storage diagnostics for non-administrators using trusted Forge identity', async () => {
    requestJira.mockResolvedValue(response({ permissions: { ADMINISTER: { havePermission: false } } }));
    const context = { cloudId: 'tenant-a', accountId: 'user-a', environmentId: 'development', installContext: 'trusted-install-context', installation: { ari: { installationId: 'installation-a' } } };
    const denied = await invoke('beginGovernanceStorageDiagnostic', { tenantId: 'attacker-tenant', accountId: 'attacker' }, context);
    expect(denied).toMatchObject({ ok: false, error: { code: 'SANDBOX_ADMIN_REQUIRED' } });
    expect(requestJira).toHaveBeenCalledTimes(1);
    expect(requestJira.mock.calls[0][0]).toContain('ADMINISTER');
  });

  it('retrieves authorized projects using Jira search pagination and deduplicates returned projects', async () => {
    requestJira
      .mockResolvedValueOnce(response({ isLast: false, total: 51, values: [project('1', 'KTG', 'King TeamGuard'), project('1', 'KTG', 'Duplicate')] }))
      .mockResolvedValueOnce(response({ isLast: true, total: 51, values: [project('2', 'CX', 'Customer Experience')] }));
    const first = await invoke('getProjects', { query: 'ktg', startAt: 0 });
    expect(first).toMatchObject({ ok: true, data: { projects: [{ key: 'KTG', name: 'King TeamGuard' }], total: 51, startAt: 0, hasMore: true, nextStartAt: 2, pageLimitReached: false } });
    expect(requestJira.mock.calls[0][0]).toContain('/rest/api/3/project/search?');
    expect(requestJira.mock.calls[0][0]).toContain('query=ktg');
    expect(requestJira.mock.calls[0][0]).toContain('maxResults=50');

    const last = await invoke('getProjects', { query: 'ktg', startAt: 2 });
    expect(last).toMatchObject({ ok: true, data: { projects: [{ key: 'CX' }], startAt: 2, hasMore: false, nextStartAt: null } });
    expect(requestJira.mock.calls[1][0]).toContain('startAt=2');
  });

  it('rejects project discovery beyond the bounded page range without calling Jira', async () => {
    const result = await invoke('getProjects', { startAt: 1000 });
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PAGE' } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('rejects malformed and over-limit project selections before making Jira requests', async () => {
    const malformed = await invoke('getIssuePage', { projectKeys: ['NOVA; delete'] });
    const overLimit = await invoke('getIssuePage', { projectKeys: ['A', 'B', 'C', 'D', 'E', 'F'] });
    expect(malformed).toMatchObject({ ok: false, error: { code: 'INVALID_PROJECT_SELECTION' } });
    expect(overLimit).toMatchObject({ ok: false, error: { code: 'INVALID_PROJECT_SELECTION' } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('rechecks project browse access as the invoking Jira user', async () => {
    requestJira.mockResolvedValue(response({}, 403));
    const result = await invoke('getIssuePage', { projectKeys: ['NOVA'] });
    expect(requestJira).toHaveBeenCalledTimes(1);
    expect(requestJira.mock.calls[0][0]).toContain('/rest/api/3/project/NOVA');
    expect(result).toMatchObject({ ok: false, error: { code: 'PROJECT_ACCESS_DENIED' } });
  });

  it('uses enhanced Jira search, ignores legacy total, and deduplicates issues by ID', async () => {
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ total: 100, isLast: true, issues: [issue('12', 'NOVA-12'), issue('12', 'NOVA-13')] }));
    const result = await invoke('getIssuePage', { projectKeys: ['NOVA'], pageSize: 500 });
    expect(result).toMatchObject({ ok: true, data: { pageIndex: 0, pageSize: 50, retrievalState: 'complete', hasMore: false, issues: [{ key: 'NOVA-12', summary: 'Sanitized issue' }] } });
    expect(result.ok && 'total' in result.data).toBe(false);
    expect(requestJira).toHaveBeenCalledTimes(2);
    expect(requestJira.mock.calls[1][0]).toContain('/rest/api/3/search/jql?');
    expect(requestJira.mock.calls[1][0]).toContain('jql=project+in+%28%22NOVA%22%29+ORDER+BY+updated+DESC');
    expect(requestJira.mock.calls[1][0]).toContain('maxResults=50');
    expect(requestJira.mock.calls[1][0]).toContain('fields=summary%2Cstatus');
  });

  it('keeps issue retrieval scoped to the explicitly selected authorized projects', async () => {
    requestJira
      .mockResolvedValueOnce(response({ key: 'CLSD' }))
      .mockResolvedValueOnce(response({ key: 'KTG' }))
      .mockResolvedValueOnce(response({ isLast: true, issues: [issue('1', 'CLSD-1'), issue('2', 'KTG-2')] }));
    const result = await invoke('getIssuePage', { projectKeys: ['CLSD', 'KTG'] });
    expect(result).toMatchObject({ ok: true, data: { issues: [{ key: 'CLSD-1' }, { key: 'KTG-2' }] } });
    expect(requestJira).toHaveBeenCalledTimes(3);
    expect(requestJira.mock.calls[2][0]).toContain('jql=project+in+%28%22CLSD%22%2C+%22KTG%22%29');
  });

  it('passes opaque page cursors through enhanced search without logging them', async () => {
    const token = 'cursor+/with?reserved=chars';
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: false, nextPageToken: token, issues: [issue('12', 'NOVA-12')] }));
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const first = await invoke('getIssuePage', { projectKeys: ['NOVA'] });
    expect(first).toMatchObject({ ok: true, data: { retrievalState: 'partial', hasMore: true, nextPageToken: token } });
    info.mockClear();
    requestJira.mockReset();
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: true, issues: [issue('12', 'NOVA-12'), issue('13', 'NOVA-13')] }));
    const second = await invoke('getIssuePage', { projectKeys: ['NOVA'], pageIndex: 1, nextPageToken: token, seenTokens: [token], seenIssueIds: ['12'] });
    expect(second).toMatchObject({ ok: true, data: { pageIndex: 1, retrievalState: 'complete', issues: [{ id: '13', key: 'NOVA-13' }] } });
    expect(requestJira.mock.calls[1][0]).toContain(`nextPageToken=${encodeURIComponent(token)}`);
    expect(info.mock.calls.flat().join(' ')).not.toContain(token);
    info.mockRestore();
  });

  it('stops repeated cursors and reports partial retrieval instead of looping', async () => {
    const token = 'cursor-a';
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: false, nextPageToken: token, issues: [issue('12', 'NOVA-12')] }));
    const result = await invoke('getIssuePage', { projectKeys: ['NOVA'], pageIndex: 1, nextPageToken: token, seenTokens: [token] });
    expect(result).toMatchObject({ ok: true, data: { retrievalState: 'partial', hasMore: false, nextPageToken: null, paginationWarning: 'REPEATED_TOKEN' } });
  });

  it('enforces the 20-page retrieval bound and reports a missing next cursor', async () => {
    const seenTokens = Array.from({ length: 19 }, (_, index) => `cursor-${index}`);
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: false, nextPageToken: 'cursor-19', issues: [] }));
    const bounded = await invoke('getIssuePage', { projectKeys: ['NOVA'], pageIndex: 19, nextPageToken: 'cursor-18', seenTokens });
    expect(bounded).toMatchObject({ ok: true, data: { retrievalState: 'partial', hasMore: false, paginationWarning: 'PAGE_LIMIT_REACHED' } });

    requestJira.mockReset();
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: false, issues: [] }));
    const missing = await invoke('getIssuePage', { projectKeys: ['NOVA'] });
    expect(missing).toMatchObject({ ok: true, data: { retrievalState: 'partial', hasMore: false, paginationWarning: 'MISSING_NEXT_PAGE_TOKEN' } });
  });

  it('classifies legacy endpoint removal and malformed enhanced responses', async () => {
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({}, 410));
    const removed = await invoke('getIssuePage', { projectKeys: ['NOVA'] });
    expect(removed).toMatchObject({ ok: false, error: { code: 'JIRA_ENDPOINT_REMOVED' } });
    requestJira.mockReset();
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ issues: [] }));
    const malformed = await invoke('getIssuePage', { projectKeys: ['NOVA'] });
    expect(malformed).toMatchObject({ ok: false, error: { code: 'JIRA_RESPONSE_INVALID' } });
  });

  it('rejects invalid cursors before querying Jira', async () => {
    const result = await invoke('getIssuePage', { projectKeys: ['NOVA'], pageIndex: 1, nextPageToken: 'forged', seenTokens: [] });
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_PAGE_TOKEN' } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('runs bounded live analysis as the Jira user and preserves only verified blocking direction', async () => {
    const blockedBy = { name: 'Blocks' };
    const first = issue('51', 'NOVA-51');
    first.fields.timeoriginalestimate = 28800;
    first.fields.issuelinks = [
      { type: blockedBy, outwardIssue: { key: 'NOVA-52', fields: { summary: 'Target' } } },
      { type: blockedBy, inwardIssue: { key: 'NOVA-53', fields: { summary: 'Source' } } },
      { type: { name: 'Relates' }, outwardIssue: { key: 'NOVA-54' } },
    ];
    const second = issue('52', 'NOVA-52'); second.fields.timeoriginalestimate = 57600;
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: true, issues: [first, second] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 42, deadline: null, durationAssumptions: [] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ state: 'invalid-input', retrieval: { state: 'complete', issueCount: 2, pageCount: 1 }, graph: { nodeCount: 2, edgeCount: 2, unrelatedLinkCount: 1, missingNodes: ['NOVA-53'] }, monteCarlo: null });
    expect(result.data.cpm).toBeNull();
    expect(result.data.validationIssues.some((item: { code: string }) => item.code === 'MISSING_ENDPOINT')).toBe(true);
    expect(requestJira).toHaveBeenCalledTimes(2);
    expect(requestJira.mock.calls[0][0]).toContain('/project/NOVA');
    expect(requestJira.mock.calls[1][0]).toContain('/rest/api/3/search/jql?');
    expect(requestJira.mock.calls[1][0]).toContain('fields=summary%2Cstatus');
  });

  it('returns a seeded full analysis only when authorized Jira issues have complete estimates and links', async () => {
    // Three business days must still fit before the fixed deadline, whatever day the suite runs.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T09:00:00.000Z') });
    const first = issue('71', 'NOVA-71'); first.fields.timeoriginalestimate = 28800;
    first.fields.issuelinks = [{ type: { name: 'Blocks' }, outwardIssue: { key: 'NOVA-72', fields: { summary: 'Second task' } } }];
    const second = issue('72', 'NOVA-72'); second.fields.timeoriginalestimate = 57600;
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: true, issues: [first, second] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 77, deadline: '2026-12-18T23:59:59.000Z', durationAssumptions: [] });
    expect(result).toMatchObject({ ok: true, data: { state: 'complete', retrieval: { issueCount: 2, pageCount: 1, state: 'complete' }, graph: { nodeCount: 2, edgeCount: 1 }, cpm: { state: 'computed', projectDurationDays: 3, deadlineMet: true }, monteCarlo: { state: 'computed', seed: 77, runCount: 1000, completionDays: { p50Days: 3, p80Days: 3, p95Days: 3 } } } });
    expect(result.data.evidence.dependencies[0]).toMatchObject({ predecessor: 'NOVA-71', successor: 'NOVA-72', relation: 'blocks' });
    expect(result.data.evidence.issues.map((item: { durationSource: string }) => item.durationSource)).toEqual(['jira-original-estimate', 'jira-original-estimate']);
    expect(requestJira.mock.calls[1][0]).toContain('timeoriginalestimate');
  });

  it('paginates the full analysis dataset and deduplicates repeated Jira issue IDs across pages', async () => {
    const first = issue('81', 'NOVA-81'); first.fields.timeoriginalestimate = 28800;
    const second = issue('82', 'NOVA-82'); second.fields.timeoriginalestimate = 57600;
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: false, nextPageToken: 'page-token-2', issues: [first] }))
      .mockResolvedValueOnce(response({ isLast: true, issues: [first, second] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 9, durationAssumptions: [] });
    expect(result).toMatchObject({ ok: true, data: { state: 'complete', retrieval: { state: 'complete', issueCount: 2, pageCount: 2 }, graph: { nodeCount: 2 } } });
    expect(result.data.evidence.issues.map((item: { id: string }) => item.id)).toEqual(['81', '82']);
    expect(requestJira).toHaveBeenCalledTimes(3);
    expect(requestJira.mock.calls[2][0]).toContain('nextPageToken=page-token-2');
  });

  it('uses an explicit validated human duration assumption without persisting it', async () => {
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [issue('91', 'NOVA-91')] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 19, durationAssumptions: [{ issueKey: 'NOVA-91', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 }] });
    expect(result).toMatchObject({ ok: true, data: { state: 'complete', cpm: { state: 'computed', projectDurationDays: 2 }, monteCarlo: { state: 'computed', runCount: 1000 } } });
    expect(result.data.evidence.issues[0]).toMatchObject({ durationSource: 'human-estimate', durationDays: { optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 }, durationAssumptionId: 'user-estimate:NOVA-91' });
  });

  it('fails closed on an out-of-scope issue in a Jira search response', async () => {
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: true, issues: [issue('1', 'OTHER-1')] }));
    expect(await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1 })).toMatchObject({
      ok: false, error: { code: 'JIRA_RESPONSE_INVALID' },
    });
  });

  it('rejects unreadable dependency data rather than omitting potential blockers', async () => {
    const row = issue('1', 'NOVA-1');
    row.fields.issuelinks = [null];
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [row] }));
    expect(await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1 })).toMatchObject({
      ok: false, error: { code: 'JIRA_RESPONSE_INVALID' },
    });
  });

  it('rejects missing or malformed Jira labels instead of treating them as empty write evidence', async () => {
    const adapter = new ForgeJiraExecutionAdapter();
    for (const labels of [undefined, ['valid-label', { invalid: 'value' }]]) {
      requestJira.mockResolvedValueOnce(response({ key: 'TGEXEC-1', id: '123', fields: {
        project: { id: '555', key: 'TGEXEC' }, updated: '2026-12-14T09:00:00.000Z', labels,
      } }));
      await expect(adapter.readIssueAsUser({ tenantId: 'tenant', accountId: 'user' }, 'TGEXEC-1'))
        .rejects.toMatchObject({ code: 'JIRA_RESPONSE_INVALID' });
    }
    expect(requestJira).toHaveBeenCalledTimes(2);
  });

  it('checks the mutation lease again after edit metadata and before submitting the Jira write', async () => {
    vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', 'on'); vi.stubEnv('TEAMGUARD_ACCEPTANCE_ISSUE', 'TGEXEC-5:7005');
    const adapter = new DevelopmentOnlyJiraExecutionAdapter();
    requestJira.mockResolvedValueOnce(response({ fields: { labels: { operations: ['add'] } } }));
    const check = vi.fn(async () => { throw new Error('fixture authorization expired'); });
    try {
      await expect(adapter.addLabelAsUser({ tenantId: 'tenant', accountId: 'user' }, 'TGEXEC-5', 'teamguard-deferral-candidate', check))
        .rejects.toThrow('fixture authorization expired');
    } finally { vi.unstubAllEnvs(); }
    expect(check).toHaveBeenCalledTimes(1);
    expect(requestJira.mock.calls.map(([path]) => String(path))).toEqual(['/rest/api/3/issue/TGEXEC-5/editmeta']);
  });

  it('keeps real Jira dispatch disabled by default even when supplied a local reservation callback', async () => {
    vi.stubEnv('TEAMGUARD_FENCED_DISPATCH', '');
    const adapter = new DevelopmentOnlyJiraExecutionAdapter();
    try {
      await expect(adapter.addLabelAsUser({ tenantId: 'tenant', accountId: 'user' }, 'TGEXEC-1', 'teamguard-deferral-candidate', async () => Date.now() + 500))
        .rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
      expect(requestJira).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it('rechecks the reservation expiry at the final HTTP boundary', async () => {
    const adapter = new ForgeJiraExecutionAdapter();
    requestJira.mockResolvedValueOnce(response({ fields: { labels: { operations: ['add'] } } }));
    await expect(adapter.addLabelAsUser({ tenantId: 'tenant', accountId: 'user' }, 'TGEXEC-1', 'teamguard-deferral-candidate', async () => Date.now()))
      .rejects.toMatchObject({ code: 'DECISION_EXPIRED' });
    expect(requestJira.mock.calls.map(([path]) => String(path))).toEqual(['/rest/api/3/issue/TGEXEC-1/editmeta']);
  });

  it('stops slow Jira pagination and suppresses full forecasts and receipts', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const row = issue('1', 'NOVA-1');
    row.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockImplementationOnce(async () => {
      clock.mockReturnValue(10_001);
      return response({ isLast: false, nextPageToken: 'later', issues: [row] });
    });
    try {
      const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1, phase3b: { mode: 'receipt' } });
      expect(result).toMatchObject({ ok: true, data: { state: 'partial', retrieval: { warning: 'RETRIEVAL_BUDGET_EXHAUSTED' },
        cpm: null, monteCarlo: null, phase3b: { state: 'unavailable', result: null } } });
      expect(requestJira).toHaveBeenCalledTimes(2);
    } finally { clock.mockRestore(); }
  });

  it('rejects an over-limit Jira dependency payload without returning a forecast', async () => {
    const row = issue('1', 'NOVA-1');
    row.fields.issuelinks = Array.from({ length: 12_001 }, () => ({ type: { name: 'Blocks' }, outwardIssue: { key: 'NOVA-2' } }));
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [row] }));
    expect(await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1 })).toMatchObject({
      ok: false, error: { code: 'ANALYSIS_GRAPH_LIMIT' },
    });
  });

  it('rejects an oversized analysis response with a bounded error', async () => {
    const row = issue('1', 'NOVA-1');
    row.fields.summary = 'Oversized fixture '.repeat(150_000);
    row.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [row] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1 });
    expect(result).toMatchObject({ ok: false, error: { code: 'ANALYSIS_RESPONSE_LIMIT' } });
    expect(JSON.stringify(result).length).toBeLessThan(512);
  });

  it('rejects malformed nested analysis options before reading Jira', async () => {
    const core = { projectKeys: ['NOVA'], seed: 314159 };
    const request = { scopeClassifications: { 'NOVA-1': 'mandatory' }, interventions: [] };
    for (const input of [
      { phase4a: { mode: 'optimize', request: { ...request, interventions: [5] } } },
      { phase4a: { mode: 'optimize', request: { ...request, scopeClassifications: [] } } },
      { phase4a: { mode: 'optimize', request: { ...request, costEvidence: { currency: 'USD', amount: 1, rationale: null } } } },
    ]) {
      expect(await invoke('runDecisionAnalysis', { ...core, ...input })).toMatchObject({ ok: false, error: { code: 'INVALID_DECISION_REQUEST' } });
    }
    for (const phase3b of [[], { mode: 'chaos', assumptions: [] }, { mode: 'feasibility', availableDeadlineDays: 'ten' }]) {
      expect(await invoke('runDecisionAnalysis', { ...core, phase3b })).toMatchObject({ ok: false, error: { code: 'INVALID_ANALYSIS' } });
    }
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('evaluates Phase 4A proposals from one authorized asUser snapshot without Jira writes', async () => {
    const planned = issue('151', 'NOVA-151'); planned.fields.timeoriginalestimate = 57600;
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [planned] }));
    const phase4a = { mode: 'optimize', request: { schemaVersion: '1.0.0', seed: 314159, retrievalState: 'complete', scopeClassifications: { 'NOVA-151': 'mandatory' }, interventions: [{ kind: 'reduce-duration', issueKey: 'NOVA-151', days: 0.5, rationale: 'Explicit review estimate' }], maxOvertimeDays: 0, deadlinePriority: 0.5, scopePriority: 0.3, utility: { deadlineSuccess: 1, completionDayPenalty: 0.1, retainedIssue: 0.1 }, policy: { schemaVersion: '1.0.0', minDeadlineProbability: null, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false } } };
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 314159, durationAssumptions: [], phase4a });
    expect(result).toMatchObject({ ok: true, data: { phase4a: { state: 'complete' } } });
    expect(result.data.phase4a.result.runCount).toBe(1000);
    expect(result.data.phase4a.result.evaluated).toBe(2);
    expect(result.data.phase4a.result.pareto.some((plan: any) => plan.policy.outcome === 'REQUIRE_APPROVAL')).toBe(true);
    expect(result.data.phase4a.result.evidence.hashKind).toContain('not a digital signature');
    expect(result.data.phase4a.result.evidence.proposalDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.data.phase4a.result.evidence.informationDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.data.phase4a.result.information).toHaveProperty('unconstrained');
    expect(result.data.phase4a.result.information).toHaveProperty('actionable');
    expect(requestJira).toHaveBeenCalledTimes(2);
    expect(requestJira.mock.calls.every((call: any[]) => String(call[0]).includes('/rest/api/3/project/') || String(call[0]).includes('/rest/api/3/search/jql?'))).toBe(true);
  });

  it('uses the deferred plan completion draws in hosted resolver valuation and keeps samples private', async () => {
    // Freeze only the UTC date so the computation budget still uses real time.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T09:00:00.000Z') });
    try {
      const optional = issue('1', 'NOVA-1');
      const required = issue('2', 'NOVA-2');
      required.fields.timeoriginalestimate = 28800;
      requestJira.mockResolvedValueOnce(response({ key: 'NOVA' }))
        .mockResolvedValueOnce(response({ isLast: true, issues: [optional, required] }));
      const result = await invoke('runDecisionAnalysis', {
        projectKeys: ['NOVA'], seed: 314159, deadline: '2026-12-15T23:59:59.000Z',
        durationAssumptions: [{ issueKey: 'NOVA-1', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 3 }],
        phase4a: { mode: 'optimize', request: {
          schemaVersion: '1.0.0', seed: 314159, scopeClassifications: { 'NOVA-1': 'optional', 'NOVA-2': 'mandatory' },
          interventions: [], maxOvertimeDays: 0, deadlinePriority: .5, scopePriority: .3,
          utility: { deadlineSuccess: 1, completionDayPenalty: 0, retainedIssue: .4 },
          policy: { schemaVersion: '1.0.0', minDeadlineProbability: null, protectMandatoryScope: true,
            maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false },
        } },
      });
      expect(result.ok).toBe(true);
      const { information, evaluatedPlans } = result.data.phase4a.result;
      const [baseline, defer] = evaluatedPlans;
      expect(defer.outcome.deadlineProbability).toBe(1);
      expect(baseline.outcome.deadlineProbability).toBeGreaterThan(0);
      expect(baseline.outcome.deadlineProbability).toBeLessThan(.6);
      // Deferral pays 1.4 every time. Keeping both issues pays 1.8 on success
      // and 0.8 on failure, so perfect information adds 0.4 on success only.
      const oracle = .4 * baseline.outcome.deadlineProbability;
      expect(information.actionable.bestCurrentAlternatives).toEqual([defer.id, defer.id]);
      expect(information.actionable.evpi).toBeCloseTo(oracle, 10);
      expect(information.unconstrained.evpi).toBeCloseTo(oracle, 10);
      expect(JSON.stringify(result.data.phase4a.result)).not.toContain('"completionDays"');
      expect(requestJira).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains an admissible plan for draw-level value even when summary Pareto ranking prunes it', async () => {
    const seed = 314159;
    const fixed = issue('1', 'AUD-1');
    fixed.fields.timeoriginalestimate = 3 * 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'AUD' }))
      .mockResolvedValueOnce(response({ isLast: true, issues: [fixed, issue('2', 'AUD-2')] }));
    const result = await invoke('runDecisionAnalysis', {
      projectKeys: ['AUD'], seed, deadline: null,
      durationAssumptions: [{ issueKey: 'AUD-2', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 5 }],
      phase4a: { mode: 'optimize', request: {
        schemaVersion: '1.0.0', seed, scopeClassifications: { 'AUD-1': 'mandatory', 'AUD-2': 'mandatory' },
        interventions: ['AUD-1', 'AUD-2'].map(issueKey => ({ kind: 'reduce-duration', issueKey, days: 1, rationale: 'Separate synthetic schedule interventions' })),
        maxOvertimeDays: 0, deadlinePriority: .5, scopePriority: .3,
        utility: { deadlineSuccess: 0, completionDayPenalty: 1, retainedIssue: 0 },
        policy: { schemaVersion: '1.0.0', minDeadlineProbability: null, protectMandatoryScope: true,
          maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'dual', requireCompleteEvidence: true, requireVerifiedReceipt: false },
      } },
    });
    expect(result.ok).toBe(true);
    const data = result.data.phase4a.result;
    expect(data.policyFrontier.plans.map((plan: { id: string }) => plan.id)).toEqual(['proposal-01']);
    expect(data.policyRecommendation).toMatchObject({ id: 'proposal-01', outcome: 'REQUIRE_DUAL_APPROVAL', requiresHumanApproval: true });
    expect(data.evaluatedPlans).toHaveLength(3);
    expect(data.evaluatedPlans.every((plan: { policy: { outcome: string } }) => plan.policy.outcome === 'REQUIRE_DUAL_APPROVAL')).toBe(true);

    // Use the paired input draws only. The schedule/payoff oracle below does
    // not use the optimizer's schedule or the estimator's action selection.
    const input: Parameters<typeof sampleInformationIssueDurations>[0] = { durationsByIssue: {
      'AUD-2': { kind: 'triangular', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 5,
        source: 'human-estimate', assumptionId: 'fixture' },
    } };
    const signal = sampleInformationIssueDurations(input, seed, ['AUD-2'], {})['AUD-2'];
    const schedules = Array.from(signal, uncertain => [
      Math.max(3, uncertain), Math.max(2, uncertain), Math.max(3, uncertain - 1),
    ]);
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const oracle = Math.min(...[0, 1, 2].map(column => mean(schedules.map(row => row[column]))))
      - mean(schedules.map(row => Math.min(...row)));
    expect(oracle).toBeGreaterThan(0);
    expect(data.information.actionable).toMatchObject({ state: 'computed', bestCurrentAlternatives: ['proposal-01', 'proposal-01'] });
    expect(data.information.actionable.evpi).toBeCloseTo(oracle, 10);
    expect(data.information.unconstrained.evpi).toBeCloseTo(oracle, 10);
    const evppi = data.information.actionable.issueEVPPI.find((row: { issueKey: string }) => row.issueKey === 'AUD-2').evppi;
    expect(evppi).toBeGreaterThan(0);
    expect(evppi).toBeLessThanOrEqual(oracle + 1e-12);
    expect(requestJira).toHaveBeenCalledTimes(2);
  });

  it('reports undefined actionable value for a complete empty policy set and withholds it on partial search', async () => {
    const seed = 314159;
    const issues = Array.from({ length: 5 }, (_, index) => {
      const row = issue(String(index + 1), `AUD-${index + 1}`);
      row.fields.timeoriginalestimate = 28800;
      return row;
    });
    requestJira.mockResolvedValueOnce(response({ key: 'AUD' })).mockResolvedValueOnce(response({ isLast: true, issues }))
      .mockResolvedValueOnce(response({ key: 'AUD' })).mockResolvedValueOnce(response({ isLast: true, issues }));
    const run = (classification: string) => invoke('runDecisionAnalysis', {
      projectKeys: ['AUD'], seed, deadline: null, durationAssumptions: [],
      phase4a: { mode: 'optimize', request: {
        schemaVersion: '1.0.0', seed, scopeClassifications: Object.fromEntries(issues.map(row => [row.key, classification])),
        interventions: [], maxOvertimeDays: 0, deadlinePriority: .5, scopePriority: .3,
        utility: { deadlineSuccess: 0, completionDayPenalty: 1, retainedIssue: 0 },
        policy: { schemaVersion: '1.0.0', minDeadlineProbability: null, protectMandatoryScope: true,
          maxOvertimeDays: 0, maxCostExposure: 0, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false },
      } },
    });
    expect(await run('mandatory')).toMatchObject({ ok: true, data: { phase4a: { result: {
      policyRecommendation: null, policyFrontier: { state: 'no-admissible-alternative', plans: [] },
      information: { state: 'no-admissible-alternative', actionable: { evpi: null } },
    } } } });
    expect(await run('optional')).toMatchObject({ ok: true, data: { phase4a: { result: {
      policyRecommendation: null, policyFrontier: { state: 'partial' },
      information: { state: 'unavailable', reason: expect.stringContaining('partial') },
    } } } });
  });

  it('rejects Phase 4A assumptions that reference an issue outside current authorized retrieval', async () => {
    const planned = issue('152', 'NOVA-152'); planned.fields.timeoriginalestimate = 57600;
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [planned] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1, durationAssumptions: [], phase4a: { mode: 'optimize', request: { scopeClassifications: { 'NOVA-152': 'mandatory' }, interventions: [{ kind: 'reduce-duration', issueKey: 'OTHER-1', days: 1, rationale: 'unauthorized' }] } } });
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_DECISION_REQUEST' } });
  });

  it('runs Phase 3B through the authorized read-only resolver and verifies an exported receipt against current project access', async () => {
    const planned = issue('101', 'NOVA-101'); planned.fields.timeoriginalestimate = 57600;
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [planned] }));
    const created = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 314159, durationAssumptions: [], phase3b: { mode: 'receipt' } });
    expect(created).toMatchObject({ ok: true, data: { phase3b: { mode: 'receipt', state: 'complete', result: { schemaVersion: '1.0.0', engineVersion: 'king-quant-3b.1.0.1' } } } });
    expect(JSON.stringify(created.data.phase3b.result)).not.toContain('Sanitized issue');
    expect(requestJira).toHaveBeenCalledTimes(2);
    const receipt = created.data.phase3b.result;
    requestJira.mockReset().mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [planned] }));
    const checked = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 314159, durationAssumptions: [], phase3b: { mode: 'receipt', receipt } });
    expect(checked.data.phase3b).toMatchObject({ mode: 'receipt', state: 'complete', result: null, verification: { status: 'verified' } });
    expect(requestJira).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed and oversized math receipts before making Jira requests', async () => {
    const malformed = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1, phase3b: { mode: 'receipt', receipt: '{not json' } });
    const oversized = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1, phase3b: { mode: 'receipt', receipt: { data: 'x'.repeat(512 * 1024) } } });
    expect(malformed).toMatchObject({ ok: false, error: { code: 'INVALID_RECEIPT' } });
    expect(oversized).toMatchObject({ ok: false, error: { code: 'INVALID_RECEIPT' } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('returns explicit unsupported-version status for a pasted receipt after live authorization checks', async () => {
    const planned = issue('103', 'NOVA-103'); planned.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [planned] }));
    const created = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1, durationAssumptions: [], phase3b: { mode: 'receipt' } });
    const receipt = structuredClone(created.data.phase3b.result); receipt.algorithmVersion = 'future-version';
    requestJira.mockReset().mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [planned] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1, durationAssumptions: [], phase3b: { mode: 'receipt', receipt } });
    expect(result).toMatchObject({ ok: true, data: { phase3b: { state: 'unsupported-version', verification: { status: 'unsupported-version' } } } });
    expect(requestJira).toHaveBeenCalledTimes(2);
  });

  it('does not accept duration assumptions outside the freshly authorized issue retrieval', async () => {
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [issue('102', 'NOVA-102')] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 1, durationAssumptions: [{ issueKey: 'OTHER-9', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 3 }] });
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_ANALYSIS' } });
  });

  it('binds explicit O/M/P overrides to authorized issues while preserving Jira original estimates', async () => {
    const estimated = issue('201', 'TGEXEC-1'); estimated.fields.timeoriginalestimate = 57600;
    const missing = issue('202', 'TGEXEC-2');
    requestJira.mockResolvedValueOnce(response({ key: 'TGEXEC' })).mockResolvedValueOnce(response({ isLast: true, issues: [estimated, missing] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['TGEXEC'], seed: 314159, deadline: null, durationAssumptions: [
      { issueKey: 'TGEXEC-1', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 },
      { issueKey: 'TGEXEC-2', optimisticDays: 2, mostLikelyDays: 3, pessimisticDays: 5 },
    ] });
    expect(result).toMatchObject({ ok: true, data: { state: 'complete', monteCarlo: { runCount: 1000, deadlineSuccessProbability: null }, evidence: { issues: [
      { key: 'TGEXEC-1', estimateSeconds: 57600, durationSource: 'human-estimate', durationDays: { optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 } },
      { key: 'TGEXEC-2', durationSource: 'human-estimate', durationDays: { optimisticDays: 2, mostLikelyDays: 3, pessimisticDays: 5 } },
    ] } } });
    expect(requestJira.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
  });

  it('rejects malformed O/M/P server inputs before Jira access', async () => {
    for (const values of [[NaN, 1, 2], [Infinity, 1, 2], [-1, 1, 2], [0, 1, 3651], [3, 2, 4], [1, 5, 4], [1, undefined, 4]]) {
      const result = await invoke('runDecisionAnalysis', { projectKeys: ['TGEXEC'], seed: 1, durationAssumptions: [{ issueKey: 'TGEXEC-1', optimisticDays: values[0], mostLikelyDays: values[1], pessimisticDays: values[2] }] });
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_ANALYSIS' } });
    }
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('recomputes and verifies an overridden receipt without a Jira write, and rejects tampering', async () => {
    const item = issue('201', 'TGEXEC-1'); item.fields.timeoriginalestimate = 57600;
    const read = () => requestJira.mockResolvedValueOnce(response({ key: 'TGEXEC' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    read();
    const created = await invoke('runDecisionAnalysis', { projectKeys: ['TGEXEC'], seed: 314159, durationAssumptions: [{ issueKey: 'TGEXEC-1', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 }], phase3b: { mode: 'receipt' } });
    expect(created).toMatchObject({ ok: true, data: { phase3b: { state: 'complete' } } });
    const receipt = created.data.phase3b.result;
    requestJira.mockReset(); read();
    expect(await invoke('runDecisionAnalysis', { projectKeys: ['TGEXEC'], seed: 0, durationAssumptions: [], phase3b: { mode: 'receipt', receipt } })).toMatchObject({ ok: true, data: { phase3b: { verification: { status: 'verified' } } } });
    requestJira.mockReset(); read();
    const tampered = { ...receipt, mathematicalResultHash: '0'.repeat(64) };
    expect(await invoke('runDecisionAnalysis', { projectKeys: ['TGEXEC'], seed: 0, durationAssumptions: [], phase3b: { mode: 'receipt', receipt: tampered } })).toMatchObject({ ok: true, data: { phase3b: { verification: { status: 'tampered' } } } });
    expect(requestJira.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
  });

  it('rejects invalid seeds and validates tenant and project access before live analysis', async () => {
    const invalid = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: -1, durationAssumptions: [] });
    expect(invalid).toMatchObject({ ok: false, error: { code: 'INVALID_ANALYSIS' } });
    const invalidDeadline = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 5, deadline: '2026-02-30T23:59:59.000Z', durationAssumptions: [] });
    expect(invalidDeadline).toMatchObject({ ok: false, error: { code: 'INVALID_ANALYSIS' } });
    expect(requestJira).not.toHaveBeenCalled();
    const noTenant = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 5, durationAssumptions: [] }, {});
    expect(noTenant).toMatchObject({ ok: false, error: { code: 'CONTEXT_UNAVAILABLE' } });
    expect(requestJira).not.toHaveBeenCalled();
    requestJira.mockResolvedValueOnce(response({}, 403));
    const denied = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 5, durationAssumptions: [] });
    expect(denied).toMatchObject({ ok: false, error: { code: 'PROJECT_ACCESS_DENIED' } });
    expect(requestJira).toHaveBeenCalledTimes(1);
  });

  it('keeps bounded multi-page live retrieval partial and suppresses a complete forecast', async () => {
    const first = issue('61', 'NOVA-61'); first.fields.timeoriginalestimate = 28800;
    requestJira
      .mockResolvedValueOnce(response({ key: 'NOVA' }))
      .mockResolvedValueOnce(response({ isLast: false, nextPageToken: 'opaque-page-2', issues: [first] }))
      .mockResolvedValueOnce(response({ isLast: false, nextPageToken: 'opaque-page-2', issues: [] }));
    const result = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 8, durationAssumptions: [] });
    expect(result).toMatchObject({ ok: true, data: { state: 'partial', retrieval: { state: 'partial', issueCount: 1, pageCount: 2, warning: 'REPEATED_TOKEN' }, cpm: null, monteCarlo: null } });
    expect(requestJira).toHaveBeenCalledTimes(3);
  });
});

describe('read-only Rovo action', () => {
  beforeEach(() => requestJira.mockReset());
  const trusted = { principal: { accountId: 'user-a' }, installation: { contexts: [{ cloudId: 'tenant-a' }] } };
  const input = { projectKey: 'NOVA', seed: 77, context: { cloudId: 'tenant-a' } };
  const assumption = (issueKey: string, optimisticDays: number, mostLikelyDays: number, pessimisticDays: number) =>
    ({ issueKey, optimisticDays, mostLikelyDays, pessimisticDays });
  const readSandbox = (items: ReturnType<typeof issue>[]) =>
    requestJira.mockResolvedValueOnce(response({ key: 'TGEXEC' })).mockResolvedValueOnce(response({ isLast: true, issues: items }));
  const sandboxIssues = () => [2, 3, 2, 1].map((days, index) => {
    const number = index + 1;
    const item = issue(String(number), `TGEXEC-${number}`);
    item.fields.timeoriginalestimate = days * 28800;
    if (number === 1 || number === 2) {
      item.fields.issuelinks = [{ type: { name: 'Blocks' }, outwardIssue: { key: number === 1 ? 'TGEXEC-2' : 'TGEXEC-4' } }];
    }
    return item;
  });

  it('accepts documented native direct inputs with platform metadata and a project key alone', async () => {
    const item = issue('71', 'KTG-1'); item.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'KTG' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    const result = await explainDecision({ projectKey: 'KTG', context: { cloudId: 'tenant-a', moduleKey: 'teamguard-explain-decision', jira: { projectKey: 'KTG' } } }, trusted);
    expect(result).toMatchObject({ live: true, projectKey: 'KTG', graph: { nodeCount: 1 }, methodology: { seed: 314159, runCount: 1000 } });
    expect(requestJira.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
  });

  it('accepts the supplied UTC second-precision deadline and preserves Decision Lab math parity', async () => {
    const item = issue('71', 'KTG-1'); item.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'KTG' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    const rovo = await explainDecision({ projectKey: 'KTG', seed: 314159, deadline: '2026-12-17T17:00:00Z' }, trusted);
    requestJira.mockResolvedValueOnce(response({ key: 'KTG' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    const ui = await invoke('runDecisionAnalysis', { projectKeys: ['KTG'], seed: 314159, deadline: '2026-12-17T17:00:00.000Z', durationAssumptions: [] });
    expect(rovo).toMatchObject({ live: true, cpm: { state: 'computed' }, methodology: { seed: 314159, runCount: 1000 } });
    if (!('cpm' in rovo)) throw new Error('Rovo analysis did not return computed evidence');
    expect(rovo.cpm.projectDurationDays).toBe(ui.data.cpm.projectDurationDays);
    expect(rovo.monteCarlo.completionDays).toEqual(ui.data.monteCarlo.completionDays);
    expect(rovo.monteCarlo.deadlineSuccessProbability).toBe(percentText(ui.data.monteCarlo.deadlineSuccessProbability));
  });

  it('rejects unsupported envelopes, unknown fields, malformed context and invalid optional values', async () => {
    expect(await explainDecision({ inputs: { projectKey: 'KTG' } }, trusted)).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD', diagnostic: { unknownFieldCount: 1, hasInputsEnvelope: true, hasPayloadEnvelope: false } });
    expect(await explainDecision('KTG', trusted)).toMatchObject({ code: 'INVALID_INPUT_SHAPE', diagnostic: { payloadKind: 'string' } });
    expect(await explainDecision({ projectKey: 'KTG', context: 'tenant-a' }, trusted)).toMatchObject({ code: 'INVALID_PLATFORM_CONTEXT' });
    expect(await explainDecision({ projectKey: 'KTG', seed: '314159' }, trusted)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await explainDecision({ projectKey: 'KTG', deadline: '' }, trusted)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await explainDecision({ projectKey: 'KTG', deadline: '2026-02-30T17:00:00Z' }, trusted)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await verifyDecisionReceipt({ projectKey: 'KTG', seed: 1, receiptJson: '{}', extra: true }, trusted)).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD', diagnostic: { unknownFieldCount: 1 } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('classifies recognized misplaced metadata without accepting or revealing unknown fields', async () => {
    const misplaced = await explainDecision({ projectKey: 'KTG', moduleKey: 'private-value' }, trusted);
    expect(misplaced).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD', diagnostic: { unknownFieldCount: 1, fieldCategories: ['documented-context-member-at-top-level'] } });
    expect(JSON.stringify(misplaced)).not.toContain('private-value');
    const arbitrary = await explainDecision({ projectKey: 'KTG', 'private-field': 'private-value' }, trusted);
    expect(arbitrary).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD', diagnostic: { unknownFieldCount: 1, fieldCategories: ['other'] } });
    expect(JSON.stringify(arbitrary)).not.toContain('private-field');
    const receipt = await verifyDecisionReceipt({ projectKey: 'KTG', seed: 1, receiptJson: '{}', inputs: { projectKey: 'KTG' } }, trusted);
    expect(receipt).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD', diagnostic: { unknownFieldCount: 1, fieldCategories: ['input-envelope'] } });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('ignores observed orgId metadata without reading or logging its value', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const item = issue('71', 'TGEXEC-1'); item.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'TGEXEC' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    const result = await explainDecision({ projectKey: 'TGEXEC', orgId: { secret: 'sensitive-value' } }, trusted);
    expect(result).toMatchObject({ live: true, projectKey: 'TGEXEC', graph: { nodeCount: 1 } });
    expect(JSON.stringify(result)).not.toContain('sensitive-value');
    expect(warning).not.toHaveBeenCalled();
    expect(requestJira).toHaveBeenCalledTimes(2);
    expect(requestJira.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
    warning.mockRestore();
  });

  it('keeps orgId outside authorization and rejects additional unknown fields', async () => {
    expect(await explainDecision({ projectKey: 'TGEXEC', orgId: 'forged' }, {})).toMatchObject({ code: 'CONTEXT_UNAVAILABLE' });
    expect(await explainDecision({ projectKey: 'TGEXEC', orgId: 'forged', execute: true }, trusted)).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD' });
    expect(requestJira).not.toHaveBeenCalled();
    requestJira.mockResolvedValue(response({}, 403));
    expect(await explainDecision({ projectKey: 'TGEXEC', orgId: 'forged' }, trusted)).toMatchObject({ code: 'PROJECT_ACCESS_DENIED' });
    expect(requestJira).toHaveBeenCalledTimes(1);
  });

  it('reports insufficient estimate evidence without a fabricated forecast', async () => {
    requestJira.mockResolvedValueOnce(response({ key: 'KTG' })).mockResolvedValueOnce(response({ isLast: true, issues: [issue('71', 'KTG-1')] }));
    const result = await explainDecision({ projectKey: 'KTG' }, trusted);
    expect(result).toMatchObject({ live: true, state: 'insufficient-evidence', missingEstimateIssueKeys: ['KTG-1'], missingEstimateCount: 1,
      validationCodes: ['MISSING_DURATION'], nextStep: expect.stringContaining('Ask for complete duration assumptions'), monteCarlo: { state: 'unavailable' } });
    if (!('monteCarlo' in result)) throw new Error('Rovo analysis did not return evidence state');
    expect(result.monteCarlo.completionDays).toBeUndefined();
  });

  it('fills a missing issue duration from one user assumption and retains Jira estimates for other issues', async () => {
    const items = sandboxIssues();
    delete items[0].fields.timeoriginalestimate;
    readSandbox(items);
    const result = await explainDecision({ projectKey: 'TGEXEC', durationAssumptionsJson: JSON.stringify([assumption('TGEXEC-1', 0, 2, 4.5)]) }, trusted);
    expect(result).toMatchObject({ state: 'complete', live: true, missingEstimateCount: 0,
      cpm: { projectDurationDays: 6 }, methodology: { seed: 314159, runCount: 1000, deadline: null },
      monteCarlo: { deadlineSuccessProbability: null },
      appliedAssumptions: [{ ...assumption('TGEXEC-1', 0, 2, 4.5), source: 'human-estimate', assumptionId: 'user-estimate:TGEXEC-1' }] });
    expect(result).toMatchObject({ issues: expect.arrayContaining([
      expect.objectContaining({ key: 'TGEXEC-1', durationSource: 'human-estimate', jiraOriginalEstimateSeconds: null }),
      expect.objectContaining({ key: 'TGEXEC-2', durationSource: 'jira-original-estimate', jiraOriginalEstimateSeconds: 86400, modeledDurationDays: { optimisticDays: 3, mostLikelyDays: 3, pessimisticDays: 3 } }),
    ]) });
    expect(requestJira.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
  });

  it('reproduces the frozen TGEXEC uncertainty scenario in Rovo and Decision Lab and verifies the shared receipt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-14T09:00:00.000Z'));
      const assumptions = [assumption('TGEXEC-1', 1, 2, 4), assumption('TGEXEC-2', 2, 3, 5), assumption('TGEXEC-3', 1, 2, 4), assumption('TGEXEC-4', 1, 1, 3)];
      const liveInput = { projectKey: 'TGEXEC', seed: 314159, mode: 'receipt', durationAssumptionsJson: JSON.stringify(assumptions) };
      readSandbox(sandboxIssues());
      const first = await explainDecision(liveInput, trusted);
      readSandbox(sandboxIssues().reverse());
      const second = await explainDecision({ ...liveInput, durationAssumptionsJson: JSON.stringify([...assumptions].reverse()) }, trusted);
      readSandbox(sandboxIssues());
      const dashboard = await invoke('runDecisionAnalysis', { projectKeys: ['TGEXEC'], seed: 314159, deadline: null, durationAssumptions: assumptions, phase3b: { mode: 'receipt' } });
      const receipt = dashboard.data.phase3b.result;
      expect(first).toMatchObject({ state: 'complete', cpm: { projectDurationDays: 6, criticalPath: ['TGEXEC-1', 'TGEXEC-2', 'TGEXEC-4'] },
        monteCarlo: { resultHash: receipt.result.monteCarlo.resultHash, completionDays: { p50Days: 7.176132838018409, p80Days: 8.107286050631052, p95Days: 8.98251517054021 } },
        receipt: { digest: receipt.mathematicalResultHash, graphHash: receipt.graphSnapshotSha256 },
        issues: expect.arrayContaining([expect.objectContaining({ key: 'TGEXEC-1', durationSource: 'human-estimate', jiraOriginalEstimateSeconds: 57600 })]),
        appliedAssumptions: assumptions.map((item) => expect.objectContaining({ ...item, source: 'human-estimate' })),
      });
      // Timings are not part of receipt or analysis evidence returned for receipt mode.
      expect(second).toEqual(first);
      const verificationInput = { projectKey: 'TGEXEC', seed: 314159, receiptJson: JSON.stringify(receipt) };
      readSandbox(sandboxIssues());
      expect(await verifyDecisionReceipt(verificationInput, trusted)).toMatchObject({ state: 'verified', live: true });
      readSandbox(sandboxIssues());
      expect(await verifyDecisionReceipt({ ...verificationInput, receiptJson: JSON.stringify({ ...receipt, mathematicalResultHash: '0'.repeat(64) }) }, trusted))
        .toMatchObject({ state: 'tampered', live: true });
      expect(requestJira.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('rejects unsupported wrappers, incomplete assumptions, oversized input and out-of-scope keys before Jira', async () => {
    for (const malformed of [null, '', 'not JSON', ' '.repeat(16 * 1024 + 1), [assumption('TGEXEC-1', 1, 2, 3)],
      JSON.stringify({ issues: [] }), JSON.stringify([{ issueKey: 'TGEXEC-1', optimisticDays: 1 }]),
      JSON.stringify([{ ...assumption('TGEXEC-1', 1, 2, 3), unit: 'hours' }]),
      JSON.stringify([assumption('NOVA-1', 1, 2, 3)]),
      JSON.stringify(Array.from({ length: 51 }, (_, i) => assumption(`TGEXEC-${i + 1}`, 1, 2, 3)))]) {
      expect(await explainDecision({ projectKey: 'TGEXEC', durationAssumptionsJson: malformed }, trusted))
        .toMatchObject({ live: false, code: 'INVALID_DURATION_ASSUMPTIONS', message: expect.stringContaining('Clarify') });
    }
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('rejects ambiguous, nonfinite, negative, oversized, unordered or duplicate durations without Jira access', async () => {
    const valid = assumption('TGEXEC-1', 1, 2, 3);
    const invalid = [
      '[{"issueKey":"TGEXEC-1","optimisticDays":1,"mostLikelyDays":2,"pessimisticDays":1e999}]',
      ...[assumption('TGEXEC-1', -1, 2, 3), assumption('TGEXEC-1', 3, 2, 4), assumption('TGEXEC-1', 1, 3, 2), assumption('TGEXEC-1', 1, 2, 3651),
        { ...valid, optimisticDays: '1' }, { ...valid, pessimisticDays: null }].map((item) => JSON.stringify([item])),
      JSON.stringify([valid, valid]),
    ];
    for (const durationAssumptionsJson of invalid) {
      expect(await explainDecision({ projectKey: 'TGEXEC', durationAssumptionsJson }, trusted))
        .toMatchObject({ live: false, code: 'INVALID_ANALYSIS', message: expect.stringContaining('Confirm each issue key is unique') });
    }
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('rejects estimates for an issue missing from authorized search results and for a denied project', async () => {
    const action = { projectKey: 'TGEXEC', durationAssumptionsJson: JSON.stringify([assumption('TGEXEC-99', 1, 2, 3)]) };
    readSandbox(sandboxIssues());
    const unavailable = await explainDecision(action, trusted);
    expect(unavailable).toMatchObject({ live: false, code: 'INVALID_ANALYSIS', message: expect.stringContaining('authorized retrieval') });
    expect(unavailable).not.toHaveProperty('monteCarlo');
    requestJira.mockClear().mockResolvedValueOnce(response({}, 403));
    expect(await explainDecision(action, trusted)).toMatchObject({ live: false, code: 'PROJECT_ACCESS_DENIED' });
    expect(requestJira).toHaveBeenCalledTimes(1);
  });

  it('uses the authorized Jira resolver and deterministic engine without a write', async () => {
    const first = issue('71', 'NOVA-71'); first.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [first] }));
    const started = performance.now(); const heapBefore = process.memoryUsage().heapUsed;
    const result = await explainDecision(input, trusted);
    console.info('ROVO_LOCAL_BENCHMARK', JSON.stringify({ fixtureIssues: 1, elapsedMs: Number((performance.now() - started).toFixed(2)), heapDeltaBytes: process.memoryUsage().heapUsed - heapBefore, runtime: process.version, platform: process.platform, arch: process.arch, environment: 'local mocked Jira; not Forge runtime' }));
    expect(result).toMatchObject({ live: true, source: 'Jira asUser', projectKey: 'NOVA', retrieval: { state: 'complete', issueCount: 1 }, graph: { nodeCount: 1 }, methodology: { seed: 77, runCount: 1000 } });
    expect(result).toMatchObject({ issues: [{ id: '71', key: 'NOVA-71', projectKey: 'NOVA', durationSource: 'jira-original-estimate' }] });
    expect(requestJira).toHaveBeenCalledTimes(2);
    expect(requestJira.mock.calls.every(([, options]) => !options || options.method === 'GET')).toBe(true);
  });

  it('rejects forged context, malformed arguments and unauthorized projects before or during retrieval', async () => {
    expect(await explainDecision(input, { principal: { accountId: 'user-a' } })).toMatchObject({ code: 'CONTEXT_UNAVAILABLE' });
    expect(await explainDecision({ ...input, context: { cloudId: 'other' } }, trusted)).toMatchObject({ code: 'CONTEXT_UNAVAILABLE' });
    expect(await explainDecision({ ...input, projectKey: 'NOVA; DELETE' }, trusted)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await explainDecision({ ...input, functionKey: 'executeGovernanceProposal' }, trusted)).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD' });
    expect(requestJira).not.toHaveBeenCalled();
    requestJira.mockResolvedValue(response({}, 403));
    const denied = await explainDecision(input, trusted);
    expect(denied).toMatchObject({ live: false, code: 'PROJECT_ACCESS_DENIED' });
    expect(requestJira).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed or oversized receipt input before accessing Jira', async () => {
    expect(await verifyDecisionReceipt({ projectKey: 'NOVA', seed: 1, receiptJson: '{bad' }, trusted)).toMatchObject({ code: 'INVALID_RECEIPT' });
    expect(await verifyDecisionReceipt({ projectKey: 'NOVA', seed: 1, receiptJson: 'x'.repeat(65 * 1024) }, trusted)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('uses the existing mathematical verifier and rejects a tampered receipt', async () => {
    const item = issue('91', 'NOVA-91'); item.fields.timeoriginalestimate = 28800;
    requestJira.mockResolvedValue(response({ key: 'NOVA' }));
    requestJira.mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    const created = await invoke('runDecisionAnalysis', { projectKeys: ['NOVA'], seed: 7, durationAssumptions: [], phase3b: { mode: 'receipt' } });
    expect(created.data.phase3b.state).toBe('complete');
    const receiptJson = JSON.stringify(created.data.phase3b.result);
    requestJira.mockReset().mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    expect(await verifyDecisionReceipt({ projectKey: 'NOVA', seed: 7, receiptJson, orgId: 'ignored', context: { cloudId: 'tenant-a', moduleKey: 'teamguard-verify-receipt' } }, trusted)).toMatchObject({ state: 'verified', live: true });
    const tampered = { ...created.data.phase3b.result, mathematicalResultHash: '0'.repeat(64) };
    requestJira.mockReset().mockResolvedValueOnce(response({ key: 'NOVA' })).mockResolvedValueOnce(response({ isLast: true, issues: [item] }));
    expect(await verifyDecisionReceipt({ projectKey: 'NOVA', seed: 7, receiptJson: JSON.stringify(tampered) }, trusted)).toMatchObject({ state: 'tampered', live: true });
  });

  describe('verifyGovernanceTemporalTrace', () => {
    const admin = () => requestJira.mockResolvedValue(response({ permissions: { ADMINISTER: { havePermission: true } } }));
    const storageTouched = () => kvs.get.mock.calls.length + kvs.query.mock.calls.length + kvs.transact.mock.calls.length;
    it('rejects missing Forge context before Jira or storage is touched', async () => {
      expect(await invoke('verifyGovernanceTemporalTrace', {}, {})).toMatchObject({ ok: false, error: { code: 'CONTEXT_UNAVAILABLE' } });
      expect(requestJira).not.toHaveBeenCalled(); expect(storageTouched()).toBe(0);
    });
    it('refuses a user who is not a Jira administrator, without reading storage', async () => {
      requestJira.mockResolvedValue(response({ permissions: { ADMINISTER: { havePermission: false } } }));
      expect(await invoke('verifyGovernanceTemporalTrace', {})).toMatchObject({ ok: false, error: { code: 'SANDBOX_ADMIN_REQUIRED' } });
      expect(storageTouched()).toBe(0);
    });
    it('uses the tenant from the Forge context, ignores client identity, writes nothing, and never says PASS for an empty ledger', async () => {
      admin();
      kvs.query.mockReturnValue({ index: () => ({ where: () => ({ sort: () => ({ limit: () => ({ getMany: async () => ({ results: [], nextCursor: null }) }) }) }) }) });
      const result = await invoke('verifyGovernanceTemporalTrace', { tenantId: 'tenant-attacker', accountId: 'attacker' });
      expect(result).toMatchObject({ ok: true, data: { ledger: { valid: true, complete: true, sequence: 0 }, temporal: { verdict: 'NOT_VERIFIED', valid: false, eventsChecked: 0 } } });
      const keysWithClientIdentity = kvs.get.mock.calls.map((call) => call[0]);
      kvs.get.mockClear(); await invoke('verifyGovernanceTemporalTrace', {});
      expect(kvs.get.mock.calls.map((call) => call[0])).toEqual(keysWithClientIdentity);
      kvs.get.mockClear(); await invoke('verifyGovernanceTemporalTrace', {}, { cloudId: 'tenant-c', accountId: 'user-a' });
      expect(kvs.get.mock.calls.map((call) => call[0])).not.toEqual(keysWithClientIdentity);
      expect(kvs.transact).not.toHaveBeenCalled();
    });
    it('does not accept an event that belongs to another tenant', async () => {
      admin();
      kvs.get.mockResolvedValue({ tenantId: 'tenant-a', recordType: 'head', sequence: 1, eventHash: 'a'.repeat(64), payload: { tenantId: 'tenant-a', sequence: 1, headHash: 'a'.repeat(64) } });
      const foreign = { tenantId: 'tenant-b', sequence: 1, eventHash: 'a'.repeat(64) };
      kvs.query.mockReturnValue({ index: () => ({ where: () => ({ sort: () => ({ limit: () => ({ getMany: async () => ({ results: [{ value: { tenantId: 'tenant-b', payload: foreign } }], nextCursor: null }) }) }) }) }) });
      const result = await invoke('verifyGovernanceTemporalTrace', {});
      expect(result.ok === false || result.data.temporal === null).toBe(true);
      expect(JSON.stringify(result)).not.toContain('"verdict":"PASS"');
      expect(kvs.transact).not.toHaveBeenCalled();
    });
    it('stops at the 1,000-event limit without reading any event page', async () => {
      admin();
      kvs.get.mockResolvedValue({ tenantId: 'tenant-a', recordType: 'head', sequence: 1001, eventHash: 'b'.repeat(64), payload: { tenantId: 'tenant-a', sequence: 1001, headHash: 'b'.repeat(64) } });
      const result = await invoke('verifyGovernanceTemporalTrace', {});
      expect(result).toMatchObject({ ok: true, data: { ledger: { valid: false, stopped: true }, temporal: null } });
      expect(kvs.query).not.toHaveBeenCalled(); expect(kvs.transact).not.toHaveBeenCalled();
    });
  });
});
