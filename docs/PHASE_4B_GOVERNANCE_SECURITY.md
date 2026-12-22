# Phase 4B — Governance, Execution and Rollback

## Final hardening candidate

- The UI schedules expiry from the server lease and monotonic elapsed time. A refresh clears action confirmations and discards superseded status responses. Users can reopen a proposal by ID or resume the last proposal in the same browser session. Session storage contains the ID only, under a server-derived namespace for the tenant, account, environment and installation. The resolver rechecks the current Jira user and immutable project and issue identities before returning a proposal.
- An annotation can require two distinct Jira-authorized reviewers. Dual approval disallows proposer self-approval, duplicate identities and replayed approval keys. Execution still requires explicit confirmation, durable intent and an active sandbox lease. The production adapter rechecks the lease after edit metadata and before issuing the Jira label operation. Missing or malformed label evidence blocks the write path.
- The recovery control reads Jira fields to reconcile a durable execution intent after 30 seconds. This exceeds the platform's 25-second UI resolver limit and does not prove when Jira processed an ambiguous request. A partial execution can roll back verified applied fields after fresh confirmation. Pending or ambiguous rollback attempts require manual review. Jira edit metadata and field edits remain separate operations, and identical labels do not identify which actor owns them. [Forge invocation limits](https://developer.atlassian.com/platform/forge/limits-invocation/) · [Jira issue edit API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-put)
- Audit verification reads up to 1,000 events in pages of 25 with a ten-second budget, followed by a tail probe and a stable head check. A changed head or incomplete scan cannot verify. The hash chain remains unsigned and requires a trusted external checkpoint to demonstrate tail retention.
- Diagnostic cleanup reads the three transient records back after the deletion transaction. A receipt is published after absence is confirmed. The pinned KVS SDK uses the fourth transaction argument for set options with a nested `ttl` field. New diagnostic records receive the intended TTL. Legacy records were not removed by a bulk migration. Hosted transaction timing, expiry and deletion read-back still require a separate authenticated test.

## Phase 4B.7 v3.2.0 live evidence — user-reported, 2026-12-13

This entry supplements, and does not replace, the recorded v3.1.0 evidence below. User reports development deployment **3.2.0** succeeded, the existing installation remained up to date, and Runs on Atlassian eligibility was confirmed. User reports the initial live storage diagnostic passed **8/8** with resolver timings **1425.26 ms + 348.64 ms**. Explicit sandbox authorization succeeded until **15:40:29 IST**. After expiry, the UI showed Live execution disabled, Jira write permission Not authorized, and Rollback Disabled. Whether this happened automatically without refresh remains unconfirmed. A fresh diagnostic passed **8/8** (**1940.87 ms + 321.76 ms**); it did not automatically restore authorization. Separate explicit reauthorization succeeded until **15:57:37 IST**, restoring authorized status. No Jira issue mutation occurred during this verification.

The earlier core live workflow remains evidenced separately: user-reported TGEXEC-3 approval, governance annotation execution and read-back, independent Jira History evidence, successful rollback, and final audit `valid=true`, `complete=true`, sequence 10. These observations do not establish all governance paths or absolute security.

The stale authorization status defect is locally corrected, with live invalidation and reauthorization behavior observed as reported. Residual UI defect: the previous authorization-success message remains visible after expiry; track for Phase 7. Approved proposal Execute-button behavior at expiry still needs separate live verification. Automatic expiry without refresh is unconfirmed. Live dual approval, rollback during concurrent human edits, preservation of pre-existing labels, separate diagnostic cleanup evidence, and large-scale workloads remain unverified. Carry these requirements into final release acceptance. Phase 4B core workflow is verified only within the documented evidence boundaries; full live acceptance is not declared.

### Test provenance for v3.2.0

The tested candidate was `35e1f9e062f172145bce1bcf1c04185caaa770b2`: Vitest **129 passed / 0 failed / 0 skipped**; Playwright **10 passed / 0 failed / 0 skipped**; targeted security suite **15 passed**, included in—not additional to—the full Vitest total. Backend and frontend npm audits each reported zero vulnerabilities. These are reused records, not rerun for this documentation-only update, and npm audit is not a complete software security assessment.

## Phase 4B.6 development deployment evidence — 2026-12-13

Candidate `35e1f9e062f172145bce1bcf1c04185caaa770b2` was deployed to development as **3.2.0**. Forge CLI 16.1.0; supported lint command `forge lint --environment development --non-interactive` exited 0 with no issues. Recorded 3.1.0 source commit is `d1b24fc`; manifest diff was empty, with no permission, CSP, egress, runtime, or installation change. Deploy exited 0; installation `73db9d4e-012c-4c6a-b3c9-761b12438c13` remains up to date; deployed scopes are `read:jira-work`, `write:jira-work`, `storage:app`, Node 24, no egress. Forge reports 3.2.0 eligible for Runs on Atlassian. Live expiry behavior remains unverified pending user browser validation. This deployment did not close Phase 4B live acceptance.

## Phase 4B.5A expiry security regression completion — local only

The production `AllowlistedJiraExecutionAdapter` and `GovernanceService.execute` are now exercised with isolated conditional storage and Jira fixtures under controlled Vitest server time. Tests check authorization at receipt expiry minus 1 ms, exactly at expiry and plus 1 ms; `now >= expiresAt` rejects. A direct service execution call after expiry returns `SANDBOX_NOT_AUTHORIZED`, makes zero Jira writes, and leaves the approved proposal and existing audit ledger intact. Forged client time fields do not affect the adapter decision. Missing, malformed and mismatched sandbox records fail closed. A fresh diagnostic alone does not revive authorization; a separate administrator activation with a new current receipt does, and the resulting audit ledger verifies. Existing legitimate proposal, execution, approval and rollback regression tests still pass.

This is local adapter/service evidence, not a hosted Forge resolver invocation or live Jira expiry test. No authorization policy, duration, scope, dependency, runtime, egress or production code changed. Final local checks: Vitest 129 passed, 0 failed, 0 skipped; Playwright 10 passed, 0 failed, 0 skipped; frontend TypeScript, production build and Forge lint passed; both npm audits reported zero advisories. The earlier documented live workflow limitations remain. Deployment still requires separate approval.

## Phase 4B.3 authorization-expiry UI repair — local, not deployed

At baseline `fbc1049153a781ccef4bf29427e55e90ad960ebe` (unique prefix `fbc1049`), HEAD matched and the working tree was clean. Source inspection confirmed the backend rejection: `AllowlistedJiraExecutionAdapter.isExecutionAuthorized` reads the tenant's persisted sandbox configuration and returns false if the bound storage diagnostic receipt expiry is invalid or `<= Date.now()` on the Forge server, or if project/configuration verification fails. `getGovernanceCapabilities` applied the same server-side receipt-expiry gate. The prior UI fetched capabilities only at mount and retained that state indefinitely; it had no expiry timer, foreground/reconnection refresh, or invalidation when a resolver returned `SANDBOX_NOT_AUTHORIZED`. This explains stale authorized display without indicating a backend bypass.

The local fix returns `authorizationExpiresAt` and `serverNow` with the capability response. The UI uses server-relative expiry only to schedule a bounded presentation refresh; on expiry it blocks controls pending a fresh server response. It refreshes after focus, visibility restoration, `pageshow`, and network reconnection, fails closed to unknown status when a refresh fails, and invalidates stale authorization following `SANDBOX_NOT_AUTHORIZED`. Proposal expiry remains governed by the existing proposal lifecycle; diagnostic receipt expiry remains the bound expiry that disables sandbox authorization. Storage verification alone still does not authorize execution. Explicit administrator reauthorization remains required. Backend authorization and rollback/recovery paths are unchanged.

Local verification passed: Vitest 126/126; Playwright 10/10, including a new isolated browser test for authorization expiry without page reload; frontend typecheck and production build passed; Forge lint reported no issues; backend and frontend npm audits each reported zero advisories. One initial Playwright run failed because the new test used the desktop navigation selector at a mobile viewport; the test was corrected to use the existing responsive navigation and the focused retry passed, followed by the full suite. An initial attempt to select a not-yet-created focused Vitest file exited 1 (`No test files found`); no test was skipped or removed. Live expiry behavior is **not verified** until this candidate is deployed and exercised in Jira.

No manifest permissions or runtime settings changed: compared with deployed 3.1.0, scopes remain `read:jira-work`, `write:jira-work`, `storage:app`; Node 24, ARM64, 256 MB, and no egress remain configured. With no manifest/module/scope change, expected Forge release category is minor; Forge assigns the actual version at deployment. Last-known-good remains deployed 3.1.0 from the earlier recorded release. Recovery would require an authorized development redeployment of the last-known-good source; this does not reverse any Jira mutation and does not restore authorization/configuration records. No deployment or Jira mutation occurred here.

## Phase 4B final live evidence closure — 2026-12-13

**Status:** the reported single-approval governance-annotation path is marked live workflow verified based on user-provided browser evidence, with explicit residual limitations. This is not a claim that all governance paths, concurrency cases, or production conditions have been verified.

The verified documentation baseline is `af3ef0a6ca7a174aed8de04f10e3b8bd323e09d6`, unique prefix `af3ef0a`; the starting working tree was clean. The application/test/dependency/manifest/runtime source is unchanged from the tested commit `d1b24fc0798c377394e49a53ade09a52704916a6`; the intervening changes are documentation only. Test and audit evidence is therefore reused from that recorded run, not rerun for this closure: Vitest 126 passed, 0 failed, 0 skipped; Playwright 9 passed, 0 failed, 0 skipped; TypeScript, production build, and Forge lint passed; backend and frontend npm audits each reported zero advisories. This does not establish zero security vulnerabilities.

### User-reported live workflow evidence

- Forge storage diagnostic: 8/8 checks passed. Invocation timings: 1307.56 ms and 324.57 ms. Reported TGEXEC project ID: `10235`; TGEXEC-3 issue ID: `66406`.
- Jira Permission Helper showed the authenticated user's effective `ADMINISTER_PROJECTS` permission denied before adding the TGEXEC Administrators role and granted afterward. Human approval then succeeded without a source change or redeployment. The prior proposal `97a5ef11-a061-45b0-999b-cc25d784569b` has no verified final persisted status. Proposal `24c6f07a-951a-4844-88dd-1feeaa4d91e9` received one approval.
- Following authorization expiry, execution was rejected with `SANDBOX_NOT_AUTHORIZED`. The exact backend condition responsible for that rejection remains unverified. A fresh storage diagnostic and separate sandbox reauthorization were reported successful.
- The governance annotation was executed and Jira read-back showed it present. The audit was reported valid at sequence 8. Rollback returned `ROLLED_BACK`, and read-back showed the annotation absent. Final audit was reported `valid=true`, `complete=true`, `issue=null`, sequence 10, head hash `9b168adf052b2b9c2d40909f0add874c07395549e908ed62629478be0557d8e3`. No intermediate sequence-9 event or timestamp is asserted.
- User-provided external Jira History screenshot, dated 13 December 2026, 12:50 IST, reportedly shows the label addition and subsequent removal; current Labels is empty. The test issue had no pre-existing labels. The screenshot was not available in this repository for direct inspection and is not represented as independently inspected evidence.

This Jira operation was the reversible `teamguard-deferral-candidate` governance annotation. It was not scope deferral, sprint removal, or evidence that work was removed from a release.

### Open defect and residual verification limits

**Open defect:** after authorization expiry, the frontend continued displaying an authorized status while the backend rejected execution. The UI must report current authorization accurately, explain expiry, and disable stale execution controls. Keep backend checks enforced. Resolve and verify this before Marketplace submission; no fix was made in this documentation-only closure.

Live dual approval remains unverified. Rollback concurrent with human edits remains unverified. This fixture did not demonstrate preservation of pre-existing labels. Separate browser evidence of diagnostic-record cleanup and large-scale live governance workloads is unavailable. Audit validity and completeness are only as reported and within the verified bounds; an unsigned SHA-256 hash chain is an integrity mechanism, not a digital signature or proof of absolute immutability. Proposal `97a5ef11-a061-45b0-999b-cc25d784569b` final state and the precise `SANDBOX_NOT_AUTHORIZED` backend rejection condition remain unknown.

No source or tests were changed, no test/audit command was rerun, and no deployment, permission change, proposal/audit-record change, or Jira mutation was performed during this documentation update.

## Phase 4B.2D approval authorization finding — reported live failure, no code change

The reported `APPROVAL_UNAUTHORIZED` message is thrown when `ForgeGovernanceAuthorizer.isAuthorized(..., 'approve')` returns false. For this action the production adapter requires the invoking Forge account to have current `ADMINISTER_PROJECTS` permission in the proposal's TGEXEC project. The permission is checked as that user through Jira `GET /rest/api/3/mypermissions` with `permissions=ADMINISTER_PROJECTS` and the project key. Forge actor account and tenant are taken from resolver context; neither is accepted from the browser. The persisted proposal is tenant-loaded, digest-checked, and scoped to TGEXEC before the authorization check.

This is a project-administration authorization gate, distinct from the global `ADMINISTER` permission used to configure/authorize the sandbox and distinct from the server policy allowing proposer self-approval for a single annotation. Self-approval permission does not grant project-admin authorization. The user-reported denial therefore does not justify weakening the authorizer. This workspace has no authenticated Jira permission response, proposal record, or approval resolver log, so it cannot independently determine whether the current caller lacks TGEXEC `ADMINISTER_PROJECTS` or the browser is invoking under another account. No live mapping change, proposal edit, approval, or Jira mutation was performed.

**Legitimate administrator procedure:** in the same authenticated Jira account shown in the TeamGuard user avatar, have a Jira project administrator inspect TGEXEC's effective project permission for `Administer Projects` (the permission scheme/role assigned to the TGEXEC project). If that account is intentionally authorized to administer the sandbox, add it to the existing TGEXEC administrator project role or permission-scheme grant using the organization's approved role process; do not grant global Jira administration or change the TeamGuard policy. Then refresh TeamGuard, confirm the current user identity, reopen the existing pending proposal, and retry **Approve proposal under server policy** once. If the user should not have project-admin authority, use a different already-authorized TGEXEC project administrator as approver. Dual approval remains distinct-identity enforced and cannot be downgraded. Do not create a replacement proposal until its existing digest/expiry is checked; if stale or expired, the service must reject it and require a fresh proposal.

At baseline `ee923f025db3b90cd2a4d5ba1bf64cff732686d5`, `GovernanceAnnotationPolicy.allowsSelfApproval` explicitly returns true only for a single-approval governance annotation; dual approval is always barred from proposer self-approval by the core. The existing live proposal and audit chain were not changed. Existing local regression evidence remains Vitest 126/126 and Playwright 9/9; no tests were rerun because no source code changed. Security audits previously reported zero known dependency advisories; that is not a claim of zero security vulnerabilities.

The current deployed 3.1.0 is eligible for Runs on Atlassian and has the same `read:jira-work`, `write:jira-work`, and `storage:app` scopes. No deployment is justified for this configuration finding. Live Jira annotation execution and rollback remain unverified.

## Phase 4B.2B combined live-validation readiness — local release candidate, not deployed

**Status: BLOCKED pending controlled development deployment and actual Forge storage self-check.** This change prepares the independent diagnostic and sandbox workflow in one candidate; it does not establish live KVS guarantees. No deploy, install/upgrade, TGEXEC configuration, execution authorization, proposal, approval, Jira write, or rollback was performed. Existing app identity, manifest scopes, dependency files, Node 24 ARM64 runtime, 256 MB memory, and no-egress configuration are unchanged.

### Two-invocation storage diagnostic

`src/governance/storage-diagnostics.ts` implements an administrator-gated protocol invoked through `beginGovernanceStorageDiagnostic` and `completeGovernanceStorageDiagnostic`. The UI's single self-check action calls these as two sequential Forge resolver invocations. Each invocation rechecks current Jira global-admin permission with `api.asUser()` and binds storage keys/receipt to trusted Forge tenant, environment, installation, install context, and administrator identity. Client payloads cannot supply a successful receipt.

The first invocation uses five namespaced bounded records: an expiring installation rate marker, expiring session/phase marker, conditional-write slot, replay claim, and a two-event audit journal. It tests write/read persistence, conditional success and stale rejection, atomic rollback of a transaction with one failed condition, competing compare-and-set updates, replay rejection, and `verifyLedger` sequence/hash validation. The second invocation independently reloads the marker and artifacts, verifies exact check names and bindings, atomically publishes a 15-minute server receipt while conditionally cleaning only diagnostic artifacts, and retains the receipt in the session record. The receipt has an unsigned canonical SHA-256 integrity digest; it is neither a digital signature nor evidence authenticity. Diagnostic state never changes Jira or sandbox configuration. Records have bounded TTLs; the rate marker allows one start per installation/environment per ten-minute window. Diagnostic checks enforce a 4.5-second internal work deadline between storage operations and fail without returning success if any required check or verification fails. KVS calls already in flight cannot be cancelled by Forge application code; an infrastructure timeout around a transaction remains an ambiguous outcome and must be treated as not verified.

Local deterministic storage fixtures cover success across calls, exact five-record start footprint, cleanup isolation, rate/concurrent starts, failure, session expiry, receipt expiry/tampering, tenant/install substitution, replay, and audit chain verification. These are not live Forge service evidence. The next authorized development invocation must record actual latency and pass/fail results before execution can be authorized.

### Separate sandbox gate and workflow

`authorizeGovernanceSandboxExecution` now requires a current server-persisted diagnostic receipt, rechecks Jira global administration and dynamically resolves the configured TGEXEC immutable project ID. It atomically consumes the receipt, advances the tenant audit ledger, and stores the separately authorized sandbox configuration under KVS conditional transaction. The authorization is disabled by configuration changes, receipt expiry, implementation/diagnostic version mismatch, failed dynamic project-ID resolution, and current Jira permission checks at proposal/approval/execution time. A successful diagnostic never enables execution automatically. The only mutation remains the existing `teamguard-deferral-candidate` governance label, not scope deferral. Issue discovery is dynamically scoped to the configured TGEXEC project ID and edit metadata; the UI contains no issue key, account ID, or site URL in authorization logic.

The administrator UI exposes diagnostic evidence, sandbox configuration and separate authorization, dynamic issue selection, trusted proposal, approval, exact label confirmation, execution, read-back, bounded audit verification, and conflict-aware rollback controls. Single-user self-approval is permitted only by the server annotation policy's explicit single-approval rule. Dual approval always excludes the proposer and requires two distinct identities. Client identities and approval status are ignored by backend lifecycle checks. Live workflow browser coverage uses isolated resolver fixtures only; it is not live Jira evidence.

### Release checks and remaining live evidence

Latest local candidate checks are recorded in the Phase 4B.2B entry of `docs/PROGRESS_REGISTER.md`. Current production-version eligibility and Forge KVS concurrency are **not verified for this candidate** because it has not been deployed. With no manifest/module/scope/runtime change, expected deployment is a **minor version**; confirm `forge lint` version rules and deployed-version eligibility during the separately authorized deploy. Suggested command after approval: `forge deploy --non-interactive --environment development`.

After that deployment, an authorized Jira administrator must refresh the authenticated TeamGuard page, run the live storage self-check, inspect its server receipt, separately configure/authorize the sandbox, and validate the selected sandbox issue workflow. No Jira mutation is allowed until that separate authorization and current policy gates pass. Report live latency as pending until returned by actual hosted resolvers; do not substitute local benchmark or fixture timing.

## Phase 4B.1 final security closure — 2026-12-12

Status: **implemented, locally verified and deployed to development v3.0.0; sandbox live-validation readiness: BLOCKED.** Security implementation is committed as `a5f1a84522ecc6c320b0adba93f63c05c6d9f468`; a necessary Forge TypeScript packaging repair is committed as `635872ea6431904865e969c9fdc8787ed1452bce` and is the deployed source. Exact ARN `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`, Node 24, ARM64, 256 MB, `read:jira-work`, and only the previously approved additions `write:jira-work` and `storage:app` are preserved. No new dependency, manifest, permission, or Jira data mutation was introduced. The controlled deployment/install evidence is in `docs/PROGRESS_REGISTER.md`.

### Trusted proposal lifecycle

The only production proposal factory is `proposeGovernanceAnnotation`. It receives only a TGEXEC issue key, derives tenant and account from trusted Forge invocation context, resolves the administrator-configured immutable TGEXEC project ID, checks current as-user Browse/Edit permissions, reads the issue and editmeta, and computes evidence using the shared deterministic graph engine. It persists a canonical proposal with actor, tenant, issue/project keys and immutable IDs, field snapshot digest, exact label operation, policy and algorithm versions, explicit no-utility/no-forecast evidence, and 30-minute expiry. Clients cannot submit a proposal record, decision digest, policy result, tenant, approver identity, or approval state. Decision reads are tenant-scoped and re-authorized.

Proposal records are immutable after creation. Approvals bind to the persisted digest and proposal version, and use server-derived approver identity. Replay claims and distinct approvers are enforced. Current policy version/hash/outcome, approval count, expiry, immutable Jira IDs, current issue fields, editmeta, and sandbox allowlist are checked again immediately before the execution intent. Conditional decision-revision writes ensure concurrent lifecycle attempts cannot both commit the same transition. Proposal tampering is detected by digest comparison before schema validation and fails closed.

### Supported Jira operation and rollback

The sole production proposal is an **add `teamguard-deferral-candidate` label governance annotation** for an issue under the configured TGEXEC project. This is not scope deferral, sprint removal, or a forecast recommendation. The exact operation and label are bound to the approved proposal; a deferral proposal cannot be translated into this label action. The adapter uses Jira editmeta and as-user authorization immediately before update. Jira’s additive label operation preserves other labels. The operation is rejected if the label already exists, the field is not editable, the label count is at its configured bound, the issue/project ID differs, or the issue snapshot is stale.

Rollback removes only the fixed annotation label introduced by this plan, after current state and editmeta checks, then reads Jira back to verify removal. Other labels are preserved. If a person independently adds the identical label after execution, Jira has no per-label provenance; removal cannot distinguish that identical concurrent addition. Such same-token ambiguity, a race between read/editmeta and update, and a storage/Jira cross-system crash window remain documented limitations. All execution is sandbox-scoped; no live write was performed in this closure.

### Durable storage guarantees and limits

The production repository uses `@forge/kvs` Custom Entity Store transactions. Decisions, sandbox configuration, replay/idempotency claims, audit events, and the compact ledger head use bounded tenant-keyed records. Revision, absence, replay, idempotency, event-sequence, and ledger-head conditions are placed in a single atomic entity transaction; the adapter never treats read-then-write as a lock. Failed conditions fail the transaction, and execution does not continue to Jira. Before an administrator can activate execution, `validateConditionalTransactions` performs a live storage probe: create, advance by revision, prove that a stale conditional update is rejected without overwriting the current value, then conditionally delete the probe. A failed probe leaves the activation flag false. The sandbox activation audit event is committed before the configuration is enabled.

Forge documents all-conditions-required atomic transactions, up to 25 operations, unique keys, 4 MB transaction payload, 500-character keys and 240 KiB single values. This adapter is deliberately below those ceilings: 20 operations, 3 MiB transaction JSON and 192 KiB per persisted record; event pages are capped at 100. Actual successful conditional storage validation has **not** run against the Forge service in this local phase. Fake-storage tests demonstrate adapter behavior only; they do not prove deployed storage availability, latency, or quota headroom. Jira and KVS are not one transaction. Intent is durably written before Jira; ambiguous results are reconciled by reading current Jira state, not blindly retried.

### Readiness and Phase 4B.2 deployment record

The authorized development deployment and installation upgrade are complete. Forge reports major version 3 / app version **3.0.0**, deployed from `635872ea6431904865e969c9fdc8787ed1452bce`; the existing installation `73db9d4e-012c-4c6a-b3c9-761b12438c13` is up-to-date. `forge version details` confirms exactly `read:jira-work`, `write:jira-work`, and `storage:app`, with no egress. The install command reported additional scopes exactly `write:jira-work` and `storage:app`. Runs on Atlassian reports 3.0.0 eligible. The 15-minute log query returned no lines.

Live mutations remain disabled: no sandbox configuration, authorization, proposal, approval, execution, rollback, or Jira write was invoked. TGEXEC's immutable Jira project ID has not been stored. Remaining Phase 4B.2 gates are the separately authorized live Custom Entity conditional-write probe, administrator configuration/review of the existing TGEXEC project ID, and separately authorized authenticated sandbox validation. No project is created here. CLSD, KTG and CX remain outside the allowlist. The broad Jira `write:jira-work` scope is a permission-boundary risk even though this adapter exposes no delete API and only the fixed annotation operation. Never configure or authorize sandbox execution until separately approved.

### Phase 4B.2A live storage verification — BLOCKED

The deployed source was inspected at exact commit `635872ea6431904865e969c9fdc8787ed1452bce`. There is no verification-only storage diagnostic route or UI trigger. `getGovernanceCapabilities` reads the current sandbox configuration and reports flags; it does not perform storage transaction tests. `configureGovernanceSandbox` is global-Jira-admin gated but writes the TGEXEC allowlist configuration. `authorizeGovernanceSandboxExecution` is also global-admin gated and calls `validateConditionalTransactions`, but then appends `SANDBOX_STORAGE_VALIDATED` and persists `executionAuthorized: true`. That route combines a storage probe with execution activation. Because this phase forbids sandbox configuration and execution activation, none of those routes was invoked. No actual Forge storage or runtime evidence was obtained.

The next implementation should be delivered in one controlled development deployment: add an admin-only, verification-only resolver/UI action using trusted Forge context and current Jira global-admin authorization; test namespaced temporary storage records for persistence across separate invocations, conditional writes, stale-condition rejection, all-or-nothing transactions, concurrent CAS, replay/idempotency claims, audit sequence/hash-chain, and conditional cleanup; return sanitized timings and pass/fail categories. Diagnostic code must not modify sandbox configuration or Jira. Keep TGEXEC project resolution/configuration as its separate admin-controlled operation and execution disabled. Make explicit sandbox authorization a later, separate admin action that requires a recent successful diagnostic record and rechecks the dynamic project ID. Retain the existing proposal digest, approval, policy, annotation, and rollback gates unchanged. See the matching plan in `docs/PROGRESS_REGISTER.md`.

No live diagnostics, TGEXEC configuration, Jira write, proposal, approval, execution, rollback, new scope/dependency, or deployment was performed for Phase 4B.2A.

If a later controlled redeployment is authorized, reverify the full manifest ARN, expected commit and clean tree, run `forge lint --approve MAJOR_VERSION_RULE`, deploy only to development, inspect `forge version details` for exact permissions before scope confirmation, upgrade only installation `73db9d4e-012c-4c6a-b3c9-761b12438c13`, then verify install identity and `forge eligibility`. No production, other site, or CLSD/KTG/CX target is permitted.

Official references checked:

- [Custom Entity transactions](https://developer.atlassian.com/platform/forge/storage-reference/entities-transactions/) — conditional operations and all-or-nothing transaction behavior.
- [Forge KVS and Custom Entity limits](https://developer.atlassian.com/platform/forge/limits-kvs-ce/) — value, key, operation and transaction limits.
- [Custom Entity isolation and behavior](https://developer.atlassian.com/platform/forge/storage-reference/entities/) — per-app/site/environment isolation and write behavior.
- [Jira issue updates and edit metadata](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/) — issue update operations and editability.
- [Jira permissions API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-permissions/) — current user permission checks.
- [Jira Forge scopes](https://developer.atlassian.com/platform/forge/manifest-reference/scopes-product-jira/) — requested Jira scope boundaries.

Historical Phase 4B design notes below describe the earlier interface-only state and are retained as history; superseding production-adapter status is recorded above.

---

## Phase 4B initial governance design (historical baseline)

Status: **implemented as a testable server-side domain core; live execution remains disabled**.

This change preserves the registered app ID, Node.js 24 ARM64 runtime, 256 MB memory, Forge Bridge 7, and the current `read:jira-work` scope. It does not install dependencies, activate scopes, deploy, or make Jira writes. The existing live browser observations remain user-reported: three plans with 1,000 simulations, deadline probability 19.7% baseline and 51.8% for the CLSD-4 proposal under explicit test assumptions; policy threshold behavior, EVPI states and receipt verification as recorded in the progress register. No new Phase 4B live browser evidence was collected.

## Implemented domain core

`src/governance/contracts.ts` and `src/governance/core.ts` define a DOM-free lifecycle service, canonical SHA-256 plan digests, strict mutation validation, approval evidence, policy reevaluation, intent-first execution, post-state verification, recovery reconciliation, compensating rollback and hash-chain verification. The repository and Jira adapters are interfaces. Test-only in-memory adapters live under the frontend test tree; no in-memory adapter is wired into the deployed resolver.

Lifecycle states include proposed, pending approval, approved, executing, executed, rolled back, rejected, expired, failed, partial and conflict. `DENY` and insufficient-evidence policy outcomes cannot enter approval. Plans bind the tenant, authorized project and issue sets, snapshot hash, policy version/hash, algorithm version, approval mode, expiry, advisory references and exact supported field changes. Approval actor IDs come from the server actor contract, not client-supplied status; an injected authorizer is mandatory. Dual approval requires two distinct account IDs. Approval replay keys are checked across the tenant decision set. Execution checks the plan digest, current policy, expiry, distinct approval count, Browse/Edit permissions, fresh issue values and Jira edit metadata (`editable` and `set`) before writing a durable intent. Duplicate execution keys and non-approved states are rejected.

The allowlist is `labels`, `priority` and `duedate`; only explicit `set` operations are modeled. A labels edit or priority/date change is not treated as scope deferral. Phase 4A interventions such as deferral and duration reduction remain advisory. No issue delete, status transition, sprint mutation, arbitrary field, or automatic execution is implemented. The deployable Jira adapter remains disabled until a separately authorized Forge write capability is installed. Current manifest scopes therefore make live mutation unreachable.

Rollback restores only changed fields, after current values match the recorded post-execution snapshot, and verifies the restored values. A concurrent change to a changed field produces conflict; unrelated fields are not included in the compensation payload. Jira does not provide a transaction spanning issue updates and Forge storage. A race remains between reading a field and writing it, and multi-issue work can partially succeed. Read-back narrows but cannot eliminate this race. The service reports partial/failure/conflict and does not claim atomic rollback.

The audit ledger hashes canonical, sequenced events with the previous event hash. Verification detects payload modification, internal deletion, reordering and a head mismatch. Hashes are **unsigned integrity digests**, not signatures or proof of actor identity. Tail truncation cannot be proven if an attacker can rewrite both the stored event list and head; a separately trusted checkpoint would be required. The records include issue field state and thus require tenant partitioning, authorization, data minimization and an approved retention policy.

An execution intent is written before calling Jira. If Jira succeeds but final audit persistence fails, the durable record remains `EXECUTING`; authorized recovery re-reads the scoped fields and reconciles to executed, failed or partial. This is recovery by observation, not a cross-system transaction. The live Forge resolver added in Phase 4B returns only the server-owned capability-disabled state; it does not expose proposed plans, approvals, mutation or rollback endpoints.

## Forge UI

The four canonical navigation labels are now Executive Command Center, Decision Lab, Governance & Execution, and Decision DNA & Trust Center. The existing team context, risk radar and digital twin stay within the executive view. Governance displays the current server-reported disabled state and does not invent a pending queue, audit history, approvals or successful execution. Decision DNA disclosure explains that the existing digest is not a signature and that a persistent Phase 4B ledger is unavailable.

## Exact proposed capability changes — not applied

Current `manifest.yml` remains read-only. After separate approval and sandbox planning, the minimal manifest scope addition under `permissions.scopes` would be:

```diff
 permissions:
   scopes:
     - read:jira-work
+    - write:jira-work
+    - storage:app
```

The current backend dependency list in `package.json` would require this proposed storage adapter addition:

```diff
 "dependencies": {
   "@forge/api": "^8.0.0",
   "@forge/resolver": "^2.0.0",
+  "@forge/kvs": "^2.1.3"
 }
```

Neither diff has been applied and no lockfile was generated. `write:jira-work` is a broad classic scope that includes issue deletion capabilities in Jira’s product scope definition; the future adapter must still expose only the three-field allowlist above and must contain no delete operation. A narrower granular Jira write scope should be reviewed against the required endpoints before activation. The selected `@forge/kvs` API must provide the conditional entity transaction behavior needed by the repository adapter; ordinary last-write-wins key updates are insufficient for ledger-head concurrency. The exact package/version must be revalidated at implementation time.

Official references:

- [Jira issue operations, edit metadata and issue updates](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/)
- [Jira permission checks](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-permissions/)
- [Forge Jira product scopes](https://developer.atlassian.com/platform/forge/manifest-reference/scopes-product-jira/)
- [Forge app storage](https://developer.atlassian.com/platform/forge/storage/)
- [Forge KVS API](https://developer.atlassian.com/platform/forge/storage-reference/kvs-api/)
- [Forge Custom Entity Store transactions](https://developer.atlassian.com/platform/forge/storage-reference/entities-transactions/)
- [Forge storage scopes](https://developer.atlassian.com/platform/forge/manifest-reference/scopes-forge/)

## Limitations and activation gates

- No durable Forge repository adapter, live Jira mutation adapter, approver-group resolver, or permission-checking execution resolver is connected. UI status honestly reports unavailable.
- The service core requires an injected server-side authorizer and durable serializable repository. A future Forge adapter must use transaction conditions/revision checks for decision state and ledger head; it must not hold a storage transaction open across Jira network requests.
- Jira and Forge storage cannot be atomically committed together. Crash recovery and audit reconciliation are required.
- Live update and rollback validation must use only a separately authorized dedicated `TGEXEC` sandbox project. Sandbox creation, app scope activation, installation, and browser validation remain pending separate authorization.
- The current resolver scopes only authorize Jira reads. No claim of live execution readiness is made.
