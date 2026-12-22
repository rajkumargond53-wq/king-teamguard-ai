# Privacy Policy — KING TeamGuard AI *(Draft for Owner Review & Publication)*

> **Status:** Draft prepared from verified `manifest.yml` (`a19df68`, Production **`3.0.0` OFF**). **Not yet published at a public URL.** Owner must fill the bracketed placeholders, review legal accuracy, and host this policy at a public HTTPS URL before entering it into Atlassian Developer Console → **Distribution**.

**Effective Date:** `[OWNER REQUIRED: e.g., 2026-12-22]`  
**Provider / Entity:** `[OWNER REQUIRED: Company / Department / Individual Name]`  
**Support & Privacy Contact:** `[OWNER REQUIRED: email@example.com]`  
**Application:** KING TeamGuard AI (`ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7`)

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

## 3. What We Collect & Retain

- **No external personal data collection:** Because `egresses: []`, the provider does not receive, copy, sell, or share Jira/Confluence content, account emails, or user profiles outside the customer's Atlassian Cloud site.
- **In-site Forge storage:** Governance audit entries and sandbox metadata (when used) remain inside Atlassian-hosted Forge app storage for that installation. Telemetry emitted to Atlassian Forge logs excludes tenant IDs, account IDs, issue keys, summaries, and raw content in verified privacy-safe diagnostic/timing paths.
- **Synthetic demo mode:** The 3-minute Judge Experience and synthetic 24-release History demo process bundled synthetic data only and read zero customer Jira issues.

## 4. Security & Integrity Controls

- Server-side `asUser()` permission checks on product reads.
- Hash-chained SHA-256 governance audit ledgers, deterministic canonical receipts, and offline verification tooling (`king-verify`).
- Production environment enforces read-only posture (all write, background job, and scheduled assurance flags disabled unconditionally).

## 5. Data Deletion, Retention & Your Rights

- Customers control access by managing Jira/Confluence permissions or uninstalling the app from **Atlassian Administration → Apps**.
- Data stored in Forge app storage is governed by Atlassian's Forge platform retention and deletion policies upon uninstallation.
- For privacy questions, data-handling inquiries, or support, contact `[OWNER REQUIRED: email@example.com]`.

## 6. Changes to This Policy

Material updates will be published at `[OWNER REQUIRED: public HTTPS URL]` with an updated effective date.
