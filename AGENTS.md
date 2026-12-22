# KING TeamGuard AI — Authoritative Agent Instructions

This is an **existing enterprise Atlassian Forge Cloud application** (app ID `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`), **not** a new or starter project. Do not restart the project, recreate existing engines, replace the architecture, or implement unauthorized roadmap items.

Shared instruction source for **Claude Code** (via `CLAUDE.md` `@AGENTS.md`), **OpenAI Codex CLI**, and **Google Antigravity CLI**. Keep this file concise (well under Antigravity's 24,000-byte per-file limit and Codex's 32 KiB cumulative budget).

## 1. Mandatory Handover Protocol (Every Session)

1. **Before starting any work**, read [docs/AGENT_HANDOVER.md](docs/AGENT_HANDOVER.md) and check `git status -sb` and `git log -n 5 --oneline`.
2. **Single-writer rule:** Only **one** agent may modify the working tree at a time. Treat uncommitted or staged changes as potentially belonging to another agent; never edit, revert, overwrite, or commit over them without explicit user confirmation.
3. **Manual assignment only:** The user assigns separate prompts to Claude Code, Codex, and Antigravity CLI. Do not build orchestrators, dispatchers, or multi-agent execution software.
4. **After completing authorized work**, update [docs/AGENT_HANDOVER.md](docs/AGENT_HANDOVER.md) (setting `Active writer` back to `none` when releasing the tree) and prepend an entry to [docs/PROGRESS_REGISTER.md](docs/PROGRESS_REGISTER.md) (reverse-chronological log). Never duplicate register history into this file.

## 2. Authoritative Context Map

- Current state, commits, active writer, deployment versions, and next authorized task: [docs/AGENT_HANDOVER.md](docs/AGENT_HANDOVER.md)
- Product roadmap (completed vs. proposed, not authorized): [docs/MASTER_ROADMAP.md](docs/MASTER_ROADMAP.md)
- Append-only historical ledger and gate evidence: [docs/PROGRESS_REGISTER.md](docs/PROGRESS_REGISTER.md)
- Current system architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
- Preservation lock rules and commands: [docs/preservation/README.md](docs/preservation/README.md)
- Latest evidence snapshots: [hosted-precision-bdb4358](docs/enterprise-scale/hosted-precision-bdb4358/README.md), [precision-runtime](docs/enterprise-scale/precision-runtime/README.md), [hosted-benchmark-641382b](docs/enterprise-scale/hosted-benchmark-641382b/README.md), [production-641382b](docs/competitive-upgrade/production-641382b/README.md)

## 3. Actual Stack and Architecture

- **Frontend:** **Custom UI** (`static/main-custom-ui/`) built with React 18, TypeScript, and Vite across three Jira modules: `jira:globalPage` (`teamguard-global-dashboard`), `jira:adminPage` (`jira-admin-page`), and `jira:issuePanel` (`jira-issue-panel`). Do **not** replace Custom UI with UI Kit or remove existing views/themes.
- **Backend:** Forge runtime `nodejs24.x`, `arm64`, `256 MB`, no external egress (`manifest.yml`).
- **Scopes (exact six; minimize and do not expand without explicit approval):** `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`.
- **Storage:** One custom entity (`governance`, locked schema) plus Forge KVS (`job:` / `jobs-active:` / `jobs-site:` keys) used by the chunked enterprise analysis job store (atomic `store.transact()` since P08 `4893c1d`).
- **Rovo & MCP:** `rovo:agent` (`teamguard-decision-agent`, **13 actions**) and `rovo:mcp` (`teamguard-intelligence-mcp`, **11 native read-only MCP tools**).
- **Assurance & verification:** Formal Lean 4 proofs (`formal-assurance/`), external Z3 solver (`z3/`), post-quantum ML-DSA-65 signing (`pqc/`), offline `king-verify` CLI/HTML (`verifier/`), and `tools/formal-history/` cross-release manifest registry.

## 4. Protected Components (Do Not Modify Without Explicit Approval)

- Protected stable candidate `641382b` (local tag `stable-submission-641382b`) and live Jira fixtures **`TGEXEC-1` through `TGEXEC-4`**.
- Byte-locked sources guarded by `docs/preservation/check.mjs` (do not alter or regenerate the baseline inventory without explicit review): mathematical engines (`src/quant/engine.ts` CPM/Monte Carlo, CVaR, Minimax Regret, Pareto, EVPI/EVPPI, calibration), `src/governance/`, `src/passport/`, `src/pqc/`, `src/solver/`, and Lean sources.
- Capabilities to preserve intact: ML-DSA-65, SHA-256 canonical lineage, Lean 4 (26 published theorems), Z3, KDPL and Büchi/temporal verification, Predictive Digital Twin, Decision War Room, Decision Passport, Release Evidence, Incident Recurrence Intelligence, Rovo agent (13 actions) and all 11 native MCP tools, existing UI/themes, and security boundaries.
- Historical sample fixtures under `verifier/samples/historical/` (e.g., `4.18.0`) must never be overwritten.

## 5. Security, Permissions, and Platform Boundaries

- **Authorization:** Prefer `api.asUser()` for product REST reads so Jira permissions and issue security apply. If `asApp()` is ever used in a user-triggered context, perform explicit product permission checks first. Never inspect credentials, tokens, private keys, or unrelated personal files.
- **Jira write isolation:** The five write resolvers must remain refused outside `DEVELOPMENT` (`src/jira-write-environment.ts`). No Jira, Confluence, or governance-storage writes without explicit task authorization.
- **Background jobs:** `src/analysis-jobs.js` gates execution on **both** `getAppContext().environmentType === 'DEVELOPMENT'` **and** `process.env.TEAMGUARD_ANALYSIS_JOBS === 'on'`. Staging and Production refuse unconditionally. *(Known stale comment: `manifest.yml` references the legacy constant `ANALYSIS_JOBS_ENABLED`, which stays `false` permanently; do not rely on that comment.)*
- **No unapproved mutations:** No new scopes, no egress, no memory increases, no deployments, no Staging/Production changes, no background job activation, and no `git push` or merge unless explicitly authorized.
- **Derived-artifact rule:** `formal-assurance/check.mjs` hashes all `src/**/*.[jt]s` files. Any authorized change under `src/` invalidates `formalAssurance.generated.json` (`digests.implementation`) and requires documented regeneration of verifier/signer/sample/UI bundles and a fresh 14-gate `full-release` run (record failed runs honestly — never relax checks).

## 6. Evidence Standards, Test Acceleration, and Verification Commands

- Always distinguish **local**, **hosted**, **synthetic**, and **unverified** results. Never present synthetic benchmarks or unexercised error paths as live hosted outcomes. Preserve failed gate history and limitations honestly.
- **Intelligent Test Acceleration (`tools/test-accel/` — zero new deps, does not alter locked `package.json`):**
  - During local iteration, start with `node tools/test-accel/run.mjs plan` or `node tools/test-accel/run.mjs smart` (dependency-aware selection from Git changes; automatically escalates to `full-release` for uncertain, shared, config, manifest, or locked-engine changes).
  - For scoped feature work, run `node tools/test-accel/run.mjs feature <name|path> --workers=2` (`--workers=2` measured `1.72×` faster on M1/8 GB without excessive memory pressure).
  - Before closing any release candidate, run the **full** gates: `node tools/test-accel/run.mjs full-release` (defaults to `--workers=1` for stability of load-sensitive `signature.spec.ts`), plus the 4 `npm audit --json` checks (root, UI, `pqc`, `z3`).
  - Commit-bound evidence in `.test-accel/evidence.json` is automatically invalidated by any `HEAD`, working-tree, mode, or target change (`node tools/test-accel/run.mjs status`). Never reuse stale results.
- **Lightweight checks (docs / preservation):**
  - `node docs/preservation/check.mjs`
  - `node docs/preservation/test.mjs`
  - `git diff --stat` and `git diff --check`
- **Forge CLI rules:** Always run `pwd` before Forge CLI commands and execute them from the app root. Use `--non-interactive` only with `deploy`, `environments`, and `install`. Never use `--no-verify` unless requested. Validate any authorized manifest edit with `forge lint`.
- **Full regression (only when source/artifacts/manifest change, not for docs-only edits):** run the established 14-gate suite via `node tools/test-accel/run.mjs full-release --workers=1` (Vitest, Playwright, `tsc`, `forge lint`, preservation checks, CI self-test, `node tools/ci/verify-forge-bundle.mjs`, `formal-assurance/verify.sh`, verifier checksums, diff check) plus the 4 `npm audit --json` checks.
