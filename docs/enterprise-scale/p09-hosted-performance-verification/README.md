# P09 — Hosted Performance Verification (Development Only)

**Status:** **COMPLETE** (hosted measurement & mandatory cleanup **PASS**; Development restored to **`5.22.0` OFF**)
**Candidate:** `4893c1d` (P08 source `818f467` + rebuilt `verifier/dist`, `z3/dist`, `pqc/dist`, signed samples, UI build)
**Baseline:** `6630538` (preflight & gate packet) · Previous hosted telemetry baseline: `bdb4358` (`72` paired invocations)
**Site:** `one-atlas-iytd.atlassian.net` (Development only)
**Date:** 22 December 2026 IST

## Deployment Window

| Phase | Development Version | `TEAMGUARD_ANALYSIS_JOBS` | Timestamp (UTC) | `Runs on Atlassian` |
|---|---|---|---|---|
| Before window | `5.20.0` (`4893c1d`) | **OFF** | `2026-12-22T04:00:39Z` | Eligible |
| Benchmark window | **`5.21.0`** (`4893c1d`) | **ON** (temporary) | `2026-12-22T04:05:11Z` | Eligible |
| After cleanup | **`5.22.0`** (`4893c1d`) | **OFF** (removed) | `2026-12-22T04:23:24Z` | Eligible |

- **Never activated:** `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_SCHEDULED_ASSURANCE`, or any execution lease.
- **Unchanged:** Staging (`3.1.0` OFF `aea3fb4`, empty vars), Production (`2.0.0` OFF `641382b`, protected, empty vars), `manifest.yml` (exact 6 scopes, `egresses: []`, `nodejs24.x`, `256 MB`).

---

## 1. Visual Comparison (Measured Hosted Atlassian Cloud Telemetry)

![Hosted Forge Per-Page Latency: Pre-P08 vs P08](p09-before-after-latency.svg)

![P08-D Hosted Advance Decomposition](p09-telemetry-breakdown.svg)

---

## 2. Hosted Paired Comparison: `bdb4358` (Pre-P08) vs `4893c1d` (P08)

Derived strictly by pairing `job_page_read`, `analysis_job_call (call: "advance")`, and `analysis_job_advance_timing` events carrying the identical Forge invocation ID. Raw logs: [dev-logs-p09.txt](dev-logs-p09.txt) (`278` lines, `0 WARN / 0 ERROR / 0 HTTP 429`).

| Metric | Pre-P08 `bdb4358` (`n=72`) | P08 `4893c1d` (`n=71`) | Delta | `%` Change |
|---|---:|---:|---:|---:|
| **Jira REST read P50** *(control)* | `221.5 ms` | `246.0 ms` | `+24.5 ms` | `+11.1%` *(slower host)* |
| **Jira REST read Mean** *(control)* | `226.3 ms` | `265.5 ms` | `+39.2 ms` | `+17.3%` *(slower host)* |
| **Jira REST read P95** *(control)* | `277.3 ms` | `380.0 ms` | `+102.7 ms` | `+37.0%` *(slower host)* |
| **TeamGuard added overhead P50** | `264.5 ms` | **`133.0 ms`** | **`-131.5 ms`** | **`-49.7%`** |
| **TeamGuard added overhead Mean** | `310.3 ms` | **`155.7 ms`** | **`-154.6 ms`** | **`-49.8%`** |
| **TeamGuard added overhead P95** | `576.1 ms` | **`313.5 ms`** | **`-262.6 ms`** | **`-45.6%`** |
| **TeamGuard added overhead Max** | `680.0 ms` | **`406.0 ms`** | **`-274.0 ms`** | **`-40.3%`** |
| **Overhead as `%` of Jira read (mean)** | `137.1%` | **`58.6%`** | `-78.5 pp` | — |
| **Total `advance` P50** | `490.0 ms` | **`383.0 ms`** | **`-107.0 ms`** | **`-21.8%`** |
| **Total `advance` Mean** | `536.6 ms` | **`421.2 ms`** | **`-115.4 ms`** | **`-21.5%`** |
| **Total `advance` P95** | `784.5 ms` | **`674.5 ms`** | **`-110.0 ms`** | **`-14.0%`** |
| **Total `advance` Max** | `903.0 ms` | `904.0 ms` | `+1.0 ms` | `+0.1%` *(Jira max `660 ms`)* |
| **Jira full-page throughput (`63`×100)** | `437.3 issues/s` | `378.3 issues/s` | `-59.0` | `-13.5%` *(slower host)* |
| **TeamGuard full-page throughput (`63`×100)** | `194.2 issues/s` | **`248.7 issues/s`** | **`+54.5`** | **`+28.1%`** |
| **Worker RSS (min–max / mean)** | `116–121 MB` (`119.3`) | `101–125 MB` (`117.5`) | `-1.8 MB` | `-1.5%` |
| **Resolver RSS (min–max / mean)** | `110–138 MB` (`130.3`) | `110–135 MB` (`123.9`) | `-6.4 MB` | `-4.9%` |
| **Range checks (`n=21` / `n=18`)** | P50 `156.0 ms` / mean `162.7 ms` | P50 `172.0 ms` / mean `178.2 ms` | `+16.0 ms` | `+10.3%` *(slower host)* |
| **Boundary checks (`n=3` / `n=3`)** | P50 `157.0 ms` / mean `156.0 ms` | P50 `145.0 ms` / mean `151.0 ms` | `-12.0 ms` | `-7.6%` |
| **Errors / Warnings / HTTP 429s** | `0 / 0 / 0` | `0 / 0 / 0` | `0` | — |

---

## 3. Real Hosted P08-D Telemetry Breakdown (`n=71`, Privacy-Safe Numeric Only)

| Stage | Min (ms) | P50 (ms) | P95 (ms) | Max (ms) | Mean (ms) | Notes |
|---|---:|---:|---:|---:|---:|---|
| `nextReadMs` (`KVS GET #1`) | `20.8` | `26.0` | `41.6` | `142.3` | `28.7` | Load job pointer |
| `authMs` (`requireProjects`) | `109.0` | `144.3` | `223.0` | `383.7` | `152.0` | Runs **in parallel** with `readMs` (P08-A) |
| `readMs` (`search/jql`) | `131.6` | `249.9` | `396.6` | `659.9` | `269.5` | Jira REST page read |
| `parallelIoMs` (`max(auth, read)`) | `152.2` | `250.8` | `397.0` | `660.5` | **`270.7`** | Only **`+1.2 ms`** above `readMs` mean (**`99.2%`** of `authMs` hidden!) |
| `acceptReadMs` (`KVS GET #2`) | `20.0` | `26.4` | `48.7` | `58.2` | `29.7` | Intentionally retained (P08-B) |
| `serializeHashMs` (canonical + SHA-256) | `0.1` | `0.3` | `0.7` | `0.8` | **`0.4`** | **`0.09%`** of total `advance` |
| `acceptWriteMs` (atomic `store.transact`) | `51.1` | `63.7` | `88.8` | `360.1` | **`71.2`** | Single atomic commit (`chunkKey` + `jobKey`, P08-C) |
| `queueMs` (only sealing page) | `0.0` | `0.0` | `163.5` | `249.4` | `19.6` | Async event push on final page |
| `totalMs` | `304.6` | `383.3` | `674.0` | `904.0` | `420.9` | Matches `analysis_job_call` `421.2 ms` |

- **P08 vs P07 prediction:** P07 estimated `requireProjects` at `~120–180 ms` (actual hosted mean **`152.0 ms`**) and CPU serialization/hashing at `0.202 ms` local (actual hosted mean **`0.4 ms`**). Actual hosted added-overhead reduction is **`-49.8%` mean** (`310.3 → 155.7 ms`).

---

## 4. Exact 11-Run Hosted Matrix & Digest Equivalence

| Run | Selection | State | Issues | Pages | Bytes | Result Digest Prefix | UI Read | UI Queue+Analysis (Total) | Deleted |
|---|---|---|---:|---:|---:|---|---:|---:|---|
| `R01` | `FAC-1..25` | `complete` | `25` | `1` | `9,629` | `ac23ea9fb73aa843…` | `1.2 s` | `4.0 s (5.2 s)` | Yes |
| `R02` | `FAC-1..200` | `complete` | `190` | `2` | `68,348` | `05d2e80bb7d4b108…` | `2.7 s` | `4.1 s (6.7 s)` | Yes |
| `R03` | `ITS-13..572` | `complete` | `500` | `6` | `179,806` | `340162fe8d89bbc4…` | `6.4 s` | `3.9 s (10.3 s)` | Yes |
| `R04` | `ITS-13..1071` (1/3) | `complete` | `999` | `10` | `359,451` | **`86911161c538e97c…`** (EXACT) | `10.5 s` | `4.5 s (15.0 s)` | Yes |
| `R05` | `ITS-13..1071` (2/3) | `complete` | `999` | `10` | `359,451` | **`86911161c538e97c…`** (EXACT) | `9.6 s` | `4.0 s (13.6 s)` | Yes |
| `R06` | `ITS-13..1071` (3/3) | `complete` | `999` | `10` | `359,451` | **`86911161c538e97c…`** (EXACT) | `9.8 s` | `4.0 s (13.7 s)` | Yes |
| `R07` | `ITS-13..1072` (1/3) | `complete` | `1,000` | `10` | `359,819` | **`3b43eb516e286cdb…`** (EXACT) | `11.0 s` | `3.9 s (14.9 s)` | Yes |
| `R08` | `ITS-13..1072` (2/3) | `complete` | `1,000` | `10` | `359,819` | **`3b43eb516e286cdb…`** (EXACT) | `10.9 s` | `4.0 s (14.9 s)` | Yes |
| `R09` | `ITS-13..1072` (3/3) | `complete` | `1,000` | `10` | `359,819` | **`3b43eb516e286cdb…`** (EXACT) | `10.7 s` | `4.2 s (15.0 s)` | Yes |
| `R10` | `TGEXEC` (all issues) | `complete` | `5` | `1` | `3,010` | `08631e3d524f539d…` *(abstains on unestimated `TGEXEC-5`)* | `1.4 s` | `4.4 s (5.8 s)` | Yes |
| `R11` | `HAM` (empty) | `complete` | `0` | `1` | `878` | `a2a567bb601ef845…` *(empty abstention)* | `1.2 s` | `1.0 s (2.2 s)` | Yes |

- **Forecast honesty & R10 note:** `TGEXEC-5` (created in the earlier live-execution acceptance window with `originalEstimate: null`) is now inside `TGEXEC`, so running `TGEXEC` with **no key range** read all 5 issues and **honestly abstained** on `TGEXEC-5` (`Nothing was guessed`). No extra 12th run was executed to stay strictly within the approved 11-run budget.
- **UI read time at `1,000` issues:** `14.0 / 11.6 / 12.4 s` (`bdb4358`) → **`11.0 / 10.9 / 10.7 s`** (`4893c1d`). Total end-to-end: `17.9 / 15.6 / 16.5 s` → **`14.9 / 14.9 / 15.0 s`**.
- **TeamGuard console errors:** `0`.

---

## 5. Mandatory Cleanup & Safety Verification — **PASS**

- **Storage before disable:** `0` records, `0` snapshot parts, `0` result parts, `0` user slots, `0` site slots (exact match to baseline).
- **Flag removed & OFF redeploy:** `TEAMGUARD_ANALYSIS_JOBS` unset; **`5.22.0` (`4893c1d`) OFF** deployed `2026-12-22T04:23:24Z` (`Runs on Atlassian` eligible).
- **Variables verified:** Development holds only the 3 `TEAMGUARD_GRAPH_PILOT_*` vars. Staging and Production are **empty**.
- **Governance audit:** Primary audit chain verified at **sequence `21`** (`valid: true, complete: true`); multi-role audit **`0` events**. Execution disabled, no active lease.
- **9 protected Jira fixtures verified intact (`TGEXEC-1`–`5`, `KTG-1`–`4`):** exact titles, statuses, estimates, and `TGEXEC-5` `labels: []`.
- **Zero Jira writes:** JQL `created >= -60m OR updated >= -60m` returned `{"issues":[],"isLast":true}`.

---

## 6. Remaining Concurrency & Evidence Limitations

1. **No CAS on plain Forge KVS keys:** `store.transact()` guarantees atomic `chunkKey` + `jobKey` commits (zero orphan chunks), and `loadOwned` is intentionally retained (P08-B), but two concurrent `advance()` calls for the exact same page index remain last-writer-wins (never mismatched).
2. **Hosted `advance` max:** `904.0 ms` vs `903.0 ms` reflects a single Jira REST `660 ms` tail spike during the P09 window.
3. **Unestimated datasets:** `25`, `190`, `500`, `999`, `1,000`, and `TGEXEC` (with `TGEXEC-5`) all abstain deterministically; no full CPM/Monte Carlo forecast is claimed at scale.
4. **No extra 12th run:** `TGEXEC-1..4` was not re-run separately to honor the exact approved 11-run budget.

## Artifacts
- [dev-logs-p09.txt](dev-logs-p09.txt) — raw Forge logs (`278` lines, telemetry only, no issue content)
- [telemetry-comparison.json](telemetry-comparison.json) — exact machine-readable comparison
- [p09-before-after-latency.svg](p09-before-after-latency.svg) — before/after latency chart
- [p09-telemetry-breakdown.svg](p09-telemetry-breakdown.svg) — P08-D hosted mean decomposition chart
- [generate-report-assets.mjs](generate-report-assets.mjs) — reproducible analysis script
