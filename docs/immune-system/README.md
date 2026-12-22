# Decision Immune System — bounded local implementation

## Audit and reuse

The starting HEAD was `676cf35f4d6c61c55d02c2b1758fa24292b496bf`, clean on `feature/project-superintelligence`, with ownership released by Gemini. AGENTS.md, the shared handover, roadmap, current architecture and recent progress evidence were read from disk. No other agent session was started. The rollback tag `immune-system-base-676cf35` records this starting point. The protected stable tag remains `641382bfdb8d845c6524e50f17d92ce4e36c6b38`.

Existing functions already implement the individual capabilities. `useDecisionLab` owns authorized forecast inputs and request-generation guards. `useRecovery` validates explicit recovery settings and calls the existing recovery service. `buildExecutiveDecision` reuses the forecast verdict and policy-admissible recovery view. `src/quant/revalidation.ts` combines existing mathematical receipt verification with fresh receipt comparison. Decision Twin, Incident Recurrence and Release Evidence already have their own calculations and checks. `usePassport.verifyText` runs existing mathematical/signature/trust-policy verification. These functions and their numerical semantics are reused.

What was missing was coordination across those results, a bounded refresh sequence, shared withdrawal signals, and explicit assessment states. The new implementation resides entirely in Custom UI. No locked mathematical, cryptographic, formal, governance or backend source was modified. The 26 published model proofs and historical Passport formats are preserved.

Existing semi-autonomous behavior includes context-driven page analysis and stale-input guards. Existing enterprise chunked analysis jobs have their own optimized worker, storage and development/environment gates; they remain off and are not invoked by this feature. Incident analysis, Release Evidence, Passport checks and Digital Twin simulations retain their existing explicit workflows. This change connects their current results and withdrawal signals, rather than introducing another job system, agent framework or mathematical engine.

## Workflow and state

The Command Center and Decision Lab assess the current page snapshot on open. This classification issues no additional network request. **Refresh and assess decision** performs at most four calls through existing authorized APIs:

1. Retrieve a current forecast and genuine mathematical receipt.
2. If the existing forecast policy identifies risk, evaluate recovery using the user's existing validated settings. This reuses the existing mathematical search, without inventing resource or overlap evidence.
3. Verify the resulting forecast receipt with the existing current-receipt controller and backend verifier. The existing executive verdict receives that same verification state; a failed recheck clears the current analysis rather than leaving a contradictory current forecast.
4. Retrieve a fresh receipt with equivalent scenario inputs and use existing revalidation to compare evidence and calendar capacity.

Incomplete evidence, unsupported forecasts, failed verification and changed evidence withdraw advice. There are no retries or processing loops. A supported recovery proposal moves through recovery-recommended to human-approval-required. Healthy describes the verified modeled forecast under its selected policy. Signature authenticity, provider evidence and execution authority remain separate checks. A healthy forecast is not a production release authorization.

The explicit states are insufficient-evidence, healthy, risk-detected, analysis-required, recovery-recommended, human-approval-required, evidence-invalidated, revalidation-required, no-safe-recommendation and error-or-timeout. Execution authorization is always false. Missing evidence and failed infrastructure are distinct paths. Unsupported or conflicting schedule/policy results cannot yield a recommendation.

Generation guards bind each sequence to selected projects, the existing actor-identity epoch, synthetic/live mode, scenario, seed, deadline, assumptions, recovery settings and policy. Concurrent clicks share one active sequence. Context changes, cancellation, delayed responses and timeout cannot restore obsolete advice. The 60-second client coordination deadline stops waiting and prevents subsequent calls. Already issued Forge reads may finish. It does not cancel the underlying Forge invocation or increase any backend limit.

After a successful check, the UI uses a conservative lease bounded by 60 seconds and the existing evidence-age policy. This lease is a local presentation limit, not a server authorization decision. Focus/visibility recovery and network reconnection withdraw the assessment and require explicit revalidation. There is no scheduled trigger, polling loop or unattended background job.

## Integrated evidence and recovery

The existing recovery controller and decision state still own scenario results. The new workflow returns accepted existing analysis results to its caller without changing their content. The mathematical receipt checks the underlying forecast; it is not an independent recomputation of every recovery candidate. Existing Decision Passport verification provides its own broader checks. Existing Digital Twin, Passport, release-evidence and recovery controls remain available through workspace links.

A fixed three-source browser context connects Passport verification, Release Evidence and Incident Recurrence outcomes. Failed or stale verification withdraws the new assessment and clears existing recovery advice. Checked signals alone cannot promote a recommendation. Incomplete incident history is explicitly unknown, while high recurrence is a risk signal rather than a schedule probability. Signals are bound to the current scope and snapshot and are neither persisted nor sent as execution authority. Incident results also include that context in their display key so previously authorized results are hidden after identity or scope changes.

Historical imported evidence remains independently inspectable. An unsuccessful check in the current page context conservatively requires review. The state machine does not establish provider authenticity, infer human approvals, grant permissions or alter an audit ledger. No signing keys are loaded by the new coordination code.

Browser regression exposed an existing generated/imported Passport revision race: finishing creation of the generated Passport hid an independent pasted verification. Two deterministic cases reproduced that failure before the fix. The panel now tracks which source is being checked. Replacing a generated Passport still invalidates its own verdict; it no longer invalidates an unchanged imported file. Editing imported text, replacing files, changing trust/tenant/signature settings and out-of-order response guards remain enforced. The original browser assertion was retained and passed three focused repetitions after correction.

Client assessment state is not an authorization boundary. Existing server-side tenant, user and project checks remain authoritative on every read. New component tests exercise changed identity/context keys and late responses; they do not constitute live cross-tenant acceptance. Existing server authorization and isolated governance regression tests remain intact. Cancellation stops local waiting and future steps, not a Forge invocation already in progress.

## Validated local checkpoint

Implementation source: `42e3e7cff8a4d19cb050ab77a3ae1df05fd5055a`. Final uninterrupted sequential run: Vitest **1,377 passed**, Playwright **213 passed**, zero failures/skips; 16 mandatory gates plus 3 supplemental checks exit 0. Exact commands, source provenance, audit results and limitations are in [verification.json](verification.json). These totals include 32 added unit cases and two added browser cases. Published 26-theorem Lean replay is preserved, not extended by this UI feature.

## Validation and limits

Tests exercise actual CPM, seeded Monte Carlo, receipt generation, verification, policy presentation and revalidation. Only external reads and controlled asynchronous timing are replaced by isolated fixtures. Tests cover incomplete and malformed evidence, inconsistent input hashes, changed dependencies, rejected receipts, invalidated contexts, duplicate requests, delayed responses, cancellation, timeout, focus recovery and verification withdrawal. Existing security, mathematical oracle, formal and historical signature tests remain in the full regression gate.

The new coordination state machine has regression tests, not a new Lean proof. Replaying existing model theorems does not prove the whole UI or real-world forecast accuracy. Existing receipt digests remain unsigned integrity evidence, and existing ML-DSA/trust-store results retain their separate authenticity meaning. None is execution authorization.

`local-measurement.json` records three local synthetic batches of 25 checks on Apple M1 / 8 GiB / Node 24.24.0. Forecast/fresh adapters return a cached two-issue synthetic fixture; actual mathematical receipt verification replays the engine with 1,000 draws. These measurements exclude Jira, network, hosted performance and full forecast/recovery latency. They measure bounded coordination plus verification and sampled process memory, without proving a hosted memory maximum.

The 16-gate results and every failed run are recorded in PROGRESS_REGISTER.md. No deployment or hosted acceptance occurred in this task. Live Provider Integration, Multi-role Governance, Adaptive AI, continuous background monitoring and Zero-Knowledge Proofs remain separately authorized future work. The lightweight processing indicator belongs to the future Adaptive Interface roadmap, with genuine backend status, elapsed time, supported cancellation, reduced-motion accessibility and timeout/error detection.

### Failed and interrupted development runs

These runs are retained separately; retries are not added to final test totals.

| Run | Actual outcome | Resolution / boundary |
|---|---|---|
| Initial fixture / integration selection | 16 passed, 13 failed | New fixture omitted required engine retrieval options. |
| Retrieval-option correction | 1 passed, 13 failed | New fixture also required explicit evidence entries. |
| Duration-source correction | 7 passed, 7 failed | `synthetic-scenario` is not a supported duration-distribution source. Used the existing `human-estimate` distribution type with explicitly synthetic issue/evidence provenance. |
| First combined component check | 10 passed, 10 failed | Same new fixture incompatibility; corrected fixture, no mathematical engine or existing assertion changed. |
| Corrected targeted checks | 20 passed, then 47 passed in the broader selection | Successful intermediate evidence, not final suite totals. |
| First complete gate run | Vitest 1,368 passed; Playwright 212 passed, 1 failed | The new state heading collided with the existing executive-verdict locator. Made the new panel heading constant; retained the old assertion. Other 15 mandatory gates exited 0. |
| Added signature-signal test collection | 1,370 test cases passed, one suite failed to collect | Forge bridge import outside Jira. Mocked only the external API module; real mathematical/signature verification remains exercised. Overall command exited 1. |
| Intermediate rerun, intentionally stopped | Vitest 1,373 passed; browser 71 passed, 1 failed, 1 interrupted, 140 not run; exit 130 | 737px appearance case timed out waiting for Inspect evidence. The run was stopped to freeze the final receipt-controller correction. No unsupported claim about that timeout's cause; it passed in the next full browser run. |
| Subsequent complete gate run | Vitest 1,374 passed; Playwright 212 passed, 1 failed | External verification was hidden by concurrent generated-Passport completion. Other 15 mandatory gates and both supplemental checks exited 0. |
| Deterministic Passport race reproduction | 1 passed, 2 failed | Demonstrated generated/imported revision coupling before correction. |
| Passport correction checks | 42 focused unit tests passed; original browser test passed 3 repetitions | Separate current/external sources; preserve current-source replacement, trust-setting, imported-text and late-response invalidation. |

Final candidate results are recorded in `verification.json` and the latest progress entry. The new coordination regression cases are included in the full Vitest total, and the two new browser cases are included in the Playwright total.

## Subsequent hosted acceptance, subject to separate deployment approval

1. Open the Command Center with an authorized project. Confirm the assessment initially describes the current page evidence, without claiming ongoing monitoring.
2. Select **Refresh and assess decision**. Capture its state, existing current-receipt verification, evidence timestamp, existing forecast and any modeled recovery proposal. Compare identical inputs and seed with the existing Decision Lab. A modeled proposal must retain human/dual approval requirements and expose no new execute control.
3. Change only local scenario assumptions, seed, deadline or project selection. Confirm previous advice is withdrawn and delayed responses cannot restore it. Leave Jira fields unchanged.
4. Switch away and return to the browser tab, then test local cancellation and reconnect. Confirm explicit revalidation is required. Already issued reads may finish; no background job should be activated.
5. Use existing public signed and tampered Passport fixtures to check withdrawal. Keep imported historical evidence independently inspectable. Test changed dependencies, conflicting evidence and denied identities with isolated fixtures or separately authorized accounts; do not mutate protected TGEXEC issues to manufacture those cases.
6. Check existing themes, narrow viewport and keyboard controls. Capture actual timings and failures separately from the local synthetic measurements. Hosted latency, device-sleep behavior, provider authenticity and real cross-tenant behavior are not established by local tests.

## Rollback and ownership

The source checkpoint and following documentation-only commit are local. Ownership is released in the handover. No cloud version changed. If this UI work must be isolated, use the clean `immune-system-base-676cf35` checkpoint on a separately authorized branch; do not reset or discard another writer's work. Protected stable deployment recovery remains a separate approval and is unrelated to Jira mutation rollback. There is no data migration or persistent new state to undo.

## Post-audit hardening (`28e6ff7388a5b9326049a4f82ffd4744984b2d2a`, local only)

All seven actionable findings from the independent read-only audit of `a59de911` were resolved locally without modifying engines, locked backend sources, manifest, dependencies, or existing assertions:

1. **Out-of-order Passport signal publication:** `usePassport.verifyText` accepts optional `{ scope, owner, shouldPublish }` gating; `DecisionPassportPanel` verifies `ticket === latest.current`, `at === revision.current`, `settings === settingsKeyRef.current`, and `scope === immuneScopeRef.current` before publishing. Direct callers stay compatible while respecting `immuneScopeRef`.
2. **`ReleaseEvidenceCheck` generation guard & edit semantics:** Added `latest` ticket + `inputs` change epoch (dropping overlapping and `A → B → A` in-flight replies) and mapped input edits after a prior verdict to `'stale'` (`revalidation-required`) instead of `'invalid'`.
3. **Continuous scope binding:** Extracted shared `immuneScopeKey` in `EvidenceSignals.tsx` and bound it in `Dashboard` (`App.tsx`) so `decision-trust` stays scoped even before visiting Command Center.
4. **Delayed `file.text()` race:** `DecisionPassportPanel.choose` captures `selectTicket` before `await file.text()` and drops superseded file reads.
5. **Focus/visibility/online invalidation & hook deps:** Calls `lab.invalidateAnalysis()` when a coordinated run is in flight and keeps `lab.invalidateDecisionResult()` when idle; refs eliminate stale closure dependencies.
6. **Pre-verify decision contract, history, recovery validation & dual-panel ownership:** `coordinate()` passes `verified: false` before verification and `verified: true` only after `verify` + `fresh` + `revalidate` pass; `App.tsx` passes `history.data`; `useRecovery.validateProblem()` distinguishes validation rejections from incomplete reads; `ImmuneEvidenceProvider` aggregates per-owner entries by worst-case severity (`invalid > stale > unknown > risk > checked`).
7. **Reproducible SDK bundle gate:** Committed `tools/ci/verify-forge-bundle.mjs` (offline `@forge/bundler` check across all 5 manifest handler modules, zero repo writes) replacing the ephemeral `/tmp` script.

**Final verification:** 16 mandatory gates + supplemental checks exit 0 (Vitest **1,385/1,385** across 102 files including 8 new adversarial tests in `static/main-custom-ui/src/immune/audit-fixes.test.tsx`; Playwright **213/213**; Lean **26 theorems** + experimental replay; 4 `npm audit`s 0 advisories). Full machine-readable evidence and pre-freeze failure notes: [audit-fixes-verification.json](audit-fixes-verification.json). Prior `42e3e7c` evidence remains untouched in [verification.json](verification.json). No deployment or hosted acceptance performed.
