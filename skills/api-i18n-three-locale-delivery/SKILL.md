---
name: api-i18n-three-locale-delivery
description: "既有 API 三语国际化落地：?lang= 与 Accept-Language 双通道、LocaleResolver/Interceptor、Shiro 过滤器层 401 语言、MessageUtils 重载、messages_*.properties 的 \\uXXXX 转义；字典表多语言列补齐→批量 CASE UPDATE→COALESCE 回退链→验证矩阵（语言×接口 + 回退可失败验证）。触发词：三语国际化、?lang=、COALESCE 回退、英文保底、locale 切换、401 语言不对、i18n 落地。纯审计→api-i18n-audit。"
---

# 既有 API 三语国际化交付

给已确认要做 i18n 的接口走完「加列 → 补数据 → 改代码 → 验证矩阵」的完整闭环。
假设审计已完成（否则先走 `api-i18n-audit`）。

## 一、侦察（只读，先做这步）

1. 列出待国际化的接口涉及的字典表与名称列。
2. 对每张表查多语言列现状：

```sql
SELECT count(*) AS total,
       count(col_zh) AS zh_filled,
       count(col_en) AS en_filled,
       count(col_am) AS am_filled
FROM dict_table;
```

3. 判据：三语填充率均 100% → 跳到「代码改造」；否则走「加列 + 补数据」。
4. 列出缺失列 + 未填充行（`WHERE col_xx IS NULL`），作为后续 UPDATE 的 WHERE 范围。

**坑**：不要假设 `_en` 已存在就去查 `_am`——先 `SELECT column_name FROM information_schema.columns WHERE table_name='x'` 确认。

## 二、加列（DDL，非破坏性）

用 `scripts/gen-coalesce-sql.js alter` 生成 DDL：

```bash
node scripts/gen-coalesce-sql.js alter <table> <base_col> <type> --lang zh,en,am
```

输出形如：

```sql
ALTER TABLE nlv_vioaction_local ADD COLUMN IF NOT EXISTS wfms_am varchar(500);
```

**回滚** = `DROP COLUMN`（写进交付文档，不是事后想）。

**坑**：
- `ADD COLUMN IF NOT EXISTS` 在部分方言不可用（如 Oracle），需先查 `information_schema` 再条件执行。
- 瀚高 / PostgreSQL 支持；Oracle 用 `BEGIN EXECUTE IMMEDIATE '...'; EXCEPTION WHEN OTHERS THEN NULL; END;`。
- 加列前必须经用户批准（生产库 DDL 是对外动作）。

## 三、补数据（DML）

用 `scripts/gen-coalesce-sql.js update-case` 生成批量 UPDATE：

```bash
node scripts/gen-coalesce-sql.js update-case <table> <base_col> <id_col> --data data.json
```

`data.json` 格式：

```json
{
  "16251": {"zh": "驾驶机动车...", "en": "Driving a motor...", "am": "ሞተር ተሸከርካሪ..."},
  "16252": {"zh": "...", "en": "...", "am": "..."}
}
```

输出形如：

```sql
UPDATE nlv_vioaction_local
SET wfms_am = CASE id
  WHEN '16251' THEN 'ሞተር ተሸከርካሪ...'
  WHEN '16252' THEN '...'
  ELSE wfms_am
END
WHERE id IN ('16251', '16252');
```

**坑**：
- 一次 UPDATE 字面量上限（Oracle/瀚高 1000），超过分批（脚本自动按 500 行一批）。
- 机器翻译必须显式标注「未经母语者校核」，写进交付文档。
- 补完后再跑一次侦察 SQL，确认填充率 100%。

## 四、代码改造

### 4.1 文案集中一处

用静态 `Map<String, Map<String, String>>`（zh/en/am），不拆 properties 文件。

**为什么不选 properties**：
- war 内 `WEB-INF/classes/i18n/` 与 `extendConfig` 外部覆盖文件互相覆盖，路径难定位。
- 打包时 properties 容易被 `maven-shade-plugin` 合并丢失。
- 静态 Map 编译进 class，部署即生效，无路径依赖。

```java
public class I18nText {
    private static final Map<String, Map<String, String>> TEXT = new HashMap<>();
    static {
        Map<String, String> zh = new HashMap<>();
        zh.put("op.success", "操作成功");
        zh.put("error.param", "参数错误");
        TEXT.put("zh_CN", zh);
        // en_US, am_ET 同理
    }
    public static String get(String lang, String key) {
        return TEXT.getOrDefault(lang, TEXT.get("zh_CN")).getOrDefault(key, key);
    }
}
```

### 4.2 lang 归一化函数

```java
public static String normalizeLang(String raw) {
    if (raw == null || raw.isEmpty()) return "zh_CN";
    if (raw.equals("zh")) return "zh_CN";
    if (raw.equals("en")) return "en_US";
    if (raw.equals("am")) return "am_ET";
    if (raw.equals("zh_CN") || raw.equals("en_US") || raw.equals("am_ET")) return raw;
    return "zh_CN";
}
```

**坑**：`am_ET` 第一版容易做成回退中文（因为中文是源数据），必须显式纠正为回退英文。

### 4.3 SQL 回退链

用 `scripts/gen-coalesce-sql.js coalesce` 生成：

```bash
node scripts/gen-coalesce-sql.js coalesce wfms --lang zh,en,am --fallback en
```

输出：

```sql
-- lang=zh_CN
COALESCE(wfms_zh, wfms_en, wfms)
-- lang=en_US
COALESCE(wfms_en, wfms)
-- lang=am_ET
COALESCE(wfms_am, wfms_en, wfms)
```

**英文是保底，不是中文**——这是用户纠偏过的口径（来源会话 `5a3cecb6`）。

## 五、验证矩阵

详见 `references/verification-matrix.md`。核心三条：

1. **语言×接口全组合**：3 语言 × N 接口 = 3N 个正向用例，每个断言返回对应语言文案。
2. **回退链双向验证**（可失败判据）：
   - 正向：清空某条 `col_am` → `?lang=am_ET` 返回英文 → 恢复 → 返回阿姆哈拉语。
   - 反向：确认 `col_en` 永远不为空（英文是最终保底）。
3. **参数错误**：`?lang=xx` 回退默认语言；不存在路径 404。

**坑**：不要只跑 `lang=zh_CN` 就当通过——三语必须全跑，回退链必须实测。

## 六、交付与回滚

- SQL 补丁分两个文件：`i18n-ddl.sql`（加列）+ `i18n-data.sql`（补数据）。
- 回滚顺序：代码回退 → `DROP COLUMN`（DDL 补丁反向执行）。
- 交付文档强制标注「机器翻译未经母语者校核」。

## 资源

- `scripts/gen-coalesce-sql.js` — 生成 DDL / COALESCE / UPDATE CASE SQL 片段。
- `references/verification-matrix.md` — 验证矩阵清单模板，可独立使用。

---

## 合并自 spring-boot-api-i18n（2026-10-22 收敛，能力全量并入）

# Spring Boot API 国际化落地流水线

## 适用场景

Spring Boot 项目（renren / lhrt 系或类似多语言架构）需要：
- 让接口响应（含错误消息）支持多语言切换
- 同时支持 `?lang=xx` URL 参数和 `Accept-Language` 请求头
- 处理 Shiro 等过滤器层的 401/403 响应语言
- 设定合理的兜底语言（无语言信息时的默认语言）

不适用：
- 纯前端 i18n（走 vue-expert / frontend-development 等技能）
- 非 Spring 的 Java Web（如 JFinal、Servlet 直接）
- 数据库字段级多语言（这是 schema 设计问题）

**与 api-i18n-audit 技能的关系**：先审计（api-i18n-audit）再实施（本技能）。审计输出「哪些接口未国际化 + 推荐方案」，本技能按方案落地。

## 流水线概览

7 步，按序执行，每步都有可失败的验收判据：

1. 现状取证（6 项 curl 矩阵）
2. MVC 层配置（Resolver + Interceptor）
3. 过滤器层响应（Shiro 时序坑）
4. 兜底语言双源头
5. MessageUtils 补重载
6. 15 项可失败验收矩阵
7. 中文提交

## 步骤 1：现状取证

先测再改，避免盲改。用 6 项 curl 矩阵摸清现状：

```bash
BASE=http://<host>:<port>
TOKEN=<valid_token>

# 1. Accept-Language 是否生效（框架消息）
curl -H "Accept-Language: en-US" $BASE/sys/user/info
curl -H "Accept-Language: zh-CN" $BASE/sys/user/info

# 2. ?lang= 是否生效
curl "$BASE/sys/user/info?lang=en_US"
curl "$BASE/sys/user/info?lang=zh_CN"

# 3. 业务消息是否走 MessageUtils
curl -H "Authorization: $TOKEN" -H "Accept-Language: en-US" $BASE/<business>/<id-not-exist>

# 4. 是否已有 LocaleResolver / LocaleChangeInterceptor
grep -r "LocaleResolver\|LocaleChangeInterceptor" backend/

# 5. Shiro 过滤器 401 是否受 MVC 拦截器影响
curl "$BASE/sys/user/info?lang=en_US"  # 无 token，应返回 401
# 若返回中文 → 过滤器早于 MVC 拦截器，需单独处理

# 6. messages*.properties 现状
find backend/ -name "messages*.properties" -exec ls -la {} \;
```

**判据**：
- 若 `?lang=` 不生效 → 需加 LocaleChangeInterceptor（步骤 2）
- 若 401 返回语言不受 `?lang=` 控制 → 过滤器层需单独解析（步骤 3）
- 若业务消息硬编码中文 → 需改为 MessageUtils.getMessage()（步骤 5）

## 步骤 2：MVC 层配置

### 2.1 自定义 LocaleResolver

**关键坑**：Spring Boot 默认的 `AcceptHeaderLocaleResolver` 不支持 `setLocale`，必须子类化。

```java
public class CustomLocaleResolver extends AcceptHeaderLocaleResolver {
    @Override
    public void setLocale(HttpServletRequest request, HttpServletResponse response, Locale locale) {
        // 把显式语言存 request 属性，仅本请求生效
        request.setAttribute("current.locale", locale);
    }
    
    @Override
    public Locale resolveLocale(HttpServletRequest request) {
        // 优先读 request 属性（?lang= 设置）
        Locale attr = (Locale) request.getAttribute("current.locale");
        if (attr != null) return attr;
        // 否则走 Accept-Language 头
        return super.resolveLocale(request);
    }
}
```

### 2.2 加 LocaleChangeInterceptor

```java
@Configuration
public class WebMvcConfig implements WebMvcConfigurer {
    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        LocaleChangeInterceptor interceptor = new LocaleChangeInterceptor();
        interceptor.setParamName("lang");
        interceptor.setIgnoreInvalidLocale(true);  // 非法值不报错
        registry.addInterceptor(interceptor);
    }
    
    @Bean
    public LocaleResolver localeResolver() {
        CustomLocaleResolver resolver = new CustomLocaleResolver();
        resolver.setDefaultLocale(Locale.US);  // 兜底英文
        return resolver;
    }
}
```

**验收**：`?lang=en_US` 应生效（业务消息切英文）。

## 步骤 3：过滤器层响应（Shiro 时序坑）

**关键坑**：Shiro 过滤器在进入 MVC 拦截器之前执行，`?lang=` 参数在过滤器层不会被 `LocaleChangeInterceptor` 解析。详见 `references/pitfall-timing.md`。

### 3.1 在过滤器中单独解析 ?lang=

```java
public class Oauth2Filter extends AuthenticatingFilter {
    @Override
    protected boolean onAccessDenied(ServletRequest request, ServletResponse response) {
        // 在返回 401 前解析 ?lang=
        Locale locale = parseLangFromRequest((HttpServletRequest) request);
        LocaleContextHolder.setLocale(locale);
        
        // 返回 401
        ResponseEntity<?> result = ResponseEntity.status(401)
            .body(Result.error(401, MessageUtils.getMessage("unauthorized")));
        // ...
    }
    
    private Locale parseLangFromRequest(HttpServletRequest request) {
        // 1. 优先 ?lang=
        String lang = request.getParameter("lang");
        if (StringUtils.hasText(lang)) {
            try {
                return Locale.forLanguageTag(lang.replace("_", "-"));
            } catch (Exception e) {
                // 非法值忽略
            }
        }
        // 2. 其次 Accept-Language
        String header = request.getHeader("Accept-Language");
        if (StringUtils.hasText(header)) {
            return RequestUtils.parseAcceptLanguage(header);
        }
        // 3. 兜底英文
        return Locale.US;
    }
}
```

### 3.2 RequestContextFilter 的坑

`RequestContextFilter` 已按 `Accept-Language` 预置 `LocaleContextHolder`，但 Tomcat 默认 locale（如 `zh_CN`）会影响无头请求。需在过滤器中显式兜底 `Locale.US`。

**验收**：
- 401 + `?lang=en_US` → 返回 `Unauthorized`
- 401 + 无任何语言信息 → 返回 `Unauthorized`（不是中文）

## 步骤 4：兜底语言双源头

**关键坑**：兜底语言由两处共同决定，只改其一会出现「无参仍回中文」：

1. **`messages.properties`（无后缀的 base 文件）内容** — MessageSource 找不到匹配语言包时的最终兜底
2. **Resolver 默认 Locale** — `LocaleContextHolder` 无显式语言时的默认值

### 4.1 改 base messages.properties 为英文

```properties
# messages.properties (不是 messages_zh_CN.properties)
unauthorized=Unauthorized
workflowapp.project.notFound=Construction area does not exist
# ... 其他键的英文值
```

### 4.2 Resolver 默认 Locale 设为英文

```java
@Bean
public LocaleResolver localeResolver() {
    CustomLocaleResolver resolver = new CustomLocaleResolver();
    resolver.setDefaultLocale(Locale.US);  // 这里
    return resolver;
}
```

### 4.3 Shiro 过滤器显式兜底

```java
private Locale parseLangFromRequest(HttpServletRequest request) {
    // ... 尝试 ?lang= 和 Accept-Language
    return Locale.US;  // 都没有时兜底
}
```

**验收**：无参数请求 → 返回英文（不是中文）。

## 步骤 5：MessageUtils 补重载

### 5.1 检查现有 MessageUtils

```java
// 可能只有 int code 版本
public static String getMessage(int code) {
    // ...
}
```

### 5.2 补 String key 重载

```java
public static String getMessage(String key) {
    return getMessage(key, null);
}

public static String getMessage(String key, Object[] args) {
    return getMessage(key, args, "");
}

public static String getMessage(String key, Object[] args, String defaultMsg) {
    try {
        return messageSource.getMessage(key, args, defaultMsg, LocaleContextHolder.getLocale());
    } catch (Exception e) {
        return defaultMsg;
    }
}
```

### 5.3 改硬编码消息

```java
// 改前
return Result.error("施工区域不存在");

// 改后
return Result.error(MessageUtils.getMessage("workflowapp.project.notFound"));
```

### 5.4 同步写入全部语言包

```properties
# messages_zh_CN.properties
workflowapp.project.notFound=施工区域不存在

# messages_en_US.properties
workflowapp.project.notFound=Construction area does not exist

# messages_zh_TW.properties
workflowapp.project.notFound=施工區域不存在

# messages_am_ET.properties (新建)
workflowapp.project.notFound=\u12E8\u1295\u12CB\u12A2\u12ED\u12EB \u12A0\u12AB\u122D\u1293 \u12A0\u1208\u1295\u1260\u120D\u1275
```

**注意**：非 ASCII 字符必须用 `\uXXXX` 转义，否则 properties 文件加载乱码。

**验收**：编译通过（`mvn clean package -DskipTests` 退出码 0）。

## 步骤 6：15 项可失败验收矩阵

严格按以下 15 项跑，不凭「看起来对了」收尾。详见 `references/acceptance-matrix.md`。

**判据**：15/15 通过才算完成。任何一项失败都要定位根因并修复，不接受「已知边界」文档化。

## 步骤 7：中文提交

### 7.1 SVN 提交

```bash
svn commit -m "feat(i18n): 接口国际化落地

- 加 LocaleChangeInterceptor 支持 ?lang= 参数
- 自定义 LocaleResolver 兜底英文
- Shiro 过滤器层单独解析 ?lang=
- MessageUtils 补 String key 重载
- 新增 messages_am_ET.properties
- 15 项验收矩阵全绿" --encoding UTF-8
```

### 7.2 Git 提交

```bash
git commit -F <(cat <<'EOF'
feat(i18n): 接口国际化落地

- 加 LocaleChangeInterceptor 支持 ?lang= 参数
- 自定义 LocaleResolver 兜底英文
- Shiro 过滤器层单独解析 ?lang=
- MessageUtils 补 String key 重载
- 新增 messages_am_ET.properties
- 15 项验收矩阵全绿
EOF
) --encoding UTF-8
```

### 7.3 复核日志

```bash
git log -1 --pretty=%B | iconv -f UTF-8 -t UTF-8
# 或
svn log -r HEAD | iconv -f UTF-8 -t UTF-8
```

**判据**：日志无乱码。

## 关键坑汇总

| 坑 | 原因 | 解法 |
|---|---|---|
| `?lang=` 对 401 不生效 | Shiro 过滤器早于 MVC 拦截器 | 过滤器中单独解析 `?lang=` |
| 无参仍回中文 | 兜底语言双源头未同步 | `messages.properties` 内容 + Resolver 默认 Locale 都改英文 |
| 编译失败 `MessageUtils.getMessage(String)` 不存在 | 现有只有 `int code` 版本 | 补 String key 重载 |
| `AcceptHeaderLocaleResolver.setLocale` 抛异常 | 该类不支持 `setLocale` | 子类化并存 request 属性 |
| 401 无语言头仍回中文 | Tomcat 默认 locale 经 `RequestContextFilter` 注入 | 过滤器显式兜底 `Locale.US` |
| 文档化「已知边界」而非修复 | 用户纠正：可修复的问题不要当边界 | 严格按 15 项验收，失败就修 |

## 资源

- `references/pitfall-timing.md`：过滤器 vs 拦截器时序图 + `LocaleContextHolder` 传播链
- `references/acceptance-matrix.md`：15 项 curl 命令模板 + 期望响应对照表
