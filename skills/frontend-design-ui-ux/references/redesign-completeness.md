# Redesign Completeness & Distinctiveness

Use whenever you redesign or re-lay-out an **existing screen** (not a greenfield page). Two failure
modes to prevent: **(A) silently dropping existing functional blocks**, and **(B) producing a
distinctive-looking design that is actually a template default or an unmotivated restyle.** Both are
defects; neither is a "simplification".

A real case this rule exists for: three redesign mockups of a device-detail screen all omitted an
existing "road-condition setting" panel (update-mode radios + editable table + confirm action). The
mockups looked clean precisely because a whole functional region had vanished. That is a design
failure, not an aesthetic choice.

## A. Block inventory — HARD GATE (prevent dropped functionality)

Before proposing any layout for an existing screen:

1. **Inventory from the running UI, not from memory.** Enumerate every functional region: data
   displays, tables, forms, inputs, radios/toggles, actions/buttons, tabs, status indicators, and any
   differences by variant (device type, role, mode, feature flags). Keep it as an explicit list.
2. **Map each item into the proposed layout**, marking it *kept / merged / moved / intentionally removed*.
3. **Justify every removal.** A block may be removed only with an explicit reason (redundant, never
   reachable for this variant, superseded). "Not mentioned" / "looked cleaner" is **not** a reason.
4. **Re-verify against the running screen across variants** — switch each supported variant and
   confirm no block disappeared.

Checklist: `[ ] inventory taken from running UI  [ ] every item mapped  [ ] removals justified  [ ] all variants checked`

## B. Distinctiveness without slop (distilled studio ethos)

Distinctive choices come from the subject's own world — its materials, instruments, artifacts,
vernacular — not from a template. For an existing product, preserve its established direction; use
the following when choosing or reshaping a direction.

- **Ground it:** name the concrete subject, its audience, and the screen's single job before designing.
- **Hero is a thesis:** open with the most characteristic thing in the subject's world, in whatever
  form fits it — not a generic "big number + label + gradient" by default.
- **Type carries personality:** deliberate pairing and a clear scale; make the type treatment a
  memorable part of the design, not a neutral delivery vehicle.
- **Structure encodes meaning:** numbering, eyebrows, dividers and labels must encode something *true*
  about the content, not decorate it (e.g. numbers only if it is a real sequence).
- **Motion with intent:** an orchestrated moment usually lands harder than scattered effects; but
  extra animation often reads as AI-generated — often less is more.
- **Match complexity to the vision:** maximalist directions need elaborate execution; minimal ones
  need precision in spacing, type and detail. Elegance is executing the chosen vision well.
- **Copy is design material:** write from the user's side of the screen; name things by what people
  control, never by how the system is built; active voice; one job per element; errors explain what
  happened and how to fix it; empty states are invitations to act.
- **Spend boldness in one place:** let the signature element be the one memorable thing and keep
  everything around it quiet. Before shipping, remove one accessory (Chanel).
- **Calibration — avoid the three over-used AI looks unless the brief explicitly calls for one:**
  (1) warm cream background + high-contrast serif + terracotta accent; (2) near-black background +
  single acid-green/vermilion accent; (3) broadsheet hairlines, zero border-radius, dense newspaper
  columns. If you land on one of these, justify it from the brief or revise. Where the brief fixes an
  axis, follow the brief exactly.
- **Self-critique with evidence:** when the environment allows, render the result and screenshot it,
  compare before/after, and zoom into details — a picture is worth 1000 tokens. A written spec is not
  proof the UI passed.

## C. Redesign gate (verification enhancement)

Before handoff for an existing-screen redesign, record each check as **pass / fail / not tested / N/A**
with evidence or a reason:

- `[ ]` every existing functional block was inventoried from the **running UI** and is accounted for (see A)
- `[ ]` the chosen direction is brief-specific, not a template default (calibration test in B)
- `[ ]` exactly one justified signature move; everything around it stays restrained
- `[ ]` real before/after screenshots were compared — or marked **not tested** with a reason
- `[ ]` every supported screen variant was re-checked for lost blocks (see A.4)
- `[ ]` **full-page edge alignment measured, not only the flagged spots**: every card's top/bottom
  rect grouped per row (same-row bottoms within 1px), a row-spanning card stretched so its bottom
  matches the adjacent column's last card, and no blank band inside the content container beyond its
  padding. Elastic containers must fill (flex column + intermediate `flex:1; min-height:0` + grid
  `flex:1` + last row `minmax(min-content,1fr)`), not leave a dead strip at the bottom.
- `[ ]` **verified at the real embedded viewport sizes** (including short screens such as 1366×768)
  with fit metrics — content height vs visible height, overflow amount — not just a default desktop view.
- `[ ]` **tables measured, not eyeballed**: single-line headers, consistent th/td alignment, action
  buttons on one row, no fixed-column occlusion — run `verify-ui-in-browser`'s `assert-no-wrap.cjs` /
  `assert-column-align.cjs` per its `table-layout-checklist.md`; run `--expect-fail` on the
  old build first to prove the checks can go red.

A pointed misalignment is one instance of a class: fixing only the exact spots the user flagged is a
**fail**. Measure and fix the whole page in one pass (user reminded twice: "检查的时候要看整体效果，
不要每次都让我提醒"). Measurement recipes live in `verify-ui-in-browser`'s edge-gutter checklist
(judgment rows L/M).

Dropping a real block, or shipping a restyle with no point of view, is a **fail** — fix it before
handoff, with what changed and why.
