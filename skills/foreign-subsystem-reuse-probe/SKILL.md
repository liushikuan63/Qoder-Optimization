---
name: foreign-subsystem-reuse-probe
description: "复用/接入既有子系统（第三方/遗留/兄弟系统）的表、接口或领域规则前做四步取证：①行数对账 API 返回值定权威 schema（同名表跨 schema 不能凭表名或连接默认值判断）；②写入成功码后按业务键回查权威库，不在猜的库断言没写进去；③探测 list/detail 响应形状（list 常只返单据头，直读 details 静默 null）；④到 owning system 源码抄域约定（库存扣减原子校验、状态机），调用方不复刻。触发词：复用既有子系统、集成第三方系统、同名表、权威 schema、行数对账、写入回查、响应形状、list 不含明细、库存扣减、域规则单一实现。"
---

# 外部子系统复用取证：接表、接接口、接规则前的四步

## 核心认识

复用别人家的表/接口，最贵的错误不是写错代码，而是**在错误的前提上验收**：查错了库、读错了响应字段、在调用方复刻了永远会对不齐的域规则。四条前提各有一个可失败判据。

## 适用与边界

- 适用：要复用既有子系统的数据库表、REST 接口、领域规则（库存、状态机、审批流等）时。
- 不适用：单纯排查数据写错 schema（用 `multischema-data-routing-recovery`）；查某张表由谁写入（用 `table-data-source-trace`）；UI 契约迁移（用 `reference-contract-to-domain-migration`）。

## 第 1 步：确定权威 schema（行数对账）

同名表在多个 schema 各有一份时，**表名和手边连接的默认 schema 都不能作为判据**。用业务数据对账：

```sql
-- 每个候选 schema 各查一次
SELECT COUNT(*) FROM <schema>.<table>;
```

```bash
# 与 owning system 的列表接口返回总数对比
curl -s "<api>/<resource>/list?pageSize=1" | jq '.data.total'
```

- 计数与接口 total 一致（或量级相符、增量同步）的一侧才是权威源。
- 其它 schema 是历史副本或旁路缓存，可以读，但不能用来判定"写入是否生效"。
- 交叉参考：`~/.qoder/rules/schema-authoritative-source.md`（源表 vs 副本表判据）。

## 第 2 步：写入后按业务键回查权威库

- 业务写入返回成功码（HTTP 200 / `code:0`）**只代表请求被接收**。
- 回查必须在第 1 步确认的权威库、用业务键（单号、唯一组合键）查，不能凭主键猜，也不能在"我以为会写进去"的库查。
- 判据：写入前计数 N → 写入后权威库计数 N+1 且能查到该业务键；查不到 ⇒ 先怀疑库/schema 选错，再怀疑写入失败。
- 负对照：用同一查询查一个不存在的业务键，必须返回 0 行，证明查询本身是有效判据。

## 第 3 步：探测接口真实响应形状

许多列表接口只返回单据头，明细要再调 detail：

```bash
curl -s "<api>/<resource>/list?pageSize=1" | jq 'keys, .data[0] | keys'
curl -s "<api>/<resource>/detail/<id>"     | jq '.data | keys'
```

- 若 `list` 响应里没有明细字段，`list.details` 会静默得到 `null` —— 页面回显为空但**不报错**，最难发现。
- 必须先用真实样本确认字段路径与非空值，再写映射；不要按接口名或 Swagger 的想当然字段写。
- 判据：取 1 条真实单据，断言映射后的每个展示字段都非空（或业务允许为空）。

## 第 4 步：域规则只在 owning system 实现一份

- 库存扣减、状态机迁移、审批分支等规则，到 owning system 源码里抄**现有实现与常量**，不要在调用方复刻。
- 典型形态：`UPDATE stock SET qty = qty - N WHERE sku = ? AND qty >= N`（原子校验 + 影响行数判断），调用方自己做"先查后减"会并发超卖。
- 若需求要求"不新建表、复用既有表"，但后续需求变成"要写库存/走流程"，**复用点要升级为调用 owning system 的业务接口**（如出库单），而不是直接往它的表写——否则规则出现第二份实现。
- 决策要落进方案文档：复用哪一层（表 / 查询 API / 业务写接口），以及为什么不能更低层。

## 决策记录模板

| 问题 | 取证结论 | 采用 |
|---|---|---|
| 权威库/schema | 计数 vs 接口 total | `<schema>` |
| 读取方式 | list 是否含明细 | list + detail 组合 |
| 写入方式 | 是否触发域规则 | 调 owning system 业务接口 / 直写表（说明理由） |
| 规则来源 | owning system 源码位置 | 常量与校验抄自 `<文件:行>` |

## 验收清单

- [ ] 权威 schema 由行数对账确定，不是凭表名或连接默认值。
- [ ] 写入后用业务键在权威库回查成功，并有"不存在业务键返回 0 行"的负对照。
- [ ] list/detail 响应形状有真实样本取证，映射字段非空断言通过。
- [ ] 域规则只在 owning system 实现一份，调用方无复刻。
- [ ] 复用层次（表 / 查询 API / 业务写接口）与理由写进方案。

## 实例

- 备件出入库接入 HiBIS 的四类踩坑与定案：`references/hibis-spare-part-integration.md`
