# Live Enterprise Integration — Local Read-Only GitHub Adapter (20 December 2026)

**Status:** local only, **not deployed**, **no external egress authorized**. Baseline `f0baa7b`. Zero new Forge scopes, egress, credentials, dependencies, manifest edits, or changes to protected root `src/` modules.

## What Was Added

| File | Role |
|---|---|
| `static/main-custom-ui/src/enterprise/github-adapter.ts` | Pure, strictly read-only GitHub REST adapter (`GET` only) mapping repository, commit, pull request, check runs, and deployment/status responses onto the existing `king-release-evidence-1` contract (`src/release/evidence.ts`) sealed with `sealEvidence` (SHA-256 canonical JSON). |
| `static/main-custom-ui/src/enterprise/enterprise-verifier.ts` | Verification coordinator composing `github-adapter.ts` with existing `verifyReleaseEvidence`, `releaseGate`, and `revalidateRelease`. Also exports `createEnterpriseReleaseAssuranceAdapter` to connect `kind: 'release'` watches in `assurance/continuous-assurance.ts`. |
| `static/main-custom-ui/src/enterprise/EnterpriseIntegrationStatus.tsx` | Collapsed read-only `<details>` disclosure mounted at the bottom of `ReleaseEvidenceCheck` (`ReleaseEvidence.tsx`, +2 lines). Plain text only (no `role="status"` collision). Displays disabled status, bounds, provenance rule, and external prerequisites. |
| `static/main-custom-ui/src/enterprise/enterprise-integration.test.tsx` | 8 Vitest cases covering disabled transport, end-to-end fixture mapping & revalidation, provenance labeling, tenant/allowlist/SSRF guards, fail-closed CI/deployment states, rate limit/timeout/size caps, secret redaction, Continuous Assurance release-watch withdrawal, and UI disclosure. |

## Reused Existing Contracts (Zero Duplication)

- `src/release/evidence.ts`: `EVIDENCE_SCHEMA` (`king-release-evidence-1`), `EVIDENCE_VERSION`, `EVIDENCE_LIMITS`, `sealEvidence`, `verifyReleaseEvidence`, `releaseGate`.
- `src/release/revalidate.ts`: `revalidateRelease` (detects `BUILD_FAILED`, `BUILD_SUPERSEDED`, `COMMIT_CHANGED`, `DEPLOYMENT_CHANGED`, `APPROVAL_REVOKED`, `SNAPSHOT_STALE`).
- `static/main-custom-ui/src/assurance/continuous-assurance.ts`: `AssuranceAdapters['checkRelease']` / `ReleaseWatchTarget`.
- `static/main-custom-ui/src/components/ReleaseEvidence.tsx`: existing manual/offline Release Evidence check preserved intact.

## Security & Correctness Guarantees

- **Default fail-closed egress:** `DISABLED_GITHUB_TRANSPORT` performs zero network calls and rejects with `EGRESS_NOT_AUTHORIZED`.
- **Read-only GET only:** no write, mutation, approval, or workflow dispatch endpoints; rejects any non-`GET` method.
- **Strict URL / SSRF guard:** locked to `https://api.github.com/repos/{owner}/{repo}...` with validated `owner`, `repo`, full 40/64-char hex commit SHA, positive PR number, and lowercase environment name.
- **Strict tenant isolation:** requires a validated non-empty `tenantId` and per-tenant repository allowlist before any transport call.
- **Hard bounds:** max **6** GETs/check, **256 KiB**/response, **100** check runs, **20** deployments, **20** deployment statuses, **10 s** per-request timeout, **168 h** max age, **5 min** future skew tolerance.
- **Credential protection:** never stores, returns, or serializes tokens; `redactSecrets()` strips `ghp_*`, `github_pat_*`, `Bearer *`, and `Basic *` tokens from errors and notes.
- **Fail-closed CI & deployment mapping:** pending/in-progress/unknown check runs are never mapped to `passed`; pending/unknown deployment states are never mapped to `succeeded`; `429` or `403` (`x-ratelimit-remaining: 0`) fail closed immediately with no retry storm.
- **Honest provenance:** **only** a transport declaring both `egressAuthorized: true` and `liveTransport: true` produces `GITHUB_LIVE_READ_ONLY`. Disabled transports produce `UNVERIFIED_DISABLED`; mock/fixture transports produce `FIXTURE_SIMULATED` and are never labeled live.

## Verification (Local, Targeted — `tools/test-accel`)

| Check | Result |
|---|---|
| `node tools/test-accel/run.mjs plan` | `tier: targeted` (6 Vitest files, 2 E2E specs) |
| `tsc --noEmit` (UI) | **PASS** |
| Vitest targeted (6 files, incl. 8 new `enterprise-integration.test.tsx` tests) | **48/48 PASS** (`2.03 s`) |
| Playwright targeted (`e2e/decision-immune.spec.ts`, `e2e/passport.spec.ts`, `--workers=1`) | **9/9 PASS** (`1.5 m`, 0 retries) |
| `node tools/test-accel/run.mjs smart --workers=2` total | **PASS** (`93,666 ms`, outside sandbox) |
| `node docs/preservation/check.mjs` | **PASS** (`problems: []`) |
| `git diff --stat src/ manifest.yml formal-assurance/` | **0 lines changed** |
| `git diff --check` | clean |

**Failure history (preserved honestly):**
1. First targeted Vitest run failed 5/8 new cases because `buildGitHubRepoUrl` appended a trailing `/` when `suffix === ''` (`/repos/owner/repo/`). Fixed immediately in `github-adapter.ts` (and updated empty-suffix error labels).
2. First Playwright run inside the sandbox timed out waiting 30 s for `config.webServer` port binding. Re-ran `node tools/test-accel/run.mjs smart --workers=2` outside the sandbox and passed cleanly.

## Exact External Integration Prerequisites (Not Executed — Approval Required)

1. **External backend egress:** approve adding `https://api.github.com` to `manifest.yml` (`permissions.external.fetch.backend`).
2. **Scoped read-only credential:** provision a fine-grained GitHub PAT or GitHub App installation token (metadata, contents, pull requests, checks, deployments — read-only) via Forge encrypted secret or approved OAuth.
3. **Per-tenant repository allowlist:** configure mapping from each Jira tenant/site to permitted `owner/repo` names.
4. **Forge re-consent:** complete app re-consent after any manifest permission change.
5. **Hosted acceptance:** run bounded read-only verification against a real repository in Development before considering Staging or Production.

## Remaining Local Items Before Any Deployment

- UI bundle (`static/main-custom-ui/build/`) was **not** rebuilt (no deployment authorized); rebuild and run full 16-gate `full-release` + 4 `npm audit`s before any approved Development deployment.
- Live GitHub verification remains **unverified** until the external prerequisites above are approved and configured.
