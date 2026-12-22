# Hosted Scheduled Assurance UI Acceptance & Cleanup — Development `5.11.0` (`87b2251`)

**Date:** 21 December 2026
**Baseline:** `87b2251` (UI-only addition over `0805a30`; zero backend, manifest, scope, dependency, or locked-engine changes)
**Mode:** Approved Development-only deploy (**`5.11.0` OFF**; both `TEAMGUARD_SCHEDULED_ASSURANCE` and `TEAMGUARD_ANALYSIS_JOBS` remained **OFF**) + authenticated Chrome UI acceptance (**no `evaluate_script`**). Zero new watches, zero activations, zero Jira/Confluence/raw-storage writes, zero Staging/Production changes, zero `full-release` reruns.

> [!IMPORTANT]
> **Outcome: PASS — Phase D Hosted Scheduled Assurance Acceptance & Cleanup COMPLETE.**
> Both **Platform gate: OFF** and **Tenant opt-in: OFF (`revision 2`)** are verified live in Chrome and in Forge logs (`scheduled_assurance_opt_in_disabled`, `revision: 2`). Exact retained watch records confirm **`STALE_BASELINE` withdrawal** on Watch `8a96d6df4e2d2995d3a152fa` (`gen 1`) and **persistent cancellation** on Watch `1f32d71370690acb1e5ef2d4` (`gen 2`).

## 1. Deployment & Environment State (Verified via Forge CLI)

| Check | Result |
|---|---|
| `forge deploy --non-interactive -e development` | **`5.11.0` OFF** deployed `2026-12-21T03:22:35.103Z` (`forge lint`: `No issues found.`, `Runs on Atlassian` eligible). |
| `forge variables list -e development` | Only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, `TEAMGUARD_GRAPH_PILOT_QUERY_KEY`. Both `TEAMGUARD_SCHEDULED_ASSURANCE` and `TEAMGUARD_ANALYSIS_JOBS` are **absent**. |
| `forge environments list` | Development `2026-12-21T03:22:35.103Z` (`5.11.0` OFF); Staging `2026-12-20T01:29:26.596Z` (unchanged); Production `2026-12-20T01:56:26.864Z` (unchanged). |
| `forge install list` | All 4 installations unchanged & `Up-to-date`: Dev Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` (v5), Dev Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` (v5), Staging Jira `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (v2), Production Jira `028a0eac-8fdb-4109-af55-cebdc5a14d19` (v2). |
| Source integrity | `git diff --stat 0805a30 -- src/ manifest.yml package.json package-lock.json formal-assurance/ pqc/ z3/ verifier/` is **empty**. |

## 2. Live Chrome Acceptance (Authenticated Development Jira, Zero `evaluate_script`)

URL: `https://one-atlas-iytd.atlassian.net/jira/apps/a8565ed0-6897-4be6-8e19-860b24c956a7/176974b9-2f5e-405f-beab-f6e44a36e3b6`

### A. Initial `Check status` (Verbatim)
- `Platform gate: OFF · Tenant opt-in: ON (revision 1) · Lease active: No · Execution authorized: No`
- `Projects: TGEXEC · Mode: sealed-snapshot-only · Live drift checked: No · Watches: 2`
- **Watch 1 (persistent cancellation verified):**
  - `TGEXEC · receipt · cancelled · gen 2`
  - `Watch 1f32d71370690acb1e5ef2d4 · Freshness: unchecked · Sealed drift: not-evaluated`
  - `Digest: da4cd8c1263e…`
  - `Cancelled by tenant user; concurrent tick updates with older generation are dropped.`
- **Watch 2 (`STALE_BASELINE` withdrawal verified):**
  - `TGEXEC · receipt · withdrawn · gen 1`
  - `Watch 8a96d6df4e2d2995d3a152fa · Freshness: stale · Sealed drift: not-evaluated · Codes: STALE_BASELINE`
  - `Digest: 0b0ddc11b262… · Checked: 2026-12-21T02:53:43.613Z`
  - `Snapshot is 0 h old (limit 0.05 h). (sealed-snapshot-only; live Jira/Confluence not queried)`

### B. Authorized `Disable monitoring` Confirmation Flow
- Clicking **Disable monitoring** displayed the inline confirmation (`Disable scheduled assurance opt-in for this tenant? The server verifies global Jira administrator permission. Existing watches stay readable until TTL expiry and are not deleted.`) with **Confirm disable** and **Cancel**.
- Clicking **Cancel** closed confirmation, kept `Tenant opt-in: ON (revision 1)`, and left the **Disable monitoring** button visible.
- Clicking **Disable monitoring** → **Confirm disable** succeeded:
  - Notice: **`Scheduled assurance opt-in disabled (revision 2).`**
  - Refreshed status: **`Platform gate: OFF · Tenant opt-in: OFF (revision 2) · Lease active: No · Execution authorized: No`**
  - **Disable monitoring** button no longer rendered (only **Check status** remains).

### C. Responsive Layout & Console
- **`390×844` mobile viewport:** section wrapped cleanly with no horizontal overflow or clipping (including `TEAMGUARD_SCHEDULED_ASSURANCE=on`). Restored to `1280×800`.
- **Console:** **0** TeamGuard application errors (22 host/browser noise entries only: `ERR_BLOCKED_BY_CLIENT`, Statsig, permissions policy, host 404s).

## 3. Verbatim Forge Logs (`forge logs -e development --since 15m --limit 50`)

```text
INFO    2026-12-21T03:23:05.629Z 7a07bc3d-9bac-4349-a0c4-3f326f8c057d {"event":"project_discovery","returned":27,"duplicatesDropped":0,"startAt":0,"hasMore":false,"pageLimitReached":false,"at":"2026-12-21T03:23:05.628Z"}
INFO    2026-12-21T03:23:07.701Z d44e5d42-90f2-4c1f-af61-4b17f840bb89 {"event":"issue_page_read","projectCount":1,"pageIndex":0,"returned":4,"duplicatesDropped":0,"isLast":true,"hasMore":false,"paginationWarning":null,"at":"2026-12-21T03:23:07.701Z"}
INFO    2026-12-21T03:24:13.235Z 7ebafd48-fcb7-4f3c-a184-4ecb92c67b41 {"event":"scheduled_assurance_opt_in_disabled","revision":2,"at":"2026-12-21T03:24:13.235Z"}
```

- **`3 INFO / 0 WARN / 0 ERROR`**.

## 4. Honest Notes & Limitations Recorded for Final Release Testing

- **`lean` `PATH` limitation:** `formal-assurance/check.mjs` failed with `ENOENT` in this CLI shell because `lean` is not on the default `PATH`. Ensure `~/.elan/bin` is on `PATH` before running final `full-release` verification.
- **Minor cosmetic wording:** Watch 2's reason text says `Snapshot is 0 h old (limit 0.05 h)` because integer rounding truncates ~`0.92 h` to `0 h` (freshness evaluation and `STALE_BASELINE` withdrawal worked accurately). Not changed in this run (no source changes authorized).
- **Non-admin refusal (`GLOBAL_ADMIN_REQUIRED`):** Unexercised live on the single-account host; verified in local unit/integration tests (`ScheduledAssuranceStatus.test.tsx`, `scheduled-assurance-security.test.ts`).
- **TTL cleanup:** Retained watches (`1f32d71370690acb1e5ef2d4`, `8a96d6df4e2d2995d3a152fa`) and the `assurance-cancel:` marker auto-expire via **192 h (8-day) TTL**. Locked `governance` and `job:`/`jobs-active:`/`jobs-site:` keys were never touched.
