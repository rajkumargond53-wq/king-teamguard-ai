# Execution hardening for hosted acceptance (F2, F3, F5 step 1)

Baseline `7773757`, Development `5.15.0` (not redeployed). Source changes are limited to `src/jira-write-environment.ts` and `src/jira-admin-page.js`. No byte-locked governance source, mathematical engine, cryptographic mechanism, Lean source, manifest, scope, dependency or entity schema changed. F4 and F5 step 2 are not implemented.

## F2 — one disposable issue, by key and immutable ID

- The Development variable `TEAMGUARD_ACCEPTANCE_ISSUE` holds `TGEXEC-<n>:<issueId>`. It is read from the platform environment only, never from a request.
- Refused as not configured: unset, empty, malformed, padded, lower-case, leading-zero, a non-`TGEXEC` key, and the protected fixtures `TGEXEC-1` to `TGEXEC-4`. KTG keys can never match the pattern.
- Enforced **before any intent or reservation** in the resolvers, when `TEAMGUARD_FENCED_DISPATCH` is on:
  - `proposeGovernanceAnnotation` reads the issue and requires its key and ID to match.
  - `executeGovernanceProposal` and `rollbackGovernanceProposal` load the saved decision and require exactly one issue whose key and ID match.
  - `authorizeGovernanceSandboxExecution` refuses to create a lease without a valid setting.
  - `getGovernanceCapabilities` reports execution and rollback as disabled with a blocker while the setting is missing or invalid.
  - `listGovernanceSandboxIssues` stays read-only and shows every issue, but marks only the configured one eligible.
- Defense in depth: the Development-only Jira adapter refuses every write (`updateFieldsAsUser`, `addLabelAsUser`, `removeLabelAsUser`) whose issue is not the configured key or ID, before the reservation callback and before any Jira call. The refusal is tagged `not-sent`.
- Preserved: reading proposals and issues, `reconcileGovernanceProposal` (no new gate), and all existing lease, approval and multi-role fences. The flag stays OFF by default; with it OFF nothing changes.
- Operational note: changing the variable needs a Development deploy, like the flag.

## F3 — project administration for execute and rollback

`executeGovernanceProposal` and `rollbackGovernanceProposal` now require `ADMINISTER_PROJECTS` on `TGEXEC` (the permission approvers need) in addition to the lease, approval, multi-role authorization and Jira edit permission. The check runs before the service, so a refusal creates no intent. Reconcile is not gated.

## F5 step 1 — re-read immediately before the write

After the reservation commits and immediately before the PUT, the adapter reads the issue by immutable ID. If the label is already present for an add, already absent for a remove, or the read fails or does not match the configured key, ID and project, it throws a `not-sent` error. Existing core semantics then apply, with no new core code:

- Execute: the slot becomes `not-sent`. With the label unchanged the record ends `FAILED`; if a person added the label, it ends `CONFLICT`, with no ownership claimed and rollback unavailable.
- Rollback: the slot becomes `not-sent`, the attempt aborts with `ROLLBACK_ABORTED_NO_SEND` and stays retryable under a new attempt number. A retry then reports `ROLLBACK_CONFLICT` if the label is gone.
- Nothing is resent automatically, and issue ownership is released only on these definite no-send outcomes.

**Remaining unavoidable window.** Jira has no conditional issue update. A person can still add or remove the same label between this re-read and Jira applying the request. The write is idempotent, so the effect is only attribution: the application would be credited with a label that a person added, and rollback would remove it. Closing this needs changelog ownership evidence (step 2), which touches byte-locked sources and is not implemented. The disposable issue must carry no human edits during the run.

## Tests added or adapted

- `static/main-custom-ui/src/lib/acceptance-hardening.integration.test.ts` (30 tests): configuration parsing, protected fixtures, adapter refusals with zero Jira calls and zero reservations, end-to-end execute and rollback through the real Development and allowlisting adapters with a Jira simulator, every re-read refusal path, retry semantics, and the documented residual window.
- `multirole-gate.integration.test.ts` (resolver level): unset, malformed and protected settings, key and ID mismatch, protected-fixture decisions, missing project administration, the passing path, reconcile and read access preserved, propose, authorization, capabilities and discovery.
- `resolver.integration.test.ts`: the existing adapter tests now set the new variable.
- Mutation check: disabling the label comparison fails 5 tests; disabling the issue check fails 2.

## Results (candidate `30e4133`, local only, NOT deployed)

- Commits: `9670537` (source, tests, docs), `674f7f7` and `30e4133` (derived artifact regeneration).
- `formalAssurance.generated.json` `digests.implementation` -> `45e54eb60f5dde91e95b70ef33fd0c946df2a41a295042921e04de7fe10728d3` (model/protocol unchanged, 5,455 states, 26 kernel-checked theorems, Monte Carlo 1,000 iterations unchanged). `verifier/samples/historical/4.18.0/*` byte-identical (digests compared before and after).
- **Full-release, `--workers=1`: PASS** on `30e4133` (854 s): Vitest 127 files / 1,662 tests, Playwright 227, typechecks, forge lint, preservation check and negatives, CI self-test, bundle check, build and Lean, verifier and assurance checksums, diff check.
- Four `npm audit --json` checks (root, UI, `pqc`, `z3`): 0 vulnerabilities each. Preservation check PASS.
- **Failed runs, recorded honestly:** run 1 (`9670537`) failed 56 tests in 11 files and run 2 (`674f7f7`) failed 16 tests in 5 files. Both were stale derived artifacts: I had regenerated only the formal digest and UI build first, then the verifier, `pqc` and `z3` bundles, and the signed samples were still stale. The signed samples must be rebuilt in order: `z3/dist/king-z3-sample.mjs verifier/samples`, then `pqc/dist/king-pqc-sample.mjs verifier/samples`. No check was relaxed, and no source changed between runs.
- The UI bundle file names change on every `vite build`, so `static/main-custom-ui/build/` appears modified after any pipeline run; the final build was committed.

## Residual limitations

- Nothing here ran against hosted Jira or Forge. Hosted behavior of the re-read, the variable and the admin check is unverified until the bounded acceptance run.
- The window between the re-read and Jira applying the PUT cannot be closed (no conditional update); F5 step 2 (changelog ownership evidence) is not implemented.
- F4 (definite-reject status set, including 422) is not implemented.
- `TEAMGUARD_ACCEPTANCE_ISSUE` and the flag need a Development deploy to take effect; revoking the sandbox lease is the instant stop. The account running E1/R1 needs `ADMINISTER_PROJECTS` on TGEXEC.
- The deployed Development build `5.15.0` does not contain this hardening; a new deployment (not authorized here) is required before the acceptance run.
