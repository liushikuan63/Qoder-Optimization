# 反面写法与依据

> 本文件由 `vibecoding-doc/SKILL.md` 按需引用：写稿前对照反面写法或核对依据来源时读。

## 13. 反面写法（对照）

- ❌ 一份 SPEC.md 同时当宪法、契约、计划和运行日志——前期贵，运行时又缺入口。
- ❌ 小项目上来就冻结全部版本、写字段级模型、补完整四态——边际成本高于收益。
- ❌ 把同一份长文复制到 `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` / `.cursor/rules`——改一处漂四处。
- ❌ 根文件塞完整日志、API dump、50 个 `@import`——渐进式披露变成巨提示。
- ❌ 把 plan 写成第二份 SPEC，或让计划长期维护——计划是短周期快照。
- ❌ 每轮重写系统提示/工具定义/文件顺序——缓存全失效，费用翻倍。
- ❌ 以为缓存命中就不占窗口——省的是钱，不是上下文。
- ❌ 用子 agent 做共享状态修改或顺序迁移——隔离的是噪声，不是一致性。
- ❌ 相信"已完成"自述，不跑 typecheck/lint/test——自述不是执行结果。
- ❌ 为每个小需求跑全套 `/clarify → /checklist → /analyze`——文档速度低于编码速度。
- ❌ 改 bug 时重读全仓、回显所有文件——锚点 + diff 才是低成本路径。
- ❌ 整体新建只给"感觉"不给数值——颜色、字体、间距、动效时长全凭执行者发挥。
- ❌ 区块只写结构不写文案与数据来源——执行者自造内容，验收时才发现对不上。
- ❌ 整站规格拆成多份散落文档——设计口径漂移，改一处漏四处。
- ❌ 把 typecheck/lint/test 全绿当成能上生产——最终检测审计（`production-readiness-audit`）没跑，越权、租户串号、备份不可恢复这类问题不在单测覆盖里。

## 14. 依据（2026-10 核实）

- spec-kit 阶段门：[Agentic SDD reference](https://github.github.io/spec-kit/reference/agentic-sdd.html)
- AGENTS.md 治理与规模：[agents.md](https://agents.md/)
- Claude Code 读取顺序与 `@AGENTS.md`：[Claude Code memory](https://code.claude.com/docs/en/memory)
- 计划批准与清空规划上下文：[permission modes](https://code.claude.com/docs/en/permission-modes)
- 缓存费率与最小前缀：[OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
- 长上下文中的位置效应：[Lost in the Middle](https://arxiv.org/abs/2307.03172)
