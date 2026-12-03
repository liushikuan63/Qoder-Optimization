---
name: api-doc-from-code-evidence
description: 从前后端代码取证生成可交付接口文档并自带落盘验收：前端 service 枚举 URL+方法→调用点交叉核对→Controller/DTO/ServiceImpl 取参数与校验真源→mapper XML 取过滤/软删/排序→请求封装取鉴权与统一响应语义→proxy/nginx 定前缀归属；源码不在本仓的标「未验证」；成文后跑 check-api-doc.cjs 可失败断言（条目数=取证数、内网 IP/凭据/占位符命中 0）。触发词：接口文档生成、接口清单、前后端取证、给测试或客户出文档。
---

# 从代码取证生成接口文档

## Overview

产出一份**只写代码里真实存在的东西**的接口文档：每个接口的 URL、方法、参数、必填性、校验文案、副作用、返回结构都要能指到具体文件行。文档写完不等于做完——必须跑断言器判绿，并把直觉断言逐条回读码复核。

## 只读判等价分支

只问两个接口/方法是否等价时，按需读 [等价性核对](references/equivalence-review.md)，沿 Controller、Service、mapper、映射和调用方给判断；不自动生成文档、改代码或沿用历史设计意图。下面的成文与落盘阶段仅适用于当前已授权的文档任务。

## 第 0 步：检索纪律（先守住，否则上下文被污染）

三条硬约束，都来自实际事故：

| 禁止 | 后果 | 改法 |
|---|---|---|
| umi 前端 `src/` 下裸 grep | `src/.umi/appData.json`、`.umi-production` 内嵌**整份源码**，单条命中即灌入数十 KB | 任何检索都带 `--exclude-dir=.umi --exclude-dir=.umi-production`，或直接指定 `service.ts` 等具体文件 |
| 大仓无界 Glob / 整仓 grep | 实测 `Glob` 报 `Ripgrep search timed out after 20 seconds`；宽 `grep -rn` 超 2 分钟转后台 | 先 `find` 限定模块子目录拿到文件清单，再逐文件 `grep -n` |
| 整读大文件 | 单个 `index.tsx` 可达数千行 | `Read` 带 `offset`/`limit`，或先 `grep -n` 定位再分段读 |

```bash
# 后端：限定模块目录找文件（不要对整个 backend/ 做无界搜索）
find backend/<module-path> -name "*Controller.java" -o -name "*DTO.java" -o -name "*ServiceImpl.java" | sort
# 前端：只搜源码目录，排除构建缓存
grep -rn --include=*.ts --include=*.tsx -e "request(" src/pages/<dir> --exclude-dir=.umi --exclude-dir=.umi-production
```

## 第 1 步：前端枚举接口 + 核对真实调用点

读 `pages/<模块>/service.ts`（工作流类常在 `src/services/*.ts` 与 `utils/request*.ts`），得到 `URL + method + payload 形状`。

再核对**哪些真被界面调用**，两者在文档里分开写：

```bash
grep -n "^import\|from './service'" src/pages/<dir>/*.tsx src/pages/<dir>/components/*.tsx
```

已封装但无调用点的函数，标注「预留接口，当前无调用点」，不得算进交付接口数。

## 第 2 步：后端取参数与校验真源

按顺序取，每条事实记下出处文件与行号（末尾「代码入口索引」要用）：

1. `Controller` — `@RequestMapping` 基路径 + `@GetMapping/@PostMapping/@PutMapping`（**注意：`@RequestMapping("X/y")` 拼 `GetMapping("{id}/z")` 的相对路径容易漏一层**）＋ `@ApiImplicitParam` 的 `required`/`dataType`。
2. `DTO` — `@ApiModelProperty(value=..., required=true)` 给字段名、必填性、格式（如 `yyyy-MM-dd HH:mm:ss`）；只读回显字段单独标注。
3. `ServiceImpl` — `throw new RenException("...")` 的**文案原文**逐条抄进文档，这是校验口径的唯一真源；同时看 `UpdateWrapper.setSql(...)` 判断哪些字段由服务端写。
4. `resources/mapper/**/XxxDao.xml` — `where` 的软删条件（`del_flag = 0`）、`<if>` 可选过滤、`order by` 实际排序列、`like concat('%',#{kw},'%')` 之类的模糊匹配口径。

## 第 3 步：调用约定（鉴权与统一响应，别按常识写）

读请求封装与全局响应类，实测口径常常和直觉不同：

- `Result.java` / `ErrorCode.java` → 成功是 `code=0` 还是 `code=200`，异常落哪个码。
- `utils/request.ts` 拦截器 → token 走 header 还是 URL；**会话失效常返回 HTTP 200 + `{"code":401}`**，此时要写清"只判 HTTP status 会漏"。
- `timeout` 与 `credentials` 默认值。

## 第 4 步：前缀归属与网关

URL 前缀不是装饰，决定接口归谁。核对两处并只写**相对前缀**，不写机器地址：

```bash
grep -n "proxy\|target\|pathRewrite" <前端>/config/.umirc.ts   # dev 前缀映射
grep -n "location \|proxy_pass" deploy/**/nginx.conf           # 生产反代归属
grep -n "context-path\|port:" <后端>/src/main/resources/application*.yml
```

## 第 5 步：仓库外服务的处置

接口前缀在本仓找不到实现时（先证明：`find` + `grep` 服务名零命中），文档里必须：

- 写明「源码不在本仓库，由 <网关前缀> 转发到 <对端系统>，参数语义以对方接口说明为准」；
- 逐条标注验证状态：只实测过失败分支就写「成功路径未验证」并说明缺什么（例如缺真实外部 ID 映射）；
- 禁止凭 URL 猜对端参数含义、禁止编造返回示例。

## 第 6 步：成文（固定章节）

按此顺序，缺章节即视为未完成：

1. **调用约定** — 前缀与归属、鉴权载体、统一响应体与失败码语义、超时
2. **接口总览** — Markdown 表格，一行一个接口（`#` / 方法 / 路径 / 用途），条目数必须等于取证数
3. **逐接口明细** — 参数表（名称/位置/必填/类型/说明）、返回结构、**服务端校验文案原文**、副作用（写了哪些列、是否下发指令、是否软删）
4. **外部服务契约** — 第 5 步的标注
5. **枚举字典** — 取值集合来自代码常量（如 `private static final Set<String> DEVICE_TYPES`），不写代码里没有的值
6. **模式 × 写接口权限口径** — 哪种界面模式能调哪些写接口，依据前端条件渲染
7. **curl 用例** — 占位值用文字（`从当前会话读取`），不写真实 token
8. **已知限制** — 未验证项、预留接口、依赖外部数据
9. **代码入口索引** — 前端封装 / 请求封装 / Controller / ServiceImpl / mapper XML 的路径

## 第 7 步：回读码推翻直觉断言（必做）

成文后专查这三类，历史上全部被代码推翻过：

| 断言类型 | 曾写错 | 实际 | 复核方法 |
|---|---|---|---|
| HTTP 方法 | `equipmentInfo/edit` 按 GET 写 | POST | 回读前端 `method:` 原文，不看接口语义 |
| 字段写侧归属 | `close_time` 由前端另写 | 服务端 `start` 置 `null`、`close` 置 `now()` | `grep -n "setSql" ServiceImpl` |
| 状态推导优先级 | 先判 `close_time` | 已归档 → 进行中 → 自动模式计划/到期 → `close_time` → 待处理 | 按 `utils` 里 `if` 的书写顺序逐行抄 |

## 第 8 步：落盘验收（可失败）

```bash
node ~/.qoder/skills-library/api-doc-from-code-evidence/scripts/check-api-doc.cjs "<文档路径>" --expect <取证接口数>
```

断言项：文件非空、标题结构存在、固定章节齐全（默认查 调用约定/接口总览/枚举/已知限制/代码入口，`--sections` 可覆盖）、总览条目数 = `--expect`、内网 IPv4 与凭据赋值与 Bearer 明文值命中 0、占位符与 `TODO`/`待补充` 命中 0、外部服务小节显式标注验证状态。任一不满足 `RESULT=FAIL` 且退出码为 1。

判绿后再做一次交叉取证：目标仓库若提供在线文档（knife4j / Swagger），实测文档入口与 api-docs 端点可达、无 token 时按预期拒绝，并把结果写进「调用约定」。这一项的口径以仓库既有交付约定为准，本技能不重复定义。

## 对接文档 ⟷ 代码契约交叉校验（交付前必跑）

面向第三方对接、开放接口、外部联调类文档：写完不等于做完，必须跑交叉校验让缺漏可失败——入口前缀漏写、错误码漏列、字段缺必填说明，靠人读发现不了。

```bash
node ~/.qoder/scripts/integration-doc-check.cjs --doc <doc.md> --code <后端源码目录> --contract <contract.json> [--json] [--strict]
node ~/.qoder/scripts/integration-doc-check.cjs --selftest   # 先证明判据能红能绿
```

- 退出码：0 通过（可带 warning）／1 有违约／2 用法或环境错误。
- 检查项：`SECTIONS` 必备章节、`URL_PREFIX` 完整 URL 是否命中入口白名单、`ENTRY_NOTE` 非直连入口是否写明 nginx/rewrite 等映射方式、`CODE_COVERAGE` 代码错误码与文档错误码表双向差集、`CODE_REF` 正文引用是否都已登记、`FIELD_REQUIRED` 字段表必填列、`ENDPOINT_EXAMPLE` 接口小节响应示例、`SECRET`/`PRIVATE_IP` 明文凭据与内网地址。
- 代码错误码只认引号内字面量（避免把 `OPEN_PUBLISH_EXECUTOR` 这类常量名当码）；`OPEN_XXX`、`OPEN_AUTH_*` 占位/通配自动跳过。
- 契约样例（按项目改写前缀）：

```json
{ "requiredSections": ["鉴权", "错误码", "示例"], "allowedUrlPrefixes": ["/HiatmpPro/vmss", "/HiatmpPro/vmsopen"], "deploymentNotes": { "/HiatmpPro/vmsopen": ["nginx", "rewrite"] }, "codePattern": "OPEN_[A-Z0-9_]+", "checkEndpointExamples": true }
```

- 闭环：判红 → 逐条回源码核验（错误码属同步 HTTP 还是异步任务、入口前缀是否已部署）→ 改文档 → 复跑 exit=0。`allowDocOnlyCodes` 只登记"确非本服务产生"的码，并在文档注明；不能拿白名单掩盖真实缺漏。
- 项目要求的运维信息同样用 `requiredSections` 固化（如「联系人」「值班电话」「巡检责任」），缺了就判红——这类"每次都漏"的章节不靠人记。
- 典型判据（能失败）：代码 56 个错误码、文档表 38 个 → `CODE_COVERAGE` 必须报 `missingInDoc` 20 项；文档只写 `/HiatmpPro/vmsopen` 却未提 nginx 重写 → `ENTRY_NOTE` 必须红。

## 产物位置

用户指定路径优先（"放桌面"即写桌面）；若与「产物走 D 盘」的长期偏好冲突，照用户本轮指令执行并在汇报里显式说明冲突，不要自行改路径。

## Resources

- `scripts/check-api-doc.cjs` — 落盘后的断言器。已实测：正向夹具判绿（退出码 0），10 类负对照全部判红且归因正确（条目数不符 / 内网 IP / 凭据赋值 / Bearer 明文 / 占位符 / 缺章节 / 无总览表 / 外部服务未标注 / 空文件 / 路径不存在 / 缺参数退出码 2）。

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `api-i18n-audit` → [references/api-i18n-audit/SKILL.md](references/api-i18n-audit/SKILL.md)
- `api-i18n-three-locale-delivery` → [references/api-i18n-three-locale-delivery/SKILL.md](references/api-i18n-three-locale-delivery/SKILL.md)
