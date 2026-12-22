/** Builds the questions for one input, runs them, and writes the evidence file. */
import { buildQueries, inputDigest } from '../../src/solver/smt';
import { deriveFindings, keepsCore, keepsModel } from '../../src/solver/findings';
import { ENCODING_VERSION, MODEL_SEMANTICS, SOLVER_LIMITS, SOLVER_SCHEMA, SOLVER_STATEMENTS, STATUS_CODE, type QueryResult, type SolverEvidence, type SolverInput } from '../../src/solver/spec';
import { solverVersion } from './asker';
import { runQueries, type RunOptions } from './run';

export async function analyze(input: SolverInput, options: RunOptions = {}): Promise<{ evidence: SolverEvidence; results: QueryResult[]; queryIds: string[] }> {
  const plan = buildQueries(input); const started = performance.now(); const cpu = process.cpuUsage();
  const timeoutMs = Math.min(options.timeoutMs ?? SOLVER_LIMITS.timeoutMsDefault, SOLVER_LIMITS.timeoutMsMax);
  const results = await runQueries(plan.queries, { ...options, timeoutMs });
  const byId = new Map(plan.queries.map((query, index) => [query.id, results[index]]));
  const details: SolverEvidence['details'] = {};
  plan.queries.forEach((query, index) => {
    const result = results[index]; const detail: SolverEvidence['details'][string] = {};
    if (keepsModel(query) && result.model) detail.model = result.model;
    if (keepsCore(query) && result.core) detail.core = result.core;
    if (result.reason && !['SAT', 'UNSAT'].includes(result.status)) detail.reason = result.reason;
    if (Object.keys(detail).length) details[query.id] = detail;
  });
  const findings = deriveFindings(input, { status: (id) => byId.get(id)?.status, detail: (id) => details[id] });
  const used = process.cpuUsage(cpu); const version = await solverVersion();
  const evidence: SolverEvidence = {
    schema: SOLVER_SCHEMA, createdAt: new Date().toISOString(),
    solver: { name: 'Z3', version: version.version, build: `z3-solver npm package, WebAssembly build ${version.full}, z3-built.wasm sha256 ${version.wasmSha256}`, runsOutsideForge: true },
    encoding: { version: ENCODING_VERSION, semantics: [...MODEL_SEMANTICS], queryCount: plan.queries.length, queriesDigest: plan.digest },
    inputDigest: inputDigest(input), limits: { timeoutMs }, statuses: results.map((result) => STATUS_CODE[result.status]).join(''), details, findings,
    resources: { totalMs: Math.round(performance.now() - started), cpuMs: Math.round((used.user + used.system) / 1000), peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024), node: process.version },
    statements: SOLVER_STATEMENTS,
  };
  return { evidence, results, queryIds: plan.queries.map((query) => query.id) };
}
