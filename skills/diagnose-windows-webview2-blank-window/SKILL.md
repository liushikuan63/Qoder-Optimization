---
name: diagnose-windows-webview2-blank-window
description: "诊断 Windows WebView2 桌面应用白屏、持续转圈或卡登录。按真实窗口、--user-data-dir、父子进程和应用日志区分渲染、登录与网络问题，再根据运行参数和受控直连/代理对照核验代理路径。触发词：WebView2白屏、WebView2卡登录、WebView2登录转圈、EBWebView诊断。不用于：浏览器标签打不开网页。"
when_to_use: Windows 桌面应用（WebView2 / 套壳）打开后白屏、空白、一直转圈或卡在登录页不动时
---

# Diagnose Windows WebView2 blank window

## Overview

WebView2 应用出现白屏、登录卡住或内容区为空时，画面现象不能单独确定故障层。按**截图观察 → `--user-data-dir` 与父进程归属 → 应用日志 → 必要时代理与直连对照**逐步收集证据。

适用：使用 WebView2 的 Windows 桌面宿主，包括 Outlook、Edge 系 AppX、WinUI 与 Electron 混合套壳。
**不适用**：浏览器标签页打不开网页 ⇒ 走 `/edge-net-check`。

Outlook 的日志目录、AppX 包名和 `Olk` 用户数据路径只适用于确认是新版 Outlook 的现场。其他宿主应从该应用自己的启动参数、包身份和日志配置定位，不能套用 Outlook 路径。

## Step 1 — 收集只读宿主信息

此分享包不含专用 WebView2 采集脚本。按目标宿主名称执行必要的只读查询，并保留权限不足或字段缺失：

```powershell
$allProcesses = @(Get-CimInstance Win32_Process)
$processById = @{}
foreach ($process in $allProcesses) { $processById[[int]$process.ProcessId] = $process }
$allProcesses | Where-Object Name -match '^msedgewebview2\.exe$' | ForEach-Object {
  $parent = $processById[[int]$_.ParentProcessId]
  [pscustomobject]@{
    ProcessId = $_.ProcessId
    ProcessCreationDate = $_.CreationDate
    ParentProcessId = $_.ParentProcessId
    Name = $_.Name
    ExecutablePath = $_.ExecutablePath
    CommandLine = $_.CommandLine
    ParentName = $parent.Name
    ParentExecutablePath = $parent.ExecutablePath
    ParentCreationDate = $parent.CreationDate
  }
}
```

按 PID 把 WebView2 子进程与宿主父进程关联，并用父进程的可执行路径确认宿主归属；若父进程还不是应用入口，继续沿 PID 链只读核对。需要 Outlook AppX 包身份时，再单独执行 `Get-AppxPackage -Name Microsoft.OutlookForWindows | Select-Object Name, Version, PackageFullName`。`ExecutablePath` 或命令行为空表示字段不可用或访问受限，不能据此推断进程提权、无宿主或没有该参数。只读取目标应用实际使用的日志目录和 `--user-data-dir`。使用获准的窗口捕获能力保留原始截图；不要为取证恢复最小化窗口或切换前台而影响用户会话。不能取得的字段标为未验证。

进程命令行可能包含代理凭据、令牌或应用自定义敏感参数。原始输出留在本地受控位置，分享日志前先检查并脱敏这些值，同时保留判断宿主、UDF 与代理参数所需的非敏感字段。

## Step 2 — 用截图定性（这一步决定后面查什么）

必须真看画面，不能凭窗口标题和进程数推断：

- **白底 + 登录卡片 / 头像 / "正在登录到新的…"字样** ⇒ 已有界面内容，检查登录请求和应用日志，再决定是否验证网络路径。
- **纯白、无任何控件、侧栏顶栏都不在** ⇒ 渲染层是一个待验证方向，可再检查运行时与应用自身诊断。
- **界面完整但内容区空** ⇒ 数据请求、renderer JavaScript 异常、路由逻辑或合法空态都可能造成。先检查目标宿主的 console、DOM 与同一操作对应的请求和应用日志，再判断方向。

像素颜色分布只能辅助判断可见内容，不能单独证明渲染成功、登录停滞或网络根因。结论仍以截图和同一会话日志为准。

截图的三个硬坑：
1. 窗口最小化时可能无法取得有效画面。不要为了取证主动恢复窗口或改变用户前台状态。
2. 截前必须 `SetProcessDPIAware`，否则高 DPI 下尺寸与坐标全错。
3. 锁屏状态下任何窗口激活都会被拒（LockApp 持前台），截图前确认已解锁。

## Step 3 — 把 msedgewebview2 进程归属到宿主

机器上常驻几十个 `msedgewebview2.exe`（SearchHost、PowerToys、腾讯系应用都在用），**总数毫无意义**。正确做法：

- 从每条命令行里抠 `--user-data-dir=` 分组计数，再沿 `ParentProcessId` 查父进程名和 `ExecutablePath`；记录 PID 与创建时间，避免只按进程名或复用 PID 归属宿主；
- 新版 Outlook 的 UDF 是 `%LOCALAPPDATA%\Microsoft\**Olk**\EBWebView`——**按 `Outlook` 正则匹配会得到 `outlook-scoped=0` 的假结论**，而 `%LOCALAPPDATA%\Microsoft\Outlook` 不存在是正常状态，不是缺陷。

## Step 4 — 读应用自身日志

新版 Outlook：`%LOCALAPPDATA%\Microsoft\Olk\logs\olk_<stamp>.log`，tab 分隔。要点：

- 日志时间字段及文件名可能采用 UTC。逐字段核对记录格式，并结合系统实际时区和同一事件的客户端时间戳换算，不固定加某个时差。
- 取 token 结果：grep `OneAuthInternalLog` + `is_successful`、`GetTokenLocalLog ... result=`（`result=1` 为成功）。
- 页面导航：grep `WebView SourceChanged` 看 `uri=`；出现 `.../mail/` 说明已进邮箱。
- 失败形状：`ERR_PROXY_`、`ERR_TIMED_OUT`、`ERR_NAME_NOT_RESOLVED`、`ERR_CONNECTION_RESET`。
- 旁边的 `updated.txt`、`HostAnomaly.txt` 可作诊断线索。文件更新时间单独不能证明本地数据已重置或必然需要重新登录。
- 日志很长，**只 grep 不整读**；单条工具返回超 20KB 就会挤爆上下文。

## Step 5 — 代理与直连对照

WebView2 的代理路径受运行参数、组策略、代理自动配置和 Windows 配置影响。检查实际 `msedgewebview2` 命令行、宿主设置与请求日志，再设计同目标的受控代理/直连对照。单个应用的故障记录不能证明所有宿主继承相同设置。

如需对照，比较相同目标、时间范围和认证条件下的直连与代理结果，并记录 DNS、响应码、响应头和延迟。客户端实际使用的代理栈可能与脚本不同，因此差异支持网络假设，仍需结合宿主请求日志确认：

| 观测 | 结论 |
|---|---|
| 同一例外域直连快、走代理 12s 超时 | 差异支持代理路径假设；还需用目标宿主日志确认其实际请求和网络栈 |
| `417 Expectation Failed` | 记录响应头、远端与代理路径；单看状态码不能确定由代理或源站返回 |
| 某域 DNS 解析为空 | hosts/加速器接管过，另查，不属于代理例外能修的 |

先读现场代理配置。核对 `HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的 `ProxyEnable` / `ProxyServer` / `ProxyOverride` / `AutoConfigURL`、自动检测（`AutoDetect`，以实际连接配置为准）、HKCU/HKLM 有效代理策略和宿主启动参数，以及代理端口上监听的进程（`Get-NetTCPConnection -State Listen -LocalPort <port>` 拿到 pid 再查进程）。用同次目标请求的宿主网络日志、代理访问日志或连接记录核对实际代理路由。

## Step 6 — 修复：给认证域加代理例外（改注册表，动手前要确认）

前置：向用户说明改动内容与回滚步骤，拿到确认再执行。HKCU 修改的作用范围包含同账号下采用这些代理设置的其他应用。

1. **备份**（必做）：使用唯一文件名并先检查目标不存在，避免覆盖已有备份。
   ```
   $backupPath = Join-Path $env:TEMP ('webview2-proxy-' + [guid]::NewGuid().ToString('N') + '.reg')
   if (Test-Path -LiteralPath $backupPath) { throw 'Backup path already exists' }
   reg.exe export "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" $backupPath
   if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $backupPath -PathType Leaf)) { throw 'Registry export failed' }
   ```
2. **追加最小例外**到 `ProxyOverride`（保留原有的局域网段，别整串覆盖）。没有适用于所有 WebView2 宿主的默认 Microsoft 域清单。只根据目标应用同次请求证据逐个建议域名，记录具体 FQDN、代理与直连对照，以及应用日志中的对应请求。宽泛通配域可能改变同一账号其他应用的路由。
3. **广播设置变更**：可用 `wininet.dll` 的 `InternetSetOptionW` 依次发送 `INTERNET_OPTION_SETTINGS_CHANGED(39)` 与 `INTERNET_OPTION_REFRESH(37)`。通知不保证目标 WebView2/Chromium 宿主已应用代理设置，仍需按同一目标请求复测实际路由。
4. 只有代理工具管理该设置时才更新其自身例外字段，具体配置位置由工具和版本确认。写 JSON 时明确指定编码，例如：
   ```powershell
   $encoding = New-Object System.Text.UTF8Encoding($false)
   [System.IO.File]::WriteAllText($path, $json, $encoding)
   Get-Content -LiteralPath $path -Raw | ConvertFrom-Json | Out-Null
   ```
   PowerShell 文件写入默认编码取决于版本和命令，不能假定一律带或不带 BOM。

## Step 7 — 复验（要能失败）

1. 只有排查需要变更代理开关且已获授权时才执行；先保存原值，并在 `finally` 中恢复该原值。
2. 三条对照分别为例外域（实际走直连、比较时延）＋ **一个非例外域**（如 `https://www.gstatic.com/generate_204`，预期仍走代理返回 204）＋ 一个纯直连不受影响的站点。逐条保留同次请求的代理访问日志、宿主网络日志或连接记录，核对实际路由。单个 204 响应不足以证明请求走了代理。
3. 只有任务授权了真实客户端操作且不会打断用户时，才端到端验证应用流程。记录实际登录/导航结果和界面观察，截图可能包含个人信息，按项目数据边界保护和清理。
4. 记录真实业务验证未执行的原因，探测结果不能替代未执行的端到端验证。
5. 检查代理工具对系统配置的同步策略。是否需要重启或重新保存设置，按目标宿主的路由复测、当前工具状态和文档证据判断。

## 已踩过的弯路（不要重复）

| 现象 | 误判 | 事实 |
|---|---|---|
| 单个案例白屏 | 未读取应用日志便归因 GPU / 显卡驱动 / HDR | 该 Outlook 案例中驱动正常，相关设置未配置；其他宿主应读取自己的运行证据 |
| EdgeUpdate 客户端键 `pathname` 为空 | 判定 WebView2 运行时坏了 | 运行时完好，看 `C:\Program Files (x86)\Microsoft\EdgeWebView\Application\<ver>\msedgewebview2.exe` 是否存在 |
| 按 `Outlook` 匹配 webview2 进程得 0 个 | 判定应用没用 WebView2 | 目录名是 `Olk` |
| 28 个 `msedgewebview2.exe` | 当成应用证据 | 与宿主无关，必须先按 UDF 归属 |
| 从 Git Bash 跑 `powershell -Command "..."` | 反复语法错 | `$_` 被 bash 吞、串里的 `|` 崩 PS5 解析 ⇒ **一律写成 .ps1 用 `-File` 跑** |
| PS 里自定义函数叫 `H` | 神秘 `Get-History` 参数绑定错 | 撞了内置别名 ⇒ 用 `Sec` 之类全名 |
| `$count + '文字'` 拼接 | 脚本崩在该行 | PowerShell 会把字符串往 int 强转报 InvalidCast ⇒ 用 `('{0} 文字' -f $count)` 或让字面量打头 |
| 截到一个有标题但很小的窗口 | 当成目标主窗口 | 核验窗口所有者、类名和实际尺寸，避免把托盘或辅助窗口当作主窗 |
| 日志目录里挑最新的 `*.log` | 读到后台任务日志以为应用没登陆 | 新版 Outlook 会把 `olkPushNotificationBackgroundTask_*.log` 写得更新 ⇒ 固定用 `olk_*.log` |

## Resources

- 本分享技能提供手工只读取证顺序，不随包提供专用脚本。其他本机辅助文件需由使用者自行确认来源、版本和适用范围。
