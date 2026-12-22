# Activation approval plan — enterprise jobs, Decision Immune System and CI verification

Status (updated 19 December 2026, later round): **stages A, B, E and CI are implemented locally; nothing is deployed or activated.** See `ACTIVATION_ROUND.md` for results, the exact Stage C procedure and the Stage D security review. The original plan follows.

Original status: **plan only. Nothing here is implemented in the manifest or activated.** Written 19 December 2026 against Development 4.11.0 (`af73e74`). Each stage below needs its own explicit approval, its own full regression gate and its own hosted acceptance. Stages can be approved separately; later stages depend on earlier ones as noted.

Current baseline that every stage must keep:
- Scopes `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`.
- Runtime `nodejs24.x`, 256 MB, arm64.
- One custom entity (`governance`).
- Manifest identical to `e59d2ef`.

No stage below adds a scope or raises memory.

## Prerequisite for every stage: the preservation lock

`docs/preservation/check.mjs` pins every `package.json` and lock file to baseline `4482e5b` byte for byte. Stage A needs the `@forge/events` package, which is **not installed** today. Approving stage A therefore also means approving:
1. `npm install @forge/events` in the repository root. This changes root `package.json` and `package-lock.json`, and is followed by `npm audit` (must stay 0).
2. A recorded, reviewed update of the dependency digests in `docs/preservation/feature-inventory.json`, limited to those two files, with the reason in the progress register. No other inventory entry may change.

## Stage A — enterprise asynchronous job module (items 1, 3, 4)

**What is activated:** the existing, tested `src/quant/scale-job.ts`, unchanged, behind three new resolver functions and one queue consumer.

**Manifest changes (exact):**
```yaml
modules:
  consumer:
    - key: analysis-job-consumer
      queue: teamguard-analysis-jobs
      function: analysis-job-worker        # @forge/events v2 form: function, not resolver
  function:
    - key: analysis-job-worker
      handler: analysis-jobs.worker
      timeoutSeconds: 120                  # documented default 55 s, maximum 900 s; 120 s leaves margin over the measured step times
```
- As built: five resolver functions `startAnalysisJob`, `advanceAnalysisJob`, `getAnalysisJobStatus`, `cancelAnalysisJob` and `readAnalysisJobResult`, all refusing with `JOBS_DISABLED` until switched on. (Planned: three functions.) They are added inside the existing `resolver` function (`jira-admin-page.handler`). That needs no new manifest entry.
- No scope change: the worker calls no Jira API.

**Flow (authorization never inherited):**
1. `startAnalysisJob` (UI, as the user): Forge context check, then `asUser()` read of each project, then `startJob`.
2. The UI requests pages one by one. Each `addAnalysisJobPage` call reads one search page with `asUser()` (with the existing retry and 10 s budget per call) and calls `acceptPage`, which re-authorizes first.
3. When sealed, the resolver pushes one event `{ jobId, tenantTag }` (under 1 KB) to `teamguard-analysis-jobs`.
4. The consumer calls `runAnalysisStep`. It uses no user identity and makes no API calls; it only reads the sealed snapshot. Delivery is at least once, and the step is idempotent.
5. `readAnalysisJob` (UI, as the user): `readResult` re-checks site, user, project access, TTL and integrity, and revalidates after a crash.

**Checkpoint, cancellation, expiry:**
- Checkpoints come from `scale-job.ts` as tested.
- Cancellation through `cancelJob`; a pending event can also be cancelled with `job.cancel()`.
- Expiry 15 minutes; result TTL 24 hours.
- A cleanup pass inside every job operation deletes expired data. No scheduled cleanup in this stage.

**Resource budgets (from `JOB_LIMITS`, unchanged):**
- 5 projects; 100 issues per page; 40 pages; 2,000 issues read.
- 1,000 issues analysed (engine limit, not raised); 24,000 links.
- 200 KiB per chunk; 3 recovery attempts; one active job per user per site.
- Event rate: at most 2 events per job, far below 500 per minute per installation.

**Security controls:** all tested locally (19 job tests, 15 chaos tests):
- tenant-hashed keys;
- owner-only access, with another user's or site's job reported as not found;
- re-authorization per page and per read;
- hash-chained snapshot checked before any computation;
- fail-closed on corruption, authorization loss or permission-service failure;
- no Jira, Confluence or governance writes.

**Rollback:**
1. Redeploy the previous version (`af73e74`, 4.11.0). The consumer and functions disappear with the manifest.
2. Run a one-off cleanup that deletes `job:` and `jobs-active:` keys. It is part of the stage A code and is tested before approval.
3. Leftover keys are harmless: nothing reads them after rollback.

## Stage B — isolated job storage (item 2)

**Storage:** plain Forge Key-Value storage under `storage:app`, which is already granted. **No new custom entity.** The governance entity is never touched.

| Key | Content | Size | Lifetime |
|---|---|---|---|
| `job:<siteHash>:<jobId>` | job record (state, digests, counts) | < 8 KB | until deleted by cancel or expiry, or 24 h after completion |
| `job:<siteHash>:<jobId>:chunk:<n>` | one accepted page, with its SHA-256 | ≤ 200 KiB (limit 240 KiB) | deleted on cancel, failure, expiry or stale read |
| `job:<siteHash>:<jobId>:result:<n>` | result part with its SHA-256, bound to the snapshot digest (as built) | ≤ 200 KiB escaped; 631,025 bytes in 4 parts at 1,000 issues | 24 h |
| `jobs-active:<siteHash>:<userHash>` | the active job id | < 100 B | while the job runs |

- **Measured storage:** 782,664 bytes for a complete 1,000-issue job locally, all keys together (`benchmark-scale.json`).
- **Write quota (estimate):** 4,000 writes per minute per installation, counted in 10 KB units. A 1,000-issue job is about 80 units of chunk and result writes plus about 10 record rewrites, so about 40 such jobs per minute fit. Stage C must confirm this on the host.
- **Resolved:** the result exceeds 240 KiB from about 400 issues and is now chunked with atomic publication (see `ACTIVATION_ROUND.md`).
- **Data held:** issue keys, durations and blocking links only. No summaries, no comments, no user data beyond the requester's account id. Forge deletes app storage when the app is uninstalled.

## Stage C — hosted scalability benchmarks (item 5)

Runs only after stages A and B are approved and deployed to Development.
- **Data:** a dedicated, disposable Development project with synthetic issues. Creating those issues is a Jira write, so it needs its own approval, and the project is never TGEXEC. A read-only alternative is an existing project of suitable size. **Checked 19 December: FAC (266), INV (291), ITS (6,189) and ITO (9,640) exist, so no synthetic issues are needed.**
- **Sizes:** 200, 500 and 1,000 issues, three runs each.
- **Measured:** time for every page call against the 25 s UI limit, step time against the 120 s worker limit, peak memory from Forge logs (must stay under 256 MB), storage bytes, and equality of the result with a synchronous run on the same 100-issue subset.
- **Stop conditions:** any step above 50 % of its limit, memory above 200 MB, any `partial` result on complete data, or any 429 that is not recovered within the budget.
- **Output:** a register entry. No hosted limit is raised without a separate approval based on these numbers.

## Stage D — scheduled Decision Immune System (item 6)

**Purpose:** notice when a stored decision's evidence has changed, before someone relies on it.

**Manifest changes (exact):**
```yaml
modules:
  scheduledTrigger:
    - key: decision-immune-check
      function: decision-immune-worker
      interval: day                       # documented values: fiveMinute, hour, day, week
  function:
    - key: decision-immune-worker
      handler: immune.check
      timeoutSeconds: 300
```

**Permission implication (the main risk):** a scheduled trigger has no user, so it can only read Jira with `asApp()`. That sees every project the app can see. Controls:
1. Watched decisions are opt-in. A user registers a decision (receipt digest and project keys) after an `asUser()` project check.
2. The worker compares only the **digest** of today's evidence with the stored digest. It stores only a status (`current`, `stale`, `source-unavailable`) and a timestamp, never issue content.
3. A status is shown only to its owner, and only after an `asUser()` project check at view time. A user who lost access sees nothing.
4. Bounded: at most 50 watched decisions per site per day, and the existing retry with a 60 s per-run budget. Anything left over is reported as "not checked today", never as current.

**Storage:** `immune:<siteHash>:<decisionDigest>`, under 2 KB each, deleted 30 days after the last owner view.

**Rollback:** redeploy without the trigger (scheduled runs stop with the manifest), then delete `immune:` keys.

## Stage E — continuous evidence revalidation (item 7)

**This needs no new infrastructure.** It reuses `replay.ts`, Digital Twin currency, Passport `STALE` and job revalidation:
- **Without stage D:** "revalidate on open". When an owner opens a saved receipt or Passport, the app re-reads Jira as that user and shows current, stale or newer evidence. This is mostly existing behaviour (replay and twin) and could be approved alone, with no manifest change.
- **With stage D:** the daily status is shown next to each watched decision, and opening it runs the same user-authorized revalidation.

## Separate plan — CI verification with the existing offline verifier (no app scope)

The offline verifier (`verifier/dist/king-verify.mjs`, pinned by `verifier/dist/SHA256SUMS`) runs anywhere Node runs. It needs no network, no Forge and no Jira access. Exit codes were measured on 19 December 2026 with the repository samples:

| Input | Exit code |
|---|---:|
| Signed Passport, trusted key, right tenant, `--require-signature` | 0 |
| Bit-flipped signature | 1 |
| Unsigned Passport with `--require-signature` | 1 |
| Revoked key | 1 |
| Wrong tenant | 1 |

**Proposed pipeline step:** illustrative; not added to any repository.
```yaml
- name: Verify the decision Passport attached to this change
  run: |
    sha256sum -c tools/king-verify/SHA256SUMS            # pinned verifier copy
    node tools/king-verify/king-verify.mjs verify decisions/release-passport.json \
      --trust decisions/trust-store.json --expect-tenant "$KING_TENANT" \
      --require-trusted-signer --max-age-hours 168     # not --require-signature: that accepts untrusted signers
```
- **Flow:** a person downloads the Passport from TeamGuard (an existing feature) and commits it with the change. CI fails the build if verification fails or the Passport is older than 7 days.
- **No app scope** and no Jira access: the pipeline never calls Atlassian.
- **What it does not do:** link pull requests to Jira issues automatically. That would need Jira development-information access, which means an additional scope and a separate approval.

## Approval checklist

| Stage | Needs approval for | Manifest change | New dependency | New storage | Scope change | Memory change |
|---|---|---|---|---|---|---|
| A | consumer + worker function, resolver additions | yes | `@forge/events` (preservation update) | uses B | no | no |
| B | KVS job keys | no | no | yes (KVS) | no | no |
| C | hosted benchmark; optional synthetic Jira project (Jira write) | no | no | uses B | no | no |
| D | scheduled trigger + worker | yes | no | yes (KVS) | no | no |
| E (on open) | UI wiring of existing replay and twin | no | no | no | no | no |
| CI | nothing in the app | no | no | no | no | no |
