---
name: offline-install-kit
description: 面向离线/网络受限用户的依赖安装套件范式：把官方资产（二进制 zip、npm tgz）连同 SHA256SUMS 与 LICENSE 打进包，安装器询问「包内离线版/联网最新版/跳过/仅注册已装」，校验哈希后解压并实测版本，可选开机自启，幂等合并配置且改前备份、不写凭据。触发词：离线安装、离线包、内网安装、安装套件、SHA256 校验、交互安装、settings.json 合并、二进制敏感词误报。
---

# 可离线分发的安装套件

## 什么时候用

- 要把某个工具 / MCP / 依赖发给同事，对方**可能没有外网**。
- 只给「官方下载地址 + 安装步骤」不够：用户需要被**主动询问**装不装、用离线还是最新。
- 需要可回滚、可重复执行、不污染配置。

## 套件结构

```
kit/
  install.cmd            # ASCII + CRLF，只做 Node 检测与转调
  install.cjs            # 交互与安装逻辑
  offline/
    <asset>-<version>-windows-x86_64.zip
    SHA256SUMS
    LICENSE-<name>.txt
    README-offline.md
```

- 二进制只收**官方 release 资产**，附官方校验和与 LICENSE（MIT/Apache 等允许再分发；先看许可）。
- 不打包凭据、连接串、机器标识。

## 交互设计（必须主动问）

```
是否安装 / 修复 X？
  1) 用包内离线版本（<版本>，无需联网）
  2) 联网下载最新版（GitHub 不通时会失败）
  3) 跳过（不安装、不注册）
  4) 仅注册已安装的版本
```

- 装完再单独问：是否设置开机自启（默认 N）、是否接线配套守卫。
- 对「无需安装、只加一条 HTTP 配置」的项（如 context7）也问一句，别静默改配置。
- 无控制台 / 自动化：提供 `--yes` + 显式选项（如 `--x offline --y skip`），不要让自动化卡在交互。

## 安装流程

1. **检测**：包内版本、已安装版本、依赖可用性。
2. **校验**：解压前比对 `SHA256SUMS`，不通过就中止（不要「先装再说」）。
3. **释放**：解压到临时目录 → 复制到目标目录 → 实测 `--version`。
4. **配置**：幂等合并（已存在不覆盖）→ 改前备份 `settings.json` → 原子写入。
5. **可选**：开机自启（启动文件夹 VBS，需明确同意）、配套守卫接线。
6. **验证提示**：重开会话、列出工具名、跑一条只读查询。

## 联网路径

- `api.github.com/repos/<owner>/<repo>/releases/latest` 取资产，匹配 `<name>-*-windows-x86_64.zip` 与 `SHA256SUMS`。
- 下载要处理 3xx 重定向；下载后同样校验哈希，再走同一套释放流程。
- 失败时明确告知「可改用 `--x offline`」，不要静默回退。

## 常见坑（全部实测）

| 坑 | 处理 |
|---|---|
| `await rl.question(...)` 得到 `"undefined"` | 用的是回调版 `readline`；必须自己包 Promise（或改用 `readline/promises`） |
| 用户输入进 `execSync` 字符串 | shell 注入面；用固定参数 + argv 数组，或先严格校验 |
| `tar -C D:\...` 报 `Cannot connect to D:` | Windows tar 把盘符当远程主机；加 `--force-local` 或用 MSYS 路径 |
| 二进制 zip 被敏感词扫描判红 | 随机字节会撞 `169`/`approvalsys`；对 `zip/tgz/exe/dll/node/图片` 豁免扩展名，内容交给 SHA256 |
| 选「跳过」仍注册了已装版本 | 注册分支要加 `choice !== 'skip'` 判断 |
| npm `shell:true` 触发 DEP0190 噪声 | 参数固定时可 `process.noDeprecation = true`，或接受提示 |
| `.cmd` 在 cmd 里行为异常 | 纯 ASCII + CRLF；中文放 `.cjs`（UTF-8） |
| 自动开通自启 | 必须单独询问，默认 N |
| 离线 npm tgz 装不上 | tgz 只含包本体，依赖仍需网络/缓存；不要宣称「完全离线」 |

## 可失败验收

1. `--dry-run` 前后对配置文件取 md5，必须不变。
2. 沙箱安装到临时目录：哈希通过、释放成功、`--version` 与包内版本一致。
3. 二次运行：输出「已安装同版本，跳过」，配置无变更、无新增备份。
4. 哈希负对照：改一个字节的副本必须被拒绝。
5. 交互路径：用带间隔的输入模拟真人（管道一次性灌入会在提问注册前被丢弃）。
6. 打包后：文档 / 哈希 / 漂移三道检查全绿。

## 相关

- 分享包升版与打包：`update-share-package`
- cua-driver 专项（本地资产升级）：`cua-driver-local-asset-upgrade`
- `.cmd` 编辑与验收：`verify-windows-cmd-tool`
