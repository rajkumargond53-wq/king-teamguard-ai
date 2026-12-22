# Precision runtime: hosted acceptance, Development only (20 December 2026)

**Approval:** controlled Development deployment and bounded hosted acceptance only.

**Candidate:** `bdb4358` (precision runtime: L1 exact boundary, L2 range semantics, allocation-free byte counting). No source change was made in this round; the working tree was clean before and contained only this evidence folder afterwards.

## Identity, versions and window

| Item | Value |
|---|---|
| Candidate | `bdb4358` (branch `feature/project-superintelligence`) |
| Protected stable candidate | `641382b`, tag `stable-submission-641382b`: still points at `641382b` |
| Development before | 4.24.0 = `641382b`, jobs off |
| Development during acceptance | **4.25.0 = `bdb4358`**, jobs ON. Variable set 04:36:22 UTC, deployed 04:37:33 UTC |
| Development after | **4.26.0 = `bdb4358`**, jobs **OFF**. Variable removed 04:47:40 UTC, deployed 04:48:57 UTC |
| Jobs-on window | about 12.5 min (04:36:22 to 04:48:57 UTC); hosted runs 04:38 to 04:46 UTC |
| Staging | 2.1.0, last deployed 01:29 UTC, no variables: unchanged |
| Production | 2.0.0 (install `028a0eac`, Free), last deployed 01:56 UTC, no variables: unchanged |
| Manifest, scopes, memory (256 MB), egress | identical to `641382b` (`git diff` empty) |

The first two local gate runs of this candidate **failed** and the third passed. See `docs/enterprise-scale/precision-runtime/README.md`. In summary:
- **Run 1:** 15/16. The formal gate failed because the proof manifest binds a digest of `src/`.
- **Run 2:** 31 Vitest tests failed on stale verifier, signer and sample builds.
- **Run 3:** 16/16.
- **Not a first-pass success.** `bdb4358` carries the regenerated derived artifacts from those fixes. No check was relaxed.

## Phase B: hosted precision acceptance

### L1: the exact workload boundary

| Selection | Result on the host | Screenshot |
|---|---|---|
| ITS-13..1071 (**999** issues), 3 runs | complete, 10 pages, 359,451 B, snapshot `3f93e585…`, result digest `86911161c538e97c…` recomputed identical | 09, 10, 11, 12 |
| ITS-13..1072 (**exactly 1,000**), 3 runs | **complete**, 10 pages, 1,000 issues, 359,819 B, snapshot `dd52c06092bbb205…`, result digest `3b43eb516e286cdb…` recomputed identical | 05–08 |
| ITS-13..1073 (**1,001**) | refused **before any read**: "About 1001 issues match this selection; a job reads at most 1000… Nothing was read." | 04 |

- **Exactly 1,000 now completes.** The earlier hosted benchmark ended the identical selection partial ("workload limit reached").
- **Authoritative confirmation.** The log shows 3 `job_boundary_check` events, one per 1,000-issue run, each `more: false, isLast: true`, about 155 ms. Jira itself said the selection had ended.
- **The 999 digest is the same as before.** `86911161…` is the digest from the earlier `641382b` benchmark, so the result is byte-identical across versions.
- **Never more than 1,000 records.** All 1,000-issue jobs stored exactly 1,000 issues in 10 snapshot chunks.

### L2: key ranges

| Case | Result on the host | Screenshot |
|---|---|---|
| Missing endpoint (ITS-1..ITS-500; ITS-1 returns 404) | **refused before reading**: "ITS-1 does not exist, or your Jira account cannot see it… Nothing was read." (`job_range_check: not-found`, 129 ms) | 01 |
| Reversed range (ITS-500..ITS-13) | refused: "A key range must run upwards…" (server log: `INVALID_RANGE`) | 02 |
| Too wide (ITS-13..ITS-5000) | refused (`INVALID_RANGE`) | 03 |
| Valid non-contiguous range (FAC-1..FAC-200: 190 of 200 keys exist) | **complete**, 190 issues, 68,348 B (same as before) | 14 |
| Valid range at the cap and below (ITS-13..572, 500 issues) | complete, 179,806 B (same as before) | 13 |
| Empty project (HAM, 0 issues) | complete; engine "empty": "No issue matched the selection… Nothing was guessed." | 16, 17 |
| Incomplete selection (MC: blocker MOBL-12 in another project) | **partial**, no forecast: "1 blocker in projects that were not selected: MOBL-12" | 18 |
| Real forecast preserved (TGEXEC, 4 issues) | P50/P80/P95 6.00 d, CPM 6.00 d, critical path 3 issues, 3,782 B, digest `df0501345d160023…` (unchanged) | 19 |

The log also shows 21 `job_range_check` events: 1 `not-found`, 20 `found`, about 130–245 ms each. Each ranged job pays two of them.

**Not verified on the host (stated, not claimed):**
- **Moved endpoint and invisible issue in a visible project.** No safe existing fixture exists, and issues may not be created, edited or moved to make one. The REST probe earlier showed Jira returns 404 for both missing and hidden keys. Unit tests only.
- **Selection exceeding 1,000 through the boundary check.** Jira's count is exact (1,001), so the cap refused it before the check could run. The authorized "one additional numeric id" request therefore **never returned an issue id**: all three checks returned none. The exceeds path is unit-tested, including that the id is never returned, stored or logged.
- **Ambiguous completeness (`COMPLETENESS_UNCONFIRMED`) and `RANGE_UNVERIFIED`.** They would need Jira to misbehave, and live services may not be disrupted. Unit tests only.

## Phase C: hosted performance (real Jira retrieval; unestimated projects, so the engine abstains)

Comparison with the earlier hosted benchmark on `641382b`: same site, same selections, same snapshots, same result bytes. **Worker processing time** is the `analysis_job_step` log value, which is precise. The UI's "queue and analysis" figure includes a polling interval and is shown only as context.

| Issues | Worker step before (ms) | Worker step now (ms) | Ratio | Result bytes (both) |
|---:|---|---|---:|---:|
| 25 | 1,103 | 308 | 3.6× | 9,629 |
| 190 | 1,687 | 429 | 3.9× | 68,348 |
| 500 | 2,815 | 571 | 4.9× | 179,806 |
| **999** | **5,588 / 5,348 / 5,745** | **1,278 / 884 / 1,310** | **4.4×** (median) | 359,451 |
| **1,000** | n/a (ended partial, nothing computed) | **2,486 (first run after deploy) / 1,349 / 1,269** | n/a | 359,819 |

- **First 1,000 run (2,486 ms):** the first worker invocation after a deployment, so a likely cold start. The earlier benchmark's first run (pilot, 1,103 ms) showed the same pattern.
- **Empty project:** 324 → 298 ms. The step is dominated by engine and storage work, not the optimized path.
- **Real forecast (TGEXEC):** 428 → 300 ms.

**End to end (UI timers, 999 issues):**

| | Before (3 runs) | Now (3 runs) |
|---|---|---|
| Reading | 13.6 / 11.4 / 11.8 s | 10.8 / 10.8 / 11.3 s |
| Queue and analysis | 8.3 / 7.9 / 7.5 s | 3.9 / 4.7 / 4.0 s |
| **Total** | **21.9 / 19.4 / 19.4 s** | **14.6 / 15.5 / 15.4 s** |

At exactly 1,000 issues: 17.9 / 15.6 / 16.5 s in all (reading 14.0 / 11.6 / 12.4 s; queue and analysis 3.9 / 3.9 / 4.1 s).

**Platform variability versus the optimization:**
- **Control 1: Jira page reads (unchanged code, unchanged endpoint).** 62 pages before: median 237 ms, p95 361, max 559. 72 pages now: median 222 ms, p95 280, max 339. The platform was not materially faster, so the worker-step gain is not a faster host.
- **Control 2: platform queue latency (before the step runs).** Before 615–1,979 ms (one 4,516 ms outlier); now 545–1,829 ms. Similar, and not an optimization effect.
- **Where the end-to-end gain comes from.** About 4.3 s fewer worker seconds at 999 issues accounts for the drop in queue and analysis time. Reading time moved by about 1 s, which is platform noise.
- **Small sizes.** At 25 and 190 issues the UI time fell by 4.4 s and 4.5 s but the worker saved under 1.3 s. The rest is queue and polling variability, so **no end-to-end gain is claimed for small sizes**.
- **Local versus hosted.** The local differential benchmark predicted about 5× for this step. The hosted measurement is **3.6–4.9× (4.4× at 999 issues)**. The hosted figure is the one measured; the local one is not claimed as hosted.
- **Sample sizes.** 3 runs each at 999 and 1,000, 1 at the other sizes. No variance claims beyond that.

**Memory (process RSS as reported by the function; not the platform's own figure):**
- **Worker:** 116–121 MB now against 105–123 MB before. No hosted memory improvement is claimed.
- **Resolver page reads:** max 138 MB both before and now.
- **Headroom:** all far below 256 MB and the 200 MB stop point.
- **Heap:** 22–27 MB both before and now.

**Call latency:**
- **Slowest call:** 1,014 ms (before 1,221 ms), well under the 25 s limit.
- **Median:** 514 ms (before 547 ms).
- **Worker step:** at most 2.5 s (the cold start), against the 120 s limit.
- **Logs:** 217 entries, all INFO; 0 WARN, 0 ERROR, 0 retries, no HTTP 429.

## Synthetic mathematical benchmark (invented data, no Jira read; separate from the above)

| Invented issues | Engine time now | Before | Memory now | Before | Forecast |
|---:|---:|---:|---:|---:|---|
| 200 | 0.54 s | 0.43 s | 128 MB | 138 MB | identical |
| 500 | 0.48 s | 0.25 s | 139 MB | 141 MB | identical |
| 1,000 | 1.45 s | 1.26 s | 149 MB | 154 MB | identical (critical path 119.625 d; P50/P80/P95 148.21 / 153.62 / 158.83 d) |

The engine and this check were not changed. Each size ran once, so the differences are platform noise and are not an optimization effect either way. The forecasts are invented and are not forecasts of any real release.

## What was and was not proven

- **Real retrieval capacity:** up to exactly 1,000 real issues, through 10 pages, with authoritative completeness: about 15–18 s end to end.
- **Complete real end-to-end forecast:** still only TGEXEC (4 issues). The 999 and 1,000 selections have no Jira estimates, so the engine abstained ("Nothing was guessed"). The hosted gain applies to the job's own work (sealing, hashing, storing, reading back), not to CPM or Monte Carlo at scale.
- **Synthetic computation capacity:** unchanged.

## Phase D: cleanup and verification

- **Jobs:** off. The Development panel reads "Background analysis is off on this site. Nothing is read or stored." (screenshot 22). The variable list holds only the three GRAPH_PILOT entries again.
- **Storage:** every job was deleted after use. The storage report at 04:46 UTC, the last action before the disable, showed **0 records, 0 snapshot parts, 0 result parts, 0 user slots, 0 site slots** (screenshot 21), the same as the baseline (screenshot 00). That panel has no report button while jobs are off, so the zero was verified immediately before the disable rather than after. While off, every job call refuses before touching storage.
- **Jira:** a search for issues updated and for issues created in the last 90 minutes (which covers the whole window) returned none. TGEXEC-1 to TGEXEC-4 still show 13 December. Only read-only requests were made to Jira. No Confluence request was made.
- **Governance storage:** untouched; job keys only (`job:`, `jobs-active:`, `jobs-site:`).
- **Unchanged:** Staging, Production, distribution, scopes, egress, memory.

## Limitations

1. The "exceeds 1,000" boundary path and the ambiguous-completeness paths are covered by unit tests only (see above).
2. Moved and invisible range endpoints have no safe hosted fixture.
3. The performance comparison uses single runs at most sizes, and three at 999 and 1,000. The first worker invocation after a deployment is slower.
4. UI "queue and analysis" times are poll-quantized; use the worker step values for processing time.
5. A hosted gain for real CPM and Monte Carlo at scale cannot be shown until real estimates exist.
6. Storage zero was verified just before jobs were disabled, not after.

## Evidence

Screenshots `00`–`22` in this folder, and `dev-logs-window-0436-0448Z.txt` (Development function logs for the window; telemetry only, no issue content).
