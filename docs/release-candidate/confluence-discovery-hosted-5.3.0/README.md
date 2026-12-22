# Positive hosted Confluence discovery acceptance — Development 5.3.0 (`0a2e53c`)

- **Run:** 20 December 2026, 23:07–23:12Z, signed-in Chrome session on `one-atlas-iytd`, baseline `77e6d84`.
- **Approval:** writes W1–W5 exactly as in [the plan](../confluence-discovery-prep-5.3.0/README.md), Development site only.
- **Not done:** source changes, deploys, scope changes, scheduled or background-job activation, Staging/Production changes, full-release reruns. **Cleanup has not been done** (waiting for approval).
- **Result: 9 of 10 checks PASS; A1 is PARTIAL because of a confirmed UI defect (D1).**

## Fixtures created (all Development)

| Id | What | Identifier |
|---|---|---|
| W1 | Confluence page, space ENGS (`2523144`) | page **`7176193`**, "TeamGuard discovery acceptance fixture (Dev 5.3.0)" — v1 at 23:08:03Z, **v2 at 23:11:08Z** |
| W2 | Jira Task in `TD` | **`TD-1`** (id 66408), label `teamguard-acceptance` |
| W3 | Valid same-host remote link on TD-1 | link **`10133`** → `https://one-atlas-iytd.atlassian.net/wiki/spaces/ENGS/pages/7176193` |
| W4 | Page edit | v1 → v2 (one sentence added) |
| W5 | Invalid links on TD-1 | **`10134`** plain `http://` same host; **`10135`** `https://example.invalid/…` (reserved TLD, nothing resolves); **`10136`** `https://user@<same host>/…` (userinfo) |

Writes used the signed-in user's own session (Confluence v2 and Jira REST). The invalid URLs were only stored as Jira link text; none was opened or fetched.

## Results

| # | Check | Result | Evidence |
|---|---|---|---|
| A1 | Automatic discovery | **PARTIAL** | Server: `confluence_discovery_completed {scannedIssues 1, scannedLinks 1, candidateCount 1, rejectedLinks 0}` at 23:09:24Z (PASS). UI: the dossier said "No same-host Confluence page links found" (**FAIL, defect D1**) |
| A2 | Actual content hash | PASS | Independent SHA-256 of `body.storage.value` (UTF-8): v1 `e6787b73547c00a455eefab70e316f46308474a9c82faa02bf105159c9494c02`, v2 `9a4063d2f396f8cae384c2b1a9d2355fbd2c203ef73b469f83175b463eeea644`. The dossier showed `e6787b73547c…` for v1 and `9a4063d2f396…` for v2 |
| A3 | Freshness | PASS | Read 2 min after the write: `[VERIFIED] … Page 7176193 v1 (space 2523144, asUser, SHA-256 only)`. Response 950 B (limit 65,536); body 115 B. The stale refusal was shown on 5.1.0 and not repeated |
| A4 | Server-side binding | PASS | Log `confluence_evidence_read {pageId 7176193, spaceId 2523144, pageVersion 1}`, then `release_status_partial_or_blocked {hasConfluence: true}`. Server verdict stays `PARTIAL_UNVERIFIED` by design. Without the page: `hasConfluence:false`, `missingCount 4` |
| A5 | Change after edit | PASS, with a limit | Dossier line moved from `v1 / e6787b73547c…` to `v2 / 9a4063d2f396…`; log `pageVersion 2`. **Limit:** the overall dossier and server-status digest prefixes also change on every rebuild with an unchanged page (`3c9647ba…`→`ef531141…`; `b66cee86…`→`964b36ae…`), because they include capture-time fields. They cannot isolate the page effect, so the version and hash line is the binding evidence |
| A6 | Tenant boundary | PASS (partial) | Server-verified read; no tenant-mismatch blocker. The forged-`cloudId` refusals (`TENANT_MISMATCH`, `SITE_HOST_MISMATCH`) still need a payload the UI never sends: unit-test evidence only |
| A7 | Wrong space refused | PASS | Space `3014673`: `[BLOCKED] CONFLUENCE_SPACE_NOT_ALLOWED — no evidence recorded`; server verdict `BLOCKED_CONFLICT_OR_STALE` (`blockerCount 1`) |
| A8 | No numeric space | PASS | Empty space field: `[BLOCKED] INVALID_CONFLUENCE_INPUT`; no `confluence_evidence_read` log line (no read). Behaviour is a client-side refusal, not the "discovery note" the plan expected |
| A9 | Invalid links rejected | PASS | After W5: `scannedLinks 4, candidateCount 1, rejectedLinks 3` (23:11:40Z). The three invalid URLs are not candidates |
| A10 | TGEXEC and KTG unchanged | PASS | Before (23:07:52Z) and after (23:12:25Z) snapshots identical: TGEXEC-1–4 `updated` 13 Dec 21:14–21:22 and 0 remote links; KTG-1–4 `updated` 6 Dec and 0 remote links |

Forge logs 22:53–23:12Z: INFO only; **0 WARN / 0 ERROR**.

## Defect D1 — discovery result is dropped by the UI (confirmed, not fixed)

- The resolver `discoverConfluenceRemoteLinks` (`src/jira-admin-page.js:528`) returns the flat object `{ ok, candidates, … }`.
- The UI (`UnifiedReleaseDossier.tsx`, and the type in `static/main-custom-ui/src/lib/api.ts:102`) reads `disc.data.candidates`, like the sibling resolver `readConfluenceReleaseEvidence`, which returns `{ ok, data }`.
- Effect on the hosted site: the server finds the page, but the dossier always says "No same-host Confluence page links found", so the page ID is never filled in automatically. Operators must type the page ID. The unit tests presumably mock the `{ ok, data }` shape and did not catch it.
- Candidate fix (needs approval; it changes `src/` or the UI, so it would trigger the derived-artifact rule): wrap the resolver return as `{ ok: true, data: result }` (keeping refusals as they are) or have the client accept both shapes, plus a test using the real resolver shape.
- Also noted: the UI never passes `issueKeys` to the server status, so the server-side auto-discovery branch in `release-status.js` is reachable only through the resolver, not from the dossier.

## Current state and cleanup (not done)

TD-1, page 7176193 (v2) and links 10133–10136 still exist. The page becomes stale for the evidence read at 168 h after 23:11:08Z (about 27 December 2026 23:11Z). Cleanup (needs approval): delete links 10133–10136, move TD-1 to Done (the user cannot delete issues in TD), and trash page 7176193.
