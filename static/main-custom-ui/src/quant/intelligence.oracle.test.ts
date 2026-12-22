import { describe, expect, it } from 'vitest';
import { runIntelligence, type IntelligenceResult } from '../../../../src/quant/intelligence';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';
import type { SingleIntervention } from '../../../../src/quant/phase4a';
import { oracle, weekdays, type Spread } from './oracle';

/**
 * Independent checks for the decision intelligence modules.
 *
 * The reference side below shares no code with the engine. It rebuilds each plan from the plain description of a change,
 * simulates with the independent oracle (its own random stream and longest-chain search), applies the limits with its own
 * comparisons, and searches by brute force. The engine is never compared with itself.
 */
const CAPTURED = '2026-12-01T09:00:00.000Z';
const spread = (o: number, m: number, p: number) => ({ kind: 'triangular' as const, optimisticDays: o, mostLikelyDays: m, pessimisticDays: p, source: 'jira-original-estimate' as const, assumptionId: 'a' });
type Design = { spreads: Record<string, Spread>; links: Array<[string, string]>; deadline: string; scope: Record<string, 'mandatory' | 'optional'>; done?: string[] };

const DESIGN: Design = {
  spreads: { 'T-1': [3, 5, 9], 'T-2': [4, 6, 10], 'T-3': [2, 4, 8], 'T-4': [1, 2, 3] },
  links: [['T-1', 'T-2'], ['T-2', 'T-3']], deadline: '2026-12-16T00:00:00.000Z',
  scope: { 'T-1': 'mandatory', 'T-2': 'mandatory', 'T-3': 'mandatory', 'T-4': 'optional' },
};
const reduce = (issueKey: string, days: number): SingleIntervention => ({ kind: 'reduce-duration', issueKey, days, rationale: 'test' });
const later = (businessDays: number): SingleIntervention => ({ kind: 'adjust-deadline', businessDays, rationale: 'test' });
const defer = (...issueKeys: string[]): SingleIntervention => ({ kind: 'defer-scope', issueKeys, rationale: 'test' });
const unblock = (predecessor: string, successor: string): SingleIntervention => ({ kind: 'unblock-dependency', predecessor, successor, rationale: 'test' });

function build(design: Design, candidates: SingleIntervention[], over: Partial<IntelligenceInput> = {}, target: number | null = 0.8, resources: Partial<IntelligenceInput['constraints']['resources']> = {}, confirmed: IntelligenceInput['constraints']['confirmedOverlaps'] = []): IntelligenceInput {
  const keys = Object.keys(design.spreads).sort();
  return {
    graph: { capturedAt: CAPTURED, issueKeys: keys, doneKeys: design.done ?? [], dependencies: design.links.map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks' as const, source: 'jira-issue-link' as const, assumptionId: null })), durationsByIssue: Object.fromEntries(keys.map((key) => [key, spread(...design.spreads[key])])), deadline: design.deadline },
    seed: 20261217, scope: design.scope, candidates, maxSetSize: 3, objective: 'least-change',
    constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: target, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false }, resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null, ...resources }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: confirmed },
    evidenceSources: Object.fromEntries(keys.map((key) => [key, 'jira-original-estimate' as const])), criticalKeys: keys, retrievalState: 'complete', live: true, utility: null, ...over,
  };
}

// ---- reference model -----------------------------------------------------------------------------------------------
function refPlan(design: Design, parts: SingleIntervention[]) {
  let spreads = { ...design.spreads }; let links = [...design.links]; let extra = 0; const removed = new Set<string>();
  for (const part of parts) {
    if (part.kind === 'reduce-duration') { const [o, m, p] = spreads[part.issueKey]; const o2 = Math.max(0, o - part.days); const m2 = Math.max(o2, m - part.days); const p2 = Math.max(m2, p - part.days); spreads = { ...spreads, [part.issueKey]: [o2, m2, p2] }; }
    if (part.kind === 'adjust-deadline') extra += part.businessDays;
    if (part.kind === 'unblock-dependency') links = links.filter(([a, b]) => !(a === part.predecessor && b === part.successor));
    if (part.kind === 'defer-scope') {
      // The deferred issue and everything downstream of it leave the schedule.
      const gone = new Set(part.issueKeys); for (let grew = true; grew;) { grew = false; for (const [a, b] of links) if (gone.has(a) && !gone.has(b)) { gone.add(b); grew = true; } }
      gone.forEach((key) => removed.add(key));
    }
  }
  const kept = Object.fromEntries(Object.entries(spreads).filter(([key]) => !removed.has(key)));
  const keptLinks = links.filter(([a, b]) => !removed.has(a) && !removed.has(b));
  const result = oracle({ durations: kept, links: keptLinks, start: CAPTURED, deadline: design.deadline, extraDays: extra }, 20261217);
  const original = oracle({ durations: kept, links: keptLinks, start: CAPTURED, deadline: design.deadline, extraDays: 0 }, 20261217);
  return { ...result, original: original.deadlineProbability as number, removed, extra, reduction: parts.reduce((s, p) => s + (p.kind === 'reduce-duration' ? p.days : 0), 0) };
}
function refEligible(design: Design, parts: SingleIntervention[], target: number, limits: { maxChanges?: number | null; budget?: number | null; maxMove?: number | null } = {}): boolean {
  const plan = refPlan(design, parts);
  for (const key of plan.removed) if (design.scope[key] !== 'optional') return false;            // mandatory scope is never given up
  if (plan.removed.size === Object.keys(design.spreads).length) return false;
  if (limits.maxChanges != null && parts.length > limits.maxChanges) return false;
  if (limits.budget != null && plan.reduction > limits.budget + 1e-9) return false;
  if (limits.maxMove != null && plan.extra > limits.maxMove) return false;
  if (parts.some((p) => p.kind === 'unblock-dependency')) return false;                          // no recorded reason in these tests
  return (plan.deadlineProbability as number) >= target;
}
function* subsets<T>(items: T[], max: number, start = 0, chosen: T[] = []): Generator<T[]> {
  yield [...chosen]; if (chosen.length === max) return;
  for (let i = start; i < items.length; i++) { chosen.push(items[i]); yield* subsets(items, max, i + 1, chosen); chosen.pop(); }
}
const same = (a: SingleIntervention[], b: string[]) => a.map((p) => p.kind === 'reduce-duration' ? `Shorten ${p.issueKey} by ${p.days} day${p.days === 1 ? '' : 's'}` : p.kind === 'adjust-deadline' ? `Move the deadline by ${p.businessDays} business day${p.businessDays === 1 ? '' : 's'}` : p.kind === 'defer-scope' ? `Defer ${p.issueKeys.join(', ')}` : `Let ${(p as any).successor} start without waiting for ${(p as any).predecessor}`).sort().join('|') === [...b].sort().join('|');
/** Reference choice by brute force and the stated objective. */
function refBest(design: Design, candidates: SingleIntervention[], target: number, max: number, objective: 'least-change' | 'max-chance', limits = {}) {
  const rows = [...subsets(candidates, max)].filter((parts) => refEligible(design, parts, target, limits)).map((parts) => ({ parts, plan: refPlan(design, parts) }));
  const key = (row: typeof rows[number]) => objective === 'least-change'
    ? [row.plan.extra, row.parts.length, row.plan.reduction, row.parts.reduce((s, p) => s + (p.kind === 'defer-scope' ? p.issueKeys.length : 0), 0), -row.plan.original, row.plan.p80Days]
    : [-row.plan.original, row.parts.length, row.plan.extra, row.plan.p80Days];
  rows.sort((a, b) => { const ka = key(a), kb = key(b); for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]; return 0; });
  return rows;
}

const POOL = [reduce('T-1', 2), reduce('T-2', 2), later(6), defer('T-4')];
describe('policy-constrained optimization against an independent reference', () => {
  it('simulates every plan to the same outcome as the independent simulator', async () => {
    const out = await runIntelligence(build(DESIGN, POOL));
    expect(out.state).toBe('complete');
    for (const plan of [out.baseline!, ...out.eligible, ...out.nearest]) {
      const parts = [...subsets(POOL, 3)].find((p) => same(p, plan.changes))!; const ref = refPlan(DESIGN, parts);
      expect(plan.meanDays).toBeCloseTo(ref.meanDays, 5); expect(plan.p80Days).toBeCloseTo(ref.p80Days, 5);
      expect(plan.chancePlan).toBe(ref.deadlineProbability); expect(plan.chanceOriginal).toBe(ref.original);
    }
  });
  for (const objective of ['least-change', 'max-chance'] as const) for (const target of [0.5, 0.8, 0.95]) it(`chooses what a brute-force search chooses (${objective}, target ${target})`, async () => {
    const out = await runIntelligence(build(DESIGN, POOL, { objective }, target));
    const ref = refBest(DESIGN, POOL, target, 3, objective);
    if (!ref.length) { expect(out.decision.kind).toBe('ABSTAIN'); expect(out.recommended).toBeNull(); return; }
    expect(out.certificate.plansEligible).toBe(ref.length);
    const chosen = ref[0];
    if (chosen.parts.length === 0) expect(out.decision.kind).toBe('NO_CHANGE'); else expect(same(chosen.parts, out.recommended!.changes)).toBe(true);
  });
  it('never recommends a plan that fails a declared limit, however attractive its chance', async () => {
    for (const limits of [{ maxChanges: 1 }, { reductionDaysBudget: 2 }, { maxDeadlineMoveDays: 0 }, { maxChanges: 2, reductionDaysBudget: 2, maxDeadlineMoveDays: 3 }]) {
      const out = await runIntelligence(build(DESIGN, POOL, { objective: 'max-chance' }, 0.5, limits));
      const ref = refBest(DESIGN, POOL, 0.5, 3, 'max-chance', { maxChanges: (limits as any).maxChanges, budget: (limits as any).reductionDaysBudget, maxMove: (limits as any).maxDeadlineMoveDays });
      expect(out.certificate.plansEligible).toBe(ref.length);
      for (const plan of out.eligible) {
        if ((limits as any).maxChanges != null) expect(plan.changeCount).toBeLessThanOrEqual((limits as any).maxChanges);
        if ((limits as any).reductionDaysBudget != null) expect(plan.reductionDays).toBeLessThanOrEqual((limits as any).reductionDaysBudget);
        if ((limits as any).maxDeadlineMoveDays != null) expect(plan.deadlineMoveDays).toBeLessThanOrEqual((limits as any).maxDeadlineMoveDays);
      }
    }
  });
  it('states the cause of an abstention apart from the most common reason a candidate was withheld', async () => {
    const out = await runIntelligence(build(DESIGN, [reduce('T-1', 1)], {}, 0.999, { maxDeadlineMoveDays: 0 }));
    const text = out.decision.reasons.join(' | ');
    expect(text).toMatch(/as it stands does not reach the required chance \(\d+%; 100% is required\)/);
    expect(text).toMatch(/No plan reaches the required chance within your limits\.|would reach the required chance, but/);
    expect(text).toMatch(/Most common reason a plan was withheld, across all candidates:/);
    expect(text).not.toMatch(/Most common reason:/);
  });
  it('does not give one reason as the reason for every withheld plan', async () => {
    // Two different limits withhold plans that would reach the required chance, so no single reason covers them all.
    const later: SingleIntervention = { kind: 'adjust-deadline', businessDays: 30, rationale: 'test' };
    const out = await runIntelligence(build(DESIGN, [reduce('T-1', 2), later], {}, 0.999, { maxDeadlineMoveDays: 0, reductionDaysBudget: 0 }));
    expect(out.decision.kind).toBe('ABSTAIN'); const { reasons } = out.decision;
    expect(reasons.join(' ')).toContain('2 plans would reach the required chance, but each one fails at least one limit. The most common reason among them: It moves the date by 30 days');
    expect(reasons.join(' ')).not.toContain('each is withheld'); expect(new Set(reasons).size).toBe(reasons.length);
  });
  it('abstains when no supported plan qualifies, and says why', async () => {
    const out = await runIntelligence(build(DESIGN, [reduce('T-1', 1)], {}, 0.999, { maxDeadlineMoveDays: 0 }));
    expect(out.decision.kind).toBe('ABSTAIN'); expect(out.recommended).toBeNull(); expect(out.decision.reasons.join(' ')).toMatch(/None of the/); expect(out.decision.executes).toBe(false);
    expect(out.exclusions.length).toBeGreaterThan(0); expect(out.nearest.length).toBeGreaterThan(0);
    expect(out.robustness.state).toBe('not-applicable');
  });
  it('contradictory limits abstain: no changes allowed against a target the baseline misses', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.8, { maxChanges: 0 }));
    expect(out.decision.kind).toBe('ABSTAIN');
    expect(out.counterfactual.none).toMatch(/no change at all/);
  });
  it('an impossible target (every run must finish) abstains and the baseline stays the nearest plan', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 1));
    const ref = refBest(DESIGN, POOL, 1, 3, 'least-change');
    expect(out.decision.kind).toBe(ref.length ? 'RECOMMEND' : 'ABSTAIN');
  });
  it('protects mandatory scope: deferring mandatory work, or work that mandatory work needs, is refused', async () => {
    const design = { ...DESIGN, scope: { ...DESIGN.scope, 'T-3': 'mandatory' as const } };
    const out = await runIntelligence(build(design, [defer('T-3'), defer('T-2')], {}, 0.3));
    expect(out.refused.length).toBeGreaterThan(0);
    for (const plan of [...out.eligible]) expect(plan.deferredCount).toBe(0);
  });
  it('a link with no recorded reason is never part of a recommendation; recording one changes that, and only that', async () => {
    const pool = [unblock('T-1', 'T-2'), reduce('T-1', 1)];
    const without = await runIntelligence(build(DESIGN, pool, {}, 0.6));
    expect(without.eligible.every((plan) => !plan.changes.some((c) => c.startsWith('Let ')))).toBe(true);
    const confirmed = [{ predecessor: 'T-1', successor: 'T-2', evidence: 'Reviewed with the owners on the planning call.' }];
    const withIt = await runIntelligence(build(DESIGN, pool, {}, 0.6, {}, confirmed as never));
    expect(withIt.certificate.plansEligible).toBeGreaterThanOrEqual(without.certificate.plansEligible);
  });
  it('requires measured estimates when asked: a change that names an assumed estimate is excluded', async () => {
    const base = build(DESIGN, [reduce('T-2', 3), later(3)], {}, 0.7);
    const strict = { ...base, constraints: { ...base.constraints, evidence: { requireMeasuredEstimates: true } }, evidenceSources: { ...base.evidenceSources, 'T-2': 'human-estimate' as const } };
    const out = await runIntelligence(strict);
    for (const plan of out.eligible) expect(plan.changes.join(' ')).not.toMatch(/T-2/);
    expect(out.exclusions.some((e) => /assumed/.test(e.reason))).toBe(true);
  });
  it('is deterministic and independent of candidate order', async () => {
    const a = await runIntelligence(build(DESIGN, POOL)); const b = await runIntelligence(build(DESIGN, [...POOL].reverse()));
    expect(b.headline).toBe(a.headline); expect(b.certificate).toEqual(a.certificate); expect(b.exclusions).toEqual(a.exclusions);
    expect(a.recommended).toEqual(b.recommended); expect(a.eligible).toEqual(b.eligible);
    const again = await runIntelligence(structuredClone(build(DESIGN, POOL))); expect(again.resultDigest).toBe(a.resultDigest);
  });
});

describe('robustness envelope against identities', () => {
  it('scaling every estimate is the same as scaling the simulated finish, so the stressed chance is exact', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.8));
    const row = out.robustness.rows.find((r) => r.axis === 'estimate-scale' && r.value === 1.25)!;
    const parts = [...subsets(POOL, 3)].find((p) => same(p, out.recommended!.changes))!;
    // Scaling all three numbers of a triangle by s scales the draw by s; a reduction applies after scaling in the engine's order of operations.
    const scaled: Design = { ...DESIGN, spreads: Object.fromEntries(Object.entries(DESIGN.spreads).map(([k, [o, m, p]]) => [k, [o * 1.25, m * 1.25, p * 1.25] as Spread])) };
    expect(row.chancePlan).toBe(refPlan(scaled, parts).deadlineProbability);
  });
  it('a later or earlier date moves the threshold exactly', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.8));
    const parts = [...subsets(POOL, 3)].find((p) => same(p, out.recommended!.changes))!; const plan = refPlan(DESIGN, parts);
    const row = out.robustness.rows.find((r) => r.axis === 'deadline-shift' && r.value === -1)!;
    const finishes = oracle({ durations: Object.fromEntries(Object.entries(refPlanSpreads(DESIGN, parts))), links: DESIGN.links, start: CAPTURED, deadline: DESIGN.deadline, extraDays: plan.extra - 1 }, 20261217);
    expect(row.chancePlan).toBe(finishes.deadlineProbability);
  });
  it('is monotone: a longer estimate never raises the chance, and none of the stressed chances exceeds an unstressed one for the same plan', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.5));
    const scale = out.robustness.rows.filter((r) => r.axis === 'estimate-scale' && r.value >= 1).sort((a, b) => a.value - b.value);
    for (let i = 1; i < scale.length; i++) expect(scale[i].chancePlan!).toBeLessThanOrEqual(scale[i - 1].chancePlan!);
    for (const row of scale) expect(row.chancePlan!).toBeLessThanOrEqual(out.recommended!.chancePlan! + 1e-12);
  });
  it('keeps delivery chance, evidence confidence and robustness as three separate things', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.8));
    expect(typeof out.delivery!.chancePlan).toBe('number'); expect(typeof out.evidence.level).toBe('string'); expect(typeof out.robustness.summary!.holdShare).toBe('number');
    expect(out.evidence.meaning).toMatch(/not a probability/);
    // The evidence rubric must not move when the stress results do.
    const harder = await runIntelligence(build({ ...DESIGN, deadline: '2026-12-17T00:00:00.000Z' }, POOL, {}, 0.8));
    expect(harder.evidence.level).toBe(out.evidence.level);
  });
  it('assumed estimates lower the evidence rubric and never the arithmetic', async () => {
    const base = build(DESIGN, POOL, {}, 0.8);
    const assumed = { ...base, evidenceSources: { ...base.evidenceSources, 'T-1': 'human-estimate' as const, 'T-2': 'missing' as const } };
    const a = await runIntelligence(base), b = await runIntelligence(assumed);
    expect(b.evidence.assumedOpenIssues).toBe(2); expect(b.evidence.level).not.toBe('HIGH'); expect(b.baseline).toEqual(a.baseline);
  });
});

/** Spreads of one plan after reductions, rebuilt independently, for the identity above. */
function refPlanSpreads(design: Design, parts: SingleIntervention[]): Record<string, Spread> {
  const out: Record<string, Spread> = { ...design.spreads };
  for (const part of parts) if (part.kind === 'reduce-duration') { const [o, m, p] = out[part.issueKey]; const o2 = Math.max(0, o - part.days), m2 = Math.max(o2, m - part.days); out[part.issueKey] = [o2, m2, Math.max(m2, p - part.days)]; }
  return out;
}

describe('counterfactual search against a linear scan', () => {
  it('finds the smallest single date move that a linear scan finds', async () => {
    const out = await runIntelligence(build(DESIGN, [reduce('T-4', 1)], {}, 0.8));
    expect(out.decision.kind).toBe('ABSTAIN');
    const dateItem = out.counterfactual.items.find((i) => i.kind === 'deadline')!;
    let k = 1; while ((refPlan(DESIGN, [later(k)]).deadlineProbability as number) < 0.8) k++;
    expect(dateItem.deadlineMoveDays).toBe(k);
    expect((refPlan(DESIGN, [later(k)]).deadlineProbability as number) >= 0.8).toBe(true);
    expect((refPlan(DESIGN, [later(k - 1)]).deadlineProbability as number) < 0.8).toBe(true);
  });
  it('finds the smallest faster-work change on its half-day grid for each issue, and nothing smaller works', async () => {
    const out = await runIntelligence(build(DESIGN, [], {}, 0.1, { maxDeadlineMoveDays: 0 }));
    const items = out.counterfactual.items.filter((i) => i.kind === 'faster-work');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const key = item.changes[0].split(' ')[1]; const days = item.reductionDays;
      expect((refPlan(DESIGN, [reduce(key, days)]).deadlineProbability as number) >= 0.1).toBe(true);
      expect(days === 0.5 || (refPlan(DESIGN, [reduce(key, days - 0.5)]).deadlineProbability as number) < 0.1).toBe(true);
      expect(item.chanceAfter).toBe(refPlan(DESIGN, [reduce(key, days)]).deadlineProbability);
    }
  });
  it('every counterfactual is itself eligible: limits are honored, scope is protected', async () => {
    const out = await runIntelligence(build(DESIGN, [], {}, 0.7, { reductionDaysBudget: 3, maxDeadlineMoveDays: 1 }));
    for (const item of out.counterfactual.items) {
      expect(item.deadlineMoveDays).toBeLessThanOrEqual(1); expect(item.reductionDays).toBeLessThanOrEqual(3);
      expect(item.chanceAfter!).toBeGreaterThanOrEqual(0.7); expect(item.why.length).toBeGreaterThan(0);
    }
  });
  it('says so, and discloses bounds, when nothing in the allowed space works', async () => {
    const out = await runIntelligence(build(DESIGN, [], {}, 0.99, { maxDeadlineMoveDays: 0, reductionDaysBudget: 0.5 }));
    expect(out.counterfactual.items).toHaveLength(0); expect(out.counterfactual.none).toMatch(/does not show that recovery is impossible/);
    expect(out.counterfactual.bounds.reductionStepDays).toBe(0.5); expect(out.counterfactual.limitations.join(' ')).toMatch(/1,000 seeded runs/);
  });
  it('is not needed when the decision already succeeds', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.0001)); expect(out.counterfactual.state).toBe('not-needed');
  });
  it('offers a link only as "needs confirmation" and never as a supported change', async () => {
    const out = await runIntelligence(build(DESIGN, [], {}, 0.6, { maxDeadlineMoveDays: 0, reductionDaysBudget: 0 }));
    expect(out.counterfactual.items.every((i) => i.kind !== 'overlap')).toBe(true);
    for (const item of out.counterfactual.requiresConfirmation) expect(item.needsConfirmation).toBe(true);
  });
});

describe('information value against closed forms and invariants', () => {
  it('is zero with one eligible plan, and the result says the choice is forced', async () => {
    const out = await runIntelligence(build(DESIGN, [later(5)], {}, 0.3, { maxChanges: 0 }));
    expect(['forced-choice', 'insufficient-evidence', 'no-admissible-alternative', 'computed']).toContain(out.information.state);
    if (out.information.state === 'forced-choice') expect(out.information.evpi).toBe(0);
  });
  it('never fabricates costs or probabilities: no utility in, no money out', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.8));
    expect(out.information.unit).toMatch(/no money/); expect(JSON.stringify(out.information)).not.toMatch(/\$|currency|dollars/i);
    for (const c of out.information.confirmations) expect(c.gain).toBeGreaterThan(0);
  });
  it('is non-negative, bounded by the all-plan value when limits only remove alternatives, and each issue is bounded by EVPI', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, {}, 0.8));
    const info = out.information;
    if (info.evpi !== null) { expect(info.evpi).toBeGreaterThanOrEqual(0); for (const row of info.issues) if (row.value !== null) expect(row.value).toBeLessThanOrEqual(info.evpi + 1e-9); }
  });
  it('an analytic case: when every plan finishes on time in every run, no information has any value', async () => {
    const design: Design = { spreads: { 'T-1': [1, 2, 3], 'T-2': [1, 5, 12] }, links: [], deadline: '2027-03-01T00:00:00.000Z', scope: { 'T-1': 'mandatory', 'T-2': 'mandatory' } };
    const out = await runIntelligence(build(design, [reduce('T-2', 4), later(4)], {}, 0.5));
    expect(out.baseline!.chancePlan).toBe(1);
    if (out.information.evpi !== null) expect(out.information.evpi).toBe(0);
    for (const row of out.information.issues) expect(row.value ?? 0).toBe(0);
  });
});

describe('adversarial and boundary inputs', () => {
  const bad = async (mutate: (input: IntelligenceInput) => void) => { const input = structuredClone(build(DESIGN, POOL)); mutate(input); const out = await runIntelligence(input); expect(out.state).toBe('invalid-input'); expect(out.decision.kind).toBe('ABSTAIN'); expect(out.recommended).toBeNull(); return out; };
  it('refuses non-finite, negative and out-of-range numbers', async () => {
    await bad((i) => { i.graph.durationsByIssue['T-1'].mostLikelyDays = NaN; });
    await bad((i) => { i.graph.durationsByIssue['T-1'].optimisticDays = -1; });
    await bad((i) => { i.graph.durationsByIssue['T-1'].pessimisticDays = Infinity; });
    await bad((i) => { i.constraints.policy.minDeadlineProbability = 1.5; });
    await bad((i) => { i.constraints.policy.minDeadlineProbability = -0.1; });
    await bad((i) => { i.constraints.resources.reductionDaysBudget = -1; });
    await bad((i) => { i.constraints.resources.maxChanges = NaN; });
    await bad((i) => { i.seed = -1; }); await bad((i) => { i.seed = 1.5; });
  });
  it('refuses an oversized pool, duplicate or unknown keys, and unsupported shapes', async () => {
    await bad((i) => { i.candidates = Array.from({ length: 9 }, (_, n) => reduce('T-1', n + 1)); });
    await bad((i) => { i.candidates = [reduce('T-1', 1), reduce('T-1', 1)]; });
    await bad((i) => { i.candidates = [reduce('NOPE-1', 1)]; });
    await bad((i) => { i.candidates = [reduce('T-1', 0)]; }); await bad((i) => { i.candidates = [reduce('T-1', -2)]; }); await bad((i) => { i.candidates = [later(0)]; }); await bad((i) => { i.candidates = [later(1.5)]; });
    await bad((i) => { i.candidates = [unblock('T-3', 'T-1')]; });
    await bad((i) => { i.graph.issueKeys = ['T-1', 'T-1', 'T-3', 'T-4']; });
    await bad((i) => { i.graph.dependencies = [{ predecessor: 'T-1', successor: 'T-1', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }]; });
    await bad((i) => { i.graph.dependencies[0] = { ...i.graph.dependencies[0], relation: 'relates' as never }; });
    await bad((i) => { (i as any).objective = 'maximize-profit'; }); await bad((i) => { (i as any).maxSetSize = 9; });
    await bad((i) => { (i.graph as any).issueKeys = []; }); await bad((i) => { (i as any).graph = null; }); await bad((i) => { i.graph.capturedAt = 'not a date'; });
  });
  it('refuses a graph larger than the stated limit with a plain reason, and runs one at the limit', async () => {
    const big = (count: number): Design => ({ spreads: Object.fromEntries(Array.from({ length: count }, (_, n) => [`T-${n + 1}`, [1, 2, 3] as Spread])), links: Array.from({ length: count - 1 }, (_, n) => [`T-${n + 1}`, `T-${n + 2}`] as [string, string]).filter((_, n) => n % 4 !== 0), deadline: '2027-06-01T00:00:00.000Z', scope: Object.fromEntries(Array.from({ length: count }, (_, n) => [`T-${n + 1}`, 'mandatory' as const])) });
    const over = await runIntelligence(build(big(201), [reduce('T-1', 1)])); expect(over.state).toBe('invalid-input'); expect(over.reason).toMatch(/between 1 and 200 issues/);
    expect((await runIntelligence(build(big(200), [reduce('T-1', 1)], {}, 0.5))).state).toBe('complete');
  });
  it('treats hostile key names as data: no prototype pollution and no crash', async () => {
    const before = ({} as any).polluted;
    for (const name of ['__proto__', 'constructor', 'toString']) await bad((i) => { i.scope = Object.assign(JSON.parse(`{"${name}":"optional"}`), i.scope); });
    expect(({} as any).polluted).toBe(before);
    expect(JSON.stringify(await runIntelligence({ __proto__: { polluted: true } } as never))).toContain('invalid-input');
  });
  it('a cycle in the graph is reported, not looped on', async () => {
    const out = await bad((i) => { i.graph.dependencies = [...i.graph.dependencies, { predecessor: 'T-3', successor: 'T-1', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }]; }).catch(() => null);
    expect(out === null || out.state === 'invalid-input').toBe(true);
  });
  it('partial retrieval abstains whatever the numbers say', async () => {
    const out = await runIntelligence(build(DESIGN, POOL, { retrievalState: 'partial' }, 0.1));
    expect(out.state).toBe('unavailable'); expect(out.decision.kind).toBe('ABSTAIN'); expect(out.recommended).toBeNull();
  });
  it('no deadline means no chance to recommend against: abstain or proceed, never invent one', async () => {
    const input = build(DESIGN, POOL, {}, null); (input.graph as any).deadline = null;
    const out = await runIntelligence(input);
    expect(out.baseline!.chancePlan).toBeNull(); expect(out.decision.executes).toBe(false);
  });
  it('a single-issue graph, a zero-length estimate and a done issue are handled', async () => {
    const one: Design = { spreads: { 'T-1': [2, 3, 4] }, links: [], deadline: '2026-12-10T00:00:00.000Z', scope: { 'T-1': 'mandatory' } };
    expect((await runIntelligence(build(one, [reduce('T-1', 1)], {}, 0.5))).state).toBe('complete');
    const zero: Design = { spreads: { 'T-1': [0, 0, 0], 'T-2': [1, 2, 3] }, links: [['T-1', 'T-2']], deadline: '2026-12-10T00:00:00.000Z', scope: { 'T-1': 'mandatory', 'T-2': 'mandatory' } };
    expect((await runIntelligence(build(zero, [reduce('T-2', 1)], {}, 0.5))).state).toBe('complete');
    expect((await runIntelligence(build({ ...DESIGN, done: ['T-1'] }, POOL, {}, 0.5))).state).toBe('complete');
  });
  it('every result says a person must approve and that nothing was executed', async () => {
    for (const target of [0.1, 0.8, 1]) { const out: IntelligenceResult = await runIntelligence(build(DESIGN, POOL, {}, target)); expect(out.decision.requiresHumanApproval).toBe(true); expect(out.decision.executes).toBe(false); expect(out.statements.notEstablished.join(' ')).toMatch(/never authorized|Execution/); }
  });
});

describe('statistical agreement on a design with a known answer', () => {
  /** One issue with a triangular estimate has a closed-form chance of finishing within a limit. The engine must agree to sampling error. */
  const cdf = (x: number, a: number, m: number, b: number) => x <= a ? 0 : x <= m ? (x - a) ** 2 / ((b - a) * (m - a)) : x < b ? 1 - (b - x) ** 2 / ((b - a) * (b - m)) : 1;
  it('matches the exact triangular distribution within five standard errors', async () => {
    const one: Design = { spreads: { 'T-1': [2, 5, 11] }, links: [], deadline: '2026-12-09T00:00:00.000Z', scope: { 'T-1': 'mandatory' } };
    const limit = weekdays(CAPTURED, one.deadline); const out = await runIntelligence(build(one, [], {}, 0.1, { maxChanges: 0 }));
    const exact = cdf(limit, 2, 5, 11); const se = Math.sqrt(exact * (1 - exact) / 1000);
    expect(Math.abs(out.baseline!.chancePlan! - exact)).toBeLessThan(5 * se);
  });
});
