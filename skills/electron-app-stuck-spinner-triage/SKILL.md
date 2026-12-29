---
name: electron-app-stuck-spinner-triage
description: "分诊 Windows Electron 桌面应用持续转圈。结合相关进程连接、请求日志、界面文案和遮罩生命周期区分网络、业务触发与设备握手；单次连接快照不作为根因判据。用于客户端一直转圈、重启重插无效、手柄或2.4G接收器配置同步失败。"
---

# Electron 客户端无限转圈定位

## Overview

针对「界面一直转圈、不报错、重启重插都无效」的 Windows Electron 客户端，用三个能失败的判据区分网络、遮罩逻辑与设备接收路径。本技能只管**分诊顺序与判读口径**，具体收发/取证机制交给下面两个姊妹技能。Electron 1.x 与原生 `.node` HID 是历史案例范围，不假定其他应用使用同一运行时、资源布局或设备协议。

## 三个必答判据（顺序不能颠倒）

| # | 问题 | 判据 | 分支 |
|---|------|------|------|
| 1 | 客户端在等网络吗 | 这些 PID 有无 **ESTABLISHED 对外 TCP** | 零对外 TCP 只能排除"已建立的长连接"，**不能排除** UDP/QUIC、DNS、本地代理或瞬时失败；此时网络方向降权但不下结论，继续用判据 2/3 与抓包/DNS 证据区分 |
| 2 | 遮罩靠什么清除 | grep 界面**逐字**中文串 → i18n key → 置位/清除条件 | 若源码未见超时，只能记为待验证假设。继续核对 promise rejection、finally、取消回调、状态重置和调用方错误处理；仅凭这段源码不能断定运行时必然无限转圈 |
| 3 | 客户端收不到还是设备不回 | 仅在目标与帧均已确认且获准时，使用经审查的 helper 发一帧只读请求 | 收到符合协议的响应只证明本次请求在所选 collection 完成往返。客户端仍转圈时，接收处理路径是待验证方向；还需核对客户端被动流量和日志 |

先确认「数据同步」对应的实际调用链。该文案也可能描述设备、本地文件或进程间同步，只有读数指向网络请求时才继续排查网络与证书。

## 1. 现场采集（只读）

- `Get-Process -Name <exe>` 拿 PID 树与创建时间；同时 `Get-NetTCPConnection -OwningProcess <pid>` 收集对外连接（判据 1）。
- `ExecutablePath` 为空表示字段不可用或读取权限不足，不能单独推断进程处于提权状态。模块和命令行读取失败也只能记录为权限/字段缺失，不能当成「没有加载」。
- 日志常有两处：安装目录 `bin\<厂商>\Log\` 与 `%APPDATA%\<厂商>\`（Cookies / Local Storage / Preferences 能佐证它真走过登录）。
- 看「它今天到底写了哪些文件」（按 mtime 排序）通常比读混淆代码更快定位卡点。

## 2. 定位安装包与运行时选择逻辑

- 安装目录走注册表 `Uninstall` 的 `InstallLocation` + `DisplayVersion`，不要从快捷方式猜。
- 仅对已核实为相同厂商 launcher 结构的版本，才检查 `resources/app/main.js`、`../../ver`、`<ver>.asar` / `<ver>.node` 和 `ever` 字段。其他 Electron 客户端先从实际入口、包布局和版本元数据确认加载路径。
- 比对该客户端版本文件的 mtime 与进程启动时刻只能确定文件是否在进程启动后变化，不能单独证明运行进程已切换资源。
- **「JS 层已换而原生层没换」是特定 launcher 案例的待验证假设**：该案例里 asar 与 `.node` 同取一个 `ver` 值；只有进程存活期间改写 `ver` 且 JS 侧重新 require 才可能错配。目标进程实际加载哪个 `.node` 需从模块清单或受控运行证据确认，拿不到就标「未验证」。

## 3. 在包里搜索界面原文（不解包）

使用随本技能提供的 `references/electron-asar-code-forensics/scripts/asar-peek.cjs`。它提供 `find`、`fn`、`exec` 和 `--selftest`，不提供 `grep`、`header` 或整包解压命令。安装路径和应用路径含空格时分别加引号：

```bash
P="<绝对技能目录>/references/electron-asar-code-forensics/scripts/asar-peek.cjs"
A="/d/Program Files/<App>/resources/app.asar"
node "$P" --selftest
node "$P" find "$A" '数据同步中' --ctx 320 --max 5
```

- 中文串一字之差就可能搜不到：截图「请稍候」与「请稍后」不是同一处；省略号 `…`(U+2026) 也不同于 `...`。先搜索截图中的短前缀，再逐字核对完整文案。
- 老 minified JS 可能把中文保存为 `\uXXXX` 转义。`find` 会按 UTF-8 字节及单层/双层 `\uXXXX` 大小写十六进制形态搜索，偏移仍是文件字节偏移；上下文按 UTF-8 显示。用随包脚本自测确认这些形态，零命中不能证明文案或调用点不存在。
- 拿到 i18n key 后反查使用点，只读三件事：**置位条件、清除条件、有无 `setTimeout` 兜底**。
- 命中语言包里的厂商前置条件文案后，仍要回到当前客户端版本确认调用方和操作适用范围。
- 要定位函数或执行包内代码时，使用姊妹技能 `electron-asar-code-forensics` 的 `fn` / `exec`。`fn` 用于检查切片，`exec` 会在独立 Node 子进程执行切片、依赖和调用表达式。只有已核验来源和内容、确定无副作用且为可信的本地纯函数时才能使用。子进程仍继承当前用户权限和环境，可访问凭据、文件及网络，因此不构成权限沙箱。执行边界、输出/超时限制和调用审查见姊妹技能。

`asar-peek.cjs --selftest` 只证明脚本自身夹具，不替代对目标应用包格式、条目偏移或真实应用行为的验证。

`exec` worker 的单次超时为 5000 ms，stdout/stderr 各限 1048576 bytes，V8 old-space 限 128 MiB。上述限制作用于 Node worker，Buffer、native 分配和总 RSS 另有消耗，后代进程可能继续运行。`find` 接受 `--ctx 0..4096` 和 `--max 0..100` 的安全整数。`--out` 写调用者指定的路径，执行前应确认输出路径。

## 4. 设备侧枚举与握手自证

判读口径见姊妹技能 `hid-device-protocol-probe`。当前分享包不含 `hid-enum.ps1`、`hid-rw-probe.ps1` 或 `joy-check.ps1`，不得把文档中的占位路径当作已安装命令；缺少来源可信且经过检查的探针时，只做可用的只读现场核对，并将设备收发结论标为未验证。

- 厂商配置通道通常是独立 Collection（`UsagePage=0x00FF Usage=0x0003`，报告长度固定）；XInput 手柄会同时枚举成游戏控制器和键鼠设备。
- **按 PID 或产品名筛，不要筛 VID**：同一外设可能以另一个厂商 ID 在俗（本次同一接收器从 `VID_20BC` 变成 `VID_20DD`，而固件代码里两个 VID 都注册过），筛 VID 会得到「枚举 41 个、命中 0 个」的假阴性。
- HID 路径**必须带 `\\?\` 前缀**，被截掉 ⇒ `CreateFile FAILED err=123`。
- `err=87` 是 `ERROR_INVALID_PARAMETER`，需核对同步/异步模式、长度和参数。`HidD_SetOutputReport` 的 `err=31` 是 `ERROR_GEN_FAILURE`，仅凭该码无法判定驱动是否支持该调用。按目标协议核对 collection、报告长度和 report ID，再用可取消工作线程比较已授权的只读 `WriteFile` 查询。ID 含义与帧格式必须有协议依据。
- 同步 I/O 可能在无响应设备上阻塞。对同步调用应在专用工作线程上调用 `CancelSynchronousIo`，等待工作线程退出后再关闭句柄；`CancelIoEx` 用于取消该句柄上的待处理 I/O，不能替代同步工作线程取消和退出检查。`995` 是 `ERROR_OPERATION_ABORTED`，常见于取消后的 I/O 完成；`997` 是 `ERROR_IO_PENDING`，`1223` 是 `ERROR_CANCELLED`。这些状态码不能证明设备故障，也不能证明请求帧是否已送达。
- **零回包不等于设备坏了**：关机、无链路、选错集合三者读数一模一样；先复确认 `UsagePage=0x00FF` 再下结论。
- 历史连接可在注册表 `HKLM\SYSTEM\CurrentControlSet\Enum\USB` 与 `...\Enum\HID` 只读检查。只有确认所查根键、权限和保留范围足够完整时，缺少某个 PID 才能作为未发现该连接方式记录的证据；历史记录不完整或读取受限时，不能推断从未连接。
- **红线**：只发已识别且协议确认无业务副作用的查询帧；**不得**下发写配置、改宏、固件升级类帧。若现场无法证明请求帧为只读或目标设备可能是真实生产/业务设备，不进行主动发送，并标明缺少的协议或授权证据。

帧类型计数可用于提出或排除“同步请求没有出现在本次监听点”的假设。只有确认监听覆盖了目标 collection、客户端实例和完整操作时段，并用客户端日志或调用链确认该帧格式后，观察到状态/心跳帧（如 `0x15`/`0x21`）却没有同步帧（如 `0x11`），才说明本次采样未观察到同步请求；这仍不能单独证明请求从未发送或回包泵绑定错误。

## 5. 查设备注册口径

在目标应用当前版本的包内资源中定位设备相关脚本，搜索注册调用，比对**主注册 PID 与实际枚举 PID**：

```
RegisterDev2(VID, JOYPAD_PID)      // 主设备：有线 0x512F
RegisterAlterDev(VID, DONGLE_PID)  // 备用：2.4G 接收器 0x5130
```

若回包泵绑在主设备上，则「只用接收器」时可能写得出去、读不回来，界面持续转圈；需用目标版本的调用链和日志验证遮罩清除条件。这条**是厂商特异性假设**，只作为「最后要查的注册口径」。主注册 PID 未出现在当前设备枚举中、被动监听未观察到同步帧，都只是调查线索，不能单独或组合后直接证明根因。注册表 `Enum\USB` 是历史记录，当前在线状态以实时 PnP 或 HID collection 枚举为准。

修复前先确认目标产品与版本的文档或代码是否要求有线。仅在该具体操作已获授权且设备侧影响已确认时，才通过厂商客户端执行；否则停在只读取证。授权的有线检查需要可传数据的线，接收器是否拔除也按目标设备协议确认。

## 6. 复验（必须能失败）

1. 复测枚举：用实时 PnP 或 HID collection 枚举确认主注册 PID 当前在线。`Enum\USB` 只能作为历史旁证。
2. 复测链路：被动监听的同步帧计数从 0 变正。
3. 界面：遮罩消失并进入配置页——前台改动要真跑 + 截图才算完成。

## 输出要求

结论分三类逐条给证据：**已验证**（命令 + 读数）、**推断**（写明支撑它与推翻它各需要什么）、**未验证**（写明拿不到什么，例如读提权进程模块需管理员）。本流程两次被证伪的假设（「同步＝云同步」、「asar/node 错配」）就是靠这一层暴露的；不要把推断写成结论。

## Windows 执行注意

探针脚本一律落 `.ps1` 文件跑，**正文不写中文**（PS 5.1 按 GBK 读无 BOM 脚本会把中文字面量炸成「字符串缺少终止符」）；其余 Git Bash 驱动 PowerShell 的转义坑见技能 `windows-powershell-from-gitbash`。产物集中放 `<临时目录>/` 或项目 `.diag/`，解包的大文件不要留在盘上。

## Resources

- `references/electron-asar-code-forensics/scripts/asar-peek.cjs` — Node 18+；子命令 `find`、`fn`、`exec`、`--selftest`。具体参数与执行边界见姊妹技能参考文档。脚本不提供 `asar-inspect` 的 `header`、`grep`、`extract` 等命令。

## 本技能的验证边界

历史设备案例记录了特定客户端与设备上的帧计数变化。当前分享包随附的 ASAR 工具为 `asar-peek.cjs`，其自测结果只说明脚本夹具行为；目标应用包的格式、客户端版本和设备收发仍需逐个实测。
**未做**：未在第二个 Electron 客户端上整跑本管线；设备在线时的收发形态也未复测（历史记录中外设关机）。目标客户端与真机验收应分别记录。

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `electron-asar-code-forensics` → [references/electron-asar-code-forensics/SKILL.md](references/electron-asar-code-forensics/SKILL.md)
- `electron-tray-icon-diagnosis` → [references/electron-tray-icon-diagnosis/SKILL.md](references/electron-tray-icon-diagnosis/SKILL.md)
