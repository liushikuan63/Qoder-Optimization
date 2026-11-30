# 诊断 SQL 与命令模板

> 所有 SQL 中的 `<target_schema>`、`<source_schema>`、`<table>`、`<db>`、`<unit>` 为占位符,使用前替换为实际值。
> 本文件只读模板,不直接执行;执行前必须经用户授权并确认目标 schema。

## 1. 当前连接与会话信息

```sql
SELECT current_database() AS db,
       current_user AS user,
       current_schema() AS current_schema,
       session_user AS session_user;

SHOW search_path;
```

## 2. 库级 / 角色级默认 search_path

```sql
SELECT r.rolname AS role,
       d.datname AS database,
       s.setconfig AS config
FROM pg_catalog.pg_db_role_setting s
LEFT JOIN pg_catalog.pg_roles r ON r.oid = s.setrole
LEFT JOIN pg_catalog.pg_database d ON d.oid = s.setdatabase
WHERE (s.setdatabase = 0 OR d.datname = current_database())
ORDER BY d.datname NULLS FIRST, r.rolname NULLS FIRST;
```

- `setdatabase=0` 表示所有库;`setrole=0` 表示所有角色。
- 若结果中存在 `search_path` 且包含非目标 schema,即为根因之一。

## 3. 同名表清单与行数对比

```sql
SELECT schemaname, tablename
FROM pg_tables
WHERE tablename = '<table>'
  AND schemaname IN ('<target_schema>', '<source_schema>', 'public')
ORDER BY schemaname;

-- 每个 schema 的行数
SELECT '<target_schema>' AS schema, COUNT(*) AS row_count FROM <target_schema>.<table>
UNION ALL
SELECT '<source_schema>' AS schema, COUNT(*) AS row_count FROM <source_schema>.<table>;
```

## 4. 数据新鲜度对比

根据业务选择时间列:

- 指标表:`collect_time`
- 告警表:`create_time`
- 终端表:`last_heartbeat`

```sql
SELECT '<target_schema>' AS schema,
       COUNT(*) AS rows,
       MAX(collect_time) AS latest_time
FROM <target_schema>.<table>
UNION ALL
SELECT '<source_schema>' AS schema,
       COUNT(*) AS rows,
       MAX(collect_time) AS latest_time
FROM <source_schema>.<table>;
```

## 5. 表约束与列信息

```sql
-- 主键约束
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = '<target_schema>.<table>'::regclass
  AND contype = 'p';

-- 唯一约束
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = '<target_schema>.<table>'::regclass
  AND contype = 'u';

-- 列清单(两侧对比)
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = '<target_schema>' AND table_name = '<table>'
ORDER BY ordinal_position;

SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = '<source_schema>' AND table_name = '<table>'
ORDER BY ordinal_position;
```

## 6. 序列状态

```sql
-- 查找序列
SELECT pg_get_serial_sequence('<target_schema>.<table>', '<column>') AS sequence_name;

-- 查看序列当前值与表中最大 ID
SELECT last_value FROM <sequence_name>;
SELECT MAX(<column>) AS max_id FROM <target_schema>.<table>;

-- 同步序列(执行前确认)
SELECT setval('<sequence_name>', (SELECT MAX(<column>) FROM <target_schema>.<table>));
```

## 7. 配置检查(服务器 / 仓库)

```bash
# 部署目录
grep -n 'connection-init-sqls\|search_path\|currentSchema' \
  /path/to/deploy/config/application-highgo.yml

# 仓库源码
grep -rn 'connection-init-sqls\|search_path\|currentSchema' \
  src/main/resources/application-highgo.yml deploy/
```

- 多条语句必须是 YAML 列表(`- SET ...`),不能是单个字符串。
- 修改后必须重启对应模块,连接池不会自动刷新。

## 8. 迁移后对照验证

```sql
-- 目标 schema 继续增长,旧 schema 停止增长
SELECT '<target_schema>' AS schema,
       COUNT(*) AS rows,
       MAX(collect_time) AS latest_time
FROM <target_schema>.<table>
UNION ALL
SELECT '<source_schema>' AS schema,
       COUNT(*) AS rows,
       MAX(collect_time) AS latest_time
FROM <source_schema>.<table>;

-- 序列对齐检查
SELECT sequence_name, last_value,
       (SELECT MAX(id) FROM <target_schema>.<table>) AS max_id
FROM pg_sequences
WHERE sequencename LIKE '%<table>%';
```

## 9. 服务状态检查

```bash
# 检查服务状态
systemctl status <unit>

# 检查端口监听
ss -tlnp | grep <port>

# 查看日志中的启动完成标记
journalctl -u <unit> --since "5 minutes ago" | grep -i 'started\|ready'
```

## 10. 负向对照

验证旧 schema 不再有新数据写入:

```sql
-- 等待一个采集周期后再次查询
SELECT MAX(collect_time) AS latest_time
FROM <source_schema>.<table>;
```

- 若时间戳保持不变,说明写入已切换到目标 schema。
- 若时间戳继续推进,说明配置未生效或仍有模块未覆盖,需回滚并排查。
