# Intelligent Test Acceleration Pipeline (Local, Zero Dependencies)

Lightweight dependency-aware local test runner using the repository's existing Vitest and Playwright installations. Does **not** modify `static/main-custom-ui/package.json` (which is byte-locked by `docs/preservation/check.mjs`), weaken any test/assertion, or replace mandatory full-release gates.

## Commands

| Command | Purpose |
|---|---|
| `node tools/test-accel/run.mjs plan [--base <ref>]` | Dry-run JSON plan showing tier (`clean`, `docs-only`, `targeted`, `full`) and selected suites |
| `node tools/test-accel/run.mjs smart [--base <ref>] [--workers <n>] [--dry-run]` | Dependency-aware minimal tests from Git changes; escalates conservatively to `full-release` on uncertain/shared/critical impact |
| `node tools/test-accel/run.mjs feature <name\|path> [--workers <n>] [--dry-run]` | Run one named feature slice (e.g. `immune`, `passport`, `release-evidence`, `incident`, `jobs`, `twin`, `war-room`, `quant`, `solver`, `pqc`, `first-impression`, `appearance`, `ui-shell`) or explicit file/dir path |
| `node tools/test-accel/run.mjs full-release [--workers <n>] [--dry-run]` | Mandatory full regression gate suite (defaults to `--workers=1` for stability on 8 GB RAM) |
| `node tools/test-accel/run.mjs status` | Check whether `.test-accel/evidence.json` is valid or stale for current `HEAD`, working tree, mode, and targets |
| `node tools/test-accel/run.mjs audit` | Static scan of explicit `waitForTimeout` calls and long per-test timeouts in `static/main-custom-ui/e2e/*.spec.ts` |
| `node tools/test-accel/run.mjs benchmark [--workers 1,2,3] [--specs <a,b>]` | Benchmark representative E2E specs across worker counts without running the full suite |

Self-test: `node --test tools/test-accel/test.mjs` (9/9 focused unit tests).

## Measured Worker Benchmark (Apple M1 / 8 GB RAM, 20 Dec 2026)

Representative 5-spec slice (11 tests: `decision-immune`, `decision-war-room`, `decision-twin`, `incident-recurrence`, `calibration`):

| Workers | Wall-Clock Time | Speedup vs. 1 Worker | Notes |
|---:|---:|---:|---|
| 1 | **23.86 s** (`23.0 s` Playwright) | `1.00×` | Conservative default for `full-release` (protects load-sensitive `signature.spec.ts`) |
| 2 | **13.86 s** | **`1.72×`** (`-41.9%`) | Recommended default for local targeted/feature E2E slices |
| 3 | **12.16 s** (`11.5 s` Playwright) | **`1.96×`** (`-49.0%`) | Diminishing returns vs. 2 workers; higher memory RSS (`269–288 MB` vs `223–226 MB` logged in `intelligence_run`) |

*Full 213-test E2E suite baseline remains ~11.3 min at 1 worker and was **not** rerun merely for benchmarking.*

## E2E Wait & Setup Audit Findings (`audit`)

- **8 explicit `waitForTimeout` calls (`5,200 ms` nominal total):**
  - `e2e/competitive.spec.ts:225` (`1500 ms`) — largest candidate to replace with a deterministic state assertion after `release()`.
  - `e2e/intelligence.spec.ts:169` (`800 ms` × 2 = `1600 ms`), `:192` (`900 ms`), `:216` (`400 ms`) — debounce/settle waits.
  - `e2e/first-impression.spec.ts:18` (`400 ms`), `e2e/refinement.spec.ts:41` (`300 ms`), `e2e/experience.spec.ts:101` (`300 ms`).
  - `e2e/workspaces.spec.ts:217` (`600 ms`) — intentional wheel-gesture separation (keep).
- **18 explicit long per-test timeouts (`90–300 s`):** concentrated in ML-DSA `signature.spec.ts`, external Z3 `solver.spec.ts`, `passport.spec.ts`, `appearance.spec.ts`, `decision-intelligence.spec.ts`, `playground.spec.ts`, `policy.spec.ts`, and `release-answers.spec.ts`.
- **Setup:** `playwright.config.ts` already sets `fullyParallel: true` and `reuseExistingServer: !process.env.CI` for Vite dev mode on port `4174`. Existing tests and assertions were **not** modified.

## Safety & Evidence Invalidation

- **Conservative escalation:** changes to `manifest.yml`, `package*.json`, Vite/Vitest/Playwright/TS configs, `formal-assurance/`, `docs/preservation/`, `pqc/`, `z3/`, `verifier/`, `tools/ci/`, locked engines, `App.tsx`, shared E2E helpers, or any unmapped source file automatically escalate `smart` to `full-release`.
- **Docs-only fast path:** pure documentation edits run only `node docs/preservation/check.mjs` and `git diff --check`.
- **Commit-bound evidence:** stored locally in gitignored `.test-accel/evidence.json` keyed by `HEAD`, SHA-256 of `git status` + `git diff`, `mode`, and sorted `targets`. Any commit, edit, mode change, target change, or failed status invalidates prior evidence.
- **Limitations:** static regex import parsing (no full TS AST compiler graph) — compensated by conservative fallback to `full-release`; E2E runs require localhost port binding outside the restricted sandbox; `full-release` does not run `npm audit` (network) automatically — run the 4 audits separately before submission.
