# Security Baseline

**Reviewed:** 2026-12-11
**Project:** KING TeamGuard AI 2.0
**Scope:** root Forge backend dependencies and `static/main-custom-ui` frontend dependencies

## Before and after

| Dependency tree | Before | After |
| --- | ---: | ---: |
| Forge backend (`npm audit`) | 7 moderate, 0 high | 0 vulnerabilities |
| Frontend (`npm audit`) | 7 moderate, 5 high | 0 vulnerabilities |

The frontend's 5 high findings were reported across `@forge/bridge`, `@atlaskit/adf-schema`, `@atlaskit/adf-schema-generator`, `@atlaskit/editor-prosemirror`, and `prosemirror-view`. The 7 moderate findings were the selector/parser chain (`css-what`, `css-select`, `cheerio-select`, `cheerio`, `@forge/manifest`) and the filesystem pattern chain (`glob`, `minimatch`). Counts are npm's affected-package counts, not unique vulnerability advisories.

## Remediation

- Added an exact `@forge/manifest` override to `13.11.0-next.4` in both package trees. This is the first available release after the vulnerable `13.10.0` line, removes the vulnerable Cheerio selector chain, and advances the glob dependency to a patched major. The stable `latest` tag was still `13.10.0` on the review date; `next.4` was the registry's `next` tag.
- Added a frontend `prosemirror-view` override of `^1.42.3`. This remains within the package's `1.x` compatibility line and resolves to `1.44.3`, above the advisory's vulnerable range (`<1.42.3`).
- Preserved `@forge/bridge` 7, React 18, Vite 8, Node.js 24, ARM64, the Forge app ID, and manifest permissions. No `--force` audit fix or dependency downgrade was used.

Overrides are recorded in the package manifests and lockfiles so clean installs reproduce the patched graph. Because the Forge Manifest fix is currently a prerelease, replace that override with the first patched stable Forge Manifest release when it becomes available, then rerun both audits and compatibility checks.

## Exploitability and mitigation

- **ProseMirror paste XSS (high; GHSA-c8x8-7fp4-3x9w):** the vulnerable parser was present transitively through Atlaskit's ADF schema packages. The app does not directly import ProseMirror or an Atlaskit editor in its source. Exploitation would require the affected paste-handling code path to be present and to process attacker-controlled content; the patched `prosemirror-view` is installed throughout the frontend tree.
- **Selector escaping and recursion (moderate; GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff):** the affected `css-what` package was pulled in by Forge Manifest's HTML parser stack, not directly by app source. Impact would require untrusted selectors or deeply nested selector data to reach those parser/serializer paths. Upgrading Forge Manifest removes that dependency chain.
- **Glob resource use and ignore handling (moderate; GHSA-qxr8-q827-836c and GHSA-c6wh-w8c3-cv3g):** `glob` was used by Forge Manifest tooling. The affected patterns and filesystem options are not app inputs; the patched Forge Manifest dependency graph uses Glob 15.
- **Minimatch amplification and escaping (moderate; GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4):** `minimatch` was only present below `glob`; the app does not directly invoke it. The patched Forge Manifest graph no longer contains the vulnerable version.

These are dependency-path assessments, not claims that the vulnerable code was reachable in production. No live Forge-site exploit testing was performed.

## Install-script review

The lockfiles mark two packages with install scripts. `fsevents@2.3.3` runs `node-gyp rebuild` and is an optional macOS filesystem watcher dependency. `iframe-resizer@4.4.5` runs `bin/post.js`, which only prints its package-upgrade notice. Neither script was needed for the verified production build. Clean installs were performed with `npm ci --ignore-scripts`; scripts were inspected rather than approved blindly.

The frontend install also reports `@atlaskit/theme@16.0.0` as deprecated. It is not an npm security advisory and was not changed as part of this security-only pass.

## Verification

- Root: `npm ci --ignore-scripts` — passed; `npm audit --json` — 0 vulnerabilities.
- Frontend: `npm ci --ignore-scripts` — passed; `npm audit --json` — 0 vulnerabilities.
- Frontend: `npm run build` — passed (Vite 8.4.2; 153 modules transformed).
- Forge: `forge lint` — passed, “No issues found.”
- Repository regression tests: none are defined or present in the project.
- Build retains an existing Vite config loader warning about CommonJS/ESM syntax; it does not fail the build and is outside the security remediation.
- No deployment, installation, or live Jira regression test was performed.

## Remaining qualification note

The npm audit baseline is clean in both trees. The main compatibility item to monitor is the prerelease `@forge/manifest@13.11.0-next.4` override because no patched stable release was available during this review. Build and Forge lint pass, but live behavior on an installed Jira site was not exercised. No other known audit findings remain.

## Phase 1 revalidation

After adding the TypeScript UI and test tooling, clean installs with `npm ci --ignore-scripts` passed in both package trees. The backend audit reported 0 vulnerabilities (37 dependency entries); the frontend audit reported 0 vulnerabilities (278 dependency entries). The added test dependencies did not reintroduce any known advisories.

The frontend dependency install still reports `@atlaskit/theme@16.0.0` as deprecated. npm also warns that the lockfile includes `fsevents@2.3.3` and `iframe-resizer@4.4.5` install scripts that are not covered by `allowScripts`. Their script bodies remain as reviewed above; all clean installs in this phase used `--ignore-scripts`, and no script approvals were added. These are tracked warnings, not audit vulnerabilities.
