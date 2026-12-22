# P02 Independent Fresh-Site Judge Installation — Prep, Options & Approval Gate

- **Date:** 22 December 2026 (IST)
- **Baseline:** `008b9fd` (`feature/project-superintelligence`)
- **Validated candidate:** **`aea3fb4`** (`Development 5.19.0` OFF **PASS**, `Staging 3.1.0` OFF **PASS**, `Production 2.0.0` `641382b` **protected & untouched**)
- **Status:** **`STOPPED AT APPROVAL GATE` — NOT executed.** No site was created, no app was installed, no permissions were granted, and no Production/source/flag/Jira changes were made.
- **Honesty rule:** Existing installations (`one-atlas-iytd`, `r-k-eesl`, `king-teamguard-ai`) are **not** substituted for fresh-site acceptance. Fresh-site installation is **NOT `PASS`** until actually completed and verified on a brand-new unused site.

---

## 1. Existing Installations (Audited Read-Only via `forge install list`)

| Installation ID | Environment | Site / Product | Major | Status | Usable as Fresh Site? |
|---|---|---|---:|---|---|
| `73db9d4e-012c-4c6a-b3c9-761b12438c13` | `development` | `one-atlas-iytd.atlassian.net` (Jira) | `5` | `Up-to-date` | **No** (existing Dev) |
| `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` | `development` | `one-atlas-iytd.atlassian.net` (Confluence) | `5` | `Up-to-date` | **No** (existing Dev) |
| `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` | `staging` | `r-k-eesl.atlassian.net` (Jira) | `3` | `Up-to-date` | **No** (existing Staging) |
| `028a0eac-8fdb-4109-af55-cebdc5a14d19` | `production` | `king-teamguard-ai.atlassian.net` (Jira, Free plan) | `2` | `Up-to-date` | **No** (protected Prod) |

- **No previously unused Atlassian test site is currently known in the repo or Forge CLI.**

---

## 2. Exact Target Options, Environment, Link, Scopes & Consent

### Two Non-Conflicting Paths to Obtain Fresh-Site Evidence *(choose ONE and approve explicitly)*

| Option | Target Environment & Build | Install Method | Touches Production? | Tests External Judge Link? |
|---|---|---|---|---|
| **Option A (recommended before Prod promotion)** | **`staging` (`3.1.0` OFF, `aea3fb4`, major `3`)** | Forge CLI: `forge install --non-interactive -e staging --site <UNUSED_HOST> --product jira` | **No** | No (CLI install; tests exact `aea3fb4` fresh-site onboarding, zero-history UX, 6-scope consent, OFF boundaries) |
| **Option B (true judge distribution link)** | **`production` (major `3`, `aea3fb4`)** — *requires separate Prod promotion first* | Developer Console **Distribution → Sharing** link (unlicensed, Jira-only) | **Yes** (requires `--approve MAJOR_VERSION_RULE` + existing Prod re-consent) | **Yes** (exact external non-contributor judge link flow) |

- **Important:** The current Production distribution sharing link (if enabled) serves **`2.0.0` (`641382b`, 5 scopes, WITHOUT `aea3fb4`)** — do **not** use `2.0.0` to verify `aea3fb4`.
- **Site provisioning option:** `forge site provision` can request an Atlassian demo/developer site, **but** it may return an existing active demo site instead of creating a brand-new one. Any target hostname must be confirmed empty of TeamGuard installations before running `forge install`.

### Exact 6 Manifest Scopes & Consent (`aea3fb4`, major `3`)
1. `read:jira-work` — read projects, issues, links, history, permissions (`asUser()`).
2. `write:jira-work` — reversible `teamguard-deferral-candidate` label only in `DEVELOPMENT` + dispatch flag + single-issue scope + 13-check receipt + active lease (**OFF everywhere**).
3. `storage:app` — `governance` Custom Entity & KVS (jobs/assurance disabled).
4. `read:graph:issue:jira` — isolated Teamwork Graph pilot (`TGEXEC` only).
5. `read:graph:project:jira` — isolated Teamwork Graph pilot (`TGEXEC` only).
6. `read:page:confluence` — optional read-only Confluence evidence binding (`asUser()`, numeric space allowlist; triggers re-consent on upgrade from major `2`).

- **Additional manifest traits:** `egresses: []`, `requiresLicense: false`, `nodejs24.x`, `arm64`, `256 MB`, **`Runs on Atlassian` eligible**.
- **Plan limitations:** Free-plan Jira Cloud sites omit Rovo Chat and Rovo Studio MCP. The core Custom UI dashboard, Zero-History 3-minute Judge Experience, Scenario Lab, Recovery recommendations, Synthetic 24-release History demo, Decision Passport, and offline `king-verify` CLI work **without Rovo**.
- **Compatibility caveat:** `manifest.yml` has no `app.compatibility` block. Jira-only fresh install works cleanly; dual Jira+Confluence legacy connections trigger External OAuth MCP `-32014`.

---

## 3. Post-Approval Verification Checklist (Via `/browser`, All Runtime Flags OFF)

Once a target site and option are explicitly approved:
1. Installation & first launch (capture exact steps, elapsed time, consent prompt, any friction/errors).
2. Zero-history onboarding (`Onboarding` / `Welcome` → `Start the 3-minute evaluation`).
3. Three-minute Judge Experience (`SYNTHETIC SCENARIO OPEN`, updated capability ledger).
4. Scenario Lab analysis (`AT RISK · 40.1%`, 28 issues, 36 blocking links) & recovery recommendation (`40.1% → 77.1%`).
5. Receipt verification (Step 5 `Verify now` → `Verified`; Trust Center `king-verify` pointer).
6. Governance boundaries & disabled execution (`Live execution disabled`, env blocker, no `Revoke` button, audit `seq 0` `valid: true`).
7. Mobile (`390×844`) and desktop (`1440×900`) usability + theme spot-check.
8. Rovo availability & honest Free-plan limitation disclosure.

---

## 4. P19 UI Observations (Logged — Zero Source Changes Made)

| ID | Observation | Observed On | Severity | Impact / Workaround |
|---|---|---|---|---|
| **P19-1** | **Floating Judge dock overlap on desktop & mobile:** when minimized, the bottom-right floating Judge Experience dock pill (`Judge path 3/7` / `0/7 2:31`) overlaps the `History & accuracy` tab in `Decision Lab` at `1440×900` top scroll and the lower-right corner of the step 3 card on `390×844` mobile. | Dev `5.19.0` (`aea3fb4`), Staging `3.1.0` (`aea3fb4`) | Minor / Non-blocking | Tab remains keyboard-accessible (`ArrowRight` from `What-if`); scrolling clears card corner on mobile. Fix deferred (no source changes authorized). |
| **P19-2** | **Role-assignment controls clickable in prohibited environments:** inside `Multi-role policy and roles (Jira administrators)` → `Role assignments`, the form buttons (`Propose role grant`, `Review role grant`, `Revoke this account’s roles`) remain clickable in the UI even on Staging (non-`DEVELOPMENT`). | Staging `3.1.0` (`aea3fb4`) | Minor / Non-blocking | Server strictly enforces `DEVELOPMENT`-only + global Jira admin + two distinct admins (buttons were **not clicked** during acceptance). UI gating deferred (no source changes authorized). |

---

## 5. Option A Execution Result (`2026-12-22T03:04:10Z`) — **`BLOCKED` (STOPPED SAFELY)**

`forge site provision --non-interactive` was executed under explicit Option A approval (zero paid charges, zero installs performed):

```text
✔ You already have a demo site. Here are its details:
Site name: one-atlas-iytd
Site URL:  https://one-atlas-iytd.atlassian.net
Status:    active
Expires:   2027-03-04
```

- **Why STOPPED:** `one-atlas-iytd.atlassian.net` is **NOT** a fresh, unused, isolated site — it is the **existing Development site** carrying BOTH active Development major-`5` installations (`73db9d4e-012c-4c6a-b3c9-761b12438c13` Jira + `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` Confluence), live fixtures `TGEXEC-1`–`5` & `KTG-1`–`4`, and the `seq 21` governance audit chain.
- **Safety preserved:**
  - `forge site deactivate` was **NOT** run (would destroy the active Development site and fixtures).
  - `forge install` was **NOT** run.
  - Zero existing installations were substituted for fresh-site acceptance.
  - **Fresh-site installation remains `BLOCKED` (NOT `PASS`).**
- **Two concrete ways to unblock P02 (no paid plan required):**
  1. **Provide a separate free Atlassian Cloud site** (created under an independent/secondary account with zero TeamGuard installations) and approve installing **Staging `3.1.0` OFF (`aea3fb4`, 6 scopes)** via Forge CLI (`forge install --non-interactive -e staging --site <HOST> --product jira`), **or**
  2. **Approve Production promotion (`2.0.0` `641382b` → major `3` `aea3fb4`) + Distribution Sharing link**, then have an independent non-contributor site admin install it on a separate brand-new Jira Cloud site.

## 6. Exact Approval Required Before Any Future P02 Install

Please reply explicitly approving **both**:
1. **Verified unused target site:** provide an unused Jira Cloud hostname (e.g., `<site>.atlassian.net`) with zero TeamGuard installations (not `one-atlas-iytd`, `r-k-eesl`, or `king-teamguard-ai`).
2. **Option A or Option B:**
   - **Option A:** `forge install --non-interactive -e staging --site <HOST> --product jira` (Staging `3.1.0` OFF, `aea3fb4`, 6 scopes; Production untouched).
   - **Option B:** separate approval to promote Production (`2.0.0` → major `3` `aea3fb4` with `--approve MAJOR_VERSION_RULE`) and generate the external Distribution Sharing link.
