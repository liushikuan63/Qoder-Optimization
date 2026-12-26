# Qoder 配置分享包的身份迁移

这是 2026-10-28 从个人 5.x 导出包迁到开源仓库时的历史案例。通用判据见[身份迁移](../SKILL.md)，现行构建和验证命令见[公开仓库流程](../../qoder-optimization.md)。

## 身份变更

| 项 | 旧线 | 新线（开源版） |
|---|---|---|
| 包名 | `Qoder优化 x.y` | `Qoder-Optimization` |
| 版本线 | `5.x`（5.5.9 / 5.6.0 / 5.6.1 …） | `0.0.x`，从 `0.0.1` 起 |
| 版本声明 | 目录名带版本 | `VERSION` 文件：首行 `v0.0.1`、次行日期 |
| 目录结构 | 版本目录 + 同名 zip | 目录名 `Qoder-Optimization`，`catalog.json` 里 `package.name/version` 同步 |

切换时间：`VERSION` 与 `catalog.json` 均标 2026-10-27，命令文档记 2026-10-28。

## 历史构建差异

旧版 `pack-share-extras.js` 读取本机清单，按 `SCRIPT_SANITIZE` 对部分脚本替换路径。文件内容差异需要依据当时的脱敏规则核对。复查旧包时保留原始归档，检查单层根目录、通用记忆归档、清单和实际分发文件。

公开仓库从固定提交构建。`node scripts/pack-share-extras.cjs . --check` 用于核对仓库生成物。另用构建清单、解包后的文件名与哈希验证分发结果。

## 改名残留的实证（本机 2026-10-28）

- `~/.qoder/share-package.json` 仍指向 `Desktop\Qoder优化5.5.9\catalog.json`，该目录已不存在 → `skill-load.cjs` 无命中时的分享包候选回退直接 `CATALOG_UNAVAILABLE`。
- 切换目录时还要迁移消费者登记。先在隔离客户端备份现有指针，用 `node "$QODER_HOME/scripts/pkg-catalog.cjs" register "<新包目录>"` 重新登记，再核对指针与实际 `catalog.json` 路径。
- 运行同一工具的 `search "<已知技能名>"` 和 `search "zzz-not-exist"`，验证正例定位到新目录、负例无命中。保留旧包和原登记备份作为回滚点。
