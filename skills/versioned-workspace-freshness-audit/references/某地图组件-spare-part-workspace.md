# 实例：备件前端「功能不存在」误判与恢复（2026-10-30）

## 现场

- 版本库：内网 SVN，前端 umi4 产物部署到 nginx 静态目录，目录旁有多份 `front.bak-*` / `front-<date>` 备份。
- 本地工作副本 Revision `r41423`，远端 HEAD `r41434`。
- 任务：把备件出入库界面接入新接口。

## 发生了什么

1. 基于 r41423 的旧副本，本地 grep 不到 `deviceSparePart` 组件与挂载，于是向同事报告两个"缺陷"：备件前端不存在、`ArchiveModal` 零挂载。
2. 同事侧核验：线上部署包 grep 到 `deviceSparePart` 命中；`svn status -u` 显示本地落后 11 个 revision。
3. `svn update` 到 r41434 后，备件相关代码本来就在 HEAD 里——两个"缺陷"全部作废。
4. 随后提交又被拒 `E155011: is out of date`（同事在 r41436~r41438 改了同一条备件链路）。
5. `svn update` 后靠 `G` 标记与逐个 grep（import、路由挂载、回显字段）确认自己的改动都存活；发现已构建的 dist 早于合并时间，重新构建后才发布。

## 可直接复用的命令

```bash
# 本地是否落后
svn info | grep Revision
svn status -u | grep -c '^\s*\*'

# 线上产物是否存在该功能（不依赖本地副本）
grep -n "root\s" /etc/nginx/conf.d/*.conf          # 找现役 root
grep -rl "deviceSparePart" <root>/ | head

# update 前置与执行
svn status | grep -v '^?'
svn update --accept postpone

# update 后同一判据必须变化
grep -rn "deviceSparePart" <src>/ | wc -l

# 提交被拒后的恢复
svn status | grep '^G'
grep -rn "本轮新增的 import / 挂载符号" <src>/
svn log -l 5 -v
svn commit <显式路径清单> -m "<按仓库惯例>"
```

## 两个坑的现场形态

| 坑 | 当时表现 |
|---|---|
| `grep ... \| head -3` | 管道关闭导致退出码非零，被当成"没有命中"，进一步强化了"组件不存在"的错误结论 |
| 多份 `front.bak-*` | 备份目录里也有该组件，若按目录名或最新 mtime 挑"现役"，会把备份误当线上现状；正确做法是 nginx `root` + `index.html` 的 hash |

## 结论

诊断对错首先取决于"你看的是不是现役代码"。任何"不存在"结论，都应在 `svn status -u` 无 `*` 且线上产物交叉验证之后才成立。
