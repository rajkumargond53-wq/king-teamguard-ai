# Hosted enterprise-scale benchmark (Stage C), Development only (20 December 2026)

**Approval:** controlled Development benchmark only.
- **Code:** `641382b`, unchanged; no source change.
- **Window:**
  - `TEAMGUARD_ANALYSIS_JOBS=on` set at 02:57 UTC and deployed as Development **4.23.0** (`641382b`).
  - Unset at 03:12 UTC and deployed as **4.24.0** (`641382b`).
  - Jobs are off again on the host (screenshot `21`).
- **Unchanged:** Staging, Production, scopes, memory (256 MB) and manifest. No Staging or Production variables.

## 1. Actual Jira retrieval capacity (real data, one-atlas-iytd, read with the user's permissions)

| Selection | Issues | Pages | Read (UI) | Queue | Worker step | End to end | Stored result | Evidence | Engine |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| FAC-1..25 (pilot) | 25 | 1 | 1.9 s | 1.98 s | 1.10 s | 6.2 s | 9,629 B | complete | abstains: no estimates |
| FAC-1..200 | 190 | 2 | 3.3 s | 1.22 s | 1.69 s | 7.8 s | 68,348 B | complete | abstains |
| ITS-13..572 | 500 | 6 | 7.6 s | 1.22 s | 2.82 s | 12.2 s | 179,806 B | complete | abstains |
| ITS-13..1071, run 1 | 999 | 10 | 13.6 s | 0.74 s | 5.59 s | 21.9 s | 359,451 B (2 parts) | complete | abstains |
| ITS-13..1071, run 2 | 999 | 10 | 11.4 s | 0.67 s | 5.35 s | 19.4 s | 359,451 B | complete | abstains |
| ITS-13..1071, run 3 | 999 | 10 | 11.8 s | 0.62 s | 5.75 s | 19.4 s | 359,451 B | complete | abstains |
| ITS-13..1072 | 1,000 | 10 | 12.0 s | 4.52 s | 0.72 s | 20.2 s | none | **partial**: workload limit reached | not run |

**Page reads (62 hosted pages of up to 100 issues):**
- Median 237 ms, max 559 ms, against the 10 s read budget.
- Slowest page call (read plus store): 975 ms, against the 25 s function limit (under 4%).
- 0 retries, 0 HTTP 429.

**Worker:**
- Slowest step 5.75 s, against the 120 s timeout (under 5%).
- Process memory in job functions at most **137 MB** (worker at most 123 MB), against the 256 MB limit and the 200 MB stop condition.

**Integrity:**
- Every stored result was read back and then recomputed by the hosted worker as identical.
- The three 999-issue runs gave the same snapshot (`3f93e585…`) and the same result digest (`86911161…`).

**What "worker step" covers on real data:** no real project of this size has Jira estimates, so the engine validated the graph and abstained ("999 issues without a Jira estimate… Nothing was guessed"). The step time covers loading the snapshot, building the graph, validating and storing. It does not include CPM or Monte Carlo on 999 real issues. No estimate was invented.

## 2. Synthetic mathematical computation capacity (labelled invented graphs; no Jira read)

"Engine scale check", hosted in Development:

| Invented issues | Links | Engine time | Process memory | Engine state |
|---:|---:|---:|---:|---|
| 200 | 184 | 0.43 s | 138 MB | complete |
| 500 | 505 | 0.25 s | 141 MB | complete |
| 1,000 | 1,055 | 1.26 s | 154 MB | complete |

This is CPM plus 1,000 seeded Monte Carlo draws. These are not forecasts of any real release.

## 3. Complete real end-to-end analysis capacity

- **Proven on the host with real estimates:** TGEXEC, 4 issues (read only; issues unchanged). P50/P80/P95 6.00 days, CPM 6.00 days, critical path of 3 issues, 5.5 s end to end. This matches the live Development analysis. The estimates have no spread, so the percentiles coincide.
- **At 999 real issues:** every stage up to and including validation ran (retrieval, sealing, queue, worker, storage, integrity). The full computation could not run on real data, because the estimates do not exist.
- Combined with section 2, computation at 1,000 issues fits easily in the worker budget: 1.26 s compute, plus about 5.8 s for the other stages measured here. **This is an inference, not a measured real forecast.**

## 4. Adversarial resilience on the host

| Case | Result | Screenshot |
|---|---|---|
| Oversized workload (all of ITS, ~6,189) | Refused before any read: `SELECTION_TOO_LARGE`, "Nothing was read" | 14 |
| Exactly 1,000 issues | Stops at the cap and reads nothing past it. Marked partial, because the end of the selection cannot be confirmed without reading further | 11 |
| Empty selection (ITS-1..500: ITS-1 does not exist, and Jira returns no issues for a range with a missing endpoint key) | Engine `empty`: "No issue matched the selection… Nothing was guessed" | 10 |
| Partial dependency graph (MC) | partial: "1 blocker in projects that were not selected: MOBL-12"; no forecast | 16 |
| Duplicate job (second tab during a run) | Refused by the server: `ACTIVE_JOB_EXISTS` | 12 |
| Cancellation during a run | The cancel was handled after sealing. The worker found the job cancelled and computed nothing; 0 snapshot parts, 0 result parts, 0 slots | 13 |
| Permission boundary (project not browsable) | Refused: `PROJECT_ACCESS_DENIED` | 15 |
| Storage integrity | 7 read-backs, recomputed and identical; the cancelled job's parts were deleted | 01–04 |
| Rate limits | No 429 occurred. The retry and circuit-breaker path was not exercised on the host (no deliberate disruption); it is covered by local tests | - |
| Stale or incomplete evidence | Incomplete evidence (cap, external blocker) never produced a forecast. A result read re-checks project access. "Check again" recomputes the sealed snapshot; it does not re-read today's Jira | 05, 11, 16 |

## 5. Cleanup

- After the last job, the storage report showed **0 records, 0 snapshot parts, 0 result parts, 0 user slots, 0 site slots** (screenshot `20`).
- The baseline before the window was the same (`00`).
- No other app storage was touched; there were no governance writes.
- **No Jira writes:** a JQL search for issues updated in the last 45 minutes on one-atlas-iytd returned none. TGEXEC-1 to TGEXEC-4 still show 2026-12-13.
- **Logs:** 171 INFO, 0 WARN, 0 ERROR.

## Exact limitations found (not fixed: no source change approved)

1. **L1: exactly at the cap.** A selection of exactly 1,000 issues ends partial, so the largest complete job is 999 issues. This fails safe.
2. **L2: missing range endpoint.** A key range whose endpoint key does not exist returns no issues (Jira behaviour), and the job reports "empty". The message asks the user to check the range. A possible improvement is to check that both endpoint keys exist before reading.
3. **L3: no real forecast at scale.** Real forecasts at scale cannot be shown on this site until real estimates exist. The only real forecast is 4 issues.
