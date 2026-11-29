# Inspiration Intake

When the user provides reference links, inspect them with an available browser or fetch tool;
do not guess appearance from a URL. Extract observed design DNA into the identity record. None
of this writes code; it produces design understanding.

## When to run

Step 1, if the user supplied inspiration URLs. References are optional; ask only when they would
resolve an important design gap, and skip cleanly if none.

## Requires

Use an already available browser, screenshot or fetch capability. The optional `browse` skill is
not required. If access fails, record which observations are unavailable and proceed from the brief;
do not install a tool, bypass an access denial or claim visual inspection from fetched text alone.
Screenshots support visible observations, not computed values that were never inspected.

## Procedure per link

1. Open the exact URL with the available tool and record the page/state inspected.
2. Screenshots: full page + the hero + 1–2 key sections (composition, density, rhythm).
3. If browser evaluation is available, sample computed design values on real elements:
   - **Type:** `getComputedStyle(h1).fontFamily / fontSize / fontWeight / letterSpacing`; body font.
   - **Color:** computed `background-color` & `color` of body, sections, and the primary button → assemble the real palette.
   - **Shape / depth:** `borderRadius` and `boxShadow` of cards and buttons.
   - **Spacing:** section padding / margin rhythm.
   - **Layout:** column count, grid usage, hero pattern, nav style (DOM or accessibility snapshot for structure).
4. Distill into a one-line **DNA note** per site, e.g.:
   "Linear — tight tracking, near-mono palette, restrained motion, generous whitespace."

## Synthesize — do NOT clone (critical)

- Extract useful principles from the available references. One reference can inform a brief without
  copying its assets or structure; multiple references are not a completion requirement.
- **The brief and existing brand beat the references.** Use `anti-slop.md` to review whether a choice
  serves this product, rather than treating a named style as proof of quality or failure.
- Never lift proprietary assets, logos, or copy. Take principles, not pixels.

## Record provenance

Write the `Inspiration` block into the resolved `identity_doc`: per source, what you **took** and what you
**rejected**, plus a one-line synthesis note. This makes the identity auditable and repeatable across the project.
