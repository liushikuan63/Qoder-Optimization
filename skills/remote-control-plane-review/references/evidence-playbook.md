# 远程控制面取证 Playbook

只读取证优先。任何写操作、服务重启、数据库变更都必须单独获得授权，并先准备回滚方案。

文中用 `<task_table>`、`<item_table>`、`<process_table>`、`<agent_log>`、`<service_dir>`、`<port>` 等占位符；按实际系统替换，不要把具体地址、账号或口令写进报告。

---

## 1. 先冻结语义

取证前先记录以下事实，避免边查边改口径：

| 项目 | 需要写清的内容 |
|---|---|
| 动作 | START / STOP / RESTART / DEPLOY / 其他 |
| 期望状态 | 运行、停止、部署完成、回滚完成 |
| 终态 | SUCCEEDED / FAILED / TIMEOUT / SKIPPED / UNKNOWN |
| 观测来源 | Agent 采集、中心端探活、目标机自报、人工确认 |
| 采集周期 | 正常间隔、p95、最近一次成功时间 |
| 重试窗口 | ACK 超时、最大重试次数、重试间隔 |
| 超时预算 | 各动作的超时配置与计算依据 |
| 时钟域 | 中心端 / Agent / 目标机 / 数据库分别取哪台机器的时间 |
| 目标身份 | 服务名、目标 ID、endpoint、commandId |

语义不清时不要开始下结论；先把定义写成可检查的判据。

---

## 2. 任务与子项证据

只读查询，限制行数。示例：

```sql
-- 任务
SELECT id, request_id, target_type, action, state,
       created_at, finished_at, timeout_at, reason
FROM <task_table>
WHERE id = :task_id;

-- 子项
SELECT id, task_id, target_id, target_type, target_name, endpoint_id,
       state, command_id, pre_state, observed_status,
       dispatched_at, acked_at, finished_at, message
FROM <item_table>
WHERE task_id = :task_id;

-- 目标进程观测
SELECT id, process_name, status, pid, collect_time
FROM <process_table>
WHERE id = :target_id;
```

查看最近任务时按创建时间倒序并加 `LIMIT`，不要全表扫描生产库。

关键比对：

- `pre_state` 是否存在，是否与 `observed_status` 构成跃迁。
- `collect_time` 是否晚于 `dispatched_at`；若早于，不能作为本次成功证据。
- `timeout_at - dispatched_at` 是否覆盖采集周期、ACK 重试与启动耗时。
- `message` 中是否出现 `REJECTED_*`、`超时`、`回退`、`默认命令`。
- 任务状态与目标侧实际状态是否矛盾。

---

## 3. Agent 与传输层证据

### 3.1 commandId 生命周期

```bash
grep -n "<commandId>" <agent_log> | tail -100
grep -nE "REJECTED_|ACK|retry|timeout|duplicate" <agent_log> | tail -100
```

关注：

- 同一 commandId 是否出现多次（ACK 超时重发）。
- 第一次执行结果与后续回执是否一致。
- 拒绝码是执行失败，还是重复请求。
- 是否有“已执行但回报失败”的情况。

### 3.2 服务日志

```bash
tail -n 200 <service_dir>/logs/<application>.log
tail -n 200 <service_dir>/nohup.out
```

关注启动完成标记、端口、异常、配置路径、退出原因。核对日志中的 PID 与时间，避免把上一次启动的旧日志当成本次证据。

### 3.3 系统日志

```bash
journalctl -u <agent_unit> --since "-30 min" --no-pager
journalctl -u <service_unit> --since "-30 min" --no-pager
```

关注 OOM、权限、端口占用、配置错误、反复重启。

### 3.4 网关/通道

```bash
curl -s "<gateway_stats_url>" | head -100
```

确认终端在线状态、最近心跳、推送失败计数。不要把“通道在线”当成“命令已执行”。

---

## 4. 目标机证据

### 4.1 Linux

```bash
# 进程与启动时间
ps -eo pid,ppid,lstart,args | grep -F "<service_identity>" | grep -v grep

# 进程 cwd（进程存活时）
readlink -f /proc/<pid>/cwd

# 端口监听
ss -ltnp | grep ":<port>"

# 进程打开的文件/日志
ls -l /proc/<pid>/fd | head -50

# 最近日志
tail -n 200 <service_dir>/logs/<application>.log
```

检查：

- 任务声称的 PID 是否真实存在。
- 端口是否监听，监听者是否是本次启动的 PID。
- 进程 cwd 是否是目标服务目录，而不是 Agent 目录。
- 启动日志的时间、PID 与任务时间是否对得上。

### 4.2 Windows

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -like '*<service_identity>*' } |
  Select-Object ProcessId, ParentProcessId, CreationDate, CommandLine

Get-NetTCPConnection -LocalPort <port> -State Listen |
  Select-Object LocalAddress, LocalPort, OwningProcess
```

Windows 的进程 cwd 不直接暴露；用应用日志、启动脚本、Process Explorer 或受控复现确认。不要凭 `CommandLine` 猜 cwd。

### 4.3 容器/远程执行

- 确认是宿主进程还是容器内进程；PID 命名空间不同。
- 确认 `docker exec` / `kubectl exec` 的 working dir。
- 确认挂载的配置目录是否覆盖了目标应用的 `config/`。
- 端口监听要在正确的网络命名空间内检查。

---

## 5. 时钟证据

在中心端、Agent 主机、目标主机分别执行：

```bash
date -Is
timedatectl 2>/dev/null | grep -Ei "Time zone|NTP|synchronized"
ntpq -p 2>/dev/null || chronyc tracking 2>/dev/null
```

数据库：

```sql
SELECT now(), current_setting('TimeZone');
```

Windows：

```powershell
Get-Date -Format o
w32tm /query /status
```

计算各主机相对中心端的偏移，记录：

| 主机 | 当前时间 | 相对中心端偏移 | NTP 状态 |
|---|---|---|---|
| 中心端 |  | 0 |  |
| Agent |  |  |  |
| 目标机 |  |  |  |
| 数据库 |  |  |  |

规则：

- 偏移未测量前，不比较跨机绝对时间。
- NTP 未启用时，新鲜度判据必须改用同一时钟域的依据（服务端接收时间、序列号、采集版本）。
- 时钟回拨也要纳入测试。

---

## 6. 受控实验模板

每个实验都写清：假设、操作、预期失败、实际结果、负对照。

### 6.1 cwd 污染

```bash
# A：从 Agent 目录启动
cd <agent_dir> && <start_command>

# B：从目标服务目录启动
cd <service_dir> && <start_command>
```

记录退出码、端口、日志尾。判据：B 必须存活并监听；A 若失败，D1 成立。

### 6.2 配置字段

1. 将 `start_script` 指向只写标记文件的合法脚本。
2. 下发 START。
3. 检查标记文件、Agent 日志、任务消息。

判据：标记必须出现；否则 D2。

### 6.3 输出与退出码

```bash
#!/usr/bin/env bash
echo "intentional failure" >&2
exit 7
```

用它作为启动脚本。判据：任务必须 FAILED，且消息/日志包含 `intentional failure` 与退出码 7。若报 SUCCEEDED，D3 成立。

### 6.4 净化与回退

- 合法包装脚本：必须被接受并执行。
- 非法路径/路径穿越：必须明确拒绝，且没有替代命令被执行。
- 检查拒绝日志与实际执行命令是否一致。

### 6.5 陈旧状态

在测试库预置 `status=期望值`，下发动作。判据：不得秒判成功；必须等待真实跃迁或超时。再测真实跃迁必须成功。

### 6.6 采集滞后

保留旧 `collect_time`，但目标已停止，下发 STOP。判据：成功或明确 UNKNOWN，不得直接判失败；START 仍须等待新鲜观测。

### 6.7 幂等重放

同一 commandId 发送两次：

- 第二次在原命令完成后到达：必须返回缓存结果，无二次副作用。
- 同一 commandId 携带不同 payload：必须拒绝。
- 新意图使用新 commandId：必须正常执行。

### 6.8 时钟偏移

只在隔离测试环境偏移一台机器的时间，验证判据；生产环境只读取证，不改时钟。

### 6.9 采集依赖

在隔离环境移除 `jps`/`ss`/`netstat` 或改坏 PATH。判据：平台显示 degraded/采集异常，不得用陈旧数据判操作失败；恢复后采集恢复。

---

## 7. 验收矩阵

对每个动作填五证据链：

| 证据 | START | STOP | RESTART | DEPLOY |
|---|---|---|---|---|
| 下发受理 |  |  |  |  |
| 执行回执 |  |  |  |  |
| 输出/退出码 |  |  |  |  |
| 目标侧副作用 |  |  |  |  |
| 状态跃迁 |  |  |  |  |

每个格子写“有/无 + 证据位置”，不要只写“正常”。

至少再覆盖：

- 失败路径：必须 FAILED 且可诊断。
- 负对照：不存在路径、未运行目标、非法脚本。
- no-op：已处于期望值时的明确语义。
- 重试：同一 commandId 与新 commandId。
- 时钟：偏移下的判据。
- 采集：滞后与恢复。

---

## 8. 报告与脱敏

报告必须包含：

- 缺陷表：层级、症状、代码位置、现场证据、修复、回归、状态。
- 事实 / 推断 / 未验证三分。
- 已修复并验证 / 已修复未验证 / 未修复三分。
- 本轮命令、退出码、覆盖对象。
- 回滚点与恢复步骤。

脱敏清单：

- 不写密码、token、私钥、Cookie、连接串中的口令。
- 内网地址、主机名、用户名按需替换为占位符。
- 日志摘录只保留与缺陷相关的行，去掉业务数据与个人信息。
- 截图与附件先检查是否包含地址、账号、密钥。
- 报告对外发送前再扫一遍 IP、域名、账号、密钥模式。

---

## 9. 停止条件

出现以下情况先停手并报告，不要继续扩大操作：

- 需要重启或改动生产服务才能继续取证。
- 需要写数据库或修改配置。
- 目标机状态与任务记录严重矛盾，继续操作可能造成二次中断。
- 时钟、采集器或传输层故障尚未定位，继续重试只会制造更多假象。
- 连续三次不同手段仍无法复现同一问题。

报告当前证据、未知项、风险与建议的下一步，等待授权。
