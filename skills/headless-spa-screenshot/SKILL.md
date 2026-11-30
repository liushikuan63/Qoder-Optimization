---
name: headless-spa-screenshot
description: 无头 Edge/Chrome 截异步渲染 SPA 的取证方法：--screenshot/--dump-dom 只得白壳、virtual-time-budget 等不到 XHR 时，用本地延迟 JS 拖住 load 事件拿完整渲染截图与渲染后 DOM；含独立 user-data-dir、textContent 断言、半自动点击边界与清理；视口不可用时可用隔离 profile 的 CDP 分支。触发词：无头截图、SPA 截图、白壳、异步渲染、渲染后 DOM、load 事件延迟。登录须单独授权。
---

# 无头截图异步渲染 SPA（慢脚本拖 load）

## 概述

`--headless=new --screenshot` / `--dump-dom` 在 `load` 事件触发时就结束，SPA 的 XHR、异步组件、动态菜单往往还没渲染完，得到的是白壳；`--virtual-time-budget` 对 XHR 经常等不到（实测 25 秒仍是外壳）。本技能用一个延迟 N 秒才返回的 JS 拖住 `load`，让截图和 DOM 导出落在异步渲染之后。

这是**取证手段**，不是交互验收：它能证明页面渲染成什么样，不能证明按钮点击、提交、支付等真实交互通过。真实交互仍走 `verify-ui-in-browser`。

背景：本技能把用户记忆 `tooling-headless-screenshot-slowloader` 的经验固化为可执行流程，并补上可复用的慢载器脚本与负对照判据；记忆保留作速查，不重复维护两套命令。

## 适用与不适用

适用：

- 无头 Edge/Chrome 截异步渲染 SPA，得到白壳或只有外壳；
- `--virtual-time-budget` 加大后仍是白壳；
- browser-use 隐藏视口无法截图，但需要渲染后的截图或 DOM 证据；
- knife4j `doc.html`、后台管理壳、数据看板等异步页面；
- 需要延迟 `load` 后做 DOM 文本断言。

不适用：

- 需要登录态、sessionStorage、cookie 注入的页面：慢载法不适用；仅在已授权流程内采用 Playwright 或下方 CDP 渲染证据分支；
- 必须验证提交、删除、支付等真实交互的场景（真实浏览器手工或 E2E）；
- 页面在 `load` 之后才开始渲染（慢脚本只会把 `load` 推后，不会让 `load` 后的任务提前）；
- 跨域页面无法做同源副本，且没有本地反代（改用 Playwright）。

## 核心判据（先做负对照）

1. 选定 1–3 个**渲染后才出现**的文本标记（接口名、标题、表格列名）。
2. 普通无头截图 + `--dump-dom` 各跑一次，记录 PNG 字节数与标记命中数。
3. 负对照必须成立：PNG 明显偏小、DOM 标记命中数为 0（或明显少于预期）。如果基线已经完整，说明不需要本技能，直接验收。
4. 挂了慢脚本后，同一标记命中数必须 ≥ 预期，PNG 字节数必须明显大于基线；两者都过才算拿到证据。

## 标准流程

### 1. 准备隔离环境

- 找一个独立临时 profile，例如 `<临时目录>\spa-shot-profile-<随机>`；**不要复用用户真实浏览器 profile**，避免 profile lock 和缓存污染。
- 确认浏览器路径：Windows Edge 通常在 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` 或 `C:\Program Files\Microsoft\Edge\Application\msedge.exe`。
- 所有截图、DOM、副本放到临时目录；不要把注入副本留在生产 `webroot` 或仓库里。

### 2. 做页面副本并注入慢脚本

只在**本地/测试目录**复制目标 HTML 到同目录副本（如 `shot.html`），保持同源和相对路径不变，在 `</body>` 前插入：

```html
<script src="http://127.0.0.1:8099/slow.js"></script>
```

优先把 `slow.js` 放同源同目录并用相对路径，避免 CSP 拦截；只有确认没有 CSP 时才用 `127.0.0.1` 跨端口 + CORS。

写入副本用临时 `.mjs` 文件或编辑器完成，避免 PowerShell/Git Bash 对引号、反引号和多层转义的二次解释。注入后 grep 一次，确认 `slow.js` 只出现一次。

### 3. 启动慢载器

在技能目录运行：

```powershell
node scripts/slowloader.mjs --port 8099 --delay 8000
```

看到 `SLOWLOADER_READY ...` 后再继续。用两条请求验证：

```powershell
curl.exe -s -o NUL -w "%{http_code} %{time_total}\n" http://127.0.0.1:8099/slow.js
curl.exe -s -o NUL -w "%{http_code}\n" http://127.0.0.1:8099/not-slow
```

期望：第一条约等于 `delay` 秒后返回 200，第二条立即 404。延迟建议 6000–14000 ms：先按页面实际渲染耗时估，仍白壳就加大。

### 4. 无头截图与 DOM 导出

```powershell
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
$profile = Join-Path $env:TEMP "spa-shot-profile"
$url = "http://<host>/path/shot.html"

& $edge --headless=new --disable-gpu --no-first-run --no-default-browser-check `
  --hide-scrollbars --user-data-dir="$profile" --window-size=1680,1100 `
  --screenshot="$env:TEMP\spa-shot.png" $url

& $edge --headless=new --disable-gpu --no-first-run --no-default-browser-check `
  --user-data-dir="$profile" --dump-dom $url > "$env:TEMP\spa-shot.html"
```

要点：

- `--screenshot` 截的是**视口**，不是整页；需要更多内容就加大 `--window-size` 高度。
- `--screenshot` 和 `--dump-dom` 是两次独立启动，慢载器要一直开着；每次都会重新等延迟。
- 不要依赖 `--virtual-time-budget` 等 XHR；Edge 154 上它还可能直接 `exit=13` 无输出。
- 每次换一个独立 profile，或至少确认没有残留进程占用；Chrome/Edge profile lock 会直接让启动失败。
- Windows PowerShell 5.1 重定向默认写 UTF-16，后续 grep 会失配；用 `Out-File -Encoding utf8` 或改用 pwsh 7。
- `--dump-dom` 的输出文件不要指向正在被服务的页面副本（副本叫 `shot.html`，dump 又写 `shot.html`）：shell 重定向会先截断源文件，浏览器读到空页，DOM 断言必然假失败。dump 用 `spa-shot-dom.html` 之类独立文件或独立目录。

### 5. 断言与读图

```powershell
(Get-Item "$env:TEMP\spa-shot.png").Length
(Select-String -Path "$env:TEMP\spa-shot.html" -Pattern "目标文本" -AllMatches).Matches.Count
```

- PNG 字节数明显大于基线（例如 > 2 倍；具体阈值按页面定，不硬编码 8KB）。
- DOM 标记命中数 ≥ 预期；对接口列表类页面，建议每个接口名各断言一次。
- 用 Read 工具实际打开 PNG 核对版面；只 grep DOM 不看图，可能漏掉“文字在但布局崩了”。

### 6. 半自动交互（可选）

在慢脚本之前的同一段注入里，可以再塞一段 `setTimeout` 脚本，按时间顺序点菜单、展开面板、填参数：

```html
<script>
setTimeout(function () { /* 点分组菜单 */ }, 2500);
setTimeout(function () { /* 点接口、点调试 */ }, 4000);
setTimeout(function () {
  var input = document.querySelector('input');
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, '2026-05');
  input.dispatchEvent(new Event('input', { bubbles: true }));
}, 6000);
</script>
```

边界：

- 文本查找用 `textContent`，不要用 `innerText`：隐藏视口下 `innerText` 恒空。
- `el.click()` 通常能开菜单、展开面板，但提交类按钮可能受事件信任链或组件状态机限制而不触发；失败就按“未验证 + 原因”登记，给出手工复核步骤。
- 不要自动点删除、提交、支付、发送等有副作用的按钮；需要时只做到“填好参数 + 截图”，最后一步留给人工。
- 注入顺序：先注入交互脚本，再放 `slow.js`，确保 `load` 被拖住。

### 7. 清理与汇报

- 先停慢载器，再按**命令行特征**精确找无头浏览器进程，预览 PID 后再停：

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -eq 'msedge.exe' -and $_.CommandLine -like '*spa-shot-profile*' } |
  Select-Object ProcessId, CommandLine
```

- 确认只命中临时 profile 的进程后再 `Stop-Process -Id <pid>`；禁止 `taskkill /IM msedge.exe`。
- 删除 `shot*.html`、临时 profile、临时 DOM；保留证据 PNG。
- 汇报必须包含：基线负对照、慢脚本后的正对照、PNG 字节数、DOM 命中数、实际读图结论；提交/发送类交互若未验证，单独列出。

## 失败模式速查

| 现象 | 可能原因 | 处置 |
|---|---|---|
| 挂慢脚本后仍是白壳 | 延迟太短；页面在 `load` 后才渲染；CSP 拦截；副本相对资源 404 | 加大延迟；看慢载器日志确认命中；改同源脚本；核对副本目录 |
| DOM 里没有 `slow.js` | 注入位置错、副本没有 `</body>`、CSP 拦截 | 注入到 `</html>` 前并 grep 复核；去掉 CSP 只限本地副本 |
| `slow.js` 请求 404 | URL 路径与 `--path` 不一致；慢载器端口错 | 对照 `SLOWLOADER_READY` 的完整 URL |
| 浏览器 `exit=13` 或立即退出 | 用了 `--virtual-time-budget`；profile 被占用；浏览器版本问题 | 去掉 budget；换新 profile；改用 `--timeout` 或 Chrome |
| 截图只有上半页 | `--screenshot` 只截视口 | 加大 `--window-size` 高度，或分段滚动截图 |
| 文本断言为 0 | 用了 `innerText`；DOM 还没渲染；文本在 canvas/图片里 | 改 `textContent`；加大延迟；改用视觉比对 |
| hash 深链打开是空页 | SPA 路由未处理该 hash | 从渲染后 DOM 提取真实 href；注入点击；用基础路由 |
| 登录页/302 | 无登录态 | 不在本技能范围；用 Playwright storageState 或真实浏览器 |
| 提交按钮点了没反应 | 事件信任链/状态机限制 | 登记未验证，手工复核；不要伪造成功 |
| 慢脚本日志只有 1 次 HIT、DOM 为空 | dump 输出覆盖了正在服务的副本 | dump 写到独立文件后重跑 |

## 边界与安全

- 只在本地/测试环境做页面副本；**不要修改生产 webroot**，不要提交注入副本。
- 慢脚本必须是本地、自己控制的 server；不要把第三方 CDN 脚本注入页面，也不要在生产页面注入。
- 不把账号、token、内网地址写进副本、脚本、截图文件名或汇报；截图可能含敏感数据，证据留在临时目录。
- 本技能只证明渲染结果；提交、支付、删除等交互必须用真实浏览器或 E2E 另行验收。
- 拿不到截图或断言不过时，按 `verify-before-claim` 写“未验证 + 原因”，不要用“应该没问题”结案。

## CDP 无头渲染证据分支

内嵌视口技术性不可用，或慢载法不适合已授权登录态时，按需读 [CDP 隔离取证](references/cdp-proof.md)。使用自有 profile 与目标身份，核对认证、路由、实际数据、locale 和截图；本技能调用不授权登录、业务写操作或关闭他人进程。

## 相关技能

- `verify-ui-in-browser`：前台验收主流程；先尝试它的可见视口/真实浏览器路径，失败后再用本技能补截图证据。
- `knife4j-static-deploy`：knife4j 静态文档站接入与 404 垫片；本技能只负责它的页面截图/DOM 取证。
- `verify-before-claim`：负对照、可失败断言与未验证项汇报。

## 资源

- `scripts/slowloader.mjs`：延迟返回 JS 的零依赖本地服务器。
- `references/case-2026-10-13.md`：knife4j 文档站上的原始失败/成功对照与命令。
