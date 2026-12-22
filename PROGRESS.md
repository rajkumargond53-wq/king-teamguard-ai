# KING TeamGuard AI 2.0 — Progress Register (Historical Phase 0–2 Snapshot)

> **Historical snapshot (12 December 2026) — do NOT use for current status.**
> Current baseline, ownership, deployment versions, and test totals live in [docs/AGENT_HANDOVER.md](docs/AGENT_HANDOVER.md).
> Authoritative append-only phase history lives in [docs/PROGRESS_REGISTER.md](docs/PROGRESS_REGISTER.md).
> Current roadmap lives in [docs/MASTER_ROADMAP.md](docs/MASTER_ROADMAP.md).
> Original content preserved verbatim below.

---

Updated: 2026-12-12. Detailed phase dependencies and gates: [docs/PROGRESS_REGISTER.md](docs/PROGRESS_REGISTER.md). Locked product plan: [docs/MASTER_BLUEPRINT.md](docs/MASTER_BLUEPRINT.md).

## Baseline status

- **Phase 0 — Security Foundation:** complete at the verified security baseline; no current known npm audit findings.
- **Phase 1 — Core Architecture:** complete at commit `02fc7dc`; 8 Vitest unit/integration tests and 3 Playwright tests were reported passing before Phase 2.
- **Phase 2 — Live Jira Validation & Blueprint Lock:** issue retrieval repair `8a79a9e` is deployed as `2.1.0`; user reports CLSD returns 5 genuine Jira issues. Selector repair commit `c9e08b6` is deployed to development as `2.2.0`, fixing confirmed hero overflow clipping and adding an accessible viewport-clamped portal, case-insensitive key/name filtering, and bounded project pagination. Local verification passes. Live acceptance remains **pending** until authenticated browser verification confirms CLSD, KTG and CX individually and together.
- **Phase 3A onward:** not started. No future-phase runtime code is authorized in this Phase 2 task.

## Current warnings and scope

- Phase 2 root/frontend `npm audit` both report 0 vulnerabilities.
- Tracked dependency warnings remain: deprecated `@atlaskit/theme@16.0.0`; npm install-script review warnings for `fsevents@2.3.3` and `iframe-resizer@4.4.5`. No scripts were approved.
- Current manifest scope is only `read:jira-work`; it declares no external egress. Forge eligibility reports deployed development version `2.0.0` eligible for Runs on Atlassian.
- The Forge Manifest prerelease override remains a compatibility qualification from the security baseline.
- Selector UI defect confirmed and repaired: `.hero { overflow: hidden }` clipped its absolutely positioned project menu; desktop and phone Playwright checks now cover portal bounds and option scrolling. Continue responsive overlap review in Phase 7.
