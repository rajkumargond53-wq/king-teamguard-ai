# Development 5.2.0 (`4040432`): deploy and read-only hosted acceptance

Date: 20 December 2026, hosted window 20:36–20:45Z. Operator: Claude Code (Opus 5.5) on the account's own Chrome session. Approval: "Deploy source 4040432 to Development only … read-only hosted acceptance in Chrome and Safari."

**Overall: deployed. Hosted acceptance was PARTIAL.** One hosted defect was found: the Rovo `get-release-status` action is refused. Two items could not be verified: Safari, and an MCP client. Nothing was written to Jira, Confluence or governance storage. Nothing scheduled was activated. Staging and Production are unchanged.

## Deployment

| Item | Result |
|---|---|
| Source | `4040432`. Deployed from HEAD `c9f9bfb`, which differs only in 3 docs files. The uncommitted handover edit was stashed for the deploy. |
| Pre-checks | Scopes unchanged from `3408c45`: 6 scopes, `read:page:confluence` included. Verifier checksums OK. Preservation PASS. Bundle check: 7 entry points, 0 errors. `forge lint -e development`: "No issues found." |
| Deploy | `forge deploy --non-interactive -e development`, 20:34:33–20:35:45Z, exit 0. Result: **5.2.0**, eligible for Runs on Atlassian. |
| Installations | Jira `73db9d4e…` and Confluence `b7dd8ed4…` on major 5, Up-to-date. No re-consent was needed. Staging (`641382b`, v2) and Production (`641382b`, v2) unchanged. Their last deploys are still 01:29Z and 01:56Z. |
| Variables | Only `TEAMGUARD_GRAPH_PILOT_*`. `TEAMGUARD_SCHEDULED_ASSURANCE` and `TEAMGUARD_ANALYSIS_JOBS` are not set, so both are **OFF**. |
| Rollback | Local tag `dev-rollback-3408c45` (5.1.0). |

## Hosted results (Chrome, `TGEXEC`, seed 314159, deadline 2027-02-15)

| Check | Result | Evidence |
|---|---|---|
| Live analysis | PASS. 4 issues, 2 blocking links, complete retrieval, 1,000 runs. Engine 40.86 ms. P50/P80/P95 = 6.0 days. Deadline chance 100.0 %. | UI and `decision_analysis` logs |
| Decision Immune | PASS: `healthy`, receipt check `verified`. | UI toast. Receipt-mode `decision_analysis` events. |
| Continuous Assurance | PASS. On-demand recheck gives "still current". Scheduled monitoring shows Disabled and execution "Never authorized". | UI |
| Scheduled monitoring | **OFF**, as the disclosure shows. The UI has no opt-in, seal or status control, and none was used. There are 0 `scheduled_assurance*` log events in the window. | UI and Forge logs |
| Unified Release Dossier: server verdict binding | PASS. The dossier header reads "Partial — unverified", Server verdict **`PARTIAL_UNVERIFIED`**, "Execution authorized: No". The page verdict cannot exceed the server verdict. | UI. `release_status_partial_or_blocked` logs at 20:38:08Z and 20:40:00Z (missing 3, policy no, calibration withheld). |
| Dossier digests | First build `c084b1957507960c…`, second build `b76b124be860f63f…` (built after history). Server row ref `6a1b05b32af6…`, then `303941b5bce0…`. | UI |
| Dossier parity note | **DEFECT (UI wording and design).** Each build says "receipt digest differs from this page's … Rerun the analysis to match". The Math Receipt hash includes `normalizedInput.capturedAt` (`src/quant/phase3b.ts:160-163`). Any two separate Jira reads therefore produce different digests, even when Jira has not changed. A rerun cannot make them match, so the advice is misleading. Parity should compare `graphSnapshotSha256` plus the result, not the capture-time hash. | UI and source |
| Automatic Confluence discovery | PASS (runs and fails closed with nothing to find). `confluence_discovery_completed` events: scannedIssues 4, scannedLinks 0, candidates 0, rejected 0. The UI shows "No same-host Confluence page links found on the selected Jira issues." There is no positive hosted discovery yet: TGEXEC has no remote links, and adding one would be a Jira write. | Forge logs at 20:38:06Z and 20:39:57Z |
| Historical forecasting and calibration abstention | PASS. Cycle-time, throughput and hybrid methods are withheld: "0 finished issues have a usable history. At least 20 are needed." Past accuracy cannot be measured (0 of 0 releases). The dossier history row is PARTIAL: "Abstained (0 finished, 0/0 releases, calibration withheld)". | UI. `history_analysis` / `history_status` logs: `accuracyState: insufficient-evidence`, `calibrationState: withheld`. |
| Governance | PASS (read-only). Audit chain verified at sequence 14 ("All 14 recorded events are present and linked in order"). Multi-role audit verified with 0 events. Jira write permission: Not authorized. Live execution disabled. The storage self-check, configure and authorize controls were **not** clicked. | UI |
| Refusal telemetry | PASS, shown by a real event: 2 × `release_status_refused` with `code: INVALID_INPUT` (20:41:01Z and 20:41:02Z). See the next row. | Forge logs |
| **UI/Rovo parity** | **FAIL (hosted defect).** In Ask Rovo, "TeamGuard Decision Agent" was asked for the release status of TGEXEC with seed 314159 and deadline 2027-02-15. The agent reported that the action returned `BLOCKED_CONFLICT_OR_STALE` for "an unsupported field". It then fell back to the forecast action (100 %). Cause: the `ALLOWED_FIELDS` allowlist added in `4040432` (`src/release-status-handler.js:8`) rejects platform-added payload keys. `src/rovo-read.js:29` explicitly tolerates Rovo's `orgId`. The exact key is not logged, so `orgId` is the probable cause, not a confirmed one. The refusal fails closed: there is no verdict leak or escalation. | Rovo panel and Forge logs |
| MCP parity | **BLOCKED.** No external MCP client is connected to `teamguard-intelligence-mcp` in this session. Local parity across UI, Rovo and MCP is covered by `release-status-parity.integration.test.ts` (5/5). That test did not catch the platform `orgId` key. | n/a |
| Decision Passport | PASS. The passport was created in memory ("Nothing was saved or sent"): root `fa60452d34989541…`, 103 KB, 16 policy and authorization theorems plus 10 temporal theorems referenced. Self-verify gave **Incomplete**, honestly: file structure, receipt and forecast claims VERIFIED (recomputed), digests INTEGRITY ONLY, policy trace and recovery evidence MISSING, proofs REFERENCED. | UI |
| Decision DNA | Snapshot `2026-12-20T20:39:20.671Z`. Canonical input `36a5859072ea601a…`. Monte Carlo result `60c1573f3898b56e…`. | UI |
| Themes | Light and dark both render on the Trust Center and passport result. The theme was restored to light. | Screenshots |
| Responsive | **NOT EXERCISED.** `resize_window` 800×900 reported success, but the viewport stayed 1440×757 (the window is maximised). The last hosted narrow-width evidence is 4.27.0 at 390×844. | — |
| Console | 11 errors, all Jira host `[Statsig] … xp.atlassian.com … Failed to fetch` telemetry. **0** messages from TeamGuard, the Forge bridge or CSP. | `read_console_messages` |
| Forge logs (20:36–20:45Z) | 23 lines: 23 INFO, **0 WARN, 0 ERROR**. Events: 12 `decision_analysis`, 2 `confluence_discovery_completed`, 2 `history_status`, 1 `history_analysis`, 2 `release_status_partial_or_blocked`, 2 `release_status_refused`, 1 `project_discovery`, 1 `issue_page_read`. 0 scheduled-tick events. | `forge logs -e development` |
| **Safari** | **BLOCKED.** Computer use grants Safari read tier only, so no clicks or typing are possible, and scripting around that is not permitted. Safari acceptance needs the user to drive it. | — |

## Performance

### Hosted

12 `decision_analysis` latencies on 5.2.0: 361, 371, 417, 463, 479, 488, 512, 556, 583, 639, 1283 and 1543 ms. Median **500 ms**.

- The two above 1 s were the first, cold, non-receipt analyses.
- The 5.0.0 baseline was 377–859 ms (median 462 ms).
- The warm receipt-mode range (361–639 ms) is comparable. The cold starts are higher.
- These are small samples with no control for platform load.

### Local scale benchmark (synthetic)

`scripts/benchmark-job-pipeline.mjs --trials 12`. The workload is the same as the `precision-runtime` differential (same script, seeds and sizes, node v24.24.0, darwin-arm64). Invented issues, no Jira, no Forge. Raw data: [local-benchmark-4040432.json](local-benchmark-4040432.json).

| Workload | Issues | Step p50 ms (bdb4358 → 4040432) | CPU p50 ms | Peak RSS p50 MB | Peak array buffers p50 MB (mean ± sd now) | Same result digest |
|---|---:|---|---|---|---|---|
| no estimates | 25 | 2.3 → 2.3 | 9.8 → 10 | 101.1 → 100.9 | 0.1 → 0.1 (0.1 ± 0) | yes |
| no estimates | 200 | 6.8 → 7 | 20.7 → 20.9 | 105.8 → 106.5 | 0.1 → 0.1 (0.1 ± 0) | yes |
| no estimates | 500 | 14.5 → 14.8 | 45.5 → 46.4 | 109.5 → 109.2 | 0.1 → 0.1 (0.1 ± 0) | yes |
| no estimates | 1000 | 29.6 → 29.6 | 95 → 95.1 | 120.8 → 121.2 | 0.1 → 0.1 (0.1 ± 0) | yes |
| invented estimates | 25 | 7.2 → 7 | 26.6 → 26 | 104.1 → 103.7 | 1.3 → 1.3 (1.3 ± 0) | yes |
| invented estimates | 200 | 20.4 → 22 | 69.5 → 75.4 | 116.9 → 116.6 | 4.7 → 4.7 (6.3 ± 2.2) | yes |
| invented estimates | 500 | 41 → 41.9 | 149.4 → 151.4 | 131.6 → 131.2 | 0.1 → 0.1 (0.5 ± 0.7) | yes |
| invented estimates | 1000 | 74 → 74 | 234 → 232.8 | 161 → 167.9 | 1.7 → 23 (15.8 ± 10.7) | yes |

- All 8 result digests are byte-identical to the baseline, and every run is deterministic and revalidated.
- Step and CPU time are unchanged within noise. The worst case is +1.6 ms at 200 estimated issues.
- RSS is within 1 sd everywhere. The largest change is +6.9 MB at 1,000 estimated issues, against a baseline sd of 8.1.
- The array-buffer p50 at 1,000 estimated issues moved 1.7 → 23 MB. The baseline already had p95 = max = 23 MB (sd 11.4), so this is the same bimodal sampled peak with the median landing on the other mode. It is not a demonstrated regression, but it is not a proven no-change either. The job code (`src/analysis-jobs.js`, the scale job) has no diff since `bdb4358`.
- Hosted 1,000-issue scale benchmark: **BLOCKED.** It needs `TEAMGUARD_ANALYSIS_JOBS=on`, which is not approved. Last hosted scale figures are bdb4358 / 4.26.0: worker RSS 116–121 MB, resolver max 138 MB.

## Remaining blockers and defects

1. **Rovo `get-release-status` refused (`INVALID_INPUT`).** The fix is to tolerate platform keys (`orgId`) in `src/release-status-handler.js`, as `rovo-read.js` already does, and add a regression test. This needs approval for a source change, regeneration of derived artifacts, the gates and a redeploy.
2. **Dossier receipt-digest parity is structurally always "differs"**, because `capturedAt` is part of the hash. The fix is to compare `graphSnapshotSha256` plus the result, and correct the advice text. This needs approval.
3. Not verified on host: Safari, an MCP client, narrow-viewport layout, positive Confluence discovery (needs a remote link, which is a Jira write) and hosted scale (needs jobs ON).
4. VERIFIED stays unreachable by design (`serverAuthorizationVerified: false`).
