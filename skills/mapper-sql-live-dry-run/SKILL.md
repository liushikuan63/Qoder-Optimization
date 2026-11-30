---
name: mapper-sql-live-dry-run
description: 改 MyBatis/瀚高等严格库 SQL 后的上线前只读预演：先用 inet_server_addr()+search_path 确认连的哪台库哪个 schema，#{param} 换字面量在真库跑一遍，专抓 GROUP BY 缺列、ORDER BY 非聚合列、类型拼接、别名大小写；构造关联为 NULL 用例验证 LEFT JOIN；对照旧谓词语义；启用硬校验前先查参考表行数。触发词：mapper 预演、瀚高严格库、字段必须出现在 GROUP BY、ORDER BY 非聚合、LEFT JOIN NULL、schema 前缀。
---

# Mapper SQL 上线前真库预演

编译与静态审阅抓不到的 SQL 缺陷（严格库拒收、谓词语义漂移、JOIN 丢行、参考数据缺失），靠「拿真数据只读跑一遍」在部署前暴露。

## 适用与边界

- 对象：新增/改动的 MyBatis mapper SQL（瀚高、PostgreSQL 严格模式同理）。
- 全程**只读 SELECT**；改库、DDL、数据订正不在此流程内（须单独授权）。
- 验收断言纪律见 `verify-before-claim`；「服务在哪台机、连哪个库」的部署前置确认见 `target-host-verification`。

## §1 连接归属先确认（防静默查错库/错 schema）

```sql
select inet_server_addr(), current_database(), current_setting('search_path');
```

- search_path 首项决定不带前缀的表落在哪个 schema；首项不是目标 schema 时必须写全前缀（实例：search_path 首项是 legacy_schema，不写 `MonitorApp.` 会静默查错表）。
- 连接别名可能与真实主机相反（实例：`app-alias` 别名实测 `inet_server_addr()` 返回 192.0.2.32）；归属结论以 SQL 自证为准，不以连接名为准。

## §2 字面量替换后真库跑一遍

把 mapper 里的 `#{param}` 换成代表性字面量再执行，专抓四类编译期不报的错：

| 错 | 瀚高/PG 表现 |
|---|---|
| GROUP BY 缺列 | 「字段必须出现在 GROUP BY 子句中」直接拒绝 |
| ORDER BY 非聚合列 | 同上，首版 `order by t.pubstartdate` 即被拒 |
| 类型/字符串拼接 | 隐式转换失败或结果错 |
| 别名大小写 | 不加引号统一变小写，引用处对不上 |

## §3 数据窗口与 NULL 用例

- 取数窗口必须能**落到数据上**（先查该窗口有没有行，再谈结果对不对）。
- 单独构造「关联字段为 NULL」的用例，验证 LEFT JOIN 是否真把存量行带出来；既有 INNER JOIN 会静默丢行（实例：漏掉 7 条存活计划中的 3 条，约 43% 无关联行的计划被漏）。

## §4 旧谓词语义对照

- 典型漂移：「端点落入计划窗口」≠「区间重叠」——旧谓词漏掉区间交叉的计划。
- 做法：同一批真实数据，旧 SQL 与新 SQL 各跑一遍，diff 两边结果差集，逐条解释差异是否预期；新查询不许静默继承旧缺陷。

## §5 参考数据闸门

上线前先查被新校验依赖的配置/参考表行数：

- 0 行时**不启用**硬校验，否则现有全部流程被判失败（实例：分组表 0 行会让所有独播发布被拒）。
- 把「参考表行数 ≥1」写成启用前置判据，与功能开关一起交付。

## 相关

- `target-host-verification`：部署到哪台机、连哪个库的四步链。
- `rules/databases.md`：数据库通用纪律；`verify-before-claim`：验收判据。
