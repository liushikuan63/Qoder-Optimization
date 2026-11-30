---
name: frontend-request-interceptor-isolation
description: 多请求实例互相污染致上传/鉴权异常（不是 multipart、鉴权头丢失、Content-Type 被覆盖）的诊断与隔离修复：先证全局拦截器共用（如 umi-request Core.requestInterceptors），改实例级 global:false 并保留调用方 header，FormData 删 Content-Type；用项目依赖+本地 HTTP 服务起契约脚本，按加载顺序断言 boundary/头/token。触发词：拦截器污染、umi-request、实例隔离、global:false。
---

# 请求实例拦截器污染与隔离

## 症状与根因

典型症状：

- 上传接口报「不是 multipart 请求」或 boundary 缺失；
- 某个请求实例丢失鉴权头 / 自定义头；
- JSON 请求和 FormData 请求互相覆盖 `Content-Type`；
- 单修一个上传入口无效，换另一个入口才偶发失败。

根因类别：HTTP 客户端把拦截器注册在**模块级全局数组**上。以 umi-request 为例，`Core.requestInterceptors` 是静态共享，`request.use(handler)` 默认写入全局；任何实例的 `.use` 都会作用于所有实例。axios 的 `defaults` 同理。

## 1. 先盘点全部请求实例

1. 列出前端所有请求封装：`request.ts` / `request1.ts` / `services/*` / 组件内直接 `fetch`。
2. 查库版本与源码：确认拦截器存放位置是实例字段还是模块级静态数组（`grep -n "requestInterceptors" node_modules/umi-request/dist/*`）。
3. 标出哪些 `.use` 调用没有传 `{global:false}`。

## 2. 先复现缺陷，再修复（契约先行）

用一个**契约脚本**钉住行为，脚本要求：

- 用项目自身依赖（如 `typescript` + `umi-request`）+ 本地 HTTP 服务，不 mock 掉被测逻辑；
- 从现役源码转译真实函数，不手抄一份「理想实现」；
- 按**两种模块加载顺序**各跑一遍（先 `request.ts` 后 `request1.ts`，以及反过来）——全局污染往往只在其中一种顺序下暴露；
- 捕获服务端实际收到的请求：`Content-Type` 是否含 `boundary=`、自定义头是否保留、token 是否注入、body 是否被改写。

先对**备份/原始代码**跑一次，断言输出 `ORIGINAL_DEFECT_CONFIRMED`；修复后同一脚本必须输出 `REQUEST_ISOLATION_PASS`。两次都跑，缺一不算验证。

## 3. 实例级修复

- `.use(handler, { global: false })`，必要时同时 `{ core: false }`；
- 实例创建处集中注册，禁止在业务组件里再 `use`；
- 保留调用方显式传入的 header，拦截器只补缺、不覆盖；
- FormData 场景**删除** `Content-Type`，让运行时自己带 boundary；不要手写 `multipart/form-data`；
- 统一响应信封判定（如 `code !== 0` 视为失败），避免「HTTP 200 就当成功」。

## 4. 修一处扫一片

按特征符号 grep 同族调用点：`uploadImg`、`uploadToFiles`、`LogoUpload`、富文本/编辑器上传、原生 `<input type=file>` 的 `action` 提交。逐个确认：

- 是否走共享实例；
- 是否手写 Content-Type；
- 是否缺 token / 自定义头；
- 失败分支是否只看 HTTP 状态。

## 5. 验收

1. 契约脚本两种加载顺序均 `REQUEST_ISOLATION_PASS`；
2. 真实 UI 上传（正常文件 + 大文件 + 非允许类型负例）成功；
3. 非 FormData 的 JSON 请求仍带 `application/json`（负对照，证明修复没把 JSON 链路改坏）；
4. 刷新后资源可回显；后端日志里 boundary 存在。

## 6. 脚本卫生

- 探针/契约脚本落盘 `.cjs` 后 `node --check`，不要用 `node -e` 传含 `!==` 的长表达式（bash 历史扩展会把 `!` 吃掉）；
- 路径用 `path.resolve(__dirname, ...)`，保证换工作目录仍可跑；
- 测试服务用独占端口，结束按端口预览 PID 后精确关闭。

## 产品实例

- umi-request `Core.requestInterceptors` 全局共享 + workflowapp 上传组件族修复：[references/umi-request.md](references/umi-request.md)
