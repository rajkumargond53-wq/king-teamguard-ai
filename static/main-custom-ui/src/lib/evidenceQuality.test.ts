import { describe, expect, it } from 'vitest';
import { assessEvidence } from './evidenceQuality';

const issue = (key: string, change = {}) => ({ key, summary: '', estimateSeconds: 1, durationSource: 'human-estimate', durationDays: { optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 3 }, ...change });
const analysis = (change: any = {}) => ({ capturedAt: '2026-03-02T00:00:00.000Z', retrieval: { state: 'complete' }, graph: { cycleComponents: [] }, validationIssues: [], evidence: { deadline: '2026-04-01', issues: [issue('A-1'), issue('A-2')], dependencies: [{ predecessor: 'A-1', successor: 'A-2' }] }, ...change }) as any;
const at = (hours: number) => Date.parse('2026-03-02T00:00:00.000Z') + hours * 3_600_000;
const level = (result: ReturnType<typeof assessEvidence>, id: string) => result.find((item) => item.id === id)!;

describe('evidence quality', () => {
  it('rates complete inputs as strong, and unread history as unknown instead of good', () => {
    const result = assessEvidence(analysis(), null, at(0.5));
    expect(result.map((item) => item.level)).toEqual(['strong', 'strong', 'unknown', 'strong', 'strong']);
  });
  it('explains each weakness and never returns a combined score', () => {
    const base = analysis(); base.evidence.issues[1] = issue('A-2', { durationSource: 'missing', durationDays: null }); base.evidence.dependencies = []; base.evidence.deadline = null;
    const result = assessEvidence(base, null, at(100));
    expect(level(result, 'estimates')).toMatchObject({ level: 'weak', improve: 'Add an estimate to A-2.' }); expect(level(result, 'dependencies').level).toBe('weak'); expect(level(result, 'freshness').level).toBe('weak'); expect(level(result, 'missing').reason).toBe('No deadline is set; 1 estimate missing.');
    expect(result.some((item) => 'score' in item)).toBe(false);
  });
  it('treats equal O, M and P values as one guess', () => {
    const base = analysis(); base.evidence.issues[0] = issue('A-1', { durationDays: { optimisticDays: 2, mostLikelyDays: 2, pessimisticDays: 2 } });
    expect(level(assessEvidence(base, null, at(1)), 'estimates').level).toBe('partial');
  });
  it('gives synthetic time no freshness rating, and no data no rating at all', () => {
    expect(level(assessEvidence(analysis({ evidenceSource: 'synthetic-scenario' }), null, at(9999)), 'freshness').level).toBe('unknown'); expect(assessEvidence(null, null)).toEqual([]);
  });
});
