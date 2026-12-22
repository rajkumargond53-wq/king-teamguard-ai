# Development 5.0.0 — major-version deployment (20 December 2026)

**Approved scope:** a major-version deployment to **Development only**, keeping `read:page:confluence`. No source change, no Staging or Production change, no push, no reinstall by the agent, no Jira, Confluence or governance-storage writes, and background jobs stay OFF.

| Item | Value |
|---|---|
| Tested source | `9777346` (full-release 13/14 steps; see below) |
| Deployed from | `2b31738`: a clean tree that differs from `9777346` only in `docs/` (3 files) |
| Command | `forge deploy --non-interactive -e development --approve MAJOR_VERSION_RULE` (Forge CLI 16.1.0) |
| Deploy window | 12:21:51Z → 12:23:07Z; environment "last deployed at" `2026-12-20T12:23:02.645Z` |
| Result | Exit 0. "Deployed … with 1 approval acknowledged". The app version is **5.0.0**, and Forge reports it eligible for Runs on Atlassian |
| Rollback target | Local annotated tag `dev-rollback-e7ca45d`, the previous Development 4.28.0 source. To roll back, deploy that commit from a separate worktree to Development. The installation is not reinstalled. |

## Checks before deploying (read-only, no writes)

- `git status` was clean. `git diff 9777346 2b31738` shows only `docs/AGENT_HANDOVER.md`, `docs/PROGRESS_REGISTER.md` and `docs/release-candidate/README.md`.
- `verifier/dist` and `verifier/assurance/dist` `SHA256SUMS`: all OK.
- Preservation check: PASS.
- `verify-forge-bundle`: 0 errors.
- `formal-assurance/verify.sh` (verify mode, no `--write`): exit 0, 26 kernel-checked theorems. The committed implementation digest `19e6ce75…` matches the source.
- `forge lint` before the deploy: **exit 1**, with 0 errors, 0 warnings and 1 approval (`MAJOR_VERSION_RULE`, "Change due to scope modification").

## Checks after deploying (read-only)

- **`forge lint --environment development`: exit 0, "No issues found".** The deploy's own lint pass also reported no issues.
- `forge install list`:

| Installation | Environment | Site / product | Version | Status |
|---|---|---|---|---|
| `73db9d4e-012c-4c6a-b3c9-761b12438c13` | development | one-atlas-iytd.atlassian.net: Jira | **5** | Up-to-date |
| `b7dd8ed4-18c5-4129-b700-ca1a709fa63f` | development | one-atlas-iytd.atlassian.net: Confluence | **5** | Up-to-date |
| `b62452f8-1d5a-4b1f-8ddc-1e8e8f74e202` | staging | r-k-eesl.atlassian.net: Jira | 2 | Up-to-date (unchanged) |
| `028a0eac-8fdb-4109-af55-cebdc5a14d19` | production | king-teamguard-ai.atlassian.net: Jira | 2 | Up-to-date (unchanged) |

- **Jira installation:** straight after the deploy it was version 4, "Outdated app". The user then ran the admin re-consent upgrade, and at 12:57Z it read version 5, Up-to-date, with the same installation ID (an upgrade in place, not a reinstall).
- **Confluence installation:** `b7dd8ed4…` was **not** in the list taken before the deploy. It was added during the user's own Jira/Confluence step; the agent ran no install command.
- **Scopes:** the manifest declares exactly `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira` and `read:page:confluence`. The scopes were granted by the user's re-consent; the agent did not inspect the console grant itself.
- **Background jobs: OFF.** `TEAMGUARD_ANALYSIS_JOBS` is not set in Development; the only variables are the three `TEAMGUARD_GRAPH_PILOT_*` ones. Staging and Production refuse jobs unconditionally.
- **Staging / Production:** deploy timestamps are unchanged (`01:29:26.596Z` and `01:56:26.864Z`), and both installations are still version 2.

## Release evidence reused (nothing re-run)

| Evidence | Source | Result |
|---|---|---|
| Full-release pipeline on `9777346` | 11:58:31Z → 12:13:06Z | **13/14 steps, recorded status FAIL.** Vitest 1,482/1,482; Playwright 220/220; all other gates exit 0 except `forge lint` (exit 1, approval only) |
| `forge lint` after the deploy | 12:23Z+ | Exit 0. This clears the approval that failed the 14th step, but **it does not turn the recorded 13/14 run into a 14/14 run**. No full-release run was repeated. |
| `npm audit` in four packages | on `9777346` | 0 vulnerabilities each |
| ZKP suite | on `9777346`, run separately | 14/14 |

## Not done / limitations

- **No hosted acceptance run:**
  - No live Confluence read, and no multi-role policy, role assignment or approval was written on the site, so the new features have **no hosted evidence**.
  - The Judge capability ledger correctly still lists Confluence and multi-role as Experimental.
- **One local guard test is now out of date:** the local test that expects exactly three installations will need to account for the new Confluence installation, if such a test exists. This was not checked, because no tests were authorized.
- **Not pushed.** The rollback tag is local only.
