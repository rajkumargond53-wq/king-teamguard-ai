# Adaptive Intelligence Interface — Local Rule-Based Presentation Layer (20 December 2026)

**Status:** local only, **not rebuilt**, **not deployed**. Baseline `a98c2f7`. Zero changes to root `src/`, `manifest.yml`, `formal-assurance/`, locked engines, permissions, or security boundaries.

## What Was Added

| File | Role |
|---|---|
| `static/main-custom-ui/src/adaptive/adaptive-intelligence.ts` | Pure, deterministic rule-based adaptation engine deriving role-aware headlines, prioritized risks, progressive disclosure defaults, and contextual workspace actions strictly from actual decision, risk, evidence, recheck, and governance states. |
| `static/main-custom-ui/src/adaptive/AdaptiveIntelligencePanel.tsx` | True progressive-disclosure panel mounted inside `DecisionImmune.tsx` (+15 lines + import). Reuses existing CSS classes and theme tokens (all themes + `390×844` mobile). Detail content mounts only when opened (`onToggle`), avoiding closed-DOM bloat and `role="status"` collisions. |
| `static/main-custom-ui/src/adaptive/adaptive-intelligence.test.tsx` | 4 Vitest cases verifying deterministic non-AI flags, role-lens separation, strict risk prioritization, contextual workspace actions (zero fake Execute/Approve buttons), live vs synthetic provenance, UI lens switching, and no `role="status"` collision. |

## Guarantees

- **Deterministic rule-based adaptation only:** `mode: 'DETERMINISTIC_RULES'`, `usesGenerativeAi: false`. Explicitly labeled **"Rule-based · not AI"** and distinguishes rule-based presentation from generative AI inference.
- **No fabricated intelligence:** derives every headline, risk, and action strictly from actual `DecisionImmune`, `useImmuneEvidence`, `useAssuranceRecheck`, and runtime error states.
- **Never infers authorization from UI roles:** `presentationOnlyRoleLens: true`, `authorizationGranted: false`. Role lenses (`Executive`, `Release Manager`, `Engineer`, `Auditor`) adjust wording and progressive disclosure only.
- **Prioritized risks:** deterministic severity ordering (`critical` → `high` → `medium` → `low`), separating live Jira data from synthetic scenarios.
- **Existing workspaces & themes:** navigates strictly to existing `decision-lab` and `decision-trust` workspaces; reuses `.help`, `.receipt-actions`, `.button`, `.panel-tag`, `.plain-list`, and `.muted` with zero hardcoded light/dark colors.

## Verification (Local, Targeted — `tools/test-accel`)

| Check | Result |
|---|---|
| `node tools/test-accel/run.mjs plan` | `tier: targeted` (5 Vitest files, 1 E2E spec) |
| `tsc --noEmit` (UI) | **PASS** |
| Vitest targeted (5 files, incl. 4 new `adaptive-intelligence.test.tsx` tests) | **45/45 PASS** (`1.81 s`) |
| Playwright targeted (`e2e/decision-immune.spec.ts`, incl. phone viewport) | **2/2 PASS** (`9.5 s`, 0 retries) |
| `node tools/test-accel/run.mjs smart --workers=2` total | **PASS** (`13,450 ms`, outside sandbox) |
| `node docs/preservation/check.mjs` | **PASS** (`problems: []`) |
| `git diff --stat src/ manifest.yml formal-assurance/` | **0 lines changed** |
| `git diff --check` | clean |

**Failure history (preserved honestly):** first targeted run failed 1 existing test (`DecisionImmune.test.tsx` — `cancels locally and rejects a late reply without retrying`) because the initially closed `<details>` body rendered `view.summary` verbatim in the DOM, causing duplicate text matches. Switched `AdaptiveIntelligencePanel` to true progressive disclosure (mounting details body only when opened), and the rerun passed **45/45** + **2/2**.

## Not Done (As Instructed)

- No UI bundle rebuild, no deployment, no full regression, no push or merge.
- Rebuild and run full `full-release` gates before any approved Development deployment.
