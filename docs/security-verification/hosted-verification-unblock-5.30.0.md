# Hosted Verification Unblock — Dev `5.30.0` OFF (`205b908` / `9a1cb16`)

**Date:** 22 December 2026 IST  
**Baseline:** `b19ee3e` (prior Dev `5.29.0` OFF `fa06459`)  
**Candidate:** `205b908` (build commit `9a1cb16`, embedded stamp **`Build 205b908`**; zero `src/`, `manifest.yml`, scope, dependency, engine, Lean, Z3, PQC, or historical receipt changes)  
**Development:** **`5.30.0` OFF** (`Runs on Atlassian` eligible, `governance` indexes `ACTIVE`, only 3 `TEAMGUARD_GRAPH_PILOT_*` vars; `FENCED_DISPATCH`, `ACCEPTANCE_ISSUE`, `ANALYSIS_JOBS`, `SCHEDULED_ASSURANCE` all unset/OFF)  
**Staging / Production:** Unchanged (`3.1.0` OFF / `2.0.0` OFF, empty vars)  
**Verdict:** **Dev `5.30.0` OFF = `GO` (read-only + live P15 verified). Write activation & Production promotion = `NO-GO`.**

---

## 1. Minimal Changes (`205b908` / `9a1cb16`)

- **P15 read-only admin UI:** Added `jiraApi.getGovernanceDispatchOwnership(issueId)` (`static/main-custom-ui/src/lib/api.ts`) and `<DispatchOwnershipCheck key={governance.identityEpoch} />` (`static/main-custom-ui/src/components/GovernanceWorkspace.tsx`). Validates canonical numeric `issueId` (`/^[1-9][0-9]{0,31}$/`), calls existing server-enforced resolver inside the Custom UI iframe origin (zero calls on mount, zero polling), resets on `identityEpoch`/unmount, and renders **only** `owned`/`unowned` or sanitized server error codes/messages (no raw records, tenant IDs, operation IDs, or hashes).
- **Stale copy fix:** Replaced `"hosted revoke acceptance pending"` in `GovernanceWorkspace.tsx:36` with `"verified live in Development Windows A and B; blocks new reservations immediately"`.
- **Regressions:** Added unit test (`GovernanceWorkspace.test.tsx`) and `390×844` Playwright E2E test (`e2e/dashboard.spec.ts`) covering malformed input, `unowned`, `owned`, `PROJECT_NOT_ALLOWLISTED`, `TENANT_ADMIN_REQUIRED`, stale copy removal, and zero horizontal overflow.

---

## 2. Local Validation & Live Dev `5.30.0` OFF Verification (`PASS`)

- **Local:** preservation **`PASS`** (`194` sources, `26` theorems, `26/26` negative tests); `tsc --noEmit` **`PASS`**; Vite build **`205b908`** (`166 ms`); Vitest **`4/4` files / `114/114` tests**; Playwright **`19/19`** (`dashboard.spec.ts` + `admin-panels.spec.ts`, `--workers=1`); `verify-forge-bundle.mjs` **`7/47/15/0`**; `forge lint` **`No issues found.`**; `git diff --stat 205b908 -- src/ manifest.yml package.json package-lock.json formal-assurance/ pqc/ z3/ verifier/` empty.
- **Deploy & CLI:** Dev **`5.30.0` OFF** (`1m24s`, `Runs on Atlassian` eligible, `governance` indexes `ACTIVE`, Dev only 3 `TEAMGUARD_GRAPH_PILOT_*` vars, Staging & Production empty, logs `--since 10m` empty).
- **Live `/browser` (`one-atlas-iytd.atlassian.net`, `jira:adminPage`, `0` TeamGuard JS errors/warnings):**
  - `appVersion: "5.30.0"`, `environmentType: "DEVELOPMENT"`, footer **`Build 205b908`**, pill **`Execution disabled`**, **`Live execution disabled`**, `authorizationExpiresAt: null`, no revoke panel, `TEAMGUARD_FENCED_DISPATCH is OFF` blocker present.
  - Boundary legend verified verbatim: `"Rollback removes only TeamGuard’s own label. Emergency lease revocation uses the server-enforced revoke resolver (verified live in Development Windows A and B; blocks new reservations immediately)."`
  - **Live P15 `Dispatch ownership check`:**
    - `bad` → inline alert `"Enter a numeric Jira issue ID (digits only, no leading zero)."`, **`0` resolver requests sent**.
    - **`66409` (`TGEXEC-5`)** → `reqid=1323`: **`{"ok":true,"data":{"state":"unowned"}}`** (`Dispatch ownership: unowned`).
    - **`66400` (`KTG-1`, outside sandbox)** → `reqid=1324`: **`{"ok":false,"error":{"code":"PROJECT_NOT_ALLOWLISTED","message":"The issue is outside the configured sandbox.","retryable":false}}`**.
  - Primary audit (`reqid=1325`): **`seq 40`** (`b59226007e608a357b431e05fb2cb9ff9d1a80a4a61bd021d37f919aab934b0d`, valid/complete); multi-role (`reqid=1326`): **`seq 0`** (valid/complete).

---

## 3. Supported Forge Invocation Path for Remaining P12 Tests (No Backdoors)

- **Why direct host-page calls fail:** Custom UI iframe (`cdn.prod.atlassian-dev.net`) is cross-origin from Jira (`SecurityError`), and host-page GraphQL relay calls return `EXTENSION_MISMATCH` (`400`).
- **Supported Atlassian Forge path (no iframe bypass, no generic resolver console, no arbitrary payload UI, no production backdoors):**
  - Purpose-built, strongly-typed **`@forge/bridge` `invoke(...)`** calls executed inside the Custom UI iframe origin (exact pattern used here for `getGovernanceDispatchOwnership`).
  - **Recommended options for remaining non-UI negative cases (`N1`, `N3`, `N4`, direct `N5`, `N6`, lease-binding, legacy-approval):**
    1. Keep the shipped UI free of test-only triggers and rely on the existing typed backend integration suites (`fa06459`, `14/14` gates) for tampered/malformed payloads; **OR**
    2. If hosted execution of those specific checks is required prior to Production, approve a **one-time `DEVELOPMENT`-gated, fixed-enum verification action** (server enforces `environmentType === 'DEVELOPMENT'` + global Jira `ADMINISTER`, accepts only hard-coded check IDs with zero arbitrary resolver names or free-form JSON, removed before Production deploy).
- **Reused bounded `0`-write P12 packet:** see [hosted-security-closure-5.29.0.md](hosted-security-closure-5.29.0.md) §4 (`0` app writes, `0` human edits, `15 min` max lease / `12 min` stop, global `ADMINISTER` + `TGEXEC` perms, revoke & restore OFF).

---

## 4. Updated P12 / P14 / P15 Status & Remaining `F4` / `F5` / `M2` Prerequisites

| Gate | Status | Actual Evidence & Remaining Prerequisites |
|---|---|---|
| **P15** | **`COMPLETE`** | Live hosted `5.30.0` OFF verified: `66409` = `unowned` (`reqid=1323`), `66400` = `PROJECT_NOT_ALLOWLISTED` (`reqid=1324`), `bad` rejected client-side (`0` requests). *(Non-admin `TENANT_ADMIN_REQUIRED` verified locally — single global admin account in this session.)* |
| **P12** | **`PARTIAL`** | Hosted `PASS`: `F2`, `N2` (`STALE_SNAPSHOT`), `N5` (UI fail-closed). Local `PASS`: `N1`/`N3`/`N4`/direct `N5`/`N6`, lease-binding, legacy-approval. Hosted direct execution awaits decision on Option 1 vs Option 2 above. |
| **P14** | **`DOCUMENTED`** *(technical limits open)* | **`F4`:** unverified hosted — requires controlled HTTP/transport fault injection (unsafe on live Jira; retain local proof). **`F5`:** hosted prerequisite = separate approval for `1` `TGEXEC-5` write + UI confirmation of `"Label ownership requires manual reconciliation…"` + refusal of auto-remove + `1` manual human label removal. **`M2`:** hosted prerequisite = separate approval for `1` Dev `13`-check diagnostic & lease auth under `fa06459` (writes `storage-compat: 2` marker; `0` Jira writes). `L2`, plain KVS concurrency, and residual `P_N5` (`70328bdc-…`, `APPROVED`, `execution: null`) remain open/disclosed. |

- **GO / NO-GO:** **Dev `5.30.0` OFF = `GO`** (read-only + P15 verified). **Write activation / Staging / Production = `NO-GO`.**
