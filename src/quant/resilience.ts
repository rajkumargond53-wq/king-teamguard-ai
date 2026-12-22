/**
 * Resilience for reads from Jira: bounded retries and a circuit breaker.
 *
 * Why this file exists
 * --------------------
 * Jira Cloud answers HTTP 429 when an app uses too much of its rate-limit quota, and it can answer
 * HTTP 503 during short outages. Before this file, TeamGuard stopped at the first such answer. That is
 * safe but brittle: one brief rate-limit spike ended an analysis that would have finished a second later.
 *
 * The retry rules follow Atlassian's published guidance for Jira Cloud rate limiting
 * (https://developer.atlassian.com/cloud/jira/platform/rate-limiting/, read 19 December 2026):
 *   - treat the Retry-After header as the minimum wait;
 *   - otherwise start at about 2 seconds and double the wait after each retry;
 *   - multiply each wait by a random factor between 0.7 and 1.3 (jitter), so many clients do not retry together;
 *   - stop after at most 4 retries.
 *
 * Safety rules this file adds on top of that guidance
 * ---------------------------------------------------
 *   - Only reads are retried. The caller decides what is retryable, and must only pass idempotent requests.
 *   - Every retry must fit inside the caller's deadline. If the wait would overrun it, the original error
 *     is thrown at once. TeamGuard never sleeps past the time Forge allows, and never hides a failure.
 *   - Nothing here changes a request, a response or a computed value. A retry repeats the same read.
 *   - Clock, sleep and randomness are passed in, so tests run in simulated time and are deterministic.
 *
 * Nothing in this file reads or writes Jira, Confluence or storage by itself.
 */

/** Atlassian's recommended retry values for Jira Cloud. */
export const RETRY_POLICY = Object.freeze({
  /** First wait when Jira gives no Retry-After header. */
  initialDelayMs: 2_000,
  /** Each later wait is this many times the one before. */
  multiplier: 2,
  /** No single computed wait is longer than this. A larger Retry-After from Jira is still respected (or refused, see below). */
  maxDelayMs: 30_000,
  /** Jitter range: each wait is multiplied by a factor between these two values. */
  jitterLow: 0.7,
  jitterHigh: 1.3,
  /** Retries after the first attempt. Five attempts in total at most. */
  maxRetries: 4,
});

/** HTTP statuses that are worth retrying for a read: rate limited, or a transient outage. */
export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 503]);

/** The pieces of the outside world that retry logic needs. Tests pass simulated versions. */
export interface RetryEnvironment {
  /** Current time in milliseconds. */
  now: () => number;
  /** Wait for the given number of milliseconds. */
  sleep: (ms: number) => Promise<void>;
  /** A number in [0, 1). Used only for jitter. */
  random: () => number;
}

/** What happened during one call to `withRetry`. Logged by callers; never part of an analysis result. */
export interface RetryReport {
  attempts: number;
  /** Total time spent waiting between attempts, in milliseconds. */
  waitedMs: number;
  /** Status of every failed attempt, in order. */
  statuses: number[];
  /** Why retrying stopped, if the final attempt failed. */
  stoppedBecause: 'succeeded' | 'not-retryable' | 'retries-exhausted' | 'deadline' | 'circuit-open';
}

/**
 * Read the Retry-After header. Jira sends a number of seconds; HTTP also allows a date.
 * Returns milliseconds, or null when the header is missing or unreadable.
 */
export function retryAfterMs(value: string | null | undefined, nowMs: number): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  // Only the HTTP date format (IMF-fixdate, e.g. "Sun, 06 Nov 1994 08:49:37 GMT"). JavaScript's Date.parse
  // accepts much more, for example "-1" becomes a date in 2001, which would turn garbage into a long wait.
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)) return null;
  const date = Date.parse(text);
  return Number.isFinite(date) ? Math.max(0, date - nowMs) : null;
}

/**
 * The wait before retry number `retry` (1 for the first retry), with jitter.
 * A Retry-After value from Jira is the minimum: the wait is never shorter than what Jira asked for.
 */
export function backoffDelayMs(retry: number, random: () => number, retryAfter: number | null = null): number {
  const base = Math.min(RETRY_POLICY.maxDelayMs, RETRY_POLICY.initialDelayMs * RETRY_POLICY.multiplier ** (retry - 1));
  const factor = RETRY_POLICY.jitterLow + (RETRY_POLICY.jitterHigh - RETRY_POLICY.jitterLow) * random();
  const jittered = Math.round(base * factor);
  return retryAfter == null ? jittered : Math.max(retryAfter, jittered);
}

/** One failed attempt, as the caller describes it to `withRetry`. */
export interface AttemptFailure {
  /** HTTP status, or 0 for a network failure. */
  status: number;
  /** The Retry-After header value, if Jira sent one. */
  retryAfter?: string | null;
}

/** Thrown by a circuit breaker that is open. The request was not sent. */
export class CircuitOpenError extends Error {
  readonly code = 'CIRCUIT_OPEN';
  constructor(readonly retryAtMs: number) { super('Jira reads are paused after repeated failures. Nothing was sent.'); }
}

/**
 * Run `attempt` and retry it while it fails with a retryable status, within `deadlineMs`.
 *
 * `attempt` returns either `{ ok: true, value }` or `{ ok: false, failure, error }`. The `error` is what
 * the caller wants thrown if retrying stops, so the caller's own error codes and messages are kept exactly.
 *
 * Returns the value and a report. Throws the last error (unchanged) when retrying stops.
 */
export async function withRetry<T>(
  attempt: () => Promise<{ ok: true; value: T } | { ok: false; failure: AttemptFailure; error: unknown }>,
  options: { deadlineMs: number; env: RetryEnvironment; maxRetries?: number; breaker?: CircuitBreaker; onReport?: (report: RetryReport) => void },
): Promise<{ value: T; report: RetryReport }> {
  const { env, deadlineMs } = options;
  const maxRetries = Math.min(options.maxRetries ?? RETRY_POLICY.maxRetries, RETRY_POLICY.maxRetries);
  const report: RetryReport = { attempts: 0, waitedMs: 0, statuses: [], stoppedBecause: 'succeeded' };
  const stop = (because: RetryReport['stoppedBecause'], error: unknown): never => {
    report.stoppedBecause = because;
    options.onReport?.(report);
    throw error;
  };
  for (let retry = 0; ; retry += 1) {
    // An open breaker refuses before anything is sent.
    options.breaker?.beforeRequest(env.now());
    report.attempts += 1;
    const outcome = await attempt();
    if (outcome.ok) {
      options.breaker?.recordSuccess();
      options.onReport?.(report);
      return { value: outcome.value, report };
    }
    report.statuses.push(outcome.failure.status);
    const retryable = RETRYABLE_STATUSES.has(outcome.failure.status);
    // A retryable status counts against the breaker. Any other answer shows Jira is reachable.
    if (retryable) options.breaker?.recordFailure(env.now()); else options.breaker?.recordSuccess();
    if (!retryable) stop('not-retryable', outcome.error);
    if (retry >= maxRetries) stop('retries-exhausted', outcome.error);
    if (options.breaker?.isOpen(env.now())) stop('circuit-open', outcome.error);
    const wait = backoffDelayMs(retry + 1, env.random, retryAfterMs(outcome.failure.retryAfter, env.now()));
    // Never wait past the deadline. Report the real failure instead of a later timeout.
    if (env.now() + wait >= deadlineMs) stop('deadline', outcome.error);
    await env.sleep(wait);
    report.waitedMs += wait;
  }
}

/**
 * A circuit breaker for one job or one request. It is never shared between sites or users:
 * a breaker opened by one site's outage must not slow down another site.
 *
 * - closed: requests go through. After `failureThreshold` retryable failures in a row it opens.
 * - open: requests are refused at once with CircuitOpenError, until `cooldownMs` has passed.
 * - half-open: one trial request goes through. Success closes the breaker; failure opens it again.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private trialInFlight = false;
  constructor(readonly failureThreshold = 5, readonly cooldownMs = 30_000) {
    if (!Number.isInteger(failureThreshold) || failureThreshold < 1 || !(cooldownMs > 0)) throw new RangeError('Invalid circuit breaker settings.');
  }

  /** The current state, for logs and tests. */
  state(nowMs: number): 'closed' | 'open' | 'half-open' {
    if (this.openedAt == null) return 'closed';
    return nowMs - this.openedAt >= this.cooldownMs ? 'half-open' : 'open';
  }

  isOpen(nowMs: number) { return this.state(nowMs) === 'open'; }

  /** Call before sending. Throws CircuitOpenError while open, and while a half-open trial is already running. */
  beforeRequest(nowMs: number) {
    const state = this.state(nowMs);
    if (state === 'open') throw new CircuitOpenError((this.openedAt ?? nowMs) + this.cooldownMs);
    if (state === 'half-open') {
      if (this.trialInFlight) throw new CircuitOpenError(nowMs + this.cooldownMs);
      this.trialInFlight = true;
    }
  }

  recordSuccess() { this.failures = 0; this.openedAt = null; this.trialInFlight = false; }

  recordFailure(nowMs: number) {
    this.trialInFlight = false;
    this.failures += 1;
    // A failed half-open trial opens the breaker again at once.
    if (this.openedAt != null || this.failures >= this.failureThreshold) this.openedAt = nowMs;
  }
}
