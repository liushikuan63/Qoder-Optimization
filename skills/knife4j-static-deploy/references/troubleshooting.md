# knife4j 静态部署：故障与运维参考

## 证据来源与适用边界

- 2026-10-13 在 某遗留系统（JFinal 2.2，contextPath `/MonitorAppPro`）实测：UI `knife4j-openapi3-ui:4.5.0`、静态三件套、5 接口 OAS3 规范、浏览器截图、200/404 对照通过；资产部署面约 8.4MB。
- Try it out 的程序化提交多通道失败，定案为人工点 1 步：「调试」→ 填参数 →「发送」。
- 换框架、UI 版本、contextPath 先重跑前置探针与验收脚本，不要把本文件当万能结论。

## 错误签名 → 根因 → 处置

| 现象 | 根因 | 处置 |
|---|---|---|
| `doc.html` 404 | 静态根 / contextPath 配错；war 未展开或 docBase 不对 | 跑前置探针；确认 `<WEBROOT>` 是容器实际服务的目录，URL 前缀是 `<CONTEXT_PATH>` |
| `doc.html` 200 但页面空白，网络里 `.../v3/api-docs/swagger-config` 404 | JFinal filter 对无扩展名路径直接 404 | 注入垫片；确认在 `webjars/js/app.*.js` 之前执行，marker 各 1 次 |
| `swagger-config.json` 404 | 放错目录 | 必须在 `<DOC_DIR>/v3/api-docs/swagger-config.json`，与 `doc.html` 同级的 `v3/api-docs/` 下 |
| 分组能显示但规范 404 | `urls[].url` 错误，或带了 contextPath | 用 `./v3/api-docs/<group>.json`，相对 doc.html 目录解析 |
| 规范请求打到根路径 / 错误前缀 | 自动化 fetch 用了根相对 URL，或 `configUrl` 写错 | 浏览器里看实际请求；`configUrl` 保持 `./v3/api-docs/swagger-config`，由垫片改写 |
| Try it out 打到错误 host / 前缀 | 规范 `servers[0].url` 错误 | 填 `<CONTEXT_PATH>`（如 `/MonitorAppPro`）；`paths` 含完整业务前缀 |
| CSS / JS 404，页面无样式 | 只拷了 `doc.html` | 整树拷贝 `META-INF/resources/*`（`doc.html` + `webjars/**` + `img/**`） |
| 升级 UI 后文档又空白 | 新 `doc.html` 覆盖了旧文件，垫片丢失 | 重新注入；验收断言 `knife4j-static-shim:start` 存在 |
| 静态资源 200，业务接口 302 / 210 / 401 | SSO / 拦截器 | 带真实登录态或 cookie 文件验收；白名单需单独审批，默认不开放匿名 |
| 无头截图只有白壳 / 文件很小 | load 事件早于 XHR 完成 | 等待异步渲染（慢脚本拖住 load、等网络静默或增加等待时间）后再截图 |
| 截图正常但 grep 方法名 0 | 侧边栏显示 operation `summary`，不是方法名或 path | 断言 summary、分组名或截图；不要用方法名 grep DOM |
| 隐藏视口 a11y 快照内文恒空 | 隐藏视口下 `innerText` 不计算 | 改用 `textContent` 或 CDP 快照 |
| 自动点「发送」无请求 | 提交控件受事件信任链限制，多通道尝试失配 | 人工点一步；未人工验证时写「未验证（需人工点击发送）」，不要宣称通过 |
| 垫片存在但 fetch 路径未改写 | `Request.url` 只读，赋值被忽略；或页面处于 strict mode | knife4j 4.5.0 走 XHR，通常不受影响；若换版本后仍 404，改为构造新的 `Request` 或改用服务端路由 |
| 验收脚本报一堆 FAIL，但浏览器打开页面正常 | Git Bash 把 `/` 开头的参数值改写成 `D:/software/Git/...`；或只设 `MSYS_NO_PATHCONV=1` 导致脚本内部 `/tmp` 响应体没落盘（HTTP 码仍 200＝静默假红） | 验收前 `export TMPDIR="$(cygpath -m /tmp)" MSYS_NO_PATHCONV=1`；安装脚本不带这两个变量（内部用 `pwd` 生成绝对路径） |

## 升级检查清单

1. 记录旧版本、旧 jar SHA256、旧资产目录；保留旧目录到新版本验收通过。
2. 用新 jar 重新解压 `META-INF/resources/*`，覆盖 `doc.html`、`webjars/`、`img/`。
3. 重新注入垫片，断言 marker start/end 各 1 次。
4. 重新拷贝规范（若版本随之更新），确认 `swagger-config.json` 的 `urls[].url` 指向新文件名。
5. 跑 `verify-knife4j-static.sh`，再打开真实浏览器截图；网络面板无 404/500。
6. 记录新版本与 SHA256，更新部署说明。

## 生产检查清单

- [ ] 生产部署是否排除 `<WEBROOT>/docs`？默认排除，只在测试环境投放。
- [ ] 若必须开放：鉴权 / 白名单方案已明确并获批；没有静默加匿名放行。
- [ ] 规范与示例无真实数据、内网地址、凭据。
- [ ] 文档目录的静态资源缓存策略已确认；升级后客户端不会长期命中旧 `doc.html`。
- [ ] 生产 `contextPath` 与规范 `servers[0].url` 一致。

## 证据记录建议

- UI 版本、jar SHA256、资产大小、部署路径、contextPath。
- curl 状态码：`doc.html`、`app.js`、`swagger-config.json`、每组规范、编造路径对照。
- 浏览器截图路径与截图时间；Try it out 是否人工验证。
- 未验证项明确标注原因（例如未登录环境、未部署生产）。

## 边界

- 不引入 knife4j / springfox / springdoc / swagger 的任何 jar，不改 pom。
- 不承诺 Try it out 的全自动提交；提交动作属于人工验收项。
- 不默认开放生产匿名访问。
- 本文件不替代实际网络请求取证；UI 版本变化时先看它请求了什么。
