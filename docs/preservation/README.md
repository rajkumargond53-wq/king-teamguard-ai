# Feature preservation evidence

The inventory is captured from Git object `4482e5b2153daf769af9b2187d8004b18e446f97`. It records 194 production source files in 14 subsystem groups, exported symbol names, version constants, existing Forge module contracts, 30 Lean source statements including helper lemmas, and the 26 published theorem records. Pending Graph source and its regression tests have separate local digests.

Run these read-only local gates from the app root.

```sh
node docs/preservation/check.mjs
node docs/preservation/test.mjs
```

The first gate checks original files and exports remain present, exact legacy mathematical/security/cryptographic source digests, manifest module contracts, approved Graph-only scope additions, runtime and app identity, remaining permission declarations including egress/CSP, dependency manifests and lockfiles, and the pinned Lean toolchain. New isolated modules are permitted. Changed UI source paths are reported for regression review. These gates preserve source correspondence and interface names. They do not prove complete TypeScript call-signature compatibility, runtime behavior, UI accessibility, or hosted acceptance. Full tests, historical Passport fixtures, mathematical oracles, cryptographic checks, browser regression and Lean replay remain required.

The second gate copies the necessary files to a unique temporary directory and proves that deliberate mathematical, signature-policy, module-contract, scope, runtime, theorem, published-proof, public-export and dependency modifications fail. It also verifies an unchanged copy and an additive module pass. It deletes only its own temporary fixture.

The capture option exists for reproducible recovery of this fixed historical inventory. It always reads the named Git object. It cannot accept an arbitrary new baseline from the caller. Review any inventory changes alongside the code and keep the historical baseline intact.

Existing replay/backtest code already implements point-in-time release reconstruction, Brier scoring, interval/error statistics and comparison of empirical and parametric forecasts. Minimums are five scoreable releases for a reported model comparison and twenty for calibration claims. Existing explicit receipt comparison supports read-only freshness checks. There is no established quantum optimization implementation in the reviewed source. Post-quantum ML-DSA functionality is independently preserved.

Every new research or assurance result must carry its own version, assumptions, limits and validation evidence. It must not silently replace these legacy implementations or authorize execution.

The user approved a local Phase 1 exception at `b45e05091698c8bdfb4055348b9cca12c62e2564` for exactly `src/governance/{core,plan-approvals,forge-adapters,contracts}.ts`. Each exception pairs its original digest with one reviewed replacement digest. The historical inventory and checks for exports, version constants, model theorems, manifest and all other protected sources remain in effect. The negative suite rejects further edits to each exception, attempts to extend it to an engine, and invalid or missing approval evidence.

The Security Closure Batch at `25a5725` updates the exact replacement pins for `core.ts`, `contracts.ts` and `forge-adapters.ts`. The historical inventory, Phase 1 plan-approval pin, storage diagnostic pin, theorem obligations and all other checks remain in force. See [Security Closure Batch](../security-verification/security-closure-batch.md).
