# KING Z3 Constraint Intelligence

An independent constraint solver for KING TeamGuard AI. It asks a different question from the policy evaluator: **could any values at all satisfy these rules?**

Z3 runs here, on a computer, **never inside Forge and never in the browser**. The app only shows the questions, takes the evidence file back, and checks it. The reasons: the official WebAssembly build needs threads and about 40 MB, a Forge function has a 256 MB limit, and a Forge frame cannot be cross-origin isolated.

## Install and run
    cd z3 && npm install                       # z3-solver 5.5.0, about 40 MB, kept out of the app
    node dist/king-z3.mjs demo                 # the built-in mandatory rules only
    node dist/king-z3.mjs analyze solver-input.json --out solver-evidence.json
    node dist/king-z3.mjs smt solver-input.json   # print the questions as SMT-LIB, run nothing
    node dist/king-z3.mjs version

Get `solver-input.json` from the app: Policy Playground, Evidence Inspector or the Decision Passport panel, "Copy solver input". Bring `solver-evidence.json` back with "Check pasted evidence" or "Check and attach". The standalone verifier (`verifier/dist/king-verify.mjs`) also checks a passport that carries it. Needs Node 22 or later.

Rebuild after any change under `src/solver` or `z3/src`: from `static/main-custom-ui`, `node ../../z3/build.mjs`. Type check: `npm run typecheck`.

## What it can say
Every answer is one of **SAT, UNSAT, UNKNOWN, TIMEOUT, UNSUPPORTED, ERROR**. Nothing else, and none is turned into a pass.

| Family | Questions |
|---|---|
| Policy | all rules in force at once; eligibility rules at once; each rule alone; each rule's `when`; pairs that share facts; a minimal unsat core |
| Plans | could some completion of a plan's missing facts be eligible; does every completion break a rule; nearest decision change; nearest change that also moves the forecast |
| Dependencies | can blockers be ordered (a cycle is returned as the core); shortest finish for best, likely and worst durations; does it meet the deadline |
| Timelines | do recorded times obey the lifecycle (order, expiry); can a pending decision still collect approvals and start before it expires |

**Unsupported on purpose:** Monte Carlo probabilities, business-day calendars and holidays, Büchi automata and LTL (the existing engine and Lean cover those), live Jira state, and any decision whose saved record is not bound to the ledger. They are reported as UNSUPPORTED, never guessed.

## What an answer is, and is not
- A **solver result** answers one exact question in classical logic. It is not a Lean proof, not a measurement and not authorization.
- A **SAT** answer comes with a witness. The checker evaluates it again with exact rational arithmetic that shares no code with Z3.
- An **UNSAT** answer rests on Z3. It is cross-checked only where the production engine, the exact evaluator or a plain algorithm reaches the same answer. The rest is labeled "solver only".
- The **mandatory rules** are always part of every policy question. A policy cannot remove or relax them; one that contradicts them is reported as a contradiction that names them.
- Z3 reasons over exact rationals. The engine uses doubles. Thresholds are written as exact decimals. The deadline test in the engine allows a small rounding tolerance that Z3 does not need.

## Bounds
Evidence file at most 1 MiB. At most 1,500 questions, 600 rule-pair questions, 50 plans, 300 issues, 1,200 links, 50 decisions with 40 events each. Each question has Z3's own timeout (default 10 s, at most 120 s), a resource limit, a 1 GB Z3 memory cap, and a watchdog that ends a stuck worker thread and reports TIMEOUT for that question alone. The garbage collector runs every 20 questions, because Z3 objects otherwise accumulate (about 1 GB over 4,000 questions in a measurement).

## Files
`src/asker.ts` asks one question. `src/run.ts` runs a list with the watchdog. `src/analyze.ts` builds the evidence. `src/cli.ts` is the command line. `src/sample.ts` writes the sample passports in `verifier/samples`. `src/benchmark.ts` measures. The encoder, the findings and the checker are plain TypeScript in `../src/solver` and have no solver in them.
