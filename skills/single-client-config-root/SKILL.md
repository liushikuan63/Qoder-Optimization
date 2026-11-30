---
name: single-client-config-root
description: 只装一个客户端（.qoder 或 .qoder-cn）的机器上，状态/台账/索引/安装落点不得凭空创建另一侧目录：先实测 HOME 哪侧有实体标记，统一走共享解析器（clientRoot+counterpart，另一侧返回 null，QODER_HOME 可覆盖）；junction 下 __dirname 会 realpath 到实体侧，判侧用 argv[1]；批量替换带命中数断言；单端沙箱+变异负对照；同步脚本单端双向退 0。触发词：单端安装、只装 CN、配置根判侧、QODER_HOME、junction realpath。
---

# 单端安装的配置根判侧（不凭空创建另一侧）

## §0 问题形态

工具链 30+ 处把状态/台账/索引/安装落点硬编码到 `~/.qoder`；CN-only 机器跑一次 hook 就会长出另一侧目录。用户追问「会不会强制创建」「找到实际配置目录，不要猜」后固化的流程。

## §1 判侧三规（都被实测推翻过想当然）

1. **以 HOME 下实际存在的一侧为准**：`.qoder` / `.qoder-cn` 必须有实体标记（settings.json、AGENTS.md 等）才算装了；空目录（如 `.qoder-cli`）不算。
2. **`__dirname` 不能用于判侧**：`~/.qoder-cn/scripts` 若是指向 `~/.qoder/scripts` 的 junction，被 require 的模块 `__dirname` 会被 realpath 成实体侧；`argv[1]` 才保留调用侧——判侧一律用 HOME 实测，另支持 `QODER_HOME` 覆盖便于测试。
3. **缺失的一侧一律不 mkdir**：同步类脚本发现单端时只报「单端模式」并双向退 0，保留测试断言依赖的文案片段。

## §2 共享解析器

新增 `client-root.js`：导出 `clientRoot`（实测存在侧）与 `counterpart`（另一侧不存在返回 null）；状态/台账/索引/安装落点全部改走解析器，不允许散落硬编码。

## §3 批量改造带断言

用转换脚本批量替换（每处硬编码 → `clientRoot` 派生路径），**每个锚点必须恰好命中一次**、命中数写进断言；改完跑全量语法检查。批量替换纪律见 `structured-edit-safety`。

## §4 单端沙箱验收

- 沙箱 HOME **只放一侧**、按真实安装形态铺目录（缺 memory 子目录曾把 sync-memory 误判成异常），跑真实命令：pkg-catalog register、tier-skills、rules-reminder、disk-sweeper、两个同步脚本。
- 断言：命令全部正常退出 0，且另一侧目录**不存在**（存在即红）。

## §5 单点变异负对照

把解析器改回一处硬编码（如 `QODER = CLIENT_ROOT` 换回 `path.join(HOME, '.qoder')`）重跑沙箱：**必须真的长出另一侧目录**（断言判红）。长不出来说明断言无区分力。

## 相关

- `disk-junction-migration`：C 盘腾空间与 junction 搬迁（迁移是另一件事）。
- `share-package-rebuild-triage`：分享包不强制创建另一侧的验收落点。
- `verify-before-claim`：负对照与可失败判据纪律。
