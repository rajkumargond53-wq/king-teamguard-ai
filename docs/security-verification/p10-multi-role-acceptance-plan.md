# P10 — Multi-Role Governance Acceptance Plan & Blocker Assessment

**Status:** **STOPPED AT APPROVAL GATE — `BLOCKED` on missing confirmed distinct identities (`Admin B`, `Reviewer 1`, `Reviewer 2`) & irreversible policy-free tenant transition**
**Baseline:** `b0a2611` (`4893c1d` validated candidate)
**Environments:** Development **`5.22.0` OFF** (`one-atlas-iytd.atlassian.net`), Staging **`3.1.0` OFF** (`aea3fb4`, `r-k-eesl.atlassian.net`), Production **`2.0.0` OFF** (`641382b`, protected)
**Date:** 22 December 2026 IST
**Scope:** Docs-only preparation. Zero role grants, policy creation, permission changes, source edits, deployments, flag activation, Jira writes, or Production changes.

---

## 1. Existing Multi-Account Acceptance Evidence (No Unnecessary Re-Run)

> [!IMPORTANT]
> **Correction / precision note:** No completed **four-account** hosted multi-role acceptance exists in the repository or Git history. The actual verified baseline is summarized below.

| Prior Check | Status | Source / Evidence | Not Repeated? |
|---|---|---|---|
| Manual **3-account** read-only check (`5.12.0` `84f0655`, user-reported across Safari, Chrome, Vivo) | **PASS (read-only only)** | [hosted-5.12.0-84f0655](../release-candidate/hosted-5.12.0-84f0655/README.md): 3 accounts accessed `one-atlas-iytd`; Admin verified `0` multi-role events; non-admin received `TENANT_ADMIN_REQUIRED`; policy-free (`role-policy = null`), execution disabled. *(Account IDs/permissions of accounts 2 & 3 are NOT recorded in repo.)* | Do **not** repeat basic login/read-only check |
| Live **13-check** Forge storage diagnostic (`5.13.0` `fdcb11c`) | **PASS (`13/13`)** | [development-5.13.0-fdcb11c.md](development-5.13.0-fdcb11c.md): `diagnostic-1.1.0`, `cas-2.0.0`, `cleanupVerified: true` (`transaction.check()` present/absent/stale/4-attr compound + conditional `delete()`). | Do **not** repeat unless running a new execution window |
| Live `E1` execution + `R1` rollback (`5.17.0` → `5.18.0` `30e4133`) | **PASS (single-admin, absent-policy path)** | [live-execution-window1-cleanup.md](live-execution-window1-cleanup.md): `TGEXEC-5`, primary audit **`seq 21`**, multi-role **`seq 0`**, lease expired `2026-12-21T18:37:51.231Z`. | Do **not** repeat |
| Read-only `5.19.0`, Staging `3.1.0`, `5.22.0` checks | **PASS** | Policy-free (`role-policy = null`), multi-role audit **`seq 0`**, primary audit **`seq 21`**, execution disabled, all 9 fixtures intact. | Current baseline |
| Local automated multi-role & remediation suites | **PASS** | `4893c1d` `full-release --workers=1` **`14/14 PASS`** (`1,671` Vitest, `227` Playwright), incl. `remediation-audit.integration.test.ts` (`13/13`), `multirole-gate.integration.test.ts` (`16/16`), `confluence-and-multirole.integration.test.ts`. | Covers logic locally only |

**Gap remaining:** **Every hosted multi-role write flow** (policy creation, two-admin role grant, two-admin policy disable/reactivate/replace, independent reviewer sign-offs, self-approval refusal, approval withdrawal, single-admin revocation, stale-policy rejection, and append-only audit chain verification with `>0` events) remains **unverified on live Atlassian Forge**.

---

## 2. Authorized Distinct Identities & Missing Persistent Reviewer Requirement

Verified directly against [`src/governance/multi-role-server.ts`](../../src/governance/multi-role-server.ts) and [`src/jira-admin-page.js`](../../src/jira-admin-page.js):

| Alias | Required Permissions | Repo Status | Role in P10 |
|---|---|---|---|
| **Admin A** | Global Jira `ADMINISTER` | **CONFIRMED** (`712020:fc0be0dc-bf62-43ce-a6d9-d158113a101d`, `[redacted-admin-a]`) | Initiates policy creation, role proposals, policy transitions, single-admin revocation, audit verification. |
| **Admin B** | **Distinct** global Jira `ADMINISTER` | **MISSING / UNCONFIRMED** | Required by `confirmMultiRoleAssignment` & `confirmMultiRolePolicyTransition` (`POST /rest/api/3/permissions/check` under confirming admin's `asUser()` context). Cannot be Admin A or the role recipient. |
| **Reviewer 1** *(persistent non-admin)* | `BROWSE_PROJECTS` on target project (+ `ADMINISTER_PROJECTS` if approving governance proposal); **no** global `ADMINISTER` | **MISSING / UNCONFIRMED** | Persistent holder of `engineering_reviewer` (`grant` rev 1 → approval → withdrawal → revocation → L3 replacement test). |
| **Reviewer 2** *(persistent non-admin)* | Distinct non-admin with matching project access | **MISSING / UNCONFIRMED** | Persistent holder of `security_reviewer` (`grant` rev 1 → independent second approval for `minDistinctApprovers: 2`). |
| **Reviewer 3** *(optional)* | Distinct non-admin with matching project access | **OPTIONAL** | Cleanest L3 replacement test without re-granting revoked Reviewer 1. |

> [!WARNING]
> **Why persistent reviewers are mandatory:** Standing approvals in `src/governance/multi-role-server.ts` bind to the reviewer's exact `role-assignment` revision and policy revision. **Revoking, renewing, or re-granting an assignment permanently invalidates prior approvals** from that reviewer. Because `Admin A` cannot self-grant (`SELF_ROLE_GRANT_CONFLICT`) and `confirmMultiRoleAssignment` blocks both the proposer (`INDEPENDENT_ADMIN_REQUIRED`) and the recipient (`SELF_ROLE_GRANT_CONFLICT`), testing full 2-role separation + independent admin confirmation requires **4 distinct active Atlassian accounts** (`Admin A`, `Admin B`, `Reviewer 1`, `Reviewer 2`).

---

## 3. Exact Hosted P10 Acceptance Sequence (DO NOT EXECUTE Without Approval)

**Target:** Isolated test site preferred (see §6). **Do NOT execute on `one-atlas-iytd` unless explicitly willing to permanently leave its policy-free baseline.**
**Flags:** Keep `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_SCHEDULED_ASSURANCE`, and `TEAMGUARD_ANALYSIS_JOBS` **ALL OFF** throughout P10 (no Jira issue writes needed — use **modeled recovery plan subjects** or disposable non-executed governance records!).

| Step | Actor(s) | Exact Resolver / Action | Expected Server Outcome / Error Code | Audit Event |
|---|---|---|---|---|
| **P10-0** | Admin A, Reviewer 1 | Read-only baseline: `getMultiRolePolicy`, `verifyMultiRoleAuditLedger` | Admin A sees `null` policy & `seq 0`. Reviewer 1 gets **`TENANT_ADMIN_REQUIRED`**. | None |
| **P10-1** | Admin A | `setMultiRolePolicy`: `requiredRoles: ['engineering_reviewer','security_reviewer']`, `minDistinctApprovers: 2`, TTL `24 h` *(initial setup on empty tenant)* | Policy **rev 1** active; `policyDigest` recorded. *(Note: irreversible leaving of `null` state — see §5.)* | `ROLE_POLICY_UPDATED` (`seq 1`) |
| **P10-2** | Reviewer 1 | Attempt `setMultiRolePolicy` / `proposeMultiRoleAssignment` / `proposeMultiRolePolicyTransition` | Refused: **`TENANT_ADMIN_REQUIRED`**. | None |
| **P10-3** | Admin A | Attempt legacy single-admin `setMultiRoleAssignment` | Refused: **`ROLE_GRANT_CONFIRMATION_REQUIRED`** (M6). | None |
| **P10-4** | Admin A | Attempt `proposeMultiRoleAssignment` targeting **Admin A** | Refused: **`SELF_ROLE_GRANT_CONFLICT`**. | None |
| **P10-5** | Admin A → Admin B | Admin A proposes grant for **Admin B**; Admin A tries confirm; Admin B tries confirm; then cancel (`cancelMultiRoleAssignmentTransition`) | Admin A confirm → **`INDEPENDENT_ADMIN_REQUIRED`**; Admin B confirm → **`SELF_ROLE_GRANT_CONFLICT`**; cancel → `status: 'cancelled'` (L2). | Proposal + `ROLE_ASSIGNMENT_TRANSITION_CANCELLED` |
| **P10-6** | Admin A → Admin B | Admin A proposes `engineering_reviewer` for **Reviewer 1**; Admin B calls `confirmMultiRoleAssignment` | Reviewer 1 assignment **rev 1** active (`grantedBy: Admin B`). | Proposal + Grant |
| **P10-7** | Admin A → Admin B | Repeat for **Reviewer 2** (`security_reviewer`) | Reviewer 2 assignment **rev 1** active (`grantedBy: Admin B`). | Proposal + Grant |
| **P10-8** | Admin A (proposer) | Create disposable **modeled plan** (no Jira write); attempt `recordMultiRoleApproval` (`approved`) as Admin A | Refused: **`SELF_APPROVAL_NOT_ALLOWED`**. | None |
| **P10-9** | Reviewer 1, Reviewer 2 | Both call `recordMultiRoleApproval` (`approved`) bound to exact `policyDigest` & plan digest | 1st approval → `PENDING`; 2nd distinct approval → **`AUTHORIZED`** (`distinctApprovers: [R1, R2]`). | 2× approval events |
| **P10-10** | Reviewer 1 | Call `recordMultiRoleApproval` (`revoked`) — approval withdrawal | Standing drops below quorum (`AUTHORIZED` → withheld); history preserved (M4 reserves 64 slots / 64 KiB exclusively for `'revoked'`). | Withdrawal event |
| **P10-11** | Reviewer 1 | Re-approve, then **Admin A** calls single-admin `revokeMultiRoleAssignment` on Reviewer 1 | Revocation succeeds immediately without Admin B (M6); assignment rev 2 `active: false`; prior approval non-standing (`current: false`). | `ROLE_REVOKED` |
| **P10-12** | Admin A → Admin B | `proposeMultiRolePolicyTransition` (`disable`) → Admin A tries confirm → cancel → re-propose → Admin B confirms | Self-confirm → **`INDEPENDENT_ADMIN_REQUIRED`**; cancel appends `ROLE_POLICY_TRANSITION_CANCELLED`; confirmed disable sets policy **rev 2** `active: false`. New grants/sign-offs refused with **`POLICY_DISABLED`**. | Transition cancel + `ROLE_POLICY_DISABLED` |
| **P10-13** | Admin A → Admin B | `proposeMultiRolePolicyTransition` (`reactivate`) → Admin B confirms | Policy **rev 3** active with new digest; **prior rev 1 approvals fail with `POLICY_VERSION_MISMATCH`** (stale-policy rejection). | `ROLE_POLICY_REACTIVATED` |
| **P10-14** | Admin A → Admin B | Test `replace` policy transition (or optional Reviewer 3 grant + L3 replacement sign-off) | Direct weakening of active policy refused; confirmed replacement bumps policy revision and requires fresh sign-offs. | `ROLE_POLICY_REPLACED` |
| **P10-15** | Admin A | `verifyMultiRoleAuditLedger` & `verifyGovernanceAuditLedger` | Both `valid: true`, `complete: true`, exact monotonic sequences matching every recorded event; primary ledger still **`seq 21`** (if zero Jira proposal writes). | Read-only verify |

---

## 4. Review of Residual Limitations (`F4`, `F5`, `M2`, `L2`, `M6`, and Concurrent Job State)

| ID | Rank / Status | Current Reality & P10 Impact |
|---|---|---|
| **F4** | Low (`UNVERIFIED HOSTED`) | `DEFINITE_REJECT_STATUSES` (`400, 401, 403, 404, 422` → `'not-sent'`/`'rejected'`; `408, 409, 429, 5xx` → `'ambiguous'`). Cannot be safely provoked on hosted Jira. **Not exercised by P10** (dispatch stays OFF). |
| **F5** | Low (`PARTIAL`) | Step 1 pre-PUT re-read implemented (`30e4133`); unavoidable window remains between re-read and Jira applying idempotent label PUT (Step 2 changelog ownership touches locked sources, not implemented). **Not exercised by P10.** |
| **M2** | Medium (`PARTIAL`) | Storage compat `2` + `diagnostic-1.1.0` + `cas-2.0.0` + `revokeGovernanceSandboxExecution` enforced. Legacy `84f0655` cannot be retroactively blocked if an operator forces a rollback while execution stays enabled. **Rule:** revoke leases & keep dispatch OFF before any rollback. |
| **L2** | Low (`PARTIAL`) | `cancelMultiRolePolicyTransition` & `cancelMultiRoleAssignmentTransition` preserve history without deleting records. **If a tenant drops below 2 active global Jira admins**, an Atlassian Org Admin must externally appoint a second global admin before an active two-admin policy can be replaced, disabled, or reactivated. |
| **M6** | Medium (Trust Assumption) | Two distinct colluding global Jira admins — or one person controlling two global-admin accounts — cannot be distinguished at the application layer. Both rely on Jira's `POST /rest/api/3/permissions/check` under confirming admin's `asUser()` context. |
| **Concurrent Job State (P08/P09)** | Low (Platform Limit) | `store.transact()` in `scale-job.ts` guarantees **atomic `chunkKey` + `jobKey` commits** (zero orphan chunks; verified hosted in P09: `0/0/0/0/0` storage, `0` errors), and `loadOwned` is intentionally retained (P08-B). Because plain Forge KVS keys lack conditional CAS, two concurrent `advance()` calls for the exact same page index remain atomic last-writer-wins (chunk + record never mismatched). Completely isolated from the `governance` custom entity used by P10. |

---

## 5. Unsafe or Irreversible Policy Transitions (Read Before Approving!)

1. **Leaving `role-policy = null` is PERMANENT (M5 integrity design):** Once `setMultiRolePolicy` writes revision 1, there is **no delete or reset resolver** for `role-policy`, `role-assignment`, `role-approvals`, `role-event`, or `role-head`. Deleting records manually is prohibited and triggers **`POLICY_CORRUPTED`** (M5 fail-closed).
2. **Rollback incompatibility after Phase 2 policy/lifecycle writes:** Older builds (such as `84f0655`) do not recognize `active: false` tombstones or two-admin transition records. After any P10 write, **always roll forward** with a lifecycle-aware build (such as `4893c1d`).
3. **Site-wide blast radius:** `role-policy` applies **tenant-wide across every project** on the Jira site. Leaving a `Disabled` tombstone (`active: false`) blocks new role grants, modeled plan approvals, and forward execution site-wide until reactivated by two global admins.
4. **Admin lockout risk (`L2`):** Removing global `ADMINISTER` from `Admin B` while a policy is active strands the tenant in a single-admin state until an external Org Admin grants global `ADMINISTER` to a second account.
5. **Approval-set cap (`M4`):** Cycling `approve` → `revoke` hits `maxApprovals: 64` or `maxApprovalSetBytes: 64 KiB` for `'approved'` writes (64 extra slots + 64 KiB stay permanently reserved for `'revoked'`).
6. **No `listAssignments` or `conflictGroups` UI control:** Record every test `accountId`, role, and `revision` externally during acceptance. `CONFLICT_GROUP_VIOLATION` remains local-test only.

---

## 6. Isolated Acceptance Environment & Cleanup Plan

| Option | Target | Impact on `one-atlas-iytd` | Recommendation |
|---|---|---|---|
| **Option A (Preferred)** | Separate isolated free Atlassian Cloud test site (zero existing data) running Development/Staging `4893c1d` OFF with 4 distinct test accounts (`Admin A`, `Admin B`, `Reviewer 1`, `Reviewer 2`) | **Zero impact** — keeps `one-atlas-iytd` policy-free (`role-policy = null`, `seq 0`). | **Recommended** (same isolated site could also unblock P02 fresh-site install!) |
| **Option B (Explicitly Accepted Irreversible)** | Existing `one-atlas-iytd` Development `5.22.0` OFF | **Permanently transitions `one-atlas-iytd` out of policy-free state**; leaves revision `>= 3` policy (`active: false` tombstone or active) + append-only `role-event` ledger forever. | Only if user explicitly accepts leaving `one-atlas-iytd` with a permanent multi-role ledger |

### Post-Acceptance Cleanup Checklist (No Deletion — Monotonic Safe State)
1. Revoke test reviewer assignments (`revokeMultiRoleAssignment` — single admin, immediate).
2. Confirm no pending transitions remain (`cancelMultiRolePolicyTransition` / `cancelMultiRoleAssignmentTransition` if any).
3. Either leave the tenant policy in **`Disabled` (`active: false`)** (two-admin confirmed) or explicitly document the active test policy revision/digest.
4. Keep **`TEAMGUARD_FENCED_DISPATCH`**, **`TEAMGUARD_ACCEPTANCE_ISSUE`**, **`TEAMGUARD_SCHEDULED_ASSURANCE`**, and **`TEAMGUARD_ANALYSIS_JOBS`** **ALL OFF**.
5. Verify both audit chains (`verifyMultiRoleAuditLedger` & `verifyGovernanceAuditLedger`), confirm zero Jira issue writes, and confirm all **9 protected fixtures (`TGEXEC-1`–`5`, `KTG-1`–`4`)** remain untouched.

---

## 7. Approval Gate (STOPPED Here)

Before any P10 hosted mutation, provide **explicit approval** specifying:
1. **Exact target site:** Option A (new isolated site URL + install approval) **or** Option B (`one-atlas-iytd`, explicitly accepting permanent departure from `role-policy = null`).
2. **Confirmed 4 distinct active Atlassian accounts** (`Admin A`, `Admin B` with global `ADMINISTER`; persistent non-admin `Reviewer 1` & `Reviewer 2` with `BROWSE_PROJECTS` — do **not** paste credentials or tokens).
3. **Authorization to execute steps `P10-0` through `P10-15`** with all execution/job/assurance flags kept **OFF**.
