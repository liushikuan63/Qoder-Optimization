---
name: dns-connectivity-triage
description: "主机访问外网/内网域名失败的分层诊断与修复：IP 直连区分出口故障，UDP 53 与 TCP 53 对比区分解析链路，审计零信任/安全客户端的 /32 DNS 路由与 DoH 策略，改 DNS 前盘点 VPN/内网依赖并备回滚，用 Resolve-DnsName、curl 多站点、内网域名与浏览器截图做可失败验收。触发：DNS 解析失败、访问外网全部失败、nslookup 超时、UDP 53、DoH、TrustAgent、零信任隧道、内网域名 NXDOMAIN。"
---

# 主机域名解析与访问失败分层排查

## 适用与边界

- 适用：本机或单台主机访问外网/内网域名失败，表现为浏览器打不开、`curl` 超时、`nslookup` 超时、只有部分域名失败。
- 不适用：浏览器代理残留、hosts 劫持、加速器回源的十秒定性走 `edge-net-check`；应用层 401/404 走对应接口排查。
- 目标：先用可分离的探针分清「出口故障 / 解析故障 / 企业隧道转发故障 / 策略禁用」，再决定是否改配置。
- **不要一上来就改 DNS**：企业环境里 DNS 常被零信任客户端接管，先取证再动。

## 0. 先冻结现场

记录并保存：操作系统与版本、网络接口、企业安全客户端（零信任/VPN/EDR）、错误原文、失败范围（全部站点 / 单个域名 / 内网域名）、最近变更（装客户端、改 DNS、重启、策略下发）。

## 1. 三条独立探针

1. **真实 IP 直连**：`curl --resolve <域名>:443:<已知IP> https://<域名>`（证书不匹配时可临时 `-k`，但要记录这是降级证据）。
   - 成功 ⇒ 出口通，问题在域名解析。
   - 失败 ⇒ 出口 / 防火墙 / 代理 / VPN。
2. **UDP 53 与 TCP 53 对比**：对同一 DNS 服务器执行 `nslookup <域名>` 与 `nslookup -vc <域名>`。
   - UDP 超时、TCP 正常 ⇒ UDP 53 被拦，或零信任隧道 UDP 转发故障。
3. **系统解析路径**：`Resolve-DnsName <域名>`（走 Dnscache）与 `Get-DnsClientServerAddress`。
   - `nslookup` 不经过 Dnscache，不能用来验证 DoH 是否生效。

## 2. 归因矩阵

| 现象 | 优先归因 |
|---|---|
| IP 直连成功，域名失败 | DNS 解析链路 |
| IP 直连也失败 | 出口 / 防火墙 / 代理 / VPN |
| UDP 53 超时，TCP 53 正常 | UDP 53 被拦或隧道 UDP 转发故障 |
| UDP/TCP 都超时 | DNS 服务器不可达或出口全断 |
| 只有内网域名失败 | 拆分 DNS；公共 DNS 优先导致 NXDOMAIN 不回落 |
| 只有个别域名失败 | 记录、权威、分流策略或单域名故障 |

## 3. 企业客户端与零信任隧道

- 查 DNS 服务器是否被下发 /32 明细路由：`Get-NetRoute` 或 `route print`，与 `Get-DnsClientServerAddress` 的服务器地址对照。
- 典型模式：安全客户端把企业 DNS 流量导入隧道，隧道 UDP 53 转发故障，TCP 53 仍通。
- 先重启安全客户端/隧道（最小、可逆），再考虑改 DNS；不要用公共 DNS 覆盖企业 DNS。
- 不擅自停用或卸载安全软件；需要策略变更时走组织审批。
- 产品细节与命令见 `references/windows-doh-trustagent.md`。

## 4. DoH 策略

- 查组织策略：`netsh dns show global`、注册表 `EnableAutoDoh`；设置界面可能显示「由你的组织管理」。
- `netsh dns set global doh=yes` 可能静默无效；只有 `EnableAutoDoh=2` 加 Dnscache 重启（或被拒绝时重启整机）才生效。
- 注册 DoH 模板用 `Add-DnsClientDohServerAddress`，再把网卡 DNS 指向支持 DoH 的服务器。
- 改前记录原值；准备删除模板、还原 `EnableAutoDoh`、还原网卡 DNS 的完整回滚步骤。

## 5. 改 DNS 前的依赖盘点

- 企业 VPN、内网域名、域控、内部服务、单点登录。
- 公共 DNS 放在最前面会因 NXDOMAIN 不 fallback 让内网域名集体失败。
- 先产出「原值 / 新值 / 影响面 / 回滚」表，确认后再改。
- 能把修复做在隧道/策略层，就不要动 DNS 顺序。

## 6. 修复顺序

1. 重启安全客户端/隧道。
2. 按组织允许的方式修 DoH 策略。
3. 最后才调整 DNS 服务器顺序。

每一步后复测三条探针，避免叠加变量；每一步都记录命令、退出码与结果。

## 7. 可失败验收

- `Resolve-DnsName` 计时与返回码；`curl` 多个公网站点加至少一个内网域名；浏览器实际打开并截图。
- 负对照：不存在的域名应快速返回 NXDOMAIN，而不是超时；被防火墙关闭的端口应明确失败。
- 不要用 `nslookup` 验证 DoH（不经过 Dnscache）；不要只看「能 ping 通」。
- 未验证项显式标注原因，不把「配置已写」当成「已生效」。

## 8. 工具坑

- PowerShell `>` 重定向可能产出 UTF-16，破坏 JSON 解析；改 bash 重定向或显式 `-Encoding utf8`。
- bash 内联 PowerShell 会展开 `$`；落 `.ps1` 文件再执行。
- `node -e` 里的 Windows 盘符反斜杠可能被路径守卫拦截；用正斜杠或落盘脚本。
- UAC 取消后重试；后台最小化 GUI 操作被拒时改前台取证，并说明干扰。

## 9. 参考

- `references/windows-doh-trustagent.md`：Windows / TrustAgent 的命令、注册表、回滚表与验证样例。
