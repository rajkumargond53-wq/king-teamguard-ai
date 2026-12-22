# KING TeamGuard AI 2.0 — Master Blueprint

> **Historical locked specification (Phase 2, baseline `02fc7dc`).**
> Retained unchanged below as the original product blueprint. For current architecture and roadmap status, see [ARCHITECTURE.md](../ARCHITECTURE.md) and [docs/MASTER_ROADMAP.md](MASTER_ROADMAP.md).

**Blueprint version:** 1.0  
**Locked against baseline:** `02fc7dc`  
**Scope:** Product architecture and Phase 3A type-contract specification. This Phase 2 document does not implement future runtime features.

## Product definition

KING TeamGuard is an Active Delivery Intelligence OS for Atlassian Jira. It assembles authorized delivery evidence, computes reproducible schedule and risk analysis, routes recommendations through human governance, and verifies any approved work. A recommendation is never an execution permission. Every datum and derived claim must carry source, authorization context, freshness, assumptions, algorithm version and uncertainty. Unavailable data remains unavailable; demo fixtures never satisfy a live-data contract.

## Four workspaces — fixed product navigation

Only these four top-level workspaces are planned:

1. **Executive Command Center** — portfolio and project posture, decision queue, live delivery signals, silent risk indicators and a Judge Quick-Verify entry point.
2. **Decision Lab** — crisis sandbox, issue DAG, cycle validation, CPM, Monte Carlo, sensitivity, Pareto trade-offs, feasibility bounds and reproducible math receipts.
3. **Governance & Execution** — policy-as-code, constitutional risk envelope, proposal review, human/dual approval, bounded execution, verification and conflict-aware rollback.
4. **Decision DNA & Trust Center** — decision lineage, evidence and outcome history, audit-chain verification, release passport, retention and trust controls.

Team capacity, risk radar, release views and engineering tools are features within these workspaces, not additional workspaces. The current global Jira page is an early Executive Command Center foundation; it does not imply the other workspaces exist.

## Killer delivery chain

**Crisis Seed → Live Jira → Mathematical Engine → Evidence → Rovo/MCP → Human Approval → Jira Execution → Confluence ADR → Verification → Safe Rollback**

1. **Crisis Seed:** an authorized user names the decision question, affected projects, deadline, constraints and sandbox boundary.
2. **Live Jira:** read as the current user, with issue-level permissions honored. Snapshot time, accessible project set, pagination and unavailable fields are recorded.
3. **Mathematical Engine:** validate the cross-project dependency DAG, detect cycles, calculate blast radius and CPM, then run a seeded 1,000-sample simulation when duration inputs support it.
4. **Evidence:** show P50/P80/P95, sensitivity, Pareto trade-offs, bounded feasibility proof and utility-based EVPI with assumptions and reproducibility receipts.
5. **Rovo/MCP:** request allow-listed, attributable evidence through supported native tools. Research and drafting do not grant mutation authority.
6. **Human Approval:** display the exact proposal, evidence, policy evaluation, affected entities, risk envelope and rollback conditions. Bind approval to a proposal digest and approver identity. Dual approval is required when configured policy says so.
7. **Jira Execution:** recheck user permissions, tenant, issue versions and proposal digest; execute idempotently and within approved bounds.
8. **Confluence ADR:** write an approved decision record with evidence, assumptions, algorithm versions, seed and Jira references. Report partial failure accurately.
9. **Verification:** read back Jira and Confluence state and compare with the approved proposal; append a verifiable audit event.
10. **Safe Rollback:** propose a compensating action only if current state still matches the expected preconditions. Changed state requires renewed review; no stale blind restore.

No stage may silently promote unavailable or simulated data into a live evidence claim.

## LEVEL INFINITY capability map

### REALITY — authorized evidence and digital twin

- Live Jira project/issue data through the current user's Forge context; cross-project Digital Twin from authorized issue links.
- Teamwork Graph, Confluence and code evidence only after official endpoint, scope, Forge egress and authorization review.
- Watermelon Detector as a future evidence-backed indicator of plans that appear healthy while underlying dependencies, ownership or work state contradict that appearance. It must identify observable signals and must not infer personal intent.
- Silent risks and knowledge concentration reported from explicit, permission-filtered work evidence, with coverage limits and no unsupported people scoring.

### MATHEMATICS — reproducible decision analysis

- Directed acyclic graph construction, duplicate/missing endpoint checks, cycle detection, critical path method and dependency blast radius.
- Seeded Monte Carlo with exactly 1,000 runs per standard scenario, versioned PRNG and duration assumptions; P50/P80/P95 completion estimates.
- Sensitivity ranking, Pareto frontiers, bounded feasibility/impossibility certificates, and utility-based expected value of perfect information (EVPI).
- Every result retains canonical input hash, seed, algorithm version, units, assumptions, bounds and sample count; no probability is represented as certainty.

### ADVERSARIAL — resilience and independent arithmetic

The release chaos suite uses five explicit read-only scenarios: (1) key engineer absence, (2) upstream API delay, (3) critical QA regression, (4) mid-sprint scope creep, and (5) review bottleneck. Workforce, PR and capacity evidence is never inferred; scenarios require explicit assumptions and may return insufficient evidence. A math receipt is deterministic JSON with versioned normalized inputs and a calculation hash; the current verifier recomputes through the same versioned engine, so it does not claim a separately implemented verifier. Reproducibility and integrity do not prove evidence authenticity or forecast accuracy.

### GOVERNANCE — bounded, approved side effects

- Policy-as-Code evaluates scope, permissions, issue freshness, protected status, project boundary, action count and configured constitutional risk envelope.
- Risk-envelope thresholds are versioned tenant policy, approved by an administrator; do not invent universal numeric limits.
- Autonomy is disabled by default. Human approval is required for writes; dual approval applies to configured high-impact proposals.
- Mutations require idempotency keys, stale-state detection, before/after evidence, read-back verification and conflict-aware rollback. Rollback is itself an approved operation.

### NATIVE INTELLIGENCE — Atlassian-native collaboration

- Rovo Council presents separately labeled perspectives and source evidence; it does not vote or authorize actions.
- Forge actions connect approved user workflows. Teamwork Graph and Confluence usage follows documented native APIs and minimum scopes.
- MCP is limited to supported native tools verified at implementation time; no guessed tool names, endpoints or permission claims.
- IDE release guardrail and Confluence ADR are future integrations. Their consent and data boundaries must be reviewed before any egress or write scope is proposed.

### ACTIVE ENGINEERING — review-ready changes

- Authorized repository/schema analysis, isolated mock API shims for tests, feature flags and contract tests.
- Produce review-ready unblock proposals with diffs, affected contracts, evidence and test results. No automatic merges, commits to protected branches, or hidden source mutation.

### TRUST — portable integrity proofs

- Canonical SHA-256 audit chain with explicit canonicalization version, append-only event ordering and independent JSON/CLI verification.
- Decision DNA links input snapshots, decisions, approvals, execution outcomes and later observations without claiming causality.
- Merkle Release Passport summarizes a release's verified source/build/test/deploy evidence. It proves only the recorded artifacts and verifier rules.
- Executive brief includes evidence links and limitations; no integrity or compliance guarantee is made without successful independent verification.

### ADAPTIVE — calibrated, bounded feedback

- Historical calibration and Brier score are computed only from eligible, point-in-time predictions with recorded outcomes and cohort coverage.
- Point-in-time replay prevents future data leakage. Bounded event monitoring applies explicit per-tenant time, volume and cost limits.
- Contextual alerts are deduplicated, rate-limited and explain why they were emitted. No persistent polling or broad event ingestion without a separately approved scope/egress review.

### EXPERIENCE — understandable and verifiable

- Native Atlassian design language, responsive light/dark themes, accessible controls, clear keyboard focus and source/provenance badges.
- Evidence drawers expose source, timestamp, assumptions, permissions, version and uncertainty.
- Crisis sandbox is explicitly authorized and isolated; it cannot be mistaken for live Jira or write to Jira before approval.
- Measured telemetry is opt-in/approved and contains no customer issue content or personal identifiers sent to external analytics.
- Judge Quick-Verify targets a 90-second evidence walkthrough. It is a performance target, not a verified guarantee until timed with an independent reviewer.

## Phase 3A — versioned TypeScript contract specification

This is the exact planned contract shape for Phase 3A. It is documentation only in Phase 2; do not copy it into runtime code until Phase 3A. Runtime validators must enforce the same rules at every external boundary. All times are RFC 3339 UTC strings. Numeric durations use business days; probabilities are within `[0, 1]`.

```ts
export type IsoUtcTimestamp = string;
export type JiraIssueKey = string;
export type JiraProjectKey = string;
export type Sha256Hex = string;

export type EvidenceProvenance =
  | {
      state: 'live';
      source: 'jira';
      permissionMode: 'asUser';
      fetchedAt: IsoUtcTimestamp;
      snapshotId: string;
    }
  | {
      state: 'unavailable';
      source: 'jira';
      fetchedAt: IsoUtcTimestamp;
      code: 'UNAUTHORIZED' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
      retryable: boolean;
    };

export interface JiraIssueSnapshot {
  issueKey: JiraIssueKey;
  projectKey: JiraProjectKey;
  summary: string;
  status: string;
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
  priority: string | null;
  dueDate: string | null;
  updatedAt: IsoUtcTimestamp | null;
  provenance: EvidenceProvenance;
}

export type DependencyRelation =
  | 'blocks'
  | 'is-blocked-by'
  | 'relates-to'
  | 'duplicates'
  | 'clones'
  | 'other';

export interface DependencyEdge {
  predecessor: JiraIssueKey;
  successor: JiraIssueKey;
  relation: DependencyRelation;
  source: 'jira-issue-link' | 'human-assumption';
  assumptionId: string | null;
}

export interface DurationDistribution {
  kind: 'triangular';
  optimisticDays: number;
  mostLikelyDays: number;
  pessimisticDays: number;
  source: 'jira-original-estimate' | 'human-estimate';
  assumptionId: string;
}

export interface DecisionGraphInputV1 {
  schemaVersion: '1.0.0';
  tenantSnapshotId: string;
  capturedAt: IsoUtcTimestamp;
  projectKeys: JiraProjectKey[];
  issues: JiraIssueSnapshot[];
  dependencies: DependencyEdge[];
  durationsByIssue: Record<JiraIssueKey, DurationDistribution>;
  deadline: IsoUtcTimestamp | null;
}

export interface GraphValidationIssue {
  code:
    | 'DUPLICATE_ISSUE'
    | 'MISSING_ENDPOINT'
    | 'SELF_DEPENDENCY'
    | 'CYCLE'
    | 'MISSING_DURATION'
    | 'INVALID_DURATION';
  issueKeys: JiraIssueKey[];
  message: string;
}

export interface CpmNodeTiming {
  issueKey: JiraIssueKey;
  earliestStartDays: number;
  earliestFinishDays: number;
  latestStartDays: number;
  latestFinishDays: number;
  slackDays: number;
  critical: boolean;
}

export type CpmResultV1 =
  | {
      state: 'computed';
      inputHash: Sha256Hex;
      algorithmVersion: string;
      projectDurationDays: number;
      deadlineMet: boolean | null;
      criticalPath: JiraIssueKey[];
      nodeTimings: CpmNodeTiming[];
    }
  | {
      state: 'invalid-input';
      inputHash: Sha256Hex;
      issues: GraphValidationIssue[];
    };

export interface MonteCarloPlanV1 {
  schemaVersion: '1.0.0';
  inputHash: Sha256Hex;
  algorithmVersion: string;
  seed: number;
  runCount: 1000;
  deadline: IsoUtcTimestamp | null;
}

export interface PercentileEstimate {
  p50Days: number;
  p80Days: number;
  p95Days: number;
}

export interface MonteCarloResultV1 {
  state: 'computed' | 'invalid-input';
  inputHash: Sha256Hex;
  resultHash: Sha256Hex;
  algorithmVersion: string;
  seed: number;
  runCount: 1000;
  completionDays: PercentileEstimate | null;
  deadlineSuccessProbability: number | null;
  validationIssues: GraphValidationIssue[];
}
```

Contract invariants:

- Only `EvidenceProvenance.state: 'live'` can support a live-data claim. Demo data has no member of this union and cannot enter `DecisionGraphInputV1`.
- Tenant binding is established from Forge invocation context on the server and is never accepted as a client-selected tenant. Snapshot IDs and hashes are not authorization tokens.
- `predecessor` must finish before `successor` starts. Ambiguous Jira link direction is excluded or represented as a human-confirmed assumption.
- Empty/invalid distributions, graph cycles and missing durations return diagnostics; no implicit default duration makes an infeasible graph look computable.
- The simulation consumes the canonical graph plus the specified seed, algorithm version and exactly 1,000 runs. Independent verification recomputes from the receipt rather than trusting UI output.
- SHA-256 canonicalization, PRNG and percentile interpolation methods must be specified and versioned in Phase 3A implementation tests before the first saved result.

## Locked roadmap and dependency order

| Phase | Deliverable | Must depend on | Exit gate |
| --- | --- | --- | --- |
| **3A — DAG, CPM, Monte Carlo** | Versioned contracts, runtime schemas, graph/cycle validation, CPM and deterministic 1,000-run simulation. | Phase 2 live-read acceptance and app identity/security baseline. | Property/contract tests, seeded reproducibility, no write scopes, independent sample fixtures. |
| **3B — Sensitivity, Chaos, Math Receipt, feasibility proof** | Controlled sensitivity, five release chaos cases, JSON math receipt, bounded feasibility certificate. | 3A stable graph/hash/simulation contract. | Receipt recomputation; chaos assumptions explicit; proof distinguishes model bounds from global impossibility. |
| **4A — Pareto, EVPI, Policy Gates** | Decision trade-offs, utility model and versioned policy evaluation. | 3B receipts and proof semantics. | Utility/units reviewed; no universal risk thresholds silently assumed. |
| **4B — Approval, execution, rollback, audit** | Proposal/approval state machine, idempotent Jira writes, verification and safe compensation. | 4A policy gates and Phase 2 write-scope review/approval. | Permission/replay/stale-state/rollback conflict tests; scopes explicitly approved before manifest edit. |
| **5A — Rovo, Teamwork Graph, Confluence** | Native evidence adapters, council perspectives and ADR workflow. | 4B governance boundaries; official API/scope review per connector. | Supported APIs verified; data-flow/egress approved; provenance and failure coverage. |
| **5B — MCP, Watermelon Detector, Engineering Unblocker** | Supported MCP tools, evidence-backed health detector and review-ready code/schema proposals. | 5A evidence boundary plus 3A contracts; tool capabilities officially verified. | No guessed endpoints; no auto merges; test shims isolated from production. |
| **6 — Calibration, replay, ambient intelligence** | Point-in-time replay, eligible Brier scoring, bounded events and deduplicated alerts. | Versioned 3A/3B history, verified outcomes and trust controls. | Leakage tests, cohort coverage and rate/cost bounds. |
| **7 — Judge experience, Release Passport, UI polish** | 90-second Quick-Verify, Merkle Release Passport and accessible four-workspace UI. | Verified math receipts, audit verifier and evidence adapters. | Independent timed walkthrough; passport CLI verifies known fixtures and rejects tampering. |
| **8 — Extreme testing and independent security review** | Load/chaos, tenant isolation, threat and dependency review, recovery exercises. | Integrated 3A–7 candidate. | No unresolved critical/high findings; signed review and explicit accepted residual risks. |
| **9 — Marketplace and Codegeist readiness** | Submission package, operational support, listing materials and final evidence. | Phase 8 release gate and confirmed eligibility/marketplace requirements. | All required checks pass; no claim relies on unverified capabilities. |

Planning targets (not readiness claims): stable Marketplace submission candidate by **December 17, 2026**, code freeze by **December 20, 2026**, presentation and independent verification on **December 21–22, 2026**. Reforecast if a dependency or acceptance gate slips.

## Explicit defer list

Do not implement in Phases 3A–9 without a separately approved roadmap revision: **Bayesian human pulse, full causal inference, conformal prediction, multi-sprint regret, cross-team autonomous negotiation, and advanced autonomous recovery.** These are deferred methods, not present capabilities. Human approval remains mandatory for consequential actions.

## Security, egress and operational invariants

- Preserve the registered Forge App ID and current `read:jira-work` scope. No new scopes or egress declarations are part of this blueprint.
- Reads use contextual APIs and current-user permissions. No cross-tenant selector or app-identity privilege widening.
- No Jira issue content, account IDs or tenant IDs go to unapproved external services or analytics. Any future connector must document data flows, supported API, consent, scopes and Runs on Atlassian eligibility impact first.
- Demo fixtures, unavailable responses, evidence, estimates and model outputs remain visibly distinct.
- Side effects require explicit human approval, stable proposal binding, idempotency and read-back verification. Models, Rovo and MCP cannot self-authorize.
- Keep compute, API calls, event volume, browser memory and stored evidence bounded for Forge and Apple M1 8 GB development.
- Judge Quick-Verify and Marketplace readiness remain targets until measured and independently checked.

## Phase 2 lock statement

This blueprint locks the four-workspace product map, capability set, end-to-end chain, dependency-aware roadmap, deferred methods and Phase 3A contracts. It adds no future-phase runtime code, manifest module, scope, external egress or live integration.
