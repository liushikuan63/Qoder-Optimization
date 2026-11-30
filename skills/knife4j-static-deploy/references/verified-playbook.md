# Knife4j 静态文档：已验证 playbook

## 验证基线（2026-10-13）

- 后端：JFinal 2.2（非 Spring），Java 8，war 的 `WebRoot` 作为静态根，contextPath 非根（用 `<CONTEXT_PATH>` 表示）。
- UI：`com.github.xiaoymin:knife4j-openapi3-ui:4.5.0`，从阿里云 public Maven 镜像下载，jar 约 3.6MB。
- 结果：5 个 path / 9 个 schema 正常渲染；静态 200/404 对照通过；无头截图可见分组与 5 个 operation summary。
- 唯一降级：Try it out 的「发送」程序化点击未接通，保留人工 1 步（详见第 6 节）。
- 本轮零 Java 依赖、零 pom 改动。

## 1. 资产获取与落位

```bash
# 1) 确认坐标与版本（可跳过，直接下固定版本）
curl -s --max-time 20 \
  "https://maven.aliyun.com/repository/public/com/github/xiaoymin/knife4j-openapi3-ui/maven-metadata.xml" | head -30

# 2) 下载 4.5.0
curl -s -o knife4j-openapi3-ui-4.5.0.jar -w "HTTP=%{http_code} size=%{size_download}\n" \
  "https://maven.aliyun.com/repository/public/com/github/xiaoymin/knife4j-openapi3-ui/4.5.0/knife4j-openapi3-ui-4.5.0.jar"

# 3) 解包
mkdir -p ui && cd ui && unzip -o -q ../knife4j-openapi3-ui-4.5.0.jar
find . -maxdepth 5 -name doc.html

# 4) 落位：META-INF/resources/* 全量拷到静态根
DST="<WEBROOT>/docs/knife4j"
mkdir -p "$DST"
cp -r META-INF/resources/* "$DST/"
ls "$DST"        # 期望：doc.html、webjars/、img/ 等
du -sh "$DST"    # 实测约 8.4MB / 72 文件
```

Windows 没有 `unzip` 时可用 Git Bash 的 `unzip`，或把 jar 复制为 zip 后用资源管理器解压。不要改 `doc.html` 里 `webjars/**` 的相对路径。

## 2. OpenAPI 规范真源

仓库内维护唯一真源：`docs/api/openapi-<group>.json`；部署副本：`<WEBROOT>/docs/knife4j/v3/api-docs/<group>.json`。

关键字段：

```json
{
  "openapi": "3.0.3",
  "info": { "title": "<文档标题>", "version": "1.0.0" },
  "servers": [{ "url": "<CONTEXT_PATH>" }],
  "tags": [{ "name": "<tag>", "description": "<分组说明>" }],
  "paths": {
    "/<业务前缀>/<方法名>": {
      "get": {
        "tags": ["<tag>"],
        "summary": "<侧边栏显示文案>",
        "parameters": [
          {
            "name": "month",
            "in": "query",
            "required": true,
            "schema": { "type": "string", "pattern": "^\\d{4}-(0[1-9]|1[0-2])$" },
            "example": "2026-10"
          }
        ],
        "responses": {
          "200": {
            "description": "统一信封",
            "content": {
              "application/json": {
                "example": { "result": true, "info": "操作成功", "count": 0 }
              }
            }
          }
        }
      }
    }
  }
}
```

- `servers[].url` 必须是 contextPath，不能是 origin；Try it out 会拼在 path 前。
- `paths` 的 key 要包含业务前缀，不能只写方法名。
- `summary` 必填：knife4j 侧边栏显示 summary，不显示 path / method 名。
- 多分组时，每个分组一个 JSON，并在 `swagger-config.json` 的 `urls` 里各列一项。
- 字段与真实接口逐项对齐（参数、默认值、响应键）；示例全部虚构。

校验：

```bash
node -e '
const fs=require("fs");
const s=JSON.parse(fs.readFileSync("docs/api/openapi-<group>.json","utf8"));
const paths=Object.keys(s.paths||{});
console.log("paths="+paths.length);
console.log(paths.join("\n"));
console.log("schemas="+Object.keys(s.components?.schemas||{}).length);
'
```

## 3. swagger-config 与垫片

`<WEBROOT>/docs/knife4j/v3/api-docs/swagger-config.json`：

```json
{
  "configUrl": "./v3/api-docs/swagger-config",
  "urls": [
    { "url": "./v3/api-docs/<group>.json", "name": "<分组显示名>" }
  ],
  "validatorUrl": ""
}
```

`urls[].url` 相对 `doc.html` 所在目录解析。实测 UI 通过 `location.pathname` 的目录 + `/v3/api-docs/swagger-config` 构造请求，所以相对路径与 contextPath 无关。

垫片片段（带 start/end 标记）：`assets/doc-html-shim.html`。安装脚本 `scripts/install-knife4j-ui.sh` 会自动幂等注入；手工注入使用同一文件内容，确保 start/end 各 1 次：

```bash
node -e '
const fs=require("fs");
const f="<WEBROOT>/docs/knife4j/doc.html";
const shim=fs.readFileSync("assets/doc-html-shim.html","utf8").trim()+"\n";
let h=fs.readFileSync(f,"utf8");
while(h.includes("<!-- knife4j-static-shim:start -->")){
  const a=h.indexOf("<!-- knife4j-static-shim:start -->");
  const b=h.indexOf("<!-- knife4j-static-shim:end -->",a);
  if(b<0) throw new Error("unterminated shim block");
  let after=b+"<!-- knife4j-static-shim:end -->".length;
  while(after<h.length && /\s/.test(h[after])) after++;
  h=h.slice(0,a)+h.slice(after);
}
const re=/(<script\b[^>]*\bsrc=["\x27]?webjars\/js\/)/i;
if(!re.test(h)) throw new Error("no webjars/js script");
h=h.replace(re, shim+"$1");
fs.writeFileSync(f,h);
console.log("injected");
'
```

若服务器原生支持无扩展名（探针 200/200），可不注入；仍注入无害。垫片只改写含 `/v3/api-docs/swagger-config` 且不含 `.json` 的 URL；`Request` 对象用 `new Request(fixed, input)` 重建（资产已处理）。
```

**验证垫片在位**：

```bash
grep -c "knife4j-static-shim" "<WEBROOT>/docs/knife4j/doc.html"   # 期望 1
```

**为什么需要**：JFinal 2.2 对无扩展名路径直接返回品牌 404 页；UI 请求的 `swagger-config` 无扩展名。实测：

```
doc.html        HTTP=200
swagger-config  HTTP=404  (Powered by JFinal 2.2)
screenstats.json HTTP=200
app.js          HTTP=200
不存在路径       HTTP=404
```

把 `swagger-config` 复制为 `swagger-config.json` 后，垫片把请求改写到 `.json`，即通。

## 4. 静态可达性验收

推荐用脚本：

```bash
node scripts/verify-knife4j-static.mjs \
  --base "http://<host>:<port><CONTEXT_PATH>" \
  --doc-path "/docs/knife4j" \
  --expect-paths "/<业务前缀>/<方法1>,/<业务前缀>/<方法2>" \
  --forbid-path "/<业务前缀>/__not_an_api__" \
  --header-file "./headers.txt"     # 可选，认证环境
```

`headers.txt` 每行一个请求头，例如：

```
Cookie: <登录态 cookie>
```

脚本不会回显头值；无认证环境不要创建该文件。

手工 curl 对照：

```bash
BASE="http://<host>:<port><CONTEXT_PATH>"
for p in \
  "/docs/knife4j/doc.html" \
  "/docs/knife4j/webjars/js/app.c31badf5.js" \
  "/docs/knife4j/v3/api-docs/swagger-config.json" \
  "/docs/knife4j/v3/api-docs/<group>.json" \
  "/docs/knife4j/v3/api-docs/swagger-config" \
  "/docs/knife4j/__missing__.html"; do
  printf "%-60s " "$p"
  curl -s -o /dev/null -w "HTTP=%{http_code} CT=%{content_type}\n" "$BASE$p"
done
```

期望：前四条 200；`swagger-config` 404（JFinal 预期）；`__missing__.html` 404。若出现 302 / 210 / 401 / 403，先处理认证，不要绕过。

## 5. 浏览器验收（慢脚本拖 load）

### 5.1 起慢服务

```bash
node -e '
const http=require("http");
http.createServer((req,res)=>{
  if(req.url.indexOf("slow.js")>=0){
    setTimeout(()=>{
      res.setHeader("Content-Type","application/javascript");
      res.setHeader("Access-Control-Allow-Origin","*");
      res.end("/*slow*/");
    },8000);
  } else { res.statusCode=404; res.end("x"); }
}).listen(8099,()=>console.log("slow-server-up"));
'
```

### 5.2 生成临时页

```bash
node -e '
const fs=require("fs");
const src="<WEBROOT>/docs/knife4j/doc.html";
const dst="<WEBROOT>/docs/knife4j/shot.html";
let h=fs.readFileSync(src,"utf8");
h=h.replace("</body>", "<script src=\"http://127.0.0.1:8099/slow.js\"></script></body>");
fs.writeFileSync(dst,h);
console.log("shot.html written");
'
```

`shot.html` 只用于本机验收，验收后删除，不要部署。

### 5.3 截图 / DOM

```bash
EDGE="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
[ -f "$EDGE" ] || EDGE="/c/Program Files/Microsoft/Edge/Application/msedge.exe"
PROF="<TEMP>/edge-knife4j"
U="http://<host>:<port><CONTEXT_PATH>/docs/knife4j/shot.html"

"$EDGE" --headless=new --disable-gpu --no-first-run --no-default-browser-check \
  --user-data-dir="$PROF" --window-size=1680,1100 \
  --screenshot="<TEMP>/knife4j-full.png" "$U"

"$EDGE" --headless=new --disable-gpu --no-first-run --no-default-browser-check \
  --user-data-dir="$PROF" --dump-dom "$U" > "<TEMP>/knife4j-dom.html"
```

### 5.4 断言什么

- 页面标题、分组名、`GET` 数量、侧边栏 operation summary（如“某月执法数量”）。
- **不要断言 path / 方法名**：侧边栏显示 summary；实测在截图已正常渲染时，`grep getMonthIllegalCount` 仍为 0。
- 分组深链实测是 `#/SwaggerModels/<分组显示名>`，不是 `#/<tag>`；更稳的是从 DOM 提取真实 `href` 或点击侧边栏。
- 优先看截图；文本断言可用无障碍快照（`textContent` / a11y tree）。隐藏视口下 `innerText` 恒空。

### 5.5 Try it out（人工）

打开某个 operation →「调试」→ 填参数 →「发送」。实测自动化点击“发送”未触发请求（事件信任链限制），所以：

- 未人工验证：写“未验证（需人工点击发送）”。
- 人工验证：记录请求/响应和截图，再写“已验证”。

### 5.6 清理

```bash
rm -f "<WEBROOT>/docs/knife4j/shot.html" "<WEBROOT>/docs/knife4j/shot-group.html" "<WEBROOT>/docs/knife4j/shot-try.html"
# 杀掉慢服务；关闭隔离浏览器 profile
```

## 6. 失败日志与纠正（2026-10-13 实测）

| 尝试 | 结果 | 纠正 |
|---|---|---|
| `--virtual-time-budget=9000` 截图 | 8,267 字节白壳，DOM 无接口文本 | 改为慢脚本拖 load |
| `--virtual-time-budget=25000` 重试 | 仍是外壳 | 同上；虚拟时间等不到 XHR |
| 慢脚本 6s + 截图 | 114,668 字节完整页面 | 采用；8–12s 更稳 |
| `#/screenstats` 深链 | 渲染空白 | 真实路由 `#/SwaggerModels/<分组名>`；从 DOM 取 href |
| dump-dom grep 方法名 | 截图正常但计数 0 | UI 显示 summary；改为断言 summary/截图 |
| 注入脚本自动点「发送」 | 无请求；DOM 中「发送」仅 1 处 | 人工点击；登记为未验证 |
| in-app 浏览器隐藏视口 | `innerText` 恒空、指针被拒 | 用 `textContent`/a11y 快照/无头截图 |

补充：`--dump-dom` 可能不包含异步渲染后的全部内容；不要把“DOM 计数 0”直接判为页面失败，先看截图与网络请求。

## 7. 部署与生产

- 静态资产随 war 的 docBase 发布：把 `WebRoot/docs/knife4j/**` 拷到部署面 docBase 对应目录。
- 用真实请求验证：`doc.html`、webjar、`swagger-config.json`、规范 JSON 均 200；编造路径 404。
- 认证：静态 `.js` 可能绕过 SSO，但 `.html` / `.json` / 无扩展名可能被拦截；以实际请求为准。开放匿名白名单需要明确批准，默认不开放。
- 生产默认排除 `docs/` 目录；确需开放时单独确认暴露面。
- 检查示例与规范不含凭据、内网地址、真实数据。
- 升级 UI 资产后：重注入垫片 → 跑静态脚本 → 重跑截图。

## 8. 本轮证据摘要

- 规范：5 个 path、9 个 schema；全部 path 命中。
- 静态：`doc.html` 200、`app.js` 200、规范 JSON 200、`swagger-config.json` 200、无扩展名 `swagger-config` 404、编造路径 404。
- 浏览器：完整页面截图可见分组与 5 个 operation summary；分组页 URL 为 `#/SwaggerModels/...`。
- 降级：Try it out 的「发送」需人工点击；其余验收通过。
