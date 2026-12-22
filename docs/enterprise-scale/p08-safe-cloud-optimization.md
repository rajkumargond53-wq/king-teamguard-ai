# P08 — Safe Cloud Performance Optimization

**Status:** **COMPLETE (local candidate validated; NOT deployed)**
**Candidate commits:** `818f467` (P08 source, tests, formal manifest) → `4893c1d` (rebuilt `verifier/dist`, `z3/dist`, `pqc/dist`, regenerated signed samples, UI build)
**Baseline:** `5dc5cb4` (P07 profiling report)
**Protected validated release:** `aea3fb4` (Dev `5.19.0` OFF, Staging `3.1.0` OFF; Prod `2.0.0` `641382b` protected)
**Date:** 22 December 2026 IST
**Scope:** Local only. Zero deployments, hosted flag activation, Jira writes, permission changes, Production changes, new dependencies, or `git push`. Stops before **P09** hosted benchmarking.

---

## 1. Objective & Design Decisions

P07 ([p07-deep-performance-profiling.md](p07-deep-performance-profiling.md)) proved that `>99%` of TeamGuard's `310.3 ms` mean (`264.5 ms` P50) added per-page latency over native Jira REST (`226.3 ms` mean) is sequential remote I/O — local CPU serialization/hashing is only `0.202 ms` (`0.06%`).

P08 evaluates and implements only optimizations proven safe against authorization, cancellation, concurrency, atomicity, and determinism invariants:

| Item | Decision | Rationale & Files |
|---|---|---|
| **P08-A — Parallel `authorize()` + Jira read** | **IMPLEMENTED** | In [`src/analysis-jobs.js`](../../src/analysis-jobs.js), `advance()` runs `authorize(caller, next.projectKeys)` and `readPage(...)` (or `readBoundary(...)`) concurrently via `Promise.allSettled`. Nothing is persisted, returned, or passed downstream unless `authorize` returns strictly `true`. Any `false` or throw immediately discards retrieved data and fails closed with `AUTHORIZATION_REVOKED` via `acceptPage` / `acceptBoundaryCheck`. |
| **P08-B — Duplicate `KVS GET #2` (`loadOwned`)** | **RETAINED (not dropped)** | Plain Forge KVS keys lack conditional CAS (`EQUAL_TO`). Dropping the second `loadOwned` read inside `acceptPage` ([`src/quant/scale-job.ts`](../../src/quant/scale-job.ts)) would widen the cancellation, expiry, and concurrent-advance TOCTOU window from `<1 ms` across the entire `~226 ms` Jira `readPage` flight, risking resurrection of cancelled jobs and lost `chunkDigests` updates. Documented in source and covered by regression test. |
| **P08-C — Atomic `store.transact()` commit** | **IMPLEMENTED** | In [`src/quant/scale-job.ts`](../../src/quant/scale-job.ts), `acceptPage()` now commits `chunkKey` and `jobKey` atomically in a single `store.transact([{ set: [cKey, { digest, chunk }] }, { set: [jKey, record] }])` call (2 ops, limit 25) whenever `store.transact` is available. Eliminates 1 sequential KVS write round-trip **and** prevents orphan chunks on crash between writes. Non-transactional stores retain the existing chunk-first sequential fallback. |
| **P08-D — Privacy-safe timing telemetry** | **IMPLEMENTED** | `createAnalysisJobService` accepts optional `onAdvanceTiming(metrics)` (wired to `audit('analysis_job_advance_timing', metrics)` in [`src/jira-admin-page.js`](../../src/jira-admin-page.js)). Emits strictly finite numeric fields (`nextReadMs`, `authMs`, `readMs`, `parallelIoMs`, `acceptMs`, `acceptReadMs`, `acceptWriteMs`, `serializeHashMs`, `queueMs`, `totalMs`). Zero tenant IDs, account IDs, project keys, job IDs, or issue keys. |

---

## 2. Preservation & Lock Verification

Checked before editing:
- `src/analysis-jobs.js`: `NOT_IN_INVENTORY`
- `src/quant/scale-job.ts`: `NOT_IN_INVENTORY`
- `src/jira-admin-page.js`: `IN_INVENTORY` (`requireExactSource: false`, export-checked only)

**Unchanged:** all mathematical engines, `1,000` Monte Carlo iterations, Lean 4 proofs (`26` theorems, `5,455` temporal states), Z3 & ML-DSA-65 cryptographic mechanisms, `manifest.yml` (exact 6 scopes, `egresses: []`), `package*.json` (zero new dependencies), and byte-identical `verifier/samples/historical/4.18.0/*` receipts.

---

## 3. Adversarial & Regression Test Coverage

Added **7** P08 tests in [`static/main-custom-ui/src/quant/analysis-jobs.test.ts`](../../static/main-custom-ui/src/quant/analysis-jobs.test.ts) and updated the mid-write crash scenario in [`static/main-custom-ui/src/quant/scale-job.chaos.test.ts`](../../static/main-custom-ui/src/quant/scale-job.chaos.test.ts):

1. **P08-A parallel start:** confirms `authorize` and `readPage` both begin before either resolves.
2. **P08-A fail-closed on denial/throw:** `authorize` returning `false` or throwing discards retrieved page (`SCALE-SECRET-99` absent from store), writes zero chunks, queues zero events, throws `AUTHORIZATION_REVOKED`.
3. **P08-A boundary check fail-closed:** `authorize` failure during `boundaryCheck` discards boundary result, leaves zero chunks, throws `AUTHORIZATION_REVOKED`.
4. **P08-B cancellation during in-flight read:** cancelling while `readPage` is pending causes retained `loadOwned` in `acceptPage` to throw `JOB_CANCELLED` with zero new chunks.
5. **P08-B/C concurrent duplicate `advance()`:** two concurrent advances for the same page complete harmlessly with intact `chainDigest` and matching final `resultDigest`.
6. **P08-C atomic transaction failure:** `store.transact` throwing leaves **zero** orphan chunk (both in `analysis-jobs.test.ts` and `scale-job.chaos.test.ts`); retry succeeds with exact matching `baselineDigest` / `resultDigest`.
7. **P08-D telemetry privacy:** confirms all 10 timing keys are finite non-negative numbers and zero forbidden identifiers (`SITE_A`, `SITE_B`, `user-alice`, `SCALE`, `jobId`, `SCALE-1`) appear in serialized output.

Targeted job suite: **`6/6` files, `105/105` tests PASS** (`tsc --noEmit` clean).

---

## 4. Controlled Local Comparative Benchmark (Synthetic Delayed I/O — NOT Hosted)

> [!IMPORTANT]
> The numbers below are **local Node.js v24.24.0 synthetic delayed-I/O measurements** (`10` runs per mode, `100`-issue workload). They are **not** hosted Atlassian Forge measurements. Real hosted latency must be measured in **P09** after separate deployment approval.

Modeled per-call remote latencies (anchored to P07): `KVS GET = 30 ms`, `KVS SET / TRANSACT = 45 ms`, `authorize = 60 ms`, `Jira readPage = 226 ms`.

| Metric | Pre-P08 Sequential Model | P08 Optimized Code Path | Delta |
|---|---|---|---|
| **End-to-end mean (`10` runs)** | `444.4 ms` (`441.4–456.7 ms`) | **`338.7 ms`** (`335.1–345.6 ms`) | **`-105.7 ms` (`-23.8%`)** |
| **Added overhead over `226 ms` Jira read** | `218.4 ms` | **`112.7 ms`** | **`-105.7 ms` (`-48.4%`)** |

**P08 telemetry breakdown (mean across 10 synthetic runs):**
- `nextReadMs`: `31.5 ms`
- `authMs`: `61.22 ms` (completely hidden behind `readMs`: `227.17 ms`)
- `parallelIoMs`: `227.25 ms`
- `acceptReadMs`: `31.21 ms` (intentionally retained per P08-B)
- `serializeHashMs`: `1.09 ms`
- `acceptWriteMs`: `46.56 ms` (single atomic `store.transact` instead of 2 sequential `store.set`)
- `totalMs`: `338.57 ms`

**Projected hosted impact (unverified until P09):**
- Eliminating 1 sequential `requireProjects` RTT behind `readPage` plus 1 sequential KVS write RTT via `store.transact` is projected to save roughly `~100–225 ms` per page on hosted Forge (actual savings depend on real hosted `requireProjects` and `store.transact` latency relative to `readPage`).

---

## 5. Derived Artifacts & Consolidated Full-Release Validation

Because `src/**/*.[jt]s` changed, derived artifacts were regenerated in strict order:
1. `sh formal-assurance/verify.sh --write` → `26` kernel-checked Lean 4 theorems, `6` negative proofs rejected, `190` policy & `90` approval comparisons, `3` parser rejections, `7` semantic mutations, `14` artifact tampering cases rejected.
2. `npm --prefix static/main-custom-ui run build:verifier` (`verifier/dist`)
3. `npm --prefix z3 run build` (`z3/dist`) & `npm --prefix pqc run build` (`pqc/dist`)
4. `node z3/dist/king-z3-sample.mjs verifier/samples` & `node pqc/dist/king-pqc-sample.mjs verifier/samples`
5. `npm --prefix static/main-custom-ui run build` (engine + formal verification + Vite build)

**Consolidated `full-release --workers=1` (`4893c1d`):**
- **Status:** **`14/14` gates PASS** in **`857.6 s`**
- **Vitest:** **`127/127` files, `1,671/1,671` tests PASS** (+7 new P08 tests vs `1,664`)
- **Playwright (`--workers=1`):** **`227/227` PASS** (`11.5m`)
- **Typechecks:** UI, `pqc`, `z3` **PASS**
- **Forge lint & bundle check:** **PASS** (`7` entry points, `47` JS, `15` TS, `0` errors)
- **Preservation:** **`PASS`** (`problems: []`), **`26/26`** negative tests
- **Verifier checksums:** `verifier/dist` & `verifier/assurance/dist` **OK**
- **CI self-test & `git diff --check`:** **PASS**
- **4× `npm audit --json`:** root `0`, `static/main-custom-ui` `0`, `pqc` `0`, `z3` `0` vulnerabilities
- **Historical receipts:** `verifier/samples/historical/4.18.0/*` byte-identical (unchanged)

---

## 6. Remaining Limits & Next Step

- **No hosted validation yet:** all P08 latency gains above are local synthetic delayed-I/O measurements.
- **P08-B retained intentionally:** the second `loadOwned` read remains until Forge KVS supports conditional CAS on job records.
- **Next step (requires separate approval):** **P09** — deploy to Development OFF (or approved benchmark environment) and measure actual hosted `analysis_job_advance_timing` metrics.
