/**
 * A short form of the policy review for the way from the server to the page.
 *
 * Every plan is checked against the same rules in the same order. The long form
 * repeats the rule, policy, version and stage for every plan, and that doubled the
 * size of a response. Here the rules are sent once, and each plan has one letter
 * per rule. Nothing is lost: unpacking gives back the same review, with the same digests.
 */
import { conclude, FACTS, MANDATORY_POLICY, orderedRules, type FactName, type Facts, type Outcome, type TraceEntry } from './symbolic.js';
import type { PlanReview, PolicyReview } from './policy-review';

export const PACK_FORMAT = 'king-review.1';
export interface PackedReview extends Omit<PolicyReview, 'plans'> {
  format: typeof PACK_FORMAT;
  /** Always empty. A page that was opened before this form existed reads it, finds no checked plan and withholds all of them. */
  plans: [];
  /** One entry per plan, in one shared order. */
  ids: string[]; digests: string[]; traces: string[];
  /** One list per fact. `same` holds the facts with one value for every plan. */
  facts: { same: Facts; each: Partial<Record<FactName, unknown[]>> };
}

type Result = Pick<TraceEntry, 'applies' | 'outcome'>;
// A small letter means that it is not known whether the rule applies.
const LETTERS: Record<string, Result> = {
  S: { applies: true, outcome: 'SATISFIED' }, V: { applies: true, outcome: 'VIOLATED' }, U: { applies: true, outcome: 'UNKNOWN' }, C: { applies: true, outcome: 'CONFLICT' },
  '-': { applies: false, outcome: null }, u: { applies: null, outcome: 'UNKNOWN' }, c: { applies: null, outcome: 'CONFLICT' },
};
const letterOf = ({ applies, outcome }: { applies: boolean | null; outcome: Outcome | null }) => Object.keys(LETTERS).find((key) => LETTERS[key].applies === applies && LETTERS[key].outcome === outcome)!;

export function packReview({ plans, ...review }: PolicyReview): PackedReview {
  const names = (Object.keys(FACTS) as FactName[]).filter((name) => plans.some((plan) => Object.hasOwn(plan.facts, name))); const facts: PackedReview['facts'] = { same: {}, each: {} };
  for (const name of names) {
    const values = plans.map((plan) => plan.facts[name] ?? null); const [first] = values;
    if (values.every((value) => value === first)) facts.same[name] = first; else facts.each[name] = values;
  }
  return { format: PACK_FORMAT, ...review, plans: [], ids: plans.map((plan) => plan.id), digests: plans.map((plan) => plan.digest), traces: plans.map((plan) => plan.trace.map(letterOf).join('')), facts };
}

/**
 * Gives back the full review. A review in the earlier long form is returned as it is,
 * and a result without one stays without one. A form that cannot be read is different:
 * it must not look like "no review", so it withholds every plan.
 */
export function unpackReview(value: unknown): PolicyReview | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'object' && !Object.hasOwn(value, 'format') && Array.isArray((value as PolicyReview).plans)) return value as PolicyReview;
  try {
    const { format, plans: _none, ids, digests, traces, facts, ...review } = value as PackedReview;
    const rules = orderedRules(review.policies).length; const columns = Object.entries(facts.each) as Array<[FactName, any[]]>;
    const sound = format === PACK_FORMAT && Array.isArray(ids) && new Set(ids).size === ids.length && ids.every((id) => typeof id === 'string')
      && digests.length === ids.length && digests.every((digest) => /^[0-9a-f]{64}$/.test(digest)) && /^[0-9a-f]{64}$/.test(review.digest) && Array.isArray(review.problems) && Array.isArray(review.report.conflicts) && Array.isArray(review.report.undecided)
      && traces.length === ids.length && traces.every((trace) => trace.length === rules && [...trace].every((letter) => Object.hasOwn(LETTERS, letter))) && columns.every(([, values]) => values.length === ids.length);
    if (!sound) throw new Error('unreadable');
    const plans = ids.map((id, index): PlanReview => {
      const own = { ...facts.same, ...Object.fromEntries(columns.map(([name, values]) => [name, values[index]])) } as Facts;
      return { id, facts: own, ...conclude(review, [...traces[index]].map((letter) => LETTERS[letter])), digest: digests[index] };
    });
    return { ...review, plans };
  } catch {
    return { algorithmVersion: 'unreadable', policies: [MANDATORY_POLICY], problems: [{ code: 'malformed', at: 'review', message: 'The policy check could not be read.' }], report: { conflicts: [], undecided: [] }, plans: [], digest: '' };
  }
}
