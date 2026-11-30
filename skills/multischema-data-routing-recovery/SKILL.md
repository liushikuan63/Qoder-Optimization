---
name: multischema-data-routing-recovery
description: "多 schema 同库同名表的数据路由诊断与回迁：监控面板数据陈旧、指标/告警/配置写进非目标 schema、怀疑 search_path 漂移、需把增量数据迁回目标 schema。覆盖 MAX(collect_time) 新鲜度对比、pg_db_role_setting 与 Druid connection-init-sqls 双源排查、按主键 UPSERT、唯一键与列漂移、setval 序列同步、改配置重启与新旧 schema 对照复验。触发词：多 schema 写错、数据写错 schema、search_path 漂移、connection-init-sqls、增量数据回迁、同名表副本。"
---

# 多 Schema 数据路由诊断与回迁恢复

## 适用场景

使用本技能处理以下问题：

- 同一数据库实例内有多个 schema（例如 legacy_schema、MonitorApp、exampleapp、service_schema），同名表各有副本，数据却写进非目标 schema。
- 监控面板、告警详情、拓扑或配置页出现旧数据、前后端不一致、某张表不再更新。
- 需要把某个 schema 的增量数据迁回目标 schema，并确保后续写入不再漂移。
- 怀疑 search_path、currentSchema、Druid connection-init-sqls 或连接池导致路由错误。

不适用：

- 单库单 schema 的普通数据迁移、备份恢复。
- 纯查询性能优化、表结构设计评审。
- 跨数据库实例迁移（跨实例另走 pg_dump、逻辑复制或专用同步工具）。

## 核心模型

### 写入路由由连接初始化决定

查询时写 `SET search_path` 只影响当前会话，不能证明应用会写对 schema。写入落点由连接建立时的配置决定：

| 层级 | 位置 | 生效范围 | 典型现象 |
|---|---|---|---|
| 模块连接初始化 | Druid `connection-init-sqls`（部署目录 `config/application-highgo.yml`、仓库 `src/main/resources/application-highgo.yml`、`deploy/` 副本） | 仅该模块连接池 | 只有部分模块写错，另一些正常 |
| 库/角色默认 | `pg_db_role_setting`（`ALTER DATABASE` / `ALTER ROLE`） | 所有未显式覆盖的新会话 | 多数模块一起写错，配置里却看不到 search_path |
| 会话级 | `SET search_path`、JDBC `currentSchema` | 当前连接 | 手工查询结果与应用写入不一致 |

瀚高/PostgreSQL 的 `connection-init-sqls` 配置多条语句时必须是 YAML 列表；写成单个字符串只会执行一条。修改后 Druid 连接池仍持有旧连接，必须重启对应模块才生效。

### 同名表不等于同一张表

每个 schema 有独立的表和序列。先判断哪一侧是业务权威源、哪一侧是历史副本，再决定迁移方向。判断依据是数据新鲜度、业务归属和用户确认，不是表名相同。

## 安全边界

1. 先只读取证，再写入。未取得明确授权前，不改配置、不写数据、不重启服务。
2. 改任何已有文件前先备份，并记录精确回滚命令与备份路径。
3. 禁止无条件 `DELETE` / `TRUNCATE` / `DROP`；回迁使用增量 UPSERT，不删除源数据。遇到无法在不删数据前提下解决的冲突，停下询问。
4. 服务重启、库级默认 search_path 变更、源数据清理都属于生产红线，逐项取得明确批准。用精确 systemd 单元重启，禁止宽泛 kill。
5. 凭据、内网地址不入技能文件、脚本、日志或汇报；从环境变量或本机凭据文件读取。
6. 任何按模式选择对象的操作（表白名单、进程、文件）先打印命中清单，并挑一个「本不该命中」的样例做负对照，确认后再执行。

## 执行流程

### 阶段 1：只读取证

目标：用证据回答「数据现在写到哪里、应该写到哪里、为什么」。

1. 确认连接库、当前用户、当前会话的 `SHOW search_path` 与 `current_schema()`。
2. 对比候选 schema 的新鲜度与行数：指标表看 `MAX(collect_time)`，告警表看 `MAX(create_time)`，终端表看 `MAX(last_heartbeat)`；同时记录 `COUNT(*)`。
3. 查库级/角色级默认：`pg_db_role_setting` 中 `setdatabase=0` 表示所有库、`setrole=0` 表示所有角色；不要只看当前会话的 `SHOW search_path`。
4. 查各模块连接初始化：在部署目录和仓库中搜索 `connection-init-sqls`、`search_path`、`currentSchema`，逐个模块列出实际值和是否覆盖。
5. 查目标表的约束、列差异和序列现状，为迁移方案提供依据。

把结果整理成一张短表：schema、关键表最新时间、行数、是否持续增长、配置是否覆盖、判定。

常见误判：

- 只查了 `legacy_schema`，没查另一个 schema，就断定「数据不再更新」。
- 用 MCP 的 `execute_sql_*` 看到 `current_schema=public`，就以为应用也在这个 schema；MCP 连接与业务连接不是同一套初始化。
- 看到应用配置里没有 search_path，就忽略库级默认。

### 阶段 2：确认目标 schema 与授权

1. 向用户确认今后统一使用的目标 schema。若用户中途改变方向，立即停止，丢弃按旧方向编写的脚本和迁移清单，按新方向重新取证；不要把两个方向的数据混在一起。
2. 给出执行清单：目标/源 schema、显式表白名单、每表预计新增行数、大表时间窗、要改的配置文件、要重启的模块、是否改库级默认、回滚路径。
3. 数据写入、服务重启、库级默认变更、源数据清理分别取得明确批准。只确认方案不等于授权写入。

**停止条件**：目标 schema 不明确、用户方向与现有脚本不一致、唯一键冲突无法在不删数据的前提下解决、列类型不兼容、库级变更影响面未评估。任一命中就停，不要「先做了再说」。

### 阶段 3：备份与数据回迁

1. 备份服务器部署配置与仓库源码配置（`.bak-<时间戳>`），记录库级回滚 SQL 和各表迁移前行数、关键时间戳。
2. 建立显式表白名单：只迁移属于目标业务的同名表；把其他系统的表、备份表、历史表明确排除，并列出被排除项供用户核对。不要用 `LIKE '%t_%'` 直接生成迁移清单。
3. MCP 只读时改用 Node `pg` 直连写操作。把迁移代码用 Write 工具落成 `.cjs` 脚本，凭据从环境变量读取；不要用 `node -e` 传含中文、引号或长 SQL 的代码。
4. 逐表迁移：
   - 取源表与目标表的列交集，显式列出列名，禁止 `SELECT *`。
   - 优先按主键做 `INSERT ... SELECT ... ON CONFLICT (pk) DO UPDATE`。
   - 唯一键不是主键时（例如 `(user_id, topo_key)`），按该唯一键 UPSERT，并只更新业务列。
   - 同一张表同时存在主键冲突和业务唯一键冲突时，单个 `ON CONFLICT` 无法同时覆盖，停止并单独设计；不要用删除目标行来绕过。
   - 大表（指标、日志）按时间窗限量迁移，先 dry-run 看行数与 SQL，再执行；逐表事务、逐表计数。
   - 源表多出的列、目标表缺少的列都要打印出来；无法映射的列跳过并说明。
5. 迁移后同步序列：对每个有 serial/identity 的列调用 `pg_get_serial_sequence`，用 `setval` 对齐 `MAX(id)`；无序列或列不存在的表跳过并列出。

### 阶段 4：修改路由配置

1. 优先改模块级：在每个相关模块的 `connection-init-sqls` 中补 YAML 列表，保留 `SET client_encoding`，并加入 `SET search_path TO <target>, <fallback>, public`。所有模块都要对齐，包括当前没有症状的模块。
2. 库级默认只在用户明确批准后修改。改前评估同库其他应用（可能依赖旧默认），记录回滚：`ALTER DATABASE <db> SET search_path = '<old_value>';`。
3. 同步仓库源码与 `deploy/` 副本。只改服务器部署目录、不改源码，下一次发布就会回退。

### 阶段 5：重启与验收

1. 用精确 systemd 单元逐模块重启：`systemctl restart <unit...>`；等待 `active`、端口监听、启动完成标记，不要只看进程存在。
2. 等待至少一个采集周期，验证：
   - 目标 schema 的关键时间戳继续推进；
   - 旧 schema 的时间戳保持不变（负向对照）；
   - 迁移行数与预期一致；
   - 每个有序列的表 `last_value >= MAX(id)`；
   - 页面或接口数据与库内数据一致（有前端时用真实浏览器验证）。
3. 任一验收项失败：保留现场，先回滚配置或库级默认，再排查。不要删除已迁移数据来「恢复原状」。

### 阶段 6：收尾

- 保留配置备份与回滚 SQL，把证据写入工作队列或项目记录。
- 源 schema 的旧数据默认保留；是否清理另行审批。
- 同步更新仓库配置、部署副本和相关文档，避免下次发布回退。

## 实测失败模式

来源：2026-10-15 示例监控平台多 schema 数据写错与回迁会话。

1. 用户先要求改查另一个 schema，随后改为强制切回目标 schema；返工来自未先冻结目标。
2. 库级默认 `search_path=public,MonitorApp`，仅 endpoint 模块有覆盖，其余 5 模块全部写错；只看单个模块配置会漏判。
3. dbhub 只读，DDL/写操作必须换 Node pg；MCP 查询的 `current_schema` 不能代表业务连接。
4. `t_topo_layout` 主键 UPSERT 撞业务唯一键 `(user_id, topo_key)`，改按唯一键处理后成功。
5. 源表多出 `user_id_account` 列，首次迁移报列不存在；改为列交集后成功。
6. 序列同步遇到没有 `id` 列的表（`config_device`）报错；改为逐列检测 `pg_get_serial_sequence` 并跳过。
7. 只改配置不重启，连接池继续用旧 search_path；重启后新旧 schema 的写入才真正切换。
8. 只改部署目录不同步源码，下一次发布会把错误路由带回来。

## 验收清单

- [ ] 目标 schema 的关键时间戳在重启后推进，旧 schema 停止推进。
- [ ] 迁移表行数与预期一致，关键表抽样数据正确。
- [ ] 每个有序列的表 `last_value >= MAX(id)`；无序列表已明确列出。
- [ ] 相关服务单元 `active`、端口监听、日志有启动完成标记。
- [ ] 服务器与仓库配置都包含 YAML 列表形式的 `SET client_encoding` 与 `SET search_path`。
- [ ] 配置备份、库级回滚 SQL、回填/回滚脚本路径已记录。
- [ ] 有前端时，真实浏览器中的面板数据与库内数据一致。
- [ ] 技能文件、脚本、日志和汇报中没有凭据或内网地址。

## 回滚清单

1. 配置文件：用 `.bak-<时间戳>` 覆盖回原文件，重启对应模块。
2. 库级默认：执行记录下来的 `ALTER DATABASE <db> SET search_path = '<old_value>';`。
3. 数据：回迁使用增量 UPSERT，不自动删除；若必须撤回，先基于迁移前快照/备份设计并取得批准。
4. 验证回滚：重启后再次检查新旧 schema 的新鲜度与行数，确认写入落点恢复。

## 资源

- `references/diagnosis-queries.md`：只读诊断 SQL、配置检查命令、迁移后对照查询。
- `references/migration-template.cjs`：Node pg 迁移模板，默认 dry-run，含列交集、主键/唯一键 UPSERT、序列同步；使用前必须按实际表白名单修改并先在副本上验证。
