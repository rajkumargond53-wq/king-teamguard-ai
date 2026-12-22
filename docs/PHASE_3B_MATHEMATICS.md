# Phase 3B Mathematical Specification

**Version:** `king-phase3b.1.0.0`  
**Shared engine:** `king-quant-3b.1.0.1`\
**Baseline:** `086cc2e`  
**Units:** Jira schedule durations and deadlines are expressed as UTC business days. Jira original estimate seconds are divided by 28,800; story points are never converted.

`1.0.1` uses one capacity calculation for CPM, Monte Carlo and Phase 4A. A past timestamp gives zero capacity. A future timestamp counts all UTC weekdays from the snapshot date through the deadline date, inclusive. The model counts the whole day even for a future intraday cutoff. Holidays and partial days are outside this model. Capacity calculation uses whole weeks plus at most six individual weekday checks.

At positive capacity, the shared comparison allows a relative binary64 rounding margin of `1,008 × Number.EPSILON`, bounded by the maximum 1,000 issues per path plus arithmetic headroom. Zero capacity stays strict. This affects deadline classification. Receipt verification dispatches by engine version within the existing schema and uses the strict comparison for `1.0.0` so previously issued receipts retain their original results.

## Sensitivity and impact leverage

Sensitivity is a controlled model counterfactual, not a causal estimate. The current intervention reduces the optimistic, most-likely and pessimistic duration values for one issue by at most one business day, floored at zero. Each issue/run sample is generated from a deterministic seed derived from the uint32 user seed, canonical issue key and run index. Baseline and intervention therefore share the same samples for each issue. Candidates are critical or near-critical (slack at most two days), ordered critical first, then slack and issue key; no more than 20 are evaluated. Results rank modeled P50 and deadline-probability changes. A bounded candidate set is never described as exhaustive and issue effects are not added together.

Each completed baseline or intervention simulation uses exactly 1,000 runs. Results identify Jira issue keys and IDs where available, state the duration intervention, baseline, model deltas, criticality and evidence limits. Missing duration, partial retrieval, cycles, external blocking endpoints and malformed data suppress a complete sensitivity result.

## Release Chaos Monkey

The five versioned scenarios are `key-engineer-absence`, `upstream-api-delay`, `critical-qa-regression`, `mid-sprint-scope-creep` and `review-bottleneck`. Every modeled scenario requires an explicit user-supplied set of retrieved Jira issue keys, positive delay in business days, rationale and `explicit-user-assumption` provenance. The delay is applied to all three duration quantiles and the baseline's issue-keyed random draws are reused. Workforce, ownership, PR and capacity facts are not inferred. A scenario without its assumption returns `insufficient-evidence`; malformed or unauthorized issue keys return `invalid-input`.

Scenario output reports affected issue IDs, adjacent blocking edges, baseline and shocked P50/P80/P95, deadline-probability point change and critical-path review proposals. A recovery proposal is a human-reviewed investigation suggestion based on the retrieved critical path; it is not evidence of available capacity or a guaranteed recovery. The operation makes no Jira writes.

## Model-bounded feasibility certificate

The certificate considers the complete retrieved DAG and computes the longest sum of explicitly supplied per-issue guaranteed minimum durations along blocking paths. Ordinary Jira estimates, triangular optimistic values and likely durations are not hard lower bounds. Unless a non-negative minimum is supplied for every retrieved issue, a complete retrieval is available, and no cycle or external blocking endpoint exists, the result is `not-proven`.

For lower bound `L` and explicitly supplied available deadline capacity `D`, a certificate reports infeasible under those assumptions only when `L > D`, with arithmetic, contributing path and minimum relaxation `L - D`. `L <= D` yields `feasible-bound-only`; it does not establish that the schedule is achievable. This is not a global solver proof, nor a Minimal Unsatisfiable Core.

## Canonical mathematical receipt

Receipt schema `1.0.0` contains:

- Captured snapshot time, sorted selected project/issue keys, canonically sorted dependencies, normalized duration distributions and provenance IDs, deadline, uint32 seed, 1,000 run count, calendar and nearest-rank percentile method.
- SHA-256 graph snapshot hash over sorted issue keys and dependency records.
- Engine and receipt versions plus CPM and Monte Carlo mathematical results and their result hash.
- No summaries, assignees, tenant ID, runtime latency or other variable telemetry.

Verification checks the versioned schema, a maximum 512 KiB JSON receipt, bounded project/issue/edge/duration counts, current complete Jira retrieval, selected-project and issue authorization membership, SHA-256 graph and mathematical result hashes, then recomputes CPM and Monte Carlo with the specified deterministic engine. The canonical engine input hash is checked through the recomputed CPM/Monte Carlo result contract. Results are explicitly `verified`, `tampered`, `invalid`, `unsupported-version` or `failed`; authorization mismatch or incomplete retrieval fails closed. The current verifier is a second invocation of the same engine implementation, not an independently maintained implementation. Hash integrity and reproducibility do not establish source-data authenticity, authorization at the original capture time or predictive accuracy.

Imported arrays and duration maps must retain the receipt's canonical sorted ordering. Receipt creation uses the engine's normalized, deduplicated dependency graph, not raw Jira link enumeration, so independent replay hashes the same graph that CPM and Monte Carlo analyzed.

The Decision Lab presents verification as an independent loading/result state so a failed request cannot be mistaken for success or hidden behind the technical receipt JSON. Technical JSON is collapsed by default. Chaos scenarios and feasibility certificates are shown as responsive result cards with assumptions, affected Jira IDs, percentile/probability comparisons, explicit arithmetic and a collapsed diagnostic JSON view. Copy/download controls operate on the same generated receipt JSON.

## Runtime budget and bounded work

Forge user-triggered function hard limit is documented as 25 seconds. The app's existing `manifest.yml` configures 256 MB memory (Forge default is 512 MB). The resolver targets no more than 15 seconds total for retrieval, calculation and serialization; it reserves one second and caps additional Phase 3B computation at six seconds. It reuses the already calculated baseline and issue snapshot, performs no additional Jira requests, and checks remaining time before each full 1,000-run candidate/scenario batch. If the next complete batch cannot start in budget, it returns `partial` with evaluated/skipped candidates and `budget-exhausted`; it never lowers the run count. A zero-budget regression returns no evaluated candidates and explicitly lists all skipped work. One synchronous full simulation is indivisible, so a budget overrun is bounded by the duration of that final batch. The graph retains reachability counts instead of all transitive node lists, simulations reuse a typed finish buffer, and scenario inputs copy only duration maps. Graph bounds remain 1,000 nodes and 12,000 input edges; sensitivity is capped at 20 candidates and chaos at five scenarios.

## Phase 3B acceptance evidence and limitations

- Local tests and benchmarks are recorded in `PROGRESS_REGISTER.md`; they use deterministic synthetic fixtures and do not establish Forge production latency or memory.
- The only live browser evidence in this workspace is user-reported. The duration distributions in that report were explicit test assumptions, not verified production estimates.
- Phase 3B has not been deployed. Authenticated Jira smoke verification, Forge runtime logs for these operations and any resulting user-visible data remain pending deployment approval and browser validation.
