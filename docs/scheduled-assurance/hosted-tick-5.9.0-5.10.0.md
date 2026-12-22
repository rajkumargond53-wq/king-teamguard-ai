# Hosted Scheduled Assurance Tick Acceptance — Development `5.9.0` → `5.10.0` (`0805a30`)

**Date:** 21 December 2026
**Baseline:** `7e8e9f5` (deployed source `0805a30`, zero non-`docs` diff verified via `git diff --stat 0805a30 -- ':!docs'`)
**Mode:** Approved same-source Development-only ON/OFF window (`5.8.0` OFF → **`5.9.0` ON** → 1 real hourly tick → **`5.10.0` OFF**). Reused persisted opt-in and existing test watches from `5.7.0`. Zero source changes, zero duplicate watches, zero Jira/Confluence/storage writes, zero raw storage mutations, zero new scopes (exact **6** unchanged), zero Staging/Production changes, zero `full-release` reruns.

> [!IMPORTANT]
> **Summary (honest separation):**
> - **Real hourly `scheduledTrigger` execution:** **PASS (HOSTED)** — `2026-12-21T02:53:44.373Z` emitted `scheduled_assurance_tick_completed` with `monitoringMode: "sealed-snapshot-only"`, `liveSourceDriftChecked: false`, `processed: 1`, `withdrawn: 1`, `0 WARN / 0 ERROR`, and **0** unattended Jira/Confluence reads.
> - **Persistent cancellation across tick:** **PASS (HOSTED, LOG)** — Watch B (cancelled at `generation: 2` in `5.7.0`) was skipped (`processed: 1`, not `2`; `droppedStaleGeneration: 0`).
> - **Stale withdrawal (`withdrawn: 1`):** **PASS (HOSTED, LOG)** — Watch A (sealed `01:58:17.452Z`, `maxAgeHours: 0.05` = 3 min, ~55 min old at tick) transitioned to `withdrawn` via the `!baseFresh.fresh` branch (`STALE_BASELINE`). Exact `driftCodes` array is persisted in KVS (not printed in the summary log line).
> - **Development `5.10.0` OFF restored:** **PASS (HOSTED)** — `TEAMGUARD_SCHEDULED_ASSURANCE` unset, `5.10.0` deployed at `03:04:50Z` (`Runs on Atlassian` eligible, `forge lint` clean).
> - **Direct Chrome Forge Bridge inspection (`getScheduledAssuranceStatus`) & `disableScheduledAssurance`:** **PENDING (NOT EXECUTABLE FROM THIS CLI SESSION)** — no Chrome / authenticated `@forge/bridge` tool is available in this CLI environment, and `ScheduledAssuranceStatus.tsx` has zero interactive buttons.

## 1. Timeline (UTC, Single One-Shot Wait — Zero Polling)

| Time (UTC) | Action / Event | Result |
|---|---|---|
| `02:16:00Z` | `forge variables set -e development TEAMGUARD_SCHEDULED_ASSURANCE on` | Set |
| `02:17:48Z` | `forge deploy --non-interactive -e development` | **`5.9.0` ON** (`forge lint` clean, `Runs on Atlassian` eligible) |
| `02:18–02:54Z` | Single one-shot `schedule` timer (`2220 s`) | Zero polling |
| **`02:53:44.373Z`** | **`336665c2-a07d-4ed0-bdee-bae44b40b39f`** | **`scheduled_assurance_tick_completed`** (see §2) |
| `03:03:20Z` | `forge variables unset -e development TEAMGUARD_SCHEDULED_ASSURANCE` | Removed |
| `03:04:56Z` | `forge deploy --non-interactive -e development` | **`5.10.0` OFF** (`forge lint` clean, `Runs on Atlassian` eligible, last deployed `03:04:50.414Z`) |

## 2. Verbatim Hosted Tick Log (`forge logs -e development --since 45m --limit 100`)

```text
INFO    2026-12-21T02:53:44.373Z 336665c2-a07d-4ed0-bdee-bae44b40b39f {"event":"scheduled_assurance_tick_completed","monitoringMode":"sealed-snapshot-only","liveSourceDriftChecked":false,"processed":1,"droppedStaleGeneration":0,"current":0,"drifted":0,"withdrawn":1,"backoff":0,"exhausted":0,"at":"2026-12-21T02:53:44.373Z"}
```

- **Log count in 45 min window:** `1 INFO / 0 WARN / 0 ERROR` (zero unattended `asUser()`/`asApp()` Jira or Confluence reads).

## 3. Verified Post-Window State (Read-Only Forge CLI)

| Check | Result |
|---|---|
| `forge variables list -e development` | Only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, `TEAMGUARD_GRAPH_PILOT_QUERY_KEY`. Both `TEAMGUARD_SCHEDULED_ASSURANCE` and `TEAMGUARD_ANALYSIS_JOBS` are **absent**. |
| `forge environments list` | Development `2026-12-21T03:04:50.414Z` (`5.10.0` OFF); Staging `2026-12-20T01:29:26.596Z` (unchanged); Production `2026-12-20T01:56:26.864Z` (unchanged). |
| `forge install list` | All 4 installations unchanged & `Up-to-date`: Dev Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` (v5), Dev Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` (v5), Staging Jira `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (v2), Production Jira `028a0eac-8fdb-4109-af55-cebdc5a14d19` (v2). |
| Source integrity | `git diff --stat 0805a30 -- ':!docs'` empty. |

## 4. Combined Acceptance Matrix (Reusing `5.7.0` + `5.8.0` + `5.9.0` + `5.10.0`)

| Check | Status | Evidence |
|---|---|---|
| Opt-in persisted (`revision: 1`, `maxAgeHours: 0.05`) | **PASS (HOSTED, LOG)** | `01:58:13.066Z` (`5.7.0`, reused) |
| Client snapshot refused (`CLIENT_SNAPSHOT_NOT_ACCEPTED`) | **PASS (HOSTED, LOG)** | `01:58:13.696Z` (`5.7.0`, reused) |
| Two server-sealed `TGEXEC` receipt watches | **PASS (HOSTED, LOG)** | `01:58:17.452Z`, `01:58:20.591Z` (`5.7.0`, reused) |
| Cancellation (`generation: 2`) | **PASS (HOSTED, LOG)** | `01:58:21.752Z` (`5.7.0`, reused) |
| Fail-closed OFF hourly trigger | **PASS (HOSTED, LOG)** | `02:08:44.180Z` (`5.8.0`, reused) |
| **Real hourly ON trigger (`scheduled_assurance_tick_completed`)** | **PASS (HOSTED, LOG)** | **`02:53:44.373Z` (`5.9.0`)** |
| **Zero unattended Jira/Confluence reads (`sealed-snapshot-only`, `liveSourceDriftChecked: false`)** | **PASS (HOSTED, LOG)** | **`02:53:44.373Z` (`5.9.0`, `1 INFO / 0 WARN / 0 ERROR`)** |
| **Persistent cancellation (Watch B skipped)** | **PASS (HOSTED, LOG)** | **`processed: 1` (`5.9.0`)** |
| **Stale withdrawal (`withdrawn: 1`, `!baseFresh.fresh` → `STALE_BASELINE`)** | **PASS (HOSTED, LOG)** | **`withdrawn: 1` (`5.9.0`); exact `driftCodes` array pending KVS readback** |
| **Development OFF restored (`5.10.0`)** | **PASS (HOSTED)** | **`unset` + `5.10.0` deployed `03:04:50Z`** |
| Direct `getScheduledAssuranceStatus` watch readback | **PENDING** | Requires authenticated Jira browser (`@forge/bridge`) |
| Disable persisted test opt-in (`disableScheduledAssurance`) | **PENDING** | Requires authenticated global-admin Jira browser (`@forge/bridge`); runtime ticks remain fail-closed OFF |
| Multi-user / non-admin refusal, backoff exhaustion, persistent identical-digest dedupe | **LOCAL ONLY** | Covered by `scheduled-assurance.test.ts`; unexercised on single-account host |

## 5. Remaining User Action (No Redeploy, No New Watches)

From an authenticated Development Jira tab (`one-atlas-iytd.atlassian.net`, global admin account):
1. Call `getScheduledAssuranceStatus({})` to read back exact watch records (`Watch A`: `state: "withdrawn"`, `driftCodes: ["STALE_BASELINE"]`; `Watch B`: `state: "cancelled"`, `generation: 2`; `leaseActive: false`).
2. Call `disableScheduledAssurance({})` to set `tenantOptInEnabled: false` (`optInRevision: 2`).
3. Call `getScheduledAssuranceStatus({})` once more to confirm `platformEnabled: false`, `tenantOptInEnabled: false`.
4. Retained watches and the `assurance-cancel:` marker auto-expire via **192 h (8-day) TTL**. Locked `governance` and `job:`/`jobs-active:`/`jobs-site:` keys were never touched.
