# Positive hosted Confluence discovery — prerequisites and acceptance plan (Development 5.3.0)

- **Baseline:** `eb93a8e` (source `0a2e53c`, Development 5.3.0). Prepared 21 December 2026.
- **Status:** **prepared, stopped at the write-approval boundary.** No Jira or Confluence write was made. No source change, deploy, scope change, scheduled activation, or Staging/Production change.
- **Method:** a code read of `src/confluence-discovery.js`, `src/confluence-evidence.js`, the Confluence block of `src/release-status.js` and `UnifiedReleaseDossier.tsx`, plus **read-only** `GET` requests in the signed-in Chrome session on the Development site.

## 1. What the code actually does (this shapes the fixture)

1. **Discovery finds pages but never verifies them.**
   - `discoverConfluenceRemoteLinks` returns candidates `{pageId, spaceKey, sourceIssueKey, title}`.
   - The server release status (`release-status.js`) only adds a *missing* line for them: "Discovered N linked Confluence page(s); supply allowedSpaceIds to verify content digest."
   - So discovery on its own can never make Confluence `verified`.
2. **Verification needs a numeric space ID.**
   - `readConfluenceReleaseEvidence` refuses space keys (`SPACE_KEYS_NOT_SUPPORTED`). It needs `allowedSpaceIds` (numeric), because the v2 page response reports `spaceId`.
   - The positive path in the dossier works like this:
     1. Leave Page ID empty and enter the numeric space ID.
     2. Discovery fills the page ID from the first candidate.
     3. The dossier calls `readConfluenceReleaseEvidence` and also passes `confluencePageId` and `allowedSpaceIds` to `getAuthoritativeReleaseStatus`.
     4. Confluence becomes `verified` in both the client dossier and the server status.
   - This is the gap Gemini reported (`spaceKey` vs numeric `spaceId`). It is **bridged by the operator typing the space ID**, not by code. No code change is proposed here.
3. **Discovery only runs on issues the current analysis contains.**
   - The UI takes `analysis.evidence.issues` (≤10 keys), and the server status needs **exactly one project**.
   - Every retrieved issue enters `evidence.issues`, with or without an estimate (`evaluateEvidence`, `jira-admin-page.js`). So a fixture issue with no estimate is still scanned. The analysis state will be `insufficient-evidence`, which is expected and harmless.
4. **Which links are accepted.** Only links of the form `https://one-atlas-iytd.atlassian.net/wiki/spaces/<KEY>/pages/<id>[/...]` qualify:
   - same host, checked against `/rest/api/3/serverInfo`;
   - https only, port 443, no userinfo.
   - A `viewpage.action?pageId=` link is accepted only when no `allowedSpaceKeys` is given.
5. **What gets hashed.**
   - `contentSha256` = SHA-256 (UTF-8) of `body.storage.value` from `GET /wiki/api/v2/pages/{id}?body-format=storage`.
   - The **whole JSON response** must be ≤ 65,536 bytes.
   - The page's `version.createdAt` must be ≤ 168 h old and ≤ 5 min in the future.

## 2. Read-only facts gathered on the Development site (21 Dec 2026)

| Fact | Value | Source (GET, signed-in user) |
|---|---|---|
| Newest Confluence page on the site | 3014739, edited 2026-12-04T01:16Z (≈ 423 h, **stale**) | `/wiki/api/v2/pages?sort=-modified-date` |
| No existing page can pass freshness | the next newest is 2523162 (Feb 2026) | same |
| Candidate space | **ENGS "Engineering Support", numeric id `2523144`** | `/wiki/api/v2/spaces` |
| Signed-in user in ENGS | `read`, `create page`, `administer` | `/wiki/rest/api/space/ENGS?expand=operations` |
| Candidate isolated Jira project | **TD "Tally Dev" (id 10190), software, 0 issues** | `/rest/api/3/project/search?expand=insight` |
| Signed-in user in TD | Browse, Create, Edit, Link: yes. **Delete Issues: no**; Administer Projects: no | `/rest/api/3/mypermissions?projectKey=TD` |
| TD Task create fields | required: Summary, Issue Type, Project; no time tracking on the screen | `/rest/api/3/issue/createmeta/TD/issuetypes/10002` |
| TGEXEC | 4 issues, **not touched** | project insight |

**Not chosen:**
- `TGEXEC`: protected, and adding a 5th issue would change its 4-issue baseline.
- `KTG`: has 4 demo issues, so a new issue would change its analysis.
- Creating a brand-new Jira project: a larger admin write than needed.

## 3. Minimum fixture (writes awaiting approval)

| # | Write | Target | Exact content | Reversible? |
|---|---|---|---|---|
| W1 | Create one Confluence page | space **ENGS (2523144)**, top level | Title `TeamGuard discovery acceptance fixture (Dev 5.3.0)`; body: one short paragraph, ≈ 200 bytes, no macros or attachments | Yes: page delete → trash, restorable by the space admin |
| W2 | Create one Jira issue | project **TD**, type **Task** | Summary `TeamGuard Confluence discovery fixture (Dev 5.3.0)`; label `teamguard-acceptance`; no estimate, links or assignee | **Partly.** The signed-in user cannot delete issues in TD; cleanup = remove link + transition to Done (or a Jira admin deletes it) |
| W3 | Add one remote link | the W2 issue (`TD-1` expected) | URL `https://one-atlas-iytd.atlassian.net/wiki/spaces/ENGS/pages/<W1 id>`, title `Release evidence` | Yes: `DELETE /rest/api/3/issue/TD-1/remotelink/{id}` |
| W4 *(optional, for binding)* | Edit the W1 page once | page from W1 | Add one sentence | New version; history keeps v1 |
| W5 *(optional, refusal fixtures)* | Add 3 more remote links on the W2 issue | W2 issue | (a) `http://one-atlas-iytd.atlassian.net/wiki/spaces/ENGS/pages/<id>`; (b) `https://example.com/wiki/spaces/ENGS/pages/1`; (c) `https://user@one-atlas-iytd.atlassian.net/wiki/spaces/ENGS/pages/<id>` | Yes, as W3 |

**Minimum = W1 + W2 + W3.** W4 is needed for the dossier-binding check. W5 is needed only for hosted refusal-of-bad-links evidence (otherwise covered by unit tests).

**Cleanup after acceptance** (also needs approval at the time):
1. Delete the W3 and W5 remote links.
2. Transition the W2 issue to Done (or ask a Jira admin to delete it).
3. Move the W1 page to trash.

Nothing in TGEXEC-1–4, governance storage, scopes or the manifest changes.

## 4. Acceptance plan (Development 5.3.0, Chrome, signed-in user)

Each step lists what it reads. All steps after the writes are read-only.

| # | Check | How | Pass condition | Needs |
|---|---|---|---|---|
| A1 | **Automatic discovery** | Dashboard: analyze project **TD**. Unified Release Dossier: leave Page ID empty, Space IDs `2523144`, build | Note "Discovered 1 linked Confluence page(s)… (first: `<W1 id>` from TD-1)". Log `confluence_discovery_completed` with `{scannedIssues:1, scannedLinks:1, candidateCount:1, rejectedLinks:0}` | W1–W3 |
| A2 | **Actual content hash** | Independently `GET /wiki/api/v2/pages/<id>?body-format=storage` in the same session; SHA-256 of `body.storage.value` (UTF-8) computed locally | Equals the dossier/server `contentSha256` | A1 |
| A3 | **Freshness** | Same read | `fresh: true`; `updatedAt` = page `version.createdAt`; `pageVersion` = 1. *Stale refusal on hosted was already shown in 5.1.0 (page 2523162, `CONFLUENCE_PAGE_STALE`) and is not repeated.* | A1 |
| A4 | **Server verdict** | Same build | Server status `confluence.status = 'verified'`, same `pageId`, `spaceId 2523144`, same hash; no Confluence blocker. Overall verdict stays `PARTIAL_UNVERIFIED`, because `serverAuthorizationVerified` is false by design | A1 |
| A5 | **Dossier binding** | Record the dossier digest and server `statusDigest`. Apply W4. Rebuild | `pageVersion` 1→2, `contentSha256` changes, and both the dossier digest and `statusDigest` change. Rebuild without edits: hash unchanged | W4 |
| A6 | **Tenant boundaries** | Read the `tenantId` returned with the Confluence result against the installation tenant. Discovery's host check (`serverInfo.baseUrl`) | Same tenant; candidate host = site host. `TENANT_MISMATCH` / `SITE_HOST_MISMATCH` need a crafted invocation payload, which the UI never sends, so they remain **unit-test evidence only** and are recorded as not hosted-exercised | A1 |
| A7 | **Refusal: wrong space** | Space IDs `3014673` (hub space) with the discovered page | `CONFLUENCE_SPACE_NOT_ALLOWED`, nothing recorded *(different page from the 5.1.0 run, so it shows the refusal for the fixture)* | A1 |
| A8 | **Refusal: no numeric space** | Space IDs empty | Discovery note says to enter numeric space IDs; Confluence stays unverified; no read | A1 |
| A9 | **Refusal: bad links** | After W5, rebuild | Still `candidateCount 1`; `rejectedLinks 3` in `confluence_discovery_completed`; none of the bad URLs appear | W5 |
| A10 | **TGEXEC unchanged** | `GET /rest/api/3/search/jql?jql=project=TGEXEC` and remote links of TGEXEC-1–4, before and after | Same 4 issues, same `updated` timestamps, 0 remote links | — |

**Already proven and not repeated:**
- `CONFLUENCE_RESPONSE_TOO_LARGE` (page 3014739) and `CONFLUENCE_PAGE_STALE` (page 2523162) on hosted 5.1.0.
- Full-release gates on `0a2e53c`.

**Evidence to record:**
- deploy version (unchanged 5.3.0);
- exact page, issue and link IDs;
- discovery and evidence log lines (INFO/WARN/ERROR counts);
- independent hash computation;
- dossier and status digests before and after W4;
- TGEXEC before/after snapshot.

## 5. Known limits stated up front

- The space ID must be typed by the operator. Discovery's `spaceKey` is not converted to a numeric id, because that would need an unapproved read path or scope.
- In the UI, discovery uses only the **first** candidate.
- TD issue cleanup cannot be a delete by this user (no Delete Issues permission).
- A page left unedited for 168 h will refuse as stale. Run A1–A5 within 7 days of W1/W4.
