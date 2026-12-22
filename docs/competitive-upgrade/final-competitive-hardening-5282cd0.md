# Final Competitive Hardening & Judge Readiness (`5282cd0` candidate)

- **Baseline:** `5282cd0` (`feature/project-superintelligence`)
- **Deployed hosted reference:** Development **`5.18.0` OFF** (`Build 30e4133`), Staging **`3.0.0` OFF** (`84f0655`), Production **`2.0.0` OFF** (`641382b`).
- **Scope:** Minimal, unpinned local UI/usability, targeted regression tests, and judge-facing documentation. **Zero** edits to root `src/`, `manifest.yml`, `package*.json`, locked engines, formal Lean/Z3 proofs, PQC/cryptography, historical `4.18.0` receipts, or Monte Carlo (`1,000` runs). **Zero** deployments, Jira writes, policy changes, permission changes, lease authorizations, or `git push`.

> [!IMPORTANT]
> **No fabricated scores, accuracy claims, or completion percentages.** All evidence below distinguishes **local**, **hosted**, **synthetic**, and **unverified/blocked** results strictly.

---

## 1. Evidence-Based Competitive Weakness Register

| # | Weakness (Area / Competitor Gap) | Correction Implemented | Files & Tests | Before → After | Status | Remaining Limitations | Judge-Facing Impact |
|---|---|---|---|---|---|---|---|
| **W1** | **Stale Judge Capability Ledger** *(P0 — Judge Experience)* | Updated `CAPABILITIES` to match actual committed evidence through `5.18.0`: Confluence live binding (`verified`), native Rovo/Studio MCP `11/11` (`verified`), `TGEXEC-5` `E1`/`R1` (`verified`, OFF in `5.18.0`), `27/27` history abstention audit (`verified`, live accuracy unverified), External OAuth MCP `-32014` (`unavailable`), multi-role writes (`experimental`), scheduled monitoring (`unavailable`/OFF with bounded tick evidence). | `static/main-custom-ui/src/judge/judge-path.ts`; `judge.test.tsx` | Claimed Development `5.0.0`, `"Not yet hosted: live Confluence read"`, and omitted `E1`/`R1`, `27/27` audit, Studio MCP, and `-32014` → Exact, evidence-bound ledger with zero false upgrades. | **`FIXED`** *(local candidate; not deployed)* | Static ledger must be updated if new hosted evidence arrives. | Immediate credibility: judges see verified vs experimental vs unavailable vs simulated at a glance. |
| **W2** | **First-Run Value Prop & Fresh-Site Zero-Project Discovery** *(P0 — ReleasePulse / ShipPulse)* | Refined `Welcome` copy (advisory-only + SHA-256/ML-DSA-65 receipts + zero-Jira setup), added `verified`/`partial`/`unverified`/`abstained` + advisory-vs-authorized bullet in `Guide` step 1, added **Start the 3-minute evaluation** directly on `Onboarding` (empty/zero-project/zero-issue state), and wired `onJudge` from `App.tsx`. | `Guide.tsx`, `CommandCenter.tsx`, `App.tsx`; `first-impression.spec.ts`, `judge-experience.spec.ts` | Empty/zero-project sites led with 4 Jira setup steps and buried Crisis Lab as secondary; Welcome lacked receipt/advisory clarity → One-click 3-minute evaluation available immediately on both Welcome and zero-project Onboarding. | **`FIXED`** *(local candidate; not deployed)* | Fresh-site installation itself remains unverified (no new install approved). | First-time judges reach a full forecast + rescue + receipt verdict in one click even with zero Jira projects or history. |
| **W3** | **Historical Forecasting & Calibration Discoverability / Interpretability** *(P1 — Pit Wall / Odds)* | Added minimum-gate threshold disclosure (`20` fresh finished `<= 180 d`, `5` backtest releases, `20` calibration releases), live **Eligibility check** strip (`Retrieval`, `Start/finish history`, `Newest completion`, `Dated releases`), one-click **Try synthetic 24-release demo** button reusing existing `toggleScenario`, shared-release **MAE/Brier comparison summary** computed strictly from `accuracy.comparison`, and explicit `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY` warnings. | `HistoryAccuracy.tsx`, `App.tsx`, `styles.css`; `HistoryAccuracy.test.tsx` | Judges landing on `History & accuracy` with `0/27` eligible live projects saw a blank prompt with no threshold explanation or direct synthetic demo path; synthetic scores lacked a scannable best-MAE/Brier summary → Thresholds, observed gaps, shared-release winner, and synthetic disclaimer are immediately readable. | **`PARTIAL`** *(UI/interpretability `FIXED` locally; live Jira accuracy data-blocked)* | **0/27** authorized Jira projects on `one-atlas-iytd` have dated releases or fresh (`<= 180 d`) completions; live Jira MAE/Brier remain **unverified** (honestly abstained). | Turns honest abstention from a dead-end into a clear competitive differentiator against tools that silently extrapolate stale data. |
| **W4** | **Governance Advisory vs Execution Boundary Clarity** *(P1 — Governance Assurance)* | Added compact, strictly read-only `<dl className="governance-boundary">` separating `Advisory recommendation`, `Recorded approval`, `Authorized sandbox annotation`, and `Rollback & revocation` (explicitly noting emergency revocation awaits separate UI approval). **Zero mutation controls added.** | `GovernanceWorkspace.tsx`, `styles.css`; `GovernanceWorkspace.test.tsx` | Judges scanning steps 1–4 had to infer trust tiers from prose and blockers; absence of an emergency-revoke button was unexplained → 4 distinct trust tiers scannable in seconds, with zero new write surface. | **`FIXED`** *(UI clarity only; emergency-revoke button deferred awaiting approval)* | `revokeGovernanceSandboxExecution` has no UI button yet (see §2); hosted negative tests `N1`–`N6`, `E2`–`R3` remain unexecuted. | Prevents confusion between read-only advice, recorded approvals, and actual Jira mutation authority. |
| **W5** | **Receipt Verification Zero-Setup Discoverability** *(P0 — Judge Experience)* | Added concise note inside Trust Center's `Receipt verification` card pointing judges to **both** the zero-Jira-setup Decision Passport drop/paste verifier below and the offline CLI (`node verifier/dist/king-verify.mjs`). | `TrustCenter.tsx` | Judges landing on Trust Center without an analysis saw an empty external receipt textarea with no hint that offline/Passport verification needs zero Jira setup → Both in-browser and offline verification paths are explicit. | **`FIXED`** *(local candidate; not deployed)* | Offline CLI requires Node 24 checkout. | Lowers friction to verify ML-DSA-65 / SHA-256 tamper rejection independently. |
| **W6** | **Judge Installation, Consent & Troubleshooting Guide** *(P0 — Installation Readiness)* | Created [INSTALL_AND_QUICKSTART.md](../judge-experience/INSTALL_AND_QUICKSTART.md) covering actual Dev/Staging/Prod matrix, exact 6 `manifest.yml` scopes (flagging stale `AGENTS.md` `"exact five"`), `app.compatibility` caveat, Free-plan Rovo absence, zero-history 3-minute path, offline `king-verify` commands, and troubleshooting table. | `docs/judge-experience/INSTALL_AND_QUICKSTART.md` | No root `README.md` or consolidated judge install/troubleshooting guide existed → Complete, truthful single-page judge guide. | **`PARTIAL`** *(docs `FIXED`; fresh-site install hosted check `BLOCKED` pending approval)* | No fresh-site installation link `PASS` yet; no `app.compatibility` block in active `manifest.yml` (archived at `28c2a1c`). | Gives evaluators honest, exact setup expectations and zero dead-end troubleshooting. |
| **W7** | **External OAuth MCP `-32014` Blocker** *(P1 — Atlassian Integration)* | Completed root-cause separation & escalation packet (§3 below). Preserved all 11 read-only `rovo:mcp` tools and `asUser()` authorization intact. | `docs/competitive-upgrade/final-competitive-hardening-5282cd0.md` §3 | Ambiguity between app bug vs Atlassian restriction → Confirmed platform gateway refusal prior to handler execution; zero app code changes or `asApp()` bypass. | **`BLOCKED`** *(external Atlassian platform/topology gate)* | Requires either Atlassian Support resolution or separately approved `app.compatibility` migration / clean-site test. | Protects security posture (`asUser()` intact) while demonstrating working native Studio MCP (`11/11 PASS`). |

---

## 2. Minimal Emergency-Revoke UI Assessment (NOT Implemented — Awaits Separate Approval)

- **Existing backend resolver (already built, audited & tested):**
  - Resolver: `revokeGovernanceSandboxExecution` (`src/jira-admin-page.js:437–445`) → `revokeSandboxExecution` (`src/governance/forge-adapters.ts:747–763`) → `revokeSandboxAtomically` (`src/governance/forge-adapters.ts:368–391`).
  - Client wrapper: `jiraApi.revokeGovernanceSandboxExecution()` (`static/main-custom-ui/src/lib/api.ts:87`) — **already exists**, returns `{ projectKey, executionAuthorized: false, revision }`.
  - Authorization & guarantees: checks global Jira `ADMINISTER` (`hasGlobalAdminPermission`), verifies tenant & `TGEXEC`, increments `revision` atomically via CAS condition on `expectedRevision`, sets `executionAuthorized: false` and clears all diagnostic/lease fields, writes `SANDBOX_EXECUTION_REVOKED` to the hash-chained audit ledger in the **same transaction**, and emits Forge audit log `governance_sandbox_execution_revoked`.
  - **Crucial platform note (Finding F1):** because `forge variables unset` requires a redeploy, this resolver is the **instant stop** whenever a lease is active.
- **Minimal UI design (when separately approved):**
  1. Render a single secondary button **`Revoke sandbox execution`** inside `GovernanceView` step 2 **only** when `capabilities` is loaded AND (`capabilities.liveExecutionEnabled === true` OR server adds a read-only `hasStoredAuthorization` indicator for expired-but-unrevoked records).
  2. Require **inline confirmation** (no auto-fire, disabled during `controlsBlocked`, never trusts client-side admin flags — server enforces `SANDBOX_ADMIN_REQUIRED`).
  3. On success: clear `activationConfirmed`/`executionConfirmed`/`rollbackConfirmed`, clear `authorizationNotice`, call `refreshCapabilities()` and display exact returned revision + audit event reminder.
  4. On error (`SANDBOX_ADMIN_REQUIRED`, `SANDBOX_NOT_CONFIGURED`, CAS conflict): show verbatim `visibleFailure` code/message and refresh server state (fail-closed).
- **Risk & why NOT implemented now:** adds a user-facing mutation trigger onto the governance surface (`GovernanceWorkspace.tsx`); per mission constraint (*"Do not implement security-sensitive mutation controls without separate approval"*), implementation awaits explicit user approval.

---

## 3. External OAuth MCP `-32014` Root-Cause Investigation & Escalation Packet

### Verdict: **Atlassian Platform / Installation-Topology Restriction — NOT an Application Handler Defect**

| Layer | Evidence | Assessment |
|---|---|---|
| **Manifest declarations (`manifest.yml`)** | Exact 11 `rovo:mcp` tools under `teamguard-intelligence-mcp`; all 11 declare `actionVerb: GET`; `teamguard-decision-agent` exposes all 13 actions cleanly. | **Clean (zero defect)** |
| **Handler & auth (`src/release-status-handler.js`, `src/atlassian-intelligence.js`)** | `actorOfInvocation(context)` validates single verified `installation.contexts` entry + `principal.accountId`; `orgId` metadata tolerated safely without trusting values; `asUser()` enforced strictly (never `asApp()`). | **Clean (zero defect)** |
| **Native Studio MCP (`5.4.0`, `0805a30`)** | **11/11 PASS** via internal Studio catalog + signed-in user identity (`get-release-status` semantic parity verified on `TGEXEC` `c9c41254…` and `TD` `7176193` v2 `9a4063d2…`; `0 WARN / 0 ERROR`). | **Working** |
| **External endpoint (`https://mcp.atlassian.com/forge/a8565ed0-6897-4be6-8e19-860b24c956a7`)** | Anonymous `POST initialize` → HTTP `401` with Bearer metadata challenge (**endpoint reachable**). Authenticated Codex `0.175.0` OAuth (`teamguard-dev`) → `runtimeStatus: failed`, upstream error **`-32014`** (`"not allowed to expose its tools"`) **before Forge handler runs** (zero Forge invocations logged). | **Blocked externally at Atlassian gateway** |
| **Corroborating platform issue** | Atlassian Developer Community thread `#103670` documents the identical `-32014` refusal for Forge apps connected to **both Jira and Confluence** without `app.compatibility` (legacy separate installations). Active `manifest.yml` has no `app.compatibility` block. | **Exact symptom match** |

### Escalation Packet (Ready to Submit to Atlassian Support — NOT Sent)
- **App ID / ARN:** `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`
- **Environment & Site:** `development` (`176974b9-2f5e-405f-beab-f6e44a36e3b6`), `one-atlas-iytd.atlassian.net`
- **Installations (major 5, Up-to-date):** Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13`, Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f`
- **Observed failure:** `2026-12-21T00:24Z`, Codex `0.175.0` OAuth `mcpServerStatus/list` → `-32014` / `mcpServer/tool/call` → `-32603` (upstream `-32014`); admin exposure enabled; zero app handler invocations reached.
- **Refused workaround:** switching `asUser()` → `asApp()` is permanently rejected (would weaken user-permission isolation).
- **Non-destructive alternative path (requires separate approval):** clean-site custom-env test using archived `app.compatibility` candidate `28c2a1c` (documented in [isolated-acceptance-plan.md](../release-candidate/external-mcp-5.4.0/isolated-acceptance-plan.md)).

---

## 4. Governance Negative Coverage & Residual Limitations Matrix

| Coverage Item | Hosted Status | Local / Model Evidence |
|---|---|---|
| 13-check live storage diagnostic (`fc88d51f-…`) | **PASS** (Dev `5.17.0`) | 13/13 Vitest & integration |
| **F2** single-issue isolation (`TGEXEC-5` only) | **PASS** (Dev `5.17.0` dropdown filtered `TGEXEC-1`–`4`) | 30 tests in `acceptance-hardening.integration.test.ts` |
| **`E1`** execute & **`R1`** rollback (`TGEXEC-5`, `66409`) | **PASS** (Dev `5.17.0`; `seq 21`, 8 fixtures exact match) | Covered |
| Final OFF state (`TEAMGUARD_FENCED_DISPATCH` & `ACCEPTANCE_ISSUE` unset) | **PASS** (Dev `5.18.0`, `/browser` + CLI verified) | Covered |
| **`N1`** (non-`TGEXEC`), **`N2`** (stale label), **`N3`** (bad digest), **`N4`** (replay), **`E2`/`R2`**, **`E3`/`R3`**, **`N5`** (revoke before execute), **`N6`** (reconcile `EXECUTED`) | **Not executed hosted** (documented honestly in [live-execution-window1-cleanup.md](../security-verification/live-execution-window1-cleanup.md)) | Local unit/integration/model tests PASS |
| **Residual `F4`** (`DEFINITE_REJECT_STATUSES` incl. HTTP 422 assumption) | **Not exercisable hosted** | Retained honestly |
| **Residual `F5` step 2** (re-read → PUT race; changelog ownership evidence) | **Unclosed (no conditional Jira PUT)** | Step 1 re-read implemented; step 2 deferred (locked files) |
| **Residual `M2`** (deployed legacy `84f0655` cannot be retroactively blocked) | **Known platform limit** | `storage-compat: 2` + `1.1.0`/`2.0.0` enforce forward protection |
| **Residual `L2`** (`<2` global admins requires external Org Admin recovery) | **Known org-topology limit** | Transition cancellation preserves history |

---

## 5. Candidate Validation Results (`aea3fb4`, local only — NOT deployed)

- **Candidate commit:** **`aea3fb4`** (`aea3fb44b1693cb58f37ff5fad9f9db4d7d080a7`)
- **Consolidated `node tools/test-accel/run.mjs full-release --workers=1`:** **`14/14 PASS`** (`848,039 ms` / `14m08s`, all 14 steps `exit: 0`, `skipped: false`)
  - Typechecks (`ui`, `pqc`, `z3`): **PASS**
  - Vitest: **`127` files / `1,664/1,664` passed** (`+2` new regression tests over `1,662`)
  - Playwright (`--workers=1`): **`227` passed (`11.4m`)**
  - `forge lint`: **`No issues found.`**
  - Preservation: **`PASS`** (`problems: []`, `194` sources, `26` theorems) & **`26/26` negative tests**
  - Forge bundle check: `7` entry points / `47` JS / `15` TS / `0` errors
  - Lean 4 build & verify: **`26` kernel-checked theorems**, `6` negative proofs, `190` policy + `90` approval comparisons, `3` parser rejections, `7` semantic mutations, `14` tampering cases rejected
  - Verifier & assurance `SHA256SUMS`: **`OK`**; `git diff --check` clean
- **4× `npm audit --json`:** root **`0`**, `static/main-custom-ui` **`0`**, `pqc` **`0`**, `z3` **`0`** vulnerabilities
- **Offline `king-verify verify`:** `4.18.0/passport-valid.json` **`ACCEPTED_WITH_LIMITS`** (`b054208ee27940b3`), `passport-signed.json` **`TRUSTED_SIGNER_VERIFIED`** (`53d488d71dfbbd4a`), `passport-signed-bitflip.json` **`REJECTED`** (`NOT_ESTABLISHED`)
- **Formal `digests` (byte-unchanged from `30e4133`):** `implementation: 45e54eb6…`, `model: 12682e4f…`, `protocol: 940e103f…`

## 6. Shortest Remaining Path to Submission (**Target: December 22, 2026, 18:00 IST**)

1. **Optional approved Development OFF deploy (~5 min):** deploy `aea3fb4` (with `aea3fb4`-stamped UI bundle) to Development **OFF** (all flags unset) and run one quick read-only `/browser` smoke pass on `Welcome`, `Onboarding` (`Start the 3-minute evaluation`), `Judge Experience` ledger, `History & accuracy` synthetic demo button, and `Governance` boundary legend.
2. **Optional separate approvals (not blockers for an honest submission):**
   - Minimal `Revoke sandbox execution` UI button (per §2).
   - Staging/Production promotion decision (note Production `2.0.0` is still on `641382b` Free plan, and fresh-site install link test needs explicit approval).
   - Update stale `AGENTS.md` §3 scope count (`five` → `six`, reflecting `read:page:confluence` added in major 3/5).
3. **Demo video (<5 min) & Devpost package:** record the **3-minute Judge Experience (Synthetic Sandbox)** + **History & accuracy synthetic 24-release demo (explicitly labeled synthetic)** + **offline `king-verify` tamper rejection** + **Window 1 `TGEXEC-5` `E1`/`R1` evidence** + **Dev `5.18.0` OFF verification**; submit before **18:00 IST** (confirm Devpost cutoff `22 Dec 2026, 12:00 p.m. PST` = `23 Dec 01:30 IST`).
