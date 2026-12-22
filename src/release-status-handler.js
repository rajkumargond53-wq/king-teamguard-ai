import { getAuthoritativeReleaseStatus } from './release-status.js';
import { releaseStatusDeps } from './jira-admin-page.js';
import { parseUtcDeadline } from './rovo-read.js';

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,49}$/;
const PAGE_ID_RE = /^\d{1,20}$/;
const SPACE_ID_RE = /^\d{1,20}$/;
// Business inputs declared in manifest.yml, plus the documented optional platform `context`.
const ALLOWED_FIELDS = new Set(['projectKey', 'seed', 'deadline', 'confluencePageId', 'allowedSpaceIdsCsv', 'context']);
// Platform metadata that hosted Rovo adds beside the declared inputs. `orgId` was observed on Development
// (13 Dec 2026, docs/PHASE_5_UNIFIED_FEASIBILITY.md 5B.8) and is tolerated the same way in src/rovo-read.js.
// Its value is never read, validated as authority, returned, stored or logged: the site and user come only from
// the verified invocation (actorOfInvocation). Every other unknown top-level key still fails closed.
const PLATFORM_METADATA_FIELDS = new Set(['orgId']);
const MAX_CSV_LENGTH = 25 * 21;
const MAX_TOP_LEVEL_KEYS = 32;

// Fixed category names only. Unknown key names and all values stay private, including model-written text.
function unknownFieldCategory(key) {
  if (['cloudId', 'moduleKey', 'jira', 'confluence', 'siteUrl', 'workspaceId'].includes(key)) return 'context-member-at-top-level';
  if (['inputs', 'payload', 'arguments', 'params'].includes(key)) return 'input-envelope';
  if (['principal', 'accountId', 'actorAccountId', 'installation', 'installContext', 'tenantId'].includes(key)) return 'identity-like';
  return 'other';
}

function refused(code, message, envelope) {
  console.info(JSON.stringify({ event: 'release_status_refused', code, ...(envelope ? { envelope } : {}), at: new Date().toISOString() }));
  return { ok: false, verdict: 'BLOCKED_CONFLICT_OR_STALE', executionAuthorized: false, serverVerified: false, error: { code, message } };
}

/**
 * Describes the top-level envelope with fixed vocabulary only: which declared inputs and which known platform
 * metadata keys were present, how many keys were unknown and their fixed categories. Never key names outside the
 * fixed sets, never values.
 */
export function describeEnvelope(payload) {
  const keys = Object.keys(payload);
  const unknown = keys.filter((key) => !ALLOWED_FIELDS.has(key) && !PLATFORM_METADATA_FIELDS.has(key));
  return {
    declaredInputs: keys.filter((key) => ALLOWED_FIELDS.has(key)).sort(),
    platformMetadata: keys.filter((key) => PLATFORM_METADATA_FIELDS.has(key)).sort(),
    unknownFieldCount: Math.min(unknown.length, 100),
    unknownFieldCategories: [...new Set(unknown.map(unknownFieldCategory))].sort(),
  };
}

/**
 * Identity for Rovo actions and MCP tools comes from the verified invocation, exactly as in
 * src/atlassian-intelligence.js: one installation context and the calling principal. Nothing in the
 * payload names the site or the user.
 */
export function actorOfInvocation(context) {
  const contexts = context?.installation?.contexts;
  const accountId = context?.principal?.accountId;
  if (!Array.isArray(contexts) || contexts.length !== 1) return null;
  const cloudId = contexts[0]?.cloudId;
  return [cloudId, accountId].every((id) => typeof id === 'string' && id.trim() && id.length <= 256) ? { cloudId, accountId } : null;
}

/**
 * Shared Rovo action & MCP tool handler (`get-release-status`).
 * Strictly read-only. Uses the same server readers as the UI resolver (`releaseStatusDeps`), so the
 * verdict and statusDigest match the UI for the same caller and project.
 */
export async function getReleaseStatus(payload = {}, context = {}) {
  const actor = actorOfInvocation(context);
  if (!actor) return refused('CONTEXT_UNAVAILABLE', 'A verified Jira user and installation are required.');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return refused('INVALID_INPUT', 'Provide the release-status inputs as an object.');
  if (Object.keys(payload).length > MAX_TOP_LEVEL_KEYS) return refused('INVALID_INPUT', 'The request has too many fields.');
  const envelope = describeEnvelope(payload);
  if (envelope.unknownFieldCount) return refused('INVALID_INPUT', 'The request has an unsupported field.', envelope);
  console.info(JSON.stringify({ event: 'release_status_envelope', envelope, at: new Date().toISOString() }));
  if (payload.context !== undefined && (payload.context === null || typeof payload.context !== 'object' || Array.isArray(payload.context))) {
    return refused('INVALID_INPUT', 'The platform context must be an object.');
  }
  if (payload.context?.cloudId !== undefined && payload.context.cloudId !== actor.cloudId) {
    return refused('SITE_MISMATCH', 'The requested site does not match the verified invocation.');
  }
  if (typeof payload.projectKey !== 'string' || !PROJECT_KEY_RE.test(payload.projectKey)) return refused('INVALID_PROJECT_KEY', 'Provide one Jira project key.');
  if (payload.seed !== undefined && !(Number.isSafeInteger(payload.seed) && payload.seed >= 0 && payload.seed <= 0xffffffff)) {
    return refused('INVALID_SEED', 'The seed must be a whole number from 0 to 4294967295.');
  }
  const deadline = parseUtcDeadline(payload.deadline === undefined ? null : payload.deadline);
  if (deadline === undefined) return refused('INVALID_DEADLINE', 'The deadline must be a UTC timestamp such as 2027-02-15T00:00:00Z.');
  const normalized = { projectKey: payload.projectKey, deadline };
  if (payload.seed !== undefined) normalized.seed = payload.seed;
  if (payload.confluencePageId !== undefined) {
    if (typeof payload.confluencePageId !== 'string' || !PAGE_ID_RE.test(payload.confluencePageId.trim())) return refused('INVALID_PAGE_ID', 'The Confluence page ID must be numeric.');
    normalized.confluencePageId = payload.confluencePageId.trim();
  }
  if (payload.allowedSpaceIdsCsv !== undefined) {
    if (typeof payload.allowedSpaceIdsCsv !== 'string' || payload.allowedSpaceIdsCsv.length > MAX_CSV_LENGTH) return refused('INVALID_SPACE_IDS', 'Provide up to 25 numeric space IDs.');
    const ids = [...new Set(payload.allowedSpaceIdsCsv.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
    if (ids.length > 25 || ids.some((id) => !SPACE_ID_RE.test(id))) return refused('INVALID_SPACE_IDS', 'Provide up to 25 numeric space IDs.');
    normalized.allowedSpaceIds = ids;
  }
  return getAuthoritativeReleaseStatus({
    actor: { tenantId: actor.cloudId, accountId: actor.accountId },
    payload: normalized,
    deps: releaseStatusDeps(actor),
  });
}
