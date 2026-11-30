---
name: frontend-deploy-base-assert-and-verify
description: "Vite 静态 SPA 部署到 nginx 的 base 决策与验收：按挂载路径定 VITE_BASE、构建后断言 index.html 的 assets 前缀与文件存在、规避 Git Bash 路径改写与 tar 盘符问题、staging+dist-backup 原子切换、?t=<ts> 穿透缓存验收。触发词：VITE_BASE、base 路径、前端部署 404、assets 404、/software/Git、--force-local、dist-backup、部署后仍是旧页面、0×0 截图。hash 清单/md5 取证→frontend-hash-deploy-verify。"
---

# Vite 前端部署：base 断言与验收

## 概述

Vite 产物的 `base` 必须与目标站点的挂载路径一致。不一致时页面往往仍能打开，但入口 JS/CSS 全部 404；再叠加 Git Bash 路径改写、Windows tar 盘符解析、浏览器缓存与截图视口问题，会出现「部署成功但页面不可用」的假象。本技能把「先定 base、构建后断言、再上传切换、最后真实浏览器取证」固化成可复跑工序。

## 核心认识（先读）

1. **base 由目标挂载路径决定，不由项目默认值决定**：根站点用 `/`；子路径（如 `/exampleapp/`）用 `/exampleapp/`。同一份代码部署到不同环境时，base 必须分别设置。
2. **构建退出码 0、文件上传成功、服务器存在文件，都不等于页面可用**：唯一可信的前置证据是入口 HTML 的资源引用与目标 base 一致。
3. **Git Bash 会改写裸 `/`**：直接 `VITE_BASE=/ vite build` 可能把值改写成 `/software/Git/`。用文件传参，或加 `MSYS_NO_PATHCONV=1`。
4. **Windows 的 GNU tar 会把 `D:` 当远程主机**：必须加 `--force-local`。
5. **浏览器缓存会让新 dist 看起来没生效**：服务端返回的入口与浏览器实际加载的入口要分别取证。

## 适用与边界

适用：

- Vite（含 Vue/React）静态 SPA 构建产物部署到 nginx 或静态目录；
- 首页 200 但 `/assets/*.js` 404；
- 同一产物需要在根路径与子路径环境之间切换；
- Windows + Git Bash 环境下的打包、上传、验收。

不适用：

- hash 上传清单、md5 双端核验、nginx access.log 水位差取证：用 `frontend-hash-deploy-verify`；
- 页面功能、交互、数据的完整验收：用 `verify-ui-in-browser`；
- 无头截图白壳：用 `headless-spa-screenshot`；
- Node 服务部署、无 hash 整包覆盖之外的复杂发布编排。

## 参数表（开工前填齐）

| 参数 | 说明 | 侦察方式 |
|---|---|---|
| 目标 URL 与挂载路径 | 站点根是 `/` 还是 `/exampleapp/` | 打开目标 URL，看地址栏路径与入口引用 |
| nginx root | 实际静态目录 | 读 server block 的 `root` / `try_files` |
| expected base | `/` 或 `/exampleapp/` | 由挂载路径决定，写入构建配置 |
| 构建命令 | 项目实际脚本 | `package.json` 的 `build` |
| 本地 dist | 产物目录 | 构建日志 / Vite 配置 `outDir` |
| 服务器 dist | 切换目标目录 | nginx root / 部署记录 |
| 监听端口 | 本机验收用 | `ss -tlnp` 或 nginx 配置 |
| 上传方式 | 现有部署脚本优先 | 项目 `tmp/` 或 `deploy/` 下的部署脚本 |
| 备份命名 | 可回滚 | `dist-backup-<ts>` 或现有脚本的 `.prev-<ts>` |

> 主机、端口、路径从项目部署记忆与现场侦察取，不写死在技能里；不要在命令、日志或文档中留存凭据。

## 第 1 步：确定 base

1. 目标 URL 是 `http://<host>/` → `base = /`。
2. 目标 URL 是 `http://<host>/exampleapp/` → `base = /exampleapp/`。
3. 用当前线上入口做交叉验证：

```bash
curl -s http://<host>:<port>/ | grep -oE '(src|href)="[^"]+"' | head
```

若页面在根路径打开，但入口引用是 `/exampleapp/assets/...`，说明 base 与挂载路径不一致；反之亦然。

4. 本项目两个环境的已知差异（仅作示例，部署前仍要现场确认）：
   - 根路径环境：nginx 把 dist 当站点根，必须 `base = /`；
   - 子路径环境：nginx 有 `/exampleapp` 映射，必须 `base = /exampleapp/`。

## 第 2 步：显式设置 base（Windows / Git Bash）

**首选：用文件传参，避开 shell 改写。**

在项目根写 `.env.production`：

```dotenv
VITE_BASE=/
```

用文件工具写入，不要用 `echo` / 重定向拼字符串。先确认 `vite.config.*` 确实读取 `VITE_BASE`；若配置里硬编码了 `base`，改配置，不要只改 env。

**备选：禁用 MSYS 路径转换。**

```bash
MSYS_NO_PATHCONV=1 VITE_BASE=/ node node_modules/vite/bin/vite.js build --outDir dist
```

注意：

- 两种方式二选一，不要同时保留冲突值；
- `.env.production` 通常不进版本库，但会持续影响该目录的构建；临时使用后删除，长期保留则写进部署记录；
- 构建后跑 `git status --porcelain`，确认没有把临时 env 或产物误加进提交。

## 第 3 步：构建后断言（硬门禁，失败不上传）

```bash
bash <skill-dir>/scripts/assert-vite-base.sh dist /
# 子路径环境：
bash <skill-dir>/scripts/assert-vite-base.sh dist /exampleapp/
```

脚本检查：

- 至少存在一个 HTML 与一个 `/assets/` 引用（防止空断言）；
- 所有 `/assets/` 引用（含 JS/CSS/字体/图片）都以目标 `${base}assets/` 开头；
- 被引用的文件在 dist 中真实存在；
- 其他根绝对引用（如 `/config.js`、favicon）不越出目标 base。

> 脚本按 Vite 默认 `assetsDir=assets` 校验；若项目自定义了 assets 目录，先改脚本中的 `assets` 前缀再使用。

**负对照必须失败**：对根路径产物执行

```bash
bash <skill-dir>/scripts/assert-vite-base.sh dist /exampleapp/; echo "exit=$?"
```

应为非 0。负对照通过才证明断言不是恒真。

也可以手工复核入口：

```bash
grep -oE '(src|href)="[^"]+"' dist/index.html | head -20
```

判据：入口引用形如 `/assets/index-*.js`，不出现 `/exampleapp/`、`/software/Git/` 或其他前缀。失败 → 修 base 重建，禁止上传。

## 第 4 步：打包（Windows）

```bash
tar --force-local -czf dist-<ts>.tar.gz -C dist .
tar --force-local -tzf dist-<ts>.tar.gz | wc -l
```

- `--force-local` 只在 Windows/Git Bash 的 GNU tar 上需要；Linux 服务器上不要盲目加。
- 打包后核对文件数，防止把空包或错误目录传上去。
- 旧 dist 不用 `rm -rf` 删除，改为改名备份。

## 第 5 步：上传与原子切换

优先复用项目现有部署脚本（如基于 ssh2 的 `deploy-frontend-*.mjs`）；没有脚本时再用 `pscp` / `scp`。流程：

1. 上传 tar 到服务器临时目录；
2. 解包到 staging 目录，核对文件数；
3. 在 staging 中校验入口引用（`grep` 目标 assets 前缀）；
4. 原子切换：

```bash
mv <root>/dist <root>/dist-backup-<ts>
mv <staging> <root>/dist
```

5. 静态站点**不重启 nginx**；只有 nginx root 或 server block 改动时才需要 reload。
6. 远程取证：

```bash
grep -oE '(src|href)="[^"]+"' <root>/dist/index.html | head
curl -s http://127.0.0.1:<port>/ | grep -c 'assets/index-'
```

**反例**：现有部署脚本里的 `EXPECT_ENTRY` 与固定 `/exampleapp/` 探针容易过期——入口 hash 每次构建都变，根路径环境用 `/exampleapp/` 探针会报「新入口 404」假红。部署前更新 `EXPECT_ENTRY`，并按目标 base 构造探针 URL。

## 第 6 步：真实浏览器验收

1. 打开 `http://<host>:<port>/?t=<ts>`，时间戳用于穿透旧的入口缓存。
2. 用网络请求确认：入口 HTML 200、入口 JS/CSS 200；浏览器实际加载的入口与服务器当前 `index.html` 引用一致。
3. 断言真实数据/条数，不只看页面壳；截图与 DOM 文本都要能对应到本轮改动。
4. browser-use 视口为 0×0 或页面 hidden、无法截图时：
   - 用 `cua_driver` 的 `get_desktop_state` 抓桌面截图；
   - 点击不可用时改用 `evaluate_script` 触发目标交互；
   - 截图只能证明渲染，交互与数据仍需单独断言。
5. 完整 UI 验收按 `verify-ui-in-browser` 执行；本技能只负责部署侧加载证据。

## 失败模式速查

| 症状 | 根因 | 处置 |
|---|---|---|
| 首页 200，`assets/*.js` 全 404，入口引用带 `/exampleapp/` | base 与根路径挂载不一致 | 设 `base=/` 重建，过断言再传 |
| 入口引用出现 `/software/Git/...` | Git Bash 改写了裸 `/` | 改用 `.env.production` 或 `MSYS_NO_PATHCONV=1` |
| `tar: Cannot connect to D:` | 盘符被当成远程主机 | 加 `--force-local` |
| 部署后浏览器仍是旧页面 | 入口 HTML 缓存 | 先 `curl` 确认服务端入口已换，再用 `?t=<ts>` 重载 |
| 部署脚本报「新入口 404」 | `EXPECT_ENTRY` 过期或探针路径带错 base | 更新入口 hash；按目标 base 构造探针 |
| 浏览器截图失败，视口 0×0 | browser-use 页面 hidden | 改用 `cua_driver` 桌面截图 |
| 远程入口已换但静态资源 404 | 切换只完成一半 / 解包目录错层 | 检查 dist 结构与文件数，必要时回滚 |
| 构建成功但页面白屏 | 构建不查类型 / 运行时错误 | 回滚，修码后重走本流程；部署侧见 `frontend-hash-deploy-verify` |

## 回滚

```bash
mv <root>/dist <root>/dist.broken-<ts>
mv <root>/dist-backup-<ts> <root>/dist
```

回滚后复核：

- `grep` 入口引用恢复到旧前缀；
- `curl` 本机端口返回旧入口；
- 浏览器带 `?t=<ts>` 打开，确认可加载。

验收通过前保留 `dist-backup-<ts>`，不要提前删除。

## 收尾检查表

- [ ] 目标挂载路径与 expected base 一致；
- [ ] 构建退出码 0（构建不跑类型检查时另做静态门禁）；
- [ ] `assert-vite-base.sh` 正例退出 0，负对照退出非 0；
- [ ] tar 包文件数与 dist 一致；
- [ ] 服务器入口引用与本地构建一致；
- [ ] 浏览器实际加载入口为新一轮资源，且真实数据断言通过；
- [ ] 已记录 `dist-backup-<ts>` 与回滚命令；
- [ ] 临时 `.env.production`、tar 包、staging 目录已按需清理。

## 资源

- `scripts/assert-vite-base.sh`：构建后 base 与文件存在性断言；用法 `<dist-dir> <expected-base>`。
