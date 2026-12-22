/**
 * Bounded analysis jobs for larger Jira workloads — local implementation of docs/enterprise-scale/ASYNC_SCALE_DESIGN.md.
 *
 * STATUS: implemented and tested locally only. NOT ACTIVATED. No Forge queue, consumer, resolver or storage
 * record uses this file. Activating it needs a manifest change (an async-event consumer) and new storage
 * records, and both need approval first. Tests run it against an in-memory store.
 *
 * The problem it solves
 * ---------------------
 * A Forge UI call is stopped after 25 seconds, so one call can read and analyse only about 100 issues.
 * Larger projects need the work split into bounded steps that can stop, resume and be repeated safely.
 *
 * How authorization works (the most important rule)
 * -------------------------------------------------
 * Forge's documentation does not confirm that an async-event consumer can call Jira as the user who started
 * the job (checked 19 December 2026). So this module never assumes that it can:
 *
 *   1. Acquisition: every page of issues is read by a call made AS THE SIGNED-IN USER (`asUser()`), and the
 *      caller passes the page to `acceptPage`. Before a page is accepted, the user's access to every project
 *      is checked again, so a permission removed half-way stops the job.
 *   2. Sealing: when the last page arrives, the snapshot is sealed. From then on it cannot change. Every chunk
 *      is hashed, and the hashes are chained, so a resumed step can prove it reads the same snapshot.
 *   3. Analysis: the worker step reads only the sealed snapshot. It needs no user identity and calls no API.
 *   4. Result access: the reader must be the same user on the same site, and that user's access to every
 *      project is checked again at read time. Nothing is returned if any check fails.
 *
 * What it guarantees (each one has a test in static/main-custom-ui/src/quant/scale-job*.test.ts)
 * ---------------------------------------------------------------------------------------------
 *   - Bounded work: page, issue, link, chunk-size, time and retry budgets. Exceeding one gives an explicit
 *     incomplete state with the reason. Nothing is silently truncated, and incomplete evidence gets no figures.
 *   - Complete graph: dependencies to issues that should be in scope but were not read are reported as gaps.
 *     Dependencies to other projects are reported as boundary edges, never fetched.
 *   - Idempotency: starting the same request twice returns the same job. Delivering the same page or the same
 *     step twice changes nothing. A different page sent under an index already used is refused.
 *   - Duplicate-job protection: one active job per user per site.
 *   - Tenant isolation: storage keys include a hash of the site, and every operation checks site and user.
 *     Another site's or user's job looks exactly like a job that does not exist.
 *   - Checkpoint and resume: every step writes its state before returning. A step that crashes can run again.
 *   - Corruption: a chunk whose hash does not match stops the job (fail-closed) before any computation.
 *   - Cancellation and expiry delete the job's chunks and result.
 *   - Stale results: a result older than its time-to-live is deleted at read time, never shown.
 *   - Post-recovery revalidation: a result computed after a crash is recomputed from the sealed snapshot and
 *     must match exactly before it is returned.
 *
 * Nothing in this file writes to Jira, Confluence or governance storage.
 */
// The compiled engine the app already deploys (built from engine.ts by `npm run build:engine`). The Forge bundler
// cannot bundle engine.ts itself, whose imports name '.js' files, so every backend module uses this copy.
import { canonicalJson, sha256 } from './runtime/engine.js';

/** Every limit of a job. Changing a value here changes no supported hosted limit: this file is not activated. */
export const JOB_LIMITS = Object.freeze({
  maxProjects: 5,
  /** Issues per accepted page. Jira's enhanced search returns at most 100. */
  maxPageSize: 100,
  maxPages: 40,
  /** Hard stop for unexpected growth of the selection while it is being read. */
  maxIssues: 2_000,
  maxLinks: 24_000,
  /** Forge Key-Value storage allows 240 KiB per value. A chunk stays well below that, measured in UTF-8 bytes. */
  maxChunkBytes: 200 * 1024,
  /** A result is stored in parts of at most this many UTF-8 bytes, each with its own SHA-256. */
  maxResultChunkBytes: 200 * 1024,
  /** A result needing more parts than this is refused (RESULT_TOO_LARGE), never stored in part. 16 × 200 KiB = 3.2 MiB. */
  maxResultChunks: 16,
  /** Keys examined by one orphan sweep. */
  maxSweepKeys: 500,
  /** A job that is not finished by then expires and is deleted. */
  jobDeadlineMs: 15 * 60_000,
  /**
   * A site-wide capacity slot lives at most this long in storage (deadline plus one minute). It is released when the job
   * finishes; after a crash the platform's time-to-live frees it, so a lost slot cannot block a site for longer.
   */
  siteSlotTtlMs: 16 * 60_000,
  /** Largest site-wide limit a deployment may configure. The configured value is checked against it. */
  maxSiteActiveJobs: 3,
  /** A finished result is kept this long, then treated as stale and deleted. */
  resultTtlMs: 24 * 60 * 60_000,
  /** The existing graph engine refuses larger graphs (MAX_NODES in engine.ts). Not raised here. */
  engineNodeLimit: 1_000,
  /** Analysis attempts after a crash before the job fails. */
  maxRecoveries: 3,
  maxIdempotencyKeyLength: 128,
});

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;
const ISSUE_KEY = /^([A-Z][A-Z0-9_]{0,49})-[1-9][0-9]{0,9}$/;
const STORE_KEY = /^[a-zA-Z0-9:._\-#]+$/;

// ---------------------------------------------------------------------------------------------------------------------
// Types

/** Who is asking. In Forge both come from the invocation context (cloudId and accountId), never from the payload. */
export interface JobCaller { tenant: string; requester: string }

/**
 * One issue as the caller read it from Jira, already mapped. `blocks` lists the issues this one blocks.
 * `blockedBy` (optional) lists issues that block this one; only needed for blockers in projects that were not selected,
 * because a blocker inside the selection already lists this issue in its own `blocks`.
 */
export interface JobIssue {
  key: string;
  projectKey: string;
  durationDays: { optimisticDays: number; mostLikelyDays: number; pessimisticDays: number } | null;
  blocks: string[];
  blockedBy?: string[];
}

/** One page, read by the caller as the signed-in user. */
export interface JobPage {
  /** 0 for the first page. Pages must arrive in order: the platform does not guarantee ordering, so the caller resends. */
  index: number;
  issues: JobIssue[];
  /** Jira's token for the next page, or null on the last page. */
  nextToken: string | null;
  isLast: boolean;
}

export type JobState = 'acquiring' | 'sealed' | 'complete' | 'partial' | 'exceeds-supported-limit' | 'cancelled' | 'failed' | 'expired';
const TERMINAL: ReadonlySet<JobState> = new Set(['complete', 'partial', 'exceeds-supported-limit', 'cancelled', 'failed', 'expired']);

/** Why evidence is incomplete. Every gap is listed; none is hidden. */
export interface JobGaps {
  /** Why reading stopped early, if it did. */
  retrieval: null | 'PAGE_LIMIT_REACHED' | 'LINK_LIMIT_REACHED' | 'MISSING_NEXT_PAGE_TOKEN' | 'REPEATED_TOKEN'
    /** Jira confirmed that the selection holds more issues than the job may read. Nothing past the limit was kept. */
    | 'SELECTION_EXCEEDS_LIMIT'
    /** Exactly the limit was read, and Jira's answer to the end-of-selection check was missing or contradictory. */
    | 'COMPLETENESS_UNCONFIRMED'
    /** A key range's first or last key is not in what Jira returned: deleted, moved or hidden while the job ran. */
    | 'RANGE_ENDPOINT_MISSING'
    /** Written by builds before the end-of-selection check (reading stopped at the limit, more unknown). Read only. */
    | 'WORKLOAD_LIMIT_REACHED';
  /** In-scope issues that other issues depend on, but that were never read. */
  unresolvedEndpoints: string[];
  /** The same issue key in more than one page. The first copy is kept. */
  duplicateIssues: number;
  /**
   * Issues outside the selection (another project) that block a selected issue. Their durations are not in the
   * snapshot, so the forecast of every issue after them would be unsupported: the evidence is incomplete.
   * Optional only so that records written before this field existed still read; a missing list means none.
   */
  externalBlockers?: string[];
  /** The key range's own first or last key, when it is missing from the snapshot. Keys the user typed; never others. */
  rangeEndpointsMissing?: string[];
}

export interface JobRecord {
  schema: 'king-scale-job.1';
  jobId: string;
  tenantTag: string;
  requester: string;
  projectKeys: string[];
  /** Optional bound inside one project: only issues from..to (inclusive, by number) are read. Null for whole projects. */
  keyRange: JobKeyRange | null;
  idempotencyKey: string;
  requestDigest: string;
  createdAt: number;
  deadlineAt: number;
  state: JobState;
  pagesDone: number;
  issueCount: number;
  linkCount: number;
  /** One SHA-256 per accepted chunk, in order. */
  chunkDigests: string[];
  /** SHA-256 chain over chunkDigests. Proves which pages, in which order, form the snapshot. */
  chainDigest: string;
  /**
   * Result parts announced before any part is written (intent). Cleanup deletes this many parts even if the
   * result was never published, so a crash between writing parts and publishing leaves no orphan behind.
   */
  pendingResultChunks: number;
  /** SHA-256 of each published result part, in order. Empty until the result is published. */
  resultChunks: string[];
  /** Total UTF-8 bytes of the published result. */
  resultBytes: number;
  seenTokens: string[];
  retrievalGap: JobGaps['retrieval'];
  cancelRequested: boolean;
  recoveries: number;
  failure: { code: string; message: string } | null;
  /** Hash of the sealed snapshot's content. Independent of how it was split into pages. */
  snapshotDigest: string | null;
  gaps: JobGaps | null;
  resultDigest: string | null;
  completedAt: number | null;
  /** When the snapshot was sealed, to measure how long the queued analysis waited. */
  sealedAt?: number | null;
  /** Which site-wide capacity slot this job holds, or null when no site limit applied. */
  siteSlot?: number | null;
  /** Most issues this job may read (at most JOB_LIMITS.maxIssues). Absent on older records: the ceiling applies. */
  issueLimit?: number;
  /** The up-front count of the selection, when Jira gave one. Telemetry only; never trusted as evidence. */
  preCount?: number | null;
  /**
   * The end-of-selection check, needed only when a page brings the job to exactly its issue limit and Jira has not
   * said it was the last page. 'pending': the check must be read before anything else. Then the outcome. Absent on
   * older records and on jobs that never reached the limit.
   */
  boundaryCheck?: 'pending' | 'complete' | 'exceeds' | 'unconfirmed' | null;
}

/**
 * Jira's answer to the end-of-selection check: a continuation of the same search, asking for at most one issue and
 * no fields. Only two facts are kept: whether any issue came back, and Jira's own isLast. The issue itself (its id) is
 * dropped by the reader and never reaches the job, storage or logs.
 */
export interface BoundaryCheck { more: boolean; isLast: boolean }

/** A bounded issue selection inside one project, e.g. { from: 'ITS-1', to: 'ITS-1000' }. */
export interface JobKeyRange { from: string; to: string }

/** The sealed, immutable input of the analysis. */
export interface SealedSnapshot {
  projectKeys: string[];
  issues: JobIssue[];
  /** Edges inside the selection, predecessor blocks successor. */
  dependencies: Array<{ predecessor: string; successor: string }>;
  /** Edges to issues in projects that were not selected. Recorded, never fetched. */
  boundaryEdges: Array<{ predecessor: string; successor: string }>;
  snapshotDigest: string;
}

/** One operation of an atomic storage transaction. */
export type StoreOp = { set: [string, unknown] } | { delete: string };

/** Storage used by a job. In Forge this is Key-Value storage (src/analysis-jobs.js); tests use MemoryJobStore. */
export interface JobStore {
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** All operations take effect together or not at all. Forge KVS allows 25 operations per transaction. */
  transact?(ops: StoreOp[]): Promise<void>;
  /** Keys starting with `prefix`, at most `limit`. May be eventually consistent; used only for orphan cleanup. */
  list?(prefix: string, limit: number): Promise<string[]>;
  /**
   * Create `key` only if it does not exist, atomically, with a time-to-live. True if this call created it (or it already
   * holds this exact value), false if another value holds it. Used for the site-wide capacity slots.
   */
  create?(key: string, value: string, ttlSeconds: number): Promise<boolean>;
}

/** Outside services a job calls. Tests pass fault-injecting versions. */
export interface JobPorts {
  /** True only if `caller` can browse every project right now. Implemented with asUser() reads in Forge. A throw is treated as a refusal. */
  authorize(caller: JobCaller, projectKeys: string[]): Promise<boolean>;
  /** The existing engines, run on a sealed snapshot. Must be deterministic. */
  analyze(snapshot: SealedSnapshot): Promise<unknown>;
  /**
   * Optional: how many issues the selection holds, read as the user before any page is read (Jira's approximate count).
   * A selection over the job's issue limit is refused before reading. null or a throw means "unknown": reading then
   * goes ahead and the limit is still enforced exactly, page by page.
   */
  count?(caller: JobCaller, projectKeys: string[], keyRange: JobKeyRange | null): Promise<number | null>;
  /**
   * Optional: whether an issue key opens as itself for the caller (asUser in Forge). 'not-found' covers both "does not
   * exist" and "you may not see it": Jira answers both with 404 on purpose, and so does this job. 'moved': the key
   * opens, but as another key. A throw means Jira could not say, and a range is then refused.
   */
  resolveIssueKey?(caller: JobCaller, key: string): Promise<'found' | 'not-found' | 'moved'>;
}

/** Every refusal has a code. The message is safe to show; it never says whether another user's job exists. */
export class JobError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

// ---------------------------------------------------------------------------------------------------------------------
// In-memory store for local tests and benchmarks. Values are copied through JSON, as real storage would.

export class MemoryJobStore implements JobStore {
  readonly data = new Map<string, string>();
  /** Expiry times of keys written by create(), like the platform's time-to-live. Tests may replace the clock. */
  readonly expiries = new Map<string, number>();
  clock: () => number = () => Date.now();
  writes = 0;
  private expire(key: string) { const at = this.expiries.get(key); if (at !== undefined && this.clock() >= at) { this.data.delete(key); this.expiries.delete(key); } }
  async get(key: string) { this.expire(key); const text = this.data.get(key); return text === undefined ? null : JSON.parse(text); }
  /** Atomic in this single-threaded store: the check and the write happen in one synchronous step. */
  async create(key: string, value: string, ttlSeconds: number) {
    this.expire(key);
    const existing = this.data.get(key);
    if (existing !== undefined) return JSON.parse(existing) === value;
    this.data.set(key, storable(key, value)); this.expiries.set(key, this.clock() + ttlSeconds * 1000); this.writes += 1;
    return true;
  }
  async set(key: string, value: unknown) {
    this.data.set(key, storable(key, value)); this.writes += 1;
  }
  async delete(key: string) { this.data.delete(key); this.expiries.delete(key); }
  async transact(ops: StoreOp[]) {
    if (ops.length > 25 || new Set(ops.map((op) => ('set' in op ? op.set[0] : op.delete))).size !== ops.length) throw new JobError('STORE_TRANSACTION_INVALID', 'A transaction has at most 25 operations on distinct keys.');
    // Validate everything first, then apply: all or nothing, like Forge KVS transactions.
    const values = ops.map((op) => ('set' in op ? storable(op.set[0], op.set[1]) : null));
    ops.forEach((op, index) => { if ('set' in op) this.data.set(op.set[0], values[index]!); else { this.data.delete(op.delete); this.expiries.delete(op.delete); } });
    this.writes += 1;
  }
  async list(prefix: string, limit: number) { for (const key of [...this.data.keys()]) this.expire(key); return [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort().slice(0, limit); }
  /** Bytes held, to measure resource use and cleanup. */
  bytes() { let total = 0; for (const [key, value] of this.data) total += key.length + value.length; return total; }
}

/** Forge Key-Value storage limits: keys up to 500 characters, values up to 240 KiB. */
export const KVS_MAX_VALUE_BYTES = 240 * 1024;

/** Check a key and value against the Forge KVS limits and return the stored JSON. Refuses, never truncates. */
export function storable(key: string, value: unknown) {
  if (key.length > 500 || !STORE_KEY.test(key)) throw new JobError('STORE_KEY_INVALID', 'Storage key is invalid.');
  const text = JSON.stringify(value);
  if (utf8Bytes(text) > KVS_MAX_VALUE_BYTES) throw new JobError('STORE_VALUE_TOO_LARGE', 'A stored value would exceed the 240 KiB storage limit.');
  return text;
}

/**
 * Size in UTF-8 bytes, which is what storage limits count. Counted from the UTF-16 code units, without encoding
 * the text into a new byte buffer. It gives exactly what TextEncoder gives: a valid surrogate pair is 4 bytes, and a
 * lone surrogate is 3 (TextEncoder writes U+FFFD in its place). The storage tests compare both on adversarial text.
 */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xD800 && unit <= 0xDBFF && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) { bytes += 4; index += 1; } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * UTF-8 bytes one code point takes inside a JSON string, as JSON.stringify writes it: `"` and `\` become two
 * characters, the five short control escapes (\b \t \n \f \r) two, any other control character or lone surrogate
 * six (\u00XX, \uDXXX). Everything else is its plain UTF-8 width. Pure arithmetic: nothing is allocated.
 */
function jsonStringWidth(code: number): number {
  if (code === 0x22 || code === 0x5C) return 2;
  if (code < 0x20) return code === 0x08 || code === 0x09 || code === 0x0A || code === 0x0C || code === 0x0D ? 2 : 6;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code >= 0xD800 && code <= 0xDFFF) return 6;
  return code > 0xFFFF ? 4 : 3;
}

/**
 * Split text into parts that each take at most `maxBytes` UTF-8 bytes once written as a JSON string, which is how
 * they are stored. Quotes, backslashes and control characters grow when escaped, so they are counted escaped.
 * Parts are filled greedily and never split inside a character or an escape.
 */
export function splitUtf8(text: string, maxBytes: number): string[] {
  if (!Number.isInteger(maxBytes) || maxBytes < 6) throw new RangeError('maxBytes must be an integer of at least 6.');
  const parts: string[] = []; let start = 0; let bytes = 0; let index = 0;
  while (index < text.length) {
    const code = text.codePointAt(index)!;
    const units = code > 0xFFFF ? 2 : 1;
    // Was utf8Bytes(JSON.stringify(text.slice(...))) - 2: two strings and a byte buffer per character, which the
    // profile showed as 83% of a 1,000-issue worker step. Same width, computed (equivalence test in the storage tests).
    const width = jsonStringWidth(code);
    if (bytes + width > maxBytes) { parts.push(text.slice(start, index)); start = index; bytes = 0; }
    bytes += width; index += units;
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}

// ---------------------------------------------------------------------------------------------------------------------
// Keys. The site is hashed so a key never contains a raw site id.

const tag = async (value: string) => (await sha256(`king-scale-job-tenant:${value}`)).slice(0, 32);
const jobKey = (tenantTag: string, jobId: string) => `job:${tenantTag}:${jobId}`;
const chunkKey = (tenantTag: string, jobId: string, index: number) => `${jobKey(tenantTag, jobId)}:chunk:${index}`;
const resultKey = (tenantTag: string, jobId: string, index: number) => `${jobKey(tenantTag, jobId)}:result:${index}`;
const activeKey = async (tenantTag: string, requester: string) => `jobs-active:${tenantTag}:${(await sha256(`requester:${requester}`)).slice(0, 32)}`;
/** Site-wide capacity slot n of a site. A site with limit L uses slots 0..L-1 and nothing else. */
const siteKey = (tenantTag: string, slot: number) => `jobs-site:${tenantTag}:${slot}`;
/** Every key prefix a site's jobs can use. Used by cleanup and the storage report; nothing else is ever touched. */
export const jobKeyPrefixes = async (tenant: string) => { const tenantTag = await tag(tenant); return { records: `job:${tenantTag}:`, userSlots: `jobs-active:${tenantTag}:`, siteSlots: `jobs-site:${tenantTag}:` }; };

const NOT_FOUND = () => new JobError('JOB_NOT_FOUND', 'This analysis job does not exist or is not yours.');

function checkCaller(caller: JobCaller) {
  if (![caller?.tenant, caller?.requester].every((id) => typeof id === 'string' && id.trim().length > 0 && id.length <= 256)) {
    throw new JobError('CONTEXT_UNAVAILABLE', 'Open this page from your Jira site.');
  }
}

/** Ask the permission service. A failure of the service is a refusal: authorization fails closed. */
async function authorized(ports: JobPorts, caller: JobCaller, projectKeys: string[]): Promise<boolean> {
  try { return (await ports.authorize(caller, projectKeys)) === true; } catch { return false; }
}

/** Load a job for this caller. Another site's or user's job is reported exactly like a missing one. */
async function loadOwned(store: JobStore, caller: JobCaller, jobId: string): Promise<JobRecord> {
  checkCaller(caller);
  if (typeof jobId !== 'string' || !/^[0-9a-f]{64}$/.test(jobId)) throw NOT_FOUND();
  const tenantTag = await tag(caller.tenant);
  const record = await store.get(jobKey(tenantTag, jobId)) as JobRecord | null;
  if (!record || record.schema !== 'king-scale-job.1' || record.tenantTag !== tenantTag || record.requester !== caller.requester) throw NOT_FOUND();
  return record;
}

/** Delete a job's snapshot chunks and every result part, published or only announced. */
async function deleteData(store: JobStore, record: JobRecord) {
  for (let index = 0; index < record.chunkDigests.length; index += 1) await store.delete(chunkKey(record.tenantTag, record.jobId, index));
  const parts = Math.max(record.pendingResultChunks ?? 0, record.resultChunks?.length ?? 0);
  for (let index = 0; index < parts; index += 1) await store.delete(resultKey(record.tenantTag, record.jobId, index));
}

/**
 * Write the job record and free the user's active slot in one atomic step when the store supports transactions.
 * For a finished result this is the publication point: until this write succeeds, no reader can see the result.
 */
async function commit(store: JobStore, record: JobRecord) {
  const slot = await activeKey(record.tenantTag, record.requester);
  const freeSlot = TERMINAL.has(record.state) && (await store.get(slot)) === record.jobId;
  // The site-wide slot is released in the same atomic write, and only if this job still holds it.
  const site = record.siteSlot == null ? null : siteKey(record.tenantTag, record.siteSlot);
  const freeSite = !!site && TERMINAL.has(record.state) && (await store.get(site)) === record.jobId;
  const ops: StoreOp[] = [{ set: [jobKey(record.tenantTag, record.jobId), record] }, ...(freeSlot ? [{ delete: slot }] : []), ...(freeSite ? [{ delete: site! }] : [])];
  if (store.transact) await store.transact(ops);
  else { if (freeSlot) await store.delete(slot); if (freeSite) await store.delete(site!); await store.set(jobKey(record.tenantTag, record.jobId), record); }
}

async function finish(store: JobStore, record: JobRecord, state: JobState, failure: JobRecord['failure'] = null, keepData = false) {
  record.state = state; record.failure = failure;
  if (!keepData) await deleteData(store, record);
  await commit(store, record);
  return record;
}

/** A job past its deadline expires on the next operation that touches it. */
async function expireIfDue(store: JobStore, record: JobRecord, now: number) {
  if (!TERMINAL.has(record.state) && now >= record.deadlineAt) await finish(store, record, 'expired', { code: 'JOB_EXPIRED', message: 'The job ran past its deadline and was deleted.' });
  return record;
}

// ---------------------------------------------------------------------------------------------------------------------
// Start

/**
 * Start a job, or return the existing one for the same request.
 * The caller's access to every project is checked first; nothing is stored if it fails.
 */
/** Number part of an issue key, e.g. 1000 for ITS-1000. */
const keyNumber = (key: string) => Number(key.slice(key.lastIndexOf('-') + 1));

/**
 * Check an optional key range: both ends in the one selected project, from <= to, and no wider than the read limit.
 * Returns null for "no range". Anything malformed is refused, never widened or guessed.
 */
function checkKeyRange(value: unknown, projectKeys: string[]): JobKeyRange | null {
  if (value === undefined || value === null) return null;
  const range = value as Partial<JobKeyRange>;
  const from = typeof range?.from === 'string' ? ISSUE_KEY.exec(range.from) : null; const to = typeof range?.to === 'string' ? ISSUE_KEY.exec(range.to) : null;
  if (!from || !to || projectKeys.length !== 1 || from[1] !== projectKeys[0] || to[1] !== projectKeys[0]) throw new JobError('INVALID_RANGE', 'A key range needs two issue keys of the one selected project, such as ITS-1 to ITS-1000.');
  const span = keyNumber(range.to!) - keyNumber(range.from!) + 1;
  if (span < 1 || span > JOB_LIMITS.maxIssues) throw new JobError('INVALID_RANGE', `A key range must run upwards and cover at most ${JOB_LIMITS.maxIssues} keys.`);
  return { from: range.from!, to: range.to! };
}

/**
 * Jira treats `issuekey >= X` for a key X that does not exist as a selection of nothing: no error, no warning (seen on
 * the host: ITS-1..ITS-500 returned zero issues because ITS starts at ITS-13). So both ends of a range are opened as
 * the user first, and the job refuses a range it cannot establish instead of reporting it as empty. The project was
 * already authorized, so this never widens scope, and the message never says more than Jira told the user.
 */
async function checkRangeEndpoints(ports: JobPorts, caller: JobCaller, keyRange: JobKeyRange) {
  if (!ports.resolveIssueKey) return; // Without the check, the sealed snapshot still refuses a range with a missing end.
  for (const key of [keyRange.from, keyRange.to]) {
    let answer: unknown;
    try { answer = await ports.resolveIssueKey(caller, key); } catch { answer = null; }
    if (answer === 'found') continue;
    if (answer === 'not-found') throw new JobError('RANGE_ENDPOINT_NOT_FOUND', `${key} does not exist, or your Jira account cannot see it. Start and end the range on issues you can open. Nothing was read.`);
    if (answer === 'moved') throw new JobError('RANGE_ENDPOINT_MOVED', `${key} now opens under another key (it was moved, or its project key changed). Use the current keys. Nothing was read.`);
    throw new JobError('RANGE_UNVERIFIED', 'Jira could not confirm the first and last keys of the range. Nothing was read. Try again.');
  }
}

/** True when an issue key lies inside the range (inclusive). Without a range every key of the selection does. */
export const inKeyRange = (key: string, range: JobKeyRange | null) => !range || (keyNumber(key) >= keyNumber(range.from) && keyNumber(key) <= keyNumber(range.to));

/**
 * Take one site-wide capacity slot for this job, atomically. Each slot key is created only if absent, so two
 * starts racing for the last slot cannot both win. Returns the slot number, or throws SITE_CAPACITY_REACHED.
 * A store that cannot create atomically refuses: the limit is never enforced by a read-then-write guess.
 */
async function takeSiteSlot(store: JobStore, tenantTag: string, jobId: string, limit: number): Promise<number> {
  if (!Number.isInteger(limit) || limit < 1 || limit > JOB_LIMITS.maxSiteActiveJobs) throw new JobError('SITE_LIMIT_INVALID', 'The site-wide job limit is not configured correctly.');
  if (!store.create) throw new JobError('SITE_LIMIT_UNAVAILABLE', 'This storage cannot enforce the site-wide job limit, so no job is started.');
  for (let slot = 0; slot < limit; slot += 1) {
    if (await store.create(siteKey(tenantTag, slot), jobId, Math.ceil(JOB_LIMITS.siteSlotTtlMs / 1000))) return slot;
  }
  throw new JobError('SITE_CAPACITY_REACHED', `This site already runs ${limit === 1 ? 'a background analysis' : `${limit} background analyses`}. Try again when ${limit === 1 ? 'it finishes' : 'one finishes'} (at most ${Math.round(JOB_LIMITS.jobDeadlineMs / 60_000)} minutes).`);
}

export async function startJob(store: JobStore, ports: JobPorts, caller: JobCaller, request: { projectKeys: string[]; idempotencyKey: string; keyRange?: JobKeyRange | null }, now: number, options: { siteLimit?: number; issueLimit?: number } = {}): Promise<{ jobId: string; created: boolean; record: JobRecord }> {
  checkCaller(caller);
  const issueLimit = options.issueLimit ?? JOB_LIMITS.maxIssues;
  if (!Number.isSafeInteger(issueLimit) || issueLimit < 1 || issueLimit > JOB_LIMITS.maxIssues) throw new JobError('INVALID_JOB', `The issue limit must be between 1 and ${JOB_LIMITS.maxIssues}.`);
  const projectKeys = Array.isArray(request?.projectKeys) ? [...new Set(request.projectKeys)].sort() : [];
  if (!projectKeys.length || projectKeys.length > JOB_LIMITS.maxProjects || projectKeys.some((key) => typeof key !== 'string' || !PROJECT_KEY.test(key))) {
    throw new JobError('INVALID_JOB', `Select between 1 and ${JOB_LIMITS.maxProjects} valid projects.`);
  }
  const idempotencyKey = request?.idempotencyKey;
  if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9._-]{8,}$/.test(idempotencyKey) || idempotencyKey.length > JOB_LIMITS.maxIdempotencyKeyLength) {
    throw new JobError('INVALID_JOB', 'The request needs an idempotency key of 8 to 128 letters, digits, dots, dashes or underscores.');
  }
  const keyRange = checkKeyRange(request?.keyRange, projectKeys);
  if (!(await authorized(ports, caller, projectKeys))) throw new JobError('PROJECT_ACCESS_DENIED', 'A selected project is not available to your Jira account.');
  if (keyRange) await checkRangeEndpoints(ports, caller, keyRange);
  const tenantTag = await tag(caller.tenant);
  // The id depends on site, user and idempotency key only, so a repeated start finds the same job.
  const jobId = await sha256(canonicalJson({ tenantTag, requester: caller.requester, idempotencyKey }));
  // A range is part of the request: the same idempotency key with another range is a conflict, not a repeat.
  const requestDigest = await sha256(canonicalJson(keyRange ? { projectKeys, keyRange } : { projectKeys }));
  const existing = await store.get(jobKey(tenantTag, jobId)) as JobRecord | null;
  if (existing) {
    if (existing.requestDigest !== requestDigest) throw new JobError('IDEMPOTENCY_CONFLICT', 'This idempotency key was already used for a different selection.');
    return { jobId, created: false, record: await expireIfDue(store, existing, now) };
  }
  // Size the selection before anything is read or stored. Too large: refuse now, so no page beyond the limit is requested.
  let preCount: number | null = null;
  if (ports.count) {
    try { const value = await ports.count(caller, projectKeys, keyRange); preCount = Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null; } catch { preCount = null; }
    if (preCount !== null && preCount > issueLimit) throw new JobError('SELECTION_TOO_LARGE', `About ${preCount} issues match this selection; a job reads at most ${issueLimit}. Choose fewer projects or a key range. Nothing was read.`);
  }
  // One active job per user per site keeps the workload bounded.
  const slot = await activeKey(tenantTag, caller.requester);
  const active = await store.get(slot) as string | null;
  if (active) {
    const other = await store.get(jobKey(tenantTag, active)) as JobRecord | null;
    if (other && !TERMINAL.has((await expireIfDue(store, other, now)).state)) throw new JobError('ACTIVE_JOB_EXISTS', 'You already have an analysis job running. Cancel it or wait for it to finish.');
  }
  // The site-wide limit, when one is configured, is taken before anything else is stored.
  const siteSlot = options.siteLimit === undefined ? null : await takeSiteSlot(store, tenantTag, jobId, options.siteLimit);
  const record: JobRecord = {
    schema: 'king-scale-job.1', jobId, tenantTag, requester: caller.requester, projectKeys, keyRange, idempotencyKey, requestDigest,
    createdAt: now, deadlineAt: now + JOB_LIMITS.jobDeadlineMs, state: 'acquiring', pagesDone: 0, issueCount: 0, linkCount: 0,
    chunkDigests: [], chainDigest: await sha256(`king-scale-job-chain:${jobId}`), pendingResultChunks: 0, resultChunks: [], resultBytes: 0, seenTokens: [], retrievalGap: null, cancelRequested: false,
    recoveries: 0, failure: null, snapshotDigest: null, gaps: null, resultDigest: null, completedAt: null, sealedAt: null, siteSlot, issueLimit, preCount,
  };
  // The record is written before the user slot. A crash between the two leaves a job without a slot, which is harmless.
  // If the record cannot be written, the site slot taken above is given back at once (its time-to-live is the backstop).
  try { await store.set(jobKey(tenantTag, jobId), record); } catch (error) { if (siteSlot !== null) await store.delete(siteKey(tenantTag, siteSlot)).catch(() => undefined); throw error; }
  await store.set(slot, jobId);
  return { jobId, created: true, record };
}

// ---------------------------------------------------------------------------------------------------------------------
// Acquisition

function validIssue(issue: JobIssue, projectKeys: Set<string>, keyRange: JobKeyRange | null = null) {
  const match = typeof issue?.key === 'string' ? ISSUE_KEY.exec(issue.key) : null;
  const duration = issue?.durationDays;
  const durationOk = duration === null || (duration && [duration.optimisticDays, duration.mostLikelyDays, duration.pessimisticDays].every((value) => Number.isFinite(value) && value >= 0 && value <= 3650)
    && duration.optimisticDays <= duration.mostLikelyDays && duration.mostLikelyDays <= duration.pessimisticDays);
  const keyList = (value: unknown) => Array.isArray(value) && value.length <= 500 && value.every((key) => typeof key === 'string' && ISSUE_KEY.test(key) && key !== issue.key);
  return !!match && issue.projectKey === match[1] && projectKeys.has(match[1]) && inKeyRange(issue.key, keyRange) && durationOk
    && keyList(issue.blocks) && (issue.blockedBy === undefined || keyList(issue.blockedBy));
}

export type PageOutcome = 'accepted' | 'duplicate' | 'sealed' | 'boundary-check';

/**
 * Accept one page read as the signed-in user. The caller must be the job's owner, and is authorized again first.
 * Returns 'duplicate' for a page already accepted (safe to deliver twice), 'sealed' when the snapshot is complete.
 *
 * P08-B (duplicate KVS GET): the second `loadOwned` read here is INTENTIONALLY RETAINED. Plain Forge KVS keys
 * lack conditional CAS, so skipping this read would widen the cancellation, expiry, and concurrent-advance
 * TOCTOU window from <1 ms across the entire ~226 ms Jira page fetch.
 */
export async function acceptPage(store: JobStore, ports: JobPorts, caller: JobCaller, jobId: string, page: JobPage, now: number, metrics?: { serializeHashMs?: number; acceptReadMs?: number; acceptWriteMs?: number }): Promise<{ outcome: PageOutcome; record: JobRecord }> {
  const readStart = performance.now();
  const record = await expireIfDue(store, await loadOwned(store, caller, jobId), now);
  if (metrics) metrics.acceptReadMs = Number((performance.now() - readStart).toFixed(2));
  if (record.cancelRequested || record.state === 'cancelled') throw new JobError('JOB_CANCELLED', 'This job was cancelled.');
  if (record.state === 'expired') throw new JobError('JOB_EXPIRED', 'This job ran past its deadline and was deleted.');
  if (record.state === 'failed') throw new JobError('JOB_FAILED', 'This job failed and its data was deleted.');
  if (!Number.isSafeInteger(page?.index) || page.index < 0 || !Array.isArray(page.issues) || page.issues.length > JOB_LIMITS.maxPageSize || typeof page.isLast !== 'boolean') {
    throw new JobError('INVALID_PAGE', 'The page is malformed.');
  }
  const serStart = performance.now();
  const chunk = { index: page.index, issues: page.issues, nextToken: page.nextToken ?? null, isLast: page.isLast };
  const text = canonicalJson(chunk);
  if (utf8Bytes(text) > JOB_LIMITS.maxChunkBytes) throw new JobError('CHUNK_TOO_LARGE', 'The page is too large to store. Read smaller pages.');
  const digest = await sha256(text);
  if (metrics) metrics.serializeHashMs = Number((performance.now() - serStart).toFixed(2));
  // A page that was already accepted: the same content is a harmless repeat; different content is refused.
  if (page.index < record.chunkDigests.length) {
    if (record.chunkDigests[page.index] === digest) return { outcome: 'duplicate', record };
    throw new JobError('REPLAY_CONFLICT', 'A different page was already accepted at this position. The snapshot cannot change.');
  }
  if (record.state !== 'acquiring') throw new JobError('SNAPSHOT_SEALED', 'The snapshot is sealed and cannot change.');
  if (record.boundaryCheck === 'pending') throw new JobError('BOUNDARY_CHECK_PENDING', 'The job holds its full issue limit. Jira must first confirm that nothing follows; no further page is accepted.');
  if (page.index > record.chunkDigests.length) throw new JobError('OUT_OF_ORDER', `Page ${record.chunkDigests.length} must be sent first.`);
  // The reader asks for at most the remaining budget; a page holding more is refused, never stored or cut short.
  const limit = record.issueLimit ?? JOB_LIMITS.maxIssues;
  if (page.issues.length > limit - record.issueCount) throw new JobError('INVALID_PAGE', `This page holds more issues than the ${limit - record.issueCount} still allowed for this job.`);
  // Access may have been removed since the last page. Check again before anything is stored.
  if (!(await authorized(ports, caller, record.projectKeys))) {
    await finish(store, record, 'failed', { code: 'AUTHORIZATION_REVOKED', message: 'Access to a selected project was removed while the job ran. Its data was deleted.' });
    throw new JobError('AUTHORIZATION_REVOKED', 'Access to a selected project was removed while the job ran. Its data was deleted.');
  }
  const scope = new Set(record.projectKeys);
  if (!page.issues.every((issue) => validIssue(issue, scope, record.keyRange ?? null))) {
    await finish(store, record, 'failed', { code: 'INVALID_EVIDENCE', message: 'Jira evidence was malformed or outside the selected projects.' });
    throw new JobError('INVALID_EVIDENCE', 'Jira evidence was malformed or outside the selected projects.');
  }
  const chainStart = performance.now();
  record.chunkDigests.push(digest);
  record.chainDigest = await sha256(`${record.chainDigest}:${digest}`);
  if (metrics) metrics.serializeHashMs = Number(((metrics.serializeHashMs ?? 0) + (performance.now() - chainStart)).toFixed(2));
  record.pagesDone += 1;
  record.issueCount += page.issues.length;
  record.linkCount += page.issues.reduce((sum, issue) => sum + issue.blocks.length, 0);
  // Budgets and pagination problems end reading with an explicit reason. The job is then sealed as incomplete.
  let gap: JobGaps['retrieval'] = null;
  const atLimit = record.issueCount >= limit;
  if (record.linkCount > JOB_LIMITS.maxLinks) gap = 'LINK_LIMIT_REACHED';
  else if (!page.isLast) {
    if (typeof page.nextToken !== 'string' || !page.nextToken) gap = 'MISSING_NEXT_PAGE_TOKEN';
    else if (record.seenTokens.includes(page.nextToken)) gap = 'REPEATED_TOKEN';
    // Exactly at the limit and Jira has not said this was the last page. Reaching the limit proves nothing either way,
    // so no further page is requested: one end-of-selection check is (acceptBoundaryCheck). It asks for at most one
    // issue with no fields, and keeps only whether one exists. Before this check, such a job ended 'partial' (L1).
    else if (atLimit) { record.seenTokens.push(page.nextToken); record.boundaryCheck = 'pending'; }
    else if (record.pagesDone >= JOB_LIMITS.maxPages) gap = 'PAGE_LIMIT_REACHED';
    else record.seenTokens.push(page.nextToken);
  }
  if (page.isLast || gap) { record.state = 'sealed'; record.retrievalGap = gap; record.sealedAt = now; }
  // P08-C: Commit chunk and job record atomically when the store supports transactions (2 ops, limit 25).
  // Eliminates 1 sequential KVS write round-trip and prevents orphan chunks on crash between writes.
  // Non-transactional stores retain the existing chunk-first sequential crash-recovery contract.
  const writeStart = performance.now();
  const cKey = chunkKey(record.tenantTag, record.jobId, page.index);
  const jKey = jobKey(record.tenantTag, record.jobId);
  if (store.transact) {
    await store.transact([{ set: [cKey, { digest, chunk }] }, { set: [jKey, record] }]);
  } else {
    await store.set(cKey, { digest, chunk });
    await store.set(jKey, record);
  }
  if (metrics) metrics.acceptWriteMs = Number((performance.now() - writeStart).toFixed(2));
  return { outcome: record.state === 'sealed' ? 'sealed' : record.boundaryCheck === 'pending' ? 'boundary-check' : 'accepted', record };
}

/**
 * Settle the end-of-selection check of a job that holds exactly its issue limit, and seal the snapshot:
 *   - no issue and Jira says isLast: the selection is exactly the limit, and complete;
 *   - one issue: the selection is larger than the limit. It was not read, and the job says so (no forecast);
 *   - no issue but not isLast, or no answer at all (`check` null): completeness cannot be established, so no forecast.
 * Completeness is never assumed because the limit was reached. The caller must own the job and is authorized again.
 * Sending the check twice is harmless: a job that is no longer waiting for it is returned unchanged ('duplicate').
 */
export async function acceptBoundaryCheck(store: JobStore, ports: JobPorts, caller: JobCaller, jobId: string, check: BoundaryCheck | null, now: number): Promise<{ outcome: 'sealed' | 'duplicate'; record: JobRecord }> {
  const record = await expireIfDue(store, await loadOwned(store, caller, jobId), now);
  if (record.cancelRequested || record.state === 'cancelled') throw new JobError('JOB_CANCELLED', 'This job was cancelled.');
  if (record.state === 'expired') throw new JobError('JOB_EXPIRED', 'This job ran past its deadline and was deleted.');
  if (record.state === 'failed') throw new JobError('JOB_FAILED', 'This job failed and its data was deleted.');
  if (record.state !== 'acquiring' || record.boundaryCheck !== 'pending') return { outcome: 'duplicate', record };
  if (check !== null && (typeof check?.more !== 'boolean' || typeof check?.isLast !== 'boolean')) throw new JobError('INVALID_PAGE', 'The end-of-selection check is malformed.');
  if (!(await authorized(ports, caller, record.projectKeys))) {
    await finish(store, record, 'failed', { code: 'AUTHORIZATION_REVOKED', message: 'Access to a selected project was removed while the job ran. Its data was deleted.' });
    throw new JobError('AUTHORIZATION_REVOKED', 'Access to a selected project was removed while the job ran. Its data was deleted.');
  }
  if (check?.more) { record.boundaryCheck = 'exceeds'; record.retrievalGap = 'SELECTION_EXCEEDS_LIMIT'; }
  else if (check?.isLast) { record.boundaryCheck = 'complete'; record.retrievalGap = null; }
  else { record.boundaryCheck = 'unconfirmed'; record.retrievalGap = 'COMPLETENESS_UNCONFIRMED'; }
  record.state = 'sealed'; record.sealedAt = now;
  await store.set(jobKey(record.tenantTag, record.jobId), record);
  return { outcome: 'sealed', record };
}

// ---------------------------------------------------------------------------------------------------------------------
// Snapshot and analysis

/** Read every chunk and check it against the record. Any mismatch is corruption, and nothing is computed. */
async function loadSnapshot(store: JobStore, record: JobRecord): Promise<{ snapshot: SealedSnapshot; gaps: JobGaps } | null> {
  let chain = await sha256(`king-scale-job-chain:${record.jobId}`);
  const issues = new Map<string, JobIssue>(); let duplicateIssues = 0;
  for (let index = 0; index < record.chunkDigests.length; index += 1) {
    const stored = await store.get(chunkKey(record.tenantTag, record.jobId, index)) as { digest: string; chunk: { index: number; issues: JobIssue[] } } | null;
    if (!stored || stored.digest !== record.chunkDigests[index] || stored.chunk?.index !== index) return null;
    if (await sha256(canonicalJson(stored.chunk)) !== stored.digest) return null;
    chain = await sha256(`${chain}:${stored.digest}`);
    for (const issue of stored.chunk.issues) { if (issues.has(issue.key)) duplicateIssues += 1; else issues.set(issue.key, issue); }
  }
  if (chain !== record.chainDigest) return null;
  const sorted = [...issues.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const scope = new Set(record.projectKeys);
  const dependencies: SealedSnapshot['dependencies'] = []; const boundaryEdges: SealedSnapshot['boundaryEdges'] = []; const unresolved = new Set<string>(); const external = new Set<string>();
  for (const issue of sorted) for (const target of [...new Set(issue.blocks)].sort()) {
    const project = ISSUE_KEY.exec(target)?.[1] ?? '';
    if (!scope.has(project)) boundaryEdges.push({ predecessor: issue.key, successor: target });
    else if (issues.has(target)) dependencies.push({ predecessor: issue.key, successor: target });
    // A selected issue blocks one that was not read. Inside a key range, a target outside it is just as missing.
    else unresolved.add(target);
  }
  // Blockers in projects that were not selected. A blocker inside the selection appears through its own `blocks`.
  for (const issue of sorted) for (const source of [...new Set(issue.blockedBy ?? [])].sort()) {
    const project = ISSUE_KEY.exec(source)?.[1] ?? '';
    // A blocker in another project: recorded as a boundary edge and, because it delays a selected issue, as a gap.
    if (!scope.has(project)) { boundaryEdges.push({ predecessor: source, successor: issue.key }); external.add(source); }
    else if (!issues.has(source)) unresolved.add(source);
  }
  boundaryEdges.sort((a, b) => (a.predecessor + a.successor < b.predecessor + b.successor ? -1 : 1));
  // A range is established only if Jira returned both of its ends. Otherwise the selection is not what was asked for
  // (an end was deleted, moved or hidden after the job started), and the evidence is incomplete, never "empty".
  const range = record.keyRange ?? null;
  const rangeEndpointsMissing = range ? [...new Set([range.from, range.to])].filter((key) => !issues.has(key)) : [];
  const retrieval = record.retrievalGap ?? (rangeEndpointsMissing.length ? 'RANGE_ENDPOINT_MISSING' : null);
  // The digest covers content only, so the same issues give the same digest however they were paged.
  const snapshotDigest = await sha256(canonicalJson({ projectKeys: record.projectKeys, issues: sorted }));
  return {
    snapshot: { projectKeys: record.projectKeys, issues: sorted, dependencies, boundaryEdges, snapshotDigest },
    gaps: { retrieval, unresolvedEndpoints: [...unresolved].sort(), duplicateIssues, externalBlockers: [...external].sort(), ...(rangeEndpointsMissing.length ? { rangeEndpointsMissing } : {}) },
  };
}

/** True when nothing is missing. Duplicates are harmless (first copy kept) and do not make evidence incomplete. */
export const evidenceComplete = (gaps: JobGaps) => gaps.retrieval === null && gaps.unresolvedEndpoints.length === 0 && (gaps.externalBlockers ?? []).length === 0;

/**
 * One worker step: analyse a sealed snapshot. Safe to run twice; a finished job is left as it is.
 * This step uses no user identity and calls no Jira API. It only reads the sealed snapshot.
 */
export async function runAnalysisStep(store: JobStore, ports: JobPorts, tenant: string, jobId: string, now: number): Promise<JobRecord> {
  const tenantTag = await tag(tenant);
  const record = await store.get(jobKey(tenantTag, jobId)) as JobRecord | null;
  if (!record || record.tenantTag !== tenantTag) throw NOT_FOUND();
  await expireIfDue(store, record, now);
  if (TERMINAL.has(record.state) || record.state !== 'sealed') return record;
  if (record.cancelRequested) return finish(store, record, 'cancelled');
  const loaded = await loadSnapshot(store, record);
  if (!loaded) return finish(store, record, 'failed', { code: 'CHECKPOINT_CORRUPT', message: 'A stored part of the snapshot does not match its hash. Nothing was computed, and the job data was deleted.' });
  record.snapshotDigest = loaded.snapshot.snapshotDigest; record.gaps = loaded.gaps;
  // Incomplete outcomes are results too: they list issue keys, so they get the same time-to-live and access checks.
  record.completedAt = now;
  // Incomplete evidence gets no figures: the retrieval summary and the list of gaps only.
  if (!evidenceComplete(loaded.gaps)) return finish(store, record, 'partial', null, true);
  if (loaded.snapshot.issues.length > JOB_LIMITS.engineNodeLimit) return finish(store, record, 'exceeds-supported-limit', null, true);
  let result: unknown;
  try {
    result = await ports.analyze(loaded.snapshot);
  } catch {
    // The step is interrupted. The snapshot stays sealed, so the next delivery of this step resumes from it.
    record.recoveries += 1;
    if (record.recoveries > JOB_LIMITS.maxRecoveries) return finish(store, record, 'failed', { code: 'ANALYSIS_FAILED', message: 'The analysis failed repeatedly. The job data was deleted.' });
    await store.set(jobKey(tenantTag, jobId), record);
    throw new JobError('ANALYSIS_INTERRUPTED', 'The analysis step was interrupted and can be run again.');
  }
  const resultText = canonicalJson(result);
  const parts = splitUtf8(resultText, JOB_LIMITS.maxResultChunkBytes);
  if (parts.length > JOB_LIMITS.maxResultChunks) return finish(store, record, 'failed', { code: 'RESULT_TOO_LARGE', message: 'The result is larger than the job may store. Nothing was published, and the job data was deleted.' });
  // 1. Intent: announce how many parts will be written, so a crash after this point can always be cleaned up.
  record.pendingResultChunks = Math.max(record.pendingResultChunks, parts.length);
  await store.set(jobKey(tenantTag, jobId), record);
  // 2. Parts. Each carries its own hash and the snapshot it belongs to. Rewriting them after a crash gives the same values.
  const digests: string[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const digest = await sha256(parts[index]); digests.push(digest);
    await store.set(resultKey(tenantTag, jobId, index), { index, digest, snapshotDigest: record.snapshotDigest, part: parts[index] });
  }
  // 3. Publish: one atomic write of the record. Before it, readers see no result; after it, every part is in place.
  record.resultDigest = await sha256(resultText); record.resultChunks = digests; record.resultBytes = utf8Bytes(resultText);
  return finish(store, record, 'complete', null, true);
}

// ---------------------------------------------------------------------------------------------------------------------
// Cancellation and result access

/** Cancel a job. Its chunks and result are deleted at once. Cancelling twice is harmless. */
export async function cancelJob(store: JobStore, caller: JobCaller, jobId: string): Promise<JobRecord> {
  const record = await loadOwned(store, caller, jobId);
  if (record.state === 'cancelled') return record;
  record.cancelRequested = true;
  return finish(store, record, 'cancelled');
}

/** The state of a job, for its owner only. */
/**
 * What the owner should read next: the page position and Jira's token for it (null for the first page).
 * Null when the job is no longer reading. The token never leaves the server.
 */
export async function nextPageRequest(store: JobStore, caller: JobCaller, jobId: string, now: number): Promise<{ index: number; nextToken: string | null; projectKeys: string[]; keyRange: JobKeyRange | null; maxResults: number; boundaryCheck?: true } | null> {
  const record = await expireIfDue(store, await loadOwned(store, caller, jobId), now);
  if (record.state !== 'acquiring' || record.cancelRequested) return null;
  // At exactly the limit: not a page but the end-of-selection check, with Jira's token. maxResults 0: no page may be read.
  if (record.boundaryCheck === 'pending') return { index: record.chunkDigests.length, nextToken: record.seenTokens[record.seenTokens.length - 1] ?? null, projectKeys: [...record.projectKeys], keyRange: record.keyRange ?? null, maxResults: 0, boundaryCheck: true };
  // Never ask Jira for more issues than the job may still read.
  const maxResults = Math.min(JOB_LIMITS.maxPageSize, (record.issueLimit ?? JOB_LIMITS.maxIssues) - record.issueCount);
  return { index: record.chunkDigests.length, nextToken: record.chunkDigests.length === 0 ? null : record.seenTokens[record.seenTokens.length - 1] ?? null, projectKeys: [...record.projectKeys], keyRange: record.keyRange ?? null, maxResults };
}

/** The state of a job, for its owner only, with what a progress view needs. Never includes issue content or tokens. */
export async function jobStatus(store: JobStore, caller: JobCaller, jobId: string, now: number) {
  const record = await expireIfDue(store, await loadOwned(store, caller, jobId), now);
  const { state, pagesDone, issueCount, gaps, failure, snapshotDigest, recoveries, projectKeys, createdAt, deadlineAt, resultBytes, completedAt } = record;
  return { state, pagesDone, issueCount, gaps, failure, snapshotDigest, recoveries, projectKeys, keyRange: record.keyRange ?? null, createdAt, deadlineAt, resultBytes, completedAt, sealedAt: record.sealedAt ?? null, issueLimit: record.issueLimit ?? JOB_LIMITS.maxIssues, preCount: record.preCount ?? null, boundaryCheck: record.boundaryCheck ?? null };
}

/**
 * The caller's job that is still running, if any, so a page that was reloaded can resume it. Only the user's own slot
 * is read; a slot that points to a finished, missing or foreign job gives null.
 */
export async function findActiveJob(store: JobStore, caller: JobCaller, now: number): Promise<string | null> {
  checkCaller(caller);
  const jobId = await store.get(await activeKey(await tag(caller.tenant), caller.requester));
  if (typeof jobId !== 'string' || !/^[0-9a-f]{64}$/.test(jobId)) return null;
  try { const record = await expireIfDue(store, await loadOwned(store, caller, jobId), now); return TERMINAL.has(record.state) ? null : jobId; } catch { return null; }
}

/**
 * Delete a job completely: its data, its record and any slot it still holds. A running job is cancelled first.
 * Only the owner can do this. Deleting twice answers JOB_NOT_FOUND the second time, like any missing job.
 */
export async function deleteJob(store: JobStore, caller: JobCaller, jobId: string): Promise<{ jobId: string; deleted: true }> {
  let record = await loadOwned(store, caller, jobId);
  if (!TERMINAL.has(record.state)) { record.cancelRequested = true; record = await finish(store, record, 'cancelled'); }
  await deleteData(store, record);
  const ownSlot = await activeKey(record.tenantTag, record.requester);
  if ((await store.get(ownSlot)) === jobId) await store.delete(ownSlot);
  if (record.siteSlot != null && (await store.get(siteKey(record.tenantTag, record.siteSlot))) === jobId) await store.delete(siteKey(record.tenantTag, record.siteSlot));
  await store.delete(jobKey(record.tenantTag, jobId));
  return { jobId, deleted: true };
}

/**
 * How many job keys this site holds, by kind. Read-only, and limited to this site's prefixes, so it can show that
 * cleanup left nothing behind. Listing is eventually consistent: a just-deleted key may still be counted briefly.
 */
export async function jobStorageReport(store: JobStore, tenant: string) {
  if (!store.list) throw new JobError('STORE_LIST_UNAVAILABLE', 'This store cannot list keys.');
  if (typeof tenant !== 'string' || !tenant.trim() || tenant.length > 256) throw new JobError('CONTEXT_UNAVAILABLE', 'Open this page from your Jira site.');
  const prefixes = await jobKeyPrefixes(tenant);
  const jobKeys = await store.list(prefixes.records, JOB_LIMITS.maxSweepKeys);
  const kind = (key: string) => key.split(':')[3];
  return {
    records: jobKeys.filter((key) => kind(key) === undefined).length,
    snapshotChunks: jobKeys.filter((key) => kind(key) === 'chunk').length,
    resultParts: jobKeys.filter((key) => kind(key) === 'result').length,
    userSlots: (await store.list(prefixes.userSlots, JOB_LIMITS.maxSweepKeys)).length,
    siteSlots: (await store.list(prefixes.siteSlots, JOB_LIMITS.maxSweepKeys)).length,
    capped: jobKeys.length >= JOB_LIMITS.maxSweepKeys,
  };
}

/**
 * Return a finished result to its owner. Every check below must pass, or nothing is returned:
 *   - same site and same user as the job;
 *   - the user can still browse every project (checked now, not when the job started);
 *   - the result is within its time-to-live;
 *   - the stored result still matches its hash and is bound to the sealed snapshot;
 *   - after a crash, or when `revalidate` is set, the result is recomputed and must match exactly.
 */
export async function readResult(store: JobStore, ports: JobPorts, caller: JobCaller, jobId: string, now: number, options: { revalidate?: boolean } = {}) {
  const record = await expireIfDue(store, await loadOwned(store, caller, jobId), now);
  if (!['complete', 'partial', 'exceeds-supported-limit'].includes(record.state)) throw new JobError('RESULT_UNAVAILABLE', `This job has no result (${record.state}).`);
  if (!(await authorized(ports, caller, record.projectKeys))) throw new JobError('RESULT_ACCESS_DENIED', 'You can no longer browse every project in this result, so it is not shown.');
  if (record.completedAt == null || now - record.completedAt > JOB_LIMITS.resultTtlMs) {
    await finish(store, record, 'expired', { code: 'RESULT_STALE', message: 'The result was older than its time-to-live and was deleted.' });
    throw new JobError('RESULT_STALE', 'The result was older than its time-to-live and was deleted. Run the analysis again.');
  }
  // Incomplete evidence: the reason and the gaps, never figures.
  if (record.state !== 'complete') {
    return { state: record.state, result: null, gaps: record.gaps, issueCount: record.issueCount, snapshotDigest: record.snapshotDigest, revalidated: false };
  }
  // Rebuild the result from its parts. Every part, and the whole, must match the hashes published in the record.
  const texts: string[] = []; let intact = record.resultChunks.length > 0;
  for (let index = 0; intact && index < record.resultChunks.length; index += 1) {
    const part = await store.get(resultKey(record.tenantTag, record.jobId, index)) as { index: number; digest: string; snapshotDigest: string; part: string } | null;
    intact = !!part && typeof part.part === 'string' && part.index === index && part.digest === record.resultChunks[index] && part.snapshotDigest === record.snapshotDigest
      && await sha256(part.part) === part.digest;
    if (intact) texts.push(part!.part);
  }
  const text = texts.join('');
  if (!intact || await sha256(text) !== record.resultDigest) {
    await finish(store, record, 'failed', { code: 'RESULT_CORRUPT', message: 'The stored result does not match its hash and was deleted.' });
    throw new JobError('RESULT_CORRUPT', 'The stored result does not match its hash and was deleted.');
  }
  const stored = { result: JSON.parse(text) as unknown };
  const revalidate = options.revalidate === true || record.recoveries > 0;
  if (revalidate) {
    const loaded = await loadSnapshot(store, record);
    const again = loaded && loaded.snapshot.snapshotDigest === record.snapshotDigest ? await sha256(canonicalJson(await ports.analyze(loaded.snapshot))) : null;
    if (again !== record.resultDigest) {
      await finish(store, record, 'failed', { code: 'REVALIDATION_FAILED', message: 'Recomputing the result did not give the same answer. It was deleted.' });
      throw new JobError('REVALIDATION_FAILED', 'Recomputing the result did not give the same answer. It was deleted.');
    }
  }
  return { state: record.state, result: stored.result, gaps: record.gaps, issueCount: record.issueCount, snapshotDigest: record.snapshotDigest, resultDigest: record.resultDigest, revalidated: revalidate };
}

// ---------------------------------------------------------------------------------------------------------------------
// Orphan cleanup

/**
 * Delete data that no live job needs: parts of jobs whose record is missing, data of failed, cancelled or expired
 * jobs, results past their time-to-live, and active-job slots that point to finished jobs. Bounded by
 * JOB_LIMITS.maxSweepKeys keys per call. Never touches keys outside this site's `job:` and `jobs-active:` prefixes.
 */
export async function sweepOrphans(store: JobStore, tenant: string, now: number): Promise<{ scanned: number; deleted: number; expired: number }> {
  if (!store.list) throw new JobError('STORE_LIST_UNAVAILABLE', 'This store cannot list keys.');
  if (typeof tenant !== 'string' || !tenant.trim() || tenant.length > 256) throw new JobError('CONTEXT_UNAVAILABLE', 'Open this page from your Jira site.');
  const tenantTag = await tag(tenant);
  const keys = await store.list(`job:${tenantTag}:`, JOB_LIMITS.maxSweepKeys);
  let deleted = 0; let expired = 0; const records = new Map<string, JobRecord | null>();
  const recordOf = async (jobId: string) => {
    if (!records.has(jobId)) records.set(jobId, await store.get(jobKey(tenantTag, jobId)) as JobRecord | null);
    return records.get(jobId) ?? null;
  };
  for (const key of keys) {
    const [, , jobId, kind, index] = key.split(':');
    if (!/^[0-9a-f]{64}$/.test(jobId ?? '')) continue;
    const record = await recordOf(jobId);
    if (!kind) {
      // A record: expire it if due, and drop the data of a result past its time-to-live.
      if (record && !TERMINAL.has(record.state) && now >= record.deadlineAt) { await finish(store, record, 'expired', { code: 'JOB_EXPIRED', message: 'The job ran past its deadline and was deleted.' }); expired += 1; }
      else if (record && ['complete', 'partial', 'exceeds-supported-limit'].includes(record.state) && record.completedAt != null && now - record.completedAt > JOB_LIMITS.resultTtlMs) {
        await finish(store, record, 'expired', { code: 'RESULT_STALE', message: 'The result was older than its time-to-live and was deleted.' }); expired += 1;
      }
      continue;
    }
    const position = Number(index);
    const needed = !!record && !['failed', 'cancelled', 'expired'].includes(record.state)
      && (kind === 'chunk' ? position < record.chunkDigests.length : kind === 'result' && position < Math.max(record.pendingResultChunks, record.resultChunks.length));
    if (!needed) { await store.delete(key); deleted += 1; }
  }
  for (const slot of await store.list(`jobs-active:${tenantTag}:`, JOB_LIMITS.maxSweepKeys)) {
    const jobId = await store.get(slot) as string | null;
    const record = typeof jobId === 'string' && /^[0-9a-f]{64}$/.test(jobId) ? await recordOf(jobId) : null;
    if (!record || TERMINAL.has(record.state)) { await store.delete(slot); deleted += 1; }
  }
  return { scanned: keys.length, deleted, expired };
}
