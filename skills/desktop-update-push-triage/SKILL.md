---
name: desktop-update-push-triage
description: "Windows 桌面客户端更新失败的分层取证。按产品版本、状态文件和日志区分更新检查、下载与安装阶段，核对缓存路径策略、安装器参数和运行版本；修复依据当前授权与实际错误。触发词：收不到更新推送、更新不生效、自动更新失败、junction 更新、electron-updater、NSIS 静默重装。"
---

# 桌面客户端更新推送排查（通用）

## 适用边界

- 优先适用于使用 electron-updater / electron-builder 与 NSIS 的 Windows 客户端。先确认实际更新框架与版本，VS Code 系或其他 Electron 产品可能有自定义更新器。
- Squirrel、MSIX、macOS Sparkle、Linux AppImage 可参考分层取证方法，各自的状态、缓存、安装与版本入口需按对应框架定位（见第 8 节）。
- **产品实例**：Qoder 国际版 / CN 版的路径、日志标签、当前状态见 [references/qoder-desktop.md](references/qoder-desktop.md)。

## 总原则

1. 将状态文件里的 `lastError` / 决策字段与同次 attempt 或 assignment、日志时间、产品版本和实际运行版本关联。先统一日志时区并注明可能的时钟偏差。字段无法关联到同一次尝试时，结论标为未分类。过期状态或上次失败记录单独标明。
2. **先三分类，再按阶段分段**：不要一上来把网络 / 磁盘 / 权限 / 杀软重排一遍。
3. **每条判据都要能失败**：写清「什么样算修好」，并准备负对照。

## 1. 三分类：服务端没发 / 下载失败 / 安装失败

读状态文件与更新日志，先回答「到底卡在哪」：

| 分类 | 判据 | 处置 |
|---|---|---|
| 服务端无更新 / hold | 同一 attempt 或 assignment 的决策字段与时间相符，且对应运行版本一致 | 有完整关联证据才说明本次服务端暂缓下发；否则标为未分类。关注 `retryAfterSeconds` |
| 下载环节失败 | 同一 attempt 的下载事件与 `lastError`、日志时间和运行版本相符 | 第 4 节 |
| 安装环节失败 | 同一 attempt 有下载完成证据，随后进入安装阶段，并能对应安装错误或安装后的版本检查 | 第 5 节 |

## 2. 通用取证四件套

1. **数据目录**：`%APPDATA%\<产品数据目录>`（状态文件、日志）；有的产品用 `%LOCALAPPDATA%`。
2. **安装目录 `resources\`**：`app-update.yml`（`provider` / `url` / `updaterCacheDirName`）、`install-type.json`（system / user）、`product.json`（下载 base url、数据目录名）、`build-manifest.json`（实际版本、installerType）。
3. **更新缓存**：`%LOCALAPPDATA%\<updaterCacheDirName>` —— 下载产物在 `attempts\<uuid>\pending\` 或 `pending\`。
4. **日志**：`<数据目录>\logs\<会话>\main.log`，按产品自己的标签过滤（Qoder 是 `[DesktopUpdate]` 系列）。

以上路径来自部分 Electron/NSIS 产品。状态文件与目录形态以实际产品为准，链接是否允许需核对该版本的策略和错误证据。

## 3. 阶段分诊与反直觉判据

阶段链一般是 `idle/checking → available → downloading → installing`。

- 亚秒失败与零字节 `pending` 可提示前置校验或早期网络失败。结合 `lastError`、请求日志和实际连接证据确认失败位置。
- **拿到 available 但从不进 downloading**：下发被 hold，或下载前置检查失败。
- 下载中途慢 / 断，以及检查更新阶段的 DNS、代理、TLS 错误，均可按第 6 节取证。
- **installing 后失败 / 版本不变**：安装环节（第 5 节）。
- **跨会话计数**：先按该产品版本的日志格式定义哪些记录分别证明下载开始、失败和完成。统一时间到 UTC，记录时钟偏差，按 attempt / assignment ID 去重；缺少关联 ID 或时间来源不明的记录单独列出，不跨尝试拼接。只报告“所查时间窗内未观察到完成记录”，不要据此推断窗口外历史或完整成功率。记录覆盖的会话和起止时间。

## 4. 下载失败时核对缓存目录与产品策略

Qoder 的一次本机排查记录了「更新缓存目录不能是符号链接」原文，见产品参考。遇到同类错误时，记录产品版本、缓存解析路径与 reparse 类型。其他产品需检查各自实现与实际错误。

判定（Windows）：

```powershell
$cache = "$env:LOCALAPPDATA\<updaterCacheDirName>"
$i = Get-Item -LiteralPath $cache -Force -ErrorAction SilentlyContinue
if ($i) { "{0} | LinkType={1} | Target={2}" -f $cache,$i.LinkType,($i.Target -join ',') }
# 在 PowerShell 中执行，避免 Git Bash 的 MSYS 路径转换
fsutil reparsepoint query "$cache"
```

修复前核对绝对路径、链接类型、解析目标与当前授权，保存回滚映射并保护真实目标。仅在该产品明确拒绝链接且修复已获授权时，将缓存入口恢复成真实目录，使用已验证的单层链接移除方法。复验新目录标记文件与相邻目录负对照，旧目标保留供恢复。

其余下载侧排查：磁盘水位、缓存目录可写性、旧包占用情况（`fs.openSync(p,'r+')` 只尝试以读写方式打开且不写入内容。失败也可能来自 ACL、文件属性或共享模式，需结合系统错误与权限信息，不能单独判定为句柄占用）。

## 5. 安装失败：NSIS 静默重装 + 三处一致

安装器报「多个旧安装记录 / 无法安全完成此次更新」时，**先信官方文案**（例如明确说"不要改用 User 安装包"就别改），用已校验的安装包静默重装：

```powershell
powershell -NoProfile -Command "Start-Process -FilePath '<安装包>' -ArgumentList '/S' -Wait -PassThru"
```

- 保留原安装目录时，先核对安装器是否支持原路径解析。NSIS 的 `/D=` 必须放在最后且参数值不加引号，路径可以包含空格；仅在需要指定目录且产品支持时使用。
- 记录实际启动方式、权限与退出码。Node `spawn` / `execFile` 的 `EACCES` 需要按该安装器取证。electron-updater 的部分 NSIS 安装路径在 `EACCES` / `UNKNOWN` 时会尝试 `elevate.exe`。`Start-Process` 可在当前授权下用于启动，提权仍可能需要 UAC 交互。
- **别乱动安装器自己留下的恢复目录**：先证明它是原因再动手，实测常有"看起来像元凶、其实无关"的目录。

收口判据（三处一致才算装好）：

```powershell
(Get-Item '<安装目录>\<主程序>.exe').VersionInfo.FileVersion
Get-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*, `
  HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\* -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -like '<产品名>*' } | Select-Object DisplayName,DisplayVersion
Get-Content '<安装目录>\resources\build-manifest.json' -Raw
```

## 6. 网络与更新清单取证

1. 读取真实更新检查 / assignment 请求，核对渠道、安装类型、返回版本和下载地址。Qoder 个案中 system / user 使用不同清单，其他产品按实际配置确认。
2. 导航 `.yml` 可能触发下载，结合浏览器下载与网络记录判读。`fetch(url, {mode:'no-cors'})` 可能返回 `opaque` 响应，其状态为 0、正文不可读，无法据此确认 HTTP 成功或文件完整。使用获准的 HTTP 客户端记录响应码、字节数、清单与下载件 SHA-256。浏览器与客户端的网络栈差异需注明。
3. 逐层排除：磁盘、`hosts` / `PAC` / `ProxyEnable`、代理残留。
4. 别把「启动器 / 手工事务安装」的记录当成自动更新成功过（两条链路）。

## 7. 成功判据（可失败）

- 状态文件的 `lastError` 清空、`stage` 前进到 `downloading`。
- `pending` 下的临时包**字节持续增长**到清单里的 `size`；日志里的 download progress 与之双源一致。
- 装完版本三处一致（第 5 节）。
- 等下一轮后台自动检查（间隔以日志时间戳为准，别硬编码），而不是手动点「检查更新」冒充自动化通过。

## 8. 换一个客户端：入口定位法

1. **找数据目录**：`Get-ChildItem $env:APPDATA,$env:LOCALAPPDATA | Where-Object Name -match '<产品名>'`
2. **找日志**：在数据目录下按修改时间找最新 `.log`，`Select-String -Pattern 'update|updat'` 找状态机标签。
3. **找更新配置**：`Get-ChildItem '<安装目录>\resources' | Where-Object Name -match 'update|manifest|install-type|product'`。
4. **找缓存**：`app-update.yml` 的 `updaterCacheDirName` → `%LOCALAPPDATA%\<该名>`。
5. **找版本真源**：build-manifest / exe FileVersion / 注册表 Uninstall DisplayVersion。

其他框架：**Squirrel**（`%LOCALAPPDATA%\<App>\packages\` + `app-<version>` 目录）、**MSIX/AppX**（AppXManifest.xml + 系统更新）、**macOS Sparkle**（`~/Library/Application Support/<product>`）、**Linux AppImage**（`~/.config/<product>`）。

## 9. 按本次尝试记录已排除项

磁盘空间、缓存 ACL、句柄占用、hosts / 代理 / TLS、CDN 与安装类型分别保留证据和观察时间。旧个案已排除的因素可作线索。检查 `app.asar` 时使用有界结构化工具，混淆或快照可能使明文搜索无法定位实现。

## 10. 状态文件权限 / ACL 失败

“下载看似完成、随后提示无法连接 / 更新失败”可能是本地状态持久化被拒，不是网络：

1. **先独立验证 CDN**：HTTP 码 + 字节数 + SHA-256；网络侧正常才继续。
2. **读应用日志定位阶段**：`persist` 失败（如 error code 10）、`StartDownload` 失败（如 9），并看 `lastError` 原文里是否出现 `Permission denied ... download.json` 一类路径。
3. 检查状态文件属主、ACL、占用和第 4 节的实际路径策略。
4. 修复按已确认原因和当前授权执行。涉及退出客户端、调整 ACL 或重启时保留原状态和恢复步骤，再复验原失败阶段。
5. 复验用“stage 前进 + 版本三处一致”，不只看“点了检查更新没报错”。

CEF 窗口截图优先用 `capture-window.ps1`（按 Hwnd）；`PrintWindow` 对 CEF 可能失败。提权窗口的点击会被 UIPI 丢弃，见第 11 节。

## 11. 边界

- 中等完整性输入可能被高完整性安装器的 UIPI 边界阻挡。依据实际工具结果核验，受阻时使用获准的安装器退出入口或请求必要的用户操作。
- 迁移工具需要单独确认更新缓存策略与自动更新验收。对明确拒绝链接的产品保留真实目录，其他产品按版本与实测结论处理。

## 资料

- NSIS 参数规则见 [官方手册](https://nsis.sourceforge.io/Docs/Chapter3.html#installerusage)。
- 提权回退按实际依赖版本复核 [electron-updater NsisUpdater](https://github.com/electron-userland/electron-builder/blob/master/packages/electron-updater/src/NsisUpdater.ts)。
- 浏览器响应类型见 [MDN Response.type](https://developer.mozilla.org/en-US/docs/Web/API/Response/type)。

## 相关

- 产品实例（Qoder 国际版 / CN）：[references/qoder-desktop.md](references/qoder-desktop.md)
- 迁移与六档处置：`disk-junction-migration`
- 用户浏览器打不开网页：`edge-net-check`
