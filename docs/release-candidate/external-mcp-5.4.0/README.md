# External MCP hosted acceptance — Development 5.4.0 (`0805a30`)

- **Baseline:** `1bd6324`. Prepared 21 December 2026.
- **Current status: deferred due to the Atlassian external exposure gate (`-32014`).** OAuth is configured. The hosted external call stopped before the app handler. All 11 tools remain in the active manifest. The [compatibility proposal and storage prerequisites](../development-compatibility-migration/README.md) are archived separately. The setup and acceptance steps below are for a future authorized retest.
- **Not done:** no source changes, hosted writes, deploys, scope changes, job or scheduled activation, or fixture changes.

## OAuth retest — 21 December 2026, about 00:24 UTC

Starting HEAD `4144b18ea2c387783ff197b5db602dc54b7acf84`, clean. Only documentation differs from deployed source `0805a30`. The user confirmed admin exposure and OAuth setup. `codex mcp list` showed `teamguard-dev` enabled with OAuth at the expected Forge endpoint. The Codex 0.175.0 app-server used its existing OAuth setup through an ephemeral local session.

| Check | Actual result |
|---|---|
| Installation identity | Read-only `forge install list -e development --json` exited 0. Jira `73db9d4e-012c-4c6a-b3c9-761b12438c13` and Confluence `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` are both up to date on major 5 at `one-atlas-iytd.atlassian.net`. This command reports major only. The recorded deployed build is 5.4.0 / `0805a30`. |
| External connectivity and discovery | `mcpServerStatus/list` reported `authStatus: oAuth`, `runtimeStatus: failed`, and startup error `-32014`. Atlassian said the app could not expose tools on the selected site and directed an admin to enable exposure. No catalog was available. Two client sessions returned the same refusal. The user's admin confirmation and the server refusal are distinct observations. |
| Actual `get-release-status` attempt | The explicit `mcpServer/tool/call` for the TD fixture exited 1. Codex returned `-32603` (failed to get client) with upstream `-32014`. No Forge handler result, digest, or authorization decision was returned. Subsequent negative calls were not sent. |
| Parity and Confluence | External binding and UI/Rovo/MCP parity remain **BLOCKED**. Prior 5.4.0 UI discovery and page 7176193 v2 content hash remain valid historical evidence. Prior 5.3.0 UI/Rovo parity cannot establish three-way parity for 5.4.0. |
| Authorization and fail-closed behavior | **Observed gateway refusal** with no tool results. Invoking-user Jira/Confluence permission enforcement, allowlist denial, malformed input handling and app-level abstention remain unverified externally. |
| Fixture preservation | No writes or installation changes. TD-1 and ENGS page 7176193 were untouched. No new before/after fixture snapshots were taken. Existing full-release evidence was reused. |

Atlassian has acknowledged a matching exposure refusal for Forge apps connected to both Jira and Confluence, and a later community report says it persisted after the announced fix. This is a matching symptom, with the cause for TeamGuard's installation still unconfirmed. [Atlassian Developer Community report](https://community.developer.atlassian.com/t/rovo-mcp-external-endpoint-returns-not-allowed-to-expose-its-tools-when-enable-tools-is-turned-on-while-the-app-is-connected-to-jira-confluence/103670).

Confirm the admin toggle and OAuth site selection refer to the same Development installation. If both match, report the timestamp, error `-32014`, app ARN and both installation IDs to Atlassian support. Resume M1–M5 after the gateway serves the catalog. Keep both product connections and the evidence fixtures in place.

## Prior pre-OAuth evidence

| Check | Result |
|---|---|
| Registered tools (`manifest.yml`, `rovo:mcp` `teamguard-intelligence-mcp`) | **11**: `forecast-release`, `analyze-critical-path`, `find-recovery-plans`, `simulate-what-if`, `evaluate-decision-policy`, `detect-policy-conflicts`, `analyze-information-value`, `stress-test-decision`, `verify-decision-receipt`, `explain-decision-drift`, `get-release-status`. All declare `actionVerb: GET` |
| External endpoint (Atlassian docs: `https://mcp.atlassian.com/forge/<appId>`) | `POST initialize` without credentials → **HTTP 401**, `WWW-Authenticate: Bearer resource_metadata="https://mcp.atlassian.com/.well-known/oauth-protected-resource/forge/a8565ed0-6897-4be6-8e19-860b24c956a7"`. The endpoint exists and refuses anonymous calls |
| OAuth metadata (public) | Authorization server `auth.atlassian.com`; `bearer_methods_supported: header`. `scopes_supported` is the Remote MCP gateway's list, which includes write scopes such as `write:jira-work` and `write:page:confluence`. That list belongs to the gateway, **not** the app: the app keeps its 6 manifest scopes, and all 11 tools are `GET` |
| Claude Code MCP servers in this session | No Atlassian or TeamGuard server is configured (`claude mcp list`) |

## Codex handoff and observed result — 21 December 2026

Clean start at `834b625eddcf59d9c9c2b7ba2fbb138fb3e4a71d`. The diff from requested baseline `1bd6324` contains only the three external MCP preparation documents. All changes since deployed source `0805a3004a41aaf798451f0fa11f5b91506c2394` are documentation. Development 5.4.0 is the recorded deployment.

| Acceptance criterion | Evidence and result |
|---|---|
| Anonymous authorization | **PASS.** Fresh unauthenticated `POST initialize` returned HTTP/2 401 with a Bearer protected-resource metadata challenge. |
| All 11 tools discoverable externally | **BLOCKED.** The manifest declares 11 tools. Neither `codex mcp list` nor `claude mcp list` showed a TeamGuard connection, and this session exposes no TeamGuard MCP tools. No authenticated `tools/list` response was obtained. |
| Actual `get-release-status` and UI/Rovo/MCP parity | **BLOCKED.** The shared Rovo/MCP handler is present, but there is no authenticated external result to compare. The prior 5.3.0 UI/Rovo parity result remains version-specific. |
| Confluence binding | **UI PASS, external MCP BLOCKED.** Reused the 5.4.0 hosted record: discovery from TD-1 selected ENGS page 7176193 v2, space 2523144, hash `9a4063d2f396f8cae384c2b1a9d2355fbd2c203ef73b469f83175b463eeea644`. The server reported `hasConfluence:true` and `PARTIAL_UNVERIFIED`. |
| Invoking-user authorization | **Source verified, hosted MCP BLOCKED.** The handler requires trusted Forge identity, rejects mismatched platform site context, and uses the shared authorized readers. Confluence reads use `asUser()`. Scope consent, project visibility, space denial and tenant isolation remain to be observed through external MCP. |
| Fixtures | TD-1 and page 7176193 were untouched in this pass. The previous hosted record contains matching before/after snapshots. No new fixture snapshot was obtained. |

The site admin must enable external tools, then the invoking user must complete OAuth. Atlassian also documents a separate per-user app consent entry for reliable remote `asUser()`. On a consent failure, verify that entry under the user's Atlassian Connected apps and complete the normal consent prompt in the existing Forge app if offered. Keep `asUser()`. [Forge external MCP setup](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) · [Atlassian invoking-user consent guidance](https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/).

For the installed Codex CLI, the supported setup commands are:

```sh
codex mcp add teamguard-dev --url https://mcp.atlassian.com/forge/a8565ed0-6897-4be6-8e19-860b24c956a7
codex mcp login teamguard-dev
```

If adding the server opens OAuth, complete that flow and use the login command only if still needed. Select `one-atlas-iytd` and the same user who verified the UI. Review consent and stop on unexpected grants or site selection. Start a new Codex session with this server configured so it can discover the tools. The Claude Code alternative follows below.

## User actions required (exact)

**U1. Turn on external MCP exposure** (site admin; it is a site setting, so the user does it, not the agent):
1. Open Atlassian Administration → **Apps → Sites → one-atlas-iytd → Connected apps**.
2. Open **KING TeamGuard AI**. This is the **Development** installation; Staging and Production are on other sites. Then open **app details**.
3. Under **Tools**, turn on all 11 TeamGuard tools.
- Off by default; set per site.
- Known Preview issue (Atlassian developer community): for apps installed on Jira and connected to Confluence, tool listing may be refused with "not allowed to expose its tools". The reported workaround is a Confluence disconnect and reconnect; this needs separate approval and is **not** proposed here.

**U2. Add the server to this Claude Code project** (local scope, private to the user). In the Claude Code prompt:
```
! claude mcp add --transport http teamguard-dev https://mcp.atlassian.com/forge/a8565ed0-6897-4be6-8e19-860b24c956a7
```

**U3. Authenticate:**
1. Type `/mcp`, select **teamguard-dev**, then **Authenticate**.
2. In the browser, sign in as the same Atlassian user that ran the UI checks.
3. Select the site **one-atlas-iytd** and approve.
- Never enter credentials into the agent.
- If consent requests an unexpected grant, stop and record the requested permission names. The gateway metadata is not evidence of the installation’s granted permissions.

Then tell the agent "MCP connected". The tools should appear to it as `mcp__teamguard-dev__*`.

## Acceptance plan, run after U1–U3 (all read-only)

**Identical inputs:**
- `I1` = `{ projectKey: "TGEXEC", seed: 314159, deadline: "2027-02-15T00:00:00Z", confluencePageId: "7176193", allowedSpaceIdsCsv: "2523144" }`. A read; TGEXEC is not modified.
- `I2` = the same with `projectKey: "TD"`.

The UI and Rovo get the same values. The UI's `allowedSpaceIds: ["2523144"]` is the array form of the same allowlist.

| # | Check | Pass condition |
|---|---|---|
| M1 | Discovery | `tools/list` returns exactly 11 tools, names and inputs matching the manifest |
| M2 | Real `get-release-status` (I1) | `ok`; `confluence.status verified`, `pageId 7176193`, `pageVersion 2`, `contentSha256 9a4063d2f396f8cae384c2b1a9d2355fbd2c203ef73b469f83175b463eeea644`; `executionAuthorized false`; verdict not `VERIFIED_RELEASE_STATUS` |
| M3 | UI / Rovo / MCP semantic parity (I1) | **Must be equal:** `verdict`, `jira.status`, `jira.semanticDigest`, blocker and missing sets, `confluence.{pageId, spaceId, pageVersion, contentSha256}`, governance state. **Expected to differ (capture time):** `jira.digest`, `jira.capturedAt`, `statusDigest`, `fetchedAt` |
| M4 | Confluence binding (I2 vs I2 without the page) | Same hash with the page; without it, Confluence `missing` and `hasConfluence:false` |
| M5 | Fail-closed | `projectKey: "tgexec"` → `INVALID_PROJECT_KEY`; unsupported arguments are rejected at the client or handler boundary; verify denied access with an existing authorized test account that lacks project or page visibility; `allowedSpaceIdsCsv: "1,ENGS"` → `INVALID_SPACE_IDS`; `allowedSpaceIdsCsv: "3014673"` → `BLOCKED_CONFLICT_OR_STALE` / `CONFLUENCE_SPACE_NOT_ALLOWED`; unknown project `ZZZZ` → blocked, never read as the app |
| M6 | Other 10 tools | Each invoked once with minimal valid read-only TGEXEC input, or recorded as needing inputs. No writes possible (all `GET`) |
| M7 | Logs | `forge logs -e development`: MCP invocations as INFO; 0 WARN / 0 ERROR; no `orgId` or identity values logged |
| M8 | Nothing modified | TGEXEC-1–4, KTG-1–4, TD-1 (links 10133–10136) and page 7176193 v2 identical before and after |

**If the platform blocks a step, record it as blocked; do not work around it:**
- `MCP_UNAUTHENTICATED` "User consent required" on `asUser` tools is a known Preview report; the tutorial suggests switching to `asApp()`.
- The "not allowed to expose its tools" refusal (see U1).

Switching to `asApp()` would weaken authorization and is **not** an option.

Sources: Atlassian developer docs "Rovo MCP (Preview)" manifest reference and "Build a Rovo MCP hello world app"; Atlassian developer community threads on the external endpoint and `asUser` consent.
