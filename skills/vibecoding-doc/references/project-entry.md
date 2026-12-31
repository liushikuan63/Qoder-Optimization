# 项目入口与分层规则

## 1. 宪法：AGENTS.md 作为统一入口

| 工具 | 默认读什么 | 桥接方式 |
|---|---|---|
| Claude Code | `CLAUDE.md` | 首行写 `@AGENTS.md` 导入，再追加 Claude 专有内容 |
| Copilot | 目录树中**最近**的 `AGENTS.md` / `copilot-instructions.md` | 直接放 AGENTS.md；路径规则用 `applyTo` |
| Gemini CLI | `GEMINI.md` | 把 `context.fileName` 配成 AGENTS.md，或在 GEMINI.md 里 `@AGENTS.md` |
| Cursor | `.cursor/rules/*.mdc` | 保留 AGENTS.md；规则文件写 `globs` / `alwaysApply` |
| Qoder / Codex | 根目录 `AGENTS.md` | 直接用 |

各工具之间的总优先级官方未统一定义，以目标工具文档为准；**不要靠猜**。

### AGENTS.md 骨架（只放地图与红线，不放任务细节）

```markdown
# 项目：订单后台

## 30 秒地图
- 入口：apps/api、apps/web；核心领域：src/domain/orders
- 持久化：packages/db；禁止应用层写原始 SQL

## 命令（每次修改前先跑）
- 安装：pnpm install
- 类型：pnpm typecheck；Lint：pnpm lint
- 测试：pnpm test --filter api；单项：pnpm vitest run -t "<name>"
- 提交前：pnpm lint && pnpm typecheck && pnpm test

## 硬约束 / 禁区
- 不得跳过测试；失败必须修复或记录风险
- 公开 API 变更必须同步类型与契约测试
- 时间统一 UTC，数据库存 timestamptz

## 按需阅读
- 架构与 ADR：docs/adr/README.md
- 测试惯例：docs/testing.md；失败经验：DISCOVERIES.md

## 当前会话规则
- 一次只完成 tasks.md 中的一个任务
- 先读相关文件，再给 3–7 行变更方案；只输出已变更文件的 diff
- 验收失败：写命令、最后 30 行输出、最小复现，停止，不宣布完成
```

根文件目标 200–500 行，单文件 ≤1000 行、单节 ≤80 行。超出则拆分，每个索引写用途与读取条件。按目标工具文档核实加载顺序与优先级。

## 2. 按需加载

- 根文件保留高频地图、启动与验证命令、禁区、索引。模块细节放对应包的 AGENTS.md，版本矩阵和临时决策放 plan.md 或 ADR。避免堆叠导入。
- 禁放完整日志、API dump、PDF、网页、密钥、个人路径与不可判定的软要求。临时聊天偏好只用于当前任务。

## 14. 依据（2026-10 核实）

- spec-kit 阶段门：[Agentic SDD reference](https://github.github.io/spec-kit/reference/agentic-sdd.html)
- AGENTS.md 治理与规模：[agents.md](https://agents.md/)
- Claude Code 读取顺序与 `@AGENTS.md`：[Claude Code memory](https://code.claude.com/docs/en/memory)
- 计划批准与清空规划上下文：[permission modes](https://code.claude.com/docs/en/permission-modes)
- 缓存费率与最小前缀：[OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
- 长上下文中的位置效应：[Lost in the Middle](https://arxiv.org/abs/2307.03172)
