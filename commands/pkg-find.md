---
name: pkg-find
description: 从分享包索引按关键词检索技能 / 脚本 / 命令 / 插件 / MCP，并在发现可安装或可更新条目时主动询问是否安装/更新。触发词：找技能、检索技能、安装技能、技能包、有没有技能、技能清单
---

# /pkg-find —— 从分享包索引检索并按需安装/更新

从当前客户端根目录（Qoder 的 `~/.qoder` 或 Qoder CN 的 `~/.qoder-cn`）运行检索命令。流程与判据见 `skills/skills-router/SKILL.md` 及其 `skills/skills-router/references/route-commands.md`「包检索与安装更新」。

```bash
node scripts/pkg-catalog.cjs search "$ARGUMENTS"
```

- 首次使用先登记：`node scripts/pkg-catalog.cjs register <分享包目录>`。
- 完整版默认使用 `--skills-scope all`，按已选插件与工作流范围提供技能。用户已同意的整包安装无需逐项征询。
- 规则版发现缺失项或版本差异时只能整套安装或更新，先核对输出的 `install-package.cjs --dry-run` 再询问是否应用；规则版拒绝 `pkg-catalog install <id>`。单项加装或更新需使用完整版包。
- 完整版单项检索出现 `NEXT_ACTION: ASK_INSTALL_OR_UPDATE` 时，使用 `AskUserQuestion` 给出安装/更新、查看差异、保持现状三选一。获得明确选择后再写盘。
- 单项新增技能默认进按需库，交互安装时询问是否常驻，也可用 `--tier core|library` 指定。更新沿用唯一的现有层级，换层用 `tier-skills.cjs`。
- 单项安装先预演，确认后 `--apply`；更新先三路比对并备份，保留本地较新或自改内容；装完重建索引并跑 `skills-doctor`。
