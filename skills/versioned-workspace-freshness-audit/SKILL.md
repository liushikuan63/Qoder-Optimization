---
name: versioned-workspace-freshness-audit
description: "诊断「功能/组件不存在」或发布前，先证明版本库工作副本不落后于 HEAD（svn info、svn status -u、git fetch+status -sb），否则旧代码会造出假缺陷。含线上产物 grep 交叉验证、update 后同一 grep 命中数必须变化（0→N）、out of date 提交被拒的恢复链（update→断言改动存活→重建产物→显式路径提交）、grep|head 截断误判零引用、备份目录按 nginx root+hash 判现役。触发词：本地副本落后、svn update、svn status -u、提交被拒、功能不存在误判、零引用、工作副本新鲜度。"
---

# 版本库工作副本新鲜度：诊断前必证、发布前必核

## 核心认识

**「我在本地没找到」不等于「功能不存在」**——本地工作副本可能停在几天前的 Revision，而目标代码已经合入 HEAD。基于旧副本得出的"缺陷"一旦外发给同事或用户，代价是被证伪后整段结论作废。

三条可失败的判据：

1. 本地 WC Revision < 远端 HEAD ⇒ 任何"存在性"结论都无效，必须先 update。
2. update 前后对同一目标跑同一条 grep，**命中数必须变化**（0 → N 才算落后；两边都 0 或都是 N，说明不落后或目标确实不在）。
3. 部署产物 / 构建产物必须晚于最后一次 update / 合并，否则测的是旧代码。

## 适用与边界

- 适用：SVN / git 工作副本上排查"功能缺失、组件没挂载、接口没有"；提交被拒 `out of date` 后的恢复；发布前核对产物新旧。
- 不适用：无版本控制目录的改动归属判定（用 `concurrent-edit-attribution-check`）；部署后浏览器是否加载新版（用 `frontend-hash-deploy-verify` / `user-side-deploy-verify`）；多 schema 表路由（用 `multischema-data-routing-recovery`）。

## 第 1 步：诊断前先证明副本新鲜（30 秒）

```bash
# SVN
svn info                                  # 记 Revision
svn status -u | grep -c '^\s*\*'          # 待更新文件数；* = 远端比自己新
svn status -u | grep '^\s*\*' | head -20  # 列出具体文件

# git
git fetch --quiet && git status -sb       # ahead/behind
git rev-parse HEAD && git rev-parse @{u}  # 本地 vs 远端提交
```

判定：

| 现象 | 结论 |
|---|---|
| Revision == HEAD、`status -u` 无 `*` | 副本新鲜，可继续诊断 |
| 落后 N 个 revision | **先 update，禁止下结论** |
| 本地文件标记 `?`（未纳入版本控制） | 该文件"仓库里没有"，不等于功能缺失，需确认它是否本应提交 |
| `G` / `C` 标记 | 合并过 / 有冲突，先处理冲突再谈结论 |

update 前置检查（避免冲掉自己的改动）：

```bash
svn status | grep -v '^?'        # 必须为空或仅本轮已知改动
svn update --accept postpone     # 冲突不自动吞掉
```

## 第 2 步：用线上产物交叉验证（本地与线上可能同时旧）

线上包是最强证据，且不受本地副本影响：

```bash
# 1. 找线上部署目录：nginx root（不要凭目录名猜 front / front.bak-*）
grep -n "root\s" /etc/nginx/conf.d/*.conf
# 2. 在线上入口 HTML 取真实资源 href
grep -oE '[^"]+\.(js|css)' <root>/index.html | head
# 3. grep 目标功能的特征串（新接口路径、新组件名、新 i18n key）
grep -rl "deviceSparePart" <root>/ | head
```

- 多份备份目录（`front.bak-*`、`front-<date>`）并存时，**现役 = nginx root 指向的目录 + entry HTML 的 hash**，按目录名或 mtime 猜会判错。
- 线上产物里命中目标特征串 ⇒ 功能已上线，本地"看不到"只能是副本旧。

## 第 3 步：update 后重跑同一判据

```bash
grep -rn "目标符号" <源码目录> | wc -l    # 与 update 前对比
```

- 可失败验收：update 前 0、update 后 N（N>0）才算完成验证；若仍是 0，说明确实不存在，此时结论才可外发。
- 顺带确认特征串位置符合预期（组件挂载点、路由注册、接口定义），而不是只命中注释或类型声明。

## 第 4 步：提交被拒 `out of date` 的恢复链

SVN 的 `E155011` / git 的 `rejected (non-fast-forward)` 都是"有人先提交了"：

1. `svn update`（或 `git pull --rebase`），不要 `--force` / 强推。
2. 扫描合并标记：`svn status | grep '^G'`、`grep -rn '^<<<<<<<' .`。
3. **断言自己的改动都还在**：逐个 grep 本轮引入的符号（import、挂载、接口定义、i18n key），命中数为 0 就停下查是谁覆盖了。
4. `svn log -l 5 -v` 看对方是否动了同一功能：动了同一链路 ⇒ 先对齐语义（字段/状态机/接口签名），再重提。
5. 用**显式路径**提交，禁止 `svn commit` 全量；`git` 侧 `git add <明确路径>`。

## 第 5 步：发布前核对产物晚于合并

- 构建产物时间 < 最后一次 update / merge 时间 ⇒ 产物里没有合并后的代码，**必须重建再发布**。
- 判据：产物内 grep 本轮新增的标识符或 hash 变化；只看构建退出码 0 不算。
- 部署侧取证见 `frontend-hash-deploy-verify`（hash 包）与 `dual-track-server-deploy-verify`（服务端产物）。

## 两个实测坑

| 坑 | 现象 | 正确做法 |
|---|---|---|
| `grep ... \| head -N` | 管道提前关闭导致 grep 非零退出 / 输出被截断，被误读成"零引用" | 用 `grep -c` 取计数，或重定向到文件再 `wc -l`；退出码单独取 |
| 多份 `front.bak-*` / `front-<date>` | 按目录名或最新 mtime 选"现役"选错，结论作废 | 以 nginx `root` + `index.html` 引用的 hash 为准 |

## 验收清单

- [ ] `svn info` / git 远端对比已记录，落后项已 update。
- [ ] update 前后同一 grep 的命中数有变化（或已证明本来就不落后）。
- [ ] 线上产物特征串取证完成，现役目录由 nginx root 确认。
- [ ] 提交恢复链中已断言自己的改动全部存活。
- [ ] 发布产物构建时间晚于最后一次合并；产物内能 grep 到本轮新增标识符。

## 实例

- 备件前端误判与恢复全过程：[references/某地图组件-spare-part-workspace.md](references/某地图组件-spare-part-workspace.md)
