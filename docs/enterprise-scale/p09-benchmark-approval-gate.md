# P09 — Hosted Performance Verification: Preflight & Benchmark Approval Gate

**Status:** **STOPPED AT BENCHMARK APPROVAL GATE** (Development **`5.20.0` OFF** deployed cleanly; `TEAMGUARD_ANALYSIS_JOBS` remains **OFF**)
**Validated candidate:** `4893c1d` (P08 source `818f467` + rebuilt `verifier/dist`, `z3/dist`, `pqc/dist`, signed samples, UI build)
**Baseline:** `07108d2` (`git diff 4893c1d 07108d2 -- ':!docs' ':!static/main-custom-ui/build'` empty)
**Date:** 22 December 2026 IST
**Environment deployed:** Development **`5.20.0` OFF** (`one-atlas-iytd.atlassian.net`)
**Unchanged environments:** Staging **`3.1.0` OFF** (`aea3fb4`, empty vars), Production **`2.0.0` OFF** (`641382b`, protected, empty vars)

---

## 1. Preflight Verification — **PASS**

| Check | Result |
|---|---|
| Clean workspace & branch | `feature/project-superintelligence` at `07108d2`, clean |
| Candidate equivalence vs `4893c1d` | Empty diff on all non-doc/non-build paths |
| UI build stamp | `4893c1d` (verified in `static/main-custom-ui/build/assets/jira-admin-page-*.js`) |
| Preservation lock check | `PASS` (`problems: []`, `194` sources, `26` theorem records) |
| Preservation negative tests | `26/26 PASS` |
| `forge lint --environment development` | `No issues found.` |
| Manifest & scopes | Exact 6 scopes (`read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`), `nodejs24.x`, `arm64`, `256 MB`, `egresses: []` |

### Atomic Transaction Adapter & Safety Audit (PASS)
- **Production wiring confirmed:** [`src/jira-admin-page.js`](../../src/jira-admin-page.js) passes `store: kvsJobStore()` into `createAnalysisJobService`.
- **SDK signature verified (`node_modules/@forge/kvs/out/`):** `kvsJobStore.transact()` calls `client.transact()` → `POST /api/v1/transaction`. Line `113` of [`src/analysis-jobs.js`](../../src/analysis-jobs.js) calls `transaction.set(op.set[0], op.set[1], undefined, { ttl })`, matching `TransactionBuilder.set<T>(key, value, entity?, options?)` verbatim (confirmed in `interfaces/transaction.d.ts`, `transaction-api.js`, and `__test__/index.test.js:1049`).
- **Limits & invariants enforced:** `ops.length <= 25` (P08 uses 2 ops: `chunkKey`, `jobKey`), distinct keys, `storable()` (`<= 240 KiB` per value), and `jobKeyTtl()` (`25 h` for `job:*`).
- **Authorization boundary preserved:** `Promise.allSettled([authorize, readPage])` discards retrieved data immediately and fails closed with `AUTHORIZATION_REVOKED` on any `false` or throw before persistence, response, or downstream processing.
- **Honest concurrency assessment:** Plain Forge KVS keys in `transact()` carry no conditional `entity.conditions` check. While `store.transact()` guarantees **chunk + record atomicity** (zero orphan chunks on crash/error) and eliminates 1 sequential write RTT, two concurrent `advance()` calls for the exact same page index can still race between `loadOwned()` and `transact()`. Under unchanged Jira data both write identical content; if Jira changes mid-race, `chunkKey` and `jobKey` commit together (last-writer-wins, never mismatched). Non-transactional stores (unit-test fakes only; never production Forge) retain the sequential chunk-first recovery fallback.

---

## 2. Development `5.20.0` OFF Deployment — **PASS**

| Item | Result |
|---|---|
| Deployed version | **`5.20.0`** (`2026-12-22T04:00:39Z`, `1m16s`) |
| `Runs on Atlassian` eligibility | **Eligible** |
| Installations | Jira `73db9d4e-…` & Confluence `b7dd8ed4-…` on `one-atlas-iytd.atlassian.net` (major `5`, `Up-to-date`, no re-consent) |
| `governance` indexes | `by-tenant-type-sequence`: **`ACTIVE`**, `by-key (default)`: **`ACTIVE`** |
| Development runtime vars | Only 3 `TEAMGUARD_GRAPH_PILOT_*` vars (`TEAMGUARD_ANALYSIS_JOBS`, `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_SCHEDULED_ASSURANCE` all **unset/OFF**) |
| Staging / Production vars | Empty (both untouched) |
| Development logs (`--since 10m`) | `1 INFO / 0 WARN / 0 ERROR` (`SCHEDULED_ASSURANCE_DISABLED`) |

---

## 3. Bounded Benchmark Approval Gate (Approval Required Before Activation)

To run **Section 4 (Hosted Measurement)** and **Section 5 (Mandatory Cleanup)**, approve activating **`TEAMGUARD_ANALYSIS_JOBS=on`** temporarily in **Development only** (`one-atlas-iytd.atlassian.net`) for a bounded **`~15–20 minute`** read-only benchmark window.

### Exact Datasets, Workloads & Invocation Budget (All Existing Read-Only Jira Data)

| Workload | Existing Dataset (`project` + key range) | Issues | Pages (`advance`) | Range Checks | Boundary Checks | Runs | Expected Baseline Digest (`bdb4358`) |
|---|---|---:|---:|---:|---:|---:|---|
| Small | `FAC`, `FAC-1..FAC-25` | `25` | `1` | `2` | `0` | `1` | `68,348` B / `9,629` B family (unestimated — abstains) |
| Medium-low | `FAC`, `FAC-1..FAC-200` | `190` | `2` | `2` | `0` | `1` | `68,348` B (unestimated — abstains) |
| Medium | `ITS`, `ITS-13..ITS-572` | `500` | `6` | `2` | `0` | `1` | `179,806` B (unestimated — abstains) |
| Near-cap | `ITS`, `ITS-13..ITS-1071` | `999` | `10` | `2` | `0` | `3` | `359,451` B · **`86911161c538e97c…`** (exact match) |
| Exact cap | `ITS`, `ITS-13..ITS-1072` | `1,000` | `10` | `2` | `1` | `3` | `359,819` B · **`3b43eb516e286cdb…`** (exact match) |
| Real forecast control | `TGEXEC` (all issues) | `4` | `1` | `0` | `0` | `1` | `3,782` B · **`df0501345d160023…`** (CPM/P50/P80/P95 `6.00 d`) |
| Empty / control | `HAM` (0 issues) | `0` | `1` | `0` | `0` | `1` | `empty` abstention check |
| **Total maximums** | | — | **`71` page + `3` boundary = `74` `advance`** | **`18`** | **`3`** | **`11` runs** | **Max `120` core job calls** (`11 start + 74 advance + 11 worker + 11 result + 11 delete + 2 storageReport`, plus UI status polling) |

- **Forecast honesty:** Only `TGEXEC` (`4` issues) has genuine Jira original estimates. The `25`, `190`, `500`, `999`, and `1,000` selections have no estimates and abstain deterministically (`Nothing was guessed`).
- **Execution method:** Drive the existing Enterprise Analysis Jobs UI via authenticated `/browser` session on `one-atlas-iytd.atlassian.net` (`asUser()` read-only), then collect paired telemetry (`job_page_read`, `analysis_job_advance_timing`, `analysis_job_call`, `analysis_job_step`) from `forge logs -e development --since 30m`.

### Flags Activated & Forbidden
- **Activate (Development only, temporary):** `TEAMGUARD_ANALYSIS_JOBS=on`
- **NEVER activate:** `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_SCHEDULED_ASSURANCE`, execution leases, or any Staging/Production flag.
- **Zero mutations:** Zero Jira issue writes, zero Confluence writes, zero policy changes, zero scope/permission changes.

### Mandatory Cleanup & Rollback Procedure (Immediately After Measurements)
1. Cancel any running job and **delete every benchmark job** via the UI Delete control (`deleteAnalysisJob`).
2. Run the admin-only storage report (`getAnalysisJobStorage`) **immediately before disabling** and verify **`0` records, `0` snapshot chunks, `0` result parts, `0` user slots, `0` site slots** (proving zero orphan chunks).
3. Unset `TEAMGUARD_ANALYSIS_JOBS`:
   `forge variables unset -e development TEAMGUARD_ANALYSIS_JOBS`
4. Redeploy the exact `4893c1d` candidate to Development in OFF mode:
   `forge deploy --non-interactive -e development`
5. Confirm `forge variables list -e development` holds only the 3 `TEAMGUARD_GRAPH_PILOT_*` vars.
6. Confirm `TGEXEC-1`–`4` remain unchanged, zero Jira issues created/updated during the window, and governance audit chain remains intact (`seq 21`).
7. **Emergency abort:** if any unexpected error, retry loop, or anomaly occurs, immediately execute steps 1–4 without completing remaining runs.

---

## 4. Approval Prompt

To proceed with **Sections 4 & 5**, confirm:
> Approved to set `TEAMGUARD_ANALYSIS_JOBS=on` in Development only (`one-atlas-iytd.atlassian.net`), run the bounded 11-run / max 74-`advance` read-only benchmark window on `FAC`, `ITS`, `TGEXEC`, and `HAM` via `/browser`, collect Forge telemetry logs, delete all temporary job storage, unset `TEAMGUARD_ANALYSIS_JOBS`, and redeploy `4893c1d` OFF.
