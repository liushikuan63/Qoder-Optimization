---
name: api-i18n-audit
description: "审计 Java/Spring Boot 接口是否真正支持国际化（i18n），按「静态基础设施扫描 → 运行时语言变体实测 → 响应字段三分法 → 方案推荐」四步输出结论，先建议后实施。当用户问某个接口/模块是否完成国际化、如何传参切换语言、为什么 Accept-Language 或 ?lang= 不生效、业务消息仍为硬编码中文、状态码/枚举/名称字段是否多语言时使用。不适用于前端 UI 国际化（走 design-system 类技能）、纯资源文件翻译（走文档类技能）、或非 Spring 技术栈。"
---

# API 国际化审计（i18n Audit）

## Overview

针对 Java/Spring Boot 项目的接口国际化审计流程。产出「是否达标 + 差距清单 + 改造建议」四段式结论，**先建议后实施**——不直接改代码，等用户确认再动手。

## 审计流程（四步）

### Step 1：静态基础设施扫描

按顺序 grep 以下符号，记录「有 / 无 / 未使用」三态：

| 检查项 | grep 模式 | 缺了意味着什么 |
|---|---|---|
| 资源文件 | `messages*.properties`（`src/main/resources/i18n/` 或 `classpath*:`） | 无翻译源 |
| MessageSource 配置 | `spring.messages.basename` / `MessageSource` Bean | Spring 未接入 i18n |
| 工具类 | `MessageUtils` / `messageSource.getMessage` | 业务代码无调用入口 |
| LocaleResolver | `AcceptHeaderLocaleResolver` / 自定义 `LocaleResolver` | 仅靠默认行为 |
| LocaleChangeInterceptor | `LocaleChangeInterceptor` / `?lang=` / `?language=` | URL 参数切语言无效 |
| 过滤器接入 | `Shiro` / `Spring Security` 过滤器里是否解析 locale | 401/403 永远走默认语言 |
| 硬编码字符串 | `error("中文")` / `Result.error("...")` / `throw.*Exception("中文字符")` | 业务消息未国际化 |

**关键判据**：资源文件存在 ≠ 业务使用。必须 grep 调用点，列出「已接入 / 未接入」的 Controller 清单。

### Step 2：运行时语言变体实测

对目标接口发**至少 5 个请求**，对比响应 body 差异：

```
1. Accept-Language: zh-CN（无 ?lang=）
2. Accept-Language: en-US（无 ?lang=）
3. ?lang=en_US（无 Accept-Language）
4. ?language=en_US（备选参数名）
5. 无任何语言信息
6. 非法值：?lang=bogus$$（测兜底）
7. 缺失语种的码：?lang=am_ET（测回落）
```

记录三类结果：
- **框架错误消息**（401/403/404）是否随语言切换
- **业务错误消息**（`msg` 字段）是否随语言切换
- **成功响应的数据字段**是否随语言切换

**常见陷阱**（来自实证）：
- `Accept-Language` 默认只影响 Spring 框架错误码（如 `Unauthorized`），不影响业务响应
- `?lang=` 在没有 `LocaleChangeInterceptor` 时完全无效——别把它当"已支持参数切语言"的证据
- Shiro 过滤器早于 MVC 拦截器执行，`?lang=` 对 401/403 默认不生效
- Tomcat 默认 locale 为 `zh_CN`，无语言信息时回落中文而非英文——需显式设定兜底语言

### Step 3：响应字段三分法

把响应 JSON 字段分成三类，逐类判定是否该国际化：

| 类别 | 典型字段 | 正确做法 | 不要做 |
|---|---|---|---|
| **可翻译文本** | `message` / `errorMsg` / `description` | 走 `MessageUtils.getMessage(key)`，资源文件配多语言 | 硬编码中文 |
| **码值/枚举** | `status` / `code` / `type` / `effectLevel` | 返回稳定码值（如 `active` / `1`），由**前端语言包**映射文案 | 后端返回"已开工"/"Started" |
| **库内单语言数据** | `name` / `title` / `address` | 评估是否进多语言表（schema 改造）或前端翻译层 | 混入可翻译文本类 |

**关键判断**：「数据多语言化」与「UI 多语言化」是两个不同问题——`name` 字段在库里只存了中文，不是国际化缺陷，是数据模型缺陷；改造成本远高于前两类，通常单独立项。

### Step 4：方案推荐

按三分法逐项给出「改 / 不改 / 待讨论」建议，每条标注：
- **改造成本**（低：加一行 `MessageUtils` / 中：加拦截器+改过滤器 / 高：schema 改造）
- **影响面**（仅当前接口 / 全局生效 / 需回归测试的范围）
- **优先级**（P0 硬编码中文 / P1 缺拦截器 / P2 兜底语言未设定 / P3 数据多语言化）

明确写出「先建议后实施」，等用户确认再动手。

## 输出格式（四段）

```markdown
## 一、基础设施现状
- 资源文件：有 zh_CN / en_US / zh_TW，缺 am_ET
- MessageUtils：已接入，但仅 int code 版本
- LocaleResolver：默认 AcceptHeaderLocaleResolver
- LocaleChangeInterceptor：缺失 ← 这是 ?lang= 无效的原因
- 过滤器接入：Shiro 401 路径未解析 locale ← 这是 401 永远中文的原因

## 二、实测对比表
（按 Step 2 的 7 个用例列表，标注 ✅ / ❌）

## 三、字段三分法清单
（按 Step 3 三类列出目标接口的全部响应字段）

## 四、改造建议
| # | 项 | 成本 | 影响面 | 优先级 |
|---|---|---|---|---|
| 1 | 加 LocaleChangeInterceptor | 低 | 全局 | P1 |
| 2 | Shiro 过滤器接入 lang 解析 | 中 | 401/403 | P0 |
| 3 | 硬编码 msg 改 MessageUtils | 低 | 当前接口 | P0 |
| 4 | 兜底语言设为英文 | 低 | 全局 | P1 |
| 5 | 补 am_ET 资源 | 低 | 阿姆哈拉语 | P2 |
```

## 验收矩阵模板

改造完成后，至少跑以下 15 项用例全绿才算完成：

| # | 场景 | 期望 |
|---|---|---|
| 1 | 业务错误 `?lang=en_US` | 英文 msg |
| 2 | 业务错误 `?lang=zh_CN` | 中文 msg |
| 3 | 业务错误 `?lang=am_ET` | 阿姆哈拉语（或英文回落） |
| 4 | 业务错误 `?lang=zh_TW` | 繁体中文 |
| 5 | 业务错误 无参数 | 兜底语言（项目约定） |
| 6 | 业务错误 非法 `lang=bogus$$` | 兜底语言，不 500 |
| 7 | 业务错误 `Accept-Language: en-US` | 英文（旧行为保留） |
| 8 | 401 `?lang=en_US` | `Unauthorized` |
| 9 | 401 `?lang=zh_CN` | `未授权` |
| 10 | 401 无任何语言信息 | 兜底语言 |
| 11 | 401 `Accept-Language: zh-CN` | `未授权` |
| 12 | 成功路径 | `code:0`，业务字段无回归 |
| 13 | 404 负对照 | 404 响应存在且语言正确 |
| 14 | 同模块另一接口复验 | 与 #1 一致 |
| 15 | 非法 lang 不抛 500 | 回落兜底语言 |

**回滚预案**：改造前备份线上 jar / 配置，记录 md5；验收失败可 5 分钟内回滚。

## 边界与不做什么

- **不做**：前端 UI 文案国际化（走 design-system 类技能）
- **不做**：纯翻译文件编辑（走文档类技能）
- **不做**：非 Spring 技术栈的 i18n 审计
- **不做**：数据多语言化 schema 改造（单独立项，本技能只识别并标注）
- **不做**：未经用户确认直接改代码——审计结论交付后，实施需单独授权

## 参考资源

- `references/audit-checklist.md` — 完整的 grep 模式清单与字段分类判定表（审计时按需加载）
