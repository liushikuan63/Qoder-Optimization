---
name: global-config-smoke-runner
description: "本机 Qoder 全局配置冒烟：枚举 ~/.qoder/scripts 下全部 *.test.js 与 skills-doctor / skill-collisions / config-doctor / rules-weekly-audit，逐项运行并只汇总名称+退出码，再对非零项按真缺陷/检查器假阳性/可接受平台差异三分类并给修复动作。用于改规则/技能/hook/脚本后、重打分享包前、体检报红时。触发词：完整冒烟、全局配置冒烟、配置回归、检查器误报。不跑 mcp-smoke、dbhub、浏览器与生产库。"
---

# 全局配置冒烟

## 用途

对本机 Qoder 全局配置跑一轮可复跑的冒烟：执行 `~/.qoder/scripts` 下全部 `*.test.js` 与 4 个只读体检器，只汇总「名称 + 退出码」；对非零项按真缺陷 / 检查器假阳性 / 可接受平台差异三分类，再给修复动作。

## 何时用

- 用户说「跑一轮完整冒烟」「全局配置冒烟」「确认稳定 / 回归」。
- 改完规则、技能、hook 或全局脚本后。
- 重打分享包前（打包本身走 `update-share-package`）。
- 体检报红，需要区分真缺陷与检查器误报时。

不用于：单个 hook 的机制化改造、分享包打包、规则内容冲突审阅、生产库 / MCP 连通性、前台 UI 验收。

## 范围

默认执行：

- `~/.qoder/scripts/*.test.js`（非递归；排除 `.bak*`）
- `skills-doctor.cjs`
- `skill-collisions.cjs`
- `config-doctor.cjs`
- `rules-weekly-audit.js --no-fix`

默认不执行：

- `mcp-smoke.js`：需要目标命令，`--call` 会真调工具，可能连生产库。
- dbhub `execute_sql_*`、browser-use、computer-use。
- `config-doctor fix*`、`skills-doctor apply-sync --apply`、任何 `--apply`。
- 分享包打包 / 校验（走 `update-share-package`）。
- `.test.sh`：依赖 bash；本技能默认不纳入。

生产库、核心服务、对外发布动作不在本技能内执行。

## 运行

```bash
node ~/.qoder/skills-library/global-config-smoke-runner/scripts/smoke-runner.cjs --client-root "<CLIENT_ROOT>"
```

- `--client-root <path>`：只检查指定 Qoder 客户端根目录下的 `scripts`；需要时也可通过 `QODER_HOME` 指定，避免共享技能链接把检查路由到另一客户端。自测项运行时会清除继承的 `QODER_HOME` 与 `SMOKE_SCRIPTS_DIR`，保持测试夹具的临时 HOME 隔离；体检器仍明确绑定所选客户端。
- `--only edit-guard`：只跑名称含该子串的项。
- `--tests-only`：只跑脚本自测，不跑体检器。
- `--timeout-ms 300000`：调整所有项的默认超时，未指定时为 180000。
- `--timeout-for mcp-toggle.test.js=360000`：仅覆盖精确匹配文件名的预算，其他项不变；可重复指定不同测试。文件必须已被枚举且在本次选择范围内；非法值、小于 1000 毫秒、重复或未知文件名会在执行前拒绝。
- `--concurrency 4`：同时运行 4 个自测项（默认 1，即逐项串行；现役与人工冒烟行为不变）。结果数组、`summary.json` / `summary.md` 仍按枚举顺序输出，单项超时与日志语义不变；并发下单项耗时会略升，时序敏感的项建议保持默认或降低并发。

每项日志及 `summary.json` / `summary.md` 记录实际使用的 `timeoutMs`；超时仍计红，不能以更长预算跳过断言。

输出只有 `名称 EXIT=码`；完整 stdout / stderr 落在 `os.tmpdir()/qoder-smoke-<时间戳>/`。CN 侧不存在时，三个双客户端检查器显示 `SKIP(single-client)`，这是合法安装形态，不是红。

## 退出码语义

| 码 | 含义 | 动作 |
|---|---|---|
| 0 | 该项通过 | 不处理 |
| 1 | 该项判红 / 有告警 | 读日志，进入三分类 |
| 2 | 前置失败 | 先修前置，不当作配置缺陷 |
| MISSING | 必需检查器文件缺失 | 计红、总退出码非零；不伪装为合法跳过 |
| TIMEOUT | 超过单项超时 | 计红；看日志定位原因，不能以未跑完代替通过 |
| CRASH | 无退出码 / 被信号终止 | 计红；看 stderr，先按环境问题排查 |

`skill-collisions` 是例外：脚本恒退出 0、无 VERDICT。runner 会额外打印 `ADVISORY 未指认=N`，必须打开日志看重叠对；只看退出码会假绿。

## 三分类

### A. 真缺陷

配置、脚本、hook 接线或规则内容确实有问题。

动作：先备份，做最小完整修复，跑该单项，再全量复跑。修一处后扫同族缺陷，逐条给证据。

### B. 检查器假阳性

必须同时给出三样证据：

1. 失败断言原文；
2. 检查器判定逻辑（文件 + 行号）；
3. 现场事实（实际临时目录、真实用户名、两侧路径、配置现值）。

动作：修检查器，不改配置去迎合检查器。修复后加负对照——修复前失败、修复后通过——并跑该检查器的 `--selftest` 或对应 `.test.js`。

历史案例（2026-10-22）：

- `edit-guard` 只认 `/tmp` 与 `AppData\Local\Temp`；Git Bash 的 `TMP=D:\Temp` 被误判。改为按 `os.tmpdir()` 前缀判定。
- `config-doctor` 把本机用户名写死成 `Admin`，非 Admin 机器全部合法插件假红；改为真实用户名集合，并把市场插件单侧差异降为 INFO。
- 修检查器时不要在注释、日志或测试样例里写真实用户名、路径或凭据；`pack-share-extras` 会拦下。

### C. 可接受平台差异

例如市场插件单侧上架、单客户端安装、Git Bash 路径差异、缺少可选外部工具。

动作：记 `INFO` / `SKIP` + 理由，不复制、不删除配置去凑绿，也不把差异静默隐藏。

### D. 不可得

生产库、浏览器真机、需要凭据的外部系统。

动作：标「未验证 + 原因」；最多尝试一次合理恢复，不反复重试。

## 修复纪律

- 改已有文件前先备份：`node ~/.qoder/scripts/backup-file.js "<文件>"`。
- 只修当前授权范围内的问题；无关红项写进报告，不顺手改。
- 修完先跑单项，再全量复跑；不要用「重跑一次」代替修复。
- 失败先分类，沿现有任务与守卫使用唯一重试预算；预算用尽或当前条件未变时停止重复策略并报告证据，不因换手段、新轮次或空闲重置。认证/配额和取消不靠重复请求解决。
- 不自动提交、不自动打包、不自动部署。

## 验收判据

- runner 输出项数 = 枚举到的 `.test.js` 数 + 实际执行的体检器数 + 跳过的体检器数。
- 每个非零项都有分类、证据和动作。
- 修过的项单项复跑为 0，且负对照在修复前确实失败。
- 最终全量复跑没有未解释的红。
- 报告写明：命令、退出码、未验证项（生产库 / 浏览器等）。

## 资源

- `scripts/smoke-runner.cjs`：枚举、执行、日志、汇总；**不修改客户端配置**，也不传 `fix` / `--apply`。它会在日志目录写 `summary.json` / `summary.md` 与单项日志，这些是取证产物，不等于"零写入"。
