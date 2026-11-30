---
name: windows-user-path-edit-safe
description: Windows 用户级 PATH 安全修改：pwsh7 读 HKCU\Environment 原值与值类型→整段落盘备份并核对段数/字符数→幂等追加（已存在即跳过）→SetEnvironmentVariable 广播并保持 ExpandString→断言原有段全在→新进程解析与程序自报版本复验→可回滚。禁用 setx（1024 截断）；含 Git Bash MSYS 参数转换与 GBK 输出假阴性坑。触发词：用户 PATH、环境变量、追加 PATH、注册表 Path、setx 截断、WM_SETTINGCHANGE、新进程复验。
---

# Windows 用户级 PATH 安全修改

## 适用

- 给当前用户 PATH 追加目录或修正条目，要求可回滚、可复验。
- 不适用于：系统级 PATH（`HKLM`，需管理员与单独批准）、只在当前 shell 生效的临时 PATH（直接改 `$env:PATH`）。

## 0. 边界

- 默认只改 `HKCU\Environment` 的 `Path`；改 `HKLM` 属于系统级变更，先说明影响面、回滚方式并取得明确批准。
- 禁用 `setx`：超过 1024 字符会截断，且会展开变量、丢失值类型。
- 不整段覆盖：先读原值，幂等追加，保留原变量引用（如 `%USERPROFILE%`）。
- 当前会话不会自动继承新 PATH；必须用新进程复验。

## 1. 读取与备份

用 pwsh7（本机绝对路径 `C:\Program Files\PowerShell\7\pwsh.exe`，不在 PATH）：

```powershell
$raw = [Microsoft.Win32.Registry]::GetValue(
  'HKEY_CURRENT_USER\Environment', 'Path', $null,
  [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$kind = [Microsoft.Win32.Registry]::GetValueKind('HKEY_CURRENT_USER\Environment', 'Path')
```

- 把 `$raw` **整段**落盘为备份（非系统盘临时目录），同时记录段数、字符数、`$kind`。
- 读回备份文件，断言与注册表原值逐字节一致；不一致就停。
- 备份文件保留到复验与回滚完成，不放入 C 盘。

## 2. 幂等追加

1. 按 `;` 拆分，规范化大小写与尾部反斜杠后比较；目标已存在 → 直接跳过并报告「无需修改」。
2. 新值 = 原 raw + `;` + 目标目录（保留原变量引用）。
3. 写入：

```powershell
[Environment]::SetEnvironmentVariable('Path', $new, 'User')
```

该 API 自带 `WM_SETTINGCHANGE` 广播。

4. 写后读 `GetValueKind`；若不再是 `ExpandString`，用 `[Microsoft.Win32.Registry]::SetValue(..., [Microsoft.Win32.RegistryValueKind]::ExpandString)` 修正类型。
5. 断言：原有 N 段逐一仍在且顺序不变；段数 = N + 1；无重复段；目标目录存在。

## 3. 新进程复验

- 用「新的干净进程」读取 User + Machine 合并后的 PATH，而不是当前 shell 的 `$env:PATH`。
- 解析：`Get-Command <exe>`；版本：`<exe> --version`，核对程序自报版本。
- 另开 `cmd` / `pwsh` / Git Bash 各验一次（不同宿主的环境继承可能不同）。
- 当前会话仍显示旧 PATH 是正常现象，不算失败；以新进程为准。

## 4. 回滚

1. 用备份 raw 与原始值类型写回。
2. 新进程复验：目标目录消失、原有段仍全在、程序解析恢复修改前状态。
3. 保留备份文件路径并写入汇报。

## 5. Git Bash / MSYS 坑

- `cmdkey /list` 的 `/list` 会被 MSYS 路径转换吃掉，只打印用法错误；需要 `MSYS_NO_PATHCONV=1`。
- 输出可能是 GBK：先转 UTF-8 再判断；`grep` 计数为 0 可能是「命令没跑成」，先看退出码与用法错误。
- 不要在 bash 里拼反斜杠注册表路径；用 pwsh7 单引号原样传。
- 管道会吞退出码；需要退出码时不要接 `| head` / `| grep`。

## 6. 可失败验收

- 修改前负对照：`Get-Command <exe>` 必须失败或指向旧位置；不存在的目录不得出现在 PATH。
- 修改后正对照：新进程能解析目标程序，且 `--version` 与预期一致。
- 回滚后负对照：目标从新进程 PATH 消失。
- 备份断言：备份文件内容与注册表原值逐字节相等。

## 常见坑

| 现象 | 原因 / 处理 |
|---|---|
| PATH 被截断 | 用了 `setx`；改用 `SetEnvironmentVariable` |
| 变量引用变成字面值 | 读取时展开了变量；用 `DoNotExpandEnvironmentNames` |
| 值类型变成 String | 写后未检查 `GetValueKind`；用 `SetValue` 修正为 `ExpandString` |
| 当前窗口看不到新目录 | 当前进程不继承；用新进程复验 |
| `cmdkey /list` 只打用法 | MSYS 吃掉 `/list`；`MSYS_NO_PATHCONV=1` |
| 中文输出乱码 | GBK 输出未转 UTF-8 |

## 安全边界

- 不改系统级 PATH、不改权限、不写凭据。
- 变更前说明影响面与回滚点；变更后必须新进程复验，不以「注册表写了」作为成功判据。
