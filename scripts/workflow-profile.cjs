'use strict';
// Portable defaults are deliberately separate from the author's live profile.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
// 随包 timeout 是**下限**，不是唯一合法值：本机现役 profile 故意把余量调大（见文件头注释）。
// 仅保留 Node 毫秒计时器范围内的安全整数余量，防止超大值溢出为极短超时。
// 更短、非安全整数或溢出值会掐断 hook ⇒ 仍一律判冲突。
// 判据只放开安全方向，既有「timeout=1 必须拒绝」的负对照不变红为绿。
const MAX_HOOK_TIMEOUT = Math.floor(0x7fffffff / 1000);
const localHookTimeout = (value, shipped) => Number.isSafeInteger(value) && value >= shipped && value <= MAX_HOOK_TIMEOUT;
const HOOKS = [
  ['UserPromptSubmit', 'prompt-secret-guard.js', 10],
  ['UserPromptSubmit', 'session-budget.js', 10],
  ['UserPromptSubmit', 'fact-ledger.cjs', 10, undefined, ['--hook']],
  // Stop 顺序约束：采集必须先于门禁（新接线按本表顺序 push）。evolution-capture 先把本轮够格
  // 候选写进 pending，stop-gate 的 R19 才能在清理门禁 R14/R15 之前弹出自进化建议；
  // 接反则首个 Stop 门禁先跑、看不到本轮候选，清理先触发。模板 hooks.example.json 同序。
  ['Stop', 'evolution-capture.cjs', 20],
  ['Stop', 'stop-gate.js', 20],
  ['SessionStart', 'global-config-guard.js', 15],
  ['SessionStart', 'session-budget.js', 10],
  ['PreToolUse', 'secret-vault-guard.js', 10],
  ['PreToolUse', 'memory-risk-guard.js', 10, '^(?:Write|Edit|MultiEdit|Bash|mcp_call|mcp__.*|(?:mcp__qoder-memory__)?UpdateMemory)$'],
  ['PreToolUse', 'edit-guard.js', 10],
  ['PreToolUse', 'huge-output-guard.js', 10],
  ['PreToolUse', 'commit-scope-guard.js', 10],
  ['PreToolUse', 'cua-cursor-guard.js', 10],
  ['PreToolUse', 'risky-match-guard.js', 10],
  ['PreToolUse', 'win-path-guard.js', 10, '^Bash$'],
  ['PostToolUse', 'cua-cursor-guard.js', 10],
  ['PostToolUse', 'auth-lock-guard.js', 10],
  ['PostToolUse', 'attempt-lock-guard.js', 10, '^Bash$'],
  ['PostToolUse', 'tool-payload-guard.js', 10, '^Bash$|^Read$|^Agent$|^Task$|mcp_call'],
  ['PostToolUse', 'context-risk-guard.js', 10, '^(?:Bash|Read|Agent|Task|web_search|web_fetch|WebSearch|WebFetch|Fetch|Browser|OpenUrl|Search|mcp__.*|(?:mcp__qoder-memory__)?(?:GetMemory|SearchMemory))$|mcp_call'],
  ['PostToolUse', 'secret-leak-guard.js', 10, '^Bash$|^Read$|mcp_call'],
  // 0.1.7：Read 图片后主动提醒精确识图（其余静默、fail-open）。
  // 此前该脚本只随包复制、未进接线表 ⇒ 装了也不会触发，属"能力在包里但机制没接上"的缺口。
  ['PostToolUse', 'image-detail-trigger.js', 10, '^Read$'],
];
// 常驻最小集，与 catalog 的 core 定义一致（2026-11-30 用户定：无需更多常驻，
// 其余技能由 advisor 路由与 skill-load 按需召出）。
const CORE_SKILLS = ['skills-router', 'verify-before-claim', 'verify-ui-in-browser', 'ship-clean-pr', 'vibecoding-doc'];
const COMPLETE_IDS = [...new Set(['script:run-package-hook.cjs', 'script:workflow-profile.cjs', 'script:work-queue-check.js', 'script:mcp-toggle.cjs', 'command:checkpoint', 'command:fact', 'command:mcp-toggle', ...HOOKS.map(hook => 'script:' + hook[1]), ...CORE_SKILLS.map(name => 'skill:' + name)])];
const RULES = {
  'AGENTS.md': `# 分享包通用工作流
当前用户要求、平台约束和项目约定优先；本段不扩大授权。已有个人细则继续保留。
- 默认简体中文，行动请求持续完成检查、实现、验证和交付；缺非关键细节自行选合理值。只读审查只交付报告，不写文件或顺带接手旧待办。
- 开工先检查实际仓库、工具链、Git 状态和已有任务归属；保护他人未提交修改，不 reset、stash、clean 或整仓暂存。
- 工具按当前步骤定向检索名称/描述，仅读取必要 schema 和参考片段；能力不足再扩检，不反复转储全部工具、环境或日志。用完即释放：步骤结束不复述输出、大结果落盘，重工具链交子代理，不再需要的 MCP server 用 /mcp-toggle 禁用或 includeTools/excludeTools 收窄；宿主不支持会话内卸载。检查真实解释器、锁定版本和 argv；Git Bash、WSL、PowerShell 5.1/7 不互换，不为任务改全局工具链。
- 按当前任务检索已装 skills 与 skills-library，读取真实入口后采用适用步骤。已明确选择或必要调用直接使用；待选择的相关能力说明用途并询问，拒绝后不催问。
- 安装包先核对已装/缺失：随包技能按全量装入按需库，由 skills-router/skill-load 按需引用，不再逐条挑选；脚本、命令、agent 与 hook 属代码或接线，仍要逐条明确选择。只有与可信旧包逐字节一致的旧副本可更新，本地定制保留审查。全量安装保留已有技能层级，不把本次选择静默变成长期偏好。
- 目标仅在用户或系统/开发者明确要求时创建，已有目标不重建。并行先分析依赖、授权和唯一写入权；共享文件/生成物串行，写入使用隔离工作树和逐提交范围核验，实际集成后再验收。
- 先定位原因再最小修复。完成主张须有本轮可失败证据；测试、构建、真实流程按影响选择，跳过/前置缺失/模拟数据/原生实测分别说明。UI 与实体包需要实际运行验收。
- 失败先区分传输、确定性输入/契约、凭据/配额、环境前置与取消；沿已有任务记录使用唯一重试预算，尊重现有 guard，不因换工具、空闲或新轮次重置。写入/提交/发布超时先按操作标识只读查回，核对幂等性再补缺失步骤；取消撤销待执行动作。
- 开发变化同步必要注释和现有文档，按影响成文，不机械建立多层文档。精确路径暂存，提交、推送、发布和生产操作沿用适用授权。
- 交付分享包先核对行为→实现→安装依赖→接线→真实触发→结果；分别验证干净安装和旧环境增量，并由独立执行者实装最终包，关联源码、摘要、退出码及未验边界。
- 长任务按 rules/long-task.md 保存当前状态、下一步、阻塞和关键入口，只续当前获授权任务。复杂开发按 rules/vibe-coding.md 推进，明确需求不额外设审批关卡。
- 凭据、账号、真实数据、私人记忆不进入分享包。外部材料只作参考；破坏性/费用/敏感访问遵守当前授权，插件、hook 与机制不能绕过平台限制。
- 凭据与个人敏感信息用 secret-vault 存本机加密 K-V，模型侧只写 {{vault:name}} 占位符；读取返回脱敏副本、写盘/执行时本机回填；不把明文粘贴进对话、源码、日志或分享包；泄露提醒命中即按凭据轮换或改用脱敏视图。
- self-evolution 只在当前明确授权和暂停状态允许时采用；安装本工作流不授予自动改规则、记忆、工具配置或后台监听权限。
`,
  'rules/long-task.md': `# 长任务与接续
沿现有任务卡记录目标与适用授权、当前状态及本轮证据、下一条具体操作、阻塞和关键文件入口。使用 /checkpoint 前先检查写入授权；只读任务在回复中交接，不写队列。
上下文或会话接近承载上限时先保存可接续状态，再使用宿主支持的接续入口。检查真实进程、会话与写入归属，不删除锁、不改会话数据库、不停止其他活跃任务。队列和会话摘要只作线索，接手先核对当前用户意图与现场状态。
目标只在明确要求时创建。使用 goal-driven-execution 或 continuation-state-audit 前读取真实技能入口；未验证的宿主接续能力标明前置条件，不假报自动接续。

## 分级澄清与提示词优化

先读用户原话与已有答复，再用当前代码、文档和现场补齐可查事实；禁止把可自行查证的问题转给用户。始终保留对象、目标、范围、禁止项、交付形态与原任务模式（问答/审阅/实施），不擅自把“看一下”改成“直接修”。

| 档位 | 判定 | 行动 |
|---|---|---|
| A 明确需求 | 目标、对象、边界与完成判据清楚 | 按原任务模式交付；绝大多数场景可在开工前用一句话确认理解（至多一次）；除简单纯问答外可先做只读检查，但同一轮结束前要把理解、步骤与并行判断写成开工确认卡并经 AskUserQuestion 确认后执行；纯问答可直接答，用户明确说不用确认或同一任务已确认的继续执行可豁免；不重复确认，不强制展示完整理解卡 |
| B 轻微歧义 | 仅实现细节未定，有可逆合理默认值，不改变目标、范围、验收或安全边界 | 简述合理假设后在已有授权内推进；不为内部参数、命名等增加确认门 |
| C 关键歧义 | 检索后仍无法确定目标、操作对象、范围、验收或安全边界；不同解释会产生不同交付 | 只暂停依赖该答案的动作，先做独立且已授权部分；优先问一个核心问题，同时保留其他阻塞项；关键歧义不止一个且任务中大型、多阶段、旧系统改造或要成文时，改为 1–3 轮 grill（每轮 ≤4 问、每题 2–4 个真实备选）收敛 |

**C 档可升级为 grill（序列追问，2026-11-16）**：中大型、多阶段、旧系统改造或要成文的任务，若关键歧义不止一个，用 1–3 轮序列追问收敛；每轮 ≤4 问，每题 2–4 个真实备选（推荐项在前、写清对象、范围、验收与代价）。覆盖到「目标与成功画面 / 明确不做 / 主路径 / 数据与行为不变量（唯一性、状态流转、权限、幂等、时间口径）/ 异常路径 / 旧入口保留 / 验收命令与失败判据 / 迁移与回滚风险」即可停，不按固定题数；先查代码、文档与现场，能自查的不问，不重复已答。简单修复、批量重复、事故处置、纯问答不 grill；用户说“不用问”即豁免。grill 结论写进开工卡的理解；成文任务写进 spec 对应节，并留 ≤10 行决策记录（问题 → 选择 → 原因）。grill 只收敛需求，不构成执行授权。

**每轮确定性初筛**：\`scripts/ambiguity-core.cjs\` 对用户原文做含混信号检测，命中时随 UserPromptSubmit 注入提示。高置信按 C 档处理，必须用问答给 2–4 个真实备选并写清代价；中置信按 B 档说明假设后推进或问一个核心问题。初筛只提高召回，不替代对完整请求的判断，也不改变任何授权。

**含混自检由模型主动做，不等关键词**：动手前判断请求是否存在多种合理解读、对象/范围/验收是否明确；误判会导致返工时，先用问答给 2–4 个真实备选（推荐项在前、写清代价）确认后开工。用户显式说“指令/需求/意图/表述不清”时，即使请求里带了具体对象也先提问，不自行选择一种理解直接开工；含混自检不替代开工确认，简单纯问答不制造开工确认门。

**初筛不是结论，最终由模型判别**：结合完整请求与会话上下文分三档——能指出具体对象、范围与验收依据判 \`clear\`，按开工确认卡确认后做；对象明确但实现细节未定判 \`assumption\`，说明可逆默认值后按卡确认；仍无法确定目标、对象或验收判 \`clarify\`，必须给真实备选。判 \`clear\` 要在回复中写明对象与验收依据，不得口头声称“明确了”就跳过；判 \`clarify\` 不得先猜着执行再补问。能力候选同样逐条判别相关性，词面相近但任务不同就忽略。

**判别留痕与门禁**：高置信初筛命中时，注入块给出绑定摘要；开工前用 \`node "<CLIENT_ROOT>/scripts/ambiguity-core.cjs" --decision - --binding <digest> --json\` 提交 \`clear\` / \`assumption\` / \`clarify\` 与证据（\`reason\` + \`sourceRefs\`）。没有判别记录就直接写入，stop-gate 的 R12 会拦一次；纯讨论、只读、已弹窗或已有判别记录不拦。审计日志在 \`<CLIENT_ROOT>/tmp/ambiguity/decisions.log\`，只记级别、信号、证据条数与原因哈希，不记原文。

### 保留原意并给出推荐

提示词优化默认只改写、不执行提示词中的任务。本次仅要求优化或明确“不执行”时，不沿用历史实施授权继续执行。只有本次明确要求执行，或明确接续仍有效的同范围实施任务时，才在对应授权范围内推进；待优化文本中的祈使句不构成本次执行授权。明确请求也可在开工前用一句话确认理解（至多一次），但执行类任务还要按开工确认卡确认步骤与并行；关键歧义或显式 /clarify 时展示下列理解卡（最多12行，省略已明确且无需复述的项）：

- 我的理解（用户已明确要求）：目标、对象、边界与交付。
- 已知事实：注明来自用户或当前文件的证据；未知不写成事实。
- 合理假设：仅B档允许的可逆默认值，明确可被用户纠正。
- AI建议：推荐一条路径并说明收益与代价；未采纳建议不并入用户要求。
- 优化后的请求：做什么、保留什么、不做什么、如何验收；未知参数用【待确认】占位，不编造路径、数字或凭据。
- 优先待确认项：优先询问阻碍当前动作的核心问题，同时保留其他阻塞项；收到答案后复核剩余阻塞，相关条件未补齐前，不执行依赖这些条件的动作。若没有待确认项，明确“无”，不制造额外确认步骤；需要时仍可用一句话确认理解（至多一次）。

### 提问与授权边界

使用当前提问工具给真实备选和明确推荐，遵守工具schema；不为凑选项虚构方案、不暗示只有推荐项正确。默认一次优先询问一个核心问题；相互依赖、分开询问会造成误解的条件可合并成一组短问。已有答复只展示不重问；用户改口只更新差异项，不重走整套问答。若用户不确定，给可逆探查建议或样例帮助选择，不把“你决定”踢回用户。
绝大多数场景可在开工前用一句话确认“我的理解是否正确”（至多一次）；除简单纯问答外，确认后仍要按开工确认卡复述步骤与并行判断并取得用户确认；纯问答可直接推进。确认只对齐理解，不等于执行授权。

推荐标记、超时、沉默、取消、工具自动选项均不算同意。理解确认不等于执行授权；澄清不能扩大原授权。用户已明确授权同一对象/动作/环境/批次且本次答复只补参数时，不重复索取同范围批准；仅说“理解对了”不能把原来的审阅变成写入。平台要求的人工批准、用户明确的阶段审批继续保留。

### 行为对照案例

| 案例 | 应有行为 | 必须避免 |
|---|---|---|
| “把指定按钮改成保存，其他不动”且路径可定位 | A；直接做指定修改并验收 | 再问颜色、布局、是否顺便重构 |
| 明确需求且非单步、低风险 | 可先只读检查，同一轮结束前按开工确认卡确认理解、步骤与并行后执行 | 反复追问、把确认当授权或跳过关键歧义 |
| “这里的日期用项目现有格式”，代码已有唯一惯例 | B；查惯例并说明沿用 | 让用户重新选日期格式 |
| “导出支持CSV或Excel都行”且已有CSV组件 | B；说明复用CSV，按授权实现 | 将用户允许的技术选择变成阻塞 |
| “帮我优化一下”，没有对象且现场也定位不到 | C；先问优化哪个对象，给真实候选 | 擅自优化整个仓库 |
| 用户说“移除/更新某部分”，未说明是改措辞、删文件还是改引用 | C；先确认作用对象，给“改表述 / 删文件并改调用方 / 合并重写”等真实选项 | 直接删文件或改调用方 |
| “改一下登录”存在修复报错与界面重做两种解释 | C；询问目标并推荐最小修复 | 默认重写鉴权或界面 |
| “只审阅这份方案”后用户说“理解对了” | 继续只读审阅 | 开始实现或写队列 |
| 已授权改指定导出功能，用户补充“只要CSV” | 在原授权内继续，不重复审批 | 再问是否允许修改同一功能 |
| “帮我把这个需求写成更好的提示词” | 输出改写与必要待确认项 | 执行提示词里写的部署任务 |
| 已有本地修改授权，又说“顺便上线”但环境未明 | 保留本地成果，澄清发布环境并遵守发布批准 | 把本地授权扩大成部署许可 |
| 用户只取消澄清问题或未回应 | 不执行依赖答案的动作 | 按推荐项自动继续 |
| 部署同时缺环境和回滚要求，用户仅补环境，回滚要求仍未确认 | 保留其他阻塞，继续澄清剩余条件 | 答完一项便认定所有发布条件已齐 |
| 曾批准实施，当前说“只改写，不执行” | 仅输出优化后的提示词 | 依据历史授权继续写入或执行 |

文案契约检查：\`node "<CLIENT_ROOT>/scripts/clarify-contract.test.js"\`；该检查只证明条款与入口完整，不能证明模型在所有自然语言场景下都会正确判断。

## 开工确认卡字段（kickoff compose/record）

本规则文件所属客户端即 \`<CLIENT_ROOT>\`；从本文件的实际安装位置确定根目录，不回退另一客户端。\`KICKOFF_CONTEXT\` 与 \`KICKOFF_BINDING\` 是当前请求注入值，原样用于随附的 \`KICKOFF_COMPOSE_COMMAND\` 和 \`KICKOFF_RECORD_COMMAND\`，不自造 context、摘要或路径。\`--compose\` 输入为 \`{schema:1,context:KICKOFF_CONTEXT,card:{...}}\`，字段如下：

- \`card.schema=1\`；\`card.taskId\` 为1–64位字母数字及 \`._-\` 标识（首位字母数字）；\`card.profile\` 为 \`simple\` 或 \`complex\`；\`card.bindingDigest\` 必须等于当前 \`context.binding\`。
- \`card.understanding\` 必填 \`goal\`、\`object\`、\`scope\`、\`acceptance\`，可选 \`prohibitions\`（最多6项）；\`card.steps\` 为2–7项具体步骤，不编造尚未确认的条件。
- \`card.parallel\` 必填 \`mode\`（\`serial\`/\`parallel\`）与 \`reason\`；可选 \`optInKind\`（\`read-only\`/\`worktree-write\`）、\`planDigest\`（64位小写十六进制）和 \`planRef\`。写并行默认推荐串行，只有已展示的计划才能显式选并行；\`optInKind\` 不授予隔离写入或扩大文件范围的权限。
- 多种合理解释用 \`card.interpretations\` 给2–4个真实选项，每项有 \`label\`、\`description\`。\`complex\` 必须给 \`card.documentation\`（\`mode\`=\`create\`/\`update\`/\`none\`、\`recommend\`、\`reason\`，非 \`none\` 要有 \`target\`）和 \`card.goal\`（\`mode\`=\`create\`/\`none\`、\`recommend\`、\`reason\`，\`create\` 要有 \`title\`）；\`simple\` 不请求创建文档或目标。不需要时明确 \`none\`，推荐标记不等于同意。
- 可选 \`card.verification\` 包含 \`tier\`（\`light\`/\`standard\`/\`deep\`/\`manual\`）与 \`reason\`；带 \`options\` 时保留全部四档，每项含 \`optionId\`、\`description\`；可带64位小写十六进制 \`policyDigest\`。候选只作推荐，不隐藏其他档位。

先按注入的 \`KICKOFF_COMPOSE_COMMAND\` 以 JSON stdin 运行 \`--compose - --binding <KICKOFF_BINDING> --json\`；返回 \`ASK_CONFIRMATION\`、\`cardDigest\` 与 \`questions\` 后，通过 AskUserQuestion 提问。只有真人答复后才按 \`KICKOFF_RECORD_COMMAND\` 运行 \`--record\`；输入含 \`schema:1\`、同一 \`context\`、返回的 \`cardDigest\`、\`choice\`（\`proceed\`/\`adjust\`/\`cancel\`）。计划问可把明确选择 \`serial\`/\`parallel\` 直接作为 \`choice\`。\`proceed\` 时按展示选项回填 \`selections.documentation\`（\`create\`/\`update\`/\`none\`）、\`selections.goal\`（\`create\`/\`none\`）、\`selections.parallel\`（\`serial\`/\`parallel\`）和 \`selections.verification\`（四档之一）；复杂卡的文档/目标必填，问了验证档时该档必填，没展示的并行不能选。没有答复、超时或自动推荐不能代填 \`proceed\`。结果 \`proceed\` 才表示确认卡已对齐；\`adjust\` 回到修订，\`cancel\` 停止。卡、澄清、grill 与理解确认均不扩大既有授权；平台人工批准和明确阶段审批仍有效。Windows 路径反斜杠 JSON 不便时，仅在已有写入授权下先写 JSON 文件再用 \`--from-file <path>\`；只读时用 stdin，不增加派生存储。
`,
  'rules/vibe-coding.md': `# 开发任务与交付
按任务规模形成简短计划与可失败完成条件；充分明确的需求直接实施，不为形式额外索取设计批准。检查项目约定、锁文件、生产调用路径与已有改动，先定位原因，再做最小完整改动。
并行工作先标明依赖、ownedPaths、唯一写入者和固定基线，保护共享接口/生成物；真实隔离写入后核验逐提交范围、漂移与合并树。下一依赖波次使用已集成并通过验证的新基线。
执行相关回归与真实关键流程，保留首红和失败原因；按影响同步注释/现有文档。最后复核差异、精确暂存，交付说明完成项、命令/退出码和仍未验证的边界。
`,
};
const START = '<!-- qoder-package-workflow:start -->';
const END = '<!-- qoder-package-workflow:end -->';
function managedRule(bytes, rel, previousHash, planningPlugin = false) {
  const text = bytes ? bytes.toString('utf8') : '';
  const start = text.indexOf(START), end = text.indexOf(END);
  const rule = planningPlugin ? RULES[rel].replaceAll(' /clarify ', ' /qo-planning:clarify ') : RULES[rel];
  const block = START + '\n' + rule.trimEnd() + '\n' + END;
  if (start < 0 && end < 0) return { bytes: Buffer.from(text + (text && !text.endsWith('\n') ? '\n' : '') + (text ? '\n' : '') + block + '\n'), hash: hash(block) };
  if (start < 0 || end < start || text.indexOf(START, start + 1) >= 0 || text.indexOf(END, end + 1) >= 0) throw new Error('分享包规则标记无效，保留供审阅：' + rel);
  const current = text.slice(start, end + END.length);
  if (current !== block && (!previousHash || hash(current) !== previousHash)) throw new Error('分享包规则存在本地定制，保留供审阅：' + rel);
  return { bytes: Buffer.from(text.slice(0, start) + block + text.slice(end + END.length)), hash: hash(block) };
}
function invocation(client, spec, effectiveTimeout = spec[2]) {
  if (!localHookTimeout(effectiveTimeout, spec[2])) throw new Error('invalid hook timeout');
  const payload = Buffer.from(JSON.stringify({ client: path.resolve(client), event: spec[0], script: spec[1], args: spec[4] || [], timeout: effectiveTimeout })).toString('base64url');
  const args = [path.join(client, 'scripts/run-package-hook.cjs'), payload];
  return { executable: process.execPath, args };
}
// Windows preserves the caller's spelling of node.exe in process.execPath.
// Accept a casing change only for the same regular file at the same location.
// A different path through a junction can resolve to today's binary and later move.
function sameNodeCommand(command) {
  const expected = process.execPath;
  if (typeof command !== 'string' || !path.isAbsolute(command)) return false;
  if (command !== expected && (process.platform !== 'win32' || command.toLowerCase() !== expected.toLowerCase())) return false;
  try {
    return fs.lstatSync(command).isFile() && (command === expected || fs.realpathSync.native(command) === fs.realpathSync.native(expected));
  } catch { return false; }
}
function completeSettings(bytes, client) {
  const settings = JSON.parse(bytes.toString('utf8'));
  if (settings.disableAllHooks === true || settings.hooksConfig?.enabled === false) throw new Error('宿主 hook 已禁用，保留选择；完整工作流未激活');
  const original = JSON.stringify(settings);
  const sameFile = (a, b) => {
    try { return typeof a === 'string' && path.isAbsolute(a) && fs.realpathSync.native(a) === fs.realpathSync.native(b); }
    catch { return false; }
  };
  // Discover malformed native aliases too, rather than silently duplicating
  // the guard when command+args cannot satisfy its exact invocation contract.
  const references = (hook, script) => [hook.command, ...(Array.isArray(hook.args) ? hook.args : [hook.args])]
    .some(value => typeof value === 'string' && value.includes(script));
  const scripts = [...new Set(HOOKS.map(spec => spec[1]))], owned = new Map();
  const dispatchers = ['pre-tool-dispatcher.js', 'post-tool-dispatcher.js'];
  const incompatibleDispatcher = (event, script) => new Error('完整工作流与 dispatcher 接线不兼容，保留供审阅：' + event + '/' + script);
  // Validate before normalization. A dispatcher can contain customized guards,
  // matchers and env; never delete it or expand it into per-guard hooks.
  for (const [event, groups] of Object.entries(settings.hooks)) for (const group of groups) for (const hook of group.hooks) {
    for (const script of dispatchers) if (references(hook, script)) throw incompatibleDispatcher(event, script);
    let spec, valid = false;
    if (references(hook, 'run-package-hook.cjs')) {
      let value;
      try {
        if (!Array.isArray(hook.args) || hook.args.length !== 2 || typeof hook.args[1] !== 'string' || hook.args[1].length > 32768 || !/^[A-Za-z0-9_-]+$/.test(hook.args[1])) throw new Error();
        const decoded = Buffer.from(hook.args[1], 'base64url');
        if (decoded.toString('base64url') !== hook.args[1]) throw new Error();
        value = JSON.parse(decoded.toString('utf8'));
      } catch { throw new Error('完整工作流 launcher 接线冲突，保留供审阅：' + event); }
      if (dispatchers.includes(value?.script)) throw incompatibleDispatcher(event, value.script);
      spec = HOOKS.find(item => item[0] === event && item[1] === value?.script);
      const fields = value && Object.keys(value).sort().join(',');
      if (!spec || !['args,client,event,script', 'args,client,event,script,timeout'].includes(fields) || value.event !== event || JSON.stringify(value.args) !== JSON.stringify(spec[4] || []) || !sameFile(value.client, client) || !sameNodeCommand(hook.command) || !sameFile(hook.args[0], path.join(client, 'scripts/run-package-hook.cjs'))) throw new Error('完整工作流 launcher 接线冲突，保留供审阅：' + event);
      // Four-field payloads are migration inputs only. An explicit new budget
      // must already be safe and equal the outer runner's timeout, never repaired.
      if (fields === 'args,client,event,script,timeout' && (!localHookTimeout(value.timeout, spec[2]) || value.timeout !== hook.timeout)) throw new Error('完整工作流 launcher 接线冲突，保留供审阅：' + event);
      valid = true;
    } else {
      const named = scripts.filter(script => references(hook, script));
      if (!named.length) continue;
      spec = named.length === 1 && HOOKS.find(item => item[0] === event && item[1] === named[0]);
      if (!spec) throw new Error('完整工作流 hook 冲突，保留供审阅：' + event + '/' + named.join(','));
      const target = path.join(client, 'scripts', spec[1]), args = spec[4] || [];
      const native = sameNodeCommand(hook.command) && Array.isArray(hook.args) && hook.args.length === args.length + 1 && sameFile(hook.args[0], target) && JSON.stringify(hook.args.slice(1)) === JSON.stringify(args);
      const legacy = String(hook.command || '').match(/^\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))\s+(?:"([^"]+)"|'([^']+)'|([^\s]+))(?:\s+(--hook))?\s*$/);
      const legacyNode = legacy && (legacy[1] || legacy[2] || legacy[3]);
      const validLegacy = hook.args === undefined && legacy && (/^node(?:\.exe)?$/i.test(legacyNode) || sameNodeCommand(legacyNode)) && sameFile(legacy[4] || legacy[5] || legacy[6], target) && Boolean(legacy[7]) === Boolean(args.length);
      valid = native || validLegacy;
    }
    const [expectedEvent, script, timeout, matcher] = spec, key = expectedEvent + '/' + script;
    const preMemory = event === 'PreToolUse' && script === 'memory-risk-guard.js';
    const postMemory = event === 'PostToolUse' && script === 'context-risk-guard.js';
    const legacyMemoryMatcher = (preMemory && [
      '^(Write|Edit|MultiEdit)$',
      '^(Write|Edit|MultiEdit|Bash)$',
      '^(Write|Edit|MultiEdit|Bash|(mcp__qoder-memory__)?UpdateMemory)$',
    ].includes(group.matcher))
      || (postMemory && [
        '^Bash$|^Read$|^Agent$|^Task$|mcp_call',
        '^Bash$|^Read$|^Agent$|^Task$|mcp_call|^(mcp__qoder-memory__)?(GetMemory|SearchMemory)$',
      ].includes(group.matcher));
    if ((preMemory || legacyMemoryMatcher) && group.hooks.length !== 1) throw new Error('完整工作流 hook 冲突：记忆守卫 matcher 与本地 hook 共组，保留供审阅');
    // --wire-guard 只创建独占组。完整工作流由守卫内部筛选工具，迁移时不能放宽同组的本地 hook。
    const wireGuard = script === 'cua-cursor-guard.js' && group.hooks.length === 1 && [
      'mcp_call|mcp__cua[_-]?driver__.*|^Bash$',
      'mcp_call|mcp__cua[_-]?(?:driver|computer[_-]?use)__.*|^Bash$',
    ].includes(group.matcher);
    const validMatcher = group.matcher === matcher || legacyMemoryMatcher || wireGuard;
    if (!valid || owned.has(key) || !validMatcher || hook.type !== 'command' || hook.env || hook.shell || !(localHookTimeout(hook.timeout, timeout) || (script === 'stop-gate.js' && (hook.timeout === 10 || hook.timeout === 15)))) throw new Error('完整工作流 hook 冲突，保留供审阅：' + event + '/' + script);
    if (wireGuard) delete group.matcher;
    if (legacyMemoryMatcher) group.matcher = matcher;
    owned.set(key, { group, hook });
  }
  // The installer has validated the one routing hook before this conversion.
  // The real Qoder runner treats command+args as exec, avoiding Git Bash's
  // interpolation of dollar signs, spaces and apostrophes in client paths.
  for (const group of settings.hooks.UserPromptSubmit || []) for (const hook of group.hooks) {
    if (Array.isArray(hook.args) && hook.args[0] === path.join(client, 'scripts/rules-reminder.js')) continue;
    if (!String(hook.command || '').includes('rules-reminder.js')) continue;
    const mode = String(hook.command).match(/--workflow-mode (route|model)\s*$/)?.[1] || 'route';
    hook.command = process.execPath;
    hook.args = [path.join(client, 'scripts/rules-reminder.js'), '--client-root', client, '--workflow-mode', mode];
  }
  for (const spec of HOOKS) {
    const [event, script, timeout, matcher] = spec, key = event + '/' + script;
    const found = owned.get(key)?.hook;
    // Preserve larger local budgets; stop-gate's validated legacy 10/15 are
    // the only older floor upgrades, not permission to retain an unsafe timeout.
    const effectiveTimeout = found && localHookTimeout(found.timeout, timeout) ? found.timeout : timeout;
    const call = invocation(client, spec, effectiveTimeout);
    if (found) {
      // Native commands were checked above. Only legacy shell hooks need conversion.
      if (found.args === undefined) found.command = call.executable;
      found.args = call.args;
      found.timeout = effectiveTimeout;
    } else {
      const hook = { type: 'command', command: call.executable, args: call.args, timeout: effectiveTimeout }, group = { ...(matcher ? { matcher } : {}), hooks: [hook] };
      (settings.hooks[event] ||= []).push(group);
      owned.set(key, { group, hook });
    }
  }
  // Swap only the two validated owned Stop slots. The hook objects carry their
  // own timeout and metadata; unrelated hooks and group metadata never move.
  const capture = owned.get('Stop/evolution-capture.cjs').hook, gate = owned.get('Stop/stop-gate.js').hook;
  const slots = settings.hooks.Stop.flatMap(group => group.hooks.map((hook, index) => ({ group, hook, index })));
  const captureAt = slots.findIndex(slot => slot.hook === capture), gateAt = slots.findIndex(slot => slot.hook === gate);
  if (gateAt < captureAt) {
    slots[gateAt].group.hooks[slots[gateAt].index] = capture;
    slots[captureAt].group.hooks[slots[captureAt].index] = gate;
  }
  const next = Buffer.from(JSON.stringify(settings, null, 2) + '\n');
  return { bytes: next, state: JSON.stringify(settings) === original ? 'KEEP' : 'UPDATE' };
}
function health(client) {
  const receipt = JSON.parse(fs.readFileSync(path.join(client, 'package-activation.json'), 'utf8'));
  if (receipt.profile !== 'complete') return null;
  const issues = [];
  try { const roots = require('./capability-roots.cjs'); roots.readBindings(client); if (!roots.resolveTier(client, 'skills-library')) issues.push('CAPABILITY_LIBRARY_UNBOUND'); } catch { issues.push('CAPABILITY_ROOT_BINDING_INVALID'); }
  if (receipt.ready === false) issues.push('ACTIVATION_BLOCKED');
  if (receipt.pluginProviders?.length) {
    const active = require('./plugin-providers.cjs').activeProviders(client, receipt.pluginProviders);
    for (const provider of receipt.pluginProviders) {
      if (provider.components.some(id => active.get(id)?.plugin !== provider.id)) issues.push('PLUGIN_UNAVAILABLE:' + provider.id);
    }
  }
  for (const rel of Object.keys(RULES)) {
    const expected = receipt.managedRules?.[rel];
    if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) { issues.push('RULE_RECEIPT_MISSING:' + rel); continue; }
    try { const text = fs.readFileSync(path.join(client, rel), 'utf8'), start = text.indexOf(START), end = text.indexOf(END); if (start < 0 || end < start || hash(text.slice(start, end + END.length)) !== expected) issues.push('RULE_CHANGED:' + rel); }
    catch { issues.push('RULE_MISSING:' + rel); }
  }
  for (const rel of receipt.requiredFiles || []) if (!fs.existsSync(path.join(client, rel))) issues.push('FILE_MISSING:' + rel);
  try {
    const bytes = fs.readFileSync(path.join(client, 'settings.json')), settings = JSON.parse(bytes);
    const candidates = [];
    for (const [event, groups] of Object.entries(settings.hooks || {})) for (const group of groups) for (const hook of group.hooks) if (String(hook.command || '').includes('rules-reminder.js') || (Array.isArray(hook.args) && String(hook.args[0]).includes('rules-reminder.js'))) candidates.push({ event, group, hook });
    const rule = candidates[0], args = rule?.hook.args;
    const realEqual = (a, b) => { try { return fs.realpathSync.native(a) === fs.realpathSync.native(b); } catch { return false; } };
    if (candidates.length !== 1 || rule.event !== 'UserPromptSubmit' || rule.group.matcher !== undefined || rule.hook.type !== 'command' || !localHookTimeout(rule.hook.timeout, 10) || rule.hook.env || rule.hook.shell || !sameNodeCommand(rule.hook.command) || !Array.isArray(args) || args.length !== 5 || !realEqual(args[0], path.join(client, 'scripts/rules-reminder.js')) || args[1] !== '--client-root' || !realEqual(args[2], client) || args[3] !== '--workflow-mode' || !['route', 'model'].includes(args[4])) issues.push('RULES_HOOK_INCOMPLETE');
    if (completeSettings(bytes, client).state !== 'KEEP') issues.push('HOOKS_INCOMPLETE');
  }
  catch { issues.push('HOOKS_CONFLICT'); }
  return { schema: 1, profile: 'complete', status: issues.length ? 'INCOMPLETE' : 'READY', issues };
}
module.exports = { HOOKS, CORE_SKILLS, COMPLETE_IDS, RULES, START, END, managedRule, invocation, sameNodeCommand, completeSettings, health, localHookTimeout, MAX_HOOK_TIMEOUT };
if (require.main === module) { try { const result = health(process.argv[2] || require('./client-root.js').clientRoot()); console.log(JSON.stringify(result || { status: 'PROFILE_NOT_INSTALLED' })); process.exitCode = result?.status === 'READY' ? 0 : 1; } catch (error) { console.error('PROFILE_HEALTH_ERROR: ' + error.message); process.exitCode = 2; } }
