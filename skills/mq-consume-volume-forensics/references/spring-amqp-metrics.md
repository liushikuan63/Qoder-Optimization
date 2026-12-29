# Spring/AMQP 消费量取证参考

## 控制器/监控接口

- Spring Boot Actuator：`/actuator/metrics/<metric>`、`/actuator/metrics/<metric>?tag=datasource:<name>`。
- 自定义只读接口常见形态：`GET /api/mq/consume/stats?datasource=<name>&from=<iso>&to=<iso>`。
- 返回样例：

```json
{
  "datasource": "<name>",
  "from": "2026-12-10T00:00:00+08:00",
  "to": "2026-12-10T23:59:59+08:00",
  "received": 123456,
  "idempotent": 120000,
  "failed": 12
}
```

- 先确认计数器是进程启动以来累计，还是窗口值；累计值要记录采集时刻。
- 凭据从既有安全配置读取，不进入命令行、日志或报告。

## 只读 SQL 模板

```sql
-- 去重率（按 msg_id）
SELECT COUNT(*) AS total,
       COUNT(DISTINCT msg_id) AS distinct_msg,
       ROUND(COUNT(DISTINCT msg_id)::numeric / NULLIF(COUNT(*),0), 4) AS dedupe_ratio
FROM <target_table>
WHERE created_at >= :from AND created_at < :to;

-- 按小时分布
SELECT date_trunc('hour', created_at) AS hour, COUNT(*) AS cnt
FROM <target_table>
WHERE created_at >= :from AND created_at < :to
GROUP BY 1 ORDER BY 1;

-- 来源构成
SELECT source_system, COUNT(*) AS cnt
FROM <target_table>
WHERE created_at >= :from AND created_at < :to
GROUP BY 1 ORDER BY cnt DESC;

-- 幂等命中（同一业务键多次出现）
SELECT business_key, COUNT(*) AS cnt
FROM <target_table>
WHERE created_at >= :from AND created_at < :to
GROUP BY 1 HAVING COUNT(*) > 1
ORDER BY cnt DESC LIMIT 20;
```

- 大表先 `COUNT(*)` 或采样；避免无条件全表扫描。
- 只读账户；不在生产库建临时表。

## 日志对照

- 常见日志：`received msgId=<id>`、`idempotent skip msgId=<id>`、`consume failed msgId=<id>`。
- 按小时 grep 计数，与 SQL 小时分布对齐；注意日志时区与应用时区。
- 若日志只有「收到」没有「幂等」，不要推断没有重复；以 SQL 去重率为准。

## 判读坑

- **计数器 ≠ 入库行**：update 幂等策略下重复报文被计为成功，指标上涨但新增行不变。
- **broker 投递 ≠ 应用收到**：路由、过滤、批量、重试会造成差额。
- **msg_id 缺失**：用业务键或内容哈希替代，并在结论中标注口径。
- **时区**：API、数据库、日志三者时区可能不同；统一到同一时区再对照。
- **权限空结果**：无权限可能返回空列表；用正对照确认查询本身可用。
- **只读边界**：不补发、不改 offset、不写库；需要这些动作时单独申请。

## 结论样例

- 「该时间窗收到 12.3 万条，其中 12.0 万条为幂等命中，实际新增约 600 条；96% 来自系统日志源，99% 为上游重发。」
- 必须附：时间窗、数据源、API/SQL/日志查询、去重率与小时分布。
