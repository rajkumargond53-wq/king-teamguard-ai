# king-pqc: ML-DSA signatures for Decision Passports

Offline tool. It is **not** part of the Forge app, the browser bundle or the root package. It makes keys, signs passports and manages a trust store. Verification lives in the verifier (`verifier/`) and in the Trust Center.

## What it is built on
- **ML-DSA (FIPS 204)** from `@noble/post-quantum` **0.8.0**, pinned by exact version and registry hash (`package-lock.json`; `npm audit signatures` verifies the registry signature). Its dependencies are `@noble/hashes` and `@noble/curves` 2.5.0. No cryptographic primitive is written in this repository.
- Key protection uses Node's built-in `scrypt` and `aes-256-gcm`. Randomness is the operating system's.
- Parameter sets: ML-DSA-44 (category 2), **ML-DSA-65 (category 3, the default)**, ML-DSA-87 (category 5). The default verifier policy accepts 65 and 87. See the register for the benchmark and the reasoning.

## Commands
```
cd pqc && npm install && npm run build          # builds dist/ (committed)
node pqc/dist/king-pqc.mjs keygen --label "release signer" --out signer.kingkey --public signer.pub.json
node pqc/dist/king-pqc.mjs sign passport.json --key signer.kingkey --out passport.signed.json
node pqc/dist/king-pqc.mjs trust init trust.json --name "my verifiers"
node pqc/dist/king-pqc.mjs trust add trust.json --public signer.pub.json --tenant <tenantId>
node verifier/dist/king-verify.mjs verify passport.signed.json --trust trust.json --expect-tenant <tenantId> --require-trusted-signer   # --require-signature alone does not check who signed
node pqc/dist/king-pqc.mjs trust retire|revoke trust.json --key-id <fingerprint> [--reason <text>]
```
The passphrase comes from a hidden prompt, `--passphrase-file` or `KING_KEY_PASSPHRASE`. It is refused as an argument. Private key files are written with mode 600, never overwritten, and ignored by git (`*.kingkey`).

## Rules
- The signed message is `"KING-TEAMGUARD-PASSPORT-SIGNATURE-v1" 0x00 canonical-JSON(statement)`, signed with the FIPS 204 context `king.passport.signature.v1`. The statement names the passport root, every section digest, the audit head, the tenant, the schema and engine versions, the Z3 evidence digests, the algorithm and the key fingerprint.
- The verifier rebuilds the statement from the passport. A signature never vouches for content the file does not have.
- A key is trusted only through a trust store the verifier was given. The key inside a passport is never trusted for being there.
- Revoked keys reject every signature whatever time it claims. Retired keys accept only signatures claimed before retirement. Signing times are claimed by the signer; nobody certifies them.
- A signature is not execution authorization, not a proof of the contents and not a claim of absolute or permanent security.

## Not done
No hosted signing: a Forge function has no safe place to keep a private key. No timestamp authority, no certificate chain, no hardware token support.
