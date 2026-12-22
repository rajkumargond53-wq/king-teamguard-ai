# Terms of Service — KING TeamGuard AI

**Effective Date:** December 22, 2026  
**Provider / Vendor:** Raj Kumar — Independent Developer  
**Governing Law:** India  
**Support Contact:** [Rajkumargond53@gmail.com](mailto:Rajkumargond53@gmail.com)  
**Application:** KING TeamGuard AI (`ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`)  
**Privacy Policy:** [https://github.com/rajkumargond53-wq/king-teamguard-ai/blob/main/docs/submission/PRIVACY_POLICY.md](https://github.com/rajkumargond53-wq/king-teamguard-ai/blob/main/docs/submission/PRIVACY_POLICY.md)

## 1. Acceptance of Terms

By installing or using KING TeamGuard AI ("the App") in an Atlassian Cloud site, you agree to these Terms of Service and acknowledge the accompanying Privacy Policy linked above.

## 2. Service Description & Advisory Nature

- KING TeamGuard AI is an Atlassian Forge Cloud application providing schedule forecasting (CPM and 1,000-run Monte Carlo), dependency and recovery analysis, Decision Passports, SHA-256 / ML-DSA-65 receipt verification, Rovo agent and MCP read-only integrations, and governance boundary controls.
- **Advisory output only:** Forecasts, recovery plans, policy evaluations, and synthetic demo scenarios are decision-support outputs and do **not** constitute legal, financial, security-compliance, or guaranteed delivery commitments. Human administrators remain responsible for release decisions.
- **Production read-only posture:** In Production (`3.0.0`), live Jira writes, background analysis jobs, and scheduled assurance are **disabled**.

## 3. Data, Scopes & Third-Party Platform

- The App runs entirely on Atlassian Forge Cloud with zero external network egress (`egresses: []`) and requests only the six declared scopes in `manifest.yml`: `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, and `read:page:confluence`.
- Atlassian `accountId` references are stored solely inside Atlassian-hosted Forge app storage (`storage:app`) beyond 24 hours for durable governance audit ledgers and approvals, as detailed in the Privacy Policy.
- Availability of Rovo Chat and Rovo Studio MCP depends on the customer's Atlassian Cloud plan (Free-plan Jira sites omit Rovo). External OAuth MCP gateway access is subject to Atlassian platform limitations.

## 4. Acceptable Use

You agree not to misuse the App, attempt to bypass Atlassian permission controls, or represent bundled synthetic demo datasets (`SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`) as live project telemetry.

## 5. Evaluation & Unlicensed Sharing

- Distributed via Atlassian Forge installation link with `requiresLicense: false` for evaluation (including Codegeist 2026 judging). Free evaluation availability may be updated, paused, or discontinued after the judging period.

## 6. Disclaimers & Limitation of Liability

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE APP IS PROVIDED **"AS IS"** AND **"AS AVAILABLE"** WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, OR NON-INFRINGEMENT. TO THE MAXIMUM EXTENT PERMITTED BY LAW, RAJ KUMAR — INDEPENDENT DEVELOPER SHALL NOT BE LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR LOSS OF PROFITS OR DATA ARISING FROM USE OF THE APP.

## 7. Governing Law, Termination & Contact

These Terms are governed by the laws of **India**, without regard to conflict-of-law principles. You may stop using or uninstall the App at any time via Atlassian Administration. For questions or support, contact **[Rajkumargond53@gmail.com](mailto:Rajkumargond53@gmail.com)**.
