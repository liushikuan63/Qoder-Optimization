---
name: skill-bundled-script-falsifiable-fix
description: 修已存在技能自带脚本缺陷并同步 SKILL.md 口径的取证式闭环：备份后最小 diff，只动授权范围；逐格可失败验收（夹具必红、干净对照必绿、回归不变、摘断言变异不再红、node --check 与 frontmatter 合规）实跑记退出码；并行会话改动必须并入；只改 description 时用 diff 锁定正文零变更；.bak 迁出包外。触发词：更新技能脚本、判据升级、变异验证、恒绿、备份落包内、并发改动。
---

# 技能自带脚本的取证式修复

## Overview

给已存在技能的 `scripts/` 里某个脚本升级判据（例如把「重复键」从 warn 升成 risk、把 PASS 改成 NEEDS-FIX）并同步 SKILL.md 口径时，改动本身只有一两行，风险全在副作用上：断言被改成恒绿、备份赖在交付包里、description 被顺手瘦身丢了触发线索、并发改动只标注不补回。本技能把验收固定成六格可失败判据，并规定交付形态。

## 何时用

- 升级/修正技能自带脚本里某条判据的分级或退出码语义，且要同步 SKILL.md 的说法
- 给技能脚本补断言，需要证明断言会失败而不是恒绿
- 要瘦身某技能 frontmatter 的 description，或按「只动 description」的受限口径改 frontmatter

不适用：新建技能走 `skill-creator`；纯正文文案直接改；把纪律做成 hook 本身走 `mechanize-rule-into-hook-guard`；分区型锚点断言设计走 `falsifiable-partition-assertions`；打分享包走 `update-share-package`。

## 六格验收

| 格 | 判据 | 期望 | 失败说明什么 |
|---|---|---|---|
| 1 主判据必红 | 新缺陷夹具跑被改脚本 | 退出码非 0，新文案落在 RISK 区，且旧 WARN 文案不再出现 | 改动没生效，或只改了文案没改分级 |
| 2 对照必绿 | 干净单值夹具 | 退出码 0、判定 PASS | 升级过头，把正常输入也拦了 |
| 3 回归不变 | 改动前那批已全绿的用例逐个 | 退出码与改前逐项相同 | 顺手改坏了别的分支 |
| 4 逐断言变异必不再红 | 临时副本上摘掉本条断言（`if (false)` 包住 push），对同一主判据夹具再跑 | 结果必须从红翻成绿 | 翻不红＝这条断言恒绿，第 1 格是假绿 |
| 5 stdout 零泄露 | 所有用例的输出（含 stderr）逐一比对合成口令串 | 命中数 0 | 脚本把凭据原文打印出来了 |
| 6 包完整性 | frontmatter 合规 + description 独占线索保全 + SKILL.md 内部引用文件存在 + 包内文件清单等于交付清单 + 无 TODO | 全绿 | 见下「三个坑」与「瘦身硬规则」 |

第 4 格之后必须复验**真实交付文件的 md5 与变异前相同**——变异只准发生在临时副本上。全部判据必须真实执行并记录退出码：**复验不得只靠读代码**。配比：小修复最小集＝第 1/2 格 + `node --check` + 包完整性；判据升级或判红逻辑改动必须全六格。

## 步骤

1. 来源取证：任务来自复盘/进化会话时，先用 read_chat_session 读来源会话，核实判据原文、用户纠正与已验证步骤；未读到的不臆造，工具被门禁拦就按门禁要求先出方案。
2. 读现状：通读被改脚本与 SKILL.md 相关段，确认缺陷行与要同步的口径段；比对磁盘内容与你上次读到的版本，发现被并行会话改过按坑 2 处理。
3. 备份：`node ~/.qoder/scripts/backup-file.js "<被改文件>"`。`.bak` 会落在被改文件旁边，也就是技能包内部——第 8 步收尾。
4. 最小 diff：只升级判据分级或按授权范围修改，其余逻辑一字不动；受限改动（如「只动 description」）收尾用 diff 断言锁定 name 与正文零变更，不靠自觉。
5. `node --check` 被改脚本，退出码入判据。
6. 跑六格：用本技能的执行器（见 Resources），夹具与期望写成 spec JSON。
7. 移 `.bak`：先只读列出命中清单（必须且仅是 `.bak` 结尾那几个文件，逐条点名），再移动到 `~/.qoder/tmp/skill-edit-backups/`。不用通配符、不 `rm -rf`、绝不碰本体。
8. 复验：包内只剩交付文件清单里那几项；重跑主判据与对照两格。
9. 按四段交付：**改了哪几处（文件 + 行号 + 改动）** / **每条判据的实际命令与退出码（期望 vs 实际）** / **判红用例归因** / **未验证项与原因**。

## 环境硬约束

- 沙箱 Bash 起不了子进程：真跑一律在 `mcp__node-repl__node_repl` 里 `spawnSync`。REPL 中直接写 `process` 会 ReferenceError；`process.execPath` 只在被 fork 的脚本里可用。
- `spawnSync` 必须显式传 `env: { SystemRoot, PATH }` 做隔离，别让子进程继承整份用户环境（含凭据类变量）。
- 夹具写在 `os.tmpdir()` 独立目录，跑完即删；需要 CRLF 的夹具用 `\r` 转义生成，别靠手打。
- 测试值一律用合成串（如 `Zz9-FAKE-not-a-real-pass-7788`）。禁止拿真实凭据、真实库、真实认证链路做验收。

## 三个坑（都是现场踩出来的）

1. **`.bak` 落包内**：`backup-file.js` 的产物留在技能包里，包从 3 个文件变 6 个，成了多余分发物。第 6 格的包清单断言就是为它设的；收尾逐条点名迁出到 `~/.qoder/tmp/skill-edit-backups/`。
2. **被并发改动后只标注不补回＝处置不当**：Edit 返回 `file changed since your last read` 时说明别的会话动过。只标注「有并发改动」不算处置完：必须重读实际文件，判定对方改动的有效性——对方有效改动保留，因并发覆盖而丢失的内容（典型：description 被瘦身丢掉的独占路由线索）补回；收尾断言双向成立：「我的改文在位」＋「对方改动仍在或丢失线索已补回」。改动归属与 md5 三方比对的通用配方见 `concurrent-edit-attribution-check`。
3. **`SKILL_PATH_CHANGED` 拦写**：同一文件连败 3 种不同手段（Edit、整档 Write、读全文后再 Edit 各算一种）即停手上报，如实说明停在哪一格。不得改用 shell 绕开强制权限，也不得换子代理或新会话绕行。

## description 瘦身的硬规则

瘦身前先把「只有这一家技能才提供、且决定它能不能被想起」的线索列成清单，逐条进 spec 的 `mustContain`：反直觉核心结论、锁定/失败后的硬约束、人工解除入口与覆盖面边界、零风险探针地址、触发词、以及「不用于」的让渡条目。长度预算同时设上下限并写进断言——只设上限会放行「瘦过头」，实测 842 字符超预算同样判红。改完必须自跑一条断言证明它会失败（对旧版本跑同一检查，方向要相反）。

## 多出来的红先归因自己

检查器本身算错会让被测对象假红（实例：断言关键词把「跨通道」误写成「跳通道」，现行 description 被判 RED，实际是检查器手误）。出现非预期红，先证明检查器在旧版本上按预期转红/转绿，再采信结论；不要先动被测文件。校验器自身崩溃与「判到红」分开处理。

## Resources

- `scripts/verify-skill-fix.cjs`：六格执行器。`node scripts/verify-skill-fix.cjs --spec <spec.json> [--keep]`，逐格打印 `GREEN|RED  [cell] name  detail`，末行 `SUMMARY`，全绿退出 0、有红退出 1、自身崩溃退出 2 并打印 `FATAL`（崩溃不等于判红，分开处理）。
- spec JSON 形状（示例里 `delivery.files` 用本技能自身的路径，直接改成本技能包即可）：

```json
{
  "skillDir": "C:/Users/<you>/.qoder/skills/<skill>",
  "fixtures": [{ "file": "dup-clean.yml", "content": "password: Zz9-FAKE-not-a-real-pass-7788\nother: 1\npassword: Zz9-FAKE-not-a-real-pass-7788\r\n" }],
  "cases": [
    { "cell": "main", "name": "dup-clean", "cmd": ["scripts/verify-skill-fix.cjs", "--spec", "none.json"], "expectExit": 2 },
    { "cell": "control", "name": "clean", "cmd": ["scripts/verify-skill-fix.cjs"], "expectExit": 2, "mustNotMatch": ["GREEN"] },
    { "cell": "regression", "name": "missing key", "cmd": ["scripts/verify-skill-fix.cjs", "--spec"], "expectExit": 2 }
  ],
  "mutations": [
    { "name": "摘掉零泄露断言", "target": "scripts/verify-skill-fix.cjs", "case": "dup-clean", "from": "for (const s of spec.leaks || []) {", "to": "if (false) for (const s of spec.leaks || []) {", "expectExit": 0 }
  ],
  "leaks": ["Zz9-FAKE-not-a-real-pass-7788"],
  "delivery": { "files": ["SKILL.md", "scripts/verify-skill-fix.cjs"] },
  "frontmatter": { "descMinLen": 380, "descMaxLen": 1024, "mustContain": ["六格验收", "spawnSync", "skill-edit-backups", "SKILL_PATH_CHANGED"], "mustNotContain": ["TODO"] }
}
```

`fixtures` 落到临时工作目录，`cases[].cmd` 的首项相对 `skillDir`、参数相对工作目录；`mutations` 在整包临时副本上打补丁，锚点命中数不等于 1 直接判红（防「替换串手抄失配却看起来成功」）。
