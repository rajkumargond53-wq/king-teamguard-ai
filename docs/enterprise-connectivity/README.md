# Enterprise Connectivity & Server-Side Governance Bridge (20 December 2026)

**Status:** local only, **not rebuilt**, **not deployed**. Baseline `bd7cff5`. Zero changes to root `src/`, `manifest.yml`, scopes, storage contracts, external egress, credentials, or protected engines.

## What Was Added / Updated

| File | Role |
|---|---|
| `static/main-custom-ui/src/enterprise/atlassian-native-adapter.ts` | Zero-copy, bounded-memory Atlassian-native Jira evidence adapter (scalar metadata & digests only; never clones issue graphs). Distinguishes `ATLASSIAN_JIRA_NATIVE_READ_ONLY` vs `SYNTHETIC_SCENARIO` vs `INCOMPLETE_OR_STALE`. Includes fail-closed `DISABLED_CONFLUENCE_ADAPTER` (`CONFLUENCE_SCOPE_NOT_AUTHORIZED`, 0 calls) and `evaluateRunsOnAtlassianEligibility()`. |
| `static/main-custom-ui/src/enterprise/server-governance-bridge.ts` | Fail-closed bridge reconciling real server-reported governance capabilities (`useGovernance`), audit chain verification, live fresh tenant-bound Jira evidence, and optional local advisory `MultiRoleEvaluation`. Never promotes client-side advisory roles or synthetic/stale evidence to server authorization. Always keeps `writeAuthorizedNow: false`. |
| `static/main-custom-ui/src/enterprise/EnterpriseIntegrationStatus.tsx` | Updated to lazy-mount on click (`event.preventDefault()`) and display the Runs on Atlassian eligibility matrix, Confluence prerequisites, and existing GitHub read-only adapter bounds with zero `role="status"` collision. |
| `static/main-custom-ui/src/enterprise/atlassian-governance-bridge.test.tsx` | 5 Vitest cases verifying zero-copy live Jira snapshots, synthetic/stale/future/no-tenant refusal, Confluence fail-closed, Runs on Atlassian matrix, server-side governance bridge invariants, and lazy disclosure rendering. |
| `static/main-custom-ui/src/enterprise/enterprise-integration.test.tsx` | Updated disclosure test to open the lazy `<details>` panel before asserting body text. |

## Runs on Atlassian Eligibility Evaluation

| Connector | Runs on Atlassian Eligible? | External Egress Required? | Active Today? | Recommendation |
|---|---|---|---|---|
| **Atlassian Jira REST** (`asUser()`, `read:jira-work`) | **YES** | No | **Yes** | Primary live evidence path |
| **Teamwork Graph Early Access** (`asUser()`, `read:graph:*`) | **YES** | No | **Yes** *(rate-limited)* | Optional supplemental read-only path |
| **Atlassian Confluence REST** (`asUser()`) | **YES** *(once scoped)* | No | No | Needs approved read-only Confluence scope + re-consent |
| **External GitHub REST** (`api.github.com`) | **NO** | **Yes** | No | Keep **disabled** to preserve Runs on Atlassian eligibility; prefer offline signed `king-release-evidence-1` CI artifacts |

## Verification (Local, Targeted — `tools/test-accel`)

| Check | Result |
|---|---|
| `node tools/test-accel/run.mjs plan` | `tier: targeted` (8 Vitest files, 0 E2E specs) |
| `tsc --noEmit` (UI) | **PASS** |
| Vitest targeted (8 files, incl. `atlassian-governance-bridge.test.tsx`, `enterprise-integration.test.tsx`, `judge-app.test.tsx`, `ReleaseEvidence.test.tsx`, `DecisionPassport.test.tsx`, `audit-fixes.test.tsx`, `passport-isolation.test.tsx`, `jira-admin-page/App.test.tsx`) | **57/57 PASS** (`2.31 s`) |
| `node tools/test-accel/run.mjs smart --workers=2` total | **PASS** (`3,660 ms`) |
| `node docs/preservation/check.mjs` | **PASS** (`problems: []`) |
| `git diff --stat src/ manifest.yml formal-assurance/ pqc/ z3/ verifier/ package.json` | **0 lines changed** |
| `git diff --check` | clean |

**Failure history (preserved honestly):** first run failed `tsc` (imported non-existent `GovernanceCapabilities` from `../types` — replaced with structural `ServerGovernanceCapabilities` interface) and 2 disclosure tests (jsdom `<summary>` click didn't fire React `onToggle` synchronously — switched to deterministic `event.preventDefault()` toggle on `<summary>`). Rerun passed **57/57** cleanly.

## Approval Required Before External / Protected Changes

1. **Confluence scope:** approve adding read-only Confluence scope (e.g., `read:page:confluence`) to `manifest.yml` + Forge re-consent + `api.asUser()` space allowlist.
2. **Server-side multi-role enforcement:** approve changes to byte-locked `src/governance/` (and preservation baseline regeneration) + locked custom entity `governance` schema.
3. **External GitHub egress:** explicitly **not recommended** if preserving Runs on Atlassian eligibility; requires separate approval for `api.github.com` egress, scoped read-only credentials, per-tenant repo allowlist, and Forge re-consent.
4. **Deployment / rebuild:** no rebuild, no deployment, and no full regression were run.

## Approved Implementation — Confluence Read-Only & Server-Side Multi-Role Governance (20 December 2026, baseline `3015dd6`)

Implemented locally after explicit approval. **Not deployed, not re-consented, no hosted storage writes; combined `full-release` suite + 4 `npm audit`s + derived-artifact regeneration (`formalAssurance.generated.json` / UI / verifier / signer / samples) deferred to the final integrated build as instructed.**

| File | Role |
|---|---|
| `manifest.yml` | Added **only** `- read:page:confluence` under `permissions.scopes`. Entity schema `governance`, external GitHub egress (OFF), and background jobs (OFF) unchanged. |
| `docs/preservation/feature-inventory.json` | Added **only** `"read:page:confluence"` to `allowedScopeAdditions`. Zero unrelated entries rebaselined. |
| `src/confluence-evidence.js` | New read-only Confluence REST v2 resolver (`api.asUser().requestConfluence`, never `asApp()`): tenant/cloudId guard, explicit space allowlist, pageId regex, 64 KiB cap, 5 s timeout, zero-copy SHA-256 content digest (raw HTML discarded immediately), freshness/skew checks, fail-closed on 401/403/404/429. |
| `src/governance/multi-role-server.ts` | Genuine server-side multi-role governance reusing existing locked `governance` custom entity (`recordType: 'role-policy' | 'role-assignment' | 'idempotency' | 'event' | 'head'`), `appendAuditEvent`, `canonicalDigest`, `GovernanceError`, and `planApprovalProblem`. **Zero edits to byte-locked `src/governance/{core,forge-adapters,plan-approvals}.ts`.** Requires server-verified global Jira `ADMINISTER` (project-level `ADMINISTER_PROJECTS` explicitly rejected), blocks self-grants, enforces optimistic revision (`expectedRevision`), atomic idempotency-key replay protection, role separation, expiry, revocation, SHA-256 evidence binding, stale withdrawal, and reapproval (`supersedesId`). |
| `src/jira-admin-page.js` | Wired 6 resolvers: `readConfluenceReleaseEvidence`, `getMultiRolePolicy`, `setMultiRolePolicy`, `setMultiRoleAssignment`, `revokeMultiRoleAssignment`, `verifyMultiRoleApprovalsServer`. All 5 Jira write resolvers remain gated by `DevelopmentOnlyJiraExecutionAdapter`. |
| `static/main-custom-ui/src/lib/api.ts`, `enterprise/atlassian-native-adapter.ts`, `judge/judge-path.ts` | Added typed wrappers, `createLiveConfluenceAdapter`, and updated Judge Experience capability ledger honestly (`experimental` — pending deploy/re-consent & hosted acceptance). |
| `static/main-custom-ui/src/lib/confluence-and-multirole.integration.test.ts` | 4 adversarial test suites verifying Confluence fail-closed guards, zero raw HTML return, global-vs-project admin enforcement, self-grant block, replay/CAS race rejection, cross-tenant isolation, role separation, stale withdrawal, reapproval, revocation, and audit ledger events. |

### Verification (Targeted Only — Deferred Full-Release Pending)

- `tsc --noEmit` (UI): **PASS**
- Vitest targeted (6 files, incl. adversarial Confluence & multi-role tests): **49/49 PASS** (`1.50 s`)
- `node tools/ci/verify-forge-bundle.mjs`: **PASS** (`40 JS / 11 TS / 0 errors`)
- `node docs/preservation/check.mjs`: **PASS** (`problems: []`)
- `node docs/preservation/test.mjs`: **16/16 PASS**
- `forge lint --environment development`: **0 errors, 0 warnings, 1 approval** (`MAJOR_VERSION_RULE` for approved `read:page:confluence` scope)
- `git diff --check`: clean

**Deferred to final integrated build:** because root `src/` changed, `formalAssurance.generated.json` (`digests.implementation`), derived verifier/signer/sample/UI bundles, the combined 16-gate `full-release` suite, and the 4 `npm audit` checks must be regenerated/run before any approved deployment or re-consent.
