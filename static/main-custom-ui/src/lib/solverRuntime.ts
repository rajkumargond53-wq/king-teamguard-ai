/**
 * The pure-TypeScript side of the constraint solver, in one lazily loaded chunk. It contains the
 * query encoder and the checker. It does not contain Z3: the solver runs outside Forge and the browser.
 */
export { buildQueries, inputDigest } from '../../../../src/solver/smt';
export { checkEvidence, parseEvidence, type CheckReport } from '../../../../src/solver/check';
export { solverInputFor, plansFromReview, scheduleFromReceipt } from '../../../../src/solver/adapt';
export { SOLVER_LIMITS, SOLVER_STATEMENTS, MODEL_SEMANTICS, CODE_STATUS, type SolverEvidence, type SolverInput, type SmtQuery } from '../../../../src/solver/spec';
