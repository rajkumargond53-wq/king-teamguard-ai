# P07 Deep Performance Profiling — Causes of TeamGuard's `310.3 ms` Per-Page Overhead

- **Date:** 22 December 2026 (IST)
- **Baseline:** `937eceb` (validated source **`aea3fb4`**, Development `5.19.0` OFF, Staging `3.1.0` OFF, Production `2.0.0` protected)
- **Status:** **`COMPLETE` (read-only profiling & P08 plan; STOPPED before P08 implementation).**
- **Safety:** Zero source changes, zero new dependencies, zero deployments, zero Jira writes, zero flag activation, zero permission changes. P02 remains `BLOCKED` and untouched.

> [!IMPORTANT]
> **Primary finding: `>99%` of TeamGuard's `310.3 ms` mean (`264.5 ms` P50) added per-page latency is sequential REMOTE I/O (1 extra Jira REST permission call + 4 sequential KVS operations), NOT CPU, JSON serialization, or SHA-256 hashing.**
> Controlled local micro-profiling measures **all** serialization, `utf8Bytes`, SHA-256 hashing, and JSON parsing combined at **`0.202 ms`** per 100-issue page (**`0.06%`** of hosted overhead).

---

## 1. Exact Code Path of `advanceAnalysisJob` (`src/jira-admin-page.js:1895` → `src/analysis-jobs.js:230` → `src/quant/scale-job.ts`)

Every single page of a background job executes the following **6 sequential remote I/O operations**:

| # | Remote I/O Call | Source Location | Necessary? |
|---|---|---|---|
| 1 | **`KVS GET #1`** (`jobKey`) via `nextPageRequest → loadOwned` | `src/quant/scale-job.ts:753` | **Yes** (loads `nextToken`, `projectKeys`, `maxResults`) |
| 2 | **`Jira REST #1`** (`GET /rest/api/3/search/jql?...`, `asUser()`) | `src/jira-admin-page.js:1838` | **Yes** — **`226.3 ms` mean** (baseline Jira read) |
| 3 | **`KVS GET #2`** (`jobKey`) via `acceptPage → loadOwned` | `src/quant/scale-job.ts:570` | **Avoidable duplicate** (re-reads same `jobKey` read in step 1!) |
| 4 | **`Jira REST #2`** (`GET /rest/api/3/project/{key}` per project via `requireProjects`) | `src/jira-admin-page.js:1370` | **Necessary check, avoidable sequential wait** (runs *after* step 2 instead of in parallel with step 2!) |
| 5 | **`KVS SET #1`** (`chunkKey`, `{ digest, chunk }`) | `src/quant/scale-job.ts:598` | **Necessary write, avoidable separate RTT** (can batch with step 6 in `transact()`) |
| 6 | **`KVS SET #2`** (`jobKey`, updated `record`) | `src/quant/scale-job.ts:615` | **Necessary write, avoidable separate RTT** (can batch with step 5 in `transact()`) |
| *(7)* | *(Final page only)* `queue.push({ body: { jobId } })` | `src/analysis-jobs.js:244` | Necessary (once per job) |

---

## 2. Measured vs. Inferred Latency Breakdown

### A. Directly Measured — Hosted Atlassian Cloud (`72` paired invocations, `bdb4358`)
- Source: [dev-logs-window-0436-0448Z.txt](hosted-precision-bdb4358/dev-logs-window-0436-0448Z.txt) & [head-to-head-jira-vs-teamguard](head-to-head-jira-vs-teamguard/README.md) (`0 WARN / 0 ERROR / 0 HTTP 429`).
- Native Jira REST `job_page_read`: min `154 ms`, P50 **`221.5 ms`**, P95 **`277.3 ms`**, max **`339 ms`**, mean **`226.3 ms`** (**`437.3 issues/s`**).
- TeamGuard full `advance`: min `413 ms`, P50 **`490.0 ms`**, P95 **`784.5 ms`**, max **`903 ms`**, mean **`536.6 ms`** (**`194.2 issues/s`**).
- Added TeamGuard per-page overhead (`advance - job_page_read`): min `214 ms`, P50 **`264.5 ms`**, P95 **`576.1 ms`**, max **`680 ms`**, mean **`310.3 ms`**.
- Single-GET Jira latency references from the **same** log window:
  - `job_range_check` (`21` calls, `GET /rest/api/3/issue/{key}?fields=project`): P50 **`156.0 ms`**, P95 **`190.0 ms`**, max **`244 ms`**.
  - `job_boundary_check` (`3` calls, `GET /rest/api/3/search/jql?...fields=id`): **`157, 154, 157 ms`** (mean **`156.0 ms`**).

### B. Directly Measured — Controlled Local CPU Micro-Profiling (Node `v24.24.0`, Apple M1, `500` iterations each)
Realistic 100-issue chunk (`canonicalChunk = 11,837 B`, `storedChunk = 11,923 B`, `record = 1,256 B`):

| CPU Operation on `advance` Hot Path | Local Mean (ms/call) | Avoidable? |
|---|---:|---|
| `canonicalJson(100-issue chunk)` | `0.1255` | No (deterministic content digest) |
| `JSON.stringify(storedChunk)` (inside `storable()`) | `0.0200` | Minor (second pass after `canonicalJson`) |
| `utf8Bytes(storedChunkText)` (inside `storable()`) | `0.0192` | Minor |
| `utf8Bytes(chunkText)` | `0.0186` | No (200 KiB chunk guard) |
| `sha256(chunkText)` (WebCrypto) | `0.0070` | No (chunk integrity) |
| `JSON.parse(record)` (×2 from duplicate `KVS GET`) | `0.0046` | Half avoidable (with `KVS GET #2`) |
| `JSON.stringify(record)` + `utf8Bytes(recText)` | `0.0039` | No (240 KiB KVS guard) |
| `sha256(chain:digest)` | `0.0013` | No (chain integrity) |
| `sha256(tenantTag)` (×2 duplicate calls) | `0.0016` | Half avoidable (cache per invocation) |
| **Total local CPU per 100-issue `advance` page** | **`0.202 ms`** | **`0.06%` of hosted `310.3 ms` overhead** |

*(Worker-step reference: `splitUtf8(359,819 B, 200 KiB)` = `1.439 ms` — already optimized in `bdb4358`.)*

### C. Inferred Split of Remaining Hosted Overhead *(NOT directly instrumented per-op in Forge logs)*
> **Honesty note:** Current Forge logs emit `job_page_read.ms` and `analysis_job_call.ms`, **not** individual `KVS GET/SET` or `requireProjects` durations. The split below is an explicit inference from the measured `156 ms` single-GET Jira latency:
- **Sequential `requireProjects` Jira REST call:** `~120–180 ms` *(est. ~40–58% of `310.3 ms` overhead; scales up if multi-project auth sees tail latency)*.
- **4 sequential KVS ops (`GET #1`, `GET #2`, `SET #1`, `SET #2`) + Forge invocation overhead:** `~130–190 ms` *(est. ~30–50 ms per KVS RTT)*.
- **CPU / JSON / SHA-256 / `utf8Bytes`:** `< 2 ms` even assuming slower ARM64 Forge vCPU (`< 1%`).

---

## 3. Hotspot Ranking (By Actual Impact)

1. **#1 (HIGH — Network RTT):** Sequential `requireProjects(projectKeys)` (`GET /rest/api/3/project/{key}`) inside `acceptPage → authorized()` **after** `readJobPage` completes.
2. **#2 (MEDIUM — Storage RTT):** Duplicate `KVS GET #2` (`loadOwned`) re-reading the identical `jobKey` already loaded by `nextPageRequest`.
3. **#3 (MEDIUM — Storage RTT + Atomicity):** Two sequential `KVS SET` calls (`chunkKey`, then `jobKey`) instead of one atomic `store.transact([set(chunkKey), set(jobKey)])`.
4. **#4 (LOW — Minor CPU):** Double `sha256(tenantTag)` and duplicate `JSON.stringify`/`utf8Bytes` inside `storable()` (`< 0.05 ms` local — negligible compared to remote I/O; do **not** complicate code for it).

*(Memory/GC: hosted RSS `116–121 MB` and heap `21–27 MB` are steady across all 10 pages with zero GC spikes observed — no memory hotspot.)*

---

## 4. Exact Minimal Implementation Plan for **P08** *(Awaiting Separate Approval — NOT Implemented)*

| Change | Files | Exact Minimal Edit | Est. Savings / Page *(needs hosted re-measure)* | Security / Correctness / Atomicity Impact |
|---|---|---|---|---|
| **P08-A** | `src/analysis-jobs.js` (`advance`) | Run `authorize(caller, next.projectKeys)` **in parallel** with `readPage(...)` via `Promise.all`; keep `acceptPage`'s permission check intact via a per-invocation cached boolean (still re-checked on **every single page** before any storage write!). | **`~120–180 ms/page`** | **Preserved:** if authorization fails or throws on that page, zero chunk is stored and the job fails closed with `AUTHORIZATION_REVOKED`. *(If access is revoked during the ~220 ms `readPage` flight, the next page/result read catches it immediately.)* |
| **P08-B** | `src/quant/scale-job.ts` (`nextPageRequest`, `acceptPage`) | Return `record` alongside `next` (internal helper) so `acceptPage` reuses the already-loaded `JobRecord` and skips duplicate `KVS GET #2` + duplicate `sha256(tenantTag)`. Keep public `nextPageRequest` signature backward-compatible. | **`~25–60 ms/page`** | **Preserved:** cancellation race check remains atomic when combined with `P08-C` or checked on any conflict. *(Re-read on explicit retry/error.)* |
| **P08-C** | `src/quant/scale-job.ts` (`acceptPage`) | When `store.transact` exists, commit `[{ set: [chunkKey, { digest, chunk }] }, { set: [jobKey, record] }]` in **one atomic KVS transaction** (2 ops, limit 25). Retain fallback to sequential `set()` for non-transactional stores. | **`~25–60 ms/page`** | **Improved:** eliminates partial orphan chunk state on crash between the two writes. |
| **P08-D** *(Optional telemetry only)* | `src/analysis-jobs.js` / `src/jira-admin-page.js` | Emit per-page `authMs` and `acceptMs` inside `analysis_job_call` so hosted re-measurement directly confirms P08-A/B/C without inferring. | `0 ms` (observability) | Privacy-safe numeric ms only; zero IDs or issue content. |

- **Projected combined effect (estimate — NOT a hosted claim until re-measured):** per-page overhead dropping from **`310.3 ms` mean** toward roughly **`~60–140 ms` mean** (`~55–80%` overhead reduction; `advance` throughput rising from **`194.2 issues/s`** toward roughly **`~270–350 issues/s`**).
- **Non-goals for P08:** do **not** alter `src/quant/engine.ts`, mathematical engines, cryptography, Lean proofs, `manifest.yml`, scopes, `MONTE_CARLO_RUNS` (`1,000`), or `JOB_ISSUE_LIMIT` (`1,000`). Do **not** remove per-page `asUser()` authorization or SHA-256 chunk/chain verification.
