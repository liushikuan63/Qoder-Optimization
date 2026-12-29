---
name: vibecoding-doc
description: "触发：写 vibecoding 文档、SPEC、实施规格、AGENTS.md、上下文工程、氛围编程、需求扩维后文档同步、整体新建（greenfield）一稿成型与整站规格。把模糊需求变成可交 AI 实施的四层文档：AGENTS.md（地图/命令/禁区）、spec.md（what/why+验收）、plan/tasks、运行时上下文按需装载；按风险定强度，小项目只留宪法+窄契约+验收；从零整站/落地页按「整体新建」变体写满设计令牌、区块解剖、资产与禁止项。不用于明确需求的直接实施、架构评审、代码评审。"
when_to_use: 需求模糊或要生成 Vibecoding 文档/规格；项目缺 AGENTS.md/spec/plan 持久载体；AI 反复猜错需求、返工多；长任务要拆成可顺序执行的文档；存量系统改造走多文件包；从零新建页面/站点/演示原型，需要内容、设计令牌、区块与资产都可一次成型的完整规格。
---

# Vibecoding 规格与上下文治理（四层分工）

## 先纠正一个方向

**让一份 SPEC.md 承担所有角色，是上一版的根问题**：开头塞满字段、版本、四态，运行时却缺入口命令、当前状态和失败记录；前期过度工程，执行时仍然靠猜。

2026 年的主流做法是拆四层，再按风险决定仪式强度：

| 层 | 只回答一个问题 | 放什么 | 生命周期 | 长度 | 载体 |
|---|---|---|---|---|---|
| **宪法** | 怎么在这个项目干活 | 地图、命令、禁区、红线、验证入口 | 跨功能 / 跨版本 | 半页–两页；根文件 200–500 行 | `AGENTS.md` |
| **功能契约** | 本轮要满足什么 | 目标、明确不做、关键路径、数据/行为约束、验收 | 一个功能 | 1–3 页 | `spec.md` |
| **实施计划** | 怎么做、分几步 | 改动集合、首选/回退、技术栈、验证、回滚、任务分解 | 一次实施周期 | 计划 ≤60 行；任务一卡一验收 | `plan.md` / `tasks.md` |
| **运行时上下文** | 此刻需要知道什么 | 当前文件、错误、进度、按需文档 | 一个 session / turn | 越小越好 | 主上下文 / sub-agent / checkpoint |

**跨会话经验**（`DISCOVERIES.md` / `MEMORY.md`）挂在宪法旁，不是第五层：追加式记录，阶段结束时压缩，不塞进每轮。

降本的主力**不是写更长的提示词**，而是：稳定前缀命中缓存、子 agent 隔离探索、验证闭环减少返工。

## 1. 宪法：AGENTS.md 作为统一入口

**事实（2026-10 核实）**：AGENTS.md 已被 60k+ 开源项目采用，由 Linux Foundation 下的 Agentic AI Foundation 托管；Claude Code 只在工作目录及上层**没有 CLAUDE.md** 时才读 AGENTS.md。所以做法是"一份事实、多工具入口"，而不是复制五份长文：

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

**长度纪律**：根文件 200–500 行；单文件 ≤1000 行；单节 ≤80 行；超了就拆文件并留一行"它是什么、何时读"。
**禁忌**：不塞完整日志 / API dump / PDF / 网页；不写"尽量、可能、必要时"这类不可判定的软要求；不写 secrets、个人路径；不把聊天里的临时偏好升格为项目原则；**不写依赖版本矩阵 / 临时决策**——它们变化快，放 `plan.md` 或 ADR。

## 2. 渐进式披露：根文件是地图，不是百科全书

- 根 `AGENTS.md` 只放：项目是什么、启动/验证命令、禁区、子文档索引。
- 架构 → `docs/adr/`；测试惯例 → `docs/testing.md`；失败经验 → `DISCOVERIES.md`；模块细节 → 各 package 的 `AGENTS.md`（工具按目录树取最近文件）。
- **不要**在根文件列 50 个 `@import`——导入数量本身会把"渐进"变回巨提示。
- 容量按"加载频率"定价：每轮都加载的才配放根文件；偶尔用的放子文件，用路径指针引用。

## 3. 风险分级：先决定仪式强度，再决定写多少

| 强度 | 判据 | 产物 | 默认**不做** |
|---|---|---|---|
| **小** | 原型 / 1–2 天 / 单人 | 一页 `AGENTS.md` + 一页窄 `spec.md` + 聊天里的任务卡；任务级 checkpoint | 字段级模型、完整 UI 四态、全量版本冻结、clarify/checklist/analyze 全套、多 agent 编排 |
| **中** | 跨模块 / 多天 / 有对外接口 | 上述 + `plan.md` + `tasks.md`；Plan Mode 只读研究；分层 `AGENTS.md`（子目录）；测试分层；依赖升级隔离；按需加 clarify/analyze | 字段级模型与四态仍需理由 |
| **大** | 跨人 / 长生命周期 / 高风控（认证、支付、迁移、合规） | 上述 + 高配契约（字段级/四态/版本矩阵）+ ADR + 发布前 analyze + 自动评测 / 正式审计 + 多 agent / worktree 协调 + 维护模式（flow-forward / living / flow-back 选一） | —— |

**小项目的高性价比清单**：一页 AGENTS、可执行验收、提交前 typecheck/lint/test、每完成一个可验证任务就提交（按项目授权）、失败先 checkpoint 再回滚。中项目再加 Plan Mode、分层规则、测试分层与依赖升级隔离；大项目才值得上完整 spec-kit / constitution / ADR / 多 agent / 正式审计。

**默认砍掉的三样**（只有满足条件才加，并在 spec 顶部写明理由）：

1. **字段级数据模型**——仅在跨人协作、对外接口、长生命周期、迁移/合规时需要。小项目写语义约束即可（"同一会议室同一时段只能有一条有效预订"），不必先写完整 TS 类型。
2. **完整 UI 四态**——仅在产品上线、多人使用时需要。小原型写"成功态 + 主错误态"就够。
3. **全套依赖版本冻结**——仅在跨人/长周期时需要。小项目保留锁文件 + 禁用危险 API，不必列版本矩阵。

在 `spec.md` 顶部写一行 `强度: 小 / 中 / 大`；写了"大"才校验高配项。

## 3.5 只有感觉、不交给 AI 实施：单篇六节

只要一个原型 / 风格稿，或暂时不交给 AI 写代码时，不要硬凑四层；出一份 `Vibecoding.md` 六节：

1. **🎨 Vibe**：整体感觉、视觉风格、交互体验（落到颜色 / 节奏 / 动效）
2. **🎯 Intent**：一句话说清解决什么问题
3. **📖 User Stories**：2–3 个具体场景
4. **🛠️ Tech Stack Vibe**：偏好栈；无偏好写"AI 自选"
5. **🚫 Constraints**：不做什么、兼容性要求
6. **✨ Success Vibe**：什么样的体验算"就是它"；尽量落成 `- [ ]`

**它不可执行**：一旦要交给 AI 实施，升级成 `spec.md`（六节内容并入 §1 / §4），不要拿氛围稿当验收。整体新建（整站 / 落地页 / 演示页）升级为 `形态: 整体新建` 的 spec（§4.1），并把设计令牌、区块解剖、资产与禁止项写满。

## 3.6 写 spec 前先做需求面试（grill）

**触发**：强度 中/大、旧系统改造、需求含感觉词或验收口径不明；小需求可跳过。简单修复、批量重复、事故处置不 grill。

**做法**：1–2 轮，每轮 ≤4 问，每题 2–4 个真实备选（推荐项在前、写清代价）；先读代码、文档与现场，能自查的不问，不重复已答。按覆盖收敛，不按固定题数。

| 问什么 | 落到 spec |
|---|---|
| 谁用、打开后第一屏 / 第一个结果是什么 | §1 目标与成功画面 |
| 明确不做什么；哪些旧入口 / 旧流程必须保留 | §2 明确不做 |
| 一次典型路径；空、冲突、失败、无权限时怎么走 | §3 关键路径 / §6 验收 |
| 唯一性、状态流转、权限、幂等、时间口径 | §4 数据与行为约束 |
| 验收命令与失败判据是什么 | §6 验收标准 |
| 迁移、并发、共享状态、回滚怎么做 | plan.md 风险与回滚 |

**产出**：答案写进对应节；未答项标【待确认】或列入「明确不做」，不编造；spec 末尾留 ≤10 行「决策记录」（问题 → 选择 → 原因），供后续会话说清“为什么这么建”。

**边界**：不照搬 18–24 题；grill 不替代开工确认与执行授权。

## 4. 功能契约：spec.md 默认只写 6 节（what / why）

| # | 小节 | 必须写到什么程度 |
|---|---|---|
| 1 | 目标与成功画面 | 1 段：项目是什么、谁用、打开后第一屏/第一个结果是什么 |
| 2 | 明确不做 | 逐条列；每写一条，就砍掉模型一大片自由发挥 |
| 3 | 关键路径 | 3–5 条 `UC1: 谁 → 动作 → 结果`，编号化 |
| 4 | 数据与行为约束 | **语义级**：唯一性、状态流转、时间口径、权限、幂等；不是字段清单 |
| 5 | 非功能约束 | 只写真正有要求的：性能底线、错误处理策略、安全、兼容性 |
| 6 | 验收标准 | 可执行命令 + 可勾选清单；至少一条异常路径（空 / 冲突 / 失败 / 权限）；交付前另加一条最终检测审计（§8.1） |

**高配加档（仅 `强度: 大`）**，追加四节：

```text
## 7. 技术栈与依赖冻结   # 默认放 plan.md；若要契约集中，放这里，同一事实只出现一次
## 8. 目录与文件边界      # 树 + 每文件一句话职责
## 9. 字段级数据模型与接口契约  # TS 类型 / SQL DDL / API 签名 + 错误码
## 10. UI 规格            # 页面 + 区块 + 空/加载/错误/成功四态
```

**边界**：spec 只写 **what / why + 验收**；技术栈、架构、目录、任务分解**默认**归 `plan.md`。高配时把契约集中进 spec 第 7–10 节也可以，但同一事实只出现一次；把 plan 的内容成段塞进 spec，就是回到"一份文档承担四层角色"。从零整体新建（单页站 / 落地页 / 演示原型）走 §4.1 的 `形态: 整体新建` 变体。交付给用户审核的 spec 按 §9.5 提供中英双语；喂给模型的提示词只用英文。

### 4.1 整体新建：一稿成型 spec（greenfield）

**触发**：从零新建、无存量系统；交付物能在单篇说清（单页站、落地页、单场景原型、演示页、小程序单流程）；内容与视觉精度要求高；希望 AI 一次成形而不是多批增量。

**形态**：仍是 `spec.md`（顶部写 `形态: 整体新建`），不是新文件类型。四层分工不变：spec 定完整交付契约；`plan.md` / `tasks.md` 只在实现需要分步或多方协作时才补。

六节骨架照旧，内容物换位：

| 节 | 整体新建下写什么 |
|---|---|
| §1 目标与成功画面 | Brief：受众是谁、要促成哪个可观察动作（用户完成后做什么）、语调用 2–3 个形容词并配一个示例；打开后第一屏是什么 |
| §2 明确不做 | 范围禁令：无后端、无支付结账、不冒充真实机构或品牌、不做 SEO 专项等（按项目取舍），每条可核查 |
| §3 关键路径 | 3–5 条 UC：浏览 → 选择 → 保存或提交 → 确认；含空态、失败与降级 |
| §4 数据与行为约束 | 内容参数化：变量表 + 派生规则（如 slug）+ 默认值 + 「替换后哪些必须跟着改」；示例数据必须标注为示例 |
| §5 非功能约束 | 构建不变量：构建命令、base 路径、sourcemap、产物体积预算、资源全部自托管、无障碍降级（如 prefers-reduced-motion） |
| §6 验收标准 | 构建命令 + 真实浏览器截图 + 负向用例 + 最终检测审计（§8.1） |

**固定加档（`形态: 整体新建` 时必写，与「强度: 大」的 §7–10 高配四节互斥，不混用）**：

1. **§7 设计令牌** — 颜色表（十六进制 + 语义角色 + 只允许出现在哪）；字体族 / 字重 / 来源（自托管）；间距、圆角、栅格数值；动效表（对象、时长、缓动、是否循环、降级后行为）。禁止「高级感」「现代感」这类不可判定词。
2. **§8 区块解剖** — 逐区块写清：结构（元素顺序）、文案（原文或内容文件键名）、桌面与移动布局、动效（何时动、动多久）、数据来源。每区块至少一句「何时静态、何时动」。
3. **§9 资产清单** — 每项写文件名、尺寸或比例、格式、alt 文本、来源与再分发说明；图标与字体包点名；声明全部自托管、无 CDN。
4. **§10 禁止事项** — 与 §2 分工：§2 管范围，§10 管实现红线（不硬编码文案、不引外部 CDN、不伪造品牌与合作、不用真实时钟算日期、不频闪或大幅透明度波动、不复制参考站文案与素材）。

**三条硬判据（缺一不可）**：

- **内容集中**：所有文案、数据、图片路径、链接进一个内容文件（如 `src/content.ts`），组件不硬编码文案；换内容不碰组件。
- **变量可替换**：参数以 `[VAR]` 集中声明，带默认值与派生规则（如 `[BRAND_SLUG]`）；写清替换后哪些文案必须按同长度、同语调重写。
- **禁止项可核查**：每条 Don't 都能用 grep、构建产物或浏览器检查验证；不写「尽量不…」。

**验收加档**：构建 exit 0；真实浏览器走完整路径并截图；负向用例（空 / 失败 / 禁用态）截图；按 §5 实测降级行为（如 reduced-motion 下动效停止、点击态保留）；产物体积与 sourcemap 检查；资源无外链（grep `http(s)://`，仅剩许可链接）。

**不适用**：有存量系统、需要多批次交付、规则以字段级业务为主——回普通窄契约（§4），不要硬套。完整骨架与示例：[references/build-spec-example.md](references/build-spec-example.md)。

### 4.2 规格与提示词的写法（让模型能直接执行）

spec 与提示词的读者是模型，写法含糊就靠猜。所有 vibecoding 文档与投喂提示词固定六条：

1. **一条要求一行**：一个 bullet 只写一个要求；条件、例外、验收分开写，不堆进长句。
2. **固定强度词**：必须 / 不得 / 应当 / 可以（英文 MUST / MUST NOT / SHOULD / MAY），全文含义一致；不写"尽量、最好、酌情、必要时"。
3. **先定义后使用**：术语首次出现给定义；同一概念全文同名（内容文件、区块、令牌、变量），不自造近义词。
4. **禁隐喻与不可判定词**："高级感""有温度""像向导一样"不能直接当要求；只能作为 Brief 的语调描述，并补一个可检查的示例或数值。
5. **给输入、输出与示例**：每个区块 / 接口至少给一个最小输入输出样例；有歧义处写正例 + 反例。
6. **验收可执行**：验收写成命令或可观察断言，执行者能自判通过与否；不写"看起来正确"。

关键约束放开头与验收处各一次（首尾），不要只埋在中段。

## 5. 计划：plan.md ≤60 行 + tasks.md 一卡一验收

**plan.md**（短生命周期快照，获批即用，不长期维护）：

```markdown
# 计划：<功能>（对应 spec UC1–UC3）
## 改动集合
- 必改（≤5）：path/a.ts、path/b.tsx …
- 可能受影响（≤3）：…
## 方案
- 首选：…；回退：…；两者代价：…
## 技术栈与依赖
- 小项目只列新增依赖；大项目写版本矩阵与禁用项
## 验证
- `pnpm typecheck && pnpm test --filter api`
## 回滚
- `git revert <sha>` / 关开关 / 恢复迁移
## 风险
- 共享状态 / 并发 / 迁移 / 缓存
```

**tasks.md**（300–700 字一张，一次只交一张）：

```markdown
## T-03：创建订单幂等校验
### 只做
- 依据 Idempotency-Key 返回既有 order_id；仅覆盖 POST /orders
### 明确不做
- 不计费、不发通知、不清理旧 key
### 入口
`apps/api/src/orders/create.ts:42-88`
### 验证
- `pnpm --filter api test create-order`
- 同一 key 连续两次调用返回同一 order_id
```

**计划获批后**：清空规划上下文，或开新会话，只带 `AGENTS.md + spec + plan + tasks`。让执行从计划开始，而不是从几十轮探索历史开始。Claude Code 的 `showClearContextOnPlanAccept` 提供了这个选项；其他客户端就手动新开。

计划可以提方案，但**不能未经授权**引入新依赖、换数据库、改鉴权边界或改写公共 API。跨会话状态写 `PROGRESS.md`，决策写 `docs/adr/` 或 `DECISIONS.md`；台账只追加必要条目，阶段结束前压缩。

## 5.5 存量系统改造加档（不另起一套）

判据：对象是已上线系统，有旧菜单 / 旧列表 / 旧流程 / 存量数据，或用户说"原有功能不能缺失"。

在 spec 顶部标 `改造: 存量`，并先建两件（先实测再落笔）：

1. **旧入口清单**：菜单项（key / 顺序 / 选中态推导）、列表列与按钮（读显示条件）、旧表单保存接口、工作流动作、导出字段、新旧动作的状态交叠；逐条标「保留 / 改造 / 下线」，写成 `| 旧功能 | 现状 | 本包怎么处理 | 回归 |`。
2. **设计偏差表**：需求来源与现有实现的差异逐条列出，标「必须让产品知道」的取舍——防执行 AI 按新图重写旧页面。

功能批次后固定一张**兼容回归批**（标题含「兼容回归」），用例取自旧入口清单：菜单可达与选中态、列表按钮只增不减、旧流程走通、终态 / 归档锁定（含绕过前端直调写接口的负例）、DDL 增列后旧 CRUD 不报错、新旧动作不重复不冲突。

**「没删旧代码」不等于「旧功能没坏」**：回归未全绿，只能说"没有主动删除旧代码"。盘点方法与断言模板引用技能 `legacy-entry-compat-regression`，不复制进本包。

需求编号 / Word 自动编号与二手清单冲突时先查权威源：编号域正文无字面量，**不能按表格行或文本行计数反推**（一格多条 bullet 仍只占 1 号），要解包直读 `numbering.xml`；不直接沿用二手清单的编号。

## 6. spec-kit 阶段门：按风险启用，不做全套仪式

| 命令 | 职责 | 何时用 |
|---|---|---|
| `/constitution` | 稳定原则（测试、迁移、禁止直写 SQL…） | 项目已有稳定原则时跳过；有了 AGENTS.md 可并入 |
| `/specify` | 只写用户可见行为与验收（what/why） | **唯一强制**：进入 `/plan` 之前必须有 |
| `/clarify` | 消解实质歧义 | 歧义会改变实现或验收时才用 |
| `/plan` | 技术栈、架构、模块边界 | specify 之后 |
| `/checklist` / `/analyze` | 质量门：契约/计划/任务一致性 | 发布前或高风险时；小需求不跑 |
| `/tasks` | 拆成原子任务，一项一次验证 | 实施前 |
| `/implement` | 一次一个任务 | 逐任务 |
| `/converge` | 代码是否仍符合 spec/plan/tasks | 收尾；缺口补成新任务，**只补任务，不直接改代码/规范** |

只有 `/specify` 是 `/plan` 前的严格前置；把 clarify/checklist/analyze 当每次必跑，就是过度工程。**五阶段流程见 `vibe-coding-workflow`；本节只回答"哪些门是强制的"**，不替代五阶段。

## 7. 上下文工程：稳定前缀 > 更长的提示

**总消耗 ≈ 轮次 × 单轮上下文**。上下文操作只有四个：写入、选择、压缩、隔离。最重要的事实放在开头或结尾，不要埋进长上下文中部（Lost in the Middle）。

### 前缀布局（同一次多轮工作里尽量不改动上半部分）

```text
[稳定]     系统身份 + 项目红线（AGENTS.md）
[稳定]     长期工具定义 / 长期指令
[较慢变化] 当前功能 spec
[快速变化] 当前任务、目标文件、最近错误
[每轮]     最新工具结果（先结论、后证据；>40 行先压缩）
```

- 缓存按**逐字节前缀**匹配：模型、工具 schema、排序、时间戳、trace ID 变了都可能失效。**新增内容追加在尾部，不重写、不重排上半部分**。
- 读取约 0.1×、写入约 1.25×、最小前缀约 1,024 token（OpenAI 口径，2026-10 核实）。
- **缓存降的是费用，不是窗口占用**：缓存前缀仍计入上下文（Anthropic 文档口径；不同产品以实现为准）。所以不能靠"缓存了"就常驻大文档。
- 换功能才换 spec；同一功能内只追加任务与结果。
- **JIT 有取舍**：大型未知代码库保留路径 / 查询，需要时再抓；小型稳定项目用少而稳的 `AGENTS.md` + 2–3 个入口更快，别为"按需"多绕工具回合。

### 压缩与隔离

- **压缩不是复述**：保留当前目标、不可违反约束、已确认决策、未决问题、失败试验、文件锚点、验收结果；丢弃重复 diff、寒暄、工具中间输出、无关探索。压缩前先写结构化 checkpoint。
- **checkpoint 同时记上下文与 git 状态**（当前分支 / 提交 / 回滚点）；只记"想法"不记"现场"，换会话后仍然接不上。
- **子 agent 只用于独立只读 explore**：官方口径是探索可消耗 10K–100K token、返回约 1K–2K 摘要（量级，不是评测均值）。适合：未知代码考古、依赖影响分析、独立模块调研；不适合：共享可变状态、共享类型变更、必须顺序执行的迁移。
- **并行只在任务独立时**：每个 worktree 独立分支 / 端口 / 库 / 命名空间；共享状态、共享类型、顺序迁移不并行——worktree 隔离的是文件系统，不是数据库和端口。
- **模型路由按风险**：规划 / 架构 / 安全审查用强模型，样板 / 小 diff / 日志解析用快模型；这是设计判断，不是已量化定律。
- 工具结果先筛选再进上下文：浏览器/日志/MCP 默认返回大段内容时，先落盘，只回传 `{结论, 证据, 位置}`。

## 8. 验证闭环替代"自述完成"

按顺序跑，退出码进判据：**typecheck → lint → 单元/属性 → 契约/集成 → 端到端（有 UI 时）**。

- 真实输出写入 `IMPLEMENTATION_LOG.md`：命令 / 退出码 / 最后 30 行 / 最小复现 / 时间。
- **失败就停**：不宣布完成、不"顺手重构"、不跳过失败项；修完重跑同一命令。自述完成但验收未过：**回退到上一个 checkpoint**，而不是继续在上面补。
- **交付前按风险分级审查**：UI 文案 / 样式可 diff + 截图快审；认证 / 支付 / 迁移 / 权限 / 并发必须全量测试 + 人工复核。
- 不把"看起来正常""功能正常"当验收；UI 还要真实运行 + 截图比对。
- 汇报区分"已落地并验证"与"未做 / 未验证"。

```markdown
## 2026-10-27 T-03
- `pnpm --filter api test create-order` → exit 1
- 失败：第二次同 key 返回 500（期望 201 + 同 order_id）
- 最小复现：两次 POST /orders，body 相同，头 Idempotency-Key: k-1
- 下一步：查 key 写入时序，不宣布完成
```

### 8.1 最终检测审计：交付前必须调用 `production-readiness-audit`

**typecheck / lint / 单测 / 契约 / e2e 全绿，只证明「本轮改动按判据工作」，不证明「整个产品能上生产」。** 泄露、资金、中断这三类问题大多不在单测覆盖里：越权读他人数据、租户串号、备份恢复没演练、密钥进日志、回滚不可用、值班与签字没人负责。

所以四层文档的**最终检测审计阶段**（③④ 完成、交付 / 上线前）固定调用 `production-readiness-audit`，不是可选建议：

1. **先判适用性**：按产品类型裁剪清单（该技能自带 147 条），不适用项写理由跳过；**绝不为了凑清单给产品加无用功能**。
2. **适用项只读取证据**：四态定性（`finding` / `pass` / `not-applicable` / `unverified`）。查不到就写「无法确认」并说明缺什么，不写「已检查，未发现问题」。
3. **按确定规则排序**：严重度降序 → 风险类别（data-leak → money-loss → outage → other）→ ID 升序，输出前十条，每条带文件 / 配置定位与建议修法。
4. **报告过校验器才算审计完成**：

```bash
node "<当前已绑定客户端绝对路径>/scripts/readiness-report-check.cjs" "<报告路径>/readiness-report.json" --json
```

退出码 0＝报告自洽；1＝报告违约（漏项 / 无证据结论 / 未查项带严重度 / 前十顺序错），按违约修报告，**不是改校验器凑绿**；2＝清单或用法错（fail-closed，**不得当通过**）。

- **台账登记**：报告路径与校验器退出码写进验收矩阵 / 收口清单；**未执行必须写「未执行 + 原因」**（无落地代码、未获授权、缺环境），不得写成"已通过"。**B0x 任务包同样适用**，不因文档形态不同而豁免。
- **负对照**：条款写完要能失败——造一份漏项或 finding 无证据的报告，校验器必须 exit 1；恒绿说明判据没接上。
- 报告默认落**会话工作目录**（审查阶段对被审查仓库只读）；要作为交付物归档进项目 `docs/`，按写入授权另行确认。
- 校验器只挡结构性假绿，**不判断严重度定得对不对、证据是否真支撑结论**：认证 / 支付 / 迁移 / 权限 / 并发仍要全量测试 + 人工复核；责任归属查该技能的 `../production-readiness-audit/references/human-ownership.md`（**agent 做过 ≠ 有人负责**）。
- 审计结论**不是实施授权**：整改逐项批准后回到本节验证闭环重跑，并把前十问题与处置写进交付汇报（区分「已落地并验证」与「未做 / 未验证」）。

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

## 9.5 双语交付与英文投喂（全部 vibecoding 载体适用）

**两类受众，两种版本**：

- **审阅面（给人看）**：spec / plan / tasks / B0x 批次卡 / 总发起指令 / 验收矩阵 / 交付报告 / 提示词预览，一律**中文 + English 双语成对**呈现，语义等价。推荐版式：每节先中文、后 English，或左右 / 上下对照；标题带双语（`## 1. 目标与成功画面 / Goal & Success`）。
- **执行面（给模型）**：真正发出去的提示词、上下文包、任务指令**只带英文版**，不附中文副本——重复指令浪费 token，还容易在执行时产生口径分歧。中文内容数据（界面文案、用户原话）保留原文，用英文说明其用途。

**同源与同步**：两版从同一份内容生成；英文版是执行真源，中文版只作审阅。任何一版修改都要同步另一版；冲突时先停下对齐，不各改各的。

**不翻译**：数字、单位、命令、路径、代码、API 名、配置键保持原文；用户原话引用保留原语言并给英文注释。

**例外**：内部草稿（不交付、不审批）可不双语；代码块与生成产物本身不翻译。

**校验边界**：语言检测不可靠，校验器不自动判双语；由 §10 发送前清单人工确认成对与等义。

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
10. **双语**了吗（§9.5）：审阅件是否中文 + English 成对且语义等价？真正发给模型的提示词是否只含英文版本（无中文副本）？

## 11. 出稿后必跑校验（结构判据）

```bash
node ~/.qoder/skills/vibecoding-doc/scripts/check-vibecoding-doc.js <AGENTS.md | spec.md | plan.md | tasks.md | 任务包目录 | 单篇 .md>
```

退 `0` 通过 / `1` 有问题 / `2` 用法错误。自动识别：

- **AGENTS.md**：地图 / 命令 / 硬约束 / 按需阅读齐；命令 ≥2 条；根文件 >500 行提示、>1000 行判红；出现明文 secrets 判红；软要求只提示。
- **spec.md（窄契约）**：6 节齐；§2 有清单；§3 有 UC 编号与路径链；§6 有可执行命令与 `- [ ]`。`强度: 大` 或出现第 7–10 节时，加查技术栈版本+禁用项、字段级契约代码块、UI 四态；历史遗留的旧九节 SPEC 仍兼容校验。
- **spec.md（形态: 整体新建）**：6 节核心之外，§7 设计令牌（颜色 hex / 字体 / 动效时长 / reduced-motion 降级）、§8 区块解剖（≥3 区块，含布局、动效、数据来源）、§9 资产清单（尺寸 / alt / 来源 / 自托管）、§10 禁止事项（≥3 条）必须齐；要求内容集中一个文件；§6 验收须含构建命令、真实浏览器截图与异常用例。
- **plan.md**：改动集合 / 方案 / 验证 / 回滚齐；>80 行提示、>120 行判红。
- **tasks.md**：每张卡有 只做 / 明确不做 / 入口 / 验证；单卡 >1500 字提示。
- **四层仓库**：根 `AGENTS.md` + `spec.md`；有 `CLAUDE.md` 时查 `@AGENTS.md` 桥接；`plan.md` / `tasks.md` 存在则一并校验。
- **旧任务包**：`B00` + 总发起指令 + 批次卡连续 + 四件齐 + 台账；包内有 `spec.md` / `plan.md` / `tasks.md` 时一并校验，且 B00 须引用 spec。
- **旧单篇**：六节氛围稿（Vibe / Intent / User Stories / Tech Stack / Constraints / Success）。

双语成对与语言版本（§9.5）属于人工审阅项：语言检测不可靠，校验器不自动判定，由发送前清单确认。

它是**结构检查不是质量检查**——"都写了"和"都写对了"是两回事；颗粒度要对照 `references/spec-example.md` 与反面写法逐条过。**判据以脚本实际实现为准**。

### 11.1 判红来源一：围栏注释被当 H1

代码块内的 `# 1) xxx` 会被校验器 `topSections` 当成 H1，把 spec §6 切碎后误判「无可执行命令/无勾选项」。

- **修法**：围栏内注释写成 `#（1）`（半角 `#` 后不接空格），保留 bash 可执行性。
- **错误修法**：改成全角 `＃` 会把命令也弄跑不起来——注释要能跑、标题要别误中，两个约束都要满足。

### 11.2 已有 B00 旧任务包时，新整改包放哪

仓库已有 B00 旧任务包时，新整改包做成**子目录四层**（子目录内自带 `AGENTS.md + spec.md + plan.md + tasks.md + 收口清单.md`）：

- 根目录放 `AGENTS.md` 会把整仓校验切到四层模式、不再检查存量 B0x 卡；
- 根目录放 `spec.md` 会要求改 B00 宪法（并发写风险）。

### 11.3 基线红与台账命名

- **落笔前先跑一次校验取基线**，把「既有红」与本批「新增红」分开汇报——既有红不是你造成的，但要在报告里点名。
- **台账文件名必须匹配 `/收口清单|验收矩阵/`**，否则判「缺台账」；命名前先对齐这条正则。

### 11.4 交付前逐条复核卡内引用

- 交付前逐条 grep 复核卡内引用的 `file:line`（实例：纠出 2 处目录写错）；跨卡引用同一样本时统一文件名。
- 单卡 body 超 1500 字提示时，压缩措辞而不是新增卡（一卡一验收，不是一卡一文件）。

### 11.5 校验目标识别与标题解析（2026-10-29 补）

- **先识别目标类型再跑校验**：分享包仓库、独立任务包、沿用现行约束的方案目录是三套判据。目录自动识别可能把分享包误判成旧任务包并报 4 项「缺失」；命中这种整目录误判时改用**逐文件校验**，不要为了消红去创建无关的 `B00`/规则文件。
- **验证小节只按标题层级匹配**：功能名称或正文里出现「验证」二字不应被当成验证命令段。计划的一级标题若含「验证」，检查器可能把标题正文当小节内容并误报「没有验证命令」——改标题措辞或改走逐文件校验，两者选一，别删真实验收内容。
- **负对照要补齐**：断链、编号重复（任务/验收项）、验收项缺失、代码围栏未闭合，四类各造一个样例确认校验器能判红；判据恒绿等于没校验。

### 11.6 需求扩维后的文档同步

- 从最新用户要求冻结维度和验收 ID，再逐维对齐规格、设计、计划、任务卡与验收矩阵；不要从旧文档计数倒推新范围。
- 每一维同时有任务主责和验证映射，主责唯一，协作任务注明依赖；任务卡正文的验证段也须覆盖，不能只在总表打勾。
- 先区分量具口径过期与文档真实缺项。更新旧计数不代表补齐设计、计划或非国际化维度，不能靠减少需求或改预期消红。
- 负对照分别遗漏一维、指错主责、删除任务验证、伪造完成状态；正常基线仍通过，缺项样本须明确失败。
- 记录状态后重新验证最终文件并冻结内容指纹，防止“验的是旧副本、交的是后来改过的文件”。文档覆盖通过不等于功能已经实现或部署。

## 12. 与相邻载体的边界

- `rules/vibe-coding.md` 仍是**多批次任务包**的权威格式：B00 ≈ 宪法快照，`B0x` ≈ tasks，台账 ≈ IMPLEMENTATION_LOG。新包优先用根 `AGENTS.md + spec + plan + tasks`，旧 B00 包继续有效。
- `vibe-coding-workflow` 管五阶段流程；本技能管"产物怎么分层、每层写多深"。
- `vibecoding-batch-append` 立卡、`vibecoding-batch-execution` 执行；两者都应先读包内 AGENTS/spec/plan/tasks。
- 不另造第二套格式：分层是概念，落到哪个文件按项目现状决定。整体新建是 `spec.md` 的形态变体（§4.1），不是第五层；需要分步实施时再补 plan/tasks。
- 最终检测审计（交付 / 上线前）⇒ `production-readiness-audit`：清单式生产就绪审查 + 报告校验器（见 §8.1）。本技能负责把审计要求写进 spec §6 验收与交付汇报，不代替它取证。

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

## 参考

- 四层产物与提示词示例：[references/spec-example.md](references/spec-example.md)

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `vibe-coding-workflow` → [references/vibe-coding-workflow/SKILL.md](references/vibe-coding-workflow/SKILL.md)
- `vibecoding-batch-append` → [references/vibecoding-batch-append/SKILL.md](references/vibecoding-batch-append/SKILL.md)
- `vibecoding-batch-execution` → [references/vibecoding-batch-execution/SKILL.md](references/vibecoding-batch-execution/SKILL.md)
