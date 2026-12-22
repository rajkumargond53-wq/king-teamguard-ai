# Development `5.13.0` Deploy & Read-Only Hosted Verification (`fdcb11c`)

- **Date:** 2026-12-21
- **Source commit:** `fdcb11c935f9bfc5437dafcbb70106639f395d5b` (`feature/project-superintelligence`)
- **App ID:** `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`
- **Target environment:** **`DEVELOPMENT` only** (`176974b9-2f5e-405f-beab-f6e44a36e3b6`)
- **Deployed version:** **`5.13.0`** (deployed `2026-12-21T12:23:01.744Z`, **`Runs on Atlassian` eligible**)
- **Scope:** Development deploy + read-only verification only. Zero source changes, zero repeated `full-release` runs, zero policies/roles/approvals created, zero storage diagnostics executed, zero execution activation, zero Staging/Production changes, no `git push`.

## 1. Pre-Deployment Verification

| Check | Result | Evidence |
|---|---|---|
| Clean source tree at `fdcb11c` | **PASS** | `git status -sb` clean on `feature/project-superintelligence`; `HEAD = fdcb11c`. |
| Valid `14/14` release evidence | **PASS (tree-matched)** | `.test-accel/evidence.json`: `full-release`, `14/14` `exit: 0`, `0` skipped, `886,087 ms`, recorded `2026-12-21T12:08:38.617Z`. `run.mjs status` notes `HEAD changed (12ef2e5 -> fdcb11c)` because the suite ran on the exact working tree immediately before committing `fdcb11c`; `find src static/main-custom-ui/src static/main-custom-ui/e2e -newer .test-accel/evidence.json -type f` returned **0 files**. |
| Target installation & environment | **PASS** | Development `one-atlas-iytd.atlassian.net`: Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` (v5 `Up-to-date`), Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` (v5 `Up-to-date`). Staging (`b62452f8-…`, v3) & Production (`028a0eac-…`, v2) untouched. |
| OFF flags on `development` | **PASS** | `forge variables list -e development` returned **only** the 3 `TEAMGUARD_GRAPH_PILOT_*` vars (`CLOUD_ID`, `PROJECT_ID=10235`, `QUERY_KEY`). `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_SCHEDULED_ASSURANCE`, and `TEAMGUARD_ANALYSIS_JOBS` are all **unset (OFF)**. |
| `forge lint --environment development` | **PASS** | `No issues found.` (CLI `16.1.0`; notice shown for `16.2.0`). |
| Pre-deploy logs (`--since 2h`) | **PASS** | `4 INFO / 0 WARN / 0 ERROR` — all `SCHEDULED_ASSURANCE_DISABLED` skips (`10:53:45Z`, `11:08:44Z`, `11:53:43Z`, `12:08:43Z`). |
| No active execution lease (prior baseline) | **PASS (prior `5.12.0` read-only baseline)** | Last hosted `5.12.0` acceptance recorded `executionAuthorized: false`, `policyConfigured: false`, `role-policy = null`, `0` multi-role events. Must be re-confirmed read-only in a `5.13.0` authenticated browser pass (below). |
| Storage compatibility & rollback rules reviewed | **PASS** | `STORAGE_DIAGNOSTIC_VERSION = 'forge-storage-diagnostic-1.1.0'`, `STORAGE_IMPLEMENTATION_VERSION = 'forge-custom-entity-cas-2.0.0'`, `STORAGE_COMPATIBILITY_VERSION = 2`. Before any rollback to `84f0655`, run `revokeGovernanceSandboxExecution`, confirm zero `dispatch-owner` records remain, and keep `TEAMGUARD_FENCED_DISPATCH` unset. Legacy `84f0655` cannot retroactively enforce `1.1.0` / `2.0.0` or `compat: 2`. |

## 2. Deployment & Post-Deploy CLI Verification

- **`forge deploy --non-interactive -e development`:** **PASS** (`1m28s`, exit `0`, lint `No issues found.`).
- **Active version & eligibility:** **`5.13.0`**, deployed **`2026-12-21T12:23:01.744Z`**, **`Runs on Atlassian` eligible**.
- **Custom Entity indexes (`governance`):** `by-tenant-type-sequence` **`ACTIVE`**, `by-key (default)` **`ACTIVE`**.
- **Installations (unchanged, no re-consent needed):**
  - `development` Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` — v5 `Up-to-date`
  - `development` Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` — v5 `Up-to-date`
  - `staging` Jira `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` — v3 `Up-to-date` (`2026-12-21T08:47:53.397Z`, untouched)
  - `production` Jira `028a0eac-8fdb-4109-af55-cebdc5a14d19` — v2 `Up-to-date` (`2026-12-20T01:56:26.864Z`, untouched)
- **Variables (`development`):** unchanged (only 3 `TEAMGUARD_GRAPH_PILOT_*` vars; all 3 OFF flags remain unset).
- **Forge logs (`--since 30m --limit 100`):** **`2 INFO / 0 WARN / 0 ERROR`** (`11:53:43.042Z`, `12:08:43.701Z`, both `SCHEDULED_ASSURANCE_DISABLED`). Zero post-deploy `5.13.0` runtime invocations yet.

## 3. Read-Only Hosted Functional Verification Status (`5.13.0`, `/browser`)

Authenticated browser session: `[redacted-admin-a]` (`accountId: 712020:fc0be0dc-bf62-43ce-a6d9-d158113a101d`, confirmed global Jira admin) on `one-atlas-iytd.atlassian.net` (`tenantId: 6506aab8-f03d-4fc6-bc6d-b1bd138cfc64`, Jira install `73db9d4e-012c-4c6a-b3c9-761b12438c13`, env `176974b9-2f5e-405f-beab-f6e44a36e3b6`).

| Check on `5.13.0` | Status | Verbatim Evidence |
|---|---|---|
| Deployment, `Runs on Atlassian`, indexes, OFF vars | **PASS** | Verified via Forge CLI above (`development` vars unchanged; all 3 OFF flags unset). |
| Global page load & TeamGuard JS errors | **PASS** | Loaded cleanly (cache-bypassed reload); **0** TeamGuard JS errors/warnings (`31` total console entries are Jira host / statsig / adblocker noise). |
| Core analysis & current math receipt (`TGEXEC`) | **PASS** | `LIVE JIRA DATA` (`27` projects), `Background analysis: Off`. `TGEXEC` (4 issues, 2 edges, seed `314159`, `deadline: null`, `1,000` MC): **P50/P80/P95 = `6.00 d`**, `Receipt verified`, snapshot `97360c5e6164ae824a5e1bdcaa2297d77fb2a7acda9ad2f06c37da2091735542`, receipt `f549d84d5ff8bef4fdbb38f959082625e817803296967a8dc96e060f37d49330`, input `4f296f23328180dd750b816480f839c1dd9917bb14174c090507011976fad5df`, MC result `6dbae51a2dd83cea08830b44ee9c9cc16e958a452fc82003f085736559041e74`. |
| Trust Center, tamper lab & Scenario Lab disclosures | **PASS** | Offline verifier (`king-verify.mjs` / `.html`), integrity-digest disclosure, and `SYNTHETIC SCENARIO` banner (`Regional payments launch`, live ledger/execution controls hidden). Historical `4.18.0/passport-valid.json` upload was not re-run inside the hosted browser (verified offline locally at `fdcb11c`). |
| Governance capability flags & policy-free baseline | **PASS** | `Live execution disabled`, `Jira write permission: Not authorized`, `Durable storage: Not verified` (pre-diagnostic), `Rollback: Disabled`. Policy-free: `"No multi-role policy is configured for this site. The existing approval rules apply unchanged."` **5.13.0 Phase 1/2 UI live:** `"Propose role grant"`, `"Review role grant"`, and unavoidable two-colluding-global-admins trust-assumption disclosure all visible. |
| Governance & multi-role audit checks (read-only) | **PASS** | Decision ledger: `Audit chain verified`, `valid: true`, `complete: true`, `sequence: 14`, `headHash: d57f35b73c5e1bc7e4e2fbd16870d2d289eacedd63d92431c555d72159802728`. Multi-role ledger: `Multi-role audit: verified`, **`0` events** (`000000000000…`). |
| Scheduled Assurance status (read-only) | **PASS** | `Platform gate: OFF · Tenant opt-in: OFF (revision 2) · Lease active: No · Execution authorized: No · Watches: 2` (`1 cancelled gen 2`, `1 withdrawn gen 1 STALE_BASELINE`). |
| Unified Release Dossier (`TGEXEC`, read-only) | **PASS** | `PARTIAL_UNVERIFIED` (`907e013b8c58c703…`, server parity `60eb9253263f…`), **`Execution authorized: No`**. |
| Existing Rovo / Studio MCP smoke on `5.13.0` | **NOT RE-RUN** | Prior `5.12.0` Studio native MCP smoke (`c9c41254…`, `9a4063d2…`) remains prior-version evidence. |
| Staging `3.0.0` & Production `2.0.0` unchanged | **PASS** | Verified via `forge environments list` & `forge install list`. |

## 3b. Live 13-Check Forge Storage Diagnostic — **PASS** (`1` Run, Execution Remained Disabled)

Executed **exactly once** via `"Run live storage self-check"` (`beginGovernanceStorageDiagnostic` → `completeGovernanceStorageDiagnostic`) as verified global Jira admin `712020:fc0be0dc-bf62-43ce-a6d9-d158113a101d`. **No execution lease was created and `"Authorize sandbox execution"` was NOT clicked.**

- **Receipt ID:** `1b2038cf-44c8-4cf5-8c08-339db3ca05bc`
- **Versions:** `diagnosticVersion: forge-storage-diagnostic-1.1.0`, `storageImplementationVersion: forge-custom-entity-cas-2.0.0`
- **Status / cleanup:** `verified`, **`cleanupVerified: true`**
- **Timestamps:** `completedAt: 2026-12-21T12:32:45.629Z`, `expiresAt: 2026-12-21T12:47:45.629Z` (15-min receipt expiry)
- **Latency:** `invocation1ElapsedMs: 1685.03 ms` + `resolverElapsedMs: 446.49 ms` (separate invocations), `elapsedMs: 1704`
- **Integrity digest (unsigned SHA-256):** `2c7b40883bce36794dbaff04efb1b0986da01b52544248bbf9c3908a3942297d`
- **All 13/13 checks `passed` on live Forge Custom Entity storage:** `writeReadIntegrity`, `conditionalWrite`, `conditionalRejection`, `atomicity`, `failClosed`, `concurrentConflict`, `duplicateReplayRejection`, **`checkPresentMatch`**, **`checkAbsentNotExists`**, **`checkStaleRejection`**, **`checkCompoundCondition`**, **`conditionalDeleteRejection`**, `auditSequenceAndHashChain`.
- **Server-side Forge logs (`--since 20m --limit 100`, `11 INFO / 0 WARN / 0 ERROR`):**
  - `12:32:44.752Z` (`a17f11f1-658d-4132-ac2e-ca906a4519df`): `{"event":"governance_storage_diagnostic_started","checks":13}`
  - `12:32:45.723Z` (`50240ef0-7418-4f4c-8920-8910ab441fcb`): `{"event":"governance_storage_diagnostic_completed","status":"verified","cleanupVerified":true,"elapsedMs":1704,"checks":13}`
  - **Zero** `authorizeGovernanceSandboxExecution`, **zero** `governance_sandbox_*`, **zero** `multirole_*` write events, **zero** errors/warnings.
- **Post-diagnostic gate state:** `Live execution disabled`, `Jira write permission: Not authorized`, `Rollback: Disabled`, `Durable storage: Self-check verified`, decision ledger still `seq: 14`, `development` env vars still contain only the 3 `TEAMGUARD_GRAPH_PILOT_*` vars.
- **Minor cosmetic observation:** After `Durable storage: Self-check verified`, the static blocker line still displays `"Fenced Jira dispatch is disabled pending storage verification."` (execution itself remains safely disabled because sandbox config/auth and `TEAMGUARD_FENCED_DISPATCH` are OFF).

## 4. Assessment of the Real Forge Conditional Transaction Diagnostic Procedure

Source: `src/governance/storage-diagnostics.ts` (`STORAGE_DIAGNOSTIC_VERSION = 'forge-storage-diagnostic-1.1.0'`, `STORAGE_IMPLEMENTATION_VERSION = 'forge-custom-entity-cas-2.0.0'`).

- **What it proves on live Forge KVS:** Two separate Forge invocations (`beginGovernanceStorageDiagnostic` → `completeGovernanceStorageDiagnostic`) bound to `(tenantId, accountId, environmentId, installationId, installContext)` execute all **13** checks under a `4,500 ms` invocation deadline:
  1. `writeReadIntegrity`
  2. `conditionalWrite`
  3. `conditionalRejection`
  4. `atomicity`
  5. `failClosed`
  6. `concurrentConflict` (`Promise.allSettled` race)
  7. `duplicateReplayRejection`
  8. `checkPresentMatch` (4-attribute compound `.and()` on `revision`, `tenantId`, `recordType`, `eventHash`)
  9. `checkAbsentNotExists` (both absent key passes & present key fails)
  10. `checkStaleRejection` (catches no-op `check()`)
  11. `checkCompoundCondition` (mismatched `eventHash` AND mismatched `tenantId` must both reject)
  12. `conditionalDeleteRejection` (stale revision delete must reject)
  13. `auditSequenceAndHashChain` (mini chained audit verify)
- **What it does NOT do:** Makes **zero** Jira mutation calls and **does NOT activate execution** (`authorizeGovernanceSandboxExecution` is a separate explicit action gated by `TEAMGUARD_FENCED_DISPATCH === 'on'`, which remains unset).
- **Exact storage side effects (why separate approval is required):**
  - Temporary keys created with **10-minute TTL** (`slot`, `probe`, `claim`, `audit`) and **deleted** transactionally in `complete()` with read-back absence verification (`recordsAbsent`). On error in `begin()`, best-effort `cleanupTemporary()` deletes them.
  - Retained keys: **`diagnostic-rate`** (10-min TTL, prevents concurrent starts within one 10-min window) and **`diagnostic-session`** (24-hour TTL, holds signed metadata + `unsigned SHA-256` receipt expiring in 15 min).
  - **Does NOT touch** `sandbox`, `decision`, `plan`, `role-policy`, `role-assignment`, `role-event`, or `event`/`head` partitions.
- **Assessment / recommendation:** **Safe and recommended as the next authorized hosted check** (global Jira admin on `one-atlas-iytd`, `DEVELOPMENT` `5.13.0`, keeping `TEAMGUARD_FENCED_DISPATCH` unset). It is the **only** way to retire the remaining local-vs-hosted gap for `transaction.check()`, compound filters, and conditional `delete()` on real Forge storage without enabling Jira execution.

## 5. Phase 3 Acceptance Procedure (Prepared — Do Not Execute Without Separate Approval)

### Accounts Required
- **Admin A** (`one-atlas-iytd`): global Jira `ADMINISTER` permission.
- **Admin B** (`one-atlas-iytd`): **distinct** global Jira `ADMINISTER` account (required by `POST /rest/api/3/permissions/check` under confirming admin's `asUser()` context).
- **Reviewer 1** (non-admin): `BROWSE_PROJECTS` on `TGEXEC` (and `ADMINISTER_PROJECTS` if testing `approveGovernanceProposal`), **no** global `ADMINISTER`.
- **Reviewer 2** (non-admin): **distinct** non-admin account with matching project access (optional Reviewer 3 for L3 replacement test, or revoke/replace via Admin A+B).

### Step-by-Step Acceptance Sequence (Development `5.13.0`, `TEAMGUARD_FENCED_DISPATCH` OFF)

1. **Read-only baseline check (no writes):**
   - Admin A opens `Governance & Execution` → `Multi-role policy and roles`: confirm `No multi-role policy is configured`, `Multi-role audit: 0 events`, `executionAuthorized: false`.
   - Reviewer 1 confirms `TENANT_ADMIN_REQUIRED` on `verifyMultiRoleAuditLedger` (and zero writes on policy/role actions).
   - Check `forge logs -e development --since 15m` (`0 ERROR`).
2. **Optional separate approval — 13-check live storage diagnostic (no Jira writes, execution stays OFF):**
   - Admin A runs `beginGovernanceStorageDiagnostic` → `completeGovernanceStorageDiagnostic`.
   - Verify all **13/13** checks `passed`, `diagnosticVersion: 'forge-storage-diagnostic-1.1.0'`, `storageImplementationVersion: 'forge-custom-entity-cas-2.0.0'`, `cleanupVerified: true`, and `getGovernanceCapabilities` still shows `liveExecutionEnabled: false` (`TEAMGUARD_FENCED_DISPATCH` unset).
   - **Important:** Do **not** call `authorizeGovernanceSandboxExecution`.
3. **Policy creation & M5/M6 negative guards (separate write approval required):**
   - Admin A creates policy revision 1: `requiredRoles: ['engineering_reviewer', 'security_reviewer']`, `minDistinctApprovers: 2`, TTL `24 h`, explicit checkbox confirmation.
   - Confirm `role-event` seq 1 (`ROLE_POLICY_UPDATED`) and `policyDigest` recorded.
   - Confirm Reviewer 1 cannot modify policy (`TENANT_ADMIN_REQUIRED`) or verify audit ledger.
   - Confirm single-admin `setMultiRoleAssignment` by Admin A is refused with **`ROLE_GRANT_CONFIRMATION_REQUIRED`**.
   - Confirm Admin A self-grant (`proposeMultiRoleAssignment` targeting Admin A) is refused with **`SELF_ROLE_GRANT_CONFLICT`**.
4. **Two-admin role grants & cancellation (M6 / L2):**
   - Admin A proposes a role grant for Admin B → verify Admin A **cannot** confirm (`INDEPENDENT_ADMIN_REQUIRED`) and Admin B (recipient) **cannot** confirm (`SELF_ROLE_GRANT_CONFLICT`).
   - Admin A or Admin B cancels that pending request (`cancelMultiRoleAssignmentTransition`) → verify `status: 'cancelled'` and `ROLE_ASSIGNMENT_TRANSITION_CANCELLED` appended without deleting history.
   - Admin A proposes `engineering_reviewer` for **Reviewer 1** → Admin B opens `Review role grant`, confirms checkbox + `Confirm role grant` → verify Reviewer 1 revision 1 active (`grantedBy: Admin B`).
   - Repeat for **Reviewer 2** (`security_reviewer`).
5. **Policy transition proposal, cancellation & disable/reactivate (L2):**
   - Admin A requests `disable` (`proposeMultiRolePolicyTransition`) → confirm Admin A sees no confirm button.
   - Admin A or B clicks `Cancel policy transition` → verify `ROLE_POLICY_TRANSITION_CANCELLED` appended, policy remains revision 1 active.
   - Admin A requests `disable` again → Admin B reviews & confirms → verify `Revision 2 · Disabled`, new grants/sign-offs blocked (`POLICY_DISABLED`).
   - Admin A requests `reactivate` → Admin B reviews & confirms → verify `Revision 3` active (requires fresh sign-offs).
6. **Reviewer revocation (single-admin immediate M6) & L3 / M4 checks:**
   - Admin A revokes Reviewer 1's role immediately (no second admin needed) → verify revision 2 `active: false` and `ROLE_REVOKED`.
   - If testing live subject approvals (on a disposable `TGEXEC` proposal or plan — **requires separate approval**): verify withdrawal succeeds (M4) and replacing revoked Reviewer 1 with a fresh reviewer authorizes cleanly (L3) while retaining `current: false` for revoked history.
7. **Final audit & state check:**
   - Admin A runs `verifyMultiRoleAuditLedger` → verify `valid: true`, `complete: true`, exact sequence count matching every step above (append-only; records are **never** deleted).
   - Confirm `getGovernanceCapabilities` remains `liveExecutionEnabled: false`, `executionAuthorized: false`, `TEAMGUARD_FENCED_DISPATCH` / `TEAMGUARD_SCHEDULED_ASSURANCE` / `TEAMGUARD_ANALYSIS_JOBS` all unset.
   - **Important post-test policy state note:** Because `role-policy` has no delete mechanism (by design for M5 integrity), after step 3 the tenant will retain either an active policy or a `Disabled` tombstone (`active: false`) plus its append-only `role-event` ledger. Confirm you want `one-atlas-iytd` (`DEVELOPMENT`) to leave its policy-free state before approving Step 3.

## 6. Remaining Limitations & Approval Gate

- **Retired on live Forge (`5.13.0`):** `transaction.check()` (present, absent, stale, 4-attribute compound filter) and conditional `delete()` enforcement are now **PASS (13/13)** on real Atlassian Forge Custom Entity storage (`cleanupVerified: true`).
- **Not re-run in this pass:** hosted browser upload of `historical/4.18.0/passport-valid.json` (verified offline locally at `fdcb11c`) and Rovo Studio MCP smoke on `5.13.0` (prior `5.12.0` smoke passed). Minor cosmetic blocker wording after self-check noted above.
- **Permanent architectural caveats:** `M2` (`PARTIAL` — legacy `84f0655` cannot be retroactively blocked), `L2` (`PARTIAL` — `<2` global admins needs external Atlassian Org Admin), `M6` (two colluding global admins / one person controlling two accounts), and in-flight Jira HTTP boundary.
- **STOPPED before Phase 3 governance writes** (no execution lease created, no policy creation, no role assignments, no approvals, no Jira mutations, no Staging/Production changes). Separate explicit approval is required before starting Steps 3–7 (Phase 3 multi-user governance writes, noting that policy creation permanently moves `one-atlas-iytd` `DEVELOPMENT` out of its policy-free baseline).
