# Final Development Release Acceptance — Development `5.12.0` (`84f0655`)

**Date:** 21 December 2026
**Baseline HEAD:** `c040b2a` (`feature/project-superintelligence`, docs-only over source candidate `84f0655`)
**Verified Source Candidate:** `84f0655` (`Complete final unlocked multi-role governance security hardening`)
**Previous Hosted Development:** `5.11.0` (`87b2251`, `2026-12-21T03:22:35.103Z`)
**Current Hosted Development:** **`5.12.0`** (`84f0655`, `2026-12-21T05:38:06.599Z`, **OFF**)

> [!IMPORTANT]
> **Deployment Result: PASS — Development `5.12.0` (`84f0655`, OFF) deployed cleanly, `forge lint` passed (`No issues found.`), `Runs on Atlassian` eligible, `governance` entity indexes `ACTIVE`, `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` remain unset, and Staging/Production are unchanged.**
> **Read-Only Hosted Chrome Acceptance Result: PASS (with documented PARTIAL/N/A items and zero mutations) —** Verified live via authenticated `/browser` Chrome session (`ignoreCache: true`, `1280×800` + `390×844`) and confirmed via **`30 INFO / 0 WARN / 0 ERROR`** Forge logs (incl. 2 live `5.12.0` hourly `SCHEDULED_ASSURANCE_DISABLED` skips at `05:53:43Z` and `06:08:43Z`). **Multi-user write tests, policy/decision digest binding, and `Multi-role sign-off` panel remain pending separate approval** (no policy, role assignment, proposal, or approval record created).

## 1. Pre-Deploy Verification (PASS)

| Check | Result | Evidence |
|---|---|---|
| Clean repository | **PASS** | `git status -sb`: `## feature/project-superintelligence` (clean); `git status --ignored -s` showed only gitignored entries. |
| Exact source equivalence | **PASS** | `git diff --stat 84f0655 -- ':!docs'` and `git diff 84f0655 -- ':!docs'` are **empty**; `git diff --stat 0822244 -- ':!docs'` is **empty**. |
| Inactive writers | **PASS** | `docs/AGENT_HANDOVER.md` showed `Active writer: none` prior to acquisition. |
| Preservation check | **PASS** | `node docs/preservation/check.mjs`: `"status": "PASS"`, `"problems": []`, `194` sources checked, `30` source theorem statements, `26` published theorem records. |
| Prior full-release evidence (not repeated) | **PASS** | `.test-accel/evidence.json`: `full-release` `workers: 1`, `status: "PASS"`, `14/14` steps (`874,386 ms`, `2026-12-21T05:11:00.441Z`, `head: 08222444…`). Vitest `1,556/1,556`, Playwright `226/226`, ZKP `14/14`, four `npm audit`s `0` vulns, Lean `26` theorems, `4.18.0` receipts preserved (see [`final-local-verification-84f0655.md`](../../security-verification/final-local-verification-84f0655.md)). |
| Exclusive Active Writer ownership | **PASS** | Acquired in `docs/AGENT_HANDOVER.md` before deployment. |
| Pre-deploy Forge lint | **PASS** | `forge lint --environment development`: **`No issues found.`** *(Forge CLI `16.1.0`; `16.2.0` update notice only).* |
| Pre-deploy variables | **PASS** | `forge variables list -e development`: only `TEAMGUARD_GRAPH_PILOT_CLOUD_ID`, `TEAMGUARD_GRAPH_PILOT_PROJECT_ID`, `TEAMGUARD_GRAPH_PILOT_QUERY_KEY`. |

Source delta from previously hosted `5.11.0` (`87b2251`) to `84f0655` (`git diff --stat 87b2251 84f0655 -- ':!docs'`): `55 files changed, 1235 insertions(+), 327 deletions(-)` — multi-role governance hardening (`src/governance/multi-role-server.ts`, `src/jira-admin-page.js`, `src/release-status.js`, UI dossier/governance/API updates, integration tests) plus regenerated derived artifacts (`formalAssurance.generated.json`, `pqc/dist`, `z3/dist`, `verifier/dist`, current `verifier/samples`, `static/main-custom-ui/build/`). Exact **6** scopes, runtime (`nodejs24.x`, `arm64`, `256 MB`), no egress, and locked `governance` entity schema unchanged in `manifest.yml`.

## 2. Development-Only Deployment & CLI Verification (PASS)

Executed from app root `<local-home>/Desktop/KING-TeamGuard-AI/KING-TeamGuard-AI-2` with `forge deploy --non-interactive -e development` (exit `0`, duration `1m19s`):

- `Running forge lint... No issues found.`
- `Deployed KING-TeamGuard-AI-2 to the development environment.`
- **`The version of your app [5.12.0] that was just deployed to [development] is eligible for the Runs on Atlassian program.`**

### Post-Deploy Forge CLI Read-Only Verification

| Check | Status | Exact Result |
|---|---|---|
| `forge deploy list -e development --non-interactive` | **PASS** | Top entry: `2026-12-21T05:37:30.707Z`, `default`, major version **`5`**, `Success`, `Active (expires 2027-03-21)` (prior entry `2026-12-21T03:21:58.319Z` superseded). |
| `forge environments list --non-interactive` | **PASS** | `development`: **`2026-12-21T05:38:06.599Z`** (`5.12.0`); `staging`: `2026-12-20T01:29:26.596Z` (unchanged); `production`: `2026-12-20T01:56:26.864Z` (unchanged). |
| `forge install list --non-interactive` | **PASS** | All 4 installations unchanged & `Up-to-date`: Dev Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` (v5), Dev Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` (v5), Staging Jira `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` (v2), Production Jira `028a0eac-8fdb-4109-af55-cebdc5a14d19` (v2). |
| `forge variables list -e development` | **PASS** | Only the 3 `TEAMGUARD_GRAPH_PILOT_*` variables. **`TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` remain unset (absent).** |
| `forge storage entities indexes list -e development` | **PASS** | `governance`: `by-tenant-type-sequence` (`tenantId, recordType`, range `sequence`) **`ACTIVE`**; `by-key (default)` **`ACTIVE`**. |
| `forge logs -e development --since 30m --limit 50` | **PASS** *(no traffic yet)* | Empty (0 errors; no `5.12.0` UI invocations or hourly trigger firing yet since `05:38:06Z`). |
| `forge logs -e development --since 3h --limit 50` (pre-browser) | **PASS** | **`24 INFO / 0 WARN / 0 ERROR`**. Confirms prior `5.9.0` tick (`02:53:44.373Z`), `5.11.0` opt-in disable (`03:24:13.235Z`, `revision: 2`), `5.11.0` read-only history checks, and **5 consecutive fail-closed `scheduled_assurance_tick_skipped` / `SCHEDULED_ASSURANCE_DISABLED` events** (`03:08:43Z`, `03:53:42Z`, `04:08:43Z`, `04:53:43Z`, `05:08:43Z`). |
| `forge logs -e development --since 45m --limit 100` (post-browser) | **PASS** | **`30 INFO / 0 WARN / 0 ERROR`**. Confirms **2 live `5.12.0` hourly fail-closed skips** (`05:53:43.053Z`, `06:08:43.191Z`), `TGEXEC` `decision_analysis` (`1,000` MC, `phase3bState: complete`, `359–803 ms`), `confluence_discovery_completed` (`scannedIssues: 4`, `candidateCount: 0`), `confluence_evidence_read` (`7176193` / `2523144` v2), `history_status` / `history_analysis` (`withheld`), and Rovo `release_status_envelope` (`orgId`, `unknownFieldCount: 0`). |

## 3. Targeted Read-Only Hosted Chrome Acceptance (`5.12.0`, `84f0655`, OFF)

Executed via authenticated `/browser` Chrome subagent (`ignoreCache: true`, `https://one-atlas-iytd.atlassian.net/jira/apps/a8565ed0-6897-4be6-8e19-860b24c956a7/176974b9-2f5e-405f-beab-f6e44a36e3b6`). **Zero mutations performed.** Browser recording artifact: `<local-home>/.gemini/antigravity-cli/brain/a8ffebe4-baf5-43c4-b9c4-407dcba40da7/recording.mp4` (not committed to git).

| # | Priority / Check | `5.12.0` Status | Actual Observed Evidence |
|---:|---|---|---|
| 1 | Initial load & live mode | **PASS** | `LIVE JIRA DATA`, `27` projects, `Background analysis: Off`, `Execution disabled`, no login/CAPTCHA/unexpected banner. *(No UI badge shows Forge version `5.12.0`; confirmed via Forge CLI.)* |
| 2 | Receipt integrity & `TGEXEC` forecast | **PASS** | `TGEXEC` (`4` issues, `2` edges, `seed: 314159`, `deadline: 2027-02-15`, `runCount: 1000`): P50/P80/P95 **`6.00 d`**, **`100.0%`**, `TGEXEC-1 → TGEXEC-2 → TGEXEC-4`, **`Receipt verified`** (`capturedAt: 2026-12-21T05:59:01.866Z`, `graphSnapshotSha256: 97360c5e…`, `mathematicalResultHash: 71c63c47…`, `cpm.inputHash: 500db23e…`, `monteCarlo.resultHash: bc3f13af…`, `engineVersion: king-quant-3b.1.0.1`). |
| 3 | Decision Immune & Continuous Assurance | **PARTIAL** | Initially `healthy` (`Recheck receipt now` enabled). Clicked `Recheck receipt now` once: **exact 2 `decision_analysis` calls** succeeded (`05:59:03.165Z` `440 ms`, `05:59:04.706Z` `359 ms`, `phase3bState: complete`). UI subsequently transitioned to `revalidation required` (`"Recheck after elapsed time, inactivity or reconnection."`) and disabled the button while receipt stayed `Receipt verified` — matches conservative lease/focus/visibility invalidation in `DecisionImmune.tsx:98-116`. |
| 4 | Scheduled Assurance OFF status | **PASS** | `Check status`: **`Platform gate: OFF · Tenant opt-in: OFF (revision 2) · Lease active: No · Execution authorized: No · Projects: TGEXEC · Mode: sealed-snapshot-only · Live drift checked: No · Watches: 2`** (`1f32d713…` `cancelled gen 2`, `8a96d6df…` `withdrawn gen 1 STALE_BASELINE`). Both `05:53:43.053Z` and `06:08:43.191Z` hourly triggers logged `SCHEDULED_ASSURANCE_DISABLED` on `5.12.0`. |
| 5 | Multi-role governance UI & server-side authorization (read-only) | **PASS** *(write/multi-user checks pending approval)* | `Multi-role policy and roles (Jira administrators)` displayed self-grant/server-verified notice, controls, and **`"No multi-role policy is configured for this site."`**. `Verify audit integrity`: **valid, complete, Sequence `14`**, `headHash: d57f35b73c5e…`. `Verify multi-role audit chain`: **verified (`0 events`)**. No existing proposal or recovery plan visible (`Multi-role sign-off (server-verified)` not inspectable without creating one). |
| 5b | Decision & policy digest binding (live write flow) | **DEFERRED** *(post-submission)* | Feasibility audit confirmed `role-policy` has no delete/restore resolver (`setPolicy` cannot revert to `null`), and accepted recommendation defers both `disableMultiRolePolicy` and live two-approver policy-write testing (`engineering_reviewer` + `security_reviewer`) until after submission. Development `one-atlas-iytd` remains policy-free (`0` multi-role audit events). Local hardening verified in `final-local-verification-84f0655.md`. |
| 6a | Unified Release Dossier (`TGEXEC`) | **PASS** | Real `discoverConfluenceRemoteLinks` executed (`06:00:55.262Z`, `scannedIssues: 4`, `candidateCount: 0`). Verdict: **`PARTIAL_UNVERIFIED`**, digest **`8d97c67c6db58ef7…`**, **`Execution authorized: No`**, Governance `Audit chain verified (0 events); no policy configured`, Rovo/MCP parity **`7957db131cba…`** (`PARTIAL_UNVERIFIED`). |
| 6b | Confluence discovery & Dossier (`TD`) | **PARTIAL** | Explicit read of page **`7176193` v2** (space **`2523144`**): **`[VERIFIED] Confluence evidence`**, SHA-256 **`9a4063d2f396…`** (`06:04:04.460Z`, `Execution authorized: No`; no untrusted-title warning displayed because page title is omitted). Auto-discovery on `TD` without running a Jira forecast hit the stale fallback copy (`UnifiedReleaseDossier.tsx:134` / `confluence-discovery.ts:222`). |
| 7 | Historical forecasting & synthetic calibration disclosure | **PASS** | `TGEXEC` `History & accuracy`: `0` usable finished issues (`>=20` needed), `0 of 0 releases` (`withheld`), `"Scope is growing: 4 issues were created and 0 finished in the last 26 weeks."`. Scenario Lab displayed **`SYNTHETIC SCENARIO` / `"No figure on this page comes from Jira."`** with live ledger/execution hidden, then returned cleanly to `LIVE JIRA DATA`. *(Note: `FAC` `503 d` stale abstention was observed pre-reload only and not re-run post-reload.)* |
| 8 | Rovo / MCP smoke check (`get-release-status`) | **PASS** *(caveat)* | Ask Rovo invoked `Get authoritative release status` on `TGEXEC` (`seed: 314159`, `deadline: 2027-02-15T00:00:00Z`): **`PARTIAL_UNVERIFIED`**, **`semanticDigest: c9c412544e5e533411c5efa931d0e856c8ec144720b0c77c1def4db833ab2121`** (exact match to prior `5.3.0`/`5.4.0`), **`executionAuthorized: false`**, `Error: None reported.` Forge log confirmed `orgId` envelope (`unknownFieldCount: 0`). *(Different digest vs Dossier `7957db131cba…` is expected: `T00:00:00Z` vs `<input type="date">` `T23:59:59.000Z`. Caveat: duplicate `TeamGuard Decision Agent` entries without env labels in Ask Rovo switcher. External OAuth MCP remains deferred at `-32014`.)* |
| 9a | Console errors & regression indicators | **PASS** | **`0` TeamGuard JS/runtime errors**. `1` transient `useInvokeExtensionRelayMutation` `ERR_TIMED_OUT` pair on initial `FAC → TGEXEC` switch recovered cleanly on Retry (`200`). Remaining messages were Atlassian host 404s (3 user-preference endpoints), ad-blocker (`ERR_BLOCKED_BY_CLIENT`), and Jira deprecation noise. |
| 9b | Responsive layout (`390×844` → `1280×800`) | **PASS** *(visual)* | Screenshots at `390×844` (`steps/438`, `462`, `477`) confirm visible `TGEXEC` header key, clean wrapping, and no visible overflow/clipping across Overview, Scheduled Assurance, and Governance & Execution. Restored `1280×800`. *(Programmatic `evaluate_script` `scrollWidth` check skipped due to MCP permission prompt timeout; not retried/circumvented.)* |

### Manual 3-Account Hosted Checks (User-Reported, Post-`60ebd4e`)

Recorded strictly as **manual user-reported hosted evidence** on Development `5.12.0` (`84f0655`, `one-atlas-iytd`; distinct from automated/agent-observed checks above):

| Check | Status | User-Reported Result |
|---|---|---|
| Three authenticated Atlassian test accounts across Safari, Chrome, and Vivo Browser | **PASS** *(manual)* | All three accounts accessed TeamGuard on `one-atlas-iytd`. |
| Global administrator multi-role audit check | **PASS** *(manual)* | Multi-role audit chain verified with **`0 events`**. |
| Non-administrator authorization refusal | **PASS** *(manual)* | Non-admin received **`TENANT_ADMIN_REQUIRED`** rejection. |
| `TGEXEC` access & baseline state | **PASS** *(manual)* | `TGEXEC` access confirmed; **Execution disabled**; **no existing multi-role policy**. |

### Governance Policy Lifecycle Audit & Deferral Decision

Read-only code audit confirmed:
- **No safe removal/restoration exists** in `84f0655` (`5.12.0`): `setPolicy` rejects empty `requiredRoles` (`INVALID_POLICY`), requires `minDistinctApprovers >= 1`, and strictly increments `revision`; no delete resolver exists for `role-policy`, `role-assignment`, `role-approvals`, `role-event`/`role-head`, `plan`, or `proposal` (the sole `.delete()` in `src/governance/forge-adapters.ts:244` deletes only the temporary `validation:<tenantKey>:<uuid>` probe record).
- **Minimal tombstone `disableMultiRolePolicy` feasibility:** technically feasible as a `DEVELOPMENT`-only monotonic tombstone (`active: false`, `revision + 1`, global `ADMINISTER`, `expectedRevision`, `expectedPolicyDigest`, `confirmDisable: true`, `idempotencyKey`, `ROLE_POLICY_DISABLED` audit event, legacy `active === undefined` treated as active, updated checks across `jira-admin-page.js`, `MultiRoleAdmin.tsx`, `MultiRoleApprovals.tsx`, `UnifiedReleaseDossier.tsx`), but **still leaves permanent tombstone + append-only audit records** and requires full derived-artifact regeneration + fresh `full-release` + `5.13.0` redeploy. *(Rollback caution if ever added later: never roll back directly to `84f0655` after writing an `active: false` tombstone, because `84f0655` would not recognize `active: false`.)*
- **Decision accepted:** **DEFER** both `disableMultiRolePolicy` and live two-approver (`engineering_reviewer` + `security_reviewer`) policy-write testing until after the December 22, 2026, 18:00 IST submission. Preserve **`84f0655`**, **Development `5.12.0` (OFF)**, and keep **`one-atlas-iytd` policy-free** (`role-policy = null`, `0` multi-role audit events, execution disabled).

### Final Read-Only Hosted Acceptance — Studio Native MCP, 4 Themes, Safari & Onboarding (`fa3fbe1` → `84f0655` / `5.12.0`)

| Area | Status | Evidence |
|---|---|---|
| **Rovo Studio native MCP (`TGEXEC`)** | **PASS** | `Untitled Agent` (private unpublished draft — **not edited, saved, or published**), tool `Get authoritative release status (development)`, `5.03 s`, req `b847a13a-a7be-4c41-af73-5f8d61e60cd8`: `PARTIAL_UNVERIFIED`, **`semanticDigest: c9c412544e5e533411c5efa931d0e856c8ec144720b0c77c1def4db833ab2121`**, **`executionAuthorized: false`**, `jira.status: verified` (`4` issues, `2` edges), `governance: policyConfigured=false, auditVerified=true, auditSequence=0`, `history: insufficient-evidence`, `Error: None`. |
| **Rovo Studio native MCP (`TD` + Confluence)** | **PASS** | Same untouched draft, `projectKey: "TD"`, `confluencePageId: "7176193"`, `allowedSpaceIdsCsv: "2523144"`, `2.36 s`, req `9fcf506f-88a1-4506-8297-527cacd1cfb4`: `PARTIAL_UNVERIFIED`, **`confluence.status: verified`** (`v2`, `contentSha256: 9a4063d2f396f8cae384c2b1a9d2355fbd2c203ef73b469f83175b463eeea644`), **`executionAuthorized: false`**, `Error: None`. |
| **Forge logs (Studio MCP)** | **PASS** | `--since 20m --limit 50`: **`8 INFO / 0 WARN / 0 ERROR`**, both `release_status_envelope` events (`orgId`, `unknownFieldCount: 0`); `TEAMGUARD_ANALYSIS_JOBS` & `TEAMGUARD_SCHEDULED_ASSURANCE` remain **unset**. |
| **Existing themes (4/4)** | **PASS** | Chrome `5.12.0` (`Settings → Appearance`): `Professional Light`, `Obsidian Dark`, `Midnight Navy`, `High Contrast` all crisp contrast/no clipping; restored `Professional Light`. **`0` TeamGuard JS/runtime console errors** (50 host/extension noise entries only). |
| **Current & historical receipts** | **PASS** *(reused)* | Live `5.12.0` `TGEXEC` Math Receipt verified (`97360c5e…` / `71c63c47…`, `60ebd4e`); offline `4.18.0` (`b054208e…`, `INTACT`, all 8 fixture SHA-256 unchanged) and current ML-DSA-65 (`cf3a46f9…`, `TRUSTED_SIGNER_VERIFIED`, bit-flip rejected) verified locally (`final-local-verification-84f0655.md`). |
| **Core analysis, Dossier, Confluence & responsive layout** | **PASS / PARTIAL** *(reused)* | Reused `60ebd4e`: `TGEXEC` `6.00 d` / `100.0%` (`1,000` MC), Dossier `8d97c67c…` (`PARTIAL_UNVERIFIED`, `Execution authorized: No`), explicit `TD` `7176193` v2 (`9a4063d2…`), `390×844` visual clean *(stale `TD` auto-discovery fallback copy when no Jira forecast is run; programmatic `scrollWidth` skipped due to MCP timeout)*. |
| **Safari full acceptance** | **BLOCKED** *(manual)* | Chrome DevTools MCP cannot drive native Safari. User already confirmed Safari login & access (`fa3fbe1`); complete the 6-step manual Safari pass (load `TGEXEC`, forecast + receipt, Dossier, `390` px narrow check, `Professional Light`/`Obsidian Dark`, check Web Inspector console for TeamGuard errors). |
| **Independent judge install & onboarding readiness** | **PARTIAL** *(code/arch ready; fresh install not yet run)* | **Ready:** `Runs on Atlassian` eligible, `forge lint` clean, zero-setup synthetic Scenario Lab, safe empty/unestimated Jira handling, `DEVELOPMENT`-only write isolation, offline `king-verify`. **Gaps/caveats:** active `manifest.yml` has no `app.compatibility` block (fresh install expects Jira+Confluence scope consent); Staging (`2.1.0`) & Production (`2.0.0`) remain on `641382b` (major-version re-consent needed for `read:page:confluence`); Rovo/MCP unavailable on Free plan sites; external OAuth MCP deferred (`-32014`); no in-UI app-version badge; `ENGS` page `7176193` v2 turns stale past 168 h on **27 Dec 2026 ~23:11 UTC**. |

### Open / Non-Blocking Observations from `5.12.0` Hosted Acceptance

1. **Stale fallback copy on `TD` without Jira forecast:** `UnifiedReleaseDossier.tsx:134` falls through to `DISABLED_REMOTE_LINK_DISCOVERY` (`confluence-discovery.ts:222`) when `analysis?.evidence?.issues?.length` is absent, printing the outdated approval message instead of prompting the user to run a Jira forecast first.
2. **Duplicate Ask Rovo entries:** two `TeamGuard Decision Agent` (and two `TeamGuard Advisor`) entries appear in Jira's Ask Rovo switcher without environment tags.
3. **No UI app-version badge:** `5.12.0` is verified via Forge CLI rather than an in-UI label.
4. **Transient network timeout:** initial `FAC → TGEXEC` switch hit 2× `ERR_TIMED_OUT` on `useInvokeExtensionRelayMutation`; recovered cleanly on Retry.
5. **Minor pre-existing items retained:** `src/scheduled-assurance.js:394` integer age rounding (`0 h old` vs `0.05 h` limit) still visible on Watch `8a96d6df…`; `DecisionImmune` Check 3 `revalidation-required` after timer/focus invalidation behaves per `DecisionImmune.tsx:98-116`.
6. **External OAuth MCP:** remains **deferred** at Atlassian gateway error `-32014`.

## 4. Exact Prerequisites for Independent Multi-User Governance Testing

Verified directly from `src/governance/multi-role-server.ts`, `src/jira-admin-page.js`, `static/main-custom-ui/src/governance/MultiRoleAdmin.tsx`, and `static/main-custom-ui/src/governance/MultiRoleApprovals.tsx`:

### A. Accounts & Jira Permissions Required

| Scenario | Minimum Distinct Atlassian Accounts | Required Permissions on `one-atlas-iytd` |
|---|---|---|
| Minimal 1-role sign-off (`minDistinctApprovers: 1`) | **2 accounts** (Account A + Account B) | **Account A:** global Jira `ADMINISTER` (creates policy, assigns role to B, proposes plan/governance decision). **Account B:** `BROWSE_PROJECTS` on target project (receives role from A, approves B's own role). |
| Full 2-role separation (`minDistinctApprovers: 2`, `allowMultiRolePerActor: false`) | **3 accounts** (Admin A + User B + User C) | **Admin A:** global `ADMINISTER` (proposer + policy/role admin; cannot self-grant or self-approve). **User B:** non-admin + `BROWSE_PROJECTS` (assigned Role 1, tests `TENANT_ADMIN_REQUIRED` refusal on policy/role writes). **User C:** non-admin (or `ADMINISTER_PROJECTS`-only project admin) + `BROWSE_PROJECTS` (assigned Role 2; tests project-admin refusal against global `ADMINISTER`). |
| Testing an admin approving a role granted by someone else | **+1 additional global admin** (Admin A2) | Because `SELF_ROLE_GRANT_CONFLICT` blocks `grantedBy === accountId` and `isAssignmentIntegrityValid()` enforces that on read, Admin A2 must grant the role to Admin A (and Admin A cannot be the proposal's `proposedBy`). |

### B. Exact Platform / Code Constraints to Know Before Creating Records

1. **Tenant-wide policy (`role-policy`):** applies site-wide across all projects on `one-atlas-iytd` once created; while configured, `executeGovernanceProposal` and `approveRecoveryPlan` call `multiRoleGovernance.requireAuthorized(..., { expectedBindingDigest: confirmationDigest })` and refuse unless `AUTHORIZED`.
2. **Self-grant & self-approval guards:** `assignRole` refuses `targetAccountId === actor.accountId` (`SELF_ROLE_GRANT_CONFLICT`); `recordApproval` refuses `actor.accountId === facts.proposedBy` (`SELF_APPROVAL_NOT_ALLOWED`).
3. **No assignment list or delete resolvers:** `MultiRoleAdmin.tsx` explicitly notes the server has no `listAssignments` resolver (session-local only — record each account ID and `revision` carefully!). Revocation appends a new revision (`active: false`) rather than deleting.
4. **Append-only audit chain:** `role-event` / `role-head` and `role-approvals` entries persist in the locked `governance` entity (zero delete/reset resolver). Only create them in a separately approved acceptance run.
5. **No `conflictGroups` UI control:** `MultiRoleAdmin.tsx` does not expose `conflictGroups` inputs (UI calls `setMultiRolePolicy` without `conflictGroups`, defaulting to `[]`); exercising `CONFLICT_GROUP_VIOLATION` live requires either a policy created with `conflictGroups` or remains local-test only.
6. **Direct plan lookup & `BROWSE_PROJECTS`:** `multiRoleSubject('plan', planId)` checks `BROWSE_PROJECTS` on every project in the plan before `assertPlanIntegrity()`, returning non-probing `NOT_FOUND` for unauthorized accounts.
7. **Target project & fixture safety:** use an isolated project or newly proposed record (never alter live `TGEXEC-1`–`TGEXEC-4` or Confluence fixtures `7176193` / `TD-1` without explicit approval).
8. **Allowed approval roles (exact 5):** `engineering_reviewer`, `security_reviewer`, `qa_reviewer`, `release_manager`, `executive_approver`. TTL bounds: `1–168 h` (default `24 h`).
9. **Approval required before any writes:** **separate explicit user approval** is required before creating any test policy, role assignment, proposal/plan, or approval record on Development `one-atlas-iytd`.

## 5. Remaining Limitations & Preserved Deferrals

- **Unexercised hosted multi-role write flows (deferred post-submission; covered locally):** live policy creation, role assignment, two-approver quorum (`engineering_reviewer` + `security_reviewer`), decision/policy digest binding, `POLICY_VERSION_MISMATCH` invalidation on policy change, duplicate standing approval refusal, self-grant/self-approval refusal, revocation, and project-admin-only (`ADMINISTER_PROJECTS`) refusal remain **unverified on hosted Jira** (`confluence-and-multirole` 18/18 & `multirole-gate` 11/11 cover them locally).
- **Unresolved & explicitly deferred:** **cross-service TOCTOU** between `multiRoleRepository` and byte-locked `core.ts` / `plan-approvals.ts` is **NOT fixed** (fail-closed gating and `executionAuthorized: false` retained across all 4 `src/release-status.js` return paths).
- **Deferred capabilities:** `disableMultiRolePolicy` tombstone lifecycle, live two-approver policy-write testing, `15,000` Monte Carlo iterations (kept at **`1,000`**), unattended `asApp()` live monitoring, autonomous self-upgradation, and external OAuth MCP (`-32014`).
- **Evidence limits:** `84f0655` historical calibration evidence is **`SYNTHETIC TEST DATASET — NOT LIVE JIRA ACCURACY`**; live Jira positive calibration remains unverified. `zkp/` remains an isolated, non-wired prototype.
- **Unchanged minor notes:** `approve`→`revoke` cycling (32×) can reach `maxApprovals: 64`; `keyPart` stays UTF-8 hex; admin audit events log static `policyVersion` on non-approval records; `src/scheduled-assurance.js:394` integer age rounding; minor `MOBL` wording discrepancy; stale `discoverConfluenceRemoteLinks` approval copy in `UnifiedReleaseDossier.tsx`; `AGENTS.md` "five" vs actual 6 scopes in `manifest.yml`.

## 6. Release Status & Post-Submission Follow-Up

1. **Frozen submission candidate preserved:** **`84f0655`** running on **Development `5.12.0` (OFF)** with read-only Chrome acceptance (`30 INFO / 0 WARN / 0 ERROR`, 2 live `SCHEDULED_ASSURANCE_DISABLED` skips, `0` TeamGuard JS errors) and manual 3-account admin/non-admin checks (`0` events, `TENANT_ADMIN_REQUIRED`, `TGEXEC` access, execution disabled, no policy) complete.
2. **Development tenant kept policy-free** (`role-policy = null`, `0` multi-role audit events); **zero source changes, deployments, or storage mutations** authorized before submission.
3. **Post-submission follow-ups (separate approval required):** implement `DEVELOPMENT`-only tombstone `disableMultiRolePolicy` (with full derived-artifact regen + `full-release` + `5.13.0` deploy), then run the 3-browser `engineering_reviewer` + `security_reviewer` acceptance test; optionally address the stale `TD` fallback copy (`confluence-discovery.ts:222`). **Do NOT deploy to Staging or Production without separate explicit approval** and keep `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` unset.

**Rollback reference (not executed):** prior Development deployment was `5.11.0` (`87b2251`, `2026-12-21T03:21:58.319Z`).
