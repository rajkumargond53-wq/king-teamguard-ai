# Advanced architecture: feasibility and design — 2026-12-17

**Assessment only. No engine described here was built.** Facts are marked as *measured* (on this machine), *documented* (source linked) or *not verified*.

## Summary

| Topic | What exists today | Recommendation |
| --- | --- | --- |
| Symbolic Policy Engine | `evaluatePolicy`, `decide`, `plan-rules.ts` | **Build first**, in TypeScript |
| Proof-Carrying Decisions | Receipts that the server recomputes; a lower-bound certificate | **Build second**, as a bundle of existing evidence |
| Adversarial Decision Testing | Five assumption-based shocks; Tamper Lab | **Build third**: find the smallest change that flips a verdict |
| Counterfactual Intelligence | What-if, sensitivity, recovery search | **Extend** with the same search. Do not call it causal |
| Decision Digital Twin | Replay, outcome comparison, remaining-work forecast | **Later**. Needs approval for storage |
| ML-DSA signatures | SHA-256 only, nothing is signed | **Possible**, after a Forge check and a key design |
| Neuro-Symbolic Intelligence | Rovo explains results that the engine calculates | **Keep the split**, add checks. No new model |
| Z3 | Nothing | **Not now.** Use it in development tests first, if at all |
| Quantum-inspired optimization | Bounded exact simulation of combinations | **Do not build.** No problem here needs it |

## Platform limits that decide the design

| Limit | Value | Source |
| --- | --- | --- |
| Resolver run time | 25 s | [documented](https://developer.atlassian.com/platform/forge/limits-invocation/) |
| Async events and scheduled triggers | up to 900 s | same page |
| Memory | 256 MB set here; 1,024 MB maximum | [documented](https://developer.atlassian.com/platform/forge/manifest-reference/) |
| Request from the page / answer to it | 500 KB / 5 MB | limits page above |
| Secret value | 128 KiB | [documented](https://developer.atlassian.com/platform/forge/runtime-reference/storage-api-secret/) |
| WebAssembly and worker threads in a function | The runtime page does not mention them | [runtime page](https://developer.atlassian.com/platform/forge/function-reference/nodejs-runtime/); *not verified* |
| WebAssembly in the page | `wasm-unsafe-eval` is not in the listed script options; `unsafe-eval` is | [permissions page](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/) |
| Cross-origin isolation for browser threads | Not mentioned | same page; *not verified* |

A function environment can be [reused for another tenant](https://developer.atlassian.com/platform/forge/function-reference/nodejs-runtime/). So no engine may keep tenant data, keys or solver state in module-level variables.

Recovery already takes 4.5–7.7 s of the 25 s on Forge. A new engine must run in its own call and must have its own time limit.

## 1. Symbolic Policy Engine

**Today:** three separate rule sets, each written as code: `evaluatePolicy` in `phase4a.ts`, `decide` in `verdict.ts`, and `planApprovalProblem` in `plan-rules.ts`. They give reasons as sentences, not as rule identifiers.

**Design:** describe each rule as data: an identifier, a fact, a comparison, a limit and an outcome. One small TypeScript evaluator returns the outcome and the identifier of every rule that decided it. Missing facts stay a third value, "unknown", and never count as a pass.

**Useful checks without a solver:** every rule compares one fact with a limit, or tests a flag. The limits cut each number line into a few ranges. Testing one value per range, each limit itself and "unknown" covers all cases of such a policy. That can find unreachable rules, contradictions, gaps and the cases where two policy versions differ. It stops being complete if rules start to combine facts by arithmetic.

**Compatibility:** run the new evaluator beside the old functions and require the same outcome and reasons in every range before it replaces anything. Keep existing versions and digests.

**Cost and risk:** small. No dependency, permission or storage change. Editable policies for a whole site would need storage, and therefore approval.

## 2. Z3 formal constraint verification

- **Licence:** MIT. **Size:** version 5.5.0 unpacks to 41 MB (*measured from the npm registry, not installed*). The source of this app is under 1 MB.
- **Threads:** the 5.2.0 [README](https://unpkg.com/z3-solver@5.2.0/README.md) says it needs threads and SharedArrayBuffer. A single-threaded build is in the Z3 repository; whether npm ships it is *not verified*.
- **In a Forge function:** loading, start time and memory within 256 MB are all *not verified*.
- **In the page:** the script options and the missing isolation headers make it unlikely without weaker page security.
- **Need:** the present constraints are longest paths and simple limits. `certifyFeasibility` already solves the first exactly, in linear time, and section 1 covers the second.

**Decision:** do not ship it. It could run as a development dependency that compares our evaluator with Z3 on generated policies. Reconsider it when a real requirement combines limited people, either/or choices and dates. A time-out or "unknown" from the solver must never count as a pass.

**Honest wording:** "These constraints cannot all hold, given these inputs." Never "the release is proven safe".

## 3. Neuro-Symbolic Decision Intelligence

**Today:** Rovo is the language part and the engine is the symbolic part. The engine decides and Rovo explains. The wrong omitted count in 3.18.0 shows why that split matters: the model did arithmetic that the engine should have done.

**Design:**

1. The engine gives ready sentences and identifiers. `coverage.statement` in this branch is the first one.
2. A person's free text may become a *proposed* assumption or rule. It must pass the existing strict parsers and the person must confirm it before it is used.
3. Test a fixed set of questions after each deployment and compare every number in the answer with the returned data.

**Limit:** TeamGuard cannot check a Rovo answer before the user sees it. No wording may promise that Rovo is always right.

## 4. Proof-Carrying Decisions

**Today:** `createMathReceipt` and `verifyMathReceipt` recompute the forecast from its inputs. `certifyFeasibility` can show that a date is impossible, but only from minimum durations that a person guarantees. The recovery search, the overlap gate and the verdict have versions or digests, but the receipt does not cover them.

**Design:** a new `DecisionProof` beside the unchanged receipt. It holds the receipt hash, the search and gate digests, the policy with its rule results, the verdict, and the recorded overlap reasons. The verifier recomputes each step and names the first one that fails. The decision pack can carry it as one more file.

**Limits to respect:** receipts are capped at 512 KB, and the page can send at most 500 KB in one request. So the proof must hold references and small inputs, not every simulated plan. Full verification repeats the recovery search, which takes 4.5–7.7 s on Forge today.

**Honest wording:** "The same inputs give the same decision." It does not show that the Jira data is true, or that the model fits reality.

## 5. Post-quantum ML-DSA signatures

**Measured with Node 24.24.0 and OpenSSL 4.1.1, on this machine:**

| | Signature | Public key (SPKI) | Sign | Verify |
| --- | --- | --- | --- | --- |
| ML-DSA-44 | 2,420 bytes | 1,334 bytes | 0.23 ms | 0.07 ms |
| ML-DSA-65 | 3,309 bytes | 1,974 bytes | 0.34 ms | 0.10 ms |
| ML-DSA-87 | 4,627 bytes | 2,614 bytes | 0.49 ms | 0.16 ms |

A changed message was refused in every case. This needs no library. Forge's Node 24 may be built with a different OpenSSL, so support there is *not verified*. One read-only check on development would settle it. `@noble/post-quantum` 0.8.0 (MIT, 0.9 MB unpacked) is a fallback in plain JavaScript; an independent audit of it is *not verified*.

**What a signature adds:** it shows that this installation issued a file. A hash alone does not, because anyone can calculate a new one. It does not prove who approved something, or that the data is true. The app holds the key, so anyone who can change the app can also sign.

**Key design:**

- One key per installation, made on the server and kept with `kvs.setSecret`. Forge keeps app storage separate per installation. The present `storage:app` scope should be enough; *check this before building*.
- Never log the key, return it to the page or keep it in module-level variables.
- Each signature names its algorithm, key identifier and format version. Keep old public keys after a rotation so that old files can still be checked.
- Give the public key to the checking party by a separate route. A key inside the signed file proves nothing.
- Decide in advance what a lost key and a reinstallation mean.

Use ML-DSA-65 unless a customer rule asks for another level. A second, classical signature such as Ed25519 reduces reliance on one newer algorithm. Creating a key writes to app storage, so it needs approval.

**Honest wording:** "Signed with ML-DSA, a standard designed to resist known quantum attacks." Never "quantum-proof" or "immune".

## 6. Counterfactual Intelligence

**Today:** sensitivity, What-if, single changes and combinations all compare plans on the same random draws. That is already a sound way to compare *within the model*.

**Design:** answer "what is the least that would have to change?" With fixed draws, a longer task can never finish the release sooner. So the chance of meeting the date moves in one direction, and halving the interval finds the turning point in about ten simulations. Report it as a range, because 1,000 runs leave a sampling error.

**Limit:** this is not cause and effect. Jira data does not show what would have happened otherwise, and real causal claims would need a different study design.

## 7. Decision Digital Twin

**Today:** the parts exist. Replay compares two receipts, outcome comparison sets the real finish beside an old forecast, and the remaining-work forecast starts from today's state.

**Design:** a timeline of linked snapshots of one decision: forecast, choice, approval, new forecast, outcome. Start with receipts that the user opens from files. This needs no storage.

**Built (Decision Digital Twin 1.0.0, local):** the file-based timeline described here, with receipts, Passports, certificates and an optional observed outcome. See `docs/PROJECT_SUPERINTELLIGENCE.md`. Stored snapshots and scheduled updates are still not built.

**Later, with approval:** stored snapshots need a retention time, a size limit per site, deletion, and a check of Jira permissions at each reading, since a stored snapshot could otherwise show issues that the reader may not see. Scheduled updates would run without a user and need a separate security review.

**Honest wording:** it is a model of the plan and not a live copy of the team.

## 8. Adversarial Decision Testing

**Today:** `analyzeChaos` tests five shocks that a person describes. The Tamper Lab changes copies of a receipt.

**Design:** search for weak points with the turning-point method from section 6:

- the smallest delay of each critical task that changes the verdict;
- the smallest pair of delays, limited to the few most critical tasks;
- other seeds near a limit, to show a verdict that sampling alone could flip;
- missing or old evidence, which must always lead to "insufficient evidence".

**Cost:** ten simulations for each of eight tasks is about 80. A recovery search of 46 plans takes 4.5–7.7 s on Forge, so 80 could take roughly 8–13 s (*estimate*). It needs its own call, a time limit and a clear "not finished" state.

**Limit:** finding no weak point within the limits does not show that there is none.

## 9. Quantum-inspired optimization

**Today:** at most six changes enter the combination search. Six changes have 64 subsets in all. The limit is the time for each simulation, not the number of choices.

**Decision:** do not build it. Simulated annealing and similar methods are for far larger search spaces, give no guarantee of the best answer and would make results harder to repeat. If the pool grows, first try exact branch and bound, because the model gives usable bounds. Consider a heuristic only if a recorded benchmark shows that exact search cannot finish, and then label its result "best found". There is no quantum computing here in any case.

`glpk.js` is a possible exact solver but has a GPL-3.0 licence, which does not suit a commercial app without legal advice.

## Rules for every future step

- Keep old receipts, digests and algorithm versions valid. New output gets a new version.
- No Python service, Docker, eBPF, outside infrastructure or new scope. None of the recommended steps needs one.
- No tenant data in module-level variables. Read Jira with the user's own permissions.
- Every engine has a time limit, and an unfinished result is never shown as a pass.

## Roadmap

| Step | Work | Enter when | Finished when | Needs approval |
| --- | --- | --- | --- | --- |
| 0 | Accept this branch on development; compare 256, 512 and 1,024 MB; read the OpenSSL version on Forge | Now | Times and versions recorded | Deployment and memory setting |
| 1 | Rules as data, with range checks | Step 0 | Same outcomes as the old code in every range | Deployment |
| 2 | `DecisionProof` and its verifier | Step 1 | Each altered step is named; old receipts still pass | Deployment |
| 3 | Turning points and adversarial search | Step 0 | Exact match with full search on small cases; within the time limit on Forge | Deployment |
| 4 | ML-DSA signatures | Step 2, and Forge support confirmed | Rotation, lost key and reinstall tested; outside review of the key design | Storage write and deployment |
| 5 | Timeline from files | Step 2 | Works without storage | Deployment |
| 6 | Stored timeline | A customer needs it | Retention, deletion and permission tests pass | Storage design and security review |
| – | Z3, quantum-inspired search | Only if the conditions in sections 2 and 9 are met | – | Separate decision |

Two open items are not solved by any of these steps: real forecast accuracy needs real finished releases, and live two-administrator approval needs a second administrator.
