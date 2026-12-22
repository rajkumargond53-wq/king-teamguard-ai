import { describe, expect, it } from 'vitest';
import { backoffDelayMs, CircuitBreaker, CircuitOpenError, RETRY_POLICY, retryAfterMs, withRetry, type RetryEnvironment } from '../../../../src/quant/resilience';

/** Simulated time: sleeping moves the clock forward, nothing really waits. */
function simulated(start = 0, randomValues: number[] = [0.5]) {
  let now = start; let draw = 0; const sleeps: number[] = [];
  const env: RetryEnvironment = { now: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms; }, random: () => randomValues[draw++ % randomValues.length] };
  return { env, sleeps, advance: (ms: number) => { now += ms; } };
}

/** An attempt that answers with the given statuses in order. 200 succeeds. */
function answers(statuses: Array<number | [number, string]>) {
  let call = 0;
  const attempt = async () => {
    const next = statuses[Math.min(call++, statuses.length - 1)];
    const [status, retryAfter] = Array.isArray(next) ? next : [next, null];
    return status === 200 ? { ok: true as const, value: `answer-${call}` } : { ok: false as const, failure: { status, retryAfter }, error: new Error(`status ${status}`) };
  };
  return { attempt, calls: () => call };
}

describe('Retry-After and backoff', () => {
  it('reads seconds and HTTP dates, and ignores anything else', () => {
    expect(retryAfterMs('3', 0)).toBe(3000);
    expect(retryAfterMs('1.5', 0)).toBe(1500);
    expect(retryAfterMs('Thu, 01 Jan 1970 00:00:10 GMT', 4000)).toBe(6000);
    for (const value of [null, undefined, '', 'soon', '-1']) expect(retryAfterMs(value, 0)).toBeNull();
  });

  it('starts near 2 s, doubles, stays within the jitter range and the cap, and never undercuts Retry-After', () => {
    expect([1, 2, 3, 4].map((retry) => backoffDelayMs(retry, () => 0.5))).toEqual([2000, 4000, 8000, 16000]);
    expect(backoffDelayMs(1, () => 0)).toBe(1400); expect(backoffDelayMs(1, () => 0.999999)).toBe(2600);
    expect(backoffDelayMs(10, () => 0.5)).toBe(RETRY_POLICY.maxDelayMs);
    expect(backoffDelayMs(1, () => 0.5, 9000)).toBe(9000);
    expect(backoffDelayMs(3, () => 0.5, 100)).toBe(8000);
  });
});

describe('bounded retry', () => {
  it('recovers from rate limiting and a transient outage, honouring Retry-After', async () => {
    const { env, sleeps } = simulated(); const { attempt, calls } = answers([[429, '3'], 503, 200]);
    const { value, report } = await withRetry(attempt, { deadlineMs: 60_000, env });
    expect(value).toBe('answer-3'); expect(calls()).toBe(3);
    expect(sleeps).toEqual([3000, 4000]);
    expect(report).toMatchObject({ attempts: 3, waitedMs: 7000, statuses: [429, 503], stoppedBecause: 'succeeded' });
  });

  it('does not retry an answer that will not change, and throws the original error unchanged', async () => {
    for (const status of [400, 401, 403, 404, 410, 500]) {
      const { env, sleeps } = simulated(); const { attempt, calls } = answers([status, 200]); let report: any;
      await expect(withRetry(attempt, { deadlineMs: 60_000, env, onReport: (r) => { report = r; } })).rejects.toThrow(`status ${status}`);
      expect(calls()).toBe(1); expect(sleeps).toEqual([]); expect(report.stoppedBecause).toBe('not-retryable');
    }
  });

  it('stops after four retries, and the cap cannot be raised by a caller', async () => {
    const { env } = simulated(); const { attempt, calls } = answers([429]); let report: any;
    await expect(withRetry(attempt, { deadlineMs: 1e9, env, maxRetries: 50, onReport: (r) => { report = r; } })).rejects.toThrow('status 429');
    expect(calls()).toBe(5); expect(report.stoppedBecause).toBe('retries-exhausted');
  });

  it('never waits past the deadline: it fails at once with the real error instead', async () => {
    const { env, sleeps } = simulated(); const { attempt, calls } = answers([[429, '60'], 200]); let report: any;
    await expect(withRetry(attempt, { deadlineMs: 10_000, env, onReport: (r) => { report = r; } })).rejects.toThrow('status 429');
    expect(calls()).toBe(1); expect(sleeps).toEqual([]); expect(report.stoppedBecause).toBe('deadline');
  });

  it('spreads retries of many clients with jitter, centred on the nominal wait', () => {
    let seed = 7; const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const waits = Array.from({ length: 4000 }, () => backoffDelayMs(1, random));
    const mean = waits.reduce((sum, wait) => sum + wait, 0) / waits.length;
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(1400); expect(Math.max(...waits)).toBeLessThanOrEqual(2600);
    expect(Math.abs(mean - 2000)).toBeLessThan(20);
    expect(new Set(waits).size).toBeGreaterThan(1000);
  });
});

describe('circuit breaker', () => {
  it('opens after repeated failures, refuses without sending, then lets one trial through', async () => {
    const { env, advance } = simulated(); const breaker = new CircuitBreaker(3, 30_000);
    const failing = answers([503]);
    await expect(withRetry(failing.attempt, { deadlineMs: 1e9, env, breaker })).rejects.toThrow('status 503');
    expect(failing.calls()).toBe(3); expect(breaker.state(env.now())).toBe('open');
    const next = answers([200]);
    await expect(withRetry(next.attempt, { deadlineMs: 1e9, env, breaker })).rejects.toBeInstanceOf(CircuitOpenError);
    expect(next.calls()).toBe(0);
    advance(30_000); expect(breaker.state(env.now())).toBe('half-open');
    expect((await withRetry(next.attempt, { deadlineMs: 1e9, env, breaker })).value).toBe('answer-1');
    expect(breaker.state(env.now())).toBe('closed');
  });

  it('opens again at once when the trial fails, and allows only one trial at a time', async () => {
    const breaker = new CircuitBreaker(2, 1000);
    breaker.recordFailure(0); breaker.recordFailure(0); expect(breaker.state(500)).toBe('open');
    breaker.beforeRequest(1000); expect(() => breaker.beforeRequest(1000)).toThrow(CircuitOpenError);
    breaker.recordFailure(1000); expect(breaker.state(1500)).toBe('open');
    breaker.beforeRequest(2000); breaker.recordSuccess(); expect(breaker.state(2000)).toBe('closed');
  });

  it('treats a non-retryable answer during the trial as proof that Jira is reachable', async () => {
    const { env, advance } = simulated(); const breaker = new CircuitBreaker(1, 1000);
    await expect(withRetry(answers([503]).attempt, { deadlineMs: 1e9, env, breaker })).rejects.toThrow();
    advance(1000);
    await expect(withRetry(answers([403]).attempt, { deadlineMs: 1e9, env, breaker })).rejects.toThrow('status 403');
    expect(breaker.state(env.now())).toBe('closed');
  });

  it('rejects settings that would never open or never close', () => {
    expect(() => new CircuitBreaker(0, 1000)).toThrow(RangeError);
    expect(() => new CircuitBreaker(3, 0)).toThrow(RangeError);
  });
});
