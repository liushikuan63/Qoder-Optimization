# Qoder 会话交接与恢复参考

## 入口与文件

- 会话归档：`~/.qoder/projects/<workspace>/<sessionId>.jsonl`；用文件 mtime 辅助判断是否仍在写入。
- 会话状态：同目录下的会话状态文件（活动状态、接管信息）；会话列表接口用于确认状态与是否已有接手者。
- 客户端主日志：`~/.qoder/logs` 或应用数据目录下的 `main.log`（Windows 通常在 `%APPDATA%` 对应客户端目录下）。
- 开工确认 pending：`~/.qoder/tmp/kickoff/pending-<sessionId>.json`（含 context、decisionId、binding、requestDigest）。

## 失败取证字段

- 会话 jsonl：`isApiErrorMessage`（API 错误消息）、runtime 配置里的模型切换记录；按时间线取失败前后的最小窗口。
- `main.log`：聊天错误事件、`error_code`、供应商请求失败类错误（如 `BYOK_PROVIDER_REQUEST_FAILED`）、鉴权/分组类 403；对照同一时段其他同模型会话判断是上游抖动还是本机问题。
- 区分噪声：观测探针的远程控制超时（`Remote Control TimeoutError`）不是会话故障本身。
- 恢复确认：会话等待接口（`wait_chat_sessions`）返回状态 + jsonl 仍在更新；恢复手法为切到可用模型后发「继续」，保留历史不重写。

## 触顶恢复

- 截图只显示通用失败提示，需读运行事件确认是调用上限（例如上游约 100 次模型调用上限）；本地计数（模型循环、工具执行次数）不能直接等同上游计数。
- 通过官方会话接口在同一工作区创建独立会话（`create_chat_session`），首条消息带任务 ID、队列与计划路径、目标与验收；只派发一次，再用会话列表与日志核实接手进度。

## 跨会话自动交接验收

- 真实调用计数要合并主会话与子任务、按事件标识去重；回调超时会占用提醒名额，送达回执要按会话/任务去重。
- 独立会话验证需获授权：验证能读交接单、执行首条指令、写入权隔离；非目标上游的测试不能证明目标上游自动触发。
- 只读验收：Git 用 `git --no-optional-locks status --porcelain` 一类只读命令，输出经管道时用 `PIPESTATUS[0]` 取真实退出码；在 bash 里 `head`/`wc` 只取统计，不改变工作区。

## kickoff pending 过期重建

- 现象：`--record` 返回 `NO_PENDING`；pending 有效期约 2 小时（`PENDING_MS=2h`），用户确认跨时过长会过期。
- 重建：通过 kickoff 核心的 `prepareKickoff` 以同一 `sessionId`、同一 prompt、同一 cwd 重建 pending；**不要传 requestMessageId**（走 fallback）才能得到与注入 KICKOFF_CONTEXT 相同的 `decisionId` 与 `binding`；然后重新 `--compose` 与 `--record`。
- 本机钩子提示：预处理钩子可能对无管道的 `grep` 等写法有要求；路径守卫会拦截含反斜杠的 `node -e`，按提示改用正斜杠或调整命令形态。

## 安全与边界

- 会话归档与日志只读；不修改会话历史，不重复派发，不把日志里出现的凭据写入汇报。
- 日志目录很大时按会话编号定向定位，不整目录检索（易超时）。
