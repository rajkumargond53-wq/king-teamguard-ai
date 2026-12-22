# Third-Party Notices — KING TeamGuard AI

All third-party libraries, SDKs, and toolchains retain their respective upstream licenses and copyrights. **Zero copyleft (`GPL`/`AGPL`/`LGPL`/`MPL`) direct dependencies** were identified in this audit.

*(Original KING TeamGuard AI source code license: **MIT** — `Copyright (c) 2026 Raj Kumar`, see root [LICENSE](LICENSE).)*

## Root Backend (`package.json`)

| Package | Version Spec | License | Runtime / Build |
|---|---|---|---|
| `@forge/api` | `^8.0.0` | Atlassian Forge SDK (`SEE LICENSE IN LICENSE.txt`) | Runtime |
| `@forge/events` | `3.0.12` | Atlassian Forge SDK (`SEE LICENSE IN LICENSE.txt`) | Runtime |
| `@forge/kvs` | `^2.1.3` | Atlassian Forge SDK (`SEE LICENSE IN LICENSE.txt`) | Runtime |
| `@forge/resolver` | `^2.0.0` | Atlassian Forge SDK (`SEE LICENSE IN LICENSE.txt`) | Runtime |

## Custom UI (`static/main-custom-ui/package.json`)

| Package | Version Spec | License | Runtime / Dev |
|---|---|---|---|
| `@atlaskit/css-reset` | `^6.6.2` | `Apache-2.0` | Runtime |
| `@forge/bridge` | `^7.0.0` | Atlassian Forge SDK (`SEE LICENSE IN LICENSE.txt`) | Runtime |
| `react` | `^18.2.0` | `MIT` | Runtime |
| `react-dom` | `^18.2.0` | `MIT` | Runtime |
| `@playwright/test` | `^1.66.0` | `Apache-2.0` | Dev / E2E |
| `@testing-library/jest-dom` | `^8.0.0` | `MIT` | Dev / Test |
| `@testing-library/react` | `^16.3.3` | `MIT` | Dev / Test |
| `@types/node` | `^26.6.12` | `MIT` | Dev / Types |
| `@types/react` | `^18.3.32` | `MIT` | Dev / Types |
| `@types/react-dom` | `^18.3.7` | `MIT` | Dev / Types |
| `@vitejs/plugin-react` | `^6.0.0` | `MIT` | Dev / Build |
| `jsdom` | `^31.2.0` | `MIT` | Dev / Test |
| `typescript` | `^7.0.2` | `Apache-2.0` | Dev / Build |
| `vite` | `^8.0.0` | `MIT` | Dev / Build |
| `vitest` | `^5.1.2` | `MIT` | Dev / Test |

## Post-Quantum Cryptography (`pqc/package.json`)

| Package | Version | License | Notes |
|---|---|---|---|
| `@noble/post-quantum` | `0.8.0` | `MIT` | ML-DSA-65 signing & verification |

## SMT Solver (`z3/package.json`)

| Package | Version | License | Notes |
|---|---|---|---|
| `z3-solver` | `5.5.0` | `MIT` | External Z3 WASM solver (separate from Forge runtime) |

## Formal Verification Toolchain (`formal-assurance/`)

| Component | Version | License | Notes |
|---|---|---|---|
| Lean 4 (`leanprover/lean4`) | `v4.37.0` | `Apache-2.0` | Build/proof-time only; zero external Lake dependencies in `lakefile.toml`; not bundled in Forge runtime |

## Transitive Lockfile Scan Summary (`323` Locked Packages, `0` Unspecified)

- `package-lock.json` (`39` packages): **0 copyleft** (`MIT`, Atlassian Forge SDK, `BSD-2/3-Clause`, `BlueOak-1.0.0`, `0BSD`, `ISC`).
- `pqc/package-lock.json` (`3` packages): **0 copyleft** (`3 MIT`).
- `z3/package-lock.json` (`3` packages): **0 copyleft** (`2 MIT`, `1 0BSD`).
- `static/main-custom-ui/package-lock.json` (`278` packages): **0 strong copyleft (`GPL`/`AGPL`/`LGPL`)**. **12 weak-copyleft `MPL-2.0` dev-only packages:** `lightningcss` and its 11 platform-specific prebuilt binaries (build-time CSS minifier via Vite; unmodified, **not** bundled into runtime JavaScript).

*Transitive npm packages remain governed by their upstream licenses in `package-lock.json`. This is a static lockfile metadata scan, not formal legal counsel.*
