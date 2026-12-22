import { describe, expect, it } from 'vitest';
import { REVALIDATION_VERSION, revalidate, savedSettings } from '../../../../src/quant/revalidation';

// Stage E: the verdict rule on top of the existing receipt verifier and replay comparison.
const duration = (value: number, source = 'jira-original-estimate') => ({ kind: 'triangular', optimisticDays: value, mostLikelyDays: value, pessimisticDays: value, source, assumptionId: 'x' });
const receipt = (change: any = {}): any => ({ engineVersion: 'e1', mathematicalResultHash: 'a'.repeat(64),
  normalizedInput: { capturedAt: '2026-03-02T00:00:00.000Z', projectKeys: ['A'], issueKeys: ['A-1', 'A-2'], dependencies: [{ predecessor: 'A-1', successor: 'A-2', relation: 'blocks' }], durationsByIssue: { 'A-1': duration(2), 'A-2': duration(3) }, deadline: '2026-03-13T23:59:59.000Z', seed: 1, ...change },
  result: { monteCarlo: { deadlineSuccessProbability: 0.7, completionDays: { p50Days: 5, p80Days: 6, p95Days: 8 } } } });
const verified = { status: 'verified' as const, reason: 'ok' };
const checkedAt = '2026-03-02T10:00:00.000Z';

describe('revalidation on open', () => {
  it('keeps a saved decision usable only when nothing changed', () => {
    const result = revalidate({ saved: receipt(), verification: verified, fresh: receipt({ capturedAt: '2026-03-02T09:00:00.000Z' }), checkedAt });
    expect(result).toMatchObject({ algorithmVersion: REVALIDATION_VERSION, verdict: 'current', recommendationUsable: true, savedHash: 'a'.repeat(64), savedCapturedAt: '2026-03-02T00:00:00.000Z', checkedAt });
    expect(result.replay?.stale).toBe(false);
  });

  it.each([
    ['an estimate changed in Jira', { durationsByIssue: { 'A-1': duration(2), 'A-2': duration(5) } }, 'Jira estimates changed'],
    ['an issue is no longer visible', { issueKeys: ['A-1'], durationsByIssue: { 'A-1': duration(2) } }, 'Issues changed'],
    ['a blocking link was removed', { dependencies: [] }, 'Blocking links changed'],
    ['working days passed before the deadline', { capturedAt: '2026-03-04T00:00:00.000Z' }, 'Time passed'],
  ])('invalidates the saved recommendation when %s', (_name, change, title) => {
    const result = revalidate({ saved: receipt(), verification: verified, fresh: receipt(change), checkedAt });
    expect(result).toMatchObject({ verdict: 'stale', recommendationUsable: false });
    expect(result.reasons).toContain(title);
  });

  it.each([
    ['a receipt the verifier refused', { status: 'tampered' as const, reason: 'Hash mismatch.' }, receipt(), 'not accepted: Hash mismatch.'],
    ['no verification at all', null, receipt(), 'could not be checked'],
    ['no complete forecast today', verified, null, 'could not be turned into a complete forecast'],
  ])('is unsupported, never current, for %s', (_name, verification, fresh, text) => {
    const result = revalidate({ saved: receipt(), verification, fresh, freshProblem: null, checkedAt });
    expect(result).toMatchObject({ verdict: 'unsupported', recommendationUsable: false, replay: null });
    expect(result.reasons.join(' ')).toContain(text);
  });

  it.each([
    ['another seed', { seed: 2 }], ['another deadline', { deadline: null }], ['other projects', { projectKeys: ['B'] }],
  ])('refuses to compare a fresh receipt computed with %s', (_name, change) => {
    expect(revalidate({ saved: receipt(), verification: verified, fresh: receipt(change), checkedAt })).toMatchObject({ verdict: 'unsupported', recommendationUsable: false });
  });

  it('reads the saved settings, and refuses a receipt without them', () => {
    expect(savedSettings(receipt())).toEqual({ projectKeys: ['A'], seed: 1, deadline: '2026-03-13T23:59:59.000Z' });
    expect(savedSettings(receipt({ seed: 1.5 }))).toBeNull(); expect(savedSettings({} as any)).toBeNull();
  });

  it('never changes the receipts it reads', () => {
    const saved = receipt(); const fresh = receipt({ dependencies: [] }); const copies = structuredClone([saved, fresh]);
    revalidate({ saved, verification: verified, fresh, checkedAt });
    expect([saved, fresh]).toEqual(copies);
  });
});
