---
description: MCP 按需开关——列出 server、启用/禁用单个 server；改 settings.json 前自动备份，默认只预览。触发词：MCP 开关、禁用 MCP、启用 MCP、用完释放、节省 token
---

# /mcp-toggle

把「不再需要的 MCP server」从上下文里释放：保留配置，只切换 `disabled`；默认只预览，`--apply` 才写盘。

## 用法

- `/mcp-toggle` 或 `/mcp-toggle list`：列出当前客户端侧的 server、`disabled` 状态与 `includeTools` / `excludeTools`
- `/mcp-toggle disable <name>`：预览禁用；确认后加 `--apply`
- `/mcp-toggle enable <name>`：预览启用；确认后加 `--apply`
- `--both`：仅在用户明确选择两侧时处理已存在的另一侧配置（`~/.qoder` / `~/.qoder-cn`），不会新建缺失侧；两侧根都须先确认，再按下文逐侧绑定执行，不是跨文件事务
- `--json`：机器可读输出
- `--list` / `--enable` / `--disable` 只能选择一个操作，重复或冲突参数在写入前拒绝

执行前先从当前命令实际所属的客户端根定位 `scripts/mcp-toggle.cjs`，将该根记作 `<CLIENT_ROOT>`。以下占位符必须先解析并替换为已确认的绝对路径，`<name>` 也须替换为实际 server 名称，不能原样执行：

```sh
node "<CLIENT_ROOT>/scripts/mcp-toggle.cjs" --list --config-dir "<CLIENT_ROOT>"
node "<CLIENT_ROOT>/scripts/mcp-toggle.cjs" --disable "<name>" --config-dir "<CLIENT_ROOT>"
node "<CLIENT_ROOT>/scripts/mcp-toggle.cjs" --enable "<name>" --config-dir "<CLIENT_ROOT>"
```

- `~/.qoder` 只适用于已确认属于国际版安装的命令，`~/.qoder-cn` 只适用于已确认属于 CN 安装的命令；共享脚本目录或两侧同时存在不改变目标配置根。
- 根目录不确定时先确认目标客户端，不自动回退到国际版；脚本默认根或实例环境中的 `QODER_HOME` 都不能无条件作为当前命令的归属证明。
- 每次底层调用都保留对应根的 `--config-dir`；确认写盘后才在对应调用后加 `--apply`，机器输出可加 `--json`。
- 低层脚本的 `--both` 与 `--config-dir` 互斥；命令层收到明确的两侧选择时，先确认两个已存在的根，再分别按上述格式绑定各自的 `--config-dir` 执行，不用隐式默认根代替。逐侧执行不是跨文件事务，一侧成功不代表另一侧成功。

## 纪律

- 默认只预览；写盘必须 `--apply`，所有待改配置的原始字节先备份并校验，再以同目录暂存逐文件替换；符号链接、身份/字节漂移或备份失败时拒绝覆盖
- 暂存私密字节前先保留原访问权限：POSIX 核对 `uid/gid` 与权限位，Windows 核对 Owner/Group/DACL；不能保留则拒绝发布，条件回滚遵守同一检查
- Windows 安全描述符读取或复制由系统 PowerShell 执行，单次调用最多等待 10 秒；超时继续按安全拒绝处理，不重放子进程
- 多端失败只回滚仍由本次发布拥有且字节及安全属性未变的文件；遇到并发更改或 `partial` 提示时先只读核对实际状态，不盲目重放，不把 `--both` 当跨文件事务
- 写 `settings.json` 属现役配置面，执行前按平台要求确认
- 改后需 `/mcp reload` 或新会话/重启生效；脚本**不能**卸载当前会话已加载的工具
- 不要禁用当前任务正在使用的 server；收窄工具面优先用 `includeTools` / `excludeTools`

## 验收

1. `--list` 前后 `settings.json` 哈希不变；
2. `--apply` 后目标 server 的 `disabled` 状态符合预期，且同目录出现 `.bak` 备份；
3. 新会话（或 reload）后该 server 的工具不再出现。
