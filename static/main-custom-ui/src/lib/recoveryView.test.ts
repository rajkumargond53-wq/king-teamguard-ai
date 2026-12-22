import { describe, expect, it } from 'vitest';
import { buildRecoveryView, deadlineMove, describeIntervention, signed } from './recoveryView';

const plan = (id: string, probability: number | null, p80Days: number, policy = 'DENY', intervention: any = { kind: 'reduce-duration', issueKey: 'A-1', days: 1, rationale: '' }) => ({ id, intervention: id === 'baseline' ? null : intervention, outcome: { meanDays: 1, p50Days: 1, p80Days, p95Days: 9, deadlineProbability: probability }, costImpact: null, scopeRetention: 1, affectedIssues: [], policy: { outcome: policy, reasons: [] } });
const analysis = (plans: any[], recommendation: string | null, deadline: string | null = '2026-01-01T23:59:59.000Z'): any => ({ evidence: { deadline }, recovery: { candidates: [{ id: 'proposal-01', basis: 'measured' }], options: { targetProbability: 0.8 } }, phase4a: { result: { state: 'complete', evaluatedPlans: plans, policyRecommendation: recommendation && { id: recommendation } } } });

describe('recovery view', () => {
  it('shows nothing without both a recovery run and its baseline', () => {
    expect(buildRecoveryView(null)).toBeNull();
    expect(buildRecoveryView({ ...analysis([plan('proposal-01', 0.9, 5)], null) })).toBeNull();
    const withoutProposals = analysis([plan('baseline', 0.4, 8)], null); delete withoutProposals.phase4a;
    expect(buildRecoveryView(withoutProposals)).toBeNull();
  });
  it('never turns a refused plan into a recommendation', () => {
    const view = buildRecoveryView(analysis([plan('baseline', 0.4, 8), plan('proposal-01', 0.6, 7), plan('proposal-02', 0.7, 6)], null))!;
    expect(view.recommended).toBeNull();
    expect(view.closest?.id).toBe('proposal-02');
  });
  it('does not call a change without improvement the closest result', () => {
    expect(buildRecoveryView(analysis([plan('baseline', 0.4, 8), plan('proposal-01', 0.4, 8)], null))!.closest).toBeNull();
  });
  it('follows the optimizer even when another refused plan scores higher, and keeps missing probability missing', () => {
    const view = buildRecoveryView(analysis([plan('baseline', null, 8), plan('proposal-01', null, 7, 'REQUIRE_APPROVAL'), plan('proposal-02', null, 5)], 'proposal-01', null))!;
    expect(view.recommended).toMatchObject({ id: 'proposal-01', basis: 'measured', probabilityPoints: null, p80Change: -1 });
    expect(view.target).toBeNull();
  });
  it('labels a deadline move as a later date, not a faster finish', () => {
    expect(describeIntervention({ kind: 'adjust-deadline', businessDays: 1, rationale: '' })).toEqual({ label: 'Move the deadline by 1 day', tradeOff: expect.stringContaining('does not finish sooner') });
    expect(signed(-1.25)).toBe('−1.3');
  });

  const together = (id: string, probability: number, days: number, parts: any[]) => plan(id, probability, days, 'REQUIRE_APPROVAL', { kind: 'combined', interventions: parts, rationale: '' });
  const withCombined = (view: any, plans: any[], recommendation: string | null) => ({ ...view, recovery: { ...view.recovery, combined: { state: 'complete', plans, refused: [], withheldReason: recommendation ? null : 'No tested combination meets your limits.', recommendation: recommendation && { id: recommendation }, digest: 'd' } } });
  const parts = [{ kind: 'reduce-duration', issueKey: 'A-1', days: 1, rationale: '' }, { kind: 'unblock-dependency', predecessor: 'A-1', successor: 'A-2', rationale: '' }];
  it('puts forward the combination the engine chose, and never picks one itself', () => {
    const base = analysis([plan('baseline', 0.4, 8), plan('proposal-01', 0.6, 7)], null);
    const view = buildRecoveryView(withCombined(base, [together('combo-01', 0.95, 4, parts), together('combo-00', 0.9, 5, parts)], 'combo-00'))!;
    expect(view).toMatchObject({ recommended: null, onlyLaterDate: false, plan: { id: 'combo-00', label: 'Finish A-1 1 day sooner, and start A-2 without waiting for A-1' } });
    expect(buildRecoveryView(withCombined(base, [together('combo-00', 0.9, 5, parts)], null))!.plan).toBeNull();
  });
  it('prefers a combination that keeps the date over a later date alone', () => {
    const later = { kind: 'adjust-deadline', businessDays: 5, rationale: '' } as const;
    const base = analysis([plan('baseline', 0.4, 8), plan('proposal-01', 0.9, 8, 'REQUIRE_APPROVAL', later)], 'proposal-01');
    expect(buildRecoveryView(withCombined(base, [together('combo-00', 0.9, 5, parts)], 'combo-00'))).toMatchObject({ onlyLaterDate: true, recommended: null, plan: { id: 'combo-00' } });
    expect(deadlineMove({ kind: 'combined', interventions: [later, parts[0] as any], rationale: '' })).toBe(5);
  });
});
