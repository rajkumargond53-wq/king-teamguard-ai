# Final Hosted Security Acceptance Plan — P11 / P12 / P13 / P15 (Gate Packet)

**Status:** **WINDOWS A & B EXECUTED ON `9502d96` (`5.24.0` → `5.25.0` → `5.26.0` → `5.27.0` → `5.28.0` OFF); CLEANUP COMPLETE — FULL EVIDENCE: [hosted-windows-a-b-5.25-5.27.md](hosted-windows-a-b-5.25-5.27.md)**
**Final Deployment:** Development **`5.28.0` OFF** (`Build 9502d96`, **`Runs on Atlassian` eligible**, `governance` indexes `ACTIVE`, only 3 `TEAMGUARD_GRAPH_PILOT_*` vars; Staging `3.1.0` OFF & Production `2.0.0` OFF empty/untouched).
**Individual P11–P15 outcomes (actual hosted evidence only, 22 December 2026 IST):**
- **P11:** **`COMPLETE`** — `5.24.0` OFF expired-lease visibility fix verified live (`Lease expired` amber pill, notice, no revoke panel); live `revokeGovernanceSandboxExecution` verified twice (Window A `rev 16`, Window B `rev 19` with `P_N5` `APPROVED`).
- **P12 (`N1`–`N6`):** **`PARTIAL`** — `F2` (`reqid=358`/`732`/`750`) & `N2` (`STALE_SNAPSHOT`, `reqid=363`, `0` app writes) **`PASS` hosted**; `N5` UI fail-closed verified (direct server `SANDBOX_NOT_AUTHORIZED` call **`NOT EXECUTED`**); `N1`, `N3`, `N4`, `N6` **`NOT EXECUTED`** (UI prevents raw payloads; `evaluate_script` unavailable).
- **P13 (`E2`/`R2`, `E3`/`R3`):** **`COMPLETE`** — Window A `E2` (`EXECUTED`, `history-243711`) & `R2` (`ROLLED_BACK`/`verified`, `keep-me` preserved), Window B `E3` (`EXECUTED`, `history-243715`) & `R3` (`ROLLBACK_CONFLICT` before `P11`, `status: "CONFLICT"`, `rollbackStatus: "conflict"`, `rev 5`, `0` app writes, human removal `history-243716`). Total app writes: **`3`** (`TGEXEC-5` restored `labels: []`, `changelog.total: 10`).
- **P14:** **`DOCUMENTED` *(NOT resolved)*** — `F4`, `F5`, `M2`, `L2`, plain KVS concurrency, and residual `P_N5` `APPROVED` (`70328bdc-…`, `rev 2`, `execution: null`) remain honestly disclosed.
- **P15:** **`PARTIAL`** — supported checks **`PASS`** (no `EXECUTING`/`pending` records, primary audit `seq 40` `b5922600…`, multi-role `seq 0`, `TGEXEC-1`–`4` timestamps exact match `reqid=874`); raw `dispatch-owner` KVS rows uninspectable via UI/CLI; post-Window-B batch GET for `KTG-1`–`4` timed out on browser `execute_url` approval (verified at Step 1 baseline `isLast: true`).
**Disposable fixture (ONLY permitted execution target):** **`TGEXEC-5`** (immutable ID **`66409`**, project `TGEXEC` ID **`10235`**, baseline `labels: []`, `changelog.total: 2`, `updated: 2026-12-21T13:30:00.404-0500`)
**Protected fixtures (MUST remain untouched):** `TGEXEC-1`–`4`, `KTG-1`–`4` (8 protected fixtures)
**Environments untouched:** Staging **`3.1.0` OFF** (`aea3fb4`, empty vars), Production **`2.0.0` OFF** (`641382b`, protected, empty vars)
**Date:** 22 December 2026 IST

> [!CAUTION]
> **Window A (`P12` `N1`–`N4`/`N6` + `P13` `E2`/`R2`) was NOT activated in this CLI session** because no authenticated `/browser` / `@forge/bridge` tool is available to run resolvers or verify actual Jira mutations safely. **Development remains strictly OFF.** **Window B requires separate explicit approval** (including recovery-budget choice in Section 5 below) before activating `TEAMGUARD_FENCED_DISPATCH=on`, setting `TEAMGUARD_ACCEPTANCE_ISSUE=TGEXEC-5:66409`, authorizing any storage-diagnostic lease, or performing any Jira write. **P10** (multi-role policy/grants) is **not** reopened here; **one-atlas-iytd** stays policy-free (`role-policy = null`, multi-role audit `seq 0`).

---

## 1. Required Permissions & Runtime Configuration

- **Acting identity:** Global Jira **`ADMINISTER`** + `BROWSE_PROJECTS`, `EDIT_ISSUES`, and `ADMINISTER_PROJECTS` on `TGEXEC` (`10235`) — verified baseline `Admin A` (`712020:fc0be0dc-bf62-43ce-a6d9-d158113a101d`).
- **Temporary Development-only env vars (never Staging/Production):**
  - `TEAMGUARD_FENCED_DISPATCH=on`
  - `TEAMGUARD_ACCEPTANCE_ISSUE=TGEXEC-5:66409`
- **MUST remain OFF/unset:** `TEAMGUARD_ANALYSIS_JOBS`, `TEAMGUARD_SCHEDULED_ASSURANCE`.
- **Lease duration:** `15 min` maximum per 13-check storage diagnostic receipt (`diagnostic-1.1.0` / `cas-2.0.0`). **Hard stop at `12 min`** inside any single window (do not extend; revoke and start a clean window if needed).
- **Pre-window baseline check:** verify `TGEXEC-1`–`5` and `KTG-1`–`4` (`labels`, `updated`, `changelog.total`), primary audit `seq 21`, multi-role `seq 0`, `role-policy = null`.

---

## 2. Exact Bounded Acceptance Matrix (P11, P12, P13, P15)

Already completed in Window 1 (`30e4133`, **do not repeat**): `E1` execution (`4921c4b2-…`) and `R1` rollback (`TGEXEC-5` restored `labels: []`, `changelog.total: 2`).

### Window A — `P12` (`N1`–`N4`, `N6`) + `P13` (`E2`/`R2`) *(1 lease, <= 12 min, max 2 app writes)*

| Case | ID | Setup & Exact Action | Expected Outcome / Error Code | App Jira Writes | Human Jira Edits |
|---|---|---|---|---:|---:|
| Non-`TGEXEC` refusal | **P12-N1** | Call `proposeGovernanceAnnotation` for a syntactically valid non-`TGEXEC` key (or verify F2 allowlist refusal) | Refused: **`PROJECT_NOT_ALLOWLISTED`** (zero Jira write / zero intent) | `0` | `0` |
| Stale snapshot refusal | **P12-N2** | Propose & approve on pristine `TGEXEC-5` → human adds temporary label (e.g. `p12-human-check`) → attempt execute | Refused: **`STALE_SNAPSHOT`** or pre-write `CONFLICT`; record unchanged; no app write | `0` | `1` add + `1` remove |
| Wrong digest refusal | **P12-N3** | Remove human label; attempt execute with altered `confirmationDigest` | Refused: **`INVALID_CONFIRMATION`** (no Jira write) | `0` | `0` |
| Execute for `E2` | **P13-E2** | Propose & approve fresh proposal on `TGEXEC-5` → execute with valid digest | **`EXECUTED`**; `teamguard-deferral-candidate` added; exactly 1 new changelog item | `1` | `0` |
| Duplicate submit refusal | **P12-N4** | Re-submit identical `idempotencyKey`, then submit fresh key on already-executed proposal | Refused: **`DUPLICATE_EXECUTION`** or **`POLICY_OR_APPROVAL_STALE`** (changelog unchanged) | `0` | `0` |
| Invalid reconcile refusal | **P12-N6** | Call `reconcileGovernanceProposal` on `EXECUTED` record | Refused: **`INVALID_STATE`** (zero Jira call) | `0` | `0` |
| Preserve unrelated label | **P13-R2** | Human adds second label (e.g. `keep-me`) to `TGEXEC-5` → roll back `E2` with valid digest | **`ROLLED_BACK`**, `rollbackStatus: verified`; **`teamguard-deferral-candidate` removed**, **`keep-me` preserved** (then human removes `keep-me` to restore `labels: []`) | `1` | `1` add + `1` remove |

### Window B — `P13` (`E3`/`R3`) + `P11` (Emergency Revoke) + `P12` (`N5`) + `P15` (Ownership) *(1 lease, <= 12 min, reconciled ordering & budget)*

| Step | ID | Setup & Exact Action | Expected Outcome / Error Code | App Jira Writes | Human Jira Edits |
|---|---|---|---|---:|---:|
| 1 | **P13-E3** | Fresh 13-check storage diagnostic & lease → propose, approve, execute on pristine `TGEXEC-5` | **`EXECUTED`**; label present; `dispatch-owner` released (`core.ts:432`) | `1` | `0` |
| 2 | **P13-R3** | **MUST run BEFORE `P11`:** Human removes `teamguard-deferral-candidate` directly in Jira (`TGEXEC-5` restored to `labels: []`) → attempt rollback on `E3` | Preflight detects missing label (`core.ts:458-466`) → **`ROLLBACK_CONFLICT`** (`status: 'CONFLICT'`, `rollbackStatus: 'conflict'`); or race between preflight & pre-PUT re-read (`core.ts:618`, `core.ts:710-713`) → **`ROLLBACK_ABORTED_NO_SEND`** (`rollbackStatus: null`, `dispatch-owner` released); **zero app Jira PUT** | `0` | `1` remove |
| 3 | **P_N5 prep** | On restored `TGEXEC-5` (`labels: []`), create & approve fresh proposal **`P_N5`** *(required because `E3` is already `CONFLICT`/`EXECUTED` and cannot test `P12-N5`)* | **`APPROVED`** (`0` Jira writes; never executed) | `0` | `0` |
| 4 | **P11** | With `P_N5` `APPROVED` and lease active, check **`I confirm immediate revocation…`** and click **`Revoke sandbox execution lease`** | UI calls `revokeGovernanceSandboxExecution`, displays **`executionAuthorized: false`** + new `revision`, sets in-session state **`revoked`**, hides revoke panel, logs **`SANDBOX_EXECUTION_REVOKED`** | `0` | `0` |
| 5 | **P12-N5** | Attempt execute on **`P_N5`** immediately after **P11** revocation | Refused: **`SANDBOX_NOT_AUTHORIZED`** (`0` Jira writes). *Note: `P_N5` remains `APPROVED` in storage (no delete/cancel proposal API exists without changing `src/`); safe because lease is revoked and dispatch is OFF.* | `0` | `0` |
| 6 | **P15** | Verify no pending `EXECUTING` / rollback `pending` records remain for `TGEXEC-5`; run `reconcile` only if any uncertain record exists; inspect logs & audit chain (`seq` delta matches exact events) | All proposals terminal (`EXECUTED`/`ROLLED_BACK`/`CONFLICT`) or non-executing `APPROVED` (`P_N5`); **`dispatch-owner`** released by atomic invariant (`core.ts:432`/`710`/`728`); raw KVS row limitation explicitly disclosed (no Forge CLI raw-entity reader) | `0` | `0` |

### Window B Budget Reconciliation & Safe Recovery Path

- **Why a strict `1`-app-write cap has a contingency gap:** On the clean happy path above, Window B performs exactly **`1` app Jira write** (`P13-E3`) only because `P13-R3`'s human removal already restores `TGEXEC-5:66409` to `labels: []`. If `P13-E3` succeeds and `P13-R3` is skipped, aborted, or fails with an unrelated edit leaving `teamguard-deferral-candidate` on `TGEXEC-5`, **an app-driven rollback (`rollbackGovernanceProposal`) requires a 2nd app Jira write**, exceeding the strict `1`-write cap.
- **Required approval choice (before activating Window B — never leave a modified issue without an authorized recovery path):**
  - **Option 1 (Recommended — Contingency Reserve):** Authorize **`1` planned app write (`E3`) + `1` contingency app-rollback reserve (`2` max)** so TeamGuard itself can roll back `TGEXEC-5:66409` if `R3` does not complete normally.
  - **Option 2 (Strict `1`-App-Write Cap + Human Recovery):** Keep **`1` app write max** and explicitly pre-authorize **manual human removal** of `teamguard-deferral-candidate` on `TGEXEC-5:66409` in Jira as the fallback restoration path.

### Total Maximum Budget
- **Windows:** `2` leases (`15 min` max each; stop at `12 min`)
- **App-caused Jira writes:** `2` in Window A (`E2`, `R2`) + `1` planned in Window B (`E3`, or `2` max with Option 1 contingency reserve) = **`3` planned (`4` with contingency)**.
- **Human Jira edits on `TGEXEC-5` only:** `N2` (add+remove), `R2` (add+remove), `R3` (remove). Restored to `labels: []` at close.
- **Core resolver invocations:** max `~48` (including 2× 2-call storage diagnostics, proposals, approvals, `P_N5`, negative checks, `E2`/`R2`/`E3`/`R3`, `P11` revoke, and audit checks).

---

## 3. P14 Residual Limitations Review (Explicitly NOT Claimed Resolved)

| Item | Severity | Actual Status | Honest Disclosure |
|---|---|---|---|
| **F4 — HTTP rejection classification** | Low | **UNVERIFIED HOSTED** | `DEFINITE_REJECT_STATUSES` (`400, 401, 403, 404, 422` → `'not-sent'`/`'rejected'`; `408, 409, 429, 5xx` → `'ambiguous'`). Cannot be safely provoked on hosted Jira; remains local-model evidence only. |
| **F5 — Concurrent human-edit ownership** | Low | **PARTIAL** | Step 1 pre-PUT re-read implemented (`30e4133`); unavoidable window remains between re-read and Jira applying idempotent label PUT. Step 2 (changelog ownership evidence) touches locked sources and is **not** implemented. |
| **M2 — Legacy rollback risk** | Medium | **PARTIAL** | `cas-2.0.0` / `diagnostic-1.1.0` / `storage-compat: 2` / `revokeGovernanceSandboxExecution` enforced. Legacy `84f0655` cannot be retroactively blocked if an operator forces rollback with dispatch enabled. **Rule:** revoke leases & keep dispatch OFF before rolling back. |
| **L2 — Administrator availability** | Low | **PARTIAL** | Pending transition cancellations preserve history without deleting records. If a tenant drops below `2` global Jira admins while a two-admin policy is active, an external Atlassian Org Admin must appoint a second admin. |
| **Plain KVS concurrent job state (P08/P09)** | Low | **PLATFORM LIMIT** | `store.transact()` guarantees atomic `chunkKey` + `jobKey` commits (zero orphan chunks; verified hosted in P09: `0/0/0/0/0`). Because plain Forge KVS keys lack conditional CAS, concurrent duplicate `advance()` calls for the exact same page index remain atomic last-writer-wins (never mismatched). Isolated from the `governance` entity. |

---

## 4. Abort Conditions, Cleanup & Rollback

### Immediate Abort Triggers
- Any request, proposal, or Jira edit targets any key other than **`TGEXEC-5`** (`66409`), or any of **`TGEXEC-1`–`4` / `KTG-1`–`4`** changes.
- Either 13-check storage diagnostic fails (`< 13` checks or `cleanupVerified !== true`), or either audit chain fails verification.
- Unexpected **`DISPATCH_OUTCOME_UNKNOWN`**, resolver timeout after reservation, or changelog delta exceeds expected count.
- Any window reaches `12 min` elapsed, or Staging/Production shows any change.

### Mandatory Cleanup & OFF Rollback (Even on Abort)
1. **Immediate kill switch (F1):** If any lease is active, click **`Revoke sandbox execution lease`** (`P11`, single atomic conditional transaction — blocks new reservations immediately).
2. Restore any temporary human label on `TGEXEC-5` back to `labels: []` (if left clean).
3. Unset **both** temporary variables:
   - `forge variables unset -e development TEAMGUARD_FENCED_DISPATCH`
   - `forge variables unset -e development TEAMGUARD_ACCEPTANCE_ISSUE`
4. Redeploy exact validated candidate **`9502d96` / `8973e01`** OFF to Development:
   `forge deploy --non-interactive -e development`
5. Verify `forge variables list -e development` shows only the 3 `TEAMGUARD_GRAPH_PILOT_*` vars; Staging & Production empty.
6. Verify **`TGEXEC-1`–`5`** (`TGEXEC-5` `labels: []`) and **`KTG-1`–`4`** exact state, primary & multi-role (`seq 0`) audit chains, and zero revoke UI panel when OFF / expired / revoked.
7. **Roll-forward rule (M2):** never roll back to legacy `84f0655` with dispatch enabled or an unrevoked lease.

---

## 5. Approval Gate (STOPPED Here)

1. **Hosted `/browser` check (`5.24.0` OFF) & Window A (`P12` `N1`–`N4`/`N6` + `P13` `E2`/`R2`):** Run from an interactive session with authenticated `/browser` access (CLI lacks `@forge/bridge` / browser MCP).
2. **Window B (`P13` `E3`/`R3` → `P_N5` → `P11` revoke → `P12` `N5` → `P15` ownership):** Requires **separate explicit approval** specifying **Option 1 (`1` planned app write + `1` contingency app-rollback reserve)** OR **Option 2 (strict `1`-app-write cap + authorized human removal fallback on `TGEXEC-5:66409`)**, strictly on Development **`one-atlas-iytd.atlassian.net`**, with mandatory cleanup back to **`9502d96` / `8973e01` OFF**.
