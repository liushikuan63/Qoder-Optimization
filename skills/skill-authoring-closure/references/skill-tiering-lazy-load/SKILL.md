---
name: skill-tiering-lazy-load
description: "技能分层懒加载 playbook：注入过大时，把 ~/.qoder/skills 拆成「常驻元/高频 + skills-library 按需库」，用 tier-skills 迁移、build-skills-index 重建索引、skill-load 检索；含常驻集拍板、library 回退修补、注入降幅测量、可失败验收、回滚与分享包复现。触发词：技能分层、按需库、skills-library、skill-load 检索。不用于停用合并（skill-trim-with-capability-transfer）、描述瘦身（skill-description-route-cue-rewrite）。"
---

# 技能分层与按需懒加载

## 定位

把「所有技能都注册」改成「常驻元/高频 + `skills-library/` 按需库」：

- `~/.qoder/skills/`：常驻，description 每轮注入
- `~/.qoder/skills-library/`：按需，不注入；用 `skill-load` 检索后 Read

分层迁移处理本地两层。启用的领域插件由插件管理器维护，盘点时单独计数。以下命令以 Git Bash 为例，先把 `QODER_HOME` 设为本次目标客户端的绝对路径，如 `$HOME/.qoder-cn`。

与相邻流程的分工：

| 需求 | 走哪 |
|---|---|
| 停用/合并/能力迁移 | `skill-trim-with-capability-transfer` |
| 单条 description 太长 | `skill-description-route-cue-rewrite` |
| 运行时按需检索 | `skills-router` / `/skill-load` |
| 分层件随分享包 | `update-share-package` |

## 何时用 / 何时不用

用：

- 技能数上百、每轮 description 注入数万字符，影响上下文预算
- 新增/删除技能后，要维持“常驻 + 按需”的边界
- 分层后打包、文档计数、周检、全局自检报红
- 要把库技能恢复常驻，或整批回滚分层

不用：

- 只是 description 太长 → 先做描述瘦身
- 要停用/合并技能 → 走 trim
- 只是 C 盘空间 → 走 `disk-junction-migration`

## 三条前置门禁

1. 根据用户已授权的范围确定常驻集。`tier-skills.cjs` 默认保护基础技能，`skills-router` 始终保留。
2. 迁移前备份并按技能名记录文件清单和内容哈希。用迁移器执行并核对结果，遇到路径冲突或绑定校验失败时保留现场。
3. **硬引用先扫**：`AGENTS.md` / `rules/*.md` / `commands/*.md` 里用反引号点名的技能，要么留在常驻，要么同批把引用改成“先 `skill-load` 再 Read”。库技能不会被自动注入，引用它的规则可能“看得见名字、找不到描述”。

本技能是低频分层维护流程，默认按需加载，不因自称元技能而保留常驻。迁移执行器独立位于 scripts，不随技能目录移动；报告工具按 skill-load 返回的实际目录定位。

## 阶段 1 · 盘点与基线

```bash
node "$QODER_HOME/scripts/skill-load.cjs" skill-tiering-lazy-load
# 从上一步命中的 skill-authoring-closure/SKILL.md 取父目录。迁移后重新定位。
AUTHOR="<主技能绝对目录>"
REPORT="$AUTHOR/references/skill-tiering-lazy-load/scripts/skill-tier-report.cjs"
node "$REPORT" --root "$QODER_HOME" --json
```

随包工具用同版 `build-skills-index.cjs` 的 `collectSkills` 读取常驻、按需和已启用插件，核对快照的名称、路径、层级、别名、描述与数量。常驻字符估算按 `name + description + 4`，与客户端实际注入量分别记录。`skill-load` 查询现场，快照漂移时要单独核验索引。

若主技能位于插件缓存、外置技能库或独立副本中，缺少同版收集器时只能核对普通本地两层。遇到插件登记应从完整可信的同版分享包 `skills/skill-authoring-closure/` 取脚本，显式传入 `--root`。退出 1 表示漂移或重名，2 表示前置失败。

## 阶段 2 · 定常驻集

优先常驻：

- 跨任务必要入口：路由、验证、交付与当前常用工作流；降量、分层、审计等专项默认按需，不凭元技能标签扩大常驻集
- 跨域高频：一周会用 ≥3 次的技能
- 硬引用：AGENTS/rules/commands 点名的技能
- 入口：`skills-router` 及其依赖（`skill-load.cjs` / `build-skills-index.cjs` / `tier-skills.cjs` 不随技能移动）

单领域、项目专用、低频技能进库。不要为了“可能用到”把库技能搬回常驻，那等于把注入成本加回来。

新增前用 `node "$QODER_HOME/scripts/carrier-preflight.cjs" --type skill --name <名> --path "$QODER_HOME/skills-library/<名>/SKILL.md"` 检查同类和层级。手工新增后用 `build-skills-index.cjs` 更新派生索引。

## 阶段 3 · 迁移与索引

```bash
node "$QODER_HOME/scripts/tier-skills.cjs" --demote a,b        # 按指定名单预演
node "$QODER_HOME/scripts/tier-skills.cjs" --demote a,b --apply
node "$QODER_HOME/scripts/build-skills-index.cjs" --check       # 复核 SKILLS.md
```

- 默认只预览，明确名单后再加 `--apply`。不带名单的默认计划可能涉及全部非保护技能。`--keep` 仅当次保留，`--promote` / `--demote` 会更新 `skills-resident.json`。
- 执行器在迁移中更新索引和可读目录。迁移后重定位报告工具并独立核对快照，出现失败先检查恢复记录和已有改动。
- 比较前后的相对路径和文件哈希时只移除最外层 `skills/` 或 `skills-library/` 前缀，保留所有脚本、参考文件与子目录名。

## 阶段 4 · 路由接线

- `skills-router`（常驻）：描述里必须写清“不检索等于这些技能不存在”，给 2-3 个正例查询；计数用实测值，不手写。
- `commands/skill-load.md`：`/skill-load "<关键词>"` 指向 `skill-load.cjs`。
- `AGENTS.md`：加一条“领域任务先 `skill-load`，命中就 Read；查不到换同义词，仍无才自行处理”。
- 验证正/负查询：

```bash
node "$QODER_HOME/scripts/skill-load.cjs" "postgresql 索引"   # 已安装时应命中真实路径，0
node "$QODER_HOME/scripts/skill-load.cjs" "zzz-no-such"      # 期望 NO_MATCH，3
```

负对照必须真跑：只验证“能查到”不能证明“查不到时会报错”。

## 阶段 5 · 修补单目录假设

按[单目录假设审计](references/single-dir-assumptions.md)区分常驻注入、可路由能力、实际安装和公开源码的计数。

## 阶段 6 · 可失败验收

| 判据 | 命令 | 期望 |
|---|---|---|
| 索引与磁盘一致 | `node "$REPORT" --root "$QODER_HOME"` | exit 0，声明数、名称、路径和层级一致 |
| 无技能丢失 | 本地技能迁移前后对照 | core + library 总数与文件哈希一致，插件清单另核 |
| 检索可用 | 正/负查询各一条 | 正例 exit 0 且路径正确，负例 `NO_MATCH` exit 3 |
| 周检不新增红 | `node "$QODER_HOME/scripts/rules-weekly-audit.js" --no-fix` | 与迁移前对比，新增告警 0 |
| 往返可逆 | 在隔离副本用同一非保护技能执行 `--promote`、`--demote` 并各加 `--apply` | 计数和文件内容复原，核对常驻偏好 |
| 分享包 | 按 `share-package-release` 当前仓库流程 | 工具、路由、命令和说明齐全，独立实装后核验 |
| 注入面 | 新会话的技能列表 | 按实际客户端检查常驻条目与注入成本 |

既有红与新增红分开写；不要把“本来就红”算成本轮成果，也不要把“我改红的”当缺陷放着。

## 回滚

用 `--restore <本次移动的名单>` 预览并加 `--apply` 恢复。仅在确实需要全库回常驻时使用 `--restore-all`。核对最初备份的常驻偏好、索引、内容哈希与正反查询。遇到并发写入保留当前内容，逐项核实。

## Resources

- `scripts/skill-tier-report.cjs` — 只读盘点/验收（`--root` 可指夹具，`--top N`，`--json`）。
- `references/single-dir-assumptions.md` — 各工具的具体补法、通用 grep 审计、哪些工具不该看库。
- 客户端工具位于 `$QODER_HOME/scripts/`，包括 `tier-skills.cjs`、`build-skills-index.cjs`、`skill-load.cjs` 和 `rules-weekly-audit.js`。
