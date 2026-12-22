# Final Restricted Read-Only Production Release — `3.0.0` OFF (`a19df68`)

- **Date:** 22 December 2026 (IST)
- **Validated candidate:** `a19df68` (baseline `43683f4`; zero `src/`, `manifest.yml`, `package*.json`, `formal-assurance/`, `pqc/`, `z3/`, or `verifier/` changes since `fa06459`; Staging `3.2.0` OFF `/browser` PASS)
- **Final release verdict:** **`RESTRICTED READ-ONLY PRODUCTION LIVE (`3.0.0` OFF) — P04 `PASS`, P05 `PASS`, P06 `BLOCKED (Not sharing)`**. Write activation and unrestricted Production remain **`NO-GO`**.
- **Reused evidence (no retesting):** `14/14` `full-release --workers=1` (`1,700` Vitest, `232` Playwright = `1,932` tests, Lean `4.37.0` / `26` theorems, preservation `PASS` / `26/26`, bundle `7/47/15/0`, checksums `OK`), `fa06459` `4× npm audit = 0`, P09 benchmark (`4893c1d`).

---

## P04 — Production `3.0.0` OFF Deploy: **`PASS`**

- Pre-check: `git diff --stat a19df68 HEAD -- src/ manifest.yml package.json package-lock.json formal-assurance/ pqc/ z3/ verifier/` empty; UI stamp `a19df68`; Production variables **empty (OFF)**; `forge lint --environment production` = `0 errors / 0 warnings / 1 approval` (`MAJOR_VERSION_RULE`).
- Deployed via `forge deploy --non-interactive -e production --approve MAJOR_VERSION_RULE` (`1m38s`, exit `0`, **`1` approval acknowledged**, `forge lint` **`No issues found.`**, **`Runs on Atlassian` eligible**).
- `governance` indexes: `by-tenant-type-sequence` **`ACTIVE`**, `by-key (default)` **`ACTIVE`**.
- Production variables: **empty (OFF)** (`TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ANALYSIS_JOBS`, `TEAMGUARD_SCHEDULED_ASSURANCE` all unset).
- Production logs (`--since 10m`): **empty (`0` errors)**.
- Developer Console confirms **Production Major version `3`**, `Dec 22, 2026 11:10:44 UTC` (`Success`).

---

## P05 — Existing-Site Upgrade & Read-Only `/browser` Acceptance: **`PASS`**

- **Upgrade:** `forge install --upgrade --non-interactive -e production --site king-teamguard-ai.atlassian.net --product jira` (`23s`, exit `0`). Added **only** `read:page:confluence` (exact 6 scopes total). Installation `028a0eac-8fdb-4109-af55-cebdc5a14d19` is now **Version `3` | `Up-to-date`**.
- **Hosted `/browser` acceptance** (`king-teamguard-ai.atlassian.net`, strictly read-only, zero mutations):
  - **JWT context:** `appVersion: "3.0.0"`, `environmentType: "PRODUCTION"`, `environmentId: "517504dd-4197-4d24-8593-0d554f0e1146"`, `installationId: "028a0eac-8fdb-4109-af55-cebdc5a14d19"`.
  - **Build & OFF posture:** `Build a19df68`, `Execution disabled`, `Live execution disabled`, non-Dev env blocker (`"Jira writes are disabled in this environment. They run only in Development, on the reserved TGEXEC sandbox."`), `Jira write permission: Not authorized`, `Rollback: Disabled`, **no revoke panel**.
  - **Audit integrity:** primary `Audit chain verified · Sequence 0 · bounded tenant ledger verified`; multi-role `Multi-role audit: verified · The ledger holds no events yet.`
  - **P15 `<DispatchOwnershipCheck />`:** visible, admin-only, read-only; `bad` rejected client-side (`0` TeamGuard requests).
  - **P19-2 multi-role controls:** explicit non-Dev notice; all policy & role-grant write controls `disabled`.
  - **Scenario Lab & Step 5 receipt:** `AT RISK · 40.1%` → `77.1%` (`3.7 s`) → Step 5 **`Verified: the server recalculated the forecast and every hash matched.`** (`2026-12-22T11:16:05.271Z`).
  - **Disclosures & Trust Center:** `History & accuracy` synthetic disclosures & `Minimum gates` verbatim; Trust Center `king-verify.mjs` / `king-verify.html` pointers verbatim; Free-plan Rovo disclosure (`"This page cannot see whether Rovo is on for your site (Free plans omit Rovo)."`), `-32014` external OAuth MCP disclosure.
  - **Layout, themes & console:** `1440×900` & `390×844` visual layout clean (`Obsidian Dark` → `Professional Light`); **`0` TeamGuard console errors/warnings** (34 messages all unrelated Atlassian/host noise). *(Note: `evaluate_script` timed out waiting for permission prompt, so exact numeric `scrollWidth` was not queried; visual check passed.)*

---

## P06 — Developer Console Distribution & Sharing Link: **`BLOCKED (Not sharing)`**

- **URL checked:** `https://developer.atlassian.com/console/myapps/a8565ed0-6897-4be6-8e19-860b24c956a7/manage/distribution` (read-only inspection; zero settings changed).
- **`Distribution status`:** **`Not sharing`** (`"The distribution link is disabled. Only you and your app's contributors can install this app."`).
- **`Installation link`:** **`No link available. To start sharing this version of your app, complete the details and select the correct Atlassian app(s).`**
- **Action needed from app owner (outside agent scope):** supply `Company/Department`, `Customer support contact`, `Privacy policy`, and `Terms of Service` in Developer Console Distribution settings, select `Jira`, and enable Sharing to generate the major-`3` installation link.
- **No independent installation is claimed** (not executed; P02 remains `BLOCKED` on an unused site).

---

## Preserved Unresolved Blockers & Known Limits

| ID | Status | Summary |
|---|---|---|
| **P06** | `BLOCKED` | Distribution Sharing disabled in Developer Console pending owner-supplied app metadata (`Company/Department`, support contact, privacy policy, ToS). |
| **P02** | `BLOCKED` | No unused Jira Cloud site for independent fresh-site install acceptance. |
| **P12** | `PARTIAL` | Direct hosted negative refusals (`N1`, `N3`, `N4`, `N6`, direct `N5`) unexecuted; Staging/Prod refuse writes unconditionally. |
| **P14** | `DOCUMENTED` | `F4`/`F5`/`M2` hosted checks, `L2`, plain KVS concurrency, residual `P_N5` open; jobs/dispatch stay OFF. |
| **P10** | `BLOCKED` | Missing `Admin B`, persistent `Reviewer 1`/`Reviewer 2`, and isolated site for 4-account hosted multi-role writes. |
| **P17** | `BLOCKED` (external) | Native Studio MCP verified (`11/11`); external OAuth MCP `-32014` on legacy dual-product Dev install. |
| **Live Jira calibration** | `UNVERIFIED` | `0/27` eligible projects; synthetic 24-release demo disclosed separately. |
