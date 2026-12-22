# Final competitive gap closure

Baseline: Development 4.16.0 = `e9fb4a9`, register `0db31cb`. Jobs off. Job storage empty.
Everything in this round was done and tested locally. Nothing was deployed. Nothing was written to Jira, Confluence or governance storage. No scope and no memory setting changed.

Status words used below:
- **Implemented**: code is committed and covered by tests.
- **Verified**: checked by the integrated regression run on the final candidate.
- **Proposed**: written down, not built.
- **Blocked**: needs an approval or a platform capability we do not have.

## Phase 0: what already existed

Each capability the directive asked for, classified before any work started.

| Capability | Classification | Action |
|---|---|---|
| Job workload limit before pagination | PARTIAL. The limit was checked only after a page had been stored, so the hosted run read 2,100 issues against the 1,000 authorized. | Fixed (Phase 1) |
| Empty-selection footnote | PARTIAL. It always blamed missing durations. | Fixed (Phase 1) |
| Synthetic computation benchmark with valid estimates | Local: EXISTING (`scripts/benchmark-scale.mjs`). Hosted: MISSING. | Hosted check added (Phase 1) |
| Historical Passport formal check | PARTIAL. Every Passport from an earlier release failed `FORMAL_FIELD_DIFFERS` (F2). | Fixed (Phase 2) |
| Four-plan twin comparison | PARTIAL. The War Room compared chances, CVaR, regret and class, but not CPM, P50/P80/P95, the plan-date chance or snapshot age. | Added (Phase 3) |
| PR, build, deploy and approval provenance | PARTIAL. The offline CI gate exists as an example; it is not linked to build or deploy records. | Proposed (Phase 4) |
| Teamwork Graph evidence | BLOCKED. ~~The Graph API is in Preview and this site has no graph grants.~~ **Corrected 19 December:** the scopes are granted and three hosted reads verified; the blocker is Atlassian permission-service rate limiting (`PERMISSION_RATE_LIMITED:503`) on an Early Access API. See `docs/connected-intelligence/READINESS.md`. The pilot is kept separate from REST. | No change |
| Counterexample-guided search | MISSING. Measured below: no benefit is possible without changing results. | Not built (Phase 5) |
| Continuous assurance (freshness, replay, fail-closed) | EXISTING: CI maximum age, replay on open, fail-closed verifier, circuit breakers. | No change (Phase 6) |

## Phase 1: scale corrections (implemented, `0679ba8`)

### Changes

- **Per-job issue limit.**
  - In Forge each job may read 1,000 issues. That is the engine's node limit, so a job never reads issues the engine could not analyse.
  - `JOB_LIMITS.maxIssues` (2,000) stays as the ceiling and was not raised.
- **Count before reading.**
  - The selection is counted as the user, through Jira's approximate count. It uses the same `read:jira-work` scope, so no scope was added.
  - A selection over the limit is refused with `SELECTION_TOO_LARGE` before anything is read or stored.
  - If the count is unknown or fails, reading still goes ahead, and the limit is still enforced exactly.
- **Each page asks only for what is left.**
  - `nextPageRequest` returns `maxResults` = min(100, remaining budget), and the Jira read sends that number.
  - A page holding more than the budget is refused without being stored.
  - Reading seals at exactly the limit, as partial with `WORKLOAD_LIMIT_REACHED`. A truncated graph is never reported as complete.
- **Empty selection.** The panel now says "No issue matched the selection" instead of blaming missing durations.
- **Engine scale check.**
  - Administrators only, in the existing Performance check panel.
  - Runs CPM and 1,000-draw Monte Carlo on invented graphs of 200, 500 and 1,000 issues.
  - Estimates are labelled `human-estimate` with assumption id `synthetic-benchmark:*`, and provenance is `synthetic`.
  - It reads no Jira issue and stores nothing. It is separate from Jira retrieval, from jobs and from decision intelligence.
- **Changed assertion.** `scale-job.test` previously expected a 21st page to be stored past the limit; that page was the overshoot. It now expects 20 pages and 2,000 issues. No other assertion changed.

### Local measurements

These are synthetic runs on an Apple M1 with Node 24. They are not a hosted capacity claim.

| Issues | Links | Engine state | CPM (days) | P50 / P80 / P95 (days) | Engine time |
|---|---|---|---|---|---|
| 200 | 184 | complete | 64.88 | 79.53 / 83.42 / 87.94 | 17 ms |
| 500 | 505 | complete | 84.00 | 104.33 / 108.83 / 113.06 | 20 ms |
| 1,000 | 1,055 | complete | 119.63 | 148.21 / 153.62 / 158.83 | 42 ms |

- At each size, the CPM equals an independent longest-path computation, and repeat runs give identical hashes.
- The existing local job benchmark was re-run at 1,000 and 2,000 issues:
  - 1,000: complete, and equal to a direct engine run.
  - 2,000: `exceeds-supported-limit`.

  This is unchanged from the committed report.

### Hosted plan (needs approval)

1. Deploy to Development.
2. A Jira administrator runs **Trust Center → Performance check → Run engine scale check**.
3. Each forecast digest must equal the local one for the same size. Engine time and memory are recorded for 200, 500 and 1,000 issues.

Separately, if jobs are switched on for a timed window, a four-project selection should now be refused before reading, or stop at exactly 1,000 issues.

## Phase 2: historical Passport formal check (implemented, `3fcfe4e`)

- **How old Passports are checked.**
  - The verifier carries `src/passport/formal-history.json`, generated from this repository's git history for the deployed Development releases from 3.28.0 to 4.16.0: 15 manifests.
  - 3.25.0 is excluded because its manifest has no temporal section.
- **When a historical manifest is used.**
  - The Passport's digests only select an entry from that list. A manifest is never taken from the file.
  - The selected manifest is rebuilt and used only if its formal and exploration sections hash exactly to the recorded values.
  - Kernel replay of today's proofs is never applied to a historical manifest.
- **Where it runs.**
  - The selection is in `verifyUnderPolicy`, which the CLI, the browser verifier, the app and CI all share. Trusted-signer enforcement is unchanged.
  - The locked `verify.ts` is unchanged, and old Passports are not rewritten.
- **Result.**
  - The 3.32.0 Passport went from REJECTED (formal FAILED) to ACCEPTED WITH LIMITS (formal REFERENCED). Every other component is unchanged.
  - Still rejected: edited claims, unknown digests, entries that do not reproduce, and malformed registries.

## Phase 3: predictive twin comparison (implemented, `46e0fb8`)

After a decision challenge, one table compares four plans:
- the original baseline (the only row labelled Jira evidence),
- the best nominally eligible plan,
- the best robust eligible plan,
- the person's hypothetical.

For each it shows:
- critical path,
- P50, P80 and P95,
- the chance on the original date and on the plan's own date,
- the worst tested chance,
- CVaR and maximum regret,
- the policy class and the number of mandatory scenarios failed,
- the snapshot's age.

The figures come from existing sources:
- Class, CVaR, regret and failures are taken unchanged from the challenge result.
- Forecasts are recomputed by the same kernel and seed.
- When the challenge abstains, the robust row stays empty and says so.
- The baseline CPM is checked against the deployed engine's CPM.

Placement: the table lives in the War Room, which holds these results. The evidence-file Twin timeline is unchanged.

## Phase 4: connected evidence (proposed)

- **Exists today.**
  - Rovo agent and 10 MCP tools (REST evidence, labelled as REST).
  - Offline Passport verifier.
  - The CI gate example `tools/ci/github-actions-example.yml`. It verifies a Passport on every pull request with a 168-hour maximum age and needs no Atlassian scope or token.
- **Smallest next step (not built).**
  - The customer's CI writes the commit SHA, build id and deployment id next to the Passport it verified, as a CI artifact.
  - Deployment is blocked unless that Passport still verifies under `--require-trusted-signer` and is within its age.
  - This reuses the verifier and gate as they are. It needs no scope, no storage and no change to the Passport format.
- **Not proposed.** Approval provenance from Jira would need the governance storage that is off. Teamwork Graph stays a separate pilot, and REST evidence is never shown as Graph-verified.

## Phase 5: counterexample-guided search (measured, not built)

The plan search is already exhaustive within its bounds: at most 8 candidates in sets of at most 3, every eligible plan evaluated in every declared scenario.

The candidate optimisation was to stop evaluating a plan at its first failed mandatory scenario. Measured on the twin fixture, with required chances from 0.3 to 0.9 (19 scenarios, 4 eligible plans):
- it would skip 21–87% of plan×scenario evaluations;
- but in every case, plans that fail a mandatory scenario still feed minimax regret and the CVaR shown, so their values would change;
- the full search takes 20–48 ms against its 2,000 ms budget.

Speed would improve and accuracy would get worse, so this was not built. No claim of global optimality is made beyond the bounded enumeration.

## Phase 6: continuous assurance (reviewed, no change)

What already exists:
- Freshness: CI maximum age, snapshot age now shown in the twin table.
- Replay on open, in Decision Replay.
- Fail-closed verification, including trusted signers and historical manifests.
- Circuit breakers and bounded retries on Jira reads.

Adding scheduled re-reading of Jira would need a scheduled trigger and storage, which the directive rules out, so it is not proposed. Quantum-inspired search, probabilistic model checking, DRO and causal methods remain research items and did not delay submission.

## Maintenance note

When a new release is deployed, add its version and commit to `RELEASES` in `tools/formal-history/build.mjs`. Then run the script, so that Passports made by that release stay verifiable after later source changes. The test `formal-history.test.ts` fails if the registry no longer matches the repository history.
