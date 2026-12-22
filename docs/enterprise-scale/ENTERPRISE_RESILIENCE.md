# Enterprise scale, resilience and zero-trust assurance — local round, 19 December 2026

**Status: local only.** Nothing in this round is deployed. Development is still 4.10.0 (`66240a0`). The bounded analysis job is implemented and tested locally but **not activated**: activating it needs an async-event consumer in the manifest and new storage records, and both need approval. One change does affect live behaviour once deployed: bounded retries for the live analysis reads (section 3). Deploying it needs separate approval.

Measured results are marked **measured**. Everything else is a design or a proposal.

## 0. Anti-duplication audit

| Capability | Before this round | Action |
|---|---|---|
| Bounded workload processing | PARTIAL: hosted limit of 100 issues, a 10 s retrieval budget, explicit `partial` states | Job module with page, issue, link, chunk, time and retry budgets (`src/quant/scale-job.ts`), not activated |
| Authorized snapshot acquisition | PARTIAL: each synchronous run reads as the user and is bound to a `tenantSnapshotId` | Pages read as the user, re-authorized before every page, sealed into a hash-chained snapshot |
| Dependency-graph consistency | PARTIAL: the engine reports missing endpoints and cycles; cross-project reads mark external edges | Gaps listed per job (unresolved in-scope endpoints, retrieval stop reason); external edges recorded as boundary edges |
| Checkpoint and resume | MISSING for analysis (governance has its own ledger checkpoints) | Per-step checkpoints; any step can run again |
| Cancellation | PARTIAL: the UI cancels its own requests | Job cancellation deletes chunks and results |
| Idempotency | EXISTING in governance (operation ids); MISSING for analysis jobs | Idempotency key gives the same job; repeated pages and steps change nothing |
| Duplicate-job protection | MISSING | One active job per user per site |
| Tenant isolation | EXISTING: every resolver checks the Forge context (audited: 33 of 33) | Job keys carry a site hash; another site's job looks like a missing one |
| Per-user authorization; result re-authorization | EXISTING for synchronous calls (every read is `asUser()`, nothing stored) | Re-checked at every page and at every result read |
| Budgets and explicit incomplete results | EXISTING (`retrievalState`, fail-closed recommendations) | Same rule in the job: incomplete evidence gets no figures |
| Retries with backoff and jitter | MISSING: a 429 ended the run (marked retryable for the user) | `src/quant/resilience.ts`, wired into live analysis reads |
| Rate-limit-aware recovery | PARTIAL: 429 reported as retryable | Retry-After respected; never waits past the budget |
| Circuit breaker | MISSING | Per request or per job, never shared between sites |
| Fault isolation and safe degradation | EXISTING: partial states, fail-closed gates, Teamwork Graph pilot isolated from REST paths | Reused unchanged |
| Teamwork Graph fallback | EXISTING: the Graph pilot is separate; REST capabilities do not depend on it and are labelled as REST | No change |
| Stale-result invalidation | PARTIAL: Passport `STALE` age check, replay, Digital Twin currency | Job results expire after 24 h and are deleted at read |
| Post-recovery authorization and revalidation | MISSING | A result computed after a crash is recomputed and must match before it is shown |
| Chaos testing | MISSING | Local harness, 13 fault types (section 4) |
| Hosted queue, consumer, job storage | — | **BLOCKED**: needs approval |
| Decision Immune System (always-on monitoring) | MISSING | **BLOCKED**: needs scheduled jobs and persistent snapshots, which need approval (section 6) |

Existing engines reused unchanged: CPM and Monte Carlo (`analyzeGraph`), `canonicalJson` and SHA-256 from `engine.ts`, the Passport verifier with the existing ML-DSA engine and trust store, and the existing benchmark scripts' approach and synthetic graph shape. No engine was rebuilt, and no cryptography was added.

## 1. Platform facts checked against official documentation (19 December 2026)

Sources: the Forge async events API, Forge invocation and KVS limits, the consumer manifest reference, and the Jira Cloud rate-limiting guide on developer.atlassian.com.

- **asUser() in a consumer is not documented.** The consumer receives a `principal`, but no page says a queued delivery may call Jira as that user. The job therefore never relies on it: pages are read in user-invoked calls, and the worker only computes on the sealed snapshot.
- **Delivery is at least once, with no ordering guarantee.** Duplicates are possible, so every job operation is idempotent and pages must arrive in position order (a gap is refused and resent).
- Consumer runtime: 55 s by default, up to 900 s with `timeoutSeconds`. UI resolvers: 25 s. Events: up to 50 per push and 200 KB per push; 100 KB per event for consumers running longer than 55 s; 500 events per minute per installation.
- KVS: keys up to 500 characters; values up to 240 KiB. Job chunks are capped at 200 KiB.
- Jira rate limiting: HTTP 429 with `Retry-After`, points-based hourly quotas and per-second burst limits. Atlassian recommends respecting Retry-After, starting near 2 s, doubling, jitter of ×0.7 to ×1.3, and at most 4 retries. Some 503 responses also carry Retry-After.
- Default function memory in the documentation is 512 MB; this app keeps its 256 MB setting. No memory change was made.

## 2. Scale benchmark (measured, local, synthetic)

`node --expose-gc scripts/benchmark-scale.mjs` in `static/main-custom-ui` (no `package.json` change: the toolchain file is locked by the preservation gate): Apple M1, Node 24.24.0, one child process per size, pages of 100. Raw output: `benchmark-scale.json`.

| Issues | Edges | Outcome | Read all pages | Verify snapshot + graph | Engine (CPM + 1,000 Monte Carlo draws) | Slowest single step | Peak RSS | Same result as direct engine run | Same across page sizes and repeats | Crash recovery |
|---:|---:|---|---:|---:|---:|---:|---:|---|---|---|
| 200 | 188 | complete | 1.7 ms | 3 ms | 13.4 ms | 16 ms | 76 MB | yes | yes | same result, revalidated |
| 500 | 515 | complete | 2.8 ms | 7.2 ms | 26.8 ms | 34 ms | 108 MB | yes | yes | same result, revalidated |
| 1,000 | 1,075 | complete | 4.3 ms | 16.7 ms | 50.2 ms | 67 ms | 158 MB | yes | yes | same result, revalidated |
| 2,000 | 2,092 | exceeds-supported-limit | 6.9 ms | 11 ms | not run (engine limit 1,000) | 11 ms | 77 MB | — | yes (snapshot) | — |

- **Graph-only versus full decision workloads.** The table measures reading, sealing and graph checks plus the graph engine (CPM and Monte Carlo). Full decision intelligence is a separate workload with a 200-issue kernel limit. Measured with the existing `benchmark-intelligence.mjs`: 100 issues 43 ms median, 200 issues 104 ms median (42 plans each), 500 issues refused by the kernel limit.
- **Timeout behaviour.** The slowest single step at 1,000 issues took 67 ms locally, against a 55 s default consumer limit. This is a local figure; hosted Forge is slower.
- **Not measured.** Jira retrieval time (the real bottleneck: about 6 to 7 s for 200 issues on Forge), hosted memory, and hosted step times. **These local numbers do not establish hosted capacity.** No limit was raised.

## 3. Resilience (implemented)

- `src/quant/resilience.ts`: `withRetry` (Retry-After as the minimum wait, 2 s × 2ⁿ, jitter ×0.7–1.3, at most 4 retries, never past the caller's deadline; non-retryable answers are never retried) and `CircuitBreaker` (closed, open, half-open with one trial).
- **Live wiring (affects Development once deployed):** the project checks and search pages of the live analysis (`analyzeLive` in `src/jira-admin-page.js`) now retry 429 and 503 within the existing 10 s retrieval budget, with one breaker per request.
  - Only GET reads are retried; no write path changed.
  - When retrying stops, the original response goes through `readJson`, so error codes and messages are unchanged.
  - Every retry is logged as `jira_read_retried` (counts and statuses only).
  - Tests show that a retried run gives exactly the same analysis, hashes included, as a clean run.
- Teamwork Graph: unchanged. REST evidence is never labelled as Graph evidence; the Graph pilot stays isolated.
- Mandatory policy failures stay fail-closed. Nothing modifies source, policies, permissions or Jira data on recovery.

## 4. Chaos tests (measured, local)

`static/main-custom-ui/src/quant/scale-job.chaos.test.ts`, 300 synthetic issues in pages of 50. Every scenario runs next to a bystander job on another site that shares the same store. Raw output: `chaos-report.json`.

| Fault | Outcome | Result equals baseline | Fails closed | Bystander unaffected | Simulated wait | Data deleted |
|---|---|---|---|---|---:|---|
| HTTP 429 twice (Retry-After 3 s) | complete | yes | — | yes | 7 s | — |
| HTTP 503 six times | breaker opened; trial closed it; complete | yes | — | yes | 126 s | — |
| Permission service throws | job failed; clean restart complete | yes | yes | yes | 0 | yes |
| Analysis crash mid-step | complete, revalidated on read | yes | — | yes | 0 | — |
| Missing next-page token | partial, no figures | — | yes | yes | 0 | — |
| Stale result (25 h) | RESULT_STALE, deleted | — | yes | yes | 25 h (age) | yes |
| Corrupted checkpoint | CHECKPOINT_CORRUPT, engine never called | — | yes | yes | 0 | yes |
| Duplicate pages and steps | complete | yes | — | yes | 0 | — |
| Worker killed before every operation, and between chunk and record writes | complete | yes | — | yes | 0 | — |
| Workload grows to 2,300 issues | partial (WORKLOAD_LIMIT_REACHED) | — | yes | yes | 0 | — |
| Altered signed Passports (bit flip, forged content, untrusted key) | authenticity NOT_ESTABLISHED for all three (existing verifier) | — | yes | yes | 0 | — |
| Cross-tenant use of a job id | JOB_NOT_FOUND for read, status, page and step | — | yes | yes | 0 | — |
| Access removed during reading, and after completion | AUTHORIZATION_REVOKED; RESULT_ACCESS_DENIED | — | yes | yes | 0 | yes |
| 429, then worker killed during the wait, then analysis crash; and crash followed by corruption | complete and revalidated; CHECKPOINT_CORRUPT | yes | yes | yes | 2 s | — |

Wall time per scenario was 1.5 to 77.2 ms locally. "Simulated wait" is the time the retry layer would really wait; the tests do not sleep.

## 5. Zero-trust audit

| Area | Finding | Evidence |
|---|---|---|
| Identity and tenant isolation | No gap. All 33 resolvers check the Forge context: 32 through `requireTenantContext`, and the Teamwork Graph pilot through its own stricter check (site UUID, bound site, Development only) | Code audit, 19 December 2026 |
| Least privilege | No change. Scopes stay `read:jira-work`, `write:jira-work`, `storage:app` and the two Graph read scopes; memory 256 MB; the manifest is identical to `e59d2ef` | `manifest.yml` |
| Untrusted input | No gap in existing paths. The new parser found one issue in new code before release: JavaScript's `Date.parse("-1")` returns a date in 2001, so Retry-After now accepts only the HTTP date format | `resilience.test.ts` |
| Snapshot integrity | Existing: input hashes and `tenantSnapshotId`. New: per-chunk SHA-256 with a chain digest, checked before any computation | `scale-job.test.ts`, chaos |
| Replay protection | Existing: page-token repetition detection, governance operation ids. New: a different page at a used position is refused (`REPLAY_CONFLICT`) | `scale-job.test.ts` |
| Resource exhaustion | Existing hard limits kept. Retries are capped at 4 and by the remaining budget; breakers are per request, so one site's outage cannot slow another | Tests |
| Result authorization | Synchronous results are never stored, so nothing to re-check. Job results are re-authorized at every read | Tests |
| Recovery-time authorization | Job pages re-authorized before storage; results re-authorized and revalidated after recovery | Chaos |
| Evidence freshness | Existing: Passport age check, policy evidence age, replay. New: a 24 h job result TTL | Tests |

No security control was weakened. No cryptographic code was added or changed.

## 6. Continuous assurance

| Signal | Status |
|---|---|
| Forecast drift | EXISTING: `replay.ts` and the `explain-decision-drift` MCP tool |
| Decision freshness | EXISTING: Passport `STALE`, Digital Twin currency (current, stale, newer evidence) |
| Policy verification | EXISTING: policy review on every tested plan, with evidence age |
| Robust recommendation validity | EXISTING: decision-assurance certificates |
| Evidence integrity | EXISTING: verifiers for receipts, Passports and certificates; ML-DSA signatures |
| Digital Twin timeline | EXISTING (1.0.0) |
| Historical calibration | EXISTING (1.0.0) |
| Job results going stale or losing authorization | NEW (local): TTL, re-authorization and revalidation at read |
| Decision Immune System: re-checking stored decisions automatically when Jira changes | **BLOCKED.** Needs a scheduled trigger or product event trigger, and persistent decision snapshots. Both need approval. No code was written. |

**PR and CI/CD evidence integration (feasibility only, nothing built):**
- The offline verifier (`verifier/`) already runs from a command line with exit codes, so a CI job could verify a Passport attached to a pull request without any Forge change.
- Linking Jira issues to pull requests would need Jira development-information access. That means an additional scope, which needs approval.

## 7. Remaining limitations

- The job is not activated. Hosted behaviour, hosted timing and real Jira retrieval at 200 to 1,000 issues are **not measured**. Hosted test 1 to 7 of `ASYNC_SCALE_DESIGN.md` §4 are still required.
- Whether `asUser()` works in an async consumer is still undocumented. The design does not depend on it.
- The 2,000-issue case reads and checks the graph but is not analysed: the engine's 1,000-node limit is unchanged.
- Chaos faults are injected into local fakes only. No hosted fault injection was done, by design.
- The circuit breaker lives inside one request or one job; it does not remember failures across invocations.
- Local timings come from an Apple M1 and are not hosted capacity.
