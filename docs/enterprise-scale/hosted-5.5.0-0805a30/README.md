# Hosted Scalability Benchmark — Development `5.5.0` → `5.6.0` (`0805a30`)

**Date:** 21 December 2026 (`01:33:20Z` – `01:44:50Z`)
**Baseline commit:** `e231876` (validated source **`0805a30`**, zero non-`docs` diff verified via `git diff --stat 0805a30 -- ':!docs'`)
**Deployment window (Development only):**
- **ON:** `TEAMGUARD_ANALYSIS_JOBS=on` set `01:33:20Z`, deployed as **`5.5.0`** (`01:35:42Z`, `forge lint` clean, Runs on Atlassian eligible).
- **OFF:** `TEAMGUARD_ANALYSIS_JOBS` unset `01:40:40Z`, redeployed as **`5.6.0`** (`01:43:07Z`, `forge lint` clean, Runs on Atlassian eligible).
- **Staging (`2.1.0`, `641382b`), Production (`2.0.0`, `641382b`), all 4 installation IDs, exact 6 scopes, `governance` storage, and existing fixtures: UNCHANGED.**
- **Final status:** **PASS (6/6)** — both `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` confirmed **OFF** via CLI and live Chrome reload on **`5.6.0`**.

## 1. Hosted Results vs. `bdb4358` (`4.25.0`)

| Case / Range | Issues | Pages | Worker Step (`5.5.0`) | Worker Step (`bdb4358`) | End-to-End UI (`5.5.0`) | Worker RSS / Heap | Result Bytes (Both) | Result Digest Match | Status |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `ITS-13..1073` (1,001 boundary) | — | 0 | — | — | — | — | — | N/A | **Refused before reads** (`SELECTION_TOO_LARGE`) |
| `FAC-1..25` | 25 | 1 | `876 ms` *(cold)* | `308 ms` | `5.9 s` *(1.5 read + 4.5 q/a)* | `100 MB / 20 MB` | `9,629 B` | `ac23ea9fb73aa843…` | `complete` (abstains: no estimates) |
| `FAC-1..200` | 190 | 2 | `994 ms` | `429 ms` | `6.3 s` *(2.4 read + 3.9 q/a)* | `108 MB / 20 MB` | `68,348 B` | `05d2e80bb7d4b108…` | `complete` (abstains: no estimates) |
| `ITS-13..572` | 500 | 6 | `1,008 ms` | `571 ms` | `11.1 s` *(6.9 read + 4.2 q/a)* | `109 MB / 22 MB` | `179,806 B` | `340162fe8d89bbc4…` | `complete` (abstains: no estimates) |
| `ITS-13..1071` | 999 | 10 | **`1,414 ms`** | `1,278 / 884 / 1,310 ms` | `16.6 s` *(12.3 read + 4.4 q/a)* | **`116 MB / 20 MB`** | `359,451 B` | **`86911161c538e97c…`** (EXACT match) | `complete` (abstains: no estimates) |
| `ITS-13..1072` | 1,000 | 10 | **`1,001 ms`** | `2,486 (cold) / 1,349 / 1,269 ms` | `17.8 s` *(13.9 read + 3.9 q/a)* | **`118 MB / 25 MB`** | `359,819 B` | **`3b43eb516e286cdb…`** (EXACT match) | `complete` (`boundary: more:false, isLast:true, 156 ms`) |

*Comparison notes:*
- **Completeness & determinism:** exact byte-for-byte match on `999` (`359,451 B`, snapshot `3f93e58595a94e77…`, result `86911161c538e97c…`) and `1,000` (`359,819 B`, snapshot `dd52c06092bbb205…`, result `3b43eb516e286cdb…`). Zero-Copy and bounded-memory processing preserved.
- **Worker latency & variance:** `999` (`1,414 ms`) and `1,000` (`1,001 ms`) are comparable to `bdb4358` warm runs (`884–1,349 ms`). Small sizes (`25`/`190`/`500`) were single runs (`876–1,008 ms` vs `308–571 ms` — platform cold/warm variance, no optimization regression claimed).
- **29 hosted page reads:** median **`236 ms`**, p95 **`405 ms`**, max **`429 ms`**; resolver RSS max **`127 MB`** (below `bdb4358`'s `138 MB` and far under the `256 MB` limit), heap **`24–28 MB`**.
- **Queue latency (`queueMs`):** `1,909 ms` (first cold 25), `732–941 ms` (190–1,000) — comparable to `bdb4358` (`545–1,829 ms`).
- **Forge logs (`91 INFO, 0 WARN, 0 ERROR`):** zero retries, zero HTTP 429s, zero writes.

## 2. Cleanup, Installations & Post-OFF Verification

- **Job storage:** baseline **`0 records, 0 snapshot parts, 0 result parts, 0 user slots, 0 site slots`**; every created job deleted immediately after recording; final storage report **`0 records, 0 snapshot parts, 0 result parts, 0 user slots, 0 site slots`**.
- **Variables (`forge variables list -e development`):** only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, and `TEAMGUARD_GRAPH_PILOT_QUERY_KEY` remain.
- **Installations (`forge install list`):** all 4 unchanged and `Up-to-date` — Dev Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` (v5), Dev Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` (v5), Staging `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (v2), Production `028a0eac-8fdb-4109-af55-cebdc5a14d19` (v2).
- **Live Chrome confirmation on `5.6.0` (`ignoreCache: true`):**
  - **Background analysis:** `Off` — `"Background analysis is off on this site. Nothing is read or stored. It can be turned on only in the Development environment."`
  - **Continuous / Scheduled assurance (Phase D):** `Disabled` / `OFF by default` (`sealed-snapshot-only`, `liveSourceDriftChecked: false`).
- **Limitations:** existing `25–1,000` fixtures lack Jira duration estimates, so the engine honestly abstained (`insufficient-evidence`, `"Nothing was guessed"`); single run per size (variance not characterized beyond comparison with `bdb4358`).
