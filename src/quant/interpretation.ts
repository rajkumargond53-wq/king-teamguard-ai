/**
 * One reading of a recovery search, shared by every place that gives advice.
 *
 * Release Rescue, the decision brief, the verdict, the decision pack and Rovo all
 * call `interpretDecision`. Each used to decide for itself whether a plan counts as
 * a recommendation, and they disagreed when no deadline was set, or when the
 * current plan was already good enough.
 *
 * Nothing is calculated here. The engine has already simulated every plan and the
 * overlap gate has already chosen which one may be recommended. This file only
 * answers: given that choice, should anyone act on it?
 */
export const INTERPRETATION_VERSION = 'king-interpretation.1.0.0';

export type Standing =
  /** No recovery search has run. */ | 'not-searched'
  /** A tested change should be reviewed. */ | 'plan'
  /** The current plan already reaches the required chance. */ | 'target-met'
  /** A change fits the limits but improves nothing. */ | 'no-benefit'
  /** The optimizer ranked the current plan first. */ | 'keep-current'
  /** A change would qualify, but an overlap has no recorded reason. */ | 'confirm-overlap'
  /** No tested change meets the limits. */ | 'none-qualifies';

type TestedPlan = { id: string; outcome: { p80Days: number; deadlineProbability: number | null }; originalDeadlineProbability?: number | null };
export interface InterpretationInput {
  deadline: string | null;
  /** The required chance the SEARCH used, from 0 to 1. */
  target: number | null;
  /** Every simulated plan, single and combined, including the one with id "baseline". */
  plans: TestedPlan[];
  /** What the engine and the overlap gate chose. */
  recommendedId: string | null; combinedId: string | null; heldBackId: string | null;
}
export interface Interpretation {
  algorithmVersion: string; standing: Standing;
  /** The plan to review. Null unless `standing` is "plan". */
  planId: string | null;
  /** An improvement that exists although no change is needed. Information only. */
  optionalPlanId: string | null;
  heldBackPlanId: string | null;
  /** Without a deadline there is no chance to compare, only a finish time. */
  comparedBy: 'deadline-chance' | 'finish-time';
  title: string; reason: string;
  /** What the comparison leaves out. Null when a deadline and a required chance exist. */
  note: string | null;
}

/** Tiny floating point differences are not an improvement. */
const EPSILON = 1e-9;
const improves = (plan: TestedPlan, baseline: TestedPlan) => {
  const before = baseline.outcome.deadlineProbability; const after = plan.outcome.deadlineProbability;
  return (before !== null && after !== null && after - before > EPSILON) || baseline.outcome.p80Days - plan.outcome.p80Days > EPSILON;
};

export function interpretDecision({ deadline, target, plans, recommendedId, combinedId, heldBackId }: InterpretationInput): Interpretation {
  const find = (id: string | null) => id === null || id === 'baseline' ? null : plans.find((plan) => plan.id === id) ?? null;
  const baseline = plans.find((plan) => plan.id === 'baseline') ?? null;
  // A required chance means nothing without a date to meet.
  const limit = deadline === null ? null : target;
  const note = deadline === null ? 'No deadline is set, so plans are compared by finish time and no chance of meeting a date is given.'
    : target === null ? 'No required chance is set, so this compares tested changes. It is not a policy result.' : null;
  const result = (standing: Standing, title: string, reason: string, more: Partial<Interpretation> = {}): Interpretation => ({
    algorithmVersion: INTERPRETATION_VERSION, standing, planId: null, optionalPlanId: null, heldBackPlanId: null,
    comparedBy: deadline === null ? 'finish-time' : 'deadline-chance', title, reason, note, ...more,
  });
  if (!baseline) return result('not-searched', 'Compare recovery options', 'No change has been tested yet, so there is no recommendation.');

  const chosen = find(combinedId) ?? find(recommendedId); const held = find(heldBackId);
  const current = baseline.outcome.deadlineProbability;
  if (limit !== null && current !== null && current >= limit) {
    const extra = chosen && improves(chosen, baseline) ? chosen.id : null;
    return result('target-met', 'Keep the current plan', `The current plan already reaches the required ${percentText(limit)}, so no change is needed.`, { optionalPlanId: extra });
  }
  if (chosen) return improves(chosen, baseline)
    ? result('plan', 'Recommended for review', deadline === null ? 'Your limits allow this tested change, and it ranks first by finish time.'
      : (chosen.outcome.deadlineProbability ?? 0) - (current ?? 0) > EPSILON ? 'This tested change meets your limits.'
        : 'This tested change finishes sooner. It does not raise the chance of meeting the deadline.', { planId: chosen.id, heldBackPlanId: held?.id ?? null })
    : result('no-benefit', 'Keep the current plan', 'The change that fits your limits improves neither the chance nor the finish, so it is not recommended.');
  if (held && improves(held, baseline)) return result('confirm-overlap', 'A plan meets your limits, but an overlap is not confirmed', 'Nobody has recorded why the work can overlap, so this plan is not recommended.', { heldBackPlanId: held.id });
  if (recommendedId === 'baseline') return result('keep-current', 'Keep the current plan', 'No tested change ranks above the current plan under your limits.');
  return result('none-qualifies', 'No tested change meets your limits', 'No tested change meets your limits, so none is recommended.');
}

/* Percentages ------------------------------------------------------------- */

/** "99.9" becomes 0.999. Plain division gives 0.9990000000000001, which a 99.9% plan misses. */
export const shareFromPercent = (percent: number): number => Number((percent / 100).toPrecision(15));
/** 0.07 becomes 7, not 7.000000000000001. */
export const percentFromShare = (share: number): number => Number((share * 100).toPrecision(15));
/**
 * A limit with every digit that a person typed: at least one decimal, at most four.
 * Rounding 80.05% to 80.1% would make a plan at 80.1% look like an exact match.
 */
export const percentText = (share: number): string => {
  const value = percentFromShare(share); const short = value.toFixed(1);
  return `${Number(short) === value ? short : Number(value.toFixed(4))}%`;
};

/* Descriptions ------------------------------------------------------------ */

const days = (value: number) => `${value} ${value === 1 ? 'day' : 'days'}`;
/** The parts of a change that its description needs. Engine changes carry more. */
export type DescribedChange =
  | { kind: 'reduce-duration' | 'resource-reallocation'; issueKey: string; days: number; rationale?: string }
  | { kind: 'unblock-dependency'; predecessor: string; successor: string; rationale?: string }
  | { kind: 'adjust-deadline'; businessDays: number; rationale?: string }
  | { kind: 'defer-scope'; issueKeys: string[]; rationale?: string };
type Change = DescribedChange | { kind: 'combined'; interventions: DescribedChange[]; rationale?: string } | null;
/** How many separate things a plan asks the team to do. */
export const changeCount = (change: Change): number => !change ? 0 : change.kind === 'combined' ? change.interventions.length : 1;

/** The same words for a change everywhere, so Rovo and the dashboard name it alike. */
export function describeIntervention(change: Change): { label: string; tradeOff: string } {
  if (change?.kind === 'combined') {
    const parts = change.interventions.map(describeIntervention);
    return { label: parts.map(({ label }, index) => index ? label[0].toLowerCase() + label.slice(1) : label).join(', and '), tradeOff: [...new Set(parts.map(({ tradeOff }) => tradeOff))].join(' ') };
  }
  switch (change?.kind) {
    case 'reduce-duration': return { label: `Finish ${change.issueKey} ${days(change.days)} sooner`, tradeOff: 'The owner must confirm the shorter duration is achievable.' };
    case 'unblock-dependency': return { label: `Start ${change.successor} without waiting for ${change.predecessor}`, tradeOff: 'Overlapping work can cause rework. Both teams must confirm it.' };
    case 'adjust-deadline': return { label: `Move the deadline by ${days(change.businessDays)}`, tradeOff: 'The work does not finish sooner. Stakeholders must accept a later date.' };
    case 'defer-scope': return { label: `Defer ${change.issueKeys.join(', ')}`, tradeOff: 'The deferred work ships later.' };
    case 'resource-reallocation': return { label: `Move capacity to ${change.issueKey}`, tradeOff: 'The capacity must come from other work.' };
    default: return { label: 'Keep the current plan', tradeOff: '' };
  }
}

/** Business days a change moves the deadline. Zero means the date stays. */
export const deadlineMove = (change: Change): number => !change ? 0 : change.kind === 'adjust-deadline' ? change.businessDays : change.kind === 'combined' ? change.interventions.reduce((sum, part) => sum + deadlineMove(part), 0) : 0;
