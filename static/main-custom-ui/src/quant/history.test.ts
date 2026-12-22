import { describe, expect, it } from 'vitest';
import { drawSurvival, elapsedWeekdays, forecastFromHistory, rankCorrelation, runMethod, stateAt, survival, trainingAt, type HistoryIssue } from '../../../../src/quant/history';
import { mapHistoryIssue, mapReleases, mapStatuses } from '../../../../src/history-map.js';
import { scenarioHistory } from '../../../../src/scenario/release-history.js';

const NAMES: Record<string, any> = { 1: 'new', 2: 'indeterminate', 3: 'done' };
const move = (at: string, from: number, to: number) => ({ at, fromId: String(from), toId: String(to), from: NAMES[from], to: NAMES[to] });
const issue = (key: string, change: Partial<HistoryIssue> = {}): HistoryIssue => ({ key, created: '2026-01-01T00:00:00.000Z', category: 'new', estimateDays: 2, statusEvents: [], historyComplete: true, blocks: [], blockedBy: [], ...change });
const at = (date: string) => Date.parse(date);

/** Count weekday time by walking minute by minute. Shares nothing with the engine. */
const walk = (from: number, to: number) => { let count = 0; for (let time = from; time < to; time += 60_000) if (new Date(time).getUTCDay() % 6) count += 1; return count / 1440; };

describe('elapsed weekdays', () => {
  it('matches a minute-by-minute walk, across weekends and years', () => {
    let state = 7; const next = () => { state = (state * 48271) % 2147483647; return state / 2147483647; };
    for (let trial = 0; trial < 40; trial += 1) { const from = at('2025-12-20T00:00:00Z') + Math.floor(next() * 20_000) * 60_000; const to = from + Math.floor(next() * 30_000) * 60_000; expect(elapsedWeekdays(from, to)).toBeCloseTo(walk(from, to), 8); }
  });
});

describe('rebuilding the past', () => {
  const reopened = issue('A-1', { category: 'done', statusEvents: [move('2026-01-05T09:00:00Z', 1, 2), move('2026-01-06T09:00:00Z', 2, 3), move('2026-01-07T09:00:00Z', 3, 2), move('2026-01-09T09:00:00Z', 2, 3)] });

  it('gives the state that was true on each day, not the final one', () => {
    expect(stateAt(reopened, at('2025-12-31T00:00:00Z'))).toBeNull();
    expect(stateAt(reopened, at('2026-01-02T00:00:00Z'))).toMatchObject({ state: 'open', startedAt: null });
    expect(stateAt(reopened, at('2026-01-06T12:00:00Z'))).toMatchObject({ state: 'done', reopened: 0 });
    expect(stateAt(reopened, at('2026-01-08T00:00:00Z'))).toMatchObject({ state: 'started', reopened: 1, finishedAt: null });
    // Reopened work counts from its first start to its last completion.
    expect(stateAt(reopened, at('2026-01-10T00:00:00Z'))).toMatchObject({ state: 'done', startedAt: at('2026-01-05T09:00:00Z'), finishedAt: at('2026-01-09T09:00:00Z') });
  });

  it.each([
    ['a truncated history', { historyComplete: false }, 'incomplete-history'],
    ['a gap between changes', { statusEvents: [move('2026-01-05T09:00:00Z', 1, 2), move('2026-01-06T09:00:00Z', 1, 3)] }, 'inconsistent-transitions'],
    ['changes before the issue existed', { created: '2026-01-06T00:00:00Z', statusEvents: [move('2026-01-05T09:00:00Z', 1, 3)] }, null],
    ['an end that differs from the current status', { category: 'new', statusEvents: [move('2026-01-05T09:00:00Z', 1, 2), move('2026-01-06T09:00:00Z', 2, 3)] }, 'inconsistent-transitions'],
    ['a deleted status', { statusEvents: [{ ...move('2026-01-05T09:00:00Z', 1, 3), from: 'unknown' }] }, 'unknown-status'],
    ['work that never started', { statusEvents: [move('2026-01-05T09:00:00Z', 1, 3)] }, 'no-start'],
    ['done with no recorded change', { statusEvents: [] }, 'no-start'],
  ])('excludes %s', (_name, change, reason) => {
    const result = stateAt(issue('A-2', { category: 'done', ...change } as Partial<HistoryIssue>), at('2026-02-01T00:00:00Z'))!;
    if (reason) expect(result.exclusion).toBe(reason); else expect(result.exclusion).not.toBeNull();
  });
});

describe('unfinished work', () => {
  it('matches a hand-worked Kaplan-Meier table', () => {
    // At risk 5, 4, 2: survival 4/5, then 4/5 x 3/4 = 3/5, then 3/5 x 1/2 = 3/10.
    const model = survival([{ days: 1, finished: true }, { days: 2, finished: true }, { days: 2, finished: false }, { days: 4, finished: true }, { days: 6, finished: false }]);
    expect(model.steps.map((step) => [step.days, Number(step.mass.toFixed(12))])).toEqual([[1, 0.2], [2, 0.2], [4, 0.3]]);
    expect(model.unknownTail).toBeCloseTo(0.3, 12); expect(model.longest).toBe(6);
  });
  it('draws only durations longer than the age already reached', () => {
    const model = survival([1, 2, 3, 4].map((days) => ({ days, finished: true })));
    expect([0, 0.49, 0.51, 0.99].map((value) => drawSurvival(model, value, 2))).toEqual([3, 3, 4, 4]);
    expect(drawSurvival(model, 0.5, 4)).toBeNull();
  });
  it('ranks ties like the textbook formula', () => {
    expect(rankCorrelation([[1, 1], [2, 2], [3, 3]])).toBeCloseTo(1, 12); expect(rankCorrelation([[1, 3], [2, 2], [3, 1]])).toBeCloseTo(-1, 12);
    expect(rankCorrelation([[1, 1], [1, 2], [2, 3]])).toBeCloseTo(Math.sqrt(3) / 2, 12); expect(rankCorrelation([[1, 1], [1, 2]])).toBe(0);
  });
});

const asOf = '2026-03-02T00:00:00.000Z';
/** One issue finished every weekday, each taking `days` weekdays. */
const steady = (count: number, days: (index: number) => number = () => 2, newest = '2026-02-27T12:00:00Z') => { const result: HistoryIssue[] = []; let end = at(newest);
  while (result.length < count) { if (new Date(end).getUTCDay() % 6) { let begin = end; let left = days(result.length) * 1440; while (left > 0) { begin -= 60_000; if (new Date(begin).getUTCDay() % 6) left -= 1; } result.push(issue(`D-${result.length + 1}`, { created: '2025-06-01T00:00:00.000Z', category: 'done', statusEvents: [move(new Date(begin).toISOString(), 1, 2), move(new Date(end).toISOString(), 2, 3)] })); } end -= 86_400_000; }
  return result; };
const forecast = (issues: HistoryIssue[], extra = {}) => forecastFromHistory(issues, { asOf, deadline: '2026-03-13T23:59:59.000Z', seed: 5, retrievalComplete: true, ...extra });

describe('historical forecasts', () => {
  const open = [issue('O-1', { blocks: ['O-2'] }), issue('O-2', { blockedBy: ['O-1'] }), issue('O-3')];

  it('reproduces an exact answer when the past is constant', async () => {
    const result = await forecast([...steady(30), ...open]);
    // Two linked issues of two days each take four days. A chain is not summed twice.
    for (const value of Object.values(result.methods.cycleTime.completionDays!)) expect(value).toBeCloseTo(4, 6);
    // One issue a day finishes three issues on the third day.
    expect(Math.abs(result.methods.throughput.completionDays!.p50Days - 3)).toBeLessThanOrEqual(1);
    expect(result.methods.cycleTime.deadlineProbability).toBe(1); expect(result.capacityDays).toBe(10);
  });

  it('agrees with a separate simulation of varied cycle times', async () => {
    const result = await forecast([...steady(60, (index) => 1 + index % 5), issue('O-9')]);
    // A single open issue must follow the past distribution: 1 to 5 days, equally likely.
    expect(result.methods.cycleTime.completionDays!.p50Days).toBeCloseTo(3, 0); expect(result.methods.cycleTime.completionDays!.p95Days).toBeCloseTo(5, 5);
  });

  it.each([
    ['too few issues', () => steady(19), '19 finished issues'],
    ['old evidence', () => steady(30, undefined, '2025-08-01T12:00:00Z'), 'is not used for a forecast'],
    ['a bulk closure', () => steady(30).map((item, index) => index < 20 ? { ...item, statusEvents: [item.statusEvents[0], move('2026-02-27T12:00:00.000Z', 2, 3)].map((event, order) => order ? event : { ...event, at: '2026-01-05T00:00:00.000Z' }) } : item), 'bulk update'],
    ['instant transitions', () => steady(30, () => 0.001), 'within 15 minutes'],
  ])('withholds a forecast for %s and returns no number', async (_name, build, reason) => {
    const { methods } = await forecast([...build(), ...open]);
    expect(methods.cycleTime).toMatchObject({ state: 'withheld', completionDays: null, deadlineProbability: null }); expect(methods.cycleTime.reason).toContain(reason);
  });

  it('never treats a blocker it could not read as finished', async () => {
    const { methods } = await forecast([...steady(30), issue('O-1', { blockedBy: ['X-9'] })]);
    expect(methods.cycleTime).toMatchObject({ state: 'withheld', reason: expect.stringContaining('O-1 waits for X-9') });
    const partial = await forecast([...steady(30), ...open], { retrievalComplete: false });
    expect(Object.values(partial.methods).every((method) => method.state === 'withheld')).toBe(true);
  });

  it('uses the hybrid rule only when estimates exist and carry information', async () => {
    const sized = steady(40, (index) => 2 * (1 + index % 4)).map((item, index) => ({ ...item, estimateDays: 1 + index % 4 }));
    const { methods } = await forecast([...sized, issue('O-1', { estimateDays: 3 })]);
    // Work always took twice its estimate, so a 3 day estimate means 6 days.
    for (const value of Object.values(methods.hybrid.completionDays!)) expect(value).toBeCloseTo(6, 5);
    const noise = sized.map((item, index) => ({ ...item, estimateDays: 1 + (index * 7 + 3) % 5 }));
    expect((await forecast([...noise, issue('O-1')])).methods.hybrid).toMatchObject({ state: 'withheld', reason: expect.stringContaining('do not predict') });
    expect((await forecast([...sized, issue('O-1', { estimateDays: null })])).methods.hybrid).toMatchObject({ state: 'withheld', reason: 'No estimate exists for O-1.' });
  });

  it('says so when running work is older than anything that finished', async () => {
    const { methods } = await forecast([...steady(30), issue('O-1', { category: 'indeterminate', statusEvents: [move('2026-01-05T00:00:00Z', 1, 2)] })]);
    expect(methods.cycleTime.reason).toContain('already run longer');
  });

  it('is repeatable, and its digest covers the inputs', async () => {
    const first = await forecast([...steady(30), ...open]); expect(await forecast([...open, ...steady(30)].reverse())).toEqual(first);
    expect((await forecast([...steady(31), ...open])).digest).not.toBe(first.digest);
  });

  it('computes every method on the synthetic history', () => {
    const training = trainingAt(scenarioHistory.issues as HistoryIssue[], at('2026-03-02T09:00:00.000Z'));
    expect(training.states.filter((item) => item.exclusion)).toEqual([]);
    expect(runMethod('cycleTime', training, { keys: ['SYNTH_LAB-5'], links: [], capacityDays: null }, 1).state).toBe('computed');
  });
});

describe('reading Jira history', () => {
  const statuses = mapStatuses([{ id: '1', statusCategory: { key: 'new' } }, { id: '2', statusCategory: { key: 'indeterminate' } }, { id: '3', statusCategory: { key: 'done' } }, { id: '9', statusCategory: { key: 'odd' } }])!;
  const raw = (histories: any[], total = histories.length) => ({ id: '1', key: 'A-1', fields: { created: '2026-01-01T00:00:00.000+0100', status: { statusCategory: { key: 'done' } }, timeoriginalestimate: 57_600, fixVersions: [{ id: '50' }], issuelinks: [{ type: { name: 'Blocks' }, inwardIssue: { key: 'A-2' } }] }, changelog: { total, histories } });
  const entry = (created: string, ...items: any[]) => ({ created, items });

  it('orders newest-first changes and converts units, versions and links', () => {
    const mapped = mapHistoryIssue(raw([
      entry('2026-01-09T00:00:00.000+0000', { fieldId: 'status', from: '2', to: '3' }), entry('2026-01-06T00:00:00.000+0000', { fieldId: 'timeoriginalestimate', from: '28800', to: '57600' }, { field: 'Link', from: null, to: 'A-2' }),
      entry('2026-01-05T00:00:00.000+0000', { fieldId: 'status', from: '1', to: '2' }, { fieldId: 'fixVersions', from: null, to: '50' }),
    ]), statuses)!;
    expect(mapped).toMatchObject({ created: '2025-12-31T23:00:00.000Z', estimateDays: 2, historyComplete: true, blockedBy: ['A-2'], blocks: [], versions: ['50'], estimateEvents: [{ from: 1 }], versionEvents: [{ added: '50', removed: null }], linkEvents: [{ added: 'A-2', removed: null }] });
    expect(mapped.statusEvents.map((event: any) => event.to)).toEqual(['indeterminate', 'done']);
  });
  it('marks a list that Jira cut short, and refuses malformed records', () => {
    expect(mapHistoryIssue(raw([entry('2026-01-05T00:00:00.000+0000')], 60), statuses)!.historyComplete).toBe(false);
    expect(mapHistoryIssue({ ...raw([]), key: '__proto__' }, statuses)).toBeNull(); expect(mapHistoryIssue({ key: 'A-1', fields: {} }, statuses)).toBeNull();
    expect(mapReleases([{ id: 1, name: 'x', released: true }, { id: 2, name: 'y', released: false, releaseDate: '2026-01-01' }, { id: 3, name: 'z', released: true, releaseDate: '2026-01-01' }])).toEqual([{ id: '3', name: 'z', releaseDate: '2026-01-01', released: true }]);
  });
});
