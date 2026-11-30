---
name: target-host-verification
description: 部署或改库前先证明「服务实际跑在哪台机、连的是哪个库」：候选机 ps -ef grep 服务名+ss -lntp 看监听，读 nginx proxy_pass 链确认入口反代，再查外置配置 jdbc 主机，库侧用 inet_server_addr()+current_database() 自证；连接别名可能与真实主机相反。四步链（进程/端口→nginx→jdbc→库侧自证）适用于任何部署/DDL 前置判断。触发词：部署到哪台、改哪个库、proxy_pass 链、实际监听端口、inet_server_addr、连接别名相反。
---

# 部署目标主机与库归属确认

## §0 为什么要先证（两次错误假设的教训）

- 按「32 是主应用服务器」计划部署，实测 32 零目标进程，8183 的 `/MonitorAppPro/vmss` 反代到 169:8214→127.0.0.1:1991——后端其实在 169。
- dbhub 的 `app-alias` 连接实测 `inet_server_addr()=192.0.2.32`——连接别名与真实主机**相反**。

## §1 四步链（顺序固定，逐层取证）

1. **进程/端口**：候选机各跑 `ps -ef | grep <服务名>` ＋ `ss -lntp`，记谁在监听目标端口；零进程的机器直接排除。
2. **nginx 反代链**：从用户实际访问的入口读 `proxy_pass`，逐跳到最终 upstream（可能多层：外网端口→内网端口→127.0.0.1）。
3. **服务外置配置**：读目标服务的外置配置文件（application-*.yml 等）里 jdbc 主机，不以启动脚本或记忆为准。
4. **库侧自证**：连接上后跑 `select inet_server_addr(), current_database();`——别名、hosts、代理都可能骗人，库自己不会。

## §2 结论口径

- 部署方案与 DDL 前写明「服务在 X 机 Y 端口、库是 Z 主机 W 库」＋四步链的取证输出；「在哪台机/哪个库」不靠假设。
- 与 `runtime-truth-verifier` agent 分工：那个管排障时的现场证据，本技能管**部署/改库前的目标归属确认**。

## 相关

- `mapper-sql-live-dry-run`：确认连的是哪台库哪个 schema 后再做 SQL 预演。
- `verify-ui-in-browser`：部署后前台真跑验收；`infra-ops` 规则：nginx/Nacos/MQ 排查细则。
