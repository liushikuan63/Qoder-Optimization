# 认证失败签名分类表

按栈查报错原文，决定"计数 / 不计 / 立刻全停"。口令、token、真实账号不写进汇报、日志或本文件。

## 数据库

| 栈 | 认证类（计数） | 锁定类（一次即全停） | 中性（不计，也不证明凭据对） |
|---|---|---|---|
| PG / 瀚高 | `password authentication failed for user "x"`、`FATAL: invalid username/password` | `Too many invalid attempts`、`user ... was ... locked`、提示联系 sysso | `could not connect to server`、`Connection refused`、`timed out` |
| Oracle | `ORA-01017: invalid username/password` | `ORA-28000: the account is locked`；`ORA-28001`（口令过期）走改密流程，不是重试 | `ORA-12541 TNS:no listener`、`ORA-12170` 连接超时 |
| MySQL / MariaDB | `ERROR 1045 (28000): Access denied for user` | 1045 累计触发 `max_connection_errors` → `Host ... is blocked` | `ERROR 2003 Can't connect to MySQL server` |
| SQL Server | `Login failed for user 'x'` | 状态 4（账号禁用）/ 5（locked out）、`The account is locked` | `Error 26 / 40`（定位实例失败） |

## 缓存 / NoSQL

| 栈 | 认证类 | 锁定 / 限流类 | 中性 |
|---|---|---|---|
| Redis | `WRONGPASS invalid username-password pair`、`ERR invalid password` | 云托管侧常见的"多次失败后临时封禁"；`ERR client output limit` 属限流不属锁号 | `ECONNREFUSED`、`ETIMEDOUT`、`Connection reset by peer` |
| MongoDB | `code 18 AuthenticationFailed`、SCRAM 认证失败 | 无原生锁号，但反复失败会拖垮连接池与告警 | `Could not connect to server`、`ServerSelectionTimeoutError` |

`NOAUTH Authentication required` = 根本没带认证，属"补齐配置"不是"密码错"，不计入认证失败。

## 邮件 / SMTP-IMAP

| 形态 | 认证类 | 锁定类 | 中性 |
|---|---|---|---|
| SMTP 登录 | `535 Authentication failed`、`535 5.7.8 Username and Password not accepted` | "账号已锁定 / 已冻结"、"请稍后再试"、连续失败后的临时封禁 | `Connection refused`、`554`（服务端策略拒绝，不是密码错） |
| IMAP / POP3 | `LOGIN failed`、`[AUTHENTICATIONFAILED]` | 同厂商账号策略 | `Socket closed unexpectedly` |

企业邮箱（Coremail 一类）的阈值与封禁时长**各家策略不同且未公开核实**：不臆造数字，按"未知且远低于直觉"处理，统一用 3 次自停。若客户端自动化里出现验证码，等同进入风控，立即停手。

## SSO / OAuth / 网页登录

| 形态 | 认证类（打在同一个工号上） | 锁定 / 风控类 | 中性 |
|---|---|---|---|
| 账号密码登录页 | "用户名或密码错误"、"账号或密码不正确" | "尝试次数过多，请稍后再试"、"账号已被锁定"、**出现图形/滑块验证码**（已进风控，停手）、要求二次验证 | 页面 5xx、静态资源加载失败、网络超时 |
| OAuth / 授权码 | `invalid_client` | 授权端点风控、`429` | `access_denied`（用户拒授权）、`redirect_uri` 不匹配（配置问题，不计数） |
| API 口令 | `401 invalid credentials` | 网关侧计数封禁 | `502/503/504`、DNS 失败 |

`403 Forbidden` 是"无权限"不是"口令错"：不消耗认证预算，但同样停下上报，不要靠换账号猜权限。`token expired` 走刷新链路，**别把它当密码错去重填账号口令**——那是白烧计数。

## 目录服务 / 堡垒机 / VPN

| 形态 | 认证类 | 锁定类 |
|---|---|---|
| AD / LDAP | `49 80090308`（数据错误＝口令错）、`49 533`（口令过期需改） | `49 532`（账号已锁）、`49 701`（账号过期）、`account is disabled` |
| 堡垒机 / VPN | 口令与动态码校验失败 | "账号被锁定，请联系管理员"——通常由安全侧统一解锁，Agent 不可自助恢复 |

动态口令（TOTP / 短信码）失败先查**客户端时钟偏差与码是否已过期**，不要当成账号口令错去重提交口令。

## 通用处置顺序

1. 认证类第 1 次 → 回"校验凭据字节"，不是换连接方式。
2. 认证类第 2 次 → 停在该目标，把取值方式与来源逐字节核清（指纹比对）。
3. 认证类第 3 次 → 硬停、上报，等用户确认凭据。
4. 锁定类任意 1 次 → 全停，进善后：不重连、不重启应用、交时间线给管理员。
5. 中性 → 可继续排查网络与配置，但**不得据此宣布凭据正确**。
