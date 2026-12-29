# SVN + Windows/Git Bash 操作参考

## 状态与差异

- 看两边工作区：`svn info`、`svn status -u`；机器解析用 `svn status --xml`，区分 `wc-status` 的 `item`（modified / added / unversioned / conflicted）与是否为目录。
- 统计要按 XML 条目计数并分类，不按文本行数猜文件数；一条状态记录可能对应目录而非文件。
- 提交前 `svn diff` / `svn diff --summarize` 列显式路径；只 `svn commit <file1> <file2> <dir>`，不用通配或整目录。
- 换行符：Windows 上 `.bat`/脚本与文本补丁可能出现 CRLF 转换，比较字节哈希，不凭文本编辑器的行尾显示判断一致。

## 补丁预演

- 优先 `svn patch --dry-run <patch>` 看命中文件清单，再实际应用；记录前/后文件哈希与命中摘要。
- 验证正向、逆向（`--reverse-diff`）与重复应用的行为，确认不会重复改动。
- 共同修改的文件做三方合并（比较基线、上游新增、本地修复），保留上游功能，不用旧副本整文件覆盖。

## 指定修订干净导出

- 导出干净源码：`svn export <repo-url>@<rev> <export-dir>`（URL 后加 `@rev` 固定修订），不动原工作副本，也避免带出他人未提交改动。
- 复用依赖：在导出目录用 `cmd /c mklink /J node_modules <原依赖目录>` 建 junction；清理时用 `cmd /c rmdir node_modules` 解除链接（Git Bash 的 `rm -rf` 会穿透链接删除真源）。
- 构建环境：`MSYS_NO_PATHCONV=1 VITE_BASE=/ npm run build`（按项目实际构建器与 base 配置调整），避免 Git Bash 路径转换和子路径前缀污染。
- 产物核对：入口 HTML 引用的入口脚本为 `/assets/index-<hash>.js` 一类预期路径，不含旧子路径前缀；核对本轮 hash 已变化。

## 部署验收

- 部署脚本建议流程：staging 校验 → 备份现役 → 原子切换 → HTTP 检查（真实入口 200 且含预期资源，另取不存在路径做 404 负对照）。
- 浏览器截图：某无头浏览器（如 Edge headless）出现 0 字节截图时换另一内核（如 Chrome headless），不要据此判页面失败。
- 部署前确认目标目录属于本次项目，不覆盖无关站点。

## 提交与回读

- 中文提交说明走 UTF-8 文件：`svn commit -F <msg.txt> --encoding UTF-8 <paths>`，避免命令行参数在 GBK locale 下损坏字符。
- 提交前若工作副本混有他人未提交行，暂存/剔除这些行后再提交，提交后恢复其本地改动并核对仍在。
- 提交后回读：`svn log -l 1 -v <repo-or-wc>` 核对修订号、提交说明与文件集合；`svn status` 确认无残留 staged 修改。

## 安全

- 凭据只放本机凭据文件；命令、日志与文档中不写密码、令牌或内网地址。
- 修改已有文件前先备份（`backup-file.js`），删除只用精确路径。
