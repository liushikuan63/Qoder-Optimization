# Windows / TrustAgent / DoH 参考

## 探针命令（PowerShell）

```powershell
Get-DnsClientServerAddress | Format-Table -AutoSize
Get-NetRoute -AddressFamily IPv4 | Where-Object DestinationPrefix -like '*/32' | Format-Table -AutoSize
Resolve-DnsName <域名> -Type A
nslookup <域名> <dns-server>
nslookup -vc <域名> <dns-server>
Test-NetConnection <dns-server> -Port 53
```

```bash
curl -sS -o /dev/null -w '%{http_code} %{time_total}\n' --resolve <域名>:443:<已知IP> https://<域名>
```

- `nslookup` 自带走 UDP，不经过 Windows DNS 客户端；验证 DoH 必须用 `Resolve-DnsName`、`curl` 或浏览器。
- `Get-NetRoute` 出现指向 DNS 服务器的 /32 明细路由时，优先怀疑零信任/安全客户端把 DNS 流量导入隧道。

## TrustAgent / 零信任隧道

- 典型现象：`nslookup`（UDP 53）超时，`nslookup -vc`（TCP 53）正常；隧道重启后自愈。
- 检查路由与 DNS 服务器地址是否对应；不要用公共 DNS 覆盖企业 DNS。
- 需要停用/改策略时走组织审批，不自行绕过安全客户端。
- 重启后复测三条探针，并记录重启前后的路由表差异。

## DoH 生命周期

```powershell
netsh dns show global
Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\Dnscache\Parameters' -Name EnableAutoDoh
Add-DnsClientDohServerAddress -ServerAddress <doh-server-ip> -AutoUpgrade $true -AllowFallbackToUdp $false
Set-DnsClientServerAddress -InterfaceAlias '<网卡>' -ServerAddresses <doh-server-ip>
Set-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\Dnscache\Parameters' -Name EnableAutoDoh -Value 2
Restart-Service Dnscache
```

- `netsh dns set global doh=yes` 可能静默无效，以注册表与 `netsh dns show global` 的实际值为准。
- Windows 11 24H2 的 Dnscache 可能 `NOT_STOPPABLE`，`sc stop` 被拒绝时只能重启整机。
- 组织策略可能让设置界面的加密下拉框不可用；不要用改界面文案的方式绕过策略。
- 若组织禁止 DoH，保持原配置并记录结论，不改用公共 DoH。

## 回滚表模板

| 项 | 原值 | 新值 | 回滚命令 | 验证 |
|---|---|---|---|---|
| 网卡 DNS | `<原 DNS>` | `<新 DNS>` | `Set-DnsClientServerAddress ...` | `Resolve-DnsName` |
| EnableAutoDoh | `<原值>` | `2` | 还原注册表值 | `netsh dns show global` |
| DoH 模板 | 无 | `<doh-server-ip>` | `Remove-DnsClientDohServerAddress` | 列表为空 |
| 安全客户端 | 运行 | 重启 | 重启客户端 | 隧道恢复 |

## 可失败验收样例

```powershell
Resolve-DnsName <公网域名> -Type A
Resolve-DnsName <内网域名> -Type A
Resolve-DnsName zzz-not-exist-20261207.example -Type A   # 期望 NXDOMAIN，不是超时
```

```bash
curl -sS -o /dev/null -w '%{http_code} %{time_total}\n' https://<公网站点A>
curl -sS -o /dev/null -w '%{http_code} %{time_total}\n' https://<公网站点B>
```

- 公网多站点成功、内网域名成功、负对照快速 NXDOMAIN，三者同时满足才算通过。
- 浏览器实际打开并截图；只看到「能解析」不算访问成功。

## 工具坑

- PowerShell `>` 重定向可能产出 UTF-16，Node 解析 JSON 失败；改 bash 重定向或 `-Encoding utf8`。
- bash 内联 PowerShell 会展开 `$`；落 `.ps1` 再执行。
- `node -e` 中 Windows 盘符反斜杠可能被路径守卫拦截；用正斜杠或落盘脚本。
- UAC 被取消后重新发起；后台 GUI 操作被拒时改前台并记录。
