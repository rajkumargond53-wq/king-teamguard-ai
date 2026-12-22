import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// Defect D1 (hosted Development 5.3.0): the server found the linked page, but the resolver answered with
// the scan flat while the dossier read `data.candidates`, so it always reported "no links". These tests
// drive the REAL Forge resolver handler (only the Atlassian REST transport is faked) and feed its actual
// answers to the dossier, so an envelope mismatch between server and client cannot hide behind a mock.
const { requestJira, requestConfluence, store } = vi.hoisted(() => ({
  requestJira: vi.fn(),
  requestConfluence: vi.fn(),
  store: new Map<string, any>(),
}));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira, requestConfluence }), asApp: vi.fn() },
  getAppContext: () => ({ environmentType: 'DEVELOPMENT' }),
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  const clone = (v: unknown) => (v === undefined ? undefined : structuredClone(v));
  const q: any = { index: () => q, where: () => q, sort: () => q, limit: () => q, cursor: () => q, getMany: async () => ({ results: [], nextCursor: undefined }) };
  const kvs = {
    get: async (key: string) => clone(store.get(key)),
    set: async (key: string, value: unknown) => { store.set(key, clone(value)); },
    delete: async (key: string) => { store.delete(key); },
    query: () => q,
    entity: () => ({ get: async (key: string) => clone(store.get(key)), set: async (key: string, v: unknown) => { store.set(key, clone(v)); }, query: () => q }),
    transact: () => { const t: any = { set: () => t, delete: () => t, check: () => t, execute: async () => {} }; return t; },
  };
  return {
    default: kvs,
    Filter: class { and() { return this; } filters() { return []; } },
    FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: { ASC: 'ASC', DESC: 'DESC' },
    WhereConditions: { greaterThan: () => ({}), beginsWith: (prefix: string) => ({ prefix }) },
  };
});

import { handler } from '../../../../src/jira-admin-page';
import { getReleaseStatus } from '../../../../src/release-status-handler';
import { ImmuneEvidenceProvider } from '../immune/EvidenceSignals';
import { readServerDiscovery } from '../dossier/confluence-discovery';
import { UnifiedReleaseDossier, type DossierApi } from '../dossier/UnifiedReleaseDossier';

const SITE = 'site-a';
const READER = 'authorized-reader';
const HOST = 'one-atlas-iytd.atlassian.net';
const PAGE = '7176193';
const SPACE = '2523144';
const BODY = '<p>TeamGuard Confluence discovery acceptance fixture.</p>';
const BODY_SHA = createHash('sha256').update(BODY, 'utf8').digest('hex');
const trust = { principal: { accountId: READER }, installation: { contexts: [{ cloudId: SITE }] } };

const response = (data: unknown, status = 200) => ({ status, ok: status === 200, headers: { get: () => null }, json: async () => data, text: async () => JSON.stringify(data) });
const ui = (functionKey: string, payload: unknown) => handler({ call: { functionKey, payload }, context: { cloudId: SITE, accountId: READER } }, { principal: { accountId: READER } }) as Promise<any>;
// The same mix as the hosted TD-1 fixture: one valid same-host page link and three that must be rejected.
const links = [
  { id: 10133, object: { url: `https://${HOST}/wiki/spaces/ENGS/pages/${PAGE}`, title: 'Release evidence' } },
  { id: 10134, object: { url: `http://${HOST}/wiki/spaces/ENGS/pages/${PAGE}`, title: 'plain http' } },
  { id: 10135, object: { url: 'https://example.invalid/wiki/spaces/ENGS/pages/1', title: 'foreign host' } },
  { id: 10136, object: { url: `https://user@${HOST}/wiki/spaces/ENGS/pages/${PAGE}`, title: 'userinfo' } },
];
let pageUpdatedAt = '2026-12-20T23:11:08.787Z';

beforeEach(() => {
  store.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-20T23:20:00.000Z'));
  pageUpdatedAt = '2026-12-20T23:11:08.787Z';
  requestJira.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/rest/api/3/mypermissions')) {
      const asked = new URLSearchParams(path.split('?')[1]).get('permissions') ?? '';
      // Like the hosted signed-in user: a Jira administrator who can browse TD.
      return response({ permissions: { [asked]: { havePermission: true } } });
    }
    if (path === '/rest/api/3/serverInfo') return response({ baseUrl: `https://${HOST}` });
    if (path === '/rest/api/3/issue/TD-1/remotelink') return response(links);
    if (/^\/rest\/api\/3\/project\/TD$/.test(path)) return response({ id: '10190', key: 'TD' });
    if (path.includes('/search/jql')) {
      return response({ isLast: true, issues: [{ id: '66408', key: 'TD-1', fields: { summary: 'TeamGuard Confluence discovery fixture', status: { name: 'To Do', statusCategory: { key: 'new' } }, issuelinks: [] } }] });
    }
    return response({}, 404);
  });
  requestConfluence.mockReset().mockImplementation(async (path: string) => {
    if (path === `/wiki/api/v2/pages/${PAGE}?body-format=storage`) {
      return response({ id: PAGE, spaceId: SPACE, title: 'TeamGuard discovery acceptance fixture', version: { number: 2, createdAt: pageUpdatedAt }, body: { storage: { value: BODY } } });
    }
    return response({}, 404);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Confluence discovery — resolver/client contract (defect D1)', () => {
  it('the real resolver answers with the ApiResult envelope, and refusals keep { ok: false, error }', async () => {
    const found = await ui('discoverConfluenceRemoteLinks', { projectKeys: ['TD'], issueKeys: ['TD-1'] });
    expect(found.ok).toBe(true);
    expect(found.data.candidates).toEqual([expect.objectContaining({ pageId: PAGE, spaceKey: 'ENGS', sourceIssueKey: 'TD-1' })]);
    expect(found.data).toMatchObject({ scannedIssues: 1, scannedLinks: 4, rejectedLinks: 3 });
    expect(found.candidates).toBeUndefined();
    expect(readServerDiscovery(found)).toEqual({ ok: true, candidates: [{ pageId: PAGE, spaceKey: 'ENGS', sourceIssueKey: 'TD-1' }] });

    const refused = await ui('discoverConfluenceRemoteLinks', { projectKeys: ['TD'], issueKeys: ['TGEXEC-1'] });
    expect(refused).toMatchObject({ ok: false, error: { code: 'ISSUE_OUTSIDE_PROJECT_SCOPE' } });
    expect(readServerDiscovery(refused)).toEqual({ ok: false, code: 'ISSUE_OUTSIDE_PROJECT_SCOPE' });
    // Identity still comes only from the Forge invocation: a payload cloudId cannot switch tenant.
    expect((await ui('discoverConfluenceRemoteLinks', { cloudId: 'site-b', projectKeys: ['TD'], issueKeys: ['TD-1'] })).error.code).toBe('TENANT_MISMATCH');
  });

  it('the client still reads the flat answer of the deployed 5.3.0 resolver and drops malformed candidates', () => {
    const flat = { ok: true, candidates: [{ pageId: PAGE, spaceKey: 'ENGS', sourceIssueKey: 'TD-1' }] };
    expect(readServerDiscovery(flat)).toEqual({ ok: true, candidates: [{ pageId: PAGE, spaceKey: 'ENGS', sourceIssueKey: 'TD-1' }] });
    const hostile = { ok: true, data: { candidates: [
      { pageId: '12a', spaceKey: 'ENGS', sourceIssueKey: 'TD-1' },
      { pageId: '1', spaceKey: 'ENGS', sourceIssueKey: 'td-1' },
      { pageId: '2', spaceKey: 'EN GS', sourceIssueKey: 'TD-1' },
      { pageId: '3', spaceKey: null, sourceIssueKey: 'TD-1' },
      { pageId: '3', spaceKey: null, sourceIssueKey: 'TD-1' },
    ] } };
    expect(readServerDiscovery(hostile)).toEqual({ ok: true, candidates: [{ pageId: '3', spaceKey: null, sourceIssueKey: 'TD-1' }] });
    expect(readServerDiscovery({ ok: true, data: {} })).toEqual({ ok: false, code: 'MALFORMED_RESPONSE' });
    expect(readServerDiscovery({ ok: false, error: { code: '<script>' } })).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(readServerDiscovery(null)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });

  it('a discovered page fills the dossier automatically and its verified content reaches the shared server verdict', async () => {
    const analysis = (await ui('runDecisionAnalysis', { projectKeys: ['TD'], seed: 314159, durationAssumptions: [] })).data;
    expect(analysis.evidence.issues.map((i: { key: string }) => i.key)).toEqual(['TD-1']);
    const serverStatuses: any[] = [];
    const call = (key: string) => vi.fn((input?: unknown) => ui(key, input));
    const api: DossierApi = {
      discoverConfluenceRemoteLinks: call('discoverConfluenceRemoteLinks') as any,
      readConfluenceReleaseEvidence: call('readConfluenceReleaseEvidence') as any,
      getMultiRolePolicy: call('getMultiRolePolicy') as any,
      verifyMultiRoleAuditLedger: call('verifyMultiRoleAuditLedger') as any,
      getAuthoritativeReleaseStatus: vi.fn(async (input: unknown) => { const r = await ui('getAuthoritativeReleaseStatus', input); serverStatuses.push(r); return r; }) as any,
    };
    render(
      <ImmuneEvidenceProvider>
        <UnifiedReleaseDossier scope="d1" expectedTenant={SITE} isScenario={false} analysis={analysis} receipt={null} receiptVerified={false}
          immuneState="healthy" recheckState={null} projectKeys={['TD']} seed={314159} api={api} />
      </ImmuneEvidenceProvider>,
    );
    fireEvent.click(screen.getByTestId('unified-release-dossier').querySelector('summary')!);
    // The page ID stays empty: discovery must supply it. Only the numeric space allowlist is typed.
    fireEvent.change(screen.getByPlaceholderText('98765'), { target: { value: SPACE } });
    fireEvent.click(screen.getByRole('button', { name: 'Build unified dossier' }));

    await waitFor(() => expect(screen.getByTestId('unified-dossier-server-verdict')).toBeTruthy());
    const panel = screen.getByTestId('unified-release-dossier').textContent ?? '';
    expect(panel).toMatch(new RegExp(`Discovered 1 linked Confluence page\\(s\\) from Jira remote links \\(first: ${PAGE} from TD-1\\)`));
    expect(panel).not.toMatch(/No same-host Confluence page links found/);
    expect(api.readConfluenceReleaseEvidence).toHaveBeenCalledWith({ pageId: PAGE, allowedSpaceIds: [SPACE] });
    expect(panel).toMatch(new RegExp(`\\[VERIFIED\\] Confluence evidence:\\s*Page ${PAGE} v2 \\(space ${SPACE}`));
    expect(panel).toContain(BODY_SHA.slice(0, 12));

    // The server verdict reads the same discovered page with the same allowlist and hashes the same content.
    expect(api.getAuthoritativeReleaseStatus).toHaveBeenCalledWith(expect.objectContaining({ projectKey: 'TD', confluencePageId: PAGE, allowedSpaceIds: [SPACE] }));
    const server = serverStatuses[0];
    expect(server.confluence).toMatchObject({ status: 'verified', pageId: PAGE, spaceId: SPACE, pageVersion: 2, contentSha256: BODY_SHA });
    expect(server.blockers.join(' ')).not.toMatch(/Confluence/);
    expect(server.verdict).toBe('PARTIAL_UNVERIFIED'); // same as hosted: no estimate on TD-1, no policy configured
    expect(server.executionAuthorized).toBe(false);
    // Rovo/MCP asking about the same page gets the same Confluence binding and the same statusDigest.
    const viaMcp: any = await getReleaseStatus({ projectKey: 'TD', seed: 314159, confluencePageId: PAGE, allowedSpaceIdsCsv: SPACE }, trust);
    expect(viaMcp.confluence.contentSha256).toBe(BODY_SHA);
    expect(viaMcp.statusDigest).toBe(server.statusDigest);
  });

  it('freshness and the space allowlist still refuse a discovered page, and the server verdict blocks', async () => {
    pageUpdatedAt = '2026-12-13T23:00:00.000Z'; // 176 h old, over the 168 h limit
    const stale = await ui('getAuthoritativeReleaseStatus', { projectKey: 'TD', seed: 314159, confluencePageId: PAGE, allowedSpaceIds: [SPACE] });
    expect(stale.confluence.status).toBe('blocked');
    expect(stale.blockers.join(' ')).toMatch(/CONFLUENCE_PAGE_STALE/);
    expect(stale.verdict).toBe('BLOCKED_CONFLICT_OR_STALE');
    pageUpdatedAt = '2026-12-20T23:11:08.787Z';
    const wrongSpace = await ui('getAuthoritativeReleaseStatus', { projectKey: 'TD', seed: 314159, confluencePageId: PAGE, allowedSpaceIds: ['3014673'] });
    expect(wrongSpace.blockers.join(' ')).toMatch(/CONFLUENCE_SPACE_NOT_ALLOWED/);
    expect(wrongSpace.confluence.contentSha256).toBeNull();
  });
});
