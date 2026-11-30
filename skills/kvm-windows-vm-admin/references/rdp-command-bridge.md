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