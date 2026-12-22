# Enterprise precision and high-efficiency runtime: local implementation (20 December 2026)

> **Historical local-implementation snapshot (`bdb4358`, prior to deployment).**
> Hosted Development acceptance (`4.25.0` → `4.26.0`, jobs OFF) subsequently passed for the exercised L1/L2 cases and measured 3.6–4.9× worker-step speedups (4.4× at 999 issues); see [../hosted-precision-bdb4358/README.md](../hosted-precision-bdb4358/README.md). Statements below ("Nothing was deployed", "Not hosted-verified") describe the state at the moment this local report was written.

**Approval:** Development-only targeted implementation, **local implementation and local testing only**.
- **Baseline:** stable candidate `641382b` (tag `stable-submission-641382b`), progress commit `085558b`. The job code is identical in both.
- **Nothing was deployed.** No Forge command changed any environment. Development stays 4.24.0 (jobs off), Staging 2.1.0, Production 2.0.0.
- **Jira:** six read-only requests on the Development site, made to confirm Jira's semantics before writing the fixes (below). No Jira or Confluence writes, no storage writes.
- **Engine:** no engine, scope, manifest or memory change. The byte-locked engine sources are untouched (preservation PASS).

## Jira semantics checked first (Development site, read-only, as the signed-in user)

| Request | Jira's answer |
|---|---|
| ITS-1063..ITS-1072, 10 per page | 10 issues, `isLast: false`, token. A full page that ends the selection does **not** say it is last |
| The same continuation, `maxResults=1`, `fields=id` | **0 issues, `isLast: true`**: Jira confirms the end |
| ITS-1063..ITS-1073 continuation, `maxResults=1`, `fields=id` | 1 issue carrying **only `id`**, `isLast: false` |
| `issuekey >= ITS-1 AND issuekey <= ITS-20` (ITS-1 does not exist) | 200, **0 issues, no warning** |
| `issuekey = ITS-1` | 200, 0 issues, no warning |
| `GET /issue/ITS-1` / `GET /issue/ZZQX-1` (no such project) / `GET /issue/ITS-13` | 404 / 404 / 200 as ITS-13 |

`maxResults=0` is refused by Jira (400: "between 1 and 5,000"), so a zero-result count probe is not available. The old exact-total search is no longer offered, and `approximate-count` is approximate by name.

## Phase A: L1, exact workload boundary (fixed)

**Cause.** At exactly 1,000 issues the last page was full, so Jira said `isLast: false`. The job could not ask for more without passing the cap, so it sealed as `WORKLOAD_LIMIT_REACHED` (partial).

**Fix (authoritative, bounded).**
- When a page brings the job to exactly its limit and Jira has not said "last", the job stores Jira's token and waits for one **end-of-selection check**. It accepts no further page meanwhile (`BOUNDARY_CHECK_PENDING`).
- The check continues the same search as the user with `maxResults=1` and `fields=id`. The reader keeps only two facts, *any issue?* and Jira's `isLast`; the issue's id is dropped there, never returned, stored or logged (tested).
- **No issue and `isLast: true`:** complete. This is the only way a selection at the cap is accepted as complete.
- **An issue:** `SELECTION_EXCEEDS_LIMIT`, partial, no forecast.
- **No issue but not last, no answer, or no reader:** `COMPLETENESS_UNCONFIRMED`, partial, no forecast. Completeness is never inferred from reaching the cap.
- The check re-authorizes the user and is idempotent. Cancellation and revoked access win; nothing is kept.
- `nextPageRequest` returns `maxResults: 0` for the check. `readJobPage` now refuses `maxResults < 1`: before, it **rounded 0 up to a one-issue read**.
- The up-front approximate count still refuses selections counted over the cap before anything is read. It never decides completeness.

**Disclosure.** When the selection really is larger than the cap, Jira's answer to the check carries the numeric id of one issue past it. No field of that issue is requested; its id is discarded in the reader and has no path to the job, storage or logs. No issue record beyond 1,000 is retrieved or kept. Without this one bounded request, exactly-1,000 can only abstain, which was the L1 behaviour.

**Boundary tests** (Jira stand-ins with the host's lazy `isLast`, and an eager variant):

| Issues | Result | End-of-selection checks |
|---:|---|---|
| 0 | complete (engine `empty`) | 0 |
| 1 | complete | 0 |
| 999 | complete | 0 |
| 1,000 | **complete**, forecast runs, recomputed identical | 1 (lazy) / 0 (eager) |
| 1,001 | partial, `SELECTION_EXCEEDS_LIMIT`, 1,000 kept | 1 |

The tests also cover:
- **Inconsistent counts:** a count of 1,000 when there are really 1,001 is caught by the check. A count of 5 with 1,000 real issues still completes. A count of 1,001 is refused before any read.
- **Short pages:** 37 issues per page. The job asks 75, 38, then 1, and reaches exactly 1,000.
- **Changing datasets:** an issue added before the check gives exceeds; an issue deleted mid-read gives complete at 999.
- **Contradictory or missing answers:** unconfirmed.
- **Malformed check:** refused.
- **Dependency completeness at 1,000:** a link to an unread issue still gives partial.

## Phase B: L2, issue-range semantics (fixed)

| Case | Before | Now |
|---|---|---|
| Malformed, downward, other project, wider than 2,000 keys | `INVALID_JOB` | `INVALID_RANGE`, before Jira is asked anything |
| Project not browsable | `PROJECT_ACCESS_DENIED` | unchanged, and checked **before** any range key is opened |
| Endpoint missing **or** not visible | 0 issues, reported as **empty** | `RANGE_ENDPOINT_NOT_FOUND`: "ITS-1 does not exist, or your Jira account cannot see it", nothing stored. One answer for both, as Jira gives |
| Endpoint opens under another key (moved, project renamed) | silently empty or wrong | `RANGE_ENDPOINT_MOVED` |
| Jira cannot answer the check | n/a | `RANGE_UNVERIFIED`, nothing read |
| Endpoint deleted or hidden after the start | could look complete or empty | partial, `RANGE_ENDPOINT_MISSING`, with the user's own typed key(s) listed; no forecast |
| Valid non-contiguous range (gaps of deleted keys) | complete | complete (tested with 35 of 40 keys) |
| Whole project with no issues | complete, `empty` | unchanged: the only valid empty selection |

The endpoint check is two `asUser` GETs (`fields=project`) per ranged job. It needs no new scope (read:jira-work). Project scope is never widened, and the snapshot check makes the result fail closed even without the early check.

## Phase C: runtime audit (profiled before any change)

CPU profile of one 1,000-issue job with estimates (local): `splitUtf8` took **163 ms of the 196 ms worker step (83%)**. It ran `JSON.stringify` on every character and `TextEncoder.encode`d the result into a new buffer, so a 600 KB result meant about 600,000 strings and buffers. The engine (`analyzeGraph`, two runs) took 87 ms and `canonicalJson` 29 ms; both are byte-locked.

| Concern | Finding | Action |
|---|---|---|
| Duplicate allocations / avoidable buffer copying | `splitUtf8`: 2 strings + 1 byte buffer per character. `utf8Bytes`: a full byte copy of every stored value just to measure it | **Fixed** (Phase D) |
| Garbage-collection pressure | Follows from the above (37 GCs per 1,000-issue run) | Halved by the fix |
| Deep cloning | Only in the test store (JSON copies, as Forge storage serializes anyway). None in the job path | None needed |
| Repeated JSON serialization | Per stored value: canonical form for its hash + `JSON.stringify` for the size check; Forge serializes again. Needed for integrity and limits; about 3 ms for all ten pages | Left: changing it would change the storage format |
| Redundant graph representations | Snapshot edges → engine input edges. The engine's input contract requires its own shape | Left (engine contract, locked) |
| Excessive temporary arrays | `jobAnalyzer` maps issues twice (engine input and evidence list), both required by the engine | Left: not measurable next to the engine |
| Retained snapshots / unbounded caches | None. No module-level cache in the job path. The engine's draw cache is per analysis (`newDrawCache`) | Already solved |
| Typed arrays / compact numerics | Already in the engine: `Float64Array` draw and sample buffers, reused within an analysis | Already solved; not rebuilt |
| Repeated computation | Result revalidation recomputes by design (integrity). Nothing else repeats | Kept |

## Phase D: targeted change (one bottleneck)

- `utf8Bytes`: counts UTF-8 bytes from the code units without allocating. Lone surrogates count 3, exactly as `TextEncoder` writes U+FFFD.
- `splitUtf8`: computes each code point's escaped JSON width arithmetically (`"` `\` → 2; `\b\t\n\f\r` → 2; other controls and lone surrogates → 6; otherwise UTF-8 width).
- **Equivalence:** the old implementations are kept in the tests as the oracle. Results match on every code-unit class. `utf8Bytes` matches on 400 random adversarial strings, and `splitUtf8` on 300 such strings at each of seven part sizes (2,100 comparisons). A real 1,000-issue result splits identically.
- Canonical serialization, hashing, the part format, digests and receipt formats are unchanged.
- No shared buffers or caches were introduced, so there is nothing to poison, leak or mutate. Nothing claims zero-copy across Forge invocation, storage or network boundaries.

## Phase E: differential benchmark (local, synthetic)

**Setup:**
- Same script (`static/main-custom-ui/scripts/benchmark-job-pipeline.mjs`), inputs, seed, sizes, Node (v24.24.0) and machine.
- Baseline `085558b` ran in a separate worktree.
- Two interleaved rounds, **12 trials per cell per variant**, one fresh process per trial.
- Full data: `differential-benchmark.json`.

**Worker step (p50 ms), job overhead, CPU and memory:**

| Workload | Issues | Step p50 | Step p95 | Job overhead p50 | Engine p50 | CPU p50 | GCs | Peak RSS (MB) | Peak array buffers (MB) |
|---|---:|---|---|---|---|---|---|---|---|
| no estimates | 25 | 5.6 → 2.3 | 7.2 → 2.4 | 4.8 → 1.4 | 0.9 → 0.9 | 12.5 → 9.8 | 3 → 1 | 103.0 → 101.1 | 0.2 → 0.1 |
| no estimates | 200 | 30.3 → 6.8 | 33.1 → 7.5 | 27.4 → 4.2 | 2.9 → 2.6 | 47.7 → 20.7 | 11 → 5 | 109.4 → 105.8 | 0.4 → 0.1 |
| no estimates | 500 | 73.3 → 14.5 | 76.1 → 15.3 | 68.2 → 9.1 | 5.2 → 5.3 | 116.4 → 45.5 | 23 → 8 | 112.5 → 109.5 | 0.6 → 0.1 |
| no estimates | 1,000 | **149.2 → 29.6** | 164.6 → 32.0 | 137.2 → 17.2 | 11.9 → 12.6 | 241.7 → 95.0 | 28 → 13 | 128.5 → 120.8 | 1.2 → 0.1 |
| invented estimates | 25 | 11.4 → 7.2 | 12.2 → 7.7 | 6.1 → 1.7 | 5.2 → 5.4 | 29.9 → 26.6 | 6 → 4 | 105.5 → 104.1 | 0.8 → 1.3 |
| invented estimates | 200 | 48.8 → 20.4 | 102.7 → 50.7 | 34.5 → 5.6 | 14.3 → 14.6 | 97.0 → 69.5 | 17 → 9 | 120.0 → 116.9 | 5.0 → 4.7 |
| invented estimates | 500 | 115.7 → 41.0 | 122.0 → 42.7 | 88.8 → 14.1 | 26.6 → 27.1 | 235.6 → 149.4 | 23 → 14 | 136.3 → 131.6 | 0.8 → 0.1 |
| invented estimates | 1,000 | **223.0 → 74.0** | 253.7 → 77.1 | 171.4 → 22.8 | 50.3 → 50.9 | 420.8 → 234.0 | 37 → 19 | **173.5 → 161.0** | **24.3 → 1.7** |

**Integrity:** in all 16 cells, every baseline and candidate trial gave the **same result digest, snapshot digest, result bytes and part count**, and every read-back recomputed identical.

**Not improved:** result reading with recheck (about 57 ms at 1,000) is engine recompute plus canonical JSON, both locked; it is unchanged within noise.

**Variance:**
- At 1,000 issues with estimates, peak RSS has a standard deviation of about 8–9 MB, so the RSS gain there (−12.5 MB p50) is modest. The array-buffer, CPU, GC and latency gains are far outside the noise.
- At 25 issues, sub-millisecond timings and sampled array-buffer peaks move both ways (for example 0.8 → 1.3 MB); that is noise at that scale.

**Hosted:** not measured; no deployment was approved. The hosted 999-issue worker step was 5.6 s with the engine abstaining. Since that step is almost all job overhead, a large drop is expected, but it needs a separately approved Development window to confirm.

## Preservation

Untouched:
- **Engine:** `src/quant/engine.ts` and the other locked sources, and the formal sources.
- **Integrity and cryptography:** canonical serialization, SHA-256 binding, ML-DSA.
- **Platform:** manifest, scopes, memory (256 MB), egress.
- **Other capabilities:** Decision Passport, Release Evidence, Incident Recurrence, War Room, Rovo and the ten MCP tools.

**Full regression: 16/16 gates exit 0 in one uninterrupted run (run 3) on the final tree.**
- Vitest 1,345/1,345 (97 files); Playwright 211/211.
- Typecheck UI and PQC; `forge lint`.
- Preservation PASS, negatives 16/16; CI self-test 33/33; Forge bundle.
- Formal verification: 26 kernel-checked theorems, 6 negative proofs, 14 tamper cases.
- Verifier checksums OK; `npm audit` 0 vulnerabilities in 4 packages; diff check.

**Two earlier runs failed, honestly recorded.** Both failures were stale derived artifacts, not defects in the change:
- **Run 1:** 15/16. The formal gate failed because the proof manifest binds a digest of every file under `src/`, and three changed. Lean built and re-proved everything. After `formal-assurance/verify.sh --write`, exactly **one line** changed: `digests.implementation` `961c1039…` → `a90aee7d…`. No theorem, assumption or evidence count changed.
- **Run 2:** formal passed; Vitest failed (31 tests). The offline tools and samples still carried the old digest. They were regenerated by the documented procedure (`verifier/README.md`: rebuild after any `src/` change):
  - `npm run build:verifier`, `pqc` and `z3` builds;
  - `node z3/dist/king-z3-sample.mjs verifier/samples`, `node pqc/dist/king-pqc-sample.mjs verifier/samples` (fresh throwaway keys, discarded);
  - UI build.

  No validation was relaxed. The **historical 4.18.0 samples are untouched**, so receipts from the released build still verify as before.

## Changed files

- `src/quant/scale-job.ts`: L1 end-of-selection check (`acceptBoundaryCheck`, `boundaryCheck` on the record, new retrieval gaps), L2 range codes, endpoint check and snapshot endpoint check, allocation-free `utf8Bytes` and `splitUtf8`.
- `src/analysis-jobs.js`: service wiring (`readBoundary`, `resolveIssueKey`).
- `src/jira-admin-page.js`: `readJobBoundary` and `resolveJobIssueKey` (asUser reads), and the `maxResults < 1` refusal in `readJobPage`.
- `static/main-custom-ui/src/components/EnterpriseJobs.tsx`: readable gap reasons and missing endpoints.
- Tests:
  - New: `job-precision.test.ts` (19 tests).
  - Updated to the new contract: `scale-job.test.ts`, `job-limits.test.ts`, `scale-job.chaos.test.ts`, `enterprise-activation.test.ts`, `analysis-jobs.test.ts` (+3 tests).
- `static/main-custom-ui/scripts/benchmark-job-pipeline.mjs`: reproducible differential benchmark.
- Regenerated, derived (because `src/` changed): `formalAssurance.generated.json` (one digest), `verifier/dist/*`, `pqc/dist/king-pqc*.mjs`, `z3/dist/king-z3-sample.mjs`, `verifier/samples/*` (current samples only), and the UI build under `static/main-custom-ui/build/`.

## Remaining limitations

1. **Not hosted-verified.** Both fixes and the speed-up are local results until a separately approved Development deployment and jobs window.
2. **One identifier past the cap.** When a selection exceeds 1,000, Jira's check answer includes one issue id (no fields), which is discarded (see the disclosure above).
3. **Missing and hidden look the same.** A range endpoint that is missing and one that is hidden give the same refusal, deliberately: Jira does not distinguish them, and the job must not.
4. **Next CPU gain is in the locked engine.** At 1,000 issues with estimates, the engine (about 51 ms locally, `simulate` and `issueUniforms`) is now most of the worker step. Further CPU gains need separately authorized engine work.
5. **RSS barely moves.** Peak RSS is mostly the Node runtime's own base of about 100 MB, so its improvement is small even though transient allocation fell sharply.
