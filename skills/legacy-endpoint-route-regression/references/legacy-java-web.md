# Java 遗留站的路由枚举与打点

适用于 Spring MVC 与 JFinal 两代 Java Web（无单测 / 无构建链）的路由级回归。主线判据见 [../SKILL.md](../SKILL.md)。

## 1. 枚举路由全集

**Spring MVC**（源码侧，最可靠）：

```bash
# 类级与方法级映射一起抓，保留文件与行号便于回溯
grep -rn --include=*.java -E '@(RequestMapping|GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping)' src/main/java \
  | grep -v '/test/' > /tmp/routes-spring.txt
wc -l /tmp/routes-spring.txt
```

类级 `@RequestMapping("/foo")` 与方法级 `/bar` 需要拼接成完整路径；拼接脚本要处理「类级缺省」「方法级为空串」「路径变量 `{id}`」三种情况。**只读方法级映射会漏掉绝大部分前缀**，这是清单条数对不上路由表的最常见原因。

**Spring Boot 运行期**（更贴近线上真实注册）：启动日志里 `Mapped "{[/x/y],methods=[POST]}"` 一行一条，直接从启动日志抽取比读源码更准（源码里的条件装配可能在运行期不生效）：

```bash
grep -a 'Mapped "' <启动日志> | sed -E 's/.*Mapped "(.*)".*/\1/' | sort -u
```

**JFinal**：路由在 `configRoute(Routes me)` 里 `me.add("/x", XController.class)` 集中声明，方法名即 action 名：

```bash
grep -rn --include=*.java 'me.add(' src | head -50
```

JFinal 的 action 是 `/<controller>/<method>`，控制器类里所有 `public void` 方法（排除 `index`）都是可达入口——按方法名拼路径即可生成清单，比 Spring 更机械。

**nginx 入口侧**：确认外部路径与后端路径的映射（有前缀改写时打点必须打外部路径）：

```bash
grep -n -E 'location|proxy_pass' /etc/nginx/conf.d/*.conf
```

## 2. 打点

```bash
# 最简报文；-o /dev/null 只看状态码，-sS 显示错误但不打进度
curl -sS -o /tmp/probe.body -w '%{http_code} %{content_type}\n' \
  -X POST 'http://<host>:<port>/<path>' \
  -H 'Content-Type: application/json' -d '{}'

# 负对照：随机段，必须 404
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' \
  'http://<host>:<port>/__probe_not_exist_20260101/x'
```

- 需要登录态的入口：先取一次 token，再在 `-H 'Authorization: ...'` 里带上；拿不到 token 时把结果记成「路由存在、鉴权未通过」，不要记成通过。
- Git Bash 传中文或含 `&` 的 URL 时注意引号；`?a=1&b=2` 必须整体加引号，否则 shell 会把 `&` 当前后台执行。
- 状态码与 body 一起看：`curl -sS ... | head -c 400` 看业务码，很多网关固定 HTTP 200 + body `code`。

## 3. 结果归类

| 现象 | 含义 | 下一步 |
|---|---|---|
| 200 + `text/html` | 多半是前端回退或错误页 | 不是后端路由证据，换 `Accept: application/json` 或加正确 URL 前缀 |
| 401 / 403 | 路由在，鉴权拦住 | 取 token 重打，或标注未验证到功能层 |
| 405 | 路由在，HTTP 方法不符 | 核对方法是否被本轮改动 |
| 415 | 路由在，`Content-Type` 不符 | 补 header 重打 |
| 400 / 500 | 路由在，业务/报文问题 | 走 A/B 归因（主线第 4 节） |
| 404（应存在的入口） | 路由丢失 | 判红：查前缀、方法、条件装配、拦截器注册 |

## 4. 注意

- 空报文打到写入口可能真落库；先看 controller 里是「校验在前」还是「直写在前」，直写的入口改用不存在的 id / 必填置空。
- 有 `@Transactional` 的回滚只在抛异常时生效，被 catch 后仍可能提交——不要用「异常已抛」代替「行数不变」的证据。
- 遗留站常有多个部署实例（nginx 上游多个 backend），只打一个实例会漏掉「只有其中一台是旧包」的情况；按 `target-host-verification` 先确认实例清单。
