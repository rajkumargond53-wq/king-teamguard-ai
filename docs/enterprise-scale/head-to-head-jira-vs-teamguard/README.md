# Native Atlassian Jira vs KING TeamGuard AI — Comparative Performance Benchmark

- **Date:** 22 December 2026 (IST)
- **Baseline commit:** `f9e6476` (Development **`5.19.0` OFF**, `Build aea3fb4`)
- **Prior direct head-to-head report found in repo/git history:** **NONE.** Prior reports measured TeamGuard enterprise scale across releases (`641382b` → `bdb4358` → `0805a30`) without a dedicated apples-to-apples Native Jira vs TeamGuard comparative report.
- **Reproducible runner & raw artifacts:** [run-benchmark.mjs](run-benchmark.mjs) · [benchmark-results.json](benchmark-results.json) · [hosted-latency-breakdown.svg](hosted-latency-breakdown.svg) · [local-engine-cold-vs-warm.svg](local-engine-cold-vs-warm.svg)
- **Safety:** Zero source changes, zero Jira writes, zero deployments, zero permission changes, zero runtime flag activation, zero fabricated Jira metrics.

> [!IMPORTANT]
> **Live authenticated Jira REST/UI execution is `BLOCKED` in this CLI-only session** (no `/browser` MCP or API tokens are available, and per `AGENTS.md` credentials are never inspected; `TEAMGUARD_ANALYSIS_JOBS` remains OFF).
> Rather than fabricate unmeasured Jira timings, this benchmark combines:
> 1. **Real paired hosted Atlassian Cloud telemetry** already captured from the same Forge invocations in [dev-logs-window-0436-0448Z.txt](../hosted-precision-bdb4358/dev-logs-window-0436-0448Z.txt) (**72 paired page calls**, **12 complete runs**, **0 WARN / 0 ERROR / 0 HTTP 429**).
> 2. **Fresh local TeamGuard engine compute** (`src/quant/runtime/engine.js`) across **all 6 exact requested sizes** (`25, 50, 100, 200, 500, 1,000` synthetic issues; **1 cold + 15 warm runs** each = **96 executions**), **explicitly separated** because native Jira has no equivalent CPM / Monte Carlo operation.

---

## 1. Visual Comparison

![Hosted Latency Breakdown: Native Jira REST vs TeamGuard Pipeline](hosted-latency-breakdown.svg)

![Local Synthetic Engine Compute: Cold vs Warm](local-engine-cold-vs-warm.svg)

---

## 2. Apples-to-Apples Hosted Comparison: Jira REST Read vs TeamGuard Per-Page Pipeline (`bdb4358`, Real Atlassian Cloud)

Derived strictly by pairing `job_page_read` and `analysis_job_call (call: "advance")` events carrying the **identical Forge invocation ID** in `dev-logs-window-0436-0448Z.txt` (`one-atlas-iytd.atlassian.net`, `asUser()` permissions, 100-issue pages):

| Metric | Native Jira REST Read (`job_page_read`) | TeamGuard `advance` Call (Jira Read + Validate + SHA-256 + Chunked KVS) | TeamGuard Added Overhead (`advance - jira`) | `%` Difference (vs Raw Jira Read) |
|---|---:|---:|---:|---:|
| **Min (ms)** | `154.0` | `413.0` | `+214.0` | `+139.0%` |
| **P50 (ms)** | **`221.5`** | **`490.0`** | **`+264.5`** | **`+119.4%`** |
| **P95 (ms)** | **`277.3`** | **`784.5`** | **`+576.1`** | **`+207.8%`** |
| **Max (ms)** | **`339.0`** | **`903.0`** | **`+680.0`** | **`+200.6%`** |
| **Mean (ms)** | **`226.3`** | **`536.6`** | **`+310.3`** | **`+137.1%`** |
| **Share of `advance` call (mean)** | **`42.2%`** | `100.0%` | **`57.8%`** | — |
| **Throughput (63 full 100-issue pages)** | **`437.3 issues/s`** | **`194.2 issues/s`** | — | **`-55.6%`** *(cost of durable integrity)* |
| **Errors / Retries / HTTP 429s** | `0 / 0 / 0` | `0 / 0 / 0` | — | — |

- **Additional hosted guard checks (not performed by raw Jira search):**
  - `21` range checks (`job_range_check`): P50 **`156.0 ms`**, P95 **`190.0 ms`**, max **`244.0 ms`**.
  - `3` exact 1,000-issue boundary checks (`job_boundary_check`): **`157, 154, 157 ms`** (mean **`156.0 ms`**).
- **Hosted memory (`job_page_read` & `analysis_job_step`):** worker RSS **`116–121 MB`**, heap **`21–27 MB`** (resolver max `138 MB` in `bdb4358`, `127 MB` in `5.5.0` `0805a30`; all far below `256 MB` Forge limit).
- **Hosted CPU %:** **NOT EXPOSED** by the Atlassian Forge runtime (marked unavailable, not estimated).

### Per-Run Hosted Decomposition (`bdb4358`, Real Jira Data)

| Run | Issues | Pages | Jira Read Sum (ms) | TeamGuard Page Overhead Sum (ms) | `advance` Sum (ms) | Jira % of `advance` | Queue (ms) | Worker Step (ms) | Boundary Check (ms) | RSS (MB) | State |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `R10` (`HAM`) | `0` | `1` | `174` | `367` | `541` | `32.2%` | `606` | `298` | `0` | `120` | `complete` (`empty`) |
| `R12` (`TGEXEC`) | `4` | `1` | `184` | `680` | `864` | `21.3%` | `966` | `300` | `0` | `121` | `complete` *(real forecast)* |
| `R09` (`FAC-1..25`) | `25` | `1` | `209` | `550` | `759` | `27.5%` | `703` | `308` | `0` | `120` | `complete` |
| `R11` (`MC`) | `56` | `1` | `294` | `383` | `677` | `43.4%` | `747` | `230` | `0` | `121` | `partial` (`MOBL-12`) |
| `R08` (`FAC-1..200`) | `190` | `2` | `524` | `661` | `1,185` | `44.2%` | `545` | `429` | `0` | `120` | `complete` |
| `R07` (`ITS-13..572`) | `500` | `6` | `1,224` | `2,077` | `3,301` | `37.1%` | `681` | `571` | `0` | `120` | `complete` |
| `R04` (`ITS-13..1071` #1) | `999` | `10` | `2,237` | `3,162` | `5,399` | `41.4%` | `768` | `1,278` | `0` | `118` | `complete` |
| `R05` (`ITS-13..1071` #2) | `999` | `10` | `2,177` | `2,685` | `4,862` | `44.8%` | `590` | `884` | `0` | `120` | `complete` |
| `R06` (`ITS-13..1071` #3) | `999` | `10` | `2,054` | `2,798` | `4,852` | `42.3%` | `871` | `1,310` | `0` | `120` | `complete` |
| `R01` (`ITS-13..1072` **cold**) | `1,000` | `10` | `2,690` | `3,031` | `5,721` | `47.0%` | `1,829` | **`2,486`** | `157` | `116` | `complete` |
| `R02` (`ITS-13..1072` warm) | `1,000` | `10` | `2,372` | `3,068` | `5,440` | `43.6%` | `979` | `1,349` | `154` | `118` | `complete` |
| `R03` (`ITS-13..1072` warm) | `1,000` | `10` | `2,157` | `2,876` | `5,033` | `42.9%` | `857` | `1,269` | `157` | `118` | `complete` |

*Cross-version hosted worker-step optimization (`641382b` → `bdb4358`, allocation-free `utf8Bytes`/`splitUtf8`):*
- `25` issues: `1,103 → 308 ms` (**`-72.1%` / `3.6×` faster**)
- `190` issues: `1,687 → 429 ms` (**`-74.6%` / `3.9×` faster**)
- `500` issues: `2,815 → 571 ms` (**`-79.7%` / `4.9×` faster**)
- `999` issues (median of 3): `5,588 → 1,278 ms` (**`-77.1%` / `4.4×` faster**)
- *(Ref: Development `5.5.0` `0805a30` measured `29` page reads P50 `236 ms` / P95 `405 ms` / max `429 ms`; `999` worker `1,414 ms`; `1,000` worker `1,001 ms`; resolver RSS max `127 MB`.)*

---

## 3. TeamGuard-Only Capability: Local Synthetic Engine Compute (`25–1,000` Issues)

**NOT equivalent to Jira retrieval** — native Atlassian Jira does not compute CPM, 1,000-draw seeded Monte Carlo distributions, or SHA-256 input/result hashes. Measured locally via `node docs/enterprise-scale/head-to-head-jira-vs-teamguard/run-benchmark.mjs` (`Apple M1`, `8 GB RAM`, Node `v24.24.0`, `seed: 20261220`, **1 cold + 15 warm runs** per size):

| Issues | Edges | Cold Wall (ms) | Cold CPU (ms) | Warm P50 (ms) | Warm P95 (ms) | Warm Max (ms) | Warm CPU P50 (ms) | Cold/Warm Ratio | Throughput (issues/s @ P50) | Peak RSS (MB) | Errors | Hash Match |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `25` | `24` | `13.79` | `16.82` | `1.01` | `3.68` | `7.60` | `2.52` | `13.69×` | `24,805.7` | `28.0` | `0` | **EXACT** |
| `50` | `47` | `1.81` | `1.91` | `1.49` | `1.65` | `1.77` | `1.59` | `1.22×` | `33,521.4` | `28.7` | `0` | **EXACT** |
| `100` | `109` | `3.48` | `7.86` | `3.10` | `3.40` | `3.52` | `3.17` | `1.12×` | `32,244.6` | `37.3` | `0` | **EXACT** |
| `200` | `184` | `6.58` | `11.51` | `5.75` | `18.98` | `33.94` | `5.88` | `1.14×` | `34,788.9` | `40.3` | `0` | **EXACT** |
| `500` | `505` | `16.63` | `17.31` | `15.32` | `16.60` | `17.86` | `15.81` | `1.09×` | `32,647.1` | `55.6` | `0` | **EXACT** |
| `1,000` | `1,055` | `42.39` | `51.48` | **`33.45`** | **`38.54`** | **`38.91`** | **`35.82`** | `1.27×` | **`29,896.7`** | `178.0` | `0` | **EXACT** |

- **Linear scaling:** throughput remains steady at **`24.8k–34.8k issues/s`** from `25` to `1,000` issues.
- **Exact mathematical repeatability:** **`96/96` runs** produced byte-identical SHA-256 `inputHash` and `resultHash` (`200`: CPM `64.875 d`, `500`: CPM `84.000 d`, `1,000`: CPM `119.625 d` / P50 `148.21 d` / P80 `153.62 d` / P95 `158.83 d` — exact match to hosted `bdb4358` engine scale check).
- **Cold-start effect:** concentrated on the very first run (`25` issues cold `13.79 ms` vs warm `1.01 ms`, `13.69×` JIT/module warmup) and mild on `1,000` (`42.39 ms` vs `33.45 ms`, `1.27×`).

---

## 4. Key Engineering Takeaways

1. **Where time actually goes at 1,000 issues:** Hosted end-to-end latency (`~15–18 s`) is dominated by **networked Jira REST pagination (`2.16–2.69 s`) + durable TeamGuard chunking/hashing/KVS (`2.88–3.07 s`) + Forge platform queue (`0.86–1.83 s`) + worker step (`1.27–2.49 s`)**, not graph computation (`33.45 ms` local P50; `~1.26–1.45 s` in Forge's hosted synthetic engine check).
2. **Cost of integrity & determinism:** Adding SHA-256 sealing, permission checks, and durable chunked KVS storage adds **`+264.5 ms` P50 (`+310.3 ms` mean, `+137.1%`)** per 100-issue page over raw Jira REST reads — keeping **0 errors, 0 retries, 0 HTTP 429s**, and **`116–121 MB` RSS** (`<48%` of Forge's `256 MB` ceiling).
3. **Value gap vs native Jira:** Native Jira reads issue lists faster (`437.3` vs `194.2 issues/s`) because it performs zero graph validation, hashing, or durable sealing — and **cannot** produce CPM, Monte Carlo probabilities, CVaR/Pareto recovery, or tamper-evident receipts.

---

## 5. Explicitly Unmeasured / Blocked Items (Never Fabricated)

1. **Standalone native Jira UI / direct unproxied REST latency outside Forge:** not measured (no authenticated browser/API token in this CLI session).
2. **Hosted TeamGuard job runs at exact `50` and `100` issues:** existing hosted logs cover `0, 4, 25, 56, 190, 500, 999, 1,000`; `TEAMGUARD_ANALYSIS_JOBS` remains **OFF** and requires separate approval to activate/redeploy.
3. **Hosted Forge server-side CPU %:** not exposed by Atlassian Forge runtime.
4. **Native Jira CPM / Monte Carlo / CVaR / Pareto / EVPI / ML-DSA-65 / Lean 4 compute:** native Jira does not provide these capabilities.
