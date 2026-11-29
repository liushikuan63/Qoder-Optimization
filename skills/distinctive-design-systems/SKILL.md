---
name: distinctive-design-systems
model: reasoning
description: "Patterns for creating design systems with personality and distinctive aesthetics。中文触发：前端样式 设计系统 UI 组件库 设计 模式规范"
---

# Distinctive Design Systems

Create a cohesive visual language that fits the product. Read its current framework, locked versions,
component library, brand and token source first; preserve them unless redesign was authorized.
The aesthetics below are examples, not a requirement to replace a working identity or add Tailwind/React.

---

## When to Use

- Building a new product that needs distinctive visual identity
- Creating design tokens for Tailwind + CSS variables
- Documenting aesthetic decisions for consistent implementation
- Want to go beyond default Bootstrap/Tailwind aesthetics

---

## Core Philosophy

A distinctive design system starts with **aesthetic documentation**, not color pickers.

```
1. Define the vibe      → What does this look and feel like?
2. Gather references    → Mood boards, inspiration, examples
3. Document emotions    → What should users feel?
4. Extract tokens       → Colors, typography, spacing, motion
5. Build components     → Implement the documented vision
```

---

## Pattern 1: Aesthetic Foundation

Document the vibe before writing CSS:

### Example: Retro-Futuristic

**The Vibe**: Crystalline, luminescent, slightly melancholic—hopeful hues tempered by muted gradients, sharp typography, and CRT textures. Everything references a primary "Crystal" cyan tone.

**Inspirations**:
- Retro console boot sequences — Futuristic orderly menus
- JRPG UI panels — Luminous data displays, overlay HUDs
- Sci-fi terminal interfaces — Elegant decay, monospaced readouts

| Emotion | How It's Achieved |
|---------|-------------------|
| Precision | Sharp typography, tabular numerics, grid patterns |
| Nostalgia | CRT scanlines, pixel grain, retro-era color palette |
| Hope | Floating cyan orbs, gentle animations, luminous accents |
| Melancholy | Dark gradients, muted backgrounds, soft focus layers |

### Example: Warm Neutral Cyberpunk

**The Vibe**: Warm neutral cyberpunk with a terminal feel. Unlike harsh green-on-black hacker aesthetics, uses warm tan/beige as the foundation, creating approachable yet technical atmosphere.

**Key Differentiation**: Most dark UIs go cold with neon accents. This approach uses warmth as its secret weapon—the neutral tan base creates visual comfort while emerald accents maintain the futuristic aesthetic.

| Emotion | How It's Achieved |
|---------|-------------------|
| Technical credibility | Terminal typography, mono fonts, glow effects |
| Approachability | Warm neutral base instead of cold black |
| Premium quality | Glass panels, backdrop blur, layered shadows |
| Futuristic trust | Circuit patterns, hex grids, scanlines |

---

## Pattern 2: Color Token Architecture

### Example token mapping

Keep the project's existing source of truth. This example uses CSS variables, a Tailwind **3.1+**
JavaScript configuration and optional TypeScript exports. Tailwind 4 uses its existing CSS theme
setup; consult that project's versioned configuration rather than copying v3 setup or upgrading it.

```
CSS Variables (source of truth)
    ↓
Tailwind Config (utility classes)
    ↓
TypeScript Tokens (runtime access)
```

### CSS Variables

```css
:root {
  /* Space-separated RGB channels; alpha is supplied at the use site. */
  --tone-void: 2 7 18;
  --tone-midnight: 6 12 32;
  --tone-cyan: 76 204 255;
  --tone-cadet: 38 53 72;
  --tone-jordy: 159 194 255;
  
  /* Semantic colors (HSL) */
  --background: 220 80% 4%;
  --foreground: 210 30% 96%;
  --primary: 216 90% 68%;
  --primary-foreground: 220 80% 4%;
  --success: 154 80% 60%;
  --destructive: 346 80% 62%;
  
  /* Effect variables */
  --glow-primary: 216 90% 68%;
  --glass-bg: 33 18% 71%;
  --glass-foreground: 220 80% 4%;
  --glass-border: 33 18% 82%;
  --glass-shadow: 220 40% 4%;
}
```

### Tailwind Config

```typescript
// tailwind.config.ts
export default {
  theme: {
    extend: {
      colors: {
        background: 'hsl(var(--background) / <alpha-value>)',
        foreground: 'hsl(var(--foreground) / <alpha-value>)',
        primary: {
          DEFAULT: 'hsl(var(--primary) / <alpha-value>)',
          foreground: 'hsl(var(--primary-foreground) / <alpha-value>)',
        },
        // Channel-only variables allow opacity modifiers such as bg-tone-cyan/20.
        tone: {
          void: 'rgb(var(--tone-void) / <alpha-value>)',
          midnight: 'rgb(var(--tone-midnight) / <alpha-value>)',
          cyan: 'rgb(var(--tone-cyan) / <alpha-value>)',
          cadet: 'rgb(var(--tone-cadet) / <alpha-value>)',
          jordy: 'rgb(var(--tone-jordy) / <alpha-value>)',
        },
      },
    },
  },
};
```

### TypeScript Tokens

```typescript
// styles/design-tokens.ts
export const colors = {
  primary: 'hsl(var(--primary))',
  success: 'hsl(var(--success))',
  // Runtime value; alpha helper below accepts a tone name, not a color expression.
  toneCyan: 'rgb(var(--tone-cyan))',
};

export function withOpacity(tone: 'void' | 'midnight' | 'cyan', opacity: number): string {
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    throw new RangeError('opacity must be a finite number between 0 and 1');
  }
  return `rgb(var(--tone-${tone}) / ${opacity})`;
}

const translucentCyan = withOpacity('cyan', 0.5);
const transparentCyan = withOpacity('cyan', 0); // Zero is valid, not a missing default.
```

---

## Pattern 3: Typography System

### Font Stack

```typescript
fonts: {
  display: ['Orbitron', 'system-ui'],     // Headings, labels
  mono: ['Share Tech Mono', 'monospace'], // Metrics, code
  sans: ['Inter', 'system-ui'],           // Body fallback
}
```

### Type Scale with Multiplier

```css
:root {
  --typo-scale: 0.88;  /* Responsive multiplier */
  
  --typo-page-title: calc(1.75rem * var(--typo-scale));
  --typo-section-title: calc(1rem * var(--typo-scale));
  --typo-metric-lg: calc(1.75rem * var(--typo-scale));
  --typo-metric-md: calc(0.96rem * var(--typo-scale));
  --typo-body: 1rem;  /* Keep reading text independent of the compact display scale. */
}

@media (min-width: 640px) {
  :root { --typo-scale: 1; }
}
```

### Typography Patterns

**Magazine-Style Numbers**:
```css
.metric {
  font-weight: 800;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
```

**Labels**:
```css
.label {
  text-transform: uppercase;
  letter-spacing: 0.1em;
  font-weight: 700;
  font-size: 0.72rem;
}
```

---

## Pattern 4: Layered Surface System

### Layer Hierarchy

| Layer | Name | Purpose |
|-------|------|---------|
| 0 | Ambient | Full-viewport gradients, slow motion |
| 1 | Glow Field | Floating orbs, atmospheric effects |
| 2 | Texture | CRT scanlines, grain, filters |
| 3 | Panels | Elevated cards, section headers |
| 4 | Content | Metrics, charts, tables |
| 5 | Details | Nested sub-panels, rows |

### Surface Component

```tsx
interface SurfaceProps {
  layer?: 'panel' | 'tile' | 'chip' | 'deep' | 'metric';
  children: React.ReactNode;
}

export function Surface({ layer = 'tile', children }: SurfaceProps) {
  return (
    <div className={`rounded-lg backdrop-blur-sm ${layerStyles[layer]}`}>
      {children}
    </div>
  );
}

const layerStyles = {
  panel: 'bg-tone-cadet/40 border border-tone-jordy/10',
  tile: 'bg-tone-midnight/60 border border-tone-jordy/5',
  chip: 'bg-tone-cyan/10 border border-tone-cyan/20',
  deep: 'bg-tone-void/80',
  metric: 'bg-tone-cadet/20',
};
```

---

## Pattern 5: Motion Tokens

### Timing Scale

```css
:root {
  --transition-fast: 0.15s;
  --transition-default: 0.2s;
  --transition-medium: 0.25s;
  --transition-slow: 0.3s;
}
```

### Animation Patterns

```javascript
// tailwind.config.ts
keyframes: {
  'shimmer': {
    '0%': { backgroundPosition: '200% 0' },
    '100%': { backgroundPosition: '-200% 0' },
  },
  'pulse-glow': {
    '0%, 100%': { opacity: '1', transform: 'scale(1)' },
    '50%': { opacity: '0.5', transform: 'scale(1.05)' },
  },
  'slide-in': {
    '0%': { opacity: '0', transform: 'translateY(10px)' },
    '100%': { opacity: '1', transform: 'translateY(0)' },
  },
  'value-flash': {
    '0%': { textShadow: '0 0 8px currentColor' },
    '100%': { textShadow: 'none' },
  },
},
animation: {
  'shimmer': 'shimmer 1.5s ease-in-out infinite',
  'pulse-glow': 'pulse-glow 1.8s ease-in-out infinite',
  'slide-in': 'slide-in 0.2s ease-out',
  'value-flash': 'value-flash 0.6s ease-out',
}
```

---

Apply these animations only when they communicate useful state. For decorative effects, use
`motion-safe:animate-shimmer` (or the equivalent CSS media query); with reduced motion, retain
a static loading/status indicator. Do not depend on animation completion to reveal content.

## Pattern 6: Glass & Glow Effects

### Glass Panel

```css
.glass-panel {
  color: hsl(var(--glass-foreground));
  background: hsl(var(--glass-bg)); /* Opaque fallback without blur. */
  border: 1px solid hsl(var(--glass-border));
  box-shadow: 
    0 4px 16px hsl(var(--glass-shadow) / 0.3),
    0 0 0 1px hsl(var(--glass-border) / 0.6) inset,
    0 0 20px hsl(var(--glow-primary) / 0.1);
}

@supports (backdrop-filter: blur(16px)) {
  .glass-panel {
    background: linear-gradient(180deg,
      hsl(var(--glass-bg) / 0.95), hsl(var(--glass-bg) / 0.85));
    backdrop-filter: blur(16px);
  }
}
```

### Neon Border

```css
.neon-border {
  border: 1px solid hsl(var(--primary) / 0.4);
  box-shadow: 
    0 0 10px hsl(var(--glow-primary) / 0.3),
    0 0 20px hsl(var(--glow-primary) / 0.2),
    inset 0 0 10px hsl(var(--glow-primary) / 0.1);
}
```

---

## Proven Aesthetic Directions

| Aesthetic | Inspirations | Emotions |
|-----------|--------------|----------|
| Retro-futuristic glassmorphism | Retro console UIs, JRPG HUDs, sci-fi terminals | Precision, nostalgia, hope |
| Warm neutral cyberpunk | Terminal UIs, sci-fi film interfaces | Credibility, approachability |
| Magazine-style financial | Trading platforms, data dashboards | Trust, clarity, sophistication |

---

## Related Skills

- [frontend-design-ui-ux](../frontend-design-ui-ux/SKILL.md) — Design and interaction handoff
- [Component specification](../frontend-design-ui-ux/references/component-spec-template.md) — States, loading/recovery and accessibility
- [responsive-craft](../responsive-craft/SKILL.md) — Responsive implementation and browser verification

---

## Adaptation and verification

- Preserve existing brand colors and fonts; tinted neutrals, display fonts, glass and glow are optional.
- Keep decorative patterns away from readable content. Verify actual composited contrast in supported
  themes, including translucent surfaces; a token palette alone does not prove readable text.
- Blur is an enhancement. Provide a readable opaque surface when unsupported, inappropriate or too costly.
- Use the current token system for type and spacing. Verify 200% resizing and narrow/short viewports;
  a scale multiplier is not an accessibility check.
- Exercise loading/empty/error/permission/retry states, keyboard focus and reduced motion in the
  rendered component. Record executed checks and leave unavailable browser/device checks explicit.

---

## File Structure

```
styles/
├── globals.css          # CSS variables, base styles
├── design-tokens.ts     # TypeScript token exports
├── theme.css            # Component patterns
└── patterns/
    ├── glass.css
    ├── neon.css
    └── backgrounds.css

tailwind.config.ts       # Token integration
```

---

## Quick Reference

```css
/* Space-separated channels; keep alpha at the use site. */
:root { --tone-primary: 76 204 255; }
.example { color: rgb(var(--tone-primary) / 0.8); }
```

```typescript
// Tailwind 3.1+ example: merge into the project's existing theme.extend.colors.
const colors = {
  tone: { primary: 'rgb(var(--tone-primary) / <alpha-value>)' },
};
```

```html
<div class="text-tone-primary/80">Example content</div>
```

See [Tailwind v3.1 color variables](https://tailwindcss.com/blog/tailwindcss-v3-1#easier-css-variable-color-configuration)
and [MDN HSL syntax](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/color_value/hsl)
for the channel/alpha contract. These examples do not require changing the project's dependencies.
