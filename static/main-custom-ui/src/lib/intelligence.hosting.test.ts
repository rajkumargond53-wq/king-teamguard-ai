import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The hosted limits: size, time, and the administrator-only performance check. All data here is invented. */
const { requestJira, storage } = vi.hoisted(() => ({ requestJira: vi.fn(), storage: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: new Proxy({}, { get: (_target, name) => (...args: unknown[]) => { storage(name, ...args); return { get: async () => null }; } }), Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });

import { handler } from '../../../../src/jira-admin-page';
import * as host from '../../../../src/intelligence-host';
import { verifyPassport } from '../../../../src/passport/verify';
import { runIntelligence } from '../../../../src/quant/intelligence';

const call = (functionKey: string, payload: unknown, context: object = { cloudId: 'site', accountId: 'user' }) => (handler as any)({ call: { functionKey, payload }, context }, { principal: { accountId: 'user' } });
const admin = (yes: boolean) => requestJira.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: url.includes('ADMINISTER') && yes } } }) }));
const issue = (n: number, count: number) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: 28_800, issuelinks: n < count && n % 4 ? [{ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${n + 1}` } }] : [] } });
const jira = (count: number) => requestJira.mockImplementation(async (url: string) => {
  // Pages of 50, as Jira returns them.
  const from = Number(/nextPageToken=(\d+)/.exec(url)?.[1] ?? 0); const all = Array.from({ length: count }, (_, i) => issue(i + 1, count)); const last = from + 50 >= count;
  return { ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues: all.slice(from, from + 50), isLast: last, ...(last ? {} : { nextPageToken: String(from + 50) }) } : { key: 'LIVE', id: '1', name: 'Live' } };
});
const request = { projectKeys: ['LIVE'], seed: 7, deadline: '2031-01-01T00:00:00.000Z', durationAssumptions: [], intelligence: { ...host.BENCHMARK_QUESTION } };

describe('hosted limits for decision intelligence', () => {
  beforeEach(() => { requestJira.mockReset(); storage.mockReset(); vi.restoreAllMocks(); });

  it('runs at the limit and refuses one issue more, with a reason and an untouched forecast', async () => {
    const limit = host.HOSTED_INTELLIGENCE_ISSUES;
    jira(limit); const at = await call('runDecisionAnalysis', request);
    expect(at.ok).toBe(true); expect(at.data.intelligence.state).toBe('complete'); expect(at.data.intelligenceInput).toBeTruthy();
    jira(limit + 1); const over = await call('runDecisionAnalysis', request);
    expect(over.ok).toBe(true); expect(over.data.state).toBe('complete'); expect(over.data.monteCarlo.state).toBe('computed'); expect(over.data.phase3b.state).toBe('complete');
    expect(over.data.intelligence.state).toBe('unavailable'); expect(over.data.intelligence.reason).toBe(host.sizeRefusal(limit + 1)); expect(over.data.intelligence.decision.kind).toBe('ABSTAIN');
    // Nothing that looks like a run is left behind for a passport to carry.
    expect(over.data.intelligenceInput).toBeUndefined(); expect(over.data.intelligence.recommended).toBeNull(); expect(over.data.intelligence.delivery).toBeNull();
  });

  it('gives no partial result when the time is used up', async () => {
    const { benchmarkEvidence, BudgetExceeded, hostTimer } = host; const { durationMap, dependencies, retrieved, capturedAt, deadline, seed } = benchmarkEvidence(28); const keys = retrieved.map((item) => item.key);
    const input = { graph: { capturedAt, issueKeys: keys, doneKeys: [], dependencies, durationsByIssue: durationMap, deadline }, seed, scope: Object.fromEntries(keys.map((key) => [key, 'unclassified'])), candidates: [{ kind: 'reduce-duration', issueKey: keys[0], days: 1, rationale: 'x' }], maxSetSize: 1, objective: 'least-change',
      constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0.8, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false }, resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [] },
      evidenceSources: {}, criticalKeys: [], retrievalState: 'complete', live: false, utility: null } as any;
    const timer = hostTimer(performance.now() - 10, 5);
    await expect(runIntelligence(input, { guard: timer.guard, onStage: timer.onStage })).rejects.toBeInstanceOf(BudgetExceeded);
    // Stopping at any step rejects. Finishing gives the same bytes as a run without a guard.
    const whole = JSON.stringify(await runIntelligence(input)); let calls = 0; await runIntelligence(input, { guard: () => { calls += 1; } }); expect(calls).toBeGreaterThan(20);
    for (const at of [1, 3, Math.floor(calls / 2), calls]) { let left = at; await expect(runIntelligence(input, { guard: () => { if (--left === 0) throw new BudgetExceeded('x'); } })).rejects.toBeInstanceOf(BudgetExceeded); }
    expect(JSON.stringify(await runIntelligence(input, { guard: () => undefined, onStage: () => undefined }))).toBe(whole);
  });

  it('reports a live run that ran out of time as a refusal, and keeps the forecast', async () => {
    jira(6); const real = performance.now.bind(performance); let engineStarted = false;
    // The clock jumps ahead once the plans start, as it would on a stalled host.
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const spy = vi.spyOn(process, 'memoryUsage').mockImplementation(Object.assign(() => { engineStarted = true; return { rss: 1, heapTotal: 1, heapUsed: 1, external: 0, arrayBuffers: 0 }; }, { rss: () => 1 }) as any);
    let laps = 0; vi.spyOn(performance, 'now').mockImplementation(() => real() + (engineStarted && ++laps > 12 ? 60_000 : 0));
    const answer = await call('runDecisionAnalysis', request); spy.mockRestore(); vi.restoreAllMocks();
    expect(answer.ok).toBe(true); expect(answer.data.monteCarlo.state).toBe('computed');
    expect(answer.data.intelligence.state).toBe('unavailable'); expect(answer.data.intelligence.reason).toBe(host.TIME_REFUSAL); expect(answer.data.intelligenceInput).toBeUndefined();
  });

  it('keeps times out of the answer, so two equal runs are equal', async () => {
    const payload = { seed: 5, deadline: '2026-04-30T00:00:00.000Z', durationAssumptions: [], intelligence: { ...host.BENCHMARK_QUESTION } };
    const [a, b] = [await call('runScenarioAnalysis', payload), await call('runScenarioAnalysis', payload)];
    expect(JSON.stringify(a.data.intelligence)).toBe(JSON.stringify(b.data.intelligence)); expect(JSON.stringify(a.data)).not.toMatch(/"stages"|"cpuMs"|"rssMb"/);
  });
});

describe('administrator performance check', () => {
  beforeEach(() => { requestJira.mockReset(); storage.mockReset(); vi.restoreAllMocks(); });
  const run = (size: unknown, extra = {}) => call('runIntelligenceBenchmark', { size, ...extra });

  it('refuses anyone who is not a Jira administrator, before any work', async () => {
    admin(false); const answer = await run(28); expect(answer.ok).toBe(false); expect(answer.error.code).toBe('ADMIN_REQUIRED');
    requestJira.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) })); expect((await run(28)).ok).toBe(false);
    expect((await call('runIntelligenceBenchmark', { size: 28 }, { cloudId: 'site' })).ok).toBe(false);
  });
  it('accepts four fixed sizes and nothing else', async () => {
    admin(true);
    for (const size of [0, 27, 29, 201, 1000, 1e9, '28', null, undefined, [28], { size: 28 }]) { const answer = await run(size); expect(answer.error.code, String(size)).toBe('INVALID_BENCHMARK'); }
    expect((await run(28, { budgetMs: 999_999 })).error.code).toBe('INVALID_BENCHMARK'); expect(requestJira).not.toHaveBeenCalled();
  });
  it('does the full work at every size, asks Jira only about permission, and touches no storage', async () => {
    admin(true);
    for (const size of host.BENCHMARK_SIZES) {
      const { ok, data } = await run(size); expect(ok).toBe(true);
      expect(data).toMatchObject({ size, state: 'complete', synthetic: true, decision: 'RECOMMEND', plans: 42, stressScenarios: 16 }); expect(data.changesSearched).toBeGreaterThan(50); expect(data.eligible).toBeGreaterThan(10);
      expect(Object.keys(data.stages)).toEqual(expect.arrayContaining(['forecast', 'remaining', 'proposals', 'simulate', 'policy', 'robustness', 'counterfactual', 'information', 'receipt', 'serialize']));
      // The same inputs must give the same answer on any machine. These digests are compared with the hosted ones.
      expect(data.resultDigest.slice(0, 12)).toMatchSnapshot(`digest ${size}`);
    }
    expect(requestJira.mock.calls.length).toBe(host.BENCHMARK_SIZES.length);
    for (const [url, init] of requestJira.mock.calls) { expect(String(url)).toContain('/mypermissions'); expect((init as any)?.method ?? 'GET').toBe('GET'); }
    expect(storage).not.toHaveBeenCalled();
  });
});

describe('administrator engine scale check (synthetic)', () => {
  beforeEach(() => { requestJira.mockReset(); storage.mockReset(); vi.restoreAllMocks(); });
  const run = (size: unknown, extra = {}) => call('runEngineScaleBenchmark', { size, ...extra });
  it('refuses anyone who is not a Jira administrator, and any size but 200, 500 or 1,000', async () => {
    admin(false); expect((await run(200)).error.code).toBe('ADMIN_REQUIRED');
    admin(true); requestJira.mockClear();
    for (const size of [0, 199, 1001, 2000, '200', null, [200]]) expect((await run(size)).error.code, String(size)).toBe('INVALID_BENCHMARK');
    expect((await run(200, { seed: 1 })).error.code).toBe('INVALID_BENCHMARK'); expect(requestJira).not.toHaveBeenCalled();
  });
  it('runs CPM and Monte Carlo on invented estimates, asks Jira only about permission, and touches no storage', async () => {
    admin(true);
    for (const size of [200, 500, 1000]) {
      const { ok, data } = await run(size); expect(ok).toBe(true);
      expect(data).toMatchObject({ size, synthetic: true, state: 'complete', draws: 1000, validationCodes: [] }); expect(data.scope).toMatch(/No Jira data was read/);
    }
    expect(requestJira.mock.calls.length).toBe(3);
    for (const [url] of requestJira.mock.calls) expect(String(url)).toContain('/mypermissions');
    expect(storage).not.toHaveBeenCalled();
  }, 60_000);
});

it('a verifier refuses an unknown decision intelligence version and names it', async () => {
  const passport = JSON.parse(readFileSync(join(__dirname, '../../../../verifier/samples/passport-intelligence.json'), 'utf8'));
  passport.sections.intelligence.result.algorithmVersion = 'king-intelligence.9.0.0';
  const report = await verifyPassport(passport); const part = report.components.find((item) => item.id === 'intelligence')!;
  expect(part.status).not.toBe('VERIFIED'); expect(part.problems.map((item) => item.code)).toContain('INTELLIGENCE_VERSION_UNKNOWN');
});
