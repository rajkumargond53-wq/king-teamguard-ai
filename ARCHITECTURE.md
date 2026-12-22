# KING TeamGuard AI — System Architecture

> Current authoritative baseline, deployment versions, and active handover live in [docs/AGENT_HANDOVER.md](docs/AGENT_HANDOVER.md). Historical changes live in [docs/PROGRESS_REGISTER.md](docs/PROGRESS_REGISTER.md). Planned extensions live in [docs/MASTER_ROADMAP.md](docs/MASTER_ROADMAP.md). Agent rules live in [AGENTS.md](AGENTS.md).
>
> *Reconciled 20 December 2026 to replace the stale Phase 1 (15 December 2026) snapshot, which listed `read:jira-work` only and marked Rovo, MCP, Teamwork Graph, and Decision DNA as unimplemented.*

## Platform Foundation

- **Forge App ID:** `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`
- **Runtime:** `nodejs24.x`, `arm64`, `256 MB`, no declared external egress (`manifest.yml`).
- **Scopes (exact six):** `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`.
- **Jira UI Modules (Custom UI, React 18 + TypeScript + Vite in `static/main-custom-ui/`):**
  - `jira:globalPage` (`teamguard-global-dashboard` → `teamguard-dashboard.html`, resolver `resolver`)
  - `jira:adminPage` (`jira-admin-page` → `jira-admin-page.html`, resolver `resolver`)
  - `jira:issuePanel` (`jira-issue-panel` → `jira-issue-panel.html`, resolver `resolver-2`)
- **Rovo & MCP Modules:**
  - `rovo:agent` (`teamguard-decision-agent`, **13 actions**: 2 explain/verify actions + 11 intelligence actions)
  - `rovo:mcp` (`teamguard-intelligence-mcp`, **11 native read-only MCP tools**)
- **Async Job Module:** `consumer` (`analysis-job-consumer`, queue `teamguard-analysis-jobs`) → `analysis-job-worker` (`analysis-jobs.worker`, `timeoutSeconds: 120`).
- **Storage:**
  - Custom entity `governance` (`tenantId`, `recordType`, `revision`, `sequence`, `eventHash`, `payload`; index `by-tenant-type-sequence`).
  - Forge KVS keys (`job:`, `jobs-active:`, `jobs-site:`) for chunked analysis jobs (inert unless jobs are enabled).

```text
Forge global page / admin page / issue panel (Custom UI, React 18 + TS)
  └─ Four workspaces: Executive Command Center, Decision Lab,
     Governance & Execution, Decision DNA & Trust Center
       │  (@forge/bridge invoke)
       ▼
Forge backend (src/, nodejs24.x, 256 MB, arm64, no egress)
  ├─ jira-admin-page.js / jira-issue-panel.js  (asUser Jira REST v3 reads,
  │    boundary/range checks, write guards, job orchestration)
  ├─ jira-write-environment.ts                 (5 write routes refused outside DEVELOPMENT)
  ├─ analysis-jobs.js + src/quant/scale-job.ts (chunked KVS jobs; worker has no Jira client)
  ├─ rovo-answer.js + atlassian-intelligence.js (Rovo agent + 11 read-only MCP tools)
  ├─ teamwork-graph-pilot.js                   (isolated Graph pilot, Early Access limited)
  └─ governance/ (byte-locked), passport/, pqc/, solver/, quant/
       │
       ▼
Offline / external assurance tooling (outside Forge runtime)
  ├─ formal-assurance/  (Lean 4, 26 published theorems + experimental guards)
  ├─ z3/                (external Z3 solver CLI + evidence import)
  ├─ pqc/               (ML-DSA-65 signing CLI and benchmark bundles)
  └─ verifier/          (king-verify offline CLI/HTML + historical samples + assurance verifier)
```

## Implemented Capabilities (Preserved)

| Area | Location / Status |
|---|---|
| Mathematical & Decision Engines | `src/quant/`: DAG validation, CPM, seeded 1,000-draw Monte Carlo, sensitivity, Pareto, CVaR (α=0.95), Minimax Regret, EVPI/EVPPI, calibration, replay/backtest, `decision-assurance.ts` (`1.2.1`), `decision-twin.ts` |
| Governance & Audit | `src/governance/` (byte-locked): proposals, risk-based dual approval, expiry, live permission re-checks, audit chain, reversible rollback; Jira mutations restricted to `DEVELOPMENT` |
| Cryptography, Policy & Formal Assurance | SHA-256 canonical lineage, ML-DSA-65 (`pqc/`), KDPL & Büchi/temporal verification, Lean 4 (`formal-assurance/`, 26 published theorems), external Z3 (`z3/`), `tools/formal-history/` cross-release manifest registry |
| Trust & Verification Surfaces | Decision Passport, Release Evidence (4-category trust display; `"Provider-verified: none"`), Decision War Room, Incident Recurrence Intelligence (read-only, R2), offline `king-verify` (`verifier/`) |
| Enterprise Async Jobs | `src/analysis-jobs.js` + `src/quant/scale-job.ts`: exact 1,000-issue boundary check (L1), key-range validation/endpoint checks (L2), allocation-free `utf8Bytes`/`splitUtf8` (`bdb4358`), P08/P09 parallel `authorize`+read, atomic `store.transact()`, and privacy-safe timing telemetry (`4893c1d`, hosted `-49.8%` added overhead mean) |
| Rovo, MCP & Teamwork Graph | `rovo:agent` (13 actions) + 11 native MCP tools (unavailable on Free Production sites); isolated Teamwork Graph pilot (`read:graph:*`, subject to Early Access permission-service rate limits) |

## Security, Activation & Known Manifest Comment Drift

- **Permission model:** Product REST reads use `api.asUser()`. Any `asApp()` usage in a user-triggered context requires explicit product permission checks.
- **Write isolation:** The five Jira mutation resolvers refuse with `JIRA_WRITES_DISABLED_IN_ENVIRONMENT` unless Forge reports `DEVELOPMENT`.
- **Background-job activation:** `src/analysis-jobs.js` requires **both** `getAppContext().environmentType === 'DEVELOPMENT'` **and** `process.env.TEAMGUARD_ANALYSIS_JOBS === 'on'`. Staging and Production refuse unconditionally.
  - **Known stale comment in `manifest.yml` (line 239, intentionally not modified here):** states `# ... Inert until ANALYSIS_JOBS_ENABLED is approved and set.` The constant `ANALYSIS_JOBS_ENABLED` remains permanently `false` in `src/analysis-jobs.js`; the real activation variable is `TEAMGUARD_ANALYSIS_JOBS`.
- **Preservation & digest binding:** `docs/preservation/check.mjs` pins 194 baseline production sources, public exports, manifest contracts, Lean statements, and 26 published theorems. `formal-assurance/check.mjs` hashes all `src/**/*.[jt]s` files, so any authorized `src/` change triggers derived-artifact regeneration (`formalAssurance.generated.json`, `pqc/dist`, `verifier/dist`, `verifier/samples` current set, `z3/dist`, and UI build).

## Historical Context

- Original Phase 1 baseline: `02fc7dc` (read-only global dashboard foundation with `read:jira-work` only).
- Original Phase 2 locked blueprint: [docs/MASTER_BLUEPRINT.md](docs/MASTER_BLUEPRINT.md).
- For current live verification scope, unverified edge paths, and deployment versions, consult [docs/AGENT_HANDOVER.md](docs/AGENT_HANDOVER.md).
