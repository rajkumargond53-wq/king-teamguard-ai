/**
 * Reference for the symbolic policy core. Tests only: the app never imports it.
 *
 * It imports nothing from the engine, and it works another way on purpose.
 * Conditions become a flat list of steps for a small stack machine, and every
 * truth table is written out by hand. The conflict oracle picks no clever sample
 * values. It tries every point of a fine grid that the test limits lie on.
 */
type Value = number | boolean;
type Step = { push: any } | { table: string[]; arity: 1 | 2 };
// Rows and columns: T true, F false, U unknown, C conflict.
const ORDER = 'TFUC';
const NOT = ['FTUC'];
const AND = ['TFUC', 'FFFF', 'UFUC', 'CFCC'];
const OR = ['TTTT', 'TFUC', 'TUUC', 'TCCC'];
const look = (table: string[], row: string, column: string) => table[ORDER.indexOf(row)][ORDER.indexOf(column)];

function flatten(condition: any): Step[] {
  if (condition.op === 'not') return [...flatten(condition.of), { table: NOT, arity: 1 }];
  if (condition.op !== 'all' && condition.op !== 'any') return [{ push: condition }];
  const table = condition.op === 'all' ? AND : OR;
  return condition.of.flatMap((item: any, index: number) => index ? [...flatten(item), { table, arity: 2 }] : flatten(item));
}
const TESTS: Record<string, (a: any, b: any) => boolean> = { gte: (a, b) => !(a < b), lte: (a, b) => !(a > b), gt: (a, b) => a > b, lt: (a, b) => a < b, eq: (a, b) => a === b };

export function referenceTruth(condition: any, facts: Record<string, any>): string {
  const stack: string[] = [];
  for (const step of flatten(condition)) {
    if ('push' in step) { const seen = facts[step.push.fact]; stack.push(seen === null || seen === undefined ? 'U' : typeof seen === 'object' ? 'C' : TESTS[step.push.op](seen, step.push.value) ? 'T' : 'F'); }
    else if (step.arity === 1) stack.push(NOT[0][ORDER.indexOf(stack.pop()!)]);
    else { const right = stack.pop()!; stack.push(look(step.table, stack.pop()!, right)); }
  }
  return stack[0];
}

const NAMES: Record<string, string> = { T: 'SATISFIED', F: 'VIOLATED', U: 'UNKNOWN', C: 'CONFLICT' };
export function referenceOutcome(rule: any, facts: Record<string, any>): string | null {
  const gate = rule.when ? referenceTruth(rule.when, facts) : 'T';
  if (gate === 'F') return null;
  if (gate !== 'T') return NAMES[gate];
  const seen = rule.evidence.map((fact: string) => facts[fact] ?? null);
  if (seen.some((value: any) => value !== null && typeof value === 'object')) return 'CONFLICT';
  return seen.includes(null) ? 'UNKNOWN' : NAMES[referenceTruth(rule.require, facts)];
}

/** Every combination of the listed values, one at a time. */
export function* everyCase(grid: Record<string, Value[]>): Generator<Record<string, Value>> {
  const [first, ...rest] = Object.keys(grid); if (!first) { yield {}; return; }
  for (const value of grid[first]) for (const others of everyCase(Object.fromEntries(rest.map((key) => [key, grid[key]])))) yield { [first]: value, ...others };
}

/** What is true of these rules on the whole grid, found by trying all of it. */
export function referenceConflicts(rules: any[], grid: Record<string, Value[]>) {
  const table = [...everyCase(grid)].map((facts) => rules.map((rule) => ({ applies: !rule.when || referenceTruth(rule.when, facts) === 'T', met: referenceTruth(rule.require, facts) === 'T' })));
  const some = (test: (row: Array<{ applies: boolean; met: boolean }>) => boolean) => table.some(test);
  const impossible = rules.map((_, i) => some((row) => row[i].applies) && !some((row) => row[i].applies && row[i].met));
  const pairs: string[] = [];
  rules.forEach((a, i) => rules.forEach((b, j) => {
    if (j <= i || impossible[i] || impossible[j]) return;
    const both = (row: Array<{ applies: boolean; met: boolean }>) => row[i].applies && row[j].applies;
    if (some((row) => both(row) && row[i].met) && some((row) => both(row) && row[j].met) && !some((row) => both(row) && row[i].met && row[j].met)) pairs.push([a.id, b.id].sort().join('+'));
  }));
  return { impossible: rules.filter((_, i) => impossible[i]).map((rule) => rule.id).sort(), pairs: pairs.sort(), together: (ids: string[]) => some((row) => rules.every((rule, i) => !ids.includes(rule.id) || !row[i].applies || row[i].met)) };
}
