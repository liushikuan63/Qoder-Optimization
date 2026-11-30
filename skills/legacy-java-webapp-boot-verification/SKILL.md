---
name: legacy-java-webapp-boot-verification
description: "无法构建（缺兄弟工程/私有库）或零测试的遗留 Java Web 应用「就地启动取证」：依赖集配对（javap 判版本、整集切换）、javac 补丁类目录、类路径排序、以应用自身「启动完成」标记行判就绪（不等端口）、业务探针 + 不存在路径 404 负向对照、按 PID 精确收尾。触发：遗留应用起不来、NoClassDefFoundError 版本错配、改动后只能靠真启动拿证据、零测试现场系统。"
---

# 遗留 Java Web 应用：就地启动取证

## 适用与边界

**适用**：无法用构建工具构建（缺兄弟工程 / 私有库 / 无构建链）、没有测试可跑的遗留 Java Web 应用——改动后运行期证据只能靠"就地把它启动起来"拿：启动验证、改动回归、现场排错。

**不适用**：
- 能正常构建 / 有测试的项目 —— 走 `spring-boot` 的 §10 验证循环；
- 纯静态审查、纯代码阅读；
- 通用证据纪律（断言可失败、负向对照）见 `verify-before-claim`——本技能只解决"这类应用怎么跑起来并取证"。

## 总流程（七步，按序执行）

### 0 现场清点（先查再动手）

| 清点项 | 说明 |
|---|---|
| JDK | 版本与编译目标一致（如 Java 8）；用绝对路径调 java/javac，避免 PATH 命中别的 JDK |
| 依赖集 | 找**成套**依赖目录（常见 `lib/` 与 `lib-prod/` 这类多套件并存）；不要用散装单文件拼 |
| 类路径清单 | 仓库里常已有 `cp.txt` 一类清单（越早既有越好），用作 javac 的 `-cp` |
| 入口类与 contextPath | 确认 `main` 与 contextPath 的**源码口径**；产物 classes 里的旧类可能过时（见坑表②） |
| 配置来源 | 确认"资源目录优先"（加载工作副本配置，而不是产物内旧配置）；顺带查端口占用现状 |

### 1 依赖集配对：同名 jar 版本错配是首要杀手

症状：启动早期 `NoClassDefFoundError` / `ClassNotFoundException`，而失败类"明明就在 classpath 里"。

判定（javap 查引用签名）：
- 对报错类或候选 jar 里的目标类执行 `javap -p -c <TargetClass>`（必要时加 `-v`），看它引用的 API 形态——例：日志引用 `com.jfinal.log.Logger`（旧）还是 `Log`（新），即可判定属于哪一版族；
- 也可直接从异常堆栈读出期望的 API 名。

修法：**整集切换**到配套依赖集，禁止在 classpath 里混用两个版本的同名 jar——混版会以各种间接 ClassNotFound 反复出现（第一次不炸第二次炸），排查成本极高。

### 2 补丁类目录：只编本轮改动；入口类陈旧就重编

```bash
# 仅编译本轮改动文件（Windows/Git Bash；防 MSYS 改写参数）
MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' javac -encoding UTF-8 \
  -cp "target/classes;dev-local/lib-prod/*;$(cat ../../.d2/cp.txt)" \
  -d ../../.d2/patch-classes <改动文件1.java> <改动文件2.java> ...
```

- **入口类特殊处理**：产物 classes 里的旧入口类可能含**本地 hack**（如本机绝对路径当 contextPath），与当前源码不一致——只要与本次启动口径不一致，就**按当前源码把入口类一并重编进补丁目录**。
- **类路径清单常只含 jar**：必须把 app 自身的产物 classes 目录（如 `target/classes`）一并放进 `-cp`——否则 javac 会对 app 自身包全量报"程序包不存在"（本技能复跑复验时实测踩到）。
- 判据：编译退出码 0；对重编类用 `javap` / diff 与源码核对。全量 `mvn package` 不可用时，至少答出"本轮改动文件全部编过且 rc=0"。

### 3 类路径排序：顺序即语义

按此顺序拼 classpath（Windows 用 `;` 分隔、整串加引号）：

1. **资源目录**（最先，加载工作副本配置）；
2. **补丁目录**（覆盖旧 classes）；
3. 产物 classes 目录；
4. 成套依赖集（`lib*/*.jar`）；
5. 容器目录（`WebRoot/WEB-INF/lib/*.jar` 一类）。

cwd 设成应用模块根目录（入口类多以相对路径引用 WebRoot 等）。模板形状：
`res;<补丁目录>;target/classes;<lib-prod>/*;WebRoot/WEB-INF/lib/*`

### 4 就绪判定：等应用自己的"启动完成"标记行，不等端口

```bash
"<jdk>/bin/java" -Dfile.encoding=UTF-8 -cp "<按第 3 步排序>" <入口类> > <日志文件> 2>&1 &
```

- **就绪判据 = 日志里出现应用自身的"启动完成"标记行**（JFinal 系为 `Starting Complete`；其他框架自寻等价标记）。**不要以"端口可连"为准**——连接器可以在初始化完成前先开放端口，此时探针全 000 / 假失败。
- 轮询要 fail-fast：同一循环里检测 `Exception in thread "main"` / 进程提前退出 → 立即报红并打印日志尾部；设等待上限（如 60–120s），超时同样报红。
- 实测反例：初始化未完成 → 探针全 000；启动失败 → 没有标记行。"没有标记行"即可区分"没起来"与"起来了但答不了"。

### 5 取证：标记行 + 业务探针 + 404 对照

- 启动日志：启动完成行 + 配置解密行 / 模块加载行（范例：9 行「解密完成」且失败计数 0）。
- 业务探针：打真实端点（优先免登录 / 只读接口），期望 200 + 预期响应体特征。
- **负向对照（必须有）**：打一条必然不存在的路径，期望 404。没有对照组，"接口 200"证明不了路由正确。
- 响应落盘用**相对路径或 Windows 绝对路径**（Git Bash 的 `/tmp` 与原生 curl 的 `/tmp` 不是同一目录）；不回显凭据，敏感字段先脱敏再落盘。

### 6 收尾：精确停进程，端口回位

```bash
jps -l | grep <入口类>                       # 取精确 PID
powershell -NoProfile -Command "Stop-Process -Id <PID> -Force"
```

- 禁用宽匹配杀进程（`taskkill /IM`、模糊 `pkill -f`）——MSYS / 转义环境下参数常被改写，误杀风险高。
- 停完复核：端口已关（连接失败 / `000`）+ 无残留进程。

### 7 记录：证据写回项目台账

- 逐批记：改动清单 / 命令 + 关键输出摘要 / 未做与未验证项 + 原因。
- 未验证项写**销账条件**（缺什么环境、等谁解锁），不要默默省略。

## 已验证坑表（症状 → 根因 → 修法）

| # | 症状 | 根因 | 修法 |
|---|---|---|---|
| ① | 启动即 ClassNotFound（如日志 API `com.jfinal.log.Logger` 缺失） | 依赖集同名 jar 不配套：旧 `jfinal-ext-3.1.0.jar` 引用旧 API `Logger`，与本机 jfinal 的 `Log` 冲突 | `javap` 判定配套版本族后**整集切换**（切到 `lib-prod` 一类）；禁止混版 |
| ② | 启动完成但所有路由 404 | 产物 classes 里的旧入口类含本地 hack（旧本机 contextPath），与源码口径不一致 | 按当前源码重编入口类进补丁目录，并排在该 classes 目录**之前** |
| ③ | 探针全部 000 / 连接被拒 | 应用初始化未完成（端口先开）或启动失败（无标记行） | 等启动完成标记行；fail-fast 检查 main 异常与进程退出 |
| ④ | 启动失败且看不出所以然 | 环境问题（如 DB 账号被锁 → 连接池 / ORM 初始化失败）叠加在改动之上 | 先通读启动日志**归因环境还是改动**；环境问题写明销账条件（解锁后补跑探针） |
| ⑤ | 停进程失败或杀错 | MSYS / 转义环境下 kill/taskkill 参数被改写；模糊匹配误杀 | `jps` 取精确 PID → `Stop-Process -Id`；停后复核端口 |
| ⑥ | 探针响应文件读不到 / 写错位置 | Git Bash `/tmp` 与原生 curl 的"同一路径"不是同一目录 | 落盘用相对路径或 Windows 绝对路径 |

## 命令速查（Windows + Git Bash 形状）

```bash
# 1 编译（本轮改动 + 重编入口类）
MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' javac -encoding UTF-8 \
  -cp "target/classes;dev-local/lib-prod/*;$(cat ../../.d2/cp.txt)" -d ../../.d2/patch-classes <files...>

# 2 启动（cwd=应用模块根）
<JDK>/bin/java -Dfile.encoding=UTF-8 \
  -cp "res;../../.d2/patch-classes;target/classes;dev-local/lib-prod/*;WebRoot/WEB-INF/lib/*" \
  <入口类> > ../../.d2/bootverify/app.log 2>&1 &

# 3 就绪：轮询日志出现 "Starting Complete"（或等价标记），fail-fast 看 main 异常/进程退出

# 4 探针 + 404 对照（相对路径落盘）
curl -s -o ../../.d2/bootverify/probe.json -w '%{http_code}\n' "http://127.0.0.1:8080/<ctx>/<endpoint>"
curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:8080/<ctx>/__no_such_route__"   # 期望 404

# 5 收尾
jps -l | grep <入口类>
powershell -NoProfile -Command "Stop-Process -Id <PID> -Force"
```

> 以上只是形状：端口、contextPath、依赖目录名、标记行以第 0 步现场清点为准——**先清点，再套用**。

## 已核实案例（某遗留系统 实战，2026-10-08）

- 环境：JFinal 2.2 / Java 8 / 无法 `mvn package`（缺兄弟工程与共享库树）/ 零测试。
- 配方：补丁类目录（含按当前源码重编的入口类 `TLEConfig`）+ 成套依赖集 `lib-prod` + `res` 优先；启动到 `Starting Complete` + 9 行配置解密零失败；业务接口 200 / 不存在路径 404 对照通过；探针进程按名停止、端口回 000。
- 踩过的坑即上表 ①–④：`jfinal-ext` 版本错配、旧入口类 contextPath 致 404、探针早于启动完成全 000、DB 账号被锁的归因处置。
- 2026-10-09 按本技能文本复跑复验通过：重编入口类 rc=0 → `Starting Complete`（9 行「解密完成」零失败）→ 业务探针 200 / 不存在路径 404 → Stop-Process 后端口回 000；复验同时修正了第 2 步的类路径疏漏（清单只含 jar，需追加产物 classes 目录）。

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `jfinal-patch-deploy-verify` → [references/jfinal-patch-deploy-verify/SKILL.md](references/jfinal-patch-deploy-verify/SKILL.md)
- `legacy-endpoint-route-regression` → [references/legacy-endpoint-route-regression/SKILL.md](references/legacy-endpoint-route-regression/SKILL.md)
- `legacy-entry-compat-regression` → [references/legacy-entry-compat-regression/SKILL.md](references/legacy-entry-compat-regression/SKILL.md)
