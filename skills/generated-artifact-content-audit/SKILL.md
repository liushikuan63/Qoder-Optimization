---
name: generated-artifact-content-audit
description: "结构校验全绿后，对生成型分发产物（分享包、清单、目录、文档）做内容层审计：空条目空章节、虚构安装命令、手工快照与生成物重复、计数自相矛盾、声称接线与实际配置不符、悬空文件名、CRLF frontmatter 被解析成空；缺陷修在生成器真源再重生成重打包，成品不携带 .bak，负对照用单点变异。触发词：内容审计、结构校验全绿还有错、空条目、虚构安装命令、npx skills add、计数打架、手工菜单过期、悬空引用、frontmatter 解析成空、生成器回灌。"
---

# 生成型分发产物的内容层审计

结构校验（条目数、格式、签名）全绿 ≠ 内容无冲突。本流程查「生成器把错误内容生成进成品」的七类缺陷。

## §0 前提

结构校验（如 check-share-docs / verify-share-package 全 exit=0）先行；本流程是**内容层**补充，不改版本号、不动打包参数。

## §1 七类缺陷（全部实证逃过结构校验）

| # | 缺陷 | 实例 |
|---|---|---|
| 1 | 空条目/空章节 | 清单 7 条「—— 」空条目；0 条目章节仍输出标题与警示语 |
| 2 | 虚构安装命令 | 无市场元数据的技能被塞进 `npx skills add '<owner/repo>@…'` 分支，编出不存在的仓库 |
| 3 | 手工快照与生成物重复 | 根目录 101 条手工菜单里 30 条文件名已不存在，且与 tar 内自动生成版重复 |
| 4 | 数字自相矛盾 | 同一文档两处技能计数 124/26+98 与 128/27+101 打架 |
| 5 | 接线声称不实 | hooks 模板自称与本机一致，实际缺三处接线 |
| 6 | 悬空文件名 | rules/doc-system.md、rules/rule-enforcement.md 改名后引用悬空 |
| 7 | 解析成空 | 生成器 frontmatter 正则只认 LF，CRLF 技能描述被解析成空字符串 |

## §2 交叉核对脚本化

- 清单条目 vs 实际文件（`existsSync` 逐条断言）
- 手工菜单 vs tar 内容（重名/过期/缺失）
- 文档计数 vs 磁盘实测（按技能/规则/命令分档计）
- 接线声称 vs settings.json 实测（事件×命令集合比对）
- 文档引用路径逐个存在性核查

## §3 修生成器，不修成品

- 缺陷修在生成器真源（实例：pack-share-extras.js 的 frontmatter 正则只认 LF；install 分支与自己注释矛盾），改完按 extras→folder→check→verify→sha256 全链重跑——只改成品，下次打包会回灌。
- 工具坑：huge-output-guard 拦含反引号的内联 `node -e`，脚本写到 D 盘临时 `.cjs` 再执行；verify-share-package 第二参数传「只含一个暂存子目录的父目录」。

## §4 成品卫生与负对照

- 成品不携带 `.bak`：backup-file.js 会把备份留在包目录，而 pack 无 SKIP_PAT 过滤——重打前清点包内 `.bak` 并移出。
- 负对照用**单点变异**（故意造一类缺陷，看审计能否判红），不用跑旧备份。

## 相关

- `share-package-rebuild-triage`：重打异常分诊（结构/流程层）；`update-share-package`：正常重打流程。
- `skill-reference-integrity-audit`：技能/文档悬空引用的归属与修复决策。
- `verify-before-claim`：断言可失败纪律。
