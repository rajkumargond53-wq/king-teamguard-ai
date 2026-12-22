# Phase 4A Decision Intelligence

Version: `king-phase4a.1.1.0`
Status: implemented locally; not deployed.  
Baseline: `411e571fed8e3d0e5d0fd092f89592bac85ba3f4`.

## Trust boundary and execution model

Phase 4A runs in a DOM-free TypeScript module that uses the existing normalized decision graph and the same issue-keyed Mulberry32 samples as Phase 3B. The resolver verifies project access with `api.asUser()`, retrieves one bounded Jira snapshot using the existing `read:jira-work` scope, and sends no additional Jira requests for optimization. Phase 4A makes no Jira writes. Its proposals are advisory and cannot execute. The module has no storage, network, AI or UI dependency.

Inputs are versioned and structured. The resolver caps the request at 64 KiB, permits at most 12 interventions, checks every referenced issue against the current authorized retrieval and ignores client-provided retrieval state in favor of the server result. Partial retrieval, cycles, external blocking endpoints, missing durations, malformed duration distributions and unclassified scope block full analysis. Every issue must be explicitly classified as mandatory, optional or unclassified. Scope deferral computes downstream dependency closure and rejects any closure containing mandatory/unclassified work or removing the entire scope.

## Pareto decision optimizer

The baseline and user-supplied interventions are evaluated dynamically from the authorized graph. Explicitly classified optional Jira issues seed a bounded set of generated scope-deferral proposals, including downstream closure; other interventions remain explicit assumptions. Supported proposals are:

- Defer explicitly optional scope, including downstream dependency closure.
- Reduce explicit duration quantiles by a stated number of business days.
- Propose removing a verified blocking edge from the modeled graph; this does not change Jira.
- Extend a supplied deadline by an explicit number of business days.
- Reallocate explicitly evidenced capacity to a named issue, bounded by the stated available capacity.

Each accepted plan gets exactly 1,000 runs. Samples are keyed by seed, issue key and run number; unaffected issues therefore share common random numbers between alternatives. Outputs include expected completion, nearest-rank P50/P80/P95, original and adjusted deadline probabilities, scope retention, overtime, cost when supplied, issue keys/IDs, violations, advisory policy outcome and the baseline distribution. Invalid proposal candidates are listed as skipped; time exhaustion yields `partial`, evaluated and skipped candidate counts, and no claim that the bounded frontier is exhaustive.

The Pareto frontier compares deadline success, scope retention, expected duration, overtime and evidenced cost. When no plan in a comparison set has cost evidence, the frontier is conditional on the other objectives. In a mixed set, missing cost prevents establishing dominance for a pair that includes an unknown cost. An explicit zero cost is a known value. The policy-admissible frontier is ranked separately after removing denied and evidence-insufficient plans. A cost cap requires known cost. Human and dual approval requirements remain attached to the conditional recommendation. Incomplete searches limit recommendations to the evaluated plans.

The weighted ranking uses explicit deadline and scope weights in `[0,1]` with sum at most one. The remaining weight is assigned to duration normalized separately over each bounded frontier. When the deadline is absent, the score uses scope and duration. A single-candidate normalization uses a neutral duration score.

Story points are never converted into time. Duration changes, capacity and cost are explicitly labeled user assumptions. A supplied cost impact must include a bounded amount, ISO 4217 three-letter currency, rationale and `explicit-user-input` provenance. Monetary utility is only used when an explicit cost utility unit is provided.

## EVPI and EVPPI

For alternative `a`, simulation draw `i`, and supplied utility inputs, Phase 4A computes:

`U(a,i) = deadlineSuccessUtility × 1[completion_(a,i) ≤ deadline_a] - completionDayPenalty × completion_(a,i) + retainedIssueUtility × retainedIssues_a - costUtilityUnit × cost_a`.

The resolver uses each plan's own completion vector and deadline from the optimizer. Vectors keep the original run order, so every plan faces the same issue-keyed random draws in a given run. Issue EVPPI conditions on the original issue duration for that run, including issues removed by a candidate plan. The resolver regenerates at most eight such issue-duration vectors and keeps simulation vectors private.

EVPI is estimated as the held-out expected utility of selecting the best alternative with perfect draw-level information, minus the held-out utility of the alternative selected on training draws. A deterministic pseudo-random two-fold cross-fit reverses train/test roles and averages the estimates. Negative estimates are clamped to zero. The fold half-difference is reported as a diagnostic, not as a confidence interval. EVPI is clipped to the sampled theoretical utility range and reports the raw estimate, bound adjustment, and theoretical range. It is an upper bound under the supplied alternatives and utility model, not a value for a proposed investigation. Utility units are not money unless calibrated by the user.

Issue EVPPI uses 1,000 existing common-random-number draws. For at most eight critical/near-critical issues (critical first, then slack and issue key; lexical when CPM is unavailable), it stratifies issue-duration draws into five (bounded 2–10) quantile bins while preserving equal-valued observations within the same stratum. Ties are split into deterministic issue/run-keyed folds, not by input order. Each held-out stratum mean is weighted by its share of the complete draw set. This prevents the former quantile implementation from halving conditional expectations or splitting discrete states. Fewer than 40 draws in a usable stratum or fewer than 20 training/testing samples returns insufficient sample. Estimates are clipped to `[0, estimated EVPI]`; raw estimates and bound adjustment are retained. Constant issue-duration draws return exact zero modeled information value. Results are sorted and labeled approximations; fold half-difference is a stability diagnostic, not a confidence interval. This calculation values learning an issue duration under the model; it does not value a real investigation. No nested Monte Carlo is used.

**Unconstrained theoretical information value** uses every evaluated plan from a complete bounded search, including DENY and INSUFFICIENT_EVIDENCE when present. **Actionable information value** independently evaluates the full subset with `ALLOW_PROPOSAL`, `REQUIRE_APPROVAL` or `REQUIRE_DUAL_APPROVAL`. A plan omitted from the summary frontier may still have the highest utility in some runs. Both valuations use their full action sets, up to 12 candidates plus baseline. Plans that require approval remain advisory. An empty admissible set has state `no-admissible-alternative` and EVPI `null`. A single admissible alternative with valid evidence has exact forced-choice EVPI/EVPPI zero. Both layers retain raw estimates and disclose clipping. Live historical values require the exact authorized normalized snapshot, utility request, seed and draw inputs for independent verification.

Information valuation is withheld if the candidate search is partial. Missing utility inputs return insufficient evidence. There is no default currency, savings estimate or variance-only EVPI calculation.
Each compared action needs 1,000 valid completion draws. A positive cost utility weight also requires known cost for every action in that comparison.

## Constitutional advisory policy

Policy schema `1.0.0` supports minimum deadline probability, mandatory-scope protection, maximum overtime, maximum cost exposure, approval level (`none`, `human`, `dual`), complete-retrieval requirement and verified-receipt requirement. Only validated structured fields are accepted; no expressions or user code are executed.

Evaluation order is deny-by-default: malformed policy or missing required evidence gives `INSUFFICIENT_EVIDENCE`; any constitutional threshold, mandatory-scope or explicit constraint violation gives `DENY`; otherwise approval level resolves to `REQUIRE_DUAL_APPROVAL`, `REQUIRE_APPROVAL`, or `ALLOW_PROPOSAL`. Approval labels are advisory only. Phase 4A implements no approval workflow or execution state.

## Verifiable decision evidence

Every completed decision output binds selected project scope, tenant snapshot ID, canonical normalized graph/duration/deadline snapshot SHA-256, engine version, seed, full explicit request (classification, weights, interventions, policy and optional cost/utility inputs), candidate IDs, evaluated outcomes, ranked Pareto results, policy recommendation and skipped candidate details into a canonical SHA-256 digest. The resolver then hashes the unconstrained/actionable information results and binds that hash to the proposal digest. The result identifies these as **unsigned integrity digests, not digital signatures**. Hashes support tamper detection and repeatability only; they do not authenticate Jira evidence, prove original authorization, establish prediction accuracy or serve as a cryptographic signature.

Phase 3B Math Receipt schema `1.0.0` and its verifier remain unchanged. Phase 4A decision evidence is a separate contract and does not invalidate or mutate previous receipts.

## Phase 4A request/response contract (specification)

```ts
interface Phase4ARequestV1 {
  schemaVersion: '1.0.0';
  seed: number; // uint32
  retrievalState: 'complete'; // overwritten by resolver from live retrieval
  scopeClassifications: Record<JiraIssueKey, 'mandatory' | 'optional' | 'unclassified'>;
  interventions: Array<ScopeDeferral | DurationReduction | DependencyProposal | DeadlineAdjustment | CapacityReallocation>; // <= 12
  maxOvertimeDays: number;
  deadlinePriority: number; // 0..1
  scopePriority: number; // 0..1; sum <= 1
  utility?: { deadlineSuccess: number; completionDayPenalty: number; retainedIssue: number; costUnit?: number };
  costEvidence?: { currency: string; amount: number; rationale: string; source: 'explicit-user-input' };
  policy?: DecisionPolicyV1;
}
interface Phase4AResultV1 {
  state: 'complete' | 'partial' | 'unavailable' | 'invalid-input' | 'insufficient-evidence';
  completion: 'complete' | 'budget-exhausted' | 'candidate-limit';
  algorithmVersion: 'king-phase4a.1.1.0';
  runCount: 1000; evaluated: number; skipped: string[];
  pareto: DecisionAlternativeV1[]; ranking: ExplicitRankingWeightsV1;
  information: EVPIResultV1 | InsufficientEvidenceV1;
  evidence: UnsignedDecisionEvidenceV1;
}
type DecisionPolicyOutcomeV1 = 'ALLOW_PROPOSAL' | 'REQUIRE_APPROVAL' | 'REQUIRE_DUAL_APPROVAL' | 'DENY' | 'INSUFFICIENT_EVIDENCE';
```

The current implementation exports the reusable pure functions and resolver contract from `src/quant/phase4a.ts`; the frontend contract types are kept additive in `src/quant/contracts.ts`. Candidate sets remain bounded; hitting the candidate-generation cap or time budget returns partial results. Optional inputs omitted above (such as capacity/currency evidence) remain unavailable rather than inferred.

## Performance limits and test interpretation

The resolver gives Phase 4A at most the remaining Phase 2/3 budget, capped at six seconds, and checks time between complete candidate simulations. Completed simulations retain all 1,000 runs. Graph limits are 1,000 nodes/12,000 edges; candidates are capped at 12; EVPPI issues at eight. Local Node benchmarks report post-GC heap/RSS deltas and wall time; allocator/GC noise can make heap deltas negative. These are not peak-memory measurements or Forge runtime telemetry. No deployment-time or live tenant performance assertion is made by local tests.

## Explicitly out of scope

Approvals, Jira writes, autonomy, rollback, Phase 4B, Phase 5 integrations, global optimization proof, user research valuation, calibrated cost prediction, global risk thresholds, signatures and source-evidence authenticity are not implemented here.
