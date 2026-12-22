# Independent Read-Only Chrome Hosted Acceptance — Development `5.3.0` (`0a2e53c`)

**Date:** 21 December 2026 (hosted window `2026-12-20T22:49Z` – `22:57Z`)  
**Baseline commit:** `0f2fa16` (tested deployed source `0a2e53c`, Development **`5.3.0`**)  
**Site:** `https://one-atlas-iytd.atlassian.net` · Project `TGEXEC` · Seed `314159` · Deadline `2027-02-15`  
**Mode:** Strictly **READ-ONLY** — zero source changes, zero Jira/Confluence/governance-storage writes, zero deployments, zero background job or scheduled assurance activation, zero staging/production changes, zero `full-release` or memory investigation reruns.  
**Overall verdict:** **PASS** (10/10 hosted Chrome checks verified; 0 TeamGuard console errors; 20/20 `INFO` Forge logs, 0 `WARN`/`ERROR`/refusals; live hourly `scheduledTrigger` verified failing closed `SCHEDULED_ASSURANCE_DISABLED`).

## Checklist Summary

| # | Check | Status | Key Evidence |
|---|---|---|---|
| 1 | App load (hard reload) | **PASS** | Hydrated cleanly to `LIVE JIRA DATA`, `TGEXEC`, `Execution disabled`. |
| 2 | Live Jira analysis (`TGEXEC`, `314159`, `2027-02-15`) | **PASS** | `complete`, `4` issues, `2` edges, `1000` runs, P50/P80/P95 **`6.00 / 6.00 / 6.00 d`**, CPM `6.00 d` (`TGEXEC-1 → TGEXEC-2 → TGEXEC-4`), `100.0%`, `capturedAt: 2026-12-20T22:49:40.256Z`, engine `king-quant-3b.1.0.1` (`102.64 ms` cold / `2.08 ms` / `0.71 ms` warm), input hash `79fb7d8f…`, MC hash `239a2104…`, receipt toast `verified`. |
| 3 | Decision Immune, cancellation & Continuous/Scheduled Assurance | **PASS** | `Cancel local assessment` stayed clickable → `revalidation required. Local waiting cancelled. Already issued read-only requests may finish; their results are ignored.` (`Cancel recheck` also appeared). Completed run: `healthy`. `Recheck receipt now` → `still current`. Phase D disclosure confirmed `OFF` by default & `sealed-snapshot-only` / `liveSourceDriftChecked: false`. **Live Forge log (`22:53:43.069Z`)** captured hourly trigger failing closed: `scheduled_assurance_tick_skipped` / `SCHEDULED_ASSURANCE_DISABLED`. |
| 4 | Unified Release Dossier & semantic receipt parity | **PASS** | Blank page ID triggered bounded discovery (`No same-host Confluence page links found`). Verdict `Partial — unverified`, digest `6c660ad8b9a139fd…`, server verdict `PARTIAL_UNVERIFIED`, `Execution authorized: No`. Server parity row: **`"Same analysis as this page (read at a different time)."`** (`484b2e5f8449…`). *(Timer expired back to `revalidation-required` before build, recorded honestly.)* |
| 5 | Historical forecasting & calibration abstention | **PASS** | Cycle time / Throughput / Hybrid all `Withheld` (`0 finished issues have a usable history. At least 20 are needed.`). Scope line: `Scope is growing: 4 issues were created and 0 finished in the last 26 weeks.` Past accuracy: `0 of 0 releases`, calibration withheld. |
| 6 | Governance (read-only) | **PASS** | `Live execution disabled`, `Jira write permission: Not authorized`, `Rollback: Disabled`. `Verify audit integrity` → **Sequence 14** (`All 14 recorded events are present and linked in order.`). `Verify multi-role audit chain` → **`0 events`**. Multi-role policy: `No multi-role policy is configured for this site.` |
| 7 | Ask Rovo (`TeamGuard Decision Agent`) | **PASS** | `get-release-status` returned **`PARTIAL_UNVERIFIED`** (no `INVALID_INPUT` / refusal), `statusDigest: ec98d147d8395db823ce5548a42eb43d705673e87a6cf375bdf34c326b48e4f2`, receipt `75ebf3a427c46144dee26dd31a197b0e9354502206c7a48802a5ec005568070c`, **`semanticDigest: c9c412544e5e533411c5efa931d0e856c8ec144720b0c77c1def4db833ab2121`** (byte-identical to the earlier `5.3.0` Rovo run!), `executionAuthorized: false`, prompt-safety notice included. |
| 8 | All 4 themes | **PASS** | Verified **`Professional Light`**, **`Obsidian Dark`**, **`Midnight Navy`**, and **`High Contrast`** (plus `Match Jira Theme` & `System Auto`); crisp contrast and clear rings on all 4; restored `Professional Light`. |
| 9 | Responsive layouts (`320`, `390`, `768`, `1440` px) | **PASS** *(visual)* | Verified via DevTools `emulate` (`320×800`, `390×844`, `768×1024`, `1440×900`): `TGEXEC` untruncated at `320 px` & `390 px`, hamburger menu at `320`/`390`/`768`, horizontal tab scroll at `768`, full expanded sidebar at `1440`. No visible TeamGuard overflow. *(JS `scrollWidth` probe blocked by `evaluate_script` permission timeout.)* |
| 10 | Popup animations, focus, Escape & console hygiene | **PASS** | Settings, Command palette (`28 matches`), and Judge Experience (`0 / 7`) opened cleanly over dimmed backdrops, trapped focus inside, dismissed on `Escape`, and restored focus to exact triggers. **0 TeamGuard console errors** (only Jira host Statsig/policy/404/extension noise). |

## Forge Log Telemetry (`forge logs -e development --since 20m`)

**20 `INFO` entries, 0 `WARN`, 0 `ERROR`, 0 refusals, 0 write events, 0 `analysis_job` events:**
- `decision_analysis` (8 calls): **`333–420 ms`** warm (`0.22–1.17 ms` `phase3b`), **`1,625 ms`** cold Rovo call (`0.56 ms` `phase3b`).
- `confluence_discovery_completed` (`22:51:07.876Z`): `scannedIssues: 4, scannedLinks: 0, candidateCount: 0, rejectedLinks: 0`.
- `history_status` (`472 ms`, `843 ms`) & `history_analysis` (`598 ms`): `issueCount: 4, releases: 0, accuracyState: insufficient-evidence, calibrationState: withheld`.
- **`scheduled_assurance_tick_skipped` (`22:53:43.069Z`):** `code: SCHEDULED_ASSURANCE_DISABLED, environmentType: DEVELOPMENT` — **live proof the hourly `scheduledTrigger` fails closed while OFF**.
- **`release_status_envelope` (`22:56:17.740Z`):** `declaredInputs: ["context","deadline","projectKey","seed"], platformMetadata: ["orgId"], unknownFieldCount: 0, unknownFieldCategories: []`.
- `release_status_partial_or_blocked` (`22:51:11.106Z`, `22:56:20.924Z`): `verdict: PARTIAL_UNVERIFIED, blockerCount: 0, warningCount: 0, missingCount: 3`.

## Prerequisite Investigation: Exact Blockers & Minimum Permissions

Confirmed via `manifest.yml` (exact **6 scopes**), source inspection, and **`forge variables list -e development`** (only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, and `TEAMGUARD_GRAPH_PILOT_QUERY_KEY` are set; both `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` are **unset**):

| Area | Current Blocker on Dev `5.3.0` | Minimum Permissions / Scopes Needed | Exact Action Required to Unblock |
|---|---|---|---|
| **Positive Confluence discovery & content verification** | `TGEXEC-1`–`4` have zero remote links (`scannedLinks: 0`). Existing Confluence pages previously failed closed (`RESPONSE_TOO_LARGE` > 64 KiB on `3014739`, `PAGE_STALE` > 168 h on `2523162`, `SPACE_NOT_ALLOWED`). Discovery returns `spaceKey` while v2 read requires numeric `spaceId`. | **No new app scopes** (`read:jira-work` and `read:page:confluence` already granted). | Create/update one compact (≤ 64 KiB), fresh (≤ 168 h) Confluence page and attach its same-host link to a `TGEXEC` issue (explicit Jira/Confluence user write). Supply its numeric `spaceId` via `allowedSpaceIds`. |
| **External MCP verification (`teamguard-intelligence-mcp`)** | No external MCP client connected in this session. | **No new app scopes** (11 tools incl. `get-release-status` share `release-status-handler.getReleaseStatus`). | Authenticate an external MCP client to `one-atlas-iytd` Dev `5.3.0`, invoke `get-release-status` for `TGEXEC`, and confirm `PARTIAL_UNVERIFIED`, `semanticDigest`, and `executionAuthorized: false`. |
| **Multi-user governance (role separation / dual approval)** | Single user account only; no multi-role policy configured (`0` ledger events). Also `VERIFIED_RELEASE_STATUS` remains unreachable by design while `readGovernanceStatus` returns `serverAuthorizationVerified: false`. | **No new app scopes** (`read:jira-work` and `storage:app` already granted). | Explicit approval for Development `governance` storage writes + **≥ 2 distinct Jira accounts** (global `ADMINISTER` for policy/roles + distinct approvers; self-grants/self-approvals are refused server-side). |
| **Scheduled assurance activation (Phase D)** | `TEAMGUARD_SCHEDULED_ASSURANCE` is unset; hourly trigger fires and logs `SCHEDULED_ASSURANCE_DISABLED`. | **No new app scopes** for `sealed-snapshot-only` mode (`storage:app` already granted). Live unattended Jira/Confluence drift reads would require a **separate identity/permission design** (triggers cannot run `asUser()`). | Explicit approval to run `forge variables set -e development TEAMGUARD_SCHEDULED_ASSURANCE on` (Dev only; Staging/Production hard-refused) + global-admin opt-in (`setScheduledAssuranceOptIn`). Kill-switch: `unset`. |
| **Hosted 1,000-issue benchmark** | `TEAMGUARD_ANALYSIS_JOBS` is unset. Last hosted 1,000-issue run remains `bdb4358` (`4.25.0`, `ITS-13..1072` complete, worker RSS `116–121 MB`, resolver max `138 MB`; job code byte-identical on `0a2e53c`). | **No new app scopes** (`read:jira-work` and `storage:app` already granted). | Explicit approval to temporarily set `TEAMGUARD_ANALYSIS_JOBS=on` in Development, allow transient `job:`/`jobs-active:` KVS writes during the run, then `unset` afterward. |

## UX Notes & Minor Observations
- **Duplicate Rovo agent names:** Two `TeamGuard Decision Agent` entries (and two `TeamGuard Advisor` entries) appear in the Ask Rovo switcher on `one-atlas-iytd` (likely separate Development vs Production installations).
- **Date input automation quirk:** Programmatic `fill("2027-02-15")` didn't commit React state; keyboard typing (`15022027` + `Tab`) worked normally.
- **Browser tool limitations:** `evaluate_script` permission prompt timed out (`scrollWidth` and Navigation Timing not collected via JS); `resize_page` required un-maximized window (DevTools `emulate` used instead); `take_screenshot` saved under the subagent session directory rather than workspace.

## Browser Session Artifacts (External to Repo)
- Subagent transcript & screenshots: `<local-home>/.gemini/antigravity-cli/brain/bdaa1cba-45f0-435c-b0f5-8cb2b1739c71/.system_generated/steps/*/media_0.png`
- Video recordings: `<local-home>/.gemini/antigravity-cli/brain/bdaa1cba-45f0-435c-b0f5-8cb2b1739c71/recording.mp4`, `recording_2.mp4`
