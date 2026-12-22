# Genuine 4.18.0 fixtures (synthetic data)

Cross-release compatibility fixtures for finding R1. They are **synthetic**: no real customer, repository, CI or Jira data.

| File | Origin |
|---|---|
| `passport-valid.json` | Byte-for-byte `verifier/samples/passport-valid.json` at release 4.18.0 (commit `39c4a8a`). Its proof digests are the 4.18.0 entry in `src/passport/formal-history.json`. |
| `release-evidence-signed.json` | Release evidence bound to that Passport, sealed and signed with ML-DSA-65 during the 4.18.0 hosted acceptance (19 December 2026). The private key was made in memory and discarded; only its public key is in `trust-store.json`. |
| `release-evidence-tampered.json` | The same record with test counts edited after signing. |
| `release-evidence-signed-by-untrusted-key.json` | The same record signed by a second, discarded key that is in no trust store. |
| `release-evidence-commit-changed.json` | A later record for another commit (revalidation). |
| `trust-store.json`, `trust-store-revoked.json` | Public keys only; in the second the signing key is revoked. |

They are checked with a fixed `--now` (for example `2026-12-19T14:00:00Z`), so the tests do not depend on the clock. Never regenerate them: their value is that an earlier release made them.
