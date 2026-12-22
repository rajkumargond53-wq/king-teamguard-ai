# Staging acceptance of `ff8bbf6` (20 December 2026)

Site `r-k-eesl.atlassian.net` (a separate site; Jira only), environment Staging, installation `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202`, Forge major version 2, status Up-to-date. Consent scopes shown by `forge install`: `read:jira-work`, `write:jira-work`, `read:graph:issue:jira`, `read:graph:project:jira`, `storage:app` (five, unchanged). No Staging variables, so background jobs are OFF. All checks were read-only.

| # | Check | Result | Screenshot |
|---|---|---|---|
| 1 | Fresh-site onboarding | Onboarding showed, then MDP was chosen automatically (first project Jira returned). **Defect S1 (cosmetic):** on first load "Jira returned no projects your account can browse" flashed before discovery finished; the logs show discovery returned 1 project | 01, 02 |
| 2 | Executive Command Center | Execution disabled pill; Five questions shown NOT ANALYSED on live data | 02 |
| 3 | Crisis Lab (labelled synthetic) | AT RISK, 40.1% vs 75% required, verdict in 3.3 s | 03 |
| 4 | Decision Lab: CPM / Monte Carlo | 28 issues, 36 edges, 1,000 runs, P50/P80/P95 30.55/32.66/34.45 d | 04 |
| 5 | Decision intelligence | plan-04 at 77.1%, 11 of 26 eligible, robustness 2 of 13; limits stated | 05 |
| 6 | War Room challenge | No robust plan; abstains and does not make one up | 06 |
| 7 | Predictive twin | Per-plan forecasts; "Best robust eligible: the challenge abstained" | 07 |
| 8 | Incident Recurrence (synthetic) | High (payments gateway, 4 came back) and Moderate (identity) patterns; correlation and recorded cause kept apart | 08 |
| 9 | R1 historical 4.18.0 Passport | Accepted with limits; proofs matched the 4.18.0 manifest | 09 |
| 10 | R3 stale protection | A trust-store or tenant edit hid the verdict; Release Evidence reset to "Verify a Passport above first." | 10 |
| 11 | Release Evidence 4.18.0 | Release gate pass; "Provider-verified: none" | 11 |
| 12 | Tampered evidence | Rejected: EVIDENCE_DIGEST_DIFFERS; evidence edit hid the earlier pass | 12 |
| 13 | Signature forgery lab | Rejected: SIGNATURE_INVALID | 13 |
| 14 | Trusted signer required, key not in the store | Rejected: SIGNER_NOT_TRUSTED (fail-closed) | 14 |
| 15 | Trusted signer required, matching store | Accepted with limits; the signer is a trusted key | 15 |
| 16 | Tampered 4.20.0 receipt | Rejected: RECEIPT_TAMPERED | 16 |
| 17 | Governance, synthetic | Live controls hidden | 17 |
| 18 | Governance, live | "Live execution disabled", Server enforced. `jira-write-environment.ts` allows writes only when Forge reports DEVELOPMENT. The write paths were not clicked (they write storage) | 18 |
| 19 | R2 live (MDP) | "Incident", "Bug" are not issue types in MDP; the types there are Idea. Nothing searched or concluded | 19 |
| 20 | Live analysis (MDP) | insufficient-evidence, 6 issues, no estimate invented, simulation not run | 20 |
| 21 | Dark mode | Legible; display settings restored to defaults afterwards (browser-only) | 21 |

**Not executed:**
- Narrow viewport: the browser window is maximized and refused to resize (innerWidth stayed 1440). Responsive layout rests on the local Playwright suite (206/206 on `ff8bbf6`).
- File chooser and a forced out-of-order race: covered by unit tests.
- Rovo: no Rovo entry point is shown on this site. The `rovo:agent` and `rovo:mcp` modules are deployed, but Rovo and MCP could not be exercised here, and no agent configuration was changed.

**Writes:**
- A read-only JQL search on r-k-eesl for issues updated in the last 2 h returned none; the MDP issues still show 5 December.
- Development TGEXEC-1 to TGEXEC-4 were last updated 2026-12-13.
- Staging logs: 7 INFO lines (project_discovery, issue_page_read, decision_analysis, intelligence_run, scenario_analysis, policy_check), 0 WARN/ERROR.
- The Development installation was not touched.
