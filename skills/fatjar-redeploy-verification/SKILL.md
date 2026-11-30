---
name: fatjar-redeploy-verification
description: "fat jar 换装重部署的反假绿流程：备份旧 jar 留 md5 → 双端 md5 核验 → 停前断言 PID 匹配 → 启动后按 journalctl --since 查 Started 标记（append 日志 grep 会假绿）→ 业务冒烟 + 404 对照 → 记回滚点；动孤儿 java 前先确认无自拉起通道。触发词：fat jar、换装、重部署、systemd 接管、部署假绿、Started、PID 回收。源码构建→springboot-jar-deploy-and-probe；双轨溯源→dual-track-server-deploy-verify。"
---

# fat jar 换装重部署反假绿流程

多机房（169/32/50）fat jar 换装的逐字可复跑 checklist。三类陷阱见 [references/pitfalls.md](references/pitfalls.md)。

## Pre-flight

1. 确认目标 systemd unit 名：`systemctl list-units --type=service | grep <关键词>`。
2. 确认无自拉起看护链：`ps -ef | grep -E 'serverDeamon|cron.*<jar>'` + `crontab -l`（含 root 与各业务用户）。**实证无匹配**，不凭印象。
3. 备份旧 jar 并记 md5：
   ```bash
   cp <path>/<app>.jar <path>/<app>.jar.bak_<YYYYMMDD_HHMMSS>
   md5sum <path>/<app>.jar <path>/<app>.jar.bak_* | tee /tmp/<app>-md5-pre.txt
   ```

## Upload verify

上传后**双端 md5 逐一比对**，不一致即停：
```bash
md5sum <local>/<app>.jar
ssh <host> md5sum <remote>/<app>.jar
```
输出两行 hex 必须完全相同；不同说明传输损坏或传错文件，不要进入 stop/swap 阶段。

## Stop（PID 断言）

停前**必须断言** PID 是目标 java 进程，不是回收后的内核线程：
```bash
PID=$(systemctl show -p MainPID --value <unit>)
[ "$PID" = "0" ] && { echo "unit inactive"; exit 1; }
COMM=$(ps -p $PID -o comm=)
CMDLINE=$(tr '\0' ' ' </proc/$PID/cmdline)
echo "PID=$PID COMM=$COMM"
echo "$CMDLINE" | grep -F "<app>.jar" || { echo "PID 不匹配目标 jar，停手"; exit 1; }
```
**硬红线**：`COMM` 是 `kworker`/`migration`/`rcu_`/`watchdog` 等内核线程，或 cmdline 不含目标 jar 名 → **停手报告**，绝不 `kill`。脚本只打印不断言就会 kill 错对象（实测 PID 已被回收成 kworker 的实例）。

通过后：`systemctl stop <unit>`，再确认 `MainPID=0`。

## Swap

```bash
mv <remote>/<app>.jar <remote>/<app>.jar.old_swap_$(date +%H%M%S)
mv <uploaded>/<app>.jar <remote>/<app>.jar
```
保留 `.old_swap_*` 作为次级回滚；主回滚仍走 `.bak_*`。

## Start（journalctl --since）

启动判据**必须**用 `journalctl -u <unit> --since "1 min ago"` 查 `Started` 标记行：
```bash
systemctl start <unit>
sleep 5
journalctl -u <unit> --since "1 min ago" | grep -E "Started.*<app>"
```
**禁止** `grep Started <unit>.log`——append 型日志会命中历史行，进程已死也假绿。

辅助判据：`systemctl is-active <unit>` = `active` + `MainPID` 非 0 且与 stop 前不同。

## Smoke（含 404 对照组）

1. 业务冒烟：挑一个**本轮改动相关**的接口，断言 200 + 预期 body 片段。
2. 404 对照组：同端口请求一个**不存在路径**，断言 404（证明是"本轮进程"在响应，不是历史监听或上游兜底页）。
3. 两请求都要打到**本轮独占端口**（若有），避免命中别的进程。

## Rollback record

记录到 `/tmp/<app>-redeploy-<ts>.log`：
- 备份路径（`.bak_*` 与 `.old_swap_*`）
- systemd unit 名
- 替换时间
- 双端 md5
- 启动 journalctl 行
- 冒烟接口 + 404 对照结果

回滚：`systemctl stop <unit>` → 还原 `.bak_*` → `systemctl start <unit>` → 重跑 smoke。

## Orphan adoption（可选分支）

发现无看护的孤儿 java 进程时：
1. 实证无自拉起：`ps -ef | grep -E 'serverDeamon|<jar>'` + `crontab -l` 全用户扫。
2. 取现役命令行：`tr '\0' ' ' </proc/<pid>/cmdline`。
3. 迁移到现成 systemd 单元（或新建）：`ExecStart=` 与上一步 cmdline **逐字符一致**（含 `-Xms`/`-Xmx`/`-D` 参数顺序）。
4. `Restart=on-failure` + `RestartSec=5`。
5. `systemctl daemon-reload` → `systemctl enable --now <unit>` → 验 `MainPID` 与原来一致（未重启进程）或重跑 smoke（若允许重启）。

## 反模式清单

- 上传后不核 md5 直接 swap → 传输损坏时假绿。
- `systemctl stop` 前不预览 PID → 杀到内核线程或别的进程。
- `grep Started xxx.log` 判启动 → append 日志假绿。
- 冒烟只打成功路径 → 历史监听也 200，无法区分。
- 动孤儿进程前不扫看护链 → 被 cron/serverDeamon 立刻拉起，白干。
- 回滚点没记录 → 出问题时找不到 `.bak_*` 路径。
