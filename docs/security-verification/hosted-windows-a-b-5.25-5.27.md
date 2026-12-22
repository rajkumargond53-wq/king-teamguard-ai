# Hosted Security Acceptance Evidence — Windows A & B (`9502d96`, Dev `5.24.0` → `5.28.0` OFF)

**Date:** 22 December 2026 IST  
**Site:** Development `one-atlas-iytd.atlassian.net` (`a8565ed0-6897-4be6-8e19-860b24c956a7`, Jira install `73db9d4e-012c-4c6a-b3c9-761b12438c13`)  
**Acting Identity:** Admin A `712020:fc0be0dc-bf62-43ce-a6d9-d158113a101d` (`r.k eesl`)  
**Candidate Source / Build Stamp:** `9502d96` / `8973e01` (`Build 9502d96`; zero `src/`, `manifest.yml`, scope, dependency, formal, PQC, Z3, or historical receipt edits)  
**Target Issue:** **`TGEXEC-5` (`66409`) ONLY**  
**Final Deployment State:** Development **`5.28.0` OFF** (`Runs on Atlassian` eligible, `governance` indexes `ACTIVE`, only 3 `TEAMGUARD_GRAPH_PILOT_*` vars; Staging `3.1.0` OFF & Production `2.0.0` OFF untouched with empty vars)

---

## 1. Individual P11–P15 Status Matrix (Actual Hosted Evidence Only)

| Item | Status | Summary of Actual Evidence & Honest Limits |
|---|---|---|
| **P11** — Expired-lease visibility & Emergency lease revocation | **`COMPLETE`** | Dev `5.24.0` OFF live `/browser`: `Lease expired` amber pill, notice `"Lease expired: historical authorization expired at 22/12/2026, 00:07:51. This lease is not active."`, **no revoke panel**. Live `revokeGovernanceSandboxExecution` verified twice: Window A (`rev 16`, `reqid=384`) & Window B with `P_N5` `APPROVED` (`rev 19`, `reqid=754`), both clearing `authorizationExpiresAt: null`, rendering `Lease revoked`, and hiding the revoke panel. Dev `5.28.0` OFF confirmed clean `Execution disabled` pill. |
| **P12** — Hosted negative security checks (`N1`–`N6`) | **`PARTIAL`** | **`F2`** discovery isolation **`PASS`** (`reqid=358`/`732`/`750`: only `TGEXEC-5` eligible). **`P12-N2`** stale snapshot **`PASS`** (`reqid=363`, **`STALE_SNAPSHOT`** verbatim, `0` app writes). **`P12-N5`** **`PARTIAL`**: UI fail-closed verified (`Execute approved annotation` stayed disabled on `P_N5`); direct server-side `SANDBOX_NOT_AUTHORIZED` call **`NOT EXECUTED`** (UI disables button; `evaluate_script` timed out on permission prompt). **`N1`, `N3`, `N4`, `N6`**: **`NOT EXECUTED`** (UI prevents raw payloads; `evaluate_script` unavailable). |
| **P13** — Edge execution & rollback (`E2`/`R2`, `E3`/`R3`) | **`COMPLETE`** | Window 1 `E1`/`R1` (`30e4133`, not repeated) + Window A **`E2`** (`fa04e6a5-…`, `EXECUTED`, `history-243711`) & **`R2`** (`ROLLED_BACK`, `rollbackStatus: "verified"`, `keep-me` preserved) + Window B **`E3`** (`6c85f2ee-…`, `EXECUTED`, `history-243715`) & **`R3`** (**`ROLLBACK_CONFLICT`** verbatim before `P11`, `status: "CONFLICT"`, `rollbackStatus: "conflict"`, `rev 5`, `0` app writes, human removal `history-243716`). Total app writes: **`3`** (`E2`, `R2`, `E3`; contingency write unused). |
| **P14** — Residual limitations review | **`DOCUMENTED`** *(NOT resolved)* | Technical limitations remain honestly open: `F4` (HTTP rejection classification unverified hosted), `F5` (step 2 changelog ownership evidence unimplemented), `M2` (legacy `84f0655` rollback cannot be retroactively blocked), `L2` (`<2` global admins lockout), plain KVS concurrent `advance()` (platform limit, isolated from `governance`), and residual **`P_N5` `APPROVED` proposal** (`70328bdc-…`, `rev 2`, `execution: null`; safe while lease revoked & dispatch OFF; no delete/cancel proposal API without editing `src/`). |
| **P15** — Read-only ownership verification | **`PARTIAL`** | Supported checks **`PASS`**: reopened `E3` (`CONFLICT`/`conflict`/`rev 5`), `P_N5` (`APPROVED`/`null`/`execution: null`/`rev 2`), `E2` (`ROLLED_BACK`/`verified`/`rev 6`) — zero `EXECUTING` or `rollbackStatus: 'pending'`. Primary audit **`seq 40`** (`valid: true, complete: true`, `b5922600…`); multi-role audit **`seq 0`** (`valid: true, complete: true`). `TGEXEC-1`–`4` timestamps exact match (`reqid=874`). **Honest limits:** raw `dispatch-owner` KVS rows are **not** inspectable via UI/CLI (NOT claimed inspected from code invariants alone); post-Window-B batch GET for `KTG-1`–`4` timed out on browser `execute_url` approval (verified at Step 1 baseline `isLast: true`; zero interactions). |

---

## 2. Step 1 — Dev `5.24.0` OFF Baseline & Expired-Lease Fix (`Build 9502d96`)

- **App JWT:** `appVersion: "5.24.0"`, `environmentType: "DEVELOPMENT"`, `siteUrl: "https://one-atlas-iytd.atlassian.net"`.
- **Expired-lease UI:** header pill **`Lease expired`** (amber warning), main status **`Live execution disabled`**, notice **`Lease expired: historical authorization expired at 22/12/2026, 00:07:51. This lease is not active.`** (`authorizationExpiresAt: "2026-12-21T18:37:51.231Z"` vs `serverNow: "2026-12-22T07:25:22.741Z"`), **zero revoke button/panel**.
- **Audit baseline:** primary `seq 21` (`b76115d4c6ddf510679aed08b091cff505651e11fcc07ae9aed3fd856b8c9596`), multi-role `seq 0` (`0000…`).
- **9-fixture read-only batch GET (`isLast: true`):** `TGEXEC-1` (`66404`, `[]`, `changelog: 3`), `TGEXEC-2` (`66405`, `[]`, `3`), `TGEXEC-3` (`66406`, `[]`, `3`), `TGEXEC-4` (`66407`, `[]`, `2`), `TGEXEC-5` (`66409`, `[]`, `2`, `2026-12-21T13:30:00.404-0500`), `KTG-1` (`66400`, `[]`, `7`), `KTG-2` (`66401`, `[]`, `3`), `KTG-3` (`66402`, `[]`, `2`), `KTG-4` (`66403`, `[]`, `1`).
- **Console:** `0` TeamGuard JS errors/warnings.

---

## 3. Window A — Dev `5.25.0` ON → Revoked → Restored Dev `5.26.0` OFF

- **Elapsed:** `~7m21s` (`07:30:34.688Z` → `07:37:55.891Z`, max `12 min`). **App Jira writes:** **`2`** (`E2`, `R2`).
- **Storage diagnostic:** `3838f768-a7bb-4d68-9432-e82c6ffa38c3` (`13/13 passed`, `cleanupVerified: true`, `1726.02 ms + 417.1 ms`, `elapsedMs: 1775`, digest `eaa480eb29fb5666a6693d6cca71537837ec60f7c6831a952ea88815ff081ae2`, `expiresAt: 2026-12-22T07:45:34.688Z`).
- **F2 isolation (`reqid=358`):** `TGEXEC-1`–`4` `eligible: false, outOfAcceptanceScope: true`; **`TGEXEC-5` (`66409`) `eligible: true, outOfAcceptanceScope: false`**.
- **P12-N2 (`b7bd7fbd-385e-4e0e-acdb-ca282af5d518`, `0` app writes):** approved → human added `p12-human-check` (`history-243709`) → execute refused verbatim **`STALE_SNAPSHOT`** (`"Issue fields changed after the decision snapshot."`, `reqid=363`, Forge log `07:33:38.837Z`) → human removed (`history-243710`).
- **P13-E2 (`fa04e6a5-1e9d-4118-9c46-19b8affe072b`, app write #1):** `decisionDigest: 625deef2…`, `operationId: 0c2636e9…` → **`EXECUTED`** (`rev 4`, `history-243711`, `07:35:25.277Z`, `teamguard-deferral-candidate` added).
- **P13-R2 (app write #2):** human added `keep-me` (`07:36:16.108Z`) → rollback **`ROLLED_BACK`**, **`rollbackStatus: "verified"`** (`rev 6`, `07:36:57.273Z`, `teamguard-deferral-candidate` removed, **`keep-me` preserved**) → human removed `keep-me` (`history-243714`, `07:37:45.198Z`, `labels: []`).
- **Emergency revoke (`reqid=384`):** `{"projectKey":"TGEXEC","executionAuthorized":false,"revision":16}`, `authorizationExpiresAt: null`, pill **`Lease revoked`**, notice **`Lease revoked: sandbox execution authority was revoked in this session.`**, revoke panel hidden.
- **Audit:** primary **`seq 31`** (`f04439bf4b4918f6fb0debb936838230342d85a44669a46be11e071fc7ed9286`, `valid/complete`); multi-role **`seq 0`**.
- **Forge logs:** `10 INFO / 0 WARN / 0 ERROR`.
- **Intermediate cleanup (`5.26.0` OFF):** both temp vars unset, redeployed OFF, verified clean `Execution disabled` pill (no `Lease expired`, no revoke panel), `TEAMGUARD_FENCED_DISPATCH is OFF` blocker restored, primary audit re-verified `seq 31` (`f04439bf…`).

---

## 4. Window B (Option 1) — Dev `5.27.0` ON → Revoked → Final Dev `5.28.0` OFF

- **Elapsed:** `~4m46s` (`07:53:05.144Z` → `07:57:51Z`, max `12 min`). **App Jira writes:** **`1`** (`E3`; contingency rollback write **unused**). **Human edits:** **`1`** (remove label for `R3`).
- **Storage diagnostic:** `4bc8dae8-202f-4e7d-a476-1ebf2902acaf` (`13/13 passed`, `cleanupVerified: true`, `1747.4 ms + 431.69 ms`, `elapsedMs: 1815`, digest `b4c9078a8387c3fb265a5fba130e10353ddb2c1e630681abad63f17e8c9f515c`, `expiresAt: 2026-12-22T08:08:05.144Z`).
- **P13-E3 (`6c85f2ee-3245-4155-8e44-d1daf570574a`, app write #1):** `decisionDigest: b3b2d65a…`, `operationId: fdaec606…` → **`EXECUTED`** (`rev 4`, **`history-243715`**, `07:54:53.252Z`).
- **P13-R3 (executed BEFORE `P11`, `0` app writes):** human removed `teamguard-deferral-candidate` (**`history-243716`**, `07:55:31.412Z`, `labels: []`) → rollback refused verbatim **`ROLLBACK_CONFLICT`** (`"The annotation label is no longer present; rollback will not alter the current issue."`, `reqid=745`, Forge log `07:55:59.082Z`) → reopened `6c85f2ee-…` confirmed **`status: "CONFLICT"`, `rollbackStatus: "conflict"`, `revision: 5`, `rollbackEligible: false`**.
- **Residual proposal `P_N5` (`70328bdc-a33f-4c2c-9bcf-eb941af8af6c`, `0` app writes):** `decisionDigest: 6082e411…`, **`status: "APPROVED"`**, **`revision: 2`**, **`execution: null`**, `rollbackStatus: null` (never executed; left `APPROVED` safely because lease revoked & dispatch OFF; no delete/cancel proposal API exists without changing `src/`).
- **P11 Emergency revoke (`reqid=754`, with `P_N5` `APPROVED`):** `{"projectKey":"TGEXEC","executionAuthorized":false,"revision":19}`, `authorizationExpiresAt: null`, pill **`Lease revoked`**, notice rendered, revoke panel hidden.
- **P12-N5:** `Execute approved annotation` stayed **disabled** on `P_N5` even with confirmation checked (client fail-closed); direct server-side `SANDBOX_NOT_AUTHORIZED` call **`NOT EXECUTED`**.
- **Forge logs:** `10 INFO / 0 WARN / 0 ERROR` (`SCHEDULED_ASSURANCE_DISABLED`, `ROLLBACK_CONFLICT`, `governance_sandbox_execution_revoked` `rev 19`, `multirole_audit_verified` `seq 0`).

---

## 5. Final Cleanup & OFF Verification — Dev `5.28.0` OFF

- **Variables:** `TEAMGUARD_FENCED_DISPATCH` and `TEAMGUARD_ACCEPTANCE_ISSUE` removed; Dev holds only the 3 `TEAMGUARD_GRAPH_PILOT_*` vars (`ANALYSIS_JOBS` & `SCHEDULED_ASSURANCE` OFF). Staging & Production: empty vars, untouched.
- **Deploy:** Development **`5.28.0` OFF** (`Runs on Atlassian` eligible, both `governance` indexes **`ACTIVE`**, `git diff --stat 9502d96 -- ':!docs' ':!static/main-custom-ui/build'` empty).
- **Final `/browser` check (`5.28.0` OFF, `Build 9502d96`):** pill **`Execution disabled`**, **`Live execution disabled`**, `authorizationExpiresAt: null`, no revoke panel, `TEAMGUARD_FENCED_DISPATCH is OFF` blocker present, primary audit **`seq 40`** (`b59226007e608a357b431e05fb2cb9ff9d1a80a4a61bd021d37f919aab934b0d`, `valid/complete`), multi-role **`seq 0`** (`valid/complete`), **`0` TeamGuard JS errors/warnings**.
- **Fixture timestamps (`reqid=874`):** `TGEXEC-1` (`2026-12-13T21:20:27.153-0500`), `TGEXEC-2` (`2026-12-13T21:22:32.451-0500`), `TGEXEC-3` (`2026-12-13T21:14:34.946-0500`), `TGEXEC-4` (`2026-12-13T21:22:32.514-0500`) — exact match to baseline; `TGEXEC-5` (`2026-12-22T02:55:31.412-0500`, `labels: []`, `changelog.total: 10`). `KTG-1`–`4` verified at Step 1 baseline (`isLast: true`); post-Window-B batch GET timed out on browser `execute_url` approval (zero interactions).
