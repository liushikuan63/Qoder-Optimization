---
name: in-process-full-chain-verification
description: "部署/DDL 被门禁挡住时，在本机 JVM 进程内拼装 Spring Boot 组件验证端到端：H2 替身 + 编程式 MyBatis + Feign 动态代理替身 + 真实下游直连 + 反射注入 Controller，配编号测试矩阵（PASS/FAIL+退出码）。触发词：进程内全链、进程内验证、H2 替身、Feign 代理、classpath 启动、不部署跑一遍、编号矩阵、javap 对照。通用验收→verify-before-claim。"
---

# 进程内全链验证（In-Process Full-Chain Verification）

## 适用场景

部署 / DDL 被授权门槛挡住，但需要验证 Spring Boot 微服务的端到端业务逻辑。
同生态服务（Spring Boot 2.x + MyBatis + Feign + 内网直连外部服务）均可照此实施。

## 管线 5 格

每格给**可失败断言**，不靠「跑通不报错」当证据。

### ① H2 替身建表

用 H2 的 PostgreSQL 兼容模式建与真实 DDL 等价的表结构。

- 依赖：`com.h2database:h2`
- 连接串：`jdbc:h2:mem:test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH`
- 断言：`SELECT count(*) FROM information_schema.tables WHERE table_schema='PUBLIC'` 命中预期数
- 陷阱：H2 的 PG 模式**不等价**真实 PG——数组类型、JSON 字段、部分函数（`to_char`/`generate_series`）行为不同；遇到时降级为手写等价 SQL 或用 `RUNSCRIPT` 加载简化 DDL

### ② MyBatis 编程式装配

加载真实 mapper XML，不写 Java 接口桩。

- 依赖：`org.mybatis:mybatis`
- 关键代码骨架：

```java
DataSource ds = new PooledDataSource("org.h2.Driver", url, "sa", "");
TransactionFactory tf = new JdbcTransactionFactory();
Environment env = new Environment("test", tf, ds);
Configuration cfg = new Configuration(env);
// 加载真实 mapper XML（路径指向 src/main/resources）
cfg.addMapper(new Resources().getResourceAsStream("mapper/FooMapper.xml"));
SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(cfg);
try (SqlSession s = factory.openSession()) {
    Map<String, Object> row = s.selectOne("foo.selectById", 1L);
    assertNotNull(row);
}
```

- 断言：`selectOne` / `selectList` 拿到非 null / 非空集合
- 陷阱：mapper XML 里的 `<resultMap>` 若引用了项目自定义的 TypeHandler，需在 `Configuration` 里**手动注册**同一 TypeHandler 实例，否则报 `No typehandler found`

### ③ Feign 动态代理替身

反射构造 Proxy，调用真实外部服务（如内网 8500 端口），结果做 JSON 往返模拟真实解码。

- 依赖：`io.github.openfeign:feign-core` + `com.alibaba:fastjson`（或项目实际用的 JSON 库）
- 关键代码骨架：

```java
// 拿到 Feign 接口类（来自 api 模块）
Class<?> apiClass = Class.forName("com.example.api.FooClient");
// 用 Feign.builder() 构造，decoder 用项目同款
FooClient proxy = Feign.builder()
    .decoder((response, type) -> {
        byte[] body = readAll(response.body().asInputStream());
        return JSON.parseObject(new String(body, StandardCharsets.UTF_8),
            TypeFactory.defaultInstance().constructType(type));
    })
    .target(apiClass, "http://169:8500");
// 直接调用
FooDto dto = proxy.getById(1L);
```

- `readAll` 必须**循环读到 -1**，单次 `read(buf)` 截断会制造假失败：

```java
static byte[] readAll(InputStream in) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buf = new byte[8192];
    int n;
    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
    return out.toByteArray();
}
```

- 断言：往返后字段数 / 类型与直接 `curl` 调用一致
- 陷阱：Feign 的 `Decoder` 接口签名随版本变；先 `javap` 确认项目所用版本的签名再写

### ④ 反射注入 Controller

跳过 HTTP 层，直接调 Controller 方法驱动业务逻辑。

- 关键代码骨架：

```java
Controller ctrl = new FooController();
// 反射注入 @Autowired 字段
Field f = FooController.class.getDeclaredField("fooService");
f.setAccessible(true);
f.set(ctrl, realServiceInstance);  // 用 ②③ 拼出的真实 service
// 直接调方法
Object result = ctrl.getClass()
    .getMethod("create", CreateReq.class)
    .invoke(ctrl, new CreateReq(...));
```

- 断言：返回包装响应能**剥两层**拿到业务体（见陷阱）
- 陷阱：Controller 若用了 `@Valid` 校验注解，反射调用前需手工触发 `Validator.validate()`，否则漏掉参数校验 bug

### ⑤ 业务断言

针对本轮要验证的具体逻辑。

- 断言要能失败：「返回 200」不是断言，「返回体的 data.items 长度 = 3 且第 2 项的 status = 'ACTIVE'」才是
- 多行联动场景（如 lazySync 多行同实例）：**每一行都要断言**，不是只断言第一行
- 陷阱：遇到「部分生效」先查数据联动逻辑，不要先验地加 `Thread.sleep`——sleep 掩盖真因

## 关键陷阱清单

### 1. classpath 必须 Windows 风格路径

Git Bash 的 `/c/Users/...` 在 `java -cp` 里**找不到类**。拼 classpath 时用：

```bash
CP="D:/project/approvalsys/back/foo-service/target/classes;D:/project/approvalsys/back/foo-api/target/classes;..."
java -cp "$CP" org.h2.tools.Shell ...
```

分隔符是 `;`（Windows），不是 `:`（Unix）。

### 2. HTTP 读体必须 readAll 循环

单次 `read(buf)` 截断会制造假失败——响应体大时分片到达，第一次 read 只拿到部分字节，JSON 解析报「未预期结束」。**永远用循环读到 -1**（见 ③ 的 readAll 实现）。

### 3. 包装响应剥两层

项目常用双层 wrapper：

```json
{ "code": 200, "data": { "code": 0, "data": { "业务字段": ... } } }
```

外层是网关 / 通用响应框架，内层是业务模块 wrapper。只剥一层会拿到内层 wrapper 当结果，断言「业务字段」时 NPE。

剥壳代码：

```java
JSONObject outer = JSON.parseObject(body);
JSONObject inner = outer.getJSONObject("data");
JSONObject business = inner.getJSONObject("data");
```

### 4. mvn 编译需 api+dao+service 同 reactor

仅 `-pl service` 会拾取本地仓旧 api jar（`~/.m2/repository/...`），导致 `NoSuchMethodError` 或编译失败。正确做法：

```bash
mvn -pl foo-api,foo-dao,foo-service -am compile
```

`-am` 自动构建依赖模块，保证 reactor 内用的是本轮源码。

### 5. 退出码直取

管道（`|`、`tee`）会吞退出码。取 mvn / java 的真实退出码：

```bash
mvn compile >build.log 2>&1
echo "EXIT=$?"
```

不要写 `mvn compile | tee build.log`——`$?` 拿到的是 `tee` 的退出码。

### 6. sleep 不是根因

遇到「部分生效」「间歇性失败」，**先查数据联动逻辑**（如 lazySync 多行同实例是否只联动第一行），不要先验地加 `Thread.sleep`。sleep 掩盖真因，让假绿通过。

## 本机 maven 仓 classpath 清单（参考）

路径以项目实际 `~/.m2/repository` 为准；以下是 approvalsys 生态常用版本，**换项目时按 pom.xml 核对**：

| 依赖 | 典型版本 | 用途 |
|---|---|---|
| `com.h2database:h2` | 1.4.200 | 替身数据库 |
| `org.mybatis:mybatis` | 3.5.x | 编程式装配 |
| `com.alibaba:fastjson` | 1.2.x | JSON 往返（项目实际用的库） |
| `org.apache.logging.log4j:log4j-api` | 2.x | 日志（避免 `ClassNotFoundException`） |
| `org.springframework:spring-web` | 5.1.6.RELEASE | Controller 注解 |
| `com.fasterxml.jackson.core:jackson-databind` | 2.9.x | Feign Decoder 备用 |
| `org.slf4j:slf4j-api` | 1.7.x | 日志门面 |

拼 classpath 时把上述 jar **全部**加进去，缺一会报 `NoClassDefFoundError`。

## 最小示例骨架

```java
public class InProcessVerifier {
    public static void main(String[] args) throws Exception {
        // ① H2
        DataSource ds = setupH2();
        assertTableCount(ds, 5);  // 预期 5 张表

        // ② MyBatis
        SqlSessionFactory sql = setupMyBatis(ds);
        assertNotNull(sql.openSession().selectOne("foo.selectById", 1L));

        // ③ Feign
        FooClient feign = setupFeign("http://169:8500");
        FooDto dto = feign.getById(1L);
        assertEquals(3, dto.getItems().size());

        // ④ Controller
        FooController ctrl = new FooController();
        inject(ctrl, "fooService", new FooServiceImpl(sql, feign));
        Object result = ctrl.create(new CreateReq(...));

        // ⑤ 业务断言
        JSONObject biz = peelTwoLayers(result);
        assertEquals("ACTIVE", biz.getString("status"));
        assertTrue(biz.getJSONArray("linkedRows").size() >= 2);
    }
}
```

## 不适用场景

- 前端 / 小程序 / 非 Spring 生态
- 需要真实数据库特性（存储过程、触发器、PG 数组类型）——H2 模拟不出来
- 需要真实消息队列（RabbitMQ / Kafka）——进程内拼装成本高于直接部署
- 性能 / 并发验证——本管线只验逻辑正确性

## 与相关技能的边界

| 技能 | 适用 |
|---|---|
| `verify-before-claim` | 通用验收纪律（任何「已完成」主张都要可失败证据） |
| `legacy-java-webapp-boot-verification` | 完整应用就地启动（能构建、能跑完整上下文） |
| **本技能** | **未授权部署 + Spring Boot 微服务 + 端到端逻辑验证** |

## 来源

本管线收敛自 示例审批系统/B05 节目发布审批验证（15/19→18/19→19/19 多轮试错）。
关键教训：wrapper 双层剥壳、HTTP readAll 循环、mvn reactor 范围、退出码直取、sleep 不是根因。

---

## 合并自 in-process-chain-harness（2026-10-22 收敛，能力全量并入）

# In-Process Chain Harness

## 适用场景

- 部署被环境/权限/网络 gated，无法在目标环境起 Spring
- 需要在本地快速验证 Controller→Service→DAO 全链逻辑
- 下游服务可达但本服务容器不便启动

## 技术栈与组装

1. **H2 (PostgreSQL 模式)**：内存数据库，`jdbc:h2:mem:;MODE=PostgreSQL`
2. **编程式 MyBatis**：不依赖 Spring，`SqlSessionFactoryBuilder` 直接加载真实 `*Mapper.xml`
3. **Feign 动态代理替身**：对下游 Feign 接口做 `InvocationHandler`，用 JSON 往返模拟解码形态（不是 mock 返回值，而是构造真实 JSON → 走 Feign Decoder 反序列化，暴露解码层 bug）
4. **真实下游 HTTP 客户端**：对真正需要调下游的场景用 `HttpURLConnection`

## 编号测试矩阵

- 每个用例有唯一编号（如 `TC-001`）
- 输出格式：`[TC-001] PASS/FAIL: <描述>`
- 末尾汇总：`Total: N, PASS: X, FAIL: Y`
- 进程退出码：FAIL>0 则 `exit(1)`

## 排错要点（实证踩坑）

### 1. 下游双层包装

下游统一返回 `{"code","msg","data"}`。自写探针若只剥一层拿到的是恒非空的 wrapper，表现为「查到了但字段全 null」的假失败。

**实证**：approvalsys B05 发布审批探针首次跑完报告「查到 4 条但 title/createTime 全 null」——误诊为字段映射错。排查发现探针只做了 `response.getData()` 拿到 wrapper 对象，未再取 `wrapper.getData()` 拿真实业务对象。**必须剥两层**：先拆 wrapper 取 `data`，再断言 `data` 内容。

### 2. HttpURLConnection 截断

单次 `read()` 不保证读满整个响应体，必须循环读至 EOF。否则大响应被截断 → JSON 解析失败 → 误判下游异常。

**实证**：B05 下游返回 4 条发布记录（约 8KB），首次探针只读前 2 条就触发 JSON parse exception——误诊为「下游只返回 2 条」。改为 `while ((n = in.read(buf, off, len)) != -1) { off += n; }` 后读满 8KB，解析正常。

### 3. 陈旧 class 检测

用墙钟时间反推「重试循环到底跑没跑」：预期 15s 但实测 5s ⇒ sleep 未执行 ⇒ 跑的是陈旧 class（编译产物未更新）。怀疑时用 `javap -c <class>` 对照字节码确认是否包含本轮改动。

**实证**：B05 lazySync 修复后跑 harness 仍报「批量行跳过」——逻辑已改但耗时与修复前一致（5s）。`javap -c SyncService.class | grep -A 5 lazySync` 发现字节码无本轮新增的 `if (batch.isEmpty()) continue` 分支。重新 `javac` 覆盖 target 目录后重跑，耗时变 15s，bug 复现为真（不是陈旧 class 假象）。

### 4. H2 宽松边界（硬纪律）

H2(PG 模式) 对某些类型错误宽松放行（如显式 `jdbcType=NULL` 插 timestamp 列），真 PG 会拒绝。**全绿后仍必须真库冒烟**——本 harness 的"绿"是逻辑绿，不是类型兼容绿。

**实证**：B05 harness 19/19 全绿后部署到 32 真库，`vms_publish_approval` 表的 `approve_time`（timestamp）字段插入报 `ERROR: column "approve_time" is of type timestamp without time zone but expression is of type character varying`。根因：MyBatis mapper XML 里该字段写了 `jdbcType=NULL`（占位未改），H2 隐式转换通过，真 PG 拒绝。修复：改为 `jdbcType=TIMESTAMP`。**纪律：harness 全绿 ≠ 部署全绿，真库冒烟是硬门槛。**

## 组装步骤

1. 启动 H2 + 建表（用项目真实 DDL 或 Liquibase）
2. 构建 MyBatis `SqlSessionFactory`，加载真实 mapper XML
3. 为每个下游 Feign 接口生成动态代理替身（JSON 往返）
4. 手工 `new Controller`，注入 Service，Service 注入 DAO 和下游替身
5. 编写编号测试用例，驱动 Controller 方法
6. 汇总 PASS/FAIL，exit code 反映结果
7. **全绿后安排真库冒烟**（H2 宽松边界硬纪律）

## 参考实证

- **approvalsys B05 节目发布审批**：19/19 全绿，抓到 lazySync 批量行跳过的真 bug（SyncService 在 `for` 循环里漏了 `if (batch.isEmpty()) continue`，导致空批次触发下游异常）
- **多轮试错收敛**：经历「首同步延迟」误诊（实为 lazySync 跳过）→ 双层包装误读（只剥一层拿 wrapper）→ 陈旧 class 困惑（javap 对照确认）→ timestamp CAST 修复（H2 宽松边界实证）
