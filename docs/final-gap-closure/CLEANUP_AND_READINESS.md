# Final gap closure: deep cleanup, stability and production readiness

Written 20 December 2026. Local work only. The only hosted actions were read-only Forge CLI queries: `forge environments list`,
`forge install list`, and the names (not values) from `forge variables list`.

## Phase 6: deep cleanup and stability audit

**Rollback checkpoint:** the local tag `checkpoint/pre-cleanup-20261220` at `ebeb16b`, which was not pushed. To undo the
cleanup commit, run `git revert <cleanup commit>`; to return to the checkpoint, run `git checkout checkpoint/pre-cleanup-20261220`.

Everything below was checked against real usage before any removal: static imports, dynamic `import()`, `.jsx` entry
points, the Forge manifest handlers, Rovo actions, the ten MCP tools, the `king-verify`, `king-pqc` and `king-z3` CLIs, the
CI gate scripts, and the preservation lock (`docs/preservation/check.mjs`). Locked files were not edited.

| Area | Method | Finding | Action |
|---|---|---|---|
| Unused imports and locals | `tsc --noUnusedLocals --noUnusedParameters` (diagnostic only) | 28 findings | **Removed 6 unused imports in five test files:**<ul><li>`GovernanceError` ×2</li><li>`existsSync`</li><li>`checkSignature`</li><li>`orderedRules`</li><li>`everyCase`</li></ul>**Kept the rest:**<ul><li>those in byte-locked files (governance, `passport/verify`, `pqc/verify`, `pqc/attacks`, `quant/phase4a`, `solver/findings`)</li><li>two in `formal-assurance/temporal`, inside the proof protocol digest</li><li>unused callback parameters, kept as signature placeholders</li></ul> |
| Dead exports | A scan of every non-locked, non-test export for references in any other file, `.jsx` included | 3 candidates | **Removed 1:** `systemRetryEnvironment`; the locked resolver keeps its own retry clock.<br>**Kept** `TRUST_TEXT_LIMIT`, a preserved public name (see the correction below), and test-bridge `router`, which the issue panel `.jsx` uses |
| Dependencies | Each declared dependency checked for an import (5 packages) | All 21 are used | none |
| Temporary artefacts | Tracked `*.log`, `*.tmp`, `*.bak`, `.DS_Store`, scratch paths | None tracked | none |
| Generated artefacts | `src/quant/runtime/*.js` recompiled to a scratch folder and diffed | 25 of 25 byte-identical; `engine.d.ts` is hand-written | none (in sync) |
| Production bundle | `static/main-custom-ui/build` | No test shim (`__FORGE_TEST_*`), no sourcemaps, no unreferenced assets. Size 1.2 MB. The one `console.log` is in Forge's own iframe-resizer | none |
| Debug endpoints and logging | Resolver keys, `console.*`, `debugger` | No debug or test resolvers. One structured event logger (`analysis-jobs.js`) is intentional operational logging | none |
| Resource leaks | Listener, timer, worker and object-URL acquisitions matched with their releases per file | Balanced everywhere. In `Term.tsx` the listener lives on its own element, through a stable ref attached once, so it is released with the element | none |
| Obsolete configuration | Script paths, manifest handlers | All resolve (the two apparent misses `cd` first) | none |
| Duplicate logic | Repeated helper names | `percent` formatters differ in output on purpose (Rovo wording versus page wording) and live partly in locked or generated files | none |
| Security-sensitive configuration | Committed key material, `.gitignore`, browser storage | No private key is committed. Bundle matches are `@noble` parameter names. `.gitignore` covers `*.pem`, `*.key`, `*.kingkey*` and `.env*`. Browser storage holds only navigation, preferences, project selection and a proposal id: no evidence, tokens or confirmations | none |
| Flaky tests | Known: `e2e/signature.spec.ts` (load-sensitive, one 30 s click timeout in an earlier full run). Measured with `--repeat-each=4` | See "Flaky test measurement" below | see below |
| Tests weakened | none: no assertion was removed or loosened | none | none |

**Correction, recorded rather than hidden.** The first cleanup commit (`4ca55f8`) also removed:
- an unused type import in `src/pqc/attacks.ts`
- the `TRUST_TEXT_LIMIT` export

The preservation lock locks both: the first as a legacy semantic source, the second as a public name. My pre-check read only the explicit file list in `check.mjs`, not the full inventory. The full preservation run after regeneration reported FAIL with exactly these two problems. Both files were restored byte-for-byte from `checkpoint/pre-cleanup-20261220`, preservation passed again, and the candidate was regenerated.

Nothing was deleted from the historical evidence, proof manifests, security fixtures, benchmark reports, required generated
artefacts or product functionality.

### Flaky test measurement

- A first attempt, `--repeat-each=4` under a 15-minute cap, was cut off by the cap before finishing. It is **not** counted as a result.
- `--repeat-each=2` with no cap: **12 of 12 passed** (8.1 minutes).
- The two slowest cases take about 24 s and 40 s each, because in-browser ML-DSA and trust-store work is slow. Under full-suite load this leaves little margin, which explains the one earlier timeout.
- **Status: not reproduced; still load-sensitive by design. Kept, not weakened.**
- **Proposed:** give these two cases an explicit longer per-test timeout, after review. That is not done here, because a timeout change is a test-policy decision.

## Phase 7: production readiness

### Environments (read-only CLI, 20 December)

| Environment | Last deployed | Installations |
|---|---|---|
| Production | 2026-12-20, 2.0.0 = `641382b` (stable checkpoint `stable-submission-641382b`) | king-teamguard-ai.atlassian.net (Jira, Free), installation 028a0eac, up to date; read-only acceptance 2026-12-20 (docs/competitive-upgrade/production-641382b) |
| Staging | 2026-12-20, 2.1.0 = `641382b` (previous: 2.0 = `ff8bbf6`) | r-k-eesl.atlassian.net (Jira), installation b62452f8, up to date; acceptance 2026-12-20 (docs/competitive-upgrade/staging-ff8bbf6, staging-641382b) |
| Development | 2026-12-20, 4.26.0 = `bdb4358` (precision runtime, hosted-accepted; 4.25.0 was the bounded jobs window; jobs OFF). Previous stable `641382b` was 4.24.0 | one-atlas-iytd (Jira), up to date |

### Jira mutation routes outside Development

- The five write resolvers refuse with `JIRA_WRITES_DISABLED_IN_ENVIRONMENT` unless Forge reports `DEVELOPMENT`. This happens before any payload, Jira or storage access, whoever asks.
- `DevelopmentOnlyJiraExecutionAdapter` checks again before each write.
- **Verified:** `lib/resolver.integration.test.ts` invokes the five routes as an administrator in PRODUCTION, STAGING and an unidentified environment, with 0 Jira and 0 storage calls, and runs the adapter's own refusal. It runs in the full regression.
- The new incident recurrence read is GET-only. It is not a mutation route and needs no guard.

### Authorized app-storage functionality (preserved)

These are unchanged and continue in every environment:
- governance storage (the `governance` entity)
- proposals and audit ledger
- the inert job store
- reading Jira

Only Jira writes are Development-only.

### Fresh-site installation and independent judge acceptance (prepared, not executed)

1. **Deploy and install.** Deploy the approved final candidate to the target environment with `forge deploy --non-interactive -e <env>`. Then install with `forge install --non-interactive --site <site> --product jira --environment <env>`. The scopes are unchanged at five, so the consent screen lists exactly them.
2. **Check jobs are off.** `TEAMGUARD_ANALYSIS_JOBS` must be absent, so jobs stay off. The Trust Center shows "Background analysis: Off".
3. **Judge path, about 20 minutes, unchanged** (`docs/connected-intelligence/READINESS.md`):
   - Scenario Lab
   - Overview with the five answers (now with limitation and approval)
   - Release Rescue
   - War Room
   - Passport and release evidence, using the bundled samples
   - **New:** History & accuracy → Incident recurrence, on the synthetic history
4. **Live checks on a site with incidents.**
   - Run Incident recurrence on a project with at least 5 incidents over 30 or more days. Expect patterns, or an abstention with a reason.
   - On a project without the "Incident" type, expect Jira's own message.

### Remaining deployment blockers *(reconciled 20 December 2026)*

1. **Staging and Production promotion of `bdb4358` (optional / pending approval):** Both Staging (`2.1.0`) and Production (`2.0.0`) were already upgraded from the 11 December build to `641382b` (`stable-submission-641382b`). Promoting `bdb4358` beyond Development (`4.26.0`) requires separate approval. *(Original pre-rollout wording stated both held the 11 December build; that blocker is resolved for `641382b`.)*
2. **Hosted checks (done on Development):**
   - 4.19.0 confirmed D1, the four evidence categories, the overview answers and the browser-side incident read with the existing `read:jira-work` scope. No new consent was needed.
   - 4.20.0 confirmed R1 (genuine 4.18.0 Passport and evidence on the hosted panels, plus every negative) and R2 (unknown, zero, mixed and live). This includes the new issue-type read (GET `/rest/api/3/project/{key}`) on the existing scope, with no consent prompt.
   - 4.23.0 (`641382b`) completed the Stage C hosted retrieval benchmark up to 999 issues; 4.25.0 (`bdb4358`) completed L1 (1,000 real issues), L2 (exercised cases), and worker-step speedup acceptance. See [hosted-precision-bdb4358](../enterprise-scale/hosted-precision-bdb4358/README.md).
   - The browser tool cannot see requests made through the Forge bridge. GET-only is therefore established by code and tests (unit and e2e assert the method), and by TGEXEC staying unchanged and the logs showing reads only.
3. **Provider verification is blocked:** it needs egress or developer-tool scopes and credentials (see `EVIDENCE_ASSURANCE_GOVERNANCE.md`).
4. **Teamwork Graph:** permission-service rate limiting (unchanged).
5. **Rovo and MCP on Free Production site:** unavailable on `king-teamguard-ai` (Free plan).
6. **Real forecast at enterprise scale (L3):** no real estimates exist above 4 issues (`TGEXEC`).

### Rollback

| Situation | Exact steps |
|---|---|
| Development after `bdb4358` *(current)* | Protected stable rollback target is `641382b` (`stable-submission-641382b`, previously Dev `4.24.0`). Historical pre-`641382b` targets (`ff8bbf6` / 4.21.0 and `3bf56bb` / 4.20.0) are retained for audit history only. Check out the target detached and run `forge deploy --non-interactive -e development` (same manifest, no reinstall). Return to the branch afterwards. |
| Local code | `git revert` the specific commit. Each phase is its own commit (see the register). To go back before the cleanup, use `git checkout checkpoint/pre-cleanup-20261220`. |
| Cross-version Passports after a rollback | The 4.18.0 verifier rejects Passports made on 4.19.0 (it cannot know a later manifest). After rolling back, check 4.19.0 Passports with the 4.19.0 offline verifier (`verifier/dist/king-verify.mjs` at `a84be68`). Found during 4.19.0 acceptance. |
| Cross-version Passports, 4.20.0 → 4.19.0 | The 4.19.0 verifier rejects 4.20.0 Passports (R1 is fixed only from 4.20.0, and no verifier can know a later manifest). Check 4.20.0 Passports with the 4.20.0 offline verifier (`verifier/dist/king-verify.mjs` at `3bf56bb`). |
| Formal-manifest registry | Entries are added only after a deployment, so nothing changes until then. A wrongly added entry is removed by editing `RELEASES` in `tools/formal-history/build.mjs` and regenerating. |

### Historical Staging and Production acceptance checklist (`ff8bbf6`, superseded by `641382b` rollout)

> **Historical checklist (preserved for audit trail).** Both Staging (`2.1.0`) and Production (`2.0.0`) were subsequently deployed and accepted on `641382b` (`stable-submission-641382b`). Current status lives in [docs/AGENT_HANDOVER.md](../AGENT_HANDOVER.md).

Each environment needs its own approval. Do Staging first. If Staging fails, stop.

**Before deploying**
1. Candidate = `ff8bbf6`, the commit accepted on Development as 4.21.0. Check out that commit detached (`git checkout --detach ff8bbf6`). Do not deploy a register-only commit (`4e922a9` or later).
2. Clean tree, and the 16-gate regression record for that commit: the `ff8bbf6` run, all 16 exit 0.
3. Compare `manifest.yml` and the package files with Development 4.20.0. They must be identical: five scopes, nodejs24.x, 256 MB, no egress.
4. Run `forge lint`.

**Deploy and install** (run `pwd` first)
5. `forge deploy --non-interactive -e staging`.
6. `forge install --non-interactive --site <approved staging site> --product jira --environment staging`. The consent screen must list exactly the five scopes.
7. `forge variables list -e staging`: `TEAMGUARD_ANALYSIS_JOBS` is absent, so jobs are OFF.

**Hosted acceptance (read-only)**
8. The Trust Center shows "Execution disabled", and the five Jira write routes refuse outside Development. The integration test proves this; on the host, confirm only the disabled state. Never attempt a write.
9. Passport panel (R3): verify a Passport, then edit the text or a trust setting; the verdict must disappear until Verify is clicked again.
   Then:
   - the bundled current sample is ACCEPTED WITH LIMITS;
   - `verifier/samples/historical/4.18.0/passport-valid.json` is accepted and names release 4.18.0;
   - the tampered and unsupported samples are REJECTED.
10. Release evidence with the 4.18.0 trust store and tenant `tenant-fixture`:
    - genuine evidence passes;
    - tampered evidence fails with EVIDENCE_DIGEST_DIFFERS;
    - the untrusted key fails with SIGNER_NOT_TRUSTED;
    - the revoked store fails with KEY_REVOKED;
    - the wrong tenant fails with TENANT_MISMATCH.
11. Incident recurrence:
    - synthetic history;
    - a live project the tester can read, with an unknown type, a valid type with zero incidents, mixed types and the insufficient-history abstention.
12. The judge path (Scenario Lab, overview, Release Rescue, War Room, Passport, Incident recurrence) loads with no console errors.
13. Run `forge logs -e staging --since 30m`. Expect no errors and reads only.
14. Re-read the test project's issues: their `updated` timestamps are unchanged.

**Production**
15. Repeat steps 1–14 with `-e production` on the approved production site, only after Staging passes and a separate Production approval is given.
16. Rollback, exact:
    - **Staging or Production after deploying `ff8bbf6`.** No earlier approved candidate was ever installed there; the environment holds only the 11 December build, with no installs. Choose one:
      - uninstall with `forge uninstall` (needs approval);
      - or redeploy the 11 December build, which is not recommended because it lacks every fix since.
      The safer path is to stop and not install until the defect is fixed.
    - **Development.** `git checkout --detach 3bf56bb`, `pwd`, `forge deploy --non-interactive -e development`, then `git checkout feature/project-superintelligence`. The manifest is identical, so no reinstall. Note that the 4.20.0 page shows a stale verdict (R3).
    - **Passports.** Every release since 4.20.0 shares one proof manifest, so 4.20.0 and 4.21.0 Passports verify on either.

**Still blocked or out of scope, unchanged:** provider verification (needs egress or developer-tool scopes and credentials), Teamwork Graph (rate limiting), and the jobs window (separate approval).
