import { beforeEach, describe, expect, it, vi } from 'vitest';
const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { handler as resolver } from '../../../../src/jira-admin-page';
import { unpackReview } from '../../../../src/quant/policy-pack';
import { explainDecision } from '../../../../src/rovo-read';
import { buildDecisionBrief } from './decisionBrief';
import { buildExecutiveDecision } from './executiveDecision';
import { withheldByAge } from './policyView';
import { buildRecoveryView } from './recoveryView';

/** Reads a response as the page does: the server packs the policy review. */
const handler = async (...input: unknown[]) => { const reply = await (resolver as any)(...input); if (reply.data?.recovery?.policy) reply.data.recovery.policy = unpackReview(reply.data.recovery.policy); return reply; };
const call = async (recovery?: object) => (await (handler as any)({ call: { functionKey: 'runScenarioAnalysis', payload: { seed: 314159, deadline: '2026-04-10T23:59:59.000Z', ...(recovery ? { recovery } : {}) } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } })).data;
const options = { targetProbability: 0.8, shortenDays: 2, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human', combineChanges: true };
const confirmed = [{ predecessor: 'SYNTH_LAB-10', successor: 'SYNTH_LAB-15', evidence: 'Both teams agreed in the planning call.' }];
const all = (data: any): any[] => [...data.phase4a.result.evaluatedPlans, ...data.recovery.combined.plans];

describe('policy check of a real search', () => {
  it('withholds the 92.9% plan and finds the 86.7% plan eligible, from the engine’s own results', async () => {
    const data = await call(options); const view = buildRecoveryView(data)!; const { heldBack, chosen, review, sentences } = view.policy!;
    // The figures belong to the simulation. The check copies them and adds none.
    const simulated = (id: string) => all(data).find((plan) => plan.id === id).outcome.deadlineProbability;
    expect([simulated(heldBack!.id), simulated(chosen!.id)]).toEqual([0.929, 0.867]);
    expect(review.plans.find((plan) => plan.id === heldBack!.id)).toMatchObject({ outcome: 'VIOLATED', eligibility: 'WITHHELD', withheldBy: ['king.overlap-confirmed'], facts: { chanceOnPlanDate: 0.929, unconfirmedOverlaps: 1 } });
    expect(review.plans.find((plan) => plan.id === chosen!.id)).toMatchObject({ outcome: 'SATISFIED', eligibility: 'ELIGIBLE', authorization: { state: 'NOT_AUTHORIZED', approvalsRequired: 1 }, facts: { chanceOnPlanDate: 0.867, unconfirmedOverlaps: 0 } });
    expect(view.plan!.id).toBe(chosen!.id); expect(sentences[0]).toMatch(/^Withheld: .*92\.9%\. No person has recorded/); expect(sentences[1]).toMatch(/^Eligible for review: .*86\.7%\. One person other than the proposer must approve it\.$/);
    // The same plan is eligible once a person records the reason. Nothing else differs.
    const after = buildRecoveryView(await call({ ...options, confirmedOverlaps: confirmed }))!; expect(after.policy!.heldBack).toBeNull(); expect(after.plan!.label).toBe(heldBack!.label); expect(after.plan!.outcome.deadlineProbability).toBe(0.929);
  });

  it('agrees with the optimizer and the overlap gate on every plan, and changes no earlier result', async () => {
    let checked = 0;
    for (const change of [{}, { targetProbability: null }, { targetProbability: 0.95 }, { extendDeadlineDays: 5 }, { requiredApproval: 'dual' }, { confirmedOverlaps: confirmed }, { optionalIssueKeys: ['SYNTH_LAB-13', 'SYNTH_LAB-24', 'SYNTH_LAB-25'] }]) {
      const data = await call({ ...options, ...change }); const { gate, policy } = data.recovery; expect(policy.problems).toEqual([]); expect(policy.report).toEqual({ conflicts: [], undecided: [] });
      for (const plan of all(data)) {
        const old = ['REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(plan.policy.outcome) && !gate.unconfirmed.some((item: any) => item.id === plan.id);
        expect(policy.plans.find((item: any) => item.id === plan.id).eligibility).toBe(old ? 'ELIGIBLE' : 'WITHHELD'); checked += 1;
      }
      // Without the review, every page reaches the same recommendation as before.
      const before = structuredClone(data); delete before.recovery.policy; const [now, then] = [buildRecoveryView(data)!, buildRecoveryView(before)!];
      expect(then.policy).toBeNull(); expect(now.decision).toEqual(then.decision); expect(now.plan?.id).toBe(then.plan?.id);
    }
    expect(checked).toBeGreaterThan(200);
    const data = await call({ ...options, targetProbability: 0.75, confirmedOverlaps: confirmed });
    expect(data.monteCarlo.resultHash).toMatch(/^e4361102/); expect(data.phase3b.result.mathematicalResultHash).toMatch(/^f72836b4/);
  });

  it('a contradiction, an altered review or a missing plan withholds the recommendation everywhere', async () => {
    const data = await call(options); const id = data.recovery.gate.combined.id;
    for (const alter of [(plans: any[]) => { plans.find((plan) => plan.id === id).eligibility = 'WITHHELD'; }, (plans: any[]) => { plans.splice(plans.findIndex((plan) => plan.id === id), 1); }]) {
      const changed = structuredClone(data); alter(changed.recovery.policy.plans); const view = buildRecoveryView(changed)!;
      expect(view.plan).toBeNull(); expect(view.policy!.chosen).toBeNull(); expect(buildDecisionBrief(changed, false)!.action.title).not.toContain('Review');
      expect(buildExecutiveDecision(changed, null, { goProbability: 0.8, floorProbability: 0.5, maxEvidenceAgeHours: 24, requireVerifiedReceipt: false }, null)!.plan).toBeNull();
    }
  });

  it('puts both sentences in the brief, and says that passing is no approval', async () => {
    const brief = buildDecisionBrief(await call(options), false)!;
    expect(brief.action.points.filter((item) => /^(Withheld|Eligible)/.test(item))).toHaveLength(2); expect(brief.evidence.some((item) => /^\d+ of \d+ tested plans may be put forward under \d+ policy rules\. No policy rule contradicts another\.$/.test(item))).toBe(true);
  });

  it('never reads rules or a verdict from the request', async () => {
    const data = await call({ ...options, policy: { plans: [], rules: [] }, organization: [], eligibility: 'ELIGIBLE' }); expect(data.recovery.policy.digest).toBe((await call(options)).recovery.policy.digest);
    expect(JSON.stringify(data.recovery.options)).not.toContain('organization');
  });
});

describe('policy check with Jira evidence', () => {
  const trusted = { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } }; const deadline = '2030-01-01T00:00:00.000Z';
  beforeEach(() => {
    const issues = [1, 2, 3, 4].map((n) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: (3 + n) * 28_800, issuelinks: n < 4 ? [{ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${n + 1}`, fields: {} } }] : [] } }));
    requestJira.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues, isLast: true } : { key: 'LIVE' } }));
  });
  const live = async () => (await (handler as any)({ call: { functionKey: 'runDecisionAnalysis', payload: { projectKeys: ['LIVE'], seed: 7, deadline, recovery: options } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } })).data;

  it('marks the evidence as live, and withholds a plan once the evidence is older than the limit', async () => {
    const data = await live(); const view = buildRecoveryView(data)!; const { review } = view.policy!; expect(review.plans.every((plan) => plan.facts.evidenceIsLive === true && plan.facts.evidenceAgeHours === 0)).toBe(true);
    const read = Date.parse(data.capturedAt); const eligible = review.plans.find((plan) => plan.eligibility === 'ELIGIBLE')!.id; const at = (hours: number) => withheldByAge(view.policy!, eligible, data.capturedAt, read + hours * 3_600_000);
    expect([at(0), at(24)]).toEqual([null, null]); expect(at(24.01)).toBe('The Jira evidence is too old. Run the search again.');
    const scenario = buildRecoveryView(await call(options))!; expect(withheldByAge(scenario.policy!, scenario.plan!.id, scenario.analysis.capturedAt, Date.now())).toBeNull();
  });

  it('gives Rovo the finished result in plain words, equal to the plan entries', async () => {
    for (const extra of [{ deadline }, { deadline, requiredChancePercent: 80 }, {}]) {
      const { recovery } = await explainDecision({ projectKey: 'LIVE', seed: 7, mode: 'recovery', ...extra }, trusted) as any; const { policyCheck } = recovery; const entries = [...recovery.testedChanges, ...recovery.testedCombinations];
      expect(policyCheck.coverage).toMatch(/^\d+ of \d+ tested plans may be put forward under \d+ policy rules\.$/); expect(policyCheck.conflicts).toBe('No policy rule contradicts another.'); expect(policyCheck.meaning).toContain('Neither is an approval');
      for (const entry of entries) { if (entry.overlapNotConfirmed.length) expect(entry.policyCheck).toBe('Withheld by policy. No person has recorded why the linked work can overlap.'); else expect(entry.policyCheck).toMatch(/^(?:Passes every policy rule\. This is not an approval\.|Withheld by policy\. )/); if (entry.recommendation === 'Recommended for human review') expect(entry.policyCheck).toMatch(/^Passes/); }
      if (recovery.heldBackPlan) expect(policyCheck.heldBack).toContain(recovery.heldBackPlan.summary); if (recovery.decision.recommendedPlan) expect(policyCheck.chosen).toContain(recovery.decision.recommendedPlan);
      // No rule identifier, outcome code or plan id reaches the agent.
      for (const text of [...Object.values(policyCheck), ...entries.map((entry) => entry.policyCheck)].filter(Boolean)) expect(text).not.toMatch(/king\.|limits\.|SATISFIED|VIOLATED|UNKNOWN|CONFLICT|ELIGIBLE|WITHHELD|\b(?:proposal|combo)-|[a-z][A-Z]/);
    }
  });
});
