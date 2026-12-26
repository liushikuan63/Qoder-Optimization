---
name: memory-link-and-credential-audit
description: "审计记忆的 [[链接]] 悬空与明文凭据泄露。按文件名和 frontmatter name 解析，核对用户及项目作用域，按编辑距离或包含关系查候选，精确重指向或降级。修改前备份，凭据只使用已批准的存储方式，全程不回显。触发词：记忆审计、悬空链接、链接图修复、凭据审计、memory link broken、memory-link-graph-repair、verify-global-setup、rules-weekly-audit。"
---

# 记忆链接与凭据审计

先确认目标客户端、项目范围与读写授权。只读审查用 `--scan` 和 `--candidates`，只记录必要的脱敏结论。

## Phase 1: 链接审计

### 记忆链接图修复（原 memory-link-graph-repair）

以下使用 Git Bash，`QODER_HOME` 默认为 `~/.qoder`。运行前设为本次授权的客户端绝对目录，国内版通常是 `$HOME/.qoder-cn`。从检索返回的 `SKILL.md` 所在目录调用脚本。

```bash
export QODER_HOME="<客户端绝对目录>"
node "$QODER_HOME/scripts/skill-load.cjs" memory-link-and-credential-audit
AUDIT="<本技能绝对目录>/scripts/repair-memory-links.cjs"
node "$AUDIT" --scan
node "$AUDIT" --candidates
```

- `--scan` 输出可解析数、悬空数、悬空来源和名字。扫描成功时退出 0，验收时另看悬空计数。输出含链接名称，仅在受信任的本机查阅。
- 读取用户的 `memory/` 和各项目 `projects/<项目名>/memory/` 直属的 UTF-8 Markdown 文件，包含 `MEMORY.md` 索引。链接目标按文件名去掉 `.md` 与 frontmatter 的 `name` 双解析，索引本身不作目标。普通链接支持中文、字母、数字、空格、点、下划线、连字符和斜杠。跳过反引号及波浪线围栏和单行反引号代码。
- 同一作用域的别名冲突列为悬空。项目内先查该项目，再查用户记忆。用户或其他项目引用项目文件时，用全限定名 `[[projects/<项目名>/memory/<文件名>]]`，可带 `.md`。检查脚本按已扫描文件解析，客户端点击跳转另验。
- `--candidates` 按编辑距离 ≤ 3 或包含关系查找同作用域内的候选；同文件的多个别名计一次。历史删除记录可人工核对；尊重删除意图。

### 修复操作与回退

逐项核实语义，将重命名或合并后的条目指向实际目标。跨项目引用先核对目标并手工补完整路径，必要时降级为纯文本保留上下文。仅凭名字相似无法确认语义，须人工处理例外。

只有全部待修改文件都在授权范围内，且已核对候选与降级策略后，才可用 `node "$AUDIT" --fix` 批量应用。它按原文位置处理同一次扫描中的所有悬空项。唯一候选重指向文件名，无候选、多候选或别名冲突时去掉标记，保留原文。局部任务只备份并定点编辑获准条目。

工具在写入前备份每份待改文件。完整包用同版 `backup-file.js` 管理相邻备份；独立副本在原文件旁保留唯一后缀备份。校验文件内容、逐文件替换并复扫。遇到失败会尝试回退已改文件，若并行写入导致内容变化，保留新内容并提示人工核对备份。回退前先比对当前文件与本轮差异。

## Phase 2: 凭据收敛

### 扫描目标

记忆正文中的明文：
- 口令 / 密码 / password
- token / secret / API key
- 内网地址 + 端口组合（可定位到具体服务）

### 处置规则

1. 报告只列类别、位置和数量，省略口令、令牌、内部地址等原文。备份与审计记录按原文件的敏感级别保管。
2. 仅按用户已经明确批准的方式管理秘密。白名单以当前环境的实际授权为准，文档示例、历史文件名和旧条目不能确定权限。
3. 获准清理时先核验已批准的安全存储与访问边界，再将正文替换为无秘密指针，索引只保留名称与简短说明。复扫正文、索引及拟分发目录。

## Phase 3: 复验

1. 对照前后两次 `node "$AUDIT" --scan` 的范围、计数与残留项。复核改动、备份、有效链接、降级项及代码示例。悬空数仍非零时记录具体残留。隔离回归使用 `node --test scripts/repair-memory-links.test.cjs`。
2. 单独核实敏感内容边界与授权范围，给出脱敏结果和待处置项。旧环境若安装了 `verify-global-setup.js`，可另作交叉验证。
3. 规则改动复跑 `node "$QODER_HOME/scripts/rules-weekly-audit.js" --no-fix`，检查新增告警。守卫改动另跑相关测试。链接扫描、凭据检查、规则周检分别记录结果。
4. 分享包变更走 `share-package-release` 的公开仓库和成品验收。历史 `pack-generic-memory.js` 与 `pack-share-extras.js` 属于本机旧版导出流程。公开包里的通用记忆以当前受审源码为准。

## 相关任务

- 新增规则、技能或 hook 前置检查用 `carrier-preflight.cjs`。
- 新记忆写入遵循目标环境的 `AGENTS.md` 和授权边界。
- 凭据泄露检查的正反例参见 `falsifiable-secret-scan-closure`。

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `memory-bank-divergence-repair` → [references/memory-bank-divergence-repair/SKILL.md](references/memory-bank-divergence-repair/SKILL.md)
- `memory-entry-update` → [references/memory-entry-update/SKILL.md](references/memory-entry-update/SKILL.md)
