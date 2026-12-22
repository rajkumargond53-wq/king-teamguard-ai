import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { handler } from '../../../../src/jira-admin-page';
import { explainDecision } from '../../../../src/rovo-read';
import { mapHistoryIssue } from '../../../../src/history-map';
import { describeIntervention, interpretDecision, percentFromShare, percentText, shareFromPercent } from '../../../../src/quant/interpretation';
import { forecastFromHistory } from '../../../../src/quant/history';
import { DEFAULT_VERDICT_POLICY } from '../../../../src/quant/verdict';
import { buildDecisionBrief } from './decisionBrief';
import { buildDecisionPack, packToHtml, packToMarkdown, packToText } from './decisionPack';
import { buildExecutiveBrief } from './executive';
import { buildExecutiveDecision } from './executiveDecision';
import { buildRecoveryView } from './recoveryView';

const trusted = { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } };
const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const issue = (n: number, blocks: number[] = []) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: 4 * 28_800, issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}`, fields: {} } })) } });
const assumptions = [1, 2, 3].map((n) => ({ issueKey: `LIVE-${n}`, optimisticDays: 2, mostLikelyDays: 4, pessimisticDays: 9 }));
const rescue = { combineChanges: true, shortenDays: 1, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: [], requiredApproval: 'human' };

/** One analysis, read by every surface. */
async function surfaces(day: string | null, percent: number | null, options: object = {}) {
  const deadline = day && `2026-03-${day}T23:59:59.000Z`; const target = percent === null ? null : shareFromPercent(percent);
  const { data } = await (handler as any)({ call: { functionKey: 'runDecisionAnalysis', payload: { projectKeys: ['LIVE'], seed: 7, deadline, durationAssumptions: assumptions, recovery: { ...rescue, targetProbability: target, ...options } } }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } });
  const decision = buildExecutiveDecision(data, null as any, { ...DEFAULT_VERDICT_POLICY, goProbability: target }, null, Date.now())!;
  const pack = packToText(buildDecisionPack({ analysis: data, decision, receipt: null, scope: 'LIVE', hideNames: false }), 'confluence');
  return { data, deadline, view: buildRecoveryView(data)!, decision, pack, brief: buildDecisionBrief(data, null)!, next: buildExecutiveBrief({ projectKeys: ['LIVE'], issuePage: null, analysis: data, targetProbability: target }).nextAction };
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T09:00:00Z') }); requestJira.mockReset(); requestJira.mockImplementation(async (url: string) => reply(url.includes('/search/jql') ? { issues: [issue(1, [2]), issue(2, [3]), issue(3)], isLast: true } : { key: 'LIVE' })); });
afterEach(() => { vi.useRealTimers(); });

describe('every surface gives the same advice', () => {
  it('agrees for each deadline and required chance, including none', async () => {
    const seen = new Set<string>();
    for (const day of [null, '06', '18', '20', '24', '31']) for (const percent of [null, 50, 95]) {
      const { view, decision, pack, brief, next, deadline } = await surfaces(day, percent); const { standing } = view.decision; seen.add(standing);
      const name = `${day} at ${percent}: ${standing}`;
      expect(decision.plan?.id ?? null, name).toBe(view.plan?.id ?? null);
      expect(decision.limitations.join(), name).not.toContain('used a different required chance');
      const label = view.plan?.label;
      for (const text of [brief.action.title, next.title, pack.split('Recovery plan')[1].split('Alternatives')[0]]) label ? expect(text, name).toContain(label) : expect(text, name).not.toMatch(/Review (this|these)/);
      if (!label) expect(pack, name).toContain(view.decision.reason);
      const rovo = await explainDecision({ projectKey: 'LIVE', seed: 7, durationAssumptionsJson: JSON.stringify(assumptions), mode: 'recovery', ...(deadline ? { deadline } : {}), ...(percent === null ? {} : { requiredChancePercent: percent }) }, trusted) as any;
      expect(rovo.recovery.decision, name).toMatchObject({ standing, recommendedPlan: view.plan ? describeIntervention(view.plan.intervention).label : null, reason: view.decision.reason });
    }
    expect([...seen].sort()).toEqual(expect.arrayContaining(['plan', 'target-met']));
  }, 60_000);

  it('without a deadline, recommends by finish time and shows no chance or false count', async () => {
    const { view, decision, brief, pack } = await surfaces(null, 80);
    expect(view.plan).not.toBeNull(); expect(decision.verdict).toBe('INSUFFICIENT EVIDENCE');
    const tested = view.alternatives.length + view.combined!.plans.length;
    expect(decision.rejectedCount).toBe(tested - 1);
    expect(decision.rejected.map((item) => item.p80Days)).toEqual([...decision.rejected.map((item) => item.p80Days)].sort((a, b) => a - b));
    expect(`${brief.action.points.join(' ')} ${pack.split('Recovery plan')[1].split('Approval')[0]}`).not.toMatch(/\d%|Not available now/);
    expect(brief.action.points.join(' ')).toContain('compared by finish time');
  });

  it('asks for no change when the current plan already meets the required chance', async () => {
    const { view, decision, brief, next, pack } = await surfaces('31', 80);
    expect(view.baseline.outcome.deadlineProbability).toBeGreaterThanOrEqual(0.8);
    expect(view).toMatchObject({ plan: null, decision: { standing: 'target-met' } });
    expect([decision.verdict, decision.approval]).toEqual(['GO', 'No plan is put forward, so nothing needs approval.']);
    expect([brief.action.title, next.title]).toEqual(['Keep the current plan', 'Keep the current plan']);
    expect(pack).toContain('already reaches the required 80.0%');
    expect(decision.rejected.filter((item) => /needs|ranks|every measure/.test(item.reason))).toEqual([]);
  });

  const tested = (id: string, p80Days: number, deadlineProbability: number | null) => ({ id, outcome: { p80Days, deadlineProbability } });
  const read = (plans: any[], more: object = {}) => interpretDecision({ deadline: '2026-01-01', target: 0.8, plans, recommendedId: null, combinedId: null, heldBackId: null, ...more });
  it('never puts forward a change that improves nothing', () => {
    const plans = [tested('baseline', 8, 0.4), tested('a', 8, 0.4)];
    expect(read(plans, { recommendedId: 'a' })).toMatchObject({ standing: 'no-benefit', planId: null });
    expect(read(plans, { heldBackId: 'a' })).toMatchObject({ standing: 'none-qualifies' });
    expect(read([tested('baseline', 8, 1), tested('a', 7, 1)], { target: null, recommendedId: 'a' })).toMatchObject({ standing: 'plan', reason: expect.stringContaining('does not raise the chance') });
  });
  it('separates an unconfirmed overlap, a refused search and a missing one', () => {
    expect(read([tested('baseline', 8, 0.4), tested('a', 5, 0.9)], { heldBackId: 'a' })).toMatchObject({ standing: 'confirm-overlap', planId: null, heldBackPlanId: 'a' });
    expect(read([tested('baseline', 8, 0.4), tested('a', 7, 0.6)]).standing).toBe('none-qualifies');
    expect(read([]).standing).toBe('not-searched');
  });
  it('explains a combination by the rule that really chose it', async () => {
    const confirmed = [['LIVE-1', 'LIVE-2'], ['LIVE-2', 'LIVE-3']].map(([predecessor, successor]) => ({ predecessor, successor, evidence: 'Both teams agreed on this.' }));
    const reasons: string[] = [];
    for (const [percent, options] of [[70, { confirmedOverlaps: confirmed }], [70, {}], [90, { confirmedOverlaps: confirmed }], [40, {}]] as const) for (const day of ['09', '11', '13', '17']) {
      const { view, decision } = await surfaces(day, percent, options);
      const size = (id: string) => { const change = view.combined!.plans.find((plan) => plan.id === id)!.intervention; return change?.kind === 'combined' ? change.interventions.length : 1; };
      for (const item of decision.rejected.filter(({ id }) => id.startsWith('combo'))) {
        reasons.push(item.reason); expect(item.reason).not.toContain('every measure');
        const counts = /it needs (\d) changes\. The chosen plan needs (\d)/.exec(item.reason);
        if (counts) { expect(Number(counts[1])).toBe(size(item.id)); expect(Number(counts[2])).toBe(size(view.plan!.id)); expect(Number(counts[1])).toBeGreaterThan(Number(counts[2])); }
      }
    }
    expect(reasons.some((reason) => /it needs \d changes/.test(reason))).toBe(true);
  });
});

describe('Rovo keeps its chances apart', () => {
  it('labels baseline and change on every entry, and warns on every unconfirmed overlap', async () => {
    const { recovery, monteCarlo } = await explainDecision({ projectKey: 'LIVE', seed: 7, durationAssumptionsJson: JSON.stringify(assumptions), mode: 'recovery', deadline: '2026-03-18T23:59:59Z' }, trusted) as any;
    expect(monteCarlo.describes).toContain('Baseline'); expect(recovery.currentPlan.meaning).toContain('Baseline');
    const entries = [...recovery.testedChanges, ...recovery.testedCombinations];
    for (const entry of entries) {
      expect(entry.chancesOfMeetingDeadline).toEqual([
        { label: 'Current plan, without this change', chance: monteCarlo.deadlineSuccessProbability },
        { label: 'With this change, original deadline', chance: entry.outcomeWithThisChange.deadlineProbability },
      ]);
      expect(entry).not.toHaveProperty('outcome');
      if (entry.overlapNotConfirmed.length) { expect(entry.recommendation).toBe('Blocked because an overlap is not confirmed'); expect(entry.warning).toContain('Nobody has recorded why'); }
    }
    expect(entries.some((entry) => entry.entry.startsWith('Combination') && entry.warning)).toBe(true);
    expect(entries.filter((entry) => entry.recommendation === 'Recommended for human review').map((entry) => entry.summary)).toEqual(recovery.decision.recommendedPlan ? [recovery.decision.recommendedPlan] : []);
  });
  it('accepts 99.9 percent exactly', async () => {
    const answer = await explainDecision({ projectKey: 'LIVE', seed: 7, mode: 'recovery', deadline: '2026-03-18T23:59:59Z', requiredChancePercent: 99.9 }, trusted) as any;
    expect(answer.policyVerdict.requiredProbability).toBe('99.9%');
  });
});

describe('percentages', () => {
  it('keeps every typed decimal in both directions', () => {
    for (let tenths = 0; tenths <= 1000; tenths += 1) { const typed = tenths / 10; expect(shareFromPercent(typed)).toBe(Number(`${tenths}e-3`)); expect(percentFromShare(shareFromPercent(typed))).toBe(typed); }
    expect([percentText(0.8), percentText(0.999), percentText(0.8005), percentText(1), percentText(0)]).toEqual(['80.0%', '99.9%', '80.05%', '100.0%', '0.0%']);
  });
});

describe('redacted export', () => {
  const digest = 'ab'.repeat(32);
  const build = (key: string, reason: string) => buildDecisionPack({ scope: key, hideNames: true, receipt: null,
    analysis: { capturedAt: '2026-03-02T00:00:00.000Z', algorithmVersion: 'king-quant.2.0.0', inputHash: digest, evidence: { calendar: 'UTC weekdays', issues: [{ key: `${key}-1` }, { key: `${key}-2` }] }, phase3b: { mode: 'receipt', result: { mathematicalResultHash: digest } }, monteCarlo: { runCount: 1000, seed: 7, completionDays: { p50Days: 1, p80Days: 2, p95Days: 3 } } } as any,
    decision: { verdict: 'NO-GO', reasons: [reason], cautions: [], algorithmVersion: 'king-verdict.1.0.0', interpretation: null, probability: 0.4, target: 0.8, deadline: '2026-04-10', view: null, plan: null, rejected: [{ id: 'x', label: `Finish ${key}-2 1 day sooner`, probability: 0.5, p80Days: 2, reason: `Waits for OTHER-44.` }], rejectedCount: 1, limitations: [`${key} has gaps.`], improve: [], approval: 'None.', indicators: [] } as any });
  it('keeps hash labels, digests and statistics, even for a project named SHA, P80 or GO', () => {
    for (const key of ['PAY', 'SHA', 'P80', 'GO', 'UTF']) {
      const pack = build(key, `${key}-1 is late. The SHA-512 of the file is known.`);
      for (const text of [packToText(pack, 'confluence'), packToHtml(pack, 'confluence'), packToMarkdown(pack)]) {
        expect(text.split('SHA-256').length - 1, key).toBe(2); expect(text).toContain(digest); expect(text).toContain('P80 2.0'); expect(text).toContain('Required chance for GO'); expect(text).toContain('NO-GO');
        expect(text).not.toMatch(new RegExp(`\\b${key}-[12]\\b`)); expect(text).not.toContain('OTHER-44'); expect(text).toContain('Issue 2'); expect(text).toContain('another issue');
      }
    }
    expect(packToText(build('PAY', 'Nothing.'), 'confluence')).not.toContain('PAY');
  });
  it('leaks no identity from a real analysis, in any field or format', async () => {
    const { data, decision } = await surfaces('18', 80);
    const pack = buildDecisionPack({ analysis: data, decision, receipt: null, scope: 'LIVE', hideNames: true });
    for (const format of ['jira', 'confluence'] as const) for (const text of [packToText(pack, format), packToHtml(pack, format), packToMarkdown(pack)]) expect(text).not.toMatch(/LIVE/);
    expect(packToText(pack, 'confluence')).toContain(`Input SHA-256: ${data.inputHash}.`);
  });
});

describe('outside blockers in the history forecast', () => {
  const raw = (status?: string) => ({ key: 'LIVE-1', fields: { created: '2026-01-01T00:00:00Z', status: { statusCategory: { key: 'new' } }, issuelinks: [{ type: { name: 'Blocks' }, inwardIssue: { key: 'DESIGN-6', ...(status ? { fields: { status: { statusCategory: { key: status } } } } : {}) } }] }, changelog: { total: 0, histories: [] } });
  const forecast = (status?: string) => forecastFromHistory([mapHistoryIssue(raw(status), new Map()) as any], { asOf: '2026-03-02T09:00:00.000Z', deadline: null, seed: 1, retrievalComplete: true });
  it('does not wait for a finished one, and still waits when the status is open or hidden', async () => {
    expect((await forecast('done')).methods.cycleTime.reason).not.toContain('DESIGN-6');
    for (const status of ['indeterminate', undefined]) expect((await forecast(status)).methods.cycleTime.reason).toContain('LIVE-1 waits for DESIGN-6');
  });
});
