---
name: chat-session-evidence-extraction
description: "从 Qoder 会话归档提取可验证证据：read_chat_session 只返回最近轮次（hasMoreBefore=true 无 offset）、参数报错（应为 sessionId 而非 session_id）时，用于提取用户纠偏/失败调用/已验证步骤做技能进化或复盘。触发词：核实历史会话、提取证据、read_chat_session 失败、会话归档、技能进化取证。"
---

# Chat Session Evidence Extraction

从 Qoder 会话归档 JSONL 中提取可核验证据，当 `read_chat_session` 工具返回不完整或参数报错时使用。

## Overview

`read_chat_session` 工具有两个已知限制：
1. **参数名错误**：应为 `sessionId`，不是 `session_id` 或其他变体
2. **无分页机制**：即使 `hasMoreBefore=true`，也没有 `offset` 参数可用，只能获取最近 N 轮

当需要核实历史会话中的用户纠正、失败调用、已验证步骤时，改用直接读取 JSONL 归档文件。

## When to Use

- 调用 `read_chat_session` 时参数名错误（应为 `sessionId`）
- `read_chat_session` 即使设置 `turnLimit` 仍只返回最近 1 轮（`hasMoreBefore=true` 但无分页参数）
- 需要核实历史会话中的用户纠正、失败调用、已验证步骤
- 做技能进化或复盘时需要取证历史会话

## Step-by-Step Workflow

### 1. Locate Session Archive File

会话归档路径模式：
```
D:\qoder-data\qoder\projects\<project-hash>\<sessionId>.jsonl
```

项目哈希从当前工作目录推导：
- 工作目录 `D:\project` → 哈希目录 `D--project`
- 完整路径：`D:\qoder-data\qoder\projects\D--project\<sessionId>.jsonl`

用 Glob 搜索：
```
Glob: D:\qoder-data\qoder\projects\**\<sessionId>.jsonl
```

### 2. Filter and Extract Evidence

JSONL 文件可能很大（10MB+ / 3000+ 行），不能直接 Read。用 Node 脚本过滤并落临时文件：

```bash
node ~/.qoder/skills/chat-session-evidence-extraction/scripts/filter-session-evidence.cjs \
  "D:\qoder-data\qoder\projects\D--project\<sessionId>.jsonl" \
  --human-only \
  --keywords "纠正,失败,验证,不对,错了"
```

脚本参数：
- `--output <path>`：输出文件路径（默认 `<临时目录>\session-evidence-<timestamp>.jsonl`）
- `--human-only`：只提取用户消息（`origin.kind === 'human'`）
- `--errors-only`：只提取工具错误（`tool_result.is_error === true`）
- `--keywords <list>`：逗号分隔的关键词过滤

**关键坑点**：
- **Git Bash 路径陷阱**：Git Bash 的 `/tmp` 实为 `D:\Temp`，Read 工具需要 Windows 绝对路径
- **大文件拦截**：`cat` 大文件会被 `huge-output-guard` 拦截，必须用 Node 过滤后落小文件
- **临时文件路径**：固定用 `<临时目录>\` 避免跨平台路径问题

### 3. Read Filtered Evidence

用 Read 工具分段读取过滤后的临时文件（每次 2000 行）：

```
Read: <临时目录>\session-evidence-<timestamp>.jsonl
```

提取关键证据类型：

**用户纠正**：
- 用户说"不对"、"错了"、"应该是"、"不是这样"的上下文
- 标注纠正前的错误做法和纠正后的正确做法

**失败调用**：
- 工具报错的完整堆栈和参数
- 区分参数错误、权限拒绝、运行时错误

**已验证步骤**：
- 用户确认"对了"、"正确"、"完成"、"验证通过"的断点
- 标注验证方法和证据（截图、命令输出、退出码）

### 4. Organize Evidence Timeline

按时间线整理证据：
1. 按 JSONL 行号排序（即时间顺序）
2. 标注每条证据的来源行号：`[Line 1234]`
3. 分类标注：
   - `[USER_CORRECTION]` 用户明确纠正
   - `[TOOL_ERROR]` 工具自动报错
   - `[VERIFIED]` 已验证通过
   - `[FAILED]` 验证失败

输出格式示例：
```
[Line 456] [USER_CORRECTION] 用户纠正参数名：应为 sessionId 而非 session_id
  上下文：用户说"参数名错了，应该是 sessionId"
  
[Line 789] [TOOL_ERROR] read_chat_session 参数校验失败
  错误：params must NOT have additional properties
  原因：使用了错误的参数名 session_id
  
[Line 1234] [VERIFIED] 成功读取 JSONL 并过滤出 42 条证据
  方法：Node 脚本过滤 + 临时文件落盘
  证据：输出文件大小 128KB，包含 42 条匹配记录
```

## 替代链：输出超限时的 tool-results 与会话 JSONL

`read_chat_session` 返回被截断（实测约 5.8 万 token）或 `hasMoreBefore` 没有翻页手段时：

1. 先读该轮保存的 tool-results 文件（工具结果落盘比上下文里的截断版完整）。
2. 再解析本地会话 JSONL（`~/.qoder/projects/<slug>/<session>.jsonl`）：
   - 按 `origin=human` 提取用户指令；
   - 按关键词扫描 assistant 文本（纠偏、失败调用、已验证步骤）；
   - 用 Node 逐行 `JSON.parse` 分段处理，**不要整文件读**（大文件会被 huge-output-guard 拦，整读也可能 OOM）。
3. 输出到 `<临时目录>\` 小文件后再 Read，保证可复跑与可核查。

这条链解决的是"工具给不全"而不是"库坏了"：先用工具，工具截断再走归档。

## Pitfalls and Gotchas

### 1. Parameter Name Error
`read_chat_session` 的参数是 `sessionId`（驼峰命名），不是 `session_id`（下划线）或其他变体。

### 2. No Pagination
即使返回 `hasMoreBefore: true`，也没有 `offset` 或 `cursor` 参数可用。工具只能获取最近 N 轮（由 `turnLimit` 控制）。

### 3. Git Bash Path Trap
Git Bash 环境下 `/tmp` 会被解析为 `D:\Temp`（或系统临时目录），但 Read 工具需要 Windows 绝对路径（`D:\Temp\...`）。**永远用 Windows 路径**。

### 4. Large File Guard
`cat` 或 `Read` 大文件（>1MB）会被 `huge-output-guard` 拦截。必须先用 Node 脚本过滤成小文件再读取。

### 5. JSONL Format
每行是独立 JSON 对象，用 `JSON.parse(line)` 逐行解析。**不要整文件 `JSON.parse()`**（会失败）。

### 6. Temporary File Location
固定用 `<临时目录>\` 存放临时文件，避免跨平台路径问题。脚本默认输出到 `<临时目录>\session-evidence-<timestamp>.jsonl`。

## Example: Extract Evidence from Source Session

```bash
# 1. 过滤用户消息和关键词
node ~/.qoder/skills/chat-session-evidence-extraction/scripts/filter-session-evidence.cjs \
  "<数据根>/projects/<项目目录>/<会话>.jsonl" \
  --human-only \
  --keywords "纠正,失败,验证,不对,错了,参数"

# 2. 读取过滤结果
Read: <临时目录>\session-evidence-<timestamp>.jsonl

# 3. 整理证据时间线
# 按行号排序，分类标注 [USER_CORRECTION] / [TOOL_ERROR] / [VERIFIED]
```

## Resources

- **scripts/filter-session-evidence.cjs**：Node 过滤脚本，逐行解析 JSONL + 过滤 + 落临时文件
  - 输入：会话 JSONL 路径 + 过滤条件
  - 输出：过滤后的临时 JSONL 文件（默认 `<临时目录>\session-evidence-<timestamp>.jsonl`）
  - 用法：`node filter-session-evidence.cjs <input.jsonl> [--human-only] [--errors-only] [--keywords <list>] [--output <path>]`

## Related Skills

- **skill-creator**：技能创建流程和本体规范（本技能填补其未覆盖的"会话取证"步骤）
- **self-evolution**：技能进化时需要从历史会话提取证据
- **verify-before-claim**：验证纪律，每条断言必须能失败
