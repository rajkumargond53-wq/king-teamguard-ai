# Continuous Assurance — Hosted Acceptance, Development `4.28.0` (`e7ca45d`)

**Date:** 20 December 2026  
**Baseline commit:** `aa2af94` (CLI baseline recorded at `d6b5924`; docs-only after `e7ca45d`)
**Environment:** Development **`4.28.0`** on `one-atlas-iytd.atlassian.net` (`73db9d4e-012c-4c6a-b3c9-761b12438c13`)  
**Overall status:** **PASS (read-only hosted acceptance complete; item 7 partial due to fast 4-issue round trip, item 4 partial tooling)**

Zero source changes, zero redeployment, zero full regression, zero Jira/Confluence/storage writes, zero background job activation, and zero push or merge.

## Verified via Forge CLI (Read-Only)

| Check | Command | Observed Result | Status |
|---|---|---|---|
| Environments & deploy timestamps | `forge environments list --non-interactive` | Development `176974b9-2f5e-405f-beab-f6e44a36e3b6` last deployed `2026-12-20T09:05:28.875Z` (`4.28.0`); Staging `d6262572-9bfb-4d32-878c-c584b02459df` unchanged (`2026-12-20T01:29:26.596Z`, `2.1.0`); Production `517504dd-4197-4d24-8593-0d554f0e1146` unchanged (`2026-12-20T01:56:26.864Z`, `2.0.0`) | **PASS** |
| Development safety variables | `forge variables list -e development` | Contains only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, `TEAMGUARD_GRAPH_PILOT_QUERY_KEY`; **`TEAMGUARD_ANALYSIS_JOBS` is absent (jobs OFF)** | **PASS** |
| Installations | `forge install list --non-interactive` | Development `73db9d4e-012c-4c6a-b3c9-761b12438c13` (`one-atlas-iytd.atlassian.net`, v4, **Up-to-date**); Staging `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (`r-k-eesl.atlassian.net`, v2, **Up-to-date**); Production `028a0eac-8fdb-4109-af55-cebdc5a14d19` (`king-teamguard-ai.atlassian.net`, v2, **Up-to-date**) | **PASS** |
| Pre-browser logs | `forge logs -e development --since 15m` | Empty (0 events, 0 `WARN`, 0 `ERROR`, 0 writes, 0 job events) | **PASS** |

## Checklist Results (`docs/continuous-assurance/README.md`)

| # | Check | Hosted Result | Status |
|---|---|---|---|
| 1 | Baseline (version, commit, variables, Staging/Production unchanged) | Confirmed via Forge CLI above (`4.28.0` deployed `09:05:28.875Z`, only 3 `TEAMGUARD_GRAPH_PILOT_*` vars, jobs OFF, Staging/Production unchanged). Note: hard reload (`ignoreCache: true`) was required in Chrome to clear a previously cached tab without the disclosure. | **PASS** |
| 2 | On open | Disclosure reads `Continuous assurance (scheduled monitoring disabled)` with `Scheduled monitoring: Disabled`, `Background jobs: Not requested (disabled)`, `Execution authority: Never authorized`, `Receipt recheck: available after an assessment`, and bounds (`50 watches/tenant · 10 tenants · 10/batch · 3 attempts max · 1–30 s backoff · 168 h max snapshot age · fail-closed withdrawal. A recheck makes at most two existing read-only calls.`). **`Recheck receipt now` disabled**. | **PASS** |
| 3 | Normal path & two-call recheck (`TGEXEC`, seed `314159`, deadline `2027-02-15`) | **Refresh and assess decision** returned `healthy` (`100.0%` probability, `Receipt check: verified`, button enabled). **Recheck receipt now** returned `Receipt recheck: still current. The same issues, estimates, links, deadline and engine give the same forecast.`, assessment remained `healthy`, toast `Receipt check: verified — Current analysis receipt.`, and logs confirmed **exact 2 read-only calls** (`09:23:08.972Z`, `09:23:10.230Z`). | **PASS** |
| 4 | Clock skew | App-recorded snapshot timestamp (`capturedAt`): `2026-12-20T09:23:00.300Z` (Engine `king-quant-3b.1.0.1`, Seed `314159`, Canonical input SHA-256 `c3835dfd1fb931a4a0eab1f66d9e8fc762d45696a4bda57630542c7c89089cae`, MC result SHA-256 `165335ab5dba91c4d255e25f16acecaeaf607808d4b2371004c8b813e812298b`). **No false future-timestamp withdrawal** occurred. | **PASS** *(partial tooling: `evaluate_script` timed out waiting for permission, so browser `new Date().toISOString()` was not read directly)* |
| 5 | Scope change / isolation | Changing simulation seed `314159` → `123456` immediately withdrew assessment to `analysis required`, reset to `Receipt recheck: available after an assessment.`, **disabled** `Recheck receipt now`, and cleared the forecast with zero resolver calls. Restored seed `314159`. | **PASS** |
| 6 | Context events / stale evidence withdrawal | **(6a) Tab switch:** switched away and back → immediately withdrew to `revalidation required` and disabled `Recheck receipt now`. **(6b) Offline → Online:** emulated offline then restored online → immediately withdrew to `revalidation required` and disabled `Recheck receipt now`. | **PASS** |
| 7 | Cancellation | After fresh `healthy` assessment, clicked **Recheck receipt now** and immediately snapshotted for **Cancel recheck**; the 4-issue round trip finished first (**2 calls**: `09:24:41.625Z`, `09:24:43.123Z`) and returned `healthy`. | **PARTIAL** *(post-cancel state covered by local integration tests)* |
| 8 | Synthetic scenario | Opened **Scenario Lab** (`Regional payments launch`, pinned deadline `2026-04-10`): live assessment withdrew to `analysis required` and disabled button. Refresh ran 28-issue / 36-link synthetic scenario (4 calls: `09:24:54.312Z`–`09:25:00.096Z`) to `human approval required`. **Recheck receipt now** failed closed locally with **`evidence invalidated. Receipt recheck: Snapshot is 7032 hours old (limit 24).`** and disabled button, with **0 extra server calls**. | **PASS** |
| 9 | Presentation (`390×844` mobile & themes) | Checked `390×844` in both **light** and **dark** themes: clean wrapping, readable contrast, no clipping or horizontal overflow in `Decision immune assessment` / `Continuous assurance`. Restored light theme and `1440×900` desktop viewport. | **PASS** |
| 10 | Logs and browser console | **Forge logs (`--since 15m`):** 20 `INFO` entries returned, **0 `WARN`, 0 `ERROR`, 0 writes, 0 `analysis_job` events**. **Browser console:** 34 total messages — **0 app-origin errors or warnings** (all 34 Atlassian host/extension/policy noise). | **PASS** |
| 11 | Cleanup & preservation | Read-only Jira search `project = TGEXEC ORDER BY key ASC` confirmed `4 of 4` issues unchanged (`Backlog`, `Unresolved`, `Unassigned`, last Updated **Dec 13, 2026**: `TGEXEC-1` 9:20 PM, `TGEXEC-2` 9:22 PM, `TGEXEC-3` 9:14 PM, `TGEXEC-4` 9:22 PM). Jobs OFF; Staging/Production untouched. | **PASS** |
| 12 | Evidence committed locally | Committed locally with no push. Browser session recordings stored in Antigravity conversation artifacts (`30a47058-c908-4d59-ab85-6703a552e39a`: `recording.mp4`–`recording_5.mp4`). | **PASS** |

## Post-Session Forge Logs (`forge logs -e development --since 15m`)

20 `INFO` entries returned (tail window starting `09:23:01.693Z`; **0 `WARN`, 0 `ERROR`, 0 writes, 0 `analysis_job` events**):

| UTC Timestamp | Event | Detail | Sequence |
|---|---|---|---|
| `09:23:01.693Z` | `decision_analysis` | `411 ms`, 4 issues, `phase3b: complete` (`3.31 ms`) | Normal refresh (verify) |
| `09:23:02.791Z` | `decision_analysis` | `475 ms`, 4 issues, `phase3b: complete` (`0.24 ms`) | Normal refresh (fresh) |
| `09:23:08.972Z` | `decision_analysis` | `409 ms`, 4 issues, `phase3b: complete` (`1.22 ms`) | **Normal Recheck (1 of 2 — verify)** |
| `09:23:10.230Z` | `decision_analysis` | `644 ms`, 4 issues, `phase3b: complete` (`0.23 ms`) | **Normal Recheck (2 of 2 — fresh)** |
| `09:23:39.890Z`–`09:23:42.276Z` | 3× `decision_analysis` | `480 / 439 / 346 ms` | Refresh before tab switch |
| `09:24:06.289Z`–`09:24:08.290Z` | 3× `decision_analysis` | `497 / 355 / 355 ms` | Refresh before offline→online |
| `09:24:34.292Z`–`09:24:36.145Z` | 3× `decision_analysis` | `500 / 434 / 364 ms` | Refresh before cancel attempt |
| `09:24:41.625Z`–`09:24:43.123Z` | 2× `decision_analysis` | `435 / 351 ms` | **Cancel-attempt Recheck (exact 2 calls; completed before click)** |
| `09:24:54.312Z` | `scenario_analysis` | `issueCount: 28` | Synthetic Scenario Lab (forecast) |
| `09:24:57.715Z`–`09:24:57.716Z` | `policy_check` + `scenario_analysis` | `46` plans (`124.21 ms`), 28 issues | Synthetic Scenario Lab (recover) |
| `09:24:59.297Z`–`09:25:00.096Z` | 2× `scenario_analysis` | `issueCount: 28` | Synthetic Scenario Lab (verify + fresh) |

*(Note: `forge logs --since 15m` returned the most recent 20 entries starting at `09:23:01.693Z`, so the initial forecast step of the first refresh at `09:23:00Z` fell just prior to the 20-entry cap; every subsequent refresh shows exact 3 calls and every recheck shows exact 2 calls.)*

## Limitations & Minor Observations

1. **Item 7 (Cancellation):** **PARTIAL** — the 4-issue `TGEXEC` recheck round trip (`435 / 351 ms`) finished before the follow-up click on **Cancel recheck** landed; cancellation and late-reply drop remain covered by local unit/integration tests.
2. **Item 4 (Clock skew tooling):** `chrome_devtools/evaluate_script` timed out waiting for user permission, so browser `new Date().toISOString()` was not queried directly; app-recorded `capturedAt` (`2026-12-20T09:23:00.300Z`) matched the session clock with no false future-timestamp withdrawal.
3. **Browser cache:** The pre-existing Chrome tab held an older cached bundle; a hard reload (`ignoreCache: true`) loaded `4.28.0`.
4. **Test-driver quirk:** Setting `<input type="date">` via `fill` did not fire React's change handler until typed via spinbuttons (`15022027` + Tab).
5. **Synthetic age guard:** Bundled Scenario Lab snapshot (`2026-04-10`) correctly triggered the fail-closed `7032 hours old (limit 24)` withdrawal on Recheck with 0 extra resolver calls.
