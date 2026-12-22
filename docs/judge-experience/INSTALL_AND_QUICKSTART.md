# KING TeamGuard AI — Judge Installation, Quickstart & Troubleshooting

> **Status honesty:** Fresh-site installation via Forge Distribution sharing link has **not** yet been verified end-to-end as `PASS` on a brand-new site (separate approval required for any new hosted install). The statements below reflect exact `manifest.yml` configuration and verified environment evidence as of `5282cd0` / Development **`5.18.0` OFF** (`Build 30e4133`).

## 1. Environment & Platform Matrix (Actual State)

| Environment | Version | Source | Site | Rovo / Confluence / Notes |
|---|---|---|---|---|
| **Development** | **`5.18.0` OFF** | `30e4133` | `one-atlas-iytd.atlassian.net` | Jira `73db9d4e-…` & Confluence `b7dd8ed4-…` (major 5, Up-to-date, **`Runs on Atlassian` eligible**); **all execution/job/assurance flags OFF** |
| **Staging** | `3.0.0` OFF | `84f0655` | `r-k-eesl.atlassian.net` | Jira `b62452f8-…` (major 3, Up-to-date, **`Runs on Atlassian` eligible**); no standalone Confluence install |
| **Production** | `2.0.0` OFF | `641382b` | `king-teamguard-ai.atlassian.net` | Jira `028a0eac-…` (Free plan — **no Rovo/MCP**); 22/22 read-only acceptance checks PASS |

- **App ID:** `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`
- **Runtime:** Forge `nodejs24.x`, `arm64`, `256 MB`, **zero external egress**.
- **Modules:** `jira:globalPage` (`teamguard-global-dashboard`), `jira:adminPage` (`jira-admin-page`), `jira:issuePanel` (`jira-issue-panel`), `rovo:agent` (`teamguard-decision-agent`, 13 actions), `rovo:mcp` (`teamguard-intelligence-mcp`, 11 read-only `GET` tools), hourly `scheduledTrigger` (fail-closed OFF unless `DEVELOPMENT` + `TEAMGUARD_SCHEDULED_ASSURANCE=on`), `governance` Custom Entity.

## 2. Exact Manifest Scopes & Consent (`manifest.yml`)

Six scopes are declared (no new scopes requested; note `AGENTS.md` §3 still mentions the pre-Confluence count of five — **`manifest.yml` is authoritative**):

| Scope | Used For | Read/Write |
|---|---|---|
| `read:jira-work` | Projects, issues, links, history, permissions (`asUser()`) | Read |
| `write:jira-work` | Reversible `teamguard-deferral-candidate` label **only** in Development + `TEAMGUARD_FENCED_DISPATCH=on` + `TEAMGUARD_ACCEPTANCE_ISSUE` + 13-check receipt + active lease | Hard-gated write (OFF everywhere) |
| `storage:app` | `governance` Custom Entity & KVS (jobs/assurance disabled) | App storage |
| `read:graph:issue:jira` | Isolated Teamwork Graph pilot panel (`TGEXEC` only) | Read |
| `read:graph:project:jira` | Isolated Teamwork Graph pilot panel (`TGEXEC` only) | Read |
| `read:page:confluence` | Optional read-only Confluence release-evidence binding (`asUser()`, numeric space allowlist) | Read (added major 3/5; triggers re-consent on upgrade from major 2) |

## 3. Compatibility Caveats (Real Gaps — Do Not Ignore)

1. **No `app.compatibility` block in `manifest.yml`.** Upgrading an existing Jira-only install works cleanly (major 3 on Staging), while a **separate** Confluence connection on Development creates two legacy installations — the matching trigger for Atlassian External OAuth MCP error `-32014` (`"not allowed to expose its tools"`). Adding `app.compatibility` (Jira required, Confluence optional — archived proposal `28c2a1c`) requires separate approval because topology migration is irreversible while installations exist.
2. **Atlassian plan determines Rovo / MCP.** Free-plan Jira sites do not include Rovo Chat or Rovo Studio MCP. The core Custom UI dashboard, Scenario Lab, Decision Passport, and offline verifier all work **without Rovo**.
3. **Fresh-site installation link:** distribution links stay unlicensed; submitting to Marketplace or enabling licensing changes the link-based sharing flow. Fresh-site install testing must be explicitly approved and verified before claiming `PASS`.

## 4. Zero-History 3-Minute Evaluation (Recommended First-Time Judge Path)

No Jira history, no `TGEXEC` project, no Rovo license, and no permissions changes are required:

1. Open **Jira → Apps → TeamGuard AI** (or if the site has zero projects, click **Start the 3-minute evaluation** right on the Onboarding screen).
2. Click **Start the 3-minute evaluation** (or **Judge mode** in the top bar / `⌘K` / `Ctrl+K` → `Judge Experience`).
3. Leave **Data = Synthetic sandbox** selected (`28` made-up issues, `0` Jira data). Watch **Step 1 (One-click verdict)** run the existing CPM + 1,000-run Monte Carlo engine, verdict rules, and Release Rescue search inside the drawer.
4. Click **Verify now** on **Step 5 (Verify the math receipt)** to execute server-side SHA-256 recomputation without touching Jira.
5. Open **Decision Lab → History & accuracy** → **Try synthetic 24-release demo** → **Read history** to inspect cycle-time, throughput, hybrid forecasting, backtesting MAE/Brier scores, and calibration coverage *(explicitly labeled `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`)*.
6. Open **Decision DNA & Trust Center** to build/download a **Decision Passport** and test tamper detection in the **Decision Integrity Lab**.
7. Open **What is verified, and what is not** inside the Judge drawer to inspect the exact evidence basis behind every capability.

## 5. Offline Verification Without Jira (`king-verify`)

From a checkout of this repository (Node 24):

```sh
# Verify historical 4.18.0 release receipt (cross-release integrity)
node verifier/dist/king-verify.mjs verify verifier/samples/historical/4.18.0/passport-valid.json

# Verify ML-DSA-65 signed sample (trusted signer required)
node verifier/dist/king-verify.mjs verify verifier/samples/passport-signed.json --trust verifier/samples/trust-store-sample.json --require-trusted-signer

# Confirm tampered signature is rejected (non-zero exit)
node verifier/dist/king-verify.mjs verify verifier/samples/passport-signed-bitflip.json --trust verifier/samples/trust-store-sample.json --require-trusted-signer
```

## 6. Troubleshooting

| Symptom | Cause | Resolution |
|---|---|---|
| `Live execution disabled` / `Fenced Jira dispatch is disabled...` | **Intended safe default.** All runtime flags are OFF. | Normal for judging and analysis. No action needed. |
| Empty site / `Connect TeamGuard to your first project` | Account cannot browse any Jira project with issues. | Click **Start the 3-minute evaluation** or **Open Enterprise Crisis Lab** — works with zero Jira projects. |
| `History & accuracy` says `Withheld` / `abstained` | Live project lacks `>= 20` fresh (`<= 180 d`) finished issues, complete retrieval, or `>= 5`/`20` dated released versions. | Intended fail-closed honesty (all 27 projects on `one-atlas-iytd` currently abstain). Click **Try synthetic 24-release demo** to explore positive calibration UI. |
| `Ask Rovo` missing or duplicate entries | Free plan omits Rovo; multiple Forge environments (`Development`/`Staging`/`Production`) on the same org show the same display name. | Verify site plan includes Rovo. Use **Studio Connected Apps MCP** (`11/11 PASS` on Dev `5.4.0`) for MCP tool checks. |
| External OAuth MCP fails with `-32014` | Atlassian gateway refusal on legacy dual Jira+Confluence install without `app.compatibility` (platform restriction, not app handler failure). | Do **not** switch `asUser()` to `asApp()`. Use native Studio MCP or escalate to Atlassian Support using the packet in [final-competitive-hardening-5282cd0.md](../competitive-upgrade/final-competitive-hardening-5282cd0.md). |
| `TeamGuard` shows `Insufficient evidence` on a live project | Issues lack original estimates or `Blocks` links. | Add estimates in Jira or enter explicit O/M/P assumptions in **Decision Lab → Schedule model**. |
| Confluence discovery unavailable | No Jira forecast run yet, or page space ID not in numeric allowlist. | Run a Jira forecast first, or supply a numeric Confluence page ID + numeric space ID allowlist. |
