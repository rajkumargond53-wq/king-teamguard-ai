# KING TeamGuard AI — Clean 235-Second Master Video Handover (`a0627ef`)

> **Purpose:** Clean, editable, **exact `235.00 s` (3m 55s), `1920×1080`, `16:9`, `30 FPS`, H.264 MP4** master video with **zero** narration, music, cinematic intro, outro, watermark, or burned-in captions — ready for the final video editor to add voiceover, motion graphics, music, intro/outro, and thumbnail.

---

## 1. Output Paths (Preserved Outside Git to Avoid Bloat)

- **Clean Master MP4 (`235.00 s`, `1920×1080`, `30 FPS`, `H.264 yuv420p`):**
  `[redacted-home]/.gemini/antigravity-cli/brain/d1714ff0-a2f9-43cc-9ab9-a18a08e90752/demo-master-235s/KING-TeamGuard-AI-Master-235s-1080p30.mp4`
- **Individual Scene Clips (`scene01`–`scene08` + sub-clips):**
  `[redacted-home]/.gemini/antigravity-cli/brain/d1714ff0-a2f9-43cc-9ab9-a18a08e90752/demo-master-235s/clips/`
- **Raw `1920×1080` DPR-1 Live Keyframes & Rendered Evidence Plates:**
  `[redacted-home]/.gemini/antigravity-cli/brain/d1714ff0-a2f9-43cc-9ab9-a18a08e90752/demo-master-235s/raw/` · `.../frames/`
- **Original Live Browser Session Recordings (Production `3.0.0` OFF `Build a19df68`):**
  - `[redacted-home]/.gemini/antigravity-cli/brain/1b05b4f8-31d8-4243-aa1f-7cd17413453c/recording.mp4`
  - `[redacted-home]/.gemini/antigravity-cli/brain/1b05b4f8-31d8-4243-aa1f-7cd17413453c/recording_2.mp4`
- **Real Offline CLI Verifier Output Capture:**
  `[redacted-home]/.gemini/antigravity-cli/brain/d1714ff0-a2f9-43cc-9ab9-a18a08e90752/demo-master-235s/king-verify-output.txt`

---

## 2. Timestamped Scene Index (`00:00` – `03:55`, Exact `235.0 s` / `7,050` Frames)

| Time | Dur | Scene | Clip / Source | Live vs Recorded |
|---|---:|---|---|---|
| **00:00–00:10** | `10.0 s` | Atlassian Native Experience — Decision Lab | `raw/shot1_landing.png` (`king-teamguard-ai.atlassian.net`, Prod `3.0.0` OFF, `Build a19df68`) | **Live capture** (Prod `3.0.0`) |
| **00:10–00:20** | `10.0 s` | Atlassian Native Experience — Executive Overview | `raw/shot1b_overview.png` (`Start the 3-minute evaluation`, collapsed Jira sidebar) | **Live capture** (Prod `3.0.0`) |
| **00:20–00:55** | `35.0 s` | Decision Intelligence (`5 × 7.0 s`) | `docs/competitive-upgrade/hosted-4.11.0/01..05` (percentiles, CPM critical path, dependency graph, math receipt, receipt verified) | **Recorded hosted** (`4.11.0`) |
| **00:55–01:06** | `11.0 s` | Scenario Optimization — `40.1% → 77.1%` | `raw/shot2_scenario_40_to_77.png` (28 synthetic issues, 36 blocking links, `SYNTHETIC SCENARIO OPEN`) | **Live capture** (Prod `3.0.0`, synthetic) |
| **01:06–01:14** | `8.0 s` | Receipt Recomputation Check (Step 5) | `raw/shot3_receipt_verified.png` (`Verified: the server recalculated the forecast and every hash matched.`) | **Live capture** (Prod `3.0.0`) |
| **01:14–01:21** | `7.0 s` | Honest Abstention — `Minimum gates` | `raw/shot4a_history_gates.png` (`20` fresh completed / `5` dated / `20` scored releases) | **Live capture** (Prod `3.0.0`) |
| **01:21–01:30** | `9.0 s` | Synthetic 24-Release History Demo | `raw/shot4b_synthetic_24rel.png` (`Hybrid 2.33 d MAE / 0.0509 Brier`, `SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY`) | **Live capture** (Prod `3.0.0`, synthetic) |
| **01:30–01:38** | `8.0 s` | Offline `king-verify` CLI Output | `frames/king-verify-1080.png` (verbatim `4.18.0` accepted, ML-DSA-65 verified, bit-flip rejected `[exit=1]`) | **Fresh CLI capture** (local Node 24) |
| **01:38–01:48** | `10.0 s` | Live Trust Center & SHA-256 Lineage (`2 × 5.0 s`) | `raw/shot5a_trust_center.png` + `raw/shot5b_trust_digests.png` | **Live capture** (Prod `3.0.0`) |
| **01:48–02:00** | `12.0 s` | ML-DSA-65 Trusted Signer vs Tamper Rejection (`2 × 6.0 s`) | `docs/pqc/trust-center-trusted-signer.png` + `docs/pqc/trust-center-forged-rejected.png` | **Recorded** (PQC evidence) |
| **02:00–02:09** | `9.0 s` | Ecosystem Evidence Matrix (11/11 MCP, Confluence, Rovo) | `frames/mcp-ecosystem-summary-1080.png` (explicitly marks External OAuth MCP `UNVERIFIED`) | **Evidence sheet** (from Dev `5.4.0`) |
| **02:09–02:39** | `30.0 s` | Native Studio MCP Connected Apps & Debug Traces (`5 × 6.0 s`) | Studio MCP screenshots `02`, `03`, `06`, `07`, `08` | **Recorded hosted** (Dev `5.4.0` Studio) |
| **02:39–02:45** | `6.0 s` | Native Rovo Agent Verdict | `docs/competitive-upgrade/hosted-3.17.0/17-rovo-verdict.jpg` | **Recorded hosted** (`3.17.0`) |
| **02:45–03:00** | `15.0 s` | Read-Only Production Governance (`2 × 7.5 s`) | `raw/shot6a_governance_top.png` + `raw/shot6b_governance_audit.png` (`Execution disabled`, 4-tier legend, P15, `seq 0 verified`) | **Live capture** (Prod `3.0.0`) |
| **03:00–03:10** | `10.0 s` | Development `TGEXEC-5` Write/Revoke Evidence | `frames/governance-dev-evidence-1080.png` (`E1/R1`, `E2/R2`, `E3/R3`, `rev 16/19`, `seq 40`) | **Evidence sheet** (from Dev `5.25–5.28`) |
| **03:10–03:35** | `25.0 s` | Performance Engineering (`7 + 7 + 5.5 + 5.5 s`) | `perf-summary-1080.png`, `p09-before-after-1080.png`, `p09-telemetry-1080.png`, `local-engine-1080.png` | **Verified SVG renders** (P09 hosted + local compute) |
| **03:35–03:44** | `9.0 s` | Engineering Evidence Board | `frames/engineering-evidence-1080.png` (`1,932` tests, `14/14` gates, `26` Lean theorems, `Runs on Atlassian`, `P04/P05/P06/P25`) | **Evidence sheet** (`a19df68`) |
| **03:44–03:48** | `4.0 s` | Formal Temporal Proofs View | `docs/temporal-verification/1-proofs-and-bounded.png` | **Recorded** (temporal verification) |
| **03:48–03:55** | `7.0 s` | Clean Resting Application Screen (Outro Transition) | `raw/shot7_clean_outro.png` (`Professional Light`, balanced, no modal/drawer) | **Live capture** (Prod `3.0.0`) |

---

## 3. Technical Claims & Evidence References

| Claim Shown | Exact Verified Evidence File |
|---|---|
| Production `3.0.0` OFF (`Build a19df68`), `Runs on Atlassian` eligible, `P04/P05 PASS` | [production-3.0.0-a19df68.md](../release-candidate/production-3.0.0-a19df68.md) |
| `1,932` passing tests (`1,700` Vitest + `232` Playwright), `14/14` release gates, `26` Lean theorems | [restricted-staging-3.2.0-a19df68.md](../release-candidate/restricted-staging-3.2.0-a19df68.md) |
| `4× npm audit = 0` (`fa06459`), zero source diffs through `a19df68` | [security-closure-batch.md](../security-verification/security-closure-batch.md) |
| `king-verify` offline acceptance (`4.18.0` `b054208e…`), ML-DSA-65 signed valid, bit-flip rejected | Live capture `king-verify-output.txt` (`verifier/dist/king-verify.mjs`) |
| Native Studio MCP **`11/11 PASS`**, Confluence `7176193` v2 (`9a4063d2…`), parity (`c9c41254…`) | [studio-mcp-acceptance.md](../release-candidate/external-mcp-5.4.0/studio-mcp-acceptance.md) |
| Development `TGEXEC-5` `E1–R3`, live revoke `rev 16/19`, `seq 40` (`b5922600…`), P15 `66409`=`unowned` | [hosted-windows-a-b-5.25-5.27.md](../security-verification/hosted-windows-a-b-5.25-5.27.md) · [hosted-verification-unblock-5.30.0.md](../security-verification/hosted-verification-unblock-5.30.0.md) |
| P09 **`-49.7%` P50 overhead (`264.5 → 133.0 ms`)**, **`248.7 issues/s`**, `0/0/0` errors/warns/429s | [p09-hosted-performance-verification/README.md](../enterprise-scale/p09-hosted-performance-verification/README.md) |
| `0/27` live dev-org historical calibration abstention | [final-off-and-27-project-audit-5.18.0.md](../historical-calibration/final-off-and-27-project-audit-5.18.0.md) |
| `P06` Sharing link, `P25` sanitized GitHub repo, MIT `LICENSE` | [LEGAL_AND_DISTRIBUTION_CLOSURE.md](LEGAL_AND_DISTRIBUTION_CLOSURE.md) |

---

## 4. Suggested Narration Points & Key On-Screen Results (Text Only)

- **00:00–00:20:** Emphasize real Jira Cloud chrome, `Build a19df68`, zero external egress (`Runs on Atlassian` eligible), and `Execution disabled` safe default.
- **00:20–00:55:** Point out live Jira estimates, `Blocks` dependency graph, Critical Path, 1,000-run Monte Carlo percentiles, and SHA-256 math receipt.
- **00:55–01:30:** Highlight **40.1% → 77.1%** recovery on the explicitly labeled **28-issue synthetic sandbox**, server-side Step 5 hash recomputation (`Verified`), and honest abstention (`0/27` eligible live projects) alongside the clearly labeled synthetic 24-release demo (`Hybrid 2.33 d MAE / 0.0509 Brier`).
- **01:30–02:00:** Read aloud the 3 offline `king-verify` outcomes: historical `4.18.0` accepted, post-quantum **ML-DSA-65** valid signer accepted, single-bit tamper rejected (`exit=1`).
- **02:00–02:45:** Call out `13` Rovo agent actions, **`11/11` native Studio MCP tools verified**, Confluence `7176193` v2 hash binding (`9a4063d2…`), and **honestly note** external OAuth MCP is **not** claimed as verified (gateway `-32014` on legacy dual-product Dev; Staging OAuth timed out awaiting consent).
- **02:45–03:10:** Contrast read-only Production (`Execution disabled`, non-Dev blocker, P15 ownership check, `seq 0 verified`) with recorded Development `TGEXEC-5` execution/rollback/revoke (`rev 16/19`, `seq 40`).
- **03:10–03:35:** State clearly that **`-49.7%` P50 (`264.5 → 133.0 ms`)** and **`248.7 issues/s`** measure TeamGuard's *internal Forge pipeline optimization* (`bdb4358` vs `4893c1d`), **not** a speed comparison against Jira itself.
- **03:35–03:55:** Close on **`1,932` passing tests**, **`14/14` gates**, **`26` Lean 4 theorems**, **`Runs on Atlassian`**, and clean handoff into your separately produced cinematic outro.

---

## 5. Honest Recording Limitations

1. **Keyframe motion vs raw continuous cursor stream:** Live `1920×1080` scenes use exact DPR-1 keyframes captured from Production `3.0.0` OFF with smooth `1.00 → 1.022` Ken Burns zoom and `0.35 s` cross-fades to eliminate macOS `1440×900` iframe hit-test jitter and loading pauses. Full raw continuous screencasts (`recording.mp4`, `recording_2.mp4`) are preserved for alternate B-roll cuts.
2. **Recorded historical scenes:** `hosted-4.11.0`, `docs/pqc`, Studio MCP `5.4.0`, `hosted-3.17.0`, and `TGEXEC-5` Development write/revoke evidence come from verified prior releases because Production `3.0.0` is Free-plan (no Rovo/MCP) and unconditionally read-only.
3. **Shot 3 background:** When DevTools momentarily reset viewport emulation to press `Enter` on Step 5, the synthetic session behind the drawer re-evaluated Step 1 (`NO-GO · 40.1%`), while the Step 5 panel explicitly displays `Verified: the server recalculated the forecast and every hash matched.`
4. **Original SVG right-edge clip (`p09-before-after-latency.svg`):** The final label on the bottom bar (`Total advance P95`) clips `%)` slightly inside the unmodified source SVG; exact unclipped values (`784.5 → 674.5 ms (-14.0%)`) are preserved verbatim in the preceding summary board (`perf-summary-1080.png`).

## 6. Verified Master Technical Specs (`ffprobe` + Full Decode)

- **Codec / Profile:** `h264` (`High`), `yuv420p`, video-only (zero audio streams)
- **Resolution:** `1920×1080` (`16:9`)
- **Frame rate:** `30/1` (`avg_frame_rate=30/1`)
- **Exact frames / duration:** **`7,050` frames / `235.000000` seconds** (3 min 55 sec)
- **File size / bitrate:** `40 MB` (`41,499,533` bytes, `~1.41 Mbps`)
- **Full decode integrity:** `ffmpeg -v error -i ... -f null -` **`DECODE_OK` (zero errors)**
- **Visual contact sheet:** `[redacted-home]/.gemini/antigravity-cli/brain/d1714ff0-a2f9-43cc-9ab9-a18a08e90752/demo-master-235s/contact-sheet.png`
