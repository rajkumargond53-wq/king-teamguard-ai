# Phase 3A — Quantitative Intelligence Core

**Implementation:** 1.0.0
**Engine version:** `king-quant-3a.1.0.0`
**Scope:** local implementation only; no Forge deployment or Jira writes.

## Module boundaries

- `src/quant/contracts.ts` defines the versioned wire/input/output contracts without importing Forge, React, storage, networking or AI libraries.
- `src/quant/engine.ts` is the pure TypeScript engine. The frontend's `build:engine` script emits the Forge runtime module at `src/quant/runtime/engine.js`; treat the emitted file as generated output.
- `src/jira-admin-page.js` is an adapter only: validates invocation input, checks each selected project as the current user, retrieves Jira data through `api.asUser()`, maps Jira link semantics, supplies observed/user durations, and calls the shared engine.
- `DecisionLab.tsx` invokes the resolver on user action. It never locally substitutes demo fixtures for the resolver response. Demo mode disables this operation.

## Graph and schedule rules

- Jira link type name `Blocks` is the only schedule-bearing relation. For the current issue, an outward `Blocks` link maps current → linked; an inward `Blocks` link maps linked → current. Other link types remain outside the schedule graph.
- Edges are deduplicated by ordered issue-key pair. External blocker endpoints are reported as missing and make CPM and Monte Carlo unavailable for that input. Strongly connected components report each cyclic component; any cycle fails closed.
- Topological ordering uses lexically sorted ready nodes. CPM uses each issue's most-likely duration for the point schedule and reports ES, EF, LS, LF, slack and critical membership. The displayed critical path is one deterministic longest zero-slack chain; equal ties select the lexically first predecessor/sink. Blast-radius counts are transitive upstream/downstream issue counts.
- Disconnected components share a time-zero start; project duration is the maximum component finish. Missing estimates, malformed inputs, duplicate issue keys, self-edges, external endpoints, cycles or partial retrieval never produce a complete schedule/forecast.

## Duration and simulation assumptions

- Unit: business days. Jira `timeoriginalestimate` is an observed work estimate in seconds and is converted by `seconds / 28,800`. The model treats that effort as elapsed task duration; it has no assignee capacity, parallel allocation, working-hours calendar, holiday calendar or historical estimation calibration. This limitation is shown to the user.
- Jira original estimates are point distributions. They yield zero modeled duration spread; the engine emits `DURATION_UNCERTAINTY_NOT_MODELED` when all durations are points. The user may enter a per-issue triangular optimistic/most-likely/pessimistic assumption in business days. Assumptions are invocation-only and not persisted. Story points are never converted to time.
- Calendar for deadline comparison: UTC Monday-Friday dates, one business day per weekday, eight hours as the estimate conversion basis, no holiday calendar. Date-only UI deadlines mean 23:59:59 UTC on that date. This is an estimate model, not a Jira release-date commitment.
- PRNG: Mulberry32 with explicit uint32 seed. The engine runs exactly 1,000 samples. Tasks start when all blocking predecessors finish; independent tasks run in parallel. Triangle sampling uses inverse-CDF sampling. P50/P80/P95 use nearest-rank `sorted[ceil(p*n)-1]` with no interpolation.
- Canonical SHA-256 uses recursively sorted object keys and sorted project keys, issue keys, graph edges and duration keys. Result hashes include the normalized input hash, engine version, seed, run count and outputs. Identical normalized mathematical inputs and seed reproduce the same result. Capture time and opaque tenant snapshot digest are part of the input snapshot.

## Retrieval, trust and limits

- Resolver validates 1–5 project keys, seed, UTC deadline and at most 1,000 duration assumptions; rechecks every project via current-user access; then requests Jira enhanced search with `asUser()` and existing `read:jira-work` scope.
- Analysis retrieves at most 20 pages × 50 issues (1,000); cursor repetition, malformed/missing cursor and page-limit reach produce a partial result, never a complete forecast. IDs are deduplicated across pages. The existing 20-issue dashboard page remains separate from this full analysis request.
- Logs carry only event category, status, state, counts, latency and warnings. No Jira content, tenant ID, account ID or cursor token is logged or sent externally. No Jira writes or manifest changes are introduced.
- SVG visualization displays up to 50 nodes; computation, counts and validation use the entire retrieved set. External issue endpoints are represented in the evidence drawer as not retrieved.
- Forge runtime cost/latency has not been measured because deployment is not authorized. Local benchmark numbers below are not Forge performance claims.

## Verification and local benchmark

Final local gates: production build passed; TypeScript passed; Vitest **41/41** across five files; Playwright **6/6**; Forge lint reports no issues; root and frontend `npm audit` each report **0 vulnerabilities**. No dependency or lockfile changes were needed.

On Apple Silicon (`darwin arm64`, Node `v24.24.0`), `npm run benchmark:engine` measured 500 nodes, 1,200 edges and 1,000 iterations at **185.71 ms** wall time. Process heap was 4.21 MB before, 10.51 MB after computation, and 7.59 MB after explicit GC (3.38 MB retained delta); process RSS was 15.32 MB before and 41.18 MB after computation (25.86 MB sampled increase). This is local-process memory, not Forge-isolated memory or a sampled instantaneous peak.

Production UI bundle comparison against the pre-change built assets: total JavaScript **260,568 → 274,147 bytes** (+13,579; +5.2%) and gzip-at-level-9 **82,565 → 86,422 bytes** (+3,857; +4.7%). The dashboard entry chunk grew **26,933 → 40,468 bytes** (+13,535) and **8,522 → 12,365 gzip bytes** (+3,843). Main dashboard CSS grew **23,635 → 28,419 bytes** (+4,784). The production build also regenerates the Forge runtime engine module from the TypeScript source.

Forge runtime performance remains unmeasured because deployment is not authorized. Local numbers do not claim Forge production capacity.
