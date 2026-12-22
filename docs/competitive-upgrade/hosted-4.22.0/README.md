# Development 4.22.0 (`641382b`): hosted UI acceptance (20 December 2026)

Deployed detached `641382b` to Development; Forge reports **4.22.0**. Installation `73db9d4e` on one-atlas-iytd, Up-to-date. The manifest is identical to 4.21.0 (five scopes, nodejs24.x, 256 MB, no egress). No job-activation variable is set, so jobs are OFF. The browser window was 820 px wide; a wider resize did not apply.

| # | Check | Result | Screenshot |
|---|---|---|---|
| 1 | S1 loading | "Finding the Jira projects your account can browse…" while discovery ran; no empty-project message at any point | 01 |
| 2 | S1 found | Discovery finished and the saved selection (TGEXEC) was restored | 02 |
| 3 | Five questions (narrow) | Two columns, laid out 2 + 2 + 1. **S2 (minor):** an empty cell beside question 5 remains at 2-column widths; the 3 + 2 rule applies only at 700 px and above (proven locally at 1040 px, not hosted) | 03 |
| 4 | Show me | Scrolled "Run analysis" into view; nothing ran | 04 |
| 5 | Keyboard focus | Shift+Tab then Tab returned to "Run analysis" with a focus ring, so focus was on it | 05 |
| 6 | Analysis (read-only) | 4 issues, complete; next action "Protect TGEXEC-1"; five answers say INSUFFICIENT EVIDENCE (no deadline); P80 6.0 days | 06, 07 |
| 7 | Passport 4.18.0 | Accepted with limits | 08 |
| 8 | Settings | Six themes and the default selection intact | 09 |
| 9 | R3 | Trust-settings change hid the verdict | 10 |
| 10 | Release Evidence 4.18.0 | Release gate: pass | 11 |

**Not reproduced on the host:**
- The empty-project and discovery-failure states would require removing project access or breaking Jira. They are covered by `e2e/first-impression.spec.ts` only.
- The wide 3 + 2 layout: the browser could not be widened.

**Writes and logs:**
- TGEXEC-1 to TGEXEC-4 were last updated 2026-12-13.
- Logs: 5 INFO lines (project_discovery, issue_page_read, decision_analysis), 0 WARN/ERROR.
- No Jira, Confluence or governance-storage writes.

**Formal history:** 4.22.0 is added to the 4.20.0/4.21.0 entry (identical digests); 19 entries. Bundled verifiers already carry this digest.
