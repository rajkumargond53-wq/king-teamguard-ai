# Premium UI Motion — Local CSS/SVG Upgrade (20 December 2026)

**Status:** local only, **not rebuilt**, **not deployed**. Baseline `6687d7c`. Zero new dependencies, zero replacement architecture, zero changes to root `src/`, `manifest.yml`, `formal-assurance/`, locked engines, or security boundaries.

## What Changed

| File | Change |
|---|---|
| `static/main-custom-ui/src/tokens.css` | Added semantic motion tokens (`--motion-fast: 140ms`, `--motion-base: 220ms`, `--motion-slow: 360ms`, `--motion-ease`, `--motion-ease-out`), automatically overridden by `data-motion='reduced'`, `data-motion='off'`, and `@media (prefers-reduced-motion: reduce)`. |
| `static/main-custom-ui/src/styles.css` | Added lightweight GPU-friendly (`opacity`/`transform`) CSS/SVG animations: modals/dialogs (fade + scale + slide), drawers (slide), command palette (fade + scale), toasts/notifications, progressive disclosures/dropdowns, workspace sections, interactive controls/sidebar/sub-nav, animated SVG/bar graphs (`.percentile-chart rect`, `.tornado-bar`, `.score-track i`, `.load-track i`, `.donut`), real `.waiting` entrance, and explicit `:focus-visible` outlines. |
| `static/main-custom-ui/src/components/Waiting.tsx` | Added optional backwards-compatible `stage?: string | null` prop to display the real backend/phase stage next to the elapsed seconds timer and `Stop waiting` button. **No fake progress percentage or progress bar.** |
| `static/main-custom-ui/src/components/motion.test.tsx` | 4 Vitest cases checking motion tokens, reduced-motion overrides, CSS/SVG keyframes, `Waiting` stage/timer/cancellation with no fake progress, and `Dialog` keyboard accessibility (Escape close, `aria-modal`). |

## Verification (Local, Targeted — `tools/test-accel`)

| Check | Result |
|---|---|
| `node tools/test-accel/run.mjs plan` | Escalated to `full` because `styles.css` is shared; ran targeted `feature appearance` + `tsc` + `motion.test.tsx` as instructed (no full regression). |
| `tsc --noEmit` (UI) | **PASS** |
| Vitest `src/components/motion.test.tsx` | **4/4 PASS** (`792 ms`) |
| `node tools/test-accel/run.mjs feature appearance --workers=2` (outside sandbox) | **21/21 PASS** (`102,960 ms`, 0 retries) — all 4 appearances × 6 accents (8,055 texts each, lowest contrast `5.37:1`–`8.46:1`), `320 px`–`1440 px` + `360 px`/`768 px` new views, `prefers-reduced-motion`, forced colors, keyboard focus |
| `node docs/preservation/check.mjs` | **PASS** (`problems: []`) |
| `git diff --stat src/ manifest.yml formal-assurance/` | **0 lines changed** |
| `git diff --check` | clean |

## Not Done (As Instructed)

- No full regression, no UI bundle rebuild, no deployment, no push or merge.
- Rebuild and run `full-release` gates before any approved Development deployment.
