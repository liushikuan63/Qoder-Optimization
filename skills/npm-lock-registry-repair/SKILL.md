---
name: npm-lock-registry-repair
description: npm ci 因 package-lock 的 resolved 指向内网 Nexus 而 502/404：区分 502（私服不可达）与 404（只换主机名、路径前缀仍在），备份后整体改写内网前缀为公网源，临时替换执行 npm ci，装完还原并 cmp 校验；含 replace-registry-host 不够、旧 webpack/Node24 legacy-provider、BUILD_EXIT 判据。触发词：npm ci 502、npm ci 404、lock 内网源、Nexus、package-lock resolved、replace-registry-host、锁文件还原。
---

# npm 锁文件内网源修复

## 适用

- `npm ci` 因 `package-lock.json` 的 `resolved` 指向内网 Nexus/私服而 502 或 404。
- 不适用于：正常公网源安装、无 lock 的 `npm install`、包版本冲突本身。

## 0. 先定性

- 502：私服不可达/网关错误；404：通常只换了主机名，路径里仍带内网仓库前缀。
- 检查 lock 里的 `resolved` 字段、`npm config get registry`、`replace-registry-host`。
- `replace-registry-host=always` **只换主机名**，不会去掉 `/repository/<repo>/` 之类的路径段，仍会 404。

## 1. 备份与基线

- 备份 `package-lock.json`，记录 sha256 或 `cmp` 基线。
- 统计内网前缀出现次数（例如 6 条 URL），写进操作记录。

## 2. 整体改写前缀（副本）

- 用 Node 脚本读取 lock，把内网仓库前缀整体替换为公网 registry 前缀；保留版本号、包名与文件名。
- 只改前缀，不动 `integrity`；npm ci 仍会用完整性校验。
- 断言替换次数等于基线计数；为 0 或数量不符就停。

参考脚本形态见 `references/npm-lock-rewrite.md`。

## 3. 临时替换并安装

1. 把改写后的 lock 临时替换到项目。
2. 用公网 registry 执行 `npm ci`：
   - 旧工具链（如 webpack3 + Node 24）加 `NODE_OPTIONS=--openssl-legacy-provider`；
   - 必要时 `--legacy-peer-deps --ignore-scripts`，并记录原因。
3. 捕获真实退出码（`echo EXIT=$?` 或写日志后读）；管道会吞退出码，不要只看截断日志。
4. 构建/安装耗时可能很长，不要误判为中断；确认 BUILD_EXIT 已写入日志再判成败。

## 4. 无条件还原

- 无论成功失败，装完立即用备份还原原 lock。
- `cmp` 或 sha256 断言与备份逐字节一致；`git diff -- package-lock.json` 必须为空。
- 检查没有残留临时文件。

## 5. 复验

- 关键包就位（如 webpack 目录存在、版本正确）。
- 包目录数量与预期一致。
- 构建/启动走通；记录真实退出码。
- 负对照：用原 lock 重试应仍失败（或说明私服已恢复）；缺包场景应失败。

## 常见坑

| 现象 | 原因 / 处理 |
|---|---|
| 502 | 私服不可达；先确认网络/凭据，再走改写 |
| 404 但主机已改 | 路径前缀仍在；整体改写前缀 |
| 改了 lock 忘了还原 | 装完无条件还原并 cmp |
| 退出码看似 0 | 管道吞码；落日志后读真实 EXIT |
| 旧工具链构建报 openssl | Node 24 + webpack3；加 legacy provider |
| 构建很久以为中断 | 全量构建耗时长；等 BUILD_EXIT |
| 只改 registry 配置 | lock 里的 resolved 仍指内网；必须改 lock |

## 安全边界

- 不改内网仓库本身；不把内网地址、账号、token 写入技能、日志或汇报。
- 临时 lock 用完必须还原；工作区保持无残留 diff。