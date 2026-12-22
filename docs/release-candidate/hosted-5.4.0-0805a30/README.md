# Development 5.4.0 (`0805a30`) — defect D1 fix and positive automatic Confluence discovery

- **Run:** 20 December 2026, 23:55–23:59Z. Baseline `cd27ac1`; fix commit **`0805a30`**.
- **Approved and done:** fix D1, run targeted tests, regenerate artifacts, run full-release, deploy to **Development only**, repeat positive automatic discovery against the existing `TD-1` and page `7176193`.
- **Not done:** no fixture cleanup, deletion or edit; no new scopes or dependencies; no job or scheduled activation; no Staging/Production change.

## The defect and the fix

- **Defect D1** (found in [confluence-discovery-hosted-5.3.0](../confluence-discovery-hosted-5.3.0/README.md)):
  - The `discoverConfluenceRemoteLinks` resolver returned its scan flat (`{ ok, candidates, … }`).
  - The dossier read `data.candidates` (the `ApiResult` contract in `api.ts` and `types.ts`).
  - The server found the page, but the dossier always said "No same-host Confluence page links found".
- **Server change (`src/jira-admin-page.js`):** the resolver now answers `{ ok: true, data: <scan> }`.
  - Refusals are passed through unchanged (`{ ok: false, error }`).
  - The pure `discoverConfluenceRemoteLinks` function is unchanged, so `release-status.js`, which reads it flat, is unaffected.
- **Client change (`dossier/confluence-discovery.ts`, `UnifiedReleaseDossier.tsx`):**
  - The answer is read through the new `readServerDiscovery`, which accepts the envelope and also the flat 5.3.0 shape. This is the same two-shape tolerance `serverStatusOf` already had.
  - It re-checks each candidate with the module's existing page-ID, issue-key and space-key patterns (the same as the server's), drops duplicates, and caps candidates at 10.
  - Refusal codes are restricted to `[A-Z0-9_]`.
- **Unchanged:** authorization (`asUser`, identity only from the Forge invocation), the tenant check, the 168 h freshness limit, the space allowlist, the 64 KiB and 5 s bounds, SHA-256 hashing of the storage body, and the zero-copy discard of the parsed page. Locked engines and protected paths are untouched (preservation PASS).

## Regression test (actual resolver answers)

`static/main-custom-ui/src/lib/confluence-discovery-contract.integration.test.tsx` (4 tests). It runs the **real** Forge `handler` from `src/jira-admin-page.js`; only the Atlassian REST transport is faked, using the hosted fixture's shapes (TD-1, the 4 links, page 7176193). The real handler answers are then fed to the real `UnifiedReleaseDossier`. It checks that:
1. **The resolver uses the envelope.**
   - Success comes back as `ok/data` with `{scannedLinks 4, candidateCount 1, rejectedLinks 3}`.
   - A refusal keeps `ok:false/error` (`ISSUE_OUTSIDE_PROJECT_SCOPE`).
   - A payload `cloudId` is refused (`TENANT_MISMATCH`).
2. **The client is tolerant but strict.** It reads the legacy flat shape, drops malformed, unsafe and duplicate candidates, and sanitizes refusal codes.
3. **The page flows end to end.**
   - With the page ID **left empty**, discovery fills it, and the dossier shows `[VERIFIED] … Page 7176193 v2` with the SHA-256 of the body.
   - The server status is called with the discovered page and returns `confluence.status verified` with the same hash, `PARTIAL_UNVERIFIED` and execution not authorized.
   - Rovo/MCP asking about the same page gets the same hash and the same `statusDigest`.
4. **Refusals still hold.**
   - A 176 h-old page gives `CONFLUENCE_PAGE_STALE` and `BLOCKED_CONFLICT_OR_STALE`.
   - A wrong space gives `CONFLUENCE_SPACE_NOT_ALLOWED` with no hash.

**It fails on the pre-fix code:** with `HEAD` versions of the resolver and component, 2 of 4 fail, and the rendered dossier shows "No same-host Confluence page links found", the exact hosted symptom.

## Verification

| Step | Result |
|---|---|
| Targeted Vitest (dossier, discovery, parity, contract) | 31/31 PASS; `tsc` PASS |
| Derived artifacts | regenerated in the documented order; formal `digests.implementation` `c18b8237…` → **`da64f19c883f28272189d62993b172070e57f6b3abc95809590c745dc7b50df7`**; `verifier/samples/historical/` untouched |
| `node tools/test-accel/run.mjs full-release` on `0805a30` | **PASS in 905,716 ms**: Vitest **1,540/1,540** (123 files), Playwright **226/226**, `forge lint` no issues, preservation PASS with **16/16** negatives, CI self-test **33/33**, Forge bundle 7 entry points / 0 errors, 26 Lean theorems. Evidence valid for head `0805a30` |
| `npm audit` root / UI / `pqc` / `z3` | 0 / 0 / 0 / 0 vulnerabilities |
| Deploy | `forge deploy --non-interactive -e development`, 23:55:47–23:57:08Z → **Development 5.4.0**, eligible for Runs on Atlassian. Installs `73db9d4e` (Jira) and `b7dd8ed4` (Confluence) major 5, Up-to-date, no re-consent. Staging/Production still v2 (`641382b`). Rollback tag **`dev-rollback-0a2e53c`** (5.3.0) |

## Hosted result — positive automatic discovery (Chrome, signed-in user)

Steps: Decision Lab, project **TD**, run analysis (`insufficient-evidence`, 1 issue, as expected). Then the Unified release dossier with the **page ID left empty** and space IDs `2523144`, and build.

| Check | Result |
|---|---|
| Discovery fills the dossier | "Discovered 1 linked Confluence page(s) from Jira remote links (first: 7176193 from TD-1)." **PASS** (on 5.3.0 this said no links were found) |
| Verified content | `[VERIFIED] Confluence evidence: Page 7176193 v2 (space 2523144, asUser, SHA-256 only). 9a4063d2f396…`, the same as the independent browser hash `9a4063d2f396f8cae384c2b1a9d2355fbd2c203ef73b469f83175b463eeea644` **PASS** |
| Shared server verdict | `[PARTIAL] Server release status (Rovo/MCP parity): Server verdict PARTIAL_UNVERIFIED for TD`, no Confluence blocker; only blocker "Jira evidence not current" (TD-1 has no estimate) **PASS** |
| Bad links rejected | `rejectedLinks 3` of 4 **PASS** |
| Forge logs 23:57–23:59Z | 9 INFO / **0 WARN / 0 ERROR**. In order: `confluence_discovery_completed {scannedIssues 1, scannedLinks 4, candidateCount 1, rejectedLinks 3}` 23:58:18.111Z → `confluence_evidence_read {pageId 7176193, spaceId 2523144, pageVersion 2}` 23:58:18.792Z → `release_status_partial_or_blocked {verdict PARTIAL_UNVERIFIED, blockerCount 0, hasConfluence: true}` 23:58:21.647Z |
| Fixtures and protected issues unchanged | Read-only snapshots at 23:57:33Z and 23:59:18Z are identical: page `7176193` v2 (`2026-12-20T23:11:08.787Z`), TD-1 `To Do` with links `10133`–`10136`, TGEXEC-1–4 and KTG-1–4 with the same `updated` times and 0 remote links **PASS** |

## Remaining

- **Cleanup still needs approval:** remote links `10133`–`10136`, `TD-1` (the user cannot delete issues in TD), page `7176193`. The page goes stale for evidence reads about 27 December 2026 23:11Z.
- **Same envelope inconsistency, not changed here:** the `getAuthoritativeReleaseStatus` resolver also answers flat. It already works, because `serverStatusOf` accepts both shapes, so it was left as is (out of scope).
- **Operator step still required:** the numeric space ID must be typed (space keys are refused by design; no new scope).
