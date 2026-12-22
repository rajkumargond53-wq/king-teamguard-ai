import api, { route } from '@forge/api';
import { readBounded, sanitizeUntrustedText, withTimeout } from './confluence-evidence.js';

/**
 * Bounded Server-Side Confluence Remote-Link Discovery (`api.asUser()`, existing `read:jira-work` scope).
 *
 * Security & memory guarantees:
 *   - Uses `asUser()` exclusively (never `asApp()`), so Jira Browse Projects & issue security apply.
 *   - Resolves the site's verified Confluence hostname from Jira `/rest/api/3/serverInfo` (`baseUrl`)
 *     — never trusts a client-supplied hostname alone.
 *   - Hard bounds: max 5 projectKeys, max 10 issues, max 20 links/issue, max 10 unique pages,
 *     64 KiB body cap per response (Content-Length and streamed), 5 s per request including the body,
 *     and a 15 s budget for the whole scan so it ends inside the 25 s resolver limit.
 *   - Strict HTTPS + exact hostname match (rejects foreign hosts, IP literals, userinfo, non-443 ports).
 *   - Strips query/hash tokens from canonical URLs. Zero raw HTML or secret storage.
 *   - Structured INFO refusal telemetry without URLs, titles, tokens, or PII.
 */
export const CONFLUENCE_DISCOVERY_VERSION = 'king-confluence-discovery.1.0.0';
export const DISCOVERY_LIMITS = Object.freeze({
  maxProjects: 5,
  maxIssues: 10,
  maxLinksPerIssue: 20,
  maxCandidates: 10,
  maxBodyBytes: 64 * 1024,
  timeoutMs: 5_000,
  totalBudgetMs: 15_000,
  maxTitleLength: 160,
  maxUrlLength: 512,
});

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,49}$/;
const ISSUE_KEY_RE = /^([A-Z][A-Z0-9_]{0,49})-[1-9][0-9]{0,9}$/;
const PAGE_ID_RE = /^\d{1,20}$/;
const SPACE_KEY_RE = /^[A-Za-z0-9_~-]{1,64}$/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IP_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$|^\[/;
const TENANT_RE = /^[A-Za-z0-9_.:@/-]{1,120}$/;

function logRefusal(code, details = {}) {
  console.info(JSON.stringify({ event: 'confluence_discovery_refused', code, ...details, at: new Date().toISOString() }));
}

function fail(code, message, details = {}) {
  logRefusal(code, details);
  return {
    ok: false,
    version: CONFLUENCE_DISCOVERY_VERSION,
    candidates: [],
    scannedIssues: details.scannedIssues ?? 0,
    scannedLinks: details.scannedLinks ?? 0,
    rejectedLinks: details.rejectedLinks ?? 0,
    error: { code, message },
  };
}

function normalizeSiteHost(raw) {
  if (typeof raw !== 'string') return null;
  const host = raw.trim().toLowerCase();
  if (!host || host.length > 253 || IP_LITERAL_RE.test(host) || !HOSTNAME_RE.test(host)) return null;
  return host;
}

export function parseConfluenceRemoteUrl(rawUrl, expectedHost, allowedSpaceKeys = null) {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > DISCOVERY_LIMITS.maxUrlLength) return null;
  const host = normalizeSiteHost(expectedHost);
  if (!host) return null;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname.toLowerCase() !== host) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const spacesMatch = parsed.pathname.match(/^\/wiki\/spaces\/([^/]+)\/pages\/(\d{1,20})(?:\/.*)?$/);
  if (spacesMatch) {
    let spaceKey;
    try { spaceKey = decodeURIComponent(spacesMatch[1]).trim(); } catch { return null; }
    const pageId = spacesMatch[2];
    if (!SPACE_KEY_RE.test(spaceKey) || !PAGE_ID_RE.test(pageId)) return null;
    if (allowedSpaceKeys && allowedSpaceKeys.size > 0 && !allowedSpaceKeys.has(spaceKey)) return null;
    return {
      pageId,
      spaceKey,
      canonicalUrl: `https://${host}/wiki/spaces/${spaceKey}/pages/${pageId}`,
    };
  }

  if (parsed.pathname === '/wiki/pages/viewpage.action') {
    const pageId = (parsed.searchParams.get('pageId') ?? '').trim();
    if (!PAGE_ID_RE.test(pageId)) return null;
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
 * One deadline covers the request AND the body read. The body is cut off past 64 KiB using the same
 * bounded reader as the Confluence evidence read (declared Content-Length, then streamed size).
 */
async function readBoundedJson(promise, timeoutMs) {
  const read = async () => {
    const response = await promise;
    if (!response || typeof response.status !== 'number') return { ok: false, code: 'MALFORMED_RESPONSE' };
    if (response.status === 401 || response.status === 403) return { ok: false, code: 'ACCESS_DENIED', status: response.status };
    if (response.status === 404) return { ok: false, code: 'NOT_FOUND', status: 404 };
    if (response.status === 429) return { ok: false, code: 'RATE_LIMITED', status: 429 };
    if (response.status < 200 || response.status >= 300) return { ok: false, code: 'HTTP_ERROR', status: response.status };
    let text;
    try { text = await readBounded(response, DISCOVERY_LIMITS.maxBodyBytes); } catch { return { ok: false, code: 'MALFORMED_RESPONSE' }; }
    if (text === null) return { ok: false, code: 'RESPONSE_TOO_LARGE' };
    try { return { ok: true, data: JSON.parse(text) }; } catch { return { ok: false, code: 'MALFORMED_RESPONSE' }; }
  };
  try {
    return await withTimeout(read(), timeoutMs);
  } catch (error) {
    if (error?.code === 'CONFLUENCE_TIMEOUT') throw Object.assign(new Error('timeout'), { code: 'TIMEOUT' });
    throw error;
  }
}

export async function discoverConfluenceRemoteLinks({
  actor,
  payload,
  requestJira = (path) => api.asUser().requestJira(path, { headers: { Accept: 'application/json' } }),
  clock = () => Date.now(),
}) {
  const scanStarted = clock();
  // 1. Server-verified identity (never from payload).
  const tenantId = typeof actor?.tenantId === 'string' && TENANT_RE.test(actor.tenantId.trim()) ? actor.tenantId.trim() : null;
  const accountId = typeof actor?.accountId === 'string' && actor.accountId.trim().length > 0 ? actor.accountId.trim() : null;
  if (!tenantId || !accountId) {
    return fail('IDENTITY_REQUIRED', 'Server-verified tenantId and accountId are required.');
  }
  if (payload?.cloudId !== undefined && String(payload.cloudId).trim() !== tenantId) {
    return fail('TENANT_MISMATCH', 'Requested cloudId does not match the Forge installation tenant.');
  }

  // 2. Validate authorized projectKeys and issueKeys.
  const rawProjects = Array.isArray(payload?.projectKeys) ? payload.projectKeys : [];
  if (rawProjects.length === 0 || rawProjects.length > DISCOVERY_LIMITS.maxProjects) {
    return fail('INVALID_PROJECTS', `Provide 1 to ${DISCOVERY_LIMITS.maxProjects} valid project keys.`);
  }
  const projectSet = new Set();
  for (const p of rawProjects) {
    if (typeof p !== 'string' || !PROJECT_KEY_RE.test(p.trim())) {
      return fail('INVALID_PROJECTS', 'One or more project keys are invalid.');
    }
    projectSet.add(p.trim());
  }

  const rawIssues = Array.isArray(payload?.issueKeys) ? payload.issueKeys : [];
  if (rawIssues.length === 0) {
    return fail('INVALID_ISSUES', 'Provide at least one Jira issue key to inspect remote links.');
  }
  const issueKeys = [];
  const seenIssue = new Set();
  for (const rawKey of rawIssues) {
    if (issueKeys.length >= DISCOVERY_LIMITS.maxIssues) break;
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    const match = ISSUE_KEY_RE.exec(key);
    if (!match || !projectSet.has(match[1])) {
      return fail('ISSUE_OUTSIDE_PROJECT_SCOPE', 'Every issue key must belong to the supplied authorized projectKeys.');
    }
    if (!seenIssue.has(key)) {
      seenIssue.add(key);
      issueKeys.push(key);
    }
  }

  let allowedSpaceKeys = null;
  if (Array.isArray(payload?.allowedSpaceKeys) && payload.allowedSpaceKeys.length > 0) {
    allowedSpaceKeys = new Set();
    for (const sk of payload.allowedSpaceKeys.slice(0, 25)) {
      if (typeof sk !== 'string' || !SPACE_KEY_RE.test(sk.trim())) {
        return fail('INVALID_SPACE_KEY', 'One or more allowedSpaceKeys are invalid.');
      }
      allowedSpaceKeys.add(sk.trim());
    }
  }

  // 3. Resolve verified Jira/Confluence site hostname server-side via asUser().
  let serverInfo;
  try {
    serverInfo = await readBoundedJson(requestJira(route`/rest/api/3/serverInfo`), DISCOVERY_LIMITS.timeoutMs);
  } catch (err) {
    return fail(err?.code === 'TIMEOUT' ? 'SITE_HOST_TIMEOUT' : 'SITE_HOST_UNAVAILABLE', 'Could not verify site hostname from Jira.');
  }
  if (!serverInfo.ok || typeof serverInfo.data?.baseUrl !== 'string') {
    return fail('SITE_HOST_UNAVAILABLE', 'Could not verify site hostname from Jira.');
  }
  let verifiedHost = null;
  try {
    const base = new URL(serverInfo.data.baseUrl);
    if (base.protocol === 'https:') verifiedHost = normalizeSiteHost(base.hostname);
  } catch {
    verifiedHost = null;
  }
  if (!verifiedHost) {
    return fail('INVALID_SITE_HOST', 'Jira serverInfo returned an invalid site hostname.');
  }
  if (payload?.expectedHost !== undefined && normalizeSiteHost(payload.expectedHost) !== verifiedHost) {
    return fail('SITE_HOST_MISMATCH', 'Supplied expectedHost does not match the server-verified site hostname.');
  }

  // 4. Bounded read-only remotelink scan (asUser()).
  const candidates = [];
  const seenPages = new Set();
  const warnings = [];
  let scannedIssues = 0;
  let scannedLinks = 0;
  let rejectedLinks = 0;

  for (const key of issueKeys) {
    if (candidates.length >= DISCOVERY_LIMITS.maxCandidates) break;
    const remainingMs = DISCOVERY_LIMITS.totalBudgetMs - (clock() - scanStarted);
    if (remainingMs <= 0) {
      logRefusal('SCAN_BUDGET_REACHED', { scannedIssues, scannedLinks });
      warnings.push('Time budget reached; stopped scanning remaining issues.');
      break;
    }
    scannedIssues++;
    let linksRes;
    try {
      linksRes = await readBoundedJson(requestJira(route`/rest/api/3/issue/${key}/remotelink`), Math.min(DISCOVERY_LIMITS.timeoutMs, remainingMs));
    } catch (err) {
      if (err?.code === 'TIMEOUT') {
        warnings.push(`${key}: remote link read timed out.`);
        continue;
      }
      warnings.push(`${key}: remote link read failed.`);
      continue;
    }
    if (!linksRes.ok || !Array.isArray(linksRes.data)) {
      if (linksRes.code === 'RATE_LIMITED') {
        logRefusal('RATE_LIMITED', { scannedIssues, scannedLinks });
        warnings.push('Jira rate limit reached; stopped scanning remaining issues.');
        break;
      }
      rejectedLinks++;
      continue;
    }
    const list = linksRes.data.slice(0, DISCOVERY_LIMITS.maxLinksPerIssue);
    for (const link of list) {
      scannedLinks++;
      const url = link?.object?.url;
      const parsed = typeof url === 'string' ? parseConfluenceRemoteUrl(url, verifiedHost, allowedSpaceKeys) : null;
      if (!parsed) {
        rejectedLinks++;
        continue;
      }
      if (seenPages.has(parsed.pageId)) continue;
      if (candidates.length >= DISCOVERY_LIMITS.maxCandidates) break;
      seenPages.add(parsed.pageId);
      const rawTitle = sanitizeUntrustedText(link?.object?.title, DISCOVERY_LIMITS.maxTitleLength) ?? '';
      candidates.push({
        pageId: parsed.pageId,
        spaceKey: parsed.spaceKey,
        sourceIssueKey: key,
        title: rawTitle || `Confluence page ${parsed.pageId}`,
        canonicalUrl: parsed.canonicalUrl,
        untrustedTitle: true,
      });
    }
  }

  console.info(JSON.stringify({
    event: 'confluence_discovery_completed',
    scannedIssues,
    scannedLinks,
    candidateCount: candidates.length,
    rejectedLinks,
    at: new Date().toISOString(),
  }));

  return {
    ok: true,
    version: CONFLUENCE_DISCOVERY_VERSION,
    verifiedHost,
    tenantId,
    candidates,
    scannedIssues,
    scannedLinks,
    rejectedLinks,
    warnings,
    untrustedFields: ['candidates[].title'],
  };
}
