# 三类假绿陷阱速查

每条含：现象 / 错误做法 / 正确做法 / 实证来源。

## 1. Append 日志假绿

**现象**：systemd 单元配的 `StandardOutput=append:/var/log/<unit>.log`，日志文件持续追加，新旧启动记录混在一起。

**错误做法**：`grep "Started" /var/log/<unit>.log` 命中上一条启动的记录行，误判本轮启动成功，进程可能根本没起来。

**正确做法**：
```bash
journalctl -u <unit> --since "1 min ago" | grep -E "Started.*<app>"
```
`--since` 限定时间窗，只命中本轮。journalctl 按 boot + 时间索引，不受 append 污染。

**实证**：169 换装时 grep log 显示 `Started` 但 `systemctl is-active` 是 `failed`，`MainPID=0`——进程已死，日志是上一条的残留。

## 2. PID 回收成内核线程

**现象**：进程崩溃后 PID 被内核回收分配给 kworker/migration/rcu_* 等内核线程，`systemctl show -p MainPID` 仍返回非 0 值（unit 文件里残留的 last PID 字段）。

**错误做法**：预览 PID 只打印不断言，`kill <pid>` 杀掉内核线程，系统稳定性受损（RCU、调度、写回线程被杀可能引发级联故障）。

**正确做法**：双重断言——
```bash
COMM=$(ps -p $PID -o comm=)
CMDLINE=$(tr '\0' ' ' </proc/$PID/cmdline)
echo "$COMM" | grep -q java || { echo "非 java 进程，停手"; exit 1; }
echo "$CMDLINE" | grep -F "<app>.jar" || { echo "不匹配目标 jar，停手"; exit 1; }
```
任一失败即停手报告，绝不 kill。

**实证**：169 换装预览 PID 显示 comm=`kworker`，脚本原版本只打印不断言，差点 kill 错对象。

## 3. 孤儿进程看护链误判

**现象**：发现一个无 systemd 单元托管的孤儿 java 进程，想迁移到 systemd 或 kill 掉。

**错误做法**：凭印象认为 "serverDeamon 已不存在" 或 "没人管它"，直接动手，被隐藏的 cron / 用户 crontab / 自定义守护脚本立刻拉起，白干或造出双进程。

**正确做法**：
```bash
ps -ef | grep -E 'serverDeamon|<jar>' | grep -v grep
sudo crontab -l 2>/dev/null | grep -E '<jar>|<app>'
for u in $(awk -F: '$3>=1000{print $1}' /etc/passwd); do
  sudo -u $u crontab -l 2>/dev/null | grep -E '<jar>|<app>' && echo "^^ $u"
done
systemctl list-timers --all | grep -i <app>
systemctl list-units --type=path | grep -i <app>
```
全部无匹配才能判定"无看护链"。

**实证**：169 上 serverDeamon 历史已下线，但需实证（上述全跑）才能动；凭印象会漏掉用户 crontab。

## 速查表

| 陷阱 | 错误判据 | 正确判据 |
|---|---|---|
| Append 日志 | `grep Started xxx.log` 命中 | `journalctl -u --since` 命中 + `MainPID` 非 0 |
| PID 回收 | `MainPID != 0` | `MainPID != 0` + `comm=java` + `cmdline 含目标 jar` |
| 看护链误判 | "serverDeamon 已下线" 印象 | `ps` + 全用户 `crontab` + `systemd timer/path` 全无匹配 |
