# SQL 速查附录

来源会话：`8ca254bc-571c-4df1-863d-7115831b6fd2`

---

## Phase 1：诊断（连接身份 + 真实计数）

### 连接身份确认

```sql
SELECT current_user, current_database(), current_schema(), session_user;
SHOW search_path;
```

### pg_namespace 枚举

```sql
SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' ORDER BY nspname;
```

### 真实 count(*) + max(time_col)

```sql
SELECT count(*), max(time_column) FROM schema_name.table_name;
```

### 估算值警告

```sql
-- 估算行数（快但不准）
SELECT reltuples::bigint FROM pg_class WHERE relname = 'table_name' AND relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'schema_name');

-- 估算 vs 真实差异大时警告
-- 如果 reltuples 与 count(*) 差异 > 10%，说明 ANALYZE 未更新或统计信息过期
```

---

## Phase 2：配置扫描

### pg_db_role_setting（库级默认 search_path）

```sql
SELECT rolname, datname, setconfig 
FROM pg_db_role_setting s
LEFT JOIN pg_roles r ON r.oid = setrole
LEFT JOIN pg_database d ON d.oid = setdatabase
WHERE setconfig IS NOT NULL;
```

### grep 扫描配置文件

```bash
# Linux/Mac
grep -r "search_path\|currentSchema" /path/to/config/ --include="*.yml" --include="*.yaml" --include="*.properties"

# Windows PowerShell
Get-ChildItem -Path .\config -Recurse -Include *.yml,*.yaml,*.properties | Select-String -Pattern "search_path|currentSchema"
```

### Druid YAML 列表陷阱

```yaml
# ❌ 错误：字符串形式（Druid 不解析）
spring:
  datasource:
    druid:
      connection-init-sqls: "SET search_path TO MonitorApp"

# ✅ 正确：YAML 列表形式
spring:
  datasource:
    druid:
      connection-init-sqls:
        - "SET search_path TO MonitorApp"
```

### CRLF 陷阱

```bash
# ❌ sed 在 CRLF 文件可能不生效
sed -i 's/old/new/g' config.yml

# ✅ 先转换行尾
dos2unix config.yml
sed -i 's/old/new/g' config.yml

# 或显式处理 \r
sed -i 's/\r$//' config.yml  # 先删 \r
sed -i 's/old/new/g' config.yml
```

---

## Phase 3：数据迁移

### 备份

```bash
# pg_dump 单表
pg_dump -h host -U user -d dbname -t schema.table --data-only > backup_table.sql

# pg_dump 整个 schema
pg_dump -h host -U user -d dbname -n schema > backup_schema.sql
```

```sql
-- CTAS 备份（快速，无约束）
CREATE TABLE schema_backup.table_name AS SELECT * FROM schema_source.table_name;
```

### 约束查询

```sql
-- 查主键约束
SELECT conname, pg_get_constraintdef(oid) 
FROM pg_constraint 
WHERE conrelid = 'schema.table'::regclass AND contype = 'p';

-- 查唯一约束
SELECT conname, pg_get_constraintdef(oid) 
FROM pg_constraint 
WHERE conrelid = 'schema.table'::regclass AND contype = 'u';
```

### 列交集（确保两侧列一致）

```sql
SELECT c1.column_name, c1.data_type, c2.column_name AS target_col, c2.data_type AS target_type
FROM information_schema.columns c1
JOIN information_schema.columns c2 ON c1.column_name = c2.column_name
WHERE c1.table_schema = 'source' AND c1.table_name = 'table'
  AND c2.table_schema = 'target' AND c2.table_name = 'table'
ORDER BY c1.ordinal_position;
```

### identity 列

```sql
-- 查 identity 列
SELECT column_name, is_identity, identity_generation
FROM information_schema.columns
WHERE table_schema = 'schema' AND table_name = 'table' AND is_identity = 'YES';

-- 迁移时跳过 identity 列（由目标库自动生成）
INSERT INTO target.table (col1, col2, ...) SELECT col1, col2, ... FROM source.table;
```

### 序列列（pg_get_serial_sequence）

```sql
-- 查序列列
SELECT pg_get_serial_sequence('schema.table', 'id_column');

-- 迁移后同步序列值
SELECT setval('schema.table_id_seq', (SELECT max(id) FROM schema.table));
```

### UPSERT 三种模板

#### 主键冲突

```sql
INSERT INTO target.table (id, col1, col2)
SELECT id, col1, col2 FROM source.table
ON CONFLICT (id) DO UPDATE 
SET col1 = EXCLUDED.col1, col2 = EXCLUDED.col2;
```

#### 业务唯一键冲突

```sql
INSERT INTO target.table (id, code, name)
SELECT id, code, name FROM source.table
ON CONFLICT (code) DO UPDATE 
SET name = EXCLUDED.name;
```

#### 时间过滤（只迁移最新数据）

```sql
INSERT INTO target.table (id, col1, time_col)
SELECT id, col1, time_col FROM source.table
WHERE time_col > '2026-01-01'
ON CONFLICT (id) DO UPDATE 
SET col1 = EXCLUDED.col1, time_col = EXCLUDED.time_col;
```

---

## Phase 4：切换（库级默认 + 应用配置）

### ALTER DATABASE SET search_path

```sql
-- 设置库级默认 search_path
ALTER DATABASE dbname SET search_path TO MonitorApp, public;

-- 验证
\c dbname
SHOW search_path;
```

### YAML connection-init-sqls

```yaml
spring:
  datasource:
    druid:
      connection-init-sqls:
        - "SET search_path TO MonitorApp"
```

### systemd 重启

```bash
# 重启服务
sudo systemctl restart monitor-service

# 验证状态
sudo systemctl status monitor-service

# 查看日志
sudo journalctl -u monitor-service -f
```

### 端口监听验证

```bash
# 验证端口监听
ss -tlnp | grep :8080

# 或
netstat -tlnp | grep :8080
```

---

## Phase 5：验收

### 正向验收（目标推进）

```sql
-- 新 schema 有数据增长
SELECT count(*), max(time_col) FROM MonitorApp.table_name WHERE time_col > now() - interval '1 hour';
```

### 负向验收（源停更）

```sql
-- 旧 schema 无新数据
SELECT count(*) FROM legacy_schema.table_name WHERE time_col > now() - interval '1 hour';
-- 应为 0
```

### 应用层验收

```bash
# 调用真实业务接口
curl -X GET "http://host:port/api/business-endpoint" -H "Authorization: Bearer token"

# 验证返回数据来自新 schema
```

---

## 回滚

### 配置还原

```bash
# 还原 application.yml
cp application.yml.bak application.yml
sudo systemctl restart monitor-service
```

### 库级默认还原

```sql
-- 清除库级默认
ALTER DATABASE dbname RESET search_path;
```

### 数据回滚（按条件删除）

```sql
-- 删除迁移的数据（按时间范围）
DELETE FROM MonitorApp.table_name WHERE time_col > '2026-01-01';

-- 或清空整表（谨慎）
TRUNCATE TABLE MonitorApp.table_name;
```

### 序列回滚

```sql
-- 重置序列到迁移前状态
SELECT setval('MonitorApp.table_id_seq', 1, false);
```

---

## 案例

### 案例 1：legacy_schema → MonitorApp

```sql
-- 诊断
SELECT current_user, current_database();
SHOW search_path;
SELECT count(*) FROM legacy_schema.device;
SELECT count(*) FROM MonitorApp.device;

-- 迁移
INSERT INTO MonitorApp.device (id, code, name)
SELECT id, code, name FROM legacy_schema.device
ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name = EXCLUDED.name;

-- 同步序列
SELECT setval('MonitorApp.device_id_seq', (SELECT max(id) FROM MonitorApp.device));

-- 切换
ALTER DATABASE exampleapp SET search_path TO MonitorApp, public;
```

### 案例 2：Druid YAML 陷阱

```yaml
# 问题：connection-init-sqls 不生效
# 原因：写成了字符串而非列表

# ❌ 错误
connection-init-sqls: "SET search_path TO MonitorApp"

# ✅ 正确
connection-init-sqls:
  - "SET search_path TO MonitorApp"
```

### 案例 3：CRLF sed 不生效

```bash
# 问题：sed 替换后配置未生效
# 原因：Windows CRLF 行尾，sed 匹配失败

# 解决
dos2unix application.yml
sed -i 's/legacy_schema/MonitorApp/g' application.yml

# 验证
file application.yml  # 应显示 "UTF-8 Unicode text"，无 "CRLF line terminators"
```
