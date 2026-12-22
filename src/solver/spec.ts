/**
 * Constraint solver evidence: vocabulary, limits and shapes.
 *
 * This module imports no solver. The Z3 program lives in the separate z3/ package and runs
 * outside the Forge runtime. Everything here is plain TypeScript, so a browser, the command
 * line verifier and the tests can all read, rebuild and re-check solver evidence.
 *
 * Four kinds of statement are kept apart on purpose:
 *   - a SOLVER RESULT is what Z3 answered to one exact query text;
 *   - a RE-CHECK is an answer that independent code confirmed (a witness evaluated by the
 *     reference evaluator, a contradiction found by the production engine too);
 *   - a PROOF is a Lean theorem about the model. A solver answer is never a Lean proof;
 *   - AUTHORIZATION is decided by the server. A solver answer never grants it.
 */
export const SOLVER_SCHEMA = 'king-solver-evidence-1' as const;
export const ENCODING_VERSION = 'king-smt-1' as const;

export const SOLVER_LIMITS = {
  /** Largest evidence file a page or the command line will read. */
  bytes: 1_048_576,
  queries: 1500,
  policyRules: 64,
  pairQueries: 600,
  plans: 50,
  issues: 300,
  edges: 1200,
  decisions: 50,
  eventsPerDecision: 40,
  timeoutMsDefault: 10_000,
  timeoutMsMax: 120_000,
  text: 400,
} as const;

/** What Z3 (or the watchdog around it) said. Nothing else is ever reported. */
export type Status = 'SAT' | 'UNSAT' | 'UNKNOWN' | 'TIMEOUT' | 'UNSUPPORTED' | 'ERROR';
export const STATUS_CODE: Record<Status, string> = { SAT: 'S', UNSAT: 'U', UNKNOWN: '?', TIMEOUT: 'T', UNSUPPORTED: 'X', ERROR: 'E' };
export const CODE_STATUS: Record<string, Status> = Object.fromEntries(Object.entries(STATUS_CODE).map(([status, code]) => [code, status as Status]));

export type Family = 'policy' | 'plan' | 'schedule' | 'lifecycle';
export type Sort = 'Bool' | 'Int' | 'Real';
export interface Var { name: string; sort: Sort }

/** One question for the solver. The script is the exact text that is run and digested. */
export interface SmtQuery {
  id: string;
  family: Family;
  /** check: sat or unsat. core: sat, or unsat with an unsat core over the guards. optimize: soft goals and a minimum. */
  kind: 'check' | 'core' | 'optimize';
  title: string;
  script: string;
  /** Variables whose values are read back from a model. */
  vars: Var[];
  /** For a core query: the guard literals, in order, and what each stands for. */
  guards?: Array<{ name: string; label: string }>;
  /** When the query cannot be asked. The runner reports UNSUPPORTED with this reason and runs nothing. */
  unsupported?: string;
}

/** The answer to one query, as the runner reports it. Models hold exact rationals as text. */
export interface QueryResult {
  status: Status;
  ms: number;
  reason?: string;
  model?: Record<string, string>;
  /** Positions into the query's guards. Minimal: dropping any one guard makes the rest satisfiable. */
  core?: number[];
  /** The optimum of a minimize goal, as an exact rational. */
  objective?: string;
}

export const MODEL_SEMANTICS = [
  'Boolean facts are Z3 Booleans. Facts that count things in whole numbers are Z3 integers. All other numbers are Z3 reals, so a threshold is an exact decimal, not a binary double.',
  'A share is between 0 and 1. Every other number is 0 or more. These are the same limits the policy evaluator treats as usable.',
  'A rule applies where its "when" holds, and then its requirement must hold. A guarded rule is an implication.',
  'Questions are classical: every fact has one value. The production evaluator has four truth values, so a missing fact is a free variable here, and a result about a missing fact says what could be, not what is.',
  'The solver does not know about evidence age, Jira, probabilities or the engine\'s forecast. It treats each fact as an independent number.',
] as const;

export const SOLVER_STATEMENTS = {
  solverResult: 'A solver result answers one exact question in classical logic. It is not a Lean proof and not a measurement.',
  unsatTrust: 'An UNSAT answer rests on Z3. It is cross-checked only where the production engine or the exhaustive grid reaches the same answer.',
  satTrust: 'A SAT answer comes with a witness that independent code can evaluate.',
  authorization: 'A solver answer never authorizes execution. The server decides execution, live.',
  mandatory: 'The mandatory rules are always part of every question. A solver answer cannot remove or relax them.',
} as const;

/** Facts a person can change by choosing a different plan. Everything else is evidence or a forecast. */
export const ADJUSTABLE = ['deadlineMoveDays', 'overtimeDays', 'changeCount', 'cost', 'unconfirmedOverlaps', 'mandatoryScopeKept'] as const;
export const FORECAST = ['chanceOnPlanDate', 'chanceOnOriginalDate'] as const;

export interface ScheduleInput {
  issues: string[];
  edges: Array<[string, string]>;
  durations: Record<string, { optimistic: number; mostLikely: number; pessimistic: number }>;
  /** Business days left to the deadline, or null when there is no deadline. */
  remainingDays: number | null;
}
export interface LifecycleEvent { sequence: number; eventType: string; at: number }
export interface LifecycleInput {
  decisionId: string;
  /** The family's final status after replaying the events, or null if it could not be replayed. */
  finalStatus: string | null;
  events: LifecycleEvent[];
  /** Milliseconds. Null when the saved record was not bound to the ledger, which keeps the answer unsupported. */
  expiresAt: number | null;
  requiredApprovals: number | null;
  /** The time the question is asked from. */
  asOf: number;
}
export interface PlanFacts { id: string; facts: Record<string, unknown>; eligibility: 'ELIGIBLE' | 'WITHHELD' }
export interface SolverInput {
  /** The policies in force, as enforceRules returned them. The mandatory policy is always among them. */
  policies: unknown[];
  /** How many policies could not be read. When this is not zero, nothing is guessed: the policy questions are unsupported. */
  policyProblems: number;
  plans: PlanFacts[];
  schedule: ScheduleInput | null;
  lifecycle: LifecycleInput[];
}

export interface ClaimRow { id: string; claim: string; trust: 'rechecked' | 'engine-confirmed' | 'solver-only' | 'not-confirmed' | 'disagreement'; detail: string }

export interface SolverEvidence {
  schema: typeof SOLVER_SCHEMA;
  createdAt: string;
  solver: { name: 'Z3'; version: string; build: string; runsOutsideForge: true };
  encoding: { version: typeof ENCODING_VERSION; semantics: string[]; queryCount: number; queriesDigest: string };
  inputDigest: string;
  limits: { timeoutMs: number };
  /** One character per query, in query order. See STATUS_CODE. */
  statuses: string;
  /** Models, cores and objectives, keyed by the query id. Only queries that have one appear. */
  details: Record<string, { model?: Record<string, string>; core?: number[]; objective?: string; reason?: string }>;
  /** What the runner concluded. The checker recomputes it from statuses and details. */
  findings: Findings;
  resources: { totalMs: number; cpuMs: number; peakRssMB: number; node: string };
  statements: typeof SOLVER_STATEMENTS;
}

export interface Findings {
  policy: null | {
    satisfiableTogether: Status; eligibilityFeasible: Status;
    impossible: string[]; neverApplies: string[]; pairs: string[][]; cores: string[][];
    /** False when more rule pairs share facts than the bounded budget allows. The pairs reported are then a subset. */
    pairsComplete: boolean;
  };
  plans: Array<{ id: string; possible: Status; necessary: Status; fixDecisions: Status | 'NOT_ASKED'; fixForecast: Status | 'NOT_ASKED' }>;
  schedule: null | { acyclic: Status; makespan: Record<'optimistic' | 'mostLikely' | 'pessimistic', string | null>; deadline: Record<'optimistic' | 'mostLikely' | 'pessimistic', Status> | null };
  lifecycle: Array<{ decisionId: string; consistent: Status; window: Status }>;
}
