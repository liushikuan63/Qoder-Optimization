---
name: design-engineering-catalogue
description: |
  Domain navigator for UI craft, visual design, brand, color, typography,
  mobile design, and interactive design engineering skills. Routes to skills
  for taste-driven UI, platform design (iOS/Android), components, color
  science, and the full visual design stack.
triggers:
  - "UI design skills"
  - "visual design skills"
  - "design taste skills"
  - "brand design skills"
  - "color skills"
  - "typography skills"
  - "mobile design skills"
  - "iOS skills"
  - "SwiftUI skills"
  - "component skills"
---

# design-engineering-catalogue

Domain navigator for visual design, UI craft, brand, color, typography, and mobile design.
Activate when the user asks for a skill that shapes how something looks and feels.

→ 本包能力与安装状态以根目录 `catalog.json`、`SKILLS-清单.md` 和当前宿主列出的技能为准。
`design-catalogue` 并未随包提供，不把它作为必需的上级入口；“随包”不等于已安装或已加载。

## 随包能力的优先路由

| 当前任务 | 优先能力 | 交付与边界 |
|----------|----------|------------|
| 产品流程、界面规范、组件交接 | `frontend-design-ui-ux` | 输出设计规范；保留现有品牌与组件，不假称已实现或已委派 |
| 按现有技术栈实现组件、页面 | `frontend-development` | 先读项目配置；示例依赖和框架不是迁移要求 |
| 整页建站、视觉质量和收尾 | `design-taste-frontend` | 规则与脚本随核心包；可选素材缺失时照常评审，不引用不存在的素材 |
| 现有界面打磨、排版修正 | `better-ui` / `better-typography` | 以现有视觉语言为准，局部修复而非无授权重设计 |
| 设计语言、风格参考 | `distinctive-design-systems` / `awesome-design-md` | 提取可复用原则，不能凌驾于品牌、可用性或可访问性 |
| 响应式、短屏和多尺寸预览 | `responsive-craft` | 检查宽度与高度；预览截图不代替真实交互、缩放或设备测试 |
| 界面评审与确定性检测 | `impeccable` | 结合人工/浏览器结果；规则命中不是完整可访问性证明 |

按需加载，不把整张表逐项运行。常见闭环：确认现有约束 → 只在需要时产出规范 → 实现局部变更 →
真实浏览器走主流程与失败恢复 → 响应式/键盘复核 → 报告证据和未验证项。
安装或更新技能须单独获得授权，不能为了完成设计任务自动修改本机客户端配置。
`design-taste-frontend/assets/` 的同版本可选包合并及校验见根目录 `README-安装说明.md`；
只需要规则、脚本或现有项目评审时，不必补装素材。

下列“未随包提供”项目仅是上游索引中的可选参考，描述与数量不代表本包已验证的当前能力。
只有用户确有需要并授权、且核实来源与当前宿主支持后，才提出对应安装步骤。

## When to use

Activate when the user:
- Wants opinionated UI taste or aesthetic anchors
- Needs brand identity, color science, or typography
- Designs for iOS, Android, or cross-platform mobile
- Wants component systems or design system foundations
- Asks for interactive design exploration tools

## Design Engineering (opinionated UI taste)

| Skill | Best for |
|-------|----------|
| `design-taste-frontend` | 已随包：tasteskill 2.5 建站审美，真实浏览器 checker 与 finish gate |
| `impeccable` | 已随包：24 条指令 + 62 条确定性 slop 规则，critique/audit/polish 与检测器 |
| `make-interfaces-better`（未随包提供） | Polish: micro-interactions, typography details, visual refinement |
| `ui-craft`（未随包提供） | 18 slash commands, anti-slop CLI, 3 style variants — deepest design engineering skill |
| `frontend-design`（未随包提供） | 8 aesthetic anchors (Brutalist, Nordic, Cyberpunk…) with locked CSS tokens per theme |
| `huashu-design`（未随包提供） | Magazine-grade typography, CSS Grid, animated prototypes, MP4 export |
| `brand-design-md`（未随包提供） | Fetches exact tokens for 62 world-class brands (Stripe, Linear, Apple…) at runtime |
| `ai-graphic-design-skill`（未随包提供） | Maps 15 AI tools to design scenarios + 2025-26 Creative Director roadmap |
| `logo-designer-skill`（未随包提供） | Brand interview → 3-5 SVG concepts → PNG export 16px–2048px |
| `distinctive-frontend`（未随包提供） | 4 themed design systems (Cyberpunk, Brutalist, Vaporwave, Nordic) with staggered animations |
| `design-for-ai`（未随包提供） | CHECKER (7-category audit) + APPLIER (6-phase creation) dual-mode |
| `superdesign-skill`（未随包提供） | Infinite-canvas ideation: brand extraction, design drafts, IDE-native |
| `styleseed`（未随包提供） | 69 design rules, 60+ brand skins (Toss, Stripe, Linear, Vercel…), 13 slash commands |
| `awesome-design-skills`（未随包提供） | 67-style aesthetic registry: glassmorphism, brutalism, bento, editorial, riso… |
| `interaction-design`（未随包提供） | IxD principles, component states, micro-interactions, affordances, task flows — Norman + Tognazzini |
| `format-storybook`（未随包提供） | Storybook file structure, template composition, controls, Chromatic visual regression, CSF patterns |
| `localization-design`（未随包提供） | RTL mirroring, per-language text expansion, non-Latin type, cultural color/icon traps |
| `design-system-governance`（未随包提供） | Ownership models, contribution lifecycle, semver contract, deprecation policy |

## Color, Typography & Components

| Skill | Best for |
|-------|----------|
| `color-expert`（未随包提供） | OKLCH/OKLAB color science, palette generation, contrast |
| `baseline-ui`（未随包提供） | Animation durations, typography scale, Tailwind anti-patterns |
| `shadcn-ui`（未随包提供） | shadcn/ui component workflow |
| `ui-ux-pro-max`（未随包提供） | 50+ styles, 97 palettes, 9 tech stacks |
| `google-fonts-skill`（未随包提供） | 1,923 Google Fonts with mood tags + 73 pairings + CSS vars + Tailwind config |
| `design-tokens-skill`（未随包提供） | W3C DTCG token spec: OKLCH, references/aliasing, Terrazzo, Figma exports |
| `ink-google`（未随包提供） | Ink-style editorial design for artifacts |
| `open-design`（未随包提供） | 31 skills + 71 brand design systems — local-first Claude Design alternative |
| `material-3-skill`（未随包提供） | Material Design 3 / Material You: dynamic color, tonal surfaces, 30+ components (Compose + Flutter) |

## Mobile & Platform Design

| Skill | Best for |
|-------|----------|
| `mobile-app-design`（未随包提供） | iOS HIG + Android MD3 + RN best practices — 26K words |
| `mobile-app-ui-design`（未随包提供） | Professional mobile UI: intentional, smooth, alive interfaces |
| `apple-hig-skills`（未随包提供） | Apple HIG: iOS, macOS, visionOS, watchOS, tvOS |
| `hig-doctor`（未随包提供） | Diagnose and fix Apple HIG violations |
| `swiftui-patterns`（未随包提供） | SwiftUI view and component best practices |
| `swiftui-claude-skills`（未随包提供） | WWDC 2025 verified SwiftUI, iOS 26.4 RC, Xcode 26 |
| `swiftui-design-skill`（未随包提供） | SwiftUI visual design craft — anti-AI-slop, typography, color, brand |
| `liquid-glass-skill`（未随包提供） | iOS 26 Liquid Glass: .glassEffect(), GlassEffectContainer, migration patterns |
| `platform-design-skills`（未随包提供） | 300+ HIG/MD3/WCAG rules for cross-platform |
| `sleek-design-mobile-apps`（未随包提供） | Sleek platform: design screens, projects, assets (account req.) |

## Interaction & Polish

| Skill | Best for |
|-------|----------|
| `taste-design-stitch`（未随包提供） | Aesthetic judgment for Google Stitch output |
| `design-lab`（未随包提供） | Interactive design exploration, variant generation |
| `interface-design-dammyjay`（未随包提供） | Dashboards, admin panels, SaaS information-dense UI |
| `bencium-ux-designer`（未随包提供） | Distinctive, production-grade frontend |
| `neo-user-journey`（未随包提供） | UX journey mapping + Playwright testing + 50+ patterns + Nielsen scoring |
| `simota-agent-skills`（未随包提供） | 15 design sub-skills: Vision, Frame (Figma bridge), Pixel, Clay, Ink, Sketch |
| `design-auditor`（未随包提供） | 19-category audit: typography, dark mode, RTL, dark patterns; 0-100 score |
| `composio-artifacts`（未随包提供） | Artifacts connected to GitHub/Slack/Linear via Composio |
| `search-ux`（未随包提供） | Search input, autocomplete, ranking, faceted filters, zero-results, search analytics |
| `interfaces-that-feel`（未随包提供） | Emotional design: felt-state → physical analogue → motion/copy/spacing changes |
| `information-architecture-and-navigation`（未随包提供） | Polar-bear IA: organization/labeling/nav/search, taxonomy, wayfinding, findability |
