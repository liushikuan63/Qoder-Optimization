---
name: update-share-package
description: 更新分享包 Qoder-Optimization（0.0.x）：先同步远端，从公开仓库重建索引、同步版本与双语文档，隔离测试、固定提交打包及 Release 下载复验；私有配置与通用记忆导出单独按白名单处理。失败分诊见 share-package-release 的 references/share-package-rebuild-triage。触发词：更新分享包、发布分享包、分享包发版、打包发布、分享包升级
---

# 更新分享包（升版 → 同步 → 重建 → 打包 → 验证）

**原则（2026-10-14 用户定策）**：分享包的执行**一律以使用者习惯为主**——取舍跟着使用者的真实用法走，不把"更规范/更优雅"强加给收件人或本机。并包方向（回流包并入）的必做收尾是「合并后审阅 AGENTS.md 与技能（先给编辑建议再改）」，见技能 `merge-inbound-qoder-package` 阶段 7；本命令出包时，文档与清单的措辞同样按该原则回读一遍。

## 公开仓库版本优先走固定提交发布

1. 核对本轮授权、目标仓库与指定版本。先检查工作区和本地提交，真实 fetch 后保留本地修复合并；推送前再同步。指定版本已存在时核对标签和资产，不擅自顺延、覆盖或改旧标签。
2. 公开仓库是交付源。本机 pack-share-extras.js 是私有白名单导出器，不能覆盖仓库 pack-share-extras.cjs，更不能把整个用户配置拷入公开仓库；私人文稿、凭据、暂停状态与本机队列不提交或入包。
3. 在源码仓库预演 `node scripts/pack-share-extras.cjs . --version <版本>`，检查差异并备份后才加 --apply。它只重建包内元数据，不复制本机资料。同步 VERSION 两行、catalog.package.version、manifest.version、双语 README、清单、计数、下载链接和许可证。
3b. **载体入包契约门（秒级，必做，先于全量套件）**：`node scripts/carrier-contract-gate.cjs`（判据与分工详见 `/verify-package`）。新增/修改 skill、rule、command、agent、hook、script 后，九项判据在秒级抓出过去只有 24–27 分钟全量套件才暴露的冲突：触发词撞车、引用悬空、8 处计数声明点漂移、description 超包侧上限、手写技能清单漏列/错标常驻、本批载体正文的机器专属标识、版本三载体与最新脚注、HOOKS 表接线、git 跟踪垃圾件。**硬违约必须修掉再进全量套件**；advisory（历史脚注债、合法 helper 未接线、存量 Windows 域技能里的正当盘符路径）报告但不阻断。理由：一次合并任务 11 轮全量套件 ≈4.6h、其中 6 轮红 ≈2.6h 白跑，最高杠杆就是把缺陷检测从套件前移到秒级门——**全量套件是放行门，不是找缺陷的探针**。
4. 文案逐段核对模型、工具、作者和使用者的主体—动作—对象及限定。“模型换个方式又从头踩一遍”不能改成“换个人”；真实同事反馈和安装体验仍保留。数字集合、条数与术语检查不代替语义核对。
5. 按锁文件准备依赖，在隔离 HOME/USERPROFILE/TEMP/TMP/TMPDIR 下运行 `.github/run-tests.js`；Windows 非临时场景沙箱不能落在守卫识别的临时根。扫描和产物校验独立执行，不能修改安全边界或跳过 Git hooks 凑绿。**前置**：第 3b 步契约门必须已绿；门红时先修违约，不要拿全量套件当缺陷探针。
6. **打 tag 必须带中文摘要附注**（2026-11-15 用户指出 0.1.6/0.1.7 两次都漏）：用 `node .github/publish-release.js --print-tag-message <vX.Y.Z>` 从 CHANGELOG 对应版本节的 `### 中文摘要` 生成附注（单一真源，不手抄），再 `git tag -a --cleanup=verbatim -F <附注文件> <已验提交>`。**必须带 `--cleanup=verbatim`**：git 默认 `cleanup=strip` 会把以 `#` 开头的行当注释删掉，`### 中文摘要` 标题会被静默吃掉（0.2.0 首次打 tag 实测踩到，附注只剩条目、标题消失，被发布器判红后删 tag 重推才修好）。**轻量 tag、只有英文一行、有标题零条目、标题被 cleanup 吃掉一律不合格**，`publish-release.js` 会在上传任何资产之前硬拦。已发布的旧 tag **不重写**（不 force-push tag），历史遗漏只补 Release 正文并记明补登日期。仅提交明确文件。用 `.github/build-release.js <标签> <仓库外产物目录> <已验提交>` 从 Git 跟踪文件白名单构建：无空格同名顶层目录、核心 ZIP 与可选离线附件 ZIP（各带 .sha256）、分区并集 == 提交文件集、独立解包逐成员比对；平台相关字节（gzip OS 字节）两端归一化。构建失败不推送或发布。**构建产物保留策略（2026-12-02 起）**：`BUILT` 之后自动对产物父目录裁剪——只认含合法 `build.json` 的版本目录，同一包家族最多保留 3 个版本（含最新）、至少保留 1 个、超过 7 天的版本强制清理（Windows 进回收站，清理失败只告警不阻断构建）；也可单独 `node .github/prune-build-artifacts.js --root <产物父目录> [--apply]` 先预览再执行。
7. 获准推送标签后检查真实 Actions。`publish-release.js` 先核对远端 tag 指向的 commit == 已验提交，再读 tag 对象附注并断言含非空 `中文摘要`（缺标题、零条目、轻量 tag、ref 不可读四种都判红且远端零改动），通过后才上传资产。draft 一律按 REST 返回的 release id 读回（不按 tag 查 draft）；对同名资产下载比摘要，不一致就停止、不替换；再从公开 Release 下载两份资产，验证摘要、版本、范围与包内 register/search/install。认证下载与匿名可达分别报告。**资产顺序**：发布器只接受核心与 offline 两个分区（`artifacts.length > 2` 直接拒），远端已存在额外资产会判 `unexpected existing assets` 而停 ⇒ OCR 离线 bundle 必须**在发布器跑完之后**单独 `gh release upload <标签> <bundle.zip> <bundle.zip.sha256>`，再逐资产下载比 SHA-256。0.2.0 的 OCR bundle 沿用 v0.1.7 已验资产、逐字节相同（README 中英均已注明非重新构建）。
8. 官方 gh 认证覆盖同一批准批次到远端验收结束；OAuth 权限变化单独批准，已停止任务不恢复。更新本机队列与实际完成统计，未验证项直说。
9. **使用后临时清理（必做，不得跳过）**：分享包流程**默认每轮结束询问**。部署 / 按需更新完成后，先跑 `node ~/.qoder/scripts/tmp-round-scan.cjs --since <本轮开始>`（必要时再跑 `tmp-sweeper.js --json` 看超期件），把本轮包产物（下载 zip、解压/暂存目录、旧版本副本、日志）列成清单，再用 `AskUserQuestion` 给清理范围：推荐＝全部清理本轮包产物；备选＝保留回滚点与已登记证据目录 / 全部保留。**超期清单只作参考**——可能来自其他机器或包内配置，与本机不一定一致；如要清理须先逐条核对本机存在性、归属与证据引用。确认后只用精确路径删除并复扫为零，并在最终回复反馈删除/保留结果；发布归档与记忆/文档引用的证据目录不得清。**例外**：用户本轮明确授权自动清理或配置 `autoClean.sharePackage=true` 时，可跳过询问，跑 `tmp-round-scan.cjs --since <本轮开始> --apply --include-share-package`，但仍须反馈清理结果；未授权时禁止使用 `--include-share-package`。stop-gate `R15` 会兜底。
10. **部署与按需技能更新询问（必做，不得跳过）**：发布 / 下载复验通过后，先跑 `node ~/.qoder/scripts/pkg-catalog.cjs drift --catalog "<新包目录>/catalog.json"` 对照新包列出「已安装但与包内内容不同」的按需条目，再跑 `merge-inbound-qoder-package/scripts/pkg-diff.cjs review --inbound "<新包目录>" --local "<现役目录>" --baseline "<旧包目录>"` 把逐行文案差异与 `MERGE_DECISIONS` 一并列出（`BOTH-CHANGED`/`NO-BASELINE` 必须逐条给出合并选项：保留本地 / 采纳包内 / 手工合并 / 跳过），再必须用 `AskUserQuestion` 询问用户是否部署到现役客户端，给真实备选：① 全量三路合并部署（现役 live / 旧包 / 新包，保留现役较新内容）；② 仅部署本次缺口（逐项列出新增/变更文件）；③ 暂不部署。询问里必须同时列出 drift 命中的按需技能/脚本，并单独问是否更新（逐条「更新 / 查看差异 / 保持现状」）。用户明确选择后才执行；沉默、取消只保留发布结果，不授权部署或更新。部署/更新前逐文件三路比对并备份，保留本地较新内容；完成后重建两侧索引、跑现役相关测试与 `skills-doctor`。汇报必须分开写「包内已发 / 现役已部署 / 按需技能已更新 / 现役较新未覆盖 / 用户拒绝或未部署项」。**反例**：只汇报发布成功就结束、连续多次升版从未询问部署、只部署主包却不检查已装按需技能是否落后——均按交付未完成处理。

## 单独获准的私有白名单导出

以下旧导出链不作为公开版本的输入。先核验当前脚本、导出范围和回滚方式，所有内容变动完成后最后打 ZIP；新版名称不含空格，指定版本不自动顺延。

1. 取当前版本：在发布目录找最新的 `Qoder-Optimization - x.y.z` 目录（及其同名 zip）——2026-10-28 起分享包更名为开源版 `Qoder-Optimization`，版本线从 `0.0.1` 起；早期版本在桌面，名为 `Qoder优化 x.y`，脚本 `check-share-docs.js` / `prune-share-packages.cjs` 仍兼容旧名。发布目录以实际为准（本机当前在下载目录下的 `Qoder-Optimization（qoder优化）\`），操作前先 `ls` 确认实际路径。
2. 升版：复制当前版为无空格的新版目录 `Qoder-Optimization-x.y.z`（用户指定版本时严格从其指定；旧版保留作回滚点，不删除）。**目录名、zip 名、VERSION、catalog 和 manifest 的版本必须同批一致**。
3. 同步文档：把全局配置（AGENTS.md / rules / 记忆）的实质变更同步进新版的两份 md：`Qoder-AI编码通用规则.md`、`Qoder-个人规则生成提示词.md`。
4. 重建记忆包：`node ~/.qoder/scripts/pack-generic-memory.js <暂存目录>` —— 自检必须全绿（替换逐条命中、索引与收录一一对应、`[[链接]]` 不悬空、敏感词零命中），**用 `echo EXIT=$?` 确认退出码 0 再继续**（管道会吞退出码，不要 `| tail`）；通过后 `tar -czf` 打包进新版目录，删除其中的旧 tar.gz。
5. 重打 zip：`node ~/.qoder/scripts/pack-folder.js "<新版目录>" "<新版目录>.zip"` —— 使包内顶层目录名与新版本号一致。
5b. 打入自建技能与 MCP 模板：`node ~/.qoder/scripts/pack-share-extras.js "<新版目录>"` —— 产出 `<新版>/skills/`（白名单自建技能）与 `<新版>/mcp/`（占位符版 MCP 配置 + 说明）；**自检必须 exit 0**（技能齐全 + 产物敏感词零命中）。新增自建技能时同步更新脚本里的白名单。**注意：本步会改动包内内容但不会重打 zip——5b 执行后必须重跑第 5 步，再做第 6 步**（否则 zip 落后目录一步）。
6. 双重验证：`node ~/.qoder/scripts/check-share-docs.js "<新版目录>"`（文档清单：yaml 块含 trigger、计数=磁盘实测、旧技能名残留、围栏成对）+ `node ~/.qoder/scripts/verify-share-package.js "<新版目录>.zip" "<记忆包暂存目录>"`（分发物独立复验：结构 / 敏感词零命中 / 链接不悬空 / 与暂存逐文件哈希一致）。两条都必须 exit 0。verify 的第二个参数传「**只含一个顶层导出目录的父目录**」——脚本内部按 `readdirSync(参数)[0]` 拼路径，直接传导出目录本身会 ENOTDIR 崩溃，父目录混入其他文件会取错条目。
6c. 漂移核验（判断"包内是否落后于本机"只能用这条，**不要**用 `md5sum` 裸比 包内↔本机）：`node ~/.qoder/scripts/pack-share-extras.js "<新版目录>" --check` —— 它把本机当前内容用同一套拷贝+脱敏逻辑重算到临时目录再逐字节比对，exit 0 即无陈旧文件。原因：`SCRIPT_SANITIZE` 会**有意**改写少数脚本（实测 3 个：`rules-weekly-audit.js` / `session-budget.js` / `stop-gate.test.js` 里的 `C:\Users\x` 换成 `<用户目录>`），裸比会把这些误报成"陈旧、需要反向覆盖"，照着改就把内网形态样例打回分发包。判据自证：对新版应 exit 0，对上一版应 exit 1 并列出缺失/陈旧条目。
7. 收尾：跑 `node ~/.qoder/scripts/tmp-round-scan.cjs --since <本轮开始>` 列出本轮包产物（超期件只作参考，可能与本机不一致），默认用 `AskUserQuestion` 确认清理范围（推荐＝全部清理本轮包产物；备选＝保留回滚点与证据目录 / 全部保留），确认后精确删除并复扫；用户本轮明确授权自动清理时才可改用 `--apply --include-share-package`，且仍须反馈删除/保留结果。再汇报新版路径、回滚点与「已验证 / 未验证」清单。
