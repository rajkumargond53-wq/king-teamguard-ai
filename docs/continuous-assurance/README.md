# Continuous Assurance: local on-demand coordinator (20 December 2026)

**Status:** local only. No deployment, no hosted acceptance, no live writes. Scheduled monitoring and background jobs stay **disabled**. Coordinator baseline `c5d76f4`; integration baseline `037ac21`.

**Provenance:** the implementation was started by Gemini (Antigravity), which reached its quota before it verified or committed anything. Claude Code (Sonnet 5.5) resumed that uncommitted work without restarting or overwriting it. Gemini's three new files are kept as written.

## What exists

| File | Role |
|---|---|
| `static/main-custom-ui/src/assurance/continuous-assurance.ts` | Pure, in-memory coordinator. It reuses the existing `revalidate` (`src/quant/revalidation.ts`) and `revalidateRelease` (`src/release/revalidate.ts`) and adds a read-only job-snapshot check. |
| `static/main-custom-ui/src/assurance/ContinuousAssuranceStatus.tsx` | A collapsed read-only disclosure with no buttons: "scheduled monitoring disabled", "Execution authority: Never authorized", and the bounds. Mounted at the foot of `DecisionImmune.tsx` (+2 lines). |
| `static/main-custom-ui/src/assurance/continuous-assurance.test.tsx` | 9 Vitest cases from Gemini, plus 1 added here (see Fix). |

**Integration (added at `037ac21`):** see "Integration with existing services" below.

## Guarantees (each covered by a test)

- Tenant isolation: watches are partitioned by validated tenant id. Another tenant's get, cancel, remove and revalidate all find nothing.
- Hard bounds: 50 watches per tenant, 10 tenants, 10 watches per batch, a 60 s per-check timeout, a 168 h maximum snapshot age.
- Deduplication: the same (tenant, kind, digest) updates one watch, and concurrent runs share one promise.
- Backoff: 1 s doubling to a 30 s cap, exhausted (fail-closed) after 3 consecutive failures, cleared only by an explicit reset.
- Cancellation: a generation guard drops late responses. A stale or cancelled result can never mark a watch current.
- Fail-closed: `recommendationUsable` is true only in state `current`. `executionAuthorized` is always `false`.
- No new scope, egress, memory, storage, manifest trigger or `src/` change.

## Integration with existing services

The coordinator is now connected to the same read-only services Decision Immune already calls. Nothing new reaches Jira, storage or the host.

| Piece | What it does |
|---|---|
| `assurance/live-adapters.ts` | Maps existing services onto the coordinator's adapters. `verifyReceipt` is the Decision Immune receipt check (`lab.runReceiptVerification('current', …)`). `fetchFreshReceipt` is its fresh snapshot (`lab.analyze(…, { mode: 'receipt' })`), reduced with the existing `receiptOf`. An unreadable or incomplete fresh snapshot is returned as a *problem*, never as a pass. `readJobStatus` exists only if a status service is supplied (`getAnalysisJobStatus`); a missing or expired job is a definite answer, any other error throws and so backs off. |
| `assurance/useAssuranceRecheck.ts` | React hook. Registers a watch for the receipt behind the current assessment, keyed by a short whitespace-free partition id derived from the same scope key Decision Immune uses (mode, scenario, identity epoch, projects, inputs). Exposes `recheck`, `cancel`, `reset`. No timer, no polling. Teardown removes the watch silently, which bumps its generation so late replies are dropped. |
| `assurance/ContinuousAssuranceStatus.tsx` | The disclosure now shows the recheck state and has **Recheck receipt now**, **Cancel recheck** (while running) and **Clear failures** (after exhaustion). Disabled while an assessment is running or no receipt exists. |
| `immune/DecisionImmune.tsx` | Mounts the hook. Any withdrawal retracts the assessment at once (`invalidateAnalysis`, sequence bump, timer cleared) and shows `evidence invalidated` (receipt changed or failed) or `revalidation required` (cancelled, error, backoff, exhausted) with the coordinator's reason. |

**Request bound.** One recheck makes **at most two** existing read-only calls: the receipt check, then a fresh snapshot only if the check returned `verified`. It never calls the forecast, recovery or any write path. A failed check is not retried by itself. The coordinator permits 3 failed attempts in total, with 1 s then 2 s backoff and a 30 s cap, and refuses calls during the window.

**Tenant isolation.** The browser has no site id; the server already isolates by site and user through the resolvers. Client-side, the watch partition id is derived from Decision Immune's scope key, so a different selection, mode, scenario or identity epoch cannot read, cancel or complete another partition's watch. A selection change removes the old watch and drops its pending reply (tested).

**Stale withdrawal.** Drift between the saved and fresh receipts, failed verification, a snapshot older than the policy's evidence age, a timeout, a resolver error and an explicit cancel all withdraw the assessment. Only a `current` state keeps it.

**Release evidence and jobs.** Release evidence is still checked by the existing `ReleaseEvidenceCheck` (pasted text, no resolver) and still withdraws Decision Immune through the existing signals. The coordinator's release path stays available but is **not** connected, because the evidence is user-pasted text rather than a service. The job adapter exists but nothing registers a job watch in the UI, because background jobs are off.

## Fix made in the first round

A non-finite value from the injected `jitter()` (NaN) made `nextRetryAtMs` NaN. Since `now < NaN` is always false, the backoff window was silently skipped. The coordinator now treats a non-finite jitter as 0. A regression test covers it. No other defect was confirmed in review.

## Verification (local, targeted, `tools/test-accel/run.mjs smart --workers=2`)

| Check | Result |
|---|---|
| `tsc --noEmit` (UI) | pass |
| Vitest: assurance (coordinator 10 + integration 11), DecisionImmune, audit-fixes, jira-admin-page App (5 files) | **51/51** |
| Playwright `e2e/decision-immune.spec.ts` | **2/2** |
| `node docs/preservation/check.mjs`, `forge lint`, `verify-forge-bundle.mjs`, `git diff --check` | PASS / clean / 0 errors / clean |
| `git diff` of root `src/`, `manifest.yml`, `formal-assurance/` | 0 lines |

New integration cases: no recheck or call before an assessment; exactly two calls and a still-healthy assessment; drift withdraws; failed verification makes no fresh call; resolver error fails closed with no automatic retry; cancel drops the late reply; a selection change drops the pending reply and disables the button; partition isolation; backoff window, exhaustion and reset; adapters (missing fresh receipt, job status absent or present, expired vs unavailable).

**Failure history (kept honestly):** the first targeted run after wiring failed one existing test (`DecisionImmune.test.tsx`: `getByRole('status')` found two). My new panel text used `role="status"`. It was a real regression from this change and is fixed in the source (the panel text is plain text inside a collapsed disclosure). Two test-side type and query mistakes in the new integration file were also corrected before the freeze. The suite above is the run after the fix.

**UI bundle:** rebuilt **once** after the source freeze (`npm --prefix static/main-custom-ui run build`; the build's own formal-assurance check passed). `build/` now matches the source. Chunk hashes changed, including the small re-export shims of locked-engine chunks; their sources are untouched (root `src/` diff 0, preservation PASS). Both HTML entry points reference only existing assets. The full 16-gate regression was **not** rerun, and no browser test was run against the rebuilt bundle.

## Remaining limitations

1. **Local and synthetic only.** No hosted acceptance. Nothing was run on Development.
2. **After a withdrawal the watch ends.** The assessment is retracted and the watch removed, so a new explicit Refresh starts with a clean failure count. Backoff and exhaustion are enforced by the coordinator across rechecks of one assessment, and are tested at the hook level; in the page a first failure already withdraws the assessment, so the person normally sees the reason rather than a countdown.
3. **Recheck is not a full reassessment.** A passing recheck confirms the receipt and the fresh snapshot agree; it does not rerun the forecast, recovery or policy.
4. **Release evidence and job watches are not connected** (see above).
5. **No scheduled monitoring.** It needs a manifest trigger, `asApp()` safeguards and separate approval. Roadmap item 5 stays *proposed, not authorized*.
6. **Test evidence after the rebuild:** `test-accel` evidence is invalidated by the build's tree change; the passing run above preceded it, and the build changed no source.

## Final readiness review (baseline `e7ca45d`, local, review only, 20 December 2026)

No source, bundle, manifest or test file was changed by the review. The scratch rebuild went to the session scratchpad, not the repository.

### Evidence

| Check | Result |
|---|---|
| Targeted tests rerun on the clean commit (`src/assurance`, `src/immune`, jira-admin-page `App.test.tsx`) | **73/73 passed**, 8 files |
| Bundle reproducibility: fresh `vite build` of the committed source into a scratch directory, compared with `static/main-custom-ui/build/` | file lists identical; **16 of 16 files byte-identical**; no orphan assets |
| Bundle references | both HTML entry points reference only existing assets; the main chunk contains the recheck panel; `manifest.yml` resources point at `static/main-custom-ui/build` |
| Protected components | root `src/`, `manifest.yml`, `formal-assurance/`: 0 diff lines; preservation PASS |
| Request bounds, scope changes, cancellation, stale withdrawal | reviewed in code and covered by the 11 integration cases listed above; all sound |

The full 16-gate regression was **not** run on this candidate. No hosted check has been made.

### Findings (none blocking)

1. **Low, client clock dependence.** The coordinator compares the receipt's `capturedAt` with the browser clock and withdraws on a timestamp more than 5 minutes in the future. A browser clock skewed from the server by more than 5 minutes would withdraw every recheck. This is fail-closed, not unsafe, but the existing assessment does not depend on the wall clock. First thing to check on the host.
2. **Low, recheck side effects.** Each recheck goes through `lab.runReceiptVerification`, which briefly sets `lab.loading`, rewrites the "current receipt" verification slot (to the same result) and raises a "Receipt check" notification.
3. **Low, the bound is per click.** After Cancel, the first call may still be running and the button re-enables when `lab.loading` clears, so a user clicking repeatedly can have a few calls outstanding. Each click is capped at two calls. The current assessment flow behaves the same way.
4. **Info.** The "next attempt in N s" text uses `Date.now()` at render and does not tick. It is rarely visible, because the first failure already ends the watch.
5. **Info, coverage.** No Playwright test covers the recheck, and every recheck test mocks the lab, so nothing has run against the real resolver path.
6. **Info, evidence.** The `test-accel` evidence record predates the rebuild; the 73/73 rerun above is the current evidence. The full 16-gate regression has not run on this candidate.

### Deployment prerequisites (each needs separate approval)

- Development only, from the committed `e7ca45d`; run `pwd` first, from the app root, with `--non-interactive`. The version would most likely be 4.28.0 (4.27.0 is current).
- No manifest or scope change, so no reinstall. `TEAMGUARD_ANALYSIS_JOBS` stays unset, so jobs stay off.
- A full 16-gate run is recommended before deploying and required before any Staging or Production promotion.
- Rollback: redeploy `28e6ff7` (4.27.0) detached to Development.
- Staging (2.1.0) and Production (2.0.0) stay on `641382b`; promotion is a separate approval.

### Hosted acceptance checklist (Development, read-only, jobs off; not yet run)

1. **Baseline:** confirm the version and commit, that the variable list holds only the three GRAPH_PILOT entries, and that Staging and Production are unchanged.
2. **On open:** the disclosure reads "scheduled monitoring disabled" and the recheck button is disabled. No analysis calls appear in the logs.
3. **Normal path (`TGEXEC`, seed `314159`, deadline `2027-02-15`):** Refresh gives `healthy` with 3 calls. Then Recheck makes exactly 2 resolver calls, shows "still current" and keeps the assessment healthy.
4. **Clock skew:** compare the browser clock with the server's `capturedAt` and confirm no false withdrawal (finding 1).
5. **Scope change:** change the seed, the deadline or the project selection after an assessment. The assessment withdraws, the button disables, and no calls are made.
6. **Context events:** tab switch, offline then online, and focus each withdraw the assessment.
7. **Cancel:** Recheck then Cancel gives `revalidation required` with no fresh read afterwards. The 4-issue round trip may finish before the click; if so, record it as partial.
8. **Synthetic scenario:** the recheck works through the scenario resolver.
9. **Presentation:** check the 390×844 layout of the buttons and the light and dark themes.
10. **Logs and console:** all INFO, 0 WARN, 0 ERROR, 0 writes, no job events, and no app errors in the browser console.
11. **Cleanup and preservation:** a Jira search shows no issue created or updated, `TGEXEC-1` to `TGEXEC-4` are unchanged, jobs are still off, and Staging and Production are untouched.
12. **Evidence:** keep screenshots and the log window, and commit them locally with no push.

## Full pre-deployment verification (baseline `7416af4`, source candidate `e7ca45d`, local, 20 December 2026)

`7416af4` differs from the source candidate `e7ca45d` only in `docs/` (0 non-docs files). Run once, on a clean tree, with `node tools/test-accel/run.mjs full-release` (`--workers=1`), started 08:41:51 UTC and finished 08:55:37 UTC. No gate failed, so nothing was repeated. No source change and no deliberate rebuild: the pipeline's own build step ran and left the tree clean, so it reproduced the committed bundle byte for byte.

| Gate | Result |
|---|---|
| UI, `pqc` and `z3` typecheck | pass |
| Vitest, full | **1,406/1,406**, 104 files, 66.3 s |
| Playwright, full (1 worker) | **213/213**, 11.0 min, 0 retries, 0 flaky |
| `forge lint --environment development` | no issues |
| Preservation check / negative tests | PASS / 16 of 16 |
| CI Passport gate self-test | 33/33 |
| Forge bundle check | 0 errors |
| Build with Lean replay (`npm run build`) | pass: 26 kernel-checked theorems, 6 negative proofs rejected, 190 policy and 90 approval comparisons, 3 parser rejections, 7 semantic mutations, 14 artifact tampering cases rejected |
| Verifier and assurance checksums | all 4 files OK |
| `git diff --check` | clean |

**Total pipeline time:** 825.8 s (13 min 46 s wall, `time` reports 13:45.97). Total automated tests: **1,619** (1,406 + 213). Compared with `28e6ff7` (1,385 + 213 = 1,598), the 21 additional tests are the Continuous Assurance coordinator (10) and integration (11) cases.

**The four separate `npm audit --json` checks** (the pipeline does not include them), run afterwards: root, `static/main-custom-ui`, `z3` and `pqc` each returned **0 vulnerabilities** (39, 278, 3 and 3 dependencies), about 1 s each.

The earlier targeted evidence stays as recorded above (51/51, then 73/73). This run is separate, and the first full regression of this candidate. Per-gate timings other than Vitest, Playwright and the total were not printed by the pipeline and are not claimed.

**Still not done:** deployment and hosted acceptance (the checklist above). Scheduled monitoring and background jobs remain disabled.

## Development deployment (20 December 2026)

Deployed the verified candidate to **Development only**. No source change, no regression rerun (the earlier full-release evidence applies), no Jira, Confluence or storage write by this step, no push or merge.

| Item | Value |
|---|---|
| Deployed from | branch `feature/project-superintelligence` at `5848aeb`; deployed content equals the verified source candidate `e7ca45d` (0 non-docs files differ) |
| Command | `forge deploy --non-interactive -e development`, from the app root; `forge lint` ran inside it: no issues |
| Time | 09:04:15Z to 09:05:35Z; environment "last deployed" reads 09:05:28Z |
| **Forge version** | **Development 4.28.0** (previous 4.27.0 = `28e6ff7`); eligible for Runs on Atlassian |
| Install | `73db9d4e`, `one-atlas-iytd`, **Up-to-date**; no upgrade or reinstall needed (manifest has 0 diff lines against `28e6ff7` and `641382b`) |
| Bundle | the committed `build/` with `jira-admin-page-B7gG2KMZ.js` (byte-identical to a fresh build, see above) |
| Safety variables | Development holds only the three `TEAMGUARD_GRAPH_PILOT_*` entries; **`TEAMGUARD_ANALYSIS_JOBS` is absent, so background jobs are OFF**. Staging and Production hold no `TEAMGUARD` variables. Scheduled monitoring is not implemented in the manifest and stays disabled. |
| Staging / Production | unchanged: last deployed 01:29:26Z and 01:56:26Z, still 2.1.0 and 2.0.0 on `641382b`; installs Up-to-date |
| Protected items | stable tag still points at `641382b`; `TGEXEC-1` to `TGEXEC-4` not touched (no Jira request was made) |
| Tree | clean after the deploy; HEAD `5848aeb` before the evidence commit |

**Rollback readiness (not executed):** `28e6ff7` exists and carries its own committed bundle (`jira-admin-page-m58TTO8W.js`) and an identical manifest. To roll back: check out `28e6ff7` detached, run `pwd`, then `forge deploy --non-interactive -e development` (a new Forge version number is issued, with the old code), then return to the branch. No reinstall, and no variable change.

**Not done:** hosted acceptance (the checklist above) has **not** been run. No user-interface or log check was made after the deploy, so the deployed behaviour is unverified on the host. Only the deployment record, the install state and the variables were checked.
