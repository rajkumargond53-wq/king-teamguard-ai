# Production 2.0.0 (`641382b`): installation and final read-only acceptance (20 December 2026)

## Installation identity

| Item | Value |
|---|---|
| Site | king-teamguard-ai.atlassian.net (Jira) |
| Plan | `GET /rest/api/3/instance/license`: `jira-software` **FREE**, re-confirmed just before install. An earlier check showed a Standard trial, so the install was stopped (`00-site-plan-standard-trial.jpg`). The owner then moved the site to Free. |
| Environment / version | Production, Forge **2.0.0** = commit `641382b` (local tag `stable-submission-641382b`) |
| Installation | `028a0eac-8fdb-4109-af55-cebdc5a14d19`, major version 2, Up-to-date |
| Scopes consented | `read:jira-work`, `write:jira-work`, `read:graph:issue:jira`, `read:graph:project:jira`, `storage:app` (exactly five) |
| Runtime | nodejs24.x, 256 MB, no egress (manifest unchanged) |
| Background jobs | OFF: Production has no variables |
| Other installations | Development `73db9d4e` (one-atlas-iytd, 4.22.0) and Staging `b62452f8` (r-k-eesl, 2.1.0): unchanged, Up-to-date |

## A. Verified on the hosted Production site

| # | Check | Result | Screenshot |
|---|---|---|---|
| 1 | Fresh-site onboarding (S1) | "Finding the Jira projects your account can browse…", then SAM1 chosen automatically; no false empty-project message | 01, 02 |
| 2 | Executive Command Center | Execution disabled pill; Five questions NOT ANALYSED; "Show me" scrolled to Run analysis | 02, 19 |
| 3 | Live analysis (SAM1, read-only) | 10 issues complete, 0 estimates: "does not support a release forecast"; the next action is to estimate 10 issues. No estimate invented | 20 |
| 4 | Crisis Lab (labelled synthetic) | AT RISK, 40.1% vs 75% required, 4.9 s; same result as Staging | 03 |
| 5 | Decision intelligence | plan-04 at 77.1%, 11 of 26 eligible, robust in 2 of 13 stresses; global optimality not claimed | 04 |
| 6 | War Room | Abstains: "No plan is ROBUST_ELIGIBLE"; CVaR and Minimax Regret shown; nothing made up | 05 |
| 7 | Predictive twin | Labelled synthetic; baseline P50/P80/P95 30.55/32.66/34.45 d; "The challenge abstained, so no robust plan is shown" | 06 |
| 8 | Incident Recurrence (synthetic) | High pattern (payments gateway, 4 came back); correlation kept apart from recorded cause | 07 |
| 9 | KDPL policy | "Valid. 3 rules read." (in-browser) | - |
| 10 | SHA-256 lineage | Canonical input and Monte Carlo digests shown in Decision DNA | - |
| 11 | Signed 4.18-era Passport | Accepted with limits; **ML-DSA-65 signature valid** (FIPS 204); 16 + 10 Lean theorems referenced; temporal verification recomputed | 08 |
| 12 | Trusted signer required, no store | Rejected: fail-closed | 09 |
| 13 | Trusted signer required, matching store | "Trusted signer verified"; policy met | 10 |
| 14 | Modified signature | Rejected: SIGNATURE_INVALID, SIGNER_NOT_TRUSTED | 11 |
| 15 | Historical 4.18.0 Passport (R1) | Accepted; "proof references were checked against that release's manifest" | 12 |
| 16 | Release evidence without a tenant | Refused: "never accepted for any tenant" | 13 |
| 17 | Release evidence 4.18.0 | Release gate: pass. Checked here 2, signed claims 4, **Provider-verified: none** | 14, 15 |
| 18 | Stale-result protection (R3/D1) | A trust, tenant or evidence change hid the earlier verdicts until re-checked | 16 |
| 19 | Tampered evidence | Release gate: fail, EVIDENCE_DIGEST_DIFFERS | 17 |
| 20 | Production write restriction | "Live execution disabled"; Authorize disabled. No storage or write control clicked | 18 |
| 21 | Logs | 7 INFO (project_discovery, issue_page_read, decision_analysis, scenario_analysis ×2, intelligence_run, policy_check); 0 WARN/ERROR | - |
| 22 | No Jira writes | All 13 issues (KAN-1..3, SAM1-1..10) have the same `updated` timestamps before install and after acceptance | - |

## B. Rests on earlier regression evidence (not re-run on this host)

From the 16-gate regression of `641382b` (register `5eea92d`):
- **Lean 4:** kernel check of the 26 theorems (`formal verify`). The hosted page references them only, by design.
- **Z3:** runs outside Forge by design (`z3/`). Its evidence import is covered by unit tests; it was not exercised here.
- **Code-level checks:**
  - Server-side write guard: `jira-write-environment.ts` allows writes only when Forge reports DEVELOPMENT (hosted, shown as "Live execution disabled").
  - Vitest 1,323; Playwright 211.
  - Preservation PASS; negatives 16/16; CI self-test 33/33.
- **Wide and mobile layout:** this browser could not be resized past 820 px.

## C. Not available

- **Rovo and the ten MCP tools:** Rovo is not offered on this Free site (the app switcher lists Home, Jira, Bitbucket, Teams, Insights, Administration; `21`). The `rovo:agent` and `rovo:mcp` modules are deployed. Nothing was configured to enable them.
- **Provider verification:** no egress or credential (see `docs/final-gap-closure/COMPETITIVE_GAP_PLAN.md`).

## Rollback

- Uninstall from this site with explicit approval: `forge uninstall` for installation `028a0eac`.
- Redeploying an older build to Production is not a rollback path: the 11 December build is not a candidate.
- Development and Staging are separate and unaffected.

Known cosmetic defect: S2 (2 + 2 + 1 grid at medium widths).
