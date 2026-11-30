---
name: share-package-rebuild-triage
description: "分享包重打的 6 类异常分诊：版本号被并行会话占用需顺延、cp -r 后 zip 条目翻倍（嵌套目录）、check-share-docs 文档计数与磁盘不一致、pack-share-extras 敏感词命中内网绑定技能（应入 NO_SHIP_SELF_BUILT）、verify 暂存目录误选（按 MEMORY.md 标志定位）、最终产物回环（解包逐文件 SHA-256 + 旧包必判红）。触发词：分享包重打失败、版本号冲突、zip 条目翻倍、文档计数不一致、敏感词误报、暂存目录 EACCES、产物回环、成品复验。happy-path→/update-share-package。"
---

# 分享包重打分诊

`/update-share-package` 走线性 happy-path（升版→同步→重建→打包→验证）。本技能覆盖该路径之外的 5 类失败模式，提供判据与正确做法。

## 规则 1：版本号被并行会话占用 → 顺延

**判据**：`ls <发布目录> | grep 'Qoder-Optimization\\|Qoder优化'` 显示 `<包名> - X.Y.Z.zip`（旧名 `Qoder优化X.Y.Z.zip`）存在，但本地同名目录不存在或内容不是本机会话的产物。

**误判路径**：直接重打会覆盖他人产物（并行会话的 5.4.6.zip 被本会话的 5.4.6 覆盖）。

**正确做法**：顺延到 `X.Y.(Z+1)`，复制 `X.Y.Z` 目录（或上一个本地存在的版本）为新版。

**关联**：命令步骤 1-2。

## 规则 2：cp -r 后 zip 条目翻倍 → 嵌套目录

**判据**：`unzip -l <zip>` 条目数 ≈ 预期的 2 倍（如实例 181→362）。

**误判路径**：以为打包成功，实际包内多嵌了一层目录（如 `Qoder-Optimization - 0.0.2/Qoder-Optimization - 0.0.2/...`；旧名时期同形态为 `Qoder优化5.4.5/Qoder优化5.4.6/...`）。

**正确做法**：
1. `unzip -l <zip> | head -20` 检查顶层目录名
2. 重新 cp 时去掉多余层级：`cp -r <源>/* <目标>/` 而非 `cp -r <源> <目标>/`（后者会把源目录本身也复制进去）
3. 重打 zip 后再验条目数

**关联**：命令步骤 2、5。

## 规则 3：文档计数漂移 → 以磁盘实测为准

**判据**：`check-share-docs.js` 报 "文档 N vs 实测 M"（如 "文档 77 vs 实测 82"）。

**误判路径**：以为脚本算错，手动改脚本计数。

**正确做法**：
1. 磁盘实测为准（`find <目录> -name '*.md' | wc -l`）
2. 同步文档台账（`Qoder-AI编码通用规则.md` 或 `Qoder-个人规则生成提示词.md` 里的技能清单）
3. 补齐漏列的文档或删除多列的条目
4. 重跑 `check-share-docs.js` 确认 exit 0

**关联**：命令步骤 6。

## 规则 4：敏感词命中内网技能 → 归入 NO_SHIP_SELF_BUILT

**判据**：`pack-share-extras.js` 报某自制技能的 description 命中敏感词（如含企业邮箱域名、内网项目名、服务器编号）。

**误判路径**：改描述去掉敏感词——会破坏路由线索（描述是触发器，删了就匹配不到）。

**正确做法**：
1. 把该技能名加入 `pack-share-extras.js` 的 `NO_SHIP_SELF_BUILT` 数组
2. 脚本会自动将其标记为 `self-built-local-only`，描述替换为 "（本机专用技能，描述含环境信息，不随包分发）"
3. 不改描述原文

**当前清单**（`pack-share-extras.js:96-100`）：
- `merge-inbound-qoder-package`
- `MonitorApp-server-service-inventory`
- `coremail-webmail-automation`
- `dual-track-server-deploy-verify`
- `endpoint-offline-command-rejected`
- `frontend-deploy-base-assert-and-verify`

**关联**：命令步骤 5b。

## 规则 5：暂存目录误选 → 按 MEMORY.md 标志定位

**判据**：`verify-share-package.js` 的第二个参数（STAGE）传错，脚本内部 `readdirSync(STAGE)[0]` 取到 `/tmp` 下的无关目录（如 `.X11-unix`），撞 EACCES 或 ENOTDIR。

**误判路径**：以为脚本有 bug，改脚本逻辑。

**正确做法**：
1. 脚本已修复（`verify-share-package.js:114-121`）：改为 `stageEntries.find(e => fs.existsSync(path.join(STAGE, e, 'MEMORY.md')))` 按 MEMORY.md 标志定位真暂存
2. 传参时给 STAGE 的**父目录**而非 STAGE 本身（脚本内部会找含 MEMORY.md 的子目录）
3. 若 STAGE 下无含 MEMORY.md 的子目录，脚本会报 "[比对] 暂存目录 ... 内无含 MEMORY.md 的子目录"

**关联**：命令步骤 6。

## 规则 6：最终产物回环验收 → 只看解包后的成品

**判据**：`check-share-docs.js` 与 `verify-share-package.js` 都 exit 0，但桌面 zip 解出来的内容仍与本轮源目录不一致（或新脚本没进包、白名单重复项让计数虚高）。

**误判路径**：拿"脚本跑绿""目录已更新"当交付完成，只比目录不比 zip；把 `references/` 章节计入独立规则导致计数失真。

**正确做法**：

1. 独立暂存目录构建，验证日志与备份留在包外；包内不放 `.bak`、临时导出或验证记录。
2. 目录↔清单双向核对：清单里每条都能在磁盘找到，磁盘每个待发文件都在清单里（重复白名单项按去重后计数，参考章节不单独计规则）。
3. 运行**包内**脚本的自测，而不是只跑本机同路径脚本。
4. `unzip` 重新解压成品，逐文件 SHA-256 与暂存比对；旧版本包必须比对失败（漂移必判红的负对照）。
5. 交付目标位置（桌面）落地后再次复验解压结果，不以源目录状态代替成品。

**关联**：命令步骤 3–6c。

## 生产者、消费者与远端资产

1. 公开仓库是公开版本的交付源；本机私有导出器与仓库组包器不是同一实现，不互相覆盖，也不全量拷贝用户配置。发布源限定为获审阅的 Git 提交与明确文件清单，排除本机队列、备份、未跟踪文件、凭据与日志。
2. 版本同时核对 tag、VERSION 首行、catalog.package.version、manifest.version、文档、ZIP 名及唯一顶层目录；命名不带空格。日期独立存于 VERSION 第二行，数量由实际包内文件计算。
3. 在隔离 HOME 中用包内脚本实际执行 register、search、install 的预演与安装，核对内容摘要；测试数字 1 与历史字符串 schema，未知 schema、损坏指针和错误 source/install 必须报错，失败不能覆盖有效登记。
4. set -o pipefail 下不要把 unzip 等长输出管给 grep -q；先完整获取列表，再独立判定所需与禁止条目，并保留生产者退出码。
5. 发布后查询平台返回的真实附件名和下载地址；实际下载 ZIP 与校验文件，核对大小、SHA-256、版本及逐文件范围。存在同名附件时必须下载比内容，不一致就停止该发布动作，不静默跳过或替换，也不改旧标签。
6. 本地构建、真实 CI、上传、公开下载和安装检索分别留本轮证据；认证下载成功不能冒充匿名可达，文件存在不能冒充安装可用。人工语义复读也不能由数字集合或术语检查代替。

## 边界

- **不改脚本逻辑**：规则 4/5 的脚本修复已在来源会话（b1a88b43）完成，本技能只记录分诊知识。
- **不替代 /update-share-package**：happy-path 仍走原命令，本技能只在报错时接管。
- **与 merge-inbound-qoder-package 的分工**：并入外部回流包走 `merge-inbound-qoder-package`；本机出包走 `/update-share-package`；两者失败时分诊走本技能。

## 来源

会话 b1a88b43（2026-10-21）：3 轮重打分享包（5.4.7→5.4.8→5.4.9）遇到的全部失败模式。详细案例见 `references/failure-patterns.md`。
