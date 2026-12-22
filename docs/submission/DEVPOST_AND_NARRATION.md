# KING TeamGuard AI — Final Video Narration (`<5 min`, P21) & Devpost Submission Copy (P24)

> **Evidence anchor:** Production **`3.0.0` OFF** (`Build a19df68`, `king-teamguard-ai.atlassian.net`, `Runs on Atlassian` eligible, exact 6 scopes, `egresses: []`). Every number below is taken directly from verified repo artifacts — zero invented claims.
> **Submission deadlines:** Internal target **22 Dec 2026, 18:00 IST** · Official Devpost cutoff per rules docs: **22 Dec 2026, 12:00 p.m. PST** (`23 Dec 2026, 01:30 IST`).

---

## 1. Final Demo Video Narration Script (`4:15` target — safely under `5:00`, **P21**)

| Time | Visual / Screen | Spoken Narration (Read Aloud) |
|---|---|---|
| **0:00 – 0:25** | Title slide → Jira Global Page `KING TeamGuard AI` (`Build a19df68`, `Execution disabled`, `Runs on Atlassian` eligible) | *"Release teams make high-stakes go/no-go calls inside Jira—but when forecasts disagree or slip, nobody can prove which dependencies drove the risk or whether the math was altered. Meet **KING TeamGuard AI**: a zero-egress, 'Runs on Atlassian' Forge Cloud app that turns Jira dependency graphs into deterministic, cryptographically verifiable release decisions—without asking you to trust a black box."* |
| **0:25 – 1:15** | Click **Start the 3-minute evaluation** (Synthetic Sandbox, `28` issues, `36` blocking links) → Step 1 `AT RISK · 40.1% → 77.1%` → Step 5 `Verify now` → `Verified` | *"Judges don't need Jira history or Rovo to test it. One click launches the 3-minute evaluation on a bundled 28-issue synthetic sandbox. TeamGuard runs its CPM and 1,000-iteration Monte Carlo engine, flags the release `AT RISK` at 40.1%, and searches recovery options to reach 77.1%. On Step 5, the server recalculates the forecast from scratch and confirms every SHA-256 hash matches."* |
| **1:15 – 1:55** | **Decision Lab → History & accuracy** → show live abstention gates (`Minimum gates`, `0/27` eligible) → click **Try synthetic 24-release demo** (`Hybrid 2.33 d MAE / 0.0509 Brier`, clearly labeled `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`) | *"Honesty beats fake precision. Across all 27 live Jira projects in our test org, none met our minimum gates of 20 fresh finished issues and dated released versions—so TeamGuard abstains rather than inventing accuracy. To inspect the calibration engine itself, one click opens our explicitly labeled synthetic 24-release demo, comparing cycle-time, throughput, and hybrid forecasts with MAE and Brier scores."* |
| **1:55 – 2:35** | **Trust Center** → Decision Passport & `king-verify` pointer → terminal showing `node verifier/dist/king-verify.mjs verify` accepting `4.18.0` & `passport-signed.json` (ML-DSA-65) and rejecting `passport-signed-bitflip.json` | *"Every decision exports as a tamper-evident Decision Passport signed with post-quantum **ML-DSA-65** and anchored by canonical SHA-256 hashes—plus **26** kernel-checked Lean 4 theorems verifying our core policy and approval invariants. Anyone can verify or detect a single flipped bit offline with `king-verify`, with zero Jira access—even across historical release `4.18.0`."* |
| **2:35 – 3:15** | **Governance Workspace** (`Production 3.0.0 OFF`: non-Dev blocker, 4-tier boundary legend, P15 `Dispatch ownership check`, primary & multi-role audit chains `verified`) + brief callout slide of Development `TGEXEC-5` `E1`/`R1`/`E2`/`R2`/`E3`/`R3` evidence | *"TeamGuard strictly separates advice from action. In Production and Staging, every Jira write, background job, and scheduled assurance trigger is unconditionally disabled. On our isolated Development sandbox `TGEXEC-5`, we verified fenced single-issue execution, rollback conflict detection, live lease revocation, and hash-chained audit verification—leaving all 8 protected fixtures untouched."* |
| **3:15 – 3:45** | Architecture / Benchmark slide: **Rovo Agent (13 actions)** + **Studio MCP (11/11 read-only tools verified)** + **P09 hosted Forge optimization** (`264.5 → 133.0 ms` P50 overhead, `-49.7%`, `248.7 issues/s`) | *"Inside Atlassian's ecosystem, TeamGuard exposes a 13-action Rovo agent and 11 read-only `rovo:mcp` tools—verified 11-for-11 in Rovo Studio Connected Apps. And by parallelizing authorization with Jira reads and switching chunked KVS writes to atomic `store.transact()`, we cut real hosted Forge per-page overhead in half—from 264.5 ms to 133.0 ms P50—with zero errors or HTTP 429s."* |
| **3:45 – 4:15** | Closing slide: summary of verified proofs (`1,932` tests, `14/14` gates, `26` Lean theorems, `Runs on Atlassian` eligible) + honest disclosures (`0/27` live calibration, Free-plan Rovo, external OAuth MCP `-32014`) | *"That's KING TeamGuard AI: 1,932 passing tests, 14 of 14 release gates, 26 Lean 4 theorems, ML-DSA-65 signed Decision Passports, zero external egress, and complete honesty about what is verified versus disabled. Built for Atlassian Forge Cloud. Thank you."* |

*Recording tip:* Keep all personal/account emails and unrelated browser tabs hidden. Show `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY` clearly during the History segment.

---

## 2. Devpost Submission Package (**P24**, Ready to Paste)

### Project Name
**KING TeamGuard AI**

### Tagline (short)
Zero-egress Forge Cloud release intelligence with CPM/Monte Carlo forecasting, recovery plans, Lean 4 proofs, ML-DSA-65 Decision Passports, and Rovo/MCP tools.

### Target Categories
- **Primary:** Apps for Software Teams
- **Consider bonus:** Best Agents (`rovo:agent`, 13 actions) · Atlassian MCP (`rovo:mcp`, 11 read-only tools verified in Studio Connected Apps — *note external OAuth gateway `-32014` limitation honestly*)

### Elevator Pitch / Inspiration
Engineering leaders make release go/no-go calls inside Jira, yet traditional dashboards hide dependency compounding, silently extrapolate stale data, and leave no tamper-evident record of *why* a decision was made. **KING TeamGuard AI** runs 100% on Atlassian Forge Cloud (`egresses: []`, **`Runs on Atlassian` eligible**) to turn Jira dependency graphs into deterministic, auditable, cryptographically verifiable release decisions—with fail-closed governance separating advisory math from Jira writes.

### What It Does
1. **Deterministic & Probabilistic Forecasting:** Critical Path Method (CPM) + 1,000-run Monte Carlo engine over Jira `Blocks` dependency graphs (`asUser()` reads), plus Release Rescue search (`40.1% → 77.1%` in the bundled 28-issue synthetic sandbox).
2. **Honest Historical Calibration & Abstention:** Enforces minimum data gates (`≥20` fresh finished issues `≤180 d`, `≥5` backtest releases, `≥20` calibration releases). Abstains honestly when data is insufficient (`0/27` live org projects qualified); ships a clearly labeled synthetic 24-release demo (`Hybrid 2.33 d MAE / 0.0509 Brier`).
3. **Verifiable Assurance & Offline Trust:** SHA-256 canonical receipts, post-quantum **ML-DSA-65** signed Decision Passports, **26** kernel-checked Lean 4 theorems, external Z3 solver evidence, and standalone offline `king-verify` CLI/HTML verification (including cross-release `4.18.0` verification).
4. **Rovo Agent & Native MCP:** `teamguard-decision-agent` (`13` actions) and `teamguard-intelligence-mcp` (`11` read-only `GET` `rovo:mcp` tools — **11/11 verified** via Rovo Studio Connected Apps debug traces on Development).
5. **Fail-Closed Governance:** Hash-chained audit ledgers, multi-role policy enforcement, admin-only P15 dispatch ownership check, and strict environment isolation (Staging and Production unconditionally refuse writes, background jobs, and scheduled assurance).

### How We Built It (Architecture)
- **Platform:** Atlassian Forge Cloud (`nodejs24.x`, `arm64`, `256 MB`, zero external egress, **`Runs on Atlassian` eligible** on Production `3.0.0`).
- **UI:** Custom UI (React 18 + TypeScript + Vite) across `jira:globalPage`, `jira:adminPage`, and `jira:issuePanel`, with 4 themes and mobile (`390×844`) support.
- **Exact 6 Scopes (`manifest.yml`):** `read:jira-work`, `write:jira-work` *(hard-gated OFF outside Development)*, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`.
- **Storage:** One locked `governance` Custom Entity + Forge KVS with atomic `store.transact()` for chunked analysis jobs.
- **Verification Stack:** Lean 4 (`26` theorems), Z3 solver, ML-DSA-65 (`pqc/`), offline `king-verify` (`verifier/`), Playwright E2E + Vitest.

### Measured Evidence & Performance
- **Release Gate Suite (`a19df68`):** **`14/14` PASS** (`1,700` Vitest + `232` Playwright = **`1,932` passing tests**, `forge lint` clean, preservation `26/26`, Lean `26` theorems, `4× npm audit = 0` on `fa06459`).
- **Hosted Forge Optimization (P09, real Atlassian Cloud, `n=72` → `n=71`):** Parallelized auth + Jira read and atomic `store.transact()` cut TeamGuard per-page overhead from **`264.5 ms` → `133.0 ms` P50 (`-49.7%`)**, mean **`310.3 ms` → `155.7 ms` (`-49.8%`)**, raising full-page throughput **`194.2` → `248.7 issues/s` (`+28.1%`)** with `0` errors / `0` HTTP 429s.
- **Production `3.0.0` OFF (`king-teamguard-ai.atlassian.net`):** Deployed `2026-12-22T11:10:44Z`, upgraded to major `3`, `/browser` read-only acceptance PASS (`0` TeamGuard errors, `0` mutations, **`Runs on Atlassian` eligible**).
- **Development Live Sandbox Evidence (`TGEXEC-5`):** Fenced execution/rollback (`E1`/`R1`, `E2`/`R2`, `E3`/`R3` conflict detection), live lease revocation (`rev 16`, `rev 19`), `F2` isolation, `N2` stale snapshot refusal, P15 live ownership read (`66409`=`unowned`), primary audit `seq 40` verified — restored to OFF with all 8 protected fixtures intact.

### Honest Limitations & Disclosures
- **Distribution link (P06):** Production `3.0.0` is live and eligible; Developer Console Sharing link awaits owner-supplied `Company/Department`, support contact, Privacy Policy URL, and Terms of Service URL.
- **Fresh-site install (P02):** Not yet verified on a brand-new unused site (all 3 org sites already host TeamGuard).
- **External OAuth MCP (`-32014`):** All `11/11` `rovo:mcp` tools work natively in Rovo Studio Connected Apps; external OAuth endpoint hits Atlassian gateway error `-32014` on legacy dual Jira+Confluence Dev installs (no `app.compatibility` migration applied). Free-plan Jira sites omit Rovo.
- **Live Jira historical calibration:** `0/27` projects in the dev org met minimum gates; positive accuracy metrics are explicitly synthetic (`SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`).
- **Write & governance negative coverage:** Staging/Production enforce read-only OFF posture unconditionally. Direct hosted negative payload checks (`N1`, `N3`, `N4`, `N6`, direct `N5`), `F4`/`F5`/`M2` hosted checks, and 4-account hosted multi-role writes (`P10`) remain unexecuted hosted (local integration tests pass).

### Placeholders to Fill Before Submitting Devpost
- `[OWNER REQUIRED: Public YouTube demo URL (<5 min)]`
- **Forge Distribution Jira installation link (major `3` / `a19df68`, verified read-only):** `https://developer.atlassian.com/console/install/a8565ed0-6897-4be6-8e19-860b24c956a7?signature=AYABeDxC9lruA4YpRdLg4q%2BKzHsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBLGVfiKe%2BFPl5pYgD2An%2BnQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDAdp%2BNc0tlDPRHKV3QIBEIA76PBCNdaUFfTfahwcaifK4%2BY7ZtNBcjQvYxZfKvPHvRZuH%2FW799mv6lH5exzrjER37yDuOnZIa6adPHoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHTLf5IPpngHz64%2BCDsVVBiAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMe%2BArTHs4nXp7pW4AAgEQgDu94RUbD9MD%2FWm3rht%2Fq969eDa24rhp2MsatQ7%2F5Bh5zZ44pSWE%2F7JxmbTVaCfjcys4K1%2Fo3%2BZlIZWySgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfxySNZQB7e0ouTspIQWZJ8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy%2FaesQO6qAMyMx39ACARCAOyTRKCKJ5g858NwSd%2BuK60rxcYq0u%2BdQwqAfiXgDGe4FT8foFZkYhq3tyWFplEYULsrosc7yiieVG2XjAgAAAAAMAAAQAAAAAAAAAAAAAAAAAKi1tqD0utYqDMSmzcbrmLD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLyHmi8Zfl0D44h6H4Cd96CB47jvdl6YF2zi%2FEco7n9cXwxiQEIR8AmYHGwvUc59RROUhzoZ39HLON0VHNJJRxh5Mk%3D&product=jira`
- **Public Git repository URL (P25 `PASS`, sanitized):** https://github.com/rajkumargond53-wq/king-teamguard-ai
- `[OWNER REQUIRED: Team member / entrant eligibility details]`
