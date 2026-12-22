# Unified Release Dossier — Phases A, B & C (20 December 2026)

**Status:** Phase A UI/orchestrator (`308f03f`), Phase A backend discovery + Phase B Rovo/MCP parity (`44255dd`), and **Phase C Historical Forecasting & Multi-release Calibration** implemented locally with derived artifacts regenerated; **not deployed**, **no hosted writes**. Exact 6 scopes unchanged, zero `manifest.yml` edits in Phase C, zero external egress, zero scheduled triggers, zero new dependencies.

## Phase C: Historical Forecasting & Multi-release Calibration (baseline `44255dd`)

### What Was Added / Updated

| File | Role |
|---|---|
| `src/quant/runtime/calibration.js` | Generated runtime JS from existing `src/quant/calibration.ts` (`tsc` with identical `build:engine` flags) so Forge's bundler resolves `calibrationReport` without duplicating math or altering `package.json` / locked engines. |
| `src/historical-calibration.js` | Thin reusable bridge over existing `src/quant/runtime/calibration.js`: single-pass leakage-free zero-text `summarizeScopeChanges(issues, asOfIso)` (ignores events after `asOfIso`), `buildCalibrationBundle({ accuracy, evidenceSource })` (preserves `BACKTEST_RULES.calibrationReleases = 20`, separates `'jira'` vs `'synthetic'`), and compact zero-PII `summarizeHistoryForStatus(historyData)` (preserves 1,000-iteration Monte Carlo, omits raw issue lists). |
| `src/jira-admin-page.js` | Attached `calibration` and `scopeChange` in `evaluateHistory(...)` (shared by `runHistoryAnalysis` and `runScenarioHistory`), added structured `INFO` telemetry (`calibrationState`, `miscalibratedCount`), and exported `readHistoricalStatus(req)` reusing existing `readHistory` + `evaluateHistory` with bounded budgets. |
| `src/release-status.js`, `src/release-status-handler.js` | Integrated optional `deps.readHistoryStatus` into the shared authoritative UI/Rovo/MCP `get-release-status` service. Binds `{ state, forecastDigest, accuracyDigest, calibrationState, miscalibratedMethods }` into `statusDigest`; reports live miscalibration in `warnings` without conflating forecast accuracy with cryptographic integrity; abstains safely on failure/partial/insufficient/synthetic history. |
| `static/main-custom-ui/src/types.ts` | Added optional `HistoryScopeChange`, `HistoryCalibrationBundle`, and optional `calibration` / `scopeChange` fields on `HistoryAnalysis`. |
| `static/main-custom-ui/src/dossier/release-dossier.ts`, `UnifiedReleaseDossier.tsx` | Added `'history'` source summary reusing `calibrationReport` / `history.calibration`, bound history & scope-change delta into canonical SHA-256 `dossierDigest`, kept synthetic history labeled `'synthetic'`, abstained honestly when insufficient, and updated `NEXT_ROADMAP_PHASES` (Phase D pending; 10k MC deferred). |
| `static/main-custom-ui/src/immune/DecisionImmune.tsx` | Passed `history` to `<UnifiedReleaseDossier />`; elevated live (non-synthetic) miscalibration from `'healthy'` to `'risk-detected'` without overriding cryptographic blockers. |
| `static/main-custom-ui/src/components/HistoryAccuracy.tsx` | Rendered `data.scopeChange` (version additions/removals/net delta, created in window, incomplete histories) inside the existing `"Which history was used"` disclosure. |
| `static/main-custom-ui/src/lib/historical-calibration.integration.test.ts`, `src/immune/DecisionImmune.test.tsx` | 5 new Phase C integration/adversarial tests + 1 `DecisionImmune` live-vs-synthetic miscalibration test. |

### Derived Artifacts Regenerated (`digests.implementation`: `8fe7b9571f37172caf4a7e6affac567aba533467d56bbcd8e517113b72c62399`)

- `sh formal-assurance/verify.sh --write` (**PASS**: 26 kernel-checked theorems, 6 negative proofs rejected, 190 policy and 90 approval comparisons, 3 parser rejections, 7 semantic mutations and 14 artifact tampering cases rejected).
- `node verifier/build.mjs` (**PASS**; `verifier/dist/SHA256SUMS` and `verifier/assurance/dist/SHA256SUMS` OK).
- `node pqc/build.mjs` (**PASS**), `node z3/build.mjs` (**PASS**).
- `node z3/dist/king-z3-sample.mjs verifier/samples` (**PASS**), `node pqc/dist/king-pqc-sample.mjs verifier/samples` (**PASS**; ephemeral ML-DSA-65 sample key `15bc86ca898a1d4a…`, private keys discarded).
- `cd static/main-custom-ui && ./node_modules/.bin/vite build` (**PASS**, `172 ms`).
- Byte-locked engines (`src/quant/engine.ts`, `src/quant/history.ts`, `src/quant/backtest.ts`, `src/history-map.js`), `manifest.yml`, `package.json`, `static/main-custom-ui/package.json`, and `verifier/samples/historical/` confirmed **untouched**.

### Verification (Targeted + Derived Integrity; `full-release` Deferred)

| Check | Result |
|---|---|
| `tsc --noEmit` (UI) | **PASS** |
| Targeted Vitest (9 files: `historical-calibration.integration`, `discovery-and-release-status`, `release-dossier`, `DecisionImmune`, `CalibrationCheck`, `calibration`, `backtest`, `history`, `decision-consistency`) | **83/83 PASS** (`2.66 s`) |
| Updated `DecisionImmune.test.tsx` + `historical-calibration.integration.test.ts` rerun | **16/16 PASS** (`0.76 s`) |
| `atlassian-intelligence.integration.test.ts` (included in 5-file rerun) | **19/19 PASS** |
| Regenerated sample UI tests (`ReleaseEvidence.test.tsx`, `DecisionPassport.test.tsx`) | **17/17 PASS** (`1.42 s`) |
| `node tools/ci/verify-forge-bundle.mjs` | **PASS** (`45 JS / 11 TS / 0 errors`, all 6 entry points) |
| `node tools/ci/self-test.mjs` | **33/33 PASS** |
| `node docs/preservation/check.mjs` | **PASS** (`problems: []`) |
| `verifier/dist/SHA256SUMS` & `verifier/assurance/dist/SHA256SUMS` | OK |
| `git diff --check` | clean |

**Failure history (preserved honestly):**
1. Initial Forge bundle failed resolving `./backtest.js` and `./engine.js` from `src/quant/calibration.ts` directly. Compiled `src/quant/runtime/calibration.js` via `tsc` (matching `build:engine` flags) into `src/quant/runtime/` and imported from there (`45 JS / 11 TS / 0 errors`).
2. Running `tsc` from repo root failed with `TS2688` (could not find `@types/node`); ran from `static/main-custom-ui/` into a temp dir and copied only `calibration.js`.
3. `tsc --noEmit` flagged 5 strict annotations in `historical-calibration.integration.test.ts` and 2 in `DecisionImmune.test.tsx`; fixed.
4. New `DecisionImmune` test initially asserted `'risk detected'` before clicking `"Refresh and assess decision"` (starts in `'revalidation required'`); updated to click refresh and await state transitions.

**Known limitations (honest):**
- Live Jira projects with fewer than **20** completed usable issues, fewer than **5** completion dates, incomplete change histories (> 40 events in search expansion), or fewer than **20** released Jira versions with dates will honestly **abstain** from historical forecasting and/or calibration (`calibrationState: 'withheld'`).
- `get-release-status` adds a live `readHistory` call (bounded by existing 10-page / 12 s retrieval + 6 s backtest budget); on large sites where combined Jira analysis + history + Confluence approaches Forge's 25 s limit, history may return partial/abstained rather than failing the whole status check.
- Live hosted verification of Phase C on Development (`5.1.0` deployed) has **not** yet been executed.

---

## Prior Phase A Backend Discovery & Phase B Rovo/MCP Parity (`44255dd`, baseline `308f03f`)

### What Was Added / Updated

| File | Role |
|---|---|
| `src/confluence-discovery.js` | Bounded server-side Jira remote-link discovery using existing `read:jira-work` and `api.asUser()`. Resolves verified site hostname from `/rest/api/3/serverInfo`; caps at 5 projects, 10 issues, 20 links/issue, 10 unique candidates, 64 KiB streaming body cap, 5 s timeout. Enforces strict `https:` + exact host, strips query/hash tokens, marks `untrustedTitle: true` / `untrustedFields: ['candidates[].title']`, and emits structured `INFO` completion/refusal logs with zero URLs, titles, or PII. |
| `src/release-status.js` | Shared authoritative read-only release-status service (`getAuthoritativeReleaseStatus`) for UI, Rovo, and MCP. Re-verifies Jira, Confluence (`readConfluenceReleaseEvidence`), and multi-role governance server-side; computes canonical SHA-256 `statusDigest`; fails closed (`VERIFIED_RELEASE_STATUS`, `PARTIAL_UNVERIFIED`, `BLOCKED_CONFLICT_OR_STALE`); ignores client-supplied verdicts/digests; sets `executionAuthorized: false`, `untrustedFields: ['confluence.title']`, and `promptSafetyNotice`; emits structured `INFO` refusal telemetry. |
| `src/release-status-handler.js` | Forge handler `getReleaseStatus(payload, context)` backing the shared `get-release-status` action. Wraps `readDecisionAnalysis`, `ForgeMultiRoleRepository`, `ServerMultiRoleGovernanceService.verifyAuditChain(actor)`, and `DevelopmentOnlyJiraExecutionAdapter`, and parses `allowedSpaceIdsCsv` into `allowedSpaceIds`. |
| `src/confluence-evidence.js` | Added structured `INFO` refusal log (`event: 'confluence_evidence_refused'`, `code`, optional `status`) in `fail()`. |
| `src/jira-admin-page.js` | Wired `discoverConfluenceRemoteLinks` and `getAuthoritativeReleaseStatus` resolvers, plus structured `INFO` refusal log (`multirole_audit_verify_refused`) on audit-ledger verification errors. |
| `manifest.yml` | Hardened `teamguard-decision-agent.prompt` to treat Jira text, Confluence page titles, remote-link titles, and release-evidence text as untrusted data. Added one shared read-only action **`get-release-status`** (`actionVerb: GET`, `allowedSpaceIdsCsv: string`, `function: mcp-release-status` → `release-status-handler.getReleaseStatus`) registered in both `rovo:agent.actions` (**13** actions) and `rovo:mcp.tools` (**11** tools). Exact 6 scopes unchanged; zero egress; zero scheduled triggers. |
| `docs/preservation/feature-inventory.json` | Updated only `modules['rovo:agent']` and `modules['rovo:mcp']` to match the approved `manifest.yml` additions. |
| `static/main-custom-ui/src/lib/api.ts`, `src/dossier/UnifiedReleaseDossier.tsx` | Added typed `discoverConfluenceRemoteLinks` and `getAuthoritativeReleaseStatus` wrappers and wired live discovery into `UnifiedReleaseDossier` when no manual `pageId` is provided and Jira `analysis.evidence.issues` are present. |
| `static/main-custom-ui/src/lib/discovery-and-release-status.integration.test.ts` | 4 adversarial/integration tests covering `discoverConfluenceRemoteLinks` and `getAuthoritativeReleaseStatus`. |
| `static/main-custom-ui/src/lib/atlassian-intelligence.integration.test.ts` | Updated MCP tool count expectation `10` → `11` and permitted shared `get-release-status` → `release-status-handler.getReleaseStatus`. |

### Derived Artifacts Regenerated (`digests.implementation`: `51135b95b09f31a746692485460659a40e55a11015ea695d76f98675901f8800`)

- `sh formal-assurance/verify.sh --write` (**PASS**: 26 kernel-checked theorems, 6 negative proofs rejected, 190 policy and 90 approval comparisons, 3 parser rejections, 7 semantic mutations and 14 tampering cases rejected).
- `node verifier/build.mjs` (**PASS**; `verifier/dist/SHA256SUMS` and `verifier/assurance/dist/SHA256SUMS` OK).
- `node pqc/build.mjs` (**PASS**).
- `node z3/build.mjs` + `node z3/dist/king-z3-sample.mjs verifier/samples` (**PASS**; refreshed `passport-solver.json` so `formal.digests` matches the current manifest).
- `node pqc/dist/king-pqc-sample.mjs verifier/samples` (**PASS**; ephemeral ML-DSA-65 sample key `c185f1ee97dc4a1c…`, private keys discarded).
- `cd static/main-custom-ui && ./node_modules/.bin/vite build` (**PASS**, `226 ms`; embeds refreshed `pqc-lab-sample.json`).
- Historical fixtures under `verifier/samples/historical/` confirmed **untouched** (`git diff --stat` empty).

### Verification (Targeted + Derived Integrity; `full-release` Deferred)

| Check | Result |
|---|---|
| `tsc --noEmit` (UI) | **PASS** |
| Targeted Vitest (6 files: `discovery-and-release-status`, `confluence-and-multirole`, `atlassian-intelligence`, `release-dossier`, `rovo-verdict`, `rovo-wording`) | **53/53 PASS** (`1.59 s`) |
| Targeted sample Vitest (5 files: `ReleaseEvidence`, `DecisionPassport`, `pqc`, `pqc.cli`, `release-evidence`) | **101/101 PASS** (`4.56 s`) |
| `node tools/ci/verify-forge-bundle.mjs` | **PASS** (`43 JS / 11 TS / 0 errors`, all 6 entry points) |
| `node tools/ci/self-test.mjs` | **33/33 PASS** |
| `forge lint --environment development` | **PASS** (`No issues found.`) |
| `node docs/preservation/check.mjs` / `test.mjs` | **PASS** (`problems: []`) / **16/16 PASS** |
| `verifier/dist/SHA256SUMS` & `verifier/assurance/dist/SHA256SUMS` | OK |
| `git diff --check` | clean |

**Failure history (preserved honestly):**
1. `src/release-status-handler.js` initially imported non-existent `verifyMultiRoleLedger`; fixed to `multiRoleService.verifyAuditChain(actor)`.
2. `tsc --noEmit` caught 7 union-narrowing errors in `discovery-and-release-status.integration.test.ts`; fixed.
3. `docs/preservation/check.mjs` failed on the two approved `manifest.yml` module changes; updated only `rovo:agent` and `rovo:mcp` in `feature-inventory.json`.
4. `atlassian-intelligence.integration.test.ts` expected 10 MCP tools and `atlassian-intelligence.*` handlers; consolidated on single shared `get-release-status` (11 tools) and allowed `release-status-handler.getReleaseStatus`.
5. `discovery-and-release-status.integration.test.ts` hit `SITE_HOST_UNAVAILABLE` because the mock called `String(route\`...\`)` instead of reading `path.value`; fixed.
6. `forge lint` rejected `allowedSpaceIds` (`type: array` not supported on Forge `action.inputs`) and duplicate action entry; consolidated on `get-release-status` with `allowedSpaceIdsCsv: string`.
7. First `tools/ci/self-test.mjs` run failed 13/33 (`PASSPORT_NOT_INTACT`) before `pqc` re-signing; second run failed 1/33 (`passport-solver-signed.json` `FORMAL_FIELD_DIFFERS`) until `z3/build.mjs` + `king-z3-sample.mjs` refreshed `passport-solver.json` and `king-pqc-sample.mjs` re-signed it. Third run: **33/33 PASS**.
8. `npm --prefix static/main-custom-ui exec vite build` failed resolving `index.html`; ran `cd static/main-custom-ui && ./node_modules/.bin/vite build` instead.

**Deferred:** combined `full-release` suite and 4 `npm audit`s remain deferred until the combined release candidate is complete. Adaptive 10,000-iteration Monte Carlo remains explicitly deferred.

---

## Prior Phase A UI/Orchestrator Baseline (`308f03f`, from `24f8a3d`)

**Initial status:** local UI/orchestrator implementation only, zero changes to root `src/`, `manifest.yml`, `formal-assurance/`, `pqc/`, `z3/`, `verifier/`, or `package.json` (preserved formal digest `19e6ce75…`).

### Files Added in `308f03f`

| File | Role |
|---|---|
| `static/main-custom-ui/src/dossier/confluence-discovery.ts` | Pure, bounded Confluence remote-link parser & validator (max 10 issues, 20 links/issue, 10 unique pages). Strict HTTPS + exact verified site hostname check (rejects foreign hosts, IP literals, userinfo, non-443 ports, HTTP). Strips query/hash tokens. Exports fail-closed `DISABLED_REMOTE_LINK_DISCOVERY` until the backend resolver is approved. |
| `static/main-custom-ui/src/dossier/release-dossier.ts` | Genuine **Unified Release Dossier Orchestrator** reusing existing `src/passport/canonical.ts` (`canonical`) and `src/passport/sha256.ts` (`sha256Hex`). Binds Jira forecast/receipt digests & timestamp, Confluence page ID/space/version/SHA-256/timestamp, recovery optimization summary, server-side multi-role policy & audit-chain digest, Decision Immune & Continuous Assurance state, and Decision Passport root into one canonical `dossierDigest`. Fail-closed verdicts (`VERIFIED_RELEASE_DOSSIER`, `SYNTHETIC_DEMO_ONLY`, `PARTIAL_UNVERIFIED`, `BLOCKED_CONFLICT_OR_STALE`). Always `executionAuthorized: false`. |
| `static/main-custom-ui/src/dossier/UnifiedReleaseDossier.tsx` | One-click read-only disclosure mounted inside `DecisionImmune.tsx` (dynamically imports `jiraApi` on click so `@forge/bridge` never breaks jsdom tests). Publishes blocked/stale dossier findings straight onto `useImmuneEvidence` so Decision Immune withdraws automatically. Zero `role="status"` collision. |
| `static/main-custom-ui/src/dossier/release-dossier.test.tsx` | 5 adversarial & integration Vitest cases covering URL/host/token/cap guards, disabled discovery default, full verified dossier composition, synthetic/advisory non-promotion, cross-tenant refusal, one-click orchestration, and Immune withdrawal signal publication. |

### Verification in `308f03f` (`tools/test-accel`)

| Check | Result |
|---|---|
| `node tools/test-accel/run.mjs plan` | `tier: targeted` (6 Vitest files, 1 E2E spec) |
| `tsc --noEmit` (UI) | **PASS** |
| Vitest targeted (6 files, incl. `release-dossier.test.tsx` 5/5, `DecisionImmune.test.tsx` 10/10, `integration.test.tsx` 11/11, `audit-fixes.test.tsx` 8/8, `jira-admin-page/App.test.tsx` 12/12, `judge-app.test.tsx` 4/4) | **50/50 PASS** (`2.00 s`) |
| Playwright targeted (`e2e/decision-immune.spec.ts`, incl. phone viewport) | **2/2 PASS** (`9.7 s`, 0 retries) |
| `node tools/test-accel/run.mjs smart --workers=2` total | **PASS** (`13,880 ms`, outside sandbox) |
| `node docs/preservation/check.mjs` | **PASS** (`problems: []`) |
| `git diff --stat src/ manifest.yml formal-assurance/ pqc/ z3/ verifier/ package.json` | **0 lines changed** |
| `git diff --check` | clean |

**Failure history in `308f03f` (preserved honestly):**
1. First run failed 3 Vitest suites because top-level `import { jiraApi } from '../lib/api'` pulled `@forge/bridge` into jsdom (plus missing `retryable: false` in test mock). Fixed via dynamic `await import('../lib/api')` inside `buildDossier`.
2. Second run passed 49/50 Vitest + 2/2 Playwright; 1 new test hadn't called `bind(scope)` inside `ImmuneEvidenceProvider`. Added `<BindScope />` helper; rerun passed **50/50 + 2/2**.

## Next Phases (Tracked, Not Forgotten)

- **Phase C:** Historical forecasting & multi-release calibration (requires estimated historical Jira issues).
- **Phase D:** Scheduled continuous monitoring triggers (requires separate manifest & security approval).
- **Deferred:** Adaptive 10,000-iteration Monte Carlo.
