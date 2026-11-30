---
name: knife4j-static-deploy
description: "给非 Spring 的遗留 Java Web 应用（JFinal 2.2、Servlet、WebRoot）做纯静态 knife4j/Swagger UI 部署：从 Maven jar 抽 knife4j-openapi3-ui 资产、修 JFinal 无扩展名 swagger-config 404、配相对 swagger-config.json 与 servers contextPath、用 Node/curl 200/404 对照 + 真实浏览器截图验收。触发词：接入 knife4j、在线接口文档、doc.html 打不开、swagger-config 404、JFinal 接口文档。"
---

# knife4j 纯静态在线接口文档部署

为非 Spring 的遗留 Java Web 应用（JFinal 2.2、Servlet、自研框架）接入 knife4j / Swagger UI：只放静态 UI 与 OpenAPI JSON，零 Java 依赖。2026-10-13 在 某遗留系统（JFinal 2.2，contextPath `/MonitorAppPro`）实测通过，UI 版本 4.5.0，资产约 8.4MB。

## 适用与不适用

**用**

- 后端无 Spring MVC / Spring Boot，无法使用 knife4j 官方 starter。
- 容器能直接服务 WebRoot（或等价静态根）下的文件。
- 已有一份 OpenAPI 3.0 JSON，或愿意维护一份静态规范。
- 需要 doc.html 浏览、分组展示与 Try it out 调试。

**不用**

- Spring Boot / Spring MVC：优先用官方 `knife4j-openapi3-spring-boot-starter` 或 springdoc。
- 需要从 JFinal 代码自动生成规范：本 Skill 只负责部署 UI 与规范；生成器另做。
- 只想要静态文档页、不需要在线调试：直接发布 OpenAPI JSON 更省事。

## 铁律

1. 零 Java 依赖：不把 knife4j / springfox / springdoc / swagger 的任何 jar 放进 `WEB-INF/lib` 或 pom。
2. 规范真源在仓库（如 `docs/api/openapi-<group>.json`），部署副本由它拷贝；示例全部虚构，禁止真实数据、内网地址、凭据。
3. 生产默认不开放：只投放测试环境，部署时排除 `WebRoot/docs`；要开放必须单独审批鉴权/白名单。
4. 机制以实际网络请求为准：先看 UI 请求了什么，再决定垫片，不照抄 Spring 教程。

## 第 1 步：前置侦察

先确认四个值，不要凭猜：

- `<WEBROOT>`：容器实际服务的静态根（不是源码里的任意目录）。
- `<CONTEXT_PATH>`：应用上下文路径，如 `/MonitorAppPro`。
- `<DOC_DIR>`：建议 `<WEBROOT>/docs/knife4j`。
- 认证行为：`doc.html`、`.js`、`.json`、无扩展名路径分别返回什么。

静态行为探针（临时文件，用完删除）：

```bash
BASE="http://127.0.0.1:8080<CONTEXT_PATH>"
mkdir -p "<WEBROOT>/docs/knife4j"
printf 'ok' > "<WEBROOT>/docs/knife4j/__probe.txt"
printf 'ok' > "<WEBROOT>/docs/knife4j/__probe"
curl -s -o /dev/null -w "ext   %{http_code}\n" "$BASE/docs/knife4j/__probe.txt"
curl -s -o /dev/null -w "noext %{http_code}\n" "$BASE/docs/knife4j/__probe"
```

判读：

| ext | noext | 结论 |
|---|---|---|
| 200 | 200 | 框架可服务无扩展名路径，可不注入垫片（验收加 `--allow-no-shim`） |
| 200 | 404 | JFinal 类行为：必须注入垫片（本 Skill 主路径） |
| 404 | 404 | 静态根 / contextPath 配错，先修部署，不要继续 |
| 302 / 210 / 401 / 403 | 任意 | 先带认证上下文验收；不要绕过 |

清理探针（只删自己刚建的两个文件）：

```bash
rm -f "<WEBROOT>/docs/knife4j/__probe.txt" "<WEBROOT>/docs/knife4j/__probe"
```

## 第 2 步：准备规范真源

- 仓库内保留唯一真源：`docs/api/openapi-<group>.json`（OAS 3.0）。
- 部署副本：`<DOC_DIR>/v3/api-docs/<group>.json`，由安装脚本拷贝。
- `servers[0].url` 填 `<CONTEXT_PATH>`，让 Try it out 同源请求。
- `paths` 的 key 必须包含完整业务前缀（如 `/tle/screenstats/getMonthIllegalCount`）。
- 每个 operation 写 `summary`：knife4j 侧边栏通常显示 summary，而不是方法名或 path。
- 字段与真实契约逐项一致：参数名、默认值、响应键；不一致改规范，不要改契约迁就文档。

最小骨架：

```json
{
  "openapi": "3.0.3",
  "info": { "title": "My API", "version": "1.0.0" },
  "servers": [{ "url": "/MyCtx" }],
  "paths": {
    "/module/api/ping": {
      "get": {
        "summary": "ping",
        "responses": { "200": { "description": "ok" } }
      }
    }
  }
}
```

## 第 3 步：取 UI 资产并落位

固定版本，避免 UI 升级带来的未知变化：

- 坐标：`com.github.xiaoymin:knife4j-openapi3-ui:4.5.0`，阿里云 public 镜像实测可下，jar 约 3.6MB。
- 2026-10-20 实测 jar SHA256：`5d50ec693a1ffd5cc3cdc8b924d9a937512fb91854b35c2edc97436f4debdd47`（可传 `--sha256` 固定）。
- 解包后只取 `META-INF/resources/*`：`doc.html` + `webjars/**` + `img/**`。
- 不要把 jar 或资产打进本 Skill；使用时下载，并记录版本与 SHA256。

推荐用脚本一次完成「落位 + 拷规范 + 写 config + 注入垫片」：

```bash
bash scripts/install-knife4j-ui.sh \
  --target "<WEBROOT>/docs/knife4j" \
  --version 4.5.0 \
  --spec "docs/api/openapi-<group>.json" \
  --spec-name "<group>" \
  --group-name "<分组显示名>"
```

离线 / 内网：先下载 jar，再传 `--jar <path>`；用 `--sha256` 固定校验，先演练加 `--dry-run`。默认镜像 `https://maven.aliyun.com/repository/public`，可用 `--mirror` 覆盖。

落位后的结构：

```text
<DOC_DIR>/
├── doc.html                 # 安装脚本已注入垫片
├── webjars/{js,css}/**      # UI 资产，必须整树拷贝
└── v3/api-docs/
    ├── swagger-config.json  # 安装脚本生成
    └── <group>.json         # 规范部署副本
```

访问 URL：`<CONTEXT_PATH>/docs/knife4j/doc.html`。只拷 doc.html 会导致 CSS/JS 404，必须整树拷贝。

## 第 4 步：swagger-config 与垫片

### swagger-config.json

放在 `<DOC_DIR>/v3/api-docs/swagger-config.json`：

```json
{
  "configUrl": "./v3/api-docs/swagger-config",
  "urls": [
    { "url": "./v3/api-docs/<group>.json", "name": "<分组显示名>" }
  ],
  "validatorUrl": ""
}
```

规则：

- `urls[].url` 相对 doc.html 所在目录解析，**不要加 contextPath**。
- `configUrl` 也指向无扩展名路径；垫片会把它一起改写。
- `servers` 不在这里，在 OpenAPI 规范里。

### 为什么需要垫片

JFinal 2.2 的 filter 对无扩展名路径不做静态服务，直接返回品牌 404；而 knife4j UI 自动请求 `{doc.html 目录}/v3/api-docs/swagger-config`，恰好无扩展名。垫片只做一件事：把含 `/v3/api-docs/swagger-config` 且不含 `.json` 的 URL 追加 `.json`，命中同目录的静态文件。

### 注入

把 `assets/doc-html-shim.html` 插到 doc.html 第一个 `webjars/js/app.*.js` 之前，并用 marker 包住：

```html
<!-- knife4j-static-shim:start -->
<script> ... </script>
<!-- knife4j-static-shim:end -->
```

`install-knife4j-ui.sh` 会自动做幂等注入。手工注入时确保：

- 垫片在 app 脚本之前执行；
- 两个 marker 各出现 1 次；
- 升级 UI 后重新注入（新 doc.html 会覆盖旧文件）。

垫片边界：只改这一种 URL，不动其他 XHR/fetch；URL 带查询串时 `u + ".json"` 会失效，knife4j 4.5.0 不触发该形态。换 UI 版本先看网络请求再决定是否调整。

## 第 5 步：可失败验收

主验收用 Node 版（不跟随重定向，能区分 302/210 认证拦截；支持认证头与禁止路径）：

```bash
node scripts/verify-knife4j-static.mjs \
  --base "http://<HOST>:<PORT><CONTEXT_PATH>" \
  --doc-path "/docs/knife4j" \
  --expect-paths "<path1>,<path2>" \
  --forbid-path "/<prefix>/__not_an_api__" \
  --header-file "./headers.txt"   # 可选，每行 "Name: value"，脚本不回显头值
```

自检判据：把 `--expect-paths` 换成不存在的 path，必须退出 1；全过退出 0。Node 版要求垫片标记；框架原生支持无扩展名时仍注入垫片即可（无害），或改用 curl 版 `--allow-no-shim`。

需要精确校验 path 数量与 `servers[0].url` 时用 curl 版（跟随重定向，适合无认证环境）：

```bash
bash scripts/verify-knife4j-static.sh \
  --base "http://<HOST>:<PORT><CONTEXT_PATH>/docs/knife4j/" \
  --spec "<group>.json" \
  --expect-paths 5 \
  --context "<CONTEXT_PATH>"
```

Windows Git Bash 传参坑（2026-10-20 实测踩到三次）：`--doc-path` / `--expect-paths` 的值以 `/` 开头会被 MSYS 改写成 `D:/software/Git/...`，于是判据全红却与页面无关。跑两个验收脚本前先 `export TMPDIR="$(cygpath -m /tmp)" MSYS_NO_PATHCONV=1`——前者保住脚本内部 `/tmp` 临时文件落盘（只关转换会让 curl 报 200 但响应体没写出来，变成静默假红），后者关掉参数改写。`install-knife4j-ui.sh` **不要**带这两个变量：它内部用 `pwd` 生成 jar 绝对路径，带了会让 node 报 ENOENT。

`--base` 必须以 `/` 结尾。脚本断言：

- doc.html 200，含 `webjars/` 与垫片 marker；
- 首个 `webjars/js/app.*.js` 200；
- `v3/api-docs/swagger-config.json` 200、可解析、`urls` 非空、`urls[].url` 为相对路径；
- 每组规范 200、可解析；`--spec` 指定组的 paths 数量等于 `--expect-paths`；
- `servers[0].url` 等于 `--context`（若指定）；
- 编造路径 404（负向对照）。若返回 200，说明 404 断言不可信，判红。

手工至少保留：

```bash
curl -s -o /dev/null -w "doc %{http_code}\n" "<BASE>/doc.html"
curl -s -o /dev/null -w "cfg %{http_code}\n" "<BASE>/v3/api-docs/swagger-config.json"
curl -s -o /dev/null -w "404 %{http_code}\n" "<BASE>/__no_such_asset__.json"
```

浏览器验收（前台改动必须真实运行）：

- 打开 doc.html，截图可见分组名与全部 operation summary；网络面板无 404/500。
- 不要用方法名 grep DOM：侧边栏通常显示 summary。
- 慢加载截图完整命令见 `references/verified-playbook.md`（复制 `shot.html` + 本地慢服务拖住 load 6–12 秒）；`--virtual-time-budget` 等不到 XHR。
- 分组深链是 `#/SwaggerModels/<分组显示名>`，不是 `#/<tag>`；更稳的是从 DOM 提取真实 href 或点击侧边栏。
- Try it out：人工点「调试」→ 填参数 →「发送」，确认 `result=true`。程序化驱动多通道已试尽仍失败，不要在这上面耗时间。
- SSO 环境：静态资源可能 200，业务接口 302/210；用真实登录态或 cookie 文件复验，不要把 302 当文档失败。
- 无头截图：load 事件早于 XHR 完成，需等待异步渲染；隐藏视口下 a11y 快照 `innerText` 恒空，改用 `textContent` 或 CDP 快照。

## 第 6 步：升级与生产

升级：

1. 换版本 / 换 jar，用 `--force` 重新解压并覆盖 `doc.html`、`webjars/`、`img/`。
2. 重新注入垫片（marker=1）。
3. 重跑静态验收 + 浏览器截图。
4. 记录版本与 SHA256；旧版本目录保留到验收通过。

生产：

- 默认排除 `<WEBROOT>/docs`；只在测试环境投放。
- 确需生产开放：先明确鉴权 / 白名单方案，单独审批；不要静默加匿名放行。
- 示例与页面禁止真实数据、内网地址、凭据。

## 故障速查

| 现象 | 根因 | 处置 |
|---|---|---|
| doc.html 404 | 静态根 / contextPath 错 | 跑前置探针，修 docBase / contextPath |
| doc.html 200 但空白，网络里 swagger-config 404 | 无扩展名被 JFinal 拦截 | 注入垫片；确认在 app 脚本之前 |
| swagger-config.json 404 | 放错目录 | 必须在 `<DOC_DIR>/v3/api-docs/` |
| 分组在但规范 404 | `urls[].url` 错 / 带 contextPath | 改成 `./v3/api-docs/<group>.json` |
| Try it out 打到错误前缀 | `servers[0].url` 错 | 填 `<CONTEXT_PATH>`；paths 含完整前缀 |
| CSS/JS 404 | 只拷了 doc.html | 整树拷贝 `META-INF/resources/*` |
| 升级后文档又空 | 垫片被新 doc.html 覆盖 | 重新注入，marker=1 |
| 静态 200、接口 302/210 | SSO / 拦截器 | 带登录态验收；白名单单独审批 |
| 截图白壳 | XHR 未完成 | 等待异步渲染 / 慢脚本拖住 load |
| 自动化点发送无请求 | 提交受事件信任链限制 | 人工点一步；未验证如实标注 |

更多错误签名与升级/生产清单见 `references/troubleshooting.md`。

## 资源

- `scripts/install-knife4j-ui.sh`：下载 / 解压 / 落位 / 拷规范 / 写 config / 幂等注入垫片；支持 `--dry-run`、`--jar`、`--sha256`，`--help` 看参数。
- `scripts/verify-knife4j-static.mjs`：Node 版验收（不跟随重定向，支持认证头、期望/禁止 path、404 对照）。
- `scripts/verify-knife4j-static.sh`：curl 版验收（精确 path 数、`servers[0].url`、cookie 文件、`--allow-no-shim`）。
- `assets/doc-html-shim.html`：已验证的 XHR/fetch 垫片片段（含 `Request` 对象重建）。
- `assets/swagger-config.template.json`：swagger-config 模板。
- `references/verified-playbook.md`：实测命令、慢加载截图法、深链、失败日志与证据。
- `references/troubleshooting.md`：错误签名、升级/生产清单、证据与边界。

## 来源与适用范围

2026-10-13 在 某遗留系统（JFinal 2.2，contextPath `/MonitorAppPro`）实测：UI 4.5.0、静态三件套、5 接口规范、浏览器截图与 200/404 对照通过；Try it out 的程序化提交降级为人工 1 步。换框架 / UI 版本先重跑前置探针与第 5 步验收，不要直接套用。

原 `knife4j-static-docs` 已停用（移入 `~/.qoder/skills-disabled/`，可回退）：其 Node 验收脚本、实测 playbook 与 `Request` 垫片分支已并入本技能。
