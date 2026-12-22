import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEMBERSHIP_QUERY, OPERATION_NAME, readTeamworkGraphPilot } from '../../../../src/teamwork-graph-pilot.js';
import { handler as issuePanelHandler } from '../../../../src/jira-issue-panel.js';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  jira: vi.fn(),
  graph: vi.fn(),
  asApp: vi.fn(),
}));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira: mocks.jira, requestTeamworkGraph: mocks.graph }), asApp: mocks.asApp },
  getAppContext: mocks.context,
  route: (parts: TemplateStringsArray, ...values: string[]) => parts.reduce((url, part, i) => url + part + (values[i] ?? ''), ''),
}));

const cloudId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const otherCloud = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const queryKey = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const projectId = '12345';
const request = { context: { cloudId, accountId: 'fixture-user' }, payload: { issueKey: 'TGEXEC-1' } };
const visibleIssue = { id: '54321', key: 'TGEXEC-1', fields: { project: { id: projectId, key: 'TGEXEC' } } };
const response = (body: unknown) => new Response(JSON.stringify(body));
// The hosted query aliases each object's key (spaceKey / workItemKey); see MEMBERSHIP_QUERY.
const column = (key: string, type: string, id: string, objectKey: string) => ({
  key, value: { __typename: 'CypherQueryResultNode', data: { __typename: type, id, [type === 'JiraSpace' ? 'spaceKey' : 'workItemKey']: objectKey } },
});
const project = column('project', 'JiraSpace', `ari:cloud:jira:${cloudId}:project/${projectId}`, 'TGEXEC');
const workItem = column('workItem', 'JiraWorkItem', `ari:cloud:jira:${cloudId}:issue/54321`, 'TGEXEC-1');
const membership = (columns = [project, workItem], hasNextPage = false) => ({
  data: { customQuery: { pageInfo: { hasNextPage }, edges: [{ node: { columns } }] } },
});

describe('read-only Teamwork Graph membership pilot', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('TEAMGUARD_GRAPH_PILOT_CLOUD_ID', cloudId);
    vi.stubEnv('TEAMGUARD_GRAPH_PILOT_PROJECT_ID', projectId);
    vi.stubEnv('TEAMGUARD_GRAPH_PILOT_QUERY_KEY', queryKey);
    mocks.context.mockReturnValue({ environmentType: 'DEVELOPMENT', installation: { contexts: [{ cloudId }] } });
    mocks.jira.mockImplementation(() => response(visibleIssue));
    mocks.graph.mockImplementation(() => response(membership()));
  });
  afterEach(() => {
    expect(mocks.asApp).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('routes the issue-panel Forge resolver to the real authorized Graph service', async () => {
    const result = await issuePanelHandler({ call: { functionKey: 'readTeamworkGraphPilot', payload: request.payload }, context: request.context }, { principal: { accountId: request.context.accountId } });
    expect(result).toMatchObject({ ok: true, data: { source: 'teamwork-graph', issueKey: 'TGEXEC-1', projectKey: 'TGEXEC', membershipVerified: true } });
    expect(mocks.jira).toHaveBeenCalledExactlyOnceWith('/rest/api/3/issue/TGEXEC-1?fields=project');
    expect(mocks.graph).toHaveBeenCalledTimes(1);
  });

  it('preserves actual service authorization on direct issue-panel resolver requests', async () => {
    const result = await issuePanelHandler({ call: { functionKey: 'readTeamworkGraphPilot', payload: request.payload }, context: { cloudId } }, {});
    expect(result).toMatchObject({ ok: false, error: { code: 'GRAPH_CONTEXT_UNAVAILABLE' } });
    expect(mocks.jira).not.toHaveBeenCalled();
    expect(mocks.graph).not.toHaveBeenCalled();
    const crossTenant = await issuePanelHandler({ call: { functionKey: 'readTeamworkGraphPilot', payload: request.payload }, context: { cloudId: otherCloud, accountId: 'fixture-user' } }, { principal: { accountId: 'fixture-user' } });
    expect(crossTenant).toMatchObject({ ok: false, error: { code: 'GRAPH_SITE_UNAVAILABLE' } });
    expect(mocks.jira).not.toHaveBeenCalled();
    expect(mocks.graph).not.toHaveBeenCalled();
  });

  it('reads one user-visible issue and asserts the exact Graph membership with minimal output', async () => {
    const result = await readTeamworkGraphPilot(request);
    expect(result).toEqual({ ok: true, data: {
      source: 'teamwork-graph', projectKey: 'TGEXEC', issueKey: 'TGEXEC-1', membershipVerified: true, fetchedAt: expect.any(String),
    } });
    expect(mocks.jira.mock.calls).toEqual([['/rest/api/3/issue/TGEXEC-1?fields=project']]);
    expect(mocks.graph).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('first: 1'), {
      queryKey, queryParams: { projectAri: project.value.data.id, issueAri: workItem.value.data.id },
    }, 'teamguard_graphMembership');
    expect(mocks.graph.mock.calls[0][0]).not.toMatch(/summary|description|assignee|cypherQuery/);
  });

  // These two rules come from the hosted gateway, which the mock above cannot enforce.
  it('names the operation in the company_operation shape the Graph gateway requires', () => {
    expect(OPERATION_NAME).toMatch(/^[A-Za-z]{3,}_[A-Za-z0-9]{4,}$/);
    expect(OPERATION_NAME.length).toBeLessThanOrEqual(100);
    expect(MEMBERSHIP_QUERY).toMatch(new RegExp(`^query ${OPERATION_NAME}\\(`));
  });

  it('never selects the same response name with different types in the data fragments (GraphQL FieldsConflict)', () => {
    // JiraSpace.key is String! and JiraWorkItem.key is String: the same name in both fragments fails validation.
    const fragments = [...MEMBERSHIP_QUERY.matchAll(/\.\.\. on (JiraSpace|JiraWorkItem) \{([^}]*)\}/g)];
    expect(fragments.map(match => match[1])).toEqual(['JiraSpace', 'JiraWorkItem']);
    // A selection is "name" or "alias: name"; the response name is the alias when there is one.
    const responseNames = fragments.map(match => new Set(match[2].trim().split(/\s+(?!:)(?<!:\s*)/).map(sel => sel.split(':')[0].trim())));
    expect([...responseNames[0]]).toEqual(['id', 'spaceKey']);
    expect([...responseNames[1]]).toEqual(['id', 'workItemKey']);
    // Only id (ID! on both types) may be shared.
    expect([...responseNames[0]].filter(name => responseNames[1].has(name))).toEqual(['id']);
  });

  it('logs only fixed-shape gateway error codes, never messages', async () => {
    mocks.graph.mockImplementation(() => response({ errors: [
      { message: 'secret TGEXEC-1 text', extensions: { errorType: 'QUERY_NOT_FOUND', statusCode: 404 } },
      { message: 'x', extensions: { code: 'lower case or <script>' } },
    ], data: { customQuery: null } }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await readTeamworkGraphPilot(request)).toMatchObject({ ok: false, error: { code: 'GRAPH_MEMBERSHIP_UNVERIFIED' } });
    const logged = JSON.parse(warn.mock.calls[0][1]);
    expect(logged.codes).toEqual(['QUERY_NOT_FOUND:404', 'UNCLASSIFIED']);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret|TGEXEC-1|script/);
  });

  it('does not verify membership from a reply that carries the unaliased key shape', async () => {
    const plain = (key: string, type: string, id: string, objectKey: string) => ({ key, value: { __typename: 'CypherQueryResultNode', data: { __typename: type, id, key: objectKey } } });
    mocks.graph.mockImplementation(() => response(membership([
      plain('project', 'JiraSpace', project.value.data.id, 'TGEXEC'), plain('workItem', 'JiraWorkItem', workItem.value.data.id, 'TGEXEC-1'),
    ])));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await readTeamworkGraphPilot(request)).toMatchObject({ ok: false, error: { code: 'GRAPH_MEMBERSHIP_UNVERIFIED' } });
  });

  it('makes no external calls before independent server configuration', async () => {
    vi.stubEnv('TEAMGUARD_GRAPH_PILOT_QUERY_KEY', undefined);
    expect(await readTeamworkGraphPilot(request)).toMatchObject({ ok: false, error: { code: 'GRAPH_PILOT_DISABLED' } });
    expect(mocks.jira).not.toHaveBeenCalled();
    expect(mocks.graph).not.toHaveBeenCalled();
  });

  it.each([
    ['different configured site', { ...request, context: { ...request.context, cloudId: otherCloud } }, 'GRAPH_SITE_UNAVAILABLE'],
    ['caller-controlled query', { ...request, payload: { ...request.payload, queryKey } }, 'GRAPH_INVALID_INPUT'],
    ['other project', { ...request, payload: { issueKey: 'CX-1' } }, 'GRAPH_INVALID_INPUT'],
    ['missing user', { ...request, context: { cloudId } }, 'GRAPH_CONTEXT_UNAVAILABLE'],
  ])('rejects %s before Jira or Graph', async (_name, input, code) => {
    expect(await readTeamworkGraphPilot(input)).toMatchObject({ ok: false, error: { code } });
    expect(mocks.jira).not.toHaveBeenCalled();
    expect(mocks.graph).not.toHaveBeenCalled();
  });

  it.each([
    { environmentType: 'PRODUCTION', installation: { contexts: [{ cloudId }] } },
    { environmentType: 'DEVELOPMENT', installation: { contexts: [{ cloudId: otherCloud }] } },
  ])('requires a matching Development installation from Forge runtime context', async context => {
    mocks.context.mockReturnValue(context);
    expect(await readTeamworkGraphPilot(request)).toMatchObject({ ok: false, error: { code: 'GRAPH_CONTEXT_UNAVAILABLE' } });
    expect(mocks.jira).not.toHaveBeenCalled();
    expect(mocks.graph).not.toHaveBeenCalled();
  });

  it.each([403, 404])('refuses Jira permission or visibility failures (%s)', async status => {
    mocks.jira.mockResolvedValue(new Response(null, { status }));
    expect(await readTeamworkGraphPilot(request)).toMatchObject({ ok: false, error: { code: 'GRAPH_ISSUE_UNAVAILABLE' } });
    expect(mocks.graph).not.toHaveBeenCalled();
  });

  it('refuses a reused project key with a different immutable Jira ID', async () => {
    mocks.jira.mockResolvedValue(response({ ...visibleIssue, fields: { project: { id: '721', key: 'TGEXEC' } } }));
    const result = await readTeamworkGraphPilot(request);
    expect(result).toMatchObject({ ok: false, error: { code: 'GRAPH_ISSUE_UNAVAILABLE' } });
    expect(mocks.graph).not.toHaveBeenCalled();
  });

  it.each([
    ['partial GraphQL result', { ...membership(), errors: [{ message: 'private fixture error' }] }],
    ['other tenant row', membership([column('project', 'JiraSpace', `ari:cloud:jira:${otherCloud}:project/${projectId}`, 'TGEXEC'), workItem])],
    ['other issue row', membership([project, column('workItem', 'JiraWorkItem', `ari:cloud:jira:${cloudId}:issue/4321`, 'TGEXEC-2')])],
    ['extra page', membership([project, workItem], true)],
    ['permission-filtered result', { data: { customQuery: { edges: [], pageInfo: { hasNextPage: false } } } }],
    ['oversize body', { ...membership(), extra: 'x'.repeat(16 * 1024) }],
  ])('does not confirm membership for %s', async (_name, body) => {
    mocks.graph.mockResolvedValue(response(body));
    const result = await readTeamworkGraphPilot(request);
    expect(result).toMatchObject({ ok: false, error: { code: 'GRAPH_MEMBERSHIP_UNVERIFIED' } });
    expect(JSON.stringify(result)).not.toContain('private fixture error');
    expect(mocks.graph).toHaveBeenCalledTimes(1);
  });

  it('stops before Graph when Jira consumes the pilot budget', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    mocks.jira.mockImplementation(() => { now = 5_000; return response(visibleIssue); });
    expect(await readTeamworkGraphPilot(request)).toMatchObject({ ok: false, error: { code: 'GRAPH_BUDGET_EXHAUSTED' } });
    expect(mocks.graph).not.toHaveBeenCalled();
  });
  it('logs fixed structural diagnostics without Graph error text or evidence', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.graph.mockResolvedValue(response({ errors: [{ message: 'PRIVATE query details', extensions: { classification: 'ValidationError' } }] }));
    expect(await readTeamworkGraphPilot(request)).toMatchObject({ ok: false, error: { code: 'GRAPH_MEMBERSHIP_UNVERIFIED' } });
    expect(warn).toHaveBeenCalledWith('[TEAMGUARD_GRAPH_READ]', JSON.stringify({ errors: 1, validationError: true, connection: false, rows: 0, columns: 0, paginated: false, codes: ['UNCLASSIFIED'] }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(cloudId);
  });

});
