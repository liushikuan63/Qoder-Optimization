# 本地证据日志与回退

从当前客户端目录（Qoder 为 `~/.qoder`，Qoder CN 为 `~/.qoder-cn`）的 `skills-library/self-evolution/scripts` 或 `skills/self-evolution/scripts` 启动 `evolution.js`。默认读写调用端的 `evolution/`，暂停、记录、撤回和复盘各自独立。两端共用技能目录时，从客户端根目录使用完整相对路径，如 `node skills-library/self-evolution/scripts/evolution.js status`，避免切进共享目录后丢失入口归属。

`--root <日志目录>` 优先级最高，其次是 `QODER_HOME` 指定的客户端目录，再按已装入口识别客户端。自定义安装目录通过 `package-activation.json` 识别。从独立源码或解压包调用时沿用旧选端逻辑，只有 CN 则选择 CN，两端并存则选择 Qoder。脚本仅依赖 Node.js 内置模块，在本地处理证据。

## 查看与开关

```bash
node evolution.js status
node evolution.js pause
node evolution.js resume
```

状态为暂停时停止自动写入。只有当前用户明确要求纠正/撤销等维护，才在相应 `record`、`checkpoint`、`commit` 命令使用 `--user-requested`，并在输入或验证说明中引用该请求。这个参数表达调用原因，不提供新的授权。

`status` 返回的是有限摘要；需要旧主题时定向读取 `records/` 中对应 JSON，勿把整个历史塞入上下文。汇总数字只用于定位证据；仍须检查反例、来源、时间和范围。

## 同题对照复盘

方法参考 [Harness²](https://github.com/google-research/harness2/tree/6868817518876de8fd170c6a8354daca273b6191) 的 Propose–Probe–Compose 和同域经验复用。运行以下命令前，进入当前端的脚本目录。

以下为格式示例。每个证据标识指向本地可复核的独立运行。标签以中英文或数字开头，至多 48 字符，另可用点、短横线和下划线，禁用连续点。避免放入原文、密钥、路径和日志。旧日志的主题、范围和任务号若不符合标签格式，对应字段用 `ref-` 加原字符串 UTF-8 SHA-256 的前 12 个小写十六进制字符。

```json
{
  "version": 1, "scope": "repo", "cue": "routing",
  "baseline": {"task":"t1","suite":"s1","evidence":"r0","checks":{"hit":"fail","control":"pass"}},
  "candidates": [
    {"id":"fix","kind":"domain","task":"t1","suite":"s1","evidence":"r1","checks":{"hit":"pass","control":"pass"}}
  ]
}
```

```powershell
Get-Content -Raw -Encoding UTF8 trial.json | node ./evolution.js compare
```

- `compare` 只读 UTF-8 标准输入，最大 32 KiB。暂停时停止，拒绝内嵌 `history`、重复键、不同任务或套件、缺漏检查项、重复证据。仅手动离线核对外部样本时直接运行同目录 `node compare-probes.cjs`，它只使用输入数据。正常退出 0，输入错误退出 2。
- 用 1 至 6 个 `general` 或 `domain` 候选，2 至 24 项检查，结果为 `pass`、`fail` 或 `unknown`。保持同一改动的 id 稳定。例中 `review-candidate` 建议复核 `fix`。若控制项退化，结果为 `keep-base`。
- `probe-composition` 要求在同一输入中追加 `composition`。使用候选的字段，将 `kind` 换为 `from` 数组，精确列出 `composeFrom` 返回的成员，另给组合 id 和实测证据。组合保住全部收益且无回归才返回 `review-composition`。
- 获准记录后，在下节的 `observation` 或 `correction` 中加入 `trial` 对象，填入对照输入。整条记录上限 16 KiB。真实本地验证要求 `verified=true`、`explicit=false`、`evidence.source=local-validation`，以及一致的主题、范围、任务号。用 `summary` 说明适用条件与取舍，在 `evidence.detail` 给出复核方式。工具重算 `selected`，人工仍须核对证据。对照记录不参与偏好晋升计数。
- 后续 `compare` 只在范围、主题、套件和操作 id 一致时复用。近 30 天选中项按异任务去重，`priorTasks` 仅作提示。最多取 64 行，旧回归和用户撤回优先保留并阻止该操作。用户明确撤回某个选中项时，用同主题同范围的 `rejection`，指定 `explicit=true`、`evidence.source=user` 和 `retract` 为原记录 id。未指定目标的明确用户否定作用于整个主题和范围。实际文件撤销仍按回退流程办理。

## Harness2 只读分析子命令

以下 5 个子命令均由同目录 `scripts/harness-evolve.cjs` 提供纯只读计算：**绝不创建 `evolution/` 目录或 `.lock` 锁文件**，经 `safePath` 严格拒绝符号链接，并遵循 `--root`、`QODER_HOME` 与调用端隔离规则。输入错误、路径为符号链接或受暂停约束时退出码为 2 且标准输出为空。

```bash
node evolution.js reflect [--root <dir>] < reflect.json
node evolution.js blind-select [--root <dir>] < candidates.json
node evolution.js recursion [--root <dir>] < recursion.json
node evolution.js surface-audit [--client] [--root <dir>]
node evolution.js library-index [--root <dir>] [--scope <s|all>] [--domain <d>] [--current-task <t>]
```

- `reflect`：读取标准输入 JSON（上限 32 KiB），受 `control.json` 暂停开关约束。按组件归因反思；多组件且未隔离（`changedComponentsCount > 1` 且 `isolated !== true`）的 `helped`/`hurt` 行自动降级为 `confounded`，缺乏隔离证据、字段不全或触发反泄漏（评判分值标记、凭据、提示注入）时返回 `NO_ENTRY`，防止污染经验库。
- `blind-select`：读取标准输入 JSON（上限 32 KiB），按 `SHA-1(task|k|mode)` 确定性生成匿名标签，自动过滤执行失败、未交付或控制项退化候选；无效选择回退至中性不可判分结果（`gradable: false`、`fallback: true`）。
- `recursion`：读取标准输入 JSON（上限 32 KiB），受 `control.json` 暂停开关约束。并行（`agg`/`parallel`）与串行（`seq`/`sequential`）均检查账本标识重复，隔离执行失败，排除保留基线的结果；串行漂移时建议 `restore-checkpoint`。可选的 `keptBase`、`fellBack`、`executionFailed`、`strictBudget` 须为布尔值，启用严格预算时 `ledger` 需有 `4k` 个 rollouts、`3k` 个 sessions。
- `surface-audit`：无 `--client` 时读取标准输入 JSON（上限 64 KiB）执行 `auditSurface`。加 `--client` 时对调用端做有界只读快照——读取 `AGENTS.md`、`rules/*.md`（最多 16 个）、`skills/*/SKILL.md`（最多 40 个）与 `settings.json`，按 Qoder 表面规格（`alwaysOn: ['AGENTS.md']`、`alwaysOnMax: 24000`、`skillDir: 'skills'`、`hooksFile: 'settings.json'`，事件白名单 `SessionStart`/`UserPromptSubmit`/`PreToolUse`/`PostToolUse`/`Stop`/`PreCompact`/`PostCompact`）输出规模统计（`census`）、未触发技能（`untriggeredSkills`）、反泄漏发现（`leakage`）与警告。
- `library-index`：只读扫描调用端 `records/*.json`，按 `--scope`（默认 `all`）、`--domain`（默认 `all`）与可选 `--current-task` 过滤，将已验证的本地对照/观察记录与显式用户撤回投影至 `buildLibraryIndex`；按时间线执行前缀因果 `retain`（排除当前及后续任务），用户撤回与历史回归一律挂起至 `suspendedEntries` 并生成确定性 `indexMarkdown`。
- 离线单模块自测：`node scripts/harness-evolve.cjs --selftest`（零文件写入、零网络调用）。

## 记录证据

例：以下是格式示例，只有真实发生同类用户要求时才能创建对应记录。

```json
{
  "type": "observation",
  "topic": "ci-evidence-first",
  "scope": "global",
  "summary": "用户明确要求先展示实际失败步骤再讨论原因；已有技能覆盖，复用原技能。",
  "evidence": {
    "task_id": "真实任务或任务卡标识",
    "session_id": "实际可用的会话标识；未知则省略此字段",
    "source": "user",
    "detail": "用户原意的最小必要摘要，不保存完整聊天。"
  },
  "explicit": true,
  "verified": false
}
```

```bash
node evolution.js record --input 'E:\path\work\evidence.json'
```

`type`：`observation`、`correction`、`capability-gap`、`rejection`。
`source`：`user`、`local-validation`、`memory`、`external`。`explicit=true` 只适用于用户来源。`verified` 表示确实做过验证，不是"认为正确"。不得复制本页示例充当真实学习记录。

范围可写 `global`、`project:D:\具体项目` 或清楚的技术栈范围。来自同一任务、主题和范围的多条记录不会增加独立任务数量。推断推广还需要真实跨会话证据；未知会话不能凑数。

## 对已有文件留快照

准备 checkpoint 输入：

```json
{
  "reason": "本次明确请求或已核实证据，以及拟解决的问题",
  "scope": "global",
  "paths": ["<home>\\.qoder\\AGENTS.md"]
}
```

```bash
node evolution.js checkpoint --input 'E:\path\work\change.json'
```

保存返回的变更 ID；再次确认文件与快照一致，再编辑和实际验证。不要批量重写所有全局文件。

```bash
node evolution.js commit --id '实际ID' --validation '实际执行的检查及结果'
```

工具允许对 `.qoder`、`.qoder-cn`（以及存在 `package-activation.json` 的自定义客户端根目录）下的 `AGENTS.md`、`settings.json`、`rules/*.md`、`skills/` 和 `skills-library/` 做本地快照与受保护回退；严格拒绝 `.system`、符号链接、`rules/` 下非 `.md` 文件、插件缓存、路径越界或其他任意目录。目录合法不等于具备修改授权，仍须遵循技能的行为边界。新文件先在任务工作目录验证，记录安装清单后创建；本工具的已有文件回退不负责卸载新增目录或撤销外部账户状态。

### 改 hooks 时的额外要求

hook 由两部分组成：当前客户端根目录 `scripts/` 下的脚本 + `settings.json` 的 `hooks` 接线。`settings.json` 在快照白名单内，**脚本目录不在**——所以脚本改动要用 `cp` 手动留备份（建议客户端根目录 `.backups/<日期>-<tag>/`），并靠版本控制 / 分享包回滚。

改完必须四件都做，缺一不算生效：

1. 脚本自测跑通：`node <脚本>.test.js` 或 `<脚本> --selftest`（含"该拦必拦 + 不该拦不许拦"的对照）；
2. **两侧** `settings.json` 都接线且逐条一致（只挂一侧即静默失效）：`node scripts/global-config-guard.js --check` 会报接线缺失、两侧不一致、以及**指向不存在的脚本**；
3. 若当前客户端已安装 `rules-weekly-audit.js`，纳入周检：`node scripts/rules-weekly-audit.js --no-fix` 零新增告警；规则版未必包含此可选维护脚本，先检查入口是否存在；
4. **新开一次会话**确认真的触发（心跳日志 / 门禁台账有记录）——"接线在"不等于"真的跑过"。

**只加严不放松**：不静默削弱或摘掉既有拦截；确要停用某条 hook，显式说明理由并留回退路径。hook 是 fail-open（非零退出码 / 超时默认放行），别当安全边界。

`checkpoint`/`commit` 的名称是本地日志动作，不是 Git commit，也不会提交或推送仓库。

## 回退与冲突

```bash
node evolution.js rollback --id '实际ID'
node evolution.js rollback --id '实际ID' --apply
```

先预览。`--apply` 只在全部文件仍匹配记录的修改后哈希时恢复；先保存现状，再逐文件写入。暂停期间也允许用户要求的回退。

若有其他会话改动，不强行恢复整文件。使用保存的修改前/后内容定位本次差异，创建新的 checkpoint，并合并撤销唯一可确认的区块；不能唯一识别就保留现状并说明具体冲突。用户明确要求维护时可用 `--user-requested`，不用恢复全部自动学习。

文件锁只协调使用此工具的调用；不控制其他编辑器。单文件替换为原子写入，多文件回退不是系统级事务；中途发现并发修改会停止并保存已恢复清单，按清单检查后续工作。

验证失败、尚未 commit 的 checkpoint 不能假装是成功变更。`commit` 仅记录修改后快照，不代表验证成功；可如实登记失败结果后做受保护回退，或根据本次明确差异恢复/修正。

## 双端隔离

从 Qoder 的 `~/.qoder` 或 Qoder CN 的 `~/.qoder-cn` 根目录执行下列命令。能力发现、载体预检、Stop 采集与门禁、跳过登记和候选扫描按调用端读取状态。两端共用 `scripts` 目录时仍分别保留 `evolution/` 与 `tmp/`。显式的 `--client-root`（支持该参数的命令）或 `QODER_HOME` 优先。用 `--report --json` 的 `inbox` 和候选扫描 `--json` 的 `root` 核对实际目录。

## 周期候选扫描（完整版选装）

```bash
node scripts/evolution-candidates.cjs --days 30            # 只打印摘要
node scripts/evolution-candidates.cjs --days 30 --json     # 完整 JSON
node scripts/evolution-candidates.cjs --days 30 --write    # 写 candidates/YYYY-MM-DD.{md,json}
node scripts/evolution-candidates.cjs --help
```

- 数据源四个：记忆 feedback（`metadata.type: feedback`）、Stop 门禁违规台账、`evolution/records/*.json`、`evolution/inbox.jsonl`（Stop hook `evolution-capture.cjs` 自动采集，含轮转归档 `inbox.archive-*.jsonl`）。任一源缺失只降级该源并写入 warnings，不中断。
- `--days` 作用于违规台账、records 与 inbox；feedback 没有统一时间字段，报告会标注。
- feedback 正文中的 UUID 只供定位；Stop 违规台账缺少独立 `task_id` 与范围证据，两者不直接形成全局晋升候选。补充有来源、范围和独立任务/会话的规范 records 后再核对；报告仍不授予实际写入权限。
- inbox 候选的晋升判据：长期要求/纠正需**同时**跨 ≥2 会话与 ≥2 工作目录才建议全局，否则只建议局部；能力缺口需 ≥2 会话或 ≥2 目录；单轮内重复失败（`occurrences` 再大）只算观察；助手自述的「已否证/验证结论」属技术经验，跨会话也只建议局部。`task` 以工作目录名为代理，**不等于独立任务**，每条候选都带这句核对提醒。
- inbox 轮转保留同秒产生的每份归档，重复证据重试时跳过轮转。报告仅将非空文本会话和目录计为独立来源，去除首尾空白后去重。inbox 摘录二次脱敏后才进报告，`verified` 一律 `false`，助手「验证结论」仍须复验。
- records 的空值/数组、无效或未来时间、不合法主题会被忽略并计入 warnings；非字符串任务/会话身份不作为独立证据。
- 退出码：0 正常（含无候选）；2 参数错误或输出目录不可写。
- 报告不复制记忆正文，只含文件名、描述摘要和关键词计数；覆盖检测是关键词初筛，不是晋升结论。
- 每条候选附带 Harness² 维度标注 `dimension`（`INV`＝流程/hook/脚本/能力缺口/重复失败；`DOM`＝领域技能/规则/偏好）与杠杆建议 `leverHint`（按成本从低到高优先：`skill > script > hook > always-on-rules`）。
- `--json` 与 Markdown 报告均含只读 `captureHealth` 区块：检查调用端 `evolution/control.json` 的 `enabled` 布尔合法性与 `tmp/evolution-capture/heartbeat.log` 末行（经脱敏）及修改时间；零写入、不自动修复损坏配置。
- 报告默认只读；`--write` 只写 `evolution/candidates/`，不写规则、技能、hook、MCP 或数据库。

### 采集链路存活取证（谁看住看门的人）

采集是每轮 Stop 触发的确定性机制，必须有独立通道确认它还活着；月度报告任务已内置以下只读检查：

```bash
tail -n 3 evolution/inbox.jsonl                        # 最近候选与 at 时间戳
tail -n 5 tmp/evolution-capture/heartbeat.log          # 最近一次 Stop 触发
node scripts/evolution-capture.cjs --report            # 只读汇总：byKind / 跨会话主题
cat evolution/control.json                             # enabled=false 即用户已暂停（正常）
```

- `sources.inbox.status=missing` 或 `records=0`：先核对两侧 `settings.json` 的 Stop 组是否同时含 `stop-gate.js` 与 `evolution-capture.cjs`、且 **capture 接在 gate 之前**（接反时 R19 看不到本轮候选，建议被拖到清理之后；周检会报"Stop 接线顺序颠倒"），再看心跳；只取证汇报，不静默补接线。
- `control.json` 的 `enabled` 非布尔＝配置非法，停下报告，**不重置、不改写**。
- 采集 hook 永远 `exit 0`（fail-open），不替代平台权限，也不会因为采集失败挡住收尾。
- 心跳里的 `pending=N` 表示本轮生成了 N 条待弹建议；`ASKED … pending=cleared` 表示本轮已就建议弹窗、状态已消费。只有 `CAPTURE … pending=0` 而用户抱怨"没弹窗"时，先看是不是重复证据、经验族、已拒绝主题或单次能力缺口（都不够格）。
- 心跳 `SKIP_READ_ONLY` 但本轮明明在实施：多半是**上下文压缩摘要**被当成了用户指令（摘要里引用了"只读预览"这类规则原文）。采集已按宿主的 `isCompactSummary` 标记排除摘要，并在尾窗取不到真实指令时按 `backtrackBytes`（默认 8MB）有界回溯；仍出现时先用 `--dry-run --transcript <真实转录>` 看 `scope`，再核对真实指令距文件末尾的字节数是否超了回溯上限。**不要靠放宽只读正则来"修"它**——真只读轮必须继续零采集。
- 心跳 `SKIP_NO_TRANSCRIPT`：**transcript 文件真不存在**（路径错 / 会话还没落盘）。核对 `transcript_path` 与 `projects/<项目目录>/<会话>.jsonl` 是否存在。
- 心跳 `SKIP_NO_USER_TEXT … parsed=N tail=… back=…`：文件在，但尾窗与有界回溯范围内都没有真实用户指令（全是工具回执 / 注入件 / 压缩摘要 / 后台通知）。这是诚实跳过，不是故障；不臆造指令、不拿摘要顶替。读数用来分辨"窗口太小"还是"真没有指令"。
- **运行中插话也算真实指令**：用户在 Agent 运行中插话的提示被宿主写成 `attachment.queued_command`（`commandMode:"prompt"`），**没有 `role=user` 条目**。识别器 `queuedUserTextOf` 在共享核 `evolution-signal-core.js` 里，采集与门禁都调它。排错要点：`commandMode:"task-notification"` 是后台通知不是指令（判据是 `commandMode`，不是 `<task-notification>` 前缀黑名单）；助手正文里引用的同形 JSON 不算（`message.role==='assistant'` 早退）。若怀疑漏读，用 `--dry-run --transcript <真实转录>` 看 `userTextLen` 是否 >0——**为 0 时后面所有 scope / 候选判据都是空转**。
- **指令与证据的窗口不对称**：指令可由 `backtrackBytes`（默认 8MB）回溯取到，但**证据（助手正文 / 失败工具）只从 `tailBytes`（默认 1MB）尾窗累积**。超长单轮里早期证据滑出尾窗 → 诚实 `NO_SIGNAL`（实测同一份 12MB 转录：1MB→0 候选、4MB→2 候选，`userTextLen` 恒 49）。要覆盖长单轮就调大 `evolution-capture.json` 的 `tailBytes`，别误判成识别缺陷。
- **宿主什么时候才派发 Stop**：正常交互轮会（实测当天 61 次真实 Stop，含一次完整调用采集并写心跳）；**目标连续续跑期间不产生回合边界事件**（实测 90 分钟零 Stop / 零 UserPromptSubmit，同期 PreToolUse 579 次）。所以"每轮收尾弹窗"在连续续跑里要等运行真正收尾才出现。取证口径：`stop-gate.js` 的 `diag()` 无条件写 `tmp/stop-gate/last-invocation.json`，它的 mtime 就是"最后一次被宿主调用"的硬证据；宿主日志里搜 `"hookEvent":"Stop"` 可数真实派发次数。
- 尾窗与回溯块都**按行边界切字节**（0x0A 不会出现在多字节 UTF-8 序列内部）。按固定字节切再用字符串拼，缝落在汉字中间时两侧各得一个 U+FFFD，而 `JSON.parse` 仍成功 → 关键词静默失配：偏好漏采、只读误判，心跳看起来却正常。`evolution-capture.test.js` 的 ⑯ 组把缝精确造在关键词内部（夹具按**对齐后**的窗口起点解析求填充长度），并带"改回字符串拼必红""尾窗不对齐必红"两条变异对照。
- 门禁侧同口径：`stop-gate.js` 的 `scanTranscript` 也排除 `isCompactSummary`（顶层与 `message` 两处标记都认）。否则摘要会把 `taskScope` 判成只读轮，R19 整轮静默失效——用户要求的收尾弹窗再也不弹。`stop-gate.test.js` 的 `compact-summary-accepted` 变异对照看住这条。
- **子代理正文（`isSidechain`）整条不算本轮**：采集与门禁都在读 transcript 时整条跳过（与 `continuity.cjs` 的 `selected()` 同口径），采集侧另有 recognizer 二层防御。否则子代理提示词会被当用户指令（含「只读」就整轮 `SKIP_READ_ONLY`），它的失败工具与笔记也会算到本轮名下。**诚实边界**：本会话真实转录 8810 行实测 `sidechainUser=0`（宿主把子代理提示词写在 `Agent` 工具入参里，不写成 user 条目），所以这是防御性对齐、不是已复现的现役缺陷；判据由合成夹具正例/负对照与「两层同时摘掉必红」的变异对照保证能失败。
- **失败签名同样脱敏**：`evidence.signature` 由 `failureSignature()` 生成，先 `redact()` 再把数字归一为 `#`。早期实现只归一数字，token / 内网地址 / URL 查询取值会原样进 inbox（`findSensitive` 命中 `CREDENTIAL`+`URL`）。已知边界：共享脱敏器先替换 IP/凭据再匹配 URL，URL 正则会在自己产物的 `]` 处截断，路径与参数**名**（不是取值）会残留——属 `parallel-context-redact.cjs` 既有行为，改动需单独授权。

## 收尾建议弹窗与拒绝登记（Stop 门禁 R19）

采集写候选，门禁负责"必须把建议交给用户拍板"。两者共用判据核 `evolution-signal-core.js`（`popupWorthy` / `isEvolutionAsk`），不各抄一份。

```bash
node scripts/evolution-capture.cjs --report                  # 只读汇总：byKind / 跨会话主题 / pending 会话数 / declined 主题数
node scripts/evolution-capture.cjs --report --json           # 同上，机器可读
node scripts/evolution-capture.cjs --dry-run --transcript <path> [--session <id>] [--cwd <dir>]
node scripts/evolution-capture.cjs --decline <主题> [--decline <另一个主题>]
```

- 待弹状态默认写入 `tmp/evolution-capture/pending-<会话前8位>.json`。同前缀会话按完整会话 ID 匹配，冲突时在扩展名前追加 `-<SHA256前16位>`。无 `session` 字段的旧建议仍可按原短名读取。每个会话最多 6 条、**24 小时过期**。合并时**本轮新候选优先**，旧项只填余位，同主题以新片段和新证据为准。
- `--dry-run` 输出 `writes: 0`、`askedEvolution` 与 `wouldPopup`。用实际 `--session` 和 `--cwd` 预演时，`candidates` 列识别结果，`wouldPopup` 按当前开关、范围、已弹卡、拒绝表、去重和本轮会话数预告新建议。
- 够格才弹：用户明确的长期偏好 / 明确沉淀 / 重复纠正一次即可；能力缺口、重复失败需 `occurrences ≥ 2` 或跨 ≥2 会话；助手 `已否证：`/`验证结论：` 经验族只进报告不弹窗；重复证据与已拒绝主题不再弹；**本轮已弹过建议卡就不再追加**（每轮最多问一次）。
- 门禁 `R19-evolution-suggestion-not-asked`：有未过期 pending 且本轮没弹过建议卡 → `decision: block`，reason 列出主题、证据次数、推荐载体与摘录。只读 / 仅交接 / 禁记忆的轮次放行。暂停或开关损坏时，旧 pending 也暂停弹窗，原有记录保留。
- 满足条件＝本轮调用过 `AskUserQuestion` 且卡面文本含「自进化 / 进化建议 / 沉淀 / 学到的」之一。**判据只用自进化专有词**：真实清理卡正文含「可清理候选 N 项」，早期判据里的「候选 / 载体 / 采纳」会把清理卡当成已问过建议 → R19 放行并清掉 pending，用户永远看不到建议（2026-11-12 第二轮对抗审查实测复现，负对照卡面已换成真实清理卡文本）。开工确认卡、临时文件清理卡**不算**。
- 三个真实选项：采纳并落到推荐载体（推荐）/ 改写后采纳 / 本轮跳过。**采纳才动载体**，且仍走 `carrier-preflight` → 备份 → 最小差异 → 实际验证 → `evolution.js record`；弹窗不是授权。
- 跳过登记用 `--decline <主题>` 写入 `evolution/suggestions-declined.json`，并从当前端所有待弹文件撤下对应主题（撤空即删文件）。成功时输出 `declined=N removed_from_pending=M total=K`。缺主题、写入失败或并发锁忙时退出 2，可用同一组主题重试。**只过滤弹窗，inbox 证据保留**，月报仍能看到。要恢复弹窗就手工删拒绝表里的对应主题。
- 兜底：R19 在 30 分钟滑动窗口内最多拦 2 次（整会话所有规则合计上限 3 次），超限写 `R19-…-SUPPRESSED` 台账后**可见放行**，不静默摘守卫；台账在 `tmp/stop-gate/violations.log`。
- 自测：`node scripts/evolution-capture.test.js`、`node scripts/stop-gate.test.js`、`node scripts/evolution-loop.test.js`（真实两个 hook 串跑的闭环，含"改坏采集→门禁放行"的可失败对照）。
