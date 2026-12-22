# Development 5.0.0 hosted UI integration gaps: local fix (20 December 2026)

**Baseline:** `73fe73e`. The gaps come from the hosted acceptance in [hosted-5.0.0-9777346](../hosted-5.0.0-9777346/README.md), items 3, 4 and 7 and limitations 1, 2 and 4.

**Scope:** UI only, inside `static/main-custom-ui/`.
- No change to root `src/` (resolvers, services, governance), the manifest, scopes, package files, formal assurance, the verifier, pqc or z3.
- The formal implementation digest is unchanged (`19e6ce75…`).
- No new dependencies.

**Status:** local only. Not deployed, not hosted-accepted, and nothing written on any site. Development still runs `9777346` (5.0.0).

## What changed

| Gap (hosted) | Fix | Reuses |
|---|---|---|
| No control to call `readConfluenceReleaseEvidence` | **`ConfluenceEvidencePanel`**, inside Release evidence → Live enterprise integration (Trust Center). Page ID and up to 25 numeric space IDs; space keys are refused before sending; maximum age 1–168 h. The result shows the title, page ID, version, space ID, last update, the body's SHA-256 and the read time, with the source "Confluence REST through your own account (api.asUser)". Failures show `Not verified · no evidence recorded` plus the server code. | The existing resolver and its server checks (asUser, 64 KiB / 5 s bound, numeric allowlist, tenant binding, body hashed then dropped); `createLiveConfluenceAdapter` (fail-closed mapping) |
| No policy or role management without an open proposal | **`MultiRoleAdmin`** in Governance & Execution, next to the audit checks. It reads the policy; creates or updates it after an explicit confirmation; assigns roles (account ID, roles, lifetime, current revision) and revokes them. Every server refusal is shown with its code. | The existing `getMultiRolePolicy`, `setMultiRolePolicy`, `setMultiRoleAssignment` and `revokeMultiRoleAssignment` resolvers (global Jira ADMINISTER, no self-grant, optimistic revision, idempotency key, separate audit chain), plus `MultiRoleAuditLedger` |
| Stale text | Confluence status row: `asUser, read:page:confluence`, active. The status list states what is done and where (Development 5.0.0 only; no hosted read yet). The server-governance blockers, multi-role advisory blockers and Judge capability bases now say "deployed in Development 5.0.0", list what has hosted evidence (audit chain only) and what does not. Kinds are unchanged: Judge and Confluence/multi-role stay **Experimental**. | Existing constants |
| 390px header: `TGE…` truncated | Below 480px, when a selection note is shown, the project picker shows only its icon. "1 project selected" stays its accessible name, and the key shows in full (`ENTERPRISE_PLATFORM` fits at 320px). | CSS only |

**Never trusted from the client:**
- The panels send no account, administrator flag or capability.
- Identity comes from the Forge context.
- Administration is checked on the server for every change and for the audit check.
- Client-side checks only avoid a pointless round trip ("Nothing was sent").

**Known limitation:** the server has no resolver that lists role assignments or reads one back. The panel therefore shows only the assignments changed in this session, and changing an existing assignment needs its current revision. A wrong revision is refused (`CONCURRENT_MODIFICATION`) and never overwrites. Adding a read resolver would change root `src/` and was not authorized.

## Tests (local)

| Check | Result |
|---|---|
| `tsc --noEmit` (UI) | 0 errors |
| New `src/lib/admin-panels.integration.test.tsx` | **10/10** |
| Full UI Vitest | **1,492/1,492** (115 files, 66.8 s) |
| New `e2e/admin-panels.spec.ts` | **6/6** |
| Full Playwright, `--workers=2` | **226/226** (13:24:43Z → 13:32:02Z, 7.3 min), no retries |
| `npm run build` (build:engine, Lean, Vite) | Exit 0. 26 kernel-checked theorems; 336 modules; main chunk 770,178 B (was 756,135 B); CSS 87,020 B (was 85,329 B) |
| Verifier and assurance `SHA256SUMS` | OK (unchanged) |
| Preservation check | PASS |
| `verify-forge-bundle` | 0 errors |
| `git diff --check` | clean |

**What the new integration tests cover:**
- They render the panels with the default `jiraApi`. `@forge/bridge` `invoke` is routed to the **real** resolver `handler`, which runs the **real** governance services and Confluence reader on in-memory KVS.
- **Non-administrator:** the server refuses with `TENANT_ADMIN_REQUIRED` and nothing is stored. The payload keys are exactly the policy fields.
- **Policy:** it saves only after confirmation, and the server names who saved it.
- **Roles:** an invalid account ID is never sent; self-grants are refused; a stale revision is refused; revoking works; losing administration mid-session is refused.
- **Audit chain:** verifies the 2 events the panel produced, and is refused for a non-administrator.
- **Confluence:** a successful read shows the metadata and the digest of the body, never the body. The panel sends exactly `{pageId, allowedSpaceIds, maxAgeHours}`. Space keys, malformed IDs and 26-entry lists are never sent. It fails closed when the page is outside the allowlist, on a 403 and on a stale page.
- **Forged fields:** `accountId`, `isAdmin`, `actor` and `capabilities` in payloads grant nothing on any role resolver.

**What the browser tests cover:**
- The multi-role replies come from a fixture stand-in that follows the server contract (`e2e/workspace-fixture.ts`), not from the real resolvers, because Playwright has no Forge KVS.
- **Policy panel:** reachable without a proposal; shows the refusal to a non-administrator; supports the full administrator flow, with the audit chain covering 3 events.
- **Confluence:** bad input is never sent; an empty reply is not evidence; a read shows metadata only. Outside Forge, the **shipped** resolver fails closed (`CONFLUENCE_UNAVAILABLE`).
- **Narrow widths:** both panels and a long project key fit at 390px and 320px with no horizontal overflow.

**Changes to existing tests:**
- Five existing suites gained the one-line `@forge/bridge` mock that other `jiraApi` users already have, because the release evidence panel now loads the API. No assertion changed.
- Temporary probe specs used to measure the header and take screenshots were deleted, and none is committed.

**Not run:**
- The `full-release` pipeline. The last recorded run is still **13/14** on `9777346`.
- `npm audit`, because no dependency changed.
- The ZKP suite.
- Any hosted check.

## Next, needing approval

Deploy to Development only (a minor version: no scope change), then a hosted check. Reading a real Confluence page needs no write approval. Creating a policy, assigning roles or recording approvals writes governance storage on the site and needs explicit approval, plus a second account for sign-off.
