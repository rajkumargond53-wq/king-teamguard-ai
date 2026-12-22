# Interrupted Hosted Scheduled Assurance Acceptance — Development `5.7.0` → `5.8.0` (`0805a30`)

**Date:** 21 December 2026
**Baseline:** `66254bd` (deployed source `0805a30`, zero non-`docs` diff verified via `git diff --stat 0805a30 -- ':!docs'`)
**Mode:** Evidence recovery and live OFF verification only. Zero source changes, zero deployments, zero duplicate watches, zero Jira/Confluence/storage writes, zero new scopes (exact **6** unchanged), zero Staging/Production changes.

> [!IMPORTANT]
> **Status summary:**
> - **Development `5.8.0` OFF status:** **VERIFIED LIVE** (env var absent, `5.8.0` active, hourly trigger emits `SCHEDULED_ASSURANCE_DISABLED`).
> - **Interactive resolver checks from prior `5.7.0` ON window:** **RECOVERED FROM FORGE LOGS** (opt-in persisted, client snapshot refused, 2 server-sealed receipt watches created, 1 cancelled at `generation: 2`).
> - **Direct watch inspection (`getScheduledAssuranceStatus`) & opt-in disable (`disableScheduledAssurance`):** **PENDING — NOT EXECUTABLE FROM THIS CLI SESSION** (no authenticated Jira browser / `@forge/bridge` tool available; `ScheduledAssuranceStatus.tsx` has zero interactive buttons).
> - **Hourly ON tick execution & stale withdrawal (`STALE_BASELINE`):** **UNVERIFIED** (no `scheduled_assurance_tick_completed` event occurred during the brief `5.7.0` ON window).

## 1. Deployment & Environment State (Verified Read-Only via Forge CLI)

| Check | Result |
|---|---|
| `forge variables list -e development` | Only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, `TEAMGUARD_GRAPH_PILOT_QUERY_KEY`. Both `TEAMGUARD_SCHEDULED_ASSURANCE` and `TEAMGUARD_ANALYSIS_JOBS` are **absent**. |
| `forge deploy list -e development` | `2026-12-21T01:55:53.275Z` Major 5 Success (**`5.7.0` ON**); `2026-12-21T02:04:04.785Z` Major 5 Success **Active** (**`5.8.0` OFF**, expires `2027-03-21`). |
| `forge environments list` | Development last deployed `2026-12-21T02:04:41.094Z`; Staging `2026-12-20T01:29:26.596Z` (unchanged); Production `2026-12-20T01:56:26.864Z` (unchanged). |
| `forge install list` | All 4 installations unchanged & `Up-to-date`: Dev Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` (v5), Dev Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` (v5), Staging Jira `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (v2), Production Jira `028a0eac-8fdb-4109-af55-cebdc5a14d19` (v2). |
| Live hourly trigger on `5.8.0` | `2026-12-21T02:08:44.180Z` (`88433e2d-e1be-4cca-ac9b-6cba3eacb4b6`): `scheduled_assurance_tick_skipped`, `code: "SCHEDULED_ASSURANCE_DISABLED"`, `environmentType: "DEVELOPMENT"`. |
| Log health (12 h window, 200 lines) | **`200 INFO / 0 WARN / 0 ERROR`**. |

## 2. Recovered Forge Log Evidence (`2026-12-21T01:53:43Z` – `02:08:44Z`)

| Timestamp (UTC) | Invocation ID (prefix) | Event | Details | Evidence Meaning |
|---|---|---|---|---|
| `01:53:43.279Z` | `1879ad88` | `scheduled_assurance_tick_skipped` | `code: "SCHEDULED_ASSURANCE_DISABLED"`, `DEVELOPMENT` | Baseline `5.6.0` OFF confirmed. |
| `01:57:06.191Z` | `3910f7cf` | `project_discovery` | `returned: 27`, `hasMore: false` | Interactive Jira page load on `5.7.0`. |
| `01:57:07.794Z` | `a8e3b769` | `issue_page_read` | `returned: 4`, `isLast: true` | `TGEXEC` read (4 issues). |
| `01:58:13.066Z` | `179a5c42` | `scheduled_assurance_opt_in_persisted` | `enabled: true`, `revision: 1`, `projectCount: 1`, `intervalMinutes: 60`, `maxAgeHours: 0.05` | **PASS:** Global-admin opt-in persisted (3-min freshness window). |
| `01:58:13.696Z` | `f8bfb242` | `scheduled_assurance_seal_refused` | `code: "CLIENT_SNAPSHOT_NOT_ACCEPTED"` | **PASS:** Client-supplied snapshot refused before sealing. |
| `01:58:15.331Z` | `65d3e3e1` | `decision_analysis` | `state: "insufficient-evidence"`, `issueCount: 1`, `phase3bMode: "receipt"`, `phase3bState: "unavailable"`, `381 ms` | Single-issue unestimatable project (consistent with `TD`); no `scheduled_assurance_watch_sealed` emitted. |
| `01:58:17.090Z` | `07c0ef67` | `decision_analysis` | `state: "complete"`, `issueCount: 4`, `edgeCount: 2`, `runCount: 1000`, `phase3bState: "complete"`, `541 ms` | Server-side `TGEXEC` receipt analysis (Watch A). |
| `01:58:17.452Z` | `07c0ef67` | `scheduled_assurance_watch_sealed` | `kind: "receipt"`, `deduplicated: false` | **PASS:** Server-sealed Watch A registered. |
| `01:58:20.371Z` | `755be08a` | `decision_analysis` | `state: "complete"`, `issueCount: 4`, `edgeCount: 2`, `runCount: 1000`, `phase3bState: "complete"`, `362 ms` | Server-side `TGEXEC` receipt analysis (Watch B). |
| `01:58:20.591Z` | `755be08a` | `scheduled_assurance_watch_sealed` | `kind: "receipt"`, `deduplicated: false` | **PASS:** Server-sealed Watch B registered. |
| `01:58:21.752Z` | `1839b195` | `scheduled_assurance_watch_cancelled` | `kind: "receipt"`, `generation: 2` | **PASS:** Watch B cancelled with `generation: 2` (marker written before watch update). |
| `02:08:44.180Z` | `88433e2d` | `scheduled_assurance_tick_skipped` | `code: "SCHEDULED_ASSURANCE_DISABLED"`, `DEVELOPMENT` | **PASS:** `5.8.0` OFF live trigger fails closed after manual unset & redeploy. |

### Interruption Cause

The prior session hit quota after Step 2 (opt-in, client-snapshot refusal, two `TGEXEC` receipt watches, one cancellation) and **before** an hourly `scheduledTrigger` tick fired and before Step 4 (`disableScheduledAssurance`). The user manually unset `TEAMGUARD_SCHEDULED_ASSURANCE` and deployed Development **`5.8.0` OFF** at `02:04:04Z` (`02:04:41Z` finish).

## 3. Verification Status Matrix (Honest Separation)

| Check | Status | Notes |
|---|---|---|
| Live OFF status (`TEAMGUARD_SCHEDULED_ASSURANCE` unset, `5.8.0` active) | **PASS (HOSTED)** | Confirmed via `forge variables list`, `forge deploy list`, `forge environments list`, and `02:08:44Z` `SCHEDULED_ASSURANCE_DISABLED` log. |
| Opt-in persisted (`revision: 1`, `maxAgeHours: 0.05`) | **PASS (HOSTED, LOG)** | `01:58:13.066Z` `scheduled_assurance_opt_in_persisted`. |
| Client snapshot refused (`CLIENT_SNAPSHOT_NOT_ACCEPTED`) | **PASS (HOSTED, LOG)** | `01:58:13.696Z` `scheduled_assurance_seal_refused`. |
| Two server-sealed `TGEXEC` receipt watches | **PASS (HOSTED, LOG)** | `01:58:17.452Z` and `01:58:20.591Z` (`deduplicated: false`). |
| Cancellation (`generation: 2`) | **PASS (HOSTED, LOG)** | `01:58:21.752Z` `scheduled_assurance_watch_cancelled`. |
| Inspect retained watches (`getScheduledAssuranceStatus`) | **PENDING (UNVERIFIED)** | Requires authenticated Jira session (`@forge/bridge`); not executable from this CLI session. |
| Disable persisted test opt-in (`disableScheduledAssurance`) | **PENDING (UNVERIFIED)** | Requires authenticated global-admin Jira session; runtime remains fail-closed OFF because env var is unset. |
| Hourly ON trigger execution (`scheduled_assurance_tick_completed`) | **UNVERIFIED** | No ON tick occurred during `01:55:53Z–02:04:04Z`. |
| Stale withdrawal (`STALE_BASELINE`) | **UNVERIFIED** | Dependent on hourly ON tick. |
| Multi-user / non-admin refusal (`GLOBAL_ADMIN_REQUIRED`) | **UNEXERCISED** | Single-account host; covered by local unit/integration tests. |
| Live source-drift detection | **DESIGN N/A** | `sealed-snapshot-only` (`liveSourceDriftChecked: false` by design). |

## 4. Exact Follow-Up to Inspect Watches & Disable Persisted Opt-In (No Redeploy, No New Watches)

From an **authenticated Development Jira tab** (`one-atlas-iytd.atlassian.net`) opened on the KING TeamGuard AI page (with a global Jira admin account), invoke the two existing authorized resolvers via `@forge/bridge` `invoke(...)`:

1. **Inspect retained watches & current opt-in state (read-only):**
   - `getScheduledAssuranceStatus({})`
   - Expected: `platformEnabled: false`, `tenantOptInEnabled: true`, `optInRevision: 1`, `watchCount: 2` (1 `pending`, 1 `cancelled` at `generation: 2`), `leaseActive: false`, `monitoringMode: "sealed-snapshot-only"`, `liveSourceDriftChecked: false`, `executionAuthorized: false`.
2. **Safely disable persisted test opt-in (authorized global-admin control, works in every environment):**
   - `disableScheduledAssurance({})`
   - Expected: `ok: true`, `tenantOptInEnabled: false` (revision increments `1` → `2`).
3. **Verify final state (read-only):**
   - `getScheduledAssuranceStatus({})` → `platformEnabled: false`, `tenantOptInEnabled: false`, `optInRevision: 2`.
4. **Cleanup note:** No `deleteWatch` resolver exists; retained watches and the `assurance-cancel:` marker expire automatically via their hardcoded **192 h (8-day) TTL** (`src/scheduled-assurance.js`). Locked `governance` custom entity and `job:`/`jobs-active:`/`jobs-site:` keys are untouched.
