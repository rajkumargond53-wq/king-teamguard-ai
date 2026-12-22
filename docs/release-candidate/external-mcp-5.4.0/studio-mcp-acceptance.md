# Rovo Studio Connected-Apps MCP Acceptance — Development `5.4.0` (`0805a30`)

**Date:** 21 December 2026 (`00:56–01:22Z`)
**Baseline commits:** `f13c728` (initial 8/11 read-only run) → `768ee2e` (approved draft save + remaining 3 tools & 2 negative checks)
**Overall status:** **PASS — 11/11 native `rovo:mcp` tools verified via real Studio `Debug response` traces on Development `5.4.0` (`0805a30`).**
**Important distinction:** This proves **Rovo Studio Connected-apps MCP execution** using the internal catalog and signed-in user identity. **External OAuth MCP acceptance (`https://mcp.atlassian.com/forge/<appId>`) remains separate and DEFERRED** at Atlassian gateway error `-32014` (see [README.md](README.md) and [isolated-acceptance-plan.md](isolated-acceptance-plan.md)).

## 1. Private Draft & Connected Apps Catalog

- **Draft:** `Untitled Agent` (`Draft`, **unpublished — NOT published**, Agent ID `712020:1816f12d-41ce-4a26-86c8-f41505f13412`). Collaborators: **1 person (`r.k eesl`, Owner / Manager)**.
- **Approved change applied (draft only):** attached **`Get authoritative release status (development)` (`get-release-status`)** from `KING-TeamGuard-AI-2` (`10` → **`11`** tools) and clicked **`Update`** (`Changes saved`). **NOT published.**
- **Zero writes:** no Jira issue, Confluence page, or governance-storage writes; no source changes, deployments, uninstalls, new scopes, or repeated `full-release` runs.
- **Connected apps:** **all 11** `KING-TeamGuard-AI-2` (development) `rovo:mcp` tools are visible and attached. *(2 separate legacy `king-teamguard-ai` apps also appear, all unchecked.)*

## 2. Final 11/11 Tool-by-Tool Studio `Debug response` Trace Results

All verified via Studio's **`Debug response`** (`{}`) trace modal (real tool invocations, not prose):

| # | `rovo:mcp` Tool | Studio Traced Label (`development`) | Status | Studio Runtime / Request ID | Backend Forge Telemetry | Actual Result Summary |
|---|---|---|---|---|---|---|
| 1 | `forecast-release` | `Forecast the total and remaining schedule` | **PASS (reused)** | `3.39 s` / `30ce3b12-…` | `decision_analysis`: `1,448 ms` | `TGEXEC`, `314159`, no deadline → `complete`, CPM/P50/P80/P95 = `6 business days` (4 issues). |
| 2 | `analyze-critical-path` | `Analyze the critical path` | **PASS (reused)** | `3.65 s` / `447e8d37-…` | `decision_analysis`: `1,562 ms` | `TGEXEC` → `complete`, `6 business days`, `TGEXEC-1 → TGEXEC-2 → TGEXEC-4`, 4 nodes, 2 `Blocks` edges, 0 cycles. |
| 3 | `find-recovery-plans` | `Find recovery plans` | **PASS (reused)** | `4.13 s` / `7b48a02c-…` | `policy_check`: `140.2 ms`; `decision_analysis`: `2,144 ms` | `TGEXEC`, `314159`, `2027-02-15T00:00:00Z`, 80% → `complete`, `target-met`, 13 plans tested. |
| 4 | `simulate-what-if` | `Simulate what-if changes` | **PASS (reused)** | `4.44 s` / `7b48a02c-…` | `intelligence_run`: `2,716 ms`, `rss: 120 MB` | Positive → `complete`, `not-needed`. Reused negative (`76140a72-…`, no deadline) → `DECISION_TARGET_REQUIRED`. |
| 5 | `evaluate-decision-policy` | `Evaluate decision policy` | **PASS (reused)** | `4.61 s` / `1f4f694d-…` | `intelligence_run`: `2,656 ms`, `rss: 118 MB` | `TGEXEC` → `complete`, `NO_CHANGE` (`plan-00` eligible, 100% vs 80%). |
| 6 | `detect-policy-conflicts` | `Detect policy conflicts` | **PASS (reused)** | `2.50 s` / `447e8d37-…` | *(local rule-pack evaluation)* | Built-in rules (`v1.0.0`) → `complete`, 0 contradictions. |
| 7 | `analyze-information-value` | `Analyze information value` | **PASS (reused)** | `4.63 s` / `1f4f694d-…` | `intelligence_run`: `2,757 ms`, `rss: 120 MB` | `TGEXEC` → `complete`, `EVPI = 0` (point estimates). |
| 8 | `stress-test-decision` | `Stress test a decision` | **PASS (reused)** | `4.59 s` / `1f4f694d-…` | `intelligence_run`: `2,755 ms`, `rss: 119 MB` | `TGEXEC` → `complete`, robustness `100%` (12/12 scenarios hold). |
| 9 | `verify-decision-receipt` | `Verify a Decision Lab Math Receipt` | **PASS** | `1.89 s` / `e7ce5b11-…` *(tampered `1.22 s` / `8b9cade8-…`)* | `decision_analysis`: `1,619 ms` (`complete`, `phase3b: 3.87 ms`); tampered `561 ms` (`tampered`, `phase3b: 40.09 ms`) | Genuine `TGEXEC` receipt (`b714ac64…`) → **`verified`**. 1-char tampered copy (`…d` → `…e`) → **`abstained` / `tampered`**. |
| 10 | `explain-decision-drift` | `Explain decision drift` | **PASS** | `3.66 s` / `1fac8e39-…` | `decision_analysis`: `1,701 ms` (`complete`, `phase3b: 0.55 ms`) | Genuine `TGEXEC` receipt (`b714ac64…`) vs live (`0e9c5675…`) → **`verified`**, **`stale: false`**, **`changes: []`**, matching `graphSnapshotSha256: 97360c5e…`, P80 `6 d → 6 d` (`100%`). |
| 11 | `get-release-status` | `Get authoritative release status` | **PASS** | `TD` `4.50 s` / `a42de669-…`; `TGEXEC` `2.27 s` / `f5971b35-…`; wrong-space `1.76 s` / `d42343f5-…` | `release_status_partial_or_blocked`: `TD` (`hasConfluence: true`), `TGEXEC` (`hasConfluence: false`), wrong-space (`CONFLUENCE_SPACE_NOT_ALLOWED` → `BLOCKED_CONFLICT_OR_STALE`) | **`TD`:** `PARTIAL_UNVERIFIED`, Confluence **`7176193` v2** `verified`, **`contentSha256: 9a4063d2f396f8cae384c2b1a9d2355fbd2c203ef73b469f83175b463eeea644`** (exact match!), `untrustedFields: [confluence.title]`, `executionAuthorized: false`. **`TGEXEC`:** `PARTIAL_UNVERIFIED`, **`semanticDigest: c9c412544e5e533411c5efa931d0e856c8ec144720b0c77c1def4db833ab2121`** (exact match to prior `5.3.0` UI/Rovo!), `executionAuthorized: false`. **Wrong space `999999`:** **`BLOCKED_CONFLICT_OR_STALE`** / `CONFLUENCE_SPACE_NOT_ALLOWED`. |

*Reused negative check:* `TEAMGUARDSTUDIOABSENT` → `unavailable`, `PROJECT_ACCESS_DENIED` (`0.76 s`, Forge log `00:57:22.196Z`).

## 3. Forge Log Correlation & Console Hygiene

- **Initial 8/11 run (`00:53–01:11Z`):** **15 `INFO`, 0 `WARN`, 0 `ERROR`, 0 writes** (hourly trigger `SCHEDULED_ASSURANCE_DISABLED` confirmed twice at `00:53:43Z` and `01:08:44Z`).
- **Remaining 3-tool run (`01:16–01:22Z`):** **20 `INFO`, 0 `WARN`, 0 `ERROR`, 0 writes, 0 job events** (`release_status_envelope` confirmed `orgId` only with `unknownFieldCount: 0`; `confluence_evidence_refused` / `CONFLUENCE_SPACE_NOT_ALLOWED`; `phase3bState: complete` & `tampered`).
- **Browser console:** **0 TeamGuard app-origin errors.** Only Studio/Jira host `400`/`404`, permissions-policy notices, and blocked Statsig analytics.

## 4. Studio MCP vs. External OAuth MCP Boundary

| Capability | Rovo Studio Connected-Apps MCP (`5.4.0`) | External OAuth MCP (`mcp.atlassian.com/forge/...`) |
|---|---|---|
| Tool discovery (11 tools) | **PASS** (11/11 visible & attached on `Untitled Agent` draft) | **DEFERRED** (Atlassian gateway error `-32014`) |
| Live invocation + debug traces | **PASS** (11/11 verified) | **DEFERRED** (blocked before app handler runs) |
| Semantic parity (`c9c41254…`) & Confluence hash (`9a4063d2…`) | **PASS** | **DEFERRED** |
| Fail-closed refusals (`CONFLUENCE_SPACE_NOT_ALLOWED`, `tampered`, `PROJECT_ACCESS_DENIED`, `DECISION_TARGET_REQUIRED`) | **PASS** | **DEFERRED** |

## 5. External Artifact Locations (Kept Outside Repo)

- Initial 8/11 screenshots: `<local-home>/.gemini/antigravity-cli/brain/4b3979da-db31-4382-bcf3-11d2f763b1b2/studio-mcp-screenshots/`
- Remaining 3-tool screenshots: `<local-home>/.gemini/antigravity-cli/brain/afafb98f-b8f8-4d27-a5fb-1037694e7c73/.system_generated/steps/*/media_0.png`
- Recordings: `<local-home>/.gemini/antigravity-cli/brain/fba0a372-1e89-48bd-a1d2f763b1d0dccc/` and `<local-home>/.gemini/antigravity-cli/brain/afafb98f-b8f8-4d27-a5fb-1037694e7c73/`
