import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  class Filter { and() { return this; } filters() { return []; } }
  return { default: { entity: () => ({ get: async () => null }), transact: () => { throw new Error('unused'); } }, Filter, FilterConditions: { notExists: () => ({}), equalTo: (value: unknown) => ({ value }) }, Sort: { ASC: 'ASC' }, WhereConditions: { greaterThan: (value: unknown) => ({ value }) } };
});

import { handler } from '../../../../src/jira-admin-page';
import { explainDecision } from '../../../../src/rovo-read';
import { describeIntervention, percentText } from '../../../../src/quant/interpretation';
import { analyzeGraph } from '../../../../src/quant/engine';

const invoke = (functionKey: string, payload: unknown, context: Record<string, any> = { cloudId: 'tenant-a', accountId: 'user-a' }) => handler({ call: { functionKey, payload }, context }, { principal: { accountId: 'user-a' } }) as Promise<any>;
const recovery = { targetProbability: 0.8, shortenDays: 2, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [] as string[], requiredApproval: 'human' };

const clone = <T,>(value: T): T => structuredClone(value);
const scenario = async () => (await invoke('loadScenario', {})).data;
const runScenario = async (extra: Record<string, unknown> = {}) => {
  const { deadline } = await scenario();
  return invoke('runScenarioAnalysis', { seed: 314159, deadline, ...extra });
};
const response = (body: unknown, status = 200) => ({ status, ok: status < 300, json: async () => body });
const jiraIssue = (n: number, days: number, blocks: number[] = [], category = 'new') => ({ id: String(n), key: `LIVE-${n}`, fields: {
  summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: category } }, timeoriginalestimate: days * 28_800,
  issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}`, fields: {} } })),
} });
const mockJira = (issues: unknown[]) => requestJira.mockImplementation(async (url: string) => url.includes('/search/jql') ? response({ issues, isLast: true }) : response({ key: 'LIVE' }));

describe('Scenario Lab resolver', () => {
  beforeEach(() => { requestJira.mockReset(); });

  it('holds 25 to 30 synthetic issues from several teams and never calls Jira', async () => {
    const data = await scenario();
    expect(data.issues.length).toBeGreaterThanOrEqual(25);
    expect(data.issues.length).toBeLessThanOrEqual(30);
    expect(new Set(data.issues.map((issue: any) => issue.assignee)).size).toBeGreaterThanOrEqual(5);
    const { ok, data: result } = await runScenario({ projectKeys: ['TGEXEC'], recovery });
    expect(ok).toBe(true);
    expect(result).toMatchObject({ state: 'complete', evidenceSource: 'synthetic-scenario' });
    expect(result.evidence.issues.every((issue: any) => issue.key.startsWith('SYNTH_LAB-') && issue.durationSource === 'synthetic-scenario')).toBe(true);
    expect(JSON.stringify(result)).not.toContain('TGEXEC');
    expect(result.phase4a.result.evidence.evidenceProvenance).toMatch(/Not Jira evidence/);
    expect(requestJira).not.toHaveBeenCalled();
  });

  it('requires a Forge user and site, and validates input like live analysis', async () => {
    for (const method of ['loadScenario', 'runScenarioAnalysis']) expect(await invoke(method, { seed: 1 }, {})).toMatchObject({ ok: false, error: { code: 'CONTEXT_UNAVAILABLE' } });
    expect(await runScenario({ seed: -1 })).toMatchObject({ ok: false, error: { code: 'INVALID_ANALYSIS' } });
    expect(await runScenario({ durationAssumptions: [{ issueKey: 'LIVE-1', optimisticDays: 1, mostLikelyDays: 1, pessimisticDays: 1 }] })).toMatchObject({ ok: false, error: { code: 'INVALID_ANALYSIS' } });
  });

  it('repeats the same result, hashes and recommendation for one seed', async () => {
    const strip = ({ data }: any) => { const copy = clone(data); delete copy.engineLatencyMs; delete copy.phase3b.elapsedMs; delete copy.phase4a.elapsedMs; delete copy.phase4a.result.elapsedMs; delete copy.recovery.sensitivity.elapsedMs; return copy; };
    const first = strip(await runScenario({ recovery })); const second = strip(await runScenario({ recovery }));
    expect(second).toEqual(first);
    const other = strip(await runScenario({ recovery, seed: 2 }));
    expect(other.monteCarlo.resultHash).not.toBe(first.monteCarlo.resultHash);
  });

  it('issues a receipt that verifies, fails when changed, and is refused for a live Jira project', async () => {
    const { data } = await runScenario({ recovery });
    const receipt = data.phase3b.result;
    expect(Object.values(receipt.normalizedInput.durationsByIssue).every((duration: any) => duration.assumptionId.startsWith('synthetic-scenario:'))).toBe(true);
    const check = async (candidate: unknown) => (await runScenario({ phase3b: { mode: 'receipt', receipt: candidate } })).data.phase3b.verification.status;
    expect(await check(receipt)).toBe('verified');
    const altered = clone(receipt); altered.result.monteCarlo.deadlineSuccessProbability = 0.99;
    expect(await check(altered)).toBe('tampered');
    mockJira([jiraIssue(1, 2)]);
    const live = await invoke('runDecisionAnalysis', { projectKeys: ['LIVE'], seed: 0, phase3b: { mode: 'receipt', receipt } });
    expect(live.data.phase3b.verification.status).toBe('failed');
  });
});

describe('Release recovery', () => {
  beforeEach(() => { requestJira.mockReset(); });

  it('reports outcomes that match an independent run of each changed schedule', async () => {
    const { data } = await runScenario({ recovery });
    const durations = data.phase3b.result.normalizedInput.durationsByIssue;
    const plans = data.phase4a.result.evaluatedPlans;
    expect(plans.filter((plan: any) => plan.intervention?.kind === 'reduce-duration').length).toBeGreaterThan(1);
    expect(plans.filter((plan: any) => plan.intervention?.kind === 'unblock-dependency').length).toBeGreaterThan(1);
    for (const plan of plans) {
      const input: any = {
        schemaVersion: '1.0.0', tenantSnapshotId: 'independent', capturedAt: data.capturedAt, projectKeys: ['SYNTH_LAB'], deadline: data.evidence.deadline,
        issues: data.evidence.issues.map(({ key }: any) => ({ issueKey: key, projectKey: 'SYNTH_LAB' })), dependencies: data.evidence.dependencies, durationsByIssue: clone(durations),
      };
      const change = plan.intervention;
      if (change?.kind === 'reduce-duration') for (const field of ['optimisticDays', 'mostLikelyDays', 'pessimisticDays']) input.durationsByIssue[change.issueKey][field] = Math.max(0, input.durationsByIssue[change.issueKey][field] - change.days);
      if (change?.kind === 'unblock-dependency') input.dependencies = input.dependencies.filter((edge: any) => edge.predecessor !== change.predecessor || edge.successor !== change.successor);
      const independent = await analyzeGraph(input, { seed: 314159, retrieval: { state: 'complete', issueCount: 28, pageCount: 0, warning: null }, evidence: [] });
      const { p50Days, p80Days, p95Days, deadlineProbability } = plan.outcome;
      expect({ p50Days, p80Days, p95Days }).toEqual(independent.monteCarlo!.completionDays);
      expect(deadlineProbability).toBe(independent.monteCarlo!.deadlineSuccessProbability);
    }
    // The baseline plan and the receipt describe the same forecast.
    expect(plans[0].outcome.deadlineProbability).toBe(data.phase3b.result.result.monteCarlo.deadlineSuccessProbability);
  });

  it('recommends a plan only when it meets the target, and always requires a person', async () => {
    const reachable = (await runScenario({ recovery: { ...recovery, targetProbability: 0.6 } })).data.phase4a.result;
    const chosen = reachable.evaluatedPlans.find((plan: any) => plan.id === reachable.policyRecommendation.id);
    expect(chosen.outcome.deadlineProbability).toBeGreaterThanOrEqual(0.6);
    expect(reachable.policyRecommendation).toMatchObject({ requiresHumanApproval: true, outcome: 'REQUIRE_APPROVAL' });
    const unreachable = (await runScenario({ recovery: { ...recovery, targetProbability: 1 } })).data.phase4a.result;
    expect(unreachable.policyRecommendation).toBeNull();
    expect((await runScenario({ recovery: { ...recovery, targetProbability: 0.6, requiredApproval: 'dual' } })).data.phase4a.result.policyRecommendation.outcome).toBe('REQUIRE_DUAL_APPROVAL');
  });

  it('defers nothing the user did not mark optional, and names blocked deferrals', async () => {
    const none = (await runScenario({ recovery })).data.phase4a.result;
    expect(none.evaluatedPlans.some((plan: any) => plan.intervention?.kind === 'defer-scope')).toBe(false);
    // Issue 17 blocks required work, so deferring it must be refused, not priced.
    const blocked = (await runScenario({ recovery: { ...recovery, optionalIssueKeys: ['SYNTH_LAB-17'] } })).data.phase4a.result;
    expect(blocked.evaluatedPlans.some((plan: any) => plan.id === 'scope-SYNTH_LAB-17')).toBe(false);
    expect(blocked.skippedDetails).toEqual([expect.objectContaining({ id: 'scope-SYNTH_LAB-17', reason: expect.stringContaining('mandatory or unclassified') })]);
  });

  it('uses one live Jira snapshot as the user, reads only, and leaves finished work alone', async () => {
    mockJira([jiraIssue(1, 5, [2], 'done'), jiraIssue(2, 4, [3]), jiraIssue(3, 6)]);
    const { ok, data } = await invoke('runDecisionAnalysis', { projectKeys: ['LIVE'], seed: 3, deadline: null, recovery: { ...recovery, targetProbability: 0.8 } });
    expect(ok).toBe(true);
    expect(requestJira).toHaveBeenCalledTimes(2);
    expect(requestJira.mock.calls.every(([, options]) => options === undefined)).toBe(true);
    const touched = data.phase4a.result.evaluatedPlans.flatMap((plan: any) => plan.affectedIssues.map((issue: any) => issue.issueKey));
    expect(touched).not.toContain('LIVE-1');
    expect(data.recovery.excludedDoneIssues).toBe(1);
    // Without a deadline there is no probability, so the target is not applied or guessed.
    expect(data.phase4a.result.evaluatedPlans.every((plan: any) => plan.outcome.deadlineProbability === null)).toBe(true);
    expect(data).not.toHaveProperty('evidenceSource');
  });

  it('returns no proposals when the evidence is incomplete', async () => {
    const missing = jiraIssue(2, 1); (missing.fields as any).timeoriginalestimate = null;
    mockJira([jiraIssue(1, 5), missing]);
    const { data } = await invoke('runDecisionAnalysis', { projectKeys: ['LIVE'], seed: 3, recovery });
    expect(data.state).toBe('insufficient-evidence');
    expect(data.recovery).toBeUndefined(); expect(data.phase4a).toBeUndefined();
  });

  it.each([
    ['no option chosen', { shortenDays: 0, allowParallel: false }], ['probability above one', { targetProbability: 1.1 }], ['negative days', { shortenDays: -1 }],
    ['fractional deadline move', { extendDeadlineDays: 1.5 }], ['approval switched off', { requiredApproval: 'none' }], ['text as a number', { shortenDays: '2' }],
    ['issue outside the selection', { optionalIssueKeys: ['TGEXEC-1'] }], ['prototype key', { optionalIssueKeys: ['__proto__'] }], ['duplicate keys', { optionalIssueKeys: ['SYNTH_LAB-13', 'SYNTH_LAB-13'] }],
  ])('rejects %s', async (_name, change) => {
    expect(await runScenario({ recovery: { ...recovery, ...change } })).toMatchObject({ ok: false, error: { code: 'INVALID_RECOVERY_REQUEST' } });
  });

  it('cannot be combined with a separate decision request', async () => {
    expect(await runScenario({ recovery, phase3b: { mode: 'sensitivity' } })).toMatchObject({ ok: false, error: { code: 'INVALID_RECOVERY_REQUEST' } });
  });
});

describe('Rovo recovery mode', () => {
  beforeEach(() => { requestJira.mockReset(); });
  const trusted = { principal: { accountId: 'user-a' }, installation: { contexts: [{ cloudId: 'tenant-a' }] } };
  const options = { targetProbability: null, shortenDays: 1, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human' };

  it('returns the same tested changes as the app, read only, and promises no action', async () => {
    // A receipt records when the snapshot was taken, so both reads use one time.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T09:00:00Z') });
    mockJira([jiraIssue(1, 3, [2]), jiraIssue(2, 4, [3]), jiraIssue(3, 2)]);
    const rovo = await explainDecision({ projectKey: 'LIVE', seed: 7, mode: 'recovery', deadline: '2030-01-01T00:00:00Z' }, trusted) as any;
    const app = await invoke('runDecisionAnalysis', { projectKeys: ['LIVE'], seed: 7, deadline: '2030-01-01T00:00:00.000Z', recovery: options });
    vi.useRealTimers();
    const expected = app.data.phase4a.result;
    expect(rovo.recovery.testedChanges.length).toBeGreaterThan(0);
    expect(rovo.recovery.testedChanges.map((item: any) => [item.summary, item.outcomeWithThisChange])).toEqual(expected.evaluatedPlans.filter((plan: any) => plan.id !== 'baseline').map((plan: any) => [describeIntervention(plan.intervention).label, { ...plan.outcome, deadlineProbability: percentText(plan.outcome.deadlineProbability) }]));
    // The app and Rovo both show the gated recommendation, not the raw optimizer pick.
    const gated = expected.evaluatedPlans.find((plan: any) => plan.id === app.data.recovery.gate.recommendation?.id);
    expect(rovo.recovery.recommendedSingleChange).toBe(gated ? describeIntervention(gated.intervention).label : null);
    expect(rovo.recovery.receiptDigest).toBe(app.data.phase3b.result.mathematicalResultHash);
    expect(rovo.recovery).toMatchObject({ requiresHumanApproval: true, cost: expect.stringContaining('Not assessed'), limits: expect.stringContaining('No proposal was created') });
    // The model cannot defer scope or move the deadline.
    expect(rovo.recovery.testedChanges.every((item: any) => ['reduce-duration', 'unblock-dependency'].includes(item.change.kind))).toBe(true);
    expect(requestJira.mock.calls.every(([, request]) => !request || request.method === 'GET')).toBe(true);
  });

  it('returns the same combined simulations as the app, read only', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T09:00:00Z') });
    mockJira([jiraIssue(1, 3, [2]), jiraIssue(2, 4, [3]), jiraIssue(3, 2)]);
    const rovo = await explainDecision({ projectKey: 'LIVE', seed: 7, mode: 'recovery', deadline: '2030-01-01T00:00:00Z' }, trusted) as any;
    const app = await invoke('runDecisionAnalysis', { projectKeys: ['LIVE'], seed: 7, deadline: '2030-01-01T00:00:00.000Z', recovery: { ...options, combineChanges: true } });
    vi.useRealTimers();
    const { combined } = app.data.recovery;
    expect(combined.evaluated).toBeGreaterThan(0);
    const best = combined.plans.find((plan: any) => plan.id === combined.recommendation?.id);
    expect(rovo.recovery).toMatchObject({ combinationsTested: combined.evaluated, combinationDigest: combined.digest, recommendedCombination: best ? describeIntervention(best.intervention).label : null });
    expect(rovo.recovery.testedCombinations.map((item: any) => [item.summary, item.outcomeWithThisChange])).toEqual(combined.plans.slice(0, 5).map((plan: any) => [describeIntervention(plan.intervention).label, { ...plan.outcome, deadlineProbability: percentText(plan.outcome.deadlineProbability) }]));
    expect(requestJira.mock.calls.every(([, request]) => !request || request.method === 'GET')).toBe(true);
  });

  it('refuses extra recovery options and returns no change without complete estimates', async () => {
    expect(await explainDecision({ projectKey: 'LIVE', mode: 'recovery', optionalIssueKeys: ['LIVE-1'] }, trusted)).toMatchObject({ code: 'UNEXPECTED_ACTION_FIELD' });
    expect(await explainDecision({ projectKey: 'LIVE', mode: 'rescue' }, trusted)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(requestJira).not.toHaveBeenCalled();
    const missing = jiraIssue(1, 2); (missing.fields as any).timeoriginalestimate = null;
    mockJira([missing]);
    expect(await explainDecision({ projectKey: 'LIVE', mode: 'recovery' }, trusted)).toMatchObject({ state: 'insufficient-evidence', recovery: { state: 'unavailable' } });
  });
});

describe('Total schedule and remaining forecast', () => {
  beforeEach(() => { requestJira.mockReset(); });

  it('keeps the verified scenario total and reports open work separately', async () => {
    const { data } = await runScenario();
    expect(data.monteCarlo.deadlineSuccessProbability).toBe(0.401);
    expect(data.monteCarlo.completionDays.p80Days).toBeCloseTo(32.7, 1);
    expect(data.remaining.counts).toEqual({ completed: 2, recorded: 3, assumed: 23, missing: 0 });
    expect(data.remaining.completionDays.p80Days).toBeLessThan(data.monteCarlo.completionDays.p80Days);
    expect(data.remaining.deadlineSuccessProbability).toBeGreaterThan(0.401);
  });

  it('reads the Jira remaining estimate as the user and gives Rovo the same figures', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T09:00:00Z') });
    const started = jiraIssue(2, 6, [3], 'indeterminate'); (started.fields as any).timeestimate = 28_800;
    mockJira([jiraIssue(1, 5, [2], 'done'), started, jiraIssue(3, 2)]);
    const { data } = await invoke('runDecisionAnalysis', { projectKeys: ['LIVE'], seed: 7, deadline: null });
    const rovo = await explainDecision({ projectKey: 'LIVE', seed: 7 }, { principal: { accountId: 'user-a' }, installation: { contexts: [{ cloudId: 'tenant-a' }] } }) as any;
    vi.useRealTimers();
    expect(requestJira.mock.calls.some(([url]) => decodeURIComponent(url).includes('timeestimate'))).toBe(true);
    expect(data.cpm.projectDurationDays).toBe(13);
    expect(data.remaining).toMatchObject({ criticalPathDays: 3, deadlineSuccessProbability: null });
    expect(rovo.remainingForecast).toMatchObject({ criticalPathDays: 3, digest: data.remaining.digest, completionDays: data.remaining.completionDays });
    expect(rovo.cpm.projectDurationDays).toBe(13);
  });
});

describe('Combined recovery plans', () => {
  it('finds a qualifying combination for the scenario when no single change is enough', async () => {
    const options = { ...recovery, targetProbability: 0.8, optionalIssueKeys: ['SYNTH_LAB-13', 'SYNTH_LAB-24', 'SYNTH_LAB-25'] };
    const plain = (await runScenario({ recovery: options })).data;
    const { data } = await runScenario({ recovery: { ...options, combineChanges: true } });
    expect(plain.recovery.combined).toBeUndefined();
    // Asking for combinations changes nothing about the single results.
    expect(data.phase4a.result.evidence.digest).toBe(plain.phase4a.result.evidence.digest);
    expect(data.phase4a.result.policyRecommendation).toBeNull();
    const { combined } = data.recovery;
    const chosen = combined.plans.find((plan: any) => plan.id === combined.recommendation.id);
    expect(chosen.outcome.deadlineProbability).toBeGreaterThanOrEqual(0.8);
    expect(combined.recommendation.requiresHumanApproval).toBe(true);
    // Recalculate the plan outside the optimizer, from the receipt's own inputs.
    const { normalizedInput } = data.phase3b.result; const input = clone(normalizedInput);
    for (const part of chosen.intervention.interventions) {
      if (part.kind === 'reduce-duration') for (const field of ['optimisticDays', 'mostLikelyDays', 'pessimisticDays']) input.durationsByIssue[part.issueKey][field] = Math.max(0, input.durationsByIssue[part.issueKey][field] - part.days);
      if (part.kind === 'unblock-dependency') input.dependencies = input.dependencies.filter((edge: any) => edge.predecessor !== part.predecessor || edge.successor !== part.successor);
    }
    const independent = await analyzeGraph({ ...input, schemaVersion: '1.0.0', tenantSnapshotId: 'x', issues: input.issueKeys.map((issueKey: string) => ({ issueKey, projectKey: 'SYNTH_LAB' })) } as any, { seed: 314159, retrieval: { state: 'complete', issueCount: 28, pageCount: 0, warning: null }, evidence: [] });
    expect(chosen.outcome.deadlineProbability).toBe(independent.monteCarlo!.deadlineSuccessProbability);
  });

  it('refuses a non-boolean option and a combination that names outside work', async () => {
    expect(await runScenario({ recovery: { ...recovery, combineChanges: 'yes' } })).toMatchObject({ error: { code: 'INVALID_RECOVERY_REQUEST' } });
    const send = (interventions: unknown[]) => runScenario({ phase4a: { mode: 'optimize', request: { schemaVersion: '1.0.0', seed: 314159, scopeClassifications: {}, interventions } } });
    expect(await send([{ kind: 'combined', rationale: 'r', interventions: [{ kind: 'reduce-duration', issueKey: 'TGEXEC-1', days: 1 }, { kind: 'reduce-duration', issueKey: 'SYNTH_LAB-3', days: 1 }] }])).toMatchObject({ error: { code: 'INVALID_DECISION_REQUEST' } });
    expect(await send([{ kind: 'combined', rationale: 'r', interventions: [null] }])).toMatchObject({ error: { code: 'INVALID_DECISION_REQUEST' } });
  });
});
