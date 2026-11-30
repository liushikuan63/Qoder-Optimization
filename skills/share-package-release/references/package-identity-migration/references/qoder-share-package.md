# Qoder 配置分享包的身份迁移

主线判据见 [../SKILL.md](../SKILL.md)。本文件只记本机这一套分享包的具体名字、路径与脚本行为（2026-10-28 现场核实）。

## 身份变更

| 项 | 旧线 | 新线（开源版） |
|---|---|---|
| 包名 | `Qoder优化 x.y` | `Qoder-Optimization` |
| 版本线 | `5.x`（5.5.9 / 5.6.0 / 5.6.1 …） | `0.0.x`，从 `0.0.1` 起 |
| 版本声明 | 目录名带版本 | `VERSION` 文件：首行 `v0.0.1`、次行日期 |
| 目录结构 | 版本目录 + 同名 zip | 目录名 `Qoder-Optimization`，`catalog.json` 里 `package.name/version` 同步 |

切换时间：`VERSION` 与 `catalog.json` 均标 2026-10-27，命令文档记 2026-10-28。

## 当前落点（以现场为准）

- 现行包目录：`D:\project\Qoder-Optimization`（含 `VERSION`、`catalog.json`、`skills-manifest.json`、`skills/`、`commands/`、`hooks/`、`mcp/`、`scripts/`、`plugins/`、`qoder-memory-export-generic.tar.gz`）。
- 历史版本：桌面 `C:\Users\<用户>\Desktop\Qoder优化5.x\` 与同名 zip（5.5.9 / 5.6.0 / 5.6.1 等），作回滚点保留。
- `/update-share-package` 命令文档里写的「发布目录在下载目录下 `Qoder-Optimization（qoder优化）\`」已与现场不符（本机无 `Downloads` 目录），**操作前先 `ls` 实测**，不要照抄文档路径。

## 打包链与脚本

| 脚本 | 作用 | 与改名相关的行为 |
|---|---|---|
| `pack-folder.js` | 打 zip | 包内顶层目录名要与版本口径一致（否则解压套娃） |
| `pack-share-extras.js` | 打入自建技能 + MCP 模板 | 自检 exit 0（技能齐全 + 敏感词零命中）；`--check` 做漂移核验 |
| `pack-generic-memory.js` | 重建通用脱敏记忆包 | 自检：替换逐条命中、索引与收录一一对应、`[[链接]]` 不悬空、敏感词零命中 |
| `check-share-docs.js` | 文档清单校验 | 仍兼容旧名 `Qoder优化 x.y` |
| `verify-share-package.js` | 归档独立复验 | 第二个参数传「只含一个顶层导出目录的父目录」，传导出目录本身会 ENOTDIR |
| `prune-share-packages.cjs` | 版本清理 | 默认预览、`--apply` 才删且进回收站；仍兼容旧名 |

**脱敏源串**：`pack-share-extras.js` 的 `SCRIPT_SANITIZE` 会**有意**改写 3 个脚本（`rules-weekly-audit.js` / `session-budget.js` / `stop-gate.test.js`，把 `C:\Users\x` 换成 `<用户目录>`）。所以「包内 ↔ 本机」不能裸比 md5：会把有意的脱敏误报成「陈旧、需要反向覆盖」，照着改就把内网形态样例打回分发包。判漂移只用 `pack-share-extras.js --check`。

## 改名残留的实证（本机 2026-10-28）

- `~/.qoder/share-package.json` 仍指向 `Desktop\Qoder优化5.5.9\catalog.json`，该目录已不存在 → `skill-load.cjs` 无命中时的分享包候选回退直接 `CATALOG_UNAVAILABLE`。
- 教训：改名/搬家后**注册表里的路径也是身份的一部分**。迁移清单里补一条「重注册包目录」：`node ~/.qoder/scripts/pkg-catalog.cjs register <包目录>`，并用 `pkg-catalog.cjs search "<已知技能名>"` 做正对照、`search "zzz-not-exist"` 做负对照。
- 现场核对方式：`cat ~/.qoder/share-package.json` 与 `ls <包目录>/catalog.json` 对照，两者必须同时存在。

## 迁移收尾清单（本机口径）

1. `VERSION`、`catalog.json` 的 `package.version`、目录/归档名三处同一版本号。
2. `node ~/.qoder/scripts/pack-generic-memory.js <暂存目录>` → `echo EXIT=$?` 为 0。
3. 重打 zip → `node ~/.qoder/scripts/pack-share-extras.js "<包目录>"` → **再重打一次 zip**（extras 改了包内内容但不动 zip）。
4. `check-share-docs.js` 与 `verify-share-package.js` 双双 exit 0。
5. `pack-share-extras.js --check` exit 0（对新版应为 0；对上一版应 exit 1 并列出陈旧条目——这条同时是判据的负对照）。
6. 重注册 `pkg-catalog`，旧线目录保留但不再注册为主入口。
