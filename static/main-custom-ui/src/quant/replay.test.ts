import { describe, expect, it } from 'vitest';
import { observeOutcome } from '../../../../src/quant/outcome';
import { compareReceipts } from '../../../../src/quant/replay';
import type { HistoryIssue } from '../../../../src/quant/history';

const duration = (value: number, source = 'jira-original-estimate') => ({ kind: 'triangular', optimisticDays: value, mostLikelyDays: value, pessimisticDays: value, source, assumptionId: 'x' });
const receipt = (change: any = {}, forecast: any = {}): any => ({ engineVersion: 'e1', normalizedInput: { capturedAt: '2026-03-02T00:00:00.000Z', projectKeys: ['A'], issueKeys: ['A-1', 'A-2'], dependencies: [{ predecessor: 'A-1', successor: 'A-2', relation: 'blocks' }], durationsByIssue: { 'A-1': duration(2), 'A-2': duration(3) }, deadline: '2026-03-13T23:59:59.000Z', seed: 1, ...change },
  result: { monteCarlo: { deadlineSuccessProbability: 0.7, completionDays: { p50Days: 5, p80Days: 6, p95Days: 8 }, ...forecast } } });
const kinds = (old: any, fresh: any) => compareReceipts(old, fresh).changes.map((item) => item.kind);

describe('replaying a decision', () => {
  it('finds nothing when only the time of day differs, and changes neither receipt', () => {
    const old = receipt(); const copy = structuredClone(old); const result = compareReceipts(old, receipt({ capturedAt: '2026-03-02T09:00:00.000Z' }));
    expect(result).toMatchObject({ stale: false, changes: [] }); expect(old).toEqual(copy);
  });
  it.each([
    ['scope', { issueKeys: ['A-1', 'A-2', 'A-3'], durationsByIssue: { 'A-1': duration(2), 'A-2': duration(3), 'A-3': duration(1) } }], ['scope', { issueKeys: ['A-1'], durationsByIssue: { 'A-1': duration(2) } }],
    ['estimates', { durationsByIssue: { 'A-1': duration(2), 'A-2': duration(4) } }], ['assumptions', { durationsByIssue: { 'A-1': duration(2), 'A-2': duration(4, 'human-estimate') } }],
    ['dependencies', { dependencies: [] }], ['deadline', { deadline: '2026-03-20T23:59:59.000Z' }], ['calendar', { capturedAt: '2026-03-04T00:00:00.000Z' }], ['engine', { seed: 2 }],
  ])('marks a decision stale after a change of %s, and names only that', (kind, change) => { expect(kinds(receipt(), receipt(change))).toEqual([kind]); expect(compareReceipts(receipt(), receipt(change)).stale).toBe(true); });
  it('does not claim that a missing issue was deleted', () => expect(compareReceipts(receipt(), receipt({ issueKeys: ['A-1'] })).changes[0].items).toEqual(['A-2 is no longer returned to your account.']));
  it('ignores links that do not order the work', () => expect(kinds(receipt(), receipt({ dependencies: [{ predecessor: 'A-1', successor: 'A-2', relation: 'blocks' }, { predecessor: 'A-2', successor: 'A-1', relation: 'relates-to' }] }))).toEqual([]));
});

const move = (at: string, from: any, to: any) => ({ at, fromId: from, toId: to, from, to });
const worked = (key: string, start: string, end: string | null): HistoryIssue => ({ key, created: '2026-01-01T00:00:00Z', category: end ? 'done' : 'indeterminate', estimateDays: 1, historyComplete: true, blocks: [], blockedBy: [], statusEvents: [move(start, 'new', 'indeterminate'), ...(end ? [move(end, 'indeterminate', 'done')] : [])] });

describe('observed outcome', () => {
  const asOf = '2026-04-01T00:00:00.000Z';
  it('places a real finish beside the forecast when it covers the same work', () => {
    const result = observeOutcome(receipt(), [worked('A-1', '2026-03-03T00:00:00Z', '2026-03-05T00:00:00Z'), worked('A-2', '2026-03-05T00:00:00Z', '2026-03-10T00:00:00Z')], asOf);
    // Monday 2 March to Tuesday 10 March is six weekdays.
    expect(result).toMatchObject({ state: 'finished', actualDays: 6, metDeadline: true, comparison: { position: 'between the P50 and P80 finish', deadlineProbability: 0.7 } });
  });
  it('withholds the comparison when work had begun before the forecast', () => {
    const result = observeOutcome(receipt(), [worked('A-1', '2026-02-10T00:00:00Z', '2026-03-05T00:00:00Z'), worked('A-2', '2026-03-05T00:00:00Z', '2026-03-17T00:00:00Z')], asOf);
    expect(result).toMatchObject({ state: 'finished', metDeadline: false, comparison: null }); expect(result.comparisonWithheld).toContain('cannot be compared fairly');
  });
  it('never turns missing, open or unreadable work into an outcome', () => {
    const one = worked('A-1', '2026-03-03T00:00:00Z', '2026-03-05T00:00:00Z');
    expect(observeOutcome(receipt(), [one], asOf)).toMatchObject({ state: 'unknown', actualDays: null });
    expect(observeOutcome(receipt(), [one, worked('A-2', '2026-03-05T00:00:00Z', null)], asOf)).toMatchObject({ state: 'not-finished', metDeadline: null });
    expect(observeOutcome(receipt(), [one, { ...worked('A-2', '2026-03-05T00:00:00Z', '2026-03-06T00:00:00Z'), historyComplete: false }], asOf)).toMatchObject({ state: 'unknown' });
  });
});
