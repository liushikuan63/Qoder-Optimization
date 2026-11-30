# 实例：备件出入库接入 HiBIS（2026-10-30）

## 背景

需求：把备件出入库界面接入既有 HiBIS 子系统，用户明确要求「复用 `bis_*` 表，不新建表」。

## 四类踩坑

| # | 坑 | 现场 |
|---|---|---|
| 1 | 查错 schema 误判「写入未生效」 | 在 `MonitorApp` 查同名表（4 行）断言失败，实际写入在 `legacy_schema`（10 行）；按接口 total 对账才确认权威源 |
| 2 | 返回成功码就下结论 | `add` 返回 200 后，在猜的库查不到记录，误报写入失败；按业务键回查权威库后确认已写入 |
| 3 | list 不含明细 | `sparePartsOutBill/list` 只返单据头，直接读 `list.details` 得到 null，回显方案会静默失效（发布前抓到） |
| 4 | 域规则复刻风险 | 用户先说「复用 bis_* 不新建」，再说「要考虑会写库存」；库存扣减是 HiBIS 的原子校验（`stock_qty >= N`）与状态机常量 |

## 定案

- 读取：`list` 取单据头 + `detail` 取明细，映射字段逐个非空断言。
- 写入：走 HiBIS **出库单**业务接口，而不是直写 `bis_*` 表——保证库存扣减与状态机只有一份实现。
- 权威库：以接口 total 与各 schema 行数对账锁定 `legacy_schema`。

## 可复用的检查动作

```bash
# 1. 接口 total 与各 schema 行数对账
curl -s "<api>/sparePartsOutBill/list?pageSize=1" | jq '.data.total'
# 2. list / detail 字段形状
curl -s "<api>/sparePartsOutBill/list?pageSize=1" | jq '.data[0] | keys'
curl -s "<api>/sparePartsOutBill/detail/<id>"      | jq '.data | keys'
# 3. 写入后按单号回查权威库（示例为 Node pg，凭据取环境变量）
#    SELECT * FROM legacy_schema.<table> WHERE bill_no = $1;
```

## 教训

「复用表」不等于「直接写对方的表」。需求一旦涉及对方域的副作用（库存、状态、审批），复用点必须升级为对方的业务接口。
