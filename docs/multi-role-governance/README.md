# Intelligent Multi-role Governance — Local Advisory Evaluator (20 December 2026)

**Status:** local only, **not rebuilt**, **not deployed**. Baseline `eceba0a`. Zero changes to byte-locked root `src/governance/`, `src/`, `manifest.yml`, permissions, storage contracts, or live write enforcement.

## What Was Added

| File | Role |
|---|---|
| `static/main-custom-ui/src/governance/multi-role-governance.ts` | Pure, deterministic, fail-closed multi-role governance evaluator reusing existing approval, canonicalization, SHA-256, and Release Evidence contracts. Client-side **advisory only**. |
| `static/main-custom-ui/src/governance/MultiRoleGovernanceStatus.tsx` | Collapsed read-only `<details>` disclosure mounted at the bottom of `GovernanceView` (`GovernanceWorkspace.tsx`, +2 lines). Plain text only (no `role="status"` collision). |
| `static/main-custom-ui/src/governance/multi-role-governance.test.tsx` | 8 Vitest cases covering happy-path advisory authorization, role separation, self-approval, multi-role stacking, conflict pairs, delegation conflicts, stale evidence withdrawal, expiry, revocation, reapproval via `supersedesId`, tenant mismatch, duplicate IDs, future timestamps, TTL limits, `ReleaseApproval[]` bridging, and UI disclosure. |

## Reused Existing Contracts (Zero Edits to Protected Code)

- `src/governance/plan-rules.ts`: `planApprovalProblem`, `PLAN_AUTHORIZATION`
- `src/release/evidence.ts`: `standingApprovals`, `ReleaseApproval`
- `src/passport/canonical.ts`: `canonical`
- `src/passport/sha256.ts`: `sha256Hex`

## Guarantees & Security Boundaries

- **Never server authorization:** `serverAuthorizationVerified` is always `false`, `executionAuthorized` is always `false`, and `clientSideAdvisoryOnly` is always `true`.
- **Role separation:** every required role must have a standing approval; by default one actor cannot satisfy multiple roles (`DUAL_ROLE_CONFLICT`).
- **Approval expiry:** default 24 h TTL, hard cap 168 h, 5 min future clock skew tolerance; expired/invalid/future-skewed entries fail closed.
- **Evidence-bound approvals:** bound via canonical SHA-256 digest over `(tenantId, passportRoot, evidenceRoot, decisionDigest, repository, commit)`.
- **Stale approval withdrawal:** any change to bound evidence immediately marks prior approvals `withdrawn_stale` with the exact changed field(s) and withdraws to `WITHDRAWN_STALE`.
- **Reapproval & revocation:** explicit fresh approval with `supersedesId` replaces expired/stale entries while keeping superseded records in the audit classification; explicit `revoked` entries withdraw standing approval.
- **Conflict-of-interest protection:** blocks proposer self-approval (`SELF_APPROVAL_NOT_ALLOWED`), multi-role stacking (`DUAL_ROLE_CONFLICT`), `conflictGroups`, `blockedActorPairs`, and delegated self/proposer conflicts (`DELEGATION_CONFLICT`).
- **Tenant isolation & bounds:** requires matching non-empty `tenantId` across proposal, evidence, and context; rejects duplicate approval IDs and > 64 approvals.

## Verification (Local, Targeted — `tools/test-accel`)

| Check | Result |
|---|---|
| `node tools/test-accel/run.mjs plan` | `tier: targeted` (3 Vitest files, 0 E2E specs) |
| `tsc --noEmit` (UI) | **PASS** |
| Vitest targeted (`GovernanceWorkspace.test.tsx`, `multi-role-governance.test.tsx`, `jira-admin-page/App.test.tsx`) | **27/27 PASS** (`1.61 s`, incl. 8 new tests) |
| `node tools/test-accel/run.mjs smart --workers=2` total | **PASS** (`3,079 ms`, first run) |
| `node docs/preservation/check.mjs` | **PASS** (`problems: []`) |
| `git diff --stat src/ manifest.yml formal-assurance/` | **0 lines changed** |
| `git diff --check` | clean |

Full regression was **not** repeated (targeted testing only, as instructed).

## Authorization Blockers (Approval Required Before Server Enforcement)

1. Server-side multi-role enforcement requires an approved change to byte-locked `src/governance/` and its preservation baseline.
2. Persistent role assignments and revocation history require an approved storage contract extension (existing custom entity `governance` schema is locked).
3. Identity-verified role claims must come from server-verified Jira/Atlassian identity and permissions, never from client-supplied fields.
4. Live Jira/Confluence/GitHub writes remain disabled outside the existing `DEVELOPMENT`-only sandbox annotation workflow.
