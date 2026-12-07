# RDP 会话命令桥参考

## 生成 .rdp（DPAPI）

PowerShell 5.1：

```powershell
Add-Type -AssemblyName System.Security
$secure = ConvertTo-SecureString '<password>' -AsPlainText -Force
$blob = ConvertFrom-SecureString $secure      # DPAPI
if ([string]::IsNullOrWhiteSpace($blob)) { throw 'DPAPI blob empty' }
# 写入 .rdp 的 password 字段（51 前缀）并保存
```

- blob 为空必须硬失败；空 blob 的 .rdp 加载会失败。
- mstsc 连接前勾选「剪贴板」重定向。

## 拉起 shell

- Server 版没有 Windows Terminal；「在终端中打开」可能无反应。
- 右键桌面 → 新建 → 快捷方式 → `powershell.exe`；方向键+回车启动。
- Win+R / Ctrl+Esc 会被本机 OS 截获，不要用。

## 命令桥

本机（Git Bash 调 PowerShell）：

```powershell
Set-Clipboard -Value @'
<完整命令>
'@
```

远端：Ctrl+V → Enter。

回传：远端 `Set-Clipboard -Value <结果>`；本机 `Get-Clipboard -Raw` 读取。

- 长命令不要逐字 type_text，会丢字符。
- 脚本纯 ASCII；中文用 `[char]0x...` 构造。
- 不要在 bash 里 `powershell -Command` 传 `$_`；落 .ps1 文件执行。

## 磁盘扩容模板

```powershell
Resize-Partition -DriveLetter C -Size <newSize>
New-Partition -DiskNumber <n> -UseMaximumSize -DriveLetter D
Format-Volume -DriveLetter D -FileSystem NTFS -Confirm:$false
```

- 页面文件/hiberfil 阻挡缩小时临时处理并记录回滚。

## 验收

- 截图 + 回读双证据。
- 负对照：被防火墙关闭的端口连不上；错误路径失败。
- 记录回滚：防火墙规则、分区、RDP 配置。

## 远程输入的负向结论

- `cua-driver` 后台 `PostMessage` 的点击/输入会被 mstsc 丢弃；需要真实输入时用 `computer-use activate_window` + SendInput。
- `virsh send-key` 与系统热键到不了 RDP 会话（只作用于控制台会话）。
- 大结果优先经 `\\tsclient\<盘符>\<临时目录>\` 回读（需在 mstsc 勾选驱动器重定向），比剪贴板更稳。
- 任务栏/开始菜单被遮挡时，用 UIA 滚动条 `set_value=100` 滚到任务栏再点目标。
- 新机首次连接的安全警告要勾选「驱动器/剪贴板」重定向，否则 `\\tsclient` 与剪贴板都不可用。
- 长命令直贴会续行不配对；统一 base64 + 剪贴板注入。