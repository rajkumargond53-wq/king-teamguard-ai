# Phase D: Scheduled Autonomous Continuous Assurance Infrastructure (20 December 2026)

**Status:** approved local infrastructure **complete** — hourly `scheduledTrigger` (`teamguard-scheduled-assurance` → `assurance-tick`), dedicated tenant-hashed KVS namespaces, server-authorized global-admin opt-in/disable/cancel resolvers, persistent deduplication, atomic concurrency leases, cross-invocation generation checks, and persistent exponential backoff implemented with derived artifacts regenerated. **Runtime activation remains OFF by default** (`SCHEDULED_ASSURANCE_ENABLED = false`, `TEAMGUARD_SCHEDULED_ASSURANCE` unset). **Not deployed, no hosted writes, no env activation, exact 6 scopes unchanged.**

## Completed Infrastructure (baseline `004d054`)

- **Hourly trigger & handler:** `manifest.yml` adds `scheduledTrigger` (`teamguard-scheduled-assurance`, `interval: hour`, `function: assurance-tick`, `timeoutSeconds: 60`) → `src/scheduled-assurance-handler.js` (`runTick`). Passes NO `asUser` client and NO `asApp` Jira/Confluence client. *(Renamed from `scheduled-assurance-tick` to `assurance-tick` to satisfy Forge's 23-character function key limit; `forge lint` exits 0.)*
- **Dedicated KVS namespaces (outside locked `governance` entity & `job:`/`jobs-active:` keys):**
  - `assurance-optin:<siteHash>` — global-admin tenant opt-in policy (`enabled: false` default, monotonic `revision`).
  - `assurance-watch:<siteHash>:<watchId>` — persistently deduplicated watch state, `generation`, `consecutiveFailures`, `nextRetryAtMs` (TTL backstop: `maxAgeHours + 24 h`).
  - `assurance-latest:<siteHash>:<projectKey>:<kind>` — latest user-sealed snapshot (written strictly by interactive `asUser()` calls, never by triggers).
  - `assurance-lease:<siteHash>` — atomic `FAIL_IF_EXISTS` concurrency lease (`ttl: 120 s`, owner-token release check so slow invocations never release another invocation's lease).
  - Value size strictly capped at `200 KiB` (below Forge KVS `240 KiB` limit). Zero raw tenant IDs, Jira titles, HTML, tokens, or PII stored.
- **Persistent cross-invocation coordinator (`src/scheduled-assurance.js`, `king-scheduled-assurance.2.0.0`):**
  - `kvsAssuranceStore(client, where)` + `createPersistentScheduledAssurance(...)` (retains in-memory `createScheduledAssuranceCoordinator` for unit tests).
  - Re-reads `assurance-optin` AND watch `generation` before writing tick results; drops stale updates if cancelled or disabled mid-tick.
  - Persists exponential backoff (`1 s → 30 s`) and fail-closed `exhausted` pause at `3` consecutive failures across independent Forge invocations.
  - Clearly distinguishes **sealed-snapshot freshness** (`freshnessStatus: 'fresh' | 'stale' | 'future-skew'`) and **sealed-digest changes** (`sealedDriftStatus: 'unchanged' | 'sealed-digest-changed' | 'latest-missing'`) from live source drift (**`monitoringMode: 'sealed-snapshot-only'`, `liveSourceDriftChecked: false`**).
- **Server-authorized resolvers (`src/jira-admin-page.js`):**
  - `getScheduledAssuranceStatus` (read-only, tenant-scoped)
  - `setScheduledAssuranceOptIn` (global Jira `ADMINISTER` enforced via existing `governanceJira.hasGlobalAdminPermission`)
  - `disableScheduledAssurance` (global Jira `ADMINISTER` enforced)
  - `sealScheduledAssuranceWatch` (verified tenant user + `requireProjects([projectKey])` + opted-in project check)
  - `cancelScheduledAssuranceWatch` (verified tenant user; bumps monotonic persistent `generation`)
- **UI disclosure:** `static/main-custom-ui/src/assurance/ScheduledAssuranceStatus.tsx` clearly states runtime activation is OFF, distinguishes sealed-snapshot freshness from live source drift, and lists exact KVS namespaces & hard bounds.

### Derived Artifacts Regenerated (`digests.implementation`: `a441c5d6d0cfd4bac4347e3af68d3cc17daa54a648ea22824c616eaccf1db805`)

- `sh formal-assurance/verify.sh --write` (**PASS**: 26 kernel-checked theorems, 6 negative proofs rejected, 190 policy and 90 approval comparisons, 3 parser rejections, 7 semantic mutations and 14 artifact tampering cases rejected).
- `node verifier/build.mjs`, `node pqc/build.mjs`, `node z3/build.mjs`, `node z3/dist/king-z3-sample.mjs verifier/samples`, `node pqc/dist/king-pqc-sample.mjs verifier/samples` (ephemeral ML-DSA-65 sample key `2a671e46ce96cac3…`, private keys discarded), and `cd static/main-custom-ui && ./node_modules/.bin/vite build` (`196 ms`).
- Confirmed untouched: `package.json`, `static/main-custom-ui/package.json`, `src/analysis-jobs.js`, `src/quant/scale-job.ts`, `verifier/samples/historical/`, and exact 6 scopes in `manifest.yml`.

### Verification (Local Targeted + Derived Integrity)

| Check | Result |
|---|---|
| `tsc --noEmit` (UI) | **PASS** |
| Targeted Vitest (5 files: `scheduled-assurance` 8/8, `continuous-assurance` 10/10, `integration` 11/11, `atlassian-intelligence` 19/19, `resolver.integration` 69/69) | **117/117 PASS** (`2.38 s`) |
| Regenerated sample UI (`ReleaseEvidence`, `DecisionPassport`) | **17/17 PASS** (`1.42 s`) |
| `forge lint --environment development` | **PASS** (`No issues found.`) |
| `node tools/ci/verify-forge-bundle.mjs` | **PASS** (`47 JS / 11 TS / 0 errors`, all 7 entry points) |
| `node tools/ci/self-test.mjs` | **33/33 PASS** |
| `node docs/preservation/check.mjs` / `test.mjs` | **PASS** (`problems: []`) / run recorded |
| `verifier/dist/SHA256SUMS` & `verifier/assurance/dist/SHA256SUMS` | OK |
| `git diff --check` | clean |

**Failure history (preserved honestly):**
- First `forge lint` failed because function key `scheduled-assurance-tick` exceeded Forge's 23-character limit (24 chars); renamed to `assurance-tick` (14 chars), rerun exited 0 with `No issues found.`.

### Remaining Activation Steps (Not Executed)

1. Run combined `full-release` 16-gate suite + 4 `npm audit` checks before deployment.
2. Deploy to **Development** only (separate approval required).
3. Activate Development runtime gate only when explicitly authorized: `forge variables set -e development TEAMGUARD_SCHEDULED_ASSURANCE on` (emergency kill-switch: `forge variables unset -e development TEAMGUARD_SCHEDULED_ASSURANCE`).
4. Staging and Production remain unconditionally refused in code until separately approved and updated.

---

## Prior Phase D Preparation Baseline (`004d054`, from `395f24f`)

> [!IMPORTANT]
> Scheduled monitoring cannot be enabled without explicit approval for:
> 1. Adding a `scheduledTrigger` module and handler function to `manifest.yml`.
> 2. Authorizing a dedicated KVS key namespace outside the locked `governance` entity schema.
> 3. Confirming the unattended execution identity model (sealed snapshots only vs. any future app-scoped read permission).
> 4. Setting `TEAMGUARD_SCHEDULED_ASSURANCE=on` in **Development** only via `forge variables set -e development`.

## Architecture & Reused Infrastructure

- **Coordinator:** `src/scheduled-assurance.js` (`SCHEDULED_ASSURANCE_VERSION = 'king-scheduled-assurance.1.0.0'`, zero new dependencies, zero external egress, zero writes).
- **UI Disclosure:** `static/main-custom-ui/src/assurance/ScheduledAssuranceStatus.tsx` mounted inside `ContinuousAssuranceStatus.tsx` (zero network calls, zero timers, zero `role="status"` collisions).
- **Reuses:**
  - `src/analysis-jobs.js` / `src/quant/scale-job.ts`: sealed-snapshot security pattern and `ari:cloud:jira::site/<cloudId>` tenant derivation.
  - `static/main-custom-ui/src/assurance/continuous-assurance.ts`: bounded watch caps, exponential backoff (`1 s → 30 s`), exhaustion pause at `3` consecutive failures, and monotonic-generation cancellation.
  - `static/main-custom-ui/src/immune/DecisionImmune.tsx`, `src/dossier/release-dossier.ts`, `src/historical-calibration.js`, and `src/release-status.js`: Zero-Copy SHA-256 digests (`receiptDigest`, `dossierDigest`, `forecastDigest`, `accuracyDigest`, `policyDigest`, `calibrationState`, live-only `miscalibratedMethods`) and 1,000-iteration forecasting (`expectedRunCount: 1000`).

## Unattended Forge Execution Identity Rule

Scheduled Forge triggers have **no interactive signed-in user**:
- **`api.asUser()` is FORBIDDEN** (`UNATTENDED_AS_USER_FORBIDDEN`) — never assume interactive user authorization exists in a scheduled trigger.
- **`api.asApp()` product reads are FORBIDDEN** (`UNATTENDED_AS_APP_FORBIDDEN`) — silent app-level reads against Jira or Confluence would bypass per-user issue security and project permissions.
- **Permitted mode (`sealed-snapshot-only`):** Only a signed-in authorized user captures and seals snapshots (`asUser()`). Scheduled triggers compare already-sealed digests, timestamps, and scalar calibration state only.

## Triple Fail-Closed Activation Gate

1. Source default **`SCHEDULED_ASSURANCE_ENABLED = false`** stays `false` permanently.
2. Platform reports **`environmentType === 'DEVELOPMENT'`** **AND** **`process.env.TEAMGUARD_SCHEDULED_ASSURANCE === 'on'`** (Staging and Production refuse unconditionally).
3. Verified global Jira site administrator (`verifiedGlobalAdmin === true`) explicitly sets tenant opt-in **`enabled: true`** for explicit `allowedProjectKeys` (≤ 5).

## Hard Runtime Bounds

| Bound | Value |
|---|---|
| `maxTenants` | `10` |
| `maxProjectsPerTenant` | `5` |
| `maxWatchesPerTenant` | `50` |
| `maxBatchSize` | `10` |
| `maxConcurrencyPerTenant` | `1` |
| `minIntervalMinutes` | `60` |
| `maxAgeHours` | `168` |
| `futureSkewMs` | `5 min` |
| `maxConsecutiveFailures` | `3` (fail-closed `exhausted`) |
| `baseBackoffMs` → `maxBackoffMs` | `1,000 ms` → `30,000 ms` |
| `tickBudgetMs` | `20,000 ms` |
| `expectedRunCount` | `1,000` (10,000-iteration adaptive MC rejected & deferred) |
| `executionAuthorized` | Always `false` (zero autonomous execution or writes) |

## Exact Activation Prerequisites (Approval Required — Not Applied)

1. **Manifest Trigger (requires explicit approval + `feature-inventory.json` update + `forge lint`):**
   ```yaml
   scheduledTrigger:
     - key: teamguard-scheduled-assurance
       function: scheduled-assurance-tick
       interval: hour
   function:
     - key: scheduled-assurance-tick
       handler: scheduled-assurance-handler.runTick
   ```
   *(Interval `hour` matches `minIntervalMinutes: 60`. Zero new scopes required if kept in `sealed-snapshot-only` mode.)*
2. **Storage Namespace (requires explicit approval; does NOT alter locked `governance` custom entity):**
   - Use KVS prefix `assurance-optin:<siteHash>` and `assurance-watch:<siteHash>:<watchId>` under existing `storage:app` scope with TTL backstops (matching `src/analysis-jobs.js`).
   - Do **not** store raw Jira titles, descriptions, Confluence HTML, tokens, or PII.
3. **Interactive Global-Admin Opt-In Resolver (requires explicit approval):**
   - Wire `configureOptIn`, `registerSealedWatch`, and `cancelWatch` behind `asUser()` + server-verified global `ADMINISTER` check (`DevelopmentOnlyJiraExecutionAdapter.hasGlobalAdminPermission`).
4. **Environment Activation (Development only first):**
   ```sh
   forge variables set -e development TEAMGUARD_SCHEDULED_ASSURANCE on
   ```
   **Rollback / emergency kill-switch:**
   ```sh
   forge variables unset -e development TEAMGUARD_SCHEDULED_ASSURANCE
   ```
   Unsetting the variable disables every tick immediately on the next invocation without redeployment.
5. **Rollout Gates:**
   - Complete combined `full-release` 16-gate suite + 4 `npm audit`s before deployment.
   - Verify Development hosted acceptance (disabled-by-default check, opt-in refusal for non-admins, sealed-watch dedupe, stale withdrawal, backoff, cancellation, `INFO` logs free of PII/URLs, zero writes).
   - Separate approval required before any Staging or Production gate change (currently hard-refused in code).

## Verification (Local Targeted Tests)

- `tsc --noEmit` (UI): **PASS** *(after JSDoc annotations on `src/scheduled-assurance.js` and `resolveSlow` typing in test)*
- Targeted Vitest (5 files: `scheduled-assurance.test.ts` 6/6, `continuous-assurance.test.tsx` 10/10, `integration.test.tsx` 11/11, `DecisionImmune.test.tsx` 11/11, `release-dossier.test.tsx` 5/5): **43/43 PASS** (`1.46 s`).
- Derived artifacts, bundle verification, self-test, and preservation checks recorded in `docs/PROGRESS_REGISTER.md`.

## Honest Limitations

- Local coordinator uses an injected in-memory/adapter snapshot reader; no KVS persistence or Forge `scheduledTrigger` handler is registered yet.
- Unattended ticks cannot fetch live Jira or Confluence changes on their own without violating Forge's `asUser()` boundary; live refresh requires an interactive user action (or a separately approved permission architecture).
- Live hosted verification has **not** been executed.
