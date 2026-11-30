---
name: kvm-windows-vm-admin
description: 无外网 CentOS/EL7 宿主上用 KVM/libvirt 离线部署 Windows Server 虚拟机，并经 RDP 远程管理：qemu-kvm-ev 离线升级、libvirt 4.5 portForward 缺失改 qemu:commandline、seed 软盘权限、NAT+第二 IP+DNAT、slirp 兜底 RDP、空盘预检；RDP 剪贴板桥执行/回读命令、DPAPI .rdp、纯 ASCII 脚本、磁盘扩容与防火墙收紧。触发词：KVM Windows 虚拟机、离线部署、气隙、qemu-kvm-ev、libvirt portForward、RDP 剪贴板、mstsc。
---

# KVM Windows 虚拟机离线部署与 RDP 管理

## 适用

- 无外网 Linux 宿主（CentOS/EL7 常见）上部署 Windows Server 虚拟机，之后只能经 RDP 操作。
- 不适用于：有外网的云主机常规创建、纯 libvirt 网络排障、Windows 本机日常运维。

## 0. 边界

- 生产宿主机上的包升级、iptables/防火墙与网络变更先给命令、影响面和回滚，再执行。
- 端口与防火墙按匹配定位时先只读预览命中范围，做负对照。
- 凭据、内网地址、真实主机名不入技能正文与日志；示例用占位符。
- 不重启与本次无关的核心服务。

## A. 离线部署

### 1. 环境预检

- 宿主版本（如 CentOS 7）、libvirt/qemu 版本、空闲磁盘、内存。
- 端口占用：目标端口段（如宿主受限端口段）是否被生产服务占满；是否有第二 IP 可用。
- 记录回滚点：旧 RPM 清单、域名 XML、iptables 现状。

### 2. 离线升级 qemu-kvm-ev 与依赖

- 在有网机器下载目标版本与全部依赖 RPM，校验后传入宿主。
- 依赖解析不要用 `rpm -q --whatprovides 'pkg >= ver'` 判缺失（假阳性多）；用
  `yum --disablerepo='*' localinstall <rpms>` 做纯本地事务。
- yum 会自动替换同名旧包（如 qemu-kvm-ev 替换 qemu-kvm），一般不需要先 `rpm -e`；用 conflicts/provides 确认替换关系。
- 失败时按旧 RPM 清单回滚，再复验 libvirt 与既有虚拟机状态。

### 3. libvirt 域名与网络

- NAT 网络 + 固定 MAC/IP；libvirt 4.5 会静默丢弃 `<interface type='user'><portForward>`（dumpxml 里消失），必须改用 `<qemu:commandline>` 追加 `-netdev user,hostfwd=tcp::<hostPort>-:<guestPort>`。
- 保留 slirp 独立网卡作为 RDP 兜底：VM 网络故障时仍可从宿主转发端口连入。
- 改完 `virsh define` + `dumpxml` 核对 qemu:commandline 真的存在。

### 4. seed 软盘与无人值守

- autounattend/seed ISO 不要放 `/root`：qemu 用户无法进入 /root，启动会 Permission denied。
- 放 `/var/lib/libvirt/images` 或独立数据盘，`chown qemu:qemu`。
- 生成 ISO 后核对卷标与文件存在。

### 5. 端口暴露

- 宿主目标端口被占满时，不要做同号映射；在业务网卡上加第二 IP，用 iptables PREROUTING DNAT 绕开本地监听冲突。
- CentOS 7 没有 `iptables.service`；持久化用 systemd oneshot 单元，开机恢复规则。
- RDP 端口若要落在受限端口段，用专用端口 + DNAT；slirp 兜底通道独立配置。

### 6. 空盘预检与安装

- 先用空盘/空 ISO 启动，确认 VNC、slirp、hostfwd 端口都在监听，再做正式安装。
- 安装后核对：RDP 经 DNAT 可连、slirp 兜底可连、关键端口探测通过。

### 7. Windows 防火墙

- 用语言无关的内置规则名（`RemoteDesktop-*`、`FPS-*`、`WINRM-*`），不要按显示名匹配（中文/英文系统显示名不同）。
- 收紧入站前先预览命中规则，保留核心网络（ICMP/DHCP/Teredo/IPHTTPS/IGMP），其余放行按需关闭；改后做负对照（被关端口应连不上）。

## B. RDP 远程管理

### 1. 生成并连接 .rdp

- PowerShell 5.1 先 `Add-Type -AssemblyName System.Security`；DPAPI 加密的密码 blob 为空要硬失败，不要生成空 .rdp。
- mstsc 连接前确认「剪贴板」重定向已勾选，否则命令桥不可用。

### 2. 在远端拉起 shell

- Server 版通常没有 Windows Terminal，「在终端中打开」可能无反应。
- 用右键桌面 → 新建 → 快捷方式 → 指向 `powershell.exe`，方向键+回车即可启动。
- 不要依赖 Win+R / Ctrl+Esc 等系统热键：会被本机 OS 截获，不达远端。

### 3. 命令桥（剪贴板）

- 长命令不要逐字注入（会丢字符、产生 `>>` 续行）。
- 本机 `Set-Clipboard` 写完整命令 → 远端 Ctrl+V → Enter。
- 结果：远端 `Set-Clipboard` 回传 → 本机 `Get-Clipboard -Raw` 读取。
- 脚本一律纯 ASCII；中文用码点构造（如 `[char]0x5BC6`）；不要在 bash 里用 `powershell -Command` 传 `$_`（会被吞），落 .ps1 文件再执行。

### 4. 在线磁盘扩容

- 模板：`Resize-Partition` 缩小 C → `New-Partition -UseMaximumSize -DriveLetter D` → `Format-Volume`。
- 页面文件/hiberfil 阻挡缩小时按现场回退（临时关闭/移动页面文件），操作前备份关键数据。

### 5. 验收

- 截图 + 回读双证据：远端执行结果、端口探测、RDP/slirp 两条通道各验一次。
- 负对照：被防火墙关闭的端口必须连不上；错误路径/错误端口必须失败。
- 记录回滚点：RPM、域名 XML、iptables、防火墙规则。

## 常见坑

| 现象 | 原因 / 处理 |
|---|---|
| slirp/portForward 不生效 | libvirt 4.5 丢弃 portForward；改 qemu:commandline |
| VM 启动 Permission denied | seed 放 /root；移到 qemu 可读目录并 chown |
| 依赖显示缺失但包在 | `rpm --whatprovides` 假阳性；用 yum localinstall |
| 同号端口映射失败 | 宿主端口被占；第二 IP + DNAT |
| RDP 连不上但 VNC 正常 | 防火墙显示名匹配失败；用语言无关规则名 |
| 远端命令乱码/续行 | 逐字注入丢字符；剪贴板整段粘贴 |
| `$_` 丢失 | bash 先解释；落 .ps1 文件执行 |
| 系统热键无效 | 被本机截获；改用鼠标菜单/快捷方式 |

## 参考

- 离线部署细节：[references/kvm-offline-deploy.md](references/kvm-offline-deploy.md)
- RDP 命令桥细节：[references/rdp-command-bridge.md](references/rdp-command-bridge.md)