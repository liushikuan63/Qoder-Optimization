---
name: springboot-jar-deploy-and-probe
description: 内网 Spring Boot 单体服务「本机启动验证→真机换 jar→探针验收→回滚收敛」：Unable to find a suitable main class、BindException/端口占用/双进程、手算 SQL 对照、无 token 401 对照、不存在路径 404 对照、中文探针 unicode 转义、以 Started 日志判就绪、换 jar 后仍跑旧代码。触发词：部署/换 jar、重启服务、探针验收、有效配置真源、fat jar 内容核对。
---

# Spring Boot 单体服务：本机启动 → 换 jar 部署 → 探针验收

内网 Spring Boot fat jar 服务的完整交付链：本机先起、真机换包、探针验收、出事能回滚。每步判据可失败，每步留证据（退出码 / md5 / 日志行）。

## 适用范围与前置

- Maven 多模块工程，产物是 fat jar（`-pl <模块> package` 可独立打包）；部署机为 Linux，能 ssh + scp，服务目录有 `start.sh` / `stop.sh`——没有就先只读确认现网启动方式，勿凭猜启动。
- 服务器地址、jar 绝对路径、端口、日志文件名：查项目记忆或服务清单，不在本文档。
- 纪律：生产服务启停属风险动作，按用户授权范围执行；一切 kill/stop 先只读预览命中 PID 再动手。

## 1. 本机启动前置（部署前先本机起一遍）

1. **先 install 根 pom 与上游模块**，否则单独 run 时依赖模块解析失败（离线模式报 `Cannot access central ... in offline mode`）：
   ```bash
   mvn -o install -N -DskipTests                                  # 根 pom
   mvn -o install -pl <上游模块A,B,C> -DskipTests
   ```
2. **`spring-boot:run` 禁带 `-am`**：
   ```bash
   mvn -o spring-boot:run -pl <应用模块>
   ```
   带 `-am` 时 spring-boot:run 的 default-cli 会先在 reactor 首个模块（父 pom）执行，报 `Unable to find a suitable main class, please add a 'mainClass' property` 直接 BUILD FAILURE（2026-10-13 实测）。
3. **就绪判据＝应用自身启动完成标记行**（日志出现 `Started XxxApplication in ...`），不要用端口轮询猜——端口起来不代表 Spring 上下文就绪。
4. 本机起不来（缺依赖）如实标注「未做本机运行验证 + 原因」，降级为「编译 + 静态 + SQL 对照」，把运行验收留给部署窗口；不要硬凑环境装出假启动。

## 2. 部署七步（严格顺序，每步有判据）

1. **package**：`mvn -o package -pl <应用模块> -DskipTests`。判据＝真实退出码 `PACKAGE_EXIT=0`（管道后用 `${PIPESTATUS[0]}` 取，别被 `| tail` 吞掉）+ 记录本地 `md5sum` 产物值。编译/打包退出码是整条链的第一个判据。
2. **scp 到 `.new` 临时名**：`scp <jar> <user>@<host>:<dir>/<jar>.new-<标记>`——先传临时名，不覆盖在用文件。标记用本轮语义（如 `param`、`auth`），多轮部署靠它区分。
3. **服务器端 md5 比对**：`ssh <user>@<host> "md5sum <dir>/<jar>.new-<标记>"` 与本地值比对；**不一致就停，不动服务**。
4. **备份现役 jar**：`ssh <user>@<host> "cp -p <dir>/<jar> <dir>/<jar>.bak-<YYYYMMDD>-<标记>"`。备份命名带日期 + 本轮标记，回滚与多轮部署都靠它定位。
5. **只读预览现网进程/端口（不可省）**：按端口与 jar 绝对路径找 PID（`ss -ltnp` / `ps`），确认「谁在跑、cmdline 指向哪个 jar、起了多久」。**禁止沿用上次观察的旧状态**——两次观察之间他人可能已启动服务（实测：15:54 别人启动旧版 → 15:59 直接 start → 双进程 + BindException）。grep 匹配串用方括号防自匹配（`"[l]hrt-xxx.jar"`），且只认 cmdline 以 `java` 开头、能对上 jar 绝对路径的进程。
6. **stop → mv → start**：`stop.sh`（等真退出，见 §4）→ `mv <dir>/<jar>.new-<标记> <dir>/<jar>`（原子换名）→ `start.sh`。
7. **日志确认启动完成**：tail 启动日志等 `Started` 标记行（冷启 1–3 分钟、IO 争用更久，轮询窗口给足）；再按本次启动时间戳切段 grep `ERROR`/`Exception`，**本次启动 0 异常**才算数。start.sh 多为 `>>` 追加同一日志文件，多进程日志混在一起，务必按时间戳切段，历史旧异常不算本轮的。

关键认识：**java 启动时把 jar 读进内存，之后替换磁盘文件不影响运行中进程**——「jar 已换」≠「新代码已生效」，必须以「重启 + 新进程 + Started 行」为准。

## 3. 探针验收组（每条都要能失败）

对部署后的服务逐条跑，全绿才算交付：

1. **业务查询 vs 手算 SQL 对照**：接口返回的统计数/明细与同库直连 SQL 现查结果一致。判据写成「与手算 SQL 一致」，不硬编码当前行数——硬编码会随数据变化假绿/假红。
2. **无 token 对照**：不带凭据请求受保护接口 → 期望明确的未认证响应（如 HTTP 200 + body `code=401`）；返回 200 或 500 都说明鉴权行为变了。
3. **不存在路径 404 对照**：请求不存在的路径 → 期望 404。防「全兜底返回 200」的假绿；api-docs 断言同理——新路径必须出现 + 不存在路径名必须不出现。
4. **不存在 id 对照**：详情接口传不存在的主键 → 期望空数据或业务错误码，不应 500。
5. **中文探针用 `\u` 转义**：curl 直发中文受终端 locale 影响，服务端可能收到 `????` 乱码——那是客户端编码假象，不是接口缺陷。JSON body 一律 Unicode 转义（`{"name":"\u4e16\u535a"}`，或 node fetch 里 `'\u4e16\u535a'`），GET 用手写 UTF-8 百分号编码（`?name=%E4%B8%96%E5%8D%9A`）。消除客户端编码变量后再下结论；必要时看服务端 SQL 参数打印还原实际收到的值（实测：转义后 total=1 命中，服务端日志显示此前收的是乱码）。
6. **GET/POST 全覆盖**：同一查询两条路都测（实测过 POST/GET 行为不一致的缺陷）。涉及改请求方式的决策，先向用户说明影响再询问，不擅自改——用户明确纠正过此点。
7. **留证据**：每个探针记录时间、URL、状态码、关键字段返回值；「全绿」汇报要能说出本轮命令与判据，说不出的标「未验证」。

## 4. 回滚与异常收敛

- **回滚**：`stop.sh` → `cp -p <dir>/<jar>.bak-<日期>-<标记> <dir>/<jar>` → `start.sh` → 日志 Started 复验 + 探针复跑。
- **双进程**：按端口找到占用者与本轮 start 的 PID，**按 PID 精确 kill，禁 `pkill -f 宽模式`/通配**。杀别人启动的进程前先确认它跑的是旧代码（jar 已换但进程没重启 → 内存里还是旧字节码），处置过程写进汇报。
- **BindException（地址已在使用）**：端口冲突而失败的启动进程可能滞留不退（`Sl` 状态）——先 `grep 'BindException\|Port <端口>\|APPLICATION FAILED'` 启动日志确认失败原因，再按 PID 清场，最后单进程重启 + Started 复验。
- **stop.sh 假成功**：`kill "$PID" && echo 已停止` 只代表信号送达。等真退出：TERM → 轮询约 20s → 仍活则 `kill -9` → 校验确实退出并清 pid 文件。

## 有效配置与接口上线证明

部署前或只读核对“接口是否现成”时，按需读 [配置与运行证据](references/effective-config-and-runtime.md)：确认配置真源、内容级产物摘要、本次 PID/时间和逐方法路由，区分包内存在与真实请求。只读核对不执行部署、启停或写接口探针；本技能不提供这些动作的授权。

## 5. 相邻技能边界

- `legacy-java-webapp-boot-verification`：无法构建（缺兄弟工程/私有库）的遗留应用就地取证启动——本技能面向可正常 Maven 构建的工程。
- `dual-track-server-deploy-verify`：Git 主线 / SVN 现场线双轨并存时，先判现役包来自哪条线再换包——本技能不含双轨判定。
- `frontend-hash-deploy-verify` / `frontend-deploy-base-assert-and-verify`：前端 SPA 部署与验收。
- `verify-before-claim`：验收判据与证据纪律总纲，本技能判据设计遵循它。

## 证据锚点（来源会话 19ee0306…，JSONL 归档行号）

| 主题 | 行号 | 要点 |
|---|---|---|
| `-am` 报错原文与修法 | 937 / 1174–1175 | default-cli 在父 pom 报 main class；先 install 根 pom + 上游模块 |
| 首次部署七步实跑 | 1380–1409 | `.new-wzs` 临时名 + 服务器端 md5 比对 + `.bak-20261013-wzs` 备份 |
| 免认证轮部署 | 1762 | `.new-auth` 上传 + md5 核验 |
| 传参修复 + 双进程事故 | 2016–2057、2145/2147 | `.new-param`；`BindException: 地址已在使用`；按 PID 收敛单进程（终态 PID 12049） |
| 中文 `\u` 转义实证 | 2002–2010 | 服务端收 `????(String)` 乱码 → Unicode 转义后 total=1 |
