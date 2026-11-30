---
name: table-data-source-trace
description: 在 Java/MyBatis 多模块后端项目中排查「某张业务表的物理表名定义在哪里、数据由谁写入（数据血缘）」时使用。触发词：表名是什么、表数据来源、谁往这张表写数据、mapper 对应的物理表、数据血缘排查、insert 调用链。适用于 MyBatis XML mapper + Spring Boot 多模块工程（含 mq-consume / schedule / adapter 等旁路写入模块）。DO NOT USE FOR：前端表名、纯 JPA/MyBatis-Plus 无 XML 项目、非 Java 项目。
---

# 表名与数据来源排查流程

在 Java/MyBatis 多模块项目中，定位某张业务表的物理表名、所在数据库、以及数据写入路径。

## 排查步骤

### 1. 限定搜索范围（避免整仓超时）

整仓 Grep/Glob 在大项目中会 20s 超时。先 `ls` 顶层确认结构，再将搜索限定到 backend 子目录：

- Grep：指定 `path: backend/`，加 `glob: "**/*.xml"` 或 `glob: "**/*.java"`
- Glob：同理限定 path，排除 `target/` 目录（构建产物会干扰结果）

### 2. 定位物理表名

在 mapper XML 中查找表名定义，常见形态：

- `<sql id="Tabel_Name">` 或 `<sql id="Table_Name">`（注意项目可能有拼写变体）
- 直接搜 `insert into` / `update` / `from` 后的表名
- 找 `resultMap` 的 type 属性定位实体类，再反查 XML

确认后记录：mapper 文件路径、行号、物理表名、实体类全限定名。

### 3. 确认数据库位置

读 `application-prod.yml`（生产配置才是真值，dev/test 可能不同）：

- 找 `jdbc-url` 确认数据库类型（postgres/oracle/mysql）、主机、端口、库名
- 找 `currentSchema` 或 schema 配置确认 schema
- 注意区分注释掉的旧库配置与真正生效的新库配置
- 多数据源时注意 primary/secondary 区分

### 4. 追主写入路径

从 mapper XML 的 `<insert id="xxx">` 出发：

1. 在 mapper Java 接口中找对应方法签名
2. 在 Service 层 grep 该方法调用点，找到业务编排逻辑
3. 在 Controller 层 grep Service 调用点，确认 REST 端点
4. 记录完整链路：Controller → Service → Mapper → 物理表

### 5. 排查旁路写入

除主入口外，检查以下模块是否也写入该表：

- `mq-consume` 模块：grep mapper 的写方法名（add/insert/edit/update/delete）
- `schedule` 模块：同上
- `adapter` 模块：同上

对每个命中点，区分是「新增记录」还是「仅更新已有记录」——读 Service 方法实现确认。

### 6. 交叉验证

与项目共享上下文文档（B00/README/台账/架构文档）比对：

- 文档描述的架构是否与代码一致
- 是否有文档提到但代码中未找到的写入路径
- 是否有代码中存在但文档未提及的旁路写入

## 输出格式

排查完成后，按以下结构汇报：

```
## 表名
**`物理表名`**（业务说明）
- 映射文件：`path/to/Mapper.xml:行号`
- 实体类：`com.xxx.EntityClass`

## 数据库位置
- 连接信息：见对应 yml（不复制凭据）
- schema：xxx

## 数据写入路径
**主入口**：`POST /xxx/add` → XxxServiceImpl.add → XxxMapper.add
**旁路写入**：
- MQ 消费（MQXxxTask）：仅更新状态，不新增
- 定时任务（XxxTask）：仅更新 xxx 字段
```
