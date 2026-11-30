---
name: frontend-hash-deploy-verify
description: "hash 文件名前端包（webpack/umi/vite）的部署-取证-回滚闭环：静态门禁（构建不跑类型检查会假绿）、name-set diff 显式上传清单与 md5 双端核验、版本化备份链与分钟级回滚、nginx access.log 水位差取证、时间钟口径、删遗留前引用链核验；部署后线上 chunk 标记串 grep、受保护文件 md5/文件数对账、SPA fallback 200 负对照。触发词：前端部署、部署验证、浏览器没加载新版、文件在页面没生效、CDP 卡死、首屏空白、上传清单、md5 核验、部署回滚、SPA fallback、受保护文件。仅适用带 hash 的 SPA。"
---

# Hash 文件名前端包：部署-取证-回滚闭环

## 核心认识（先读）

两条被反复验证的教训，整条流水线都建立在它们之上：

1. **「server 有文件」≠「浏览器加载新版」**：hash 文件名产物部署后，浏览器可能仍在用缓存/旧入口 HTML/另一个入口页。部署成功的证据必须来自"浏览器这轮真的请求了新 hash"。
2. **「构建退出码 0」≠「代码可运行」**：umi4 构建不跑类型检查（vite 的 esbuild 转译同样不查）。未声明标识符能 BUILD_EXIT=0 通过，到浏览器运行时才 ReferenceError 整页白屏。曾实例：编辑引入 1 个未声明变量 → 假绿上线 → 生产整页空白 → 紧急回滚。

## 适用与边界

- **适用**：产物文件名带 hash（contenthash）的 SPA 部署到 nginx / 静态目录，需要"浏览器真的加载了新包"的证据、显式上传清单、可回滚的部署。
- **不适用**：无 hash 的整包覆盖部署；Node 服务部署；界面功能验收（用 `verify-ui-in-browser`，本技能只管部署侧加载证据）；字体/缓存类静态资源修复（用 `iframe-proxy-embed-repair`）。

## 运行时参数表（开工前侦察填齐）

| 参数 | 侦察方法 |
|---|---|
| 部署落点 | 服务器目录 + nginx server 块 root/try_files；确认哪些文件是**服务器定制不可覆盖**（如 map/配置 js） |
| 入口 HTML 集 | dist 内所有 `*.html`；**多入口陷阱**：只更新一个 index.html，另一入口仍引旧 hash |
| 本轮产物集 | 本地 dist 文件名+排序清单（`ls dist \| sort`） |
| 服务器现役集 | `ssh <host> 'ls <root> \| sort'`；与产物集做 diff（见第 2 步） |
| nginx 日志 | access.log 路径；确认日志格式里能 grep 到 request uri 与 status |
| document 首开链 | 打开入口 HTML，按 `script`/`link`/异步 chunk 引用推导加载顺序，写成 grep 正则（例：`index.html` → `umi.[a-z0-9]+\.js` → 异步 chunk → 页面 chunk） |
| 时区口径 | 服务器日志时间戳是**本地钟**（如 UTC+8）；CDP/浏览器时间戳是 UTC——跨源对照先换算，时间窗别用错 |

## 第 1 步：改码后静态门禁（在构建之前）

1. 列出本轮新增/引用的全部新标识符（常量、函数、变量）。
2. 逐个 grep：**声明点行号必须小于首次引用点行号**；跨文件引用的确认 import 存在。
3. 或对改动文件跑一次 `tsc --noEmit` / babel 单文件编译作为替代门禁。
4. 判据：门禁不过 → 修码，**不构建不部署**。此步是第 2 条核心认识的机械落地。

## 第 2 步：name-set diff 生成显式上传清单

```bash
# 本地产物集 vs 服务器现役集：只在本地存在的 = 本轮应上传清单
comm -13 <ssh <host> 'ls <root> | sort' <(ls dist | sort)
```

- 上传后逐文件 **md5 双端核验**（本地 `md5sum` vs 服务器 `md5sum`）。
- 服务器定制文件（map/配置等）必须核对 md5 **未被覆盖**。
- 判据：清单零意外命中——挑一个「本轮不该上传」的文件做负对照（确认它不在清单里）；md5 全对。

## 第 3 步：版本化备份链（上传前做）

1. 服务器侧 `mkdir <root>/.bak-<日期>-<主题>/`，先备份**入口 HTML 对**（index.html + 其当前引用的入口 js）。hash chunk 旧文件天然留存（没被覆盖），但入口 HTML 是覆盖点，必须可回滚。
2. 记录备份文件 md5。
3. **回滚 = `cp .bak-<日期>-<主题>/* <root>/` + md5 核对**，分钟级。部署前把回滚命令写进部署记录。

## 第 4 步：部署取证——nginx 日志水位差（主判据）

CDP/浏览器内取证不可靠（evaluate 会 wedge 卡死数分钟、闪发竞态抓不到、依赖浏览器面板视口状态），**加载证据以 nginx 日志为准**，CDP 只作辅助（截图/UI 状态）。

```bash
# 1. 行动前记水位
ssh <host> 'wc -l <access.log>'          # → N

# 2. 浏览器真实操作（打开页面/触发目标功能）

# 3. 只看本轮增量
ssh <host> "tail -n +$((N+1)) <access.log> | grep -E '<document链正则>'"
```

断言（全部可失败）：
- 本轮增量出现**完整 document 首开链**（入口 HTML → 入口 js → 异步 chunk → 页面 chunk），时间戳晚于操作时刻；
- **负向断言**：增量里零旧版本 hash、零与本流程无关的资源路径（如零 SSO 跳转链——正则按本项目排除项写）；
- 有 token/会话类负向断言时，明确其载体（cookie / localStorage / sessionStorage）再设计清场步骤，**只清目标凭证，禁 `sessionStorage.clear()` 全清**（会误伤宿主系统登录态）。

## 第 4.5 步：产物内容取证与 200 负对照

日志证明「浏览器请求了新 hash」，还要证明「新 hash 里真有本轮代码」：

1. **线上 chunk 内 grep 标记串**：函数名会被压缩，挑只存在于新代码的字面量——新接口路径、新入参名、新 i18n key。
   ```bash
   grep -l "sparePartsOutBill\|ids:\[" <root>/umi.<newhash>.js
   ```
   判据：命中新 hash 文件、旧 hash 文件不命中（负对照）。
2. **SPA fallback 200 负对照**：请求一个不存在的 `umi.zzz.js`，若返回 `200 text/html`，说明「HTTP 200」不是部署成功判据；任何以状态码为判据的验收都要先做这一步。
   ```bash
   curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://<host>/umi.zzz.js
   ```
3. **受保护文件前后对账**：部署前记录服务器定制文件 md5（如 `map/` 下配置 js）与业务目录文件数（如 `upload/`），部署后复测必须一字节不差、数量不增不减。
4. **浏览器侧实际加载**：resource timing / network 里确认加载的是新 hash（用户侧复验见 `user-side-deploy-verify`）。

## 第 5 步：收尾清理与部署记录

1. 删服务器遗留文件（旧 hash chunk）前：grep 现役引用链（入口 HTML + 各 chunk 相互引用）确认目标 **0 命中**，并做负对照（现役文件**在**引用清单里）→ 按**显式清单** rm，禁止通配删除。
2. 更新部署记录：版本/hash、上传清单、md5、备份位置、回滚命令、复验判据结果。

## 失败模式速查

| 症状 | 根因 | 处置 |
|---|---|---|
| 构建过、部署后整页白屏 | 未声明标识符（构建不查类型） | 回滚入口对（第 3 步备份）→ 补第 1 步门禁 → 重建 |
| 部署了但浏览器表现没变 | 入口 HTML 未更新 / 缓存 / 多入口漏更新 | 查本轮日志增量有没有新 hash 请求；核对全部入口 HTML |
| CDP evaluate 卡死/超时 | 浏览器面板 wedge、hidden 视口 | 换日志水位通道；CDP 短脚本 + 间隔重试 + navigate 恢复 |
| 打开即 401/SSO 循环 | 会话凭证载体误判、清场误伤 | 分清 cookie/localStorage/sessionStorage 载体；只清目标项；SSO 链通常能自愈换票 |
| 图标/字体方框叉 | @font-face 绝对路径被 try_files 吞成 text/html | 见 `iframe-proxy-embed-repair` |
| 模拟"新环境"复现失败 | 门户/宿主会静默换票写回凭证 | 换"令换票失败"路径取证，不硬保"零凭证"态 |

## 部署翻车标准恢复序（演练过的路径）

1. `cp .bak-<日期>-<主题>/* <root>/` 回滚入口对；
2. md5 核对回滚到位；
3. 日志水位差取证确认浏览器已回到旧版（本轮增量不再出现新 hash）；
4. 修根因（静态门禁）→ 重建 → 重新走第 2 步起的完整流水线。
