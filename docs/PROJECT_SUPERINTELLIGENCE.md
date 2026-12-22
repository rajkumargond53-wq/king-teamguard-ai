# Additive decision assurance

## Preservation boundary

The rollback tag `phase-superintelligence-base-4482e5b` retains the original branch HEAD. `phase-superintelligence-graph-checkpoint` retains the previously uncommitted Graph pilot, generated offline artifacts and hosted MCP evidence. All prior work was preserved before competitive additions. The machine-readable [inventory](preservation/feature-inventory.json) identifies 194 existing production sources, public exports, manifest contracts, versions, signature support and 26 published theorem records. Its check pins existing mathematical, policy, governance, cryptographic and solver semantics. An export/source inventory supplements regression tests and cannot prove every UI behavior.

## Robust mathematical layer

`src/quant/decision-assurance.ts` reuses `intel-kernel.ts`, policy judging and `intel-robust.ts`. Historical engines and receipts retain their semantics. The algorithm is `king-decision-assurance.1.2.1`. Version 1.0.0 stopped the whole scenario loop when one plan could not be carried out under one stress and blamed a size bound. Version 1.1.0 evaluates every scenario, removes such plans from the robust action set and names them. Version 1.0.0 was never deployed or exported. Version 1.2.0 (decision D2) keeps the required chance in every mandatory scenario and adds explicit classes. A plan is ROBUST_ELIGIBLE when it meets every limit nominally and in every mandatory scenario and can be carried out in every tested scenario. Otherwise it is NOMINALLY_ELIGIBLE, shown for analysis and human review only. With no ROBUST_ELIGIBLE plan the decision is ABSTAIN, with the blocking mandatory scenarios and the evidence a robust recommendation would need. A declared acceptance policy names mandatory and diagnostic scenarios; the shipped policy `king-acceptance.all-mandatory.1.0.0` keeps all of them mandatory, and certificates support only that policy. The silent 12-plan cap is gone: every nominally eligible plan of the bounded enumeration (at most 93 plans) is evaluated, identical realized plans in one scenario reuse one exact evaluation, and the result reports the search and states that global optimality is not established. Versions 1.0.0 and 1.1.0 were never deployed or exported. Version 1.2.1 (finding F1) adds the chance of meeting each plan's own date, after any proposed deadline move, beside the original-date chances; the War Room labels both. It changes no other figure, class or recommendation. Certificates exported as 1.2.0 still verify: the verifier recomputes with 1.2.1 and removes only the added fields before comparing.

Each supported candidate uses 1,000 issue-keyed seeded draws in each common scenario. The original 17 stress definitions are retained. Three explicit composed estimate/capacity/dependency perturbations extend the bounded search. Applicability is declared by existing intervention types. No staffing, financial or capacity facts are inferred.

Loss is nonnegative lateness in business days against the scenario's original deadline capacity. Candidate deadline extensions retain the comparison deadline. Scenario deadline perturbations explicitly change that scenario's capacity. Expected-lateness regret compares each candidate with the best policy-admissible alternative in the same scenario. A scenario with no admissible comparator withholds valuation. Minimax selects the minimum maximum regret within evaluated sets, with documented chance and CVaR tie-breaks. This ordering is a decision rule and establishes no global optimum.

Empirical CVaR at alpha 0.95 integrates the largest 5% probability mass, including fractional mass at the boundary. Equal weight across completed scenarios describes an experimental test design. It supplies no probability distribution over real future scenarios. Forecast probability, simulation uncertainty, evidence quality, robustness and predictive accuracy remain distinct.

Pareto comparisons maximize worst tested chance and retained scope and minimize CVaR, intervention count and requested duration reduction. Unknown costs are not objectives and remain unknown. Eligibility is checked under each scenario before a robust recommendation. Approval requirements remain human or distinct dual review. Twelve admissible candidates, twenty stress definitions and at most 100 issues bound this supplementary analysis. Omitted candidates or scenarios cause partial status and suppress recommendations. A time checkpoint bounds batches without interrupting a single synchronous simulation.

## Decision War Room and Digital Twin

The existing Decision Lab now offers on-demand browser-local challenge of its authorized ADI snapshot. Existing baseline, nominally strongest eligible proposal, minimax-regret proposal and a selected evaluated alternative appear together. Six structured analytical roles explain real results, policy disagreements, evidence limits and abstention. They consume deterministic services and provide no independent external audit claim.

Existing scenario controls retain duration, deadline, dependency and combination editing. Unsupported or unobserved resource assumptions remain explicit requirements. A reproduced stale-result defect was corrected by clearing intelligence and its input when effective decision inputs change. Request generations already prevent older responses from restoring current state. No recommendation enables execution.

## Unified Decision Digital Twin (1.0.0)

`src/quant/decision-twin.ts` builds one timeline of one decision from evidence files that a person opens in the Decision DNA & Trust Center. The files can be math receipts (forecasts), Decision Passports (decision records with approval evidence) and decision assurance certificates (robust challenges). Nothing is stored. Jira is read only if the person asks what happened, and that goes through the existing outcome lookup, which checks the receipt and Jira permissions again on the server.

- Every file is checked by the verifier that already exists for its format. A receipt is recomputed. A Passport must be accepted with intact digests and a recomputed forecast. A certificate is recomputed by the decision assurance engine. A rejected file is listed with its reason and is never used.
- Files are linked only by the digests they carry: a Passport that contains a receipt, and a certificate that names a Passport root.
- Files about different projects are refused as a mixed scope. More than 12 files, a file over 4 MiB or more than 16 MiB in all are refused as a whole, before any file is read.
- Forecasts are put in order of capture time. The existing replay comparison names what changed between two forecasts. A chance is marked as not comparable with the one before it when the deadline or the issues changed.
- For the latest decision record or challenge, the twin says whether it still rests on the latest forecast: current, stale (the replay finds a change), or newer evidence (a certificate is older than the latest forecast).
- An observed outcome joins the twin only when it belongs to a forecast in it.

Limits: the files are checked offline, so the twin does not show who made a file, and it does not check whether the reader may still see the Jira issues in it. The live check stays in Decision replay. The twin is a model built from saved evidence. It is not a live copy of the team, and it does not authorize any change.

## Historical calibration check (1.0.0)

`src/quant/calibration.ts` adds the statistics that the existing backtest lacked for a calibration claim. It reads the cases the backtest already built (point-in-time replay, one case per release) and reuses its scoring for the counts. Nothing is recomputed, read, stored or sent.

- Coverage of P50, P80 and P95: Wilson 95% intervals and an exact two-sided binomial test at the 5% level. A result is "consistent", or the ranges are "too narrow" (real finishes later) or "too wide".
- Brier score at 5, 10 and 20 weekdays: Murphy's decomposition into reliability, resolution and uncertainty over ten fixed bins, the within-bin remainder, and skill against always forecasting the base rate. Skill is undefined when every release had the same answer.
- A reliability table for the 10-weekday question, with an interval for each bin.
- No report below the backtest's existing threshold of 20 scored releases; the threshold is unchanged.

Validation (local, synthetic, labelled as such): reference values from exact fractions; Murphy's identity; a false-alarm rate at P80 of at most about 5% over 400 calibrated synthetic histories; detection of optimistic forecasts in more than 80% of 200 histories; and six mutation checks.

On the bundled generated history, the three history-based methods show no detected miscalibration over 21 releases. "Jira estimates only" is flagged with P80 and P95 ranges too narrow over 24 releases. That is a demonstration of the check, not evidence of real accuracy.

Real calibration is still not established. None of the 27 projects on the Development site has a released version with a release date, so the check is withheld there. Getting real history needs released versions in Jira (a Jira write) or a site that already has them.

## Portable evidence and freshness

`decision-certificate.ts` creates an optional `king-decision-assurance-certificate-1` sidecar with complete input, complete result, algorithm version, optional existing Passport root and canonical SHA-256 digests. Generation and verification recompute the new service. Size, nesting, finite JSON and version limits fail closed. Partial computations cannot be certified. Legacy Passport formats, canonical hashing, ML-DSA algorithms and external trust stores are unchanged.

An offline-capable browser workflow downloads a current certificate and separately verifies external JSON. Its module is portable and uses existing pure mathematics and hashing without network or keys. A separate offline CLI and self-contained browser verifier under `verifier/assurance/` replay this sidecar. Their build and checksums reuse the existing bundler and mathematical modules. The historical Passport CLI and browser distribution retain their formats. Actual Chrome/Safari file acceptance remains a release gate. The sidecar is unsigned. Mathematical replay establishes reproducibility within the model, without authenticating Jira evidence, signers or execution authority.

Freshness comparison requires independently authorized fresh input. It distinguishes insufficient evidence, changed policy, recomputation and current modeled inputs. Timestamp-only refresh is harmless only when the existing calendar yields the same deadline capacity. Cross-day or exact-cutoff changes invalidate results. Existing receipt drift remains the hosted read-only refresh mechanism. Signature and receipt authenticity checks retain their existing separate paths.

## Formal correspondence

All original 26 published kernel-checked model theorems remain. The separate experimental Lean extension imports the existing typed policy model and proves four guards covering nominal/scenario eligibility and partial/stale abstention. Its pinned replay inspects axioms and rejects two negative proofs. These model lemmas are separate from the published manifest. TypeScript differential and oracle tests establish tested correspondence only. The freshness Boolean in the model assumes its caller has performed valid freshness checks. Parser correctness, actual Jira permissions and real-world forecast accuracy remain unproven assumptions.

## Existing and conditional work

| Directive area | Evidence and status |
| --- | --- |
| Connected intelligence | Existing MCP/Rovo services preserved. Graph pilot deployment and hosted outcomes are recorded in the progress register. Repository, PR, commit, CI, deployment and Confluence adapters remain unactivated pending separate object scopes and authorization. Similar names never establish links. |
| Calibration | Existing `backtest.ts`, `history.ts` and historical replay retained, plus the calibration check (`calibration.ts`: Wilson intervals, exact binomial tests, Brier decomposition, reliability table). Five releases are required for scoring and twenty for calibration reporting. No real historical calibration superiority is established. Bayesian/hybrid model upgrades are deferred until defensible observations and priors exist. |
| Information acquisition | Existing action-specific EVPI/EVPPI, policy constraints, common draws and insufficient-evidence states retained. War Room evidence role requests verification. New observation-specific EVSI and investigation cost models are unimplemented. |
| Developer gate | Existing ten read-only MCP tools support pre-change forecast, impact, policy, stress, information value and receipt/drift checks. Robust sidecars are locally available through Decision Lab, with new native exposure pending a compatible contract and hosted approval. |
| Judge workflow | Existing Quick Start, Crisis Lab, Tamper Lab, themes, charts, accessible controls and mobile experience retained. The new challenge table uses scrolling and progressive disclosure. Existing Confluence preview remains unchanged. |
| Quantum-inspired research | No verified existing quantum optimization found. A QUBO/annealing upgrade has no measured advantage and is deferred outside the release path. ML-DSA remains independent and preserved. |
| Performance | Local synthetic benchmark evidence is preserved under `preservation/evidence`. The 200-node new-analysis request is refused before simulation, preserving the 100-issue ceiling. Hosted performance of competitive additions is unverified. |

## Security and release

All additions are read-only. Only the two approved Graph scopes may be added. Node 24 ARM64, 256 MB and no declared external egress are retained. Graph registration and consent use Atlassian's documented workflow. Competitive deployment requires separate approval.

A developer can reproduce the new gate using `node docs/preservation/check.mjs`, `node docs/preservation/test.mjs`, the full UI Vitest and Playwright scripts, `sh formal-assurance/verify.sh`, the experimental proof replay, UI typecheck/build, Forge development lint, and npm audits for root/UI/PQC/Z3. Regression evidence and initial failures are recorded in the progress register.

Recovery redeploys an explicitly selected Graph or original MCP source after reviewing version and installation compatibility. Returning from Graph major 4 to an older major 3 may require installation/version administration and is not an automatic rollback. Never overwrite audit history or revert Jira as part of source recovery. No competitive source has been deployed.

The submission target is 22 December 2026 at 18:00 IST. The release backlog remains binding, including positive hosted EVPI/EVPPI, all applicable stresses, over-limit and budget refusals, denied-user/cross-tenant tests, missing estimates, Passport download and signed-sample timestamp defects, Z3 wording, signature test load sensitivity, independent security review, real calibration, fresh-site install, independent dual approval and production execution safety. These additions do not close those gates.
