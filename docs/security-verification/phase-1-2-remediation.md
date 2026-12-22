# Phase 1/2 Security Remediation — Claude Independent Audit (11 Findings)

- **Baseline commit:** `12ef2e5ee66e25c258077a0cb6324fff9de91b30` (`Phase 1`: `ade3d4b`, `Phase 2`: `1396253`)
- **Branch:** `feature/project-superintelligence`
- **Scope:** Local remediation only — zero deployments, zero hosted mutations, zero Staging/Production changes, no `git push`, no Phase 3 work.
- **Approved locked-file exceptions (exact 4):**
  - `src/governance/core.ts` → `54c65a5ce8dc7972bec69c2b91ed929b1b5910085adf257468eb2b124e08571c`
  - `src/governance/contracts.ts` → `aa34a1304c3f4fe3c8ad68f46cba32a2aa40fdd8b3bf80ee9ea4dc71b4bff4e8`
  - `src/governance/forge-adapters.ts` → `5f534926122dad04e57cd83b7d1ec580d8ec161f7fc900d7598673eda4b08409`
  - `src/governance/storage-diagnostics.ts` → `20bebcfa029165a2e900a766f34a5a16a095e70494c2aaf215c0fc09e35deb7b`
  - `src/governance/plan-approvals.ts` stayed pinned at its Phase 1 digest (`95a6f84c…`, approval baseline `b45e0509…`).
- **Approved version-constant bumps (M2 only, `storage-diagnostics.ts`):**
  - `STORAGE_DIAGNOSTIC_VERSION`: `forge-storage-diagnostic-1.0.0` → `forge-storage-diagnostic-1.1.0`
  - `STORAGE_IMPLEMENTATION_VERSION`: `forge-custom-entity-cas-1.0.0` → `forge-custom-entity-cas-2.0.0`
- **Feature flags (all OFF by default):** `TEAMGUARD_ANALYSIS_JOBS`, `TEAMGUARD_SCHEDULED_ASSURANCE`, `TEAMGUARD_FENCED_DISPATCH`, and live execution remain **OFF**. `MONTE_CARLO_RUNS = 1000`. `executionAuthorized: false` across all 4 `src/release-status.js` return paths. Exact **6** scopes in `manifest.yml`.

## Status Summary (All 11 Findings)

| ID | Severity | Finding | Status | Notes / Evidence |
|---|---|---|---|---|
| **H1** | High | Safe rollback recovery (pre-reservation failure, post-reservation definite rejection, failed read-back after acknowledged rollback) | **FIXED** | `core.ts` `finishRollback()` resets `rollbackStatus = null` on `allNoSend`, increments `rollbackAttempt` so retries preserve prior `'not-sent' \| 'rejected'` rows and never trigger `DUPLICATE_EXECUTION`, keeps `'pending'` + `dispatch-owner` on `hasAcknowledged && unreadable`, logs `ROLLBACK_ABORTED_NO_SEND` / `ROLLBACK_RECONCILIATION_REQUIRED`. Verified by `H1a`, `H1a-post-res`, and `H1b` tests (zero duplicate Jira PUTs). |
| **H2** | High | Storage diagnostics must verify `transaction.check()` (present/absent/stale/compound) and conditional `delete()` | **FIXED** | `storage-diagnostics.ts` expanded from 8 to **13** `REQUIRED_CHECKS`: `checkPresentMatch`, `checkAbsentNotExists`, `checkStaleRejection`, `checkCompoundCondition` (multi-attribute `revision`, `tenantId`, `recordType`, `eventHash`), and `conditionalDeleteRejection`. `forge-adapters.ts` `validateConditionalTransactions` extended symmetrically. Compliant adapter passes 13/13; no-op `check()`, dropped compound attribute, and broken conditional delete all fail `begin()`. |
| **M1** | Medium | Distinguish `'not-sent'`, `'rejected'`, and `'ambiguous'` dispatch outcomes with zero automatic resend | **FIXED** | `contracts.ts` `DispatchState` extended to `'reserved' \| 'not-sent' \| 'rejected' \| 'acknowledged' \| 'ambiguous'`. Pre-PUT checks & post-reservation expiry tag `'not-sent'`; HTTP `400/401/403/404/422` tag `'rejected'`; HTTP `408/409/429/5xx` & transport errors tag `'ambiguous'`. Definite no-send + `allBefore` finishes `FAILED` and releases `dispatch-owner`; `'reserved' \| 'ambiguous'` stays `EXECUTING` and holds `dispatch-owner` with zero auto-resend. |
| **M2** | Medium | Prevent older builds from reopening unfenced execution; storage compatibility fencing & safe revocation | **PARTIAL** | **Implemented:** version bumps (`1.1.0` / `2.0.0`), `STORAGE_COMPATIBILITY_VERSION = 2`, atomic `storage-compat` marker on activation, `hasCurrentSandboxLease()` rejects `1.0.0` and `compat !== 2`, and `revokeSandboxExecution` / `revokeGovernanceSandboxExecution` atomically revokes leases & logs `SANDBOX_EXECUTION_REVOKED`. **Why PARTIAL:** already-deployed legacy build `84f0655` cannot be retroactively prevented from running its own `1.0.0` diagnostic and overwriting a lease if an operator forces a rollback while leaving execution enabled. Operators **must** revoke leases and keep `TEAMGUARD_FENCED_DISPATCH` unset before rolling back. |
| **M3** | Medium | Read-only reconciliation with dispatch disabled and no active execution lease | **FIXED** | `reconcile()` in `core.ts` no longer requires `isExecutionAuthorized(actor)`; `reconcileGovernanceProposal` does not require `assertFencedJiraDispatch()`. Read-only `reconcile()` still enforces `requireTenantContext`, `scopeMatch`, `authorizer.isAuthorized(...)`, and 30 s wait, while keeping `assertJiraMutationEnvironment()` so all 5 write-classified resolvers remain refused outside `DEVELOPMENT`. Verified with lease revoked (`jira.authorized = false`). |
| **M4** | Medium | Approval-log exhaustion must never block legitimate approval withdrawal | **FIXED** | `multi-role-server.ts` enforces dual caps on `'approved'` writes: `maxApprovals: 64` entries **and** `maxApprovalSetBytes: 64 KiB`, reserving `64` slots + `64 KiB` (`128` entries / `128 KiB` total, well below Forge's `192 KiB` adapter cap and `240 KiB` platform cap) exclusively for `'revoked'`. Verified in `remediation-audit.integration.test.ts` at **both** the 64-entry count limit and the 64 KiB serialized-byte limit. |
| **M5** | Medium | Fail closed when policy storage is missing but policy audit evidence exists; preserve legacy empty/role-only tenants | **FIXED** | `ForgeMultiRoleRepository.getRolePolicy()` checks `transitionKey`, `rolePolicyLatchKey`, and a bounded 10×100 `role-event` scan (`ROLE_POLICY_*`), failing closed with `POLICY_CORRUPTED` when evidence exists or cursor is broken/exceeds 1,000 events. Empty (`head = 0`) and role-only tenants still return `null`. |
| **M6** | Medium | Independently confirmed role grants, immediate single-admin revocation, explicit trust assumptions | **FIXED** | Two-admin flow (`proposeRoleAssignment` / `confirmRoleAssignment` / `cancelRoleAssignmentTransition` + UI in `MultiRoleAdmin.tsx`) enabled via `requireTwoAdminRoleGrants: true` in `src/jira-admin-page.js`. `requirePolicyLifecycle` runs first so non-admins always get `TENANT_ADMIN_REQUIRED` and non-Development environments get `POLICY_LIFECYCLE_DISABLED_IN_ENVIRONMENT`; self-grant, self-confirm, and recipient-confirm are refused. Single-admin `revokeRole` works immediately across all environments. Unavoidable trust assumption documented below and in the UI. |
| **L1** | Low | Environment-specific policy lifecycle inconsistency (approved **L1-A**) | **FIXED** | Policy creation, role grants, and policy lifecycle transitions (`setPolicy`, `assignRole`, `proposePolicyTransition`, `confirmPolicyTransition`, `proposeRoleAssignment`, `confirmRoleAssignment`) all gate on `requirePolicyLifecycle` (`DEVELOPMENT`-only). Reads, transition cancellations, `revokeRole`, and approval withdrawals remain allowed across all environments. |
| **L2** | Low | Safe policy lifecycle recovery without deleting history or bypassing authorization | **PARTIAL** | **Implemented:** `cancelPolicyTransition` / `cancelMultiRolePolicyTransition` and `cancelRoleAssignmentTransition` / `cancelMultiRoleAssignmentTransition` mark pending transitions `status: 'cancelled'` with append-only audit events (`ROLE_POLICY_TRANSITION_CANCELLED`, `ROLE_ASSIGNMENT_TRANSITION_CANCELLED`). **Why PARTIAL:** if a tenant falls below **2** active global Jira administrators, an Atlassian Org Admin must externally appoint a second global admin before an active two-admin policy can be replaced, disabled, or reactivated without bypassing authorization. |
| **L3** | Low | Legitimate reviewer replacement without resurrecting stale approvals or weakening separation of duties | **FIXED** | `evaluate()` in `multi-role-server.ts` stores per-actor non-standing notes in `roleNonStanding` and emits them only for roles still in `missingRoles`. Replacing revoked Alice with valid Bob (plus Carol) yields `AUTHORIZED` with `distinctApprovers: ['bob', 'carol']` and Alice marked `current: false`. Hard integrity/conflict blockers (`ASSIGNMENT_CORRUPTED`, `CONFLICT_GROUP_VIOLATION`, etc.) remain unconditional. |

## Explicit Trust Assumptions & Rollback Compatibility Checklist

### Unavoidable Administrator Trust Assumption (M6)
- Two distinct colluding global Jira administrators — or a single individual controlling two separate global-admin Atlassian accounts — cannot be distinguished at the application layer. Both `confirmPolicyTransition` and `confirmRoleAssignment` rely on Jira's global `ADMINISTER` permission check (`POST /rest/api/3/permissions/check` under the confirming admin's `asUser()` context).

### Rollback Compatibility Rules (M2)
Before ever rolling back a site running this build to an older release (such as `84f0655`):
1. Run `revokeGovernanceSandboxExecution` (global Jira admin) so `executionAuthorized` is atomically set to `false` and `SANDBOX_EXECUTION_REVOKED` is logged.
2. Verify no `dispatch-owner` records remain pending (reconcile any `EXECUTING` or `pending` rollback intents via `reconcileGovernanceProposal` first).
3. Keep `TEAMGUARD_FENCED_DISPATCH` unset / OFF in all environments.
4. Do not expect an older deployed build (`84f0655`) to enforce the `1.1.0` / `2.0.0` diagnostic or `storage-compat: 2` marker retroactively.

## Reproduction Before Fix & Test Results

### Reproduction Before Production Edits
- `static/main-custom-ui/src/lib/remediation-audit.integration.test.ts` was written and executed against unmodified `12ef2e5` prior to production fixes, confirming defects failed before remediation (with minor mock-fixture bugs corrected during test refinement for `H1a`/`H1b` post-intent triggers and `Filter` shape).

### Final Verification Runs (Post-Fix)
- **Focused Vitest suites (`11` files):** **`280/280 PASS`** (includes `remediation-audit.integration.test.ts` `13/13`, `storage-diagnostics.test.ts` `8/8`, `governance-adapters.test.ts`, `multirole-gate.integration.test.ts` `16/16`, `confluence-and-multirole.integration.test.ts`, `admin-panels.integration.test.tsx`, `governance-temporal.test.ts` `51/51`, `resolver.integration.test.ts` `71/71`).
- **Consolidated `full-release --workers=1` (`2026-12-21T12:08:38.617Z`, `886,087 ms` / `14m46.1s`):** **`14/14 PASS`**, zero failures, zero skips:
  - `ui-typecheck` (`1,122 ms`), `pqc-typecheck` (`264 ms`), `z3-typecheck` (`250 ms`): all exit `0`.
  - `vitest-full`: **`125` files, `1,598/1,598` passed** (`70,036 ms`).
  - `playwright-full` (`--workers=1`): **`226/226` passed**, `0` failed, `0` skipped (`717,395 ms` / `11.9m`).
  - `forge-lint`: **`No issues found.`** (`7,865 ms`).
  - `preservation-check`: **`PASS`** (`194` sources, `30` source theorems, `26` published theorems, `14` subsystems, `0` problems); `preservation-negatives`: **`26/26 PASS`**.
  - `ci-self-test`: **`33/33 PASS`** (`5,072 ms`, including genuine `4.18.0` cross-release tests).
  - `forge-bundle-check`: **`7` entry points, `47` JS, `15` TS, `0` errors** (`5,018 ms`).
  - `build-and-lean`: **`exit 0`** (`75,941 ms`; Lean `4.37.0`, `13` jobs, **`26` kernel-checked theorems**, `6` negative proofs rejected, `190` policy & `90` approval comparisons, `3` parser rejections, `7` semantic mutations, `14` tampering cases rejected; `vite build` `341` modules `154 ms`).
  - `verifier-checksums`: `king-verify.mjs: OK`, `king-verify.html: OK`.
  - `assurance-checksums`: `king-assurance-verify.mjs: OK`, `king-assurance-verify.html: OK`.
  - `diff-check`: exit `0`.
- **Four `npm audit --json` checks:** root **`0`**, `static/main-custom-ui` **`0`**, `pqc` **`0`**, `z3` **`0`** vulnerabilities.
- **Derived artifacts regenerated:**
  - `formalAssurance.generated.json`: `digests.implementation` `6f91ab79672b78f44f782d9a082cce89304e82c897dbc53592d55fada102cded` → **`cf044ee630b23a67b82370d6bdc06fd440df4d216d6989009a24763e8bb7c897`** (`digests.model`: `12682e4f…`, `digests.protocol`: `940e103f…`, and `states: 5455` unchanged).
  - `verifier/dist/king-verify.mjs` (`9d09b232…`), `verifier/dist/king-verify.html` (`94f5be37…`), `pqc/dist/*`, `z3/dist/*`, `verifier/samples/*` (ephemeral ML-DSA-65 sample key `e2cec5503dee7cfb…`, private keys discarded), `static/main-custom-ui/build/*`.
  - All 8 `verifier/samples/historical/4.18.0/*` SHA-256 digests unchanged.
  - Offline `king-verify.mjs`: `4.18.0/passport-valid.json` **`OK`**, `passport-signed.json` **`OK`**, `passport-signed-bitflip.json` **`REJECTED` (`exit=1`)**.

### Earlier Failed Validation Attempts (Recorded Honestly)
1. First `formal-assurance/verify.sh --write` attempt failed with `spawnSync lake ETIMEDOUT` (120 s timeout) under transient macOS desktop load average `12.61 → 23.52` (`duetexpertd`/WebKit); succeeded once load settled (`1m16s`).
2. First `full-release --workers=1` run exited `1` (`10/14` passed, `4` failed):
   - `ui-typecheck` & `forge-bundle-check`: 4 TS typing errors in `src/governance/forge-adapters.ts` lines 387, 412, 418, 425 (object literals missing `StoredEntity` type annotation). Fixed cleanly by typing `sandboxRow`, `probeInitial`, and `probeBad` as `StoredEntity`.
   - `vitest-full` (21 cross-release/formal-history failures) & `ci-self-test` (3 failures): the new unconditional rollback read-back loop altered unfenced `jira:partial-write` exploration state count from `5455` → `5463`. Fixed by scoping the unconditional read-back strictly to `this.repository.requiresAuthorizationFence` (all production/Forge paths keep H1b intact; legacy unfenced mode matches historical `5455` states without touching locked `src/passport/*` or `4.18.0/*`).
   - `playwright-full` (2 timeouts in `e2e/admin-panels.spec.ts`): waited for renamed button `/^Assign roles$/`. Updated `e2e/workspace-fixture.ts` and `e2e/admin-panels.spec.ts` to cover the two-admin grant proposal + confirmation flow.
3. Standalone `npm --prefix static/main-custom-ui run build` failed in sandbox (`Pinned Lean toolchain missing`, outside sandbox boundary) and `npm --prefix ... exec -- vite build` failed entry resolution (root cwd); resolved by running Lean outside sandbox and `cd static/main-custom-ui && ./node_modules/.bin/vite build`.

## Remaining Unverified Boundaries & Stop Gate
- Hosted Forge Custom Entity `transaction.check()` / compound filter / conditional `delete()` semantics remain unverified against live Jira/Forge storage (all checks above are local unit/integration/model tests).
- Already in-flight Jira HTTP requests remain outside Forge storage atomicity.
- No deployment, hosted write, Staging/Production change, or Phase 3 work was performed. **Stopped here pending explicit user approval.**
