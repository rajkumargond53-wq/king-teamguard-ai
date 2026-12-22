# Restricted Read-Only Release Candidate — Staging `3.2.0` OFF (`a19df68`)

- **Date:** 22 December 2026 (IST)
- **Frozen candidate:** `a19df68` (`feature/project-superintelligence`; zero `src/`, `manifest.yml`, `package*.json`, `formal-assurance/`, `pqc/`, `z3/`, or `verifier/` changes since `fa06459`)
- **Restricted-release verdict:** **`GO` for explicitly restricted, read-only Production promotion (`major 3`, all runtime flags OFF) upon explicit user approval.** **`NO-GO` for write activation or unrestricted Production.**
- **Staging `3.2.0` OFF hosted `/browser` acceptance:** **`PASS`** (strictly read-only on `r-k-eesl.atlassian.net`, `Build a19df68`, `0` TeamGuard JS errors, `0` mutations).
- **Protected Production:** `2.0.0` (`641382b`, `king-teamguard-ai.atlassian.net`, Jira v2, Free plan) remains **untouched** and **OFF**.

---

## 1. Safety Gates & Consolidated Regression (`a19df68`)

### Server-side write denial & OFF gates (code-verified)
- **Jira write isolation:** [`src/jira-write-environment.ts`](../../src/jira-write-environment.ts) enforces `environmentType === 'DEVELOPMENT'` from `getAppContext()`, `process.env.TEAMGUARD_FENCED_DISPATCH === 'on'`, and `DevelopmentOnlyJiraExecutionAdapter` re-checks before every write entry point. Staging and Production refuse unconditionally.
- **Background jobs:** `src/analysis-jobs.js` requires both `DEVELOPMENT` and `TEAMGUARD_ANALYSIS_JOBS === 'on'`.
- **Scheduled assurance:** `src/scheduled-assurance.js` requires both `DEVELOPMENT` and `TEAMGUARD_SCHEDULED_ASSURANCE === 'on'`.
- **Honest capability disclosures:** [`judge-path.ts`](../../static/main-custom-ui/src/judge/judge-path.ts) marks `External OAuth MCP endpoint` as `unavailable` (`-32014`), `Background analysis jobs` as `unavailable`, `Bounded Jira execution` as `OFF in 5.18.0`, and `Historical abstention` as `0/27 eligible`.

### Consolidated 14-gate `full-release --workers=1` — **`PASS`** (`852,293 ms` / `14m12.3s`)
- Lean restored from `<local-home>/.local/share/teamguard/lean/lean-4.37.0-darwin_aarch64/bin/lean` (`Lean 4.37.0`).
- Recorded in `.test-accel/evidence.json` (`head: a19df6854761083e240297ddd23971b050d60f97`, `status: PASS`, `2026-12-22T10:53:43.997Z`):
  - `ui-typecheck` / `pqc-typecheck` / `z3-typecheck`: **exit `0`**
  - `vitest-full`: **`127/127` files, `1,700/1,700` tests PASS** (`67.2 s`)
  - `playwright-full`: **`232/232` passed** (`11.4 m`)
  - `forge-lint`: **exit `0`** (`No issues found.`)
  - `preservation-check` (`194` sources, `26` theorems) & `preservation-negatives` (**`26/26`**): **exit `0`**
  - `ci-self-test`: **exit `0`**
  - `forge-bundle-check`: **`7` entry points / `47` JS / `15` TS / `0` errors**
  - `build-and-lean`: **exit `0`** (`13` jobs, **`26` kernel-checked theorems**, **`6` negative proofs rejected**, `190` policy & `90` approval comparisons, `3` parser rejections, `7` mutations, `14` tampering cases rejected; Vite rebuilt `static/main-custom-ui/build/` stamped **`a19df68`** in `160 ms`)
  - `verifier-checksums` & `assurance-checksums`: **`OK`**
  - `diff-check`: **exit `0`**
- **Reused unchanged checks (not re-run):** 4× `npm audit --json` = `0` vulnerabilities at `fa06459` (zero `package*.json` diffs since `fa06459`); P09 hosted benchmark (`4893c1d`).

---

## 2. Staging `3.2.0` OFF Deployment & Post-Deploy CLI Verification

- **Command:** `forge deploy --non-interactive -e staging` (`1m17s`, exit `0`).
- **Eligibility:** `Runs on Atlassian` **eligible**; `forge lint` **`No issues found.`**; exact 6 manifest scopes (`egresses: []`, `requiresLicense: false`).
- **Staging variables:** **empty (OFF)**.
- **`governance` indexes:** `by-tenant-type-sequence` **`ACTIVE`**, `by-key (default)` **`ACTIVE`**.
- **Installations (unchanged):**
  - Staging: `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (`r-k-eesl.atlassian.net: Jira`, major `3`, `Up-to-date`)
  - Development: `73db9d4e-…` (Jira) & `b7dd8ed4-…` (Confluence), major `5`, `Up-to-date`
  - Production: `028a0eac-8fdb-4109-af55-cebdc5a14d19` (`king-teamguard-ai.atlassian.net: Jira`, major `2`, `Up-to-date`, **untouched**)
- **Staging logs (`--since 10m`):** empty (`0` errors).
- **Hosted `/browser` acceptance on Staging `3.2.0` OFF (`r-k-eesl.atlassian.net`):** **`PASS`** (strictly read-only; reloaded ignoring cache to confirm `Build a19df68`; zero mutations):
  - **Build & OFF posture:** `Build a19df68`, `Execution disabled` pill, `Live execution disabled`, non-Dev env blocker (`"Jira writes are disabled in this environment. They run only in Development, on the reserved TGEXEC sandbox."`), **no revoke panel**.
  - **Audit integrity:** primary `Audit chain verified · Sequence 0 · bounded tenant ledger verified`; multi-role `Multi-role audit: verified · The ledger holds no events yet.`
  - **P15 `<DispatchOwnershipCheck />`:** visible, admin-only, read-only; client-side `bad` input rejected immediately (`"Enter a numeric Jira issue ID (digits only, no leading zero)."`, `0` network requests).
  - **P19-2 multi-role controls:** explicit non-Dev notice; policy & role-grant controls `disabled`.
  - **Capability ledger (6/6 verbatim):** `Bounded Jira execution & rollback` (`OFF in 5.18.0`), `Confluence read-only evidence binding`, `Native Rovo agent & Studio Connected Apps MCP (11 read-only tools)`, `Historical abstention gates` (`0/27 eligible`), `External OAuth MCP endpoint` (`unavailable`, `-32014`), `Multi-role policy & approval writes` (`experimental`).
  - **Scenario Lab & Step 5 receipt:** `AT RISK · 40.1%` (`3.0 s`) → `40.1% to 77.1%` (10 options) → Step 5 **`Verified: the server recalculated the forecast and every hash matched.`** (`2026-12-22T11:02:39.136Z`).
  - **Disclosures & Trust Center:** `History & accuracy` synthetic disclosures & `Minimum gates` verbatim; Trust Center `king-verify.mjs` / `king-verify.html` pointers verbatim.
  - **Layout & themes:** `P19-1` Judge dock sits cleanly below footer at `1440×900` (minor cosmetic note: `Cross-project` tab clips slightly to `Cross-projec` with Jira left sidebar expanded); `390×844` mobile `scrollWidth: 390` (`overflowX: false`); `Obsidian Dark` → `Professional Light` clean; **`0` TeamGuard console errors/warnings** (10 messages all unrelated Atlassian/extension noise).

---

## 3. Preserved Unresolved Blockers & Known Limits (Explicitly Disclosed)

| ID | Status | Summary |
|---|---|---|
| **P12** | `PARTIAL` | Hosted direct negative refusals (`N1`, `N3`, `N4`, `N6`, direct `N5`) remain unexecuted (no supported iframe bridge in CLI); local tests PASS; Staging/Prod refuse writes unconditionally. |
| **P14** | `DOCUMENTED` | `F4`/`F5`/`M2` hosted checks, `L2` `<2` global admins, plain KVS job concurrency, and residual `P_N5` (`70328bdc-…`) remain open/disclosed; jobs & dispatch stay OFF. |
| **P02** | `BLOCKED` | No unused Jira Cloud site exists for fresh-site judge install acceptance. |
| **P10** | `BLOCKED` | Missing `Admin B`, persistent non-admin `Reviewer 1` & `Reviewer 2`, and isolated target-site decision for 4-account hosted multi-role write acceptance. |
| **P17** | `BLOCKED` (external) | Native Studio MCP verified (`11/11`); external OAuth MCP blocked at Atlassian gateway error `-32014` on legacy dual-product Dev install (no `mcp-compat-test` env or unused site). |
| **Historical live Jira** | `UNVERIFIED` | `0/27` authorized projects met calibration eligibility; synthetic 24-release demo is clearly disclosed as non-live. |

---

## 4. Production Deployment & Installation-Link Checklist (DO NOT EXECUTE Without Explicit Approval)

> [!CAUTION]
> **Production is currently `2.0.0` (`641382b`, 5 scopes).** Promoting `a19df68` bumps Production to **major `3`** (`read:page:confluence` added) and requires explicit user approval + `MAJOR_VERSION_RULE` + existing site re-consent.

1. **Mandatory prerequisite — complete Staging `3.2.0` OFF `/browser` acceptance** on `r-k-eesl.atlassian.net`:
   - Confirm `Build a19df68`, `Execution disabled`, `TEAMGUARD_FENCED_DISPATCH` / non-Dev env blocker, no revoke panel, primary & multi-role audit `seq 0` `valid: true`, P15 `<DispatchOwnershipCheck />` admin-only read-only behavior, `P19-1` non-overlapping Judge dock (`1440×900` & `390×844`), `P19-2` disabled multi-role write controls, all 6 capability-ledger entries verbatim, synthetic History disclosures, Trust Center `king-verify` pointer, theme switch, and `0` TeamGuard JS errors.
2. **Pre-deploy check (from repo root, clean `HEAD`):**
   - `pwd`
   - `forge variables list --non-interactive -e production` (confirm **empty / OFF**)
   - `forge lint --environment production` (expect `0` errors / `0` warnings; review `MAJOR_VERSION_RULE` approval only)
3. **Production deploy (only after explicit approval):**
   - `forge deploy --non-interactive -e production --approve MAJOR_VERSION_RULE`
   - Confirm `Runs on Atlassian` eligible and `governance` indexes **`ACTIVE`**.
4. **Upgrade existing Production installation (`king-teamguard-ai.atlassian.net`):**
   - `forge install --upgrade --non-interactive -e production --site king-teamguard-ai.atlassian.net --product jira`
   - Confirm major `3` `Up-to-date` and consent for the exact 6 scopes (`read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`).
5. **Installation-link / Distribution Sharing verification:**
   - Open Developer Console → App `a8565ed0-6897-4be6-8e19-860b24c956a7` → **Distribution → Sharing**.
   - Confirm the sharing link now serves **major `3` (`a19df68`)**, `requiresLicense: false`, Jira-only default install, and **NOT** legacy `2.0.0` (`641382b`).
   - Run read-only `/browser` smoke check on `king-teamguard-ai.atlassian.net` (note Free-plan Rovo/MCP unavailability disclosure) and keep all runtime flags **OFF**.
6. **Rollback / safety posture:**
   - If any issue appears after promotion, keep all variables empty (OFF); never enable `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ANALYSIS_JOBS`, or `TEAMGUARD_SCHEDULED_ASSURANCE` in Production.
