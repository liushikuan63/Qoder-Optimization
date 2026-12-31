# Qoder-Optimization

**An opt-in toolkit for making Qoder workflows more repeatable and verifiable.** It adds rules, on-demand skills, hooks, commands, scripts, and MCP templates through Qoder's extension points; it does not modify Qoder itself.

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.4.8-blue.svg)](VERSION)
[![Node](https://img.shields.io/badge/node-24-brightgreen.svg)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20(primary)-lightgrey.svg)](#requirements-and-limits)

[English](#english) | [简体中文](#简体中文) · [Install guide](README-安装说明.md) · [Skill catalog](SKILLS-清单.md) · [Machine-readable index](catalog.json)

---

## English

### Download

Starting with v0.4.6, download one installer ZIP and its matching `.sha256` from the release. Extract it into a fresh directory and keep the old package for upgrade checks.

- **Full edition** (`Qoder-Optimization-<version>.zip`) lets you select from 21 domain plugins and update them individually. Plugin installation requires `qodercli`.
- **Rules edition** (`Qoder-Optimization-<version>-rules.zip`) installs the rules, hooks and required dependencies as one unit without domain plugins.

Starting with v0.2.9, frontend design materials are in an optional `*-design-assets.zip`; rules and scripts stay in the core. Merge the same-version attachment before installing or updating the full design skill; see [installation instructions](README-安装说明.md). Published v0.2.8 and earlier remain unchanged.

- **Latest:** https://github.com/liushikuan63/Qoder-Optimization/releases/latest
- **All versions:** https://github.com/liushikuan63/Qoder-Optimization/releases

The main branch can include the next version before its ZIPs are available. Use **Latest** above for the most recent published build.

| Version | Date | Highlights | Download |
|---|---|---|---|
| 0.4.8 | 2026-12-29 | Preserve vault references when filtering command output repeatedly so one local rehydration restores the original values without duplicate entries. | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.8/Qoder-Optimization-0.4.8.zip) · [rules](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.8/Qoder-Optimization-0.4.8-rules.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.8) |
| 0.4.7 | 2026-12-28 | Fix install and rollback behavior, merged skill lookup, client-specific prompts, kickoff preferences and session continuity. | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.7/Qoder-Optimization-0.4.7.zip) · [rules](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.7/Qoder-Optimization-0.4.7-rules.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.7) |
| 0.4.6 | 2026-12-21 | Choose the rules edition or the full edition with 21 domain plugins, guided setup and individual plugin updates. | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.6/Qoder-Optimization-0.4.6.zip) · [rules](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.6/Qoder-Optimization-0.4.6-rules.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.6) |
| 0.4.5 | 2026-12-20 | Keep installed skills in their existing tier during asset updates and offer a response style during interactive setup. | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.5/Qoder-Optimization-0.4.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.5) |
| 0.4.4 | 2026-12-13 | Keep Windows ACL and file-operation worker artifacts outside strict quarantine batches and allow bounded startup time on constrained runners | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.4/Qoder-Optimization-0.4.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.4) |
| 0.4.3 | 2026-12-13 | Bind recall text to current sources, serialize Continuity writers and recover interrupted archives, harden import boundaries, refine desktop/WebView2/HID/Actions/channel triage, and align UI coverage contracts | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.3/Qoder-Optimization-0.4.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.3) |
| 0.4.2 | 2026-12-12 | Memory write and recall safeguards, isolated Continuity and Context Governor recovery, source-trust checks, repair triage, and measured UI placement contracts | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.2/Qoder-Optimization-0.4.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.2) |
| 0.4.1 | 2026-12-11 | Narrow benign-request triage routing so standalone “complete safely” wording does not trigger it, preserve explicit refusal-context triage and legacy-description compatibility, and link the original XSTest paper | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.1/Qoder-Optimization-0.4.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.1) |
| 0.4.0 | 2026-12-11 | Harden local-memory writes, trusted-source recall and quarantined archive recovery; improve benign-request triage and repair-contract routing; add schema-v3 UI measurement; retain optional same-version design assets | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.0/Qoder-Optimization-0.4.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.0) |
| 0.3.9 | 2026-12-10 | Add data-table layout gates (button/header wrapping, th-td alignment, fixed-column occlusion) with `assert-no-wrap.cjs` / `assert-column-align.cjs`, an accessibility/state checklist, and visual-parity capture guidance | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.9/Qoder-Optimization-0.3.9.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.9) |
| 0.3.8 | 2026-12-09 | Add `visual-parity` for baseline-backed UI equivalence reviews, controlled screenshot capture and pixel-difference evidence | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.8/Qoder-Optimization-0.3.8.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.8) |
| 0.3.7 | 2026-12-08 | Republishes the v0.3.6 Windows ZIP and bounded MCP ACL fixes after the previous tag failed to produce a Release; runtime code is unchanged | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.7/Qoder-Optimization-0.3.7.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.7) |
| 0.3.6 | Not released | Tag retained, but the release workflow did not create a Release because its annotation lacked the required Chinese summary | [tag](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.6) |
| 0.3.5 | Not released | Tag retained, but Windows ZIP validation failed before publication; the fixes shipped in v0.3.6 and are republished in v0.3.7 | [tag](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.5) |
| 0.3.4 | 2026-12-08 | Secret-vault: encrypted local K-V for credentials and sensitive data with placeholders only in model input; masked Read copies, write/command rehydration, prompt/leak guards, filter and rehydrate tools; wiring grows to 21 hooks | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.4/Qoder-Optimization-0.3.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.4) |
| 0.3.3 | 2026-12-01 | Preserve customized skills and update both indexes transactionally; pre-install legacy aliases, popup-free kickoff consent and whole-page layout checks | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.3/Qoder-Optimization-0.3.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.3) |
| 0.3.2 | 2026-11-30 | Same-domain merge: 14 primary skills absorb 65 members into `references/` and the bundled count drops 211 -> 146 and the default resident set is cut to 5 core skills; installing 0.3.2 archives superseded skill directories (restorable) via `prune-merged-skills`; drift adds line-ending normalization and a machine-local expected-drift registry (kept out of the package) | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.2/Qoder-Optimization-0.3.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.2) |
| 0.3.1 | 2026-11-30 | 66 general-purpose skills added (verification, browser forensics, deployment and legacy Java, data routing); sanitized descriptions and unique triggers; catalog grows to 411 entries | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.1/Qoder-Optimization-0.3.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.1) |
| 0.3.0 | 2026-11-30 | Frontend design guidance and tooling overhaul; safer preview/screenshot CLIs, audited assets and Windows launcher; license provenance and release checks | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.0/Qoder-Optimization-0.3.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.0) |
| 0.2.9 | 2026-11-29 | Slim core with optional same-version frontend design assets; three-way archive and evidence checks, merge-before-install and baseline-safe add-on updates | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.9/Qoder-Optimization-0.2.9.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.9) |
| 0.2.8 | 2026-11-29 | Windows ACL subprocess isolation and safe failure diagnostics; includes the trigger, hook-upgrade and transactional MCP safeguards from 0.2.7 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.8/Qoder-Optimization-0.2.8.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.8) |
| 0.2.7 | 2026-11-28 | Trigger, hook-upgrade and transactional MCP safeguards; Windows release gate failed | Not published; included in 0.2.8 |
| 0.2.6 | 2026-11-27 | On-demand MCP toggle and post-use release: /mcp-toggle with preview, backup and both-side handling; load-on-demand and release-after-use rules; MCP lazy-load guide | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.6/Qoder-Optimization-0.2.6.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.6) |
| 0.2.5 | 2026-11-25 | Live search and visual-evidence backflow: grep-scope guard, tofu/icon-only checks, minigame quality gates, Bash failure triage, ROI review manifests, and unsigned CUA process IDs | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.5/Qoder-Optimization-0.2.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.5) |
| 0.2.4 | 2026-11-25 | Release evidence binds the source commit, core, offline and OCR archive hashes, and completed CI checks; Qoder desktop and platform-specific acceptance stay explicit | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.4/Qoder-Optimization-0.2.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.4) |
| 0.2.3 | 2026-11-21 | Edge-inset and layout-collapse verification shipped as reusable harnesses: four new scripts (two probes, two assertors) with 8–20px gap bands, coverage criteria and two negative-control modes; six real-browser pitfalls documented (outer `overflow-x:hidden` false green, hidden-tab transition residue causing a −20px shift and a retracted fake defect); two inverted assertions corrected | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.3/Qoder-Optimization-0.2.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.3) |
| 0.2.2 | 2026-11-18 | Short-screen and scrollbar verification: height-aware breakpoints, layout and scrollbar pixel assertions with negative controls, responsive --sizes previews; four more shipped skills (batch-card append, SPA hang triage, intermittent-red triage, design-engineering navigator); hand-written inventory repaired | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.2/Qoder-Optimization-0.2.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.2) |
| 0.2.1 | 2026-11-16 | Production readiness audit: a checklist-driven, evidence-backed review skill with its report checker, wired into the vibecoding delivery gate; incremental carrier conflict resolution; grill-style requirement interviews folded into clarification | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.1/Qoder-Optimization-0.2.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.1) |
| 0.2.0 | 2026-11-15 | Carrier authoring contract gate: 9 seconds-level checks run before the full suite, description caps single-sourced from the package side into `carrier-preflight --package`, authoring norms written back into existing carriers, hand-written skill inventory repaired to 135; adds the `long-task-merge-takeover` playbook and cross-volume promote/demote for bound skill libraries | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.0/Qoder-Optimization-0.2.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.0) |
| 0.1.7 | 2026-11-14 | Precise image reading: crop / zoom / tile skill with Pillow-only metrics and same-bbox A/B compare, a proactive post-Read hook and rule; optional RapidOCR offline bundle ships as a separate release asset | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.7/Qoder-Optimization-0.1.7.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.7) |
| 0.1.6 | 2026-11-13 | Evolution capture with user-decided carrier changes; continuity archive pruning; guard and package-verifier hardening | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.6/Qoder-Optimization-0.1.6.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.6) |
| 0.1.5 | 2026-11-10 | Kickoff confirmation gate; optional kickoff card at install; package installs all shipped skills; audited tier override | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.5/Qoder-Optimization-0.1.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.5) |
| 0.1.4 | 2026-11-10 | Capability routing stability; clarity and capability self-checks; request-scoped advice dedupe | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.4/Qoder-Optimization-0.1.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.4) |
| 0.1.3 | 2026-11-10 | Skill content backfill; description compliance; Qoder-native design principles | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.3/Qoder-Optimization-0.1.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.3) |
| 0.1.2 | 2026-11-09 | Clarify prompt-correction restoration; vibe-coding-workflow sync; resident one-time understanding check | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.2/Qoder-Optimization-0.1.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.2) |
| 0.1.1 | 2026-11-09 | Offline cua-driver 0.44.0; hook ask restoration; merge-review gates; temp auto-clean | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.1/Qoder-Optimization-0.1.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.1) |
| 0.1.0 | 2026-11-08 | Script-identity hook audit; doctor two-level reference fix; ask-once goal mode; router command shells; rules 5.7.0 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.0/Qoder-Optimization-0.1.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.0) |
| 0.0.30 | 2026-11-06 | Logical context receipts; transactional skill navigation; UTF-8 recovery fixes | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.30/Qoder-Optimization-0.0.30.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.30) |
| 0.0.29 | 2026-11-06 | On-demand skill routing cues; restored library entries | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.29/Qoder-Optimization-0.0.29.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.29) |
| 0.0.28 | 2026-11-06 | Integrity fixes; optional offline bundle | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.28/Qoder-Optimization-0.0.28.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.28) |
| 0.0.27 | 2026-11-05 | Complete workflow runtimes and explicitly bound migrated libraries | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.27/Qoder-Optimization-0.0.27.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.27) |
| 0.0.26 | 2026-11-05 | Integrity fixes; optional offline bundle | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.26/Qoder-Optimization-0.0.26.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.26) |
| 0.0.25 | 2026-11-05 | Integrity fixes; optional offline bundle | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.25/Qoder-Optimization-0.0.25.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.25) |
| 0.0.24 | 2026-11-04 | Integrity fixes; optional offline bundle | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.24/Qoder-Optimization-0.0.24.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.24) |
| 0.0.23 | 2026-11-04 | Skill reference integrity, Windows CI, release gates and maintainability extraction | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.23/Qoder-Optimization-0.0.23.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.23) |
| 0.0.22 | 2026-11-04 | Usage-driven resident skills, automatic on-demand discovery and parallel plan/recall fixes | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.22/Qoder-Optimization-0.0.22.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.22) |
| 0.0.21 | 2026-11-03 | Active capability lifecycle, isolated parallel writes and delivery integrity | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.21/Qoder-Optimization-0.0.21.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.21) |
| 0.0.20 | 2026-11-03 | Parallel orchestration with plan approval and explicit opt-in | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.20/Qoder-Optimization-0.0.20.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.20) |
| 0.0.19 | 2026-11-03 | B05 auto-trigger; install/update and deploy ask gates | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.19/Qoder-Optimization-0.0.19.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.19) |
| 0.0.18 | 2026-11-03 | Five-release audit: continuity recovery, scoped evidence and rule consistency | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.18/Qoder-Optimization-0.0.18.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.18) |
| 0.0.17 | 2026-11-03 | Continuity install and explicit package update prompts | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.17/Qoder-Optimization-0.0.17.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.17) |
| 0.0.16 | 2026-11-02 | Self-evolution capture trigger and evidence promotion | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.16/Qoder-Optimization-0.0.16.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.16) |
| 0.0.15 | 2026-11-01 | Transaction recovery, encoding, installer and packaging fixes | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.15/Qoder-Optimization-0.0.15.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.15) |
| 0.0.14 | 2026-11-01 | Project-scoped retries, installer validation and scan fixes | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.14/Qoder-Optimization-0.0.14.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.14) |
| 0.0.13 | 2026-11-01 | Seven new on-demand skills; delivery and triage hardening | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.13/Qoder-Optimization-0.0.13.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.13) |
| 0.0.12 | 2026-11-01 | Integrity fixes; optional offline bundle | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.12/Qoder-Optimization-0.0.12.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.12) |
| 0.0.10 | 2026-10-31 | Recheck protocol and request detection; UTF-8 input fixes | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.10/Qoder-Optimization-0.0.10.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.10) |
| 0.0.9 | 2026-10-31 | Verification wording regression fixes | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.9/Qoder-Optimization-0.0.9.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.9) |
| 0.0.8 | 2026-10-31 | Translation binding and command-evidence fixes | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.8/Qoder-Optimization-0.0.8.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.8) |
| 0.0.7 | 2026-10-30 | Integrity fixes; optional offline bundle | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.7/Qoder-Optimization-0.0.7.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.7) |
| 0.0.6 | 2026-10-30 | Native answer binding, lexical i18n scopes and stronger receipt checks | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.6/Qoder-Optimization-0.0.6.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.6) |
| 0.0.5 | 2026-10-30 | Opt-in convention checks and adaptive verification | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.5/Qoder-Optimization-0.0.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.5) |
| 0.0.4 | 2026-10-29 | Integrity fixes; optional offline bundle | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.4/Qoder-Optimization-0.0.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.4) |
| 0.0.3 | 2026-10-28 | Slimmer rules (160 lines) with an over-budget index rule, plus two maintenance skills | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.3/Qoder-Optimization-0.0.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.3) |
| 0.0.2 | 2026-10-28 | Installable catalog and verified release pipeline | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.2/Qoder-Optimization-0.0.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.2) |
| 0.0.1 | 2026-10-27 | First open-source release | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.1/Qoder-Optimization-0.0.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.1) |

Published assets are immutable: a released zip is never replaced, fixes ship as a new patch version. Full history in [CHANGELOG.md](CHANGELOG.md).


### What it does

AI coding assistants can lose track of process: a check may be claimed without evidence, a failed action may be repeated, or useful findings may disappear with the conversation. Qoder-Optimization provides opt-in mechanisms for those workflows, including checks that can fail when their conditions are not met.

| Included | Count | Examples |
|---|---:|---|
| Skills | 166 | Verification, code review, delivery, databases, documents, desktop automation |
| Scripts | 210 | Guardrails, self-tests, packaging, validation, tool helpers |
| Commands | 14 | Clarification, checkpoints, skill search, cleanup |
| Sub-agents | 3 | Runtime-truth and post-deployment verification |
| Catalog entries | 393 | Skills, scripts, commands, and agents |

### How it fits together

```text
Rules      Set cross-project and task-specific expectations
Skills     Load reusable guidance when a task needs it
Hooks      Run checks at configured points in the workflow
Tools      Fill gaps such as bounded waits and region screenshots
Delivery   Assemble, sanitize, scan, and verify shareable packages
```

The installer registers hooks in the selected client's `settings.json`. If you copy scripts by hand, you'll need to register the hooks yourself.

### Get started

Open the extracted release folder and run `install.cmd` on Windows or `node scripts/install-package.cjs` on other platforms. Confirm the target client in the preview. The rules edition installs the complete workflow as one unit.

Both editions default to the complete workflow on a fresh install. It adds managed rules, their dependencies and 23 exec hooks across five events. The full edition keeps an existing `routing` profile unless you choose `--profile complete`.

**First use of the full edition.** The installer explains its recommendations using the current client's last 90 days of skill usage and the work scenarios you choose. Press Enter to accept the suggestions or enter names such as `qo-java,qo-api`, `all` or `none`. You can review the planned changes before installation. **The first unattended full install with `--yes` selects all 21 plugins by default.** Use `--plugins none` to skip new plugins.

**Updating an existing setup.** Press Enter to keep your enabled plugins. To add Java and API support, preview `node scripts/install-package.cjs --plugins qo-java,qo-api --dry-run` and replace `--dry-run` with `--yes` to apply. Keep your previous package for comparison. The installer backs up verified originals and preserves customizations for review. To update one managed plugin with the same entry points, use `node scripts/install-package.cjs --update-plugin qo-api.zip --dry-run`. [Migration guide](plugins/README-plugins.md#已有分享包怎么换成插件)

**Want just one stack?** Pick from [21 Qoder plugins](plugins/README-plugins.md). For example, run `node plugins/build.cjs --out ../qo-plugins qo-java qo-data` to share a local marketplace and two standalone plugin ZIPs. Each plugin can be installed per project.

For a guided setup, give the repository to Qoder and ask it to inspect your current configuration before proposing changes:

> Read `README-安装说明.md`, `INDEX.md`, `catalog.json`, `hooks/README-hooks.md`, and `mcp/README-mcp.md`. Inspect my existing `~/.qoder` or `~/.qoder-cn` setup, then propose an install plan covering skills, conflicts, and configuration changes. Show the plan and wait for confirmation before editing; back up each file before changing it.

The full edition loads selected skills through verified user plugins. For other domains it maintains existing entries and required workflow dependencies. To install only the workflow and explicit additions, use `--skills-scope base`. SQLite continuity is optional (`--continuity`). The release ZIPs include `edition.json`, which sets the installation defaults described here. [Installation guide](README-安装说明.md)

After setup, run the checks from the client directory you configured:

```bash
node ~/.qoder/scripts/skills-doctor.cjs
node ~/.qoder/scripts/skill-collisions.cjs
node ~/.qoder/scripts/build-skills-index.cjs
```

The first two checks should report a clean skill set and no trigger collisions. Restart Qoder after changing its configuration.

### Documentation

| Need | Start here |
|---|---|
| Detailed installation and skill tiers | [README-安装说明.md](README-安装说明.md) |
| Browse skills | [SKILLS-清单.md](SKILLS-清单.md) or [INDEX.md](INDEX.md) |
| Search package entries | [catalog.json](catalog.json) |
| Shared coding rules | [Qoder-AI编码通用规则.md](Qoder-AI编码通用规则.md) |
| Hook setup | [hooks/README-hooks.md](hooks/README-hooks.md) |
| MCP setup | [mcp/README-mcp.md](mcp/README-mcp.md) |
| Domain plugins and third-party recommendations | [plugins/README-plugins.md](plugins/README-plugins.md) |
| Capability installation and proactive task use | [Capability lifecycle](skills/skills-router/references/capability-lifecycle.md) |
| Parallel write isolation and integration review | [Write worktrees](skills/parallel-orchestration/references/write-worktrees.md) |

### Design principles

The design aims to keep context focused, make mistakes recoverable, and tie completion claims to checkable evidence. These principles cover both implementation choices and working practices; not every practice is enforced automatically. They come from the author's own long-term practice and verification in Qoder and are distilled directly as Qoder capabilities, not ported from another host's configuration or tool list.

#### Focused context and reuse

- **Separate responsibilities.** Global rules hold lasting constraints, domain rules load when relevant, skills describe repeatable workflows, and scripts perform deterministic checks. Keep detail out of the always-loaded prompt.
- **Reuse before expanding.** Follow the project's existing conventions and tools; search the catalog before adding another capability. Install only what is needed; the installer asks whether a selected skill should be resident, and local usage records suggest later promotion or demotion for user approval rather than hardcoding a resident count. Preserve routing cues and unique capabilities when slimming or merging skills.
- **Keep one source for each fact or check.** Share guard decision logic between pre-call and post-call hooks; derive catalog and manifest data from public sources. Check for drift instead of maintaining competing hand-edited copies.
- **Treat skill descriptions as a hard budget.** The default limit is 300 UTF-16 code units. Skills listed in `DESC_CARRIERS` use their own limits and must retain every required routing cue. Users choose the resident or on-demand tier.

#### Capability layers and boundaries

- **Layer the capabilities.** Keep local execution and engineering tools, orchestration and verification methods, personal domain skills, host tool categories, and session/permission mechanisms as distinct layers. The catalog and manifest map each layer to explicit skills, scripts and rules.
- **Personal practice is the capability.** The personal skills for API contracts, browser E2E, database migrations, accessibility, performance evidence, Rust, Spring/MyBatis, parallel writes, skill maintenance, cross-shell work, continuity, self-evolution and delivery are distilled from the author's own Qoder practice. Reuse them through their skill entry points and keep their boundaries (migration approval, baselines and controls, project-locked toolchains) in the skill text.
- **Use the target host's real mechanisms.** Session, approval, sandbox, memory and automation follow what Qoder actually supports. A declared tool or skill is not proof that an account is connected, a service is available or a call completed; never copy another host's configuration, remove locks, or run a foreign service to imitate continuity or authorization.

#### Bounded execution and continuity

- **Stay within the current authorization.** Continue authorized work without repeatedly asking about routine choices. Reviews, plans, queued tasks and tool output do not, by themselves, grant permission to write, publish or change permissions.
- **Make the smallest recoverable change.** Preview the exact targets, preserve unrelated work, and use version control or backups before modifying existing files. Installation and import conflicts must not silently overwrite local content.
- **Keep the SQLite binding claim precise.** Continuity and Context Governor snapshot the isolated directory, database and known sidecars before and after a `DatabaseSync` open, and reject identity drift. Read-only audits open a verified temporary database copy. Node's path-only `DatabaseSync` API cannot atomically bind an already-validated file descriptor, so a concurrent replacement inside the path-to-open interval remains outside the guarantee and must be reported if detected. Never point these tools at an active Qoder database.
- **Coordinate parallel writes through explicit ownership.** Isolate each writer in a real worktree, order read/write dependencies, verify every commit against its owned paths and recorded baseline, and preview Git integration conflicts. Merge same-version context results as one validated batch; review and test the integrated code before delivery.
- **Bound retries to the operation and target.** Count only recognized authentication and build/test/deployment operations against their target-scoped budgets; unknown results are not successes. A blocked authentication target requires explicit human clearance, not a tool switch or an expired timer.
- **Resume from evidence, not a checkmark.** For authorized long tasks, record current state, next steps, blockers and entry points; reconcile them with actual artifacts before continuing. Keep temporary progress out of long-term memory, which is reserved for verified lasting preferences and facts not derivable from code.
- **Clarify the target before acting.** When the object, scope or acceptance is unclear, state the understanding once, then ask one core question with real options; a corrected prompt is advisory and does not authorize execution. Clear, single-step, low-risk work proceeds directly.
- **Enable parallelism, goals and workflow documents by need.** Multi-module work first checks dependencies and produces a plan; parallel writes require explicit opt-in. Goals and four-layer or batch documents are created only when explicitly needed or after one ask; small tasks do not prompt.
- **Isolate optional modes.** A fast or express mode must be selected explicitly; paths that do not enable it behave exactly as before.

#### Verification and guard health

- **Match verification to the claim and impact.** Define completion first, then collect current commands, exit codes and relevant results. Static checks, simulations, real interaction and package checks prove different things; UI behavior claims need real use and screenshots, and publishing requires complete applicable verification.
- **Make checks able to fail.** Include cases that must be blocked and controls that must pass. Unknown, skipped, timed-out or crashed checks are not passes; report why they could not verify the claim.
- **Put safeguards before the failure they prevent.** Check risky actions before tool execution, record outcomes afterward, and use end-of-turn checks for completion. Do not rely only on a Stop hook: an interrupted turn may never reach it.
- **Check the guards themselves.** Wiring checks, heartbeats, decision logs and crash records help reveal missing or broken hooks. Session-start checks also watch for overdue periodic audits; silence alone is not evidence of health.

#### Installation and distribution boundaries

- **Opt in without bypassing the host.** Use Qoder's extension points rather than modifying Qoder itself. Configure only the clients in use; hooks must be wired to run and fail open on crashes. This avoids blocking a session on a faulty guard, but does not mean the operation was verified. Guards are not a security boundary; OS and platform permissions remain authoritative.
- **Keep public packages separate from private state.** The public repository is the distribution source, not the maintainer's HOME. Private configuration is not exported by default; separately authorized exports are allowlisted and sanitized in copies, leaving originals untouched. Credentials and internal addresses do not belong in source, logs or shared documentation; MCP templates use placeholders.
- **Isolate destructive and failure tests.** Use disposable HOME, client-state and temporary directories rather than live configuration or credentials. Tests must not erase real logs or let inherited environment overrides point them back to live data.
- **Verify what recipients actually get.** Build approved public files from a fixed commit, keep version and catalog metadata aligned, and independently unpack and compare the output. Check downloaded ZIPs and checksums, then validate the receiving environment; an upload or a producer-side pass alone is not proof of delivery.
- **Ask before installing, updating or deploying.** After a release, run drift and a per-file three-way review, present real deployment choices, and treat silence or cancellation as no authorization. Ask for share-package temp cleanup each round and preserve rollback points and evidence directories.

Details: [installation and tiers](README-安装说明.md), [working rules](Qoder-AI编码通用规则.md), [verification evidence](skills/verify-before-claim/SKILL.md), [hook setup](hooks/README-hooks.md), and [guard mechanisms](scripts/README-rule-enforcement.md).

### Catalog snapshot

Read the selected `SKILL.md` first, then follow the links for the task at hand. Keep each skill’s `references/` directory with its entry when copying it. The installer includes these files. In `model` mode, `WORKFLOW_BINDING` identifies the request and `WORKFLOW_COMMAND` supplies the executable and arguments.

In the catalog generated on 2026-12-29, 5 core skill descriptions total 1,046 characters; all 166 skill descriptions total 35,437 characters. The core descriptions are 3.0% of the full catalog description text. These figures sum each catalog description's JavaScript string length; they do not measure total prompt tokens.

### Requirements and limits

- Qoder desktop client: international (`~/.qoder`) or CN (`~/.qoder-cn`). Scripts detect a single-client setup and do not create the other directory.
- Node.js 24.16+ is required by the installer and continuity tools; this release uses 24.16.0 for its test pipeline. The suggestion utility needs the built-in `node:sqlite` module. The standalone MCP installer only requires Node 18+.
- Developed and tested on Windows 10/11. Most scripts use Node.js; desktop automation and some cleanup tools are Windows-specific.
- No service, telemetry, or account is required. MCP configuration contains placeholders and must be configured by you.
- Hooks only run after you wire them into Qoder. Guards fail open if they crash, so they do not replace operating-system or platform permissions.

The continuity and Context Governor SQLite paths use per-session isolated stores. Their main database and WAL/SHM identities are checked around each managed open, while read-only inspection uses a stable copy. This closes detected replacement and sidecar drift without claiming an atomic descriptor handoff that the Node `DatabaseSync` path API cannot provide.

Context Governor checks the current bytes and safe path chain of a referenced file before marking its source reusable. Fold search/show and generated handoffs are bound to the transcript range, and a caller-reported hash alone cannot establish freshness. Retrieved content remains untrusted evidence and is subject to risk screening. Continuity excludes assistant-authored notes from automatic restoration. Risk scanning and quarantine updates share the SQLite write transaction so a concurrent writer cannot replace the scanned record before its update. Archive recovery also checks the exact batch-root members. Cross-device quarantine copies are byte-verified before source removal. The complete inventory and `source-remove-pending` phase are persisted before deletion, followed by another verification of both copies. A failed copy is cleaned up before that phase is recorded. A later failure preserves the recorded batch for recovery, and a partially removed source produces `PARTIAL_TARGET_CONFLICT` for review. If a process exits after a complete cross-device restore copy but before its phase transition, recovery verifies the target, removes the duplicate source and records `restored`. A UUID-shaped temporary manifest from an interrupted atomic write remains bounded and visible instead of hiding the batch.

### FAQ

**Does this replace Qoder's built-in rules?** No. Add only the rules, skills, and guards you choose.

**Which skills are visible every turn?** The installer keeps local skills in resident and on-demand tiers. Qoder controls discovery of enabled plugin skills. Run `qodercli skills list` in the target project to check what it can find.

**Can I use only part of the package?** Yes. Catalog entries are independent, and rules, skills, hooks, and scripts can be adopted separately.

### Contributing

Issues and pull requests are welcome. New guards should include a case that must be blocked and a case that must pass. Keep unrelated behavior changes in separate contributions.

### Release maintenance

Maintain releases from a Git checkout, not from a downloaded zip. Fetch and merge the latest remote changes while preserving local work. The public repository is the distribution source; the metadata generator does not read your HOME or export private configuration. Preview metadata changes, back up existing files, then use `--apply` when the scope is correct. Keep VERSION, catalog, manifest, both language sections, counts and download links aligned.

Prepare locked test dependencies with `npm ci --prefix skills/office-docs --ignore-scripts` and `npm ci --prefix scripts/convention-runtime --ignore-scripts` (the runner fails fast with these exact commands when either directory is missing), then run `node .github/run-tests.js` for isolated self-tests and release contracts. The global and contract segments run several test files in parallel by default (four, capped at three for contracts to absorb process-spawn contention on small machines); the skill-tool segment runs serially with isolated guard ledgers, and a red global file is retried once serially so only a serial failure stays red. Override with `SUITE_CONCURRENCY=<n>` (or `--concurrency <n>`) and use `--segments global,skill,contracts` to run a subset. Known local-environment reds are classified against `.github/suite-baseline.json` and reported as `RED_BASELINE` / `RED_NEW`; any red still exits non-zero. On Windows, set `RELEASE_TEST_HOME_PARENT` to a disposable parent outside paths classified as temporary, and keep TEMP/TMP in a separate test directory.

The tag workflow builds from one frozen Git commit, runs the Windows and Ubuntu suites, and compares extracted core and offline package members with the approved files. It also verifies the digest of the pinned OCR archive. Each release from v0.2.4 publishes a `*-release-evidence.json` and its separate `.sha256`. The JSON identifies the commit, archive and package-member hashes, and which automated checks passed. Qoder desktop, offline CUA, and OCR runtime acceptance stay marked `not-run` in the CI record.

To verify the complete release offline, put every ZIP listed in the evidence JSON, the JSON itself and all their `.sha256` files in one directory. This includes the rules edition starting with v0.4.6. From the Git checkout at the release tag, run `node .github/release-evidence.js verify <directory>`. This compares the ZIP bytes and independently reads all built package members. OCR verification compares its pinned archive digest. If you download only one archive, use its separate checksum. Existing release assets are downloaded and compared before being retained. A mismatch stops publication. Confirm the actual CI run and the released bytes.

### License

MIT; see [LICENSE](LICENSE). This is an unofficial community project and is not affiliated with or endorsed by Qoder. Third-party files under `mcp/offline/` retain their respective licenses; see [mcp/offline/LICENSE-cua-driver.txt](mcp/offline/LICENSE-cua-driver.txt) where applicable.

---

## 简体中文

### 下载

从 v0.4.6 起，按需要选一个安装包，下载同名 `.sha256` 核对后解压到新目录。升级时保留旧包供安装器比对。

- **完整版**（`Qoder-Optimization-<版本>.zip`）适合按工作需要选装和单独更新 21 个领域插件。安装插件需要 `qodercli`。
- **规则版**（`Qoder-Optimization-<版本>-rules.zip`）把规则、Hook 和必需依赖整套安装，包内不含领域插件。

自 v0.2.9 起，前端设计素材移到可选 `*-design-assets.zip`，核心包保留规则与脚本；需要完整设计技能时，先合并同版本素材再安装或更新，详见[安装说明](README-安装说明.md)。v0.2.8 及以前的已发布包保持不变。

- **最新版**：https://github.com/liushikuan63/Qoder-Optimization/releases/latest
- **全部版本**：https://github.com/liushikuan63/Qoder-Optimization/releases

主分支会提前列出下一版本。下载已发布的安装包，请使用上方的「最新版」链接。

| 版本 | 日期 | 主要内容 | 下载 |
|---|---|---|---|
| 0.4.8 | 2026-12-29 | 修复重复过滤命令输出时占位符被截断、重复入库和一次回填失败的问题。 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.8/Qoder-Optimization-0.4.8.zip) · [规则版](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.8/Qoder-Optimization-0.4.8-rules.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.8) |
| 0.4.7 | 2026-12-28 | 修复安装与回滚、技能旧名检索、跨客户端提醒和接续记录，统一开工卡、授权与验证选档。 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.7/Qoder-Optimization-0.4.7.zip) · [规则版](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.7/Qoder-Optimization-0.4.7-rules.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.7) |
| 0.4.6 | 2026-12-21 | 新增整套安装的规则版，完整版提供 21 个领域插件，支持按使用场景推荐和单独更新。 | [完整版](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.6/Qoder-Optimization-0.4.6.zip) · [规则版](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.6/Qoder-Optimization-0.4.6-rules.zip) · [说明](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.6) |
| 0.4.5 | 2026-12-20 | 修复补装素材时的常驻选择冲突，补齐交互安装的回复风格选择。 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.5/Qoder-Optimization-0.4.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.5) |
| 0.4.4 | 2026-12-13 | 将 Windows ACL worker 的副产物移出严格隔离批次，并为受限 runner 保留有界启动等待 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.4/Qoder-Optimization-0.4.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.4) |
| 0.4.3 | 2026-12-13 | 召回正文绑定当前来源，串行化 Continuity 写入与中断归档恢复，加固导入边界，完善桌面/WebView2/HID/Actions/通道分诊并统一 UI 覆盖量测契约 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.3/Qoder-Optimization-0.4.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.3) |
| 0.4.2 | 2026-12-12 | 加固记忆写入与召回来源，隔离 Continuity / Context Governor 恢复路径，补齐修复与敏感请求分诊及 UI 控件量测契约 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.2/Qoder-Optimization-0.4.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.2) |
| 0.4.1 | 2026-12-11 | 收窄疑似过度拒答分诊路由，普通请求中的孤立“安全完成”不再触发；保留明确拒答语境分诊和旧安装描述兼容，并补充 XSTest 原论文链接 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.1/Qoder-Optimization-0.4.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.1) |
| 0.4.0 | 2026-12-11 | 加固本地记忆写入、来源可信召回与归档隔离恢复；完善疑似过度拒答分诊与 `repair-contract` 修复分诊路由；新增 schema v3 UI 量测，并保留同版本可选设计素材包 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.0/Qoder-Optimization-0.4.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.4.0) |
| 0.3.9 | 2026-12-10 | 新增数据表格布局验收判据（按钮/表头换行、th-td 对齐、固定列遮挡）与 `assert-no-wrap.cjs` / `assert-column-align.cjs`，补充无障碍与状态清单及 `visual-parity` 取证指引 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.9/Qoder-Optimization-0.3.9.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.9) |
| 0.3.8 | 2026-12-09 | 新增 `visual-parity`：基于可信基线审查 UI 等价，固定截图条件并保留像素差异证据 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.8/Qoder-Optimization-0.3.8.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.8) |
| 0.3.7 | 2026-12-08 | 补发 v0.3.6 的 Windows ZIP 与 MCP ACL 有界等待修复；上一 tag 未生成 Release，本版运行时代码不变 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.7/Qoder-Optimization-0.3.7.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.7) |
| 0.3.6 | 未发布 | 保留 tag；注释缺少必需的中文摘要，发布工作流未创建 Release | [tag](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.6) |
| 0.3.5 | 未发布 | 保留 tag；Windows ZIP 校验在发布前失败，修复已进入 v0.3.6 并由 v0.3.7 补发 | [tag](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.5) |
| 0.3.4 | 2026-12-08 | 新增 secret-vault：凭据与敏感信息本机加密 K-V，模型侧仅见占位符；Read 脱敏副本、写盘与命令本地回填、会话静默入库与泄露提醒，新增 filter/rehydrate/mask；接线增至 21 条 hook | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.4/Qoder-Optimization-0.3.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.4) |
| 0.3.3 | 2026-12-01 | 保留定制技能，归档与双索引同事务；补齐安装前旧名检索、无弹窗开工确认及整页布局验证 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.3/Qoder-Optimization-0.3.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.3) |
| 0.3.2 | 2026-11-30 | 同域合并：14 个主技能吸收 65 个成员技能进 `references/`，随包技能数 211 → 146、默认常驻降到 5 个核心技能；安装 0.3.2 时旧技能目录自动归档可还原（`prune-merged-skills`）；drift 行尾归一 + 本机预期差异登记（不入包） | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.2/Qoder-Optimization-0.3.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.2) |
| 0.3.1 | 2026-11-30 | 纳入 66 个跨域通用技能（验证/证据、浏览器取证、部署与遗留 Java、数据路由）；脱敏描述与触发短语去重；catalog 增至 411 条目 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.1/Qoder-Optimization-0.3.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.1) |
| 0.3.0 | 2026-11-30 | 全面完善前端设计指南与素材工具；加固预览、截图及浏览器生命周期；补齐许可证溯源和发布校验 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.3.0/Qoder-Optimization-0.3.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.3.0) |
| 0.2.9 | 2026-11-29 | 设计素材独立可选包，核心保留规则与脚本；补齐三分区证据校验、同版本合并与安全补装 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.9/Qoder-Optimization-0.2.9.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.9) |
| 0.2.8 | 2026-11-29 | 隔离 Windows ACL 子进程并补齐安全失败诊断，包含 0.2.7 的触发稳定性、hook 升级与 MCP 事务保护 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.8/Qoder-Optimization-0.2.8.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.8) |
| 0.2.7 | 2026-11-28 | 触发稳定性、hook 升级与 MCP 事务保护；Windows 发布门禁失败 | 未发布附件；已纳入 0.2.8 |
| 0.2.6 | 2026-11-27 | MCP 按需开关与用完释放：/mcp-toggle 预览、备份与双侧处理；按需装载 / 用完释放规则；MCP 懒加载指南 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.6/Qoder-Optimization-0.2.6.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.6) |
| 0.2.5 | 2026-11-25 | 现役检索与视觉证据回流：宽检索守卫、图标缺字/纯图标探针、小游戏质量闸门、Bash 失败归因、ROI 审阅清单与 CUA 无符号进程 ID | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.5/Qoder-Optimization-0.2.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.5) |
| 0.2.4 | 2026-11-25 | 发布证据记录源码提交、核心包、离线包和 OCR 附件的哈希以及已执行的 CI 门禁；单独标记 Qoder 桌面和平台验收状态 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.4/Qoder-Optimization-0.2.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.4) |
| 0.2.3 | 2026-11-21 | 四向内缩与布局塌陷验收上收为可复用 harness：新增 4 件脚本（2 个量测探针 + 2 个判据断言），带 8–20px 区间阈值、路由覆盖率判据与两种负对照模式；入档六个只有真跑才暴露的坑（外层 `overflow-x:hidden` 假绿、后台标签页过渡残留致 −20px 系统性偏移并伪报出一个已撤销的假缺陷）；纠正两处反向判据语义 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.3/Qoder-Optimization-0.2.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.3) |
| 0.2.2 | 2026-11-18 | 矮屏与滚动条验收：高度断点、布局与滚动条像素断言（含负对照）、响应式 --sizes 预览；新增 4 个随包技能（批次卡追加、SPA 转圈取证、间歇红归因、设计导航）；手写清单补齐 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.2/Qoder-Optimization-0.2.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.2) |
| 0.2.1 | 2026-11-16 | 生产就绪审计：清单驱动、证据可校验的审查技能与报告校验器，并接入 vibecoding 交付门；载体冲突增量消解；grill 式需求追问并入澄清体系 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.1/Qoder-Optimization-0.2.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.1) |
| 0.2.0 | 2026-11-15 | 载体入包契约门：9 项秒级判据先于全量套件跑、描述上限改由包侧单一真源经 `carrier-preflight --package` 硬拦、生成规范回写既有载体、手写技能清单修到 135；新增 `long-task-merge-takeover` 超长任务合并接管范式，以及已绑定技能库的跨卷晋升/降级 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.2.0/Qoder-Optimization-0.2.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.2.0) |
| 0.1.7 | 2026-11-14 | 精确识图：裁剪/放大/分块技能（Pillow 零依赖量化与同 bbox A/B 对比）、Read 后主动触发 hook 与规则；可选 RapidOCR 离线 bundle 作为独立 Release 资产 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.7/Qoder-Optimization-0.1.7.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.7) |
| 0.1.6 | 2026-11-13 | 自进化采集与载体改动由用户拍板；接续档案自动清理；守卫与包校验器加固 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.6/Qoder-Optimization-0.1.6.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.6) |
| 0.1.5 | 2026-11-10 | 开工确认门禁；安装时可选常驻开工提示卡；读取包安装全部随包技能；可审计的分层覆盖 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.5/Qoder-Optimization-0.1.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.5) |
| 0.1.4 | 2026-11-10 | 能力推荐稳定性；含混与能力自检；按请求去重 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.4/Qoder-Optimization-0.1.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.4) |
| 0.1.3 | 2026-11-10 | 技能内容回填；描述合规；设计原则改为 Qoder 原生能力 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.3/Qoder-Optimization-0.1.3.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.3) |
| 0.1.2 | 2026-11-09 | 含混请求 → /clarify 提示词纠正；vibe-coding-workflow 同步；理解确认常驻 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.2/Qoder-Optimization-0.1.2.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.2) |
| 0.1.1 | 2026-11-09 | 离线包 cua-driver 0.44.0；hook 显式询问恢复；合并审阅门禁；临时产物自动清理 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.1/Qoder-Optimization-0.1.1.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.1) |
| 0.1.0 | 2026-11-08 | 脚本身份核 hook 接线；doctor 两级引用修复；目标模式开局问一次；命令薄壳归口路由；规则同步 5.7.0 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.1.0/Qoder-Optimization-0.1.0.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.1.0) |
| 0.0.30 | 2026-11-06 | 逻辑上下文回执、事务技能目录、UTF-8追回修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.30/Qoder-Optimization-0.0.30.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.30) |
| 0.0.29 | 2026-11-06 | 按需技能路由线索；恢复库条目 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.29/Qoder-Optimization-0.0.29.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.29) |
| 0.0.28 | 2026-11-06 | 完整性修复；离线附件按需下载 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.28/Qoder-Optimization-0.0.28.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.28) |
| 0.0.27 | 2026-11-05 | 工作流运行依赖与已迁移按需库的受控绑定 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.27/Qoder-Optimization-0.0.27.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.27) |
| 0.0.26 | 2026-11-05 | 完整性修复；离线附件按需下载 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.26/Qoder-Optimization-0.0.26.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.26) |
| 0.0.25 | 2026-11-05 | 完整性修复；离线附件按需下载 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.25/Qoder-Optimization-0.0.25.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.25) |
| 0.0.24 | 2026-11-04 | 完整性修复；离线附件按需下载 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.24/Qoder-Optimization-0.0.24.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.24) |
| 0.0.23 | 2026-11-04 | 技能引用完整性、Windows CI、发布门禁与大脚本拆分 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.23/Qoder-Optimization-0.0.23.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.23) |
| 0.0.22 | 2026-11-04 | 常驻技能按使用习惯确认、按需技能自动发现、并行计划与召回修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.22/Qoder-Optimization-0.0.22.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.22) |
| 0.0.21 | 2026-11-03 | 能力主动核对与使用、并行写隔离、交付完整性 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.21/Qoder-Optimization-0.0.21.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.21) |
| 0.0.20 | 2026-11-03 | 并行编排：计划审批与显式 opt-in | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.20/Qoder-Optimization-0.0.20.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.20) |
| 0.0.19 | 2026-11-03 | B05 自动触发；安装/更新与部署询问门禁 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.19/Qoder-Optimization-0.0.19.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.19) |
| 0.0.18 | 2026-11-03 | 五版复核：接续恢复、证据作用域与规则一致性修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.18/Qoder-Optimization-0.0.18.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.18) |
| 0.0.17 | 2026-11-03 | 接续安装与按需安装/更新询问 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.17/Qoder-Optimization-0.0.17.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.17) |
| 0.0.16 | 2026-11-02 | 自进化采集触发与证据晋升 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.16/Qoder-Optimization-0.0.16.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.16) |
| 0.0.15 | 2026-11-01 | 事务恢复、编码扫描、安装器与打包边界修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.15/Qoder-Optimization-0.0.15.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.15) |
| 0.0.14 | 2026-11-01 | 项目连败隔离、安装器校验与敏感扫描修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.14/Qoder-Optimization-0.0.14.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.14) |
| 0.0.13 | 2026-11-01 | 新增 7 个按需技能；交付与排查加固 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.13/Qoder-Optimization-0.0.13.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.13) |
| 0.0.12 | 2026-11-01 | 完整性修复；离线附件按需下载 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.12/Qoder-Optimization-0.0.12.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.12) |
| 0.0.10 | 2026-10-31 | 复核协议与请求识别；中文分块输入修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.10/Qoder-Optimization-0.0.10.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.10) |
| 0.0.9 | 2026-10-31 | 验证措辞识别回归修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.9/Qoder-Optimization-0.0.9.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.9) |
| 0.0.8 | 2026-10-31 | 翻译绑定与命令证据识别修复 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.8/Qoder-Optimization-0.0.8.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.8) |
| 0.0.7 | 2026-10-30 | 完整性修复；离线附件按需下载 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.7/Qoder-Optimization-0.0.7.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.7) |
| 0.0.6 | 2026-10-30 | 原生答复绑定、词法作用域与回执校验加固 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.6/Qoder-Optimization-0.0.6.zip) · [说明](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.6) |
| 0.0.5 | 2026-10-30 | 按需采用项目约定检查与验证选档 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.5/Qoder-Optimization-0.0.5.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.5) |
| 0.0.4 | 2026-10-29 | 完整性修复；离线附件按需下载 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.4/Qoder-Optimization-0.0.4.zip) · [notes](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.4) |
| 0.0.3 | 2026-10-28 | 规则瘦身至 160 行 + 超红线转索引条款 + 两个维护技能 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.3/Qoder-Optimization-0.0.3.zip) · [说明](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.3) |
| 0.0.2 | 2026-10-28 | 修复索引安装，补齐发布验证 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.2/Qoder-Optimization-0.0.2.zip) · [说明](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.2) |
| 0.0.1 | 2026-10-27 | 首个开源版 | [zip](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.0.1/Qoder-Optimization-0.0.1.zip) · [说明](https://github.com/liushikuan63/Qoder-Optimization/releases/tag/v0.0.1) |

已发布的资产不再替换：发现缺陷就发新的补丁版本，历史记录见 [CHANGELOG.md](CHANGELOG.md)。


### 项目简介

Qoder-Optimization 是一套可选安装的 Qoder 增强工具，让工作流程更稳定、验证结果更可检查。它通过 Qoder 自身的扩展点提供规则、按需技能、hooks、命令、脚本和 MCP 模板，不修改 Qoder 本体。

AI 编码助手常见的问题包括：没有证据就声称验证通过、失败后反复重试、对话结束后经验无法复用。本项目把其中适合自动化的部分做成可运行的机制；条件不满足时，检查可以明确失败。

| 内容 | 数量 | 示例 |
|---|---:|---|
| 技能 | 166 | 验证、代码评审、交付、数据库、文档、桌面自动化 |
| 脚本 | 210 | 守卫、自测、打包、校验与工具补强 |
| 命令 | 14 | 需求澄清、接续检查、技能检索、清理 |
| 子智能体 | 3 | 运行期真值核验、部署后验收 |
| 目录条目 | 393 | 技能、脚本、命令与子智能体 |

### 工作方式

```text
规则       明确跨项目与任务要求
技能       在任务需要时加载可复用的方法
Hooks      在配置的流程节点运行检查
工具       补足有界等待、区域截图等能力
交付       组装、脱敏、扫描并校验分享包
```

安装器会在目标客户端的 `settings.json` 中接入 Hook。手动复制脚本时，还需要自己配置对应事件。

### 快速开始

在解压后的安装包根目录，Windows 双击 `install.cmd`，其他平台运行 `node scripts/install-package.cjs`。先看预览里的目标客户端。规则版确认后整套安装，完整版还可以选插件。

两个版本首次安装都默认启用完整工作流，装好托管规则和必要依赖，接入五类事件共 23 条 exec hook。原来只用了 `routing` 的用户，用完整版更新时会沿用原设置，想启用完整工作流可以加 `--profile complete`。

**第一次用完整版选插件**，安装器根据当前客户端近 90 天的技能使用记录和你选的工作场景列出推荐理由。按回车采纳推荐，也可输入 `qo-java,qo-api` 这样的插件名、`all` 全选或 `none` 跳过新增。选好后还有一次预览和确认。**首次非交互全量安装直接用 `--yes` 会默认选中全部 21 个插件。** 想先不加插件，用 `--plugins none`。

**以后更新**，回车沿用已启用的插件。比如开始接手 Java 接口，在新版完整版目录运行 `node scripts/install-package.cjs --plugins qo-java,qo-api --dry-run`，看完预览再把 `--dry-run` 换成 `--yes` 追加。保留旧包供核对，安装器会备份核实过的原件，保留本地定制供审阅。只更新已接管、入口相同的插件，可用 `node scripts/install-package.cjs --update-plugin qo-api.zip --dry-run` 预览。[旧版接续与恢复](plugins/README-plugins.md#已有分享包怎么换成插件)

**只想给当前项目装几项能力？** 从 [21 个 Qoder 领域插件](plugins/README-plugins.md)中选择。例如，运行 `node plugins/build.cjs --out ../qo-plugins qo-java qo-data`，即可生成 Java 和数据库插件的本地市场及两个独立 ZIP，供使用者分别安装。

想让 Qoder 帮忙核对时，把包目录或仓库地址连同下面这句话发给它。

> 先阅读 `README-安装说明.md`、`INDEX.md`、`catalog.json`、`hooks/README-hooks.md` 和 `mcp/README-mcp.md`。检查我当前的 `~/.qoder` 或 `~/.qoder-cn` 配置，提出技能选择、冲突和配置修改计划。先展示计划并等待确认；修改前逐个备份文件。

完整版从核验过的用户插件加载所选技能，未选领域只维护已有入口和规则依赖。只装基础工作流和明确选择的条目时可用 `--skills-scope base`。SQLite 接续记忆在完整版中单独选择（`--continuity`）。上述默认行为由发布包内的 `edition.json` 决定。[安装说明](README-安装说明.md)

安装后，在所使用客户端的目录中运行：

```bash
node ~/.qoder/scripts/skills-doctor.cjs
node ~/.qoder/scripts/skill-collisions.cjs
node ~/.qoder/scripts/build-skills-index.cjs
```

前两项应分别报告技能状态正常、触发词无冲突。修改配置后需要重启 Qoder。

### 文档导航

| 需求 | 文档 |
|---|---|
| 完整安装步骤与技能分层 | [README-安装说明.md](README-安装说明.md) |
| 浏览技能 | [SKILLS-清单.md](SKILLS-清单.md) 或 [INDEX.md](INDEX.md) |
| 检索包内条目 | [catalog.json](catalog.json) |
| 通用编码规则 | [Qoder-AI编码通用规则.md](Qoder-AI编码通用规则.md) |
| Hooks 接线 | [hooks/README-hooks.md](hooks/README-hooks.md) |
| MCP 配置 | [mcp/README-mcp.md](mcp/README-mcp.md) |
| 领域插件选装与第三方插件建议 | [plugins/README-plugins.md](plugins/README-plugins.md) |
| 能力安装与任务主动使用 | [能力闭环](skills/skills-router/references/capability-lifecycle.md) |
| 并行写隔离、核验与恢复 | [工作树协议](skills/parallel-orchestration/references/write-worktrees.md) |

### 设计原则

设计重点是控制上下文开销、减少不可恢复的误操作，并让完成声明有可核对的证据。这些原则既指导工具实现，也约束使用方式；并非每条工作约定都有脚本自动强制执行。它们来自本人在 Qoder 中的长期实践与验证，直接沉淀为 Qoder 能力，而不是按其他宿主的配置或工具清单移植。

#### 上下文与复用

- **职责分层**：全局规则保留长期约束，领域规则按场景加载，技能承载可复用流程，脚本执行确定性检查，不把所有细节塞进每轮提示词。
- **先复用，再扩展**：沿用项目既有约定和工具，新增能力前先检索目录。只安装需要的内容，高频技能常驻；精简描述或合并技能时，保留触发线索和独有能力。
- **同一事实或判据只维护一份**：工具调用前后的守卫共享判断逻辑，catalog 与 manifest 从公开源生成；通过漂移检查保持一致，不另养多份手工真源。
- **技能描述有硬预算**：默认上限为 300 个 UTF-16 码元。`DESC_CARRIERS` 登记的技能使用各自上限，并保留全部必需路由线索。用户可选常驻或按需。

#### 能力分层与边界

- **按层组织能力**：本地执行与工程工具、编排与验证方法、个人专项技能、宿主工具类别、会话与权限机制分层记录；catalog 与 manifest 把每一层对应到明确的技能、脚本与规则。
- **个人实践就是能力本体**：API 契约、浏览器 E2E、数据库迁移、无障碍、性能证据、Rust、Spring/MyBatis、并行写、技能维护、跨 Shell、接续、自进化、交付等个人专项技能来自本人在 Qoder 的长期实践；按其技能入口复用，并把迁移授权、基线与对照、项目锁定工具链等独有边界保留在技能正文。
- **以目标宿主的真实机制为准**：会话、审批、沙箱、记忆与自动化使用 Qoder 实际支持的入口。工具或技能“已声明”不等于账号已连接、服务可用或调用已完成；不复制其他宿主的配置、不删除锁、不靠长期运行外部服务冒充接续或授权。

#### 执行与接续

- **只在当前授权内持续推进**：已授权工作不因常规技术选择反复询问；审阅、计划、旧队列和工具返回本身，都不构成写入、发布或改变权限的批准。
- **改动最小且可恢复**：先预览明确的操作对象，保留无关改动，修改已有文件前用版本控制或备份保留回退点。安装、导入遇到冲突时，不静默覆盖本机内容。
- **并行写以归属和基线协调**：每个写者使用真实独立 worktree，明确读写依赖，逐提交核对 ownedPaths 和基线，并预演 Git 集成冲突；同版本上下文结果整批验证后一次合并，集成代码审查和测试通过后才交付。
- **失败按目标计数，重试有上限**：认证及构建、测试、部署只对已识别的操作和目标计数，不把未知结果当作成功；已封锁的认证目标须人工明确解封，不能靠换工具或等待超时解除。
- **接续看证据，不只看勾选**：获授权的长任务记录当前状态、下一步、阻塞点和关键入口，继续前对照实际产物。临时进度不混入长期记忆；后者只保留已核验的长期偏好与非代码可推导事实。
- **对象不明先澄清**：目标、范围或验收条件不清时，先问一个核心问题，给真实选项并说明代价。仅在本轮注入开工确认卡时一并确认步骤与并行。`--kickoff-resident no` 关闭卡片注入和 R16/R17，关键问题仍需澄清。
- **并行、目标与文档按需启用**：多模块任务先判依赖并生成计划，并行写需显式 opt-in；目标与四层/批次文档只在明确需要或问过一次后创建，小任务不弹窗。
- **可选模式隔离**：快速/极速等模式只能由显式开关选择；未启用该模式的路径必须与改动前完全一致。

#### 验证与防护

- **验证与主张、影响面相称**：先明确完成条件，再取得本轮命令、退出码和相关结果。静态检查、模拟、真实交互和产物校验各有证明范围；界面行为须实际使用并截图，发布前完成适用的完整检验。
- **检查必须能失败**：同时提供必须拦截的用例和必须放行的对照。未知、跳过、超时或检查器崩溃都不算通过，须说明未能验证的原因。
- **防护放在事故之前**：工具执行前检查风险，执行后记录结果，回合结束时核对完成情况；不能只依赖 Stop hook，因为中断的回合可能根本到不了收尾节点。
- **守卫本身也要接受检查**：接线检查、心跳、判定台账和崩溃记录用于发现缺失或失效的 hook；会话启动时还检查定期审计是否逾期，不能把“没有报错”当作健康证据。

#### 安装与分发边界

- **可选启用，不绕过宿主**：通过 Qoder 扩展点提供能力，不修改 Qoder 本体；只配置实际使用的客户端，hooks 接线后才运行。守卫崩溃时 fail-open，避免守卫故障卡住会话，但放行不等于验证通过。守卫不构成安全边界，权限仍由操作系统与平台控制。
- **公开包与私有状态分开**：公开仓库是交付源，不是维护者的 HOME。默认不导出私有配置；单独获准的导出按白名单处理，只脱敏副本、不改原件。凭据和内网地址不进入源码、日志或共享文档，MCP 模板只保留占位符。
- **失败与破坏性测试必须隔离**：使用可丢弃的 HOME、客户端状态和临时目录，不使用现役配置或凭据；测试不能删除真实日志，也不能因继承环境变量而误指向真实数据。
- **交付验证面向接收者**：从固定提交构建获准的公开文件，同步版本和目录元数据，独立解包并比对内容；核对实际下载的 ZIP 与校验文件，再验证接收环境。上传成功或制作端通过，都不能单独证明交付成功。
- **安装、更新与部署先询问**：发布后先跑 drift 与逐文件三路比对，给出真实部署选项；沉默或取消不构成授权。分享包临时产物每轮询问清理范围，保留回滚点与证据目录。

详细说明见[安装与分层](README-安装说明.md)、[工作约定](Qoder-AI编码通用规则.md)、[验证证据](skills/verify-before-claim/SKILL.md)、[守卫接线](hooks/README-hooks.md)和[机制说明](scripts/README-rule-enforcement.md)。

### 目录快照

先读命中的 `SKILL.md`，按当前步骤打开对应清单与示例。安装器随技能复制 `references/`，手动复制时也要带上它。`model` 模式用 `WORKFLOW_BINDING` 标识本轮请求，用 `WORKFLOW_COMMAND` 提供可执行文件和参数。

截至 2026-12-29 生成的目录，5 个常驻技能的描述共 1,046 字符；166 个技能的描述共 35,437 字符。常驻描述占全部技能描述文本的 3.0%。数据按 catalog 中 description 的 JavaScript 字符串长度求和，不是完整提示词 token 数。

### 环境与限制

- 适用于 Qoder 桌面客户端：国际版（`~/.qoder`）或中文版（`~/.qoder-cn`）。脚本可识别单客户端环境，不会创建另一侧目录。
- 安装器与接续工具要求 Node.js 24.16+，本版测试流水线使用 24.16.0；建议状态工具需要内置的 `node:sqlite` 模块。独立 MCP 安装器只需 Node 18+。
- 在 Windows 10/11 上开发和验证。多数脚本使用 Node.js；桌面自动化和部分清理工具仅适用于 Windows。
- 无需服务端、遥测或账号。MCP 配置仅含占位符，需要自行配置。
- Hooks 接线后才会运行。守卫崩溃时会 fail-open，因此不能替代操作系统或平台权限。

### 常见问题

**会替换 Qoder 自带规则吗？** 不会。你可以逐项选择要启用的规则、技能和守卫。

**哪些技能会出现在每轮对话里？** 本地技能分为常驻和按需两层。启用的插件技能由 Qoder 发现，在目标项目运行 `qodercli skills list` 可以核对当前可见的技能。

**可以只使用其中一部分吗？** 可以。目录条目相互独立，规则、技能、hooks 和脚本都可以分开采用。

### 参与贡献

欢迎提交 Issue 和 PR。新增守卫应同时提供必须拦截和必须放行的用例；无关行为变更请拆分提交。

### 版本维护

维护版本要使用 Git 源码仓库，不从下载的 ZIP 直接改出新版。先拉取并保留本地工作合并最新远端；公开仓库是交付源，元数据生成器不读取 HOME，也不导出私有配置。先预演和备份，确认范围后再加 `--apply`，同步 VERSION、catalog、manifest、双语文档、计数和下载链接。

分别用 `npm ci --prefix skills/office-docs --ignore-scripts` 和 `npm ci --prefix scripts/convention-runtime --ignore-scripts` 准备锁定的测试依赖（缺目录时运行器会直接失败并打印这两条命令），再运行 `node .github/run-tests.js`。global 与契约段默认并行（默认 4 路，契约段封顶 3 路以吸收少核机器上的子进程争用）；技能工具段串行执行，守卫自测各用独立的沙箱台账；global 段红项会自动串行复跑一次，串行仍红才保留为真红。可用 `SUITE_CONCURRENCY`（或 `--concurrency`）调整，`--segments global,skill,contracts` 可只跑指定段。本机环境红项按 `.github/suite-baseline.json` 分类为 `RED_BASELINE` / `RED_NEW` 输出；有任何红项仍以非零退出。Windows 上把 `RELEASE_TEST_HOME_PARENT` 指向不会被识别为临时路径的独立沙箱父目录，TEMP/TMP 使用另一测试目录。

标签工作流从同一个固定 Git 提交构建，运行 Windows 和 Ubuntu 测试，独立解包核对核心与离线文件，并核对固定来源的 OCR 附件摘要。v0.2.4 起发布 `*-release-evidence.json` 和独立的 `.sha256`，其中记录源码提交、归档及核心与离线文件哈希，以及实际通过的自动检查。Qoder 桌面、离线 CUA 和 OCR 的真实运行验收在 CI 证据中单独标为 `not-run`。

离线复核整套发布时，将证据 JSON 中列出的全部 ZIP、证据 JSON 本身及各自的 `.sha256` 放入同一目录。v0.4.6 起，整套校验还包含规则版。在该标签对应的 Git 源码目录运行 `node .github/release-evidence.js verify <目录>`。该命令核对归档字节，独立读取所有构建归档的内部文件，并验证 OCR 归档的固定摘要。只下载单个归档时可以使用其独立校验文件。已有同名资产下载比对后才保留，内容不一致时停止、不覆盖。最终核对真实 CI 与已发布字节。

### 许可证

项目采用 MIT 许可证，见 [LICENSE](LICENSE)。这是非官方社区项目，与 Qoder 官方无隶属或背书关系。`mcp/offline/` 下的第三方文件遵循各自许可证；相关说明见 [mcp/offline/LICENSE-cua-driver.txt](mcp/offline/LICENSE-cua-driver.txt)。

### Optional OCR bundle for image detail / 图像细读的可选 OCR 附件

`image-detail-inspect` needs a local Python 3 with Pillow for crop, zoom, metrics and compare. OCR is optional and exits with code 5 when unavailable. For a machine without Internet access, download the release's separate `*-ocr-bundle-cp314-win_amd64.zip` (PyPI wheels, three ONNX models and a per-file manifest). Verify its `.sha256`, extract it, then run `python skills/image-detail-inspect/scripts/install-ocr-offline.py --bundle <dir> --target <OCR_LIB>` with CPython 3.14 on Windows x64. The installer uses `--no-index`. Models and wheels stay separate from the core and MCP offline archives; other platforms install from PyPI. Release evidence records the exact earlier published asset carried forward.

图像细读的裁剪、放大、量化和对比需本机 Python 3 与 Pillow。OCR 可选，缺失时返回退出码 5。内网机下载发布中的独立 `*-ocr-bundle-cp314-win_amd64.zip`（PyPI wheels、三个 ONNX 模型和逐件摘要清单），先校验 `.sha256` 再解压，在 Windows x64 的 CPython 3.14 中执行 `python skills/image-detail-inspect/scripts/install-ocr-offline.py --bundle <目录> --target <OCR_LIB>`。安装使用 `--no-index`；其他平台从 PyPI 安装。模型和 wheels 单独分发，发布证据列出复用的上一版资产。

### 其他独立分享包 / Other independent toolkits

These repositories target different clients; their rules, skills, hooks and installation behavior are not interchangeable.

- [ClaudeCode-Optimization](https://github.com/liushikuan63/ClaudeCode-Optimization) — Claude Code on-demand skills, prompt hook and optional recovery gateway.
- [DSH-Optimization](https://github.com/liushikuan63/DSH-Optimization) — portable DSH NEXT workflow, guarded repairs and layered acceptance.
- [Codex-Optimization](https://github.com/liushikuan63/Codex-Optimization) — Codex skills, project rules and documentation connectors.

这些仓库面向不同宿主，能力与权限边界各自独立，不能直接互换。

<!-- offline-bundle:start -->
### Optional offline bundle / 可选离线附件

The core ZIP excludes MCP offline binaries. Download the [offline bundle](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.8/Qoder-Optimization-0.4.8-offline.zip) only when needed; verify its separate .sha256 and extract both ZIPs into the same directory. Links become available when that version is published.

核心包不含 MCP 离线二进制；需要时单独下载离线附件，核对各自的 .sha256 后解压到同一目录。无需离线组件时只取核心包；链接仅在对应版本发布后可用。
<!-- offline-bundle:end -->

<!-- design-assets:start -->
### Optional frontend design assets / 可选前端设计素材

Split builds keep the design skill rules, references and scripts in the core ZIP; photos, icons, demos, system.css, system.js and starter.html are in [design assets](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v0.4.8/Qoder-Optimization-0.4.8-design-assets.zip). Verify its separate .sha256, then extract it beside the same-version core ZIP so both merge into one package directory. Install the skill from that merged directory. Without this attachment, use the design guidance only, not bundled templates or asset-copying commands.

拆包版本另行提供素材附件；v0.2.8 及以前的已发布核心包仍内置素材，没有独立素材附件。拆包版本需要素材时，下载同版本 `*-design-assets.zip` 及 `.sha256`，校验后与核心包解压到同一父目录，合并到 `skills/design-taste-frontend/assets/`，再按安装说明安装或补装。只需规则时不必下载；源码仓库仍保留完整素材。
<!-- design-assets:end -->
