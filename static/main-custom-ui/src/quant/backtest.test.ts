import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { handler } from '../../../../src/jira-admin-page';
import { backtest, linksAt, scoreCases, versionsAt, type BacktestCase, type Release } from '../../../../src/quant/backtest';
import type { HistoryIssue } from '../../../../src/quant/history';
import { scenarioHistory } from '../../../../src/scenario/release-history.js';

const issues = scenarioHistory.issues as HistoryIssue[]; const releases = scenarioHistory.releases as Release[];
const options = { asOf: '2026-03-02T09:00:00.000Z', seed: 314159, budgetMs: 60_000 };
const call = (functionKey: string, payload: unknown) => (handler as any)({ call: { functionKey, payload }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } });

describe('no knowledge of the future', () => {
  it('gives the same predictions when everything after the forecast day is rewritten', async () => {
    const before = await backtest(issues, releases, options); const target = before.cases.at(8)!; const day = Date.parse(target.cutoff);
    // Delay every later event by 40 days, change later estimates, and add later work.
    const moved = (at: string) => Date.parse(at) > day ? new Date(Date.parse(at) + 40 * 86_400_000).toISOString() : at;
    const rewritten: HistoryIssue[] = issues.map((issue) => ({ ...issue, estimateDays: 99, estimateEvents: [{ at: new Date(day + 3_600_000).toISOString(), from: issue.estimateDays }], statusEvents: issue.statusEvents.map((event) => ({ ...event, at: moved(event.at) })) }));
    rewritten.push({ ...issues[0], key: 'SYNTH_LAB-9999', created: new Date(day + 86_400_000).toISOString() });
    const later = releases.map((release) => release.name === target.release ? { ...release, releaseDate: new Date(Date.parse(release.releaseDate) + 80 * 86_400_000).toISOString().slice(0, 10) } : release);
    const after = (await backtest(rewritten, later, options)).cases.find((item) => item.release === target.release)!;
    expect(after.cutoff).toBe(target.cutoff); expect(after.predictions).toEqual(target.predictions); expect(Object.keys(after.predictions).length).toBeGreaterThan(2);
    // The outcome did change, so the comparison above was not trivially true.
    expect(after.actualDays).toBeGreaterThan(target.actualDays + 20);
  });

  it('undoes later version and link changes, and refuses links it cannot date', () => {
    const base = { ...issues[0], versions: ['2'], versionEvents: [{ at: '2026-01-05T00:00:00Z', added: '1', removed: null }, { at: '2026-01-09T00:00:00Z', added: '2', removed: '1' }] };
    expect([...versionsAt(base, Date.parse('2026-01-06T00:00:00Z'))]).toEqual(['1']); expect([...versionsAt(base, Date.parse('2026-01-01T00:00:00Z'))]).toEqual([]);
    const pair = (linkEvents: any[]) => new Map([['A-1', { ...issues[0], key: 'A-1', blocks: ['A-2'], blockedBy: [], linkEvents }], ['A-2', { ...issues[0], key: 'A-2', blocks: [], blockedBy: ['A-1'], linkEvents: [] }]]);
    const keys = new Set(['A-1', 'A-2']); const day = Date.parse('2026-01-06T00:00:00Z');
    expect(linksAt(pair([{ at: '2026-01-05T00:00:00Z', added: 'A-2', removed: null }]), keys, day)).toEqual([['A-1', 'A-2']]);
    expect(linksAt(pair([{ at: '2026-01-07T00:00:00Z', added: 'A-2', removed: null }]), keys, day)).toEqual([]);
    expect(linksAt(pair([]), keys, day)).toBeNull(); expect(linksAt(pair([{ at: '2026-01-05T00:00:00Z', added: 'A-2', removed: null }, { at: '2026-01-07T00:00:00Z', added: null, removed: 'A-7' }]), keys, day)).toBeNull();
  });
});

describe('scores', () => {
  it('match a table worked by hand', () => {
    const row = (actualDays: number, p50Days: number, within: number[]): BacktestCase => ({ release: 'r', cutoff: '', openIssues: 1, actualDays, predictions: { cycleTime: { p50Days, p80Days: p50Days + 2, p95Days: p50Days + 10, withinHorizon: within } }, withheld: {} });
    const score = scoreCases([row(4, 5, [0.6, 0.9, 1]), row(8, 5, [0.5, 0.8, 1]), row(12, 11, [0, 0.4, 0.9]), row(30, 14, [0, 0.1, 0.8])], 'cycleTime');
    expect(score.maeDays).toBe((1 + 3 + 1 + 16) / 4); expect(score.medianAbsoluteErrorDays).toBe(2); expect(score.biasDays).toBe((-1 + 3 + 1 + 16) / 4);
    expect(score.brier[0].score).toBeCloseTo((0.16 + 0.25) / 4, 12); expect(score.brier[1].score).toBeCloseTo((0.01 + 0.04 + 0.16 + 0.01) / 4, 12);
    expect(score.brier[2]).toMatchObject({ baseRate: 0.75, reference: 0.1875 }); expect(score.brier[2].score).toBeCloseTo((0.01 + 0.64) / 4, 12);
    expect(score.coverage.map((item) => item.inside)).toEqual([1, 2, 3]);
  });

  it('compares models on the same releases only', async () => {
    const result = await backtest(issues, releases, options);
    const shared = result.cases.filter((item) => result.comparison!.methods.every((method) => item.predictions[method]));
    expect(result.comparison!.cases).toBe(shared.length); expect(result.scores.estimate!.cases).toBeGreaterThan(shared.length);
    for (const method of result.comparison!.methods) expect(result.comparison!.maeDays[method]).toBe(scoreCases(shared, method).maeDays);
  });
});

describe('insufficient evidence', () => {
  it('makes no accuracy or calibration claim without enough releases', async () => {
    expect(await backtest(issues, [], options)).toMatchObject({ state: 'insufficient-evidence', scores: {}, comparison: null, calibration: { state: 'withheld' }, reason: expect.stringContaining('No released version') });
    const few = await backtest(issues, releases.slice(0, 4), options); expect(few).toMatchObject({ state: 'insufficient-evidence', scores: {} }); expect(few.cases.length).toBe(4);
    expect((await backtest(issues, releases.slice(0, 10), options)).calibration.state).toBe('withheld');
    const stopped = await backtest(issues, releases, { ...options, budgetMs: 0 }); expect(stopped).toMatchObject({ state: 'insufficient-evidence' }); expect(stopped.limitations.join(' ')).toContain('time limit');
  });

  it('skips releases whose outcome is unknown, and names the reason', async () => {
    const id = releases[0].id; const cut = issues.map((issue) => issue.versions?.includes(id) ? { ...issue, historyComplete: false } : issue);
    expect((await backtest(cut, releases, options)).releases.skipped).toEqual([{ release: releases[0].name, reason: expect.stringContaining('only part of the history') }]);
    const early = releases.map((release, index) => index ? release : { ...release, releaseDate: new Date(Date.parse(release.releaseDate) - 6 * 86_400_000).toISOString().slice(0, 10) });
    expect((await backtest(issues, early, options)).releases.skipped[0].reason).toContain('not finished by the release date');
  });
});

describe('history resolvers', () => {
  beforeEach(() => { requestJira.mockReset(); });
  const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
  const live = (pages: any[], versions: unknown[] = []) => { let page = 0; requestJira.mockImplementation(async (url: string) => url.includes('/search/jql') ? reply(pages[Math.min(page++, pages.length - 1)]) : url.endsWith('/status') ? reply([{ id: '1', statusCategory: { key: 'new' } }, { id: '3', statusCategory: { key: 'done' } }]) : url.endsWith('/versions') ? reply(versions) : reply({ key: 'LIVE' })); };
  const raw = { id: '1', key: 'LIVE-1', fields: { created: '2026-01-01T00:00:00.000+0000', status: { statusCategory: { key: 'new' } }, timeoriginalestimate: null, fixVersions: [], issuelinks: [] }, changelog: { total: 0, histories: [] } };

  it('reads as the user with GET only, and reports a project without history as insufficient', async () => {
    live([{ issues: [raw], isLast: true }]);
    const { ok, data } = await call('runHistoryAnalysis', { projectKeys: ['LIVE'], seed: 1, deadline: null });
    expect(ok).toBe(true); expect(data).toMatchObject({ evidenceSource: 'jira-history', accuracy: { state: 'insufficient-evidence' }, forecast: { openIssues: 1 } });
    expect(Object.values(data.forecast.methods).every((method: any) => method.state === 'withheld' && method.completionDays === null)).toBe(true);
    expect(requestJira.mock.calls.every(([, request]) => request === undefined)).toBe(true);
  });

  it('withholds every figure when the read stops early', async () => {
    live([{ issues: [raw], isLast: false, nextPageToken: 'a' }]);
    const { data } = await call('runHistoryAnalysis', { projectKeys: ['LIVE'], seed: 1, deadline: null });
    expect(data.retrieval.state).toBe('partial'); expect(data.forecast.methods.throughput.reason).toContain('only part of the work');
  });

  it('refuses a project the user cannot browse before reading any issue', async () => {
    requestJira.mockImplementation(async () => reply({}, 404));
    expect(await call('runHistoryAnalysis', { projectKeys: ['LIVE'], seed: 1 })).toMatchObject({ ok: false, error: { code: 'PROJECT_ACCESS_DENIED' } });
    expect(requestJira.mock.calls.some(([url]) => url.includes('search'))).toBe(false);
  });

  it('serves the scenario without Jira and labels it synthetic', async () => {
    const { data } = await call('runScenarioHistory', { projectKeys: ['LIVE'], seed: 314159, deadline: null });
    expect(data.evidenceSource).toBe('synthetic-scenario'); expect(data.accuracy.state).toBe('computed'); expect(requestJira).not.toHaveBeenCalled();
  });

  it('keeps the exact results of 3.17.0 and 3.18.0 after the draws were made faster', async () => {
    const { data } = await call('runScenarioHistory', { projectKeys: ['LIVE'], seed: 314159, deadline: '2026-04-10T23:59:59.000Z' });
    // Both digests cover every reported figure. They were recorded from the two older builds.
    expect(data.accuracy.releases.usable).toBe(24);
    expect(data.forecast.digest).toBe('2975df7a2f252767bb51726d31606e1e1ce772d7894622a186ef96ab3395b159');
    expect(data.accuracy.digest).toBe('b20cb8ad67879dd63e6a67238fb70f22feeed55f99392941bb306c10f1c57ee7');
  });
});
