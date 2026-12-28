---
name: secret-vault
description: "凭据与敏感信息防泄露：本机 AES-256-GCM 存秘密，模型侧只用 {{vault:name}} 占位符；Read 自动返回脱敏副本（手机号/证件/邮箱/自定义敏感词），命令与写文件时本机回填，输出可经 filter 脱敏；PreToolUse 拦明文直显与裸读，PostToolUse 对已泄露输出提醒。触发词：凭据管理、密码、token、密钥、secret、vault、占位符、脱敏、敏感信息、PII、防泄露、convert、redact、filter。不用于云扫描（→security-scan）与认证失败锁库（→db-credential-auth-lock-safety）。"
---

# secret-vault：凭据只在本机，模型只见占位符

目标：让**明文秘密永远不进入模型上下文**（聊天、转录、日志、分享包），同时保留可执行性。

- 存储：本机 `<客户端根>/credentials/secret-vault.json.enc`（AES-256-GCM）+ `secret-vault.key`（32 字节，独立文件）。
- 模型可见：只有键名 `{{vault:name}}`；执行瞬间由本机 `secret-vault exec` 在子进程内回填。
- 双守卫：**PreToolUse** 拒绝读取含真实凭据的文件、拒绝 `get --reveal`、把含占位符的命令改写为本地回填执行；**PostToolUse** 对已进入上下文的明文发“立即轮换”提醒（无法撤回，只做可见化）。

## 检测到明文凭据时的协助流程

- **用户会话消息里的凭据**：`prompt-secret-guard.js` 已**静默存入本机加密库**（同值复用键名），只回一句说明（含 `{{vault:name}}`）。不要弹窗追问，也不要复述明文；后续使用一律用占位符/变量名。该值已进入上下文，如属敏感，提醒轮换即可（一句话）。
- **本地配置文件里的明文**（Read 被 `secret-vault-guard.js` 拦截）：**先弹窗**（AskUserQuestion）让用户选迁移方式，再执行：
  1. 迁移到本机加密库（推荐）：`convert <文件>` dry-run → 用户确认 → `--apply`（自动备份并改写为 `{{vault:name}}`），之后读占位符化文件或用占位符执行。
  2. 迁移为用户环境变量：先 `set` 入库，再 `env-set <名> [--var NAME]`（值不回显），文件/命令改用变量名（`$env:NAME` / `%NAME%` / `$NAME`）。
  3. 暂不迁移：把路径加入 `allowReadPaths` 或把 `readMode` 调成 `warn`（自行承担明文进上下文风险）。
  完成后用一句话向用户说明结果，不复述明文。
- **工具输出里的明文**（PostToolUse 提醒）：视为已暴露，建议轮换；同样按"库/环境变量"转存，后续用占位符引用。

## 快速开始

```bash
V=~/.qoder/scripts/secret-vault.cjs
node $V init                                  # 初始化密钥与空库（只需一次）
node $V set svn-hicon                          # 值从 stdin 读入，别写进命令参数
node $V list                                   # 只列键名/备注
node $V get svn-hicon                          # 默认打码：长度+指纹
node $V get svn-hicon --reveal                 # 仅本机人工；模型会话内会被守卫拒绝
node $V env-set svn-hicon --var SVN_PASSWORD    # 可选：把库里已有值导出为用户环境变量（不回显）
node $V mask add project-name                    # 可选：把单位名/项目代号等自定义敏感词入库（stdin 输入）
```

## 通用敏感信息（不止凭据）

- **Read 自动脱敏**：读取含凭据、手机号、证件号、银行卡、邮箱或自定义敏感词的文件时，守卫把读取目标换成**脱敏副本**（值全部换成 `{{vault:name}}`），原文件不动；默认弹窗确认（`readMode:"mask"`），`mask-silent` 直接放行，`deny` 恢复硬拦。
- **写文件回填**：Write/Edit 的输入里保留占位符，落盘前由守卫回填为原值——模型/转录只见占位符，本机文件里是真实内容（`writeMode:"off"` 可关）。
- **输出过滤**：`node $V filter -- <命令>` 执行命令并把 stdout/stderr 里的已知敏感值与新出现的凭据/PII 换成占位符后再返回，适合把日志/查询结果交给模型前先过滤。vault 未初始化、解密失败、结构损坏、命令启动或采集失败、命令执行期间 vault 失效，或新敏感值超过 200 条时会拒绝启动命令或丢弃两路输出。Windows 无法区分普通退出码 1 与部分信号终止，状态 1 时也会丢弃输出并保留状态码。
- **本机回填展示**：`node $V rehydrate < 文本` 把 `{{vault:name}}` 还原为原值，用于本机查看/落盘；不要把回填结果再粘贴进对话。
- **重复过滤**时，相同的凭据在 stdout 和 stderr 中复用同一键名。完整引用可以再次交给 `filter`，无需递归回填。新凭据包含已知短值时，先识别完整凭据，再匹配短值。升级会保留旧库，不会自动修复历史输出中已经损坏的引用。
- **自定义敏感词**：`mask add/list/rm`（存为 `sensitive-*`），脱敏/过滤/提醒共用同一份词表。

平台边界（如实说明）：聊天里助手正文和 MCP 工具返回无法被 hook 事后改写，只能靠"读取即脱敏 + 输出过滤 + 提醒"降低暴露；desktop 界面若直接显示模型原文，占位符不会自动还原，需本机 `rehydrate` 查看原值。

> 让**用户本人在终端**执行 `set`（或粘贴到 stdin 提示），模型不要索取明文。用户已把明文发进对话时，立即建议轮换——它已经进过上下文。

## 占位符与回填

在任意 Bash 命令里写占位符，PreToolUse 会改写成 `secret-vault exec --b64 ...`（默认 `permissionDecision=ask`，仍走用户确认；`allow` 需显式配置，见下）：

```bash
curl -H "Authorization: Bearer {{vault:api-token}}" https://intranet.example/api
mysql -u app -p'{{vault:mysql-app}}' -h {{vault:mysql-host}} mydb   # 回填发生在本地执行侧
```

- 占位符名：小写字母/数字/`._-`，≤64；回填同时注入环境变量 `VAULT_<NAME>`（非字母数字→`_`），便于不支持占位符的场景。
- 模型/日志里出现 `{{vault:...}}` 是**预期状态**；`share-secret-scan` 也把它当占位符而不是凭据。

MCP / 常驻程序的包裹（不在配置里写明文）：

```json
{ "mcpServers": { "db": { "command": "node", "args": ["<客户端根>/scripts/secret-vault.cjs", "exec", "--only", "db-dsn", "--", "node", "server-stdio.js"] } } }
```

## 把明文文件转成 K-V（convert）与预览（redact）

```bash
node $V convert ./conf/app.env                # dry-run：只列候选（名字+指纹），不改文件、不回显明文
node $V convert ./conf/app.env --apply        # 先备份 .bak.<时间戳>，再把值替换为 {{vault:...}}
node $V redact < ./conf/app.env               # 用已知值做占位符化输出，安全地“看内容”
```

- 只识别看起来像凭据的键（password/token/secret/api_key/密钥/口令/密码…）且值不像占位符/环境变量引用。
- 存量凭据文件（记忆里的 `credentials-*.md` 等）的迁移/改写属于敏感操作：**先征得用户同意**再 `convert --apply`。

## 守卫配置（均可关闭，fail-open）

`<客户端根>/secret-vault-guard.json`：

```json
{ "mode": "ask", "readMode": "deny", "allowReadPaths": ["C:/proj/docs/fixtures"], "maxScanBytes": 262144 }
```

- `mode`：`ask`（默认，改写并请求确认）/ `allow`（改写并自动放行，慎用）/ `deny`（不改写、直接拦）。
- `readMode`：`deny`（默认，拦含真实凭据的文件读取）/ `warn`（只记账）/ `off`。
- 示例/模板/测试夹具文件名自动豁免；台账在 `<客户端根>/tmp/secret-vault-guard/decisions.log`。
- 泄露提醒开关：`<客户端根>/secret-leak-guard.json {"disabled":true}`。

## 安全模型与边界（必须如实说明）

- **本机信任边界**：密钥与密文库都在本机；能读这两个文件的人等价于能读全部秘密。密钥丢了库不可恢复（GCM 无后门），请把 `secret-vault.key` 纳入本机备份；**不要**把它复制进仓库或分享包。
- **hook 不是权限边界**：hook 协议 fail-open，且 PostToolUse 无法撤回已进入上下文的返回；真正防线是“不读明文 + 只用占位符”。
- **不承诺进程级保密**：回填后的明文存在于子进程环境/内存；会打印秘密的命令（`echo {{vault:x}}`、`env`、`set -x`）仍会造成泄露——守卫会提醒，不会魔法阻止。
- **平台差异**：Windows 下 0600 权限提示有限，靠用户目录 ACL 保护；共享机器请自行收紧 `credentials/` 目录权限。

## 排查

- `尚未初始化` → 先 `init`；`解密失败/exit 3` → 密钥与库不配对或文件被改，勿覆盖，先比对备份。
- 占位符没被回填 → 检查 Bash 工具是否真的挂了 PreToolUse dispatcher（`~/.qoder/settings.json` 的 `hooks.PreToolUse`），以及台账是否出现 `rewrite|`。
- `找不到 bash` → 设 `SECRET_VAULT_SHELL` 指向 Git Bash（如 `C:/Program Files/Git/bin/bash.exe`）。

参考实现与来源：`references/web-sources.md`（1Password `op run`/`op inject`、SOPS `exec-env` 等同类模式）。
