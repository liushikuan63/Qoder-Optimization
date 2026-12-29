# Qoder 插件参考（Tokenless / MCP Apps）

## 生效取证入口

- 客户端配置：`~/.qoder/settings.json` 的 `enabledPlugins`。
- 插件数据目录：`~/.tokenless/` 下常见 `stats.db`、`memory.db`、`redact.db`、`rtk-outcomes.db`。
  - 只读查询；按 `session_id` 区分会话，用文件 mtime 判断是否刚触发。
- 运行中进程：查 Qoder 拉起的 MCP 服务命令行，确认路径与版本。
- 工具暴露：`mcp_list` 按关键词（如 tokenless、memory）确认工具名。
- 钩子运行时：插件包内的 `hook_runtime.py` 与 `tool_categories.json`；小输出不压缩、脱敏独立于压缩。

## 客户端支持矩阵

- Qoder 桌面端 / Qoder IDE / JetBrains 插件 / CLI / CN 版是不同客户端；不要把桌面端入口当 IDE 答案。
- 全局入口与事件名（如 `_meta['qoder/ui']`）以官方文档为准；CN 是否通用单独确认。
- 本机只装桌面端时，只能回答「本机桌面端实测」，IDE/CN 标注未实测。

## 插件包结构（示例）

- `plugin.json`：版本与入口；升级版本同步测试与路径断言。
- `tools/feature-panels.fragment.html`：仪表板功能面板片段，注入后与概览卡片对齐。
- `tests/`：`check-dashboard-script.mjs`、`hook-pipeline-test.mjs`、`mcp-smoke`、`ui-verify`、`zip-verify` 等。
- `verify-sync`：按显式文件清单核对已安装副本哈希。

## 已知坑

- `backup-file.js` 生成的 `.bak.*` 落在插件目录内会被打进 zip 并污染同步；移到包外。
- zip 文件数以实际树为准，不凭手算。
- `hook-pipeline-test.mjs` 自己写结果文件，重定向到同一文件会损坏 JSON。
- 同一夹具连续跑 `mcp-smoke` 后折叠块会改变输出，精确数字断言需新夹具；`ui-verify` / `zip-verify` 各自用干净夹具。
- 临时目录可能被自动清理；同一组测试同命令连续执行，或用已登记证据目录。
- 无 `meta viewport` 的页面 `mobile:true` 可能得到 980px 宽；用 `mobile:false` + 390px。
- `max-width:1160` 会让顶部条与 1064px 概览卡错位；全局 `.tlx-btn` padding 会覆盖 `.tlx-btn-mini` 导致按钮高度超标；配置粘性操作条会遮挡字段。
- 展开面板超过视口时整壳截图失败；先 `scrollBy` 到展开区再截视口。
- 旧版 smoke 结果文件先清理，避免混淆。
- 清理只用精确 `--only`；核对清理台账里的 deleted/trashed/failed 记录，避免误删并行文件。

## MCP Apps mock host

- 协议顺序：`ui/initialize` → `initialized` → 调用启动工具 → 推送 `ui/notifications/tool-result`。
- `tools/call` 转发到真实 stdio MCP server；未知 id 不要回复，防止 ping-pong。
- iframe 内 CDP 表达式做归一化；隔离 profile/数据目录，按 profile 标记清理临时浏览器与数据。
- 行为断言 + 截图；真实 Qoder 窗口未重启时标注未验证。

## 双副本同步

- 按精确差异同步已安装目录；`verify-sync` 用显式文件清单逐文件哈希核对。
- 提醒用户手动完整退出并重启 Qoder；助手不重启客户端进程。
- 中文/英文路径与空格用引号；Windows 路径优先正斜杠。

## 安全

- 不写凭据、令牌、内网地址到插件包、日志或文档。
- 插件数据只读查询；不修改数据库、不删除用户数据。
