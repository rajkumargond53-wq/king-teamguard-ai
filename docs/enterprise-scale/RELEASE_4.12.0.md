# Development 4.12.0: release, hosted acceptance, security finding and activation plan

19 December 2026. Candidate `d3a497bc1ddeafb12ff66c30aaf7959be84c63e1`. Rollback `af73e74` (4.11.0). Register before this release: `993145e`.

## 1. Deployment

**Pre-deployment checks.** No rebuild and no repeated regression.

- **Tree:** clean at `993145e`.
- **Diff `d3a497b`..`993145e`:** `docs/PROGRESS_REGISTER.md` only.
- **Off switch:** `ANALYSIS_JOBS_ENABLED = false` in `src/analysis-jobs.js` at `d3a497b`.
- **Checksums:** `verifier/dist/SHA256SUMS` OK for `king-verify.mjs` and `king-verify.html`.
- **Preservation:** check PASS.
- **Reused gate on `d3a497b`** (first run, no retries or skips):
  - Vitest 1,135 of 1,135; Playwright 197 of 197.
  - CI self-test 12 of 12; preservation negatives 16 of 16.
  - Lean: 26 theorems.

**Deploy.**
- The exact SHA `d3a497b` was checked out detached.
- `forge deploy --non-interactive -e development` reported **Deployed, version 4.12.0**.
- Lint reported no issues.
- Forge printed **no installation-upgrade message**, so no upgrade was needed and none was run.
- The branch was then restored to `993145e`.

What the deploy added:
- one consumer (`analysis-job-consumer` on queue `teamguard-analysis-jobs`);
- one function (`analysis-job-worker`).

What did not change: scopes, egress, memory (256 MB) and runtime. There is no scheduled trigger. Jobs stay off.

## 2. Hosted acceptance (Development 4.12.0, site one-atlas-iytd, project TGEXEC)

Every check below ran on the deployed app in a real browser session, signed in as the user's own account. No Jira, Confluence or governance-storage writes were made. The only edits were entered assumptions in TeamGuard's own editor; these are unsaved scenario values, not Jira writes.

| Check | Result | Evidence |
|---|---|---|
| Existing Jira analysis | **Pass.** Seed 314159: P50 = P80 = P95 = 6.0 days. CPM 6.00 business days. Critical path TGEXEC-1 → TGEXEC-2 → TGEXEC-4. Point-estimate warning shown. Identical to 4.11.0. | `01-live-analysis-unchanged.jpg` |
| Mathematical receipt compatibility | **Pass.** Receipt created: schema 1.0.0, engine `king-quant-3b.1.0.1`, SHA `218b6234…e067a`. Verified on the host (`phase3bMode: receipt`, state `complete` in the logs). | logs 09:47:40 |
| On-open revalidation, unchanged evidence | **Pass.** Pasting the receipt into Decision Replay checked it at once: "Checked on open: still current … Checked 2026-12-19 09:48 UTC … Nothing was stored." This took two receipt calls (09:48:02 and 09:48:03), as designed. | `02-revalidation-on-open-current.jpg` |
| Stale evidence invalidates recommendations | **Pass.** TGEXEC-2 was given an entered assumption of 3/4/6 days. That run gave P50 7.22, P80 7.85, P95 8.41 days, and its receipt was pasted. Result: "Checked on open: stale — Do not use the saved forecast, or any recommendation or plan built on it, until it is calculated again. • Entered assumptions changed". The detail line read "TGEXEC-2: 3/4/6 to 3 days". | `03-revalidation-on-open-stale.jpg` |
| War Room | **Pass.** "Run decision challenge": challenge complete, robust eligible plan found. 19 scenarios evaluated, 0 skipped. 4 of 4 nominally eligible plans evaluated (complete search). Policy `king-acceptance.all-mandatory.1.0.0`. Decision intelligence before it: "Proceed as planned", 100% against 80% required, robustness 12 of 12 stresses (`intelligence_run` complete in 1,417 ms). | `04-war-room-challenge.jpg` |
| Digital Twin | **Partial.** The panel renders on the host: "How did this decision change over time?", "Evidence files (up to 12)", "Offline, nothing stored". **Opening files was not exercised on the host.** The file input is inside the Custom UI iframe, which the browser tool cannot address, and clicking it opens a native picker. The twin source is byte-identical between `af73e74` and `d3a497b`, and its local tests passed in the reused gate. This is not reported as a full hosted pass. | `02`/`03` (panel below Replay) |
| Disabled job entry points fail closed | **Not directly invoked on the host.** No page calls the five job resolver functions, and the iframe cannot be scripted, so no hosted call was made. Covered instead by: (a) 19 local tests of the same `src/analysis-jobs.js` that was deployed, each disabled call refusing with `JOBS_DISABLED` before any Jira or storage access; (b) hosted logs showing no job events. | logs |
| Disabled worker does no Jira or storage work | **Pass, as far as logs can show.** In the logs since the deploy: 0 `analysis_job_*` or `job_page_read` events, and 0 worker invocations. Nothing is ever queued while jobs are off, so the worker has had nothing to run. The local tests show that an event delivered while disabled is ignored before any store or Jira call. | logs |
| Application logs | **Pass.** 12 log lines since the deploy, all `INFO`, **0 errors**: 9 `decision_analysis`, 1 `intelligence_run`, 1 `issue_page_read`, 1 `project_discovery`. `decision_analysis` latency 317–1,417 ms. | `forge logs -e development --since 45m` |
| Browser console | **No app errors.** The only 2 errors were Atlassian Statsig telemetry network failures (`xp.atlassian.com`), which come from Jira's own frontend, not from TeamGuard. | console |

**Release-blocking regressions: none.** Rollback was not needed.

## 3. Priority security finding: `--require-signature` trust semantics

### What happens

Reproduced with `verifier/dist/king-verify.mjs` (SHA-256 pinned, unchanged) and `--trust verifier/samples/trust-store-sample.json`:

| Sample | Flag | Exit | Verdict | Authenticity |
|---|---|---:|---|---|
| `passport-signed` | none / `--require-signature` | 0 / 0 | ACCEPTED_WITH_LIMITS | TRUSTED_SIGNER_VERIFIED |
| `passport-signed-by-untrusted-key` | none / `--require-signature` | **0 / 0** | **ACCEPTED_WITH_LIMITS** | SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED |
| `passport-forged-signed-by-untrusted-key` | none / `--require-signature` | 1 / 1 | REJECTED | NOT_ESTABLISHED |
| `passport-intelligence` (unsigned) | none / `--require-signature` | 0 / **1** | ACCEPTED / REJECTED | NOT_ESTABLISHED |

### Three distinct properties, and how the code separates them

1. **Cryptographically valid signature.** In `src/pqc/verify.ts`, `checkSignature` sets `cryptographicallyValid = true` after the FIPS 204 verification of the rebuilt statement succeeds.
2. **Trusted signer.** `trust === 'TRUSTED'` only when the key is in the caller's trust store and matches it on algorithm, public key, status, validity window and tenant. A valid signature by any other key gives `KEY_NOT_TRUSTED`, which is a note, not a failure.
3. **Accepted under the required trust policy.** No such policy exists today:
   - `requireSignature` only rejects a **missing** signature.
   - `checkSignatureComponent` (`src/passport/verify.ts`) marks `KEY_NOT_TRUSTED` as status `NOT_ESTABLISHED`.
   - `finish()` counts only `FAILED`, `VIOLATION`, `MISSING` and `NOT_VERIFIED`, so `NOT_ESTABLISHED` does not lower the verdict.
   - The verdict stays `ACCEPTED_WITH_LIMITS`, and the exit code is 0.

The help text describes this narrow meaning ("Reject a passport that carries no signature"), so the verifier does what it says. The risk is that a reader, or an automated gate, takes "require signature" to mean "require a trusted signature". **Anyone can produce a passport that passes such a gate by signing it with their own key.**

### Affected verification paths

| Path | Code | Human-readable output | Machine verdict |
|---|---|---|---|
| CLI | `verifier/src/cli.ts` → `dist/king-verify.mjs` | "Authenticity: NOT ESTABLISHED (… no trust store vouches …)" (correct) | **exit 0, ACCEPTED_WITH_LIMITS**: unsafe if gated on exit code |
| Standalone browser verifier | `verifier/src/browser.ts` → `dist/king-verify.html` ("require signature" checkbox) | Authenticity shown as not established (correct) | Verdict ACCEPTED_WITH_LIMITS |
| In-app Passport verification (Trust Center, Decision Passport) | `static/main-custom-ui/src/lib/passportRuntime.ts` → `src/passport/verify.ts` | `DecisionPassport.tsx`: "Not established. The … signature is valid for the key in the file…" (correct) | Verdict ACCEPTED_WITH_LIMITS |
| Passport tamper lab | `PassportTamperLab.tsx`, `src/pqc/attacks.ts` (`sig-strip` uses `requireSignature`) | — | Covers stripping only, not an untrusted signer under the policy |
| CI gate | `tools/ci/verify-passport.sh` | — | **Already safe:** requires `summary.authenticity === 'TRUSTED_SIGNER_VERIFIED'` and `evidenceIntegrity === 'INTACT'`. Re-checked today: trusted sample exit 0, untrusted-key sample exit 1, unsigned sample exit 1. |

**Not affected:** ML-DSA verification, SHA-256, digests, audit chain, the receipt verifier and the Lean manifest. Every forged, altered or tampered sample is still rejected.

### Proposed correction (prepared, not applied; the verifier is preservation-locked)

A narrow change, compatible with existing behaviour:

1. **New policy field `requireTrustedSigner`** in `SignaturePolicy` (`src/pqc/verify.ts`), default `false`. In `checkSignatureComponent`, when it is set and `result.trust !== 'TRUSTED'`, fail the component with the new code `SIGNER_NOT_TRUSTED`. The explanation would read: "The signature is valid, but its key is not in the trust store you gave for this tenant. The required trust policy is not met." The verdict becomes REJECTED and the exit code 1.
   - **Fail-closed rule:** `requireTrustedSigner` implies `requireSignature`. Without a trust store it always rejects, with the message "a trusted signer cannot be established without --trust".
2. **CLI flag `--require-trusted-signer`.**
   - `--require-signature` keeps its documented meaning. Its help line gains: "It does not require that the signer is trusted; use --require-trusted-signer."
   - When `--require-signature` is used with `--trust` and the signer is not trusted, the text output prints a warning line.
   - **Exit codes are unchanged** for every existing flag combination, so existing pipelines see no new failures.
3. **Browser verifier:** a second checkbox, "Require a signer from my trust store", wired to the same field.
4. **In-app Passport verification:** `SignatureSettings` gains `requireTrustedSigner`. A checkbox is enabled only when a trust store is pasted. `NO_SIGNATURE_SETTINGS` keeps it `false`.
5. **CI:** `verify-passport.sh` would add `--require-trusted-signer` and **keep** its own `TRUSTED_SIGNER_VERIFIED` check as a second, independent check.
6. **No change** to ML-DSA (`@noble/post-quantum`, pinned), SHA-256, statement building, trust-store parsing or any other component.

**Targeted security tests to add:**
- untrusted key with the new policy: rejected, exit 1, code `SIGNER_NOT_TRUSTED`;
- trusted key: accepted;
- revoked key, retired key past its date, wrong tenant, algorithm downgrade, substituted key: each still rejected with its existing code;
- the new policy without a trust store: rejected;
- the new policy with a stripped signature: `SIGNATURE_REQUIRED`;
- `--require-signature` alone with an untrusted key: still exit 0, now with the warning line (compatibility test);
- the same three outcomes in the browser and in-app paths, through the shared `verify.ts`;
- a new tamper-lab attack `sig-untrusted-required`;
- CI self-test: the new flag combination.

**What applying it requires (separate approval):**
- edits to preservation-locked `src/pqc/verify.ts`, `src/passport/verify.ts`, `verifier/src/cli.ts` and `verifier/src/browser.ts`;
- `npm run build:verifier`, which changes both `verifier/dist` files;
- new `SHA256SUMS`;
- a preservation exception for exactly those digests;
- one full regression;
- a Development deploy for the in-app checkbox.

**Severity:** medium.
- The human-readable output is already correct, and the shipped CI gate is already safe.
- The risk is limited to third-party automation that relies only on the exit code with `--require-signature`.

**Interim guidance (no code change):** gate on `summary.authenticity === "TRUSTED_SIGNER_VERIFIED"`, as `tools/ci/verify-passport.sh` does.

## 4. Smallest safe hosted activation candidate (prepared only)

Nothing below has been built, enabled or run.

### 4.1 Code changes (candidate "4.13.0-activation")

1. **Scoped switch instead of a global flip.** `ANALYSIS_JOBS_ENABLED` would become `process.env.TEAMGUARD_ANALYSIS_JOBS === 'on'`, still defaulting to off. The variable would be set only in Development (`forge variables set -e development`), so other environments stay off even if the same code is deployed there.
   - Turning it off is unchanged: unset the variable and redeploy.
   - Calls refuse at once, and queued events are ignored.
2. **Bounded key range for the 1,000-issue benchmark.** `readJobPage` would gain an optional range that adds `AND issuekey >= X AND issuekey <= Y` to the user's JQL.
   - The range is stored in the job record and shown in the result.
   - A link to an issue outside the range stays an `unresolvedEndpoint`. The run is then honestly labelled `partial`, never `complete`.
3. **Job UI** (design below), which is what drives `advance`.
4. **No other change:**
   - no scope, egress or memory change, and no trigger;
   - the worker never reads Jira;
   - `asUser()` is never called from the consumer.

### 4.2 Job UI design (by design only, not built)

A new panel in Decision Lab, "Large release (background analysis)", inside the existing Custom UI frontend.

- **Off:** "Background analysis is off on this site." No buttons are shown.
- **Start:**
  - project picker limited to projects the user can open (checked with `requireProjects`, as the user);
  - optional key range;
  - shows the deadline (15 min);
  - shows "Graph computation only: CPM and 1,000 seeded draws. Recovery, robustness and information value stay limited to 100 issues."
- **Progress:**
  - pages read, issues accepted and time used against the deadline;
  - a "Read next page" loop driven from the browser, as the user, one `advance` call at a time with no parallel calls;
  - a visible Cancel button.
- **States** use the server's names: `acquiring`, `sealed`, `complete`, `partial`, `exceeds-supported-limit`, `cancelled`, `failed`, `expired`. Each has one sentence of meaning, and errors are shown verbatim from `jobErrorResponse`.
- **Result:**
  - P50/P80/P95, critical path and snapshot digest;
  - gaps (retrieval gap, unresolved endpoints, boundary edges) listed before the numbers;
  - `partial` withholds any recommendation;
  - a "Check again" button calls `readAnalysisJobResult` with `revalidate: true`.
- **Storage:**
  - the job id is kept in component state only, never in localStorage;
  - after a reload, status is found through `getAnalysisJobStatus` for the user's own active job (one per user, enforced on the server).
- **Tests to write with it:**
  - unit tests for each state;
  - e2e tests: disabled, a happy path on the mock bridge, cancel, partial, expired;
  - accessibility: the progress region uses `role=status`, Cancel stays reachable by keyboard.

### 4.3 Bounded read-only benchmarks (run only after separate approval)

Uses the existing procedure in `ACTIVATION_ROUND.md` (Stage C), with these exact selections:

| Size | Selection | Expected |
|---|---|---|
| 200 | FAC, `issuekey` range of the first 200 keys | `complete` if no link leaves the range, otherwise `partial` with its endpoints listed |
| ~500 | FAC + INV (557) | `complete` or `partial` by their links. The two projects are read whole. |
| 1,000 | ITS, `issuekey` range giving 1,000 issues | Probably `partial` (ITS links outside the range). Measures graph computation at the engine's 1,000-node limit. |

**Bounds:**
- three runs per size, run one after another, never in parallel;
- read-only Jira searches as the user;
- no Jira writes and no issue creation;
- TGEXEC is not used.

**Stop immediately** if any of these happens:
- a call exceeds 50% of its limit;
- the platform-reported memory exceeds 200 MB of 256 MB (local peak was 185 MB);
- a 429 is not recovered within the budget;
- any write happens other than job keys.

**Nothing is retried to make a run pass.** If 1,000 exceeds the memory stop, the supported job size stays below it; memory is not increased.

### 4.4 Permissions, completeness, quotas, cancellation, cleanup

- **Permissions:**
  - Every Jira read is `asUser()` in the resolver call the user makes. The worker only analyses sealed data and never reads Jira.
  - Projects are re-checked with `requireProjects` on every `advance`.
  - Jobs are keyed by site plus account, so another user's job is not readable.
- **Dependency completeness:**
  - Links to selected-but-missing issues become `unresolvedEndpoints` and force `partial`.
  - Links to other projects become `boundaryEdges`.
  - **Limitation:** Jira omits links to issues the user cannot browse. A hidden blocker therefore cannot be detected from link data. The result must say "complete for the issues your account can see".
- **Storage:**
  - about 861 KB per 1,000-issue job (result 631 KB in 4 parts plus snapshot chunks);
  - one active job per user;
  - a result is capped at 16 parts (3.2 MiB) and is otherwise refused (`RESULT_TOO_LARGE`), never stored in part;
  - results are deleted after 24 h, and unfinished jobs expire after 15 minutes.
  - **Gap:** there is no site-wide cap on concurrent jobs. The proposal is a site cap of 3 active jobs, keyed on the existing `jobs-active:` prefix count.
  - Atlassian's per-installation KVS quota has not been checked on the host; read it from the Forge documentation before activation.
- **Memory:** 185 MB local peak at 1,000 issues; this is the main risk, and the 200 MB stop rule above applies.
- **Cancellation:** `cancelAnalysisJob` deletes snapshot chunks and result parts in transactions of at most 25 operations, and status then reads `cancelled`. Tested locally; on the host this is check 4 of the Stage C procedure.
- **Cleanup:** `sweepOrphans` (at most 500 keys per call, site prefix only) is run by hand after the benchmarks. There is no scheduled trigger, per the directive.

### 4.5 Approvals needed, in order

1. **Security correction:** apply the Section 3 change to the preservation-locked verifier, with a preservation exception, rebuild of the verifier bundle only (no ML-DSA or SHA-256 rebuild), and one regression.
2. **Activation candidate:** build 4.1 and 4.2 locally, run one regression, stop.
3. **Development deploy** of that candidate with the variable unset (still off), followed by hosted acceptance.
4. **Set the variable in Development** and run the 4.3 benchmarks, then turn it off again.
