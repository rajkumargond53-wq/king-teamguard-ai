# Autonomous Decision Immune System — Hosted Acceptance, Development `4.27.0` (`28e6ff7`)

**Date:** 20 December 2026  
**Approval:** Development-only deployment and strictly read-only hosted acceptance.  
**Candidate deployed (detached):** `28e6ff7388a5b9326049a4f82ffd4744984b2d2a` (Decision Immune + all 7 audit fixes).  
**Environment:** Development **`4.27.0`** on `one-atlas-iytd.atlassian.net` (`73db9d4e-012c-4c6a-b3c9-761b12438c13`), eligible for Runs on Atlassian.  
**Manifest / scopes / runtime / memory / egress:** identical to `641382b` (`git diff` empty).  
**Background jobs (`TEAMGUARD_ANALYSIS_JOBS`):** **OFF** (variable confirmed absent before and after acceptance).  
**Staging (`2.1.0`, `641382b`) & Production (`2.0.0`, `641382b`):** untouched.

## Hosted Checklist Results (Read-Only)

| # | Check | Hosted Result | Status |
|---|---|---|---|
| 1 | Connectivity, Jira auth & app load | Chrome connected; Jira signed in; TeamGuard AI iframe rendered `TGEXEC` (`LIVE JIRA DATA`, `Execution disabled`) | **PASS** |
| 2 | Command Center initial load | Rendered `Decision immune assessment` (`Read-only`, `analysis required`); boundaries disclosure explicitly states no continuous monitoring; no Execute/Approve button | **PASS** |
| 3 | **Refresh and assess decision** (`TGEXEC`, no deadline) | Returned `insufficient evidence` (*"No deadline is set, so there is nothing to meet"*); 4 issues, 2 blocking links, receipt complete, P50/P80/P95 `6.0d`, critical path `TGEXEC-1 → TGEXEC-2 → TGEXEC-4`; exact parity with Decision Lab (`seed 314159`) | **PASS** |
| 4 | Local input change withdraws advice | Changing `Simulation seed` `314159 → 123456` immediately cleared assessment to `analysis required` and cleared prior forecast with no delayed restore | **PASS** |
| 5 | Tab switch & return | Returning from another tab immediately moved assessment to `revalidation required` (*"Recheck after elapsed time, inactivity or reconnection"*); no background job started | **PASS** |
| 6 | Local cancellation button | On 4-issue `TGEXEC`, the single-step refresh returned faster than a separate click could catch the transient busy button (`336–693 ms` server latency) | **UNEXERCISED** *(covered by local unit tests)* |
| 7 | Tamper lab & Passport stale clearing | Original receipt **Accepted** → tampered P80 (6d → 5d) **Rejected** → restored **Accepted**. Original signed sample **Accepted with limits** → bit-flipped ML-DSA-65 **Rejected** (`SIGNATURE_INVALID`) → restored **Accepted with limits**. Pasted invalid Passport (`{"invalid": true}`) rejected (`UNKNOWN_SCHEMA`), then editing immediately hid the stale verdict | **PASS** |
| 8 | Release Evidence gating | Stayed disabled until a Passport is verified above; no stale cross-talk observed | **PASS** *(full external file upload not exercised)* |
| 9 | Trust Center background jobs & writes | Badge **`Off`** (*"Background analysis is off on this site. Nothing is read or stored."*), `Execution disabled`, `Jira write permission: Not authorized`, `Rollback: Disabled` | **PASS** |
| 10 | Theme spot-check | Toggled light → dark and restored light cleanly | **PASS** *(narrow viewport resize not exercised)* |

## Hosted Function Telemetry (`forge logs -e development --since 15m`)

**7 `INFO` entries, 0 `WARN`, 0 `ERROR`, 0 write events, 0 `analysis_job` events:**

| UTC Timestamp | Event | Latency / Outcome |
|---|---|---|
| `07:54:16.555Z` | `project_discovery` | 27 projects returned, `hasMore: false` |
| `07:54:18.617Z` | `issue_page_read` | `TGEXEC`, 4 issues, `isLast: true` |
| `07:54:56.936Z` | `decision_analysis` | `693 ms`, 4 issues, 1,000 draws, `phase3bState: complete` (`0.63 ms`) — stopped after step 1 (no deadline) |
| `07:55:31.105Z` | `decision_analysis` | `493 ms`, seed `123456`, `phase3bState: complete` (`0.31 ms`) |
| `07:56:09.486Z` | `decision_analysis` | `475 ms`, tamper lab original receipt, `complete` (`2.58 ms`) |
| `07:56:10.631Z` | `decision_analysis` | `396 ms`, tamper lab modified receipt, **`tampered`** (`11.18 ms`) |
| `07:56:11.490Z` | `decision_analysis` | `336 ms`, tamper lab restored receipt, `complete` (`1.08 ms`) |

## Browser Console Investigation (No Security Settings Changed)

- **App-origin errors / warnings:** **0**
- **Host-origin / browser-extension messages (35 total, unrelated to app code):**
  - `net::ERR_BLOCKED_BY_CLIENT` & Statsig POST failures to `https://xp.atlassian.com/v1/rgstr?...` (client ad/telemetry blocker)
  - Host Jira 404: `GET /rest/api/latest/user/properties/jpd-roadmaps-upsell.dismissed?...`
  - `Permissions policy violation: compute-pressure` and `unload` disallowed in document
  - Atlassian host JS deprecation warnings (`Cookie`, `Dropdown`, `AJS`, `Inline dialog`), `Multiple versions of FeatureGateClients`, `IndexedDB timed out`, and `IFRAME-RESIZER` info log
  - DevTools accessibility issue: `A form field element should have an id or name attribute` (count: 72 across Jira host + app)

## Honest Limitations & Unexercised Hosted Cases

1. **Local cancellation click** (`Cancel local assessment`) was not caught in flight on fast 4-issue `TGEXEC` (covered locally in `DecisionImmune.test.tsx` & `audit-fixes.test.tsx`).
2. **Full 4-step hosted sequence (`forecast → recover → verify → fresh`)** was not triggered on live `TGEXEC` because `TGEXEC` had no deadline set (correctly stopped at step 1 `INSUFFICIENT EVIDENCE`, proving early exit & zero unnecessary calls).
3. **External file upload** (signed Passport / Release Evidence JSON via file picker) and **overlapping host Passport race** remain covered by local unit/E2E tests (`audit-fixes.test.tsx`, `passport-isolation.test.tsx`, `signature.spec.ts`).
4. **Live cross-tenant denied-account isolation** and **OS sleep/wake reconnect** remain unverified on the host.
5. **Narrow viewport resizing** was not exercised in this Chrome run (covered by Playwright viewport tests).
6. **Prior `TGEXEC-1`–`4` protection:** Strictly read-only session; zero Jira, Confluence, or governance-storage writes occurred.

## Prior Test Evidence Reused

Full 16-gate suite was **not** repeated unnecessarily; exact `28e6ff7` evidence lives in [../audit-fixes-verification.json](../audit-fixes-verification.json) (Vitest **1,385/1,385**, Playwright **213/213**, Lean **26 theorems**, preservation PASS, `verify-forge-bundle.mjs` clean, `forge lint` clean, 4 `npm audit`s 0 advisories).

## Follow-Up Read-Only Hosted Round (Full 4-Step Sequence, Reconnect & Viewport — 20 Dec 2026)

No redeployment, no source change, no Jira/Confluence/storage writes, `TEAMGUARD_ANALYSIS_JOBS` remained **OFF**.

| # | Check | Hosted Observation | Status |
|---|---|---|---|
| 11 | **Scenario A — Healthy path** (`TGEXEC`, local deadline `2027-02-15`, seed `314159`) | Changing deadline withdrew prior advice to `analysis required`. Refresh transitioned through `revalidation required` (`aria-busy="true"`, `Cancel local assessment` visible) to **`healthy`** (`100.0%` probability, engine `59.82 ms`). Logs confirm **3 read-only calls**: `1,223 ms` (`forecast`) → `456 ms` (`verify`) → `405 ms` (`fresh`), skipping `recover`. No Execute/Approve button | **PASS** |
| 12 | **Scenario B — Full 4-step risk/recovery path** (`TGEXEC`, tight local deadline `2026-12-23`, seed `314159`) | Changing deadline withdrew `healthy` to `analysis required`. Refresh transitioned through `risk detected` (*"Evaluating the existing recovery model..."*) → `revalidation required` → **`no safe recommendation`** (`0.0%`, `80.0 pts` below required `80.0%`). Logs confirm **exactly 4 read-only calls**: `682 ms` (`forecast`) → `800 ms` (`recover`, `policy_check` 14 plans / `80.96 ms`, `phase4a` `300.03 ms`) → `580 ms` (`verify`) → `408 ms` (`fresh`). Repeat run also made **exactly 4 calls** (`551 / 540 / 414 / 422 ms`). No Execute/Approve button | **PASS** |
| 13 | Local cancellation (`Cancel local assessment`) | Verified button renders and becomes active alongside `aria-busy="true"` during both Scenario A and B; 4-issue round-trip completed before the follow-up click executed | **PARTIAL** *(post-cancel state covered locally)* |
| 14 | External file upload inside Forge iframe | CDP `upload_file` with `verifier/samples/passport-signed.json` returned `File uploaded`, but the Forge iframe file input stayed `"No file chosen"` (no change event fired across the iframe boundary). Prior pasted invalid/edit stale-clearing & Tamper Lab checks passed | **PARTIAL** *(local unit/E2E covered)* |
| 15 | Offline → online reconnect | Emulated Chrome offline then restored online; assessment immediately moved to **`revalidation required`** (*"Recheck after elapsed time, inactivity or reconnection."*), zero background jobs started | **PASS** |
| 16 | Narrow viewport (`390×844`) | Emulated mobile viewport on Executive Command Center and restored desktop cleanly (no clipping reported; screenshot saved in browser subagent artifacts) | **PASS** |
| 17 | Cross-tenant denied-account isolation | No authorized separate denied-account fixture available in this session | **UNEXERCISED** *(covered by server integration tests)* |

**Follow-up Forge logs (`forge logs -e development --since 15m`):** all entries `INFO` (0 `WARN`, 0 `ERROR`, 0 writes, 0 `analysis_job` events). **Browser console:** 0 app-origin errors/warnings; remaining entries are Atlassian host/telemetry-origin (`xp.atlassian.com` blocked by extension, `compute-pressure` permissions policy).
