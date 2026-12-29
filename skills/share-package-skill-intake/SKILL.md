---
name: share-package-skill-intake
description: "分享包新增技能到现役稳定触发的端到端流程（不含发版打包）：入包前脱敏与 description/触发词约束，补 capability-advisor 祈使句正负样本与相邻技能不抢占，重建 catalog/manifest/文档计数，跑契约门并按 diff 交集归因 RED_NEW，用基线/新包三路安装器 dry-run、baseReady 解封、--install 单条部署，核对字节、索引、skill-load 首位、hook 注入与哈希；含 git 502 只读复核与增量 catalog 部署。触发：分享包新增技能、技能入包、稳定触发、三路部署、增量部署、baseReady。"
---

# 分享包技能入包与现役增量部署

## 适用与边界

- 适用：在 Qoder-Optimization 分享包里新增一个技能，或把新增/变更条目增量部署到现役客户端，并要求稳定触发。
- 不适用：完整发版打包与 Release（`share-package-release`）；入站包合并（`merge-inbound-qoder-package`）；单纯技能编写（`skill-authoring-closure`）。
- 原则：不升版也可以入包；现役 catalog 指针、CN 侧既有漂移、并行会话改动都不动。

## 0. 入包前

- 技能已在本地完成：description ≤300（包侧硬限）、正文 ≤500 行、references 按需、`carrier-preflight --package` PASS。
- 脱敏：无机器路径、账号、内网地址、凭据；敏感扫描 0 硬 / 0 软。
- 复制到 `skills/<name>/`；不复制 `.bak`、临时脚本、缓存。

## 1. 触发验收（最容易漏）

- 用 capability-advisor 做人工路由：正例覆盖通用问法与产品问法。
- 样本必须是祈使句（“帮我…”“排查…”）；“要不要/是否/讨论”会被 advisor 抑制，不能当失败。
- 负例覆盖相邻技能：相近主题的既有技能不能被新技能抢走；新技能也不能抢既有技能首位。
- 现役三层触发：`skill-load` 首位、advisor 路由、真实 hook/AGENTS 注入各验一次。
- 记录命令、原始输出、命中名次；失败先补 description 的独占线索，不刷整句关键词。

## 2. 元数据重建

```bash
node ./scripts/pack-share-extras.cjs . --version <当前版本> --apply
node ./scripts/pack-share-extras.cjs . --check          # changed=0
node ./scripts/carrier-contract-gate.cjs                 # GREEN，硬违约 0
```

- 同步手写推荐清单与分组计数；catalog、manifest、README、INDEX、SKILLS-清单以生成物为准。
- 需要跑全量套件时先记基线；RED_NEW 只认与本次 diff 交集内的失败，未改动文件的既有红单独列。

## 3. 构建基线/新包

```bash
node .github/build-release.js <tag> <新输出目录> <40位提交SHA>
```

- Windows 产物目录改名 EPERM：换一个全新的输出目录重试，不要杀进程或改权限。
- `--previous-catalog` 必须指向含源文件的上一版包目录，不能只给孤立 catalog。
- 新包与仓库 catalog 的条目/字节要一致；构建失败不进入部署。

## 4. 三路部署

1. 用仓库 catalog（与构建包字节一致）作 `--catalog`，上一版包目录作 `--previous-catalog`。
2. 先 `dry-run`；`baseReady=false` 时 diff 现役/基线/新包，只更新已证更旧的 base 文件，先备份。
3. 单技能用 `--skills-scope base --install skill:<id> --yes`；不要用新包 catalog 改写现役 `share-package.json` 指针。
4. 保留 CN 侧既有漂移与并行会话改动；不整包覆盖。
5. 部署后核对：落位文件字节、实体侧索引重建、`skill-load` 首位、advisor 正负例、真实 hook 注入、settings/activation 哈希、AGENTS 双写一致。
6. 增量部署：按基线/新包 catalog 比对，只装指定条目；验证同上。

## 5. git 502 时的只读复核

- 用 `gh api repos/<owner>/<repo>/commits/main` 读远端 main；`git fetch/push` 有限重试。
- 不擅自改持久 git 配置、不起代理、不 force push；需要代理兜底时单独取得本轮授权。

## 6. 证据与清理

- 临时证据用 `tmp-round-scan --mark-evidence --only <精确路径>`，避免被当垃圾清掉。
- 不删除回滚点；清理范围按当轮约束和用户选择执行。

## 7. 汇报

- 包内技能数/条目数、触发样本与名次、部署条目与落位哈希、未验证项、git 状态。
- 明确区分「包内已改 / 现役已部署 / 未部署 / 用户拒绝」。

## 8. 参考

- `references/qoder-share-package.md`：Qoder-Optimization 的命令、字段与已知坑。
