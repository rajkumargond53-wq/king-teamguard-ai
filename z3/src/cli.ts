/**
 * king-z3: the constraint solver command line. It runs on a computer, never inside Forge.
 *
 *   node dist/king-z3.mjs analyze <input.json> [--out evidence.json] [--timeout-ms N]
 *   node dist/king-z3.mjs demo [--out evidence.json]       mandatory rules only, no plans
 *   node dist/king-z3.mjs smt <input.json>                 print the questions as SMT-LIB, run nothing
 *   node dist/king-z3.mjs version
 *
 * The input is a SolverInput JSON file. It holds no secrets: policies, plan facts, a dependency
 * graph and decision timelines. The command reads one file, writes one file, and uses no network.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildQueries } from '../../src/solver/smt';
import { enforceRules } from '../../src/quant/symbolic.js';
import { SOLVER_LIMITS, type SolverInput } from '../../src/solver/spec';
import { analyze } from './analyze';
import { solverVersion } from './asker';

const args = process.argv.slice(2); const command = args[0];
const flag = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const fail = (message: string): never => { console.error(message); process.exit(2); };

function readInput(path: string | undefined): SolverInput {
  if (!path) return fail('Give the input file.');
  const text = readFileSync(path, 'utf8'); if (text.length > SOLVER_LIMITS.bytes) fail(`The input is larger than ${SOLVER_LIMITS.bytes} bytes.`);
  const value = JSON.parse(text) as SolverInput; if (!value || !Array.isArray(value.policies) || !Array.isArray(value.plans) || !Array.isArray(value.lifecycle)) fail('The input is not a solver input.');
  return value;
}
const demoInput = (): SolverInput => { const inForce = enforceRules(null, []); return { policies: inForce.policies, policyProblems: inForce.problems.length, plans: [], schedule: null, lifecycle: [] }; };

if (command === 'version') { console.log(JSON.stringify(await solverVersion())); process.exit(0); }
const input = command === 'demo' ? demoInput() : readInput(args[1]);
if (command === 'smt') { for (const query of buildQueries(input).queries) console.log(`${query.unsupported ? `; UNSUPPORTED: ${query.unsupported}\n` : ''}${query.script}`); process.exit(0); }
if (command !== 'analyze' && command !== 'demo') fail('Commands: analyze, demo, smt, version.');
const timeoutMs = flag('--timeout-ms') ? Number(flag('--timeout-ms')) : undefined;
const { evidence } = await analyze(input, { timeoutMs, workerUrl: new URL('./king-z3-worker.mjs', import.meta.url) });
const text = JSON.stringify(evidence, null, 2);
if (flag('--out')) writeFileSync(flag('--out')!, text + '\n'); else console.log(text);
// The WebAssembly runtime keeps threads alive. The work is done, so end now.
process.exit(0);
