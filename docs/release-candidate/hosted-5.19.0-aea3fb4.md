# Development `5.19.0` OFF Hosted Acceptance & Final Release Promotion Procedure (`aea3fb4`)

- **Date:** 22 December 2026 (IST) / `2026-12-21T20:12–20:18Z`
- **Baseline:** `c7c0805` (validated candidate **`aea3fb4`**, stamped UI build `aea3fb4`)
- **Deployed environment:** **Development `5.19.0` OFF** (`2026-12-21T20:12:25.443Z`, **`Runs on Atlassian` eligible**, `forge lint`: `No issues found.`, both `governance` indexes `ACTIVE`)
- **Staging & Production:** **Unchanged** (`Staging 3.0.0` `84f0655`, `Production 2.0.0` `641382b`, empty env vars, all 4 installations unchanged & `Up-to-date`)
- **Mode:** Strictly **READ-ONLY** hosted `/browser` acceptance (zero Jira writes, policy creation, permission changes, storage diagnostics, execution activation, or DevTools JS injection).
- **Recording:** [recording.mp4](file://<local-home>/.gemini/antigravity-cli/brain/6db1c45f-cf2e-40ab-aa27-4d597adc2681/recording.mp4)

---

## 1. Preflight & Deploy Verification — **PASS**

- `git diff --stat aea3fb4 c7c0805 -- ':!docs' ':!static/main-custom-ui/build'` → **empty** (0 source diffs)
- Embedded build stamp (`static/main-custom-ui/build/assets/jira-admin-page-*.js`): **`aea3fb4`**
- `node docs/preservation/check.mjs`: **`PASS`** (`problems: []`, `194` sources, `26` theorems)
- `forge lint --environment development`: **`No issues found.`**
- `forge deploy --non-interactive -e development`: **`5.19.0`**, `1m12s`, **`Runs on Atlassian` eligible**
- `forge variables list -e development`: **only** the 3 `TEAMGUARD_GRAPH_PILOT_*` vars (`TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_SCHEDULED_ASSURANCE`, `TEAMGUARD_ANALYSIS_JOBS` all **unset/OFF**)
- `forge logs -e development --since 20m --limit 100`: **`11 INFO / 0 WARN / 0 ERROR`** (incl. `SCHEDULED_ASSURANCE_DISABLED`, privacy-safe `multirole_audit_verified`, `policy_check` `46` plans `124.73 ms`, `scenario_analysis` `28` issues `complete`; zero write/execution events).
- Full-release `14/14 PASS` on `aea3fb4` reused cleanly (not repeated).

---

## 2. Targeted Hosted `/browser` Acceptance Results — **PASS** (`0` TeamGuard JS errors/warnings)

| Check | Live Hosted Result | Status |
|---|---|---|
| **Load & Build ID** | Footer `Build aea3fb4`; top pill `Execution disabled` (no active lease badge); updated `Welcome` card copy (`Forecast release risk, critical path and deadline probability...`) + `Start the 3-minute evaluation` CTA | **PASS** |
| **3-minute Judge Experience & Zero-History Scenario Lab** | `SYNTHETIC SCENARIO OPEN` (28 made-up issues, 36 blocking links, 0 Jira data). Step 1 **Done**: `AT RISK · 40.1%` (`1,000` seeded runs, `75.0%` required, P80 `32.7 d` / P50 `30.5 d` / P95 `34.4 d`, `4.4 s`). Step 3 **Done**: `Start SYNTH_LAB-15 without waiting for SYNTH_LAB-10` (`40.1% → 77.1%`, `10` options tested). Step 5 **Done**: `Verify now` → **`Verified`** (server SHA-256 recomputation). | **PASS** |
| **Updated Capability Ledger** | Verified verbatim: `Bounded Jira execution & rollback (TGEXEC-5 sandbox)` (**Verified**, `OFF in 5.18.0`), `Confluence read-only evidence binding` (**Verified**), `Native Rovo agent & Studio Connected Apps MCP (11 read-only tools)` (**Verified**), `Historical abstention gates (live Jira accuracy unverified)` (**Verified**, `0/27 eligible`), `External OAuth MCP endpoint` (**Unavailable**, `-32014`), `Multi-role policy & approval writes` (**Experimental**). | **PASS** |
| **Synthetic Historical Forecasting Disclosures** | `Minimum gates:` (`20` / `<= 180 d` / `5` / `20`) visible. `Try synthetic 24-release demo` **hidden** while synthetic open, **visible** in live mode. Clicking `Read history` (synthetic): dual `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY` warnings, Eligibility strip (`complete (220 issues)`, `194 of 20 min`, `2026-02-18`, `24 of 24 usable`), and shared-release summary: **`Hybrid (2.33 days MAE)` / `Hybrid (0.0509)` Brier**. | **PASS** |
| **Governance Clarity & Safety Boundaries** | 4-tier read-only boundary legend rendered verbatim (`Advisory recommendation`, `Recorded approval`, `Authorized sandbox annotation`, `Rollback & revocation` noting revoke button awaits separate approval). **No** `Revoke` button. `Live execution disabled`, `Jira write permission: Not authorized`, `Durable storage: Not verified`, `Rollback: Disabled`, blocker `"Fenced Jira dispatch is disabled in this environment (TEAMGUARD_FENCED_DISPATCH is OFF)."` present, all write controls disabled. Primary audit **`valid: true, complete: true, sequence: 21`** (`headHash: b76115d4…`); multi-role audit **`verified` (`sequence: 0`)**. | **PASS** |
| **Trust Center & Receipt Verification** | Pointer verbatim inside `Receipt verification`: `No Jira setup required for exported Decision Passports: drop or paste any Passport JSON below, or verify offline with node verifier/dist/king-verify.mjs.` | **PASS** |
| **Themes & Mobile Usability** | `Obsidian Dark`, `Midnight Navy`, `High Contrast` all readable with zero broken panels; restored `Professional Light`. `390×844` mobile layout on `Governance & Execution`: clean stacking, hamburger nav, zero clipping, zero horizontal overflow. Restored `1440×900`. | **PASS** |
| **Console Health** | **`0` TeamGuard JS errors / `0` warnings** (`26` Atlassian host/adblocker/Statsig noise entries). | **PASS** |

---

## 3. Remaining Defects & Honest Limitations (Submission-Critical Check)

- **Submission-critical defects: NONE found in `5.19.0` (`aea3fb4`).**
- **Minor non-blocking UX observation (new):** when the Judge drawer is minimized, the bottom-right floating `Judge path 3/7` dock pill overlaps the `History & accuracy` tab in `Decision Lab` at `1440×900` when scrolled to the top (keyboard-accessible via `ArrowRight` from `What-if`). Optional post-submission CSS positioning polish.
- **Previously documented non-blocking limitations (retained honestly):**
  - Live Jira historical forecasting/calibration: **`0/27` eligible projects** on `one-atlas-iytd` (abstention confirmed; synthetic 24-release demo kept explicitly distinct).
  - External OAuth MCP `-32014`: Atlassian gateway restriction on legacy dual Jira+Confluence install without `app.compatibility` (native Studio MCP `11/11 PASS`).
  - Fresh-site installation link: **not yet tested end-to-end as `PASS`** on a brand-new site (requires separate approval).
  - `revokeGovernanceSandboxExecution` UI button: assessed, awaits separate approval (runtime OFF in `5.19.0`).
  - Unexecuted hosted negative execution tests (`N1`–`N6`, `E2`–`R3`), plus residuals `F4`, `F5` step 2, `M2`, `L2`.
  - Stale `AGENTS.md` §3 scope wording (`five` → actual `six` scopes in `manifest.yml`).

---

## 4. Exact Fresh-Site Installation & Final Release Promotion Procedure *(Requires Separate Explicit Approval — NOT Executed)*

### A. Staging Promotion (`r-k-eesl.atlassian.net`, currently `3.0.0` / `84f0655` Jira-only)
From clean checkout of exact candidate **`aea3fb4`** (or docs tip `HEAD` after verifying `git diff --stat aea3fb4 -- ':!docs' ':!static/main-custom-ui/build'` is empty):
```sh
pwd
forge lint --environment staging
forge variables list -e staging          # expect: empty (all flags OFF)
forge deploy --non-interactive -e staging
forge environments list
forge storage entities indexes list -e staging
forge install list --environment staging
```
Verify: Staging remains OFF (`TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_SCHEDULED_ASSURANCE`, `TEAMGUARD_ANALYSIS_JOBS` all unset), `Runs on Atlassian` eligible, indexes `ACTIVE`, and run a quick read-only `/browser` check (`Build aea3fb4`, `Welcome`, `Judge Experience`, `Governance` disabled).

### B. Production Promotion (`king-teamguard-ai.atlassian.net`, currently `2.0.0` / `641382b` Free plan)
> **Note:** Production moves from major `2` → major `3` (`read:page:confluence` scope added since `641382b`), which triggers `--approve MAJOR_VERSION_RULE` **and** Jira admin re-consent on upgrade. Review the exact scope diff and obtain explicit user approval first.

```sh
pwd
forge lint --environment production
forge variables list -e production       # expect: empty (all flags OFF)
forge deploy --non-interactive -e production --approve MAJOR_VERSION_RULE
forge install --upgrade --non-interactive -e production --site king-teamguard-ai.atlassian.net --product jira
forge environments list
forge storage entities indexes list -e production
forge install list --environment production
```
Verify: Production stays **OFF** (empty vars), `Runs on Atlassian` eligible, indexes `ACTIVE`, `22/22` read-only smoke checks (noting Free plan omits Rovo/MCP — core Custom UI, Scenario Lab, Decision Passport & offline verifier all work without Rovo).

### C. Fresh-Site Distribution Sharing Install Check
1. Developer Console → app `a8565ed0-6897-4be6-8e19-860b24c956a7` → **Distribution → Distribution controls → Edit** → enable **Sharing** (unlicensed; select **Jira** only) → copy generated install link.
2. Open link as site admin of a **brand-new Jira Cloud site**, review exact **6 scopes** (`read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`), and install.
3. Verify fresh-site onboarding: **Start the 3-minute evaluation** works immediately with zero Jira history/projects; `Execution disabled` pill shows OFF; `History & accuracy` → **Try synthetic 24-release demo** works; offline `king-verify verify` passes.
4. Record exact site type, major/minor version, consent prompt, and screenshot evidence before claiming fresh-site install `PASS`.

### D. Rollback Plan
- **Never** uninstall or mutate storage rows.
- Protected rollback target remains `641382b` (`stable-submission-641382b`). Prefer forward-fix deploy of known-good source to the same environment with all runtime flags OFF.
