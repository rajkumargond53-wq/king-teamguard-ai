# KING Decision Passport verifier

Checks a Decision Passport offline. No Jira, no Forge, no network.

## Command line
    node verifier/dist/king-verify.mjs verify <passport.json> [--json]
        [--expect-root <sha256>] [--expect-head <sha256>] [--expect-tenant <id>] [--expect-policy <sha256>]
        [--max-age-hours <n>] [--now <time>] [--lean <repo-dir>]
        [--trust <trust-store.json>] [--min-algorithm ML-DSA-65] [--require-signature]
        [--require-trusted-signer]

Exit codes: 0 accepted with limits, 1 rejected, 2 incomplete, 3 findings, 64 wrong usage.
Needs Node 22 or later. `--lean <repo-dir>` replays the Lean kernel with the pinned toolchain (about 75 s) and only then reports the proofs as "kernel replayed here".

## Browser
Open `verifier/dist/king-verify.html` in a browser. It is one file. Its security policy forbids network access.

## What the verdicts mean
- ACCEPTED WITH LIMITS: every present component checked out. Authenticity and execution authorization are still not established.
- INCOMPLETE: nothing failed, but evidence is missing or undecided. Not a pass.
- FINDINGS: the file is intact but the verified history breaks a rule.
- REJECTED: altered, malformed, or does not hold up.

## Signed passports (ML-DSA, FIPS 204)
A passport may carry a `signature` made offline with `pqc/dist/king-pqc.mjs`. The verifier then adds a "Signature (ML-DSA)" component and keeps four things apart: the signature is valid for these exact bytes; the signer is a key in **your** trust store (`--trust`); the content is correct (the other components); execution is authorized (never, here).
- A valid signature from a key that is not in the trust store gives "NOT ESTABLISHED". A key is never trusted for being in the file.
- Revoked keys, retired keys signing after retirement, keys for another tenant, algorithms below `--min-algorithm`, a changed algorithm name, a changed key, an altered signature and a signature over other content are all rejected.
- `--require-signature` only rejects a passport with **no** signature. It does **not** establish who signed: a valid signature by any key, trusted or not, still exits 0 (authenticity `SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED`).
- `--require-trusted-signer` (needs `--trust`) rejects anything short of a trusted signer: unsigned, untrusted key, revoked or expired key, wrong tenant, tampered content. Exit 1 with `SIGNER_NOT_TRUSTED` when the signature is valid but the key is not trusted. **Gate automation on this flag**, or on `summary.trustPolicy.acceptedUnderPolicy` in `--json` output. Use `--expect-tenant` to bind the check to one tenant.
- The JSON summary keeps three facts apart in `summary.trustPolicy`: `signature` (is there a cryptographically valid signature), `signer` (is it a trusted key) and `acceptedUnderPolicy` (is the evidence accepted under the requirement you set).
- Samples: `passport-signed.json` with `trust-store-sample.json` (trusted signer); `passport-signed-by-untrusted-key.json` (valid signature, signer not established); `passport-signed-bitflip.json`, `passport-signed-forged-content.json`, `passport-forged-signed-by-untrusted-key.json` (rejected); `trust-store-revoked.json` (key revoked). The sample keys were made in memory and discarded.
- Signing times are claimed by the signer. Replaying a genuine old signed passport verifies again; pin `--expect-root`, `--expect-head` or `--max-age-hours` if freshness matters.
- This is not a claim of absolute or permanent security. ML-DSA is designed to resist known quantum attacks on its lattice assumptions; those assumptions could fail.

A passport without a signature is not signed. Pin a root digest or audit head hash received some other way (`--expect-root`, `--expect-head`) to rule out a substituted file or a cut-off tail.

## Rebuild
From `static/main-custom-ui`: `npm run build:verifier` (also rewrites `verifier/samples/` and `dist/SHA256SUMS`). Rebuild after any change under `src/` or after `formal-assurance/verify.sh --write`; a test fails on a stale build.
Samples are synthetic. Benchmark: `node ../../verifier/benchmark.mjs`.
