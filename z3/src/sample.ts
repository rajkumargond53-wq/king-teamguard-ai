/**
 * Writes the synthetic sample passports that carry solver evidence. Everything in them is made up,
 * and the evidence is a real Z3 run. Usage: node dist/king-z3-sample.mjs <output folder>
 */
import { writeFileSync } from 'node:fs';
import { buildPassport } from '../../src/passport/build';
import { alterSolver } from '../../src/passport/solver-attacks';
import { solverInputFor } from '../../src/solver/adapt';
import { makePassport } from '../../static/main-custom-ui/src/test-support/passport-fixture';
import { analyze } from './analyze';

const out = process.argv[2]; if (!out) { console.error('Give the output folder.'); process.exit(2); }
const { inputs } = await makePassport();
const input = solverInputFor({ review: inputs.review, receipt: inputs.receipt, audit: inputs.audit, asOf: Date.parse(inputs.createdAt) });
const { evidence } = await analyze(input, { workerUrl: new URL('./king-z3-worker.mjs', import.meta.url) });
const write = (name: string, value: unknown) => writeFileSync(`${out}/${name}`, `${JSON.stringify(value, null, 2)}\n`);
const passport = buildPassport({ ...inputs, solver: { evidence, input } });
write('passport-solver.json', passport);
write('passport-solver-tampered.json', alterSolver(passport, 'solver-witness')!.passport);
write('solver-input-sample.json', input);
write('solver-evidence-sample.json', evidence);
process.exit(0);
