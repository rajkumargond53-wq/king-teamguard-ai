# Final integrated release candidate (20 December 2026)

> **Update — blocker closure at `9777346` (baseline `662877a`).** See [section 0](#0-blocker-closure-9777346). The latest full-release run passed every test (Vitest 1,482/1,482, Playwright 220/220) and 13 of 14 steps. The 14th, `forge lint`, exits 1 with **0 errors, 0 warnings and 1 `MAJOR_VERSION_RULE` approval** for the approved `read:page:confluence` scope. That clears only with an approved major-version deployment and re-consent, which were not authorized. **Correction to the first run below:** it also had this `forge lint` exit 1. It was listed as "0 errors" without saying the step exited 1.

## 0. Blocker closure (`9777346`)

| Blocker | What was done | Evidence |
|---|---|---|
| **Functional multi-role approval UI** | New `governance/MultiRoleApprovals.tsx`, built from the existing governance/plan markup and classes. It appears in every plan card (`PlanApprovals`) and in the governance proposal step (`GovernanceWorkspace`). It loads only when opened. With no policy, it says the existing rules apply unchanged. With a policy, it shows the server verdict (met and missing roles, violations), the stored approvals (account, role, time, expiry, whether each still counts), and *Approve as this role*, *Withdraw my approval* and *Check again*. **The request carries no identity**: only `{subjectType, subjectId, role, decision, idempotencyKey}`. The server reports `recordedBy`. | `multi-role-approvals.test.tsx` 4/4. Writing these tests caught a real bug: the server confirmation was never rendered. It was fixed before commit. |
| **Multi-role audit-chain verification and tamper detection** | `verifyMultiRoleAuditLedger` (global `ADMINISTER` only, read-only) reuses the existing bounded `verifyPagedLedger` (25-event pages, 1,000-event and 10 s limits, head re-read) through a new `listAuditEvents` over the `role-event` partition. The UI has a *Verify multi-role audit chain* button beside the existing audit check. | Service tamper matrix: clean chain valid, plus edited, deleted and extra events, a moved head and a consistently truncated tail all rejected; non-admin refused. At route level: chain valid at sequence 4, the decision ledger still reports its own empty chain (not mixed), and an edited event is detected. |
| **Route-level bypass regression tests** | `multirole-gate.integration.test.ts` rewritten. It runs the **real resolvers, services and Forge storage adapters** on a stateful in-memory KVS, with valid plan, decision and sandbox records. | 7/7. Covers: no policy means unchanged behaviour and no multi-role writes; with a policy and nothing stored, both `approveRecoveryPlan` and `executeGovernanceProposal` are refused with `MULTIROLE_APPROVAL_REQUIRED` and **store size is unchanged**; forged `approvals`, `accountId`, `recordedBy`, `proposedBy` and `bindingDigest` fields are ignored on all routes; the proposer is blocked; the binding digest comes from the stored record; governance sign-offs do not count for a plan; stored approvals open the gate; withdrawal and role revocation close it again; policy, role and audit routes need global `ADMINISTER`; there is no cross-tenant policy; Production still refuses execution first. |
| **Confluence space-ID validation and bounded memory** | `allowedSpaceIds` is required (1–25 numeric IDs, each up to 20 digits). `allowedSpaceKeys` is refused (`SPACE_KEYS_NOT_SUPPORTED`) instead of silently never matching. The page's reported `spaceId` must be a valid numeric ID (`CONFLUENCE_SPACE_ID_INVALID`). Every refusal of the input happens **before any Confluence read**. After hashing, only scalars are kept and the parsed page is dropped. The earlier byte cap, streamed cut-off and single deadline are unchanged. | `confluence-and-multirole.integration.test.ts` 12/12 (incl. 8 bad allowlists with zero requests). |

**Labels corrected:**
- The advisory disclosure and `server-governance-bridge` no longer say server enforcement "requires approval". They now say it is implemented locally and is not deployed or hosted-accepted, and the advisory evaluator still never authorizes.
- The Judge ledger entry stays **Experimental**.

**Protected-change note:**
- The only `src/governance/` file changed is `multi-role-server.ts`. It is the approved multi-role module that this task asked to extend, and it is not in the preservation baseline.
- No pre-existing locked file changed: `core`, `forge-adapters`, `plan-approvals`, `plan-rules`, `temporal`, `contracts`, `evidence`, `storage-diagnostics`, `src/quant|passport|pqc|solver`, Lean, `manifest.yml` and the package files are all byte-identical to `662877a`.
- No new scope, entity, dependency or egress.

**Targeted tests first, then artifacts:**
- `tsc` clean.
- Vitest 398/398 across 31 files: `src/governance`, `src/enterprise`, `src/components`, `src/judge`, and the resolver, recovery, policy, Atlassian-intelligence, multi-role and Confluence suites.
- Playwright 63/63: dashboard, intelligence, workspaces, judge-experience.
- Regenerated:
  - The formal digest: one line, `20a8f0b4…` → `19e6ce75c475ec02e1a0344798ca778ff2e7bc3b80f48e274705b6bd5c72be8c`, with 26 theorems replayed.
  - The verifier, pqc and z3 dist builds.
  - The current samples, with throwaway keys; the historical samples are untouched.
  - The UI build (334 modules).

**Full-release, one run on `9777346` (11:58:31Z → 12:13:06Z, 874,857 ms, workers 1):**

| Step | Exit | Time |
|---|---|---|
| UI / pqc / z3 typecheck | 0 / 0 / 0 | 1.0 / 0.2 / 0.2 s |
| Vitest, all | 0: **1,482 / 1,482**, 114 files | 67.7 s |
| Playwright, all | 0: **220 / 220**, 0 retries | 709.2 s |
| `forge lint` | **1**: 0 errors, 0 warnings, 1 approval (`MAJOR_VERSION_RULE`: "Change due to scope modification") | 7.3 s |
| Preservation / negatives | 0 (PASS) / 0 (16/16) | 0.2 / 1.7 s |
| CI self-test | 0 (33/33) | 5.3 s |
| Forge bundle check | 0 (0 errors) | 4.1 s |
| Build + Lean | 0 (26 theorems) | 77.7 s |
| Verifier / assurance checksums | 0 / 0 (all OK) | <0.1 s |
| `git diff --check` | 0 | <0.1 s |

The pipeline's recorded status is therefore **FAIL** (13/14 steps). It was not re-run. Because the lint finding is the scope approval itself, a re-run cannot pass until the Confluence scope is deployed in an approved major version, or the scope is withdrawn.

**Other runs:**
- `npm audit`: 0 vulnerabilities in root, UI, pqc and z3 (39 / 278 / 3 / 3 dependencies).
- ZKP, run separately after the pipeline: **14/14, 9.7 s**.

**Remaining limitations:**
- Nothing is hosted, deployed or re-consented. No live Confluence read.
- There is no Playwright test that opens the sign-off panel, because the e2e bridge mock has no multi-role responses. It is covered by the jsdom component tests and the route tests.
- The Confluence allowlist is still chosen by the caller: it narrows reads, and authorization stays with Confluence `asUser`.
- A body read that times out cannot be cancelled underneath.

---

# Earlier: release candidate `b2774c8`

**Status:** local only. **The single full-release run FAILED: 2 of 1,474 Vitest tests; every other gate passed.** The cause was two stale scope-guard tests. They are fixed in the follow-up commit and the two files pass (31/31) in a targeted run, but **full-release was not re-run**, as instructed ("once"). Nothing was deployed, re-consented, pushed or written live. Background jobs stay OFF.

Baseline `a67d24d` (Confluence read-only evidence and server-side multi-role governance, by another agent).

## 1. Audit: can multi-role enforcement be bypassed?

**On `a67d24d`: yes.** A probe test against the unmodified code confirmed three defects. All three are fixed in `b2774c8`.

| # | Defect (confirmed) | Probe result on `a67d24d` | Fix in `b2774c8` |
|---|---|---|---|
| M1 | `verifyMultiRoleApprovalsServer` trusted an approval list sent by the browser: any account and role, any `proposedBy`. | A user with **no role**, who was also the proposer, received `AUTHORIZED` / `serverAuthorizationVerified: true` by listing "approvals" from two other people. | Approvals are **server-recorded**. The new `recordMultiRoleApproval` takes the approver from the Forge context and requires an active server-assigned role at the time of recording. The subject digest and proposer come from the server's governance or plan record. Verification reads only the stored approvals for `{subjectType, subjectId}`, so there is no client list to forge. |
| M2 | The existing paths never consulted the multi-role policy: `executeGovernanceProposal` and `approveRecoveryPlan` ran regardless. | Code review: the service was reachable only from its own five resolvers. | Both routes call `requireAuthorized`. **When a tenant policy exists**, anything short of `AUTHORIZED` is refused with `MULTIROLE_APPROVAL_REQUIRED`, and the refusal comes before any write. **With no policy**, only the policy key is read and the existing behaviour is unchanged. These are the only two callers of `governanceService.execute` and `planApprovals.approve` in `src/`. |
| M3 | Multi-role audit events were written as `recordType: 'event'` and kept their own sequence counter, starting at 1, inside the decision ledger's index partition `[tenantId, 'event']`. | After one `setPolicy`, the rows were `event` sequence 1 under a separate head. That collides with the decision ledger's own sequence numbers, so audit-chain and temporal verification would break. | Multi-role events now use their own chain (`role-event` / `role-head` with distinct keys). The decision ledger, `temporal.ts` and `core.ts` are untouched. |

**Still enforced, unchanged:**
- Policy and role mutations require global Jira `ADMINISTER`; project admin is not enough.
- Self-grant is blocked, as is approving your own proposal.
- One person holding two roles cannot satisfy both (`DUAL_ROLE_CONFLICT`).
- Expiry, revocation (effective immediately), CAS revisions, idempotency replay, tenant isolation and the 32 KiB record cap are all enforced.

**Not gated (by design):**
- `approveGovernanceProposal` stays the existing dual-approval record. Multi-role is enforced at its execution step instead, which runs only in Development.
- Rollback and reconcile are not gated, because they restore state.

## 2. Confluence: tenant and space authorization, bounded reads, fail-closed

**Already correct on `a67d24d` (verified by reading the code and by tests):**
- Reads use `asUser()` only. Identity comes from the Forge context, and a `cloudId` override is refused.
- `pageId` is validated as digits, and the returned page id must match it.
- 401/403/404/429 and other HTTP errors fail closed, with no retry.
- Pages that are stale or dated in the future are refused.
- Only a SHA-256 of the body is returned; raw HTML is never returned.

| # | Defect (confirmed) | Fix |
|---|---|---|
| C1 | The body read sat **outside** the 5 s timeout and was **fully buffered** before the 64 KiB cap applied. The probe buffered 5,000,000 bytes over 5.3 s and only then refused. | A declared `Content-Length` is checked first, so an oversize body is never read. A streamed body is cut off after 80 KiB of 16 KiB chunks. One deadline covers both the request and the body. Three regression tests added. |

**Limitations, documented rather than changed:**
- **The space allowlist is chosen by the caller.** It narrows a read but does not authorize one; authorization is Confluence's own `asUser` permission. An admin-configured allowlist would be new tenant configuration (new storage), which was not authorized.
- **`allowedSpaceKeys` will likely never match.** The Confluence REST v2 page response carries `spaceId`, not `spaceKey`, according to the API documentation (not verified live). A key-only allowlist therefore fails closed with `CONFLUENCE_SPACE_NOT_ALLOWED`; use `allowedSpaceIds`. Resolving keys would need `read:space:confluence`, a scope that is not approved.
- **A read that times out may keep running.** If the body read hits the deadline, the underlying `text()` cannot be cancelled and finishes in the background.
- **Nothing is live-verified.** `read:page:confluence` is in the manifest but needs re-consent, and no Confluence call has been made on any host.

## 3. Derived artifacts (regenerated in `b2774c8`)

- **`formalAssurance.generated.json`:** exactly one line changed. `digests.implementation` went from `a90aee7d…cd91` to `20a8f0b4bec319f313433714dc23d9224ef4db41bc759ac96e42680e77c9b00b`. Lean replayed: 26 kernel-checked theorems, 6 negative proofs rejected, 14 artifact-tampering cases rejected. No theorem changed.
- **Verifier, pqc and z3 builds:** `verifier/dist/*` with a new `SHA256SUMS`, `pqc/dist/king-pqc*.mjs` and `z3/dist/king-z3-sample.mjs`.
- **Current samples:** `verifier/samples/*.json`, signed with fresh throwaway keys that were then discarded. **`verifier/samples/historical/` is untouched.**
- **UI production bundle:** `static/main-custom-ui/build/` (333 modules). The engine runtime `src/quant/runtime` is unchanged.
- **Integrity:**
  - Verifier and assurance `SHA256SUMS` both checked OK in the full-release run.
  - Preservation check PASS, plus 16/16 negative preservation tests.
  - `forge lint`: 0 errors, 0 warnings, and 1 approval (`MAJOR_VERSION_RULE` for the approved Confluence scope).
  - Forge bundle: 40 JS / 11 TS files, 0 errors.

**Unchanged:**
- Locked sources: `src/quant`, `src/passport`, `src/pqc`, `src/solver`, Lean, and `src/governance/{core,forge-adapters,plan-approvals,temporal,contracts}.ts`.
- `manifest.yml` (unchanged since `a67d24d`), the entity schema, egress and memory.
- Every `package.json` and lockfile: no new dependencies.

## 4. Verification

### Full-release pipeline: one run, workers = 1, 11:21:40Z → 11:35:39Z (839,004 ms), on `b2774c8`. Result: **FAIL**

| Gate | Result |
|---|---|
| Typecheck: UI, pqc, z3 | PASS |
| **Vitest, all files** | **1,472 / 1,474 passed; 2 failed** (113 files, 67.75 s) |
| Playwright, all specs | **220 / 220 passed**, 0 retries (11.2 min) |
| `forge lint` | **exit 1** (0 errors, 0 warnings, 1 approval: `MAJOR_VERSION_RULE`); originally misreported here as a pass, corrected later |
| Preservation check / negative tests | PASS / 16 of 16 |
| CI self-test | 33 of 33 |
| Forge bundle check | 0 errors |
| UI build + Lean | PASS (26 theorems) |
| Verifier / assurance checksums | OK / OK |
| `git diff --check` | clean |

**The two failures** were `atlassian-intelligence.integration.test.ts` ("maps ten discoverable native actions…") and `solver.encoding.test.ts` ("keeps 256 MB and the exact scope allowlist…").
- **Cause:** both assert the manifest's exact scope list, and `a67d24d` added the approved `read:page:confluence` scope without updating them.
- **Fix (follow-up commit):** the scope was added to both lists, which remain **exact** equality checks, so any other scope still fails them.
- **Targeted rerun:** both files 31 / 31.
- **Not done:** the full-release pipeline was not run a second time.

### Other required runs

| Run | Result |
|---|---|
| `npm audit` in root, UI, pqc and z3 | 0 vulnerabilities in each (39 / 278 / 3 / 3 dependencies) |
| Isolated ZKP suite (`zkp/test.mjs`) | **14 / 14**, 19.6 s (ran while the full-release run was in progress, so its timing reflects shared load) |
| New and changed regression tests (targeted, before the run) | `confluence-and-multirole` 10 + `multirole-gate` 5 + resolver/recovery/policy suites = **117 / 117** |

### Judge Experience, themes, mobile, popups, labels (inside the 220 Playwright tests)

- `judge-experience` 7/7: one-click sandbox verdict; in-place receipt check; popup open and close including reduced motion; 390 px in light, dark, midnight and high-contrast; live mode never loads the scenario.
- `appearance` 19/19: four themes × six accents for contrast; 320–1440 px at the largest settings.
- `experience` 8/8: palette open and close, and focus return.
- `workspaces` 24/24: including 320 and 390 px.
- `first-impression` 5/5.
- **Capability labels:** the Confluence and multi-role entry stays **Experimental**. Its basis now states "local tests only… Not deployed; Confluence needs re-consent; no hosted acceptance". No entry was upgraded.

## 5. Remaining limitations

1. **The full-release pipeline has not passed on a single tree.** The recorded run is FAIL; only the two guard tests changed afterwards (test-only, and not part of the bundle or the formal digest). A clean full-release run is needed before any deployment.
2. **Nothing is hosted.** No deploy, re-consent, live Confluence read, or hosted multi-role run. Staging and Production remain `641382b`; Development remains 4.28.0 (`e7ca45d`).
3. **The governance-route gate is only partly tested end to end.**
   - The governance proposal gate is tested at resolver level only as fail-closed loading: a subject that cannot be found is refused.
   - The `MULTIROLE_APPROVAL_REQUIRED` verdict with a valid subject is proven at service level.
   - A hand-built plan fixture fails the existing plan integrity check (`PROPOSAL_CORRUPTED`) before reaching the verdict.
4. **Multi-role audit chain:** there is no resolver yet that verifies it.
5. **No interface yet:** there is no UI for recording multi-role approvals, only the API wrapper `recordMultiRoleApproval`.
6. **Confluence:** the limitations listed in section 2.
7. **Earlier limitations still apply:**
   - From the Judge Experience README: three steps are "viewed" only, and toast overlap is possible.
   - From the ZKP README: an isolated prototype, not integrated, not quantum-resistant.
