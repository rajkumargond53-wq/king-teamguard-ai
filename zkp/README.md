# Isolated Local Zero-Knowledge Proof Prototype (`zkp/`)

**Status:** isolated local prototype only (zero new dependencies, **not wired into Forge / UI / `src/`**, **not deployed**, **not production-ready**). Introduced at baseline `06fee3b` (commit `957c595`); hardened to protocol **`king-zkp-release-policy-2`** at baseline `957c595` (see [Hardening](#hardening-protocol-v2-baseline-957c595)). Zero modifications to `package.json`, `src/`, `static/`, `manifest.yml`, `formal-assurance/`, `pqc/`, `z3/`, or `verifier/`.

Files: `zkp/src/secp256k1.mjs` (curve arithmetic, NUMS `H`, bounded scalar sampling), `zkp/src/release-policy-zkp.mjs` (statement, prover, verifier, JSON entry point), `zkp/test.mjs` (`node --test zkp/test.mjs`).

## Established Proof System (Genuine NIZK — Not Hashing, Signatures, Lean, or Z3)

Implemented using peer-reviewed cryptographic primitives over **`secp256k1`** ($y^2 = x^3 + 7 \pmod p$, prime order $q$, cofactor $1$, base point $G$):

1. **Pedersen Commitments** (Pedersen, CRYPTO 1991): $C(v, r) = vG + rH$, perfectly hiding and computationally binding under ECDLP.
2. **Cramer–Damgård–Schoenmakers (CDS) 1-out-of-2 Sigma OR-Proofs** (CRYPTO 1994): proves each committed bit opens to $b_i \in \{0, 1\}$ without revealing $b_i$.
3. **Schnorr Proofs of Knowledge** (CRYPTO 1989 / JoC 1991): proves knowledge of the blinding differences linking the public Pedersen commitments to the bit-decomposition sums.
4. **Single Simultaneous Fiat–Shamir Transform** (CRYPTO 1986): non-interactive challenge computed with length-prefixed SHA-256 over domain tag, generators, full public statement, all bit commitments, and all first-round announcements.

## Release-Policy Claim

### Public Statement (visible to verifier)
- `protocol` (`king-zkp-release-policy-1`), `curve` (`secp256k1`), `generatorH` (canonical NUMS point), `bitWidth` $k$ (default `8`, range $[0, 2^k - 1]$)
- Context bindings: `tenantId`, `policyId`, `passportRoot` (SHA-256), `evidenceRoot` (SHA-256)
- Policy thresholds: `minApprovals` ($T \in [0, 2^k - 1]$), `maxFailedTests` ($F_{\max} \in [0, 2^k - 1]$)
- Pedersen commitments: `approvalsCommitment` ($C_a = aG + r_a H$), `failedTestsCommitment` ($C_f = fG + r_f H$)
- Freshness (v2): `nonce` (32-byte verifier challenge, 64 lowercase hex), `issuedAt` and `expiresAt` (canonical UTC `YYYY-MM-DDTHH:MM:SS.sssZ`, window at most 24 h, default 15 min)

The statement has exactly these 15 fields; any other field is refused. All of them, including the nonce and window, are hashed into the Fiat–Shamir challenge.

### Private Witness (prover-only; never placed in statement or proof)
- `actualApprovals` ($a$), `approvalsBlinding` ($r_a$)
- `actualFailedTests` ($f$), `failedTestsBlinding` ($r_f$)

Counts must be non-negative safe integers of type `number`; blindings must be `bigint` scalars in $[1, q-1]$ (zero is refused because $C = aG$ would not hide $a$).

### Proven Relations
1. Excess $d = a - T \in [0, 2^k - 1]$ with $C_a - TG - \sum 2^i C_{d,i} = \Delta r_a H \implies a \in [T, T + 2^k - 1]$.
2. Failed count $f \in [0, 2^k - 1]$ with $C_f - \sum 2^i C_{f,i} = \Delta r_f H \implies f \ge 0$ (prevents modular wrap-around attacks such as $f = -1 \bmod q$).
3. Slack $s = F_{\max} - f \in [0, 2^k - 1]$ with $F_{\max} G - C_f - \sum 2^i C_{s,i} = \Delta r_s H$. Together with Relation 2 and $2^k \ll q / 2$, this proves $0 \le f \le F_{\max}$ over $\mathbb{Z}$.

## Setup Requirements

- **Transparent setup (no trusted setup ceremony).**
- Second generator $H$ is derived deterministically via SHA-256 try-and-increment (`H_DOMAIN = "KING-ZKP-SECP256K1-H-v1"` + 4-byte counter), so $\log_G(H)$ is computationally unknown to both prover and verifier.
- Zero external binaries or npm packages required (pure Node.js built-ins: `node:crypto`, `BigInt`).

## Security Assumptions

- **Classical Elliptic Curve Discrete Logarithm Problem (ECDLP)** on `secp256k1` (for computational binding of Pedersen commitments and soundness of Schnorr / CDS proofs).
- **Random Oracle Model (SHA-256)** for Fiat–Shamir non-interactivity and NUMS derivation of $H$.
- **Strict encoding:** canonical SEC 1 compressed 33-byte points (finite, on-curve, $x < p$) and canonical scalars in $[0, q - 1]$.
- **Verifier-held freshness:** replay protection depends on the verifier issuing a fresh nonce, passing it back as `expectedNonce`, keeping a reliable clock, and (if it wants single use) keeping its own `seenNonces` set. The prototype holds no state of its own.

## Quantum Resistance & Proof Limitations (Honest Disclosure)

- **NOT quantum-resistant:** Shor's algorithm breaks `secp256k1` ECDLP on a cryptographically relevant quantum computer. (By contrast, this repository's separate **ML-DSA-65** layer provides post-quantum *signatures*, which are **not** ZKPs.)
- **Input provenance / no trusted evidence binding:** a valid proof shows consistency with the Pedersen commitments $C_a, C_f$; it does **not** prove those counts came truthfully from Jira or GitHub (an upstream issuer/oracle must commit/attest to them). `passportRoot` and `evidenceRoot` are bound into the transcript, so a proof cannot be moved to other roots, but nothing checks that the roots are genuine; the verifier result says `contextRootsTrusted: false`.
- **Side-channel hardening:** variable-time JavaScript `BigInt` arithmetic is for local prototype verification only and is **not** constant-time against local CPU timing attacks.
- **Proof size & efficiency:** CDS bit decomposition produces ~12.8 KiB JSON proofs at `bitWidth = 8` (larger than Bulletproofs or SNARKs, which would require approved external dependencies/circuits).
- **Isolated scope:** not integrated into Forge resolvers, Custom UI, or `package.json`. Not production-ready: no independent cryptographic review, no constant-time arithmetic, no persistent replay store.
- **Secret lifetime:** JavaScript `BigInt` values cannot be wiped, so blindings and nonces stay in memory until garbage-collected.

## Original Verification (protocol v1, commit `957c595`; historical)

Local Apple M1 run, Node.js built-in test runner, `bitWidth = 8`, **7/7 passed** (`4,165.37 ms` total):

- Curve parameters, $q \cdot G = \mathcal{O}$, NUMS $H$ reproducibility, strict point decoding: **PASS**
- Valid proofs (standard, non-zero slack, exact boundary): **PASS** (`quantumResistant: false`)
- Privacy sanity check (no plaintext witness or blindings in serialized statement/proof): **PASS**
- Invalid witness rejection (below approvals, above failed tests, overflow, wrong blinding, negative `-1 mod q`): **PASS**
- Tampered proof rejection (commitment, CDS `a0`/`e0`/`z0`, Schnorr `A`/`z`, scalar $\ge q$, infinity, truncated vector): **PASS**
- Public-input mismatch rejection (`tenantId`, `policyId`, `passportRoot`, `evidenceRoot`, `minApprovals`, `maxFailedTests`, `approvalsCommitment`, `failedTestsCommitment`, `bitWidth`, `generatorH`): **PASS**

### Measured Benchmark — v1 as originally recorded (10 trials, `bitWidth = 8`, 1 warm-up)

| Metric | Value |
|---|---|
| Serialized proof JSON size | **13,112 bytes** (~12.8 KiB) |
| Proof generation (`min / p50 / mean / max`) | `95.91 / 96.66 / 96.60 / 97.15 ms` |
| Proof verification (`min / p50 / mean / max`) | `115.74 / 116.35 / 116.41 / 117.47 ms` |
| Process RSS (`before → after`) | `27.43 MB → 28.14 MB` (`+0.71 MB`) |
| Heap used (`before → after`) | `8.46 MB → 11.26 MB` (`+2.80 MB`) |

## Hardening (protocol v2, baseline `957c595`)

Six findings were each confirmed by running a probe against the unchanged `957c595` code before any edit (Node 24.24.0, Apple M1). The proof relations, the CDS and Schnorr verification equations, the NUMS `H` and the curve arithmetic are unchanged; the fixes are at the input boundary, in the transcript (three added fields) and in randomness handling.

| # | Finding | Confirmed on `957c595` | Fix |
|---|---|---|---|
| 1 | **Strict schemas** | Unknown fields in the statement (`approved: true`, `expiresAt`), proof, bit entries and openings were accepted and silently ignored (`valid: true`). | Exact key sets for statement (15), proof (7), bit entry (7), openings (3), Schnorr (2), witness (4) and options. Missing, unknown, symbol, inherited and non-enumerable fields are refused (`SCHEMA_VIOLATION` / `UNSAFE_INPUT`). Numeric fields are type-checked, never coerced. |
| 2 | **Expiry / nonce binding** | No nonce, issue or expiry time; the same proof verified indefinitely (replay). | `nonce`, `issuedAt`, `expiresAt` in the statement and the Fiat–Shamir transcript; protocol bumped to `-2` so v1 proofs are refused. The verifier must pass `expectedNonce` (`NONCE_REQUIRED` / `NONCE_MISMATCH`), checks `EXPIRED` and `NOT_YET_VALID` (5 min max skew), and can pass a `seenNonces` Set (`REPLAYED`; the nonce is recorded only after success). The prover refuses expired statements. |
| 3 | **Witness types** | `BigInt()` coerced `"5"` and `"0x5"` into valid proofs; `5.5` and `null` threw raw `RangeError` / `TypeError`. | Counts must be safe non-negative integers of type `number`; blindings must be `bigint` in $[1, q-1]$; exact witness keys. Errors are `ZkpError` with stable codes (`INVALID_WITNESS_TYPE`, `WEAK_BLINDING`). |
| 4 | **Payload limits** | A proof carrying a 16 MiB junk field verified as valid; no size limit anywhere. | `verifyReleasePolicyProofJson` refuses statement JSON over 4 KiB and proof JSON over 64 KiB (UTF-8 bytes) before `JSON.parse`. Array lengths are checked before any element is read (a sparse length-2^31 array is refused at once). A maximal `bitWidth = 32` proof is 50,553 B. |
| 5 | **Immutable input parsing** | **Soundness break:** fields were read several times (shape check, transcript, verification). A getter that returned one Schnorr announcement to Fiat–Shamir and another to the verification equation produced a **valid** proof for a policy-violating witness (5 failed tests, `maxFailedTests` 2): `valid: true`, 4 accessor reads. | Every input is read once from own data properties of plain objects and arrays into a frozen snapshot; proxies, accessors, holes and exotic prototypes are refused before any read of their values (`UNSAFE_INPUT`; the getter is never called). The transcript and all equations use only the snapshot. Statements, witnesses and proofs returned by the prototype are deeply frozen. |
| 6 | **Randomness handling** | `randomScalar` looped without a bound (a broken generator would hang); a caller-supplied zero blinding was accepted, making $C_a = 5G$, and brute force over 0–255 recovered the private count 5. | Bounded rejection sampling (64 draws, then `RNG_FAILURE`); the source must return exactly 32 bytes. Every scalar drawn for one proof must be distinct from the others and from the witness blindings (a repeated nonce under two challenges leaks a blinding difference), else `RNG_FAILURE`. Zero blindings refused (`WEAK_BLINDING`). The injectable `randomSource` exists only for adversarial tests and must be a CSPRNG in any real use. |

The verifier never throws: every error becomes `{ valid: false, code, message }`, and an unexpected internal error becomes `INTERNAL_ERROR`.

### v2 Verification (`node --test zkp/test.mjs`)

Local Apple M1, Node.js 24.24.0, focused ZKP suite only. **14/14 passed** on the first run (9,691 ms, recorded run). One later edit tightened two assertions (replay guard on one Set; transcript replica matches the real challenge); the suite was rerun and again passed 14/14.

- The 7 original tests, adapted to v2 (each verify passes the issued nonce); the `-1 mod q` case is now refused by witness type and, for every non-negative count, by commitment mismatch.
- F1: 15 schema cases (unknown, missing, symbol, prototype-only, class instance, extra array property, JSON `__proto__`, string-typed numbers, v1 protocol, unknown option).
- F2: nonce required, mismatch and case; inclusive expiry boundary; skew boundary; replay guard, including that a failed attempt does not consume the nonce; nonce, `issuedAt` and `expiresAt` each bound into the proof (re-labelled statements fail with `CHALLENGE_SPLIT_MISMATCH`); invalid windows and timestamps; prover refuses expired or future statements.
- F3: 13 bad count values × 2 fields, 7 bad blinding values, zero blinding, null, array, extra and missing witness keys.
- F4: byte limits (ASCII and multi-byte), oversized input refused in under 250 ms, junk under the limit refused by schema, non-string and invalid JSON, sparse and holey arrays, `bitWidth = 32` round trip through the JSON path.
- F5: the confirmed getter forgery (transcript replica checked against a real proof) is refused with 0 accessor reads; neither of its two values verifies as plain data; proxies on statement, proof, arrays and entries, getters on fields and elements, and non-enumerable fields are refused; outputs are frozen.
- F6: zero, always-≥ q, short and non-byte sources; a constant source; a source replaying the witness blinding; a late repetition after 20 good draws; two honest proofs of one statement share no value.
- Fail-closed fuzzing: 40 seeded single-character damages to the proof JSON; none verified, none threw, no `INTERNAL_ERROR`.

### v2 Benchmark (10 trials, `bitWidth = 8`, 1 warm-up, same machine and session as the baseline rerun)

| Metric | `957c595` (v1) rerun | v2 (this change) |
|---|---|---|
| Proof JSON size | 13,112 B | **13,112 B** (unchanged) |
| Statement JSON size | — | 747 B (limit 4,096) |
| Prove `min / p50 / mean / max` | `100.33 / 101.15 / 102.09 / 107.10 ms` | `100.42 / 104.24 / 112.96 / 171.36 ms` |
| Verify (object) `min / p50 / mean / max` | `120.70 / 122.14 / 123.04 / 132.35 ms` | `112.07 / 115.38 / 116.57 / 131.75 ms` |
| Verify (JSON entry point, incl. parse) | — | `111.93 / 116.11 / 115.66 / 120.43 ms` |
| `bitWidth = 32` proof size | — | 50,553 B (limit 65,536) |

Verification is about 6 % faster at p50 because each point is decoded once instead of twice. The prove p50 difference is within run-to-run noise (one 171 ms outlier raised the v2 mean). Memory figures are not compared: the v2 benchmark runs after 13 other tests in the same process (RSS `40.41 → 42.66 MB`, heap `12.95 → 13.78 MB`), the v1 one after 6 (RSS `26.78 → 27.53 MB`). These are local synthetic timings, not hosted results.

## Approval Required Before Expanding Scope

- Adding external ZKP toolchains/dependencies (e.g., `snarkjs`, `circom`, `@noble/curves`, or Bulletproofs/Halo2/STARK libraries) requires explicit approval.
- Integrating ZKP verification into `src/`, Custom UI, or Forge deployment requires separate approval and full regression testing.
