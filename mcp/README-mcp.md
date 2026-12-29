# MCP / 插件接入

## 一、先分清三类能力（别重复装）

| 类型 | 例子 | 怎么来 |
| --- | --- | --- |
| 插件自带工具 | `computer-use`（桌面点击/截图）、`browser-use`（浏览器）、`node-repl`、云 Agent | 装插件即用，**不需要**写 mcpServers |
| 公共 MCP | `context7`（文档检索） | 本包 `install-mcp.cmd` 一键接（HTTP） |
| 自建 / 本地 MCP | `dbhub`（多库只读）、`cua-driver`（桌面驱动）、`workflow-ops`（自建） | 需要装依赖或二进制，见下 |

> 很多人只需要 `computer-use` 插件就能做桌面自动化；`cua-driver` 是可选增强（daemon + 鼠标守卫），没有二进制时不要硬配。

## 二、本地安装助手

本节适用于由用户手动管理本地配置文件的宿主，不代表 Qoder Desktop 的连接已被批准或装载。Agent 在 Qoder Desktop 中须使用平台管理通道及其确认流程，不得借本脚本直接写配置绕过审批。

双击 `install-mcp.cmd` 按菜单选择组件。也可在解压包的 `mcp` 目录执行以下命令。

```bat
rem 交互预览，核对选项和配置目录
install-mcp.cmd --dry-run
rem 跳过 cua-driver，继续选择 dbhub 和 context7
install-mcp.cmd --skip-cua
rem 接线已安装的鼠标抢占守卫
install-mcp.cmd --wire-guard
```

- 用 `--config-dir "<客户端目录>"` 指定 Qoder 或 Qoder CN。只存在一侧时默认选该侧，其他情况默认 `~/.qoder`。命令行调用保留安装器退出码，错误返回非零。
- 已注册服务会跳过。改 `settings.json` 前自动备份到 `<配置目录>/.backups/`。无效参数、损坏 JSON、非对象的配置根、`mcpServers` / `hooks` 或非数组的 hook 事件会在安装及写入前拒绝。
- `--wire-guard` 分别核对 Pre、Post 的 Node 命令、原生参数或完整工作流的客户端绑定。每个事件只补缺少的守卫，已有完整安装可直接复用。仅对守卫独占且与旧版模板完全一致的 matcher 扩展服务名。检测到 dispatcher、重复、命令冲突或自定义 matcher 时停止接线并保留原配置。请从完整的解压目录运行，以便读取 `scripts/hook-targets.cjs` 校验绑定。
- 生成 `dbhub.toml` 模板（连接串自己填，**只写本机**）。
- 不写入任何凭据。

### 离线 / 联网怎么选（脚本会主动问）

- **cua-driver**：`1) 用包内离线版本` / `2) 联网下载最新版` / `3) 跳过` / `4) 仅注册已安装的版本`。
- **dbhub**：`1) 联网安装最新版` / `2) 用包内 tgz`（依赖仍需网络）/ `3) 跳过`。
- 显式选择 `--dbhub tgz` 时，离线目录必须有唯一 tgz 和匹配的 SHA256；缺包、缺校验或字节不符会报错，不自动转为联网安装。预览也会校验该 tgz，但不执行 npm。
- npm 由当前 Node 直接调用 `npm-cli.js`，参数不经过 shell；安装失败或入口文件缺失时退出非零，不写入 MCP 配置。
- 安装 **cua-driver** 时，菜单会询问非系统盘上的本地空目录，可填写尚未创建的目录。也可提前传 `--install-dir`。使用 `--yes` 安装时须在命令行给出目录。安装器会拒绝系统盘、UNC 路径和非空目标，校验归档与可执行文件版本后再写入 `settings.json`。
- 随包与官方 `cua-driver` 资产仅支持 **Windows x64**；其他平台会前置拒绝，不下载也不注册。
- 核心 ZIP 不携带离线二进制。需要离线安装时，另取同版本 `Qoder-Optimization-<版本>-offline.zip` 及其 `.sha256`，校验后与核心包解压到同一目录；资产会落在 `mcp/offline/`。包含 cua-driver 0.44.0（MIT，含 `SHA256SUMS` 与许可证）和 dbhub tgz，安装前仍会校验组件 SHA256。
- 联网安装走 GitHub release（`trycua/cua`），下载后同样校验 SHA256；GitHub 不通时直接选离线。联网失败不再静默跳过。
- 使用 `--yes` 自动运行时，缺少的 context7 会一并注册。`install-mcp.cmd --yes --cua register --dbhub skip` 复用已装驱动。离线安装示例见离线包中的 `mcp/offline/README-offline.md`。
- 交互安装离线版后会问「是否设置开机自启（启动文件夹 VBS）」；不自启就每次手动 `cua-driver serve`。

## 三、cua-driver（可选，桌面自动化增强）

1. 安装二进制：优先官方安装器；网络受限时走 `api.github.com` 资产通道下载 zip + `SHA256SUMS` 校验（直连 github.com 常被阻断）。
2. 启动 daemon：`cua-driver serve`；Windows 把启动项放「启动」文件夹 VBS（窗口样式 0），计划任务需要管理员。
3. 注册 MCP：server 名用 `cua-computer-use`，command 指向 `cua-driver.exe`、args 为 `["mcp"]`（stdio）。按需用 `--config-dir` 指定客户端目录，旧名 `cua-driver` 已注册时直接复用，写完重开会话。
4. 独立接线时将 `scripts/cua-cursor-guard.js` 挂到 `hooks.PreToolUse` 与 `hooks.PostToolUse`，matcher 用 `mcp_call|mcp__cua[_-]?(?:driver|computer[_-]?use)__.*|^Bash$`。
   - 懒加载使用元工具 `mcp_call`，直连工具名可能保留连字符或转成下划线，命令行调用走 `Bash`。
   - 它拦的是鼠标抢占：`move_cursor scope:"desktop"` / `click delivery_mode:"foreground"` 会把真实指针搬走且驱动不还原；守卫在动作前快照、动作后还原并复验。
   - 在完整解压包根目录运行 `node scripts/cua-cursor-guard.test.js`，用模拟光标校验拦截、放行与还原。
5. 验证：`cua-driver --version`、`cua-driver status`、MCP 工具能列出。

## 四、dbhub（多库只读）

1. 依赖：`npm install -g @bytebase/dbhub --registry=https://registry.npmmirror.com`（脚本会自动装）。
2. 连接串写在 `<配置目录>/dbhub.toml` 的 `[[sources]]`（`id` / `dsn` / `lazy` / `connection_timeout` / `query_timeout`），每个源只读。
3. 验证：工具名形如 `execute_sql_<source>`，能列出并跑一条只读查询即接线成功。

## 五、自建 MCP（如 workflow-ops）

启动命令指向本地源码（`node <仓库>/src/index.js`），源码不随包；没有该仓库就不要注册。

> 凭据纪律：连接串 / 口令只写本机文件，不写进规则、记忆、分享包。

## 六、按需启用与用完释放（懒加载 / disabled / includeTools）

- **懒加载默认开启**：`mcp.lazyLoad` 默认 `true`，工具 schema 按需加载，会话里先看到 meta tools（`mcp_list` / `mcp_get` / `mcp_call`）。手动关闭需设 `mcp.lazyLoad:false` 并重启；`QODER_MCP_LAZY=1` 强制开启（设 `0` 不会关闭）。
- **服务级释放**：每个 server 可设 `"disabled": true`，保留配置但不加载工具；改完 `/mcp reload` 或重开会话生效。CLI 也可 `qoder mcp list` / `qoder mcp remove <name>`。
- **工具面收窄**：单 server 用 `includeTools` / `excludeTools` 只保留任务需要的工具；全局用 `mcp.allowed` / `mcp.excluded` 控制 server 白/黑名单。
- **一键开关**：`node ~/.qoder/scripts/mcp-toggle.cjs --list` 查看；`--disable <name>` 预览禁用，确认后加 `--apply`（原始字节先备份、校验，再逐文件替换）；`--enable <name> --apply` 恢复；`--both` 处理已存在的另一侧配置，但不保证跨文件原子性。重复/冲突操作拒绝，并发改动不覆盖；失败出现 `partial` 时先核对实际状态再决定补救。默认只预览，不写盘，详见 [`/mcp-toggle`](../commands/mcp-toggle.md)。
- **边界**：宿主不能卸载当前会话已加载的工具，也不能改写历史（见规则文档「我们做不到的」）。释放靠下一次 reload / 新会话与子会话隔离；不要把 `disabled` 当成「当前会话立即消失」。
