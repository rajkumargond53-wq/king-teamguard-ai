# Privacy Policy — KING TeamGuard AI

**Effective Date:** December 22, 2026  
**Provider / Vendor:** Raj Kumar — Independent Developer  
**Support & Privacy Contact:** [Rajkumargond53@gmail.com](mailto:Rajkumargond53@gmail.com)  
**Application:** KING TeamGuard AI (`ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`)  
**Repository:** [https://github.com/rajkumargond53-wq/king-teamguard-ai](https://github.com/rajkumargond53-wq/king-teamguard-ai)

## 1. Platform & Data Residency

- KING TeamGuard AI is an **Atlassian Forge Cloud** application running on Atlassian infrastructure (`nodejs24.x`, `arm64`, `256 MB`).
- **Zero external egress (`egresses: []`):** The app makes **no** outbound network calls to third-party servers, external AI providers, analytics endpoints, or developer-operated backends.
- Production `3.0.0` is verified **eligible for Atlassian's "Runs on Atlassian" program**.

## 2. Exact Atlassian Scopes & Data Processed

All product reads execute using the invoking user's permissions (`api.asUser()`) so existing Jira and Confluence access controls and issue security apply.

| Scope | Purpose | Read / Write |
|---|---|---|
| `read:jira-work` | Read authorized Jira projects, issues, dependency links, estimates, and issue history for schedule forecasting, recovery analysis, and verification. | Read |
| `write:jira-work` | Reserved strictly for an explicitly gated, reversible sandbox annotation (`teamguard-deferral-candidate` label). **Disabled unconditionally in Staging and Production**; executable only in `DEVELOPMENT` when explicitly enabled with a single-issue allowlist, diagnostic receipt, and active admin lease. | Hard-gated write (OFF in Production) |
| `storage:app` | Store app-scoped governance state, hash-chained audit ledgers, and (when enabled in Development only) chunked analysis job records inside Atlassian Forge storage (`governance` Custom Entity and Forge KVS). | App storage (Atlassian-hosted) |
| `read:graph:issue:jira` | Read Jira issue graph metadata for the isolated Teamwork Graph pilot panel (`TGEXEC` only). | Read |
| `read:graph:project:jira` | Read Jira project graph metadata for the isolated Teamwork Graph pilot panel (`TGEXEC` only). | Read |
| `read:page:confluence` | Optional read-only Confluence release-evidence binding (`asUser()`, numeric space ID allowlist). | Read |

## 3. Personal Data Storage & Retention

- **Atlassian `accountId` references (Yes — Forge storage >24 hours):** KING TeamGuard AI stores Atlassian `accountId` references (such as `actorAccountId`, `proposedByAccountId`, `authorizedBy`, `configuredBy`, `grantedBy`, and `requester`) **solely inside Atlassian-hosted Forge app storage (`storage:app`)** beyond 24 hours to maintain durable hash-chained governance audit ledgers, approval records, and role-assignment integrity.
- **No external personal data storage:** Because `egresses: []`, the provider does **not** copy, receive, transmit, sell, or share Jira/Confluence content, user emails, display names, or `accountId` values outside the customer's Atlassian Cloud site.
- **Privacy-safe logs:** Diagnostic and timing telemetry emitted to Atlassian Forge logs excludes tenant IDs, account IDs, issue keys, summaries, and raw content.
- **Synthetic demo mode:** The 3-minute Judge Experience and synthetic 24-release History demo process bundled synthetic data only and read zero customer Jira issues.

## 4. Security & Integrity Controls

- Server-side `asUser()` permission checks on all product reads.
- Hash-chained SHA-256 governance audit ledgers, deterministic canonical receipts, post-quantum **ML-DSA-65** Decision Passport signing, Lean 4 formal proofs (`26` theorems), and offline verification tooling (`king-verify`).
- Production and Staging environments enforce a read-only posture (all Jira write, background job, and scheduled assurance flags are disabled unconditionally).

## 5. Data Deletion, User Rights & Contact

- **Access & removal:** Customers control access by managing Jira/Confluence permissions or uninstalling the app from **Atlassian Administration → Apps**. Data stored in Forge app storage is governed by Atlassian's Forge platform retention and deletion policies upon uninstallation.
- **Personal data inquiries & erasure requests:** Because the provider holds no external copy of customer data, requests concerning in-site Forge records or privacy questions may be sent to **[Rajkumargond53@gmail.com](mailto:Rajkumargond53@gmail.com)**. *(Note: automated Atlassian Personal Data Reporting API polling is not implemented in `3.0.0`; see `SECURITY.md` and distribution compliance disclosures.)*

## 6. Changes to This Policy

Material updates will be published at [https://github.com/rajkumargond53-wq/king-teamguard-ai/blob/main/docs/submission/PRIVACY_POLICY.md](https://github.com/rajkumargond53-wq/king-teamguard-ai/blob/main/docs/submission/PRIVACY_POLICY.md) with an updated effective date.
