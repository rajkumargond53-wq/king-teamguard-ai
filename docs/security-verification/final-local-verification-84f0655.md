# Final Comprehensive Local Release Verification — Candidate `84f0655` (Baseline `0822244`)

**Date:** 21 December 2026
**Baseline HEAD:** `0822244` (`feature/project-superintelligence`, docs-only over source candidate `84f0655`)
**Source Candidate:** `84f0655` (`Complete final unlocked multi-role governance security hardening`)
**Verification Scope:** Local comprehensive read-only verification — **zero source edits, zero new features, zero dependency changes, zero deployments, zero hosted writes.**

> [!IMPORTANT]
> **Result: ALL LOCAL VERIFICATION GATES PASS (`14/14` `full-release --workers=1`, `0` vulnerabilities across `4` `npm audit`s, ZKP `14/14`, Lean `4.37.0` `26` theorems, preservation `PASS` / `16/16`, `4.18.0` historical receipts intact, derived checksums `OK`).**
> **Recommendation:** **Approve Development-only deployment of `84f0655` (jobs & Scheduled Assurance OFF) for two-account hosted governance acceptance.** Hold Staging, Production, and any live activation until Development acceptance is complete and separately approved.

## 1. Full-Release Pipeline (`node tools/test-accel/run.mjs full-release --workers=1`)

Recorded in `.test-accel/evidence.json` (`head: 08222444ba80bae9b21a2a170b83b4c44e391a16`, `recordedAt: 2026-12-21T05:11:00.441Z`, `status: "PASS"`, total elapsed **`874,386 ms` / `14m34.4s`**, run solo with zero concurrent heavy workloads; `git diff --stat 84f0655 -- ':!docs'` empty).

| # | Step | Exit | Elapsed | Exact Result |
|---:|---|---:|---:|---|
| 1 | `ui-typecheck` | `0` | `1,168 ms` | `tsc --noEmit` clean |
| 2 | `pqc-typecheck` | `0` | `252 ms` | clean |
| 3 | `z3-typecheck` | `0` | `288 ms` | clean |
| 4 | `vitest-full` | `0` | `65,662 ms` | **`124` test files / `1,556` tests passed** (`0` failed) |
| 5 | `playwright-full` (`--workers=1`) | `0` | `712,564 ms` | **`226` passed** (`11.9m`, `0` failed) |
| 6 | `forge-lint` (`--environment development`) | `0` | `8,152 ms` | **`No issues found.`** *(Forge CLI `16.1.0`; `16.2.0` update notice only)* |
| 7 | `preservation-check` | `0` | `182 ms` | **`PASS`**, `problems: []` (`194` sources, `30` source theorem statements, `26` published theorem records, `14` subsystems) |
| 8 | `preservation-negatives` | `0` | `1,666 ms` | **`16/16 PASS`** (`0` failed, `0` skipped) |
| 9 | `ci-self-test` | `0` | `5,045 ms` | **`33/33 PASS`** (`0` failed; includes all 5 genuine `4.18.0` cross-release tests + modified-verifier refusal) |
| 10 | `forge-bundle-check` | `0` | `4,556 ms` | **7 entry points, `47` JS, `14` TS, `0` errors** |
| 11 | `build-and-lean` | `0` | `74,681 ms` | `build:engine` + Lean **`4.37.0`** (`13` jobs, **`26` kernel-checked theorems**, `6` negative proofs rejected, `190` policy & `90` approval comparisons, `3` parser rejections, `7` semantic mutations & `14` artifact tampering cases rejected) + `vite build` (`341` modules, `156 ms`) |
| 12 | `verifier-checksums` | `0` | `46 ms` | `king-verify.mjs: OK`, `king-verify.html: OK` |
| 13 | `assurance-checksums` | `0` | `22 ms` | `king-assurance-verify.mjs: OK`, `king-assurance-verify.html: OK` |
| 14 | `diff-check` | `0` | `102 ms` | `git diff --check` clean |

### Selected Governance Security & Calibration Suites Inside `vitest-full`

- `src/lib/confluence-and-multirole.integration.test.ts`: **18/18 PASS** (`71 ms`)
- `src/lib/multirole-gate.integration.test.ts`: **11/11 PASS** (`83 ms`)
- `src/governance/multi-role-approvals.test.tsx`: **5/5 PASS** (`149 ms`)
- `src/governance/multi-role-governance.test.tsx`: **8/8 PASS** (`31 ms`)
- `src/lib/release-status-parity.integration.test.ts`: **8/8 PASS** (`87 ms`)
- `src/lib/discovery-and-release-status.integration.test.ts`: **7/7 PASS** (`14 ms`)
- `src/governance-temporal.test.ts`: **51/51 PASS** (`8,344 ms`)
- `src/governance-plans.test.ts`: **20/20 PASS** (`125 ms`)
- `src/governance-adapters.test.ts`: **16/16 PASS** (`158 ms`)
- `src/governance-audit.test.ts`: **2/2 PASS** (`22 ms`)
- `src/quant/calibration.test.ts`: **10/10 PASS** (`381 ms`)
- `src/lib/historical-calibration.integration.test.ts`: **5/5 PASS** (`246 ms`)

## 2. Four Dependency Audits (`npm audit --json`)

| Package | Exit | Info | Low | Moderate | High | Critical | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Root (`.`) | `0` | 0 | 0 | 0 | 0 | 0 | **`0`** |
| UI (`static/main-custom-ui`) | `0` | 0 | 0 | 0 | 0 | 0 | **`0`** |
| PQC (`pqc`) | `0` | 0 | 0 | 0 | 0 | 0 | **`0`** |
| Z3 (`z3`) | `0` | 0 | 0 | 0 | 0 | 0 | **`0`** |

*(Initial sandboxed attempt failed with `ENOTFOUND registry.npmjs.org`; re-run outside sandbox succeeded with `0` vulnerabilities on all four.)*

## 3. Standalone ZKP Verification (`node --test zkp/test.mjs`)

- **`14/14 PASS`** (`9,103.35 ms`, sandboxed, isolated zero-dependency prototype — not wired into Forge/UI).
- `40` seeded fuzz cases: **`0` accepted, `0` thrown** (`INVALID_PROOF_SCALAR: 6`, `SCHEMA_VIOLATION: 3`, `BIT_PROOF_INVALID: 6`, `INVALID_PROOF_POINT: 12`, `CHALLENGE_SPLIT_MISMATCH: 11`, `MALFORMED_JSON: 2`).
- `proofBytesBitWidth32`: `50,553` (limit `65,536`).
- 10-trial benchmark (`bitWidth = 8`): `proveMs` p50 `96.49 ms`, `verifyMs` p50 `107.35 ms`, `verifyJsonMs` p50 `107.38 ms`, `proofJsonBytes: 13,112`, RSS `40.33 → 42.51 MB`.

## 4. Historical Receipts, Derived Artifacts & Runtime Invariants

- **Formal manifest ([`formalAssurance.generated.json`](../../static/main-custom-ui/src/lib/formalAssurance.generated.json)):** `toolchain: "leanprover/lean4:v4.37.0"`, `leanCommit: "8ace68f13a4e75a6379035dc8cb6366221ca8c1d"`, `kernelReplay: "passed"`.
  - `digests.implementation`: `932b979febcea878ae10cb5cce2e131255d349cd579bbf423115680738c57186`
  - `digests.model`: `12682e4f7fc18594496e30934b437594df222c52df4f776d58a55c3cb3b8516a` *(unchanged)*
  - `digests.protocol`: `940e103fbc09bfe7e7f876469edf40a12985d033a88469f1ce412ce64b1e80e4` *(unchanged)*
- **Historical `4.18.0` fixtures (all 8 SHA-256 digests unchanged, byte-for-byte):**
  - `README.md`: `abe24538fc0a8ca171ef7db2a804e57b2fdd36bb997977f055f0e30819a1569e`
  - `passport-valid.json`: `3e74dbeb5affd76449d0cb8395a4d5bdb401f31466df5746c802b74e560dcfd6`
  - `release-evidence-commit-changed.json`: `7b923d4092cf45c7de862dee13f84888677b1be684fe40e9a7f825a0c4b2497a`
  - `release-evidence-signed-by-untrusted-key.json`: `6e648645def1e41a2135bf6c31640998481217e4201e1e8578f7ab4814201f0c`
  - `release-evidence-signed.json`: `c96a8df8deb33166a9b30c7d19cd19afde709997bb67fbf2e4186f6dbeace642`
  - `release-evidence-tampered.json`: `12d8771c91ef1d38eca4195305ac20bbb212bf28fc63be58f2dec8e07e2b1e59`
  - `trust-store-revoked.json`: `c0b1ebbf598c26ee6a0b12003e0d8fc6b2b5af750efc85f9d5a95db4e64e8eed`
  - `trust-store.json`: `8b24cce199fc346173852421549e54e7d93c5ed4a83f0084945f1ebcfe49d9e8`
- **Offline `king-verify.mjs` checks:**
  - `verifier/samples/historical/4.18.0/passport-valid.json` (`--now 2026-12-19T14:00:00Z`): `passportRoot: b054208ee27940b37cdab7d1ee25a4dcf5e4d83b2178f8d22a6c72ccca434065`, `verdict: ACCEPTED_WITH_LIMITS`, `evidenceIntegrity: INTACT`, `calculationsRecomputed: ['mathematics', 'forecast', 'policy', 'temporal', 'approvals']`, `executionAuthorization: NOT_ESTABLISHED`.
  - `verifier/samples/passport-signed.json` (`--trust trust-store-sample.json --require-trusted-signer --now 2026-12-21T05:00:00Z`): `passportRoot: cf3a46f96bd5964005cad443641c1c5ecd26730ed17024bc5e79f9d96fbf9daf`, `authenticity: TRUSTED_SIGNER_VERIFIED`, `ML-DSA-65` fingerprint `6d076d6a479fac5b237755cee2a9f028eb6dad79e81e7bd500e21f31b7beefd3`, `executionAuthorization: NOT_ESTABLISHED`.
  - `verifier/samples/passport-signed-bitflip.json`: **`REJECTED`** (`signature: REJECTED`, `satisfied: false`).
- **Preserved engine & manifest boundaries:**
  - `src/quant/engine.ts:10`: `export const MONTE_CARLO_RUNS = 1000 as const;`
  - `src/quant/history.ts:21`: `const RUNS = 1000;`
  - `src/release-status.js`: all 4 return paths enforce `executionAuthorized: false`.
  - `manifest.yml`: exact **6** scopes (`read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`). *(Note: `AGENTS.md` still contains an outdated reference to "five" scopes; not edited during read-only verification.)*

## 5. Honest Limitations, Deferrals & Release Recommendation

- **Unresolved & explicitly deferred:**
  - **Cross-service TOCTOU** between `multiRoleRepository` and byte-locked `core.ts`/`plan-approvals.ts` is **NOT fixed** and remains deferred (fail-closed gating and `executionAuthorized: false` retained).
  - **`15,000` Monte Carlo iterations** deferred (Forge `256 MB` / `25 s` limits).
  - **Unattended live monitoring (`asApp()`)** deferred; `TEAMGUARD_SCHEDULED_ASSURANCE` and `TEAMGUARD_ANALYSIS_JOBS` remain **OFF** (`revision: 2`, `sealed-snapshot-only`).
  - **Autonomous self-upgradation** deferred.
- **Evidence boundaries (do not overclaim):**
  - Historical forecasting & calibration results at `0822244` ([`synthetic-calibration-validation-84f0655.md`](../historical-calibration/synthetic-calibration-validation-84f0655.md)) are **`SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`**. Live Jira positive forecasting/calibration remains **unverified** (all 6 tested live projects had `0/0` dated released versions).
  - `zkp/` remains an isolated, non-wired prototype (`contextRootsTrusted: false`).
  - Remaining non-blocking notes unchanged: `approve`→`revoke` cycling (32×) can hit `maxApprovals: 64`; `keyPart` stays UTF-8 hex; admin audit events log static `policyVersion`; `src/scheduled-assurance.js:394` integer age rounding; minor `MOBL` wording discrepancy; stale `discoverConfluenceRemoteLinks` copy in `UnifiedReleaseDossier.tsx`; `AGENTS.md` "five" vs actual 6 scopes in `manifest.yml`.
- **Release Recommendation:** **APPROVE** deploying source candidate **`84f0655`** to **Development only** (`5.12.0` OFF, keeping `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` unset) to run two-account hosted governance acceptance. Do **not** deploy to Staging or Production without separate approval after hosted acceptance passes.
