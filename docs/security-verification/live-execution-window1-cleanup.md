# Live Execution Acceptance — Window 1 (`E1`/`R1`) & Safety Cleanup (`5.17.0` → `5.18.0` OFF)

- **Branch:** `feature/project-superintelligence`
- **Last confirmed commit before resume:** `4daee78` (Gate `[A3]` storage diagnostic `13/13 PASS`, receipt `fc88d51f-668e-4a3f-80d3-bc277e0e9b6e`)
- **Validated source commit (deployed unchanged):** `30e4133` (`Build 30e4133` UI stamp; zero source, manifest, scope, policy, permission, or engine changes)
- **Active Development version after cleanup:** **`5.18.0`** (`2026-12-21T19:21:03.251Z`, **`Runs on Atlassian` eligible**, **all runtime flags OFF**)
- **Staging / Production:** **Unchanged** (`Staging 3.0.0` `84f0655`, `Production 2.0.0` `641382b`, zero variables)
- **Evidence provenance:** Window 1 execution/rollback evidence was **recovered intact** from interrupted session artifacts (`0a2d262b-e84e-4944-8864-b61481e31e5b` / `78bf2e31-3a02-48b5-99bd-5d5439890789`, including raw Jira JQL output `steps/722/output.txt` and UI snapshot `steps/715/output.txt`). E1/R1 were **not repeated**.

---

## 1. Recovered Gate `[A3]` Lease Authorization & `[A4]` Window 1 Results — **PASS**

### `[A3]` Lease Authorization (Development `5.17.0`, `Build 30e4133`, `one-atlas-iytd.atlassian.net`)
- Reused 13/13 verified storage receipt **`fc88d51f-668e-4a3f-80d3-bc277e0e9b6e`** (`forge-storage-diagnostic-1.1.0` / `forge-custom-entity-cas-2.0.0`, `completedAt: 2026-12-21T18:22:51.231Z`, **`expiresAt: 2026-12-21T18:37:51.231Z`**, digest `18e91c1bc942543ace24aa1d2632ce6b15e07a5220d24635f3fa115a0a84a388`).
- Configured reserved sandbox project `TGEXEC` (`"Sandbox project configured by Jira. Execution remains disabled until separately authorized."`).
- Separately authorized sandbox execution: `"Sandbox authorization succeeded. Jira execution requires an approved proposal and explicit confirmation."`, `"Sandbox execution separately authorized until 00:07:51"` (IST = `2026-12-21T18:37:51Z`).

### F2 Server-Side Issue Discovery Isolation — **PASS**
- `"Load eligible sandbox issues"` returned **only** `"TGEXEC-5 · Disposable Live Execution Acceptance Test (Do Not Edit)"`.
- Protected fixtures **`TGEXEC-1`, `TGEXEC-2`, `TGEXEC-3`, `TGEXEC-4` were completely absent** from the dropdown.

### `E1` — Propose, Approve, Execute on `TGEXEC-5` (`id: "66409"`) — **PASS**
- `decisionId`: **`4921c4b2-8c63-402a-a9e3-2eeadb2931dd`** (`dualApproval` unchecked; `policyVersion: "phase4b-annotation-policy-1.0.0"`).
- `proposer` / acting account: `712020:fc0be0dc-bf62-43ce-a6d9-d158113a101d` (`[redacted-admin-a]`).
- `decisionDigest`: `5ff9be74befcab2abbc0348ce23abaa736748ae5e475b0abf65c89c7442347ce`.
- `snapshotHash`: `60d122054fd51fd1aa4abb886079ebdf00d1d97635d8327922fd9035ff4315e3`.
- Proposed change: `{ "issueKey": "TGEXEC-5", "projectKey": "TGEXEC", "field": "labels", "operation": "add-label", "before": [], "after": ["teamguard-deferral-candidate"] }` (`projectIds: ["10235"]`, `issueIds: ["66409"]`).
- Transitions: `PENDING_APPROVAL` (`0/1`) → `APPROVED` (`1/1`) → **`EXECUTED`**.
- Jira changelog item **`243707`** (`2026-12-21T13:29:36.426-0500` / `18:29:36.426Z`): `labels` `""` → `"teamguard-deferral-candidate"`.

### `R1` — Rollback on `TGEXEC-5` (`id: "66409"`) — **PASS**
- Transition: `EXECUTED` → **`ROLLED_BACK`** (rollback read-back: `"Jira read-back · TGEXEC-5 · governance annotation absent · editable"`).
- Jira changelog item **`243708`** (`2026-12-21T13:30:00.404-0500` / `18:30:00.404Z`): `labels` `"teamguard-deferral-candidate"` → `""`.
- Post-rollback `TGEXEC-5` labels: **`[]`** (`changelog.total: 2`, exact add + remove).

### Audit Chains (Post-`R1`) — **PASS**
- **Primary ledger:** `valid: true`, `complete: true`, `issue: null`, `sequence: 21`, `verifiedThrough: 21`, `headHash: b76115d4c6ddf510679aed08b091cff505651e11fcc07ae9aed3fd856b8c9596`.
- **Multi-role ledger:** `"Multi-role audit: verified"` / `"The ledger holds no events yet."` (Forge log `2026-12-21T18:30:16.053Z`: `{"event":"multirole_audit_verified","valid":true,"complete":true,"sequence":0}`).
- **Console errors during Window 1:** `0` TeamGuard JS errors / `0` warnings (`35` Atlassian host/adblocker/Statsig noise entries).

---

## 2. Recovered Post-`R1` Jira Fixture Integrity Check (`steps/722/output.txt`, `isLast: true`) — **PASS**

Single batch read-only query `GET /rest/api/3/search/jql?jql=project%20in%20(TGEXEC,KTG)&fields=key,labels,updated,project&expand=changelog&maxResults=20` returned exact **9 issues** (`isLast: true`):

| Key | `id` | `project.key` (`id`) | `labels` | `updated` | `changelog.total` | Status |
|---|---|---|---|---|---|---|
| `TGEXEC-5` | `"66409"` | `TGEXEC` (`"10235"`) | `[]` | `"2026-12-21T13:30:00.404-0500"` | `2` | **RESTORED (`[]`, 1 add + 1 remove)** |
| `TGEXEC-4` | `"66407"` | `TGEXEC` (`"10235"`) | `[]` | `"2026-12-13T21:22:32.514-0500"` | `2` | **EXACT MATCH** |
| `TGEXEC-3` | `"66406"` | `TGEXEC` (`"10235"`) | `[]` | `"2026-12-13T21:14:34.946-0500"` | `3` | **EXACT MATCH** |
| `TGEXEC-2` | `"66405"` | `TGEXEC` (`"10235"`) | `[]` | `"2026-12-13T21:22:32.451-0500"` | `3` | **EXACT MATCH** |
| `TGEXEC-1` | `"66404"` | `TGEXEC` (`"10235"`) | `[]` | `"2026-12-13T21:20:27.153-0500"` | `3` | **EXACT MATCH** |
| `KTG-4` | `"66403"` | `KTG` (`"10234"`) | `[]` | `"2026-12-06T03:52:59.138-0500"` | `1` | **EXACT MATCH** |
| `KTG-3` | `"66402"` | `KTG` (`"10234"`) | `[]` | `"2026-12-06T03:52:28.997-0500"` | `2` | **EXACT MATCH** |
| `KTG-2` | `"66401"` | `KTG` (`"10234"`) | `[]` | `"2026-12-06T03:51:57.858-0500"` | `3` | **EXACT MATCH** |
| `KTG-1` | `"66400"` | `KTG` (`"10234"`) | `[]` | `"2026-12-06T04:10:12.361-0500"` | `7` | **EXACT MATCH** |

*(No fresh Jira JQL re-read was possible from this CLI-only resume session because browser MCP is absent; zero Jira writes occurred after `2026-12-21T18:30:00.404Z`.)*

---

## 3. Safety Cleanup Executed (`2026-12-21T19:19–19:21Z` / `2026-12-22T00:49–00:51 IST`)

| Cleanup Item | Status | Evidence & Provenance |
|---|---|---|
| **Lease expiry** | **VERIFIED EXPIRED** | Lease `fc88d51f-668e-4a3f-80d3-bc277e0e9b6e` expired at **`2026-12-21T18:37:51.231Z`** (>41 min before cleanup at `19:19:16Z`). `hasCurrentSandboxLease` (`src/governance/forge-adapters.ts:32`) enforces `Date.parse(config.storageDiagnosticExpiresAt ?? '') > Date.now()`, rendering the lease unconditionally invalid. |
| **Explicit lease revocation (`revokeGovernanceSandboxExecution`)** | **NOT EXECUTED (honest CLI/UI limit)** | `revokeGovernanceSandboxExecution` has **no UI button** (`static/main-custom-ui/src/lib/api.ts:87` only), and this CLI session has no authenticated `@forge/bridge` / browser MCP session. No `SANDBOX_EXECUTION_REVOKED` audit event was written. Stored `sandbox.executionAuthorized` may still be `true` paired with the expired timestamp (`2026-12-21T18:37:51.231Z`), which fails `hasCurrentSandboxLease` unconditionally. Zero source edits or raw storage mutations performed. |
| **Dispatch ownership (`dispatch-owner`)** | **RELEASED BY INVARIANT (raw KVS row uninspected)** | `src/governance/core.ts:432` releases `dispatch-owner` on `EXECUTED` (`needsReconciliation === false`) and `core.ts:728` releases it on `ROLLED_BACK` (`!failed`) atomically in the same Custom Entity transaction. Proposal `4921c4b2-…` reached terminal `ROLLED_BACK` with zero unresolved operations. Raw Custom Entity Store row inspection is unavailable from Forge CLI. |
| **`TGEXEC-5` label restoration** | **CONFIRMED (recovered live JQL)** | `steps/722/output.txt`: `labels: []`, `changelog.total: 2` (`243707` add, `243708` remove). Zero later Jira writes. |
| **8 protected fixtures** | **CONFIRMED UNCHANGED (recovered live JQL)** | `TGEXEC-1`–`4` and `KTG-1`–`4` exact match to baseline across `id`, `labels`, `updated`, and `changelog.total`. |
| **Unset `TEAMGUARD_FENCED_DISPATCH` & `TEAMGUARD_ACCEPTANCE_ISSUE`** | **PASS (live Forge CLI)** | Both removed from `development`. `forge variables list -e development` shows **only** the 3 `TEAMGUARD_GRAPH_PILOT_*` vars (`TEAMGUARD_SCHEDULED_ASSURANCE` & `TEAMGUARD_ANALYSIS_JOBS` remain unset/OFF). |
| **Cleanup-only OFF deploy (Development only)** | **PASS (live Forge CLI)** | `forge lint --environment development`: **`No issues found.`** Deployed **`5.18.0`** (`2026-12-21T19:21:03.251Z`, `1m9s`, **`Runs on Atlassian` eligible**) from exact validated `30e4133` build (`0` diffs across `manifest.yml`, `src/`, `package*.json`, `formal-assurance/`, `pqc/`, `z3/`, `verifier/`). Both `governance` indexes **`ACTIVE`**. |
| **Staging & Production unchanged** | **PASS (live Forge CLI)** | Staging **`3.0.0`** (`2026-12-21T08:47:53.397Z`, empty vars); Production **`2.0.0`** (`2026-12-20T01:56:26.864Z`, empty vars); all 4 installations unchanged & `Up-to-date`. |
| **Forge logs** | **PASS (live Forge CLI)** | Latest `--since 20m`: **`1 INFO / 0 WARN / 0 ERROR`** (`19:08:43.081Z` `scheduled_assurance_tick_skipped` / `SCHEDULED_ASSURANCE_DISABLED`). |
| **Final hosted UI OFF-state check (`getGovernanceCapabilities`)** | **PENDING BROWSER SESSION** | Chrome DevTools MCP is unavailable in this CLI session. Runtime execution is hard-disabled by unset `TEAMGUARD_FENCED_DISPATCH` and `TEAMGUARD_ACCEPTANCE_ISSUE` on `5.18.0` plus the expired lease. Run a quick read-only `/browser` reload on `5.18.0` when a browser session is next available to capture the `"Live execution disabled"` / `"Fenced Jira dispatch is disabled..."` UI screenshot. |
| **Preservation & diff checks** | **PASS (local)** | `node docs/preservation/check.mjs` **`PASS`** (`problems: []`, `194` sources, `26` theorems); `node docs/preservation/test.mjs` **`26/26 PASS`**; `git diff --check` clean. |

---

## 4. Incomplete / Unexecuted Negative & Follow-Up Tests (Recorded Separately)

These cases from [live-execution-acceptance-protocol.md](live-execution-acceptance-protocol.md) were **NOT executed** in hosted Window 1 and remain **unverified on live Jira** (local test/model coverage only where noted):

| Case | Description | Reason Not Executed |
|---|---|---|
| **`N1`** | Propose annotation for non-`TGEXEC` key (`PROJECT_NOT_ALLOWLISTED`) | Not selectable in normal UI dropdown (F2 filtered to `TGEXEC-5` only); no DevTools/JS injection performed. |
| **`N2`** | Human adds unrelated label after approve → execute refused (`STALE_SNAPSHOT` / `CONFLICT`) | Skipped in Window 1. |
| **`N3`** | Execute with wrong confirmation digest (`INVALID_CONFIRMATION`) | Not executable via normal UI; no DevTools/JS injection performed. |
| **`N4`** | Replay same/new idempotency key after `E1` (`DUPLICATE_EXECUTION` / `POLICY_OR_APPROVAL_STALE`) | Not executable via normal UI; no DevTools/JS injection performed. |
| **`E2` / `R2`** | Window 2: human adds extra label after execute → rollback preserves human label | Window 2 not approved/started. |
| **`E3` / `R3`** | Window 3: human removes fixed label after execute → rollback returns `ROLLBACK_ABORTED_NO_SEND` / `ROLLBACK_CONFLICT` | Window 3 not approved/started. |
| **`N5`** | Revoke lease before execute (`SANDBOX_NOT_AUTHORIZED`) | No UI revoke button; Window 3 not run. |
| **`N6`** | Reconcile an `EXECUTED` record (`INVALID_STATE`) | Not executed. |

**Previously documented platform/policy-gated limits (local-model evidence only):** ambiguous/lost Jira responses, HTTP 4xx definite-reject status set (`F4`), approval withdrawal & role revocation before dispatch (requires 2-admin multi-role policy), millisecond expiry races, concurrent submissions, legacy rollback, and human label edit racing between pre-write re-read and PUT (`F5` step 2).
