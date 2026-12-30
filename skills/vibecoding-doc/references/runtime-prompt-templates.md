# 运行时提示词模板（每轮真正发出去的）

> 本文件由 `vibecoding-doc/SKILL.md` 按需引用：需要初始化、计划、单任务、整体新建、checkpoint 或子 agent 模板时读；执行面只发英文，审阅面双语见 §9.5。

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
Write the plan to plan.md, max 60 lines; ask on ambiguity, do not choose stacks on your own.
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
