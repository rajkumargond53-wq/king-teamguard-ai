# Connected intelligence round: enterprise, Graph and production readiness

Written 19 December 2026 on branch `feature/project-superintelligence`. Local work only: nothing in this round was deployed,
installed, pushed or merged, and no Jira, Confluence or governance-storage write was made. The only hosted actions were
read-only Forge CLI queries (`forge variables list` names only, `forge logs`, `forge environments list`, `forge install list`).

## Phase 5: Teamwork Graph audit

### What exists

| Part | State |
|---|---|
| Scopes | `read:graph:issue:jira`, `read:graph:project:jira` in `manifest.yml` (unchanged this round) |
| Code | `src/teamwork-graph-pilot.js`: one resolver, `readTeamworkGraphPilot`, used by the issue panel's Graph pilot (`GraphPilot.jsx`) |
| Bounds | One `TGEXEC-n` key from the user; the query is app-registered (`TEAMGUARD_GRAPH_PILOT_QUERY_KEY`), never user-supplied Cypher or ARI; 16 KiB response cap; 5 s budget; bound to one site, one project ID and the Development installation |
| Authorization | Jira REST read `asUser()` first (Browse Projects and issue security), then `asUser().requestTeamworkGraph`. Nothing runs as the app |
| Configuration | All three `TEAMGUARD_GRAPH_PILOT_*` variables are set in Development (names checked, values not printed) |
| Labelling | Only an exact two-column membership answer is shown as "Source: Teamwork Graph". Every other outcome is `GRAPH_MEMBERSHIP_UNVERIFIED` or another `GRAPH_*` refusal. REST answers are never labelled as Graph answers |
| Isolation | No REST feature depends on the pilot: forecasts, recovery, War Room, Passports and jobs read Jira REST and say so |

### The blocker, corrected

`docs/competitive-upgrade/GAP_CLOSURE.md` and the 4.17.0 register entry said "Preview with no grants". **That was wrong.**
The register itself records three verified hosted reads (01:02:04 and 03:00:40 on 4.5.0, 03:29:42 on 4.6.0, 18–19 December).
The real blocker is reliability:

- Development logs for the last two days show **7 failed Graph reads**. Five carry
  `PERMISSION_RATE_LIMITED:503` and `UNCLASSIFIED:500`; two come from 4.4.0, before error codes were logged. All failed closed.
- The rate limit comes from Atlassian's permission service, after about seven calls from this app, and lasted more than 30 minutes.
- Atlassian lists the Teamwork Graph API as **Early Access**, with Preview and GA dates not set, and publishes no query rate limit.
  The connector SDK limits cover ingestion only.
  ([changelog](https://developer.atlassian.com/platform/teamwork-graph/changelog/), [connector rate limits](https://developer.atlassian.com/platform/teamwork-graph/rate-limits/))

So Graph retrieval works but cannot be relied on, for reasons on Atlassian's side. Nothing here retries harder, switches to the
app's identity or otherwise works around the permission service. **Next step (needs approval):** one read per
hour over a day, to measure the recovery time. Otherwise, record it as an Early Access limit and keep REST as the only evidence path.

### Degraded mode, re-checked

`teamwork-graph-pilot.integration.test.ts` passes unchanged. It covers rate-limited, validation-error, paginated, wrong-site,
non-Development and malformed answers, each refused with no Graph-verified label. `resolver.integration.test.ts` checks
that REST paths never claim Graph provenance.

## Phase 5: hosted acceptance plan, 1,000-issue cap and empty-selection correction (jobs stay OFF this round)

Both behaviours are live only while jobs are on, so they cannot be accepted with jobs off. Both are covered locally
(`job-limits.test.ts`, `analysis-jobs.test.ts`, `EnterpriseJobs.test.tsx`). Proposed bounded window, **needs separate approval**:

1. Preconditions: Development at the approved candidate; `forge variables list` shows no `TEAMGUARD_ANALYSIS_JOBS`; job storage empty (storage report).
2. `forge variables set -e development TEAMGUARD_ANALYSIS_JOBS on`. The window lasts at most 30 minutes, and one operator watches `forge logs` throughout.
3. **Empty selection.** Open Enterprise Jobs with no project selected. Expect the start control to be withheld, with the
   "choose at least one project" wording. Nothing is enqueued, and there is no `analysis_job` event.
4. **Cap.** Choose a read-only selection whose approximate count is over 1,000 (for example FAC+INV, which were used before). Expect
   `SELECTION_TOO_LARGE` from the pre-count, before any page is read. Then choose a selection of about 1,000 issues (one or two projects)
   and expect the job to seal at exactly 1,000 as partial `WORKLOAD_LIMIT_REACHED`, with no page larger than `maxResults`.
   Record pages, the issue count and elapsed time.
5. Never select TGEXEC, which protects TGEXEC-1 through TGEXEC-4. Make no Jira write.
6. `forge variables unset -e development TEAMGUARD_ANALYSIS_JOBS`, then confirm the panel shows "Off" and the storage report.
   Delete the job records only through the app's own retention path, if approved.
7. Abort: unset the variable at the first unexpected error. Rollback needs no redeploy.

## Phase 6: production readiness audit

### Environments and installations (read-only CLI, 19 December)

| Environment | Last deployed | Installed |
|---|---|---|
| development | 19 Dec 13:21 UTC (4.17.0 = `cbdec6b`) | one-atlas-iytd, Jira, up to date |
| staging | 11 Dec 15:37 UTC | nowhere |
| production | 11 Dec 15:37 UTC | nowhere |

**Blocker:** the Production and Staging environments hold an 11 December build. It predates the trusted-signer
enforcement, the historical-manifest registry, the job limits and this round's write guard. Before any production
install, deploy a reviewed candidate to Production and accept it. Nothing is installed there now, so nothing is exposed.

### Jira writes in production

| Finding | Result |
|---|---|
| Write paths | One: the governance annotation (label `teamguard-deferral-candidate`) and its rollback, through `ForgeJiraExecutionAdapter` PUTs on `TGEXEC` |
| Gates before this round | Administrator configuration, storage diagnostic lease, TGEXEC allowlist with immutable project ID, the user's Browse and Edit permissions, approvals |
| **Gap found** | **No environment gate.** A production administrator who completed authorization could have enabled writes |
| Fixed (`7a77726`, moved out of locked source in the follow-up commit) | Five resolvers (authorize, propose, execute, rollback, reconcile) refuse with `JIRA_WRITES_DISABLED_IN_ENVIRONMENT` unless Forge reports `DEVELOPMENT`; an unknown or unreadable context refuses. The check runs before the payload, Jira or storage are touched. The resolvers use `DevelopmentOnlyJiraExecutionAdapter` (`src/jira-write-environment.ts`), which checks again before each write entry point of the unchanged real adapter. `src/governance/forge-adapters.ts` stays byte-identical to the preserved baseline. Capabilities report writes as disabled and say why |
| Tested | Direct invocation of all five routes in PRODUCTION, STAGING and an unidentified environment, as an administrator with Jira answering everything: all refused, with zero Jira and zero storage calls. Adapter-level refusal. Development unchanged (all existing governance tests pass) |
| Kept | Reads, governance storage, diagnostics, approvals, ledger and temporal verification, Passports and every analysis |

Other gates that are already environment-bound: analysis jobs (`jobsActivation`, Development only) and the Graph pilot (Development installation only).

### Fresh-site installation requirements

- **Scopes (5, unchanged):** `read:jira-work`, `write:jira-work` (used only by the Development-only governance write), `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`.
- **Runtime:** nodejs24.x, 256 MB, arm64 (unchanged).
- **Storage:** the `governance` custom entity and KVS. Nothing has to be seeded; empty storage means "not configured" and fails closed.
- **Variables:** none required. `TEAMGUARD_ANALYSIS_JOBS` must stay unset in Production (jobs are refused there regardless). `TEAMGUARD_GRAPH_PILOT_*` are Development-only and optional.
- **Projects:** none required for analysis. `TGEXEC` matters only for the Development governance pilot.
- **Rovo:** the agent, two actions and ten MCP tools need Rovo activated on the site; Rovo MCP is Preview.
- **Distribution:** unchanged; not changed in this round.

## Independent judge onboarding checklist (existing product, about 20 minutes)

Uses only the deployed Development app, the bundled synthetic scenario and the offline tools in this repository. No Jira
data is needed and nothing is written.

1. Open TeamGuard in Jira, then Scenario Lab, and load the synthetic release. The banner must say the data is not from Jira.
2. **Overview.** Under "Five questions before release", read the five answers in order: safe, why, next action, expected improvement and independent check.
   Before an analysis it must say "Not analysed" and show no percentage.
3. **Decision Lab → Release Rescue.** Click "Find recovery options", then "Verify receipt". The receipt must verify.
4. **Decision intelligence → War Room.** Run the decision challenge. Check that it can abstain, that the twin table labels the baseline
   "Synthetic scenario" (not "Jira evidence") and the changed plans "Hypothetical", and that the abstention appears once.
5. **Trust Center → Decision Passport.** Create and download a Passport. Verify it in the page, and offline with
   `node verifier/dist/king-verify.mjs verify <file>`. Edit one number and check that both reject it.
6. **Release evidence.** In a terminal, run `sh tools/ci/verify-release-evidence.sh verifier/samples/release-evidence-signed.json
   verifier/samples/passport-signed.json verifier/samples/trust-store-sample.json tenant-fixture
   1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c --max-age-hours 87600`. It must pass. Then run `node tools/ci/self-test.mjs`: all 27 cases,
   each failure with its own code.
7. **Formal proofs.** Run `sh formal-assurance/verify.sh`: 26 theorems, with the manifest identical to the bundled one.
8. **Limits to state honestly:** the forecasts are model results; the Graph API is Early Access and rate-limited; jobs are off; hosted
   scale was measured on synthetic data only; a trusted signature shows who vouches, not that a build or approval happened.
