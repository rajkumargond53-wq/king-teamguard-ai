/**
 * Reads incident history for the recurrence analysis (src/incident/recurrence.ts).
 *
 * Live mode: one bounded, read-only Jira search made from the browser with @forge/bridge requestJira. Forge sends it as the
 * signed-in person, under the app's existing read:jira-work scope, so Jira's own permission checks decide what is returned.
 * No new scope, no resolver, no storage, no write: the only method used is GET, on the project and enhanced-search endpoints.
 *
 * Before searching, the issue types of each selected project are read (GET /rest/api/3/project/{key}). Jira answers a
 * search for a type that does not exist with no issues rather than an error, so without this an unknown or misspelt type
 * would look exactly like a real type with no incidents (finding R2). A type that exists in none of the selected projects
 * stops the check and is named; a type missing from only some projects is named in the result.
 *
 * Synthetic mode: a fixed, clearly labelled synthetic history. It is never described as Jira data.
 */
import type { IncidentLink, IncidentRecord, RecurrenceInput } from '../../../../src/incident/recurrence';
import { RECURRENCE_LIMITS } from '../../../../src/incident/recurrence';

export const INCIDENT_PAGE_SIZE = 100;
export const INCIDENT_MAX_PAGES = RECURRENCE_LIMITS.incidents / INCIDENT_PAGE_SIZE;
export const INCIDENT_FIELDS = 'summary,issuetype,status,created,resolutiondate,resolution,components,labels,issuelinks';
const PROJECT = /^[A-Z][A-Z0-9_]{0,9}$/;
const TYPE = /^[\p{L}\p{N} _\-/&]{1,40}$/u;

export type JiraRequest = (path: string, init?: { method?: 'GET'; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
export interface IncidentQuery { projectKeys: string[]; incidentTypes: string[]; windowDays: number }
/** Which requested issue types exist in the selected projects, by Jira's own names. */
export interface TypeCheck { requested: string[]; found: string[]; unknown: string[]; missingIn: Array<{ type: string; projects: string[] }> }
export type IncidentRead = { ok: true; input: RecurrenceInput; types?: TypeCheck } | { ok: false; problem: string; kind?: 'UNKNOWN_TYPE' };

/** Checks a query before anything is sent. Every value that reaches JQL is validated and quoted. */
export function checkQuery(query: IncidentQuery): string | null {
  if (!Array.isArray(query.projectKeys) || query.projectKeys.length < 1 || query.projectKeys.length > 5 || query.projectKeys.some((key) => !PROJECT.test(key))) return 'Choose between one and five Jira projects.';
  const types = query.incidentTypes.map((type) => type.trim()).filter(Boolean);
  if (types.length < 1 || types.length > 5 || types.some((type) => !TYPE.test(type))) return 'Enter one to five incident issue types, separated by commas, using letters, numbers, spaces, - / & or _.';
  if (!Number.isSafeInteger(query.windowDays) || query.windowDays < 30 || query.windowDays > 730) return 'The history window must be a whole number of days from 30 to 730.';
  return null;
}

const quote = (value: string) => `"${value.replace(/["\\]/g, (match) => `\\${match}`)}"`;
export function incidentJql(query: IncidentQuery): string {
  const types = [...new Set(query.incidentTypes.map((type) => type.trim()).filter(Boolean))];
  return `project in (${query.projectKeys.map(quote).join(', ')}) AND issuetype in (${types.map(quote).join(', ')}) AND created >= -${query.windowDays}d ORDER BY created DESC`;
}

const category = (value: unknown): IncidentRecord['statusCategory'] => value === 'new' || value === 'indeterminate' || value === 'done' ? value : 'unknown';
const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';

/** Maps one Jira issue to an incident record. Anything unexpected is dropped, never guessed. */
export function mapIncident(issue: any): IncidentRecord | null {
  const fields = issue?.fields;
  if (!fields || typeof issue.key !== 'string' || typeof fields.created !== 'string') return null;
  const links: IncidentLink[] = (Array.isArray(fields.issuelinks) ? fields.issuelinks : []).flatMap((link: any) => {
    const other = link?.outwardIssue ?? link?.inwardIssue; if (!other || typeof other.key !== 'string') return [];
    // Jira describes a link from this issue's side with the outward phrase when the other issue is outward.
    const relation = text(link.outwardIssue ? link.type?.outward : link.type?.inward, 60) || text(link.type?.name, 60) || 'relates to';
    return [{ relation, issueKey: other.key, issueType: text(other.fields?.issuetype?.name, 60) || null, statusCategory: category(other.fields?.status?.statusCategory?.key) }];
  });
  return {
    key: issue.key, projectKey: String(issue.key).split('-')[0], issueType: text(fields.issuetype?.name, 60), summary: text(fields.summary, 300),
    statusCategory: category(fields.status?.statusCategory?.key), created: fields.created,
    resolved: typeof fields.resolutiondate === 'string' ? fields.resolutiondate : null, resolution: text(fields.resolution?.name, 60) || null,
    components: (Array.isArray(fields.components) ? fields.components : []).map((item: any) => text(item?.name, 100)).filter(Boolean),
    labels: (Array.isArray(fields.labels) ? fields.labels : []).map((item: unknown) => text(item, 100)).filter(Boolean),
    links,
  };
}

const requestedTypes = (query: IncidentQuery) => [...new Set(query.incidentTypes.map((type) => type.trim()).filter(Boolean))];

/**
 * Reads the issue types of each selected project and compares the requested names with them, ignoring case as JQL does.
 * GET only. Any problem stops the check: a project that cannot be read is never treated as having no such type.
 */
export async function checkIssueTypes(query: IncidentQuery, request: JiraRequest): Promise<{ ok: true; types: TypeCheck } | { ok: false; problem: string; kind?: 'UNKNOWN_TYPE' }> {
  const requested = requestedTypes(query); const byProject = new Map<string, string[]>();
  for (const key of query.projectKeys) {
    let response;
    try { response = await request(`/rest/api/3/project/${encodeURIComponent(key)}`, { method: 'GET', headers: { Accept: 'application/json' } }); }
    catch { return { ok: false, problem: 'Jira could not be reached. Nothing was concluded.' }; }
    if (response.status === 401 || response.status === 403 || response.status === 404) return { ok: false, problem: `Project ${key} could not be read with your permissions, so its issue types are unknown. Nothing was concluded.` };
    if (response.status === 429) return { ok: false, problem: 'Jira is limiting requests. Try again in a minute. Nothing was concluded.' };
    let body: any; try { body = await response.json(); } catch { body = null; }
    if (!response.ok || !body || !Array.isArray(body.issueTypes)) return { ok: false, problem: 'Jira returned an unexpected response for the project. Nothing was concluded.' };
    byProject.set(key, body.issueTypes.map((item: any) => text(item?.name, 60)).filter(Boolean));
  }
  const all = [...new Set([...byProject.values()].flat())];
  const has = (names: string[], type: string) => names.some((name) => name.toLowerCase() === type.toLowerCase());
  const unknown = requested.filter((type) => !has(all, type));
  const found = requested.filter((type) => has(all, type));
  const missingIn = found.map((type) => ({ type, projects: query.projectKeys.filter((key) => !has(byProject.get(key) ?? [], type)) })).filter((item) => item.projects.length > 0);
  if (!found.length) {
    const list = all.length ? all.slice(0, 20).join(', ') : 'none readable';
    return { ok: false, kind: 'UNKNOWN_TYPE', problem: `${unknown.map((type) => `“${type}”`).join(', ')} ${unknown.length === 1 ? 'is not an issue type' : 'are not issue types'} in ${query.projectKeys.join(', ')}. Issue types there: ${list}. Nothing was searched or concluded.` };
  }
  return { ok: true, types: { requested, found, unknown, missingIn } };
}

/** Reads at most 500 incidents, newest first, in pages of 100. Stops at the first problem and concludes nothing from it. */
export async function readIncidentHistory(query: IncidentQuery, now: string, given?: JiraRequest): Promise<IncidentRead> {
  const problem = checkQuery(query); if (problem) return { ok: false, problem };
  // The bridge is loaded only for a live read, so the pure parts of this module work outside Jira (tests, demo).
  let request = given;
  if (!request) { try { request = (await import('@forge/bridge')).requestJira as unknown as JiraRequest; } catch { return { ok: false, problem: 'Jira is not available here. Nothing was concluded.' }; } }
  const typeCheck = await checkIssueTypes(query, request); if (!typeCheck.ok) return typeCheck;
  // Only the types that exist are searched; the others are named in the result, never silently counted as zero.
  const search: IncidentQuery = { ...query, incidentTypes: typeCheck.types.found };
  const incidents: IncidentRecord[] = []; let token: string | null = null; let partial = false;
  for (let page = 0; page < INCIDENT_MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ jql: incidentJql(search), maxResults: String(INCIDENT_PAGE_SIZE), fields: INCIDENT_FIELDS });
    if (token) params.set('nextPageToken', token);
    let response;
    try { response = await request(`/rest/api/3/search/jql?${params}`, { method: 'GET', headers: { Accept: 'application/json' } }); }
    catch { return { ok: false, problem: 'Jira could not be reached. Nothing was concluded.' }; }
    if (response.status === 401 || response.status === 403) return { ok: false, problem: 'Jira refused the read with your permissions. Nothing was concluded.' };
    if (response.status === 429) return { ok: false, problem: 'Jira is limiting requests. Try again in a minute. Nothing was concluded.' };
    let body: any; try { body = await response.json(); } catch { body = null; }
    if (response.status === 400) {
      const message = Array.isArray(body?.errorMessages) ? body.errorMessages.map((item: unknown) => text(item, 200)).filter(Boolean).join(' ') : '';
      return { ok: false, problem: `Jira did not accept the search${message ? `: ${message}` : ''}. Check the incident issue types.` };
    }
    if (!response.ok || !body || !Array.isArray(body.issues) || body.issues.length > INCIDENT_PAGE_SIZE || typeof body.isLast !== 'boolean') return { ok: false, problem: 'Jira returned an unexpected response. Nothing was concluded.' };
    for (const issue of body.issues) { const mapped = mapIncident(issue); if (mapped) incidents.push(mapped); }
    if (body.isLast) break;
    token = typeof body.nextPageToken === 'string' && body.nextPageToken ? body.nextPageToken : null;
    if (!token) return { ok: false, problem: 'Jira returned an incomplete page without a continuation. Nothing was concluded.' };
    if (page === INCIDENT_MAX_PAGES - 1) partial = true;
  }
  return { ok: true, input: { source: 'jira', incidents, incidentTypes: typeCheck.types.found, asOf: now, windowDays: query.windowDays,
    retrieval: { state: partial ? 'partial' : 'complete', read: incidents.length, cap: RECURRENCE_LIMITS.incidents } }, types: typeCheck.types };
}

/**
 * A fixed synthetic incident history for the synthetic scenario and demo mode. The dates are relative to `now`, so the
 * history always falls inside the window. Every key uses the SYNINC project, which does not exist in Jira.
 */
export function syntheticIncidentHistory(now: string, windowDays = 365): RecurrenceInput {
  const at = (daysAgo: number) => new Date(Date.parse(now) - daysAgo * 86_400_000).toISOString();
  const incident = (n: number, daysAgo: number, summary: string, components: string[], labels: string[], resolvedAfter: number | null, resolution: string | null, links: IncidentLink[] = []): IncidentRecord => ({
    key: `SYNINC-${n}`, projectKey: 'SYNINC', issueType: 'Incident', summary, statusCategory: resolvedAfter === null ? 'indeterminate' : 'done',
    created: at(daysAgo), resolved: resolvedAfter === null ? null : at(daysAgo - resolvedAfter), resolution, components, labels, links,
  });
  const work = (key: string, relation: string, done: boolean): IncidentLink => ({ relation, issueKey: key, issueType: 'Story', statusCategory: done ? 'done' : 'indeterminate' });
  return {
    source: 'synthetic', incidentTypes: ['Incident'], asOf: now, windowDays, retrieval: { state: 'complete', read: 12, cap: RECURRENCE_LIMITS.incidents },
    incidents: [
      incident(1, 300, 'Payment gateway timeout at checkout', ['Payments gateway'], ['timeout'], 2, 'Done', [work('SYNWRK-1', 'is fixed by', true)]),
      incident(2, 240, 'Checkout payment timeout during peak', ['Payments gateway'], ['timeout'], 1, 'Done'),
      incident(3, 170, 'Gateway timeout on card payments', ['Payments gateway'], ['timeout'], 3, 'Done'),
      incident(4, 95, 'Payments gateway timeout after deploy', ['Payments gateway'], ['timeout'], 1, 'Done', [work('SYNWRK-2', 'is fixed by', false)]),
      incident(5, 12, 'Card payment timeout at checkout', ['Payments gateway'], ['timeout'], null, null),
      incident(6, 280, 'Login page slow for some regions', ['Identity'], ['latency'], 4, 'Cannot Reproduce'),
      incident(7, 150, 'Login latency spike in Europe', ['Identity'], ['latency'], 2, 'Done', [work('SYNWRK-3', 'is fixed by', true)]),
      incident(8, 60, 'Identity service latency on sign in', ['Identity'], ['latency'], 1, 'Done', [{ relation: 'is caused by', issueKey: 'SYNWRK-4', issueType: 'Story', statusCategory: 'done' }]),
      incident(9, 200, 'Report export stuck in queue', ['Reporting'], [], 5, 'Done', [work('SYNWRK-5', 'is fixed by', true)]),
      incident(10, 130, 'Email notifications delayed', ['Notifications'], [], 1, 'Done'),
      incident(11, 70, 'Search index lagging behind writes', ['Search'], [], 2, 'Done'),
      incident(12, 30, 'Duplicate of checkout timeout', ['Payments gateway'], [], 0, 'Duplicate'),
    ],
  };
}
