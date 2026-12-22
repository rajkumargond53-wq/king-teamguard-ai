# Terms of Service — KING TeamGuard AI *(Draft for Owner Review & Publication)*

> **Status:** Draft prepared from verified `manifest.yml` (`a19df68`, Production **`3.0.0` OFF**). **Not yet published at a public URL.** Owner must fill the bracketed placeholders, review legal accuracy, and host these terms at a public HTTPS URL before entering them into Atlassian Developer Console → **Distribution**.

**Effective Date:** `[OWNER REQUIRED: e.g., 2026-12-22]`  
**Provider / Entity:** `[OWNER REQUIRED: Company / Department / Individual Name]`  
**Governing Law / Jurisdiction:** `[OWNER REQUIRED: e.g., Country / State]`  
**Support Contact:** `[OWNER REQUIRED: email@example.com]`  
**Application:** KING TeamGuard AI (`ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`)

## 1. Acceptance of Terms

By installing or using KING TeamGuard AI ("the App") in an Atlassian Cloud site, you agree to these Terms of Service and acknowledge the accompanying Privacy Policy (`[OWNER REQUIRED: Privacy Policy HTTPS URL]`).

## 2. Service Description & Advisory Nature

- KING TeamGuard AI is an Atlassian Forge Cloud application providing schedule forecasting (CPM and 1,000-run Monte Carlo), dependency and recovery analysis, Decision Passports, SHA-256 / ML-DSA-65 receipt verification, Rovo agent/MCP read-only integrations, and governance boundary controls.
- **Advisory output only:** Forecasts, recovery plans, policy evaluations, and synthetic demo scenarios are decision-support outputs and do **not** constitute legal, financial, security-compliance, or guaranteed delivery commitments. Human administrators remain responsible for release decisions.
- **Production read-only posture:** In Production (`3.0.0`), live Jira writes, background analysis jobs, and scheduled assurance are **disabled**.

## 3. Data, Scopes & Third-Party Platform

- The App runs entirely on Atlassian Forge Cloud with zero external network egress (`egresses: []`) and requests only the six declared scopes in `manifest.yml` (`read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence`).
- Availability of Rovo Chat and Rovo Studio MCP depends on the customer's Atlassian Cloud plan (Free-plan Jira sites omit Rovo). External OAuth MCP gateway access is subject to Atlassian platform limitations.

## 4. Acceptable Use

You agree not to misuse the App, attempt to bypass Atlassian permission controls, or rely on synthetic demo datasets (`SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`) as live project telemetry.

## 5. Evaluation & Unlicensed Sharing

- Distributed via Atlassian Forge installation link with `requiresLicense: false` for evaluation (including Codegeist 2026 judging).
- `[OWNER REQUIRED: confirm whether free/evaluation use may be modified or discontinued after judging.]`

## 6. Disclaimers & Limitation of Liability

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE APP IS PROVIDED **"AS IS"** AND **"AS AVAILABLE"** WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, OR NON-INFRINGEMENT. TO THE MAXIMUM EXTENT PERMITTED BY LAW, `[OWNER REQUIRED: Company / Entity Name]` SHALL NOT BE LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR LOSS OF PROFITS OR DATA ARISING FROM USE OF THE APP.

## 7. Termination & Contact

You may stop using or uninstall the App at any time via Atlassian Administration. For questions or support, contact `[OWNER REQUIRED: email@example.com]`.
