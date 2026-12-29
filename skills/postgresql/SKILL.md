---
name: postgresql
description: "PostgreSQL/瀚高开发指南：表结构设计（数据类型、约束、索引、分区）、查询优化（EXPLAIN ANALYZE、窗口函数、JSONB、全文搜索）、多 schema 路由诊断与回迁（search_path 漂移、connection-init-sqls、序列同步）。触发词：PostgreSQL、瀚高、表设计、索引优化、JSONB、窗口函数、多 schema、search_path、数据路由、schema 漂移。不适用于 MySQL/Oracle（→mysql/db）与跨实例迁移。"
---

# PostgreSQL/瀚高 完整开发指南

## 三大核心领域

| 领域 | 适用场景 | 关键内容 |
|---|---|---|
| **表结构设计** | 新建表、评审 schema、选数据类型 | 数据类型、约束、索引、分区 |
| **查询优化** | 慢查询、性能调优、复杂查询 | EXPLAIN ANALYZE、索引策略、窗口函数、JSONB |
| **多 schema 路由** | 数据写错 schema、search_path 漂移 | 诊断、迁移、配置修复、序列同步 |

---

## 一、表结构设计

### 核心规则

- **PRIMARY KEY**：参考表（users、orders）必须有；时序/日志表可选。优先 `BIGINT GENERATED ALWAYS AS IDENTITY`；仅在全局唯一/不透明需求时用 `UUID`。
- **先规范化（3NF）**：消除冗余与更新异常；仅在测量证明 JOIN 性能有问题时才反规范化。
- **NOT NULL + DEFAULT**：语义上必须有的字段加 NOT NULL；常见值用 DEFAULT。
- **索引为查询而建**：PK/UNIQUE（自动）、**FK 列（手动！）**、频繁过滤/排序、JOIN 键。
- **类型选择**：时间用 `TIMESTAMPTZ`；金额用 `NUMERIC`；字符串用 `TEXT`；整数用 `BIGINT`；浮点用 `DOUBLE PRECISION`（或 `NUMERIC` 精确小数）。

### PostgreSQL 易错点

- **标识符**：未加引号 → 自动小写。避免混用大小写；用 `snake_case`。
- **UNIQUE + NULL**：默认允许多个 NULL。PG15+ 用 `UNIQUE NULLS NOT DISTINCT (...)` 让唯一性检查将同一键位置上的 NULL 视为相等。
- **FK 索引**：PostgreSQL **不会**自动为 FK 列建索引。手动加。
- **数值精度**：`NUMERIC(p,s)` 先按声明小数位取整，再检查精度。往 `NUMERIC(2,0)` 插 999 会失败。
- **序列/identity 有间隔**：回滚、崩溃、并发事务会留间隔（1, 2, 5, 6...），正常现象。
- **堆存储**：默认无聚簇 PK；`CLUSTER` 是一次性重组，后续插入不维护。
- **MVCC**：更新/删除留死元组；vacuum 处理——设计时避免热宽行频繁 churn。

### 数据类型详解

| 用途 | 推荐类型 | 备注 |
|---|---|---|
| ID | `BIGINT GENERATED ALWAYS AS IDENTITY` | 分布式/不透明 ID 用 `UUID`（PG18+ `uuidv7()` 或 `gen_random_uuid()`） |
| 整数 | `BIGINT` | 存储敏感时用 `SMALLINT`/`INTEGER` |
| 浮点 | `DOUBLE PRECISION` | 精确小数用 `NUMERIC(p,s)` |
| 字符串 | `TEXT` | 需限制长度时加 `CHECK (LENGTH(col) <= n)`；二进制用 `BYTEA` |
| 大小写不敏感查询 | 表达式索引 `LOWER(col)` 或 `CITEXT` | |
| 时间 | `TIMESTAMPTZ`、`DATE`、`INTERVAL` | `now()` = 事务开始；`clock_timestamp()` = 墙钟 |
| 布尔 | `BOOLEAN NOT NULL` | 三态需求时才允许 NULL |
| 枚举 | `CREATE TYPE ... AS ENUM` | 仅用于小且稳定的集合；业务值变化用 `TEXT` + `CHECK` 或查找表 |
| JSON | `JSONB` + GIN 索引 | 仅用于可选/半结构化属性 |

**避免使用的类型**：

| 避免 | 改用 |
|---|---|
| `timestamp`（无时区） | `timestamptz` |
| `char(n)`、`varchar(n)` | `text`（+ `CHECK` 限制长度） |
| `money` | `numeric` |
| `timetz` | `timestamptz` |
| `timestamptz(0)` 或任何精度 | `timestamptz` |
| `serial` | `generated always as identity` |

### 约束

- **PK**：隐式 UNIQUE + NOT NULL；创建 B-tree 索引。
- **FK**：指定 `ON DELETE/UPDATE`（`CASCADE`、`RESTRICT`、`SET NULL`、`SET DEFAULT`）。索引引用列。循环依赖用 `DEFERRABLE INITIALLY DEFERRED`。
- **UNIQUE**：创建 B-tree 索引；允许多个 NULL 除非 `NULLS NOT DISTINCT`（PG15+）。
- **CHECK**：行级约束；NULL 通过（三值逻辑）。与 `NOT NULL` 组合：`price NUMERIC NOT NULL CHECK (price > 0)`。
- **EXCLUDE**：防止重叠（如 `EXCLUDE USING gist (room_id WITH =, booking_period WITH &&)` 阻止重复预订）。需 GiST 可操作类型。

### 索引策略

| 索引类型 | 适用场景 | 示例 |
|---|---|---|
| **B-tree** | 等值/范围查询（`=`、`<`、`>`、`BETWEEN`、`ORDER BY`） | 默认 |
| **复合索引** | 多列查询；最左前缀原则 | `(user_id, order_date)` |
| **覆盖索引** | 查询列被覆盖且可见性允许时可避免回表 | `INCLUDE (name, email)` |
| **部分索引** | 热点子集 | `WHERE status = 'active'` |
| **表达式索引** | 计算值查询 | `LOWER(email)` |
| **GIN** | JSONB 包含/存在、数组、全文搜索 | `USING GIN (attrs)` |
| **GiST** | 范围、几何、排他约束 | `USING GIST (period)` |
| **BRIN** | 大表自然有序（时序数据） | 存储成本低 |

### 分区

- **适用**：大表（>1 亿行）查询一致按分区键过滤，或维护（裁剪、批量替换）按分区键。
- **RANGE**：时序数据（`PARTITION BY RANGE (created_at)`；**TimescaleDB** 自动化保留与压缩）。
- **LIST**：离散值。
- **HASH**：无自然键时均匀分布。
- **分区裁剪**：声明式分区按分区边界裁剪。附加的 `CHECK` 约束能让计划器通过约束排除进一步缩小范围。
- **优先**：声明式分区或 hypertables。**不要**用表继承。
- **限制**：无全局 UNIQUE 约束——PK/UNIQUE 必须包含分区键；分区表的 FK 需 PG11+；引用分区表的 FK 需 PG12+。

### 示例

```sql
CREATE TABLE users (
  user_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON users (LOWER(email));
CREATE INDEX ON users (created_at);
```

```sql
CREATE TABLE orders (
  order_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(user_id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PAID','CANCELED')),
  total NUMERIC(10,2) NOT NULL CHECK (total > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON orders (user_id);
CREATE INDEX ON orders (created_at);
```

```sql
CREATE TABLE profiles (
  user_id BIGINT PRIMARY KEY REFERENCES users(user_id),
  attrs JSONB NOT NULL DEFAULT '{}',
  theme TEXT GENERATED ALWAYS AS (attrs->>'theme') STORED
);
CREATE INDEX profiles_attrs_gin ON profiles USING GIN (attrs);
```

详细数据类型目录、工作负载模式、扩展见 `references/table-design-details.md`。

---

## 二、查询优化

### PostgreSQL 特性与高级查询

#### JSONB 操作

```sql
CREATE TABLE events (
    id SERIAL PRIMARY KEY,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_events_data_gin ON events USING gin(data);

SELECT * FROM events 
WHERE data @> '{"type": "login"}'
  AND data #>> '{user,role}' = 'admin';

SELECT jsonb_agg(data) FROM events WHERE data ? 'user_id';
```

#### 数组操作

```sql
CREATE TABLE posts (
    id SERIAL PRIMARY KEY,
    tags TEXT[],
    categories INTEGER[]
);

SELECT * FROM posts WHERE 'postgresql' = ANY(tags);
SELECT * FROM posts WHERE tags && ARRAY['database', 'sql'];
SELECT array_agg(DISTINCT category) FROM posts, unnest(categories) as category;
```

#### 窗口函数

```sql
SELECT 
    product_id, sale_date, amount,
    SUM(amount) OVER (PARTITION BY product_id ORDER BY sale_date) as running_total,
    AVG(amount) OVER (PARTITION BY product_id ORDER BY sale_date ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) as moving_avg,
    DENSE_RANK() OVER (PARTITION BY EXTRACT(month FROM sale_date) ORDER BY amount DESC) as monthly_rank,
    LAG(amount, 1) OVER (PARTITION BY product_id ORDER BY sale_date) as prev_amount
FROM sales;
```

#### 全文搜索

```sql
CREATE TABLE documents (
    id SERIAL PRIMARY KEY,
    title TEXT, content TEXT,
    search_vector tsvector
);

UPDATE documents SET search_vector = to_tsvector('english', title || ' ' || content);
CREATE INDEX idx_documents_search ON documents USING gin(search_vector);

SELECT *, ts_rank(search_vector, plainto_tsquery('postgresql')) as rank
FROM documents 
WHERE search_vector @@ plainto_tsquery('postgresql')
ORDER BY rank DESC;
```

### 性能调优

#### EXPLAIN ANALYZE

```sql
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) 
SELECT u.name, COUNT(o.id) as order_count
FROM users u
LEFT JOIN orders o ON u.id = o.user_id
WHERE u.created_at > '2024-01-01'::date
GROUP BY u.id, u.name;
```

#### 慢查询识别

```sql
SELECT query, calls, total_time, mean_time, rows,
       100.0 * shared_blks_hit / nullif(shared_blks_hit + shared_blks_read, 0) AS hit_percent
FROM pg_stat_statements 
ORDER BY total_time DESC 
LIMIT 10;
```

#### 索引策略

```sql
CREATE INDEX idx_orders_user_date ON orders(user_id, order_date);
CREATE INDEX idx_active_users ON users(created_at) WHERE status = 'active';
CREATE INDEX idx_users_lower_email ON users(lower(email));
CREATE INDEX idx_orders_covering ON orders(user_id, status) INCLUDE (total, created_at);
```

#### 连接与内存管理

```sql
SELECT count(*) as connections, state FROM pg_stat_activity GROUP BY state;
SELECT name, setting, unit FROM pg_settings WHERE name IN ('shared_buffers', 'work_mem', 'maintenance_work_mem');
```

### 常见查询模式

#### 分页

```sql
-- ❌ 坏：大数据集用 OFFSET
SELECT * FROM products ORDER BY id OFFSET 10000 LIMIT 20;

-- ✅ 好：游标分页
SELECT * FROM products WHERE id > $last_id ORDER BY id LIMIT 20;
```

#### 聚合

```sql
CREATE INDEX idx_orders_recent ON orders(user_id) WHERE order_date >= '2024-01-01';
```

#### JSON 查询

```sql
-- ❌ 坏：低效 JSON 查询
SELECT * FROM users WHERE data::text LIKE '%admin%';

-- ✅ 好：JSONB 操作符 + GIN 索引
CREATE INDEX idx_users_data_gin ON users USING gin(data);
SELECT * FROM users WHERE data @> '{"role": "admin"}';
```

### 优化清单

- [ ] 用 `EXPLAIN (ANALYZE, BUFFERS)` 分析昂贵查询
- [ ] 检查大表是否有顺序扫描
- [ ] 验证 JOIN 算法
- [ ] 审查 WHERE 子句选择性
- [ ] 分析排序与聚合操作
- [ ] 为频繁查询列创建索引
- [ ] 多列查询用复合索引
- [ ] 过滤查询考虑部分索引
- [ ] 删除未使用或重复索引
- [ ] 监控索引膨胀与碎片
- [ ]  exclusively 用参数化查询
- [ ] 实施适当访问控制
- [ ] 启用行级安全（需要时）
- [ ] 审计敏感数据访问
- [ ] 设置查询性能监控
- [ ] 配置适当日志设置
- [ ] 监控连接池使用
- [ ] 跟踪数据库增长与维护需求

---

## 三、多 Schema 路由诊断与修复

### 适用场景

- 同一库内多个 schema 有同名业务表，指标/告警/配置被写进了错误 schema。
- 监控面板数据陈旧、前后端不一致，怀疑 `search_path` 漂移。
- 需要把某 schema 的数据迁回目标 schema，并统一各服务的连接路由。

不适用：单 schema 库、纯表结构设计、权限/网络故障、只读 SQL 咨询。

### 核心概念

- **活跃源（source）**：当前实际在写入的 schema，只能由数据新鲜度证明。
- **目标（target）**：业务上应该写入的 schema，由用户或系统负责人指定。
- 两者可以不同。用户指定目标后，以用户目标为准。

### 安全边界

1. **先只读，再写入**：未取得明确授权前，不改配置、不写数据、不重启服务。
2. **备份优先**：改任何已有文件前先备份，并记录精确回滚命令与备份路径。
3. **禁止无条件删除**：禁止无条件 `DELETE` / `TRUNCATE` / `DROP`；回迁使用增量 UPSERT，不删除源数据。
4. **逐项授权**：服务重启、库级默认变更、源数据清理都属于生产红线，逐项取得明确批准。
5. **凭据保护**：凭据、内网地址不入技能文件、脚本、日志或汇报。
6. **匹配预览**：任何按模式选择对象的操作先打印命中清单，并挑一个「本不该命中」的样例做负对照。

### 执行流程

#### Phase 1：只读取证

目标：用证据回答「数据现在写到哪里、应该写到哪里、为什么」。

1. 确认连接库、当前用户、当前会话的 `SHOW search_path` 与 `current_schema()`。
2. 对比候选 schema 的新鲜度与行数：指标表看 `MAX(collect_time)`，告警表看 `MAX(create_time)`，终端表看 `MAX(last_heartbeat)`；同时记录 `COUNT(*)`。
3. 查库级/角色级默认：`pg_db_role_setting` 中 `setdatabase=0` 表示所有库、`setrole=0` 表示所有角色。
4. 查各模块连接初始化：在部署目录和仓库中搜索 `connection-init-sqls`、`search_path`、`currentSchema`。
5. 查目标表的约束、列差异和序列现状。

**常见误判**：
- 只查了一个 schema，没查另一个，就断定「数据不再更新」。
- 用 MCP 的 `current_schema` 代表业务连接；MCP 连接与业务连接不是同一套初始化。
- 看到应用配置里没有 search_path，就忽略库级默认。

#### Phase 2：确认目标与授权

1. 向用户确认今后统一使用的目标 schema。
2. 给出执行清单：目标/源 schema、显式表白名单、每表预计新增行数、大表时间窗、要改的配置文件、要重启的模块、是否改库级默认、回滚路径。
3. 数据写入、服务重启、库级默认变更、源数据清理分别取得明确批准。

**停止条件**：目标不明确、方向不一致、唯一键冲突无法解决、列类型不兼容、库级变更影响面未评估。

#### Phase 3：备份与数据回迁

1. 备份配置与源码（`.bak-<时间戳>`），记录迁移前行数与关键时间戳。
2. 建立显式表白名单：只迁移属于目标业务的同名表。
3. MCP 只读时改用 Node `pg` 直连。
4. 逐表迁移：
   - 取源表与目标表的列交集，禁止 `SELECT *`。
   - 优先按主键 `INSERT ... ON CONFLICT (pk) DO UPDATE`。
   - 唯一键不是主键时按该唯一键 UPSERT。
   - 大表按时间窗限量迁移，先 dry-run。
   - 源表多出列、目标表缺少列都要打印。
5. 迁移后同步序列：`pg_get_serial_sequence` + `setval` 对齐 `MAX(id)`。

#### Phase 4：修改路由配置

1. 优先改模块级：`connection-init-sqls` 中补 YAML 列表：

```yaml
connection-init-sqls:
  - SET client_encoding TO 'UTF8'
  - SET search_path TO <target>, <fallback>, public
```

2. 库级默认只在用户明确批准后修改：

```sql
ALTER DATABASE <db> SET search_path = '<target>, <fallback>, public';
```

3. 同步仓库源码与 `deploy/` 副本。

**配置陷阱**：
- Druid `connection-init-sqls` 多条语句必须写成 YAML 列表；单行标量只执行一条。
- 服务器 `config/` 外部配置优先于 jar 内配置。
- 部署文件可能是 CRLF：正则替换不带 `\r` 会静默不生效。
- 改库级默认会影响同库其他应用。

#### Phase 5：重启与验收

1. 用精确 systemd 单元逐模块重启。
2. 等待至少一个采集周期，验证：
   - **正向**：目标 schema 的关键时间戳推进。
   - **负向**：旧 schema 的时间戳保持不变。
   - 迁移行数与预期一致。
   - 每个有序列的表 `last_value >= MAX(id)`。
   - 页面或接口数据与库内数据一致。
3. 任一验收项失败：保留现场，先回滚配置或库级默认。

#### Phase 6：收尾

- 保留配置备份与回滚 SQL。
- 源 schema 的旧数据默认保留；是否清理另行审批。
- 同步更新仓库配置、部署副本和相关文档。

### 实测失败模式

1. 用户先要求改查另一个 schema，随后改为强制切回目标 schema；返工来自未先冻结目标。
2. 库级默认 `search_path=public,MonitorApp`，仅部分模块有覆盖，其余全部写错；只看单个模块配置会漏判。
3. dbhub 只读，DDL/写操作必须换 Node pg；MCP 查询的 `current_schema` 不能代表业务连接。
4. 主键 UPSERT 撞业务唯一键；改按唯一键处理后成功。
5. 源表多出列，首次迁移报列不存在；改为列交集后成功。
6. 序列同步遇到没有 `id` 列的表报错；改为逐列检测并跳过。
7. 只改配置不重启，连接池继续用旧 search_path。
8. 只改部署目录不同步源码，下一次发布会把错误路由带回来。

### 验收清单

- [ ] 目标 schema 的关键时间戳在重启后推进，旧 schema 停止推进。
- [ ] 迁移表行数与预期一致，关键表抽样数据正确。
- [ ] 每个有序列的表 `last_value >= MAX(id)`。
- [ ] 每个服务单元 `active`、端口监听、日志有启动完成标记。
- [ ] 服务器与仓库配置都包含 YAML 列表形式的 `SET client_encoding` 与 `SET search_path`。
- [ ] 配置备份、库级回滚 SQL、回填/回滚脚本路径已记录。
- [ ] 有前端时，真实浏览器中的面板数据与库内数据一致。
- [ ] 技能文件、脚本、日志和汇报中没有凭据或内网地址。

### 回滚清单

1. **配置**：用 `.bak-<时间戳>` 覆盖回原文件，重启对应模块。
2. **库级默认**：`ALTER DATABASE <db> SET search_path = '<old_value>';`。
3. **数据**：回迁使用增量 UPSERT，不自动删除；若必须撤回，先基于迁移前快照设计并取得批准。
4. **验证回滚**：重启后再次检查新旧 schema 的新鲜度与行数。

详细诊断 SQL 与迁移模板见 `references/diagnostic-and-migration-sql.md` 与 `references/migration-template.cjs`。

---

## 扩展与工具

### 常用扩展

```sql
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";    -- UUID 生成
CREATE EXTENSION IF NOT EXISTS "pgcrypto";     -- 加密函数
CREATE EXTENSION IF NOT EXISTS "unaccent";     -- 去除重音
CREATE EXTENSION IF NOT EXISTS "pg_trgm";      -- 三元组匹配
CREATE EXTENSION IF NOT EXISTS "btree_gin";    -- GIN 索引支持 btree 类型
```

### 监控与维护

```sql
SELECT pg_size_pretty(pg_database_size(current_database())) as db_size;

SELECT schemaname, tablename,
       pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) as size
FROM pg_tables 
ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC;

SELECT schemaname, tablename, indexname, idx_scan, idx_tup_read, idx_tup_fetch
FROM pg_stat_user_indexes 
WHERE idx_scan = 0;  -- 未使用索引
```

### 优化建议

- **用 `EXPLAIN (ANALYZE, BUFFERS)`** 做详细查询分析
- **配置 `postgresql.conf`** 适配工作负载（OLTP vs OLAP）
- **用连接池**（pgbouncer）处理高并发
- **定期 VACUUM 和 ANALYZE** 保持性能
- **大表用分区**（PG10+ 声明式分区）
- **用 `pg_stat_statements`** 监控查询性能

## 资源

- `references/table-design-details.md`：完整数据类型目录、工作负载模式、扩展
- `references/diagnostic-and-migration-sql.md`：多 schema 诊断 SQL 与迁移模板
- `references/migration-template.cjs`：Node pg 迁移脚本模板

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `postgresql-optimization` → [references/postgresql-optimization/SKILL.md](references/postgresql-optimization/SKILL.md)
- `postgresql-table-design` → [references/postgresql-table-design/SKILL.md](references/postgresql-table-design/SKILL.md)
