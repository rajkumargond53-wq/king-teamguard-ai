/**
 * Canonical JSON for the passport: `king-canonical-json-1`.
 *
 * Objects have their keys sorted by UTF-16 code unit. Arrays keep their order. Numbers
 * and strings use the standard JSON form. There is no whitespace.
 *
 * It is stricter than the helper the engine uses. It refuses what has no single JSON
 * form (undefined, NaN, Infinity, functions, symbols, bigint, class instances) and it
 * refuses structures that are too deep, so a hostile file cannot overflow the stack.
 * For every value that both accept, the output is identical. A test checks this.
 */
export const CANONICAL_ID = 'king-canonical-json-1';
export const MAX_DEPTH = 48;
export class CanonicalError extends Error {}

export function canonical(value: unknown, depth = 0): string {
  if (depth > MAX_DEPTH) throw new CanonicalError('The value is nested deeper than the limit.');
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string': return JSON.stringify(value);
    case 'boolean': return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new CanonicalError('A number is not finite.');
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map((item) => canonical(item, depth + 1)).join(',')}]`;
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw new CanonicalError('Only plain objects can be written.');
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key], depth + 1)}`).join(',')}}`;
    }
    default: throw new CanonicalError(`A value of type ${typeof value} has no JSON form.`);
  }
}
