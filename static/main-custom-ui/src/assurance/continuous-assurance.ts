/**
 * Local Continuous Assurance Coordinator (disabled scheduled monitoring; on-demand only).
 *
 * Reuses existing pure revalidation engines without modifying root `src/`, locked mathematical or
 * cryptographic engines, `manifest.yml`, scopes, or runtime limits:
 *   - Receipt revalidation: `src/quant/revalidation.ts` (`revalidate`)
 *   - Release evidence revalidation: `src/release/revalidate.ts` (`revalidateRelease`)
 *   - Job snapshot consistency check: read-only status/digest verification (never starts/activates jobs)
 *
 * Guarantees:
 *   - Strict tenant isolation: partitioned by validated `tenantId` (no cross-tenant lookup, dedupe, or cancel)
 *   - Bounded memory & work: 50 watches/tenant, 10 tenants, 10 watches/batch, 60 s per-check timeout
 *   - Deduplication: identical `(tenantId, kind, targetDigest)` updates one watch; concurrent runs share one promise
 *   - Backoff & exhaustion: exponential 1 s -> 30 s cap, pauses fail-closed at 3 consecutive failures
 *   - Cancellation: monotonic generation guard drops late responses and withdraws recommendations immediately
 *   - Fail-closed: `recommendationUsable === true` ONLY when `state === 'current'`; `executionAuthorized` is always `false`
 *   - Scheduled monitoring and background jobs remain permanently disabled here (separate approval required).
 */
import { revalidate as revalidateReceipt, type Revalidation as ReceiptRevalidation } from '../../../../src/quant/revalidation';
import type { MathReceiptV1, MathReceiptVerification } from '../../../../src/quant/phase3b';
import { revalidateRelease, type Revalidation as ReleaseRevalidation } from '../../../../src/release/revalidate';
import type { Problem, ReleaseEvidence, ReleasePolicy } from '../../../../src/release/evidence';

export const CONTINUOUS_ASSURANCE_VERSION = 'king-continuous-assurance.1.0.0';

export const ASSURANCE_LIMITS = Object.freeze({
  maxWatchesPerTenant: 50,
  maxTenants: 10,
  maxConsecutiveFailures: 3,
  baseBackoffMs: 1_000,
  maxBackoffMs: 30_000,
  checkTimeoutMs: 60_000,
  maxSnapshotAgeHours: 168,
  maxBatchSize: 10,
  scheduledMonitoringEnabled: false as const,
  backgroundJobsRequested: false as const,
});

export type AssuranceKind = 'receipt' | 'release' | 'job';
export type AssuranceState = 'pending' | 'current' | 'withdrawn' | 'backoff' | 'exhausted' | 'cancelled' | 'error';

export class AssuranceError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'AssuranceError';
    this.code = code;
  }
}

export interface ReceiptWatchTarget {
  kind: 'receipt';
  saved: MathReceiptV1;
  maxSnapshotAgeHours?: number;
}

export interface ReleaseWatchTarget {
  kind: 'release';
  previous: ReleaseEvidence;
  passportCreatedAt: string;
  policy: ReleasePolicy;
  maxSnapshotAgeHours?: number;
}

export interface JobWatchTarget {
  kind: 'job';
  jobId: string;
  expectedSnapshotDigest: string;
  capturedAt: string;
  maxSnapshotAgeHours?: number;
}

export type WatchTarget = ReceiptWatchTarget | ReleaseWatchTarget | JobWatchTarget;

export interface JobReadStatus {
  state: string;
  snapshotDigest: string | null;
  resultDigest: string | null;
  reason?: string | null;
}

export interface AssuranceAdapters {
  verifyReceipt?: (tenantId: string, saved: MathReceiptV1) => Promise<MathReceiptVerification | null>;
  fetchFreshReceipt?: (tenantId: string, saved: MathReceiptV1) => Promise<{ receipt: MathReceiptV1 | null; problem?: string | null }>;
  checkRelease?: (tenantId: string, target: ReleaseWatchTarget) => Promise<{ current: ReleaseEvidence | null; currentRejected?: Problem[] }>;
  readJobStatus?: (tenantId: string, jobId: string) => Promise<JobReadStatus | null>;
}

export interface WatchSnapshot {
  watchId: string;
  tenantId: string;
  kind: AssuranceKind;
  targetDigest: string;
  state: AssuranceState;
  recommendationUsable: boolean;
  executionAuthorized: false;
  reasons: string[];
  consecutiveFailures: number;
  nextRetryAtMs: number;
  lastCheckedAt: string | null;
  lastVerdict: string | null;
  generation: number;
}

interface InternalWatch {
  watchId: string;
  tenantId: string;
  target: WatchTarget;
  targetDigest: string;
  state: AssuranceState;
  reasons: string[];
  consecutiveFailures: number;
  nextRetryAtMs: number;
  lastCheckedAt: string | null;
  lastVerdict: string | null;
  generation: number;
  updatedAtMs: number;
}

export interface AssuranceOptions {
  now?: () => number;
  checkTimeoutMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  maxConsecutiveFailures?: number;
  maxWatchesPerTenant?: number;
  maxTenants?: number;
  maxBatchSize?: number;
  jitter?: () => number;
  onWithdraw?: (snapshot: WatchSnapshot) => void;
}

export interface RevalidateOutcome {
  snapshot: WatchSnapshot;
  deduplicated: boolean;
  skippedReason: 'BACKOFF_ACTIVE' | 'EXHAUSTED' | 'CANCELLED' | null;
  receipt?: ReceiptRevalidation;
  release?: ReleaseRevalidation;
}

function validateTenantId(tenantId: string): string {
  if (typeof tenantId !== 'string') throw new AssuranceError('ASSURANCE_INVALID_TENANT', 'A valid tenant identifier is required.');
  const trimmed = tenantId.trim();
  if (!trimmed || trimmed.length > 128 || /[\s\0]/.test(trimmed)) {
    throw new AssuranceError('ASSURANCE_INVALID_TENANT', 'Tenant identifier must be 1 to 128 non-whitespace characters.');
  }
  return trimmed;
}

function digestForTarget(target: WatchTarget): string {
  if (target.kind === 'receipt') {
    const hash = target.saved?.mathematicalResultHash;
    if (typeof hash !== 'string' || !hash.trim()) throw new AssuranceError('ASSURANCE_INVALID_TARGET', 'Receipt target requires mathematicalResultHash.');
    return hash.trim();
  }
  if (target.kind === 'release') {
    const root = target.previous?.digests?.root;
    if (typeof root !== 'string' || !root.trim()) throw new AssuranceError('ASSURANCE_INVALID_TARGET', 'Release target requires previous.digests.root.');
    return root.trim();
  }
  if (typeof target.jobId !== 'string' || !target.jobId.trim() || typeof target.expectedSnapshotDigest !== 'string' || !target.expectedSnapshotDigest.trim()) {
    throw new AssuranceError('ASSURANCE_INVALID_TARGET', 'Job target requires jobId and expectedSnapshotDigest.');
  }
  return `${target.jobId.trim()}:${target.expectedSnapshotDigest.trim()}`;
}

function buildWatchId(tenantId: string, kind: AssuranceKind, targetDigest: string): string {
  return JSON.stringify([tenantId, kind, targetDigest]);
}

function toSnapshot(entry: InternalWatch): WatchSnapshot {
  return {
    watchId: entry.watchId,
    tenantId: entry.tenantId,
    kind: entry.target.kind,
    targetDigest: entry.targetDigest,
    state: entry.state,
    recommendationUsable: entry.state === 'current',
    executionAuthorized: false,
    reasons: [...entry.reasons],
    consecutiveFailures: entry.consecutiveFailures,
    nextRetryAtMs: entry.nextRetryAtMs,
    lastCheckedAt: entry.lastCheckedAt,
    lastVerdict: entry.lastVerdict,
    generation: entry.generation,
  };
}

function ageExceeded(capturedAt: string | null | undefined, nowMs: number, maxAgeHours: number): string | null {
  if (!(maxAgeHours > 0) || !Number.isFinite(maxAgeHours)) return 'Snapshot maximum age policy is invalid.';
  const capturedMs = typeof capturedAt === 'string' ? Date.parse(capturedAt) : NaN;
  if (!Number.isFinite(capturedMs) || !Number.isFinite(nowMs)) return 'Snapshot age cannot be verified.';
  const ageMs = nowMs - capturedMs;
  if (ageMs < -5 * 60_000) return 'Snapshot timestamp is in the future.';
  if (ageMs > maxAgeHours * 3_600_000) return `Snapshot is ${Math.floor(ageMs / 3_600_000)} hours old (limit ${maxAgeHours}).`;
  return null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new AssuranceError('ASSURANCE_TIMEOUT', `Revalidation exceeded ${timeoutMs} ms deadline.`)), timeoutMs);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

export function createContinuousAssurance(adapters: AssuranceAdapters, options: AssuranceOptions = {}) {
  const now = options.now ?? (() => Date.now());
  const checkTimeoutMs = Math.max(1, Math.min(ASSURANCE_LIMITS.checkTimeoutMs, options.checkTimeoutMs ?? ASSURANCE_LIMITS.checkTimeoutMs));
  const baseBackoffMs = Math.max(1, options.baseBackoffMs ?? ASSURANCE_LIMITS.baseBackoffMs);
  const maxBackoffMs = Math.max(baseBackoffMs, options.maxBackoffMs ?? ASSURANCE_LIMITS.maxBackoffMs);
  const maxConsecutiveFailures = Math.max(1, options.maxConsecutiveFailures ?? ASSURANCE_LIMITS.maxConsecutiveFailures);
  const maxWatchesPerTenant = Math.max(1, Math.min(ASSURANCE_LIMITS.maxWatchesPerTenant, options.maxWatchesPerTenant ?? ASSURANCE_LIMITS.maxWatchesPerTenant));
  const maxTenants = Math.max(1, Math.min(ASSURANCE_LIMITS.maxTenants, options.maxTenants ?? ASSURANCE_LIMITS.maxTenants));
  const maxBatchSize = Math.max(1, Math.min(ASSURANCE_LIMITS.maxBatchSize, options.maxBatchSize ?? ASSURANCE_LIMITS.maxBatchSize));
  const jitter = options.jitter ?? (() => 0);

  const tenants = new Map<string, Map<string, InternalWatch>>();
  const inFlight = new Map<string, Promise<RevalidateOutcome>>();

  const notifyWithdraw = (entry: InternalWatch) => {
    if (entry.state !== 'current') options.onWithdraw?.(toSnapshot(entry));
  };

  const getTenantMap = (tenantId: string): Map<string, InternalWatch> | undefined => tenants.get(tenantId);

  const requireEntry = (tenantIdRaw: string, watchId: string): InternalWatch | null => {
    const tenantId = validateTenantId(tenantIdRaw);
    const map = getTenantMap(tenantId);
    const entry = map?.get(watchId) ?? null;
    // Extra belt-and-suspenders guard against any mismatched key.
    if (!entry || entry.tenantId !== tenantId) return null;
    return entry;
  };

  function register(tenantIdRaw: string, target: WatchTarget): { snapshot: WatchSnapshot; deduplicated: boolean } {
    const tenantId = validateTenantId(tenantIdRaw);
    const targetDigest = digestForTarget(target);
    const watchId = buildWatchId(tenantId, target.kind, targetDigest);
    let map = tenants.get(tenantId);
    if (!map) {
      if (tenants.size >= maxTenants) throw new AssuranceError('ASSURANCE_TENANT_LIMIT', `Maximum tracked tenants (${maxTenants}) reached.`);
      map = new Map();
      tenants.set(tenantId, map);
    }
    const existing = map.get(watchId);
    if (existing) {
      existing.target = target;
      existing.updatedAtMs = now();
      return { snapshot: toSnapshot(existing), deduplicated: true };
    }
    if (map.size >= maxWatchesPerTenant) {
      throw new AssuranceError('ASSURANCE_WATCH_LIMIT', `Maximum tracked watches (${maxWatchesPerTenant}) for this tenant reached.`);
    }
    const entry: InternalWatch = {
      watchId,
      tenantId,
      target,
      targetDigest,
      state: 'pending',
      reasons: ['Registered for on-demand revalidation. Scheduled monitoring is disabled.'],
      consecutiveFailures: 0,
      nextRetryAtMs: 0,
      lastCheckedAt: null,
      lastVerdict: null,
      generation: 0,
      updatedAtMs: now(),
    };
    map.set(watchId, entry);
    return { snapshot: toSnapshot(entry), deduplicated: false };
  }

  function recordFailure(entry: InternalWatch, reason: string, nowMs: number) {
    entry.consecutiveFailures += 1;
    entry.lastCheckedAt = new Date(nowMs).toISOString();
    entry.lastVerdict = 'ERROR';
    entry.reasons = [reason];
    if (entry.consecutiveFailures >= maxConsecutiveFailures) {
      entry.state = 'exhausted';
      entry.nextRetryAtMs = 0;
    } else {
      const exp = Math.min(maxBackoffMs, baseBackoffMs * 2 ** (entry.consecutiveFailures - 1));
      const raw = jitter();
      const factor = Number.isFinite(raw) ? Math.max(0, Math.min(0.2, raw)) : 0; // a non-finite jitter must never void the backoff window
      entry.state = 'backoff';
      entry.nextRetryAtMs = nowMs + Math.round(exp * (1 + factor));
    }
    notifyWithdraw(entry);
  }

  async function executeCheck(entry: InternalWatch, expectedGen: number): Promise<RevalidateOutcome> {
    const startMs = now();
    const isCurrentGen = () => entry.generation === expectedGen;
    const staleOutcome = (): RevalidateOutcome => ({ snapshot: toSnapshot(entry), deduplicated: false, skippedReason: 'CANCELLED' });
    const target = entry.target;

    try {
      if (target.kind === 'receipt') {
        const staleAge = ageExceeded(target.saved?.normalizedInput?.capturedAt, startMs, target.maxSnapshotAgeHours ?? ASSURANCE_LIMITS.maxSnapshotAgeHours);
        if (staleAge) {
          if (!isCurrentGen()) return staleOutcome();
          entry.state = 'withdrawn';
          entry.lastCheckedAt = new Date(startMs).toISOString();
          entry.lastVerdict = 'stale';
          entry.reasons = [staleAge];
          entry.consecutiveFailures = 0;
          entry.nextRetryAtMs = 0;
          notifyWithdraw(entry);
          return { snapshot: toSnapshot(entry), deduplicated: false, skippedReason: null };
        }
        if (!adapters.verifyReceipt || !adapters.fetchFreshReceipt) {
          throw new AssuranceError('ASSURANCE_ADAPTER_MISSING', 'Receipt verification or fresh-snapshot adapter is unavailable.');
        }
        const verification = await withTimeout(adapters.verifyReceipt(entry.tenantId, target.saved), checkTimeoutMs);
        if (!isCurrentGen()) return staleOutcome();
        const freshResult = verification?.status === 'verified'
          ? await withTimeout(adapters.fetchFreshReceipt(entry.tenantId, target.saved), checkTimeoutMs)
          : { receipt: null, problem: verification?.reason ?? 'Receipt was not verified.' };
        if (!isCurrentGen()) return staleOutcome();
        const checkedAt = new Date(now()).toISOString();
        const outcome = revalidateReceipt({
          saved: target.saved,
          verification,
          fresh: freshResult.receipt,
          freshProblem: freshResult.problem ?? null,
          checkedAt,
        });
        entry.lastCheckedAt = checkedAt;
        entry.lastVerdict = outcome.verdict;
        entry.reasons = outcome.reasons;
        entry.consecutiveFailures = 0;
        entry.nextRetryAtMs = 0;
        entry.state = outcome.recommendationUsable ? 'current' : 'withdrawn';
        if (entry.state !== 'current') notifyWithdraw(entry);
        return { snapshot: toSnapshot(entry), deduplicated: false, skippedReason: null, receipt: outcome };
      }

      if (target.kind === 'release') {
        if (!adapters.checkRelease) throw new AssuranceError('ASSURANCE_ADAPTER_MISSING', 'Release evidence adapter is unavailable.');
        const checked = await withTimeout(adapters.checkRelease(entry.tenantId, target), checkTimeoutMs);
        if (!isCurrentGen()) return staleOutcome();
        const checkedAt = new Date(now()).toISOString();
        const outcome = revalidateRelease(target.previous, checked.current, {
          now: checkedAt,
          passportCreatedAt: target.passportCreatedAt,
          maxSnapshotAgeHours: target.maxSnapshotAgeHours ?? ASSURANCE_LIMITS.maxSnapshotAgeHours,
          policy: target.policy,
          currentRejected: checked.currentRejected,
        });
        entry.lastCheckedAt = checkedAt;
        entry.lastVerdict = outcome.status;
        entry.reasons = outcome.invalidations.length
          ? outcome.invalidations.map((item) => `${item.code}: ${item.reason}`)
          : [outcome.recommendation.explanation];
        entry.consecutiveFailures = 0;
        entry.nextRetryAtMs = 0;
        entry.state = outcome.recommendation.status === 'STANDS' ? 'current' : 'withdrawn';
        if (entry.state !== 'current') notifyWithdraw(entry);
        return { snapshot: toSnapshot(entry), deduplicated: false, skippedReason: null, release: outcome };
      }

      // Read-only job snapshot assurance: never starts, advances, or enables background jobs.
      const staleAge = ageExceeded(target.capturedAt, startMs, target.maxSnapshotAgeHours ?? ASSURANCE_LIMITS.maxSnapshotAgeHours);
      if (staleAge) {
        if (!isCurrentGen()) return staleOutcome();
        entry.state = 'withdrawn';
        entry.lastCheckedAt = new Date(startMs).toISOString();
        entry.lastVerdict = 'stale';
        entry.reasons = [staleAge];
        entry.consecutiveFailures = 0;
        entry.nextRetryAtMs = 0;
        notifyWithdraw(entry);
        return { snapshot: toSnapshot(entry), deduplicated: false, skippedReason: null };
      }
      if (!adapters.readJobStatus) throw new AssuranceError('ASSURANCE_ADAPTER_MISSING', 'Read-only job status adapter is unavailable.');
      const job = await withTimeout(adapters.readJobStatus(entry.tenantId, target.jobId), checkTimeoutMs);
      if (!isCurrentGen()) return staleOutcome();
      const checkedAt = new Date(now()).toISOString();
      entry.lastCheckedAt = checkedAt;
      entry.consecutiveFailures = 0;
      entry.nextRetryAtMs = 0;
      if (!job) {
        entry.state = 'withdrawn';
        entry.lastVerdict = 'missing';
        entry.reasons = ['Recorded job status is unavailable or expired.'];
        notifyWithdraw(entry);
      } else if (job.state !== 'complete' || job.snapshotDigest !== target.expectedSnapshotDigest) {
        entry.state = 'withdrawn';
        entry.lastVerdict = job.state;
        entry.reasons = [job.reason ?? `Job state is "${job.state}" or its snapshot digest changed.`];
        notifyWithdraw(entry);
      } else {
        entry.state = 'current';
        entry.lastVerdict = 'complete';
        entry.reasons = ['Job completed with matching sealed snapshot digest (read-only check; jobs remain disabled here).'];
      }
      return { snapshot: toSnapshot(entry), deduplicated: false, skippedReason: null };
    } catch (error) {
      if (!isCurrentGen()) return staleOutcome();
      const message = error instanceof Error ? error.message : 'Revalidation failed unexpectedly.';
      recordFailure(entry, message, now());
      return { snapshot: toSnapshot(entry), deduplicated: false, skippedReason: null };
    }
  }

  function revalidateWatch(tenantIdRaw: string, watchId: string): Promise<RevalidateOutcome> {
    const entry = requireEntry(tenantIdRaw, watchId);
    if (!entry) return Promise.reject(new AssuranceError('ASSURANCE_NOT_FOUND', 'Watch entry not found for this tenant.'));
    const existingFlight = inFlight.get(entry.watchId);
    if (existingFlight) {
      return existingFlight.then((res) => ({ ...res, deduplicated: true }));
    }
    if (entry.state === 'exhausted') {
      return Promise.resolve({ snapshot: toSnapshot(entry), deduplicated: false, skippedReason: 'EXHAUSTED' });
    }
    const currentMs = now();
    if (entry.state === 'backoff' && currentMs < entry.nextRetryAtMs) {
      return Promise.resolve({ snapshot: toSnapshot(entry), deduplicated: false, skippedReason: 'BACKOFF_ACTIVE' });
    }
    const expectedGen = ++entry.generation;
    const promise = executeCheck(entry, expectedGen).finally(() => {
      if (inFlight.get(entry.watchId) === promise) inFlight.delete(entry.watchId);
    });
    inFlight.set(entry.watchId, promise);
    return promise;
  }

  async function revalidateBatch(tenantIdRaw: string, watchIds?: string[]): Promise<RevalidateOutcome[]> {
    const tenantId = validateTenantId(tenantIdRaw);
    const map = getTenantMap(tenantId);
    if (!map) return [];
    const ids = watchIds ? [...new Set(watchIds)] : [...map.keys()];
    if (ids.length > maxBatchSize) {
      throw new AssuranceError('ASSURANCE_BATCH_LIMIT', `Batch size ${ids.length} exceeds limit ${maxBatchSize}.`);
    }
    const results: RevalidateOutcome[] = [];
    for (const id of ids) {
      if (!map.has(id)) continue; // never cross into another tenant
      results.push(await revalidateWatch(tenantId, id));
    }
    return results;
  }

  function cancelWatch(tenantIdRaw: string, watchId: string): WatchSnapshot | null {
    const entry = requireEntry(tenantIdRaw, watchId);
    if (!entry) return null;
    entry.generation += 1;
    inFlight.delete(entry.watchId);
    entry.state = 'cancelled';
    entry.reasons = ['Local revalidation cancelled. Already issued read-only calls may finish; their results are ignored.'];
    entry.nextRetryAtMs = 0;
    notifyWithdraw(entry);
    return toSnapshot(entry);
  }

  function cancelTenant(tenantIdRaw: string): number {
    const tenantId = validateTenantId(tenantIdRaw);
    const map = getTenantMap(tenantId);
    if (!map) return 0;
    let count = 0;
    for (const entry of map.values()) {
      entry.generation += 1;
      inFlight.delete(entry.watchId);
      entry.state = 'cancelled';
      entry.reasons = ['Tenant local revalidation cancelled.'];
      entry.nextRetryAtMs = 0;
      notifyWithdraw(entry);
      count += 1;
    }
    return count;
  }

  function resetWatch(tenantIdRaw: string, watchId: string): WatchSnapshot | null {
    const entry = requireEntry(tenantIdRaw, watchId);
    if (!entry) return null;
    entry.generation += 1;
    inFlight.delete(entry.watchId);
    entry.state = 'pending';
    entry.consecutiveFailures = 0;
    entry.nextRetryAtMs = 0;
    entry.reasons = ['Reset for explicit on-demand revalidation.'];
    return toSnapshot(entry);
  }

  function removeWatch(tenantIdRaw: string, watchId: string): boolean {
    const tenantId = validateTenantId(tenantIdRaw);
    const map = getTenantMap(tenantId);
    const entry = map?.get(watchId);
    if (!entry || entry.tenantId !== tenantId) return false;
    entry.generation += 1;
    inFlight.delete(watchId);
    map!.delete(watchId);
    if (map!.size === 0) tenants.delete(tenantId);
    return true;
  }

  function list(tenantIdRaw: string): WatchSnapshot[] {
    const tenantId = validateTenantId(tenantIdRaw);
    const map = getTenantMap(tenantId);
    return map ? [...map.values()].map(toSnapshot) : [];
  }

  function get(tenantIdRaw: string, watchId: string): WatchSnapshot | null {
    const entry = requireEntry(tenantIdRaw, watchId);
    return entry ? toSnapshot(entry) : null;
  }

  return {
    version: CONTINUOUS_ASSURANCE_VERSION,
    limits: ASSURANCE_LIMITS,
    scheduledMonitoringEnabled: false as const,
    backgroundJobsRequested: false as const,
    register,
    revalidateWatch,
    revalidateBatch,
    cancelWatch,
    cancelTenant,
    resetWatch,
    removeWatch,
    list,
    get,
  };
}

export type ContinuousAssuranceController = ReturnType<typeof createContinuousAssurance>;
