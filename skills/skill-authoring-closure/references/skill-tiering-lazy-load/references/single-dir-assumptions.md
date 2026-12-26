# 分层后的单目录假设审计

先确定工具的问题，再选取数据源。

| 问题 | 读取范围与验收 |
|---|---|
| 常驻层注入了什么 | 查看当前客户端 `skills/`。`skill-collisions.cjs` 只比较双端常驻技能，命中数是启发式线索。 |
| 某名字能否路由 | 用 `skill-load.cjs` 或同版 `collectSkills(root)` 检查常驻、按需、合并别名和启用的插件。停用目录只作恢复来源。 |
| 本地分层是否齐全 | 分别统计 core、library、plugin，核对 `skills-index.json` 及 `SKILLS.md`。迁移库先核验绑定，跨层同名需按诊断核实。 |
| 规则是否悬空 | 查规则、命令、记忆和两层技能的引用。[提及扫描](../../skill-trim-with-capability-transfer/SKILL.md) 排除仍可用的名字，人工复核留痕和未安装能力。 |
| 公开包是否完整 | 在固定源码目录运行 `pack-share-extras.cjs --check` 及仓库验收，核对包内清单与独立安装结果。个人常驻数、已停用目录和本机外部脚本不能充当随包文件。 |

## 排查

在目标仓库执行 `rg -n 'skills-library|skills-disabled|skills-index|collectSkills|skills/' scripts commands`，追踪计数、存在性判断、描述读取和迁移操作。只扫 `skills/` 的实现要确认用途。手工拼接路径时覆盖双客户端、插件缓存和绑定库，优先复用真实收集器。

## 可失败验收

按照[主流程](../SKILL.md)定位报告。夹具分别放入本地常驻、按需和用户级启用插件，构建快照。逐项把插件停用、改动合并别名或制造同名冲突，确认报告能区分多余、过期和重名。恢复并重建后再验正例。旧机器缺少插件收集器时应记录无法核验的范围。
