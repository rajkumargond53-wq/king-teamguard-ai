import { createHash } from 'node:crypto';
import api, { route } from '@forge/api';

/**
 * Atlassian-native read-only Confluence evidence retrieval (`api.asUser().requestConfluence`).
 *
 * Security & memory guarantees:
 *   - Uses `asUser()` exclusively so Confluence permissions & space security apply. Never uses `asApp()`.
 *   - Preserves Runs on Atlassian eligibility (zero external egress).
 *   - Tenant isolation: `cloudId` comes from Forge invocation context, never from browser payload.
 *   - Allowlist enforcement: caller must supply an explicit `allowedSpaceIds` allowlist (numeric space
 *     IDs). The v2 page response carries `spaceId`, not a space key, so space keys are refused rather
 *     than silently never matching. The returned `spaceId` must itself be a valid numeric ID.
 *     The allowlist narrows a read; authorization is Confluence's own asUser permission.
 *   - Zero-copy / bounded memory: 64 KiB body cap, 5 s timeout, raw HTML body is hashed with SHA-256
 *     and immediately discarded (never stored, returned, or rendered).
 *   - Freshness: rejects future timestamps (> 5 min skew) and stale pages (> maxAgeHours).
 */
export const CONFLUENCE_EVIDENCE_VERSION = 'king-confluence-evidence.1.0.0';
export const CONFLUENCE_LIMITS = Object.freeze({
  maxBodyBytes: 64 * 1024,
  timeoutMs: 5_000,
  maxAgeHours: 168,
  futureSkewMs: 5 * 60_000,
  maxAllowlistSize: 25,
});

const PAGE_ID_RE = /^\d{1,20}$/;
const SPACE_ID_RE = /^\d{1,20}$/;
const TENANT_RE = /^[A-Za-z0-9_.:@/-]{1,120}$/;

function fail(code, message, status = null) {
  console.info(JSON.stringify({ event: 'confluence_evidence_refused', code, ...(status !== null ? { status } : {}), at: new Date().toISOString() }));
  return {
    ok: false,
    source: 'CONFLUENCE_UNVERIFIED',
    isLiveAtlassian: false,
    error: { code, message, ...(status !== null ? { status } : {}) },
  };
}

function normalizeAllowlist(values, regex) {
  if (!Array.isArray(values) || values.length === 0 || values.length > CONFLUENCE_LIMITS.maxAllowlistSize) {
    return null;
  }
  const out = new Set();
  for (const raw of values) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!regex.test(trimmed)) return null;
    out.add(trimmed);
  }
  return out.size > 0 ? out : null;
}

/**
 * Untrusted display text (page and remote-link titles): removes C0/C1 controls, zero-width and
 * bidirectional override characters that can hide or reorder text shown to people or to Rovo.
 */
export function sanitizeUntrustedText(value, maxLength = 160) {
  if (typeof value !== 'string') return null;
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim().slice(0, maxLength);
}

export async function withTimeout(promise, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`Confluence read timed out after ${timeoutMs} ms.`), { code: 'CONFLUENCE_TIMEOUT' })), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Reads at most `limit` bytes. A declared Content-Length over the limit is refused before reading;
 * a streamed body is cut off as soon as it passes the limit; `text()` is the last resort.
 * Returns null when the body is larger than the limit.
 */
export async function readBounded(response, limit) {
  const declared = Number(typeof response.headers?.get === 'function' ? response.headers.get('content-length') : NaN);
  if (Number.isFinite(declared) && declared > limit) return null;
  const body = response.body;
  if (body && typeof body[Symbol.asyncIterator] === 'function') {
    const chunks = []; let size = 0;
    for await (const chunk of body) {
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
      size += bytes.length;
      if (size > limit) { body.destroy?.(); return null; }
      chunks.push(bytes);
    }
    return Buffer.concat(chunks, size).toString('utf8');
  }
  const text = await response.text();
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > limit) return null;
  return text;
}

/**
 * Pure, testable handler (allows injecting `requestConfluence` and `now` in unit tests).
 */
export async function readConfluenceReleaseEvidence({
  actor,
  payload,
  requestConfluence = (path) => api.asUser().requestConfluence(path, { headers: { Accept: 'application/json' } }),
  now = () => Date.now(),
}) {
  // 1. Server-verified tenant & account identity (never from browser payload).
  const tenantId = typeof actor?.tenantId === 'string' && TENANT_RE.test(actor.tenantId.trim()) ? actor.tenantId.trim() : null;
  const accountId = typeof actor?.accountId === 'string' && actor.accountId.trim().length > 0 ? actor.accountId.trim() : null;
  if (!tenantId || !accountId) {
    return fail('IDENTITY_REQUIRED', 'Server-verified tenantId and accountId are required.');
  }

  // 2. Reject any payload attempt to override tenant/cloudId.
  if (payload?.cloudId !== undefined && String(payload.cloudId).trim() !== tenantId) {
    return fail('TENANT_MISMATCH', 'Requested cloudId does not match the Forge installation tenant.');
  }

  // 3. Strict pageId and space allowlist validation.
  const pageId = typeof payload?.pageId === 'string' ? payload.pageId.trim() : '';
  if (!PAGE_ID_RE.test(pageId)) {
    return fail('INVALID_PAGE_ID', 'Confluence pageId must be 1 to 20 decimal digits.');
  }
  if (payload?.allowedSpaceKeys !== undefined) {
    return fail('SPACE_KEYS_NOT_SUPPORTED', 'Use allowedSpaceIds: Confluence v2 pages report a numeric spaceId, and resolving keys would need an unapproved scope.');
  }
  if (payload?.allowedSpaceIds === undefined) {
    return fail('SPACE_ALLOWLIST_REQUIRED', 'An explicit allowedSpaceIds allowlist is required.');
  }
  const allowedSpaceIds = normalizeAllowlist(payload.allowedSpaceIds, SPACE_ID_RE);
  if (!allowedSpaceIds) {
    return fail('INVALID_SPACE_ALLOWLIST', `allowedSpaceIds must be 1 to ${CONFLUENCE_LIMITS.maxAllowlistSize} numeric Confluence space IDs.`);
  }

  const maxAgeHours = Number.isFinite(payload?.maxAgeHours) && payload.maxAgeHours > 0
    ? Math.min(payload.maxAgeHours, CONFLUENCE_LIMITS.maxAgeHours)
    : CONFLUENCE_LIMITS.maxAgeHours;

  // 4. Bounded read-only asUser() Confluence REST v2 call.
  // One deadline covers the request AND the body read.
  const deadline = Date.now() + CONFLUENCE_LIMITS.timeoutMs;
  let response;
  try {
    const path = route`/wiki/api/v2/pages/${pageId}?body-format=storage`;
    response = await withTimeout(requestConfluence(path), CONFLUENCE_LIMITS.timeoutMs);
  } catch (err) {
    if (err?.code === 'CONFLUENCE_TIMEOUT') return fail('CONFLUENCE_TIMEOUT', err.message);
    return fail('CONFLUENCE_UNAVAILABLE', 'Confluence evidence read failed.');
  }

  if (!response || typeof response.status !== 'number') {
    return fail('CONFLUENCE_MALFORMED', 'Confluence returned an unreadable response.');
  }
  if (response.status === 401 || response.status === 403) {
    return fail('CONFLUENCE_ACCESS_DENIED', 'Current user is not permitted to read this Confluence page.', response.status);
  }
  if (response.status === 404) {
    return fail('CONFLUENCE_NOT_FOUND', 'Confluence page was not found or is not visible to this user.', 404);
  }
  if (response.status === 429) {
    return fail('CONFLUENCE_RATE_LIMITED', 'Confluence rate limit reached; failing closed without retrying.', 429);
  }
  if (response.status < 200 || response.status >= 300) {
    return fail('CONFLUENCE_HTTP_ERROR', `Confluence returned HTTP ${response.status}.`, response.status);
  }

  // 5. Bounded body size check before parsing.
  let rawText;
  try {
    rawText = await withTimeout(readBounded(response, CONFLUENCE_LIMITS.maxBodyBytes), Math.max(1, deadline - Date.now()));
  } catch (err) {
    if (err?.code === 'CONFLUENCE_TIMEOUT') return fail('CONFLUENCE_TIMEOUT', 'Confluence body read timed out.');
    return fail('CONFLUENCE_MALFORMED', 'Confluence response body could not be read.');
  }
  if (rawText === null) {
    return fail('CONFLUENCE_RESPONSE_TOO_LARGE', `Confluence response exceeded ${CONFLUENCE_LIMITS.maxBodyBytes} bytes.`);
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    return fail('CONFLUENCE_MALFORMED', 'Confluence response was not valid JSON.');
  }
  // Drop raw response text reference immediately for bounded memory.
  rawText = '';

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return fail('CONFLUENCE_MALFORMED', 'Confluence page payload must be an object.');
  }
  const returnedId = data.id !== undefined ? String(data.id) : '';
  if (returnedId !== pageId) {
    return fail('CONFLUENCE_PAGE_MISMATCH', 'Returned page id did not match the requested pageId.');
  }

  const spaceId = typeof data.spaceId === 'string' || typeof data.spaceId === 'number' ? String(data.spaceId).trim() : '';
  if (!SPACE_ID_RE.test(spaceId)) {
    return fail('CONFLUENCE_SPACE_ID_INVALID', 'Confluence page did not report a valid numeric spaceId.');
  }
  if (!allowedSpaceIds.has(spaceId)) {
    return fail('CONFLUENCE_SPACE_NOT_ALLOWED', 'Confluence page does not belong to an allowlisted space.');
  }

  const versionNumber = Number.isSafeInteger(data.version?.number) ? data.version.number : null;
  const updatedAt = typeof data.version?.createdAt === 'string' ? data.version.createdAt : null;
  const updatedMs = updatedAt ? Date.parse(updatedAt) : NaN;
  const nowMs = now();
  if (versionNumber === null || !Number.isFinite(updatedMs)) {
    return fail('CONFLUENCE_MALFORMED', 'Confluence page missing valid version number or timestamp.');
  }
  if (updatedMs > nowMs + CONFLUENCE_LIMITS.futureSkewMs) {
    return fail('CONFLUENCE_IN_FUTURE', 'Confluence page timestamp is in the future beyond allowed clock skew.');
  }
  if (nowMs - updatedMs > maxAgeHours * 3_600_000) {
    return fail('CONFLUENCE_PAGE_STALE', `Confluence page is ${Math.floor((nowMs - updatedMs) / 3_600_000)} hours old (limit ${maxAgeHours}).`);
  }

  // Zero-copy digest: hash the storage value in place, keep only scalars, and drop the parsed page.
  const contentSha256 = createHash('sha256').update(typeof data.body?.storage?.value === 'string' ? data.body.storage.value : '', 'utf8').digest('hex');
  const title = sanitizeUntrustedText(data.title, 200) ?? '';
  data = null;

  return {
    ok: true,
    version: CONFLUENCE_EVIDENCE_VERSION,
    source: 'ATLASSIAN_CONFLUENCE_NATIVE_READ_ONLY',
    isLiveAtlassian: true,
    fresh: true,
    tenantId,
    pageId,
    spaceId,
    title,
    pageVersion: versionNumber,
    updatedAt: new Date(updatedMs).toISOString(),
    contentSha256,
    fetchedAt: new Date(nowMs).toISOString(),
  };
}
