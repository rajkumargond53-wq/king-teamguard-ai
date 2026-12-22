import api, { getAppContext, route } from '@forge/api';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const JIRA_ID = /^[1-9][0-9]{0,19}$/;
const PILOT_ISSUE = /^TGEXEC-[1-9][0-9]{0,9}$/;
const MAX_RESPONSE_BYTES = 16 * 1024;
const BUDGET_MS = 5_000;

// Execute an app-owned query registered separately from deployment. The caller
// controls only one validated Jira issue key and cannot supply Cypher or an ARI.
//
// Two rules of the hosted Teamwork Graph endpoint, both observed on the live
// gateway on 19 December 2026:
// 1. The operation name must have the shape `company_operation`
//    (company >= 3 characters, operation >= 4). Without it the gateway refuses
//    the request before looking up the persisted query.
// 2. `JiraSpace.key` is `String!` but `JiraWorkItem.key` is a nullable `String`.
//    Selecting both as plain `key` under the same `data` field is a GraphQL
//    "FieldsConflict" validation error, so each key gets its own alias.
const OPERATION_NAME = 'teamguard_graphMembership';
const MEMBERSHIP_QUERY = `query ${OPERATION_NAME}($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 1) {
    pageInfo { hasNextPage }
    edges { node { columns {
      key
      value {
        __typename
        ... on CypherQueryResultNode {
          data {
            __typename
            ... on JiraSpace { id spaceKey: key }
            ... on JiraWorkItem { id workItemKey: key }
          }
        }
      }
    } } }
  }
}`;

const unavailable = (code, message) => ({ ok: false, error: { code, message } });

async function boundedJson(response) {
  if (!response.ok) return null;
  const size = Number(response.headers?.get('content-length'));
  if (size > MAX_RESPONSE_BYTES) return null;
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) return null;
  return JSON.parse(text);
}

const ERROR_CODE = /^[A-Z][A-Z0-9_]{2,40}$/;
function errorCodes(errors) {
  if (!Array.isArray(errors)) return [];
  return errors.slice(0, 5).map(error => {
    const extensions = error?.extensions ?? {};
    const code = [extensions.code, extensions.errorCode, extensions.errorType, extensions.classification]
      .find(value => typeof value === 'string' && ERROR_CODE.test(value));
    const status = Number.isInteger(extensions.statusCode) && extensions.statusCode >= 100 && extensions.statusCode < 600 ? extensions.statusCode : undefined;
    return status ? `${code ?? 'UNCLASSIFIED'}:${status}` : (code ?? 'UNCLASSIFIED');
  });
}

function exactMembership(connection, project, workItem) {
  if (connection?.pageInfo?.hasNextPage !== false || !Array.isArray(connection.edges) || connection.edges.length !== 1) return false;
  const columns = connection.edges[0]?.node?.columns;
  if (!Array.isArray(columns) || columns.length !== 2) return false;
  return [
    { alias: 'project', type: 'JiraSpace', keyField: 'spaceKey', ...project },
    { alias: 'workItem', type: 'JiraWorkItem', keyField: 'workItemKey', ...workItem },
  ].every(({ alias, type, keyField, id, key }) => columns.some(column => column?.key === alias
    && column.value?.__typename === 'CypherQueryResultNode'
    && column.value.data?.__typename === type && column.value.data.id === id && column.value.data[keyField] === key));
}

export { MEMBERSHIP_QUERY, OPERATION_NAME };

/** One visible TGEXEC work item and its membership edge, on a configured development installation. */
export async function readTeamworkGraphPilot(req) {
  const started = performance.now();
  const { cloudId, accountId } = req?.context ?? {};
  const payload = req?.payload;
  if (typeof cloudId !== 'string' || !UUID.test(cloudId) || typeof accountId !== 'string'
    || !accountId.trim() || accountId.length > 256) {
    return unavailable('GRAPH_CONTEXT_UNAVAILABLE', 'Open the pilot in an authenticated Jira session.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length !== 1
    || !Object.hasOwn(payload, 'issueKey') || typeof payload.issueKey !== 'string' || !PILOT_ISSUE.test(payload.issueKey)) {
    return unavailable('GRAPH_INVALID_INPUT', 'Select one TGEXEC issue for the pilot.');
  }

  const { TEAMGUARD_GRAPH_PILOT_QUERY_KEY: queryKey, TEAMGUARD_GRAPH_PILOT_CLOUD_ID: boundCloud,
    TEAMGUARD_GRAPH_PILOT_PROJECT_ID: boundProject } = process.env;
  if (!queryKey || !UUID.test(queryKey) || !boundCloud || !UUID.test(boundCloud) || !boundProject || !JIRA_ID.test(boundProject)) {
    return unavailable('GRAPH_PILOT_DISABLED', 'The Teamwork Graph pilot is awaiting configuration.');
  }
  if (cloudId !== boundCloud) return unavailable('GRAPH_SITE_UNAVAILABLE', 'The pilot is unavailable on this Jira site.');

  try {
    const app = getAppContext();
    const contexts = app.installation?.contexts;
    if (app.environmentType !== 'DEVELOPMENT' || !Array.isArray(contexts) || !contexts.some(context => context.cloudId === cloudId)) {
      return unavailable('GRAPH_CONTEXT_UNAVAILABLE', 'The pilot requires the configured Development installation.');
    }

    // Jira enforces Browse Projects and issue security for the invoking user.
    const jira = api.asUser();
    const issue = await boundedJson(await jira.requestJira(route`/rest/api/3/issue/${payload.issueKey}?fields=project`));
    if (issue?.key !== payload.issueKey || typeof issue.id !== 'string' || !JIRA_ID.test(issue.id)
      || issue.fields?.project?.key !== 'TGEXEC' || issue.fields.project.id !== boundProject) {
      return unavailable('GRAPH_ISSUE_UNAVAILABLE', 'The issue is unavailable in the configured Jira project.');
    }
    if (performance.now() - started >= BUDGET_MS) return unavailable('GRAPH_BUDGET_EXHAUSTED', 'The pilot read exceeded its time budget.');

    const project = { id: `ari:cloud:jira:${cloudId}:project/${boundProject}`, key: 'TGEXEC' };
    const workItem = { id: `ari:cloud:jira:${cloudId}:issue/${issue.id}`, key: issue.key };
    const graph = await boundedJson(await jira.requestTeamworkGraph(MEMBERSHIP_QUERY, {
      queryKey, queryParams: { projectAri: project.id, issueAri: workItem.id },
    }, OPERATION_NAME));
    if (performance.now() - started >= BUDGET_MS) return unavailable('GRAPH_BUDGET_EXHAUSTED', 'The pilot read exceeded its time budget.');
    if (!graph || (graph.errors !== undefined && (!Array.isArray(graph.errors) || graph.errors.length > 0))
      || !exactMembership(graph.data?.customQuery, project, workItem)) {
      // Only fixed structural categories are logged; no query values or Jira content.
      console.warn('[TEAMGUARD_GRAPH_READ]', JSON.stringify({
        errors: Array.isArray(graph?.errors) ? Math.min(graph.errors.length, 10) : 0,
        validationError: Array.isArray(graph?.errors) && graph.errors.some(error => error?.extensions?.errorClassification === 'ValidationError' || error?.extensions?.classification === 'ValidationError'),
        connection: Boolean(graph?.data?.customQuery),
        rows: Math.min(graph?.data?.customQuery?.edges?.length ?? 0, 2),
        columns: Math.min(graph?.data?.customQuery?.edges?.[0]?.node?.columns?.length ?? 0, 3),
        paginated: graph?.data?.customQuery?.pageInfo?.hasNextPage === true,
        // Gateway error codes are a fixed vocabulary (for example QUERY_NOT_FOUND).
        // Only values of that shape are kept: never messages, paths or Jira data.
        codes: errorCodes(graph?.errors),
      }));
      return unavailable('GRAPH_MEMBERSHIP_UNVERIFIED', 'Teamwork Graph did not confirm the visible work item and its project membership.');
    }

    return { ok: true, data: { source: 'teamwork-graph', projectKey: project.key, issueKey: workItem.key, membershipVerified: true, fetchedAt: new Date().toISOString() } };
  } catch {
    return unavailable('GRAPH_READ_UNAVAILABLE', 'The Teamwork Graph pilot could not complete its read.');
  }
}
