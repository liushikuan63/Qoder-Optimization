---
name: create-verification-skill
description: 为项目生成可脚本化验证技能：访谈仓库的 Surface/Run/Drive/Observe/Isolate，产出 verify-<app> 技能（Launch/Doctor/Drive/Evidence/Cleanup/Helpers）与特性地图，并端到端跑通一次后交付。触发词：创建验证技能、项目验收脚本、control skill。
metadata:
  source: adapted from cursor/plugins pstack (MIT)
---

# Create Verification Skill —— 生成项目级验证技能

为项目生成一份**给下一个陌生 agent 冷读**的验证技能：如何启动真实应用、按用户路径驱动一个特性、留下证据、清理。

## 1. 访谈仓库（不访谈用户）

从代码、脚本、README 回答，观察不到才问：

- **Surface**：用户实际接触什么（Web UI / CLI/TUI / 桌面 / API / 移动 / 库）；主入口一个，其余备注。
- **Run**：本地怎么启动（package scripts / Makefile / README）；端口、env、种子数据、鉴权；从空数据目录也要可用（含迁移与种子）。
- **Drive**：现有 Playwright/Cypress/expect/PTY/curl 优先；否则浏览器/CDP、tmux/PTY、纯 HTTP。
- **Observe**：截图、终端记录、响应体、日志、退出码、DB 状态。
- **Isolate**：能否双实例并存（端口/数据目录/profile）；不能就写明「拒绝双驱共享实例」。

仓库本身跑不起来：先修复或精确报告，不要在坏基线上生成。

## 2. 生成 SKILL.md

输出目录默认 `~/.qoder/skills-library/verify-<app>/`；测试可用 `--out <dir>` 覆盖。frontmatter 必须有 `name: verify-<app>` 和 ≤300 字 description（点名应用、surface、何时使用）。章节全部来自真实访谈，不留占位符：

- **Launch**：精确启动命令；就绪判据（日志行/提示符）；teardown；CLI/TUI 是构建一次后每个 drive 独立 PTY。
- **Doctor**：只读检查「这个实例值不值得驱动」：进程、版本/build、端口归属、鉴权。
- **Drive**：真实选择器/命令（ARIA、data 属性、提示符、路由），不用坐标或 Tab 顺序。
- **Evidence**：证明标准——走真实用户路径，不用内部 setter 或测试专用端点；动作与结果状态都要截；副作用（文件/行/消息）与可见结果一起验；mock 只放在已有生产边界；dry-run 要观察它实际跳过了什么。证据位置写明。
- **Cleanup**：只杀自己启动的东西（精确 PID），不按进程名；清理实例与临时状态，**不删证据**。
- **Helpers**：随附脚本可执行，正文给出调用方式。

## 3. 特性地图

`features/README.md` 索引加每个用户可见特性一个文件（先 3–5 个），四个 H2：`Sub-features`、`How to get to it (user POV)`、`Driving it with <harness>`、`Gotchas`。缺前置数据就让旅程失败并写 Gotchas，**不为通过而弱化旅程**。

## 4. 自证（必须）

端到端跑一次：Launch → Doctor → Drive 一个特性 → Evidence → Cleanup。清理后确认证据仍在；失败也跑 cleanup，避免遗留进程/端口。生成后重建索引：`node ~/.qoder/scripts/build-skills-index.cjs`。若在替身环境验证，逐条列出真环境不需要或未验证的步骤。

## 5. 维护

应用变化时更新特性地图并复跑；不自动创建定时任务。

## 边界

- 不写 `.cursor/` 路径；不杀无关进程；不把证据随清理删掉。
- 生成的技能必须能被 `skill-load` 检索到（索引重建后验证）。
- 与 `verify-ui-in-browser` 分工：后者是通用网页验收纪律；本技能生成与该仓库绑定的驱动技能。
