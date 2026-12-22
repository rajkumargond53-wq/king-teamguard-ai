# KING TeamGuard AI

**Zero-egress Atlassian Forge Cloud release intelligence** — deterministic CPM & 1,000-run Monte Carlo forecasting, recovery plans, honest historical calibration, Lean 4 formal proofs, post-quantum **ML-DSA-65** Decision Passports, offline `king-verify` verification, and native **Rovo Agent / MCP** tools.

| Attribute | Verified Value |
|---|---|
| **App ID** | `ari:cloud:ecosystem::app/a8565ed0-6897-4be6-8e19-860b24c956a7` |
| **Production Release** | **`3.0.0` OFF** (`Build a19df68`, `king-teamguard-ai.atlassian.net`, major `3`, `Up-to-date`) |
| **Runs on Atlassian** | **Eligible** (verified via `forge eligibility --environment production` + Admin badge) |
| **Runtime & Egress** | Forge `nodejs24.x`, `arm64`, `256 MB`, **`egresses: []`** (zero external network calls) |
| **Manifest Scopes** | Exact **6**: `read:jira-work`, `write:jira-work` *(OFF outside Dev)*, `storage:app`, `read:graph:issue:jira`, `read:graph:project:jira`, `read:page:confluence` |
| **Modules** | `jira:globalPage`, `jira:adminPage`, `jira:issuePanel`, `rovo:agent` (`13` actions), `rovo:mcp` (`11` read-only `GET` tools), `governance` Custom Entity |

---

## Quickstart for Judges (Zero Jira History Required)

See the full guide: **[docs/judge-experience/INSTALL_AND_QUICKSTART.md](docs/judge-experience/INSTALL_AND_QUICKSTART.md)**.

1. Open **Jira → Apps → TeamGuard AI**.
2. Click **Start the 3-minute evaluation** (uses the bundled 28-issue synthetic sandbox — zero Jira history or Rovo license required).
3. Watch **Step 1** run CPM + 1,000-run Monte Carlo (`AT RISK · 40.1% → 77.1%` recovery).
4. Click **Verify now** on **Step 5** to run server-side SHA-256 recomputation.
5. Open **Decision Lab → History & accuracy → Try synthetic 24-release demo** to inspect MAE/Brier backtesting and calibration *(explicitly labeled `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`)*.
6. Open **Decision DNA & Trust Center** to build/download a **Decision Passport** and test tamper detection.

## Offline Verification Without Jira (`king-verify`, Node 24)

```sh
# Cross-release historical receipt (4.18.0)
node verifier/dist/king-verify.mjs verify verifier/samples/historical/4.18.0/passport-valid.json

# ML-DSA-65 signed passport (trusted signer required)
node verifier/dist/king-verify.mjs verify verifier/samples/passport-signed.json \
  --trust verifier/samples/trust-store-sample.json --require-trusted-signer

# Tampered signature (expected rejection, non-zero exit)
node verifier/dist/king-verify.mjs verify verifier/samples/passport-signed-bitflip.json \
  --trust verifier/samples/trust-store-sample.json --require-trusted-signer
```

## Key Evidence & Documentation

- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Production `3.0.0` OFF Release Report:** [docs/release-candidate/production-3.0.0-a19df68.md](docs/release-candidate/production-3.0.0-a19df68.md)
- **Devpost Copy & `<5 min` Narration:** [docs/submission/DEVPOST_AND_NARRATION.md](docs/submission/DEVPOST_AND_NARRATION.md)
- **Privacy Policy:** [docs/submission/PRIVACY_POLICY.md](docs/submission/PRIVACY_POLICY.md)
- **Terms of Service:** [docs/submission/TERMS_OF_SERVICE.md](docs/submission/TERMS_OF_SERVICE.md)
- **Security Policy:** [SECURITY.md](SECURITY.md)
- **Third-Party Notices & Licensing:** [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) *(Original code MIT license draft in [docs/submission/MIT_LICENSE_DRAFT.md](docs/submission/MIT_LICENSE_DRAFT.md) — pending owner approval before publishing as root `LICENSE`.)*
- **Rovo Studio MCP (`11/11 PASS`):** [docs/release-candidate/external-mcp-5.4.0/studio-mcp-acceptance.md](docs/release-candidate/external-mcp-5.4.0/studio-mcp-acceptance.md)
- **Hosted Forge Optimization (P09, `-49.7%` P50 overhead):** [docs/enterprise-scale/p09-hosted-performance-verification/README.md](docs/enterprise-scale/p09-hosted-performance-verification/README.md)
- **Critical Blocker Closure:** [docs/submission/CRITICAL_BLOCKER_CLOSURE.md](docs/submission/CRITICAL_BLOCKER_CLOSURE.md)
- **Formal Proofs & Preservation:** [formal-assurance/](formal-assurance/) · [docs/preservation/README.md](docs/preservation/README.md) · [z3/](z3/) · [pqc/](pqc/)

## Verified Results & Honest Disclosures

- **Release Gates (`a19df68`):** `14/14` PASS (`1,700` Vitest + `232` Playwright = `1,932` tests, `forge lint` clean, `26` Lean 4 theorems, preservation `26/26`, `4× npm audit = 0` on `fa06459`).
- **Fail-closed safety:** Staging and Production unconditionally disable Jira writes, background jobs, and scheduled assurance.
- **Disclosures:** `0/27` live dev-org projects qualified for historical calibration (synthetic demo clearly labeled); Free-plan Jira sites omit Rovo; external OAuth MCP hits Atlassian gateway `-32014` on legacy dual-product Dev installs; Distribution Sharing link awaits owner metadata (`P06`).
