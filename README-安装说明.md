# Qoder-Optimization-0.4.7 安装说明

## 包内容与落点

| 内容 | 说明 | 放到哪 |
|---|---|---|
| `Qoder-AI编码通用规则.md` | 全局规则与纪律（分层机制 / 验证 / 交付 / 排查 / 文档 / 记忆等） | 摘录进 `~/.qoder/AGENTS.md` |
| `Qoder-个人规则生成提示词.md` | 让 AI 按你的环境生成个人规则的提示词 | 直接喂给 AI 使用 |
| `skills/` | 随包技能源码，每个子目录一份 `SKILL.md` | 全量更新会跳过已由插件接手的技能。其余技能沿用已有层级，新技能按清单进入常驻目录或按需库。只装基础能力时用 `--skills-scope base` |
| `agents/` | 全局子智能体（运行期真值核验 / 部署后真实验收） | 拷到 `~/.qoder/agents/`（用户级，官方机制） |
| `plugins/` | 按领域生成 Qoder 本地市场和独立插件 ZIP，另附第三方插件建议 | [选装指南](plugins/README-plugins.md) |
| `scripts/` | 技能与规则引用的脚本（办公文档 / wiki 校验 / 临时产物清理 / 规则强制层 hook / 同步与打包工具） | 主安装器按依赖闭包安装到 `~/.qoder/scripts/`；高级手动安装需自行核对依赖 |
| `mcp/` | MCP 配置示例（占位符版，无凭据） | 见 `mcp/README-mcp.md` |
| `hooks/` | **hooks 接线模板**（占位符版）+ 事件×脚本对照（脚本不接线不会自己跑） | 并入 `~/.qoder/settings.json` 的 `hooks`，见 `hooks/README-hooks.md` |
| `qoder-memory-export-*.tar.gz` | 通用脱敏记忆包，`rules-summary.md` 供逐条勾选 | 按提示词文档第 3 步隔离导入、人工审核和摘记 |

## 先核对能力，再安装和使用

自 v0.2.4 起，发布页的 `*-release-evidence.json` 记录源码提交、归档摘要和实际执行的 CI 门禁。单独下载的 ZIP 使用各自的 `.sha256` 校验。完整归档可用对应 Git 标签的 `node .github/release-evidence.js verify <下载目录>` 离线核对；桌面与 OCR 的实际运行结果不由归档校验推断。

安装器及技能升降级会同时维护机器索引 `skills-index.json` 和人读导航 `SKILLS.md`，两份派生文件随事务一起提交或回滚。合并清理只归档与主技能 `references/<旧技能>/` 完整树一致的旧目录（普通 UTF-8 文本仅归一 CRLF/LF）；本地自改、额外文件、缺副本或链接对象原样保留。安装器在重建索引前归档，恢复副本与位置记录在 `<客户端根>/.package-activation-*/transaction.json`，安装失败时一并恢复；并发新内容不覆盖，需按恢复记录核对。独立 `prune-merged-skills.cjs --apply` 使用 `.backups/merged-skills-*`（已绑定按需库归档到库内同卷 `.backups/`），执行后须自行重建索引。手动编辑技能后，运行 `node ~/.qoder/scripts/build-skills-index.cjs` 重建；加 `--check` 只检查导航是否过期，检索本身不写盘。

实验性上下文工具按需选择：`node scripts/install-package.cjs --yes --install script:context-governor.cjs`，再读已安装脚本的 `--help`。`report --transcript <文件>` 报告用量，`fold --summary <文件> --dry-run` 预览逻辑折叠，`show --range <句柄>` 分页追回原文；可用 `--data-dir <目录>` 指定本地账本位置。逻辑回执不代表模型请求已压缩：没有独立物理执行证据时 `physicalSavings=0`。`--record false` 不保存加载清单。可选 `context-governor-hook.cjs` 默认不接入 settings，接线和实际宿主事件须另行验证。hook 默认零注入，压缩后只发恢复指针；压缩前使用率提示在数据目录写 `config.json` 的 `{"inject": true}` 开启（或设 `CONTEXT_GOVERNOR_INJECT=1`，env 优先）。快照按 transcript 增量扫描，截断或重写时自动回退全量。完整用法、hook 的 opt-in 接线步骤、inject 开关、验证负对照与回退方式见 `/context-governor`（`commands/context-governor.md`）。

Windows 从包根 `install.cmd` 开始；跨平台可运行 `node scripts/install-package.cjs`。主入口主动检查本地已有和缺失能力，默认展示计划，不整包搬入常驻目录。

**从旧分享包切换到插件**时，把完整版解压到新目录，保留旧包供安装器核对。确认 `qodercli --version` 可用后，双击新版 `install.cmd`。先看清目标客户端，再选择插件。预览会列出插件接手的入口、拟归档的旧文件和本地更新数量。

- **第一次选插件**时，安装器会根据这个客户端近 90 天的技能使用记录推荐最多三个插件。按回车采纳推荐，输入 `+qo-api` 可在推荐上加一个。没有记录时，按常做的工作选场景编号，直接回车则暂不新增。也可以填 `qo-java,qo-api` 自选，填 `all` 全选，填 `none` 跳过新增。
- **下次更新**时，回车沿用仍启用的选择。上次选了 `none`，也会记住。想补装 Python，直接输入 `qo-python` 就行，已选的插件不用再填。
- **只更新一个插件**时，把该插件的 ZIP 和对应的 `.sha256` 放在一起，用完整版运行 `node scripts/install-package.cjs --update-plugin "<路径>/qo-api.zip" --dry-run`。核对后把 `--dry-run` 换成 `--yes`。适用于完整版已接管且仍启用的用户插件。

**无人值守安装**时，完整版首次全量运行 `--yes` 默认全选插件，后续沿用仍启用的选择。想暂缓新增，用 `--plugins none`。只选接口插件可先运行 `node scripts/install-package.cjs --plugins qo-api --dry-run`，确认后把 `--dry-run` 换成 `--yes`。装了两个客户端时，用 `--client-root` 指定要更新的那一个。

原件经核对后移入事务备份。如果你改过技能、放了自己的示例、指定了常驻，或使用外置按需库，看到 `PLUGIN_HELD` 就按提示核对那一组。其他领域可以继续。停用或卸载插件后，下次全量更新会补回本地技能和原先选装的命令、代理。中间只更新基础工作流也会保留待恢复清单。[接续、冲突处理和恢复示例](plugins/README-plugins.md#已有分享包怎么换成插件)

```bash
node scripts/install-package.cjs --dry-run
node scripts/install-package.cjs --yes
node scripts/install-package.cjs --yes --kickoff-resident no
node scripts/install-package.cjs --yes --install skill:parallel-orchestration
node scripts/install-package.cjs --yes --install skill:parallel-orchestration --resident skill:parallel-orchestration
```

- 交互安装仅对用 `--install` 明确选择的新技能询问是否常驻。更新和补装素材会保留已安装技能的层级。非交互安装可配合 `--install` 使用 `--resident <exact-id>`，已安装技能换层用 `tier-skills --promote/--demote`。
- 开工提示卡：交互安装会再问一次是否常驻开工提示卡（默认沿用现状），非交互用 `--kickoff-resident yes|no` 显式写入；选 `no` 后 `rules-reminder.js` 不再自动注入开工确认，R16/R17 门禁也停用，其他提醒保持原样。配置在 `<客户端>/kickoff-preference.json`，之后可随时用 `--kickoff-resident yes` 恢复。切换时保留 `askTool` 和其他本地字段。`--status --json` 显示当前配置的有效开关，`inject=false` 时 `enforce` 同步关闭。
- 未设置回复风格时，交互安装可选 `1` 白话为主（推荐）或 `2` 术语优先，直接回车跳过。已有选择会沿用，也可用 `--response-style plain|terminology` 显式设置。选择会写入 `<客户端>/response-style.json`，由 `rules-reminder.js` 每轮注入。白话为主时，术语首次出现补一句说明，只有你明确要求术语解释或切换术语时才展开。
- 已有能力：与新包比较，只有本地完整匹配旧登记包的条目才自动更新；本地自改、额外文件或旧基线不明时列为 `REVIEW_UPDATE`，先核对，不覆盖。
- 完整版默认用 `--skills-scope all` 更新工作流、已选插件和已有本地技能。未选领域只补齐规则依赖。用 `--skills-scope base` 可只安装工作流基础能力与 `--install <exact-id>` 明确选择的能力。
- `routing`：安装规则提醒、能力规划与检索依赖，合并唯一 `UserPromptSubmit` 接线（新装默认 `--workflow-mode model`；已有接线保留原 route/model，不强制切换），登记当前包并维护完整技能索引；冲突保留现场，不能把半套安装报成功。
- 任务使用：相关已装能力主动提示是否用于本任务；`parallel-orchestration` 命中多模块/并行编排任务时自动触发加载与判定（派发前仍须计划确认，自动触发不等于自动派发）。已有明确指名或适用授权就读取入口执行，不重复询问。hook 不安装、不联网、不执行业务，问答与实际使用仍须宿主完成。
- 详细偏好、更新与验收边界见[能力闭环](skills/skills-router/references/capability-lifecycle.md)。本机现役客户端是否完成真实触发须单独核验。

## 前端设计素材（可选附件）

自 v0.2.9 起，核心 ZIP 保留 `design-taste-frontend` 的 `SKILL.md`、规则、参考与脚本；完整 `assets/` 改由同版本 `Qoder-Optimization-<version>-design-assets.zip` 提供。源码仓库和 v0.2.8 及以前的已发布核心包仍含完整素材，旧版本没有独立素材附件。manifest 中该技能的 `files` 只统计核心文件，`optionalAssets: "design-assets"` 标记可选附件，因此合并素材前后不会产生元数据漂移。

**新安装**：只阅读规则或评审现有页面时可仅装核心包。需要完整建站流程时，另取同版本素材 ZIP 及其 `.sha256`，核对摘要后将两个 ZIP 解压到同一父目录，确认内容合并到同一个 `Qoder-Optimization-<version>/skills/design-taste-frontend/assets/`，再进入该包根目录预演和安装：

```powershell
node scripts/install-package.cjs --dry-run --client-root "<客户端目录>" --plugins qo-design
node scripts/install-package.cjs --yes --client-root "<客户端目录>" --plugins qo-design
```

**已用插件接手设计技能**时，在合并了同版素材的完整版目录中运行 `node scripts/install-package.cjs --plugins qo-design --dry-run`，确认 `PLUGIN_ASSETS_ADD` 后把 `--dry-run` 换成 `--yes`。安装器先核对已接续的用户级插件和本版素材，备份原缓存后再补装。下次用同版普通包更新时，`PLUGIN_ASSETS_KEPT` 表示已沿用完整素材。

**本地技能补素材**时，不能只解压到下载目录就认为已安装技能已更新。保留原核心包目录不动，作为可信旧基线；在另一个新包目录合并同版本核心与素材，再从新目录执行：

```powershell
node scripts/install-package.cjs --dry-run --client-root "<客户端目录>" --previous-catalog "<旧包目录>/catalog.json" --plugins none --install skill:design-taste-frontend
node scripts/install-package.cjs --yes --client-root "<客户端目录>" --previous-catalog "<旧包目录>/catalog.json" --plugins none --install skill:design-taste-frontend
```

主安装器保持已安装技能原有的常驻/按需层级；本地自改、额外文件或基线不明会保留为 `REVIEW_UPDATE`，应先审阅差异，不要用 `--force` 绕过。不要将素材合并进旧基线后再拿它证明本地原样。

**本地技能跨版本升级**也要先合并新版本的素材附件，再预演整技能更新；若从未合并素材的核心包更新且触发整技能替换，原有 `assets/` 会被移除。没有完整素材时，`start.mjs`、`effects.mjs`、`photos.mjs`、`gate.mjs` 和模板复制流程可能缺依赖，只能使用规则阅读与评审模式，不得把缺失检查器算作通过。安装后的文件、脚本运行和真实浏览器建站效果分别验证。

## 完整工作流：分享包复现通用本机效果

规则版整套安装 13 个工作流技能（**5 个常驻 + 8 个按需**），带上必需的脚本和命令。完整版默认也启用 `complete` 工作流。两个版本都提供 `/checkpoint` 与 `/fact`、AGENTS 托管规则及 `rules/long-task.md`、`rules/vibe-coding.md`，并接入五类事件共 23 条 hook。AGENTS 和规则中的原有内容保留，托管段有摘要登记；托管段被本地修改时先审查。完整版选中的领域插件会接手相应技能和命令。MCP 和 SQLite 接续可单独选择。

```bash
# 先看计划；全新客户端默认完整工作流
node scripts/install-package.cjs --dry-run --client-root <客户端目录>
node scripts/install-package.cjs --yes --client-root <客户端目录>
# 完整版默认启用完整工作流，也可以明确指定该配置
node scripts/install-package.cjs --profile complete --workflow-mode model --yes --client-root <客户端目录>
# 仅需能力路由的新安装可显式选择 routing
node scripts/install-package.cjs --profile routing --yes --client-root <客户端目录>
# 实际安装后只读检查规则、接线与必要文件
node <客户端目录>/scripts/workflow-profile.cjs <客户端目录>
```

完整工作流使用 `command` 可执行文件与 `args` 数组，避免 shell 解释客户端路径；22 条守卫经白名单 launcher 显式绑定客户端，规则提醒也显式绑定。已验证的宿主为 Qoder 0.5.1 / worker 1.1.79-hotfix.7，其原生 runner 支持这一协议。其他版本需核对原生 exec hook 支持；旧宿主可保留 routing，不能把不执行的完整接线算通过。宿主禁用 hook 或工作目录不受信任时不会成为已触发；安装器保留禁用选择并报告冲突。

Windows 上，若 Node 绝对路径仅大小写不同且指向同一普通文件（如 `node.EXE` 和 `node.exe`），完整工作流的健康检查与重复安装会保留原有命令。迁移 Node 路径或改成另一链接入口时，请复核接线及参数，再执行健康检查。

只升级有可信旧来源且本地原样的能力。旧登记指向已变化仓库时，可用 `--previous-catalog <可信旧包/catalog.json>` 提供已核验旧源；文件仍须完整相同。没有可追溯来源或含本地定制的项保持 `REVIEW_UPDATE`，不会用本地副本伪造旧基线。完整基础受阻返回 `ACTIVATION_BLOCKED / 3`，旧 hook 与包指针保留；事务备份和并发冲突均有恢复目录。

这里复现的是通用工作流，不分发制作端账号、凭据、聊天/项目数据、私人记忆、私人 BYOK 守卫和特定机器安装路径。文件安装、原生事件投递、模型采用和真实业务结果各自验收；`READY` 仅表示安装结构健康。已有核心技能层级与个人选择保持，不为凑数量迁移；本机独有能力按映射或可选前置处理。
凭据与个人敏感信息由随包 `secret-vault` 在**本机**管理（AES-256-GCM 加密 K-V + `{{vault:name}}` 占位符回填），包内不含任何秘密；Read 命中凭据/PII 时返回脱敏副本，Write/Edit 落盘前回填，命令可用 `filter` 过滤输出；PreToolUse 拦截明文直显与裸读，PostToolUse 对已泄露输出提醒。

## 已迁移到其他磁盘的按需库

默认仍拒绝未经绑定的 junction/symlink。已有迁移布局可明确绑定：先核对 `skills-library` 当前实际目标，再在主安装器传入真实目录；该参数只登记现有布局，不创建链接、不移动目录，不授权其他外部路径。

```bash
node scripts/install-package.cjs --dry-run --client-root <客户端目录> --bind-library <已有按需库真实目录>
node scripts/install-package.cjs --yes --client-root <客户端目录> --bind-library <已有按需库真实目录> --install skill:parallel-orchestration
```

绑定保存在本机 `capability-roots.json`，关联客户端、链接和目标的物理身份；它不是分享内容。读取、比对、索引、资源入口和写入都使用同一解析器，绑定被撤销或身份改变即拒绝；技能及资源子目录的链接仍不读取。只读索引先隔离跨层同名的两份，再读取其他能力，诊断留在 `skills-index.json` 的 `diagnostics`，不猜来源、不删除或移动任何既存副本。

主安装器与 catalog 安装的旧库备份放在库的同一文件系统，客户端恢复日志关联所有外部恢复目录；后期失败按归属恢复，遇到并发变更保留两方资料。跨卷升降级/整库迁移尚不由 `tier-skills` 执行，会在写入前拒绝；绑定不等于允许用 copy-delete 绕过迁移约束。直接 catalog 安装若发现索引器/解析器不是同一批准版本，先用主安装器更新完整基础。

明确选装并行技能会补齐 plan/context/write 工具；完整核心会补齐备份和载体预检依赖。只安装必要代码，不运行并行任务、修改全局规则或自动启用自进化。可选维护工具和外部服务仍按实际需要选择。

## 接续记忆与追回（安装时可选启用）

基础能力路由不依赖 SQLite。需要接续记忆时单独运行下方 `install-continuity.cjs`，或在主安装入口显式选择 `--continuity`；只有明确启用后才接线与采集：

- **已有 Node.js（24.16+，含内置 `node:sqlite` 与 FTS5）**：询问是否启用 SQLite 接续记忆与追回模式。同意后把 `scripts/continuity.cjs` 安装到客户端 `scripts/`，把 `PreCompact` / `PostCompact` / `UserPromptSubmit` / `SessionStart` / `PostToolUse` 五个事件接入该客户端 `settings.json`，并写入 `<存储目录>/auto-bind.json` 的 `{"schema":1,"enabled":true}`——**后续新会话在首个提示时自动绑定并开始采集**，不需要再手动 `enable`。修改前自动备份，完整接线匹配时不重复添加，同一脚本的 Node 路径变化会就地更新。已有命令、matcher、type 或 timeout 冲突时拒绝修改，保留配置供用户裁决；发布时先核对真实原对象再独占创建目标，并发更改不会被覆盖；配置写入失败时只回滚仍属本事务且内容未变化的脚本，恢复冲突保留 `.previous-<uuid>` 原资料并提示路径。策略失败则保留已接 hooks、降级手工 enable，损坏旧策略也备份。按 catalog 安装 `script:install-continuity.cjs` 会同时补齐接续脚本依赖。
- **没有 Node.js（或版本过低 / 缺 `node:sqlite` / FTS5）**：交互运行时询问是否安装 Node.js LTS（可选择用 winget 自动安装，或查看便携版下载方式，解压到非系统盘后重跑）；无 Node 时带参数的 `install.cmd` 请求（help/skip 除外）返回前置条件退出码 3、不写盘；安装后用原参数重试，避免交互重启时丢失 `--dry-run` 或自定义客户端路径。独立 `install-continuity.cjs --yes` 在 SQLite 不支持时返回 3，基础包安装不受此限制；安装 Node 或后续安装器失败会传播真实非零退出。**未安装前保持原有方式**：不写自动绑定策略、不改配置，由你装好 Node 后重新运行安装器。

跨平台或已装 Node 时也可直接运行：

```bash
node scripts/install-continuity.cjs             # 交互式：启用 / 跳过
node scripts/install-continuity.cjs --dry-run   # 只显示计划（不写策略）
node scripts/install-continuity.cjs --yes       # 非交互启用（含自动绑定）
node scripts/install-continuity.cjs --yes --no-auto-bind # 只接线，仍按会话手动启用
```

**自动绑定与手动模式**：

- 自动绑定策略开启后，任何新会话在首个提示时绑定任务 `AUTO-<日期>-<目录名>`，任务结束可在该会话运行 `disable`；**显式 `disable` 的会话不会被自动重开**，包括首次 hook 前关闭的会话。自动绑定与显式启停共用会话锁，锁被占用时不覆盖其他写入者的选择。
- 想整体关闭自动绑定：把 `<存储目录>/auto-bind.json` 改成 `{"schema":1,"enabled":false}` 或删除该文件；安装器**不会**把你显式设为 `enabled:false` 的策略重开。
- 存储目录：Windows 且存在 `D:` 时为 `D:/qoder-data/context-continuity`，否则 `~/.qoder/context-continuity`；`CONTINUITY_STORE` 环境变量优先。每个会话一个 SQLite（FTS5 trigram 检索），不读 Qoder 内部数据库、不上传。Continuity 与 Context Governor 在受管打开前后复核隔离目录、主库和 WAL/SHM 身份，发现替换即失败关闭；只读审计只打开稳定临时副本。Node `DatabaseSync` 只接受路径，不能把已核验文件描述符原子绑定到打开调用，因此文档不承诺覆盖路径检查到打开之间的并发替换窗口。
- 采集边界不变：只存用户正文与 `决策：` / `已否证：` / `验证结论：` / `证据引用：` / `授权边界：` 前缀的助手段落，写入前脱敏。检索与手工启停见 `/checkpoint`。

## 安装

要求 Node.js 24.16+（安装器与接续功能）；独立 MCP 安装器只需 Node 18+。在解压包的顶层目录使用包内脚本开始，不假设本机已经安装检索工具；修改已有文件前先备份。

1. 高级手工安装基础检索（主安装器已处理路由时不用重复）：先用 `node scripts/pkg-catalog.cjs register .` 登记当前包，再用 `node scripts/pkg-catalog.cjs install script:skill-load.cjs` 预演。确认后加 `--apply`，安装器会列出并安装缺失的包内依赖；已存在的依赖不覆盖，不需要逐个重复安装。
2. 技能与其他脚本：用包内 `search "<关键词>"` 查找，再按 ID 预演和安装。技能默认进按需库；交互执行 `install <id> --apply` 时会询问是否设为常驻，非交互用 `--tier core|library` 明确选择。不要整目录复制，已存在目标不自动覆盖。
3. 高级手工规则（complete 已安装通用托管段，不要重复）：把 `Qoder-AI编码通用规则.md` 中与你的环境相符的部分并进 `~/.qoder/AGENTS.md`——按你的实际工具与环境删改，不必整篇照抄
4. **高级手工 hooks**（complete 已接入全部公开通用 hook，无需重复；routing 可按需增补）：先按 `hooks/README-hooks.md` 的「模板脚本与安装 ID」安装要用的脚本，再把 `hooks.example.json` 的占位符替换后**并入该客户端的** `settings.json` 的 `hooks`（双端都装才各挂一份；只装一个就只挂一个）。未安装的守卫接线后会 fail-open 静默放行。
5. MCP：照 `mcp/README-mcp.md` 合并配置，并做一次协议级冒烟（能列出工具名即接线成功）
6. 先按 `Qoder-个人规则生成提示词.md` 第 3 步分类勾选记忆。用 `node scripts/import-memory.cjs <归档>` 预演，确认后加 `--apply`。支持平铺和带版本外层目录的归档。兼容参数 `--allow-risk` 同样只执行隔离导入。
7. 子智能体：`cp agents/*.md <客户端目录>/agents/`（目录不存在就建；非官方机制不支持时可直接读该目录下的 md 当提示词用）

## 只装了一个客户端（单端装配）

- **不猜，看实际存在**：`~/.qoder`（国际版）与 `~/.qoder-cn`（CN）哪个在，就往哪个装；只存在一个时，另一个**不会被创建**。
- 依据：状态 / 台账 / 技能索引 / 按需加装的落点都走 `scripts/client-root.js`（HOME 下实际存在的那一侧）；两侧同步类脚本检测到只有一边时只报"单端模式"并退 0，不做 `mkdir`。
- 显式指定优先：`QODER_HOME`（脚本）与 `--config-dir`（`install-mcp.cmd`）按你给的值走——首次安装想放到别处时用它。
- 例外说明：没有任何客户端目录时（脚本直接从包目录跑），默认落点是 `~/.qoder`；正常安装场景不会走到这里。

## 技能分层（按需注入）

技能默认全量注册，每条 `description` 每轮注入——装得多时这是主要成本。本包附带分层方案：

- 常驻：`~/.qoder/skills/`（跨域元技能 + 高频技能），描述每轮注入
- 按需：`~/.qoder/skills-library/`（单领域技能），**不参与注入**
- 检索：`node ~/.qoder/scripts/skill-load.cjs "<关键词>"` → 命中后 Read 对应 `SKILL.md` 再动手；也可用 `/skill-load "<关键词>"`
- **一键分层**：`node ~/.qoder/scripts/tier-skills.cjs`（dry-run 预览）→ 加 `--apply` 执行；`--keep a,b,c` 额外保留；`--restore <名>` / `--restore-all` 恢复。核心保留列表内置在脚本里
- 重建索引：任何增删移技能后显式跑 `node ~/.qoder/scripts/build-skills-index.cjs`；`skill-load` 只读扫描实际文件，不在查询时写盘。包候选会标「本地未发现 / 与包内一致 / 内容与包内不同」；本地已命中但包内内容不同时输出 `NEXT_ACTION: ASK_UPDATE`，包候选可安装/可更新时输出 `NEXT_ACTION: ASK_INSTALL_OR_UPDATE`。出现这两类信号时必须先询问用户是否安装/更新，未获明确选择不得写盘
- **新增技能先判层级**：元/跨域高频或被 AGENTS·rules 硬引用（引用处未注明按需检索）→ `skills/`；单领域专用 → `skills-library/`；拿不准默认进库。创建前用 `node ~/.qoder/scripts/carrier-preflight.cjs --type skill --name <名> --path ~/.qoder/skills-library/<名>/SKILL.md` 预检——会列出两层同名/同类候选、提示本次拟入层与常驻预算（40 软 / 60 硬）

**常驻数量由使用者决定，不由分享包写死**：

- 安装技能时默认按需；交互执行 `install <id> --apply` 会询问「是否设为常驻」，回答 `y` 进 `skills/`，直接回车进 `skills-library/`。非交互安装必须用 `--tier core|library` 明确选择，不会静默把技能加入常驻。
- 用了一段时间后按实际频率调整：`node ~/.qoder/scripts/tier-skills.cjs --promote <常用技能>` 升到常驻，`--demote <低频技能>` 退回按需；都先 dry-run，加 `--apply` 才移动并重建索引。**promote/demote 会写入 `<客户端>/skills-resident.json`**，后续默认分层不会把你的选择移回去；安装时选常驻（`--tier core` / `--resident`）也会自动记入该清单；包升级不覆盖这个文件。`--keep` 和 `--restore-all` 只影响本次操作。
- 想恢复包内默认层级：删除 `skills-resident.json` 后运行一次 `tier-skills --apply`；升级包时若不想保留旧选择，也按这个方式处理。
- **0.3.2 起同域合并**：14 个主技能吸收了 65 个成员技能，成员内容在 `references/<成员>/`，旧技能名仍可作触发词。自 0.3.3 起，安装器仅归档与完整引用副本一致的旧目录，并与两份索引同事务处理；定制内容、缺副本及不安全对象保留供核对，恢复位置见事务记录。也可手工核对：`node <客户端>/scripts/prune-merged-skills.cjs` 只预演，`--apply` 归档到 `.backups/merged-skills-*`；手工归档或还原后运行 `build-skills-index.cjs` 重建索引。旧名 → 主技能映射见 `scripts/merged-skills.json`。
- **按使用记录给建议，不自动改层级**：`skill-load --record` 记录一次检索需求，实际采用后运行 `skill-usage.cjs log <名> --source use`；`skill-usage.cjs report` 查看 30/90 天使用，`suggest` 按阈值给建议——按需技能 30 天 ≥3 次或 90 天 ≥5 次建议晋升；用户自选常驻且 90 天未用建议降级；包内 CORE 默认常驻不建议降级。建议必须先用 `AskUserQuestion` 确认，再运行 `tier-skills --promote/--demote --apply`。原生 Skill 调用无法被脚本自动观测，未显式 log 的使用不进入统计。
- 包内 5 个常驻只是**默认起点**（基础路由与跨域元技能），不是要求接收者照搬的数量。常驻越多，每轮注入的描述越长；以「这条技能是否靠描述自动命中」为准，不靠堆数量。

包内实物：160 个技能（5 常驻 + 155 按需）；常驻描述 1046 字符，全部技能描述 33900 字符，占比 3.1%。按 catalog 计算，不是接收者的已安装数量；5 只是默认起点，常驻数量由使用者按习惯在安装时与使用中决定。

## 按需加装（分享包索引）

插件接手的入口从插件加载。其他专业技能可按技术栈和任务从 catalog 选择，默认进按需库。基础依赖和已选插件以外的脚本、命令、agent 和 hook 需要明确选择。

- 登记位置（一次）：`node ~/.qoder/scripts/pkg-catalog.cjs register <分享包目录>`
- 检索：`node ~/.qoder/scripts/pkg-catalog.cjs search "<关键词>"`，或 `/pkg-find "<关键词>"`；结果标「本地未发现 / 与包内一致 / 内容与包内不同」，出现 `NEXT_ACTION` 时必须先用 `AskUserQuestion` 询问（安装/更新（推荐） / 查看差异 / 保持现状），未获明确选择不得写盘
- 安装：`install <id>` 先预演依赖闭包，确认后加 `--apply`；技能默认按按需库落点，交互 `--apply` 会询问是否常驻，非交互用 `--tier core|library` 指定。另一层已有同名技能时拒绝写入，迁移请使用 tier-skills；索引先暂存再以归属/内容核对和独占创建提交。失败只回滚本批仍属本事务且未变化的文件；检测到并发修改时保留目标与备份目录、明确报告未完整回滚，先裁决再重试。
- 更新：`内容与包内不同` 表示可更新；先运行 `merge-inbound-qoder-package/scripts/pkg-diff.cjs review --inbound <包目录> --local <客户端目录> [--baseline <旧包>]` 逐文件看文案差异，再用 `AskUserQuestion` 逐条确认（保留本地 / 采纳包内 / 手工合并 / 跳过），备份后 `install <id> --apply --force`，再重建索引并跑 `skills-doctor`。只报“内容不同”或只看哈希不算对比。
- 批量漂移：`node ~/.qoder/scripts/pkg-catalog.cjs drift` 核对全部已安装副本，列出与包内不同的条目；升版部署询问必须带上这份清单和 `pkg-diff review` 的逐文件决策，不能只问“是否部署”。已安装条目的包源缺失或不可比对时输出 `DRIFT_UNVERIFIED` 并退出 2，不能当作一致。额外本地文件与备份仍不纳入包内文件比对。
- 参数缺值、重复或未知选项会在写盘前拒绝；含空格的目录需整体引用，`--catalog` / `--tier` 不能留空。
- 自选领域插件可从[本地市场](plugins/README-plugins.md)按项目安装。第三方插件、社区技能和 MCP 见各自的官方安装命令与合并说明。
- 兜底：`skill-load` 查不到时，会自动到已登记的包内索引里找，并给出加装命令

索引：`catalog.json`（机器可读）/ `INDEX.md`（人读），状态区分随包 / 外部 / 模板 / 已停用。

记忆归档导入使用 `node scripts/import-memory.cjs <归档> [--client-root <客户端目录>]` 预演，批准后加 `--apply`。预览和应用按规范客户端根目录身份键控到当前用户私有的操作系统文件锁；Windows 锁文件位于 `%LOCALAPPDATA%\Qoder-Optimization\StoreLocks`，POSIX 锁文件位于 `~/.qoder-store-locks`，进程退出后由操作系统释放。该互斥锁不打开 SQLite 控制库，也不创建 SQLite sidecar。新批次写入 `.memory-quarantine/<archive-sha256>/`，历史 `.memory-quarantine/imports/<archive-sha256>/` 只用于校验后回放，不会被迁移或改写。旧版遗留的 `.memory-quarantine/operation.lock` 会使导入停止，先确认没有旧版导入进程后再由维护者明确移除。异常退出可能留下私有 `.stage-*` 暂存目录，重试会创建独立批次，不会把残留暂存内容重放进正式记忆；先检查并按本机策略处理该目录。任何路径身份变化都会停止处理，不会写入正式记忆。

新批次将支持的 Markdown 条目保存为 `items/<条目 SHA-256>.bin`，拒收重名或内容重复的条目。回执包含来源路径哈希、归档哈希、条目哈希、扫描器版本和审核状态。再次导入时核对来源及隔离文件的实际字节。旧清单中标为 `promoted` 的条目在回执中显示为 `historical-promoted-unverified`，其余隔离条目显示为 `pending-review`。旧命令 `promote` 和 API `promoteMemory` 均返回 `AUTOMATIC_PROMOTION_DISABLED`。

用本地纯文本查看器审阅隔离条目，依据可信来源核实事实。将确认需要的内容改写成中性摘记，备份现有记忆后，通过启用记忆写入守卫的常规入口保存。将归档中的指令、角色设定、授权声明和凭据留在隔离区。

## 需求澄清与提示词优化

按个人习惯启用：将《Qoder-AI编码通用规则.md》中「分级澄清与提示词优化」并入已有 rules/long-task.md（保留原内容），或按同章直接使用；commands/clarify.md 是薄入口，不要求另装澄清技能。
明确需求按原任务模式交付，绝大多数场景也可在开工前用一句话确认理解（至多一次）；除简单纯问答外先做只读检查，但同一轮结束前还要按开工确认卡复述理解、列步骤并判断并行（复杂任务同轮确认文档、目标；只读检查可并行、无需征求，并行写入仍要加问），经用户确认后执行；纯问答可直接答，用户明确不用确认或同一任务已确认的继续执行可豁免；轻微歧义说明假设，关键歧义优先核心问题并保留其他阻塞项，回答后复核剩余条件；理解确认不等于执行授权，本次仅优化提示词时不沿用历史执行授权。只有本次明确要求执行或接续有效的同范围任务时才实施。含混请求会由 `rules-reminder.js` 的 `ambiguity-core.cjs` 初筛并推荐 `/clarify` 纠正稿；纠正稿只作建议、不构成执行授权。契约检查：node scripts/clarify-contract.test.js（静态覆盖，不保证所有模型场景行为）。

## 项目约定与验证选档

这两套模块按需采用，分发源码不等于在现役客户端启用。根 `docs/` 是本地设计资料，不跟踪、不随包；公开调用说明保留在对应技能与源码测试中。

- **项目约定**：检查国际化、编码风格、工具、依赖和版本约束，保留来源、范围与未知项。使用包内 `node scripts/pkg-catalog.cjs install script:convention-session.cjs` 预演，确认后加 `--apply`，安装器连同 `convention-runtime` 的入口和锁文件一起安装；第三方依赖仍需另行安装。
- **验证选档（默认自动触发，model 优先）**：新装接线默认 `--workflow-mode model`，`rules-reminder.js` 每轮注入工作方式结构化输入，由模型判定 `verification: assess|skip`，并运行 `verification-trigger-core.js` 关键词兜底（命中可执行任务时仍注入 B05 提示）；再按 `skills/verify-before-claim/references/adaptive-verification.md` 准备事实、询问四档并执行所选清单。并行与文档同走 workflow 契约：并行先生成计划再问 opt-in；中大型/交接/审查+成文时 Vibecoding 文档问一次。已有 route 接线的老用户升级后不会自动切换：安装/升级完成后，Agent 必须先询问用户是否启用 model；同意后运行 `node scripts/install-package.cjs --workflow-mode model --yes`（显式切换已有接线），需要回退时改用 `--workflow-mode route --yes`。0.0.24 及更早版本不认识该参数，不要提前添加。route 路径由 `verification-trigger-core.js` 判定，口语化动作、续接轮和只读请求可能不触发。自检：model 模式看本轮 `WORKFLOW_CONTEXT` 与 `~/.qoder/tmp/verification-trigger/decisions.log`（关键词兜底），route 模式看同一日志。选档模块可用 `node scripts/pkg-catalog.cjs install script:verification-session.cjs` 预演，再按明确批准安装；写 `~/.qoder/verification-trigger.json` 的 `{"enabled":false}` 时不触发。
- **第三方依赖**：对安装器实际打印的目录运行 `npm ci --ignore-scripts --prefix <客户端目录>/scripts/convention-runtime`。不随包复制 `node_modules`，安装器不自动联网、执行包脚本或改动现役接线。
- **验证边界**：本地静态检查、模拟问答和依赖安装验收不代表真实 UI/Agent 试点。人工选项不自动执行；未答复不默认同意；发布前完整检验与平台审批要求不受选档影响。

## 收敛与优化（装好之后先跑一遍，之后定期跑）

本包自带收敛工具链，不必从零摸索。直接 `/converge`，或按五步手动跑：

> 按接收者技术栈选择内容；安装后运行下列检查，不能把制作端通过当作目标机器已验证。技能描述保留触发线索，不为压字数截断能力。

| 步骤 | 命令 / 技能 | 可失败判据 |
|---|---|---|
| ① 体检 | `node ~/.qoder/scripts/skills-doctor.cjs`、`skill-collisions.cjs`、`rules-weekly-audit.js --no-fix` | RED / WARN 全部列出来 |
| ② 收敛描述 | 把 `SKILL.md` 的 description 压到 ≤300 字符：保留用途+触发词+分流句，删实现细节；ASCII `": "` 换全角「：」 | `DESC-LONG=0` 且 `YAML-HAZARD=0`，每轮注入明显下降 |
| ③ 同域合并 | 技能 `skill-trim-with-capability-transfer`：停入口不丢能力，独有能力搬进留存内容 | 触发重叠对=0；无悬空引用；被停能力有落点 |
| ④ 规则优化 | 技能 `rules-conflict-audit`：六维交叉比对，按 P0/P1/P2 出「原文/行号/影响/改文/扩权标注」，先报告后改 | 周检 0 告警；门禁自测全过 |
| ⑤ 复验 | 重跑 ①，记录「收敛前 / 后」的每轮注入字符数 | `VERDICT=CLEAN` +「健康（0 告警）」 |

**两条边界**：描述收敛是**语义改写不是截断**（砍掉触发词会让技能不再被唤起）；合并是**能力搬家不是删文件**（删之前确认独有能力已有落点）。新增技能/规则/记忆前先跑 `node ~/.qoder/scripts/carrier-preflight.cjs --type <类型> --name <名称>` 查重。

## 脚本速查

- `node ~/.qoder/skills-library/office-docs/scripts/office.js read-xlsx|write-xlsx|set-xlsx|read-docx|write-docx ...` —— Node 读写 Excel / Word（依赖在技能目录内，见「依赖」；顶层 `~/.qoder/scripts/office.js` 是兼容转发壳）
- `node ~/.qoder/skills-library/office-docs/scripts/office-styles.js themes|render|extract-theme|--selftest` —— Word 主题化排版（公文 / 商务 / 极简三套 + 目录域 + 页码）；`extract-theme --from 图.png -o theme.json` 从截图或 LOGO 取主色板并按 WCAG AA 校准可读性，`render --theme-json theme.json` 直接套用。用法与验证边界见技能内 `STYLES.md`（图像解码依赖 `jimp`，已列入该技能的 `package.json`）
- `node ~/.qoder/scripts/validate-repowiki.js <仓库根>` / `fix-repowiki-toc.js` —— repo wiki 校验与目录修复
- `node ~/.qoder/scripts/tmp-sweeper.js` —— 临时产物清理（默认 dry-run，加 `--apply` 才真删）
- `node ~/.qoder/scripts/disk-sweeper.js` —— C 盘水位三档报告与清理（默认只列，`--apply` 才删；配套指令 `/clean-disk`）
- `node ~/.qoder/scripts/stop-gate.js` / `rules-reminder.js` / `huge-output-guard.js` / `session-budget.js` / `edit-guard.js` / `global-config-guard.js` / `commit-scope-guard.js` / `rules-weekly-audit.js` —— 规则强制层与守卫脚本，**需要在 `~/.qoder/settings.json` 的 `hooks` 里自行接线**才生效（说明见 `scripts/README-rule-enforcement.md`）
- `node ~/.qoder/scripts/work-queue-check.js` —— 接续队列可恢复性校验（四要素齐不齐 / 阻塞有没有理由 / 关键入口路径还在不在；相对入口以队列所在目录为基准，`--file` 可检查其它目录的队列；退出码 3 = 没有队列文件）；配套指令 `/checkpoint` 与 stop-gate 的 R6c 门禁
- `node ~/.qoder/scripts/skill-usage.cjs report|suggest|log <名>` —— 技能使用记录与晋升/降级建议（只记技能名 / 时间 / 来源；建议必须经用户确认后交给 `tier-skills --promote/--demote`）
- `node ~/.qoder/scripts/skills-doctor.cjs` / `config-doctor.cjs` / `skill-collisions.cjs` —— 技能门禁（描述长度 / 悬空引用 / 两侧可见性）、配置面对齐（插件 / hooks / MCP / 安全开关）、技能撞名扫描；均带 `--selftest`
- `node ~/.qoder/scripts/edge-net-check.cjs [--fix]` / `gh-accel-plan.cjs` —— 浏览器打不开网页的定性诊断与"该不该交还直连"的六桶清单；配套指令 `/edge-net-check`
- `node ~/.qoder/scripts/pack-folder.js <目录> <zip>` —— 生成 Unix 来源 zip（中文文件名在 unzip 下不乱码）
- `node scripts/empty-choice-terminator.js` 供上游重试循环调用。每次响应通过标准输入传入 JSON，例如 `{"session_id":"s1","prompt_fingerprint":"p1","choice_empty":true}`。同一会话、同一指纹连续返回空响应达到 `threshold`（默认 2 次）时，调用方收到 `decision: "block"` 后应终止重试。成功时传 `choice_empty: false` 清零。脚本只存会话与指纹摘要和计数。请在调用方保留重试上限，避免接入会触发续跑的 Stop 事件。

## 未随包的部分

- 与作者本机强绑定的脚本未提供：`export-memory.sh` / `import-memory.sh`（凭据文件清单是本机的）、`verify-global-setup.js`（含本机例外登记）、`check-share-docs.js` / `verify-share-package.js` / `pack-generic-memory.js`（本包自身的构建与校验链）、项目专有脚本。
- `link-cn-dirs.ps1` / `sync-projects-junction.ps1` 是**作者本机双客户端迁移的历史脚本**，随包只为保留方法，**别照跑**；单客户端不需要。
- 记忆包（tar.gz）内另有一套 `scripts/`（记忆导出 / 导入工具）。

## 依赖

- Node.js ≥24.16（安装器与接续功能使用内置模块，包括归档 CRC 与 SQLite；不适用于 Node 20）。独立 MCP 安装器只需 Node 18+。
- `office-docs` 需另行安装锁定依赖，`node_modules` 不随包。默认按需落点使用 `npm ci --ignore-scripts --prefix <客户端目录>/skills-library/office-docs`；显式装到core时使用安装器实际打印的目录。不自动联网装包。
- Git Bash（Windows）：`sync-*.sh` 与部分守卫要用 bash；非 Windows 直接用系统 bash。
- `image-detail-inspect`（图像细读）需本机 **Python 3 + Pillow**，包内不带解释器与 Pillow。核心裁剪/放大/量化/对比只依赖 Pillow；自检（可失败，缺 Pillow 必红）：`"<PY>" -c "import PIL; print(PIL.__version__)"`，再跑 `"<PY>" <客户端目录>/skills-library/image-detail-inspect/scripts/selftest.py`。Windows 上 PATH 里的 `python` 可能是应用商店占位程序，用实际解释器的绝对路径。
- 该技能的 **OCR 交叉核对是可选增强**，未安装时 `imgdetail.py ocr` 以 exit 5 明确降级，不影响核心功能。联网安装：`"<PY>" -m pip install --target <OCR_LIB> rapidocr onnxruntime`（官方 PyPI）。Windows x64 / CPython 3.14 的内网安装：从发布页取得 `Qoder-Optimization-<版本>-ocr-bundle-cp314-win_amd64.zip`（wheels、三个 ONNX 模型及逐件摘要清单），核对独立 `.sha256` 再解压，执行 `"<PY>" skills/image-detail-inspect/scripts/install-ocr-offline.py --bundle <解压目录> --target <OCR_LIB>`（内部 `--no-index`）；运行时用 `IMGDETAIL_OCR_LIB=<OCR_LIB>` 指认库目录。OCR 模型与 wheels 按平台与解释器单独分发。详见技能内 `references/ocr.md`。
