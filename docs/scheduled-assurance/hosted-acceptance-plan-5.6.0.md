# Final Hosted Scheduled Assurance Acceptance Plan — Development `5.6.0` (`0805a30`)

**Date:** 21 December 2026
**Baseline:** `3f793eb` (deployed Development **`5.6.0`**, source `0805a30`, **both `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` OFF**)
**Mode:** **PREPARATION ONLY** — zero source changes, zero activation, zero deployment, zero storage writes, zero unattended Jira/Confluence reads, zero new scopes (exact **6** unchanged), zero Staging/Production changes, zero repeated `full-release` tests.

> [!IMPORTANT]
> Explicit user approval is required before:
> 1. Setting `TEAMGUARD_SCHEDULED_ASSURANCE=on` and redeploying **Development only** (`5.6.0` → `5.7.0` ON → `5.8.0` OFF).
> 2. Writing isolated `assurance-*` KVS test records (`assurance-optin:`, `assurance-watch:`, `assurance-latest:`, `assurance-lease:`, `assurance-cancel:`).
> 3. Choosing **how to invoke the 5 existing resolvers** (see Prerequisite #1 below — no UI buttons exist yet!).

## 1. Verified Prerequisites & Real Code Findings (Read-Only at `3f793eb`)

| Check | Status | Exact Verified Fact from Source / CLI |
|---|---|---|
| **Runtime scopes** | **READY** | Exact **6** scopes unchanged (`storage:app`, `read:jira-work` already present; **0 new scopes**). |
| **Hourly trigger wired** | **READY** | `manifest.yml` declares `scheduledTrigger: teamguard-scheduled-assurance` → `assurance-tick` (`interval: hour`, `timeoutSeconds: 60`) → `scheduled-assurance-handler.runTick`. Live Development logs already prove it fires & fails closed (`scheduled_assurance_tick_skipped` / `SCHEDULED_ASSURANCE_DISABLED` at `22:53:43Z`, `00:53:43Z`, `01:08:44Z`). |
| **Current Development env vars** | **READY (OFF)** | `forge variables list -e development` shows only `TEAMGUARD_GRAPH_PILOT_*`. Both `TEAMGUARD_ANALYSIS_JOBS` and `TEAMGUARD_SCHEDULED_ASSURANCE` are unset. |
| **Trusted scheduled identity** | **READY (verify on tick)** | `scheduled-assurance-handler.js` passes NO `asUser` or `asApp` client. `assertUnattendedIdentity` accepts only `installContext` matching `^ari:cloud:jira::site/([A-Za-z0-9-]{1,128})$` (and matching `cloudId` if present). First ON tick will verify the exact hosted `scheduledTrigger` envelope (`TENANT_CONTEXT_INVALID` / `TENANT_MISMATCH` fails closed if mismatched). |
| **Server-sealed watches only** | **READY** | `sealScheduledAssuranceWatch` **refuses** `payload.snapshot` (`CLIENT_SNAPSHOT_NOT_ACCEPTED`) and **refuses** kinds outside `SERVER_SEALABLE_KINDS = ['receipt', 'history']` (`KIND_NOT_SERVER_SEALABLE`). `TD` cannot seal `receipt` (`TD-1` has no estimate); **`TGEXEC`** (`4` issues, complete receipt, seed `314159`, no deadline) seals `kind: 'receipt'` with **zero** Jira edits! |
| **Environment & admin gates** | **READY** | `setScheduledAssuranceOptIn` and `sealScheduledAssuranceWatch` call `requireScheduledAssuranceEnvironment` (Development only) + `governanceJira.hasGlobalAdminPermission` (global `ADMINISTER` for opt-in/disable) + `requireProjects` (for seal/cancel). `disableScheduledAssurance` stays allowed in every environment. |
| **Tenant isolation & `governance` safety** | **READY** | All keys use `assurance-<ns>:<sha256(tenantId).slice(0,32)>...` under `storage:app`. Raw tenant IDs never appear in keys. **Locked `governance` custom entity and `job:`/`jobs-active:`/`jobs-site:` keys are never touched.** `getScheduledAssuranceStatus` filters watches via `canBrowseProject`. |
| **No UI controls exist yet** | **PRE-ACTION CHOICE** | `grep` confirms **zero** UI components invoke the 5 resolvers (`getScheduledAssuranceStatus`, `setScheduledAssuranceOptIn`, `disableScheduledAssurance`, `sealScheduledAssuranceWatch`, `cancelScheduledAssuranceWatch`); `ScheduledAssuranceStatus.tsx` is a read-only disclosure. Choose **Option A** (direct `@forge/bridge` `invoke(...)` from an authenticated Dev Jira tab — zero source change) or **Option B** (separate approved Dev-only UI panel + redeploy). |
| **Deduplication caveat on hosted `receipt`** | **DOCUMENTED** | `buildServerSealedSnapshot` hashes `capturedAt` into `sealedDigest`, so two sequential `sealScheduledAssuranceWatch` calls at different timestamps yield two distinct `watchId`s. Persistent dedupe on identical `{ tenantId, projectKey, kind, sealedDigest }` is therefore **proven locally** (`scheduled-assurance.test.ts`); hosted verification checks distinct-seal behavior only unless identical sealed input is replayed (disallowed from client by design). |
| **Watch cleanup / TTL caveat** | **DOCUMENTED** | No `deleteWatch` resolver exists. `cancelWatch` writes `assurance-cancel:<siteHash>:<watchId>` and keeps the tombstoned watch with hardcoded TTL **`168 + 24 = 192 h` (8 days)** (lines 638 & 648 of `src/scheduled-assurance.js`). Setting `enabled: false` via `disableScheduledAssurance` stops all ticks immediately. |

## 2. Shortest Bounded Development-Only ON/OFF Window (`~65–75 min` max)

*Uses `maxAgeHours: 0.05` (**3 min**) on an isolated `TGEXEC` receipt watch so **freshness withdrawal (`STALE_BASELINE`)** triggers on the very first real hourly tick without waiting 7 days! Stops early as soon as tick #1 completes.*

### Step 0 — Baseline Capture (Read-Only, `0 min`)
1. Confirm `git diff --stat 0805a30 -- ':!docs'` is empty and `forge variables list -e development` shows only `TEAMGUARD_GRAPH_PILOT_*`.
2. Record `TGEXEC-1`–`4` `updated` timestamps and governance `Verify audit integrity` (`Sequence 14`) / multi-role (`0` events) baseline.

### Step 1 — Activate & Deploy Development ON (`~2 min`)
```sh
forge variables set -e development TEAMGUARD_SCHEDULED_ASSURANCE on
forge deploy --non-interactive -e development   # expected: Development 5.7.0 (same source 0805a30)
```
*(Forge requires a redeploy for env var changes to apply to running deployments — confirmed in the `5.4.0 → 5.5.0` benchmark window.)*

### Step 2 — Negative & Server-Sealed Watch Checks (Interactive `asUser()`, `~3 min`, via approved Option A)
1. **Status (before opt-in):** `getScheduledAssuranceStatus({})` → `platformEnabled: true`, `tenantOptInEnabled: false`, `monitoringMode: "sealed-snapshot-only"`, `liveSourceDriftChecked: false`, `watchCount: 0`.
2. **Global-admin opt-in (isolated single project `TGEXEC`, 3-min freshness window):**
   `setScheduledAssuranceOptIn({ enabled: true, allowedProjectKeys: ["TGEXEC"], intervalMinutes: 60, maxAgeHours: 0.05 })` → `ok: true`, `revision: 1`, `executionAuthorized: false`.
3. **Refusal checks (fail-closed, zero writes):**
   - Client-supplied snapshot: `sealScheduledAssuranceWatch({ projectKey: "TGEXEC", kind: "receipt", snapshot: { fake: true } })` → **`CLIENT_SNAPSHOT_NOT_ACCEPTED`**.
   - Non-sealable kind: `sealScheduledAssuranceWatch({ projectKey: "TGEXEC", kind: "dossier" })` → **`KIND_NOT_SERVER_SEALABLE`**.
   - Unopted project: `sealScheduledAssuranceWatch({ projectKey: "TD", kind: "receipt" })` → **`PROJECT_NOT_OPTED_IN`**.
   - Cross-tenant payload: `setScheduledAssuranceOptIn({ tenantId: "other-tenant", enabled: true, allowedProjectKeys: ["TGEXEC"] })` → **`TENANT_MISMATCH`**.
   - Non-admin refusal: record unexercised unless a second non-admin account is provided (already covered by unit/integration tests).
4. **Seal two isolated `TGEXEC` receipt watches (`asUser()`):**
   - **Watch A** (leave `pending` for freshness withdrawal on Tick #1): `sealScheduledAssuranceWatch({ projectKey: "TGEXEC", kind: "receipt" })` → record `watchIdA`, `sealedDigestA`, `state: "pending"`.
   - **Watch B** (cancel before Tick #1 to verify cancellation + `assurance-cancel:` marker): wait ≥ 1 s, call `sealScheduledAssuranceWatch({ projectKey: "TGEXEC", kind: "receipt" })` → record `watchIdB`, then call **`cancelScheduledAssuranceWatch({ watchId: watchIdB })`** → confirm `state: "cancelled"`, `generation: 2`.
5. Confirm `getScheduledAssuranceStatus({})` shows `watchCount: 2` (`Watch A` = `pending`, `Watch B` = `cancelled`).

### Step 3 — Wait for ONE Real Hourly `scheduledTrigger` Tick (`up to ~60 min`)
- Monitor `forge logs -e development --since 15m` every ~10 min (or check after next `:08`/`:53` boundary observed earlier).
- **Expected log events on Tick #1:**
  - `scheduled_assurance_tick_completed` with `monitoringMode: "sealed-snapshot-only"`, `liveSourceDriftChecked: false`, `processed: 1` (Watch B skipped via `assurance-cancel:`), `withdrawn: 1` (Watch A > 3 min old → `STALE_BASELINE`).
  - **0** `asUser()` / Jira / Confluence read logs during the tick invocation ID!
  - **0** `WARN` / `ERROR` logs.
- Call `getScheduledAssuranceStatus({})` to confirm:
  - **Watch A:** `state: "withdrawn"`, `freshnessStatus: "stale"`, `driftCodes: ["STALE_BASELINE"]`, `recommendationUsable: false`, `liveSourceDriftChecked: false`, `executionAuthorized: false`.
  - **Watch B:** remains `state: "cancelled"` (not resurrected!).
  - `leaseActive: false` (atomic lease released cleanly!).

### Step 4 — Mandatory Cleanup & OFF Redeploy (`~2 min`, **ALWAYS — including on failure**)
1. Call **`disableScheduledAssurance({})`** → confirm `tenantOptInEnabled: false`, `revision: 2`.
2. Immediately unset and redeploy Development OFF:
   ```sh
   forge variables unset -e development TEAMGUARD_SCHEDULED_ASSURANCE
   forge deploy --non-interactive -e development   # expected: Development 5.8.0 (same source 0805a30)
   ```
3. Verify via **`forge variables list -e development`** (only `TEAMGUARD_GRAPH_PILOT_*` remain) AND live Chrome reload (`Scheduled assurance` disclosure shows **OFF**).
4. Verify **`TGEXEC-1`–`4`**, governance audit (**Sequence 14**), multi-role ledger (**0 events**), Staging (`2.1.0`), Production (`2.0.0`), and all 4 installation IDs are **unchanged**.

## 3. Items Explicitly Unexercised on Single-Account Host (Stated Honestly)

- **Multi-user / non-admin refusal** (`GLOBAL_ADMIN_REQUIRED`, `PROJECT_ACCESS_DENIED` on cancel/status) requires a second distinct Jira account (unit/integration tested).
- **Persistent dedupe on identical `sealedDigest`** requires exact same `capturedAt` millisecond; client digests are refused by design (proven locally in `scheduled-assurance.test.ts`).
- **Live Jira/Confluence source-drift detection** is **never** performed unattended (`liveSourceDriftChecked: false` by design); requires a separate approved identity/permission architecture.
- **Persistent `assurance-cancel:` / tombstoned watch deletion** relies on automatic **192 h (8-day) TTL expiry** because no delete-watch resolver exists.
- **Backoff / exhaustion at 3 consecutive failures** cannot be triggered safely without disrupting Forge KVS (proven locally in `scheduled-assurance.test.ts`).

## 4. Exact Approval Requested to Execute

Reply approving:
1. Same-source **Development-only ON/OFF redeploy window** (`5.6.0` → `5.7.0` ON → `5.8.0` OFF, ~65–75 min max) with `TEAMGUARD_SCHEDULED_ASSURANCE=on` during the window only.
2. Temporary `assurance-*` KVS writes (1 opt-in policy, 2 `TGEXEC` receipt watches, 1 cancel marker — 8-day TTL auto-expiry; zero `governance` writes).
3. Invocation method: **Option A** (direct `@forge/bridge` `invoke(...)` from an authenticated Dev Jira tab — zero source changes) **or** **Option B** (separate approved Dev-only UI panel).
