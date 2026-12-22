# Hosted Scalability Benchmark Attempt — Development `5.4.0` (`0805a30`, Blocked on Redeploy Requirement)

**Date:** 21 December 2026 (`01:27–01:30Z`)
**Baseline commit:** `3c5cb5f` (deployed Development **`5.4.0`**, source `0805a30`)
**Status:** **BLOCKED — NOT EXECUTED** (respecting the explicit **"No ... deployment"** constraint).
**Final state:** `TEAMGUARD_ANALYSIS_JOBS` **UNSET / OFF** (confirmed via `forge variables list -e development` and live UI). Zero benchmark jobs run, zero source changes, zero Jira/Confluence/storage writes, zero deployments, zero scheduled activation, zero `full-release` reruns.

## Exact Blocker Observed

1. Executed `forge variables set -e development TEAMGUARD_ANALYSIS_JOBS on`.
2. Forge CLI returned:
   > `Tip: Changes to environment variables will not apply to existing deployments. Please run forge deploy for your changes to take effect.`
3. Checked live in Chrome on existing Development **`5.4.0`** (`Decision DNA & Trust Center → Background analysis`) after a fresh reload. Exact text shown:
   - Badge: **`Off`**
   - Status: **`Background analysis is off on this site. Nothing is read or stored. It can be turned on only in the Development environment.`**
4. Stopped immediately without running any benchmark job or redeploying.
5. Executed `forge variables unset -e development TEAMGUARD_ANALYSIS_JOBS` (`✔ TEAMGUARD_ANALYSIS_JOBS variable removed.`).
6. Confirmed via `forge variables list -e development`: only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, and `TEAMGUARD_GRAPH_PILOT_QUERY_KEY` remain.

## Reused Comparable Baseline (NOT Re-Run on `5.4.0`)

Because no benchmark job ran on `5.4.0`, the latest live hosted scalability evidence remains **`bdb4358` (`4.25.0` → `4.26.0`)** — see [hosted-precision-bdb4358/README.md](hosted-precision-bdb4358/README.md):

| Selection | Issues | Worker Step (`bdb4358`) | End-to-End (`bdb4358`) | Result Bytes | Status |
|---|---:|---:|---:|---:|---|
| `FAC-1..25` | 25 | `308 ms` | *(small-size poll-dominated)* | `9,629 B` | complete |
| `FAC-1..200` | 190 | `429 ms` | *(small-size poll-dominated)* | `68,348 B` | complete |
| `ITS-13..572` | 500 | `571 ms` | *(1 run)* | `179,806 B` | complete |
| `ITS-13..1071` | 999 | `1,278 / 884 / 1,310 ms` | `14.6 / 15.5 / 15.4 s` | `359,451 B` | complete (`86911161…`) |
| `ITS-13..1072` | 1,000 | `2,486 (cold) / 1,349 / 1,269 ms` | `17.9 / 15.6 / 16.5 s` | `359,819 B` | complete (`3b43eb51…`) |
| `ITS-13..1073` | 1,001 | — | — | — | refused before any read |

- Worker RSS `116–121 MB` (resolver max `138 MB`), heap `22–27 MB`.

## Exact Approval Needed to Run on `5.4.0`

Forge requires a **redeploy** for `TEAMGUARD_ANALYSIS_JOBS` changes to take effect on the running deployment (matching the earlier `4.25.0 → 4.26.0` window):
1. `forge variables set -e development TEAMGUARD_ANALYSIS_JOBS on && forge deploy --non-interactive -e development` (same source `0805a30`, Development only).
2. Run hosted benchmarks (`ITS-13..1073` refusal, `FAC-1..25`, `FAC-1..200`, `ITS-13..572`, `ITS-13..1071`, `ITS-13..1072`), delete each job, verify storage report = 0.
3. `forge variables unset -e development TEAMGUARD_ANALYSIS_JOBS && forge deploy --non-interactive -e development` (confirm OFF live in UI and `forge variables list`).
