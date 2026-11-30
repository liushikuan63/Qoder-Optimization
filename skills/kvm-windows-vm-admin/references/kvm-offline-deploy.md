# KVM Windows 离线部署参考

主机、端口、IP 一律用占位符。

## 离线包

1. 有网机器下载 qemu-kvm-ev 目标版本 + 依赖 RPM，记录 sha256。
2. 传入宿主后逐包校验。
3. `yum --disablerepo='*' localinstall <rpms>`；不要用 `rpm -q --whatprovides` 判依赖缺失。
4. 记录旧包清单，失败按清单回滚。

## libvirt 4.5 的 portForward

- `<interface type='user'><portForward>` 会被静默丢弃；`virsh dumpxml` 里看不到。
- 改用：

```xml
<domain type='kvm' xmlns:qemu='http://libvirt.org/schemas/domain/qemu/1.0'>
  <qemu:commandline>
    <qemu:arg value='-netdev'/>
    <qemu:arg value='user,id=net1,hostfwd=tcp::<hostPort>-:<guestPort>'/>
    <qemu:arg value='-device'/>
    <qemu:arg value='virtio-net-pci,netdev=net1'/>
  </qemu:commandline>
</domain>
```

- define 后 `virsh dumpxml` 核对 qemu:commandline 存在；用空盘预检端口监听。

## seed / autounattend

- 不要放 `/root`；放 `/var/lib/libvirt/images` 或独立数据盘。
- `chown qemu:qemu <seed.iso>`；核对卷标与文件。

## 端口与 DNAT

- 宿主端口段被生产服务占满时，用业务网卡第二 IP + iptables PREROUTING DNAT。
- CentOS 7 无 iptables.service；用 systemd oneshot 持久化。
- RDP 与 slirp 兜底分别验证：DNAT 通道、slirp hostfwd 通道。

## 验收

- 空盘预检：VNC、slirp、hostfwd 端口监听。
- 安装后：RDP 可连、兜底通道可连、关键端口探测。
- Windows 防火墙用 `RemoteDesktop-*` / `FPS-*` / `WINRM-*` 语言无关规则名；收紧前预览，保留核心网络，改后做负对照。