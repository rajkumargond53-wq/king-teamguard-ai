/**
 * Bounded Confluence Evidence Discovery from authorized Jira remote links (pure validator/parser).
 *
 * Designed to share exact validation rules between the UI and the future approved backend
 * `discoverConfluenceRemoteLinks` resolver (which reads `/rest/api/3/issue/{key}/remotelink`
 * using the existing `read:jira-work` scope and `api.asUser()` — zero new scopes or egress).
 *
 * Security & memory bounds:
 *   - Max 10 Jira issues scanned, max 20 remote links/issue, max 10 unique Confluence pages.
 *   - Strict HTTPS + exact hostname match against the site's verified Confluence hostname
 *     (rejects foreign hosts, IP literals, userinfo, non-standard ports, and HTTP downgrades).
 *   - Supports only canonical Atlassian Confluence page URL shapes:
 *       1. `/wiki/spaces/{spaceKey}/pages/{pageId}[/...]`
 *       2. `/wiki/pages/viewpage.action?pageId={pageId}`
 *   - Strips query parameters and fragments from returned URLs so tokens can never leak.
 *   - Never stores or returns raw HTML or remote link bodies.
 */
export const CONFLUENCE_DISCOVERY_VERSION = 'king-confluence-discovery.1.0.0' as const;

export const DISCOVERY_LIMITS = Object.freeze({
  maxIssues: 10,
  maxLinksPerIssue: 20,
  maxCandidates: 10,
  maxTitleLength: 160,
  maxUrlLength: 512,
});

export interface RawJiraRemoteLink {
  id?: string | number;
  application?: { type?: string; name?: string };
  object?: { url?: string; title?: string };
}

export interface DiscoveredConfluenceCandidate {
  pageId: string;
  spaceKey: string | null;
  sourceIssueKey: string;
  title: string;
  canonicalUrl: string;
}

export interface ConfluenceDiscoveryResult {
  ok: boolean;
  code: 'DISCOVERED' | 'NO_CANDIDATES' | 'DISCOVERY_RESOLVER_NOT_YET_DEPLOYED' | 'INVALID_SITE_HOST' | 'LIMIT_EXCEEDED';
  candidates: DiscoveredConfluenceCandidate[];
  scannedIssues: number;
  scannedLinks: number;
  rejectedLinks: number;
  reasons: string[];
}

const PAGE_ID_RE = /^\d{1,20}$/;
const SPACE_KEY_RE = /^[A-Za-z0-9_~-]{1,64}$/;
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IP_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$|^\[/;

/** Validates a verified Atlassian site hostname (lowercase, no scheme/path/port/IP). */
export function normalizeSiteHost(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const host = raw.trim().toLowerCase();
  if (!host || host.length > 253 || IP_LITERAL_RE.test(host) || !HOSTNAME_RE.test(host)) return null;
  return host;
}

/**
 * Parses one remote link URL against the exact verified site hostname and optional space allowlist.
 * Returns null for any non-HTTPS, foreign-host, malformed, userinfo, non-default-port, or non-page URL.
 */
export function parseConfluencePageLink(
  rawUrl: string,
  expectedHost: string,
  allowedSpaceKeys?: ReadonlySet<string> | null,
): { pageId: string; spaceKey: string | null; canonicalUrl: string } | null {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > DISCOVERY_LIMITS.maxUrlLength) return null;
  const host = normalizeSiteHost(expectedHost);
  if (!host) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname.toLowerCase() !== host) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  // Shape 1: /wiki/spaces/{spaceKey}/pages/{pageId}[/...]
  const spacesMatch = parsed.pathname.match(/^\/wiki\/spaces\/([^/]+)\/pages\/(\d{1,20})(?:\/.*)?$/);
  if (spacesMatch) {
    const spaceKey = decodeURIComponent(spacesMatch[1]).trim();
    const pageId = spacesMatch[2];
    if (!SPACE_KEY_RE.test(spaceKey) || !PAGE_ID_RE.test(pageId)) return null;
    if (allowedSpaceKeys && !allowedSpaceKeys.has(spaceKey)) return null;
    return {
      pageId,
      spaceKey,
      canonicalUrl: `https://${host}/wiki/spaces/${spaceKey}/pages/${pageId}`,
    };
  }

  // Shape 2: /wiki/pages/viewpage.action?pageId={pageId}
  if (parsed.pathname === '/wiki/pages/viewpage.action') {
    const pageId = (parsed.searchParams.get('pageId') ?? '').trim();
    if (!PAGE_ID_RE.test(pageId)) return null;
    // Without a spaceKey in the URL, the caller MUST still enforce server-side numeric allowedSpaceIds.
    if (allowedSpaceKeys && allowedSpaceKeys.size > 0) return null;
    return {
      pageId,
      spaceKey: null,
      canonicalUrl: `https://${host}/wiki/pages/viewpage.action?pageId=${pageId}`,
    };
  }

  return null;
}

/**
 * Deduplicates and bounds Confluence page candidates discovered across authorized Jira issue remote links.
 * Strictly pure and zero-network.
 */
export function extractConfluenceCandidates(
  linksByIssue: ReadonlyArray<{ issueKey: string; links: readonly RawJiraRemoteLink[] }>,
  expectedHost: string,
  allowedSpaceKeys?: readonly string[],
): ConfluenceDiscoveryResult {
  const host = normalizeSiteHost(expectedHost);
  if (!host) {
    return {
      ok: false,
      code: 'INVALID_SITE_HOST',
      candidates: [],
      scannedIssues: 0,
      scannedLinks: 0,
      rejectedLinks: 0,
      reasons: ['Verified Confluence site hostname is invalid or missing.'],
    };
  }

  const spaceSet = allowedSpaceKeys && allowedSpaceKeys.length > 0
    ? new Set(allowedSpaceKeys.map((k) => k.trim()).filter((k) => SPACE_KEY_RE.test(k)))
    : null;

  const seenPages = new Set<string>();
  const candidates: DiscoveredConfluenceCandidate[] = [];
  let scannedIssues = 0;
  let scannedLinks = 0;
  let rejectedLinks = 0;
  const reasons: string[] = [];

  for (const entry of linksByIssue.slice(0, DISCOVERY_LIMITS.maxIssues)) {
    if (!ISSUE_KEY_RE.test(entry.issueKey)) {
      rejectedLinks += Array.isArray(entry.links) ? entry.links.length : 0;
      continue;
    }
    scannedIssues++;
    const links = Array.isArray(entry.links) ? entry.links.slice(0, DISCOVERY_LIMITS.maxLinksPerIssue) : [];
    if (Array.isArray(entry.links) && entry.links.length > DISCOVERY_LIMITS.maxLinksPerIssue) {
      reasons.push(`${entry.issueKey}: truncated remote links to safety cap ${DISCOVERY_LIMITS.maxLinksPerIssue}.`);
    }
    for (const link of links) {
      scannedLinks++;
      const url = link?.object?.url;
      const parsed = typeof url === 'string' ? parseConfluencePageLink(url, host, spaceSet) : null;
      if (!parsed) {
        rejectedLinks++;
        continue;
      }
      if (seenPages.has(parsed.pageId)) continue;
      if (candidates.length >= DISCOVERY_LIMITS.maxCandidates) {
        reasons.push(`Candidate list capped at ${DISCOVERY_LIMITS.maxCandidates} unique Confluence pages.`);
        return {
          ok: true,
          code: 'DISCOVERED',
          candidates,
          scannedIssues,
          scannedLinks,
          rejectedLinks,
          reasons,
        };
      }
      seenPages.add(parsed.pageId);
      const rawTitle = typeof link?.object?.title === 'string' ? link.object.title.replace(/[\u0000-\u001f]/g, '').trim() : '';
      candidates.push({
        pageId: parsed.pageId,
        spaceKey: parsed.spaceKey,
        sourceIssueKey: entry.issueKey,
        title: rawTitle.slice(0, DISCOVERY_LIMITS.maxTitleLength) || `Confluence page ${parsed.pageId}`,
        canonicalUrl: parsed.canonicalUrl,
      });
    }
  }

  if (linksByIssue.length > DISCOVERY_LIMITS.maxIssues) {
    reasons.push(`Scanned first ${DISCOVERY_LIMITS.maxIssues} issues only (safety cap).`);
  }

  return {
    ok: candidates.length > 0,
    code: candidates.length > 0 ? 'DISCOVERED' : 'NO_CANDIDATES',
    candidates,
    scannedIssues,
    scannedLinks,
    rejectedLinks,
    reasons,
  };
}

/** Fail-closed default until the backend `discoverConfluenceRemoteLinks` resolver is approved & deployed. */
export const DISABLED_REMOTE_LINK_DISCOVERY = Object.freeze({
  enabled: false as const,
  async discover(): Promise<ConfluenceDiscoveryResult> {
    return {
      ok: false,
      code: 'DISCOVERY_RESOLVER_NOT_YET_DEPLOYED',
      candidates: [],
      scannedIssues: 0,
      scannedLinks: 0,
      rejectedLinks: 0,
      reasons: ['Automatic Jira remotelink discovery requires approval to add the discoverConfluenceRemoteLinks resolver in src/jira-admin-page.js (uses existing read:jira-work scope, zero new scopes).'],
    };
  },
});

/** A page the server found on an authorized Jira issue, after the client re-checks its shape. */
export interface ServerDiscoveredPage {
  pageId: string;
  spaceKey: string | null;
  sourceIssueKey: string;
}

export type ServerDiscoveryOutcome =
  | { ok: true; candidates: ServerDiscoveredPage[] }
  | { ok: false; code: string };

const ERROR_CODE = /^[A-Z0-9_]{1,64}$/;

/**
 * Reads the `discoverConfluenceRemoteLinks` resolver answer (defect D1). The resolver answers with the
 * ApiResult envelope `{ ok: true, data: { candidates } }`; Development 5.3.0 answered with the scan
 * flat (`{ ok: true, candidates }`), which is still accepted so an older backend keeps working.
 * Candidates are untrusted: malformed page ids, issue keys or space keys are dropped, never repaired.
 */
export function readServerDiscovery(res: unknown): ServerDiscoveryOutcome {
  if (!res || typeof res !== 'object') return { ok: false, code: 'UNAVAILABLE' };
  const r = res as { ok?: unknown; data?: unknown; error?: { code?: unknown } };
  if (r.ok !== true) {
    const code = r.error?.code;
    return { ok: false, code: typeof code === 'string' && ERROR_CODE.test(code) ? code : 'UNAVAILABLE' };
  }
  const body = (r.data && typeof r.data === 'object' ? r.data : r) as { candidates?: unknown };
  if (!Array.isArray(body.candidates)) return { ok: false, code: 'MALFORMED_RESPONSE' };
  const candidates: ServerDiscoveredPage[] = [];
  const seen = new Set<string>();
  for (const raw of body.candidates.slice(0, DISCOVERY_LIMITS.maxCandidates)) {
    const c = raw as { pageId?: unknown; spaceKey?: unknown; sourceIssueKey?: unknown } | null;
    if (!c || typeof c.pageId !== 'string' || !PAGE_ID_RE.test(c.pageId)) continue;
    if (typeof c.sourceIssueKey !== 'string' || !ISSUE_KEY_RE.test(c.sourceIssueKey)) continue;
    if (c.spaceKey !== null && c.spaceKey !== undefined && (typeof c.spaceKey !== 'string' || !SPACE_KEY_RE.test(c.spaceKey))) continue;
    if (seen.has(c.pageId)) continue;
    seen.add(c.pageId);
    candidates.push({ pageId: c.pageId, spaceKey: typeof c.spaceKey === 'string' ? c.spaceKey : null, sourceIssueKey: c.sourceIssueKey });
  }
  return { ok: true, candidates };
}
