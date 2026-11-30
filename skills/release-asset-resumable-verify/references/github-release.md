# GitHub Release 资产：产品专有细节

主线流程见 [../SKILL.md](../SKILL.md)。本文件只放 GitHub 特有的事实，可随 GitHub 行为变化更新。

## 1. 资产接口（弱网唯一稳定通道）

```bash
# 列出该 tag 下的资产，取 id（同名资产重传后 id 会变）
gh api repos/<owner>/<repo>/releases/tags/<tag> --jq '.assets[] | {id,name,size,digest}'

# 按资产 id 取一段字节
gh api repos/<owner>/<repo>/releases/assets/<assetId> \
  -H 'Accept: application/octet-stream' \
  -H 'Range: bytes=<start>-<end>' \
  > chunk.bin
```

- 目标资产与 `.sha256` 校验资产都要按 id 取；校验文件通常几十到一百多字节，先取它做身份断言最便宜。
- 直连 `https://github.com/<owner>/<repo>/releases/download/<tag>/<file>` 在受限出口常见 `curl exit 7`；固定边缘 IP（`185.199.108-111.133` 一类）硬解析多数时候同样不通，只当诊断对照。
- 网页域名与 `api.github.com` 常走不同边缘，前者不通不代表后者不通。

## 2. 分片实测形态

- 2MB 分片、并发 2 是弱网下的较好起点；4 并发实测更慢。
- 降级阶梯（实测有效顺序）：4 并发 → 2 并发 + 5s×阶退避 → 单块、间隔 10s、无进展 60s、总窗口 90 分钟。
- 状态文件里存 `tag / assetId / checksumId / expectedSha / 分片表`；重跑续传不计入失败次数。

## 3. 发布门禁 `check-release` 的假红陷阱

- 在仓库工作区直接跑：`.bak`、`.qoder-work-queue.md`、临时产物会被算作 unexpected release file，实测出现过 4838 条。
- 同一脚本在干净解包目录 / 干净 dist 目录跑：0 problems（约 340 文件）。
- 这组「几千 vs 0」正好当正负对照，证明门禁在按文件集检查。

## 4. 构建脚本的 ref 约束

- 本地参照构建脚本只接受 `HEAD` / `--ref <tag>` 形式之外，**commit 只接受完整 40 位 SHA**；传 7 位短 SHA 直接 `BUILD_FAILED: ref must be HEAD, a release tag or a full commit SHA`。
- 用短 SHA 失败不要当成网络问题；先看构建日志的 `BUILD_FAILED` 原因。

## 5. 来源一致性 vs 下载复验

- 校验器要求传输来源凭证：`assetId`、`checksumId`、`expectedSha`、`method=official-gh-api-ranges`，且要与真实远端资产一致。
- 本地构建件与下载件必须分离存放、互不顶替；复制本地 ZIP 谎称「已下载」是这条链上最容易发生的自欺。

## 6. 发布通道并存时的定责

- `tag push` 触发发布失败、改用 `workflow_dispatch` 补发成功时，必须分开陈述：本地构建哈希 / 远端资产 digest / 下载件哈希，三者不可互相替代。
- 判断「远端到底是哪个版本的资产」以 release JSON 的 `digest` 与资产 `updated_at` 为准，不看本地文件时间。

## 7. Draft 生命周期：按 id 建、按 id 读回

- `GET /releases/tags/<tag>` 对 **draft 返回 404**；草稿在列表接口里是否可见取决于 token 的 viewerPermission（`GITHUB_TOKEN` 常为 null）。不要用「按 tag 查不到」判定创建失败。
- `gh release create` **不返回 release id**，后续上传/发布只能靠 tag 猜，容易拿到旧 release 或报 `invalid remote release metadata`。改为 `gh api --method POST repos/<owner>/<repo>/releases` 创建草稿（`tag_name` / `target_commitish=<commit>` / `draft=true`），从响应里取 `id`。
- 之后每一步都按 id 读回：上传资产、比较远端资产、`PATCH /releases/<id>` 设 `draft=false`，再读一次确认 `draft=false` 且有 `html_url`。
- 同一 tag 出现多个 release 时不得自动替换，直接停并报告。

## 8. 拆分资产与可复现字节

- 分区按显式白名单（本机：`mcp/offline/` 前缀为可选离线附件，其余为核心包），两包各自 `.zip` + `.sha256`；断言分区并集 == Git 树文件集、分区互不重叠、每个 ZIP 成员清单 == 对应白名单。
- gzip 头第 9 字节是 OS 字段（Windows=10 / Unix=3），不固定会导致 Windows 与 Linux 构建摘要不同。归档写出端固定为同一值，校验端也断言该字节；成员内容哈希保持逐项校验。
- 发布脚本用 `build.json` 的 `artifacts[]`（name / sha256 / size / files）驱动上传；资产清单必须恰好等于白名单里的两类，名字不符直接拒绝。

## 9. tag push 失败后的补发

- tag push 触发的 workflow 失败时，用 `workflow_dispatch` 并在输入里指定**已存在的 tag**；工作流只读取该 tag，不移动、不重建。
- 补发成功后仍按 §5 分开陈述：本地构建哈希 / 远端资产 digest / 下载件哈希。
- 下载复验的隔离 HOME 不要放在 `/tmp` 一类临时根：本机 `edit-guard` 对临时路径有豁免，会产出多条假红；用非临时盘（如 `D:/Temp`）。