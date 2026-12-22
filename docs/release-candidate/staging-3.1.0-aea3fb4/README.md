# Staging `3.1.0` OFF Hosted Acceptance & Fresh-Site Install Procedure (`aea3fb4`)

- **Date:** 22 December 2026 (IST) / `2026-12-22T02:45–02:51Z`
- **Baseline:** `7e8dd50` (validated source **`aea3fb4`**, stamped UI build **`aea3fb4`**; `7e8dd50` benchmark evidence preserved intact)
- **Staging environment:** **`3.1.0` OFF** (`d6262572-9bfb-4d32-878c-c584b02459df`, active **`2026-12-22T02:45:10.912Z`**, **`Runs on Atlassian` eligible**, `forge lint`: `No issues found.`, both `governance` indexes **`ACTIVE`**, variables **empty / OFF**)
- **Staging installation:** `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (`r-k-eesl.atlassian.net: Jira`, major **`3`**, **`Up-to-date`**, **no re-consent required** — `git diff 84f0655 aea3fb4 -- manifest.yml` empty)
- **Exact 6 manifest scopes (`forge version details --environment staging --major-version 3 --json`):** `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`; `egresses: []`; `requiresLicense: false`; `nodejs24.x`.
- **Development & Production:** **Unchanged** (`Development 5.19.0` OFF `aea3fb4`, `Production 2.0.0` OFF `641382b` protected).
- **Mode:** Strictly **READ-ONLY** hosted `/browser` acceptance (zero Jira writes, policy creation, permission changes, storage diagnostics, execution activation, or DevTools JS injection).
- **Recording:** [recording.mp4](file://<local-home>/.gemini/antigravity-cli/brain/3b42e7d6-5fc8-48ab-a4ae-4e1ff169096b/recording.mp4)

---

## 1. Targeted Hosted `/browser` Acceptance Results — **PASS** (`0` TeamGuard JS errors/warnings)

| Check | Live Hosted Result (`r-k-eesl.atlassian.net`) | Status |
|---|---|---|
| **Load & Build ID** | Footer `Build aea3fb4`; top pill `Execution disabled` (no active lease badge); `Welcome` card visible with `Start the 3-minute evaluation` CTA (`MDP` auto-selected). | **PASS** |
| **3-minute Judge Experience & Zero-History Scenario Lab** | `SYNTHETIC SCENARIO OPEN` (28 made-up issues, 36 blocking links, 0 Jira data). Step 1 **Done**: `AT RISK · 40.1%` (`1,000` seeded runs, `75.0%` required, P80 `32.7 d` / P50 `30.5 d` / P95 `34.4 d`, `4.0 s`). Step 3 **Done**: `Start SYNTH_LAB-15 without waiting for SYNTH_LAB-10` (`40.1% → 77.1%`, `10` options tested). Receipt SHA-256 `f72836b4…`. Step 5 **Done**: `Verify now` → **`Verified`** (server SHA-256 recomputation). | **PASS** |
| **Updated Capability Ledger** | All 6 updated entries verified verbatim (`TGEXEC-5` `OFF in 5.18.0`, `Confluence`, `Native Rovo`, `0/27 eligible`, `-32014`, `Multi-role policy` `EXPERIMENTAL`). | **PASS** |
| **Synthetic Historical Accuracy Disclosures** | `Minimum gates:` (`20` / `<= 180 d` / `5` / `20`); dual `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY` warnings; Eligibility strip (`complete (220 issues)`, `194 of 20 min`, `2026-02-18`, `24 of 24 usable`); summary **`Shared 21-release comparison (synthetic): lowest average error is Hybrid (2.33 days MAE); lowest Brier score is Hybrid (0.0509).`** | **PASS** |
| **Governance & Execution Safety** | 4-tier boundary legend rendered verbatim; **no** `Revoke` button; `Live execution disabled`, `Jira write permission: Not authorized`, `Durable storage: Not verified`, `Rollback: Disabled`; environment blocker **`Jira writes are disabled in this environment. They run only in Development, on the reserved TGEXEC sandbox.`**; `Authorize sandbox execution`, `Create annotation proposal`, `Reopen proposal`, and `Create policy` all **disabled**. | **PASS** |
| **Audit Integrity** | Primary audit **`valid: true, complete: true, sequence: 0, verifiedThrough: 0, headHash: 0000…0000`**; multi-role audit **`verified` (`sequence: 0`, `"The ledger holds no events yet."`)**. | **PASS** |
| **Trust Center & Receipt Verification** | Pointer verbatim inside `Receipt verification`: `No Jira setup required for exported Decision Passports: drop or paste any Passport JSON below, or verify offline with node verifier/dist/king-verify.mjs.` | **PASS** |
| **Themes & Mobile Usability** | `Obsidian Dark` crisp contrast verified, restored `Professional Light`. `390×844` mobile layout on `Governance & Execution`: zero horizontal overflow or clipping. Restored `1440×900`. | **PASS** |
| **Logs & Console** | Forge logs `--since 20m`: **`6 INFO / 0 WARN / 0 ERROR`** (zero writes/executions). Console: **`0` TeamGuard JS errors / `0` warnings** (`30` Atlassian host/adblocker/Statsig noise entries). | **PASS** |

---

## 2. Observations & Remaining Blockers (Honest Summary)

- **Submission-critical defects:** **NONE found on Staging `3.1.0` (`aea3fb4`).**
- **Minor non-blocking UX notes (not modified — no source changes approved):**
  1. When minimized, the bottom-right floating Judge Experience dock pill (`0/7 2:31`) briefly overlaps the lower-right corner of the step 3 card on `390×844` mobile (and the `History & accuracy` tab at `1440×900` top scroll on Dev `5.19.0`).
  2. Inside `Multi-role policy and roles` → `Role assignments`, the form buttons (`Propose role grant`, `Review role grant`, `Revoke this account’s roles`) remain clickable in the UI even on Staging; the server enforces `DEVELOPMENT`-only + global admin + two distinct admins (**not clicked** during this read-only check).
- **Remaining platform/approval blockers:**
  1. **Production promotion (`2.0.0` `641382b` → major `3` `aea3fb4`):** requires explicit approval for `--approve MAJOR_VERSION_RULE` **and** Jira admin re-consent (`read:page:confluence` added since `641382b`).
  2. **Fresh-site installation check:** not yet run on a brand-new Jira Cloud site (requires separate approval).
  3. **No `app.compatibility` block in `manifest.yml`** (matches External OAuth MCP `-32014` on Development's dual Jira+Confluence install; Staging is Jira-only; native Studio MCP `11/11 PASS` on Dev).
  4. **Standalone Confluence install on Staging:** not installed (not required for Jira evaluation).
  5. **Free-plan Rovo/MCP:** Production (`king-teamguard-ai.atlassian.net`) is on the Free plan (omits Rovo/MCP; core dashboard, Scenario Lab, Decision Passport & offline verifier all work without Rovo).
  6. **Live Jira historical forecasting/calibration:** `0/27` eligible projects on `one-atlas-iytd` (synthetic 24-release demo kept explicitly distinct).

---

## 3. Exact Independent Fresh-Site Installation Procedure *(Requires Separate Explicit Approval — NOT Executed)*

1. **Prerequisite:** Approved Production promotion of `aea3fb4` (major `3`, `Runs on Atlassian` eligible, all flags OFF).
2. **Share link:** Developer Console → app `a8565ed0-6897-4be6-8e19-860b24c956a7` → **Distribution → Distribution controls → Edit** → enable **Sharing** (unlicensed; select **Jira** only) → copy generated install link. *(Do not enable licensing or Marketplace listing if link-based judging is needed.)*
3. **Install on a brand-new Jira Cloud site:** open link as a **non-contributor site admin**, review exact **6 scopes** (`read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`), and approve installation.
4. **Verify fresh-site zero-history flow:**
   - Open **Jira → Apps → TeamGuard AI** → confirm `Build aea3fb4` and `Execution disabled`.
   - Click **Start the 3-minute evaluation** (works with zero Jira projects/history; verify `AT RISK · 40.1% → 77.1%` and Step 5 SHA-256 `Verified`).
   - Open **Decision Lab → History & accuracy** → **Try synthetic 24-release demo** → **Read history** (verify dual synthetic warnings & `Hybrid 2.33 d MAE / 0.0509 Brier`).
   - Open **Governance & Execution** → confirm `Jira writes are disabled in this environment...` and `Verify audit integrity` (`sequence: 0`, `valid: true`).
   - Open **Decision DNA & Trust Center** → verify `node verifier/dist/king-verify.mjs` pointer.
5. **Record evidence:** site hostname/plan (note whether Rovo is available), installed major/minor version, consent screenshot, and pass/blocked status before claiming fresh-site install `PASS`.
