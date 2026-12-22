# Development 5.1.0 (`3408c45`): deployment and read-only hosted acceptance of the four UI fixes

**Date:** 20 December 2026. **Site:** one-atlas-iytd.atlassian.net.

**Approved:** deploy `3408c45` to Development only, then a read-only hosted acceptance.

**Not done:** no re-consent, reinstall, Staging or Production change, source change, governance-storage or Confluence write, or background jobs.

## Deployment

| Item | Value |
|---|---|
| Checks before deploy | Clean tree at `3408c45`; verifier `SHA256SUMS` OK; preservation PASS; `verify-forge-bundle` 0 errors; `forge lint` **No issues found** (exit 0); `git diff 9777346 3408c45 -- manifest.yml src` empty; scopes unchanged (6: `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`) |
| Command | `forge deploy --non-interactive -e development` (no approval flag needed) |
| Window | 13:37:47Z → 13:38:54Z, exit 0. Environment last deployed `2026-12-20T13:38:48.347Z` |
| Version | **5.1.0** (a minor version, so no re-consent) |
| Installations | Jira `73db9d4e…` and Confluence `b7dd8ed4…`: major version 5, Up-to-date. Staging `b62452f8…` and Production `028a0eac…`: v2, deploy timestamps unchanged (01:29:26Z, 01:56:26Z) |
| Rollback | Local tag **`dev-rollback-9777346`** (5.0.0). Redeploy that commit to Development; no reinstall. The earlier tag `dev-rollback-e7ca45d` (4.28.0) is kept |
| Background jobs | OFF (`TEAMGUARD_ANALYSIS_JOBS` not set) |

## Hosted acceptance (13:39Z–13:55Z, browser, signed-in site user)

| # | Gap | Result | Hosted evidence |
|---|---|---|---|
| 1 | Confluence evidence panel | **PASS (fail-closed paths).** A live read was performed; **no successful evidence was recorded** | The panel shows under Trust Center → Release evidence → Live enterprise integration. Four attempts, listed below |
| 2 | Multi-role policy/role controls | **PASS (read-only parts)** | The "Multi-role policy and roles (Jira administrators)" panel shows without an open proposal. The live `getMultiRolePolicy` read returned: "No multi-role policy is configured for this site." The controls render, and Create policy stays disabled until the confirmation is ticked. Assign roles with an empty account was stopped on the page: "…Nothing was sent." **Verify multi-role audit chain:** "Multi-role audit: verified. The ledger holds no events yet." **No policy, role or approval write was attempted.** |
| 3 | Stale messages | **PASS** | The summary reads "Live enterprise integration (Jira and Confluence read-only · GitHub egress disabled)". The Confluence row reads "Atlassian Confluence REST (asUser, read:page:confluence) … active". The status list shows the four new lines. The advisory blocker 1 reads "…deployed in Development 5.0.0 only. Its audit-chain check passed on the hosted site; policy, role and approval writes have not been exercised there." |
| 4 | 390px header | **NOT VERIFIED ON THE HOSTED SITE** | Chrome would not make the window narrower than 500px, and the captured viewport stayed 1,440px; this browser tool cannot emulate a device. The deployed bundle is the build tested locally (Playwright: `ENTERPRISE_PLATFORM` in full, no overflow, at 390px and 320px) |

### Gap 1: the Confluence attempts

The page and space IDs were read from the site's Confluence REST API (`/wiki/api/v2/pages`) in the same browser session. The newest page on the site was last edited on **4 December 2026**, which is more than the server's maximum age of 168 hours. A fresh page would need a Confluence edit (a write), so a successful read could not be shown without one.

| Page ID | Allowed space IDs | Result shown | What it shows |
|---|---|---|---|
| 3014739 | `ENGS` | "\"ENGS\" is not a space ID… Nothing was sent." | Space keys are refused on the page |
| 3014739 ("Welcome to your company hub!", space 3014673) | 2523144 | `CONFLUENCE_RESPONSE_TOO_LARGE`: "Confluence response exceeded 65536 bytes." | **A live `asUser` read** reached Confluence; the 64 KiB limit stopped it before parsing |
| 2523162 ("Dashloop Synchronization Architecture", space 2523144) | 2523144 | `CONFLUENCE_PAGE_STALE`: "Confluence page is 7269 hours old (limit 168)." | **A live read:** page ID matched, space in allowlist, version and timestamp parsed (last edit 20 February 2026 ≈ 7,269 h). Refused only for age |
| 2523162 | 3014673 | `CONFLUENCE_SPACE_NOT_ALLOWED`: "Confluence page does not belong to an allowlisted space." | **A live read:** the space the page reports was checked against the allowlist |

Every attempt showed "Not verified · no evidence recorded". No page title or body was shown, and nothing was stored.

**Provenance:** all reads went through the deployed resolver as the signed-in user (`api.asUser`).

**What was not shown:** a *successful* evidence result (title, version, SHA-256) has **not** been demonstrated on a hosted site. That needs a page edited in the last 168 hours.

### Console and logs

- **Console:** 0 app errors or exceptions.
- **`forge logs -e development --since 30m`:** 3 lines (`project_discovery`, `issue_page_read`), with 0 WARN and 0 ERROR.
- **Not in the logs:** refused Confluence reads, policy reads and the audit check write no log line (the resolver logs only successful Confluence reads), so the logs cannot corroborate them. The evidence for those is the on-screen result above.

## Reused, not re-run

- The local evidence for `3408c45`: Vitest 1,492/1,492, Playwright 226/226, new integration 10/10 and browser 6/6 ([ui-integration-gaps](../ui-integration-gaps/README.md)).
- The full-release pipeline was not re-run. The last recorded run stays **13/14** (on `9777346`).

## Limitations

1. **Confluence:** no successful hosted read yet, because there is no page fresher than 168 hours.
2. **Multi-role writes not exercised on the hosted site:** policy, role assignment and approval writes. These need separate approval and a second account.
3. **Narrow header not verified on the hosted site:** covered by local browser tests only.
4. **No hosted check of an administrator refusal:** the server's `TENANT_ADMIN_REQUIRED` refusal was not exercised on the hosted site, because it would mean attempting a write.
