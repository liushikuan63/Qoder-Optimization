---
name: db-credential-auth-lock-safety
description: 凭据校验与防锁号：先排除不可见字符（CRLF/BOM/零宽）、引号残留、占位符和未解密的 ENC()。认证失败按同一目标账号跨通道累计，满 3 次即停手上报，切换 MCP/psql/JDBC/浏览器/curl 不算换目标。已锁定禁止重连或擅自重启，人工解除见 auth-lock-guard.js --clear。边界：邮箱、SSO 和通用 API 不硬拦。RFC5737 文档地址 192.0.2.1 仅作示例。触发词：WRONGPASS、535、Login failed、ORA-28000、1045、invalid attempts、CRLF 密码、凭据校验。不用于 SQL 编写（postgresql）、文本编辑（safe-text-editing）或实现守卫（mechanize-rule-into-hook-guard）。
when_to_use: 拿到凭据准备连接远端、或已出现认证类失败/疑似锁号时
---

# 凭据使用与防锁号

## Overview

把"重试到把账号锁死"这类不可自助恢复的事故挡在动手之前：先验凭据字节，再按目标累计认证失败，满 3 次即停，锁定后只走人工解锁。适用于任何会因错误认证次数而锁号的远端，**不只数据库**。

## 何时用

- 从配置文件 / 环境变量 / 密钥文件取出口令或 token，准备连任何远端
- 已出现认证类失败，在决定"要不要再试一次"之前
- 怀疑账号已被锁，要做善后与交接汇报
- 需要证明认证类门禁在生效，或门禁误拦需人工解除

## 第 0 步 先认目标（计数按目标，不按通道）

同一目标 = `服务商/环境 + 主机或域 + 账号主体` **任一维度相同**。各栈的账号主体：

| 远端 | 账号主体维度 |
|---|---|
| PG / 瀚高 / MySQL / Oracle / SQL Server | 连接串里的 `user`（+ host） |
| Redis / Mongo | `host` +（有的话）用户名 |
| SMTP / 企业邮箱 | 邮箱账号 + 域名 |
| SSO / OAuth 网页登录 | 租户或域 + 工号/账号 |
| API 口令 / 网关 | `appId` 或签发主体 |
| AD / LDAP / 堡垒机 / VPN | 域名 + 账号 |

**关键推论**：换连接方式不换目标。MCP 试完换 psql、psql 换 JDBC、JDBC 换浏览器登录表单、表单换 curl——服务端看到的是同一个账号连续失败。上限是**跨通道合并计数**，不是每通道各 3 次。

## 第 1 步 凭据先校验字节再用

内网仓库的配置文件多为 CRLF，按行截取的值常带尾部 `0x0D`：肉眼不可见，但每次都是"错密码"，连发就是自己走进锁号阈值。**校验在前，连接在后。**

```
node ~/.qoder/skills/db-credential-auth-lock-safety/scripts/check-credential.cjs --file <配置文件> --key <键名>
node ~/.qoder/skills/db-credential-auth-lock-safety/scripts/check-credential.cjs --env <环境变量名>
```

脚本按**字节**分析（不受解码谎言影响），只输出长度、结构标记与 sha256 前 12 位指纹，**绝不打印明文**。逐项确认：

1. 尾部 `0x0D`、首尾空格/Tab、其他控制字符
2. 前导 UTF-8 BOM（`EF BB BF`）、零宽字符（`E2 80 8B/8C`、`E2 81 A0` 等）
3. 引号残留（`"..."` / `'...'` 被当值取走）、行尾疑似内联注释（空格 + `#`）
4. 占位符未替换（`${...}`、`@key@`、`CHANGE_ME`）、`ENC(...)` 未解密
5. 非 UTF-8 字节（GBK 存的中文密码，解码后指纹必然变）
6. 长度为 0
7. 同名键在文件里命中多处（SnakeYAML 取后者、部分工具取前者，哪个生效不确定）——先定权威源，别拿连接去试

双端比对用 `--expect-sha <前12位>`：两处各取一次，**指纹一致才算同一个值**；这也是"我改法对不对"的可失败判据。

判据：退出码 1（`NEEDS-FIX`）时**先修取值方式再连接**，不得"先试试看"。首个 `authentication failed` 出现就回到本步，而不是回到"换种连法"。

**硬规则**：同名键命中多处时工具**直接判 `NEEDS-FIX`（退出码 1）**，输出为 `[RISK] 同名键命中 N 处`——工具只验了它取到的那一行（打印在"命中第 N 行"），框架真正生效的可能是另一行，那一行没人验过。先按框架口径定权威源、把该键收敛成唯一一处，再连接。

## 第 2 步 失败分类（决定计不计数）

三档，按栈查 [references/auth-failure-signatures.md](references/auth-failure-signatures.md)：

- **认证类**（计数）：`password authentication failed`、`invalid credentials`、`ORA-01017`、`1045`、`WRONGPASS`、SMTP `535 Authentication failed`、登录页"用户名或密码错误"
- **中性**（不计数，但**不代表凭据对**）：`ECONNREFUSED`、超时、`ENOTFOUND`、TLS 握手失败、5xx。网络与服务端问题不能用来证明密码正确
- **锁定类**（任意 1 次即当已锁，全停）：`Too many invalid attempts`、`ORA-28000`、`account is locked`、`max_connection_errors`、"尝试次数过多"、AD `49 532`

两个易混点：`token expired / 401` 属**过期**不属密码错，走刷新链路，别重填口令；连续打刷新端点拿到的 `429` 是限流不锁号，但同样不要再打。网页登录**出现图形/滑块验证码**说明已进风控，立刻停手，不要继续提交表单。

## 第 3 步 计数上限与停手

- 同一目标认证类失败累计 **3 次立即停手并上报**（与 `auth-lock` 门禁默认阈值一致）。
- **第 2 次失败**就把下一步从"再试"换成"回第 1 步验凭据"——第 3 次已是预算尽头。
- 服务端阈值按"**未知且远低于直觉**"处理：瀚高/PG 约 10 次即锁，Oracle `ORA-28000`，MySQL 累计 1045 触发主机屏蔽；邮箱/AD/SSO 各家策略不同且未公开核实，**不要臆造数字**，一律按 3 次自停。不要把"还差几次"当可用预算。
- 禁止规避计数：换工具、换子代理、开新会话、换 host 别名或端口、手搓 JDBC、改配置里的密码去"试另一个"。门禁拦下时按提示停，不找旁路。

## 第 4 步 已锁定 / 疑似锁定的善后

**四个不做**：

1. 不做任何"再试一次确认状态"的重连——每次认证尝试都会重置或延长锁定期，这是在给锁定续命。锁没锁由管理员查询确认，不靠客户端报错猜。
2. 不擅自重启应用——连接池一断，重建即新认证尝试，生产会立刻不可用。重启与否是用户的决定。
3. 不自助解锁、不改配置试其他口令、不试图绕过风控。
4. 不拿真实账号做连通性探针。

**要交出去**：给管理员一份时间线——每次尝试的时刻、通道、账号主体、报错原文（**口令本身不写**），并明确诉求"需 DBA / sysso / AD 管理员 / 邮箱或 SSO 管理员人工解锁"。核心服务启停与生产配置变更本身是红线，此处不例外。

**HighGo SEE（瀚高安全版）专项**：出现锁定签名或需解锁恢复时，止损、定位与恢复步骤见技能 `highgo-see-account-lockout`（syssso `user_unlock`、`hg_idcheck.pwdlocktime` 默认 24h、已验证不可行通道清单、解锁后先验密码再放连接池）。

## 第 5 步 通道选择：先只读，别手搓直连

凭据正确性未确认前，优先用**已配置好的只读 MCP 通道**；生产库不手搓 psql / JDBC / node 直连。网页 SSO 用真实浏览器把完整登录链走**一次**，不在脚本里循环提交登录表单——表单提交同样计入服务端认证失败。

## 第 6 步 门禁、人工解除与探针

本机 `auth-lock` 门禁的判据真源是 `~/.qoder/scripts/auth-lock-core.js`（PreToolUse 半边并入 `risky-match-guard.js`，PostToolUse 在 `auth-lock-guard.js`）：

```
node ~/.qoder/scripts/auth-lock-guard.js --status              # 看当前计数与台账
node ~/.qoder/scripts/auth-lock-guard.js --clear "<目标键>"     # 人工解除某个
node ~/.qoder/scripts/auth-lock-guard.js --clear ALL           # 人工解除全部
```

必须知道的**覆盖面边界**：PreToolUse 只认得数据库客户端形态（`psql` / `mysql` / `sqlplus` / `jdbc:` / `execute_sql` 等入口关键字，见 `auth-lock-core.js` 的 `DB_ENTRY` 与 `gate`），**邮箱 / SSO 网页登录 / 通用 API 口令不在硬拦范围内**——那些场景的 3 次上限完全靠执行者自己守。别把"没被拦"读成"还有预算"。

配置：`~/.qoder/auth-lock-guard.json` 可写 `disabled` / `threshold` / `dims` / `ttlHours` / `blockTtlHours`；**该文件不存在时走默认值**（阈值 3，计数与封禁 TTL 各 24 小时）。状态与台账在 `~/.qoder/tmp/auth-lock-guard/{state.json,decisions.log}`。已拦目标不因一次"看起来成功"自动解封——解封是人的决定。

零风险探针（只证明守卫链路在跑，不产生任何真实认证）：

```
psql -h 192.0.2.1 -U <本轮独占账号名> -c 'select 1'
```

`192.0.2.1` 属 RFC5737 文档地址段、不可路由，结果只会是网络类中性失败。探针的账号维度用**本轮独占、不会与真实账号相撞**的名字（真实台账出现过行号残片当假账号键，假键撞上真账号就是误拦）。Web / 邮箱侧没有等价探针：绝不用真实账号"测一下能不能登"。

## 第 7 步 收尾自检

1. 计数到 2 之后，有没有又发起第 3 次？有 → 立刻停并上报。
2. 用上的凭据是否真取自"校验通过"的那个变体，指纹与来源逐字节对过？
3. 汇报里有没有写出真实口令 / token / 内网地址？不得；要留存的写进本机凭据文件。
4. 若主张"已恢复"：证据必须是**本轮一次真实成功连接**，不是"报错变了"。

## Resources

- [scripts/check-credential.cjs](scripts/check-credential.cjs)：脱敏校验配置文件 / 环境变量里的秘密值（字节级标记 + 指纹 + 候选变体），不打印明文
- [references/auth-failure-signatures.md](references/auth-failure-signatures.md)：按栈的认证失败 / 锁定 / 中性签名与处置顺序
- 技能 `highgo-see-account-lockout`：HighGo SEE（瀚高安全版）已锁定后的止损、syssso 解锁与恢复顺序——本技能止于「交给管理员」，恢复侧细节在那边
