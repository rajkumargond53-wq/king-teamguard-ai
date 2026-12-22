import { expect } from 'vitest';
/**
 * Independent numerical oracle for tests. It shares no code with the engine:
 * a schedule is the longest chain found by recursion, dates are walked one day
 * at a time, and the random stream is written out again from its definition.
 */
export type Spread = [optimistic: number, likely: number, pessimistic: number];
export type OraclePlan = { durations: Record<string, Spread>; links: Array<[string, string]>; start: string; deadline: string | null; extraDays?: number };

function draw(seed: number, key: string, run: number): number {
  let hash = (seed ^ run) >>> 0;
  for (let index = 0; index < key.length; index++) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619) >>> 0;
  const state = (hash + 1831565813) >>> 0;
  let mixed = Math.imul(state ^ (state >>> 15), state | 1);
  mixed = (mixed ^ (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61))) >>> 0;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
}

/** Inverse of the triangular distribution, solved from its two area formulas. */
function triangular(area: number, [low, mode, high]: Spread): number {
  if (low === high) return low;
  const left = (mode - low) / (high - low);
  return area < left ? low + (high - low) * Math.sqrt(area * left) : high - (high - low) * Math.sqrt((1 - area) * (1 - left));
}

function longestChain(days: Record<string, number>, links: OraclePlan['links']): number {
  const memo: Record<string, number> = {};
  const finish = (key: string): number => memo[key] ??= days[key] + Math.max(0, ...links.filter(([, after]) => after === key).map(([before]) => finish(before)));
  return Math.max(0, ...Object.keys(days).map(finish));
}

export function weekdays(start: string, deadline: string): number {
  let count = 0;
  for (let day = new Date(`${start.slice(0, 10)}T00:00:00Z`); day <= new Date(deadline); day = new Date(day.getTime() + 86_400_000)) if (day.getUTCDay() % 6 !== 0) count++;
  return count;
}

export function oracle({ durations, links, start, deadline, extraDays = 0 }: OraclePlan, seed: number) {
  const finishes = Array.from({ length: 1000 }, (_, run) => longestChain(Object.fromEntries(Object.entries(durations).map(([key, spread]) => [key, triangular(draw(seed, key, run), spread)])), links)).sort((a, b) => a - b);
  // Nearest rank on 1,000 sorted runs: the 500th, 800th and 950th values.
  return { p50Days: finishes[499], p80Days: finishes[799], p95Days: finishes[949], meanDays: finishes.reduce((sum, value) => sum + value, 0) / 1000,
    deadlineProbability: deadline === null ? null : finishes.filter((value) => value <= weekdays(start, deadline) + extraDays + 1e-9).length / 1000 };
}

/** Compare to well below a millionth of a day; probabilities must match exactly. */
export function expectOutcome(actual: Record<string, number | null>, expected: ReturnType<typeof oracle>) {
  for (const field of ['p50Days', 'p80Days', 'p95Days'] as const) expect(actual[field]).toBeCloseTo(expected[field], 8);
  expect(actual.deadlineProbability).toBe(expected.deadlineProbability);
}
