# Staging-Only Deployment & Upgrade — Staging `3.0.0` (`84f0655`)

**Date:** 21 December 2026
**Baseline HEAD:** `77acbf9` (`feature/project-superintelligence`, docs-only over frozen verified source `84f0655`)
**Approved Scope:** **Staging-only** deployment & installation upgrade (`r-k-eesl.atlassian.net`). Zero source changes, new features, policy creation, Jira mutations, repeated full-release tests, or Production deployment.

> [!IMPORTANT]
> **Deployment & Jira Installation Upgrade: PASS — Staging deployed as `3.0.0` (`2026-12-21T08:47:53.397Z`, `Runs on Atlassian` eligible, `governance` indexes `ACTIVE`, env vars empty/OFF), and Jira installation `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` upgraded to `Version 3` (`Up-to-date`) with `read:page:confluence`.**
> **Hosted Browser Acceptance: `BLOCKED` — Chrome DevTools MCP permission prompt for `execute_url "r-k-eesl.atlassian.net"` timed out after 60 s waiting for user response.** Zero browser checks were executed against Staging `3.0.0`, and no standalone Confluence installation was added.

## 1. Pre-Deploy Verification (PASS)

| Check | Result | Evidence |
|---|---|---|
| Clean repository & source equivalence | **PASS** | Clean `77acbf9`; `git diff --stat 84f0655 -- ':!docs'` is **empty**. |
| Target identity | **PASS** | App `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`, Staging env `d6262572-9bfb-4d32-878c-c584b02459df`, site `r-k-eesl.atlassian.net`, Jira install `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (prior `2.1.0` = `641382b`, 5 scopes). |
| Exact 6 scopes | **PASS** | `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`. |
| Staging execution restrictions | **PASS** | `src/jira-write-environment.ts` (`DevelopmentOnlyJiraExecutionAdapter`) refuses all Jira writes outside `DEVELOPMENT` (`JIRA_WRITES_DISABLED_IN_ENVIRONMENT`). `src/analysis-jobs.js` and `src/scheduled-assurance.js` refuse outside `DEVELOPMENT` & env var. Cross-service TOCTOU remains **unresolved & deferred** but is contained on Staging by unconditional write refusal + `executionAuthorized: false`. |
| Staging env vars | **PASS** | `forge variables list -e staging`: **none** (`TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` OFF). |
| Pre-deploy `forge lint --environment staging` | **PASS** *(1 approval)* | `0 errors, 0 warnings, 1 approval` (`MAJOR_VERSION_RULE`: scope modification adding `read:page:confluence`). |

## 2. Deployment & Installation Upgrade (PASS)

- **`forge deploy --non-interactive -e staging --approve MAJOR_VERSION_RULE`** (exit `0`, `1m29s`, `Running forge lint... No issues found.`):
  - Deployed **`3.0.0`** to `staging` (`2026-12-21T08:47:53.397Z`).
  - **`Runs on Atlassian` eligible.**
- **`forge install --upgrade --non-interactive -e staging --site r-k-eesl.atlassian.net --product jira`** (exit `0`, `17s`):
  - Upgraded with additional scope: **`read:page:confluence`**.
  - Verified via `forge install list --non-interactive`:
    - `staging` `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (`r-k-eesl.atlassian.net: Jira`) — **`Version 3` | `Up-to-date`**.
    - `production` `028a0eac-8fdb-4109-af55-cebdc5a14d19` (`king-teamguard-ai.atlassian.net: Jira`) — unchanged (`Version 2` | `Up-to-date`, `2026-12-20T01:56:26.864Z`).
    - `development` `73db9d4e-012c-4c6a-b3c9-761b12438c13` (Jira, v5) & `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` (Confluence, v5) — unchanged (`Up-to-date`, `2026-12-21T05:38:06.599Z`).
- **`forge storage entities indexes list -e staging`:** `governance` indexes `by-tenant-type-sequence` and `by-key (default)` both **`ACTIVE`**.
- **`forge logs -e staging --since 20m --limit 30`:** empty (`0` errors; no hosted UI traffic yet).
- **Forge CLI multi-product note (not executed without approval):** Forge printed `forge install -p Confluence -s r-k-eesl.atlassian.net -e staging`. Do **not** add a standalone Confluence installation until confirming whether Confluence is present/needed on `r-k-eesl.atlassian.net` and receiving explicit approval (note: adding one creates a separate Confluence installation ID, matching Development's topology).

## 3. Targeted Staging Hosted Acceptance Matrix (`3.0.0`, `84f0655`)

Target URL: `https://r-k-eesl.atlassian.net/jira/apps/a8565ed0-6897-4be6-8e19-860b24c956a7/d6262572-9bfb-4d32-878c-c584b02459df`

| # | Check | Status | Reason / Evidence |
|---:|---|---|---|
| 1 | Jira connectivity & initial load | **BLOCKED** | Chrome DevTools MCP `execute_url "r-k-eesl.atlassian.net"` permission prompt timed out after 60 s (no explicit denial; not circumvented). |
| 2 | Decision analysis & Math Receipt | **BLOCKED** | Same URL permission timeout. |
| 3 | Historical receipt / Passport verification | **BLOCKED** | Same URL permission timeout (local `4.18.0` & ML-DSA-65 checks remain `PASS` in `final-local-verification-84f0655.md`). |
| 4 | Confluence integration | **BLOCKED** | Same URL permission timeout; standalone Confluence install also not yet added on `r-k-eesl.atlassian.net`. |
| 5 | Unified Release Dossier | **BLOCKED** | Same URL permission timeout. |
| 6 | Governance authorization & execution restrictions | **BLOCKED** *(code-verified)* | Same URL permission timeout; server-side refusal in Staging is code-verified in `src/jira-write-environment.ts`. |
| 7 | Native Rovo / MCP (if supported) | **BLOCKED** | Same URL permission timeout (site plan/Rovo availability not yet checked). |
| 8 | Responsive layout, console & installation readiness | **BLOCKED** *(install `PASS`)* | Jira install `Version 3` / `Up-to-date` verified via CLI; browser layout/console pending URL approval. |

## 4. Rollback Constraints & Next Action

- **Rollback constraint:** Staging moved from `2.1.0` (`641382b`, 5 scopes) to major version **`3.0.0`** (`84f0655`, 6 scopes). Reverting source to `641382b` does not revert major version numbering or remove a consented installation scope automatically; rolling back requires deploying detached `641382b` and re-verifying installation state.
- **Preserved limits:** cross-service TOCTOU **NOT fixed** (deferred; contained on Staging by unconditional write refusal), `executionAuthorized: false`, Monte Carlo `1,000` iterations, `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` unset/OFF, `disableMultiRolePolicy` & live multi-approver writes deferred post-submission, external OAuth MCP deferred (`-32014`).
- **Next step:** approve the browser permission prompt for **`r-k-eesl.atlassian.net`** (or run the read-only Staging checks manually) to clear the 7 `BLOCKED` rows above, and confirm separately if you want `forge install -p Confluence -s r-k-eesl.atlassian.net -e staging`.
- **STOPPED before Production.** Production (`2.0.0`, `641382b`, `king-teamguard-ai.atlassian.net`) is untouched and requires **separate explicit approval** after Staging hosted acceptance passes.
