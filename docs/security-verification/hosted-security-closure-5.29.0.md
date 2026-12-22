# Hosted Security Closure — Dev `5.29.0` OFF (`fa06459` / `eebf41a`)

**Date:** 22 December 2026 IST  
**Baseline:** `eebf41a` (source `fa06459`, build stamp `fa06459`)  
**Development:** **`5.29.0` OFF** (`Runs on Atlassian` eligible, `governance` indexes `ACTIVE`, only 3 `TEAMGUARD_GRAPH_PILOT_*` vars; `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ACCEPTANCE_ISSUE`, `TEAMGUARD_ANALYSIS_JOBS`, `TEAMGUARD_SCHEDULED_ASSURANCE` all unset/OFF)  
**Staging / Production:** Unchanged (`3.1.0` OFF / `2.0.0` OFF, empty vars)  
**Verdict:** **Dev `5.29.0` OFF = `GO` (read-only). Write activation & Production promotion = `NO-GO`.**

---

## 1. Pre-Deploy Equivalence & Live Read-Only `/browser` Verification (`PASS`)

- **Equivalence:** `git diff --stat fa06459 HEAD -- ':!docs' ':!static/main-custom-ui/build'` empty; `git diff --stat 8973e01 fa06459 -- manifest.yml package.json package-lock.json` empty; `node docs/preservation/check.mjs` **`PASS`** (`194` sources, `26` theorems, `problems: []`); embedded stamp **`fa06459`**; `forge lint` **`No issues found.`**.
- **Deploy:** Development **`5.29.0` OFF** (`1m18s`, `Runs on Atlassian` eligible, `governance` indexes `ACTIVE`, logs `--since 10m` empty).
- **`/browser` (`one-atlas-iytd.atlassian.net`, `jira:adminPage`, zero writes/flags):**
  - `appVersion: "5.29.0"`, `environmentType: "DEVELOPMENT"`, footer **`Build fa06459`**, pill **`Execution disabled`**, **`Live execution disabled`**, `authorizationExpiresAt: null`, **no emergency revoke panel**, `TEAMGUARD_FENCED_DISPATCH is OFF` blocker present.
  - Auto-reopened `P_N5` (`70328bdc-a33f-4c2c-9bcf-eb941af8af6c`, `TGEXEC-5`, `APPROVED`, `1/1`, `execution: null`); all execute/approve/authorize buttons disabled.
  - Primary audit (`reqid=1141`): **`valid: true, complete: true, sequence: 40`**, `headHash: "b59226007e608a357b431e05fb2cb9ff9d1a80a4a61bd021d37f919aab934b0d"`.
  - Multi-role audit (`reqid=1142`): **`valid: true, complete: true, sequence: 0`**, `headHash: "0000…"`.
  - Console: **`0` TeamGuard JS errors/warnings** (32 host/adblocker/Statsig noise entries).
  - *Minor non-blocking copy observation:* static boundary legend in `GovernanceWorkspace.tsx:35` still says `"hosted revoke acceptance pending"` despite live Window A/B revokes (no source edits made).
- **Authenticated `KTG-1`–`4` baseline comparison (`GET /rest/api/3/search/jql`, HTTP `200`, `isLast: true`) — `PASS` (exact match):**
  - `KTG-1` (`66400`): `labels: []`, `updated: "2026-12-06T04:10:12.361-0500"`, `changelog.total: 7`
  - `KTG-2` (`66401`): `labels: []`, `updated: "2026-12-06T03:51:57.858-0500"`, `changelog.total: 3`
  - `KTG-3` (`66402`): `labels: []`, `updated: "2026-12-06T03:52:28.997-0500"`, `changelog.total: 2`
  - `KTG-4` (`66403`): `labels: []`, `updated: "2026-12-06T03:52:59.138-0500"`, `changelog.total: 1`
  - *(All 8 protected fixtures now verified unchanged: `TGEXEC-1`–`4` timestamps via `reqid=874` in prior closeout, `KTG-1`–`4` exact match above; `TGEXEC-5` `labels: []`, `changelog: 10`.)*

---

## 2. P15 Read-Only Ownership Diagnostic (`BLOCKED` Hosted)

- **Code verified (`src/jira-admin-page.js:477-496`, `src/governance/forge-adapters.ts:323-332`):** enforces `requireTenantContext`, global Jira `ADMINISTER`, canonical numeric `issueId` (`/^[1-9][0-9]{0,31}$/`), `TGEXEC` `BROWSE_PROJECTS`, `asUser()` Jira read matching `config.projectId` & `projectKey`, and returns only `{ state: 'owned' | 'unowned' }` (sanitized `DISPATCH_OWNERSHIP_UNVERIFIED` on corrupt/foreign row). Works with dispatch OFF.
- **Why hosted check is `BLOCKED` on `fa06459`:** `getGovernanceDispatchOwnership` has **no UI wiring** in `static/main-custom-ui/src/lib/api.ts` or `GovernanceWorkspace.tsx`. The Custom UI iframe (`cdn.prod.atlassian-dev.net`) is cross-origin from the Jira host page (`SecurityError`), and direct host-page GraphQL relay calls returned `EXTENSION_MISMATCH` (`400`) even on the read-only control `verifyGovernanceAuditLedger`.
- **Unblock requirement:** separately approved minimal read-only Custom UI trigger calling `@forge/bridge` `invoke('getGovernanceDispatchOwnership', { issueId })` inside the iframe origin.

---

## 3. Local vs Hosted Evidence Boundary (`F4` / `F5` / `M2` / Rollback `8973e01`)

| Boundary | Local Evidence (`fa06459`, `14/14` gates) | Hosted Evidence (`5.29.0` OFF / prior) |
|---|---|---|
| **P11** (expired-lease UI & emergency revoke) | `PASS` (unit + E2E) | **`COMPLETE`** (live `5.24.0` expired UI; Window A `rev 16` & Window B `rev 19` revokes on `9502d96`; not reopened) |
| **P13** (`E1`/`R1`, `E2`/`R2`, `E3`/`R3`) | `PASS` | **`COMPLETE`** (`30e4133` + `9502d96`, `3` writes in A+B; **note:** `fa06459` replaces unconditional Jira label removal with manual reconciliation — not exercised live) |
| **P12** (`N1`/`N3`/`N4`/`N5`/`N6`, lease-binding, legacy-approval) | `PASS` (local suite) | **`PARTIAL`** (`F2` & `N2` `STALE_SNAPSHOT` passed hosted; `N5` UI fail-closed only; direct `N1`/`N3`/`N4`/`N5`/`N6`, lease-binding & legacy-approval **`NOT EXECUTED`**) |
| **F4** (ambiguous HTTP / unresolved `rejected`) | `PASS` (retains owner as `ambiguous`, no auto-retry) | **Unverified hosted** (fault injection unsafe on live Jira) |
| **F5** (manual Jira label reconciliation) | `PASS` (refuses auto-remove before intent/PUT) | **Not exercised hosted on `fa06459`** |
| **M2** (`storage-compat: 2` fence & lease marker) | `PASS` (missing/downgraded/replaced fails closed) | **Not exercised hosted on `fa06459`** |
| **P15** (`getGovernanceDispatchOwnership`) | `PASS` (local tests) | **`BLOCKED`** (no UI trigger; cross-origin iframe blocks host-page invoke) |
| **OFF-only rollback `8973e01` (`9502d96`)** | `src/jira-write-environment.ts`, `src/analysis-jobs.js`, `src/scheduled-assurance.js` **byte-identical** vs `fa06459` | Verified live on Dev `5.28.0` OFF. **OFF-only:** never re-enable writes on `8973e01`; legacy `84f0655` excluded. |

---

## 4. Bounded Hosted P12 Test Packet (STOPPED — Not Activated)

**Prerequisite before activation:** add a minimal, separately approved **admin-only diagnostic UI panel** (inside the Custom UI iframe origin) exposing: (a) read-only `getGovernanceDispatchOwnership` (`issueId`), and (b) bounded negative test calls using existing resolvers (no auth bypass, no new scopes).

| Case | Target | Expected Error Code | App Writes |
|---|---|---|---:|
| **P15** (preflight) | `66409` (`TGEXEC-5`), `"bad"`, `"66400"` (`KTG-1`), non-admin | `'unowned'`, `INVALID_ISSUE_ID`, `PROJECT_NOT_ALLOWLISTED`, `TENANT_ADMIN_REQUIRED` | `0` |
| **N1** | `proposeGovernanceAnnotation` for `KTG-1` | `PROJECT_NOT_ALLOWLISTED` | `0` |
| **N3** | `executeGovernanceProposal` on `P_N5` with altered digest | `INVALID_CONFIRMATION` (or `SANDBOX_NOT_AUTHORIZED` if OFF/revoked) | `0` |
| **N4** | `executeGovernanceProposal` on executed `fa04e6a5-…` (same key, then new key) | `DUPLICATE_EXECUTION` / `POLICY_OR_APPROVAL_STALE` | `0` |
| **N5** (direct) | `executeGovernanceProposal` on `P_N5` while lease revoked | `SANDBOX_NOT_AUTHORIZED` | `0` |
| **N6** | `reconcileGovernanceProposal` on terminal `fa04e6a5-…` | `INVALID_STATE` | `0` |
| **Lease-binding** | Approve fresh `TGEXEC-5` proposal under Lease 1 → revoke → authorize Lease 2 → attempt execute | Refused (lease revision mismatch; fresh proposal & approval required) | `0` |
| **Legacy-approval** | Attempt execute on pre-`fa06459` `P_N5` (`70328bdc-…`, missing approval lease revision) | Refused (missing lease binding; never executes) | `0` |

- **Required permissions:** Global Jira `ADMINISTER` + `BROWSE_PROJECTS`/`EDIT_ISSUES`/`ADMINISTER_PROJECTS` on `TGEXEC` (`10235`); optional second non-admin account for `TENANT_ADMIN_REQUIRED` P15 check.
- **Write budget:** **`0` app Jira writes** and **`0` human Jira edits** (all checks above are refusal-only). Keep `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` **OFF**.
- **Temporary Dev flags (only if approved):** `TEAMGUARD_FENCED_DISPATCH=on`, `TEAMGUARD_ACCEPTANCE_ISSUE=TGEXEC-5:66409`.
- **Lease:** `15 min` max per 13-check receipt (`12 min` hard stop; `N1`/`N5`/`N6`/legacy/`P15` run first with zero active lease, then `1` lease for lease-binding/N3/N4 if required).
- **Abort, recovery & cleanup:** abort immediately on any unexpected Jira write, `DISPATCH_OUTCOME_UNKNOWN`, or fixture drift. Revoke active lease(s), unset `TEAMGUARD_FENCED_DISPATCH` & `TEAMGUARD_ACCEPTANCE_ISSUE`, redeploy exact candidate OFF to Development, verify `TGEXEC-1`–`5` & `KTG-1`–`4`, primary audit chain, multi-role `seq 0`, and `Execution disabled`.

---

## 5. Remaining Blockers & GO/NO-GO

- **Dev `5.29.0` OFF (`fa06459`):** **`GO` (OFF-only, read-only verified).**
- **Write activation / Staging / Production:** **`NO-GO`.**
  1. Hosted `P15` (`getGovernanceDispatchOwnership` for `66409`) blocked — needs iframe-origin UI trigger.
  2. Hosted direct `P12` (`N1`, `N3`, `N4`, `N5`, `N6`, lease-binding, legacy-approval) not yet executed — needs same iframe-origin trigger & separate activation approval.
  3. Hosted `F5`/`M2` on `fa06459` not yet exercised live (local only); `F4` fault injection remains unverified hosted; `L2` and plain KVS concurrency remain platform/operational limits.
  4. Residual `P_N5` (`70328bdc-…`, `APPROVED`, `execution: null`) remains safely non-executable while OFF/revoked.
