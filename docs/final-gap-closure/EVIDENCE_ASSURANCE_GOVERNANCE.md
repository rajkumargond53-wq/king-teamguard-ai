# Final gap closure: live evidence, continuous assurance, executive UX and governance

Written 20 December 2026 on branch `feature/project-superintelligence`. Local work only. Nothing in this document was
deployed, and no Jira, Confluence or governance-storage write, scope change or job activation was made. Each section says
what is **implemented**, **verified** (by a test that runs), **proposed** (written, not built) or **blocked**.

## Phase 3: live connected evidence

### What was investigated

| Route to provider evidence | Present in the app? | Finding |
|---|---|---|
| Egress to a code host or CI (`permissions.external.fetch`) | No | `manifest.yml` declares no external hosts. Any call to GitHub, a CI or a deployment API needs a new egress permission. |
| Jira development information (`read:build-info:jira`, `read:deployment-info:jira`, dev-status) | No | Not among the five granted scopes. The dev-status endpoints are undocumented and are not used. |
| Teamwork Graph | Partly | Granted `read:graph:issue:jira` and `read:graph:project:jira` only: no pull-request, build or deployment objects. Reliability is already blocked by permission-service rate limiting (see `docs/connected-intelligence/READINESS.md`). |
| Provider credentials | No | `forge variables list -e development` (names only) shows the three Graph pilot variables and nothing else. |

**Verdict: blocked.** Independent provider verification needs at least one new permission (egress or developer-tool
scopes) and, for a code host, an authorized credential or OAuth grant. Both are outside this round's authorization. Nothing
was bypassed and no provider connection is simulated anywhere.

### What is implemented and verified

- **Implemented and verified:** the release-evidence result now states the four categories separately:
  - **Provider-verified:** always "none", with the reason.
  - **Checked here:** Passport, tenant, and the commit and repository supplied by CI.
  - **Signed claims.**
  - **Unsigned claims.**
  - **Missing or stale:** named by reason code.
  
  The `king-verify evidence` command line prints the same "Provider-verified: none" line.
- **Covered by tests:** a component test asserts the category line. Existing tests assert that no wording claims provider verification.
- The CI and offline verification are unchanged: `tools/ci/verify-release-evidence.sh` and the 28 CI self-test cases.

### Integration plan (proposed; needs separate approval)

1. **GitHub (code host).**
   - Permission: egress to `api.github.com`.
   - Credential: a per-site GitHub App installation token held as an encrypted Forge variable, never in the page. Read-only permissions only: `contents:read`, `pull_requests:read`, `checks:read`, `deployments:read`.
2. **Server-side resolver, read on demand.** A user-invoked call fetches the head commit, pull request state, check runs and deployment statuses for exactly the commit and repository in the signed record.
   - Each item is labelled `PROVIDER_VERIFIED` only if the provider's answer matches the record's bound values (repository, commit, build id, deployment id and environment).
   - A mismatch is a rejection, not a downgrade.
3. **Tenant binding.** One site maps to its configured repositories. A record for any other repository is refused before any provider call.
4. **Freshness.** Provider answers carry a fetch time and are never cached in storage. A provider outage yields `PROVIDER_UNAVAILABLE`: never a pass, never a silent fallback to the signed claim.
5. **Labelling.** A fifth basis, `PROVIDER_VERIFIED`, is shown beside `CHECKED_HERE` and `SIGNED_CLAIM`. The existing three keep their meaning.
6. **Acceptance.** Run against a test repository the owner nominates, including revoked-token, wrong-repository, force-pushed-commit and provider-down cases.

## Phase 4: continuous assurance

### Audit of what already invalidates dependent recommendations (all on demand, no background work)

| Mechanism | Where | Trigger |
|---|---|---|
| Receipt revalidation on open | `src/quant/revalidation.ts`, Decision Replay | Opening a saved receipt: `current` / `stale` / `unsupported`. Plans are usable only when `current`. |
| Release-evidence revalidation | `src/release/revalidate.ts` | Each check with an earlier record: changed commit, failed or superseded build, revoked approval, changed or missing deployment, stale snapshot, **rejected current record (D1 fix)**. Withdraws the recommendation; never replaces it. |
| Freshness limits | `src/release/evidence.ts`, `revalidate.ts` | `EVIDENCE_STALE` (168 h default) and `SNAPSHOT_STALE` (168 h default). |
| Proposal freshness | `src/governance/*` (locked) | Expiry, a receipt-currency check against a fresh receipt, policy-version staleness. |
| Results shown only for their own inputs | War Room, release evidence (**new**), incident recurrence (**new**) | Changing a project, the Passport, the tenant, the trust store or any field hides the earlier result. |

**Gap found and fixed this round:**
- D1 (a rejected current record was reported as missing evidence).
- The release check result stayed visible after its inputs changed.

**Remaining by design:** nothing re-checks while nobody is looking. That needs background execution.

### Bounded activation plan (proposed; not activated)

| Capability | Needs | Design constraint |
|---|---|---|
| Scheduled release-evidence re-check | A `scheduledTrigger` module and storage of accepted records under `storage:app` | Records only, no Jira reads: the comparison is pure, so the job needs no user permissions. At most 50 records per site, daily, Development first. |
| Inbound CI evidence | A `webtrigger` with a per-site shared secret held in an encrypted variable | Records accepted only after the same `verifyReleaseEvidence` checks. 64 KiB cap; rate limit. |
| Re-checking a Jira-based decision | Not possible in the background without the person | Jobs never act as the user. The re-check stays on open, as in the receipt revalidation. A schedule may only mark a decision as due for review once `SNAPSHOT_STALE` would apply. |

Each row needs its own approval, a manifest change (a new trigger module and no new scope; storage is already granted) and a
hosted acceptance in Development with the jobs window procedure in `READINESS.md`.

## Phase 5: executive UX and governance

### Five-question overview (audit against the required answers)

| Required answer | Before | Now |
|---|---|---|
| Release status | "Is the release safe?" | unchanged |
| Primary blockers | "Why is it at risk?" (top two reasons) | unchanged |
| Recommended next action | "What should I do next?" | unchanged |
| Expected improvement **and limitations** | Improvement only | **Implemented:** the main limitation from the decision is appended |
| Verification **and approval requirements** | Passport and king-verify only | **Implemented:** the decision's approval requirement (one or two people, or none) is stated first |

Both are covered by a new component test. The browser spec (`e2e/release-answers.spec.ts`, 4 cases) still passes. There was no
redesign, and no view, control, setting or theme was removed.

### Approvals: what exists and the genuine gaps

**Exists (locked governance, unchanged):**
- Risk-based approval count: `REQUIRE_DUAL_APPROVAL` needs 2 approvers.
- No self-approval.
- Proposal expiry.
- A receipt-currency check against a fresh receipt at approval time.
- Approver permissions re-checked against live Jira at approval time.
- Policy-version staleness.
- Concurrent-change detection.

**Gaps (proposed, not built: they touch byte-locked governance or the evidence schema):**

1. **Named-role approval.** Approvers qualify by Jira permission (Browse and Edit), not by a named role. A policy cannot say "one of the two approvers must hold the Release Manager project role".
   - **Proposal:** an optional `requiredRoles` in the plan policy, checked through Jira project-role membership read as the approver, at approval time.
2. **Approval age in release evidence.** `king-release-evidence-1` approvals have a `role` and a time, but the CI policy has only `minApprovals`.
   - **Proposal:** `maxApprovalAgeHours` and `requiredRoles` in `ReleasePolicy`, enforced in `releaseGate`, with new codes `APPROVAL_STALE` and `APPROVAL_ROLE_MISSING`.
   - This is a schema-compatible addition, because the policy is not part of the signed record.
3. **Re-approval after material change.** Governance already expires a proposal. There is no rule that a changed release-evidence record must be re-approved: revalidation withdraws the recommendation but does not say who must re-approve.
   - **Proposal:** `APPROVAL_REVOKED` and `BUILD_SUPERSEDED` name the approver role required again.
