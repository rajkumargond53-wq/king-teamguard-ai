/**
 * Counterfactual decision intelligence.
 *
 * When a decision is unsuccessful, which is the smallest change that would make it eligible and successful?
 *
 * "Smallest" has a fixed meaning here, in this order: fewest changes, then the smallest move of the date, then the
 * least faster work, then the least deferred scope. A change counts only if it is supported: it names issues in the
 * evidence, respects the declared limits, and keeps mandatory scope. A shorter duration is a "what if the team could do this"
 * case: the model can say what it would change, only a person can say whether it is possible.
 *
 * The search is bounded and exact on its lattice, and it says so. See COUNTERFACTUAL_BOUNDS and the limitations in the result.
 */
import type { CriticalityResult } from './criticality.js';
import { judgePlans, round, samplingHalfWidth, type IntelligenceInput, type Kernel, type PlanEval } from './intel-kernel.js';
import type { SingleIntervention } from './phase4a.js';

export const COUNTERFACTUAL_VERSION = 'king-counterfactual.1.0.0';
export const COUNTERFACTUAL_BOUNDS = {
  reductionStepDays: 0.5, reductionMaxDays: 20, pairStepDays: 1, pairMaxDays: 8,
  deadlineMaxBusinessDays: 30, pairDeadlineMaxBusinessDays: 5,
  screenedIssues: 6, deferredSetMax: 2, optionalIssuesConsidered: 6, linksConsidered: 6, maxChangesInOneAnswer: 2,
} as const;

export interface CounterfactualItem {
  id: string; kind: 'deadline' | 'faster-work' | 'defer-scope' | 'overlap' | 'faster-work-pair' | 'faster-work-and-deadline';
  changes: string[]; changeCount: number; deadlineMoveDays: number; reductionDays: number; deferredCount: number;
  chanceBefore: number | null; chanceAfter: number | null; marginOverTarget: number | null; samplingHalfWidth: number | null;
  why: string[]; needsConfirmation: boolean;
}
export interface CounterfactualResult {
  state: 'computed' | 'not-needed' | 'not-applicable';
  algorithmVersion: string; reason: string | null;
  target: number | null; baselineChance: number | null;
  items: CounterfactualItem[]; requiresConfirmation: CounterfactualItem[];
  /** Set when the search found nothing: why, and what that does and does not prove. */
  none: string | null;
  bounds: typeof COUNTERFACTUAL_BOUNDS; evaluations: number; limitations: string[];
}

const LIMITATIONS = [
  'The answer is the smallest change on a fixed grid of sizes (half a day for one change, one day for two, whole business days for the date). A smaller change between grid points is not searched.',
  'Chances are estimated from 1,000 seeded runs. A plan that clears the required chance by less than the sampling margin shown may not clear it in a larger run.',
  'Two changes are searched only when no single change is enough. Three or more changes are not searched here.',
  'Only the changes you allowed are considered: faster work on issues with usable estimates, deferral of issues you marked optional, a later date within your limit, and links with a recorded reason. Other ways to recover are not considered, so "nothing found" never means "impossible".',
  'A shorter duration is a hypothesis. TeamGuard cannot know that the work can be done faster. The team must confirm each change.',
];

export async function runCounterfactual(input: IntelligenceInput, kernel: Kernel, baseline: PlanEval, criticality: CriticalityResult): Promise<CounterfactualResult> {
  const target = input.constraints.policy.minDeadlineProbability; const bounds = COUNTERFACTUAL_BOUNDS;
  const base = (state: CounterfactualResult['state'], reason: string): CounterfactualResult => ({ state, algorithmVersion: COUNTERFACTUAL_VERSION, reason, target, baselineChance: baseline.chancePlan, items: [], requiresConfirmation: [], none: null, bounds, evaluations: 0, limitations: LIMITATIONS });
  if (target === null) return base('not-applicable', 'No required chance was set, so no decision counts as unsuccessful.');
  if (baseline.chancePlan === null) return base('not-applicable', 'There is no deadline, so no schedule change can be judged against one.');
  if (input.retrievalState !== 'complete') return base('not-applicable', 'The Jira evidence is partial. A schedule change cannot repair that.');
  const { judged: [first] } = await judgePlans([baseline], input);
  if (first.eligible && baseline.chancePlan >= target) return base('not-needed', 'The decision is already successful: the plan as it stands is eligible and meets the required chance.');
  if (baseline.chancePlan >= target) return base('not-applicable', `The chance is already enough. The plan is held back by something a schedule change cannot fix: ${first.reasons.join(' ') || 'a policy rule'}`);
  const { resources } = input.constraints;
  if (resources.maxChanges === 0) return { ...base('computed', null as unknown as string), reason: null, none: 'Your limits allow no change at all, so nothing can be searched.' };

  const done = new Set(input.graph.doneKeys); const sources = input.evidenceSources;
  const usable = (key: string) => !done.has(key) && input.graph.durationsByIssue[key].mostLikelyDays > 0 && (!input.constraints.evidence.requireMeasuredEstimates || sources[key] === 'jira-original-estimate');
  const crit = new Map(criticality.state === 'computed' ? criticality.items.map((item) => [item.issueKey, item.criticalityIndex] as const) : []);
  let evaluations = 0; let counter = 0;
  const run = (parts: SingleIntervention[]): PlanEval => { evaluations += 1; return kernel.evaluate(parts, `cf-${String(++counter).padStart(4, '0')}`); };
  const meets = (plan: PlanEval) => plan.refused === null && plan.chancePlan !== null && plan.chancePlan >= target;
  const reduce = (issueKey: string, days: number): SingleIntervention => ({ kind: 'reduce-duration', issueKey, days, rationale: 'Modeled change. The people doing the work must confirm it is possible.' });
  const move = (businessDays: number): SingleIntervention => ({ kind: 'adjust-deadline', businessDays, rationale: 'Modeled change.' });
  const budget = resources.reductionDaysBudget; const cap = (key: string, limit: number) => Math.min(limit, input.graph.durationsByIssue[key].mostLikelyDays, budget ?? limit);
  const dateLimit = Math.min(bounds.deadlineMaxBusinessDays, resources.maxDeadlineMoveDays ?? bounds.deadlineMaxBusinessDays);
  const lattice = (max: number, step: number) => Math.floor(max / step + 1e-9);
  /** Smallest k in 1..count with predicate(k) true, assuming the predicate never goes from true to false as k grows. */
  const smallest = (count: number, test: (k: number) => boolean): number | null => {
    if (count < 1 || !test(count)) return null; let low = 1; let high = count;
    while (low < high) { const mid = Math.floor((low + high) / 2); if (test(mid)) high = mid; else low = mid + 1; }
    return low;
  };

  const found: PlanEval[] = []; const needConfirm: PlanEval[] = [];
  // 1. A later date.
  if (resources.maxDeadlineMoveDays !== 0 && dateLimit >= 1) {
    const days = smallest(dateLimit, (k) => meets(run([move(k)]))); if (days !== null) found.push(run([move(days)]));
  }
  // 2. Faster work on one issue. Screen first: the issues that help most when two days are taken off.
  const candidatesIssues = input.graph.issueKeys.filter(usable);
  const screened = candidatesIssues.map((key) => ({ key, chance: run([reduce(key, cap(key, 2))]).chancePlan ?? 0 }))
    .sort((a, b) => b.chance - a.chance || (crit.get(b.key) ?? 0) - (crit.get(a.key) ?? 0) || (a.key < b.key ? -1 : 1)).slice(0, bounds.screenedIssues).map((item) => item.key);
  for (const key of screened) {
    const top = lattice(cap(key, bounds.reductionMaxDays), bounds.reductionStepDays);
    const k = smallest(top, (step) => meets(run([reduce(key, step * bounds.reductionStepDays)]))); if (k !== null) found.push(run([reduce(key, k * bounds.reductionStepDays)]));
  }
  // 3. Deferring issues marked optional.
  const optional = input.graph.issueKeys.filter((key) => input.scope[key] === 'optional' && !done.has(key)).slice(0, bounds.optionalIssuesConsidered);
  const defers: string[][] = [...optional.map((key) => [key]), ...optional.flatMap((a, i) => optional.slice(i + 1).map((b) => [a, b]))].slice(0, 21);
  for (const keys of defers) { const plan = run([{ kind: 'defer-scope', issueKeys: keys, rationale: 'Modeled change.' }]); if (plan.refused === null && meets(plan)) found.push(plan); }
  // 4. Letting a link overlap. It is supported only with a recorded reason.
  const links = input.graph.dependencies.filter((edge) => !done.has(edge.predecessor) && !done.has(edge.successor)).sort((a, b) => (crit.get(b.successor) ?? 0) + (crit.get(b.predecessor) ?? 0) - (crit.get(a.successor) ?? 0) - (crit.get(a.predecessor) ?? 0) || (`${a.predecessor} ${a.successor}` < `${b.predecessor} ${b.successor}` ? -1 : 1)).slice(0, bounds.linksConsidered);
  for (const edge of links) { const plan = run([{ kind: 'unblock-dependency', predecessor: edge.predecessor, successor: edge.successor, rationale: 'Modeled change.' }]); if (meets(plan)) found.push(plan); }

  // Two changes, only when no single change is enough.
  const singles = await judgePlans(found, input); const supportedSingles = singles.judged.filter((item) => item.eligible);
  if (!supportedSingles.length && (resources.maxChanges ?? 2) >= 2) {
    const pairKeys = screened;
    for (let i = 0; i < pairKeys.length; i++) for (let j = i + 1; j < pairKeys.length; j++) {
      const [a, b] = [pairKeys[i], pairKeys[j]]; const top = (key: string) => lattice(cap(key, bounds.pairMaxDays), bounds.pairStepDays);
      let best: { x: number; y: number } | null = null;
      for (let x = 1; x <= top(a); x++) {
        const y = smallest(top(b), (step) => meets(run([reduce(a, x * bounds.pairStepDays), reduce(b, step * bounds.pairStepDays)])));
        if (y !== null && (!best || x + y < best.x + best.y || (x + y === best.x + best.y && Math.max(x, y) < Math.max(best.x, best.y)))) best = { x, y };
      }
      if (best) { const plan = run([reduce(a, best.x * bounds.pairStepDays), reduce(b, best.y * bounds.pairStepDays)]); if (budget === null || plan.reductionDays <= budget) found.push(plan); }
    }
    if (resources.maxDeadlineMoveDays !== 0) for (const key of screened) for (let d = 1; d <= Math.min(dateLimit, bounds.pairDeadlineMaxBusinessDays); d++) {
      const top = lattice(cap(key, bounds.reductionMaxDays), bounds.reductionStepDays);
      const k = smallest(top, (step) => meets(run([reduce(key, step * bounds.reductionStepDays), move(d)])));
      if (k !== null) { found.push(run([reduce(key, k * bounds.reductionStepDays), move(d)])); break; }
    }
  }

  const unique = new Map<string, PlanEval>(); for (const plan of found) unique.set(plan.label, plan); const candidates = [...unique.values()];
  const all = await judgePlans(candidates, input);
  const itemOf = (plan: PlanEval, needsConfirmation: boolean): CounterfactualItem => {
    const kind: CounterfactualItem['kind'] = plan.changeCount === 2 ? (plan.deadlineMoveDays > 0 ? 'faster-work-and-deadline' : 'faster-work-pair') : plan.deadlineMoveDays > 0 ? 'deadline' : plan.deferredCount > 0 ? 'defer-scope' : plan.parts[0]?.kind === 'unblock-dependency' ? 'overlap' : 'faster-work';
    const why: string[] = [];
    for (const part of plan.parts) {
      if (part.kind === 'reduce-duration') why.push(`${part.issueKey} is on the longest path in ${Math.round((crit.get(part.issueKey) ?? 0) * 100)}% of the simulated runs, so time taken off it moves the finish.`, `Its estimate is ${sources[part.issueKey] === 'jira-original-estimate' ? 'taken from Jira' : 'an assumption'}.`);
      else if (part.kind === 'adjust-deadline') why.push(`The model finishes in a median of ${Math.round(baseline.p50Days * 10) / 10} business days and 80% of runs by ${Math.round(baseline.p80Days * 10) / 10}. A later date gives the same schedule more room. It finishes no work sooner.`);
      else if (part.kind === 'defer-scope') why.push(`Deferring ${part.issueKeys.join(', ')} (and anything that depends on it) removes that work from the schedule. You marked it optional.`);
      else if (part.kind === 'unblock-dependency') why.push(`${part.successor} would not wait for ${part.predecessor}. The link carries critical-path weight (${Math.round((crit.get(part.predecessor) ?? 0) * 100)}% and ${Math.round((crit.get(part.successor) ?? 0) * 100)}%).`);
    }
    return { id: plan.id, kind, changes: plan.changes, changeCount: plan.changeCount, deadlineMoveDays: plan.deadlineMoveDays, reductionDays: plan.reductionDays, deferredCount: plan.deferredCount, chanceBefore: baseline.chancePlan, chanceAfter: plan.chancePlan, marginOverTarget: plan.chancePlan === null ? null : round(plan.chancePlan - target), samplingHalfWidth: plan.chancePlan === null ? null : round(samplingHalfWidth(plan.chancePlan)), why: [...new Set(why)], needsConfirmation };
  };
  const order = (a: CounterfactualItem, b: CounterfactualItem) => a.changeCount - b.changeCount || a.deadlineMoveDays - b.deadlineMoveDays || a.reductionDays - b.reductionDays || a.deferredCount - b.deferredCount || (a.changes.join() < b.changes.join() ? -1 : 1);
  const items = all.judged.filter((item) => item.eligible).map((item) => itemOf(item.plan, false)).sort(order).slice(0, 5);
  // A plan held back only because a link has no recorded reason is shown apart. It is not supported yet.
  const waiting = all.judged.filter((item) => !item.eligible && item.needsConfirmation && item.reasons.length === 0).map((item) => itemOf(item.plan, true)).sort(order).slice(0, 3);
  const none = items.length ? null : waiting.length ? 'No supported change was found. One change would work if a person recorded why a link can overlap (shown below).' : 'No change inside the searched grid and your limits reaches the required chance. This does not show that recovery is impossible.';
  needConfirm.length = 0;
  return { state: 'computed', algorithmVersion: COUNTERFACTUAL_VERSION, reason: null, target, baselineChance: baseline.chancePlan, items, requiresConfirmation: waiting, none, bounds, evaluations, limitations: LIMITATIONS };
}
