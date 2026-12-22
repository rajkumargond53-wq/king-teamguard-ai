# Hosted Read-Only Acceptance — Development `5.0.0` (`9777346`)

**Date:** 20 December 2026  
**Baseline commit:** `65ea9a0` (tested source `9777346`, deployed Development **`5.0.0`**)  
**Site:** `one-atlas-iytd.atlassian.net` (Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` v5 Up-to-date; Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` v5 Up-to-date; background jobs **OFF**)  
**Mode:** Strictly **READ-ONLY** — zero source changes, zero redeployment, zero reinstall, zero full regression, zero GitHub egress, zero Jira/Confluence/governance-storage writes, and zero background job activations.  
**Browser window:** `2026-12-20T13:03:18Z` – `2026-12-20T13:09Z`  
**Overall status:** **PASS WITH RECORDED UI/SCOPE GAPS** (Jira, Decision Immune, Continuous Assurance, Decision Passport, Judge Experience, multi-role audit-chain verification, themes, mobile layout, popup animations, console, and Jira integrity **PASS**; live Confluence fetch **BLOCKED / UI-not-exposed**; multi-role policy/role write flows **UNEXERCISED** pending separate approval & UI exposure).

## Checklist Results

| # | Check | Status | Key Hosted Evidence |
|---|---|---|---|
| 1 | App open (hard reload) | **PASS** | `ignoreCache: true` loaded cleanly (`1440×900`, `TGEXEC`, `Execution disabled`, `Judge mode`, `LIVE JIRA DATA`). Zero unexpected error banners. |
| 2 | Real Jira evidence retrieval (`TGEXEC`) | **PASS** | Seed `314159`, deadline `2027-02-15`, `capturedAt: 2026-12-20T13:04:02.595Z`. Verdict `healthy` (`GO`), `complete`, `4` issues, `2` blocking edges (`TGEXEC-1 → TGEXEC-2 → TGEXEC-4`), engine `king-quant-3b.1.0.1` (`59.94 ms`, `1000` runs), **P50/P80/P95 `6.00 / 6.00 / 6.00` d**, deadline prob **`100.0%`**. Receipt SHA-256 `3737134051527271…` (`Receipt check: verified`). Labeled **`LIVE JIRA DATA`**. |
| 3 | Confluence read-only evidence retrieval | **BLOCKED / PARTIAL** | Honesty matrix **PASS** (Jira & Teamwork Graph eligible/active; GitHub `Not eligible (external egress) · disabled`). However, deployed `EnterpriseIntegrationStatus` still displays *"Atlassian Confluence REST ... scope not yet granted · disabled"* and renders **no interactive `readConfluenceReleaseEvidence` input/fetch control**, so live Confluence retrieval could not be exercised from the UI despite `read:page:confluence` being installed on v5. |
| 4 | Server-side multi-role governance UI, identity & audit chain | **PARTIAL** | `Live execution disabled`, `Jira write permission: Not authorized`, `Rollback: Disabled`, background jobs OFF. **`Verify audit integrity`:** `Audit chain verified · Sequence 14 · bounded tenant ledger verified`. **`Verify multi-role audit chain`:** **`Multi-role audit: verified — The ledger holds no events yet.`** Gap: no standalone `getMultiRolePolicy` / Save Policy / Assign Role management panel is exposed without an open proposal, and advisory text still says *"not deployed or hosted-accepted"*. Zero writes attempted. |
| 5 | One-click Judge Experience & decision forensics | **PASS** | Capability ledger honest (`Confluence & multi-role` = `Experimental`, `Judge` & `Adaptive` = `Experimental`, `GitHub` / `Jobs` / `Scheduled monitoring` / `ZKP` = `Unavailable`, `Crisis Lab` / `Tamper Lab` = `Simulated`). One-click Synthetic sandbox switched to **`SYNTHETIC SCENARIO OPEN`**, reached **`3 / 7` steps** (`AT RISK`, `40.1%`, P80 `32.7 d`, `28 issues · 36 blocking links`, recovery `77.1%`, `4.8 s`). Opened **Evidence Inspector**. Closed with `Escape` → floating dock (`3 of 7 steps, 0:57 elapsed`) → reopened smoothly. Switching back to **`Live Jira`** cleared synthetic outcomes (did **not** credit live mode). |
| 6 | Decision Immune, Continuous Assurance & Decision Passport | **PASS** | Decision Immune `healthy`; Continuous Assurance `scheduled monitoring disabled` + **Recheck receipt now** → **`still current`** (exact **2** calls); Adaptive lens `Rule-based · not AI` (`Executive` → `Auditor`). Decision Passport generated in memory (`a26502f8d3808c0c…`, `103 KB`), verified honest `Incomplete` (missing policy/recovery evidence). Receipt Tamper Lab (`P80: 6 → 5 d`) **`Rejected`**; re-sealed Passport copy (`TGEXEC-1` pessimistic `+1 d`) **`Rejected`** by `Mathematical receipt`. |
| 7 | Mobile layout (`390×844`), themes & popup animations | **PASS** *(minor cosmetic)* | `390×844` mobile emulation in **Professional Light** and **Obsidian Dark**: zero horizontal overflow, clean wrapping, crisp contrast on Command Center and Judge drawer. Minor cosmetic note: header key badge truncates tightly (`TGE...`) next to `1 project selected`. Restored Light theme & `1440×900`. |
| 8 | Browser console & Jira integrity | **PASS** | **0 app-origin errors/warnings** (80 host/extension/policy entries: `59`× `ERR_BLOCKED_BY_CLIENT`, `11`× Statsig `xp.atlassian.com` fetch errors + `11`× warnings, `7`× permissions policy, `7`× host `404`, `14`× host deprecations/IndexedDB/`FeatureGateClients`, `3`× `IFRAME-RESIZER`, `3`× DevTools form-field notices). Jira search `project = TGEXEC ORDER BY key ASC`: all 4 issues unchanged (**Dec 13, 2026**). |

## Hosted Function Telemetry (`forge logs -e development --since 15m`)

**16 `INFO` entries, 0 `WARN`, 0 `ERROR`, 0 write events, 0 `analysis_job` events:**

| UTC Timestamp | Event | Detail | Sequence |
|---|---|---|---|
| `13:03:34.226Z`–`13:03:36.063Z` | `project_discovery` + `issue_page_read` | 27 projects, `TGEXEC` 4 issues, `duplicatesDropped: 0` | App open |
| `13:04:03.070Z`–`13:04:06.283Z` | 3× `decision_analysis` | `725 / 462 / 525 ms` (`phase3b: 0.73 / 24.24 / 0.33 ms`) | Normal Refresh (exact 3 calls) |
| `13:04:38.360Z`–`13:04:39.684Z` | 2× `decision_analysis` | `859 / 403 ms` (`phase3b: 20.16 / 0.34 ms`) | **Continuous Assurance Recheck (exact 2 calls)** |
| `13:05:06.741Z`–`13:05:09.325Z` | 3× `decision_analysis` | `419 ms` (`complete`) / `391 ms` (**`tampered`**) / `377 ms` (`complete`) | Tamper Lab |
| `13:06:41.390Z`–`13:06:41.391Z` | `policy_check` + `scenario_analysis` | `46` plans (`573.60 ms`), `28` issues | Judge One-Click Synthetic Lab |
| `13:07:58.490Z`–`13:08:56.047Z` | 2× (`project_discovery` + `issue_page_read`) | 27 projects, 4 issues | Mobile viewport / reload |

## Latency, Zero-Copy & Memory Measurements (Live vs. Prior Reused)

- **Live `5.0.0` (`TGEXEC`, 4 issues, resolver logs):** `decision_analysis` `377–859 ms` (median **`462 ms`**); `phase3b` verification `0.33–24.24 ms`; synthetic `28`-issue `policy_check` (`46` plans) **`573.60 ms`**. Standard `decision_analysis` logs do not emit RSS/heap bytes.
- **Reused prior hosted scale/Zero-Copy benchmark (`bdb4358`, `4.26.0`, jobs ON — NOT re-run on `5.0.0`):** 999 real issues worker step `5,588 → 1,278 ms` (`4.4×`), 1,000 real issues complete, worker RSS `116–121 MB` (resolver max `138 MB`, heap `22–27 MB`), `217 INFO / 0 WARN / 0 ERROR` ([hosted-precision-bdb4358](../../enterprise-scale/hosted-precision-bdb4358/README.md)). Scale jobs were **not** activated on `5.0.0`.

## Limitations & Follow-Up (Approval Required)

1. **Confluence UI panel missing + stale pre-scope text:** `EnterpriseIntegrationStatus.tsx` still displays *"no scope in manifest.yml"* and exposes no UI to invoke the live `readConfluenceReleaseEvidence` resolver. Needs a small approved UI change to expose the read-only fetch control & update the status text.
2. **Multi-role policy/role admin UI:** read-only multi-role audit-chain verification works live (`The ledger holds no events yet.`), and sign-off controls live on proposals, but there is no standalone policy/role management panel without an open proposal, and the advisory disclosure text still reads *"not deployed or hosted-accepted"*.
3. **Unexercised write/multi-user flows:** policy writes, role assignment/revocation, sandbox authorization, proposals, approvals, executions, and rollbacks require separate explicit approval (and a second account for dual-approval checks).
4. **Mobile `390px` header micro-polish:** `TGE...` truncates next to `1 project selected` (no overflow).

## Screenshot References (Browser Subagent Session Artifacts)

Directory: `<local-home>/.gemini/antigravity-cli/brain/8cefc8d2-04e0-473e-b505-4400fcb3c247/`
- Initial load (`1440×900`, Light): `.system_generated/steps/19/media_0.png`
- Decision Immune `healthy` + Continuous Assurance `still current` + Adaptive `Auditor`: `.system_generated/steps/72/media_0.png`
- Governance & Execution (`Multi-role audit: verified`): `.system_generated/steps/129/media_0.png`
- Judge Experience drawer: `.system_generated/steps/148/media_0.png`
- Judge Experience `SYNTHETIC SCENARIO OPEN` (`2 / 7`): `.system_generated/steps/158/media_0.png`
- Evidence Inspector drawer: `.system_generated/steps/167/media_0.png`
- Command Center Synthetic mode + floating dock: `.system_generated/steps/176/media_0.png`
- Mobile `390×844` Light (`TGEXEC` loaded): `.system_generated/steps/210/media_0.png`
- Mobile `390×844` Dark theme: `.system_generated/steps/218/media_0.png`
- Mobile `390×844` Judge drawer (Dark): `.system_generated/steps/226/media_0.png`
- Session recordings: `recording.mp4`, `recording_2.mp4`, `recording_3.mp4`
