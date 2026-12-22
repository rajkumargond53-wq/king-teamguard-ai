# Positive Historical Forecasting & Calibration Validation (`84f0655`)

> [!WARNING]
> **SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY.**
> Every forecast, backtest score, scope count, calibration interval, Brier decomposition, and miscalibration test in this report was generated from the deterministic synthetic dataset bundled in [`src/scenario/release-history.js`](../../src/scenario/release-history.js) (`mulberry32(20260302)`) or clearly labelled synthetic stress-test fixtures derived in memory. The generator and forecasting models share assumptions; these results **validate engine execution, statistical integrity, determinism, and miscalibration detection only** and say **nothing** about live Jira forecast accuracy. For live Jira hosted evidence (where all 6 tested projects honestly abstained at `0/0` released versions), see [`hosted-acceptance-5.11.0.md`](hosted-acceptance-5.11.0.md).

**Date:** 21 December 2026
**Baseline commit:** `84f0655` (`feature/project-superintelligence`)
**Scope:** Docs-only read-only validation of existing runtime engines — zero changes to `src/`, `static/`, `manifest.yml`, `package*.json`, storage, historical receipts, or deployments.
**Runtime:** Node `v24.24.0` (macOS arm64), Monte Carlo preserved at **`1,000` iterations**, `seed: 314159`, `asOf: 2026-03-02T09:00:00.000Z`, `deadline: 2026-04-10T23:59:59.000Z` (`30` business days capacity).

## 1. Executive Summary

| Check | Result | Label |
|---|---|---|
| Dataset structure (`scenarioHistory`) | **24** released versions (`2024-04-04`–`2026-01-09`), **192** completed historical issues (`10` reopened) + **28** current scenario issues = **220** total (`allHistoryComplete: true`) | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Positive forecasting (`forecastFromHistory`) | **3/3** methods computed (`cycleTime`, `throughput`, `hybrid`), `runCount: 1,000`, `78.92 ms` | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Leakage-free backtesting (`backtest`) | **24/24** releases usable (`0` skipped), `24` scored for `estimate`, `21` each for `cycleTime`/`throughput`/`hybrid`, `110.26 ms` under Forge's `6,000 ms` resolver cap | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Bit-for-bit determinism | Repeat runs & `6,000 ms` resolver-cap run produced identical SHA-256 digests (`forecastDigest` `2975df7a…`, `accuracyDigest` `b20cb8ad…`) | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Scope-growth & leakage guard (`summarizeScopeChanges`) | `createdInWindow: 60` (26 wk), `incompleteHistories: 0`; synthetic probe excluded future post-`asOf` event and retained zero raw text | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Wilson 95% & exact two-sided binomial checks | Exact match on all 8 reference checks (`wilson` + `binomialTwoSided`) | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Murphy Brier decomposition & bin invariants | `max |brier - (reliability - resolution + uncertainty + withinBin)| = 0` across every method & stress test; bin counts sum exactly to `cases` | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Natural & controlled miscalibration detection | Bundled `estimate` flagged **`too-narrow`** (P80 `p = 6.66e-6`, P95 `p = 2.59e-14`); `consistent`, `too-narrow`, and `too-wide` all detected across derived & exponential synthetic suites | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |
| Fail-closed & synthetic-isolation guards | `<20` releases (`19`) → `withheld`; `retrievalComplete: false` → `withheld`; `summarizeHistoryForStatus` clears `miscalibratedMethods: []` for synthetic sources even when statistical bundle flags `hybrid` | `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY` |

## 2. Dataset & Reproducibility

**Label:** `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`

| Property | Value |
|---|---|
| Source module | [`src/scenario/release-history.js`](../../src/scenario/release-history.js) (`scenarioHistory`) + [`src/scenario/release-crisis.js`](../../src/scenario/release-crisis.js) (`scenario`) |
| Historical PRNG | `mulberry32(20260302)` |
| Releases | `24` (`Synthetic release 1`–`24`, `released: true`, `2024-04-04` to `2026-01-09`) |
| Historical completed issues | `192` (`8` per release, `10` reopened, `historyComplete: true`) |
| Current open/scenario issues | `28` (`SYNTH_LAB-1`–`28`: `2` done, `3` started, `23` not started; `historyComplete: true`) |
| Total issues passed to engines | `220` (`194` completed, `3` started, `23` not started; `26` open at `asOf`) |
| Engine versions | `king-history.1.0.0`, `king-backtest.1.0.0`, `king-calibration.1.0.0` (`ALPHA = 0.05`, `HORIZONS = [5, 10, 20]`, `calibrationReleases = 20`) |
| Analysis parameters | `asOf = 2026-03-02T09:00:00.000Z`, `deadline = 2026-04-10T23:59:59.000Z` (`30` weekdays), `seed = 314159`, `runCount = 1000` |
| Determinism proof | `forecast1.digest === forecast2.digest`: **`true`**; `accuracy1.digest === accuracy2.digest === accuracyResolverCap.digest`: **`true`** |
| `forecast.digest` | `2975df7a2f252767bb51726d31606e1e1ce772d7894622a186ef96ab3395b159` |
| `accuracy.digest` | `b20cb8ad67879dd63e6a67238fb70f22feeed55f99392941bb306c10f1c57ee7` |
| Performance & memory (local Node `v24.24.0`) | Forecast `78.92 ms` · Backtest (`60 s` budget) `113.31 ms` · Backtest (`6 s` resolver cap) **`110.26 ms`** · Calibration bundle `1.15 ms` · Total `437.14 ms` · RSS delta `21.35 MB` (end RSS `38.46 MB`, heapUsed `11.29 MB`) |

### Copy-Pasteable Verification Command (Zero Repo Writes)

```bash
node --input-type=module -e "
import { scenarioHistory } from './src/scenario/release-history.js';
import { scenario } from './src/scenario/release-crisis.js';
import { forecastFromHistory } from './src/quant/runtime/history.js';
import { backtest } from './src/quant/runtime/backtest.js';
import { buildCalibrationBundle, summarizeScopeChanges } from './src/historical-calibration.js';
const f = await forecastFromHistory(scenarioHistory.issues, { asOf: scenario.capturedAt, deadline: scenario.deadline, seed: 314159, retrievalComplete: true });
const b = await backtest(scenarioHistory.issues, scenarioHistory.releases, { asOf: scenario.capturedAt, seed: 314159, budgetMs: 6000 });
const c = buildCalibrationBundle({ accuracy: b, evidenceSource: 'synthetic-scenario', retrievalComplete: true });
const s = summarizeScopeChanges(scenarioHistory.issues, scenario.capturedAt);
console.log(JSON.stringify({ runCount: f.runCount, forecastDigest: f.digest, accuracyDigest: b.digest, usable: b.releases.usable, reported: c.reportedMethods, miscalibrated: c.miscalibratedMethods, scopeCreatedInWindow: s.createdInWindow }, null, 2));
"
```

## 3. Positive Forecasting (`forecastFromHistory`)

**Label:** `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`

Coverage summary: `220` issues, `194` completed (`2024-03-11` to `2026-02-18`, newest age `12 d`, `156` distinct completion dates, `26` weeks window), `3` started, `23` not started, `10` reopened, `0` excluded (`incomplete-history`, `inconsistent-transitions`, `unknown-status`, `no-start` all `0`), `60` created and `39` finished in the last 26 weeks.

| Method | State | Sample (completed / unfinished) | P50 (weekdays) | P80 (weekdays) | P95 (weekdays) | Deadline Prob (`30 d`) |
|---|---|---:|---:|---:|---:|---:|
| `cycleTime` | `computed` | `194 / 3` | `50.56` | `59.08` | `66.96` | `0.3%` (`0.003`) |
| `throughput` | `computed` | `194 / 0` | `89.00` | `112.00` | `141.00` | `0.1%` (`0.001`) |
| `hybrid` | `computed` | `194 / 3` | `35.35` | `38.37` | `41.74` | `3.2%` (`0.032`) |

Engine notes emitted:
- `"Scope is growing: 60 issues were created and 39 finished in the last 26 weeks. No method adds future scope."`
- `"10 issues were reopened. Their time counts to the last completion."`

## 4. Historical Backtesting (`backtest`, 24 Releases)

**Label:** `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`

- `releases.found = 24`, `releases.usable = 24`, `releases.skipped = []`.
- Releases `1`–`3` were scored by `estimate` only; `cycleTime`, `throughput`, and `hybrid` honestly abstained until prior completed history reached `minimumCompleted: 20`. Releases `4`–`24` (`21` releases, `>= calibrationReleases: 20`) were scored by all 4 methods.

### Per-Method Scores (Own Scored Releases)

| Method | Cases | MAE (d) | Median AE (d) | Bias (d, + early) | Brier 5 d / 10 d / 20 d | P50 / P80 / P95 Coverage |
|---|---:|---:|---:|---:|---:|---:|
| `estimate` | `24` | `3.07` | `2.73` | `+2.02` | `0.0000 / 0.2083 / 0.1667` | `9/24 (37.5%)` / `9/24 (37.5%)` / `9/24 (37.5%)` |
| `cycleTime` | `21` | `5.27` | `4.65` | `-0.75` | `0.0006 / 0.1700 / 0.1868` | `10/21 (47.6%)` / `18/21 (85.7%)` / `20/21 (95.2%)` |
| `throughput` | `21` | `5.72` | `4.73` | `-1.59` | `0.0024 / 0.1683 / 0.2097` | `12/21 (57.1%)` / `19/21 (90.5%)` / `21/21 (100.0%)` |
| `hybrid` | `21` | **`2.33`** | **`1.25`** | **`+0.23`** | `0.0001 / 0.1047 / 0.0480` | `10/21 (47.6%)` / `17/21 (81.0%)` / `21/21 (100.0%)` |

### Fair Shared-Case Comparison (`comparison.cases = 21`, identical releases)

| Method | MAE (d) | Mean Brier (5/10/20 d) |
|---|---:|---:|
| **`hybrid`** | **`2.327`** | **`0.0509`** |
| `cycleTime` | `5.273` | `0.1192` |
| `throughput` | `5.716` | `0.1268` |
| `estimate` | `3.106` | `0.1270` |

### Per-Release Backtest Summary (`Synthetic release 1`–`24`)

| Release | Cutoff | Open | Actual (d) | Methods Predicted | Hybrid P50 / P80 / P95 (d) | Actual `<= P80` |
|---|---|---:|---:|---|---|---|
| Synthetic release 24 | `2025-12-15` | 7 | `19.73` | all 4 | `15.26 / 17.65 / 20.37` | No |
| Synthetic release 23 | `2025-11-17` | 8 | `7.71` | all 4 | `10.03 / 12.09 / 14.72` | Yes |
| Synthetic release 22 | `2025-10-20` | 7 | `9.60` | all 4 | `15.15 / 17.74 / 20.92` | Yes |
| Synthetic release 21 | `2025-09-22` | 8 | `20.53` | all 4 | `19.55 / 22.67 / 26.27` | Yes |
| Synthetic release 20 | `2025-08-25` | 8 | `28.84` | all 4 | `22.90 / 26.65 / 31.53` | No |
| Synthetic release 19 | `2025-07-28` | 8 | `10.65` | all 4 | `15.31 / 18.24 / 22.46` | Yes |
| Synthetic release 18 | `2025-06-30` | 7 | `22.52` | all 4 | `21.97 / 25.65 / 31.05` | Yes |
| Synthetic release 17 | `2025-06-02` | 4 | `5.65` | all 4 | `6.86 / 8.13 / 9.71` | Yes |
| Synthetic release 16 | `2025-05-05` | 6 | `8.49` | all 4 | `9.74 / 11.45 / 14.35` | Yes |
| Synthetic release 15 | `2025-04-07` | 6 | `14.45` | all 4 | `12.43 / 14.29 / 17.03` | No |
| Synthetic release 14 | `2025-03-10` | 7 | `21.73` | all 4 | `25.11 / 29.08 / 33.83` | Yes |
| Synthetic release 13 | `2025-02-10` | 6 | `18.89` | all 4 | `18.09 / 21.37 / 26.68` | Yes |
| Synthetic release 12 | `2025-01-13` | 7 | `12.93` | all 4 | `11.76 / 13.86 / 16.86` | Yes |
| Synthetic release 11 | `2024-12-16` | 6 | `13.01` | all 4 | `13.49 / 15.93 / 18.87` | Yes |
| Synthetic release 10 | `2024-11-18` | 8 | `25.10` | all 4 | `24.10 / 27.88 / 32.61` | Yes |
| Synthetic release 9 | `2024-10-21` | 7 | `26.38` | all 4 | `18.83 / 21.93 / 26.99` | No |
| Synthetic release 8 | `2024-09-23` | 8 | `10.06` | all 4 | `9.38 / 10.95 / 12.77` | Yes |
| Synthetic release 7 | `2024-08-26` | 8 | `12.35` | all 4 | `12.75 / 14.97 / 17.53` | Yes |
| Synthetic release 6 | `2024-07-29` | 7 | `21.81` | all 4 | `23.87 / 27.29 / 30.63` | Yes |
| Synthetic release 5 | `2024-07-01` | 6 | `16.33` | all 4 | `14.69 / 17.01 / 20.82` | Yes |
| Synthetic release 4 | `2024-06-03` | 8 | `9.89` | all 4 | `10.63 / 13.98 / 15.95` | Yes |
| Synthetic release 3 | `2024-05-06` | 8 | `18.11` | `estimate` only | withheld (`<20` history) | — |
| Synthetic release 2 | `2024-04-08` | 7 | `24.17` | `estimate` only | withheld (`<20` history) | — |
| Synthetic release 1 | `2024-03-11` | 8 | `18.66` | `estimate` only | withheld (`<20` history) | — |

## 5. Calibration Report, Wilson 95% Intervals & Murphy Brier Decomposition

**Label:** `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`

### Coverage Checks (`calibrationReport(accuracy, method, 'synthetic')`, `ALPHA = 0.05`)

| Method | Level | Inside / Cases | Observed | Wilson 95% CI | Exact Binomial `p` | Verdict |
|---|---|---:|---:|---:|---:|---|
| `estimate` | P50 | `9 / 24` | `37.5%` | `[21.2%, 57.3%]` | `0.3075` | `consistent` |
| `estimate` | P80 | `9 / 24` | `37.5%` | `[21.2%, 57.3%]` | `6.66e-6` | **`too-narrow`** |
| `estimate` | P95 | `9 / 24` | `37.5%` | `[21.2%, 57.3%]` | `2.59e-14` | **`too-narrow`** |
| `cycleTime` | P50 | `10 / 21` | `47.6%` | `[28.3%, 67.6%]` | `1.0000` | `consistent` |
| `cycleTime` | P80 | `18 / 21` | `85.7%` | `[65.4%, 95.0%]` | `0.7844` | `consistent` |
| `cycleTime` | P95 | `20 / 21` | `95.2%` | `[77.3%, 99.2%]` | `1.0000` | `consistent` |
| `throughput` | P50 | `12 / 21` | `57.1%` | `[36.5%, 75.5%]` | `0.6636` | `consistent` |
| `throughput` | P80 | `19 / 21` | `90.5%` | `[71.1%, 97.3%]` | `0.2872` | `consistent` |
| `throughput` | P95 | `21 / 21` | `100.0%` | `[84.5%, 100.0%]` | `0.6236` | `consistent` |
| `hybrid` | P50 | `10 / 21` | `47.6%` | `[28.3%, 67.6%]` | `1.0000` | `consistent` |
| `hybrid` | P80 | `17 / 21` | `81.0%` | `[60.0%, 92.3%]` | `1.0000` | `consistent` |
| `hybrid` | P95 | `21 / 21` | `100.0%` | `[84.5%, 100.0%]` | `0.6236` | `consistent` |

*Note: Point estimates have identical P50/P80/P95 values, so `estimate` records `9/24` at all three levels and is naturally flagged `too-narrow` at P80 and P95.*

### Murphy Brier Decomposition (10 Fixed Bins; Residual = `0` for Every Row)

| Method | Horizon | Brier | Reliability | Resolution | Uncertainty | Within-Bin | Skill (`1 - B/U`) | Base Rate |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `estimate` | 5 d | `0.0000` | `0.0000` | `0.0000` | `0.0000` | `0.0000` | `null` | `0.0%` |
| `estimate` | 10 d | `0.2083` | `0.0859` | `0.0425` | `0.1649` | `0.0000` | **`-0.2632`** | `20.8%` |
| `estimate` | 20 d | `0.1667` | `0.0333` | `0.0889` | `0.2222` | `0.0000` | `+0.2500` | `66.7%` |
| `cycleTime` | 5 d | `0.0006` | `0.0006` | `0.0000` | `0.0000` | `0.0000` | `null` | `0.0%` |
| `cycleTime` | 10 d | `0.1700` | `0.0218` | `0.0334` | `0.1814` | `0.0002` | `+0.0628` | `23.8%` |
| `cycleTime` | 20 d | `0.1868` | `0.0835` | `0.1190` | `0.2222` | `0.0002` | `+0.1592` | `66.7%` |
| `throughput` | 5 d | `0.0024` | `0.0018` | `0.0000` | `0.0000` | `0.0006` | `null` | `0.0%` |
| `throughput` | 10 d | `0.1683` | `0.0180` | `0.0308` | `0.1814` | `-0.0003` | `+0.0721` | `23.8%` |
| `throughput` | 20 d | `0.2097` | `0.0567` | `0.0730` | `0.2222` | `0.0038` | `+0.0563` | `66.7%` |
| `hybrid` | 5 d | `0.0001` | `0.0000` | `0.0000` | `0.0000` | `0.0001` | `null` | `0.0%` |
| `hybrid` | 10 d | `0.1047` | `0.0602` | `0.1370` | `0.1814` | `0.0000` | **`+0.4229`** | `23.8%` |
| `hybrid` | 20 d | **`0.0480`** | **`0.0260`** | **`0.1984`** | `0.2222` | `-0.0019` | **`+0.7842`** | `66.7%` |

*All 4 methods satisfied: `maxResidual = 0`, `binCountsOk = true` (every horizon sums exactly to `cases`), and `binBoundsOk = true` (`meanForecast ∈ [from, to]` and `observed ∈ [Wilson low, high]`).*

### Sample Reliability Bins (`hybrid`, 20-Day Horizon, `n = 21`)

| Bin | Cases | Mean Forecast | Observed | Wilson 95% CI |
|---|---:|---:|---:|---:|
| `0.0–0.1` | 1 | `0.087` | `0.0%` | `[0.0%, 79.3%]` |
| `0.1–0.2` | 2 | `0.115` | `0.0%` | `[0.0%, 65.8%]` |
| `0.2–0.3` | 2 | `0.255` | `0.0%` | `[0.0%, 65.8%]` |
| `0.5–0.6` | 1 | `0.555` | `0.0%` | `[0.0%, 79.3%]` |
| `0.6–0.7` | 2 | `0.663` | `50.0%` | `[9.5%, 90.5%]` |
| `0.8–0.9` | 1 | `0.887` | `100.0%` | `[20.7%, 100.0%]` |
| `0.9–1.0` | 12 | `0.974` | `100.0%` | `[75.8%, 100.0%]` |

## 6. Distribution Stress Tests: `consistent`, `too-narrow`, and `too-wide`

**Label:** `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`

### A. Derived from Real `scenarioHistory` `hybrid` Cases (`n = 21`, Real `actualDays`)

Quantiles scaled in memory (`0.5×`, `1.0×`, `3.0×`) with probability shift `+0.35` (`0.5×`, clamped `<= 0.99`) or `-0.35` (`3.0×`, clamped `>= 0.01`). Source file untouched.

| Regime | P50 (inside, `p`, verdict) | P80 (inside, `p`, verdict) | P95 (inside, `p`, verdict) | 10 d Skill / Reliability | 20 d Skill / Reliability |
|---|---|---|---|---|---|
| **`0.5×` (overconfident)** | `0/21` (`0.0%`), `9.54e-7`, **`too-narrow`** | `0/21` (`0.0%`), `2.10e-15`, **`too-narrow`** | `2/21` (`9.5%`), `3.63e-23`, **`too-narrow`** | `+0.049` / `0.095` | `+0.325` / `0.074` |
| **`1.0×` (baseline)** | `10/21` (`47.6%`), `1.000`, **`consistent`** | `17/21` (`81.0%`), `1.000`, **`consistent`** | `21/21` (`100.0%`), `0.624`, **`consistent`** | `+0.423` / `0.060` | `+0.784` / `0.026` |
| **`3.0×` (pessimistic)** | `21/21` (`100.0%`), `9.54e-7`, **`too-wide`** | `21/21` (`100.0%`), `0.0133`, **`too-wide`** | `21/21` (`100.0%`), `0.624`, `consistent`* | `+0.098` / `0.057` | `+0.468` / `0.118` |

### B. Controlled Exponential-Forecast Synthetic Stress Test (`mulberry32(21)`, `source: 'synthetic'`)

Matches the generator in [`static/main-custom-ui/src/quant/calibration.test.ts`](../../static/main-custom-ui/src/quant/calibration.test.ts) where `actual = truth × forecast`.

| Regime | `n` | P50 (inside, `p`, verdict) | P80 (inside, `p`, verdict) | P95 (inside, `p`, verdict) | 5 d / 10 d / 20 d Skill |
|---|---:|---|---|---|---|
| **`consistent` (`truth = 1.0`)** | 24 | `13/24` (`54.2%`), `0.839`, **`consistent`** | `19/24` (`79.2%`), `1.000`, **`consistent`** | `24/24` (`100.0%`), `0.631`, **`consistent`** | `-0.027 / +0.002 / +0.075` |
| **`too-narrow` (`truth = 2.5`)** | 24 | `4/24` (`16.7%`), `0.00154`, **`too-narrow`** | `13/24` (`54.2%`), `0.00379`, **`too-narrow`** | `16/24` (`66.7%`), `1.39e-5`, **`too-narrow`** | `-1.041 / -0.457 / -0.239` |
| **`too-wide` (`truth = 0.25`)** | 24 | `24/24` (`100.0%`), `1.19e-7`, **`too-wide`** | `24/24` (`100.0%`), `0.00851`, **`too-wide`** | `24/24` (`100.0%`), `0.631`, `consistent`* | `-1.143 / null / null` |
| **`too-wide` (`truth = 0.25`)** | 60 | `59/60` (`98.3%`), `1.06e-16`, **`too-wide`** | `60/60` (`100.0%`), `2.35e-6`, **`too-wide`** | `60/60` (`100.0%`), `0.0758`, `consistent`* | `-1.715 / null / null` |

*\*Honest statistical-power note: under the exact two-sided binomial test (`sum of less likely outcomes` at `ALPHA = 0.05`), even `21/21` (`p = 0.6236`), `24/24` (`p = 0.6312`), and `60/60` (`p = 0.0758`) inside P95 do not cross `< 0.05` on the upper tail; P50 and P80 both cleanly reject as `too-wide`. On 10 d and 20 d horizons for `truth = 0.25`, `baseRate = 1.0` (`uncertainty = 0`), so `skill` is correctly `null`.*

## 7. Scope Growth, Reference Statistics & Fail-Closed Guards

**Label:** `SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`

- **Scope growth on `scenarioHistory` (`26`-week window ending `2026-03-02`):** `issuesRead: 220`, `createdInWindow: 60`, `incompleteHistories: 0`, `issuesWithVersionEvents: 0`, `totalVersionChanges: 0`, `versionAdditionsInWindow: 0`, `versionRemovalsInWindow: 0`, `netVersionScopeDeltaInWindow: 0` *(synthetic history uses fixed `versions: [id]` and empty `versionEvents: []`)*.
- **Leakage & zero-text probe (2-issue synthetic probe):** `issuesWithVersionEvents: 2`, `totalVersionChanges: 3` (post-`asOf` `v4-future` excluded), `versionAdditionsInWindow: 2`, `versionRemovalsInWindow: 1`, `netVersionScopeDeltaInWindow: 1`, `createdInWindow: 1`, `incompleteHistories: 1`, raw secret summary text retained: **`false`**.
- **Reference statistics checks:**
  - `wilson(8, 10) = [0.49016, 0.94332]` · `wilson(0, 20) = [0.00000, 0.16113]` · `wilson(20, 20) = [0.83887, 1.00000]`
  - `binomialTwoSided(3, 10, 0.5) = 0.34375` · `(10, 20, 0.8) = 0.0025948274` · `(30, 40, 0.95) = 0.0000206833` · `(16, 20, 0.8) = 1.0` · `(24, 24, 0.8) = 0.0085107446` · `(24, 24, 0.95) = 0.6311717587` · `(24, 24, 0.5) = 1.19209e-7`
- **Fail-closed & synthetic-isolation guards:**
  - Sliced `19`-release backtest (`< calibrationReleases: 20`): `state: "withheld"`, reason `"A calibration report needs 20 scored releases. This method has 19."`
  - `buildCalibrationBundle(..., { retrievalComplete: false })`: `state: "withheld"`, `reportedMethods: []`, `miscalibratedMethods: []`, reason `"Jira returned only part of the history, so calibration is withheld: releases missing issues would bias coverage."`
  - `summarizeHistoryForStatus` on `scenarioHistory`: `state: "synthetic"`, `runCount: 1000`, `hasRawIssuesField: false`, `miscalibratedMethods: []` — even when passed the intentionally miscalibrated `exp truth=2.5` bundle (`bundle.miscalibratedMethods: ["hybrid"]` → `status.miscalibratedMethods: []`), guaranteeing synthetic scenarios never trigger live miscalibration warnings.

## 8. Preserved Boundaries & Deferred Items

- **Live Jira accuracy:** **UNVERIFIED** — no tested live Jira project met `>= 20` fresh finished issues, complete retrieval, and `>= 5` (`>= 20` for calibration) dated released versions ([`hosted-acceptance-5.11.0.md`](hosted-acceptance-5.11.0.md)).
- **Monte Carlo iterations:** preserved at **`1,000`**. **`15,000` Monte Carlo iterations** remain deferred (Forge `256 MB` / `25 s` limits).
- **Unattended live monitoring (`asApp()`):** remains deferred; Scheduled Assurance remains **OFF** (`revision: 2`, `sealed-snapshot-only`).
- **Security & governance:** cross-service TOCTOU between `multiRoleRepository` and byte-locked `core.ts`/`plan-approvals.ts` remains **explicitly unresolved and deferred**; `executionAuthorized` remains **`false`**.
- **Release verification:** `full-release` has not been re-run on `84f0655` (last passed on `48d39f3`).
- **Historical receipts & locked files:** zero edits to byte-locked engines, formal proofs, `verifier/samples/historical/4.18.0/*`, dependencies, scopes, or deployments.
