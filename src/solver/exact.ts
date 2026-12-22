/**
 * Exact arithmetic and an independent evaluator for the solver's encoding.
 *
 * Z3 reasons over exact rationals. To check a witness without trusting Z3, this file
 * evaluates a rule on rationals held as pairs of BigInts. It shares no code with Z3
 * or with the production evaluator, which uses IEEE doubles.
 */
import { FACTS, type Condition, type FactName, type Rule } from '../quant/symbolic.js';
import { decimal } from './smt';

export interface Q { n: bigint; d: bigint }
const gcd = (a: bigint, b: bigint): bigint => b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b);
export const q = (n: bigint, d: bigint = 1n): Q => { if (d === 0n) throw new RangeError('Division by zero.'); if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d) || 1n; return { n: n / g, d: d / g }; };
export const add = (a: Q, b: Q) => q(a.n * b.d + b.n * a.d, a.d * b.d);
export const cmp = (a: Q, b: Q): number => { const left = a.n * b.d; const right = b.n * a.d; return left < right ? -1 : left > right ? 1 : 0; };
export const show = (a: Q) => a.d === 1n ? String(a.n) : `${a.n}/${a.d}`;

/** Reads "3", "-1/2", "0.25" or "(- 0.25)". Anything else is refused, never guessed. */
export function parseQ(text: string): Q | null {
  const flat = text.trim(); const negative = /^\(- (.+)\)$/.exec(flat); if (negative) { const inner = parseQ(negative[1]); return inner && q(-inner.n, inner.d); }
  let m = /^(-?\d{1,40})\/(\d{1,40})$/.exec(flat); if (m && BigInt(m[2]) !== 0n) return q(BigInt(m[1]), BigInt(m[2]));
  m = /^(-?)(\d{1,40})(?:\.(\d{1,40}))?$/.exec(flat); if (!m) return null;
  const fraction = m[3] ?? ''; const n = BigInt(m[2] + fraction) * (m[1] ? -1n : 1n); return q(n, 10n ** BigInt(fraction.length));
}
/** The exact value the encoder gives a double. */
export const exactOf = (value: number): Q => parseQ(decimal(value))!;

export type Value = Q | boolean;
const compare = (op: string, a: Q, b: Q): boolean => { const c = cmp(a, b); return op === 'gte' ? c >= 0 : op === 'lte' ? c <= 0 : op === 'gt' ? c > 0 : op === 'lt' ? c < 0 : c === 0; };

/** Classical truth of a condition on a complete assignment. Null when a fact is missing or ill-typed. */
export function holds(condition: Condition, facts: Record<string, Value>): boolean | null {
  if (condition.op === 'not') { const inner = holds(condition.of, facts); return inner === null ? null : !inner; }
  if (condition.op === 'all' || condition.op === 'any') {
    const parts = condition.of.map((item) => holds(item, facts)); if (parts.includes(null)) return null;
    return condition.op === 'all' ? parts.every(Boolean) : parts.some(Boolean);
  }
  const seen = facts[condition.fact]; const kind = (FACTS[condition.fact] as { kind: string }).kind;
  if (seen === undefined) return null;
  if (kind === 'flag') return typeof seen === 'boolean' ? (condition.value === seen) : null;
  if (typeof seen === 'boolean' || typeof condition.value !== 'number') return null;
  return compare(condition.op, seen, exactOf(condition.value));
}
/** A rule is met on an assignment when it does not apply or its requirement holds. */
export function guardedHolds(rule: Rule, facts: Record<string, Value>): boolean | null {
  const applies = rule.when ? holds(rule.when, facts) : true; if (applies === null) return null;
  return applies ? holds(rule.require, facts) : true;
}
export function appliesTo(rule: Rule, facts: Record<string, Value>): boolean | null { return rule.when ? holds(rule.when, facts) : true; }

/** Reads a model into typed values and checks the domain of every fact. Returns a reason when it is not a valid assignment. */
export function readAssignment(model: Record<string, string>): { facts: Record<string, Value>; problem: string | null } {
  const facts: Record<string, Value> = {};
  for (const [name, text] of Object.entries(model)) {
    const info = FACTS[name as FactName] as { kind: string; whole?: boolean } | undefined; if (!info) continue;
    if (info.kind === 'flag') { if (text !== 'true' && text !== 'false') return { facts, problem: `${name} is not a flag.` }; facts[name] = text === 'true'; continue; }
    const value = parseQ(text); if (!value) return { facts, problem: `${name} is not a number.` };
    if (value.n < 0n) return { facts, problem: `${name} is negative.` };
    if (info.kind === 'share' && cmp(value, q(1n)) > 0) return { facts, problem: `${name} is above 1.` };
    if (info.whole && value.d !== 1n) return { facts, problem: `${name} is not a whole number.` };
    facts[name] = value;
  }
  return { facts, problem: null };
}
