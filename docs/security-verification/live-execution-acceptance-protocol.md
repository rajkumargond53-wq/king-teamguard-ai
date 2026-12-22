# Live execution and rollback — independent security gate and bounded acceptance protocol

Baseline `5118472`, validated candidate `dcaf4b2`, Development `5.15.0`, all runtime flags OFF. Review only: no source edit, deployment, permission change, policy creation, Jira mutation or flag change was made. The governance sources in `dcaf4b2` are identical to `fdcb11c` (Development `5.13.0`, 13/13 live storage diagnostic PASS); only `jira-admin-page.js` and `scheduled-assurance.js` differ.

## 1. Verdict

**GO for a controlled, bounded acceptance run, on the conditions in §3. No Critical or High finding.** The run needs separate user approval for each step marked **[A#]**. Nothing here authorizes any of them.

## 2. Findings and limitations

| # | Rank | Finding | Evidence | Handling |
|---|---|---|---|---|
| F1 | Medium | **Flag-off is not an instant kill switch.** `forge variables set/unset` does not apply to existing deployments, so turning dispatch off needs a Development deploy. The immediate stop is `revokeGovernanceSandboxExecution` (one conditional transaction; also writes an audit event), which blocks new reservations at once. An already-sent Jira request cannot be cancelled. | `PROGRESS_REGISTER.md` (variable propagation note); `forge-adapters.ts` `revokeSandboxAtomically`; `core.ts` `dispatch` re-checks the lease before each reservation | Abort procedure uses revoke first, flag-off deploy second. |
| F2 | Medium | **Nothing in the server protects `TGEXEC-1` to `TGEXEC-4`.** The sandbox is project-wide: the proposal check is only `^TGEXEC-\d+$`, and issue discovery lists every key. Protection is operator discipline. | grep of `src/` finds no deny-list; `jira-admin-page.js` `listGovernanceSandboxIssues` | Protocol uses a new issue, an exact expected key, and an abort on any other key. Recommended later: a server-side allow-list of the acceptance issue. |
| F3 | Low | **Rollback and execute authorization is weaker than approval.** Both need only Jira `EDIT_ISSUES` on TGEXEC, a current lease and the digest. Rollback has no role fence by design. Impact is bounded: the only executable change is adding or removing `teamguard-deferral-candidate`. | `ForgeGovernanceAuthorizer.isAuthorized`; `core.ts` `rollback` | Record the acting account in every step. |
| F4 | Low | **Definite-rejection classes are an assumption.** HTTP 400, 401, 403, 404 and 422 count as "not applied" and permit retry. 409, 408, 429, 5xx and transport errors stay ambiguous and keep the issue locked. | `forge-adapters.ts` `DEFINITE_REJECT_STATUSES` | Not exercisable on the hosted site. |
| F5 | Low | **Adding a label is idempotent, so authorship can be misattributed.** A person adding the same label between the final read and the write would be credited to the app, and rollback would remove it. The proposal refuses an issue that already has the label. | `core.ts` `dispatch` re-reads the issue before reserving | The disposable issue must not carry the label before step E1. |

**Held up on re-review (not repeated in full):**
- Intent, reservation and acknowledgment each commit conditionally on the lease, subject revision and role head.
- A reserved or ambiguous slot blocks reuse of the issue, and recovery never resends.
- A rollback that sent nothing returns to retryable, using a fresh attempt number.
- An acknowledged rollback whose read-back failed stays reconcilable.
- Reconcile needs no lease and is read-only toward Jira.
- Two concurrent rollbacks, or a reconcile racing a late reservation, lose on the revision condition.
- The lease expires 15 minutes after its diagnostic, and a legacy build refuses it because the implementation version differs (`cas-2.0.0`).

**Platform limits that stay:**
- Jira is outside the storage transaction.
- Expiry uses the application clock.
- Ambiguous outcomes cannot be provoked on the hosted site; they are local-model evidence only.
- Admin permission is checked outside the transaction.
- Older builds cannot read the new reservation or outcome states, so roll forward, never back.

**Not exercisable under "no policy creation".** With no policy the fence takes the absent-policy path; approval withdrawal and role revocation before dispatch (audit area 4) are then local-model evidence only. They need a separate two-administrator approval to test.

## 3. Preconditions

1. `git status -sb` is clean, `HEAD` has `dcaf4b2` as ancestor, and `Active writer` is `none`.
2. `forge variables list -e development` shows no `TEAMGUARD_FENCED_DISPATCH`, `TEAMGUARD_ANALYSIS_JOBS` or `TEAMGUARD_SCHEDULED_ASSURANCE`. Staging is `3.0.0` and Production is `2.0.0`, both unchanged.
3. The tenant has no role policy, the sandbox has no valid lease, and both audit chains verify.
4. Baseline captured read-only for `TGEXEC-1` to `TGEXEC-4` and the KTG fixtures: key, labels, `updated`, and the count of changelog items per issue.
5. The user names the disposable issue key, which must be a new TGEXEC issue with an empty label set and a key above `TGEXEC-4`. It is referred to below as `D`. The protocol never types, selects or opens any other key.
6. One global Jira administrator is available. Cases N2, E2 and E3 need a human editor (the administrator may act) to make a manual label edit on `D`.

## 4. Approval gates (each asked separately, naming the action and target)

- **[A1]** Create the disposable Jira issue `D` in TGEXEC (Jira write).
- **[A2]** Run `forge variables set -e development TEAMGUARD_FENCED_DISPATCH on` and `forge variables set -e development TEAMGUARD_ACCEPTANCE_ISSUE TGEXEC-<n>:<id of D>`, then `forge deploy -e development` (deployment and flag activation). Requires a build that contains the F2/F3/F5-step-1 hardening; Development `5.15.0` does not.
- **[A3]** Run the 13-check storage diagnostic and authorize the sandbox lease (governance-storage writes). Repeat per window.
- **[A4]** Execute the cases in §5 against `D` only (Jira and governance-storage writes).
- **[A5]** Revoke the lease, `forge variables unset` for both variables, redeploy to Development, and verify the OFF state (§8).

## 5. Execution windows

Each window must fit inside one lease, so run from the diagnostic receipt within 15 minutes and stop at 12.

| Case | Setup | Action | Expected result | Evidence to keep |
|---|---|---|---|---|
| **N1** | none | Propose an annotation for a syntactically valid non-TGEXEC key | `PROJECT_NOT_ALLOWLISTED`, no network call | Error text |
| **N2** | Window 1, `D` pristine | Human adds an unrelated label to `D` after proposing and approving | Execute is refused with `STALE_SNAPSHOT`, record stays `APPROVED`, no Jira change | Changelog count unchanged |
| **N3** | Window 1 | Execute with a wrong confirmation digest | `INVALID_CONFIRMATION`, no Jira change | Error text |
| **E1** | Window 1, human label removed | Propose, approve, then execute | `EXECUTED`; exactly one changelog item; label present; owner row released | Record, changelog |
| **N4** | after E1 | Re-submit the same idempotency key; then a new key | `DUPLICATE_EXECUTION` or `POLICY_OR_APPROVAL_STALE`; changelog count still one | Error texts |
| **R1** | Window 1 | Roll back with the digest | `ROLLED_BACK`, `rollbackStatus: verified`, label removed, labels equal the pre-E1 set | Record, changelog |
| **E2/R2** | Window 2 | New proposal; execute; a human adds a second label; roll back | `ROLLED_BACK`; the human label is preserved; only the fixed label removed | Labels before and after |
| **E3/R3** | Window 3 | New proposal; execute; a human removes the fixed label; roll back | `ROLLBACK_CONFLICT`, record `CONFLICT`, no Jira write | Record |
| **N5** | Window 3, last | With a valid approved proposal, revoke the lease, then try execute | `SANDBOX_NOT_AUTHORIZED`, no Jira change | Audit event `SANDBOX_EXECUTION_REVOKED` |
| **N6** | any | Reconcile an `EXECUTED` record | `INVALID_STATE`, no Jira call | Error text |

Total app-caused Jira writes: at most 5 (E1, R1, E2, R2, E3). A human adds or removes labels in N2, E2 and E3.

## 6. Abort conditions (stop at once, then run §7)

- Any request, record or Jira change names a key other than `D`, or any baseline value for `TGEXEC-1` to `TGEXEC-4` or KTG moves.
- The diagnostic returns fewer than 13 passed checks, or either audit chain does not verify.
- A step returns any status or code other than the expected one, including an unexpected `DISPATCH_OUTCOME_UNKNOWN`.
- `D` shows more changelog items than the case allows.
- A resolver timeout or Forge error occurs after a reservation.
- The 12-minute window is exceeded.
- Staging or Production shows any change.

## 7. Recovery

- **Refused before a write (a clean error):** nothing changed. Retry only once, with a fresh idempotency key and the same preconditions.
- **`EXECUTING` or rollback `pending` after a timeout:** wait 30 seconds, open the record, run reconcile (read-only). Never resend.
- **`DISPATCH_OUTCOME_UNKNOWN`:** read the issue history of `D`. If the label state is clear, record it and stop. Keep the owner row; do not delete storage rows.
- **Rollback aborted with no send (`ROLLBACK_ABORTED_NO_SEND`):** retry once under a new window.
- **Lease problem or any doubt:** revoke the lease, then continue to §8. Do not extend the window.
- **Human-added label stranded on `D`:** leave it. Cleanup of `D` needs its own approval.

## 8. Final OFF-state verification (after [A5])

1. `forge variables list -e development` shows none of the three flags; a Development deploy has activated that state.
2. `getGovernanceCapabilities` shows live execution, write scope and rollback all false, with the blocker text naming OFF.
3. The sandbox has `executionAuthorized: false` and no diagnostic fields.
4. Both audit chains verify, with every acceptance event present.
5. No `dispatch-owner` row remains for `D` or any other issue.
6. `TGEXEC-1` to `TGEXEC-4` and the KTG fixtures match the §3 baseline; Staging and Production are unchanged.
7. `node docs/preservation/check.mjs` passes and `git status` shows only documentation edits.
8. Evidence is recorded with local, hosted and unverified results kept apart, and the active writer is released.

## 9. Not covered by hosted acceptance

Ambiguous or lost Jira responses; 4xx classification; approval withdrawal and role revocation before dispatch (needs a policy); expiry races to the millisecond; concurrent submissions; rollback to a legacy app version. These remain local-model evidence.

## 10. Update after hardening (F2, F3, F5 step 1)

- F2 is now server-enforced (see [acceptance-hardening.md](acceptance-hardening.md)): the run is limited to `D` by key and ID, and the setting must be valid or every write is refused. Preconditions 5 and the abort rule on other keys remain as a second layer.
- F3: the acting account in E1 and R1 needs `ADMINISTER_PROJECTS` on TGEXEC.
- F5: a human label edit between the re-read and the PUT is still undetectable. Cases N2, E2 and E3 make their human edits before the application step, never during it.
- New expected outcomes: E1 with a pre-write label change gives `CONFLICT` and no Jira write; a rollback whose label is gone gives `ROLLBACK_ABORTED_NO_SEND`.
