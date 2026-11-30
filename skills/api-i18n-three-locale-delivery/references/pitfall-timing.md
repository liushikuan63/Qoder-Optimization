# 过滤器 vs 拦截器时序与 LocaleContextHolder 传播链

## 请求处理时序

```
HTTP Request
  |
[1] Servlet Container (Tomcat)
  |
[2] RequestContextFilter (Spring Boot 自动配置)
    - 读 Accept-Language 头
    - 设置 LocaleContextHolder.setLocale(locale)
    - 若无头，使用 Tomcat 默认 locale（可能是 zh_CN）
  |
[3] Shiro Filter (若配置)
    - 检查 token / 权限
    - 若失败，直接返回 401/403
    - **此时 MVC 拦截器还没跑**
    - **?lang= 参数未被 LocaleChangeInterceptor 解析**
  |
[4] DispatcherServlet
  |
[5] LocaleChangeInterceptor (MVC 拦截器)
    - 解析 ?lang= 参数
    - 调用 LocaleResolver.setLocale()
  |
[6] Controller
    - 业务逻辑
    - 调用 MessageUtils.getMessage(key)
  |
[7] MessageSource (ResourceBundleMessageSource)
    - 读 LocaleContextHolder.getLocale()
    - 查找 messages_<locale>.properties
    - 找不到则回落 messages.properties (base)
  |
HTTP Response
```

## 关键结论

1. **Shiro 401 路径**：步骤 [3] 直接返回，不经过 [5][6][7]，所以 `?lang=` 在在过滤器层必须单独解析。

2. **LocaleContextHolder 传播**：
   - 步骤 [2] 已按 `Accept-Language` 预置
   - 步骤 [5] 会按 `?lang=` 覆盖（仅 MVC 路径）
   - 步骤 [7] 读取时的值取决于前面最后设置

3. **兜底语言双源头**：
   - 步骤 [2] 无头时用 Tomcat 默认 locale -> 影响 Shiro 路径
   - 步骤 [5] 无 `?lang=` 时用 Resolver 默认 locale -> 影响 MVC 路径
   - 步骤 [7] 无匹配语言包时用 `messages.properties` 内容 -> 最终兜底

## 解决方案

### Shiro 过滤器层

在步骤 [3] 中：
1. **解析 `?lang=` 参数**
2. 若无，读 `Accept-Language` 头
3. 若都无，显式 `LocaleContextHolder.setLocale(Locale.US)`
4. 返回 401 时使用 `MessageUtils.getMessage(key)`

### MVC 层

在步骤 [5] 中：
1. `LocaleChangeInterceptor` 已处理 `?lang=`
2. `LocaleResolver.setDefaultLocale(Locale.US)` 处理无参数情况

### MessageSource 层

在步骤 [7] 中：
1. `messages.properties`（base）内容改为英文
2. 各语言包 `messages_<locale>.properties` 保持对应语言
