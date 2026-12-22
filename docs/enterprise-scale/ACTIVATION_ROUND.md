# Enterprise activation and continuous assurance: local implementation round

Date: 19 December 2026. Baseline Development **4.11.0** (`af73e74`).

**Everything in this round is local.** Nothing was deployed, installed or activated. No hosted job storage, queue, consumer or scheduled trigger exists. The only hosted action was one read-only GET of Jira's project list, which gave the issue counts for Stage C.

## What was implemented (local)

| Stage | Result | Evidence |
|---|---|---|
| A: background jobs | `src/analysis-jobs.js`: KVS adapter, the five resolver calls, a queue worker, an off switch. `manifest.yml`: one consumer and one function. `@forge/events` 3.0.12 added under an exact preservation exception. | 19 tests (`analysis-jobs.test.ts`); `forge lint` clean; all five backend entry points bundle with the Forge CLI's own webpack configuration |
| B: job storage | `scale-job.ts`: results stored in hash-checked parts and published in one atomic record write; every value refused above 240 KiB; orphan sweep; UTF-8 byte accounting | 13 tests (`scale-job.storage.test.ts`); 19 existing job tests and 15 chaos tests still pass |
| C: hosted benchmark | Procedure prepared (below). Existing projects are large enough, so no synthetic issues are needed. Not run: it needs A and B deployed | read-only project count, 19 December |
| D: Decision Immune System | Security review and a separate plan (below). Nothing implemented | — |
| E: revalidation on open | `src/quant/revalidation.ts` plus the Decision Replay panel. Opening or pasting a saved receipt verifies it and recomputes it from today's Jira as the user, with the receipt's own projects, seed and deadline. Anything not `current` withholds the forecast and linked plans | 13 unit tests, 1 new browser test |
| CI | `tools/ci/verify-passport.sh`, `tools/ci/self-test.mjs`, `tools/ci/github-actions-example.yml` (example only, inactive) | self-test 12 of 12 |

### The off switch (Stage A)
- `ANALYSIS_JOBS_ENABLED = false` in `src/analysis-jobs.js`.
- While it is false, all five resolver calls answer `JOBS_DISABLED` before any Jira read or storage access, and the worker ignores every event. Both are tested.
- So deploying this code would add the consumer and function to the app but would store and queue nothing.
- Turning jobs on is a one-line code change that needs its own approval and deployment.

### Authorization boundaries (Stage A)
- **Pages:** every page is read in a resolver call made by the signed-in user with `asUser()`. Project access is re-checked before each page and again before a result is shown.
- **Worker:** it gets no Jira client and no authorize function that can succeed. It only analyses a snapshot that is already sealed and hash-chained. A test checks that it makes no Jira request.
- **Tenant:** both sides take the site from the platform's `installContext`, never from the event body. The resolver also requires it to equal `cloudId`. An event delivered for another site is ignored, which is tested.
- **Delivery:** at least once and in any order. Duplicate, concurrent and late events are harmless. A lost event is re-queued when the owner calls `advance` again. All of these are tested.
- **Retries:**
  - An interrupted step or a storage error asks the platform for a retry: `InvocationError`, 30 s apart, at most 3 times.
  - Malformed events and unknown jobs are dropped without a retry.
  - After the last retry the job stays sealed until its 15-minute deadline, then expires and its data is deleted.

## Storage measurements (local, `MemoryJobStore`, bytes as stored)

| Issues | Result (UTF-8 bytes) | Result parts | Snapshot parts (bytes) | All job keys (bytes) |
|---:|---:|---:|---:|---:|
| 30 | 19,736 | 1 | 4,477 | 28,162 |
| 100 | 64,078 | 1 | 14,615 | 88,189 |
| 200 | 123,253 | 1 | 29,292 | 169,345 |
| 300 | 189,054 | 1 | 44,235 | 258,387 |
| 500 | 311,958 | 2 | 74,035 | 426,899 |
| 1,000 | 631,025 | 4 | 148,549 | 861,050 |

- **The result is larger than one KVS value from about 400 issues,** so it is stored in parts of at most 200 KiB each. The maximum is 16 parts (3.2 MiB); a result that needs more is refused with `RESULT_TOO_LARGE`, and nothing is published.
- **A defect found and fixed while measuring:** a stored part is JSON text inside a JSON value, so escaping makes it about 12% larger than the part. A part filled to the byte limit could therefore have gone over 240 KiB. Parts are now sized by their escaped length, and the store refuses any value over 240 KiB instead of cutting it. That rule is applied in tests and in the KVS adapter.
- **Publication:**
  1. The number of parts is recorded first.
  2. Each part is written with its own SHA-256.
  3. One atomic write of the job record publishes the result.
  - If the step crashes before step 3, no result is visible, and running the step again finishes cleanly. If the job is cancelled instead, the announced parts are deleted. Both cases are tested.
  - A part that is altered, forged, from another snapshot or missing causes the whole result to be refused and deleted. Four tests cover this.
- **Worker step at 1,000 issues** (test process): 234 ms, 41 MB more memory, 4 result parts.
- **Full benchmark** (`docs/enterprise-scale/benchmark-scale.json`, rerun this round):
  - 1,000 issues: engine 50 ms, snapshot and graph 182 ms, **peak process memory 185 MB**.
  - Every size gives a result equal to a direct engine run, deterministic and independent of page size.
  - **The 185 MB is local, for the whole process, and is the main thing Stage C must check on the host against the 256 MB limit.**
- **Write quota:** a 1,000-issue job writes about 860 KB in about 25 writes. Against 4,000 writes per minute, counted in 10 KB units, that is about 90 units, so roughly 40 such jobs per minute per installation fit. This is an estimate, not a hosted measurement.
- **Limits checked against official Forge documentation (19 December):**
  - KVS values up to 240 KiB and keys up to 500 characters.
  - Transactions of at most 25 operations, all or nothing.
  - Prefix query with `beginsWith`, eventually consistent.
  - Deleting a missing key succeeds.
  - Async events are delivered at least once; a consumer retries by returning `InvocationError`, at most 900 s later.

## Stage C: exact hosted benchmark procedure (needs A and B deployed and enabled)

**Data.** Existing projects (read-only count, 19 December):

| Project | Issues |
|---|---:|
| FAC (Facilities) | 266 |
| INV (Inventory Management) | 291 |
| HR | 82 |
| ITS (IT Support) | 6,189 |
| ITO (IT Operations) | 9,640 |

- **200 issues:** FAC.
- **About 500 issues:** FAC + INV (557).
- **1,000 issues:** ITS, which stops at the 2,000-issue read limit and then reports `exceeds-supported-limit` above the engine limit, as tested. A run with exactly 1,000 analysed issues needs a JQL bound, for example `ORDER BY key` and a key range. That is a small, separately reviewed change to `readJobPage`.
- **No synthetic issues and no writes are needed.** TGEXEC is never used.
- **Graph computation versus full decision intelligence:** a job runs only the graph engine (CPM and the 1,000-draw Monte Carlo). Recovery, robustness and information value stay synchronous and limited to 100 issues. The benchmark reports only graph computation and must say so.

**Per run:** three runs per size, as the Jira administrator account, which owns its jobs.
1. Start a job and call `advance` until it is sealed.
   - Record each call's time against the 25 s UI function limit.
   - Record each page's time against the 10 s read budget.
2. Record from `forge logs`:
   - the `analysis_job_step` time against the 120 s worker timeout;
   - the platform's reported memory against 256 MB;
   - `resultBytes`;
   - any `jira_read_retried` events.
3. Read the result twice, once with `revalidate: true`; both must give the same digest.
4. Cancel one run part-way and check that its chunks are gone, by status and by the sweep.

**Stop at once if any of these happens:**
- a call goes above 50% of its time limit;
- memory goes above 200 MB;
- a `partial` result appears on complete data;
- a 429 is not recovered within the budget;
- any write other than job storage happens.

Nothing is retried to make a run pass.

## Stage D: security review of the scheduled Decision Immune System (review only)

**Finding 1: there is no user at run time.**
- The official docs say "Scheduled triggers run without a user context", so `asUser()` is not available.
- Any Jira read would be `asApp()`, which sees every project the app can see. That is broader than any one user.

**Least-privilege alternative (recommended): no scheduled Jira reads at all.**
- Stage E already revalidates on open, as the user.
- A scheduled trigger could do storage housekeeping only, with no Jira access: expire watch records and run the orphan sweep.
- That removes the `asApp()` data-collection risk entirely. The cost: a decision is checked when someone opens it, not overnight.

**If overnight checks are still wanted, controls are required:**
- **Opt-in watch records only.** A watch is created by its owner after an `asUser()` project check. It stores only the receipt digest, project keys, owner hash and expiry, never issue content.
- **Revocation:** at view time the owner is checked again with `asUser()`. A watch whose owner lost access is shown to nobody and deleted at the next run. Removing the app deletes all storage.
- **Tenant isolation:** keys are `immune:<siteHash>:…`. The site comes from the trigger's `installContext`, never from stored data.
- **Expiry:** a watch ends 30 days after the owner last viewed it, with at most 50 watches per site.
- **Status disclosure risk:**
  - Even a `stale` or `current` status tells a viewer that something in a project changed.
  - So a status is shown only to its owner, and only after a fresh `asUser()` check, and never in Rovo or MCP answers.
  - The `asApp()` read result is reduced to a digest comparison inside the run and is never stored.
- **Duplicates:** the docs warn of "a small chance of duplicated invocations". The run must be idempotent per day: the status is written only if the stored one is older than the run.
- **Failure:** the docs say a thrown error in a scheduled trigger is not retried. A missed run must show "not checked today", never "current".

**Separate approval plan for D (not requested in this round):**
1. Implement the housekeeping-only trigger, with no Jira read, as `interval: day`. The documented values are `fiveMinute`, `hour`, `day` and `week`.
2. Approve watch records and owner-only views separately.
3. Only then, if still wanted, approve a bounded `asApp()` digest check as an explicit, recorded decision on the broader read.

## Required deployment and installation changes (when approved)

- **Deploy:**
  - `manifest.yml` gains `consumer: analysis-job-consumer` (queue `teamguard-analysis-jobs`) and `function: analysis-job-worker` (`analysis-jobs.worker`, `timeoutSeconds: 120`).
  - No scope, permission, egress, memory or runtime change; the preservation gate checks this.
- **Installation upgrade:** none expected, since there are no new scopes or egress. This is to be confirmed by the deploy output, and Forge reports when an upgrade is needed.
- **Activation:** a separate change setting `ANALYSIS_JOBS_ENABLED = true`, plus the UI that calls the five resolver functions. The UI for jobs is **not built in this round**: the resolver calls exist, but no page uses them yet.

## Rollback

- **Before activation:** redeploy `af73e74` (4.11.0). The consumer and worker go away with the manifest, and no data exists.
- **After activation:**
  1. Set `ANALYSIS_JOBS_ENABLED = false` and deploy. Calls refuse at once, and queued events are ignored.
  2. Run `sweepOrphans` per site, or let the 15-minute deadline and 24-hour TTL expire everything.
  3. Redeploy `af73e74` if the manifest entries must go.
- **Stage E** is UI-only and reverts with the release.
- **CI** is outside the app.

## Remaining blockers

1. **Hosted memory is unknown.** The local peak is 185 MB of the 256 MB limit at 1,000 issues; Stage C must measure it on the host.
2. **No job UI exists.** Activation needs a page that drives start, advance, status and result, with its own tests.
3. **An exact 1,000-issue hosted run needs a bounded query.**
4. **`asUser()` inside an async consumer is undocumented.** The design never relies on it, and that is how it should stay.
5. **Stage D needs its own approval** and, for any Jira read, an explicit decision on `asApp()`.
