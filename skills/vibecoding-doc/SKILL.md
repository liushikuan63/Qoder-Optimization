---
name: vibecoding-doc
description: "触发：写 vibecoding 文档、SPEC、实施规格、AGENTS.md、上下文工程、氛围编程、需求扩维后文档同步、整体新建（greenfield）一稿成型与整站规格。把模糊需求变成可交 AI 实施的四层文档：AGENTS.md（地图/命令/禁区）、spec.md（what/why+验收）、plan/tasks、运行时上下文按需装载；按风险定强度，小项目只留宪法+窄契约+验收；从零整站/落地页按「整体新建」变体写满设计令牌、区块解剖、资产与禁止项。不用于明确需求的直接实施、架构评审、代码评审。"
when_to_use: 需求模糊或要生成 Vibecoding 文档/规格；项目缺 AGENTS.md/spec/plan 持久载体；AI 反复猜错需求、返工多；长任务要拆成可顺序执行的文档；存量系统改造走多文件包；从零新建页面/站点/演示原型，需要内容、设计令牌、区块与资产都可一次成型的完整规格。
---

# Vibecoding 规格与上下文治理（四层分工）

按交付物选择需要的章节。起草前读对应模板，定稿时执行文档校验，实施交付前再做最终检测审计。沿用现有目录和任务卡，每个事实只维护一份。

| 层 | 只回答一个问题 | 放什么 | 生命周期 | 长度 | 载体 |
|---|---|---|---|---|---|
| **宪法** | 怎么在这个项目干活 | 地图、命令、禁区、红线、验证入口 | 跨功能 / 跨版本 | 半页–两页；根文件 200–500 行 | `AGENTS.md` |
| **功能契约** | 本轮要满足什么 | 目标、明确不做、关键路径、数据/行为约束、验收 | 一个功能 | 1–3 页 | `spec.md` |
| **实施计划** | 怎么做、分几步 | 改动集合、首选/回退、技术栈、验证、回滚、任务分解 | 一次实施周期 | 计划 ≤60 行；任务一卡一验收 | `plan.md` / `tasks.md` |
| **运行时上下文** | 此刻需要知道什么 | 当前文件、错误、进度、按需文档 | 一个 session / turn | 越小越好 | 主上下文 / sub-agent / checkpoint |

**跨会话经验**（`DISCOVERIES.md` / `MEMORY.md`）挂在宪法旁，不是第五层：追加式记录，阶段结束时压缩，不塞进每轮。

## 选择交付形态

- 只要氛围稿时，按[风险分级与写作示例](references/spec-writing.md)给一篇 `Vibecoding.md`，含 Vibe、Intent、2–3 个 User Stories、Tech Stack Vibe、Constraints 和可检查的 Success Vibe。要交给 AI 实施时先升级为 spec。
- 在 `spec.md` 顶部标 `强度: 小 / 中 / 大`。小原型用一页项目入口、一页窄契约、聊天任务卡和 checkpoint。跨模块、多天或有外部接口时补 plan、tasks、只读研究、分层规则和测试，隔离依赖升级。跨人、长周期或高风险任务再加高配契约、ADR、发布前分析、正式审计和协作计划。字段级模型、UI 四态、版本矩阵按风险分级说明理由。
- 中大型、旧系统、含感觉词或验收不清时，按写作示例 §3.6 先查代码和资料再 grill。1–2 轮，每轮 ≤4 问，每题给 2–4 个真实选择，推荐在前并写代价。简单修复、重复批量或事故处置免问。只问待决事实，未答项标【待确认】或明确排除。答案入对应章节，末尾留 ≤10 行决策及理由。澄清不授予执行权限。

## 项目入口与功能契约

创建或调整 `AGENTS.md` 时按[项目入口与多工具桥接](references/project-entry.md)写地图、启动和验证命令、禁区与按需索引。单文件 ≤1000 行、单节 ≤80 行。模块规则就近放，失败经验放 DISCOVERIES，版本冻结和临时决策放计划或 ADR。只载入当前步骤需要的内容，保护凭据与私人路径。

## 4. 功能契约：spec.md 默认只写 6 节（what / why）

- 按[写作示例 §4](references/spec-writing.md)列目标与成功画面、明确不做、3–5 条编号用例、数据与行为约束、非功能约束和验收标准。给可运行命令、清单、至少一条异常路径及最终检测审计。大任务再写 §7 技术栈及禁用项、§8 目录边界、§9 字段与接口、§10 空/加载/错误/成功四态。
- **从零整体新建**且可一稿描述时，按[整体新建规格](references/greenfield.md)和[完整示例](references/build-spec-example.md)写 `形态: 整体新建`。§7–10 改为设计令牌、区块解剖、资产、实现禁令，独立于普通高配格式。存量或多批次交付走普通契约。
- 每行一个要求，区分必须/不得/应当/可以。先定义术语，统一名称。用可检查的例子与数值替代模糊词。每区块或接口给最小输入、输出，有歧义给正反例。约束在开头和验收处各出现一次。

## 计划与存量兼容

按[计划、任务卡和阶段门](references/implementation-plan.md)写计划与任务。先 `/specify` 再 `/plan`，按风险做 clarify/checklist/analyze。每张任务卡有只做、明确不做、入口、验证。计划获批后从精简的四层材料开始执行。收敛时将实际缺口补为任务。依赖、数据库、鉴权和公共 API 变更遵守授权。

存量系统先实测，标 `改造: 存量`，按计划 §5.5 列旧入口与设计偏差，功能批次后固定一批「兼容回归」。逐项核对菜单、按钮、旧流程、终态锁定、旧数据和新旧动作，查阅 `legacy-entry-compat-regression`。编号冲突回查权威源。

## 上下文与双语交付

写执行指令、压缩或隔离探索时读[上下文与运行时模板](references/runtime-prompts.md)。稳定项目约束、工具顺序与功能 spec，任务、错误、近期结论追加在末尾。大结果先筛选，保留结论、证据、位置。切换前保存目标、决策、未决项、失败、验收和 Git 回滚点。独立只读探索可隔离，共享状态与顺序迁移串行。

审阅件以中文与 English 成对呈现，人工核对等义。实际执行提示词只给英文，保留中文内容数据和用户原话并加英文注释。数字、单位、命令、路径、标识符、代码与生成物保持原样。同源同步，有冲突先对齐。内部非交付、非审批草稿可单语。

## 校验与交付

- **每次出稿**按[文档校验与反例](references/document-checks.md)在技能目录运行 `node scripts/check-vibecoding-doc.js <目标>`。0 为结构通过，1 为问题，2 为用法错误。核实校验目标、卡内引用与失败样例，再对照[四层示例](references/spec-example.md)审阅内容。
- **需求扩维**按[文档校验 §11.6](references/document-checks.md)逐维核实主责、验证映射、反例和定稿指纹。
- **实施与交付**按[验证闭环与最终检测审计](references/delivery-audit.md)运行类型、lint、单元/属性、契约/集成及适用的 E2E。UI 要实跑与截图比对，敏感变更全测并人工复核。失败写 IMPLEMENTATION_LOG，修复后原命令重跑。交付/上线前含 B0x 必须调用 `production-readiness-audit`，报告过 `readiness-report-check.cjs`，台账记路径、退出码或未执行原因。审计结论不授权整改。

## 10. 发送前 8 问 + 整体新建 1 问 + 双语 1 问（有一条"否"就不要发）

1. 有没有 `AGENTS.md`：地图 / 命令 / 禁区 / 按需阅读？
2. 本轮是不是一份**窄 spec**，而不是大而全？
3. "明确不做"写了吗？
4. 计划 ≤60 行、且已经获批了吗？
5. 本轮只碰哪些文件、锚点在哪？
6. 验收是能跑的命令吗？失败会写日志并停下吗？
7. 稳定前缀有没有被重写或重排？
8. **最终审计**做了吗？交付前是否已跑 `production-readiness-audit`、报告过校验器且 EXIT=0；未执行是否写了「未执行 + 原因」？
9. **整体新建**了吗（`形态: 整体新建`）：§7 设计令牌 / §8 区块解剖 / §9 资产清单 / §10 禁止事项齐不齐？内容是否集中一个文件？验收是否含真实浏览器截图与降级实测？
10. **双语**了吗：审阅件是否中文 + English 成对且语义等价？真正发给模型的提示词是否只含英文版本（无中文副本）？

## 多批次任务包

以 `rules/vibe-coding.md` 为多批次格式依据。B00 对应项目约束快照，B0x 对应任务，台账对应 IMPLEMENTATION_LOG。旧包继续沿用。五阶段流程由 vibe-coding-workflow 管理，立卡和执行前读包内 AGENTS、spec、plan、tasks。

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `vibe-coding-workflow` → [references/vibe-coding-workflow/SKILL.md](references/vibe-coding-workflow/SKILL.md)
- `vibecoding-batch-append` → [references/vibecoding-batch-append/SKILL.md](references/vibecoding-batch-append/SKILL.md)
- `vibecoding-batch-execution` → [references/vibecoding-batch-execution/SKILL.md](references/vibecoding-batch-execution/SKILL.md)
