import { describe, expect, it } from 'vitest';
import { briefToText, buildDecisionBrief } from './decisionBrief';

const outcome = (p80Days: number, deadlineProbability: number | null) => ({ meanDays: 5, p50Days: 5, p80Days, p95Days: 8, deadlineProbability });
const build = ({ deadlineProbability = 0.4 as number | null, recommendation = 'proposal-01' as string | null } = {}) => ({
  state: 'complete', capturedAt: '2026-03-02T09:00:00.000Z', retrieval: { state: 'complete' }, graph: { nodeCount: 2, edgeCount: 1 },
  evidence: { deadline: deadlineProbability === null ? null : '2026-04-10T00:00:00.000Z', issues: [{ key: 'A-1', durationSource: 'jira-original-estimate', durationDays: { optimisticDays: 3, mostLikelyDays: 3, pessimisticDays: 3 } }] },
  cpm: { state: 'computed', nodeTimings: [{ issueKey: 'A-1', critical: true }] },
  monteCarlo: { state: 'computed', runCount: 1000, seed: 7, completionDays: { p50Days: 5, p80Days: 7, p95Days: 8 }, deadlineSuccessProbability: deadlineProbability },
  recovery: { options: { targetProbability: 0.75 }, candidates: [{ id: 'proposal-01', basis: 'b' }] },
  phase4a: { result: { state: 'complete', policyRecommendation: recommendation && { id: recommendation }, evaluatedPlans: [
    { id: 'baseline', intervention: null, outcome: outcome(7, deadlineProbability), costImpact: null, policy: { outcome: 'DENY', reasons: [] } },
    { id: 'proposal-01', intervention: { kind: 'reduce-duration', issueKey: 'A-1', days: 1 }, outcome: outcome(6, deadlineProbability === null ? null : 0.8), costImpact: null, policy: { outcome: 'REQUIRE_APPROVAL', reasons: [] } }] } },
}) as any;

describe('decision brief', () => {
  it('quotes the engine result and the approval requirement', () => {
    const brief = buildDecisionBrief(build(), false)!;
    expect(brief.action.title).toContain('Finish A-1 1 day sooner');
    expect(brief.action.points).toEqual(expect.arrayContaining([expect.stringContaining('from 40.0% to 80.0% (+40.0 points)'), 'Cost was not assessed.', 'One person must approve it.']));
    expect(brief.matters).toContain('Every duration is a single estimate, so the range does not show real uncertainty.');
    expect(briefToText(brief, 'A')).toContain('not delivery commitments');
  });
  it('does not turn the closest result into a recommendation', () => {
    const { action } = buildDecisionBrief(build({ recommendation: null }), false)!;
    expect(action.title).toBe('Decide on the target, scope or date');
    expect(action.points.join(' ')).toContain('It is not a recommendation.');
  });
  it('omits probability without a deadline, and recommends nothing before changes are tested', () => {
    expect(JSON.stringify(buildDecisionBrief(build({ deadlineProbability: null }), false)!.action)).not.toContain('%');
    const untested = build(); delete untested.recovery; delete untested.phase4a;
    expect(buildDecisionBrief(untested, false)!.action.points[0]).toContain('no recommendation');
  });
  it('writes no brief from incomplete evidence', () => {
    expect(buildDecisionBrief(null, false)).toBeNull();
    expect(buildDecisionBrief({ ...build(), state: 'insufficient-evidence' }, false)).toBeNull();
    expect(buildDecisionBrief({ ...build(), retrieval: { state: 'partial' } }, false)).toBeNull();
  });
});
