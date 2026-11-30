# API 国际化审计清单

审计时按需加载。SKILL.md 已覆盖流程，本文件补充 grep 模式与判定细节。

## 一、静态扫描 grep 模式（按顺序执行）

### 1. 资源文件存在性
```bash
# Linux/Mac
find src/main/resources -name "messages*.properties"
# Windows PowerShell
Get-ChildItem -Recurse -Filter "messages*.properties" -Path src\main\resources
```
**判据**：至少要有 `messages.properties`（默认兜底）+ `messages_zh_CN.properties` + `messages_en_US.properties`。

### 2. Spring 配置接入
```bash
grep -rn "spring.messages.basename" src/main/resources/
grep -rn "MessageSource" --include="*.java" src/
grep -rn "@Bean.*LocaleResolver" --include="*.java" src/
```
**判据**：`application.yml` 必须有 `spring.messages.basename: i18n/messages`（或等价路径）；自定义 `LocaleResolver` Bean 可选但推荐。

### 3. 工具类调用入口
```bash
grep -rn "MessageUtils\." --include="*.java" src/
grep -rn "messageSource\.getMessage" --include="*.java" src/
grep -rn "#\{messages\[" --include="*.java" src/
```
**判据**：工具类存在但 grep 调用点为空 → 基础设施未接入业务。

### 4. 拦截器与过滤器
```bash
grep -rn "LocaleChangeInterceptor" --include="*.java" src/
grep -rn "addInterceptors" --include="*.java" src/
grep -rn "onAccessDenied\|onLoginFailure" --include="*.java" src/
```
**判据**：无 `LocaleChangeInterceptor` → `?lang=` 参数无效；Shiro/Spring Security 过滤器未解析 locale → 401/403 永远走默认语言。

### 5. 硬编码中文字符串（P0 缺陷）
```bash
# 匹配 Result.error("中文") / throw new XxxException("中文")
grep -rEn '(Result\.error|throw\s+new\s+\w+Exception)\s*\(\s*"[^\x00-\x7F]' --include="*.java" src/
# 匹配 model.addAttribute("msg", "中文")
grep -rEn 'addAttribute\s*\(\s*"[^"]+"\s*,\s*"[^\x00-\x7F]' --include="*.java" src/
```
**判据**：命中项必须逐条改为 `MessageUtils.getMessage(key)`。

## 二、字段三分法判定表

对响应 JSON 的每个字段，按以下决策树分类：

```
字段值是否为稳定码值（如 active/closed/1/5）？
├─ 是 → 【码值/枚举】不要翻译，由前端语言包映射
└─ 否 → 字段值是否为用户可感知的文案？
    ├─ 是 → 字段值是否来自数据库（每条记录不同）？
    │   ├─ 是 → 【库内单语言数据】评估是否进多语言表
    │   └─ 否 → 【可翻译文本】必须走 MessageUtils
    └─ 否 → 技术性字段（id/timestamp/...），跳过
```

### 典型字段归类示例

| 字段名 | 归类 | 处理方式 |
|---|---|---|
| `status` = `active` / `closed` | 码值 | 前端映射 |
| `effectLevel` = `1` / `2` / `3` | 码值 | 前端映射 |
| `code` = `0` / `401` / `500` | 码值 | 前端映射（或框架处理） |
| `message` = "施工区域不存在" | 可翻译文本 | `MessageUtils.getMessage("workflowapp.project.notFound")` |
| `errorMsg` = "参数错误" | 可翻译文本 | `MessageUtils.getMessage("error.param.invalid")` |
| `name` = "北京路施工段" | 库内单语言 | 评估多语言表（高成本）或前端翻译层 |
| `address` = "北京市朝阳区..." | 库内单语言 | 同上 |
| `id` / `createTime` / `range` | 技术性 | 跳过 |

## 三、运行时实测请求模板

### curl 命令模板（替换 `<BASE_URL>` 和 `<PATH>`）
```bash
# 1. Accept-Language 切语言
curl -H "Accept-Language: en-US" -H "Authorization: Bearer <TOKEN>" "<BASE_URL><PATH>"
curl -H "Accept-Language: zh-CN" -H "Authorization: Bearer <TOKEN>" "<BASE_URL><PATH>"
curl -H "Accept-Language: am-ET" -H "Authorization: Bearer <TOKEN>" "<BASE_URL><PATH>"

# 2. URL 参数切语言
curl "<BASE_URL><PATH>?lang=en_US" -H "Authorization: Bearer <TOKEN>"
curl "<BASE_URL><PATH>?language=en_US" -H "Authorization: Bearer <TOKEN>"

# 3. 无语言信息（测兜底）
curl "<BASE_URL><PATH>" -H "Authorization: Bearer <TOKEN>"

# 4. 非法值（测容错）
curl "<BASE_URL><PATH>?lang=bogus\$\$" -H "Authorization: Bearer <TOKEN>"

# 5. 401 场景（去掉 Authorization 头）
curl -i "<BASE_URL><PATH>?lang=en_US"
curl -i -H "Accept-Language: en-US" "<BASE_URL><PATH>"

# 6. 负对照（不存在的路径）
curl -i "<BASE_URL>/this-path-does-not-exist"
```

### 对比记录表
| 用例 | 期望 msg | 实际 msg | 判定 |
|---|---|---|---|
| `Accept-Language: en-US` | 英文 | | ✅ / ❌ |
| `Accept-Language: zh-CN` | 中文 | | ✅ / ❌ |
| `?lang=en_US` | 英文 | | ✅ / ❌ |
| 无参数 | 兜底语言 | | ✅ / ❌ |
| 非法 lang | 兜底语言，不 500 | | ✅ / ❌ |
| 401 `?lang=en_US` | `Unauthorized` | | ✅ / ❌ |
| 404 负对照 | 404 响应 | | ✅ / ❌ |

## 四、改造方案决策树

```
审计发现缺什么？
├─ 缺资源文件 → 补 messages_*.properties（P2）
├─ 缺 LocaleChangeInterceptor → 加 ?lang= 支持（P1）
├─ 过滤器未接入 locale → 改 Shiro/Security 过滤器（P0，401/403 永远中文）
├─ 硬编码中文字符串 → 改 MessageUtils.getMessage(key)（P0）
├─ 兜底语言未设定 → LocaleResolver 显式设默认（P1）
└─ 库内单语言字段 → 单独立项评估（P3，schema 改造）
```

## 五、常见陷阱清单（来自实证）

1. **资源文件存在 ≠ 业务使用**：必须 grep 调用点，列出「已接入 / 未接入」的 Controller 清单。
2. **`Accept-Language` 默认只影响框架错误码**：如 401 → `Unauthorized`，但业务错误 msg 不切换——别把它当"国际化已生效"的证据。
3. **`?lang=` 在无 `LocaleChangeInterceptor` 时完全无效**：实测返回默认语言不等于"支持参数切语言"。
4. **Shiro 过滤器早于 MVC 拦截器**：`?lang=` 对 401/403 默认不生效，需单独在 `onAccessDenied` / `onLoginFailure` 里解析。
5. **Tomcat 默认 locale 为 `zh_CN`**：无语言信息时回落中文而非英文——兜底语言必须显式设定。
6. **码值字段不要后端翻译**：`status=active` 比 `status="已开工"` 更稳定，避免每加一种语言就改后端。
7. **`name` 字段是数据模型问题，不是国际化问题**：库里只存了中文 → 改造成本高（多语言表），通常单独立项。
8. **非法 lang 值不能 500**：必须有兜底逻辑，非法值回落默认语言。
9. **改造前必须备份线上 jar**：记录 md5，验收失败可 5 分钟内回滚。
10. **401 实测要分两种场景**：带 token 的 401（业务层）vs 不带 token 的 401（过滤器层），两者走不同代码路径。
