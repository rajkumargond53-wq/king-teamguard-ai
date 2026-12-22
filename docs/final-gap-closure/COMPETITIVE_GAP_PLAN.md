# Consolidated plan for the remaining competitive gaps (20 December 2026)

**Status:** plan only for items 1–4 (and any post-`bdb4358` scale work). Items 1–4 are not implemented, configured or activated. Every step needs its own approval. For the authoritative 12-item roadmap, see [docs/MASTER_ROADMAP.md](../MASTER_ROADMAP.md).

**Baseline *(reconciled 20 December 2026 against `dcc09a4`)*:**
- Development `4.26.0` runs `bdb4358` (jobs OFF). Staging `2.1.0` and Production `2.0.0` both run `641382b` (`stable-submission-641382b`; jobs OFF). *(Original snapshot listed Dev `4.22.0` and Production on the 11 December build.)*
- Five scopes: `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`. No egress.
- Jira writes are refused outside Development (`src/jira-write-environment.ts`).

The evidence below comes from this repository and from hosted acceptance. Sources are named for each gap.

## 1. Live provider integration (code host, CI, deployment)

**Evidence today:**
- Release evidence labels every item "Checked here", "Signed claim" or "Unsigned claim", and always prints "Provider-verified: none". This was confirmed on Staging 20 December (`staging-ff8bbf6/11`).
- The manifest has no egress and no developer-tool scopes. The only variables are the Graph pilot's three (`EVIDENCE_ASSURANCE_GOVERNANCE.md` §3).

**Gap:** nothing is confirmed with GitHub, CI or a deployment system.

**Plan:**
1. Add egress to `api.github.com` only.
2. Install a read-only GitHub App per site (`contents`, `pull_requests`, `checks`, `deployments`: read). Its installation token is held as an encrypted Forge variable and never reaches the page.
3. A user-invoked resolver reads exactly the repository and commit bound in the signed record.
   - An item is marked `PROVIDER_VERIFIED` only when the provider's answer matches.
   - A mismatch is a rejection.
   - An outage gives `PROVIDER_UNAVAILABLE`, never a pass.
4. Each site maps to its configured repositories. Any other repository is refused before a call is made.

**Permissions:** manifest egress (this triggers a re-consent on every installation); a GitHub App and its credential from the repository owner.

**Risks:**
- A token leak, limited by read-only scopes, an encrypted variable and rotation.
- Provider rate limits.
- Wording that could overstate trust. The existing labels and tests must keep "signed claim" separate from "provider-verified".

**Acceptance:** on a test repository the owner nominates, cover a revoked token, the wrong repository, a force-pushed commit and the provider being down.

**Alternative with no app permission:** CI runs the existing offline `king-verify` (`tools/ci/verify-release-evidence.sh`). It is already built.

## 2. Continuous assurance

**Evidence today:** everything is re-checked on demand:
- receipt revalidation on open (`src/quant/revalidation.ts`);
- release-evidence revalidation with D1 (`src/release/revalidate.ts`);
- freshness limits of 168 h;
- results hidden when their inputs change (R3), confirmed hosted on 4.21.0, 4.22.0 and Staging.

**Gap:** nothing is re-checked while nobody is looking.

**Plan:** ready designs are in `docs/enterprise-scale/ACTIVATION_PLAN.md`:
- **Stage E** (revalidate on open): no new infrastructure.
- **Stage D** (daily `scheduledTrigger`): opt-in watched decisions, at most 50 per site per day; stores a digest status only, never issue content.
- **Inbound CI evidence** via a `webtrigger`: a per-site secret, a 64 KiB cap and a rate limit.

**Permissions:** no new scope (`storage:app` is granted). It needs manifest modules (`scheduledTrigger` or `webtrigger`) and an encrypted secret for the webtrigger.

**Risks:**
- A scheduled job has no user and reads with `asApp()`, so it could see projects the owner cannot. Controls: an `asUser()` check at registration and at view time, and statuses shown only to their owner.
- A webtrigger is a public URL: the secret must be checked in constant time and requests must be limited.
- Storage growth: the 50-record cap and 30-day expiry bound it.

**Acceptance:** run in Development first, during a bounded jobs window, with the off switch tested (`TEAMGUARD_ANALYSIS_JOBS` unset means off).

## 3. Multi-role governance

**Evidence today:** governance is locked and preserved byte for byte. It provides:
- dual approval for high risk; no self-approval;
- expiry; receipt currency at approval time;
- live Jira permission re-checks; policy-version staleness; concurrent-change detection.

**Gaps** (`EVIDENCE_ASSURANCE_GOVERNANCE.md` §5):
1. Approvers qualify by Jira permission, not by a named role.
2. The release policy has `minApprovals` but no approval age or required role.
3. There is no rule naming who must re-approve after a material change.

**Plan:**
- An optional `requiredRoles` in the plan policy, checked by reading project-role membership as the approver.
- `maxApprovalAgeHours` and `requiredRoles` in `ReleasePolicy`, enforced in `releaseGate`, with the codes `APPROVAL_STALE` and `APPROVAL_ROLE_MISSING`. The policy is not part of the signed record, so the schema stays compatible.
- `APPROVAL_REVOKED` and `BUILD_SUPERSEDED` name the role that must approve again.

**Permissions:** none new. Project-role reads are covered by `read:jira-work` as the user.

**Risks:**
- The plan-policy change touches byte-locked `src/governance/`. It needs a recorded, reviewed update of the preservation inventory digests.
- Role names differ between sites, so they must be configurable, and a missing role must fail closed.
- Historical Passports must still verify. The formal-history registry and the cross-release tests already guard this.

**Acceptance:** add unit and e2e tests for each new code and run one full regression. No Jira writes are needed.

## 4. Incident remediation

**Evidence today:** Incident Recurrence is read-only.
- It names patterns.
- It keeps correlation apart from a cause a person recorded.
- It suggests steps "for a person to review" and changes nothing in Jira (`staging-ff8bbf6/08`).
- R2 refuses unknown issue types; this was confirmed live on MDP.

**Gap:** no remediation action, such as creating linked remediation work, re-opening, or adding a label.

**Plan:**
- Reuse the existing governed write path rather than add a new one: proposal, then approval (dual approval for high risk), then reversible execution, then rollback.
- The first action would be a reversible label or link on the incident.
- Creating issues comes later, as a separate decision, because it cannot be undone by the existing rollback.

**Permissions:** `write:jira-work` is already granted. Writes run only in Development on the TGEXEC sandbox today. Allowing them elsewhere would change `jira-write-environment.ts`, needs explicit approval, and is the highest-risk item in this plan.

**Risks:**
- Writing to production Jira.
- Wrong targets from a weak correlation. Remediation would therefore be offered only for patterns with a recorded cause or High level, and always need a person's approval.
- Noisy or duplicated work items.

**Acceptance:** run only on TGEXEC in Development. Each write must be reverted and its audit chain verified. TGEXEC-1 to TGEXEC-4 stay protected unless separately approved.

## 5. Enterprise end-to-end scalability *(Stage C and precision runtime completed on Development)*

**Evidence today *(updated 20 December 2026)*:**
- The engine limit is 1,000 issues; the UI resolver has a 25 s limit.
- **Stage C hosted benchmark (`641382b`, Development `4.23.0`) completed:** retrieved up to 999 real issues (19.4–21.9 s e2e, worker step up to 5.75 s, max 137 MB, 0 retries/429s); 1,000 stopped partial due to L1. See [hosted-benchmark-641382b](../enterprise-scale/hosted-benchmark-641382b/README.md).
- **Precision runtime (`bdb4358`, Development `4.25.0`/`4.26.0`) completed:** L1 fixed (exact 1,000 real issues complete in 3 runs), L2 range checks verified for exercised cases, allocation-free byte counting cut 999-issue worker step median from 5,588 ms to 1,278 ms (4.4×). Jobs are **OFF** again in every environment. See [hosted-precision-bdb4358](../enterprise-scale/hosted-precision-bdb4358/README.md).
- Remaining limit **L3:** no real project of enterprise scale carries Jira estimates, so real CPM/Monte Carlo forecasts at scale remain unverified.
- Teamwork Graph still hits Early Access permission-service rate limits after about 7 calls, for more than 30 minutes ([connected-intelligence/READINESS.md](../connected-intelligence/READINESS.md)).

**Original Stage C plan (retained below as historical record):**
- Run Stage C in a bounded jobs window on Development.
- Use the existing large read-only projects (FAC 266, INV 291, ITS 6,189, ITO 9,640 issues): no synthetic issues are needed.
- Sizes: 200, 500 and 1,000 issues, three runs each.
- Stop conditions:
  - any step above 50% of its limit;
  - memory above 200 MB;
  - a partial result on complete data;
  - any rate-limit error (429) that does not recover within its budget.

**Permissions:** none new. It needs approval to set `TEAMGUARD_ANALYSIS_JOBS` for the window and to unset it afterwards.

**Risks:**
- Storage writes by the job store (`job:` keys, deleted on completion or expiry). This is a governance-storage-adjacent write and must be approved explicitly.
- Jira rate limits on a shared site.
- 256 MB memory: raising it is not proposed without measurements.

**Acceptance:** a register entry with the measured numbers. No limit is raised on the strength of this plan alone.

## Recommended order *(updated note)*

1. ~~Stage C benchmark~~ — **completed** (`641382b`, `4.23.0`) and precision runtime (`bdb4358`, `4.25.0`/`4.26.0`).
2. See [docs/MASTER_ROADMAP.md](../MASTER_ROADMAP.md) for the authoritative 12-item sequence (all remaining items require separate approval).
3. Original relative ordering retained for context: Continuous assurance (Stage E then Stage D) → Multi-role release policy → Provider integration (egress + re-consent) → Incident remediation (writes; last, TGEXEC only).
