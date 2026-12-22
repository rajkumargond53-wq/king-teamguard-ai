# Read-Only Historical Forecasting & Calibration Acceptance — Development `5.11.0` (`87b2251`)

**Date:** 21 December 2026
**Baseline:** `5a843d3` (deployed Development **`5.11.0` OFF**, source `87b2251` over `0805a30`)
**Mode:** **READ-ONLY** live Jira acceptance via authenticated Chrome UI (zero `evaluate_script`, zero source changes, zero hosted writes, zero deployments, zero activations, zero fabricated history, zero `full-release` reruns).

> [!IMPORTANT]
> **Outcome: ABSTENTION & FAIL-CLOSED GATES PASS (HOSTED); POSITIVE FORECASTING / BACKTESTING / CALIBRATION REMAIN UNVERIFIED ON LIVE JIRA DATA.**
> Across **6** representative live Jira projects tested (out of **27** available), **every** fail-closed abstention gate fired honestly (`partial` 1,000-issue cap on `ITS`/`PLAT`, `>180 d` staleness on `FAC`, external blocker on `MOBL`, `<20` finished issues on `TGEXEC`/`KTG`, and **`0` released versions with a release date** across all 6 tested projects). Positive (non-withheld) throughput/cycle-time forecasts, leakage-free backtesting (`>= 5` releases), and calibration metrics (`>= 20` releases) were **not** exercised on live Jira data because no tested project met the real-data thresholds.

## 1. Thresholds Verified from Source (`src/quant/`)

| Capability | Rule / Threshold | Source |
|---|---|---|
| Throughput / Cycle-time / Hybrid forecast | `minimumCompleted: 20`, `minimumDates: 5`, `minimumWeeks: 6`, `minimumActiveWeeks: 4`, newest completion `<= 180 d`, complete retrieval | `src/quant/history.ts:27` |
| Leakage-free backtesting | `minimumReleases: 5` released versions with release dates | `src/quant/backtest.ts:24` |
| Calibration metrics | `calibrationReleases: 20` scored releases per method (withheld on partial reads or `<20` releases) | `src/quant/calibration.ts:20,121` |
| Monte Carlo iterations | **1,000 iterations** preserved | `src/quant/engine.ts` |

## 2. Live Jira Projects Tested (6 of 27 Discovered on `one-atlas-iytd`)

All 27 projects were listed in the app selector (`CLSD`, `CX`, `DESIGN`, `EO`, `ENGS`, `FAC`, `HAM`, `HR`, `INV`, `ITO`, `ITS`, `KTG`, `TGEXEC`, `LEO`, `MC`, `MS`, `MSD`, `MOB`, `MOBL`, `MPLAT`, `MP`, `PLAT`, `PROC`, `SALES`, `SECOPS`, `TALLY`, `TD`). The 21 projects not opened individually were not assumed to have usable history.

| Project | Issues / Retrieval | Finished / Dates | Scope Change (26 wk) | Forecast & Hybrid Result | Releases / Calibration | Server Latency |
|---|---|---|---|---|---|---|
| **`TGEXEC`** *(software)* | `4` (`complete`) | `0` finished (no dates) | Growing: `4` created, `0` finished (`Δ +0` version) | Withheld: `< 20` finished | `0 of 0` / **`withheld`** | **`797 ms`** |
| **`ITS`** *(service_desk)* | **`1,000` (`partial` cap)** | `787` finished (`2021-07-26`–`2026-03-11`, newest **`284 d`** old; `13` reopened; `210` no start) | `0` created, `0` version `Δ` | Withheld: **partial retrieval** (open scope unknown) | `0 of 0` / **`withheld`** | **`8,535 ms`** |
| **`FAC`** *(service_desk — best complete)* | **`266` (`complete`)** | **`215` finished** (`2021-07-26`–`2025-08-04`, newest **`503 d`** old; `3` reopened; `30` no start) | `0` created, `0` version `Δ` | Withheld: **`> 180 d` stale** (`503 d`); Hybrid: missing estimates | `0 of 0` / **`withheld`** | **`2,276 ms`** *(repeat `1,900 ms`)* |
| **`PLAT`** *(software)* | **`1,000` (`partial` cap)** | `0` finished (`1` running, `999` not started) | `0` created, `0` version `Δ` | Withheld: **partial retrieval** | `0 of 0` / **`withheld`** | **`5,070 ms`** |
| **`MOBL`** *(software)* | `53` (`complete`) | `1` finished + `2` no start (`2023-03-12`–`2023-03-25`, **`1,366 d`** old) | Growing: `5` created, `0` finished (`Δ +0`) | Withheld: external blocker (`MOBL-5 waits for LEO-10`) & `< 20` | `0 of 0` / **`withheld`** | **`1,168 ms`** |
| **`KTG`** *(software)* | `4` (`complete`) | `0` finished | Growing: `4` created, `0` finished | Withheld: `< 20` finished; Hybrid: missing estimates | `0 of 0` / **`withheld`** | **`701 ms`** |

## 3. Shared Release-Status / Unified Release Dossier Integration (on `FAC`)

- After reading `FAC` history and clicking **`Build unified dossier`**:
  - Verdict: **`Partial — unverified`** (`PARTIAL_UNVERIFIED`), `digest 2c465e7dad2e1d24…`, `Execution authorized: No`.
  - History & calibration line: **`[PARTIAL] Historical forecasting & calibration: Abstained (215 finished, 0/0 releases, calibration withheld · scope Δ +0). 09f8b76ffff5…`**
  - Pending list: `No released version with a release date was found, so there is no past outcome to compare with.` and `Server release-status check not yet run.`
  - *(Note: the Phase A dossier panel exposes `Build unified dossier`; a separate server `getAuthoritativeReleaseStatus` button is not inside that panel — `5.3.0`/`5.4.0` already verified Rovo/MCP `get-release-status` `semanticDigest` parity on `TGEXEC` and `TD`.)*

## 4. Verbatim Server Telemetry (`forge logs -e development --since 15m --limit 100`)

```text
INFO    2026-12-21T03:28:47.903Z 3f7ac4a7-c586-49b6-a212-6acde08e1030 {"event":"history_analysis","issueCount":4,"retrievalState":"complete","releases":0,"accuracyState":"insufficient-evidence","calibrationState":"withheld","miscalibratedCount":0,"latencyMs":797,"at":"2026-12-21T03:28:47.903Z"}
INFO    2026-12-21T03:29:38.857Z 516f7f5f-eadc-491f-a62b-084e11387314 {"event":"history_analysis","issueCount":1000,"retrievalState":"partial","releases":0,"accuracyState":"insufficient-evidence","calibrationState":"withheld","miscalibratedCount":0,"latencyMs":8535,"at":"2026-12-21T03:29:38.857Z"}
INFO    2026-12-21T03:30:08.883Z 85c48ca9-5a6d-4577-a79b-4139fe99f12a {"event":"history_analysis","issueCount":266,"retrievalState":"complete","releases":0,"accuracyState":"insufficient-evidence","calibrationState":"withheld","miscalibratedCount":0,"latencyMs":2276,"at":"2026-12-21T03:30:08.883Z"}
INFO    2026-12-21T03:30:48.819Z 5eceb41a-292f-4b77-8055-7c803b929fe1 {"event":"history_analysis","issueCount":1000,"retrievalState":"partial","releases":0,"accuracyState":"insufficient-evidence","calibrationState":"withheld","miscalibratedCount":0,"latencyMs":5070,"at":"2026-12-21T03:30:48.819Z"}
INFO    2026-12-21T03:31:22.110Z d0361663-0515-46e0-96a2-850b143fd49f {"event":"history_analysis","issueCount":53,"retrievalState":"complete","releases":0,"accuracyState":"insufficient-evidence","calibrationState":"withheld","miscalibratedCount":0,"latencyMs":1168,"at":"2026-12-21T03:31:22.110Z"}
INFO    2026-12-21T03:31:44.937Z 2105863b-568b-4cb4-b95c-999885f3b588 {"event":"history_analysis","issueCount":4,"retrievalState":"complete","releases":0,"accuracyState":"insufficient-evidence","calibrationState":"withheld","miscalibratedCount":0,"latencyMs":701,"at":"2026-12-21T03:31:44.936Z"}
INFO    2026-12-21T03:32:25.653Z 50bb4cb6-cb9d-4126-8fdd-c05075c80aab {"event":"history_analysis","issueCount":266,"retrievalState":"complete","releases":0,"accuracyState":"insufficient-evidence","calibrationState":"withheld","miscalibratedCount":0,"latencyMs":1900,"at":"2026-12-21T03:32:25.653Z"}
```

- **Log health (run window):** `15 INFO / 0 WARN / 0 ERROR` (zero writes).
- **Browser console:** **0** TeamGuard application errors (18 host/browser noise entries only).

## 5. Issues & Requirements Recorded for Final Integration (No Source Changes Made)

1. **Scheduled assurance age-rounding (`src/scheduled-assurance.js:394`):** `Math.floor(ageMs / 3_600_000)` formats sub-hour staleness (e.g., ~`0.92 h`) as `"Snapshot is 0 h old (limit 0.05 h)."`. Freshness logic itself is accurate.
2. **Lean `PATH` requirement:** `lean` is not on the default shell `PATH` (`formal-assurance/check.mjs` `ENOENT`). Ensure `~/.elan/bin` is on `PATH` before running final `full-release` verification.
3. **Minor `MOBL` count wording discrepancy:** UI header showed `1 finished`, left out showed `2 finished without a recorded start`, and Throughput abstention said `3 finished issues have a usable history` (worth auditing wording/counts).
4. **Minor stale text in `UnifiedReleaseDossier.tsx`:** still mentions `"Automatic Jira remotelink discovery requires approval to add the discoverConfluenceRemoteLinks resolver..."` even though the resolver is live since `5.4.0`.
5. **Positive hosted history/calibration gap:** remains **unverified on live Jira** until an authorized project exists with `>= 20` fresh (`<= 180 d`) finished issues, complete retrieval, and `>= 5` (`>= 20` for calibration) released versions with release dates. Local unit/integration tests cover the positive math paths.
