# Bounded asynchronous processing for larger Jira workloads — design only

Status: **implemented locally, not activated** (`src/quant/scale-job.ts`, tested with synthetic data; see `ENTERPRISE_RESILIENCE.md`). Written 19 December 2026. Nothing in this document is deployed.

Original status line: design, not implemented, not activated. Written 19 December 2026. Nothing in this document is deployed. Building it needs approval, because it adds an async-event queue and new storage records. No new scope is needed for the design as written; that is to be confirmed with `forge lint` before any build.

The synchronous limits stay exactly as they are:

| Limit | Value | Where it is enforced |
|---|---|---|
| Hosted decision intelligence | 100 issues | `HOSTED_INTELLIGENCE_ISSUES` in `src/intelligence-host.js` |
| Decision intelligence kernel | 200 issues | `INTEL_LIMITS.issues` in `src/quant/intel-kernel.ts` |
| Decision assurance (robust layer) | 100 issues | `analyzeDecisionAssurance` |
| Graph engine (CPM and Monte Carlo) | 1,000 nodes | `MAX_NODES` in `src/quant/engine.ts` |
| Forge function memory | 256 MB | `manifest.yml` |
| Monte Carlo draws | 1,000 | `MONTE_CARLO_RUNS` |

## 1. Measured evidence (local, synthetic)

These numbers come from one Apple M1 run under Node.js on 19 December 2026. The inputs are the synthetic benchmark graphs from `benchmarkEvidence`. Computation was measured locally. **No hosted run and no Jira retrieval was measured.**

| Issues | Links | Graph engine | Recovery | Decision intelligence | Peak RSS |
|---:|---:|---:|---:|---:|---:|
| 100 | 102 | 20 ms | 51 ms | 100 ms, RECOMMEND | 78 MB |
| 200 | 176 | 16 ms | 98 ms | 178 ms, RECOMMEND | 107 MB |
| 500 | 526 | 32 ms | 208 ms | refused (kernel limit 200) | 117 MB |
| 1,000 | 1,031 | 59 ms | 437 ms | refused (kernel limit 200) | 182 MB |
| 2,000 | 2,043 | refused (`invalid-input`, 1,000-node limit) | not run | refused | 74 MB |

What this shows:

- **Computation is not the bottleneck.** Up to 1,000 issues, the local engine finishes in well under one second.
- **Retrieval is the bottleneck.** The hosted 200-issue benchmark took 6.1 to 7.1 s (see `src/intelligence-host.js`). Almost all of that is paginated Jira reads.
- **Synthetic results are not enough.** They don't justify raising any supported limit. That would need hosted measurements on real Jira data, plus approval.

## 2. Goal

Analyse one authorized Jira project, or a declared set of them, with up to 1,000 issues. The analysis must cover the complete dependency graph. It must never silently truncate, never run longer than a Forge invocation is allowed to, and never read data the requesting person can't see.

## 3. Design

### 3.1 Job model

- **Start.** A resolver receives `startAnalysisJob` from the signed-in user. It checks that user's access to every requested project with `asUser()` (it reads each project) and refuses the job if any check fails. It then creates a job record and pushes the first event onto one async-event queue.
- **Job record.** Each job gets one Forge Storage record (the existing `storage:app` scope) under the key `job:<jobId>`. The record holds:
  - `tenant` (the installation context)
  - `requestedBy` (the account id)
  - `projectKeys`
  - `jqlDigest`
  - `createdAt` and `deadlineAt`
  - `state`: `queued`, `retrieving`, `analysing`, `complete`, `cancelled`, `failed` or `expired`
  - `pagesDone` and `issueCount`
  - `cursor`
  - `checkpointDigest`
  - `cancelRequested`
- **Isolation.** Jobs are keyed by an unguessable id. Every read and write passes the installation context; Forge storage is already per installation. A job can be read only by its `requestedBy` account. Results never mix across jobs.
- **Bounded steps.** Each consumer invocation reads at most N pages (start with 5 pages of 100 issues) or runs one analysis phase. It then writes a checkpoint and pushes the next event. No invocation relies on an unbounded loop.
- **Checkpointing.** Retrieved issues and links go into chunked storage records `job:<jobId>:chunk:<n>`, each well under the storage value limit. Each chunk is hashed. The checkpoint digest is a hash over the ordered chunk hashes, so a resumed job can prove it isn't mixing snapshots.
- **Cancellation.** `cancelAnalysisJob` sets `cancelRequested`. Every step reads it first and stops before doing work. A cancelled job deletes its chunks.
- **Expiry and cleanup.** Every job has an absolute `deadlineAt` (start with 15 minutes). A step that finds the job expired marks it `expired` and deletes its chunks. Completed results are kept for 24 hours and then deleted.

### 3.2 Authorization

- An async-event consumer has no browser session, so the per-user check happens up front, at the start (section 3.1).
- Whether `asUser()` is available inside an async-event consumer was checked against the Forge documentation on 19 December 2026. **It is not documented.** The consumer receives a `principal`, but nothing says a queued delivery may call Jira as that user.
- **Resolution used by the implementation:** pages are read as the user in user-invoked calls and passed to the job, which re-authorizes the user before storing each page. The worker computes only on the sealed snapshot and calls no API. The `asApp()` fallback below is therefore not needed.
- If it is not available, the consumer reads with `asApp()`, as `AGENTS.md` allows only together with an explicit permission check. In that case:
  - The consumer filters every page through Jira's bulk permission check for `requestedBy` (BROWSE_PROJECTS on each project).
  - It drops any issue the user can't browse and records the count it dropped.
  - A job whose dropped count is not zero is reported as `partial`, never as `complete`.
- A result is returned only to `requestedBy`. No result is written to Jira or Confluence.
- Governance storage is never touched. Jobs live under their own `job:` keys, separate from the governance records.

### 3.3 Complete dependency-graph analysis

- Retrieval follows every `blocks` link of every retrieved issue.
- A link to an issue outside the requested projects is recorded as an **external boundary edge**. That issue is not fetched.
- The graph is complete only when:
  - every page has been read;
  - every link endpoint in scope has been resolved;
  - no permission filter dropped an issue.
- Any other outcome is `partial` and lists the specific gap: pages missing, unresolved endpoints, or issues dropped by permission. Partial evidence feeds the existing fail-closed path. With `retrievalState !== 'complete'`, decision intelligence and decision assurance already withhold a recommendation.
- Analysis runs the existing engines unchanged on the checkpointed snapshot. It runs only while the snapshot is within their current limits; above them the job reports `exceeds-supported-limit` and returns the retrieval summary only.

### 3.4 What it adds to the manifest (approval needed)

```yaml
# NOT APPLIED. Shown only to scope the approval request.
modules:
  consumer:
    - key: analysis-job-consumer
      queue: teamguard-analysis-jobs
      resolver: { function: analysisJobWorker, method: step }
  function:
    - key: analysisJobWorker
      handler: jobs.handler
      timeoutSeconds: 900   # documented maximum for async consumers (default 55 s); confirm with forge lint
```

Memory stays at 256 MB, and no scope is added.

## 4. Tests required before activation

1. Run a full job against the development site using only read calls, and compare its snapshot digest with a synchronous run on the same 100 issues.
2. Cancel the job at each state and confirm its chunks are deleted.
3. Let a job expire and confirm it is cleaned up.
4. Start a job as a user who lacks access to one project and confirm it is refused.
5. Simulate a page the user can't fully see and confirm the job is `partial` and reports the count it dropped.
6. Cross-job isolation: one account cannot read another account's job.
7. Measure hosted run time at 200, 500 and 1,000 real issues before any limit is proposed.

## 5. Not decided

- ~~Whether `asUser()` works in an async-event consumer~~: undocumented; the implementation does not depend on it (section 3.2).
- Delivery is at least once with no ordering guarantee (documented). The implementation is idempotent and refuses out-of-order pages.
- The chunk size and pages per step. Both need hosted measurement.
- Whether 1,000 issues should become a supported tier at all. That decision depends on the measurements in section 4.
