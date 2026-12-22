# Final OFF Verification & 27-Project Historical Forecasting Audit — Development `5.18.0` (`Build 30e4133`)

- **Date:** 22 December 2026 (IST) / `2026-12-21T19:26–19:32Z`
- **Baseline commit:** `acdaafc` (`feature/project-superintelligence`)
- **Deployed Development version:** **`5.18.0`** (`Build 30e4133`, `Runs on Atlassian` eligible, **all execution/job/assurance flags OFF**)
- **Mode:** **STRICTLY READ-ONLY** via authenticated `/browser` + Forge CLI. Zero source changes, Jira writes, permission changes, policy creation, execution activation, deployments, or DevTools JS injection.
- **Recordings:** [recording.mp4](file://<local-home>/.gemini/antigravity-cli/brain/3f44bbb1-1ea0-455a-95d6-d84377adb7c9/recording.mp4), [recording_2.mp4](file://<local-home>/.gemini/antigravity-cli/brain/3f44bbb1-1ea0-455a-95d6-d84377adb7c9/recording_2.mp4)

---

## 1. Final Live Read-Only Safety Verification (`Development 5.18.0`, `Build 30e4133`) — **PASS**

### App UI & Governance & Execution (Verbatim)
- **Footer build ID:** `TeamGuard supports decisions. It does not replace review. · Build 30e4133`
- **Top header badge:** `Execution disabled` (no active lease expiry badge present).
- **Status banner:** `Live execution disabled`
- **Status cards:**
  - `Jira write permission`: **`Not authorized`**
  - `Durable storage`: **`Not verified`**
  - `Rollback`: **`Disabled`**
  - `Audit ledger`: `Not verified` on load → **`Verified`** after read-only `Verify audit integrity`
- **Blockers (verbatim):**
  1. **`Fenced Jira dispatch is disabled in this environment (TEAMGUARD_FENCED_DISPATCH is OFF).`** *(PRESENT)*
  2. `A Jira administrator must separately authorize execution after conditional storage validation succeeds.`
  3. `Jira mutations and rollback remain disabled until the administrator authorization gate passes.`
  4. `Only the explicit governance annotation is executable; it is not scope deferral or sprint removal.`
- **Disabled controls:** `Authorize sandbox execution`, `Create annotation proposal`, `Create policy`, `Approve proposal under server policy`, `Execute approved annotation` — **all disabled**.
- **Forge variables (`forge variables list -e development`):** **only** the 3 `TEAMGUARD_GRAPH_PILOT_*` vars (`TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_SCHEDULED_ASSURANCE`, `TEAMGUARD_ANALYSIS_JOBS` all **unset/OFF**).
- **Forge logs (`--since 20m`):** `1 INFO / 0 WARN / 0 ERROR` (`19:08:43.081Z` `scheduled_assurance_tick_skipped` / `SCHEDULED_ASSURANCE_DISABLED`).
- **Browser console:** **`0` TeamGuard JS errors/warnings** (Atlassian host/adblocker/Statsig noise only).

### Audit Integrity & Proposal State
- **Primary audit chain (`Verify audit integrity`):**
  - `Audit chain verified` / `Sequence 21 · bounded tenant ledger verified`
  - `valid: true`, `complete: true`, `issue: null`, `sequence: 21`, `verifiedThrough: 21`, `headHash: b76115d4c6ddf510679aed08b091cff505651e11fcc07ae9aed3fd856b8c9596`
- **Multi-role audit chain (`Verify multi-role audit chain`):** `Multi-role audit: verified` / `The ledger holds no events yet.`
- **Multi-role policy:** `No multi-role policy is configured for this site. The existing approval rules apply unchanged.`
- **Proposal `4921c4b2-8c63-402a-a9e3-2eeadb2931dd` (read-only view):** **`ROLLED_BACK`**, `approvals: 1/1`, `digest: 5ff9be74befcab2abbc0348ce23abaa736748ae5e475b0abf65c89c7442347ce`, `snapshotHash: 60d122054fd51fd1aa4abb886079ebdf00d1d97635d8327922fd9035ff4315e3`.
  - *Honest UI/CLI note:* the UI does not render raw `dispatch-owner` KVS rows or the stored `sandbox.executionAuthorized` boolean; release of `dispatch-owner` for `66409` is proven by atomic invariant (`src/governance/core.ts:432`, `728`) and terminal `ROLLED_BACK` status, and no effective active lease exists (receipt `fc88d51f-…` expired `2026-12-21T18:37:51.231Z`, plus dispatch & acceptance-issue flags are unset in `5.18.0`). Explicit `revokeGovernanceSandboxExecution` remains unexecuted (no UI button; no `SANDBOX_EXECUTION_REVOKED` audit event emitted).

### Live Jira Fixture Integrity Check (`isLast: true`, exact 9 issues)
Queried `GET /rest/api/3/search/jql?jql=project%20in%20(TGEXEC,KTG)&fields=key,labels,updated,project&expand=changelog&maxResults=20`:

| Key | ID | Project | Labels | Updated | `changelog.total` | Result |
|---|---|---|---|---|---|---|
| `TGEXEC-5` | `66409` | `TGEXEC` | `[]` | `2026-12-21T13:30:00.404-0500` | `2` | **RESTORED (`[]`, items `243707` add & `243708` remove)** |
| `TGEXEC-4` | `66407` | `TGEXEC` | `[]` | `2026-12-13T21:22:32.514-0500` | `2` | **EXACT MATCH** |
| `TGEXEC-3` | `66406` | `TGEXEC` | `[]` | `2026-12-13T21:14:34.946-0500` | `3` | **EXACT MATCH** |
| `TGEXEC-2` | `66405` | `TGEXEC` | `[]` | `2026-12-13T21:22:32.451-0500` | `3` | **EXACT MATCH** |
| `TGEXEC-1` | `66404` | `TGEXEC` | `[]` | `2026-12-13T21:20:27.153-0500` | `3` | **EXACT MATCH** |
| `KTG-4` | `66403` | `KTG` | `[]` | `2026-12-06T03:52:59.138-0500` | `1` | **EXACT MATCH** |
| `KTG-3` | `66402` | `KTG` | `[]` | `2026-12-06T03:52:28.997-0500` | `2` | **EXACT MATCH** |
| `KTG-2` | `66401` | `KTG` | `[]` | `2026-12-06T03:51:57.858-0500` | `3` | **EXACT MATCH** |
| `KTG-1` | `66400` | `KTG` | `[]` | `2026-12-06T04:10:12.361-0500` | `7` | **EXACT MATCH** |

---

## 2. Complete 27-Project Historical Forecasting & Calibration Audit (`one-atlas-iytd`)

> [!IMPORTANT]
> **Outcome: 0 of 27 authorized Jira projects qualify for non-abstained live forecasting, backtesting, or calibration.**
> Across the entire authorized site: **0 dated released versions** exist (`0` versions total across the 21 newly scanned projects; `0` released versions in the 6 projects previously run through TeamGuard UI in `5.11.0`), and **0 fresh completed issues** (`resolutiondate >= 2026-06-24`, within 180 days of `2026-12-21`) exist.
> Real Jira **MAE** and **Brier scores** are therefore **honestly withheld (abstained)** — zero data or accuracy claims were fabricated.

### Source Thresholds (`src/quant/`)
- Throughput / Cycle-time / Hybrid forecast (`src/quant/history.ts:27`): `>= 20` completed issues, `>= 5` dates, `>= 6` weeks, `>= 4` active weeks, newest completion `<= 180 d`, complete retrieval.
- Leakage-free backtesting (`src/quant/backtest.ts:24`): `>= 5` released versions with release dates.
- Calibration metrics (`src/quant/calibration.ts:20,121`): `>= 20` scored releases per method (withheld on partial reads or `<20`).

### A. 21 Newly Scanned Authorized Projects (Read-Only REST GETs, `5.18.0`)

| # | Key | Type | Versions (Total / Released w/ Date) | Resolved Returned (`isLast`) | Newest `resolutiondate` | Oldest Returned `resolutiondate` | Fresh (`>= 2026-06-24`) | Qualifies? |
|---:|---|---|---|---|---|---|---|---|
| 1 | `MP` | software | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 2 | `MSD` | software | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 3 | `TD` | software | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 4 | `CLSD` | service_desk | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 5 | `ENGS` | service_desk | `0 / 0` | `25` (`false`) | `2023-06-16T16:22:38.180-0400` (`ENGS-1`) | `2023-03-26T11:32:17.084-0400` (`ENGS-14`) | `0` | No |
| 6 | `HAM` | service_desk | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 7 | `HR` | service_desk | `0 / 0` | `25` (`false`) | `2026-02-20T12:13:43.813-0500` (`HR-88`, **304 d old**) | `2025-05-12T12:56:48.560-0400` (`HR-63`) | `0` | No |
| 8 | `INV` | service_desk | `0 / 0` | `25` (`false`) | `2025-04-21T09:59:55.260-0400` (`INV-290`) | `2024-03-30T06:02:37.441-0400` (`INV-266`) | `0` | No |
| 9 | `ITO` | service_desk | `0 / 0` | `25` (`false`) | `2025-09-18T10:22:54.952-0400` (`ITO-9603`) | `2025-05-10T15:29:46.785-0400` (`ITO-9619`) | `0` | No |
| 10 | `MS` | service_desk | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 11 | `SECOPS` | service_desk | `0 / 0` | `25` (`false`) | `2024-04-26T09:03:41.511-0400` (`SECOPS-149`) | `2024-02-02T13:23:18.916-0500` (`SECOPS-121`) | `0` | No |
| 12 | `TALLY` | customer_service | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 13 | `DESIGN` | business | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 14 | `EO` | business | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 15 | `LEO` | business | `0 / 0` | `1` (`true`) | `2023-03-12T16:29:57.701-0400` (`LEO-16`, `To Do`) | `2023-03-12T16:29:57.701-0400` (`LEO-16`) | `0` | No |
| 16 | `MC` | business | `0 / 0` | `24` (`true`) | `2023-03-12T16:29:57.750-0400` (`MC-12`) | `2023-03-12T16:29:52.613-0400` (`MC-40`) | `0` | No |
| 17 | `PROC` | business | `0 / 0` | `25` (`false`) | `2023-03-26T12:32:20.104-0400` (`PROC-4`) | `2023-03-26T12:32:17.213-0400` (`PROC-79`) | `0` | No |
| 18 | `SALES` | business | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 19 | `CX` | product_discovery | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 20 | `MOB` | product_discovery | `0 / 0` | `0` (`true`) | — | — | `0` | No |
| 21 | `MPLAT` | product_discovery | `0 / 0` | `0` (`true`) | — | — | `0` | No |

### B. 6 Previously Tested Authorized Projects (Live TeamGuard UI, `5.11.0` — see [hosted-acceptance-5.11.0.md](hosted-acceptance-5.11.0.md))
`TGEXEC` (`4` issues, `0` finished, `0/0` releases), `ITS` (`1,000` partial cap, newest `2026-03-11` / `284 d` old, `0/0` releases), `FAC` (`266` complete, `215` finished, newest `2025-08-04` / `503 d` old, `0/0` releases), `PLAT` (`1,000` partial cap, `0` finished, `0/0` releases), `MOBL` (`53` complete, `1` finished + `2` no start, `1,366 d` old, `0/0` releases), `KTG` (`4` issues, `0` finished, `0/0` releases). **All 6 abstained honestly.**

### C. Explicit Separation: Synthetic Validation vs. Live Jira Accuracy
- **Synthetic validation (NOT live Jira accuracy):** [synthetic-calibration-validation-84f0655.md](synthetic-calibration-validation-84f0655.md) verified the runtime engines deterministically on bundled `scenarioHistory` (`24` synthetic releases, `192` historical + `28` current issues = `220`): `hybrid` achieved MAE **`2.327 d`** / mean Brier **`0.0509`**, and `estimate` was naturally flagged `too-narrow` (`P80 p = 6.66e-6`, `P95 p = 2.59e-14`).
- **Live Jira accuracy (UNVERIFIED — data-blocked):** **0/27** authorized projects on `one-atlas-iytd` currently meet the freshness (`<= 180 d`) or dated-release (`>= 5` / `>= 20`) thresholds. Real Jira MAE and Brier scores remain **unverified** until a site/project with genuine recent completed issues and dated released versions is authorized.

## 3. Remaining Blockers (Honest Summary)
1. **Historical forecasting & calibration positive hosted evidence:** blocked by **zero** qualifying projects out of **27/27** on `one-atlas-iytd` (no dated released versions; newest completion `2026-03-11`, `284 d` old).
2. **Explicit lease revocation (`revokeGovernanceSandboxExecution`):** no UI button exists; lease `fc88d51f-…` is expired (`2026-12-21T18:37:51.231Z`) and runtime dispatch is OFF in `5.18.0`.
3. **Unexecuted hosted negative execution tests:** `N1`–`N6`, `E2`/`R2`, `E3`/`R3` remain documented in [live-execution-window1-cleanup.md](../security-verification/live-execution-window1-cleanup.md).
