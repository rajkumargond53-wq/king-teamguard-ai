# Development 5.3.0 (`0a2e53c`): Rovo envelope and receipt-parity fixes, memory investigation and hosted verification

Date: 20 December 2026. Baseline `8b282a5`. Approved scope: fix the two hosted defects found on 5.2.0, investigate the 1.7 → 23 MB array-buffer figure, run the gates, redeploy to Development only, and verify on the hosted site.

**Overall:**
- Both defects are fixed and verified on the hosted site.
- The array-buffer difference is **not a regression**, shown by controlled measurement (below).
- Full-release passed on the clean commit. All four `npm audit` checks report 0 vulnerabilities.
- No Jira, Confluence or governance-storage writes. Scheduled assurance and background jobs stay OFF. No scope change. Staging and Production are unchanged.

## 1. Rovo invocation envelope (defect 1)

**Diagnosis:**
- The 13 December hosted evidence (docs/PHASE_5_UNIFIED_FEASIBILITY.md 5B.8) identified `orgId` as the only extra top-level key Rovo sends. `src/rovo-read.js` already ignores it.
- The `4040432` allowlist in `src/release-status-handler.js` did not, so it refused the call (`INVALID_INPUT`, 2 events on 5.2.0).
- On 5.3.0 the new privacy-safe telemetry recorded the **actual hosted envelope** at 22:13:46Z:

```
{"event":"release_status_envelope","envelope":{"declaredInputs":["context","deadline","projectKey","seed"],"platformMetadata":["orgId"],"unknownFieldCount":0,"unknownFieldCategories":[]}}
```

**Fix:**
- Exactly one platform key, `orgId`, is tolerated. Its value is never read, returned, stored or logged; a test uses a throwing getter to prove this.
- Identity still comes only from the verified invocation (`installation.contexts[0].cloudId` and `principal.accountId`).
- The business-input allowlist is unchanged.
- Every other unknown key is still refused, including `orgid`, `OrgId`, `accountId`, `inputs`, top-level `cloudId` and injected text. Refusals now log only a count and fixed categories: no key names, no values.
- New refusals: a `context` that is not an object, and more than 32 top-level keys.
- `orgId` cannot change the site: a `context.cloudId` mismatch still returns `SITE_MISMATCH`, and a flat context still returns `CONTEXT_UNAVAILABLE`.

**Hosted result:**
- In Ask Rovo, "TeamGuard Decision Agent" was asked for TGEXEC, seed 314159, deadline 2027-02-15.
- It returned verdict `PARTIAL_UNVERIFIED`, statusDigest `4514abb4a63c1c5b9e7901af6ad8a1b34261ba650b87e0342b0e0035f1e0ebb6`, Jira receipt digest `2a8ab7ceb0adbf6af43fe5fae0ef1805f59433c77fd52bc709b6946fc53cd776` and semantic digest `c9c412544e5e533411c5efa931d0e856c8ec144720b0c77c1def4db833ab2121`.
- The verdict is the same as the UI's server verdict. statusDigests differ between separate reads because they bind each read's `capturedAt`.
- 0 `release_status_refused` events since the deploy.

## 2. Receipt parity (defect 2)

**Cause:**
- The receipt's `mathematicalResultHash` covers `normalizedInput.capturedAt`.
- The locked engine also hashes `capturedAt` into `cpm.inputHash` and `monteCarlo.inputHash`, and `monteCarlo.resultHash` covers those. This was found by diffing two real receipts 45 s apart.
- So two reads of unchanged Jira always differ, and comparing hashes could never match.

**Fix:**
- New file `src/receipt-equivalence.ts`. `receiptSemanticDigest` is the SHA-256 of canonical JSON (`king-receipt-semantic-1`) over schema, algorithm and engine versions; the normalized input **without** `capturedAt`; the graph snapshot hash; and the full result **except** those three capture-bound hashes.
- Every computed value stays in the digest: durations, critical path, node timings, percentiles, deadline probability, seed and run count.
- Receipts, their hashes, timestamps, verification and signing are untouched. The digest is a comparison key only.
- The server returns `jira.semanticDigest` and binds it into `statusDigest`.
- The dossier compares it and reports one of four outcomes: same receipt, same analysis (read at a different time), different analysis, or unconfirmed. The outcome is bound into the dossier digest.
- A real Jira change, a different seed or deadline, an edited result or a different engine version all still show as different.
- Also fixed: the shared release-status readers now normalize the deadline the way the Rovo path does (`parseUtcDeadline`), so `…00Z` and `…00.000Z` read the same analysis on every entry point. This was found by the new test.

**Hosted result:**
- The dossier was built on the TGEXEC analysis.
- It shows "Partial — unverified", digest `cd247a8bfa1e6d51…`, Server verdict `PARTIAL_UNVERIFIED`, execution not authorized.
- The server row reads: "Server verdict PARTIAL_UNVERIFIED for TGEXEC (same service as Rovo and MCP). **Same analysis as this page (read at a different time).**"
- The 5.2.0 "digest differs … Rerun the analysis to match" item is gone.

## 3. Array-buffer memory: 1.7 MB vs 23 MB

**Method:**
- `memory-investigation/ab-memory.mjs`: local and synthetic, with invented issues and an in-memory store.
- Baseline `bdb4358` was exported with `git archive` (no worktree). The candidate is the tree whose job code is byte-identical to `4040432` and `0a2e53c`: `engine.ts`, `runtime/engine.js`, `scale-job.ts`, `analysis-jobs.js` and `scale-workload.js` are identical between `bdb4358` and `0a2e53c`.
- Variants were interleaved with alternating order, one fresh process per trial, on node v24.24.0, darwin-arm64.
- Per trial it records: array-buffer, external, heap and RSS samples at every stage without GC (as the benchmark does), immediately after a forced `gc()`, and "settled" (GC and a 50 ms wait, three times); peak RSS (`resourceUsage`); and counted typed-array allocations (constructor calls and bytes, via transparent subclasses).


**Run 1: default GC, 30 interleaved rounds**

| Variant | Cell | n | Step p50 / p95 ms | Peak RSS p50 / p95 / max MB | Sampled array-buffer peak p50 / p95 / max MB | High-mode runs | After forced GC p50 / max MB | Settled max MB | Typed-array allocations per step | Result digests |
|---|---|---:|---|---|---|---|---|---|---|---|
| bdb4358 | estimated 1000 | 30 | 74.8 / 79.1 | 160.72 / 163.09 / 163.22 | 23.03 / 23.03 / 23.03 | 20/30 | 22.25 / 22.90 | n/a | 3001 arrays, 24,008,000 B | 1 |
| candidate (job code of 4040432 = 0a2e53c) | estimated 1000 | 30 | 74.9 / 83.3 | 160.45 / 163.73 / 164.09 | 23.03 / 23.03 / 23.03 | 22/30 | 22.07 / 22.99 | n/a | 3001 arrays, 24,008,000 B | 1 |
| bdb4358 | estimated 200 | 30 | 21.0 / 21.8 | 112.00 / 112.98 / 113.31 | 4.72 / 4.72 / 4.72 | 0/30 | 3.39 / 4.58 | n/a | 601 arrays, 4,808,000 B | 1 |
| candidate (job code of 4040432 = 0a2e53c) | estimated 200 | 30 | 21.0 / 21.9 | 111.73 / 113.16 / 113.25 | 4.72 / 4.72 / 4.72 | 0/30 | 3.26 / 4.67 | n/a | 601 arrays, 4,808,000 B | 1 |
| bdb4358 | unestimated 1000 | 30 | 27.8 / 32.6 | 119.41 / 120.80 / 121.28 | 0.14 / 0.14 / 0.14 | 0/30 | 0.14 / 0.14 | n/a | 0 arrays, 0 B | 1 |
| candidate (job code of 4040432 = 0a2e53c) | unestimated 1000 | 30 | 27.7 / 29.2 | 119.31 / 121.14 / 121.36 | 0.14 / 0.14 / 0.14 | 0/30 | 0.14 / 0.14 | n/a | 0 arrays, 0 B | 1 |

**Run 2: default GC + settled samples, 30 rounds**

| Variant | Cell | n | Step p50 / p95 ms | Peak RSS p50 / p95 / max MB | Sampled array-buffer peak p50 / p95 / max MB | High-mode runs | After forced GC p50 / max MB | Settled max MB | Typed-array allocations per step | Result digests |
|---|---|---:|---|---|---|---|---|---|---|---|
| bdb4358 | estimated 1000 | 30 | 74.5 / 80.7 | 162.70 / 168.94 / 169.03 | 23.03 / 23.03 / 23.03 | 22/30 | 0.14 / 22.84 | 0.14 | 3001 arrays, 24,008,000 B | 1 |
| candidate (job code of 4040432 = 0a2e53c) | estimated 1000 | 30 | 74.6 / 78.8 | 161.81 / 163.84 / 167.47 | 23.03 / 23.03 / 23.03 | 25/30 | 0.14 / 22.84 | 0.14 | 3001 arrays, 24,008,000 B | 1 |

**Run 3: --single-threaded-gc control, 20 rounds**

| Variant | Cell | n | Step p50 / p95 ms | Peak RSS p50 / p95 / max MB | Sampled array-buffer peak p50 / p95 / max MB | High-mode runs | After forced GC p50 / max MB | Settled max MB | Typed-array allocations per step | Result digests |
|---|---|---:|---|---|---|---|---|---|---|---|
| bdb4358 | estimated 1000 | 20 | 80.9 / 84.1 | 165.73 / 166.70 / 166.91 | 23.03 / 23.03 / 23.03 | 20/20 | 0.14 / 0.14 | 0.14 | 3001 arrays, 24,008,000 B | 1 |
| candidate (job code of 4040432 = 0a2e53c) | estimated 1000 | 20 | 81.4 / 85.1 | 165.81 / 166.78 / 167.59 | 23.03 / 23.03 / 23.03 | 20/20 | 0.14 / 0.14 | 0.14 | 3001 arrays, 24,008,000 B | 1 |

**Findings:**
- **Allocation is identical.** Each 1,000-issue estimated step allocates exactly 3,001 typed arrays (24,008,000 B, three 1,000-run `Float64Array`s per issue), and so does each revalidating read, in every trial of both variants. The same holds at 200 issues (601 arrays). No estimates: 0.
- **Nothing is retained.** The settled array-buffer level is 0.14 MB in every trial of both variants.
- **The 23 MB is transient garbage counted before it is collected.** Each sample is either 23.03 MB (all 24,008,000 B still counted) or 0.14 MB (all freed). Which one depends on whether a GC ran before the sampling point.
  - On default flags, even a forced `gc()` leaves about 22 MB counted until V8's concurrent array-buffer sweeper finishes.
  - With `--single-threaded-gc`, the same forced `gc()` frees it immediately in 40 of 40 trials.
- **Equal frequency across variants.** The high mode occurred in 42 of 60 baseline trials and 47 of 60 candidate trials. Two-sided Fisher exact p = 0.40.
  - The earlier "1.7 MB" baseline median came from 12 trials whose median fell in the low mode; its own p95 was already 23 MB.
  - The 5.2.0 "23 MB" median fell in the high mode.
  - The true peak is about 24 MB of short-lived Monte Carlo buffers in **both** versions.
- **RSS, latency and results are equal.**
  - Peak RSS p50 differs by −0.9 to +0.1 MB (candidate minus baseline). p95 is within 0.7 MB, apart from one baseline outlier (168.9 MB in run 2).
  - Step p50 is equal within 0.5 ms.
  - Every result digest is identical.
- **Zero-Copy preserved.** No job or engine code changed.

## 4. Gates and artifacts

**Derived artifacts regenerated:**
- `formal-assurance/verify.sh --write` → `digests.implementation` `c18b82377e37fc0048b723743077e9d537c0236da4beb5592f6225c92401ef49`.
- Verifier, PQC and Z3 builds, plus the Z3 and PQC sample scripts.
- `vite build`.
- `verifier/samples/historical/` untouched. Preservation check PASS.

**Targeted tests:**
- New `receipt-equivalence.test.ts` (3).
- `release-status-parity.integration.test.ts`: 8, up from 5 (3 new).
- `release-dossier.test.tsx`: 9, with the parity assertions updated.
- Related suites: 64 of 64 pass. UI `tsc` is clean.

**Full release:** `node tools/test-accel/run.mjs full-release` on clean `0a2e53c`: **PASS** in 847,237 ms.

| Step | Result |
|---|---|
| ui-typecheck, pqc-typecheck | PASS |
| vitest-full | 1,536/1,536 |
| playwright-full | 226/226 |
| forge-lint | "No issues found." |
| preservation-check, preservation-negatives | PASS, 16/16 |
| ci-self-test | 33/33 |
| forge-bundle-check | 7 entry points, 0 errors |
| build-and-lean, verifier and assurance checksums, diff-check | PASS |

Evidence is recorded valid for HEAD `0a2e53c`.

**`npm audit --json`:** root, UI, `pqc` and `z3` each report 0 vulnerabilities.

## 5. Deployment

| Item | Result |
|---|---|
| Source | `0a2e53c`, clean tree (handover edit stashed). Manifest, package files and lockfile are unchanged from `4040432`, so the 6 scopes are unchanged. |
| Deploy | `forge deploy --non-interactive -e development`, 22:09:41–22:11:10Z. Result: **5.3.0**, eligible for Runs on Atlassian. |
| Installations | Jira `73db9d4e…` and Confluence `b7dd8ed4…` on major 5, Up-to-date. No re-consent needed. |
| Other environments | Staging (`641382b`, 01:29:26Z) and Production (`641382b`, 01:56:26Z) unchanged. |
| Variables | Only `TEAMGUARD_GRAPH_PILOT_*`. Jobs and scheduled assurance are OFF. |
| Rollback | Local tag `dev-rollback-4040432` (5.2.0). |

## 6. Other hosted observations (Chrome, read-only)

- Analysis: complete, 4 issues and 2 links, engine 78.14 ms. Decision Immune: `healthy`.
- Confluence discovery ran with 0 links found.
- Responsive layout: the window stayed at 800 px wide, and the app collapsed its sidebar into a menu button. This is the narrow-width evidence that was missing on 5.2.0.
- Console: 0 TeamGuard errors (8 Jira Statsig telemetry errors only).
- Forge logs, 22:11–22:15Z: 14 INFO, 0 WARN, 0 ERROR, 0 refusals, 0 scheduled-tick events.
- `decision_analysis` latencies: 372, 388, 469, 482, 657 and 1,544 ms (the last was the first, cold call).

## 7. Remaining limitations

- **Safari:** blocked; computer use can only view Safari, not click or type.
- **External MCP client:** blocked; none is connected. MCP shares the handler, and local tests cover it.
- **Rovo ↔ UI semantic-digest equality** was not displayed side by side on the hosted site. The UI does not render the semantic digest; it shows only the comparison outcome. Equality is asserted by the integration test.
- **Not exercised on the hosted site:** positive Confluence discovery (needs a Jira write) and the hosted 1,000-issue scale run (needs jobs ON).
- **By design:** VERIFIED stays unreachable (`serverAuthorizationVerified: false`).
