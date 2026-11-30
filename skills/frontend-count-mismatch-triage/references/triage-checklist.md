# 计数不一致取证清单

## 1. 现场记录

先填完再下结论。同一组数字必须来自同一环境、同一筛选、同一时间范围。

| 项目 | 记录 |
|---|---|
| 页面 / 组件 | |
| 前端实际 API base | |
| 后端实际库 / schema | |
| 筛选条件 | |
| 时间范围 | |
| 卡片数字 | |
| 图表各桶数值 | |
| 图表桶求和 | |
| 列表接口 total | |
| 列表当前返回条数 | |
| 请求 page / size | |

## 2. 请求探针

在已登录页面的 Console 执行同源请求，URL 与参数从 Network 面板复制。不要把 token、Cookie 写进技能文件或日志。

```js
const url = '/api/xxx/list?page=1&size=20' // 换成真实请求
const res = await fetch(url, { credentials: 'include' })
const body = await res.json()
const data = body.data ?? body
const rows = data.records ?? data.list ?? data.rows ?? []
console.log({
  total: data.total,
  rows: rows.length,
  page: data.current ?? data.page,
  size: data.size,
})
```

负对照：

1. 原请求（前端实际参数）。
2. 去掉 size/pageSize 的请求。
3. 显式带足量 size 的请求。

比较三次的 `total` 与 `rows.length`。若 2 的返回条数明显小于 total，而 3 接近 total，即分页默认值截断。

## 3. 只读计数 SQL

筛选条件必须与接口一致；生产库只执行 SELECT。

```sql
-- 总数
SELECT COUNT(*) AS total
FROM <table>
WHERE <same_filters>;

-- 状态分布（用于判断“活跃/告警”口径）
SELECT status, COUNT(*) AS cnt
FROM <table>
WHERE <same_filters>
GROUP BY status
ORDER BY status;

-- 当前页样例，确认排序字段是时间而不是字符串 id
SELECT id, create_time
FROM <table>
WHERE <same_filters>
ORDER BY create_time DESC
LIMIT 20;
```

记录 `COUNT(*)` 与接口 `total` 的差异。多环境或多 schema 时，先确认当前页面实际连的是哪一套；数据存在但很旧时转 `multischema-data-routing-recovery`。

## 4. 时间解析断言

```js
const validCases = [
  '2026-10-15T10:30:00',
  '2026-10-15 10:30:00',
  '2026-10-15T10:30:00.000',
]
for (const raw of validCases) {
  const ts = new Date(raw).getTime()
  console.assert(Number.isFinite(ts), '解析失败:', raw, ts)
}

// 旧写法对 ISO 带 T 的失效证据
const raw = '2026-10-15T10:30:00'
const oldWay = new Date(raw.replace(/-/g, '/'))
console.assert(Number.isNaN(oldWay.getTime()), '旧写法应失效却成功了:', String(oldWay))
console.assert(Number.isFinite(new Date(raw).getTime()), 'ISO 直解析应成功:', String(new Date(raw)))
```

修复后增加聚合断言：

```js
const bucketSum = buckets.reduce((sum, n) => sum + n, 0)
const skipped = rows.filter(r => Number.isNaN(r.ts)).length
console.assert(
  bucketSum + skipped === rows.length,
  '桶求和 + 跳过条数 应等于列表条数',
  { bucketSum, skipped, rows: rows.length }
)
```

如果时间窗只覆盖部分记录，把“窗口外条数”也单独计数，保证每个差值都有解释。

## 5. 验收矩阵

| 场景 | 期望 |
|---|---|
| 空数据 | 卡片、图表、列表均为 0；无 NaN、无无效 Date |
| 单条数据 | 三处均为 1，且落在正确的时间桶 |
| 跨页（total 大于 page size） | 列表 total 显示服务端总数；客户端聚合覆盖到全量或明确说明只覆盖当前页 |
| 跨天 / 整点边界 | 09:59:59 与 10:00:00 分别落入正确桶 |
| 无效时间 | 保留原串、ts 为 NaN、跳过计数增加，不静默丢失 |
| 时区边界 | 展示、桶、筛选使用同一时区口径 |
| 状态筛选 | active / all 在卡片、图表、列表三处一致 |

## 6. 已验证案例（2026-10-15）

症状：第一轮为监控面板卡片统计与告警详情条数对不上（详情只显示 100 条）；修复分页后用户复测，仍反馈「告警详情与告警趋势不对应」，趋势图为 0。

根因 1：分页截断

- `getServiceProcessList({})` 未传 size，后端 `@RequestParam(defaultValue = "20")`，只拿到 20 条；实际关联业务系统的进程 44 条。
- `getAlarmList({ page: 1, size: 100 })` 只取 100 条；接口 total 为 29420，活跃告警 31 条。
- `buildAlarmRows` 又执行 `.slice(0, 100)`，即使取回更多也会被二次截断。
- 活跃告警匹配基于这份截断列表，活跃记录不在窗口内时资源状态被误判为正常。

根因 2：时间解析失败

- 后端 `AlarmVO.createTime` 是 `LocalDateTime` 且无 `@JsonFormat`，序列化为 ISO 带 T 的 `2026-10-15T10:30:00`。
- 详情列裸显示原始字符串，所以看得到数据；趋势图用 `new Date(String(a.time).replace(/-/g, '/'))`，得到 `2026/10/15T10:30:00`，V8 返回 Invalid Date，记录不落入任何小时桶，趋势全 0。
- 同一旧写法对空格格式 `2026-10-15 10:30:00` 能解析成功，因此该缺陷只在后端返回 ISO 格式时暴露。

修复：

- 在公共 `format.js` 抽出 `parseTime`，一次返回 `{ text, ts }`，与既有 `formatTime` 使用同一 dayjs 内核；详情列显示 `text`，趋势图按 `ts` 聚合。
- 支持 ISO 带 T、空格分隔、秒/毫秒时间戳；空值返回空串与 NaN；无效值保留原串与 NaN。
- 进程、告警分页显式提升到 500，并删除二次 `slice`；上限依据是时间窗内实际告警量。

证据：

- `parseTime` 11 条断言全绿：显示串与 `formatTime` 同源、时间戳落桶正确、秒/毫秒/空值/无效值。
- 新旧解析实测：旧写法 `Invalid Date`，新写法有效。
- `vite build` 退出码 0，目标 chunk 正常产出。
- 部署后浏览器验收：告警 Tab 500 条、时间列显示 `YYYY-MM-DD HH:mm:ss`。趋势图逻辑由断言与新旧解析对照验证，该轮未单独对趋势图截图断言，属未验证项。

过程教训：

- 数字与截图不符时，先确认截图来自哪套环境，再查库；该轮曾先查了另一套环境，属于环境误判。
- 第一轮只修分页后用户复测仍不对，说明不能把「数字还是不对」继续归因于分页；应转查聚合与时间解析。
- 该工作副本的 vitest 因版本错配不可用，改用直接 import 真实模块的 Node 脚本并以非零退出码判失败；这只能替代单测，不能替代浏览器端到端验收。
