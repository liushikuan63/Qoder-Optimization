# Component Specification Template

Use the applicable sections for engineering handoff. Preserve the existing framework, component
library and token source; examples are contracts, not a requirement to add React or TypeScript.
Mark omitted sections N/A with a reason and replace applicable placeholders with concrete decisions.
A specification is not evidence of a working implementation.

## Component: [ComponentName]

### Purpose and context

- Purpose: [user task and where the component appears]
- Existing primitive / implementation: [source path, library and locked version, or none]
- Design source: [authoritative tokens and permitted variants]
- Variants: [name → purpose and visual/behavior differences]

### Inputs, outputs and composition

| Contract | Type / shape | Required / default | Constraints and behavior |
|----------|--------------|--------------------|--------------------------|
| Value / data | [actual domain shape] | [required or default] | [empty, missing, 0 and unknown values] |
| Status | [state model] | [initial state] | [who owns asynchronous transitions] |
| Disabled / readonly | [boolean or platform equivalent] | [default] | [focusability, explanation, permitted actions] |
| Action / change event | [payload and result] | [when emitted] | [controlled/uncontrolled ownership, validation] |
| Content / slots | [framework-native content] | [optional parts] | [labels, icons, prefix/suffix, nesting] |

Translate this table into the project's existing props, slots, events or native interface. Preserve
its naming, validation and styling conventions; specify a public contract only where it is needed.

### States and asynchronous behavior

| State | Visible content and announcement | Available action / transition |
|-------|----------------------------------|-------------------------------|
| Default / success | [normal data or confirmed result] | [next action] |
| Hover / active / focus | [feedback, visible focus distinct from selection] | [activation path] |
| Disabled / readonly | [reason if needed, not color alone] | [what remains operable] |
| Initial loading | [stable placeholder and meaningful status] | [cancel if supported] |
| Pending mutation / refresh | [busy state; retained data/input] | [duplicate-submit guard, cancel policy] |
| Empty | [first use versus no results] | [create or clear filters] |
| Partial / stale | [usable data and unavailable/stale portion] | [targeted retry / refresh] |
| Offline | [connection state and retained draft] | [reconnect; queue only if supported] |
| Permission denied / expired session | [appropriate explanation, no protected data] | [request access / sign in / safe exit] |
| Error / retrying | [actionable error, retained input] | [retry scope and pending state] |

For applicable async operations, define stale-response handling after navigation or changed input,
optimistic rollback, and what a timeout means when the server outcome is unknown. Retrying a
mutation must follow the existing API's duplicate protection; do not assume resubmission is safe.

### Responsive behavior

| Context | Expected behavior |
|---------|-------------------|
| Narrow container / supported phone width | [wrapping, reading order, reachable controls] |
| Wide container / desktop | [columns, density, constraints] |
| Short viewport / virtual keyboard | [scroll owner, visible focus and reachable actions] |
| Zoom / long localized content | [200% resize, 320 CSS px reflow, allowed 2D regions] |

Use the project's actual breakpoints; test near each structural transition. A hidden control needs
an equivalent reachable path. Intentional tables/carousels may scroll within their own region.

### Accessibility and interaction

Prefer native HTML or platform controls and the existing library's supported behavior. Specify the
accessible name, description/error relationship, required states, and announcements for changes;
add ARIA only where the native semantics do not supply them. Identify actual keyboard actions:

| Pattern | Required interaction and focus contract |
|---------|-----------------------------------------|
| Ordinary controls | Logical Tab/Shift+Tab order; activation follows native behavior; visible unobscured focus |
| Modal dialog, if used | Name the dialog; choose initial focus; contain Tab/Shift+Tab; make background inert; Escape and visible close/cancel; restore focus to opener or logical successor |
| Tabs, if used | One tab in the Tab sequence; arrow keys follow orientation; Home/End if supported; manual Enter/Space activation when panels load slowly; selected state and tab/panel relationships |
| Validation / async result | Associate errors with fields; announce meaningful status without repeated chatter; retain or move focus deliberately |

A tabs widget uses `tablist` / `tab` / `tabpanel`, selected state and stable associations; ordinary
page-navigation links are not automatically tabs. A dialog requires the complete modal contract,
not only `role="dialog"`. See the [WAI-ARIA dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
and [tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) patterns when these widgets apply.

### Motion

| Trigger | Purpose / duration | Reduced-motion behavior |
|---------|--------------------|-------------------------|
| [entry, exit or state change] | [project token and why motion helps] | [static or reduced alternative retaining feedback] |

Do not encode success, progress or errors only in animation or color. Measure performance in the
actual target when it is a requirement; avoid promising a universal 60 fps from a design spec.

### Edge cases and dependencies

- Long text, missing media, empty data, zero values and unknown variants: [fallback / wrapping]
- Concurrent actions, removal of focused content, session changes: [recovery and focus]
- Required library / peer component / context: [existing version and source; justify additions]
- Implementation owner: [available stack-matched engineer or current implementer]
- Target files: [paths following the current project structure]

### Acceptance and evidence

Record **pass / fail / not tested / N/A (reason)** for each applicable criterion. Before implementation,
record the expected result and planned verification; do not fill in fabricated passes.

| Criterion | Scenario and expected result | Evidence / result |
|-----------|------------------------------|-------------------|
| Variants and states | [trigger each applicable state, including failures/recovery] | [test or observed result] |
| Keyboard and focus | [complete primary path, modal/tab behavior if present] | [browser/platform and observed focus] |
| Screen reader / semantics | [names, relationships, meaningful updates] | [tool/device and result; not tested if unavailable] |
| Responsive layout | [width × height, zoom, text-spacing overrides, long content, supported themes] | [screenshots plus interaction observations] |
| Motion / contrast | [reduced motion; actual colors; forced-colors/high-contrast if supported] | [computed values and visible result] |
| Integration | [actual data/action path and recovery] | [test result, runtime errors, remaining limitations] |

Use relevant existing tests and browser/native checks. Parsing, type checks and screenshot creation
prove only their own conditions; inspect the rendered result and exercise affected interactions.
