import { describe, expect, it } from 'vitest';
import { analyzeGraph, createJiraDuration } from '../../../../src/quant/engine';
import type { DecisionAnalysisResponseV1, IssuePage, JiraIssue } from '../types';
import { buildExecutiveBrief } from './executive';

const issue = (n: number, extra: Partial<JiraIssue> = {}): JiraIssue => ({ id: String(n), key: `ABC-${n}`, summary: `Task ${n}`, projectKey: 'ABC', status: 'Open', statusCategory: 'new', priority: 'Low', issueType: 'Task', assignee: 'Owner', dueDate: null, created: null, resolved: null, links: [{ type: 'Blocks', direction: 'outward', issueKey: 'ABC-9', summary: '' }], ...extra });
const page = (issues: JiraIssue[], extra: Partial<IssuePage> = {}): IssuePage => ({ issues, pageIndex: 0, pageSize: 20, retrievalState: issues.length ? 'complete' : 'empty', hasMore: false, nextPageToken: null, paginationWarning: null, ...extra });

/** Run the real engine so the brief is checked against computed values. */
async function analyze(days: Array<number | null>, edges: Array<[number, number]> = [], retrieval: 'complete' | 'partial' = 'complete') {
  const capturedAt = '2026-12-15T09:00:00.000Z';
  const keys = days.map((_, index) => `ABC-${index + 1}`);
  const durations = Object.fromEntries(days.flatMap((value, index) => value === null ? [] : [[keys[index], createJiraDuration(value * 28_800)!]]));
  const result = await analyzeGraph({
    schemaVersion: '1.0.0', tenantSnapshotId: 'test', capturedAt, projectKeys: ['ABC'], deadline: '2026-12-31T23:59:59.000Z', durationsByIssue: durations,
    issues: keys.map((issueKey) => ({ issueKey, projectKey: 'ABC', summary: issueKey, status: 'Open', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: capturedAt, snapshotId: 'test' } })),
    dependencies: edges.map(([from, to]) => ({ predecessor: `ABC-${from}`, successor: `ABC-${to}`, relation: 'blocks', source: 'jira-issue-link', assumptionId: null })),
  }, { seed: 1, retrieval: { state: retrieval, issueCount: days.length, pageCount: 1, warning: null }, evidence: keys.map((key, index) => ({ id: key, key, projectKey: 'ABC', summary: `Task ${index + 1}`, estimateSeconds: days[index] === null ? null : days[index]! * 28_800, durationSource: days[index] === null ? 'missing' : 'jira-original-estimate', durationDays: null, durationAssumptionId: null })) });
  return { ...result, engineLatencyMs: 1 } as DecisionAnalysisResponseV1;
}
const brief = (issuePage: IssuePage | null, analysis: DecisionAnalysisResponseV1 | null, projectKeys = ['ABC']) => buildExecutiveBrief({ projectKeys, issuePage, analysis });

describe('executive brief', () => {
  it('reports missing results as unavailable instead of inventing values', () => {
    const value = brief(page([issue(1)]), null);
    expect(value).toMatchObject({ forecast: null, criticalTasks: [], projectDurationDays: null, evidence: { label: 'No current analysis', capturedAt: null }, nextAction: { target: 'analyze' } });
    expect(value.summary.join(' ')).toContain('No forecast is available');
    expect(brief(null, null).health.label).toBe('Not assessed');
    expect(brief(null, null, []).nextAction.target).toBe('projects');
  });

  it('passes engine percentiles, deadline probability and critical nodes through unchanged', async () => {
    const analysis = await analyze([2, 5, 1], [[1, 2]]);
    const value = brief(page([issue(1, { statusCategory: 'done', resolved: '2026-01-01' }), issue(2), issue(3)]), analysis);
    expect(value.forecast).toMatchObject({ ...analysis.monteCarlo!.completionDays!, deadlineProbability: analysis.monteCarlo!.deadlineSuccessProbability, runCount: 1000 });
    expect(value.projectDurationDays).toBe(7);
    expect(value.criticalTasks.map((task) => [task.key, task.durationDays, task.open])).toEqual([['ABC-1', 2, false], ['ABC-2', 5, true]]);
    expect(value.forecast!.caution).toContain('point estimates');
    expect(value.evidence).toMatchObject({ label: 'Complete', capturedAt: analysis.capturedAt, jiraEstimates: 3, missingEstimates: 0 });
    expect(value.nextAction).toMatchObject({ title: 'Protect ABC-2', source: 'Critical path' });
  });

  it('explains partial, cyclic and unestimated evidence without a forecast', async () => {
    const partial = brief(page([issue(1)]), await analyze([2], [], 'partial'));
    expect(partial).toMatchObject({ forecast: null, criticalTasks: [], evidence: { label: 'Partial retrieval' }, nextAction: { title: 'Narrow the project selection' } });
    const cyclic = brief(page([issue(1)]), await analyze([1, 1], [[1, 2], [2, 1]]));
    expect(cyclic).toMatchObject({ forecast: null, nextAction: { title: 'Resolve the circular dependency' } });
    const missing = brief(page([issue(1)]), await analyze([1, null]));
    expect(missing).toMatchObject({ forecast: null, evidence: { label: 'Estimates missing', missingEstimates: 1 }, nextAction: { title: 'Estimate 1 issue' } });
    expect(missing.nextAction.detail).toContain('ABC-2');
  });

  it('recommends only policy-admissible optimizer output and keeps its approval requirement', async () => {
    const analysis = await analyze([2]);
    const withPolicy = (result: unknown) => brief(page([issue(1)]), { ...analysis, phase4a: { state: 'complete', elapsedMs: 1, result } });
    expect(withPolicy({ policyRecommendation: { id: 'proposal-02', outcome: 'REQUIRE_DUAL_APPROVAL', requiresHumanApproval: true }, highestWeightedProposalId: 'baseline' }).nextAction).toMatchObject({ title: 'Review proposal-02', detail: expect.stringContaining('two approvals') });
    expect(withPolicy({ policyRecommendation: null, highestWeightedProposalId: 'baseline' }).nextAction.title).toBe('Revisit the policy limits');
  });

  it('derives health from existing risk bands on open work only', () => {
    expect(brief(page([issue(1, { priority: 'Highest', dueDate: '2020-01-01' })]), null).health.label).toBe('Needs attention');
    expect(brief(page([issue(1, { priority: 'Highest' })]), null).health.label).toBe('Monitor');
    expect(brief(page([issue(1)], { hasMore: true }), null).health).toMatchObject({ label: 'No elevated signals', basis: expect.stringContaining('page 1 only') });
    expect(brief(page([issue(1, { priority: 'Highest', statusCategory: 'done', resolved: '2026-01-01' })]), null).health.label).toBe('No open work');
  });
});
