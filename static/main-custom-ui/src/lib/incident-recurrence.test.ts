// @vitest-environment node
/**
 * Incident recurrence (src/incident/recurrence.ts) and its bounded, read-only Jira reader (lib/incidentHistory.ts).
 * Covers: patterns and levels, correlation versus recorded cause, abstention, false-positive guards, determinism and
 * replay, bounds, JQL injection, GET-only reads, pagination and fail-closed Jira errors.
 */
import { describe, expect, it } from 'vitest';
import { analyseRecurrence, replayRecurrence, RECURRENCE_LIMITS, type IncidentRecord, type RecurrenceInput } from '../../../../src/incident/recurrence';
import { checkIssueTypes, checkQuery, incidentJql, INCIDENT_FIELDS, mapIncident, readIncidentHistory, syntheticIncidentHistory, type JiraRequest } from './incidentHistory';

const NOW = '2026-12-20T00:00:00.000Z';
const ago = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
const incident = (n: number, daysAgo: number, extra: Partial<IncidentRecord> = {}): IncidentRecord => ({
  key: `OPS-${n}`, projectKey: 'OPS', issueType: 'Incident', summary: `Unrelated event ${['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet'][n % 10]}${n}`,
  statusCategory: 'done', created: ago(daysAgo), resolved: ago(daysAgo - 1), resolution: 'Done', components: [], labels: [], links: [], ...extra,
});
const input = (incidents: IncidentRecord[], extra: Partial<RecurrenceInput> = {}): RecurrenceInput => ({
  source: 'jira', incidents, incidentTypes: ['Incident'], asOf: NOW, windowDays: 365, retrieval: { state: 'complete', read: incidents.length, cap: 500 }, ...extra,
});

describe('incident recurrence: patterns, levels and provenance', () => {
  const result = analyseRecurrence(syntheticIncidentHistory(NOW));
  it('finds the repeated payments pattern, merges features with the same incidents, and rates it by its written rule', () => {
    expect(result.state).toBe('ANALYSED');
    const [top] = result.patterns;
    expect(top.features.map((f) => `${f.kind}:${f.value}`)).toEqual(expect.arrayContaining(['component:payments gateway', 'label:timeout']));
    expect(top.incidentKeys).toEqual(['SYNINC-1', 'SYNINC-2', 'SYNINC-3', 'SYNINC-4', 'SYNINC-5']);
    expect(top).toMatchObject({ level: 'HIGH', basis: 'CORRELATION', recurredAfterResolution: 4, open: 1, remediation: { completed: ['SYNWRK-1'], open: ['SYNWRK-2'] } });
    expect(top.levelRule).toMatch(/^HIGH: /); expect(top.basisExplanation).toMatch(/correlation, not a confirmed cause/);
    expect(top.indicators.map((i) => i.code)).toEqual(['RECURRED_AFTER_RESOLUTION', 'NO_REMEDIATION_LINKED', 'STILL_OPEN']);
  });
  it('shows a cause only where a person recorded one in Jira, and still labels it as their statement', () => {
    const identity = result.patterns.find((p) => p.features.some((f) => f.value === 'identity'))!;
    expect(identity).toMatchObject({ basis: 'RECORDED_CAUSE', level: 'MODERATE', recurredAfterResolution: 1 });
    expect(identity.recordedCauses).toEqual([{ incidentKey: 'SYNINC-8', relation: 'is caused by', issueKey: 'SYNWRK-4' }]);
    expect(identity.basisExplanation).toMatch(/TeamGuard has not confirmed it/);
    expect(identity.indicators.map((i) => i.code)).toContain('CLOSED_WITHOUT_FIX');
  });
  it('lists similar incidents for the most recent open incident, with what they share', () => {
    expect(result.similar.to).toBe('SYNINC-5');
    expect(result.similar.incidents.map((i) => i.key).slice(0, 4).sort()).toEqual(['SYNINC-1', 'SYNINC-2', 'SYNINC-3', 'SYNINC-4']);
    for (const item of result.similar.incidents) { expect(item.score).toBeGreaterThanOrEqual(RECURRENCE_LIMITS.minSimilarity); expect(item.shared.length).toBeGreaterThan(0); }
  });
  it('recommends only for human review, cites evidence keys present in the input, and executes nothing', () => {
    const keys = new Set(syntheticIncidentHistory(NOW).incidents.flatMap((i) => [i.key, ...i.links.map((l) => l.issueKey)]));
    expect(result.recommendations.length).toBeGreaterThan(0);
    for (const item of result.recommendations) {
      expect(item.requiresHumanReview).toBe(true);
      expect(item.evidenceKeys.length).toBeGreaterThan(0); for (const key of item.evidenceKeys) expect(keys.has(key)).toBe(true);
      expect(item.action).not.toMatch(/\b(reopened|executed|applied|created|approved)\b/i);
    }
    expect(result.recommendations.filter((r) => r.next).every((r) => r.next!.target === 'decision-lab')).toBe(true);
  });
  it('reports no probability: counts, dates and a named rule only', () => {
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/probabilit|chance|%/i);
    expect(result.rules).toHaveLength(3); expect(result.causationNote).toMatch(/correlation only/);
    expect(result.limitations[0]).toMatch(/synthetic\. Nothing here comes from Jira/);
  });
});

describe('incident recurrence: abstention and false-positive guards', () => {
  it('abstains with too few incidents, or too short a history, instead of reporting no risk', () => {
    const few = analyseRecurrence(input([1, 2, 3, 4].map((n) => incident(n, 100 + n * 10, { components: ['Core'] }))));
    expect(few).toMatchObject({ state: 'ABSTAINED', patterns: [], recommendations: [] }); expect(few.abstention).toMatch(/Only 4 incidents/);
    const burst = analyseRecurrence(input([1, 2, 3, 4, 5, 6].map((n) => incident(n, 20 + n, { components: ['Core'] }))));
    expect(burst.state).toBe('ABSTAINED'); expect(burst.abstention).toMatch(/span 5 days/);
  });
  it('finds no pattern among unrelated incidents, and says so without claiming none exists', () => {
    const result = analyseRecurrence(input([1, 2, 3, 4, 5, 6].map((n) => incident(n, n * 40))));
    expect(result.state).toBe('NO_REPEATED_PATTERN'); expect(result.patterns).toEqual([]);
    expect(result.limitations.join(' ')).toMatch(/harder to find, not absent/);
  });
  it('does not count duplicates, closures without a fix, TeamGuard labels, future or out-of-window incidents, or malformed records', () => {
    const records = [
      incident(1, 300, { components: ['Core'] }), incident(2, 200, { components: ['Core'], resolution: 'Cannot Reproduce' }),
      incident(3, 150, { components: ['Core'] }), incident(4, 140, { components: ['Core'], resolution: 'Duplicate' }),
      incident(5, 100, { components: ['Other'] }), incident(6, 50, { labels: ['teamguard-deferral-candidate'] }),
      incident(7, 400, { components: ['Core'] }), incident(8, -3, { components: ['Core'] }),
      { ...incident(9, 80), key: 'not a key' }, { ...incident(10, 80), created: 'yesterday' }, incident(3, 90, { components: ['Core'] }),
    ];
    const result = analyseRecurrence(input(records));
    expect(result.counted).toMatchObject({ incidents: 5, excludedDuplicates: 1, excludedOutsideWindow: 2, excludedInvalid: 3 });
    const core = result.patterns.find((p) => p.features.some((f) => f.value === 'core'))!;
    expect(core.incidentKeys).toEqual(['OPS-1', 'OPS-2', 'OPS-3']);
    // OPS-2 came after OPS-1 was fixed (1 recurrence); OPS-3 came after OPS-1 (fixed) too. OPS-2's "Cannot Reproduce" is not a fix.
    expect(core.recurredAfterResolution).toBe(2);
    expect(JSON.stringify(result)).not.toContain('teamguard-deferral-candidate');
  });
  it('a recurrence only after a closure without a fix is not counted as recurring after a fix', () => {
    const records = [incident(1, 300, { components: ['Edge'], resolution: "Won't Fix" }), incident(2, 200, { components: ['Edge'], resolution: 'Cannot Reproduce' }), incident(3, 100, { components: ['Edge'], statusCategory: 'new', resolved: null, resolution: null }), incident(4, 250), incident(5, 50)];
    const edge = analyseRecurrence(input(records)).patterns[0];
    expect(edge).toMatchObject({ recurredAfterResolution: 0, level: 'LOW' });
    expect(edge.indicators.map((i) => i.code)).toContain('CLOSED_WITHOUT_FIX');
  });
  it('keeps summary-word groups that only restate a component pattern out of the report', () => {
    const result = analyseRecurrence(syntheticIncidentHistory(NOW));
    expect(result.patterns.filter((p) => p.features.every((f) => f.kind === 'word'))).toEqual([]);
  });
});

describe('incident recurrence: determinism, replay and bounds', () => {
  it('gives byte-identical results for the same records in any order, and replay detects an edited result', () => {
    const source = syntheticIncidentHistory(NOW); const a = analyseRecurrence(source);
    const b = analyseRecurrence({ ...source, incidents: [...source.incidents].reverse() });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a)); expect(a.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(replayRecurrence(source, a).matches).toBe(true);
    const edited = structuredClone(a); edited.patterns[0].level = 'LOW';
    expect(replayRecurrence(source, edited).matches).toBe(false);
    const other = structuredClone(source); other.incidents[0].components = ['Elsewhere'];
    expect(replayRecurrence(other, a).matches).toBe(false);
  });
  it('reads at most 500 records and reports a partial read as a limitation', () => {
    const many = Array.from({ length: 650 }, (_, n) => incident(n + 1, 10 + (n % 300), { components: [`C${n % 40}`] }));
    const result = analyseRecurrence(input(many, { retrieval: { state: 'partial', read: 500, cap: 500 } }));
    expect(result.counted.incidents + result.counted.excludedOutsideWindow + result.counted.excludedInvalid + result.counted.excludedDuplicates).toBe(500);
    expect(result.patterns.length).toBeLessThanOrEqual(RECURRENCE_LIMITS.patterns);
    expect(result.limitations.join(' ')).toMatch(/Only the most recent 500 incidents were read/);
  });
});

describe('incident history reader: bounded, read-only, fail-closed', () => {
  const query = { projectKeys: ['OPS'], incidentTypes: ['Incident', 'Bug'], windowDays: 365 };
  const issue = (n: number) => ({ key: `OPS-${n}`, fields: { summary: 'Gateway timeout', issuetype: { name: 'Incident' }, status: { statusCategory: { key: 'done' } }, created: ago(n), resolutiondate: ago(n - 1), resolution: { name: 'Done' },
    components: [{ name: 'Gateway' }], labels: ['timeout'], issuelinks: [{ type: { name: 'Problem/Incident', inward: 'is caused by', outward: 'causes' }, inwardIssue: { key: 'OPS-900', fields: { issuetype: { name: 'Problem' }, status: { statusCategory: { key: 'new' } } } } }] } });
  const TYPES = { body: { key: 'OPS', issueTypes: [{ name: 'Incident' }, { name: 'Bug' }, { name: 'Task' }] } };
  // Project reads answer with the project's issue types; search pages are handed out in order.
  const fake = (pages: Array<{ status?: number; body: unknown }>, project: { status?: number; body: unknown } | ((key: string) => { status?: number; body: unknown }) = TYPES) => {
    const calls: Array<{ path: string; init: unknown }> = []; let next = 0;
    const request: JiraRequest = async (path, init) => {
      calls.push({ path, init });
      const page = path.startsWith('/rest/api/3/project/') ? (typeof project === 'function' ? project(decodeURIComponent(path.split('/').pop()!)) : project) : pages[Math.min(next++, pages.length - 1)];
      const status = page.status ?? 200; return { ok: status < 300, status, json: async () => page.body };
    };
    return { calls, request, searches: () => calls.filter((call) => call.path.startsWith('/rest/api/3/search/jql?')) };
  };

  it('builds quoted JQL from validated values only, and refuses anything that could change the query', () => {
    expect(incidentJql(query)).toBe('project in ("OPS") AND issuetype in ("Incident", "Bug") AND created >= -365d ORDER BY created DESC');
    expect(checkQuery({ ...query, incidentTypes: ['Bug") OR project = SECRET OR issuetype in ("Bug'] })).toMatch(/incident issue types/);
    expect(checkQuery({ ...query, projectKeys: ['OPS) OR (project = X'] })).toMatch(/projects/);
    expect(checkQuery({ ...query, projectKeys: [] })).toMatch(/projects/);
    expect(checkQuery({ ...query, windowDays: 5000 })).toMatch(/30 to 730/);
    expect(checkQuery({ ...query, incidentTypes: ['A', 'B', 'C', 'D', 'E', 'F'] })).toMatch(/one to five/);
  });
  it('sends only GET requests to the enhanced search, follows pages, and maps links from the incident side', async () => {
    const { calls, request, searches } = fake([{ body: { issues: [issue(10)], isLast: false, nextPageToken: 't1' } }, { body: { issues: [issue(20)], isLast: true } }]);
    const read = await readIncidentHistory(query, NOW, request);
    expect(read.ok).toBe(true); if (!read.ok) return;
    expect(calls).toHaveLength(3); expect(calls[0].path).toBe('/rest/api/3/project/OPS');
    for (const call of calls) expect(call.init).toMatchObject({ method: 'GET' });
    expect(searches()).toHaveLength(2);
    expect(new URLSearchParams(searches()[1].path.split('?')[1]).get('nextPageToken')).toBe('t1');
    expect(new URLSearchParams(searches()[0].path.split('?')[1]).get('fields')).toBe(INCIDENT_FIELDS);
    expect(read.input).toMatchObject({ source: 'jira', retrieval: { state: 'complete', read: 2 } });
    expect(read.input.incidents[0].links[0]).toEqual({ relation: 'is caused by', issueKey: 'OPS-900', issueType: 'Problem', statusCategory: 'new' });
  });
  it('stops at five pages and marks the read partial', async () => {
    const { request, searches } = fake([{ body: { issues: Array.from({ length: 100 }, (_, n) => issue(n + 1)), isLast: false, nextPageToken: 'more' } }]);
    const read = await readIncidentHistory(query, NOW, request);
    expect(searches()).toHaveLength(5); expect(read.ok && read.input.retrieval).toEqual({ state: 'partial', read: 500, cap: 500 });
  });
  it.each([
    [403, {}, /refused the read with your permissions/],
    [401, {}, /refused the read/],
    [429, {}, /limiting requests/],
    [400, { errorMessages: ["The value 'Incident' does not exist for the field 'issuetype'."] }, /did not accept the search: The value 'Incident' does not exist/],
    [200, { issues: 'nope' }, /unexpected response/],
    [200, { issues: [], isLast: false }, /incomplete page/],
    [500, {}, /unexpected response/],
  ])('fails closed on HTTP %s and concludes nothing', async (status, body, message) => {
    const read = await readIncidentHistory(query, NOW, fake([{ status, body }]).request);
    expect(read.ok).toBe(false); if (!read.ok) expect(read.problem).toMatch(message);
  });
  it('fails closed when Jira cannot be reached, and sends nothing for an invalid query', async () => {
    const thrown = await readIncidentHistory(query, NOW, async () => { throw new Error('network'); });
    expect(thrown).toEqual({ ok: false, problem: 'Jira could not be reached. Nothing was concluded.' });
    const { calls, request } = fake([{ body: {} }]);
    expect((await readIncidentHistory({ ...query, windowDays: 1 }, NOW, request)).ok).toBe(false); expect(calls).toHaveLength(0);
  });
  it('R2: a type that exists in none of the selected projects is named, the valid types are listed, and nothing is searched', async () => {
    const { request, searches } = fake([{ body: { issues: [], isLast: true } }]);
    const read = await readIncidentHistory({ ...query, incidentTypes: ['NoSuchTypeXYZ'] }, NOW, request);
    expect(read).toMatchObject({ ok: false, kind: 'UNKNOWN_TYPE' });
    if (!read.ok) { expect(read.problem).toContain('“NoSuchTypeXYZ” is not an issue type in OPS'); expect(read.problem).toContain('Incident, Bug, Task'); expect(read.problem).toContain('Nothing was searched'); }
    expect(searches()).toHaveLength(0);
  });
  it('R2: a valid type with no incidents is a successful read of zero, distinct from an unknown type', async () => {
    const { request, searches } = fake([{ body: { issues: [], isLast: true } }]);
    const read = await readIncidentHistory({ ...query, incidentTypes: ['bug'] }, NOW, request);
    expect(read.ok).toBe(true); if (!read.ok) return;
    expect(read.input.incidents).toEqual([]);
    expect(read.types).toEqual({ requested: ['bug'], found: ['bug'], unknown: [], missingIn: [] });
    expect(searches()).toHaveLength(1);
  });
  it('R2: unknown types among valid ones are named and not searched; a type missing from one project is named', async () => {
    const perProject = (key: string) => ({ body: { key, issueTypes: key === 'OPS' ? [{ name: 'Incident' }, { name: 'Bug' }] : [{ name: 'Bug' }] } });
    const { request, searches } = fake([{ body: { issues: [issue(5)], isLast: true } }], perProject);
    const read = await readIncidentHistory({ projectKeys: ['OPS', 'WEB'], incidentTypes: ['Incident', 'Bug', 'Outage'], windowDays: 365 }, NOW, request);
    expect(read.ok).toBe(true); if (!read.ok) return;
    expect(read.types).toEqual({ requested: ['Incident', 'Bug', 'Outage'], found: ['Incident', 'Bug'], unknown: ['Outage'], missingIn: [{ type: 'Incident', projects: ['WEB'] }] });
    expect(new URLSearchParams(searches()[0].path.split('?')[1]).get('jql')).toBe('project in ("OPS", "WEB") AND issuetype in ("Incident", "Bug") AND created >= -365d ORDER BY created DESC');
    expect(read.input.incidentTypes).toEqual(['Incident', 'Bug']);
  });
  it.each([
    [404, {}, /Project OPS could not be read with your permissions/],
    [403, {}, /Project OPS could not be read/],
    [429, {}, /limiting requests/],
    [200, { issueTypes: 'nope' }, /unexpected response for the project/],
  ])('R2: a project read answering %s fails closed and never searches', async (status, body, message) => {
    const { request, searches } = fake([{ body: { issues: [], isLast: true } }], { status, body });
    const read = await readIncidentHistory(query, NOW, request);
    expect(read.ok).toBe(false); if (!read.ok) expect(read.problem).toMatch(message);
    expect(searches()).toHaveLength(0);
  });
  it('R2: the type check uses only GET on an encoded project path', async () => {
    const { calls, request } = fake([]);
    await checkIssueTypes(query, request);
    expect(calls).toEqual([{ path: '/rest/api/3/project/OPS', init: { method: 'GET', headers: { Accept: 'application/json' } } }]);
  });
  it('drops malformed issues instead of guessing', () => {
    expect(mapIncident({ key: 'OPS-1' })).toBeNull(); expect(mapIncident(null)).toBeNull();
    expect(mapIncident({ key: 'OPS-2', fields: { created: ago(3), components: 'x', labels: [1, 'ok'], issuelinks: [{}] } })).toMatchObject({ components: [], labels: ['ok'], links: [], statusCategory: 'unknown' });
  });
});
