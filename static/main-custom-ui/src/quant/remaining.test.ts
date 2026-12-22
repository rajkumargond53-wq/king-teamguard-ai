import { describe, expect, it } from 'vitest';
import { forecastRemaining, REMAINING_VERSION, type RemainingEvidence } from '../../../../src/quant/remaining';
import { analyzeGraph, createJiraDuration } from '../../../../src/quant/engine';
import { createMathReceipt, verifyMathReceipt } from '../../../../src/quant/phase3b';
import { expectOutcome, oracle, type Spread } from './oracle';

const start = '2026-03-02T09:00:00.000Z';
type Task = { done?: boolean; days?: Spread; typed?: boolean; left?: number };
const build = (tasks: Record<string, Task>, links: [string, string][], deadline: string | null = '2026-03-31T23:59:59.000Z'): any => ({
  schemaVersion: '1.0.0', tenantSnapshotId: 't', capturedAt: start, projectKeys: ['A'], deadline,
  issues: Object.entries(tasks).map(([issueKey, task]) => ({ issueKey, projectKey: 'A', statusCategory: task.done ? 'done' : 'indeterminate' })),
  dependencies: links.map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
  durationsByIssue: Object.fromEntries(Object.entries(tasks).filter(([, task]) => task.days).map(([key, { days, typed }]) => [key, { kind: 'triangular', optimisticDays: days![0], mostLikelyDays: days![1], pessimisticDays: days![2], source: typed ? 'human-estimate' : 'jira-original-estimate', assumptionId: typed ? `user-estimate:${key}` : `jira:${key}` }])),
});
const evidence = (tasks: Record<string, Task>): Record<string, RemainingEvidence> => Object.fromEntries(Object.entries(tasks).filter(([, task]) => task.left !== undefined).map(([key, task]) => [key, { source: 'jira-remaining-estimate', seconds: task.left! * 28_800 }]));
const retrieval = { state: 'complete' as const, issueCount: 4, pageCount: 1, warning: null };
const run = (tasks: Record<string, Task>, links: [string, string][] = [], deadline?: string | null, seed = 11) => forecastRemaining(build(tasks, links, deadline), evidence(tasks), { seed, retrieval });
const point = (days: number): Spread => [days, days, days];

describe('remaining time to release', () => {
  it('reschedules open work instead of subtracting finished days', async () => {
    // A finished 5 day task ran beside a 9 day chain, so finishing it saves nothing.
    const tasks = { 'A-1': { done: true, days: point(5) }, 'A-2': { days: point(6) }, 'A-3': { days: point(3) } };
    const result = await run(tasks, [['A-2', 'A-3']]);
    expect(result.completionDays).toEqual({ p50Days: 9, p80Days: 9, p95Days: 9 });
    expect(result.criticalPath).toEqual(['A-2', 'A-3']);
    expect(result.issues[0]).toEqual({ issueKey: 'A-1', basis: 'completed', totalDays: 5, remainingDays: 0 });
  });

  it('uses recorded remaining time, in either direction, and never infers progress from the status', async () => {
    const tasks = { 'A-1': { days: point(8), left: 2 }, 'A-2': { days: point(4) }, 'A-3': { days: point(1), left: 3 } };
    const result = await run(tasks, [['A-1', 'A-2'], ['A-2', 'A-3']]);
    expect(result.criticalPathDays).toBe(2 + 4 + 3);
    expect(result.issues.map((item) => item.basis)).toEqual(['jira-remaining-estimate', 'assumed-full-duration', 'jira-remaining-estimate']);
    expect(result.counts).toEqual({ completed: 0, recorded: 2, assumed: 1, missing: 0 });
    expect(result.assumptions.join(' ')).toContain('1 open issue had no remaining estimate and counted in full.');
  });

  it('keeps blocked work waiting, but lets finished work release or ignore its links', async () => {
    const chain = { 'A-1': { days: point(4) }, 'A-2': { days: point(2) }, 'A-3': { days: point(3) } };
    expect((await run(chain, [['A-1', 'A-2'], ['A-2', 'A-3']])).criticalPathDays).toBe(9);
    // A-2 was finished early. A-3 waits for it, not for the still open A-1.
    expect((await run({ ...chain, 'A-2': { done: true, days: point(2) } }, [['A-1', 'A-2'], ['A-2', 'A-3']])).criticalPathDays).toBe(4);
  });

  it('refuses to trust zero days left on open work', async () => {
    const result = await run({ 'A-1': { days: point(4), left: 0 } });
    expect(result.criticalPathDays).toBe(4);
    expect(result.issues[0].basis).toBe('assumed-full-duration');
    expect(result.assumptions.join(' ')).toContain('conflicts with the open status');
    // Status still wins for finished work that has time left on its record.
    expect((await run({ 'A-1': { done: true, days: point(4), left: 3 } })).criticalPathDays).toBe(0);
  });

  it('takes a typed duration as the work still to do, ahead of Jira', async () => {
    const result = await run({ 'A-1': { days: [1, 2, 6], typed: true, left: 1 } });
    expect(result.issues[0]).toMatchObject({ basis: 'user-estimate-in-full', remainingDays: 2 });
    expect(result.completionDays!.p95Days).toBeGreaterThan(3);
  });

  it('is withheld when open work has no evidence, but not when only finished work lacks it', async () => {
    expect(await run({ 'A-1': {}, 'A-2': { days: point(1) } })).toMatchObject({ state: 'unavailable', reason: '1 open issue had no estimate.', completionDays: null, deadlineSuccessProbability: null });
    expect(await run({ 'A-1': { done: true }, 'A-2': { days: point(1) } })).toMatchObject({ state: 'complete', criticalPathDays: 1 });
    const partial = await forecastRemaining(build({ 'A-1': { days: point(1) } }, []), {}, { seed: 1, retrieval: { ...retrieval, state: 'partial' } });
    expect(partial).toMatchObject({ state: 'unavailable', completionDays: null });
  });

  it('reports zero, and no probability without a deadline, when everything is finished', async () => {
    const tasks = { 'A-1': { done: true, days: point(5) }, 'A-2': { done: true, days: point(2) } };
    expect(await run(tasks, [['A-1', 'A-2']], null)).toMatchObject({ completionDays: { p50Days: 0, p80Days: 0, p95Days: 0 }, deadlineSuccessProbability: null, criticalPath: [] });
    expect((await run(tasks, [], '2026-03-03T23:59:59.000Z')).deadlineSuccessProbability).toBe(1);
  });

  it('matches an independent simulation of completed, partial, blocked and unstarted work', async () => {
    const tasks: Record<string, Task> = {
      'A-1': { done: true, days: [2, 3, 5] }, 'A-2': { days: [4, 6, 11], left: 2.5 }, 'A-3': { days: [3, 5, 10] }, 'A-4': { days: [2, 3, 6] },
      'A-5': { days: [1, 4, 9] }, 'A-6': { days: [2, 2, 8], typed: true, left: 1 }, 'A-7': { done: true, days: [1, 2, 3] },
    };
    const links: [string, string][] = [['A-1', 'A-2'], ['A-2', 'A-4'], ['A-3', 'A-4'], ['A-4', 'A-6'], ['A-5', 'A-7'], ['A-7', 'A-6'], ['A-1', 'A-3']];
    for (const seed of [1, 314159]) {
      const result = await run(tasks, links, '2026-03-18T23:59:59.000Z', seed);
      const expected = oracle({ durations: { 'A-2': [2.5, 2.5, 2.5], 'A-3': [3, 5, 10], 'A-4': [2, 3, 6], 'A-5': [1, 4, 9], 'A-6': [2, 2, 8] }, links: [['A-2', 'A-4'], ['A-3', 'A-4'], ['A-4', 'A-6']], start, deadline: '2026-03-18T23:59:59.000Z' }, seed);
      expectOutcome({ ...result.completionDays!, deadlineProbability: result.deadlineSuccessProbability }, expected);
      expect(expected.deadlineProbability).toBeGreaterThan(0); expect(expected.deadlineProbability).toBeLessThan(1);
      expect((await run(tasks, links, '2026-03-18T23:59:59.000Z', seed)).digest).toBe(result.digest);
    }
  });

  it('leaves the total schedule and its receipt untouched, and binds the basis to its own digest', async () => {
    const tasks = { 'A-1': { done: true, days: point(5) }, 'A-2': { days: point(4), left: 1 } };
    const input = build(tasks, [['A-1', 'A-2']]); const before = structuredClone(input);
    const total = await analyzeGraph(input, { seed: 3, retrieval, evidence: [] });
    const receipt = await createMathReceipt(input, total, 3);
    const remaining = await forecastRemaining(input, evidence(tasks), { seed: 3, retrieval });
    expect(input).toEqual(before);
    expect(total.cpm).toMatchObject({ projectDurationDays: 9 });
    expect(remaining).toMatchObject({ criticalPathDays: 1, algorithmVersion: REMAINING_VERSION, engineVersion: total.algorithmVersion });
    expect((await verifyMathReceipt(receipt, retrieval, ['A-1', 'A-2'], ['A'])).status).toBe('verified');
    // The same numbers from a different basis must not share a digest.
    const full = { 'A-1': tasks['A-1'], 'A-2': { days: point(4) } }; const recorded = { 'A-1': tasks['A-1'], 'A-2': { days: point(4), left: 4 } };
    const [assumed, stated] = [await run(full), await run(recorded)];
    expect(assumed.completionDays).toEqual(stated.completionDays);
    expect(assumed.digest).not.toBe(stated.digest);
  });

  it('reads Jira seconds with the engine conversion', () => { expect(createJiraDuration(14_400)!.mostLikelyDays).toBe(0.5); });
});
