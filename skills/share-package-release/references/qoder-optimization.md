# Qoder-Optimization 包专用细节

> 只放本仓库的路径、脚本名与门禁清单；通用顺序见 SKILL.md。

## 仓库与产物

- 仓库：`<repo-root>`（本仓库的本地 checkout，默认分支 `main`，发布 tag `vX.Y.Z`）。
- 正式 ZIP 顶层 = `Qoder-Optimization-X.Y.Z`（无空格）；`VERSION` 第一行 `vX.Y.Z`、第二行 `YYYY-MM-DD`。
- 从 v0.4.6 起，主版本提供完整版、规则版、MCP 离线包、设计素材包、固定来源的 OCR 包和发布证据 JSON。每份文件附独立 `.sha256`，共 12 个资产。核验历史版本时按对应版本的发布清单核对。
- `build.json` 列出从 Git 构建的四个 ZIP。完整版、MCP 离线包和设计素材包按路径分开，合并后逐文件核对清单。单独解压 `-rules.zip`，核对独立目录、成员哈希和 `edition.json`，确认整套安装且包里没有领域插件。另按发布证据核对 OCR 包来源、字节数和 SHA-256。

## 单独发布一个领域插件

- 在 `plugins/domains.json` 只提升变更插件的版本。运行 `node .github/check-plugin.js --plugin=qo-api --out <新目录>` 校验本次 ZIP 和校验文件。手动运行 Single plugin 工作流也会提供这两个文件供验收。
- 核对入口、版本和安装结果后，按授权推送形如 `plugin-qo-api-v0.4.6` 的标签。工作流核对标签版本与提交并单独发布，保留主版本的 Latest 标记。入口有增减或改名时，随新版完整版迁移。

## 生成与门禁脚本

| 脚本 | 作用 | 关键坑 |
|---|---|---|
| `scripts/pack-share-extras.cjs` | 从公开仓库生成目录、清单、版本、安装文档与工具归档，不读取 HOME | 用 `--version X.Y.Z --date YYYY-MM-DD` 先预演、备份再 `--apply`；不要先手改 VERSION，否则生成器不能识别升版并插入新下载行；用 `--check` 验零漂移 |
| `scripts/pack-share-docs.cjs` | 按专门授权从本机配置导出规则文档的旧工具 | 不是公开源发布门禁；普通发布不运行，避免把私有配置导入仓库或覆盖公开仓库已审定的规则正文 |
| `.github/check-release.js` | 版本、公开文件、目录/依赖、工具归档及中英文文档一致性门禁 | 检查的是本次公开文件集；包/提交导出副本中运行，避免把工作目录的未纳管备份当发行成员 |
| `.github/build-release.js` | 从指定不可变 Git 提交构建发布目录 | 输出目录必须全新且在仓库外；只导出已提交批准文件，未提交内容不会入包，先冻结要发布的提交 |
| `.github/verify-delivery.js` | 分发校验 | 传 `build.json` 路径 + 目录，不是只传目录 |
| `.github/run-tests.js` | 全量隔离回归 | 先装 office-docs 与 convention-runtime 的锁依赖 |

维护入口：`node scripts/pack-share-extras.cjs . --version X.Y.Z --date YYYY-MM-DD` 预演，核对范围并备份后加 `--apply`，随后 `node scripts/pack-share-extras.cjs . --check`。规则文档正文由仓库维护，元数据同步只更新版本和统计，不重建这些已审定正文。

## 发布与补救

- 升版前填写 CHANGELOG 当版的中文摘要和 English Summary。生成器取各自首条写入 README 下载表。用 `node .github/publish-release.js --create-tag vX.Y.Z HEAD` 从已验证提交生成带中文摘要的附注标签。
- 推 main 与 tag 后，`.github/workflows/release.yml` 触发，tag 与 main 两条 CI 都要 success。
- `publish` 报 `invalid remote release metadata` 时：
  `gh workflow run release.yml -R liushikuan63/Qoder-Optimization -f tag=vX.Y.Z`
  这是校验并完成既有 tag 的通道，**不要移动 tag**。
- 仓库外下载：`gh release download vX.Y.Z -R liushikuan63/Qoder-Optimization ...`。
- 将全部资产下载到独立空目录，在标签对应的源码仓库执行 `node .github/release-evidence.js verify <下载目录>`，再用 `node .github/verify-delivery.js <本地构建目录>/build.json <下载目录>` 对照本地构建。

## 隔离消费者探针的 Windows 坑

- 隔离 HOME 放 `<data-root>/…`（非系统盘的用户数据目录），不要放 `/tmp`（沙箱豁免会让探针失去隔离意义）。
- `npm ci --prefix` 经 `cmd.exe` 会保留字面引号并报 `EUSAGE`；用 `process.execPath` 直调 `npm-cli.js`，参数用数组。
- 5 字符短回复曾绕过 stop-gate 的 `noText<8` 门槛；消费者夹具必须覆盖短回复、空输出与失败路径。
- 解压 zip 后先对齐顶层目录再做 `diff -r`，否则整树误报。

## 历史证据

- 0.0.3：README 漂移 + 草稿回读竞态，两次红都不是环境问题。
- 0.0.6：脏工作树误报，改为先提交再 `build-release`。
- 0.0.8：主 zip 358 + offline 6 = 364；四资产逐字节一致。
- 0.0.10 / 0.0.11：隔离消费者探针抓到短回复缺陷；全量审查后按证据层级汇报。
