# 上下文管理与英文执行模板

## 7. 上下文布局

总消耗约为轮次 × 单轮上下文。重要事实放首尾。

```text
[稳定]     系统身份 + 项目红线（AGENTS.md）
[稳定]     长期工具定义 / 长期指令
[较慢变化] 当前功能 spec
[快速变化] 当前任务、目标文件、最近错误
[每轮]     最新工具结果（先结论、后证据；>40 行先压缩）
```

- 维持前缀字节与工具 schema 顺序，变化的时间戳、trace ID 和新结果放尾部，换功能才换 spec。缓存仍占窗口，价格、写入策略和起始长度查实际模型。大型未知库按路径或查询取用，小项目可固定 AGENTS 和 2–3 个入口。
- 压缩前写 checkpoint，含目标、硬约束、决定、未决项、失败、文件锚点、验收、分支、提交和回滚点。去重复 diff、寒暄与无关输出。浏览器、日志和 MCP 大结果先落盘，仅回传结论、证据与位置。
- 独立只读探索可查代码历史、依赖影响或单独模块。并行需独立分支、端口、库、命名空间。共享状态、类型及顺序迁移串行。按宿主与任务设置选模型，规划、架构、安全审查重推理能力，样板、小 diff、日志解析可优先速度。

## 9. 运行时提示词模板（每轮真正发出去的）

**初始化 AGENTS.md（只读）**：

```text
Read the repository and produce a reusable AGENTS.md for an unfamiliar agent. Max two pages.
Run bootstrap/build/lint/test yourself and record the real commands and versions.
No secrets, absolute paths, or task-level details. State forbidden areas, the current map,
verification entry points and an on-demand reading index.
Finish by listing the 5 project facts most likely to trip up an agent.
```

**只读研究 → 60 行计划**：

```text
Enter read-only mode; no edits. Goal: <feature>.
1. Read AGENTS.md, spec.md and the relevant entry points;
2. List up to 5 files that must change and 3 likely affected files;
3. Give the preferred approach, the fallback, and their costs;
4. Identify shared state, concurrency, migration and cache risks;
5. Write the verification command, expected result and rollback steps.

Return a plan.md draft of up to 60 lines. Clarify material ambiguity and keep the approved stack.

```

**单任务实现**：

```text
Implement only T-03 in tasks.md. Do not refactor other modules.
Anchor: apps/api/src/orders/create.ts:42-88.
First give a 3-7 line change plan, then edit; output only the diff of changed files, do not echo unchanged code.
Then run: pnpm typecheck && pnpm test --filter api -t "idempotency".
On failure: write the command, the last 30 lines and a minimal repro to IMPLEMENTATION_LOG.md, stop, do not claim done.
```

**整体新建（一稿成型）**：

```text
Implement spec.md only (form: greenfield build spec), in one pass, no batching.
Put all copy / data / image paths / links in <content file>; components must not hard-code copy; replace variables per the variable table.
First give a <=10-line implementation outline, then output all changed files at once; do not echo unchanged files.
Then run <build command>; open a real browser, walk UC1-UC4 and take screenshots;
check the reduced-motion fallback, negative cases, artifact size and sourcemaps, and external links.
On failure: command, exit code, last 30 lines and minimal repro go to IMPLEMENTATION_LOG.md; stop, do not claim done.
```

**checkpoint / 压缩**：

```text
Your goal is compression, not repetition. Output <=40 lines:
current goal / three non-negotiable constraints / confirmed decisions / open questions /
latest failed command and error within 30 lines / the next three files to read as file:line / risks and rollback point.
Drop repeated diffs, greetings, intermediate tool output and unrelated exploration.
```

**子 agent 委托**：

```text
Research: locate the idempotency key, concurrency control and cache dependencies of POST /orders.
Read-only, no file changes; budget 10 files and 5 commands; return <=1500 words;
include file:line evidence, conclusions, risks and at least 3 open questions; do not return full file contents.
```

## 9.5 双语交付与英文投喂（全部 vibecoding 载体适用）

- spec、plan、tasks、B0x、总发起指令、验收矩阵、交付报告和提示词预览按节中英成对（如 `## 1. 目标与成功画面 / Goal & Success`）。以英文执行版为准，同源同步修改，冲突先对齐。
- 发给模型的提示词、上下文包和任务指令仅用英文。中文文案与用户原话保留原文并附英文用途说明。数字、单位、命令、命令行参数、路径、代码、API 名、配置键和生成产物保持原样。
- 内部非审批草稿可单语。按[发送前清单](../SKILL.md)人工核对配对与等义。
