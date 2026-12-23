# KING TeamGuard AI — Comprehensive Feature Coverage Matrix (`3f5f6b7`)

> Grounded directly in [`static/main-custom-ui/src/lib/workspaces.ts`](../../static/main-custom-ui/src/lib/workspaces.ts), verified Production `3.0.0` OFF (`Build a19df68`), Development historical captures, and existing DemoTape pipeline.

## A. Primary Workspaces & Nested Views

| ID | Location (Workspace / Tab) | Inputs & Assumptions | Controls & Real Action | Expected Result & Visuals | Business Benefit | Status |
|---|---|---|---|---|---|---|
| **A1** | Executive Command Center → `Overview` | Selected Jira project (`SAM1` live or synthetic) | Project selector, `Refresh and assess decision`, `Review recovery analysis`, `Start the 3-minute evaluation` | Delivery health metrics, deadline probability, risk summary, `LIVE JIRA DATA` badge, `Execution disabled` pill | Instant executive go/no-go clarity inside Jira | **Live** (Prod `3.0.0` OFF) |
| **A2** | Executive Command Center → `Decision brief` | Active forecast / recovery / policy state | Open brief tab, scroll full brief | Plain-language verdict, key drivers, recommended action, constraints & approval posture | Briefs stakeholders without raw math jargon | **Live** (Prod `3.0.0` OFF) |
| **B1** | Decision Lab → `Schedule model` | Jira issues, estimates, `Blocks` links, deadline, seed `314159`, O/M/P overrides | `Run quantitative analysis`, inspect node blast radius | `Analysis measurements` (`Blocking edges`, `Engine latency`, `1000` MC), CPM duration, critical path graph, P50/P80/P95 percentiles, sensitivity tornado, SHA-256 math receipt | Deterministic, auditable schedule risk model | **Live** (synthetic + hosted `4.11.0` real Jira) |
| **B2** | Decision Lab → `Release Rescue` | Baseline forecast, deadline, target probability (`75%`), approval mode, overlap toggle | `Find recovery options`, scroll `Every tested change, each run on its own` | Baseline vs candidate plans (`40.1% → 77.1%` synthetic), probability gain, policy status, trade-off table | Helps PMs choose the lowest-risk rescue option | **Live** (synthetic sandbox; advisory only) |
| **B3** | Decision Lab → `Policy Playground` | Policy rules, plan facts | Inspect rules, run policy check | Rule-by-rule trace, contradictions/conflicts check, eligibility vs approval distinction | Transparent governance before human review | **Live** (Prod `3.0.0` OFF) |
| **B4** | Decision Lab → `Decision intelligence` | Current schedule & policy model | Inspect EVPI/EVPPI, stress-test, minimax regret, Pareto | Ranked trade-offs, robustness scores, information-value guidance | Avoids wasting time on low-value estimates | **Live** (Prod `3.0.0` OFF) |
| **B5** | Decision Lab → `What-if` | Baseline model + counterfactual tweaks | Adjust duration/deadline/overlap assumptions, compare | Before-vs-after delta on deadline odds and P80 finish | Fast rehearsal of schedule changes | **Live** (Prod `3.0.0` OFF) |
| **B6** | Decision Lab → `History & accuracy` | Live project history (`0/27` eligible) or synthetic 24-release demo | Check `Minimum gates`, click `Try synthetic 24-release demo` → `Read history` | Honest abstention gates vs synthetic MAE/Brier comparison (`Hybrid 2.33 d / 0.0509 Brier`, clearly labeled `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`) | Prevents false precision on stale/sparse Jira data | **Live** (abstention real; demo **Synthetic**) |
| **B7** | Decision Lab → `Cross-project` | Up to 5 authorized Jira projects | Inspect cross-project dependencies & risk rollup | Multi-project blocker visibility | Spots upstream cross-team slippage | **Live** (Prod `3.0.0` OFF) |
| **C1** | Sidebar → `Scenario Lab` | Bundled 28-issue, 36-blocking-link synthetic release | Open Scenario Lab, verify banner, inspect baseline, `Return to Jira data` | `SYNTHETIC SCENARIO` banner, clear separation from Jira, instant exit restores `LIVE JIRA DATA` | Zero-setup judge/team evaluation | **Synthetic** (clearly labeled) |
| **D1** | Governance & Execution | Tenant capabilities, environment (`PRODUCTION` vs `DEVELOPMENT`) | Inspect 4-tier boundary legend, expand P15 `Dispatch ownership check`, verify primary & multi-role audits | `Execution disabled`, non-Dev env blocker, `seq 0 verified`, multi-role `verified`, P15 client-side validation (`bad` rejected) | Strict separation of advice vs Jira mutation | **Live** (read-only Prod) / **Historical** (Dev `TGEXEC-5` `E1–R3`, `rev 16/19`, `seq 40`) |
| **E1** | Decision DNA & Trust Center | Active receipt or external JSON / Decision Passport | Inspect SHA-256 lineage, Decision Passport builder, Tamper Lab, `king-verify` pointer | Verifiable hashes, `king-verify.mjs` CLI acceptance (`4.18.0` & ML-DSA-65) and bit-flip rejection (`[exit=1]`) | Offline cryptographic proof without trusting Jira UI | **Live UI** + **Recorded** (PQC / Z3 / CLI) |
| **F1** | Secondary UI (`Judge mode`, `Guide`, `Activity history`, `Settings`, `⌘K`) | Local prefs / session state | Open Judge Experience, scroll `What is verified, and what is not`, open Guide/Settings/themes | Capability ledger separating live vs historical vs unavailable, theme switcher (`4` themes) | Transparent onboarding & auditability | **Live** (Prod `3.0.0` OFF) |

## B. Atlassian Ecosystem Integrations & Engineering Evidence

| ID | Capability | Source / Evidence | Status |
|---|---|---|---|
| **G1** | Jira Cloud (`asUser()`, exact 6 scopes) | `king-teamguard-ai.atlassian.net` (`3.0.0` OFF, `Build a19df68`) | **Live** |
| **G2** | Confluence evidence binding (`7176193` v2, `9a4063d2…`) | `docs/release-candidate/external-mcp-5.4.0/studio-mcp-acceptance.md` | **Historical** (Dev `5.4.0`) |
| **G3** | Native Rovo Agent (`13` actions) | `docs/competitive-upgrade/hosted-3.17.0/17-rovo-verdict.jpg` | **Historical** (Free-plan Prod omits Rovo) |
| **G4** | Native Studio MCP (`11/11` read-only `rovo:mcp` tools) | `studio-mcp-acceptance.md` + 6 Studio trace screenshots | **Historical** (Dev `5.4.0`) |
| **G5** | External OAuth MCP (`mcp.atlassian.com/forge/...`) | `-32014` on dual-product Dev; Staging OAuth timed out awaiting consent | **Unavailable / Unverified** |
| **H1** | P09 Hosted Forge Performance (`-49.7%` P50, `133.0 ms`, `248.7 issues/s`) | `docs/enterprise-scale/p09-hosted-performance-verification/` SVGs | **Verified Evidence** (internal pipeline opt., not Jira vs TeamGuard) |
| **H2** | Engineering Proofs (`1,932` tests, `14/14` gates, `26` Lean theorems, `Runs on Atlassian`) | `production-3.0.0-a19df68.md`, `restricted-staging-3.2.0-a19df68.md` | **Verified Evidence** |
