# Judge Experience — three-minute guided evaluation

**Status:** local only, baseline `8f25a5e`. Targeted tests pass. **Not rebuilt into `static/main-custom-ui/build/`, not deployed, no hosted evidence.** Full release regression **not run** (see [Verification](#verification)).

## What it is

A drawer (`Judge Experience`) that walks an evaluator through seven steps in about three minutes, using only engines that already exist. It adds no engine, no resolver, no storage, no scope and no dependency.

Entry points (all one click):

- Welcome card: **Start the 3-minute evaluation**. This opens the drawer and immediately runs the existing Enterprise Crisis Lab (`startCrisis`) with the drawer kept open, so the verdict is watched arriving there.
- Top bar: **Judge mode** button (icon only below 560 px).
- Command palette: **Judge Experience: 3-minute evaluation**.
- While a path is running and the drawer is closed, a small dock (`Judge path 2/7 · 1:24`) reopens it.

## Modes

| Mode | Data | What "Run it" does |
|---|---|---|
| **Synthetic sandbox** (default) | 28 made-up issues; nothing from Jira | Existing one-click Crisis Lab: open scenario → forecast → recovery search → verdict |
| **Live Jira** | Projects the user can browse, read as the user | Existing `lab.run()` on the selected projects; "Return to Jira" first if the scenario is open; "Choose project" if none |

A result from the other mode is never credited (`contextMatches`): a synthetic verdict cannot complete the live path, or the reverse. The drawer always shows which data is open (`SYNTHETIC SCENARIO OPEN`, `LIVE JIRA DATA`, `ISOLATED DEMO DATA`).

## The three-minute path

| # | Step | Budget | Reuses | "Done" means |
|---|---|---|---|---|
| 1 | One-click verdict | 0:30 | Monte Carlo + CPM, verdict rules (`buildExecutiveDecision`) | A complete analysis with a verdict is on the page |
| 2 | Decision Immune System | 0:20 | `DecisionImmune` + Continuous Assurance recheck | **Viewed** only (state lives inside that panel) |
| 3 | Recovery options | 0:30 | Release Rescue (`recovery.find`) | A recovery view exists |
| 4 | Decision Twin | 0:25 | `DecisionTwin` | **Viewed** only |
| 5 | Verify the math receipt | 0:25 | `lab.runReceiptVerification('current', …)` | The server check returned verified or rejected |
| 6 | Decision Passport and tamper test | 0:25 | `usePassport().build()`, Integrity Lab | A passport exists in memory |
| 7 | Evidence forensics | 0:25 | `EvidenceInspector` | **Viewed** only |

Total 3:00. The clock is real elapsed time since the drawer was first opened ("Restart the clock" resets it); going over is shown as "over, which is fine". The progress meter counts **steps with a result on the page, never clicks**. Computing actions (Run it, Find options, Verify now, Build it) run in place with the drawer open; "Show me" closes it with the exit animation and takes the judge to the panel.

## Outcomes, risk and next action

- **Measured outcomes** list only figures the page holds: verdict, chance of meeting the deadline (with run count, target, deadline), P80 (with P50/P95), issues and blocking links analysed, the recovery plan and options tested, receipt check, and time from click to verdict. With no result the section says so; nothing is pre-filled.
- **Why this verdict** shows the verdict engine's own reasons and cautions.
- **Next recommended action** comes from the engines' own `improve` text where they give one, otherwise from the path (for example, send the qualifying plan for approval, verify the receipt, build the passport). An approval is described as a record that does not change Jira.

## Verified, experimental, unavailable, simulated

The drawer shows a fixed ledger (`CAPABILITIES` in `judge/judge-path.ts`). Each entry names its basis:

- **Verified**: forecast and verdict, decision intelligence and War Room abstention, Decision Twin, Decision Passport with ML-DSA-65, Release Evidence gate (Production `641382b` hosted acceptance checks 3–19); Decision Immune System (Development 4.27.0 hosted); Continuous Assurance recheck (Development 4.28.0 hosted, one item partial); Lean 4 and Z3 (local build gate, labelled as not a hosted check).
- **Experimental**: this Judge Experience; adaptive role lenses and multi-role governance advisory (local tests only).
- **Unavailable**: background analysis jobs; scheduled monitoring; live GitHub provider evidence; zero-knowledge proofs (isolated prototype, not in the app, not quantum-resistant); Rovo status (not visible to the page).
- **Simulated**: Enterprise Crisis Lab; Integrity/Tamper Lab changes.

This ledger is static text. It must be updated when evidence changes; showing an entry does not upgrade it.

## Popup motion (all `Dialog`-based popups)

`components/Dialog.tsx` now animates closing as well as opening, for every dialog built on it (Judge, Guide, Settings, palette, Evidence Inspector, Activity, confirmations):

- The owner is told **at once**; state never waits on an animation. The exit plays on a detached copy that is `inert`, `aria-hidden`, has no ids, roles or `aria-modal`, keeps checkbox/radio states and scroll position, and is removed after `--motion-fast` (140 ms).
- With motion **Reduced** or **Off**, or the device's reduced-motion setting, or when no motion styles are loaded, there is no copy and no delay.
- `useDialogClose()` lets content close its dialog with the animation and then act.
- Not covered: the issue-details modal and the project picker popover in `App.tsx`, which are not `Dialog`-based. Their behaviour is unchanged.

## Files

- New: `static/main-custom-ui/src/judge/judge-path.ts` (pure model), `judge/JudgeExperience.tsx` (drawer, dock), `judge/judge.test.tsx`, `judge/judge-app.test.tsx`, `static/main-custom-ui/e2e/judge-experience.spec.ts`.
- Changed: `components/Dialog.tsx` (exit motion, `useDialogClose`, `exitDurationMs`), `components/Guide.tsx` (optional `onJudge` on the Welcome card), `jira-admin-page/App.tsx` (session state, snapshot, step actions, entry points, `startCrisis(keepPanel)`), `styles.css` (exit keyframes, judge styles using theme tokens only, container and 560 px rules, reduced-motion and forced-colours rules).
- Unchanged: root `src/`, `manifest.yml`, `formal-assurance/`, `pqc/`, `z3/`, `verifier/`, `package.json` files, `static/main-custom-ui/build/`.

## Verification

Targeted only, through Intelligent Test Acceleration. `node tools/test-accel/run.mjs plan` escalated to **full** because `App.tsx` and `styles.css` are shared files. As instructed, the full release run was **not** done; the affected slices were run instead, with `--workers=2`.

Final run (10:48–10:54 UTC, all on the final code, 0 retries, 0 flaky):

| Slice | Result |
|---|---|
| `feature src/judge` | tsc PASS; Vitest **24/24** (20 model/drawer/dialog-motion + 4 App integration) |
| `feature src/jira-admin-page` | Vitest **12/12** |
| `feature ui-shell` | Vitest **87/87** (`src/components`); Playwright **47/47** (workspaces, stabilization, experience) |
| `feature appearance` | Playwright **21/21** (four themes × six accents, 320–1440 px, layout settings) |
| `feature first-impression` | Vitest **7/7**; Playwright **9/9** |
| `feature immune` | Vitest **64/64**; Playwright **4/4** |
| `feature e2e/judge-experience.spec.ts` | Playwright **7/7** (one-click sandbox verdict and in-place receipt check; open and close motion including reduced motion; 390 px in light, dark, midnight and high-contrast; live mode uses `runDecisionAnalysis` and never loads the scenario) |
| Other dialog specs (direct `npx playwright test`) | Playwright **83/83** (competitive, dashboard, decision-intelligence, intelligence, passport, playground, policy, solver) |

Distinct Playwright tests: 171. Vitest slices overlap (`immune` includes some `src/components` files), so they are reported per slice rather than summed. Preservation check PASS; `git diff --check` clean.

### Failures on the way (recorded, not hidden)

1. **Test-side:** one model test expected the receipt step to be "next"; the path is ordered, so step 2 is correctly next. The expectation was fixed, not the code.
2. **Test-side (first e2e run, 5 failures):** a `Verdict` locator also matched "Time to verdict"; the 390 px bounding box was measured mid slide-in (398 px). The selector was narrowed and the test now waits for animations to finish.
3. **Real regression, found by `appearance.spec.ts`:** the first close animation kept the dialog mounted for 140 ms, so reopening Settings in that window was swallowed. Fixed by telling the owner at once and animating an inert copy. Regression test added.
4. **Real regression, found by `experience.spec.ts`:** the inert copy still carried `aria-modal="true"`, which the Ctrl/Cmd+K shortcut reads, so the palette could not reopen during the exit. Fixed by stripping ids, roles and modal flags from the copy. Assertion added.
5. **Visual, found by screenshots:** oversized mode radios (global input style) and a misaligned clock label. Fixed in CSS.

Every slice in the table was then rerun on the final code.

## Remaining limitations

- Not deployed, not rebuilt, no hosted evidence. Deployment needs a rebuild of `build/`, the full release run and the four `npm audit` checks.
- Steps 2, 4 and 7 can only be **Viewed**; their results live inside their own panels.
- Live mode depends on Jira estimates; without them the verdict is "insufficient evidence", which the drawer reports as a result rather than a failure.
- Toasts can briefly cover the drawer footer (existing toast region; they dismiss themselves).
- The capability ledger is static and must be kept in step with the evidence documents.
- The issue-details modal and project popover do not animate closing.
