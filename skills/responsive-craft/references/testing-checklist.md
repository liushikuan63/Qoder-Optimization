# Responsive Testing Checklist

Use the project's supported viewports and browsers. Record pass / fail / not tested / N/A (reason)
with the actual viewport, zoom, state, action and observed result; unavailable browser/device checks
remain not tested. This checklist provides focused checks, not a claim of complete WCAG conformance.

---

## The Drag-Resize Habit

The single most valuable responsive testing technique: in Chrome DevTools device mode (`Cmd+Shift+M`), set to Responsive (not a preset device), then slowly drag the right handle from 280px to 2560px.

**Don't jump between breakpoints — drag continuously.** This catches:
- Content overflow at widths between breakpoints
- Text collision and wrapping issues
- Layout collapse at unexpected widths
- Elements that look fine at 768px but break at 900px

---

## Media Query Visualization (Underused DevTools Feature)

In device toolbar: More Options > Show Media Queries. Chrome draws color-coded bars:
- Orange = `min-width` queries (mobile-first)
- Blue = `max-width` queries (desktop-first)
- Green = range queries

Click bars to jump to that breakpoint. Right-click to see the rule in source.

---

## Priority Viewport Widths

Example CSS viewport widths for coverage; prioritize the project's actual usage and supported range.
Device model names and physical panel resolutions do not establish a browser's CSS viewport.

| Priority | Width | Represents |
|----------|-------|-----------|
| 1 | 390px | Narrow phone viewport |
| 2 | 360px | Narrow Android-sized viewport |
| 3 | 1920px | Wide desktop viewport |
| 4 | 768px | iPad / tablet breakpoint |
| 5 | 1366px | Compact desktop viewport |
| 6 | 375px | iPhone SE / older iPhones |
| 7 | 1024px | Laptop / large tablet |
| 8 | 320px | Reflow/stress-test width |
| 9 | 430px | iPhone Pro Max |
| 10 | 1440px | Large laptop |

### Priority Viewport Heights (short-screen family, added 2026-11-18)

Width-only matrices miss low-height laptops. Pair widths with these heights:

| Priority | Size | Represents |
|----------|------|-----------|
| 1 | 1366×768 | Short laptop-like CSS viewport; useful for dashboard checks |
| 2 | 1280×720 | Budget/older laptops and embedded webviews |
| 3 | 1920×1080 | Desktop baseline |
| 4 | 825×785 (or the actual embedded viewport) | Fixed-size agent/browser panels — measure, don't assume |

Height-specific checks (run at each height above, in addition to the 10-point check):

11. **Reachable actions** — primary controls can be reached by keyboard and normal scrolling; fixed
    overlays do not obscure focused controls. A long document need not fit above the fold.
12. **Scroll ownership** — identify intentional page/table/panel scrolling. Fail accidental nested
    traps or inaccessible content, not every pair of scrollbars. Bound app-shell regions by available
    height when needed without clipping the rest of the page.
13. **Overflow behavior** — inspect horizontal and vertical overflow, its content and scroll affordance.
    A numeric threshold alone cannot distinguish normal document length from a layout defect.
14. **Height media queries** — if the design uses compaction/orientation switches, verify their actual
    activation and computed styles at short heights; do not add height rules solely for this checklist.

---

## The 10-Point Check (At Each Viewport)

1. **No unintended page-level horizontal scroll** — intentional two-dimensional tables/maps or
   carousels may scroll within a usable, clearly bounded region; surrounding content still reflows
2. **Text overflow** — long words, URLs, usernames breaking containers
3. **Images and media** — not overflowing, `max-width: 100%` applied
4. **Pointer targets** — WCAG 2.2 AA: 24 × 24 CSS px or a defined spacing/other exception;
   aim for 44 × 44 CSS px for touch comfort. Do not mix CSS px with native pt/dp
5. **Navigation** — reachable and usable at this width
6. **Typography** — readable at the chosen font/size, no clipping, and remains usable when resized;
   16 CSS px is a useful body-text starting point, not a universal WCAG threshold
7. **Flex/grid wrapping** — wrapping where expected, not where it shouldn't
8. **Positioned elements** — not overlapping or off-screen
9. **Z-index stacking** — modals, dropdowns, tooltips rendering correctly
10. **Sticky elements** — sticking as intended, not overlapping each other

---

## Edge Cases That Bite

| Edge case | Why it matters |
|-----------|---------------|
| **280px** (Galaxy Fold inner screen) | Overflow here usually signals a deeper problem |
| **768x1024 portrait** | Tablets in portrait are often treated as desktop incorrectly |
| **1366×768 / 1280×720 short laptop** | Verify intended scroll owners, reachable actions and focus visibility when vertical space is limited |
| **Text resize / zoom 200%** | SC 1.4.4: no loss of content or functionality; inspect actual text and controls |
| **320 CSS px reflow / 400% at 1280 CSS px** | SC 1.4.10: vertical content avoids two-dimensional page scrolling, with applicable exceptions |
| **Reduced motion** | State/progress remain understandable without non-essential motion |
| **Keyboard focus** | Controls remain reachable and focus visible through sticky regions, overlays and responsive changes |
| **RTL text** | If localizable, Arabic/Hebrew reverses all directional assumptions |
| **Long unbreakable strings** | Email addresses, URLs, API keys. Use `overflow-wrap: break-word` |
| **Missing images** | Does layout collapse? Does alt text overflow? |
| **2560px+** | Content stretches; test max-width containers |
| **Landscape phone** | Different safe area insets; often forgotten |
| **Browser/OS larger-text settings** | Verify actual behavior on supported browsers; `rem` alone does not guarantee support for every OS text setting |
| **Keyboard open on mobile** | Fixed bottom elements get displaced |

---

## The Three-Tier Testing Strategy

### Tier 1: During Development (Continuous)
Chrome DevTools drag-resize while building. After every meaningful CSS change:
- Drag from 320px to 1920px
- Check each breakpoint transition
- Check 50px above and below each breakpoint

### Tier 2: After a Feature (Automated)
Screenshot comparison at key viewports using Playwright or dev-browser:

```javascript
const viewports = [
  { width: 375, height: 812, name: 'mobile' },
  { width: 768, height: 1024, name: 'tablet' },
  { width: 1366, height: 768, name: 'short-laptop' },
  { width: 1280, height: 720, name: 'short-laptop-s' },
  { width: 1440, height: 900, name: 'desktop' },
];

for (const vp of viewports) {
  test(`layout at ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await expect(page).toHaveScreenshot(`home-${vp.name}.png`);
  });
}
```

Create/update expected screenshots deliberately using the project's snapshot workflow, then inspect
them before accepting a baseline. A passing image comparison only proves agreement with that
baseline. Exercise relevant actions, keyboard/focus, errors and recovery; check runtime errors too.

### Tier 3: Before Shipping (Real Devices)
When supported devices are available, spot check on them and record the actual device/browser:
Missing devices remain unverified; emulation and desktop browser checks do not prove native-device behavior.
1. **iPhone (iOS Safari)** — most different from Chrome in viewport handling
2. **Android phone (Chrome)** — 360-412px
3. **iPad portrait** — 768px, often missed

iOS Safari has the most quirks: viewport unit behavior, safe areas, scroll momentum.

---

## Testing Container Queries

Container queries don't respond to viewport — they respond to parent element width. To test in automation:

```javascript
test('card adapts in narrow container', async ({ page }) => {
  await page.goto('/components/card');
  await page.evaluate(() => {
    const container = document.querySelector('.card-wrapper');
    container.style.width = '300px';
  });
  const card = page.locator('.card');
  await expect(card).toHaveCSS('flex-direction', 'column');
});
```

---

## Quick Screenshot Comparison (No Test Suite)

When you don't want to set up full Playwright tests:

1. Open DevTools > Device Mode
2. Set to Responsive, width = 375px
3. More Options > Capture Full Size Screenshot
4. Save as `page-375.png`
5. Repeat at 768px and 1440px
6. Compare visually or with an image diff tool

Low overhead, useful for one-off audits and before/after comparisons.

---

## What to Document in a Behavior Spec

Before coding responsive layouts, describe expected behavior per component:

```
Component: ProductCard
| Viewport   | Layout              | Image        | Text         |
|------------|---------------------|--------------|--------------|
| < 640px    | stack vertical      | full width   | 3 lines max  |
| 640-1023px | horizontal, img left| 40% width    | 2 lines max  |
| 1024px+    | grid card, 320px    | top, full-w  | 1 line       |
```

This table takes 5 minutes and catches "what should happen at X width?" before writing CSS. It's the code-first equivalent of seeing all breakpoints on a canvas.

## Standards and evidence

Use [Resize Text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html),
[Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) and
[Target Size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) for the respective
criteria and exceptions. Record screenshots together with executed interactions and measurements;
file existence, decoding, lint or self-scoring does not establish visible quality.
