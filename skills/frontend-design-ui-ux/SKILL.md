---
name: frontend-design-ui-ux
version: 3.3.0
description: "Produce a distinctive design language and implementation-ready UX/UI spec in the project's established design-doc location (fallback `.ulpi/design/`). Cover identity, flows, components, accessibility, and handoff; review generic defaults. Outputs specs, not UI code."
allowed-tools:
  - AskUserQuestion
  - Read
  - Write
  - Skill
argument-hint: "[feature, screen, or design problem] (+ optional inspiration URLs)"
arguments:
  - request
when_to_use: |
  Use when the user wants interface design, flow design, component specification, a design language,
  or design-system work rather than direct implementation. Examples: "design this dashboard", "spec
  the onboarding flow", "give this product a visual identity", "make this look less generic", "design
  it like <url> and <url>". Do NOT use to write production UI code — this is the design spec; hand it
  to an engineering agent to build.
effort: high
---

<EXTREMELY-IMPORTANT>
This is a DESIGN-SPEC skill, not an implementation skill. Non-negotiable rules:
1. Produce the design spec and a build handoff. Use an available engineer for the project's actual stack;
   if no specialist agent exists, hand the brief to the current implementer. This skill specifies the UI.
2. Preserve the existing framework, component library, tokens, brand and supported platforms. For new
   identities or an authorized redesign, choose a direction justified by the brief before specifying screens.
3. Use `references/anti-slop.md` to review unsupported defaults. Existing brand choices, clear interaction
   conventions and user requirements take precedence over aesthetic heuristics.
4. LOCK the design language in the resolved `identity_doc` and bind every screen to it. Variation within identity,
   NEVER between. Re-read the resolved document first on every later feature or session.
5. Inspect supplied inspiration links with an available browser or fetch tool; record what was actually
   observed. If access fails or is denied, identify the unread reference and continue from the brief;
   do not invent observations or bypass an access denial.
6. Run Design Pre-Flight before handoff. Record pass, fail, not tested, or N/A with a reason;
   a written spec does not prove the implemented UI passed.
7. Cover applicable states, flows, edge cases and accessibility. Keep changes within the requested
   surface; do not redesign unrelated content or components to satisfy an aesthetic heuristic.
8. Redesigning an EXISTING screen: first inventory every current functional block from the running UI
   and account for each in the new layout (`references/redesign-completeness.md`). Never silently drop
   a functional block; re-check every supported variant. Distinctiveness must be brief-specific, not a
   template default.
</EXTREMELY-IMPORTANT>

配套评审与打磨（不改变本技能「只产出规范、不写 UI 代码」的边界）：界面级评审与检测走 `impeccable`（critique/audit + 62 条确定性 slop 规则）；整页建站审美与真实浏览器收尾门走 `design-taste-frontend`。

# frontend-design-ui-ux

## Inputs

- `$request`: Feature, page, component, or UX problem to design — plus optional inspiration URLs.

## Goal

Produce a design package that is **distinctive, consistent, and buildable** — a spec a delegated
engineer can implement directly. Reuse the project's established design-doc location and token source;
use `.ulpi/design/` only when no equivalent exists:

- `identity_doc` — the locked design language (identity, palette, type, scales, signature, voice,
  chosen design system). Project-wide; re-read first every session.
- `feature_spec` — the per-feature spec: user flows + states, component specs, and the build handoff
  (target agent + acceptance criteria). Binds to `identity_doc`.

## Step 0: Discovery & inputs

Before writing artifacts, resolve the project's canonical identity document and per-feature spec location.
Record their repo-relative paths as `identity_doc` and `feature_spec`; reuse existing documents and token
sources without creating duplicates. If no equivalent exists, use `.ulpi/design/DESIGN.md` and
`.ulpi/design/<feature>.md`. If the repository has no separate feature-spec convention, place the spec
beside the resolved identity document. Carry both paths through the references, output contract and handoff.

Resolve: target users · product goal · device/usage context · actual framework and locked dependency
versions · existing components, tokens and brand constraints · accessibility expectations. Read the
current implementation before recommending a system. Ask for references only if they would resolve
a material design gap; they are optional.

Inspect the brief and repository first. If a missing decision materially affects the specification,
ask a couple of focused questions; otherwise proceed with stated assumptions. **For an existing screen,
take a block inventory from the running UI first** and carry every region into the layout
(`references/redesign-completeness.md`). **Success criteria**:
the user task and product constraints are clear without blocking on optional references.

## Step 1: Inspiration intake (optional)

If the user gave links, inspect each with an available browser or fetch tool and extract observed
design DNA (type, color, shape, spacing, layout). Do not infer appearance from URLs or fetched text
alone. If tools or a link are unavailable, record the gap and continue from the brief; a missing
`browse` skill is not a dependency or an installation requirement. An access denial remains a
limit; do not seek another channel to bypass it.

Load `references/inspiration-intake.md`. **Success criteria**: each reference reduced to reusable DNA,
with what to take and what to reject — or cleanly skipped.

## Step 2: Design Read & aesthetic direction

For an established product, describe and preserve its current direction. For a new identity or
authorized redesign, choose a direction before defining new tokens:

- Emit a one-line **Design Read** (the feeling + the bet).
- Commit to **one named aesthetic direction** from the menu in `references/anti-slop.md`; justify it
  from the brief (and the inspiration DNA, if any).
- Run the **counterfactual default test**: would this look be your answer for ANY similar brief? If so,
  explain why it fits or revise the unsupported choice. Existing approved branding takes precedence.
- Optionally set taste dials (`design_variance` / `motion_intensity` / `visual_density`, 1–10) and
  **match complexity to the direction** (maximalist → elaborate; minimal → restraint, precision, whitespace).
- For an existing-screen redesign, apply the distilled studio ethos and anti-default calibration in
  `references/redesign-completeness.md`: ground it in the subject, commit to **one justified signature
  move**, and spend boldness in one place.

Load `references/anti-slop.md` for the direction menu, the pattern vocabulary, and the named bans.
**Success criteria**: a committed, brief-specific direction that is not a generic default.

## Step 3: Derive & LOCK the design language → update `identity_doc`

Decide the **register** (brand vs product) and record the existing **design system**, or choose one
compatible with the actual stack if none exists (see `references/design-system-routing.md`).
Reuse existing tokens; derive only missing or explicitly redesigned palette, type, spacing, radius,
motion and voice values. Link their authoritative source in the identity record; do not duplicate it.
The palette/type recipes are starting points for a new identity, and contrast requires measurement.

Load `references/design-language-lock.md` (artifact + lock rules), `references/design-tokens-template.md`
(derivation method), and `references/design-system-routing.md` (brief→system map). **Success criteria**:
a complete identity record linked to the authoritative tokens, with no competing source of truth.

## Step 4: Model flows and states

Document the primary journey and applicable states: loading, empty, partial/stale, success, error,
permission denied, offline and retry. Define pending mutations, duplicate submissions and late
responses, plus edge cases (refresh, session expiry, back). Write into `feature_spec`. Use
`references/user-flow-template.md`. **Success criteria**: behavior is covered across states, not just the happy path.

## Step 5: Specify components and interaction rules

For each component define: purpose, variants, props/data, states, interaction feedback, responsive
behavior, and accessibility (ARIA, keyboard, screen-reader, focus). Bind every visual value to
`identity_doc`; append into the same `feature_spec`. Use `references/component-spec-template.md`. **Success criteria**: a delegated engineer can build it without
guessing, and nothing drifts from the locked identity.

## Step 6: Design Pre-Flight gate

Run `references/design-preflight.md` for identity, states, accessibility and layout. Fix applicable
spec defects, state what changed and why, and record evidence per check. N/A needs a reason;
missing runtime evidence remains **not tested** with an owner and next check. A self-critique score
guides revision but does not establish browser, keyboard, contrast or device acceptance.
For an existing-screen redesign, also run the **Redesign gate** in `references/redesign-completeness.md`
— every existing functional block accounted for, a brief-specific direction, real before/after
screenshots compared (or marked not tested), and full-page edge alignment + real-viewport (incl short
screens) fit metrics measured, not only the spots the user flagged.

## Step 7: Build handoff (delegate the build)

Finalize the delegation brief at the end of `feature_spec`: include the resolved `identity_doc` path,
the target engineering agent, the chosen `design_system` (+ its setup note), and the acceptance criteria — with the instruction:
*"Implement exactly this spec. Theme the design system with our locked tokens; do NOT redesign or
re-implement its components."* The building is delegated to the agent; this skill never writes the UI.

### Agent Selection

| Criteria | Target Agent |
|----------|-------------|
| Existing project | Available engineer matching its actual framework and native/web platform |
| New project with an agreed stack | Available engineer for that stack; state required capabilities |
| No matching agent available | Current implementer receives the same brief and acceptance criteria |
| Stack genuinely unresolved | Inspect repository evidence, then clarify only if the choice changes scope |

Agent names are optional environment-specific capabilities, not dependencies or reasons to migrate
frameworks. Do not claim delegation occurred unless an available agent actually received the work.
**Success criteria**: the selected implementer can pick up `identity_doc` + `feature_spec` and implement it directly, without redesigning.

## Guardrails

- Do not implement production UI code from this skill; produce the spec and hand off.
- Justify new identity choices from the brief while preserving approved branding and components.
- Do not let screens drift from the resolved `identity_doc`: variation within identity, never between.
- Do not clone a single inspiration reference, and never inherit its slop.
- Do not skip accessibility, state coverage, or responsive behavior — they are our edge.
- Do not produce vague design prose when a concrete artifact is needed.
- Do not block if `browse` or an image tool is absent — degrade gracefully and proceed from the brief.

## When To Load References

- `references/inspiration-intake.md` — inspecting reference links with available tools and extracting DNA (Step 1).
- `references/anti-slop.md` — the direction menu, named AI-slop bans, and the slop test (Steps 2, 3, 6).
- `references/design-language-lock.md` — the `DESIGN.md` artifact and the consistency lock rules (Step 3).
- `references/design-system-routing.md` — the brief→design-system map + honesty rule (Step 3, product register).
- `references/design-tokens-template.md` — the per-brief color/type derivation method + neutral scales (Step 3).
- `references/user-flow-template.md` — user journeys and acceptance flows (Step 4).
- `references/component-spec-template.md` — component briefs and interface contracts (Step 5).
- `references/design-preflight.md` — the pre-handoff quality + consistency gate (Step 6).
- `references/redesign-completeness.md` — existing-screen redesign: block-inventory gate, distilled studio ethos + anti-default calibration, and the redesign verification gate incl. full-page edge-alignment + real-viewport fit checks (Steps 0, 2, 6).

## Output Contract

Use the resolved `identity_doc` and `feature_spec` paths (with `.ulpi/design/` only as the fallback) and report:

1. the Design Read + committed aesthetic direction (and inspiration DNA, if any)
2. `identity_doc` = its resolved repo-relative path — the locked design language (register, design system, palette, type, scales, signature, voice)
3. `feature_spec` = its resolved repo-relative path — flows and states
4. component specs (same file)
5. Pre-Flight result: evidence, applicable failures, justified N/A items, and runtime checks still not tested
6. build handoff — target agent + design system + acceptance criteria ("implement exactly this; do not redesign")
