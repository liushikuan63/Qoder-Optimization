# 与相邻载体的边界

> 本文件由 `vibecoding-doc/SKILL.md` 按需引用：需要确认 vibe-coding-workflow / 任务包 / 最终审计分工时读。

- `rules/vibe-coding.md` 仍是**多批次任务包**的权威格式：B00 ≈ 宪法快照，`B0x` ≈ tasks，台账 ≈ IMPLEMENTATION_LOG。新包优先用根 `AGENTS.md + spec + plan + tasks`，旧 B00 包继续有效。
- `vibe-coding-workflow` 管五阶段流程；本技能管"产物怎么分层、每层写多深"。
- `vibecoding-batch-append` 立卡、`vibecoding-batch-execution` 执行；两者都应先读包内 AGENTS/spec/plan/tasks。
- 不另造第二套格式：分层是概念，落到哪个文件按项目现状决定。整体新建是 `spec.md` 的形态变体（§4.1），不是第五层；需要分步实施时再补 plan/tasks。
- 最终检测审计（交付 / 上线前）⇒ `production-readiness-audit`：清单式生产就绪审查 + 报告校验器（见 §8.1）。本技能负责把审计要求写进 spec §6 验收与交付汇报，不代替它取证。
