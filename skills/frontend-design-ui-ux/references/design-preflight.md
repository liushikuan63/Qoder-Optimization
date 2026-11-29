# Design Pre-Flight Gate

Run before design handoff. Record each applicable check as **pass / fail / not tested / N/A** with
evidence or a reason. N/A means the requirement does not apply; missing tools or unexecuted checks
mean **not tested**. Fix design defects before handoff and assign implementation checks an owner.
A complete spec is not a claim that an implemented UI passed or is ready to ship.

## Identity and scope

- [ ] Framework, locked versions, existing components, token ownership and supported platforms are recorded.
- [ ] Existing brand and interaction conventions are preserved unless redesign/migration was authorized.
- [ ] Screens use the authoritative token source; legitimate theme/platform variants are documented.
- [ ] The design record and relevant implementation were re-read; no duplicate source of truth is introduced.
- [ ] New aesthetic choices serve the brief. Anti-slop heuristics have not displaced usable conventions,
      established branding or verified copy. Claims and numbers have sources or explicit fixture labels.
- [ ] Inspiration observations are attributable; inaccessible references remain unverified.

## States and flow

- [ ] Applicable loading, empty, partial/stale, success, offline, permission, error and retry states are specified.
- [ ] Pending mutations, repeated activation, late responses and unknown server outcomes have defined handling.
- [ ] Refresh, session expiry, back/cancel, concurrent edits and retained user input are covered where relevant.
- [ ] Every hidden or disabled primary action has an understandable reason or an equivalent accessible path.

## Accessibility

For web content, use CSS pixels and the project's required WCAG version/level. Native iOS points and
Android dp are separate platform units; do not substitute them for a web conformance measurement.

- [ ] Actual composited contrast is recorded: normal text ≥ 4.5:1; large text ≥ 3:1 (at least 24 CSS px
      regular or about 18.67 CSS px bold). Required UI boundaries/state indicators have ≥ 3:1 contrast
      against adjacent colors. Record applicable exceptions and all supported themes.
- [ ] Keyboard users can complete the flow. Focus is visible and not entirely obscured by sticky headers,
      overlays or other authored content; aim to keep it fully visible. No unintended focus traps.
- [ ] Dialog initial focus, Tab containment, Escape/close and focus restoration are specified; tabs define
      arrow navigation, activation mode and selected/panel relationships when those widgets are used.
- [ ] Labels, field errors and status announcements have appropriate semantics; color is not the only cue.
- [ ] At 200% text resizing/zoom, content and functionality remain available (SC 1.4.4).
- [ ] Vertically scrolling web content reflows at 320 CSS px without loss or page-level two-dimensional
      scrolling (SC 1.4.10; equivalent to a 1280 CSS px viewport at 400% zoom). Document applicable
      two-dimensional exceptions such as data tables; keep their surrounding controls usable.
- [ ] Pointer targets meet the selected standard: WCAG 2.2 AA SC 2.5.8 uses 24 × 24 CSS px or a defined
      spacing/other exception. Aim for 44 × 44 CSS px for touch comfort/enhanced targets; do not label
      that recommendation as the AA minimum. Native targets follow the chosen platform guidance.
- [ ] Reduced-motion settings preserve state feedback while reducing non-essential motion; necessary
      pause/stop controls and safe-area/virtual-keyboard behavior are specified where applicable.
      Required actions have alternatives to hover-only or dragging-only interaction.
- [ ] Text-spacing overrides, long/localized text, supported RTL and forced-colors/high-contrast modes
      have expected results. Do not clip or hide required content to suppress an overflow failure.

## Layout and task clarity

- [ ] Hierarchy, reading order and grouping fit the actual task. Repeated data layouts may remain consistent;
      a fixed number of layout families, navigation items, fields or pricing tiers is not a quality gate.
- [ ] Primary actions are clear and reachable at narrow and short viewports. Intentional document scrolling
      is allowed; nested scrolling has a deliberate owner and does not trap keyboard or touch users.
- [ ] Long/localized text, missing assets and structural breakpoint transitions are covered.

## Evidence and handoff

- [ ] Each result identifies the inspected artifact or runtime, viewport/zoom, state/action and observation.
- [ ] Actual browser/native interaction, keyboard/focus checks, screenshots and relevant test results are
      recorded when executed. A static screenshot alone does not establish interaction or screen-reader behavior.
- [ ] Failures and untested platform/browser/device checks remain explicit with an owner and next action.
- [ ] The available implementer can build from the brief using the current stack; absent specialist tools
      or agents do not leave the handoff dependent on nonexistent capabilities.

Optional self-critique may score hierarchy, consistency, accessibility, state coverage, copy and motion.
Use low scores to identify specific revisions; scores do not replace the evidence above.

Standards: [Contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html),
[Non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html),
[Resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html),
[Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html),
[Target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html),
[Focus not obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html).
