# 只读诊断 SQL

使用本文件中的查询完成阶段 1（只读取证）。所有查询均为只读，不修改数据。

## 1. 当前会话信息

```sql
SELECT current_database() AS db,
       current_user AS usr,
       current_schema() AS cur_schema,
       SHOW search_path AS search_path;
```

## 2. 候选 schema 新鲜度对比

按业务表类型选择对应时间字段，对比各 schema 的最新时间和行数。

### 指标表（按 collect_time）

```sql
SELECT 'legacy_schema' AS schema,
       MAX(collect_time) AS latest,
       COUNT(*) AS rows
  FROM legacy_schema.t_metric_data
UNION ALL
SELECT 'MonitorApp', MAX(collect_time), COUNT(*)
  FROM MonitorApp.t_metric_data;
```

### 告警表（按 create_time）

```sql
SELECT 'legacy_schema' AS schema,
       MAX(create_time) AS latest,
       COUNT(*) AS rows
  FROM legacy_schema.t_alarm_log
UNION ALL
SELECT 'MonitorApp', MAX(create_time), COUNT(*)
  FROM MonitorApp.t_alarm_log;
```

### 终端表（按 last_heartbeat）

```sql
SELECT 'legacy_schema' AS schema,
       MAX(last_heartbeat) AS latest,
       COUNT(*) AS rows
  FROM legacy_schema.t_endpoint
UNION ALL
SELECT 'MonitorApp', MAX(last_heartbeat), COUNT(*)
  FROM MonitorApp.t_endpoint;
```

## 3. 库级 / 角色级 search_path 默认

```sql
SELECT COALESCE(d.datname, 'ALL DATABASES') AS database,
       COALESCE(r.rolname, 'ALL ROLES') AS role,
       s.setconfig AS search_path_config
  FROM pg_catalog.pg_db_role_setting s
  LEFT JOIN pg_catalog.pg_database d ON d.oid = s.setdatabase
  LEFT JOIN pg_catalog.pg_authid r ON r.oid = s.setrole
 ORDER BY d.datname, r.rolname;
```

说明：
- `setdatabase = 0` 表示对所有库生效。
- `setrole = 0` 表示对所有角色生效。
- 不要只看当前会话的 `SHOW search_path`，它可能被会话级 SET 覆盖。

## 4. 各模块连接初始化配置

在部署目录和仓库中搜索：

```bash
# 部署目录
grep -rn 'connection-init-sqls\|search_path\|currentSchema' \
  /home/<user>/monitoring/deploy-*/config/application-highgo.yml

# 仓库源码
grep -rn 'connection-init-sqls\|search_path\|currentSchema' \
  src/main/resources/application-highgo.yml deploy/
```

逐模块记录：
- 模块名
- 是否有 `connection-init-sqls`
- 值是否为 YAML 列表（多条语句必须是列表，单字符串只执行一条）
- 是否包含 `SET search_path`
- 是否覆盖库级默认

## 5. 目标表约束与列差异

### 主键

```sql
SELECT kcu.constraint_name,
       array_agg(kcu.column_name ORDER BY kcu.ordinal_position) AS pk_columns
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema
 WHERE tc.table_schema = 'legacy_schema'
   AND tc.table_name = 't_topo_layout'
   AND tc.constraint_type = 'PRIMARY KEY'
 GROUP BY kcu.constraint_name;
```

### 唯一约束

```sql
SELECT tc.constraint_name,
       array_agg(kcu.column_name ORDER BY kcu.ordinal_position) AS unique_columns
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema
 WHERE tc.table_schema = 'legacy_schema'
   AND tc.table_name = 't_topo_layout'
   AND tc.constraint_type = 'UNIQUE'
 GROUP BY tc.constraint_name;
```

### 列差异（源 vs 目标）

```sql
SELECT COALESCE(s.column_name, t.column_name) AS column_name,
       CASE WHEN s.column_name IS NOT NULL THEN 'Y' ELSE 'N' END AS in_source,
       CASE WHEN t.column_name IS NOT NULL THEN 'Y' ELSE 'N' END AS in_target,
       COALESCE(s.data_type, t.data_type) AS data_type
  FROM (SELECT column_name, data_type
          FROM information_schema.columns
         WHERE table_schema = 'MonitorApp' AND table_name = 't_topo_layout') s
  FULL OUTER JOIN
       (SELECT column_name, data_type
          FROM information_schema.columns
         WHERE table_schema = 'legacy_schema' AND table_name = 't_topo_layout') t
    ON s.column_name = t.column_name
 ORDER BY column_name;
```

## 6. 序列现状

```sql
SELECT pg_get_serial_sequence('legacy_schema.t_endpoint', 'id') AS seq_name,
       last_value,
       (SELECT MAX(id) FROM legacy_schema.t_endpoint) AS max_id
  FROM pg_sequence
 WHERE sequencename = replace(
         pg_get_serial_sequence('legacy_schema.t_endpoint', 'id'),
         'legacy_schema.', ''
       );
```

对每个有 serial/identity 的列执行。无 `id` 列的表（如 `config_device`）跳过。

## 7. 迁移后对照

重启后等待至少一个采集周期，执行以下查询确认写入落点：

```sql
-- 目标 schema 时间戳应继续推进
SELECT MAX(collect_time) FROM legacy_schema.t_metric_data;
SELECT MAX(create_time) FROM legacy_schema.t_alarm_log;
SELECT MAX(last_heartbeat) FROM legacy_schema.t_endpoint;

-- 旧 schema 时间戳应保持不变（负向对照）
SELECT MAX(collect_time) FROM MonitorApp.t_metric_data;
SELECT MAX(create_time) FROM MonitorApp.t_alarm_log;
SELECT MAX(last_heartbeat) FROM MonitorApp.t_endpoint;
```
