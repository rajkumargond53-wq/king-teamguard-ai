# Security Policy — KING TeamGuard AI

## Reporting a Vulnerability

Please report suspected security vulnerabilities privately by emailing **[Rajkumargond53@gmail.com](mailto:Rajkumargond53@gmail.com)** with:
- A concise description of the issue and affected component or release version (e.g., Production `3.0.0`, `Build a19df68`).
- Steps to reproduce or minimal sanitized proof of concept.
- Potential impact assessment.

Please do **not** open public GitHub issues containing exploit details, credentials, or private Jira/Confluence data.

## Security Architecture & Boundaries

- **Zero external egress (`egresses: []`):** Runs entirely on Atlassian Forge Cloud (`nodejs24.x`, `arm64`, `256 MB`, **`Runs on Atlassian` eligible** on Production `3.0.0`).
- **User-permission isolation:** Product REST reads execute via `api.asUser()` so Jira and Confluence permissions and issue security apply.
- **Exact 6 manifest scopes (`manifest.yml`):** `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`.
- **Fail-closed write isolation:** The five write-classified resolvers refuse execution unconditionally outside `DEVELOPMENT`. Background analysis jobs (`TEAMGUARD_ANALYSIS_JOBS`) and scheduled assurance (`TEAMGUARD_SCHEDULED_ASSURANCE`) are likewise gated on `DEVELOPMENT` + explicit env flags and remain **OFF** everywhere in Staging and Production.
- **Integrity & assurance stack:** Hash-chained SHA-256 governance ledgers, canonical deterministic receipts, post-quantum **ML-DSA-65** Decision Passports (`pqc/`), **26** kernel-checked Lean 4 theorems (`formal-assurance/`), external Z3 solver evidence (`z3/`), and standalone offline verification (`verifier/`).

## Known Security & Compliance Disclosures

- **Personal data in Forge storage:** Atlassian `accountId` references are retained in Atlassian-hosted Forge app storage (`storage:app`) beyond 24 hours for durable audit ledgers, governance decisions, and role assignments. Automated Atlassian Personal Data Reporting API polling is not implemented in `3.0.0` (no external backend exists; data resides solely in Forge storage).
- **External OAuth MCP gateway (`-32014`):** All `11/11` `rovo:mcp` tools are verified in native Rovo Studio Connected Apps; external OAuth endpoint hits Atlassian gateway `-32014` on legacy dual Jira+Confluence Dev installs. TeamGuard does **not** weaken `asUser()` to `asApp()`.
- **Open hosted verification items:** Direct hosted negative payload checks (`N1`, `N3`, `N4`, `N6`, direct `N5`), hosted `F4`/`F5`/`M2` checks, and 4-account hosted multi-role writes (`P10`) remain unexecuted hosted (local integration suites pass).

See also [SECURITY_BASELINE.md](SECURITY_BASELINE.md) and [PRIVACY_POLICY.md](docs/submission/PRIVACY_POLICY.md).
