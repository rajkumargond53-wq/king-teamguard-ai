# Staging 2.1.0 (`641382b`): targeted acceptance (20 December 2026)

Deployed detached `641382b` (not register commit `2404ebb`) to Staging. Forge reports **2.1.0**.
- Installation `b62452f8` on r-k-eesl.atlassian.net: same major version, so no reinstall; Up-to-date.
- Manifest identical to Staging 2.0 (five scopes, nodejs24.x, 256 MB, no egress).
- No Staging variables, so jobs are OFF.
- The full Staging acceptance of 20 December (`staging-ff8bbf6/`) was not repeated: only the changed UI and the compatibility and security spot checks were run.

| # | Check | Result | Screenshot |
|---|---|---|---|
| 1 | S1 loading on the fresh site where it was found | "Finding the Jira projects your account can browse…" | 01 |
| 2 | S1 found | MDP selected automatically; no empty-project message at any point | 02 |
| 3 | Five questions | 2 + 2 + 1 at this width: **S2, known minor cosmetic defect, recorded, not fixed** | 03 |
| 4 | Show me | Scrolled "Run analysis" into view; nothing ran | 04 |
| 5 | Keyboard focus | Shift+Tab then Tab returned to "Run analysis" with a focus ring | 05 |
| 6 | Passport 4.18.0 | Accepted with limits | 06 |
| 7 | Release Evidence 4.18.0 | Release gate: pass | 07 |
| 8 | Tampered evidence | The earlier pass was hidden as stale, then the record was rejected with EVIDENCE_DIGEST_DIFFERS | 08 |
| 9 | Security | "Live execution disabled"; Authorize disabled; no write control clicked | 09 |

**Not shown on the host:**
- The empty-project and failure states: the site has a project, and breaking Jira is not allowed. They are covered by `e2e/first-impression.spec.ts`.
- The wide 3 + 2 layout: the browser could not be widened past 820 px.

**No writes:**
- r-k-eesl shows no issue updated in the last day.
- TGEXEC-1 to TGEXEC-4 were last updated 2026-12-13.
- Logs: 4 INFO lines (project_discovery, issue_page_read), 0 WARN/ERROR.
