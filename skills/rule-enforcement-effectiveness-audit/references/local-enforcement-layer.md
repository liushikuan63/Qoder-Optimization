# 本机强制层文件清单（Qoder Desktop，Windows）

只列入口与用途；内容会随并行会话变化，审计时以现场为准。

## 入口

| 路径 | 用途 |
|---|---|
| `~/.qoder/settings.json` / `~/.qoder-cn/settings.json` | 两侧 hooks 接线（事件 × 命令）；两侧各自独立，需分别核对 |
| `~/.qoder/scripts/README-rule-enforcement.md` | 机制表：每条机制负责什么、状态文件在哪 |
| `~/.qoder/scripts/stop-gate.js` | 收尾门禁；`node stop-gate.js --report [天数]` 按规则汇总近 N 天命中 |
| `~/.qoder/scripts/rules-reminder.js` | 每轮注入提醒（UserPromptSubmit / SessionStart） |
| `~/.qoder/scripts/evidence-audit.cjs` | 主张-证据交叉核对（截图 / 命令 / 退出码类主张） |
| `~/.qoder/scripts/risky-match-guard.js` | 按匹配的破坏性操作拦截（PreToolUse）+ memory-first 提醒 |
| `~/.qoder/scripts/edit-guard.js` | 覆盖无版本控制文件前的备份提醒 |

## 台账 / 心跳 / 崩溃

| 路径 | 读法 |
|---|---|
| `~/.qoder/tmp/rules-audit/history.log` | 每周深检的心跳；最后一行时间戳 = 上次跑体检的时间 |
| `~/.qoder/scripts/hooks-crash.log` | hook 崩溃记录；有新增要查是该事件面失效还是单条脚本异常 |
| `~/.qoder/scripts/rules-reminder.log` | 提醒注入记录，用于判断提醒是否真的发出去 |

## 规则 ID（stop-gate.js）

`R1 / R1b / R2 / R3 / R4 / R5 / R6 / R6b / R6c / R7 / R8 / R9`，含义以 `stop-gate.js` 内注释与 README 机制表为准（随版本变化，审计前先 `grep -n "R3" stop-gate.js` 确认）。

## 已踩过的坑

- **误报根因＝文本预处理覆盖不一致**（历史案例，2026-10-27 已修）：R3 这类措辞判据靠「主张词 + 界面词同句共现」；当时 R1/R2 走共享剥离函数 `tailView`（剥引号 / 反引号 / 围栏），R3 只剥围栏代码块，于是复盘时引用规则原文被当成自己的交付主张。现 R1/R2/R3/R9 共用 `tailView`。审计时先 `grep -n "tailView\\|rule.tailOnly" stop-gate.js` 确认**当前**哪些规则走剥离，不要沿用本条的历史结论。
- **低命中 ≠ 合规**：R3 近 7 天只有个位数命中，不能当作「前台验收都合规」的读数。
- **Bash 里 grep 模式含反引号**会报 `unexpected EOF`，改用 Grep 工具或转义。
- 两侧 `settings.json` 必须分别看：单侧生效会造成「有时拦有时不拦」的错觉。
