/**
 * Asks one solver question with Z3, the official WebAssembly build. Nothing here touches Jira,
 * Forge or the network. The worker thread (worker.ts) and the tests both call this function.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import v8 from 'node:v8';
import vm from 'node:vm';
import { init } from 'z3-solver';
import type { QueryResult, SmtQuery, Sort } from '../../src/solver/spec';

/**
 * z3-solver frees its native objects when the JavaScript collector finalizes them. In a tight loop
 * the collector lags, and the WebAssembly heap grew to about 1 GB over 4,000 questions in a measurement
 * on the target machine. Collecting every few questions keeps it near 180 MB.
 */
v8.setFlagsFromString('--expose-gc');
const collect: () => void = vm.runInNewContext('gc');
const COLLECT_EVERY = 20;

export interface AskerOptions { timeoutMs: number; rlimit: number; memoryMB: number }
export const DEFAULT_ASKER: AskerOptions = { timeoutMs: 10_000, rlimit: 50_000_000, memoryMB: 1024 };

let shared: Promise<{ api: Awaited<ReturnType<typeof init>>; z: any }> | null = null;
async function z3(memoryMB: number) {
  shared ??= init().then((api) => { api.setParam('memory_max_size', String(memoryMB)); return { api, z: api.Context('main') }; });
  return shared;
}
/** The WebAssembly file that is actually loaded, by SHA-256, so evidence names the exact binary that answered. */
function wasmDigest(): string {
  try { const dir = createRequire(import.meta.url).resolve('z3-solver/package.json').replace(/package\.json$/, ''); return createHash('sha256').update(readFileSync(`${dir}build/z3-built.wasm`)).digest('hex'); } catch { return 'unavailable'; }
}
export async function solverVersion(): Promise<{ version: string; full: string; wasmSha256: string }> {
  const { api } = await z3(DEFAULT_ASKER.memoryMB); return { version: api.getVersionString(), full: api.getFullVersion(), wasmSha256: wasmDigest() };
}

/** A model value as an exact rational in lowest terms: "3", "-1/2", "true". */
function exact(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const negative = /^\(- (.+)\)$/.exec(flat); if (negative) { const inner = exact(negative[1]); return inner.startsWith('-') ? inner.slice(1) : `-${inner}`; }
  const quotient = /^\(\/ (-?[\d.]+) (-?[\d.]+)\)$/.exec(flat); if (quotient) return rational(quotient[1], quotient[2]);
  if (/^-?\d+\/\d+$/.test(flat) || /^-?\d+$/.test(flat) || flat === 'true' || flat === 'false') return flat;
  if (/^-?\d+\.\d+$/.test(flat)) { const [whole, fraction] = flat.split('.'); return reduce(BigInt(whole + fraction), 10n ** BigInt(fraction.length)); }
  return flat;
}
/** Exact: Z3 prints big numerators such as 12146388888888889.0, which a JavaScript Number would round. */
const wholeNumber = (text: string): bigint => { const [whole, fraction = ''] = text.split('.'); if (/[^0]/.test(fraction)) throw new RangeError('A whole number is expected.'); return BigInt(whole); };
const rational = (a: string, b: string) => reduce(wholeNumber(a), wholeNumber(b));
function reduce(n: bigint, d: bigint): string { const gcd = (x: bigint, y: bigint): bigint => y === 0n ? (x < 0n ? -x : x) : gcd(y, x % y); const g = gcd(n, d) || 1n; const [a, b] = [n / g, d / g]; return b === 1n ? String(a) : `${a}/${b}`; }
const constant = (c: any, name: string, sort: Sort) => sort === 'Bool' ? c.Bool.const(name) : sort === 'Int' ? c.Int.const(name) : c.Real.const(name);

function readModel(z: any, model: any, query: SmtQuery): Record<string, string> {
  return Object.fromEntries(query.vars.map(({ name, sort }) => [name, exact(model.eval(constant(z, name, sort), true).toString())]));
}

export async function createAsker(options: AskerOptions = DEFAULT_ASKER): Promise<(query: SmtQuery) => Promise<QueryResult>> {
  const { z } = await z3(options.memoryMB); const { timeoutMs, rlimit } = options;
  let asked = 0;
  return async function ask(query: SmtQuery): Promise<QueryResult> {
    if (++asked % COLLECT_EVERY === 0) collect();
  const started = performance.now(); const finish = (result: Omit<QueryResult, 'ms'>): QueryResult => ({ ...result, ms: Math.round((performance.now() - started) * 100) / 100 });
  if (query.unsupported) return finish({ status: 'UNSUPPORTED', reason: query.unsupported });
  try {
    const solver = query.kind === 'optimize' ? new z.Optimize() : new z.Solver();
    solver.set('timeout', timeoutMs); if (query.kind !== 'optimize') solver.set('rlimit', rlimit);
    solver.fromString(query.script);
    const guards = (query.guards ?? []).map((guard) => z.Bool.const(guard.name));
    const verdict = await (solver as any).check(...guards);
    if (verdict === 'sat') return finish({ status: 'SAT', model: readModel(z, (solver as any).model(), query) });
    if (verdict === 'unsat') {
      if (query.kind !== 'core') return finish({ status: 'UNSAT' });
      const vector = (solver as any).unsatCore(); let core: number[] = Array.from({ length: vector.length() }, (_, i) => guards.findIndex((guard: any) => guard.toString() === vector.get(i).toString()));
      // Drop every guard the contradiction does not need, so the core is minimal.
      for (const position of [...core]) {
        const rest = core.filter((item) => item !== position); const again = await (solver as any).check(...rest.map((item) => guards[item]));
        if (again === 'unsat') core = rest; else if (again !== 'sat') return finish({ status: 'UNKNOWN', reason: 'The unsat core could not be minimized.' });
      }
      return finish({ status: 'UNSAT', core: core.sort((a, b) => a - b) });
    }
    const why = String((solver as any).reasonUnknown?.() ?? '');
    return finish(/timeout|canceled|max\. resource|rlimit/i.test(why) ? { status: 'TIMEOUT', reason: `Z3 stopped: ${why}` } : { status: 'UNKNOWN', reason: why || 'Z3 answered unknown.' });
  } catch (error) {
    return finish({ status: 'ERROR', reason: String((error as Error)?.message ?? error).slice(0, 300) });
  }
  };
}
