---
name: jfinal-patch-deploy-verify
description: "JFinal 遗留 Java Web（无 Maven / 纯 class 补丁）的远端发布与三态验收：javac 固定 classpath 编译 → pscp 逐类上传 WEB-INF/classes → restart 后按 `Server startup in` marker 判就绪（不看端口/脚本回显）→ 正向业务 JSON + 不存在路径 404 负对照 + 跨接口回归；只读 MCP 不能写库时改用应用同款 JDBC 执行 SQL。触发词：JFinal 补丁发布、class 上传、pscp、restart-tle、Server startup marker、三态验收、dbhub 只读。"
---

# JFinal 补丁式远端发布与三态验收

适用 JFinal / 无容器 / 无 Maven 构建的 war 部署面，"改几个 .class + 可选静态资源"的微补丁发布。

## 一、适用场景与边界

**适用**：
- JFinal 2.x/3.x 手写路由 + ActiveRecord 项目
- 改动范围 = 少量 .class + 可选前端静态资源
- 部署面 = 远端 tomcat 的 `webapps/<context>/WEB-INF/classes/...`
- 本机无完整构建环境（缺兄弟工程 / 共享库树），只能 `javac` 直编

**不适用**（走其他技能）：
- 纯 Maven 构建的整包发布 → `springboot-jar-deploy-and-probe` 或项目既定打包链
- 需要改 pom / 加依赖 / 改 web.xml → 必须走完整构建
- 本机可完整构建 → 优先走 war 包部署，不走 class 补丁

**与 `legacy-java-webapp-boot-verification` 的边界**：
- 本技能 = 远端补丁发布 + 三态验收
- `legacy-java-webapp-boot-verification` = 本机启动取证（无测试遗留应用的就地启动）
- 两者互补：本机验证通过 → 远端补丁发布 → 远端三态验收

## 二、现场事实模板（开工前必采）

每次发布前先采集以下事实，**不硬编码具体值**（端口/路径/JDK 版本可能随环境变化）：

| 项 | 采集命令 | 备注 |
|---|---|---|
| docBase 路径 | `grep docBase server.xml` | 部署面根目录 |
| catalina.out 路径 | `grep -r catalina.base conf/` + `ls logs/` | 持续 append 的启动日志 |
| 业务端口 | `grep Connector server.xml` | 含 contextPath |
| contextPath | 配置或 `TLEConfig.main` 第三参数 | 硬约定，改一处全改 |
| JDK 绝对路径 | `which java` + `readlink -f` | 远端可能有多个 JDK |
| 同机兄弟容器 | `ps -ef \| grep catalina.home` | 按 `catalina.base` 区分，**勿误重启** |
| 启动 marker 原文 | `grep -E "startup\|started\|JFinal" logs/catalina.out \| tail -20` | 不同项目 marker 不同 |
| 当前运行 PID | `ps -ef \| grep catalina.home=<path>` | 用于重启后比对 |

**启动 marker 示例**（瀚高 TLE 现场）：
```
org.apache.catalina.startup.Catalina.start Server startup in 8493 ms
```

**注意**：JFinal 默认 "Welcome To The JFinal World" 可能被 `MonitorAppConfig` 改造过，**不要依赖默认输出**，以现场 grep 到的 marker 为准。

## 三、CSLB 五步流水线

### C — Compile（javac 固定 classpath 编译）

```bash
javac -encoding UTF-8 \
  -cp "<远端WEB-INF/classes>:<远端WEB-INF/lib/*.jar>" \
  -d <tmp>/classes \
  <sources>
```

**关键点**：
- classpath 必须锁死**远端同款** JDK 与 lib 树（本机 lib 可能与远端不一致）
- 不依赖本机 Maven（纯 Maven 编译不过的场景）
- 编译产物目录结构必须与远端 `WEB-INF/classes/` 一致（按包路径）
- 编译失败先怀疑 classpath 不完整，不要先改代码

### S — Send（pscp 逐类上传 + 备份）

**先备份远端旧 class**：
```bash
tar -czf /home/<user>/back/<app>-deploy-backup/<时间戳>/<batch>.tar.gz \
  <WebRoot或WEB-INF下的目标文件与目录>
```
备份要含**路由注册点**（如 `TLEConfig.class`）+ 同包目录，回滚只需反向拷贝。

**上传**：
```bash
pscp -r <local>/classes/com/... user@host:<docBase>/WEB-INF/classes/com/...
```

**同时上传静态资源**（如有）：
```bash
pscp -r <local>/WebRoot/docs/... user@host:<docBase>/docs/...
```

### L — Launch（restart 脚本 + startup marker 判就绪）

远端执行 `restart-<app>.sh`（含 CATALINA_PID 文件 + 优雅 SIGTERM + 失败 SIGKILL）。

**关键坑**：
> ⚠️ **restart 脚本回显的 `tail -5` 是历史 marker，不是本轮启动**
>
> restart 脚本内部会 `tail -5 catalina.out` 显示最近几行，但那几行可能是**上一次启动**的 marker。必须再执行：
> ```bash
> tail -n 50 /path/to/catalina.out
> ```
> 看到**本轮 PID 对应的** `Server startup in XXXX ms` 才算就绪。

**就绪判据（三条同时满足）**：
1. 新 PID ≠ 旧 PID（`ps -ef | grep catalina.home=<path>`）
2. 端口绑定新 PID（`netstat -tlnp | grep :<port>`）
3. `Server startup in` 出现在 `tail -n 50 catalina.out` 末尾（且时间戳 = 本轮重启时间）

### B — Business verify（三态验收）

见下一节。

### 记录（落盘关键事实）

- 新 PID、启动耗时
- 路由注册串（`strings TLEConfig.class | grep '/tle/'`）
- 备份目录路径 + md5
- 三态验收结果（正向/负向/回归）

## 四、三态验收判据（每条都要能失败）

### 1. 就绪态（应用已启动）

- ✅ 新 PID ≠ 旧 PID
- ✅ 端口绑定新 PID
- ✅ `Server startup in` 出现在 tail 末尾
- ❌ 只看 restart 脚本回显 = 假绿
- ❌ 只看端口绑定 = 假绿（端口绑定时应用未必就绪）

### 2. 正向态（业务接口返真实 JSON）

- ✅ 业务接口返 JSON 且关键字段与预期一致
- ✅ 字段值与本机验证口径一致（如 count=32、typelist 长度 8）
- ❌ 返 SSO 302 或 210+JSON = 未通过 SSO 拦截，不是业务响应
- ❌ 返 `{"result":false,"info":"后台服务异常"}` = 应用已启动但业务逻辑有问题

**SSO 拦截规律**（`sso.active=true` 时）：
- 普通 GET → 302 + `Location: http://<host>:<sso-port>/tologin?service=<encoded URL>`
- XHR（`X-Requested-With: XMLHttpRequest`）→ HTTP **210** + `{"errorCode":"SYS_1001",...}`
- `.js` 后缀走 tomcat static handler 直返（200 或 404），旁路 SSO

**业务 JSON 真实验收路径**（浏览器桥接 SSO）：
1. `mcp__browser-use__navigate_page` 到 `<host>:<sso-port>/tologin?service=<enc(完整业务URL)>`
2. 浏览器自动重定向到 SSO 登录页，`mcp__browser-use__fill` 密码框，`mcp__browser-use__click` 提交
3. 302 回业务 URL 后，`mcp__browser-use__evaluate_script` 同源 fetch 其它业务接口拿真实 JSON

**凭据保护**：业务用户名/口令走用户当轮提供，**不入文件/汇报/记忆**。

### 3. 负向态（不存在路径 404）

- ✅ 不存在路径返 404（证明路由表未污染）
- ❌ 返 302 = 被 SSO 拦截（负对照失效，需改用 SSO 桥接通道）
- ❌ 返 200 = 路由表污染（有默认路由兜底）

**跨接口回归**：
- 至少一条**未改动的同模块接口**返正常 JSON
- 证明本次补丁未破坏存量功能

## 五、写库通道选择

**场景**：补丁发布后需要执行 SQL（如新增字典、初始化数据），但 dbhub MCP 只读。

**替代方案**：
- 用应用同款 JDBC 工具（如项目内 `DevDb` + properties）执行 SQL 文件
- 命令示例：`java -cp "<jdbc-driver>:<app-classes>" DevDb run <sql-file>`

**禁止**：
- ❌ 为绕限制新建直连连接（凭据保护红线）
- ❌ 把口令明文写入脚本或日志
- ❌ 用 `psql` / `sqlplus` 直连（凭据不落盘纪律）

**判据**：
- ✅ SQL 执行成功 + `SELECT` 验证数据已写入
- ❌ 只执行不验证 = 假绿

## 六、已知坑清单

### 1. restart 脚本假就绪陷阱
- **现象**：restart 脚本回显 `tail -5 catalina.out` 显示 `Server startup in 8493 ms`，但应用实际未启动
- **根因**：`tail -5` 显示的是**上一次启动**的 marker
- **解法**：必须 `tail -n 50 catalina.out` 看本轮 PID 对应的 marker

### 2. SSO 拦截非 .js 路径
- **现象**：`curl` 直连业务接口返 302 或 210，不是业务 JSON
- **根因**：`sso.active=true` 时所有非 `.js` 路径先经 SSO 鉴权
- **解法**：业务 JSON 验收走浏览器桥接 SSO（见第四节）

### 3. hibis-back 真实反代端口与内网端口不一致
- **现象**：用 8284 直连 POST `/hibis-back/oauth/login` 返 500"内部异常"或"用户名为空"
- **根因**：8284 是内网端口，8183 是 nginx 对外端口
- **解法**：SSO 桥接走 32:8183，不用 8284

### 4. 同源 fetch 必须用完整 URL
- **现象**：`fetch('/tle/...')` 在跨域路径解析时返 404
- **根因**：相对路径在浏览器桥接层被解析错误
- **解法**：统一用 `http://<host>:<port>/<contextPath>/...`

### 5. `mcp__browser-use__evaluate_script` 字段名
- **现象**：传 `script` 字段报错
- **根因**：schema 强约束用 `function` 字段
- **解法**：用 `function` 不是 `script`

### 6. `mcp__browser-use__wait_for` 字段格式
- **现象**：传 `text: ["string1", "string2"]` 报错
- **根因**：schema 要求 array of array
- **解法**：用 `text: [["string1"], ["string2"]]`

### 7. TLEConfig.class 是路由注册关键
- **现象**：上传新 Controller 但忘传 TLEConfig.class，接口 404
- **根因**：JFinal 路由在 `TLEConfig.configRoute` 注册，Controller 类存在但未注册 = 不可访问
- **解法**：补丁含新 Controller 时，**必须同时上传 TLEConfig.class**

### 8. devMode 工作副本为 true
- **现象**：远端生产环境行为与本机不一致
- **根因**：本机 `devMode=true`（免登录调试），生产必须 `false`
- **解法**：编译前确认 `tle.properties` 的 `devMode` 值；**不要把本机的 devMode=true 带到远端**

---

## 证据缺口（待补强）

本技能基于以下证据创建：
- 用户请求 JSON（描述技能目标与范围）
- 项目记忆 `reference-tle-169-patch-deploy-20261014`（8 天前快照）
- 项目记忆 `reference-tle-169-business-json-verification-20261014`（8 天前快照）
- 项目 AGENTS.md（JFinal 技术栈与验收口径）

**未读到的来源**：
- 来源会话 `14805670-1fcb-4a62-8bba-e931301bb6a4` 中的用户纠正细节
- 来源会话中的失败案例与根因分析
- 来源会话中已验证的具体步骤与判据

**待补强项**（后续会话可 Edit 补入）：
- 用户纠正的具体内容（如"不要这样做"的反例）
- 失败案例的根因与解法（如 classpath 不完整的典型场景）
- 已验证的具体判据（如 count=32 的三向互证细节）

补读方式：`mcp__builtin__read_chat_session({ sessionId: "14805670-1fcb-4a62-8bba-e931301bb6a4" })`

---

## 关联

- 本机启动取证：`legacy-java-webapp-boot-verification`
- 169 补丁式发布现场事实：项目记忆 `reference-tle-169-patch-deploy-20261014`
- 169 业务 JSON 验收路径：项目记忆 `reference-tle-169-business-json-verification-20261014`
- SSO 拦截与配置：项目记忆 `project-tle-sso-intercept-and-config-update`
- 凭据保护红线：全局 AGENTS.md「操作安全红线」节
