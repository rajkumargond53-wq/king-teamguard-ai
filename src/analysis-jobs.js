/**
 * Enterprise analysis jobs: the Forge wiring around src/quant/scale-job.ts.
 *
 * What this file adds, and what it deliberately does not:
 *   - A storage adapter that maps the job store onto Forge Key-Value storage (@forge/kvs), under the existing
 *     `storage:app` scope. Job keys start with `job:` or `jobs-active:` and never touch the `governance` custom entity.
 *   - A service with the five calls the page makes (start, advance, status, cancel, result). Every Jira read happens
 *     here, in a resolver call made by the signed-in user, with asUser(), and is checked again on every page.
 *   - A queue worker (Forge async events). It only analyses a snapshot that is already sealed. It has no Jira client
 *     and makes no Jira request: it never acts for the user who started the job, and never as the app towards Jira.
 *
 * Activation (jobsActivation below): OFF unless BOTH are true, checked on the server at every call:
 *   1. Forge reports this invocation runs in the DEVELOPMENT environment (getAppContext().environmentType), and
 *   2. the environment variable TEAMGUARD_ANALYSIS_JOBS is "on" (set with `forge variables set -e development`).
 * Staging and Production always refuse, whatever the variable or the page sends. While off, every resolver call refuses
 * with JOBS_DISABLED before reading Jira or storage, and the worker ignores any event.
 */
import { getAppContext } from '@forge/api';
import { InvocationError, InvocationErrorCode, Queue } from '@forge/events';
import kvs, { WhereConditions } from '@forge/kvs';
import { analyzeGraph, createJiraDuration, jiraBlockingEdge } from './quant/runtime/engine.js';
import { acceptBoundaryCheck, acceptPage, cancelJob, deleteJob, findActiveJob, JOB_LIMITS, JobError, jobStatus, jobStorageReport, nextPageRequest, readResult, runAnalysisStep, startJob, storable, sweepOrphans } from './quant/scale-job.ts';

/** The build itself never turns jobs on. The only way on is jobsActivation(): Development plus the variable. */
export const ANALYSIS_JOBS_ENABLED = false;

/** The environment variable that turns jobs on, in Development only. Its only accepted value is "on". */
export const ACTIVATION_VARIABLE = 'TEAMGUARD_ANALYSIS_JOBS';

/**
 * Site-wide limit on running jobs. Deliberately one during hosted acceptance; a value up to
 * JOB_LIMITS.maxSiteActiveJobs (3) is tested locally but needs a separate decision before it is used on a host.
 */
export const SITE_JOB_LIMIT = 1;
/**
 * Most issues one job may read in Forge: the authorized hosted limit, equal to the graph engine's node limit, so a
 * job never reads issues the engine could not analyse. JOB_LIMITS.maxIssues (2,000) stays the absolute ceiling.
 */
export const JOB_ISSUE_LIMIT = 1_000;

/**
 * Whether jobs may run for this invocation. Decided on the server from the platform's own context: nothing the page
 * sends can change it. A missing or unreadable context means off.
 */
/** @param {{ env?: Record<string, string | undefined>, appContext?: () => ({ environmentType?: string | null } | null | undefined) }} [options] */
export function jobsActivation({ env = process.env, appContext = () => getAppContext() } = {}) {
  let environmentType = null;
  try { environmentType = appContext()?.environmentType ?? null; } catch { environmentType = null; }
  const requested = env?.[ACTIVATION_VARIABLE] === 'on';
  return { enabled: requested && environmentType === 'DEVELOPMENT', requested, environmentType, siteLimit: SITE_JOB_LIMIT };
}
const isEnabled = (enabled) => (typeof enabled === 'function' ? enabled() === true : enabled === true);

/** Queue key. Must match the `consumer` entry in manifest.yml. */
export const ANALYSIS_JOB_QUEUE = 'teamguard-analysis-jobs';

/** A worker asks the platform to retry a failed step at most this many times, 30 seconds apart. */
export const WORKER_MAX_RETRIES = 3;
export const WORKER_RETRY_AFTER_SECONDS = 30;

/** Fixed capture time and seed, so the same sealed snapshot always gives the same result and digest. */
const JOB_SEED = 20261219;

// ---------------------------------------------------------------------------------------------------------------------
// Tenant and caller

/**
 * The site id inside Forge's installContext, e.g. "ari:cloud:jira::site/<cloudId>".
 * The worker has no cloudId of its own, so both sides derive the tenant from installContext. Anything else is refused.
 */
export function tenantFromInstallContext(installContext) {
  const match = typeof installContext === 'string' ? /^ari:cloud:jira::site\/([A-Za-z0-9-]{1,128})$/.exec(installContext) : null;
  return match ? match[1] : null;
}

/** The job caller for a resolver request: this site, this user. Fails closed when Forge's context is incomplete. */
export function callerFrom(req) {
  const context = req?.context ?? {};
  const tenant = tenantFromInstallContext(context.installContext);
  if (!tenant || tenant !== context.cloudId || typeof context.accountId !== 'string' || !context.accountId || context.accountId.length > 256) {
    throw new JobError('CONTEXT_UNAVAILABLE', 'Open this page from your Jira site.');
  }
  return { tenant, requester: context.accountId };
}

// ---------------------------------------------------------------------------------------------------------------------
// Storage adapter

/**
 * The job store on Forge KVS. Each value is checked against the KVS limits before it is sent (refused, never cut).
 * `list` is used only by orphan cleanup; KVS queries are eventually consistent, which cleanup tolerates.
 */
/**
 * Platform time-to-live for job keys: a backstop, so that nothing a job writes can outlive it even if no one cleans up
 * (there is no scheduled trigger). Records and data: 25 hours, one hour beyond the 24-hour result lifetime the job
 * enforces itself. Per-user slots: 16 minutes, one minute beyond the 15-minute job deadline. Site slots get theirs in create().
 */
export function jobKeyTtl(key) {
  if (key.startsWith('job:')) return { value: Math.ceil((JOB_LIMITS.resultTtlMs + 60 * 60_000) / 1000), unit: 'SECONDS' };
  if (key.startsWith('jobs-active:')) return { value: Math.ceil(JOB_LIMITS.siteSlotTtlMs / 1000), unit: 'SECONDS' };
  return undefined;
}

export function kvsJobStore(client = kvs, where = WhereConditions) {
  return {
    async get(key) { return (await client.get(key)) ?? null; },
    async set(key, value) { storable(key, value); const ttl = jobKeyTtl(key); await (ttl ? client.set(key, value, { ttl }) : client.set(key, value)); },
    async delete(key) { await client.delete(key); },
    async transact(ops) {
      // Forge KVS transactions: at most 25 operations on distinct keys, all applied or none.
      if (ops.length > 25 || new Set(ops.map((op) => ('set' in op ? op.set[0] : op.delete))).size !== ops.length) throw new JobError('STORE_TRANSACTION_INVALID', 'A transaction has at most 25 operations on distinct keys.');
      let transaction = client.transact();
      for (const op of ops) {
        if ('set' in op) { storable(op.set[0], op.set[1]); const ttl = jobKeyTtl(op.set[0]); transaction = ttl ? transaction.set(op.set[0], op.set[1], undefined, { ttl }) : transaction.set(op.set[0], op.set[1]); } else transaction = transaction.delete(op.delete);
      }
      await transaction.execute();
    },
    async list(prefix, limit) {
      const keys = []; let cursor;
      do {
        let query = client.query().where('key', where.beginsWith(prefix)).limit(Math.min(100, limit - keys.length));
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        for (const item of page.results) keys.push(item.key);
        cursor = page.nextCursor;
      } while (cursor && keys.length < limit);
      return keys.slice(0, limit);
    },
    /**
     * Create-if-absent with the platform's FAIL_IF_EXISTS policy: atomic on the storage side. On any refusal the key is
     * read back: our own value means we already hold it; another value means it is taken; no value means the failure
     * was something else, and it is raised rather than guessed.
     */
    async create(key, value, ttlSeconds) {
      storable(key, value);
      try { await client.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: ttlSeconds, unit: 'SECONDS' } }); return true; } catch (error) {
        const existing = await client.get(key);
        if (existing === value) return true;
        if (existing !== undefined && existing !== null) return false;
        throw error;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Jira evidence and the engine

/**
 * Turn one issue, as mapIssue() in jira-admin-page.js returns it, into the job's evidence.
 * Blocking direction and durations use the same engine functions as the live analysis.
 */
export function toJobIssue(mapped) {
  const blocks = new Set(); const blockedBy = new Set();
  for (const link of mapped.links ?? []) {
    const edge = jiraBlockingEdge(mapped.key, link.issueKey, link.type, link.direction);
    if (!edge) continue;
    if (edge.predecessor === mapped.key) blocks.add(edge.successor); else blockedBy.add(edge.predecessor);
  }
  const duration = mapped.estimateSeconds == null ? null : createJiraDuration(mapped.estimateSeconds);
  return {
    key: mapped.key, projectKey: mapped.projectKey,
    durationDays: duration ? { optimisticDays: duration.optimisticDays, mostLikelyDays: duration.mostLikelyDays, pessimisticDays: duration.pessimisticDays } : null,
    blocks: [...blocks].sort(), blockedBy: [...blockedBy].sort(),
  };
}

/**
 * The analysis run by the worker: the existing engine (CPM and 1,000-draw Monte Carlo) on the sealed snapshot.
 * Graph computation only; decision intelligence (recovery, robustness, information value) is not run in a job.
 * Issue content is not stored in a job, so summaries are placeholders and provenance names the snapshot.
 */
export function jobAnalyzer(engine = analyzeGraph) {
  return async (snapshot) => {
    const capturedAt = '1970-01-01T00:00:00.000Z';
    const issues = snapshot.issues.map((issue) => ({
      issueKey: issue.key, projectKey: issue.projectKey, summary: issue.key, status: 'Unknown', statusCategory: 'unknown', priority: null, dueDate: null, updatedAt: null,
      provenance: { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: capturedAt, snapshotId: snapshot.snapshotDigest },
    }));
    const durationsByIssue = Object.fromEntries(snapshot.issues.filter((issue) => issue.durationDays).map((issue) => [issue.key, {
      kind: 'triangular', ...issue.durationDays, source: 'jira-original-estimate', assumptionId: `jira-original-estimate:${issue.durationDays.mostLikelyDays}`,
    }]));
    const input = {
      schemaVersion: '1.0.0', tenantSnapshotId: snapshot.snapshotDigest, capturedAt, projectKeys: snapshot.projectKeys, issues,
      dependencies: snapshot.dependencies.map((edge) => ({ ...edge, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })), durationsByIssue, deadline: null,
    };
    const evidence = snapshot.issues.map((issue) => ({ id: issue.key, key: issue.key, projectKey: issue.projectKey, summary: issue.key, estimateSeconds: null, durationSource: 'jira-original-estimate',
      durationDays: issue.durationDays, durationAssumptionId: issue.durationDays ? `jira-original-estimate:${issue.durationDays.mostLikelyDays}` : null }));
    return engine(input, { seed: JOB_SEED, retrieval: { state: 'complete', issueCount: issues.length, pageCount: 1, warning: null }, evidence });
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Service (resolver side)

const ID = /^[0-9a-f]{64}$/;
const jobIdOf = (payload) => {
  if (typeof payload?.jobId !== 'string' || !ID.test(payload.jobId)) throw new JobError('INVALID_JOB', 'The job id is malformed.');
  return payload.jobId;
};

/** Memory of this process right now, in MB. On Forge it measures the hosted function's own process. */
export function memoryNow() {
  try { const usage = process.memoryUsage(); return { rssMb: Math.round(usage.rss / 1048576), heapUsedMb: Math.round(usage.heapUsed / 1048576) }; } catch { return { rssMb: null, heapUsedMb: null }; }
}

/**
 * The calls the page makes. Dependencies are passed in so tests can run every path without Forge.
 *   store      job store (kvsJobStore in Forge)
 *   queue      { push(event) } (a @forge/events Queue in Forge)
 *   authorize  (caller, projectKeys) => true only if the user can browse every project now (asUser in Forge)
 *   readPage   (projectKeys, nextToken) => { issues (mapIssue shape), nextToken, isLast } read with asUser
 *   readBoundary (projectKeys, nextToken, keyRange) => { more, isLast }: the end-of-selection check at exactly the
 *              issue limit (asUser, at most one issue, no fields; the reader drops the issue). Absent: never confirmed.
 *   resolveIssueKey (key) => 'found' | 'not-found' | 'moved': opens a key range's ends as the user before reading.
 *   analyze    the engine on a sealed snapshot (used again only to revalidate a result)
 *   enabled    true/false, or a function asked at every call (jobsActivation in Forge)
 *   siteLimit  site-wide limit on running jobs (SITE_JOB_LIMIT in Forge)
 */
/** @param {{ store: any, queue: any, authorize: any, readPage: any, readBoundary?: any, resolveIssueKey?: any, countIssues?: any, analyze?: any, now?: () => number, enabled?: boolean | (() => boolean), siteLimit?: number, issueLimit?: number, onAdvanceTiming?: (metrics: Record<string, number>) => void }} deps */
export function createAnalysisJobService({ store, queue, authorize, readPage, readBoundary, resolveIssueKey, countIssues, analyze = jobAnalyzer(), now = Date.now, enabled = () => jobsActivation().enabled, siteLimit = SITE_JOB_LIMIT, issueLimit = JOB_ISSUE_LIMIT, onAdvanceTiming = () => {} }) {
  // countIssues (optional) sizes a selection as the user before any page is read; see JobPorts.count.
  // resolveIssueKey (optional) opens a key range's ends as the user; see JobPorts.resolveIssueKey.
  /** @type {any} */
  const ports = { authorize, analyze };
  if (countIssues) ports.count = (_caller, projectKeys, keyRange) => countIssues(projectKeys, keyRange);
  if (resolveIssueKey) ports.resolveIssueKey = (_caller, key) => resolveIssueKey(key);
  const guard = () => { if (!isEnabled(enabled)) throw new JobError('JOBS_DISABLED', 'Background analysis jobs are not enabled on this site.'); };
  const summary = (record) => ({ jobId: record.jobId, state: record.state, pagesDone: record.pagesDone, issueCount: record.issueCount, failure: record.failure });
  return {
    async start(caller, payload) {
      guard();
      const { record, created } = await startJob(store, ports, caller, { projectKeys: payload?.projectKeys, idempotencyKey: payload?.idempotencyKey, keyRange: payload?.keyRange ?? null }, now(), { siteLimit, issueLimit });
      return { ...summary(record), created };
    },
    /** Read and store the next page as the user. When the snapshot is sealed, queue the analysis (again, if asked twice). */
    async advance(caller, payload) {
      guard();
      const totalStart = performance.now();
      const jobId = jobIdOf(payload);
      const nextStart = performance.now();
      const next = await nextPageRequest(store, caller, jobId, now());
      const nextReadMs = Number((performance.now() - nextStart).toFixed(2));
      const emit = (extra = {}) => {
        try { onAdvanceTiming({ nextReadMs, totalMs: Number((performance.now() - totalStart).toFixed(2)), ...extra }); } catch { /* telemetry never breaks jobs */ }
      };
      // P08-A: Run per-page Jira authorization in parallel with the Jira read. Nothing is persisted, returned,
      // or passed downstream unless authorization returns strictly true; any throw or false fails closed and
      // discards the retrieved data.
      const runParallelAuth = async (readFn) => {
        let authMs = 0; let readMs = 0;
        const ioStart = performance.now();
        const [authSettled, readSettled] = await Promise.allSettled([
          (async () => {
            const t = performance.now();
            try { return (await authorize(caller, next.projectKeys)) === true; }
            catch { return false; }
            finally { authMs = Number((performance.now() - t).toFixed(2)); }
          })(),
          (async () => {
            const t = performance.now();
            try { return await readFn(); }
            finally { readMs = Number((performance.now() - t).toFixed(2)); }
          })(),
        ]);
        const parallelIoMs = Number((performance.now() - ioStart).toFixed(2));
        const allowed = authSettled.status === 'fulfilled' && authSettled.value === true;
        if (!allowed) {
          // Authorization failed or threw: discard any retrieved data immediately and fail closed.
          return { allowed: false, readSettled: null, authMs, readMs, parallelIoMs };
        }
        return { allowed: true, readSettled, authMs, readMs, parallelIoMs };
      };
      if (next?.boundaryCheck) {
        // Exactly at the issue limit: one end-of-selection check instead of a page. Without a reader the answer is
        // "unknown", which seals the job as incomplete; it never counts as complete.
        const io = await runParallelAuth(() => (readBoundary ? readBoundary(next.projectKeys, next.nextToken, next.keyRange) : Promise.resolve(null)));
        if (!io.allowed) {
          // Use acceptBoundaryCheck with authorize: () => false so the job transitions cleanly to AUTHORIZATION_REVOKED.
          await acceptBoundaryCheck(store, { ...ports, authorize: async () => false }, caller, jobId, null, now());
          emit({ authMs: io.authMs, readMs: io.readMs, parallelIoMs: io.parallelIoMs });
          throw new JobError('AUTHORIZATION_REVOKED', 'Access to a selected project was removed while the job ran. Its data was deleted.');
        }
        if (io.readSettled.status === 'rejected') throw io.readSettled.reason;
        const acceptStart = performance.now();
        const { record } = await acceptBoundaryCheck(store, { ...ports, authorize: async () => true }, caller, jobId, io.readSettled.value, now());
        const acceptMs = Number((performance.now() - acceptStart).toFixed(2));
        let queueMs = 0;
        if (record.state === 'sealed') {
          const qt = performance.now();
          await queue.push({ body: { jobId } });
          queueMs = Number((performance.now() - qt).toFixed(2));
        }
        emit({ authMs: io.authMs, readMs: io.readMs, parallelIoMs: io.parallelIoMs, acceptMs, queueMs });
        return summary(record);
      }
      if (next) {
        const io = await runParallelAuth(() => readPage(next.projectKeys, next.nextToken, next.keyRange, next.maxResults));
        if (!io.allowed) {
          // Discard retrieved page completely; fail closed via acceptPage with authorize: () => false.
          const emptyPage = { index: next.index, issues: [], nextToken: null, isLast: false };
          await acceptPage(store, { ...ports, authorize: async () => false }, caller, jobId, emptyPage, now());
          emit({ authMs: io.authMs, readMs: io.readMs, parallelIoMs: io.parallelIoMs });
          throw new JobError('AUTHORIZATION_REVOKED', 'Access to a selected project was removed while the job ran. Its data was deleted.');
        }
        if (io.readSettled.status === 'rejected') throw io.readSettled.reason;
        const page = io.readSettled.value;
        const acceptMetrics = {};
        const acceptStart = performance.now();
        const { record } = await acceptPage(store, { ...ports, authorize: async () => true }, caller, jobId, { index: next.index, issues: page.issues.map(toJobIssue), nextToken: page.nextToken, isLast: page.isLast }, now(), acceptMetrics);
        const acceptMs = Number((performance.now() - acceptStart).toFixed(2));
        let queueMs = 0;
        if (record.state === 'sealed') {
          const qt = performance.now();
          await queue.push({ body: { jobId } });
          queueMs = Number((performance.now() - qt).toFixed(2));
        }
        emit({ authMs: io.authMs, readMs: io.readMs, parallelIoMs: io.parallelIoMs, acceptMs, queueMs, ...acceptMetrics });
        return summary(record);
      }
      // Nothing left to read. A sealed job whose event was lost is queued again; a duplicate event is harmless.
      const status = await jobStatus(store, caller, jobId, now());
      let queueMs = 0;
      if (status.state === 'sealed') {
        const qt = performance.now();
        await queue.push({ body: { jobId } });
        queueMs = Number((performance.now() - qt).toFixed(2));
      }
      emit({ queueMs });
      return { jobId, state: status.state, pagesDone: status.pagesDone, issueCount: status.issueCount, failure: status.failure };
    },
    async status(caller, payload) { guard(); const jobId = jobIdOf(payload); return { jobId, ...(await jobStatus(store, caller, jobId, now())) }; },
    async cancel(caller, payload) { guard(); return summary(await cancelJob(store, caller, jobIdOf(payload))); },
    async result(caller, payload) { guard(); return readResult(store, ports, caller, jobIdOf(payload), now(), { revalidate: payload?.revalidate === true }); },
    /** Delete one of the caller's jobs completely (cancelling it first if it runs). */
    async remove(caller, payload) { guard(); return deleteJob(store, caller, jobIdOf(payload)); },
    /** The caller's running job, if any, so a reloaded page can resume it. */
    async current(caller) { guard(); const jobId = await findActiveJob(store, caller, now()); return jobId ? { jobId, ...(await jobStatus(store, caller, jobId, now())) } : null; },
    /** Whether jobs are on here, and the limits. Answers even when off, so the page can say so; reads no storage. */
    activation() { const on = isEnabled(enabled); return { enabled: on, siteLimit, deadlineMinutes: Math.round(JOB_LIMITS.jobDeadlineMs / 60_000), maxIssues: issueLimit, engineNodeLimit: JOB_LIMITS.engineNodeLimit }; },
    /** Site cleanup of data no live job needs (administrators only; the resolver checks). */
    async cleanup(caller) { guard(); return sweepOrphans(store, caller.tenant, now()); },
    /** Read-only count of this site's job keys (administrators only). Allowed while off, to show cleanup left nothing. */
    async storageReport(caller) { return jobStorageReport(store, caller.tenant); },
  };
}

/** A job refusal as a resolver answer. The message is safe to show; unknown errors say nothing about internals. */
export function jobErrorResponse(error) {
  const known = error instanceof JobError;
  return { ok: false, error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : 'The analysis job could not be updated. Try again.', retryable: !known } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Worker (queue consumer)

/**
 * Handle one queue event. Delivery is at least once and unordered, so this is idempotent: a finished job is left
 * as it is, and a second delivery while the first runs computes the same deterministic result.
 *   - Malformed events, an unknown job, a job of another site: dropped, never retried.
 *   - An interrupted step or a storage error: the platform is asked to retry, at most WORKER_MAX_RETRIES times.
 *     After that the job stays sealed until its deadline, then expires and is deleted.
 */
/** @param {any} event @param {any} context @param {{ store: any, analyze?: any, now?: () => number, enabled?: boolean | (() => boolean), log?: (name: string, details: object) => void }} deps */
export async function handleJobEvent(event, context, { store, analyze = jobAnalyzer(), now = Date.now, enabled = () => jobsActivation().enabled, log = () => {} }) {
  if (!isEnabled(enabled)) { log('analysis_job_ignored', { reason: 'disabled' }); return; }
  const jobId = event?.body?.jobId;
  const tenant = tenantFromInstallContext(context?.installContext);
  if (typeof jobId !== 'string' || !ID.test(jobId) || !tenant) { log('analysis_job_ignored', { reason: 'malformed' }); return; }
  // The worker gets no authorize function that could succeed: it must never decide access for anyone.
  // The engine's own verdict is logged too: a job whose evidence is complete can still get no forecast (for example
  // when an issue has no Jira estimate), and capacity figures must say whether the full computation ran.
  let engineState = null;
  const ports = { authorize: async () => false, analyze: async (snapshot) => { const result = await analyze(snapshot); engineState = result?.state ?? null; return result; } };
  const started = now();
  try {
    const record = await runAnalysisStep(store, ports, tenant, jobId, started);
    // Telemetry for capacity decisions: time in the queue, time of this step, result size and this process's memory.
    log('analysis_job_step', { state: record.state, engineState, issueCount: record.issueCount, resultBytes: record.resultBytes, resultParts: record.resultChunks.length, snapshotChunks: record.chunkDigests.length,
      queueMs: record.sealedAt ? Math.max(0, started - record.sealedAt) : null, ms: now() - started, ...memoryNow() });
  } catch (error) {
    const retries = event?.retryContext?.retryCount ?? 0;
    const transient = !(error instanceof JobError) || error.code === 'ANALYSIS_INTERRUPTED';
    log('analysis_job_failed', { code: error instanceof JobError ? error.code : 'STORAGE_OR_RUNTIME', retries, retrying: transient && retries < WORKER_MAX_RETRIES });
    if (transient && retries < WORKER_MAX_RETRIES) {
      return new InvocationError({ retryAfter: WORKER_RETRY_AFTER_SECONDS, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
    }
  }
}

/** Forge entry point for the `analysis-job-worker` function (manifest: consumer on teamguard-analysis-jobs). */
export async function worker(event, context) {
  return handleJobEvent(event, context, {
    store: kvsJobStore(),
    log: (name, details) => console.log(JSON.stringify({ event: name, ...details })),
  });
}

/** The queue the resolver pushes to. Created lazily so tests and disabled builds never touch the platform. */
export const analysisQueue = { push: (event) => new Queue({ key: ANALYSIS_JOB_QUEUE }).push(event) };
