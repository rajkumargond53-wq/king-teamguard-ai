import { createHash, randomBytes } from 'node:crypto';
import { getAppContext } from '@forge/api';
import kvs, { WhereConditions } from '@forge/kvs';

/**
 * Phase D: Scheduled Autonomous Continuous Assurance Infrastructure (DISABLED BY DEFAULT).
 *
 * STATUS: local infrastructure complete (hourly trigger wired in `manifest.yml`, dedicated
 * tenant-scoped KVS namespaces outside locked `governance` entity). Runtime activation
 * remains OFF by default (`SCHEDULED_ASSURANCE_ENABLED = false` and env var unset).
 *
 * Critical Forge unattended execution identity model (mirrors `src/analysis-jobs.js`):
 *   - Scheduled triggers have NO interactive signed-in user; `api.asUser()` is NEVER available.
 *   - Unattended `api.asApp()` reads against Jira or Confluence MUST NOT be used silently
 *     because they would bypass per-user issue security and project permissions.
 *   - Therefore, unattended ticks operate strictly in **`sealed-snapshot-only`** mode: they
 *     monitor snapshot freshness and compare already-sealed, user-captured snapshots only.
 *     **`liveSourceDriftChecked` is ALWAYS `false`** — this never claims live monitoring.
 *
 * Dedicated KVS key namespaces (under existing `storage:app` scope; never touches `governance`
 * entity or `job:` / `jobs-active:` keys):
 *   - `assurance-optin:<siteHash>`
 *   - `assurance-watch:<siteHash>:<watchId>`
 *   - `assurance-latest:<siteHash>:<projectKey>:<kind>`
 *   - `assurance-lease:<siteHash>`
 *   - `assurance-cancel:<siteHash>:<watchId>` (cancellation marker; see `cancelWatch`)
 *
 * Activation gate: ticks run only when `environmentType === 'DEVELOPMENT'` AND
 * `TEAMGUARD_SCHEDULED_ASSURANCE === 'on'` (a Forge variable only the app developer can set).
 * `SCHEDULED_ASSURANCE_ENABLED` is the documented code default and is reported in status; it is
 * not a third runtime switch. Opt-in and sealing resolvers are refused outside Development.
 *
 * Zero autonomous execution, zero Jira/Confluence writes, zero external egress, zero new
 * dependencies. Preserves 1,000-iteration forecasting (`expectedRunCount: 1000`).
 */
export const SCHEDULED_ASSURANCE_VERSION = 'king-scheduled-assurance.2.0.0';
export const SCHEDULED_ASSURANCE_ENABLED = false;
export const ACTIVATION_VARIABLE = 'TEAMGUARD_SCHEDULED_ASSURANCE';

export const ASSURANCE_KEY_PREFIXES = Object.freeze({
  optIn: 'assurance-optin:',
  watch: 'assurance-watch:',
  latest: 'assurance-latest:',
  lease: 'assurance-lease:',
  cancel: 'assurance-cancel:',
});

/** Watch kinds the server can derive from its own reads. Client-built digests are never sealed. */
export const SERVER_SEALABLE_KINDS = Object.freeze(['receipt', 'history']);
const MAX_VISIBILITY_CHECKS = 10;

export const SCHEDULED_ASSURANCE_LIMITS = Object.freeze({
  maxTenants: 10,
  maxProjectsPerTenant: 5,
  maxWatchesPerTenant: 50,
  maxBatchSize: 10,
  maxConcurrencyPerTenant: 1,
  minIntervalMinutes: 60,
  maxAgeHours: 168,
  futureSkewMs: 5 * 60_000,
  maxConsecutiveFailures: 3,
  baseBackoffMs: 1_000,
  maxBackoffMs: 30_000,
  tickBudgetMs: 20_000,
  leaseTtlSeconds: 120,
  maxValueBytes: 200 * 1024,
  expectedRunCount: 1_000,
  /** Hard invariants enforced at runtime (cannot be overridden by policy or payload). */
  asUserAllowedInTrigger: false,
  asAppProductReadsAllowed: false,
  autonomousExecutionAllowed: false,
});

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,49}$/;
const HEX64_RE = /^[a-f0-9]{64}$/;
const WATCH_ID_RE = /^[a-f0-9]{24}$/;
const INSTALL_SITE_RE = /^ari:cloud:jira::site\/([A-Za-z0-9-]{1,128})$/;
const VALID_KINDS = new Set(['receipt', 'dossier', 'release', 'history', 'job']);

export class ScheduledAssuranceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ScheduledAssuranceError';
    this.code = code;
  }
}

function sha256Canonical(value) {
  const sort = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(sort);
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sort(v[k]);
    return out;
  };
  return createHash('sha256').update(JSON.stringify(sort(value)), 'utf8').digest('hex');
}

function defaultAudit(entry) {
  console.info(JSON.stringify({ ...entry, at: new Date().toISOString() }));
}

/** Hashed site identifier so raw tenant IDs never appear in KVS keys. */
export function assuranceSiteHash(tenantId) {
  return createHash('sha256').update(String(tenantId), 'utf8').digest('hex').slice(0, 32);
}

export function assuranceOptInKey(tenantId) {
  return `${ASSURANCE_KEY_PREFIXES.optIn}${assuranceSiteHash(tenantId)}`;
}

export function assuranceWatchPrefix(tenantId) {
  return `${ASSURANCE_KEY_PREFIXES.watch}${assuranceSiteHash(tenantId)}:`;
}

export function assuranceWatchKey(tenantId, watchId) {
  if (!WATCH_ID_RE.test(watchId ?? '')) {
    throw new ScheduledAssuranceError('INVALID_WATCH_ID', 'Watch identifier must be 24 lowercase hex characters.');
  }
  return `${assuranceWatchPrefix(tenantId)}${watchId}`;
}

export function assuranceLatestKey(tenantId, projectKey, kind) {
  if (!PROJECT_KEY_RE.test(projectKey ?? '') || !VALID_KINDS.has(kind)) {
    throw new ScheduledAssuranceError('INVALID_WATCH_KEY', 'Invalid projectKey or watch kind.');
  }
  return `${ASSURANCE_KEY_PREFIXES.latest}${assuranceSiteHash(tenantId)}:${projectKey}:${kind}`;
}

export function assuranceLeaseKey(tenantId) {
  return `${ASSURANCE_KEY_PREFIXES.lease}${assuranceSiteHash(tenantId)}`;
}

export function assuranceCancelKey(tenantId, watchId) {
  if (!WATCH_ID_RE.test(watchId ?? '')) {
    throw new ScheduledAssuranceError('INVALID_WATCH_ID', 'Watch identifier must be 24 lowercase hex characters.');
  }
  return `${ASSURANCE_KEY_PREFIXES.cancel}${assuranceSiteHash(tenantId)}:${watchId}`;
}

/**
 * Build a sealed snapshot ONLY from server reads made as the calling user. `readers` are wired by the
 * resolver to the existing asUser() Jira analysis (receipt) and history readers. Nothing the page sends
 * becomes a digest, timestamp, synthetic flag or calibration state.
 * @param {{ tenantId: string, projectKey: string, kind: string, readers: { readReceipt?: (projectKey: string) => Promise<any>, readHistory?: (projectKey: string) => Promise<any> } }} input
 */
export async function buildServerSealedSnapshot({ tenantId, projectKey, kind, readers }) {
  if (!SERVER_SEALABLE_KINDS.includes(kind)) {
    throw new ScheduledAssuranceError('KIND_NOT_SERVER_SEALABLE', `Only ${SERVER_SEALABLE_KINDS.join(' and ')} watches can be sealed from server reads.`);
  }
  if (!PROJECT_KEY_RE.test(projectKey ?? '')) {
    throw new ScheduledAssuranceError('INVALID_PROJECT_KEY', 'A valid Jira project key is required.');
  }
  let fields;
  if (kind === 'receipt') {
    const r = readers?.readReceipt ? await readers.readReceipt(projectKey) : null;
    if (!r?.ok || r.receiptState !== 'complete' || !HEX64_RE.test(r.receiptDigest ?? '') || typeof r.capturedAt !== 'string') {
      throw new ScheduledAssuranceError('SERVER_EVIDENCE_UNAVAILABLE', `A complete server-verified Math Receipt is required to seal (${r?.code ?? r?.receiptState ?? 'unavailable'}).`);
    }
    fields = { receiptDigest: r.receiptDigest, capturedAt: r.capturedAt, runCount: r.runCount ?? SCHEDULED_ASSURANCE_LIMITS.expectedRunCount };
  } else {
    const h = readers?.readHistory ? await readers.readHistory(projectKey) : null;
    const s = h?.ok ? h.summary : null;
    if (!s || s.state !== 'computed' || typeof s.capturedAt !== 'string' || !HEX64_RE.test(s.forecastDigest ?? '')) {
      throw new ScheduledAssuranceError('SERVER_EVIDENCE_UNAVAILABLE', `Complete live Jira history is required to seal (${h?.code ?? s?.state ?? 'unavailable'}).`);
    }
    fields = {
      forecastDigest: s.forecastDigest,
      accuracyDigest: HEX64_RE.test(s.accuracyDigest ?? '') ? s.accuracyDigest : null,
      calibrationState: s.calibrationState === 'reported' ? 'reported' : 'withheld',
      miscalibratedMethods: Array.isArray(s.miscalibratedMethods) ? s.miscalibratedMethods.filter((m) => typeof m === 'string').slice(0, 4) : [],
      capturedAt: s.capturedAt,
      runCount: s.runCount ?? SCHEDULED_ASSURANCE_LIMITS.expectedRunCount,
    };
  }
  const body = { tenantId, projectKey, kind, isSynthetic: false, sealedBy: 'server-asUser', ...fields };
  return { ...body, sealedDigest: sha256Canonical(body) };
}

function assertKvsStorable(key, value) {
  if (typeof key !== 'string' || key.length === 0 || key.length > 256) {
    throw new ScheduledAssuranceError('STORE_KEY_INVALID', 'Invalid assurance storage key.');
  }
  const bytes = Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
  if (bytes > SCHEDULED_ASSURANCE_LIMITS.maxValueBytes) {
    throw new ScheduledAssuranceError('STORE_VALUE_TOO_LARGE', `Assurance record exceeds ${SCHEDULED_ASSURANCE_LIMITS.maxValueBytes} bytes.`);
  }
}

/**
 * Forge KVS adapter for dedicated `assurance-optin:`, `assurance-watch:`, `assurance-latest:`,
 * and `assurance-lease:` namespaces. Mirrors `kvsJobStore` in `src/analysis-jobs.js`.
 */
export function kvsAssuranceStore(client = kvs, where = WhereConditions) {
  return {
    async get(key) {
      return (await client.get(key)) ?? null;
    },
    async set(key, value, ttlSeconds) {
      assertKvsStorable(key, value);
      await (ttlSeconds ? client.set(key, value, { ttl: { value: ttlSeconds, unit: 'SECONDS' } }) : client.set(key, value));
    },
    async delete(key) {
      await client.delete(key);
    },
    async createLease(key, value, ttlSeconds) {
      assertKvsStorable(key, value);
      try {
        await client.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: ttlSeconds, unit: 'SECONDS' } });
        return true;
      } catch (error) {
        const existing = await client.get(key);
        if (existing && typeof existing === 'object' && existing.token === value.token) return true;
        if (existing !== undefined && existing !== null) return false;
        throw error;
      }
    },
    async releaseLease(key, token) {
      const existing = await client.get(key);
      if (existing && typeof existing === 'object' && existing.token === token) {
        await client.delete(key);
        return true;
      }
      return false;
    },
    async listByPrefix(prefix, limit) {
      const cap = Math.max(1, Math.min(limit, SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant));
      const keys = [];
      let cursor;
      do {
        let query = client.query().where('key', where.beginsWith(prefix)).limit(Math.min(100, cap - keys.length));
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        for (const item of page.results ?? []) {
          if (item?.key) keys.push(item.key);
        }
        cursor = page.nextCursor;
      } while (cursor && keys.length < cap);
      return keys.slice(0, cap);
    },
  };
}

/**
 * Derive verified tenantId from Forge's `installContext`. Mirrors `src/analysis-jobs.js`.
 */
export function tenantFromInstallContext(installContext) {
  const match = typeof installContext === 'string' ? INSTALL_SITE_RE.exec(installContext) : null;
  return match ? match[1] : null;
}

/**
 * Server-side activation gate. OFF unless BOTH `environmentType === 'DEVELOPMENT'` AND
 * `TEAMGUARD_SCHEDULED_ASSURANCE === 'on'`. Staging and Production always refuse.
 */
/** @param {{ env?: Record<string, string | undefined>, appContext?: () => ({ environmentType?: string | null } | null | undefined) }} [options] */
export function scheduledAssuranceActivation({ env = process.env, appContext = () => getAppContext() } = {}) {
  let environmentType = null;
  try {
    environmentType = appContext()?.environmentType ?? null;
  } catch {
    environmentType = null;
  }
  const requested = env?.[ACTIVATION_VARIABLE] === 'on';
  return {
    enabled: requested && environmentType === 'DEVELOPMENT',
    requested,
    environmentType,
    codeDefaultEnabled: SCHEDULED_ASSURANCE_ENABLED,
    maxConcurrencyPerTenant: SCHEDULED_ASSURANCE_LIMITS.maxConcurrencyPerTenant,
  };
}

/**
 * Enforce unattended Forge execution identity rules on scheduled ticks.
 * Fails closed if the caller tries to use interactive `asUser()`, unapproved `asApp()` product
 * reads, or an invalid/mismatched `installContext` tenant.
 */
export function assertUnattendedIdentity(triggerContext = {}) {
  if (triggerContext.usesAsUser === true || triggerContext.asUserClient !== undefined) {
    throw new ScheduledAssuranceError(
      'UNATTENDED_AS_USER_FORBIDDEN',
      'Scheduled triggers have no interactive user identity; api.asUser() is forbidden.',
    );
  }
  if (triggerContext.usesAsAppProductRead === true || triggerContext.asAppClient !== undefined) {
    throw new ScheduledAssuranceError(
      'UNATTENDED_AS_APP_FORBIDDEN',
      'Unattended api.asApp() product reads are disabled without separate approval and permission model.',
    );
  }
  const tenantId = tenantFromInstallContext(triggerContext.installContext);
  if (!tenantId) {
    throw new ScheduledAssuranceError(
      'TENANT_CONTEXT_INVALID',
      'Unattended trigger requires a valid Forge Jira site installContext.',
    );
  }
  if (triggerContext.cloudId !== undefined && triggerContext.cloudId !== tenantId) {
    throw new ScheduledAssuranceError(
      'TENANT_MISMATCH',
      'Trigger cloudId does not match the verified installContext site.',
    );
  }
  return { tenantId, executionMode: 'sealed-snapshot-only' };
}

/**
 * Validate explicit tenant/project opt-in policy set by a verified global site admin.
 * Default state is ALWAYS disabled (`enabled: false`).
 */
export function validateOptInPolicy(policy, actor) {
  if (!actor || typeof actor.tenantId !== 'string' || !actor.tenantId.trim() || typeof actor.accountId !== 'string' || !actor.accountId.trim()) {
    throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified tenantId and accountId are required.');
  }
  if (actor.verifiedGlobalAdmin !== true) {
    throw new ScheduledAssuranceError(
      'GLOBAL_ADMIN_REQUIRED',
      'Only a server-verified global Jira administrator may configure scheduled assurance opt-in.',
    );
  }
  const tenantId = actor.tenantId.trim();
  if (!policy || typeof policy !== 'object') {
    throw new ScheduledAssuranceError('INVALID_POLICY', 'Opt-in policy must be an object.');
  }
  if (policy.tenantId !== undefined && policy.tenantId !== tenantId) {
    throw new ScheduledAssuranceError('TENANT_MISMATCH', 'Policy tenantId must match the calling admin tenant.');
  }
  if (typeof policy.enabled !== 'boolean') {
    throw new ScheduledAssuranceError('INVALID_POLICY', 'Policy enabled flag must be an explicit boolean.');
  }
  const rawProjects = Array.isArray(policy.allowedProjectKeys) ? policy.allowedProjectKeys : [];
  const allowedProjectKeys = [...new Set(rawProjects.map((k) => (typeof k === 'string' ? k.trim() : '')))];
  if (allowedProjectKeys.some((k) => !PROJECT_KEY_RE.test(k))) {
    throw new ScheduledAssuranceError('INVALID_PROJECT_KEY', 'Every opted-in project key must be a valid Jira project key.');
  }
  if (allowedProjectKeys.length > SCHEDULED_ASSURANCE_LIMITS.maxProjectsPerTenant) {
    throw new ScheduledAssuranceError(
      'PROJECT_LIMIT_EXCEEDED',
      `At most ${SCHEDULED_ASSURANCE_LIMITS.maxProjectsPerTenant} projects may opt in per tenant.`,
    );
  }
  if (policy.enabled && allowedProjectKeys.length === 0) {
    throw new ScheduledAssuranceError('NO_PROJECTS_OPTED_IN', 'Enabling scheduled assurance requires at least one explicit project key.');
  }
  const intervalMinutes = policy.intervalMinutes ?? SCHEDULED_ASSURANCE_LIMITS.minIntervalMinutes;
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < SCHEDULED_ASSURANCE_LIMITS.minIntervalMinutes) {
    throw new ScheduledAssuranceError(
      'INVALID_INTERVAL',
      `Polling interval must be an integer of at least ${SCHEDULED_ASSURANCE_LIMITS.minIntervalMinutes} minutes.`,
    );
  }
  const maxAgeHours = policy.maxAgeHours ?? SCHEDULED_ASSURANCE_LIMITS.maxAgeHours;
  if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0 || maxAgeHours > SCHEDULED_ASSURANCE_LIMITS.maxAgeHours) {
    throw new ScheduledAssuranceError(
      'INVALID_MAX_AGE',
      `maxAgeHours must be in (0, ${SCHEDULED_ASSURANCE_LIMITS.maxAgeHours}].`,
    );
  }
  const maxConcurrency = policy.maxConcurrency ?? 1;
  if (maxConcurrency !== SCHEDULED_ASSURANCE_LIMITS.maxConcurrencyPerTenant) {
    throw new ScheduledAssuranceError(
      'CONCURRENCY_LIMIT_EXCEEDED',
      `maxConcurrency is strictly capped at ${SCHEDULED_ASSURANCE_LIMITS.maxConcurrencyPerTenant} per tenant.`,
    );
  }
  return Object.freeze({
    tenantId,
    enabled: policy.enabled,
    allowedProjectKeys: Object.freeze(allowedProjectKeys.sort()),
    intervalMinutes,
    maxAgeHours,
    maxConcurrency: SCHEDULED_ASSURANCE_LIMITS.maxConcurrencyPerTenant,
    approvedByAccountId: actor.accountId.trim(),
    monitoringMode: 'sealed-snapshot-only',
    liveSourceDriftChecked: false,
    executionAuthorized: false,
  });
}

function checkFreshness(capturedAtIso, nowMs, maxAgeHours) {
  if (typeof capturedAtIso !== 'string' || !capturedAtIso) {
    return { fresh: false, freshnessStatus: 'stale', reason: 'Snapshot timestamp is missing.' };
  }
  const ms = Date.parse(capturedAtIso);
  if (!Number.isFinite(ms) || !Number.isFinite(nowMs)) {
    return { fresh: false, freshnessStatus: 'stale', reason: 'Snapshot timestamp is invalid.' };
  }
  if (ms > nowMs + SCHEDULED_ASSURANCE_LIMITS.futureSkewMs) {
    return { fresh: false, freshnessStatus: 'future-skew', reason: 'Snapshot timestamp is in the future beyond 5 minutes clock skew.' };
  }
  const ageMs = nowMs - ms;
  if (ageMs > maxAgeHours * 3_600_000) {
    const ageHours = ageMs / 3_600_000;
    const ageLabel = ageHours < 1 ? `${ageHours.toFixed(2)} h` : `${Math.floor(ageHours)} h`;
    return { fresh: false, freshnessStatus: 'stale', reason: `Snapshot is ${ageLabel} old (limit ${maxAgeHours} h).` };
  }
  return { fresh: true, freshnessStatus: 'fresh', reason: null };
}

/**
 * Pure, Zero-Copy digest-only drift detector comparing a baseline sealed snapshot against the
 * latest sealed snapshot. Never reads or stores raw Jira titles, HTML, or PII.
 * NOTE: compares **sealed** snapshots only (`liveSourceDriftChecked: false`).
 */
export function detectSnapshotDrift(baseline, latest) {
  const driftCodes = [];
  if (!baseline || !latest) return { drifted: false, driftCodes: ['MISSING_SNAPSHOT'], liveSourceDriftChecked: false };
  const compareDigest = (field, code) => {
    const a = baseline[field] ?? null;
    const b = latest[field] ?? null;
    if (a && b && a !== b) driftCodes.push(code);
    else if (a && !b) driftCodes.push(`${code}_REMOVED`);
  };
  compareDigest('receiptDigest', 'RECEIPT_DIGEST_DRIFT');
  compareDigest('dossierDigest', 'DOSSIER_DIGEST_DRIFT');
  compareDigest('forecastDigest', 'FORECAST_DIGEST_DRIFT');
  compareDigest('accuracyDigest', 'ACCURACY_DIGEST_DRIFT');
  compareDigest('policyDigest', 'POLICY_DIGEST_DRIFT');

  if (baseline.calibrationState && latest.calibrationState && baseline.calibrationState !== latest.calibrationState) {
    driftCodes.push('CALIBRATION_STATE_CHANGED');
  }
  // Only live (non-synthetic) miscalibration triggers drift.
  if (latest.isSynthetic !== true) {
    const prevBad = new Set(Array.isArray(baseline.miscalibratedMethods) ? baseline.miscalibratedMethods : []);
    const nextBad = Array.isArray(latest.miscalibratedMethods) ? latest.miscalibratedMethods : [];
    const newlyBad = nextBad.filter((m) => !prevBad.has(m));
    if (newlyBad.length > 0) driftCodes.push('NEW_LIVE_MISCALIBRATION');
  }
  return { drifted: driftCodes.length > 0, driftCodes, liveSourceDriftChecked: false };
}

function validateSealedSnapshot(snapshot, expectedTenant) {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new ScheduledAssuranceError('INVALID_SNAPSHOT', 'A sealed snapshot object is required.');
  }
  if (snapshot.tenantId !== expectedTenant) {
    throw new ScheduledAssuranceError('TENANT_MISMATCH', 'Sealed snapshot tenantId does not match caller tenant.');
  }
  if (!HEX64_RE.test(snapshot.sealedDigest ?? '')) {
    throw new ScheduledAssuranceError('INVALID_DIGEST', 'Sealed snapshot must include a valid 64-char SHA-256 sealedDigest.');
  }
  if (snapshot.runCount !== undefined && snapshot.runCount !== SCHEDULED_ASSURANCE_LIMITS.expectedRunCount) {
    throw new ScheduledAssuranceError(
      'UNSUPPORTED_RUN_COUNT',
      `Only ${SCHEDULED_ASSURANCE_LIMITS.expectedRunCount}-iteration snapshots are accepted (adaptive 10,000 iterations remain deferred).`,
    );
  }
  if (typeof snapshot.capturedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.capturedAt))) {
    throw new ScheduledAssuranceError('INVALID_TIMESTAMP', 'Sealed snapshot requires a valid ISO capturedAt timestamp.');
  }
  return {
    tenantId: snapshot.tenantId,
    sealedDigest: snapshot.sealedDigest,
    receiptDigest: HEX64_RE.test(snapshot.receiptDigest ?? '') ? snapshot.receiptDigest : null,
    dossierDigest: HEX64_RE.test(snapshot.dossierDigest ?? '') ? snapshot.dossierDigest : null,
    forecastDigest: HEX64_RE.test(snapshot.forecastDigest ?? '') ? snapshot.forecastDigest : null,
    accuracyDigest: HEX64_RE.test(snapshot.accuracyDigest ?? '') ? snapshot.accuracyDigest : null,
    policyDigest: HEX64_RE.test(snapshot.policyDigest ?? '') ? snapshot.policyDigest : null,
    calibrationState: snapshot.calibrationState === 'reported' ? 'reported' : 'withheld',
    miscalibratedMethods: snapshot.isSynthetic === true
      ? []
      : (Array.isArray(snapshot.miscalibratedMethods) ? snapshot.miscalibratedMethods.filter((m) => typeof m === 'string').slice(0, 4) : []),
    isSynthetic: snapshot.isSynthetic === true,
    runCount: SCHEDULED_ASSURANCE_LIMITS.expectedRunCount,
    capturedAt: snapshot.capturedAt,
  };
}

function toPublicWatch(w) {
  return {
    watchId: w.watchId,
    tenantId: w.tenantId,
    projectKey: w.projectKey,
    kind: w.kind,
    sealedDigest: w.baseline.sealedDigest,
    state: w.state,
    monitoringMode: 'sealed-snapshot-only',
    freshnessStatus: w.freshnessStatus ?? 'unchecked',
    sealedDriftStatus: w.sealedDriftStatus ?? 'not-evaluated',
    liveSourceDriftChecked: false,
    recommendationUsable: w.state === 'current',
    executionAuthorized: false,
    driftCodes: [...(w.driftCodes ?? [])],
    reasons: [...(w.reasons ?? [])],
    consecutiveFailures: w.consecutiveFailures ?? 0,
    nextRetryAtMs: w.nextRetryAtMs ?? 0,
    lastCheckedAt: w.lastCheckedAt ?? null,
    generation: w.generation ?? 1,
  };
}

/**
 * Persistent cross-invocation scheduled assurance service backed by Forge KVS
 * (`assurance-optin:`, `assurance-watch:`, `assurance-latest:`, `assurance-lease:`).
 * Every write re-checks tenant ownership, global-admin authority (for opt-in/disable),
 * atomic lease ownership, and monotonic generation guards.
 */
/**
 * @param {{
 *   store?: ReturnType<typeof kvsAssuranceStore>,
 *   activation?: (() => { enabled: boolean, environmentType?: string | null }) | { enabled: boolean, environmentType?: string | null },
 *   clock?: () => number,
 *   readLatestSnapshotOverride?: ((query: { tenantId: string, projectKey: string, kind: string, watchId: string }) => Promise<Record<string, unknown> | null>) | null,
 *   onAudit?: (entry: Record<string, unknown>) => void,
 * }} [options]
 */
export function createPersistentScheduledAssurance({
  store = kvsAssuranceStore(),
  activation = () => scheduledAssuranceActivation(),
  clock = () => Date.now(),
  readLatestSnapshotOverride = null,
  onAudit = defaultAudit,
} = {}) {
  const watchTtlSeconds = (maxAgeHours) => Math.ceil((maxAgeHours + 24) * 3600);

  return {
    async configureOptIn(actor, rawPolicy) {
      const validated = validateOptInPolicy(rawPolicy, actor);
      const key = assuranceOptInKey(validated.tenantId);
      const existing = await store.get(key);
      const revision = (existing && typeof existing.revision === 'number' ? existing.revision : 0) + 1;
      const record = {
        ...validated,
        allowedProjectKeys: [...validated.allowedProjectKeys],
        revision,
        updatedAt: new Date(clock()).toISOString(),
      };
      await store.set(key, record);
      onAudit({
        event: 'scheduled_assurance_opt_in_persisted',
        enabled: record.enabled,
        revision,
        projectCount: record.allowedProjectKeys.length,
        intervalMinutes: record.intervalMinutes,
        maxAgeHours: record.maxAgeHours,
      });
      return record;
    },

    async disableOptIn(actor) {
      if (!actor || !actor.tenantId || !actor.accountId) {
        throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified tenantId and accountId are required.');
      }
      if (actor.verifiedGlobalAdmin !== true) {
        throw new ScheduledAssuranceError('GLOBAL_ADMIN_REQUIRED', 'Only a server-verified global Jira administrator may disable scheduled assurance.');
      }
      const key = assuranceOptInKey(actor.tenantId);
      const existing = await store.get(key);
      const revision = (existing && typeof existing.revision === 'number' ? existing.revision : 0) + 1;
      const record = {
        tenantId: actor.tenantId,
        enabled: false,
        allowedProjectKeys: Array.isArray(existing?.allowedProjectKeys) ? [...existing.allowedProjectKeys] : [],
        intervalMinutes: existing?.intervalMinutes ?? SCHEDULED_ASSURANCE_LIMITS.minIntervalMinutes,
        maxAgeHours: existing?.maxAgeHours ?? SCHEDULED_ASSURANCE_LIMITS.maxAgeHours,
        maxConcurrency: SCHEDULED_ASSURANCE_LIMITS.maxConcurrencyPerTenant,
        approvedByAccountId: actor.accountId,
        monitoringMode: 'sealed-snapshot-only',
        liveSourceDriftChecked: false,
        executionAuthorized: false,
        revision,
        updatedAt: new Date(clock()).toISOString(),
      };
      await store.set(key, record);
      onAudit({ event: 'scheduled_assurance_opt_in_disabled', revision });
      return record;
    },

    async sealAndRegisterWatch(actor, { projectKey, kind = 'dossier', snapshot }) {
      if (!actor?.tenantId || !actor?.accountId) {
        throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified interactive user identity is required to seal a watch.');
      }
      const tenantId = actor.tenantId.trim();
      const policy = await store.get(assuranceOptInKey(tenantId));
      if (!policy || !policy.enabled) {
        throw new ScheduledAssuranceError('OPT_IN_REQUIRED', 'Tenant scheduled assurance opt-in is disabled.');
      }
      if (!PROJECT_KEY_RE.test(projectKey ?? '') || !policy.allowedProjectKeys?.includes(projectKey)) {
        throw new ScheduledAssuranceError('PROJECT_NOT_OPTED_IN', 'Project is not explicitly opted in for scheduled assurance.');
      }
      if (!VALID_KINDS.has(kind)) {
        throw new ScheduledAssuranceError('INVALID_WATCH_KIND', 'Unsupported watch kind.');
      }
      const sealed = validateSealedSnapshot(snapshot, tenantId);
      const watchId = sha256Canonical({ tenantId, projectKey, kind, sealedDigest: sealed.sealedDigest }).slice(0, 24);
      const key = assuranceWatchKey(tenantId, watchId);
      const ttl = watchTtlSeconds(policy.maxAgeHours ?? SCHEDULED_ASSURANCE_LIMITS.maxAgeHours);

      // Update latest sealed snapshot (always from an interactive user call, never a trigger).
      await store.set(assuranceLatestKey(tenantId, projectKey, kind), sealed, ttl);

      const existing = await store.get(key);
      if (existing && existing.tenantId === tenantId) {
        return { deduplicated: true, watch: toPublicWatch(existing) };
      }
      const existingKeys = await store.listByPrefix(assuranceWatchPrefix(tenantId), SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant);
      if (existingKeys.length >= SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant) {
        throw new ScheduledAssuranceError('WATCH_LIMIT_EXCEEDED', `At most ${SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant} watches per tenant.`);
      }
      const watch = {
        watchId,
        tenantId,
        projectKey,
        kind,
        baseline: sealed,
        state: 'pending',
        freshnessStatus: 'unchecked',
        sealedDriftStatus: 'not-evaluated',
        driftCodes: [],
        reasons: ['Sealed snapshot registered; awaiting authorized tick (sealed-snapshot-only).'],
        consecutiveFailures: 0,
        nextRetryAtMs: 0,
        lastCheckedAt: null,
        generation: 1,
        sealedByAccountId: actor.accountId.trim(),
      };
      await store.set(key, watch, ttl);
      onAudit({ event: 'scheduled_assurance_watch_sealed', kind, deduplicated: false });
      return { deduplicated: false, watch: toPublicWatch(watch) };
    },

    /**
     * Cancel a watch. `authorizeProject(projectKey)` must throw when the caller cannot browse the
     * watch's project. The cancellation marker is written BEFORE the watch so that a tick that
     * overwrote the watch after its generation check still finds the marker and restores the cancel.
     */
    async cancelWatch(actor, watchId, { authorizeProject } = {}) {
      if (!actor?.tenantId || !actor?.accountId) {
        throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified tenantId and accountId are required.');
      }
      const key = assuranceWatchKey(actor.tenantId, watchId);
      const watch = await store.get(key);
      if (!watch || watch.tenantId !== actor.tenantId) {
        return { ok: false, code: 'WATCH_NOT_FOUND' };
      }
      if (typeof authorizeProject === 'function') await authorizeProject(watch.projectKey);
      const cancelledAt = new Date(clock()).toISOString();
      await store.set(assuranceCancelKey(actor.tenantId, watchId), { tenantId: actor.tenantId, watchId, cancelledAt }, watchTtlSeconds(SCHEDULED_ASSURANCE_LIMITS.maxAgeHours));
      const updated = {
        ...watch,
        generation: (watch.generation ?? 1) + 1,
        state: 'cancelled',
        driftCodes: [],
        reasons: ['Cancelled by tenant user; concurrent tick updates with older generation are dropped.'],
        cancelledByAccountId: actor.accountId,
        cancelledAt,
      };
      await store.set(key, updated, watchTtlSeconds(SCHEDULED_ASSURANCE_LIMITS.maxAgeHours));
      onAudit({ event: 'scheduled_assurance_watch_cancelled', kind: watch.kind, generation: updated.generation });
      return { ok: true, watch: toPublicWatch(updated) };
    },

    async resetWatchFailures(actor, watchId) {
      if (!actor?.tenantId || !actor?.accountId) {
        throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified tenantId and accountId are required.');
      }
      const key = assuranceWatchKey(actor.tenantId, watchId);
      const watch = await store.get(key);
      if (!watch || watch.tenantId !== actor.tenantId) {
        return { ok: false, code: 'WATCH_NOT_FOUND' };
      }
      if (watch.state === 'cancelled' || await store.get(assuranceCancelKey(actor.tenantId, watchId))) {
        return { ok: false, code: 'WATCH_CANCELLED' };
      }
      const updated = {
        ...watch,
        generation: (watch.generation ?? 1) + 1,
        state: 'pending',
        consecutiveFailures: 0,
        nextRetryAtMs: 0,
        reasons: ['Failure backoff cleared after human review.'],
      };
      await store.set(key, updated, watchTtlSeconds(SCHEDULED_ASSURANCE_LIMITS.maxAgeHours));
      onAudit({ event: 'scheduled_assurance_watch_reset', kind: watch.kind, generation: updated.generation });
      return { ok: true, watch: toPublicWatch(updated) };
    },

    async runScheduledTick(triggerContext = {}) {
      const gate = typeof activation === 'function' ? activation() : activation;
      if (!gate?.enabled) {
        onAudit({ event: 'scheduled_assurance_tick_skipped', code: 'SCHEDULED_ASSURANCE_DISABLED', environmentType: gate?.environmentType ?? null });
        return {
          ok: false,
          state: 'disabled',
          code: 'SCHEDULED_ASSURANCE_DISABLED',
          monitoringMode: 'sealed-snapshot-only',
          liveSourceDriftChecked: false,
          executionAuthorized: false,
          processed: 0,
          results: [],
        };
      }
      const { tenantId } = assertUnattendedIdentity(triggerContext);
      const policy = await store.get(assuranceOptInKey(tenantId));
      if (!policy || !policy.enabled || policy.tenantId !== tenantId) {
        onAudit({ event: 'scheduled_assurance_tick_skipped', code: 'TENANT_OPT_IN_DISABLED' });
        return {
          ok: false,
          state: 'disabled',
          code: 'TENANT_OPT_IN_DISABLED',
          monitoringMode: 'sealed-snapshot-only',
          liveSourceDriftChecked: false,
          executionAuthorized: false,
          processed: 0,
          results: [],
        };
      }

      // Atomic persistent concurrency lease (max 1 concurrent tick per tenant across invocations).
      const leaseKey = assuranceLeaseKey(tenantId);
      const leaseToken = randomBytes(16).toString('hex');
      const acquired = await store.createLease(
        leaseKey,
        { token: leaseToken, tenantId, acquiredAtMs: clock() },
        SCHEDULED_ASSURANCE_LIMITS.leaseTtlSeconds,
      );
      if (!acquired) {
        onAudit({ event: 'scheduled_assurance_tick_skipped', code: 'CONCURRENCY_LIMIT_REACHED' });
        return {
          ok: false,
          state: 'busy',
          code: 'CONCURRENCY_LIMIT_REACHED',
          monitoringMode: 'sealed-snapshot-only',
          liveSourceDriftChecked: false,
          executionAuthorized: false,
          processed: 0,
          results: [],
        };
      }

      const startedMs = clock();
      const results = [];
      const ttl = watchTtlSeconds(policy.maxAgeHours ?? SCHEDULED_ASSURANCE_LIMITS.maxAgeHours);
      let droppedStaleGeneration = 0;

      try {
        const keys = await store.listByPrefix(assuranceWatchPrefix(tenantId), SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant);
        let processedCount = 0;

        for (const key of keys) {
          if (processedCount >= SCHEDULED_ASSURANCE_LIMITS.maxBatchSize) break;
          const nowMs = clock();
          if (nowMs - startedMs >= SCHEDULED_ASSURANCE_LIMITS.tickBudgetMs) {
            onAudit({ event: 'scheduled_assurance_tick_budget_reached', processed: processedCount });
            break;
          }
          const watch = await store.get(key);
          if (!watch || watch.tenantId !== tenantId) continue;
          if (watch.state === 'cancelled' || watch.state === 'exhausted') continue;
          if (!policy.allowedProjectKeys?.includes(watch.projectKey)) continue;
          const cancelKey = assuranceCancelKey(tenantId, watch.watchId);
          if (await store.get(cancelKey)) continue;
          if ((watch.nextRetryAtMs ?? 0) > nowMs) {
            results.push(toPublicWatch(watch));
            processedCount += 1;
            continue;
          }

          const startedGeneration = watch.generation ?? 1;
          let candidate;

          const baseFresh = checkFreshness(watch.baseline?.capturedAt, nowMs, policy.maxAgeHours);
          if (!baseFresh.fresh) {
            candidate = {
              ...watch,
              state: 'withdrawn',
              freshnessStatus: baseFresh.freshnessStatus,
              sealedDriftStatus: 'not-evaluated',
              driftCodes: ['STALE_BASELINE'],
              reasons: [`${baseFresh.reason} (sealed-snapshot-only; live Jira/Confluence not queried)`],
              lastCheckedAt: new Date(nowMs).toISOString(),
            };
          } else {
            try {
              const rawLatest = readLatestSnapshotOverride
                ? await readLatestSnapshotOverride({ tenantId, projectKey: watch.projectKey, kind: watch.kind, watchId: watch.watchId })
                : await store.get(assuranceLatestKey(tenantId, watch.projectKey, watch.kind));

              const checkMs = clock();
              if (!rawLatest) {
                candidate = {
                  ...watch,
                  state: 'withdrawn',
                  freshnessStatus: baseFresh.freshnessStatus,
                  sealedDriftStatus: 'latest-missing',
                  driftCodes: ['LATEST_SNAPSHOT_MISSING'],
                  reasons: ['Latest user-sealed snapshot is missing (fail-closed withdrawal; live sources not queried).'],
                  lastCheckedAt: new Date(checkMs).toISOString(),
                };
              } else {
                const latest = validateSealedSnapshot(rawLatest, tenantId);
                const latestFresh = checkFreshness(latest.capturedAt, checkMs, policy.maxAgeHours);
                if (!latestFresh.fresh) {
                  candidate = {
                    ...watch,
                    state: 'withdrawn',
                    freshnessStatus: latestFresh.freshnessStatus,
                    sealedDriftStatus: 'not-evaluated',
                    driftCodes: ['STALE_LATEST'],
                    reasons: [`${latestFresh.reason} (sealed-snapshot-only; live Jira/Confluence not queried)`],
                    lastCheckedAt: new Date(checkMs).toISOString(),
                  };
                } else {
                  const drift = detectSnapshotDrift(watch.baseline, latest);
                  candidate = {
                    ...watch,
                    consecutiveFailures: 0,
                    nextRetryAtMs: 0,
                    freshnessStatus: 'fresh',
                    sealedDriftStatus: drift.drifted ? 'sealed-digest-changed' : 'unchanged',
                    state: drift.drifted ? 'drift-detected' : 'current',
                    driftCodes: drift.driftCodes,
                    reasons: [
                      drift.drifted
                        ? `Sealed snapshot drift detected: ${drift.driftCodes.join(', ')}. Live Jira/Confluence drift was not checked.`
                        : 'Sealed snapshot remains fresh and unchanged. Live Jira/Confluence drift was not checked.',
                    ],
                    lastCheckedAt: new Date(checkMs).toISOString(),
                  };
                }
              }
            } catch (error) {
              const failMs = clock();
              const failures = (watch.consecutiveFailures ?? 0) + 1;
              if (failures >= SCHEDULED_ASSURANCE_LIMITS.maxConsecutiveFailures) {
                candidate = {
                  ...watch,
                  consecutiveFailures: failures,
                  nextRetryAtMs: 0,
                  state: 'exhausted',
                  driftCodes: [],
                  reasons: [`Paused fail-closed after ${failures} consecutive failures.`],
                  lastCheckedAt: new Date(failMs).toISOString(),
                };
              } else {
                const delay = Math.min(
                  SCHEDULED_ASSURANCE_LIMITS.maxBackoffMs,
                  SCHEDULED_ASSURANCE_LIMITS.baseBackoffMs * (2 ** (failures - 1)),
                );
                candidate = {
                  ...watch,
                  consecutiveFailures: failures,
                  nextRetryAtMs: failMs + delay,
                  state: 'backoff',
                  driftCodes: [],
                  reasons: [`Check failed (${error?.code ?? 'READ_ERROR'}); backing off ${Math.round(delay / 1000)} s.`],
                  lastCheckedAt: new Date(failMs).toISOString(),
                };
              }
            }
          }

          // Cross-invocation safety guard: re-read opt-in AND watch generation before persisting.
          const currentPolicy = await store.get(assuranceOptInKey(tenantId));
          const currentWatch = await store.get(key);
          if (
            !currentPolicy?.enabled ||
            !currentWatch ||
            currentWatch.state === 'cancelled' ||
            (currentWatch.generation ?? 1) !== startedGeneration
          ) {
            droppedStaleGeneration += 1;
            if (currentWatch) results.push(toPublicWatch(currentWatch));
            processedCount += 1;
            continue;
          }

          await store.set(key, candidate, ttl);
          // Non-atomic KVS: a cancel can land between the generation check and the write above.
          // The marker is written before the cancelled watch, so re-reading it here closes the race.
          const marker = await store.get(cancelKey);
          if (marker) {
            const restored = {
              ...candidate,
              generation: Math.max(candidate.generation ?? 1, currentWatch.generation ?? 1) + 1,
              state: 'cancelled',
              driftCodes: [],
              reasons: ['Cancelled by tenant user; a concurrent tick result was discarded.'],
              cancelledAt: marker.cancelledAt ?? null,
            };
            await store.set(key, restored, ttl);
            droppedStaleGeneration += 1;
            results.push(toPublicWatch(restored));
            processedCount += 1;
            continue;
          }
          results.push(toPublicWatch(candidate));
          processedCount += 1;
        }

        onAudit({
          event: 'scheduled_assurance_tick_completed',
          monitoringMode: 'sealed-snapshot-only',
          liveSourceDriftChecked: false,
          processed: results.length,
          droppedStaleGeneration,
          current: results.filter((r) => r.state === 'current').length,
          drifted: results.filter((r) => r.state === 'drift-detected').length,
          withdrawn: results.filter((r) => r.state === 'withdrawn').length,
          backoff: results.filter((r) => r.state === 'backoff').length,
          exhausted: results.filter((r) => r.state === 'exhausted').length,
        });
        return {
          ok: true,
          state: 'completed',
          monitoringMode: 'sealed-snapshot-only',
          liveSourceDriftChecked: false,
          executionAuthorized: false,
          droppedStaleGeneration,
          processed: results.length,
          results,
        };
      } finally {
        await store.releaseLease(leaseKey, leaseToken);
      }
    },

    /**
     * `canViewProject(projectKey)` resolves to true only when the caller can browse the project.
     * Watches and opted-in project keys the caller cannot see are withheld (only a count is shown).
     */
    async getStatus(actor, { canViewProject } = {}) {
      if (!actor?.tenantId) {
        throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified tenantId is required.');
      }
      const tenantId = actor.tenantId.trim();
      const gate = typeof activation === 'function' ? activation() : activation;
      const [policy, lease, keys] = await Promise.all([
        store.get(assuranceOptInKey(tenantId)),
        store.get(assuranceLeaseKey(tenantId)),
        store.listByPrefix(assuranceWatchPrefix(tenantId), SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant),
      ]);
      const all = [];
      for (const key of keys) {
        const w = await store.get(key);
        if (w && w.tenantId === tenantId) all.push(w);
      }
      const visibility = new Map();
      const visible = async (projectKey) => {
        if (typeof canViewProject !== 'function') return true;
        if (!visibility.has(projectKey)) {
          // Bounded: at most MAX_VISIBILITY_CHECKS permission reads per call; beyond that, withhold.
          if (visibility.size >= MAX_VISIBILITY_CHECKS) return false;
          let ok = false;
          try { ok = (await canViewProject(projectKey)) === true; } catch { ok = false; }
          visibility.set(projectKey, ok);
        }
        return visibility.get(projectKey);
      };
      const watches = [];
      for (const w of all) {
        if (await visible(w.projectKey)) watches.push(toPublicWatch(w));
      }
      const policyKeys = Array.isArray(policy?.allowedProjectKeys) ? policy.allowedProjectKeys : [];
      const visibleKeys = [];
      for (const k of policyKeys) if (await visible(k)) visibleKeys.push(k);
      return {
        version: SCHEDULED_ASSURANCE_VERSION,
        platformEnabled: Boolean(gate?.enabled),
        codeDefaultEnabled: SCHEDULED_ASSURANCE_ENABLED,
        tenantOptInEnabled: Boolean(policy?.enabled),
        optInRevision: policy?.revision ?? 0,
        allowedProjectKeys: visibleKeys,
        withheldProjectKeyCount: policyKeys.length - visibleKeys.length,
        monitoringMode: 'sealed-snapshot-only',
        liveSourceDriftChecked: false,
        honestyNotice: 'Scheduled monitoring checks sealed-snapshot freshness and sealed-digest changes only. It never queries live Jira or Confluence unattended.',
        leaseActive: Boolean(lease),
        watchCount: watches.length,
        withheldWatchCount: all.length - watches.length,
        executionAuthorized: false,
        watches,
      };
    },
  };
}

/**
 * Bounded, tenant-isolated, in-memory coordinator retained for unit testing and local callers.
 * Uses only injected in-memory/adapter snapshot readers — never calls `asUser()` or `asApp()`.
 */
/**
 * @param {{
 *   activation?: (() => { enabled: boolean, environmentType?: string | null }) | { enabled: boolean, environmentType?: string | null },
 *   clock?: () => number,
 *   readLatestSealedSnapshot?: ((query: { tenantId: string, projectKey: string, kind: string, watchId: string }) => Promise<Record<string, unknown> | null>) | null,
 *   onAudit?: (entry: Record<string, unknown>) => void,
 * }} [options]
 */
export function createScheduledAssuranceCoordinator({
  activation = () => scheduledAssuranceActivation(),
  clock = () => Date.now(),
  readLatestSealedSnapshot = null,
  onAudit = defaultAudit,
} = {}) {
  const policies = new Map();
  const watchesByTenant = new Map();
  const activeTenantTicks = new Set();

  const ensureTenantBucket = (tenantId) => {
    if (!watchesByTenant.has(tenantId)) {
      if (watchesByTenant.size >= SCHEDULED_ASSURANCE_LIMITS.maxTenants) {
        throw new ScheduledAssuranceError('TENANT_CAPACITY_EXCEEDED', `At most ${SCHEDULED_ASSURANCE_LIMITS.maxTenants} tenants may be tracked.`);
      }
      watchesByTenant.set(tenantId, new Map());
    }
    return watchesByTenant.get(tenantId);
  };

  return {
    configureOptIn(actor, rawPolicy) {
      const policy = validateOptInPolicy(rawPolicy, actor);
      if (!policies.has(policy.tenantId) && policies.size >= SCHEDULED_ASSURANCE_LIMITS.maxTenants) {
        throw new ScheduledAssuranceError('TENANT_CAPACITY_EXCEEDED', `At most ${SCHEDULED_ASSURANCE_LIMITS.maxTenants} tenants may configure opt-in.`);
      }
      policies.set(policy.tenantId, policy);
      onAudit({
        event: 'scheduled_assurance_opt_in_updated',
        enabled: policy.enabled,
        projectCount: policy.allowedProjectKeys.length,
        intervalMinutes: policy.intervalMinutes,
        maxAgeHours: policy.maxAgeHours,
      });
      return policy;
    },

    registerSealedWatch(actor, { projectKey, kind = 'dossier', snapshot }) {
      if (!actor?.tenantId || !actor?.accountId) {
        throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified interactive user identity is required to seal a watch.');
      }
      const tenantId = actor.tenantId.trim();
      const policy = policies.get(tenantId);
      if (!policy || !policy.enabled) {
        throw new ScheduledAssuranceError('OPT_IN_REQUIRED', 'Tenant scheduled assurance opt-in is disabled.');
      }
      if (!PROJECT_KEY_RE.test(projectKey ?? '') || !policy.allowedProjectKeys.includes(projectKey)) {
        throw new ScheduledAssuranceError('PROJECT_NOT_OPTED_IN', 'Project is not explicitly opted in for scheduled assurance.');
      }
      if (!VALID_KINDS.has(kind)) {
        throw new ScheduledAssuranceError('INVALID_WATCH_KIND', 'Unsupported watch kind.');
      }
      const baseline = validateSealedSnapshot(snapshot, tenantId);
      const bucket = ensureTenantBucket(tenantId);
      const watchId = sha256Canonical({ tenantId, projectKey, kind, sealedDigest: baseline.sealedDigest }).slice(0, 24);
      const existing = bucket.get(watchId);
      if (existing) return { deduplicated: true, watch: toPublicWatch(existing) };
      if (bucket.size >= SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant) {
        throw new ScheduledAssuranceError('WATCH_LIMIT_EXCEEDED', `At most ${SCHEDULED_ASSURANCE_LIMITS.maxWatchesPerTenant} watches per tenant.`);
      }
      const watch = {
        watchId,
        tenantId,
        projectKey,
        kind,
        baseline,
        state: 'pending',
        freshnessStatus: 'unchecked',
        sealedDriftStatus: 'not-evaluated',
        driftCodes: [],
        reasons: ['Sealed snapshot registered; awaiting authorized tick.'],
        consecutiveFailures: 0,
        nextRetryAtMs: 0,
        lastCheckedAt: null,
        generation: 1,
      };
      bucket.set(watchId, watch);
      onAudit({ event: 'scheduled_assurance_watch_registered', kind, deduplicated: false });
      return { deduplicated: false, watch: toPublicWatch(watch) };
    },

    cancelWatch(actor, watchId) {
      if (!actor?.tenantId) throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified tenantId is required.');
      const bucket = watchesByTenant.get(actor.tenantId);
      const watch = bucket?.get(watchId);
      if (!watch) return { ok: false, code: 'WATCH_NOT_FOUND' };
      watch.generation += 1;
      watch.state = 'cancelled';
      watch.driftCodes = [];
      watch.reasons = ['Cancelled by tenant user; late tick results will be dropped.'];
      onAudit({ event: 'scheduled_assurance_watch_cancelled', kind: watch.kind });
      return { ok: true, watch: toPublicWatch(watch) };
    },

    async runScheduledTick(triggerContext = {}) {
      const gate = typeof activation === 'function' ? activation() : activation;
      if (!gate?.enabled) {
        onAudit({ event: 'scheduled_assurance_tick_skipped', code: 'SCHEDULED_ASSURANCE_DISABLED', environmentType: gate?.environmentType ?? null });
        return { ok: false, state: 'disabled', code: 'SCHEDULED_ASSURANCE_DISABLED', monitoringMode: 'sealed-snapshot-only', liveSourceDriftChecked: false, executionAuthorized: false, processed: 0, results: [] };
      }
      const { tenantId } = assertUnattendedIdentity(triggerContext);
      const policy = policies.get(tenantId);
      if (!policy || !policy.enabled) {
        onAudit({ event: 'scheduled_assurance_tick_skipped', code: 'TENANT_OPT_IN_DISABLED' });
        return { ok: false, state: 'disabled', code: 'TENANT_OPT_IN_DISABLED', monitoringMode: 'sealed-snapshot-only', liveSourceDriftChecked: false, executionAuthorized: false, processed: 0, results: [] };
      }
      if (activeTenantTicks.has(tenantId)) {
        onAudit({ event: 'scheduled_assurance_tick_skipped', code: 'CONCURRENCY_LIMIT_REACHED' });
        return { ok: false, state: 'busy', code: 'CONCURRENCY_LIMIT_REACHED', monitoringMode: 'sealed-snapshot-only', liveSourceDriftChecked: false, executionAuthorized: false, processed: 0, results: [] };
      }

      activeTenantTicks.add(tenantId);
      const startedMs = clock();
      const results = [];
      try {
        const bucket = watchesByTenant.get(tenantId);
        const candidates = bucket
          ? [...bucket.values()].filter((w) => w.state !== 'cancelled' && w.state !== 'exhausted' && policy.allowedProjectKeys.includes(w.projectKey)).slice(0, SCHEDULED_ASSURANCE_LIMITS.maxBatchSize)
          : [];

        for (const watch of candidates) {
          const nowMs = clock();
          if (nowMs - startedMs >= SCHEDULED_ASSURANCE_LIMITS.tickBudgetMs) {
            onAudit({ event: 'scheduled_assurance_tick_budget_reached', processed: results.length });
            break;
          }
          if (watch.nextRetryAtMs > nowMs) { results.push(toPublicWatch(watch)); continue; }
          const gen = watch.generation;
          const baseFresh = checkFreshness(watch.baseline.capturedAt, nowMs, policy.maxAgeHours);
          if (!baseFresh.fresh) {
            watch.state = 'withdrawn';
            watch.freshnessStatus = baseFresh.freshnessStatus;
            watch.sealedDriftStatus = 'not-evaluated';
            watch.driftCodes = ['STALE_BASELINE'];
            watch.reasons = [baseFresh.reason];
            watch.lastCheckedAt = new Date(nowMs).toISOString();
            results.push(toPublicWatch(watch));
            continue;
          }
          if (typeof readLatestSealedSnapshot !== 'function') {
            watch.state = 'withdrawn';
            watch.freshnessStatus = baseFresh.freshnessStatus;
            watch.sealedDriftStatus = 'latest-missing';
            watch.driftCodes = ['NO_SEALED_READER'];
            watch.reasons = ['No sealed snapshot reader is attached (fail-closed).'];
            watch.lastCheckedAt = new Date(nowMs).toISOString();
            results.push(toPublicWatch(watch));
            continue;
          }
          try {
            const rawLatest = await readLatestSealedSnapshot({ tenantId, projectKey: watch.projectKey, kind: watch.kind, watchId: watch.watchId });
            if (watch.generation !== gen || watch.state === 'cancelled') { results.push(toPublicWatch(watch)); continue; }
            if (!rawLatest) {
              watch.state = 'withdrawn';
              watch.freshnessStatus = baseFresh.freshnessStatus;
              watch.sealedDriftStatus = 'latest-missing';
              watch.driftCodes = ['LATEST_SNAPSHOT_MISSING'];
              watch.reasons = ['Latest sealed snapshot is missing (fail-closed withdrawal).'];
              watch.lastCheckedAt = new Date(clock()).toISOString();
              results.push(toPublicWatch(watch));
              continue;
            }
            const latest = validateSealedSnapshot(rawLatest, tenantId);
            const latestFresh = checkFreshness(latest.capturedAt, clock(), policy.maxAgeHours);
            if (!latestFresh.fresh) {
              watch.state = 'withdrawn';
              watch.freshnessStatus = latestFresh.freshnessStatus;
              watch.sealedDriftStatus = 'not-evaluated';
              watch.driftCodes = ['STALE_LATEST'];
              watch.reasons = [latestFresh.reason];
              watch.lastCheckedAt = new Date(clock()).toISOString();
              results.push(toPublicWatch(watch));
              continue;
            }
            const drift = detectSnapshotDrift(watch.baseline, latest);
            watch.consecutiveFailures = 0;
            watch.nextRetryAtMs = 0;
            watch.freshnessStatus = 'fresh';
            watch.sealedDriftStatus = drift.drifted ? 'sealed-digest-changed' : 'unchanged';
            watch.lastCheckedAt = new Date(clock()).toISOString();
            if (drift.drifted) {
              watch.state = 'drift-detected';
              watch.driftCodes = drift.driftCodes;
              watch.reasons = [`Sealed snapshot drift detected: ${drift.driftCodes.join(', ')}. Live source drift was not checked.`];
            } else {
              watch.state = 'current';
              watch.driftCodes = [];
              watch.reasons = ['Sealed snapshot remains fresh and matches baseline digests. Live source drift was not checked.'];
            }
            results.push(toPublicWatch(watch));
          } catch (error) {
            if (watch.generation !== gen || watch.state === 'cancelled') { results.push(toPublicWatch(watch)); continue; }
            const failureNow = clock();
            watch.consecutiveFailures += 1;
            watch.lastCheckedAt = new Date(failureNow).toISOString();
            watch.driftCodes = [];
            if (watch.consecutiveFailures >= SCHEDULED_ASSURANCE_LIMITS.maxConsecutiveFailures) {
              watch.state = 'exhausted';
              watch.nextRetryAtMs = 0;
              watch.reasons = [`Paused fail-closed after ${watch.consecutiveFailures} consecutive failures.`];
            } else {
              const delay = Math.min(SCHEDULED_ASSURANCE_LIMITS.maxBackoffMs, SCHEDULED_ASSURANCE_LIMITS.baseBackoffMs * (2 ** (watch.consecutiveFailures - 1)));
              watch.state = 'backoff';
              watch.nextRetryAtMs = failureNow + delay;
              watch.reasons = [`Check failed (${error?.code ?? 'READ_ERROR'}); backing off ${Math.round(delay / 1000)} s.`];
            }
            results.push(toPublicWatch(watch));
          }
        }
        onAudit({ event: 'scheduled_assurance_tick_completed', monitoringMode: 'sealed-snapshot-only', liveSourceDriftChecked: false, processed: results.length });
        return { ok: true, state: 'completed', monitoringMode: 'sealed-snapshot-only', liveSourceDriftChecked: false, executionAuthorized: false, processed: results.length, results };
      } finally {
        activeTenantTicks.delete(tenantId);
      }
    },

    getStatus(actor) {
      if (!actor?.tenantId) throw new ScheduledAssuranceError('IDENTITY_REQUIRED', 'Verified tenantId is required.');
      const policy = policies.get(actor.tenantId) ?? null;
      const bucket = watchesByTenant.get(actor.tenantId);
      const watches = bucket ? [...bucket.values()].map(toPublicWatch) : [];
      const gate = typeof activation === 'function' ? activation() : activation;
      return {
        version: SCHEDULED_ASSURANCE_VERSION,
        platformEnabled: Boolean(gate?.enabled),
        codeDefaultEnabled: SCHEDULED_ASSURANCE_ENABLED,
        tenantOptInEnabled: Boolean(policy?.enabled),
        allowedProjectKeys: policy ? [...policy.allowedProjectKeys] : [],
        monitoringMode: 'sealed-snapshot-only',
        liveSourceDriftChecked: false,
        activeTick: activeTenantTicks.has(actor.tenantId),
        watchCount: watches.length,
        executionAuthorized: false,
        watches,
      };
    },
  };
}
