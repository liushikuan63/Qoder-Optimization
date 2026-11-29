# Design-System Routing

Decide this at Step 3 (after the register split) and record it as `design_system:` in the resolved
`identity_doc`. Choosing an established component system for `product`-register work is a
major consistency + accessibility win — the build inherits a vetted, accessible component model instead
of reinventing one. The chosen system is part of the build handoff: the delegated engineering agent
builds ON it (this skill does not implement it).

## Rule

- Read the actual framework, package lock, existing component system, tokens and supported platforms first.
  Preserve them unless the user authorized a migration or redesign; do not install a new library just
  because this table names it. An established internal system is a valid choice.
- For a new `product` system, prefer one compatible with that stack and its locked versions.
- `brand` register (landing / marketing / portfolio) → bespoke is fine; identity is the product.
- **Honesty rule:** never spec a hand-recreation of a system's components. Name the system, build on
  it, and spend identity on tokens (color, type, radius, motion) + the Signature.

## New-project candidates (verify stack/version support before choosing)

| Brief / product type | Reach for | Why |
|----------------------|-----------|-----|
| React SaaS app / general dashboard | Radix + shadcn/ui, if compatible | headless + your tokens on top |
| Existing Vue / Angular / Svelte / other web app | Its current ecosystem's component system | retain framework and interaction contracts |
| Enterprise / data-dense | Carbon (IBM) or Material 3 | dense tables, mature patterns |
| Microsoft ecosystem | Fluent UI | native platform feel |
| Commerce / merchant admin | Polaris (Shopify) | merchant conventions |
| Developer tool / GitHub-like | Primer | familiar to the audience |
| Government / public sector | GOV.UK Design System / USWDS | compliance + accessibility baked in |
| iOS native | Apple HIG + SwiftUI system components | platform-native |
| Android native | Material 3 | platform-native |
| Marketing / landing / portfolio (`brand`) | bespoke — no system | the look IS the product |

If none fit, retain the current system or use native platform/HTML components with the project's
tokens. Record the fit and any missing behavior; an unfamiliar stack is not a reason to default to React.
Library accessibility features still require verification in the assembled application.

## Record it

- Set `design_system:` in the resolved `identity_doc` frontmatter (system name, or `bespoke`).
- In the build handoff, state: which system, its install/setup note, and "theme it with our locked
  tokens — do NOT re-implement its components."
