---
name: responsive-craft
description: "响应式实现与验收（responsive / breakpoint / viewport）：移动优先、容器查询、clamp 流式排版、sticky/滚动协同、响应式表格与仪表盘；含 13+1 类 AI 失败模式（含矮屏族）、8 个设计分叉与 375/768/1024/1440 多断点及 --sizes 宽×高矮屏预览。用于修移动端布局、加断点、做自适应页面或响应式评审；不用于纯后端任务。"
argument-hint: "[audit|build|preview]"
---

# Responsive Craft

> Qoder 适配：上游 commit `4863701`（MIT，https://github.com/kylezantos/responsive-craft）。
> Windows 通过 `rundll32.exe` 传参打开浏览器，不经命令解释器。自动化取证时设 `RESPONSIVE_PREVIEW_NO_OPEN=1`，用宿主已有浏览器打开打印的 URL，避免抢占前台；`RESPONSIVE_PREVIEW_PORT=<port>` 可指定起始端口。
> 预览仅监听 `127.0.0.1`；专用路由 `/__responsive_preview__` 提供预览壳，不在目标目录复制、覆盖或删除 HTML。畸形编码和根目录外路径/符号链接会被拒绝；仅用于本地预览。
> 预览壳独占 SSE 连接，iframe 不重复连接；握手不刷新页面，离页关闭、返回重连，文件变更才触发刷新。
> `scripts/snapshot.js` 默认使用 `dev-browser` CLI。显式传入 `--browser <Chrome-or-Edge-executable>` 或设置 `RESPONSIVE_BROWSER` 时，改用内置 Node/CDP 捕获；不自动安装依赖。默认 provider 和原生浏览器均不可用时，记录未执行范围，不把手动截图冒充为脚本产物。
> 需要用户拍板的分叉沿用 AskUserQuestion，未安装时用文本给出 2–3 个备选。

Implement responsive design that works across all viewports — compensating for the lack of a visual canvas by making deliberate decisions upfront.

## Quick Start

**Transform an existing site:** `/responsive-craft audit` or "make this responsive" or "fix the mobile layout"
**Build responsive from scratch:** `/responsive-craft build` or "build this mobile-first" or "create a responsive layout"
**Preview all breakpoints:** `/responsive-craft preview` or "show me the responsive preview" or "open the breakpoint preview"

---

## Core Principles

Read the current framework, component library, package lock, tokens and browser support first.
Preserve the existing stack and working responsive rules; these patterns are options, not a migration.

1. **Escalation model** — Intrinsic CSS first (`auto-fit`, `flex-wrap`, `clamp()`) → container queries next (component-level) → media queries last (page-level only). If a simpler layer solves it, stop there.

2. **Describe before you code** — Without a canvas, explicitly describe responsive behavior before writing CSS. In Adaptive mode, use inline behavior notes (CSS comments). In Guided mode, write formal behavior specs (tables per component). Both catch design decisions a canvas would reveal passively.

3. **Fluid by default, breakpoints by exception** — Use `clamp()` for typography, spacing, sizing. Reserve hard breakpoints for structural changes: nav transforms, column count shifts, sidebar visibility.

4. **Component containment** — Components respond to their container, not the viewport. Use container queries. A card in a sidebar and a card in a full-width section should use the same CSS.

5. **Test by dragging, not jumping** — Slowly resize from 280px to 2560px in DevTools. Don't just check named breakpoints. This catches in-between failures.

6. **Sticky/scroll needs explicit patterns** — Sticky coordination, z-index stacking contexts, overflow ancestors, safe areas, virtual keyboards. These break silently. Use the patterns in `references/sticky-scroll-patterns.md`, don't improvise.

7. **Recognize design forks, don't default silently** — When a responsive translation has multiple valid approaches, present 2-3 options with tradeoffs and ask the user to choose. See `references/responsive-design-forks.md`.

---

## The Three-Layer Responsive System

| Layer | Tool | Handles |
|-------|------|---------|
| Continuous | `clamp()`, fluid tokens, `cqi` units | Smooth scaling — font size, padding, gap |
| Component | Container queries (`@container`) | Adapting to context — card layout, nav items |
| Structural | Media queries (`@media`) | Page-level shifts — grid columns, nav transform, sidebar |

### Escalation Decision Tree

```
Does this need to change layout?
  No  → clamp() for sizing. Done.
  Yes → Does it depend on CONTAINER size?
    Yes → Container query
    No  → Does it depend on VIEWPORT?
      Yes → Media query (page-level only)
      No  → :has() or intrinsic sizing (auto-fit, flex-wrap)
```

---

## Mode Selection

This skill operates in three modes. Detect from `$ARGUMENTS` or ask.

### Detection

- `$ARGUMENTS` contains "preview", "show breakpoints", "live preview" → **Preview**
- `$ARGUMENTS` contains "audit", "transform", "fix", "improve", "retrofit" → **Transform Existing**
- `$ARGUMENTS` contains "build", "create", "new", "from scratch" → **Build Responsive**
- User is working in an existing codebase with responsive issues → **Transform Existing**
- User is starting a new page/component → **Build Responsive**
- Ambiguous → Ask

If AskUserQuestion is available:
- **Transform existing** — Audit and improve responsive behavior of current code
- **Build from scratch** — Design responsive layout from the start
- **Preview** — Launch a live multi-breakpoint preview in the browser

Otherwise: "Are you transforming an existing site's responsive design, building something new, or just previewing?"

### Interactivity Level

**Skip for Preview mode** — go straight to routing.

After mode selection, determine interactivity:

If AskUserQuestion is available:
- **Adaptive** — Moves fast. 1-2 discovery questions, then starts working. Surfaces design forks inline as they arise. No formal specs — decisions are made in the moment.
- **Guided** — Produces deliverables. Full discovery, writes behavior specs per component before coding, gets explicit approval before each stage. Best for complex layouts or when the user wants a spec to reference later.

Otherwise: "Do you want (1) Adaptive — fast, I'll ask as I go, or (2) Guided — I'll write behavior specs per component and get your approval before coding?"

**Default to Adaptive** if the user doesn't express a preference.

**When to recommend Guided:** If the layout has 5+ distinct responsive components, multiple sticky elements, or a dashboard-style layout, suggest Guided — the behavior specs prevent expensive rework later.

---

## Routing

After mode and interactivity are selected:

| Mode | Read workflow | Load immediately |
|------|-------------|-----------------|
| Preview | `workflows/preview.md` | None |
| Transform Existing | `workflows/transform-existing.md` | `references/ai-failure-patterns.md` |
| Build Responsive | `workflows/build-responsive.md` | `references/modern-css-patterns.md`, `references/ai-failure-patterns.md` |

Load other references on demand:
- `references/sticky-scroll-patterns.md` — when sticky, scroll-snap, or independent scroll regions are involved
- `references/responsive-design-forks.md` — when an ambiguous responsive translation is detected
- `references/testing-checklist.md` — during verification step
- `references/modern-css-patterns.md` — during Transform mode when implementing fixes

---

## Gotchas — Where Claude Fails at Responsive Design

These are the most common mistakes. Check every responsive output against this list.

1. **`100vh` on mobile** — Use `svh`/`dvh` with `vh` fallback. `100vh` overflows behind mobile browser chrome.

2. **Unnecessary breakpoint rewrites** — Prefer a mobile-first base for new layouts, but preserve working `max-width` and range queries in existing code. Use width, height and input/media features according to the actual failure; mobile-first does not itself reduce downloaded CSS.

3. **Content minimums causing overflow** — A flex/grid item may retain its min-content width. Use `min-inline-size: 0` on the item that must shrink, with wrapping/media constraints; use `minmax(0, 1fr)` where a grid track needs it. Preserve intentional minimums and do not apply a universal reset.

4. **Unexpected sticky scroll owner** — Sticky uses its nearest ancestor with a scrolling mechanism (`hidden/scroll/auto`). Preserve intentional scroll regions such as tables; remove accidental scroll ancestors or use `overflow: clip` only when visual clipping is intended.

5. **`transform` breaks `position: fixed`** — Any transform on an ancestor makes fixed children position relative to that ancestor, not viewport.

6. **iOS input zoom below 16px** — Input `font-size` under 16px triggers Safari viewport zoom. Use `font-size: max(16px, 1rem)`.

7. **Missing safe area insets** — Notched devices need `env(safe-area-inset-*)`. Requires `viewport-fit=cover` in meta tag. Don't forget landscape orientation.

8. **Z-index escalation** — Values like `9999` signal misunderstanding of stacking contexts. Use `isolation: isolate` and a tiered z-index scale.

9. **Missing `align-self: start` on sticky in flex/grid** — Without this, the element stretches to full height and sticky has no room to stick. The #1 silent sticky failure.

10. **Optimizing for one viewport** — Code that looks perfect at 1440px breaks at 320px, 768px portrait, and ultrawide. Always test the full range.

11. **Short-screen blindness** — Test 1366×768 and 1280×720 explicitly (`preview.js --sizes`). Check reachable actions, visible focus, overlays and intended scroll owners. App-shell panels may need a height bounded by available space; ordinary long pages may scroll. Diagnose accidental nested scrolling before changing overflow or adding height queries; do not hide content to satisfy an arbitrary fold or overflow threshold.

For the complete list with code examples, see `references/ai-failure-patterns.md`.

---

## Tools

This skill includes two CLI tools in `scripts/` for visual responsive verification.

### Live Multi-Viewport Preview

See all breakpoints simultaneously in the browser, with hot reload. Run the examples from the
repository root; for an installed skill, substitute its actual script path and quote paths with spaces.
Do not assume a host-specific `CLAUDE_SKILL_DIR` variable exists:

```bash
node "skills/responsive-craft/scripts/preview.js" http://localhost:3000
node "skills/responsive-craft/scripts/preview.js" ./index.html
node "skills/responsive-craft/scripts/preview.js" http://localhost:3000 --breakpoints 375,768,1024,1440,1920
# Short-screen (height-aware) viewports: explicit WxH per frame
node "skills/responsive-craft/scripts/preview.js" http://localhost:3000 --sizes 1366x768,1280x720,1920x1080
```

`--breakpoints` renders width-only frames; `--sizes` takes precedence and renders exact width AND
height. Use 1–16 frames with integer dimensions from 1 to 8192 CSS pixels; invalid entries produce
an error. Scale mode is an overview only: turn it off for size/overflow inspection; CSS scaling
is not browser zoom or text resizing.

**Verification boundary:** if CSP / `X-Frame-Options` blocks embedding, inspect the authorized target
directly in the host browser instead of removing security headers or accepting a blank frame.
An iframe is not a physical device or a different browser engine. Check 320 CSS px reflow, 200%
resizing, keyboard/focus, reduced motion, long localized content and actual supported devices
separately. Exercise the primary journey and a failure/recovery path, and record unavailable
device or assistive-technology checks as not tested.

### Responsive Snapshots

Capture full-page screenshots at every breakpoint. The default remains a compatible `dev-browser`
CLI. With an installed Chrome/Edge executable, `--browser` uses Node.js built-ins and native CDP
instead (Node.js 22.2+; this repository tests Node.js 24). No package installation is needed:

```bash
# Native Windows example (use the executable actually installed on this machine)
node "skills/responsive-craft/scripts/snapshot.js" http://localhost:3000 --browser "C:/Program Files/Google/Chrome/Application/chrome.exe" --height 900 --wait-for "[data-ready='true']"

# Default provider: capture baseline, make changes, then capture again
node "skills/responsive-craft/scripts/snapshot.js" http://localhost:3000 --before
# ... make responsive changes ...
node "skills/responsive-craft/scripts/snapshot.js" http://localhost:3000
```

`RESPONSIVE_BROWSER` is an optional executable-path alternative to `--browser`; no session is
attached automatically. Each native capture uses a fresh profile, a random loopback debugging
port and a headless process that it closes on success or failure. It does not inherit a user's
login. Use authorized, reproducible page state. `--wait-for` must name a visible readiness selector
that actually exists; omit it for a page without one. Navigation waits for DOMContentLoaded,
not network idle, so an SSE connection does not block capture. Native capture also waits for
fonts and non-lazy images, without forcing lazy content or altering sticky/fixed elements.

Use `--breakpoints` for 1–16 widths of 1–8192 CSS px, `--height` for a viewport height of 1–8192
(default 900), and `--timeout` for 100–120000 ms per capture (default 30000, plus bounded cleanup).
PNG output is at device scale 1; native output uses the requested viewport width and full document
height. Horizontal overflow remains visible through `contentWidth` in the manifest rather than
widening the screenshot. Output is bounded to 32000 px height / 64 megapixels / 128 MiB per PNG.

Every run stores immutable images and reports under `--output` (default `snapshots`)
`runs/<run-id>/`; the top-level `manifest.json`, `composite.html` and `comparison.html` describe
the latest run, including total failure. Previous reports are archived in `history/`; previous
images remain available. Read the manifest for current paths and recorded PNG dimensions/SHA256.
Each PNG must pass chunk CRC, compressed-data, scanline and requested-dimension checks. Any
requested capture failure returns nonzero; HTTP errors, navigation/selector timeouts and cleanup
failure also fail. Final document HTTP status is checked after readiness. A navigation during the
readiness wait is checked again for the new document's status and readiness; navigation during the
screenshot capture is rejected. A partial report shows only this run's successful captures.

`--before` writes a baseline under `before/`. Capture before and after with the same URL, widths,
height, selector, timeout and provider/browser settings. A comparison requires a completed matching
manifest and unchanged baseline PNGs; a mismatched, damaged or legacy baseline is reported and
returns nonzero. Keep unrelated targets in different output directories. Screenshot checks do not
prove layout or interaction quality: inspect the actual images, primary flows and failure recovery;
record device, engine, login-state and assistive-technology checks that remain untested.

---

## Reference Index

| File | Contents | Load when |
|------|----------|-----------|
| [modern-css-patterns.md](references/modern-css-patterns.md) | Container queries, clamp(), subgrid, :has(), viewport units, scroll-driven animations, nesting, @layer, logical properties | Writing or reviewing responsive CSS |
| [sticky-scroll-patterns.md](references/sticky-scroll-patterns.md) | Sticky coordination, scroll-snap, independent scroll regions, responsive data tables, modals/sheets, IntersectionObserver | Working with sticky, scroll, or complex layout patterns |
| [responsive-design-forks.md](references/responsive-design-forks.md) | 8 ambiguous desktop→mobile translations with options and tradeoffs | When a responsive translation has no single right answer |
| [ai-failure-patterns.md](references/ai-failure-patterns.md) | 13 categories of AI responsive failures with bad/good code examples, pre-flight scan checklist | Pre-flight scan before outputting responsive code |
| [testing-checklist.md](references/testing-checklist.md) | Priority viewports, 10-point check, edge cases, three-tier testing strategy, Playwright patterns | Verification step after implementation |

## Workflow Index

| Workflow | Purpose |
|----------|---------|
| [transform-existing.md](workflows/transform-existing.md) | Audit → identify forks → fix responsive issues in priority order |
| [build-responsive.md](workflows/build-responsive.md) | Describe behavior → establish foundation → build mobile-first → verify |
| [preview.md](workflows/preview.md) | Launch live multi-breakpoint preview in the browser |
