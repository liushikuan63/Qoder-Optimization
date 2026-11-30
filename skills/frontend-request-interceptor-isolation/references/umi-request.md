# 产品实例：umi-request 全局拦截器 + workflowapp 上传组件族

来源：2026-10-29 workflowapp 项目「上传失败 / 不是 multipart 请求」修复，已验证并上线。

## 库内证据

- `node_modules/umi-request` 源码：`Core.requestInterceptors.push(handler)` —— 拦截器数组挂在类静态上，所有实例共享。
- `.use(newMiddleware, opt)` 默认 `{ global: true, core: true }`；只有显式 `{ global: false }` 才写入实例私有链。
- `simplePostMiddleware` 对 FormData 走 `options.body = data` 分支；若前置拦截器已写入 JSON `Content-Type`，boundary 丢失。

## 项目现场

- 两套请求封装：`frontend/app/src/utils/request.ts`、`frontend/app/src/utils/request1.ts`，均向共享实例 `.use` 拦截器 → 后加载者污染先加载者。
- 受影响组件：`uploadImg`、`uploadToFiles`、`LogoUpload`、`tinymce` 富文本上传。
- `LogoUpload` 用原生 `action` 直传，不带 token → 401；同类组件补 headers，并把 `code !== 0` 视为失败。

## 修复

- 拦截器改实例级 `{ global: false }`（必要时 `{ core: false }`）；
- 保留调用方 header；FormData 场景删除 `Content-Type`；
- 同族组件逐个扫描一并修。

## 契约脚本

`acceptance/verify-request-isolation.cjs`：

- 用项目自身 `typescript` + `umi-request` 起本地 HTTP 服务；
- 两种模块加载顺序分别断言：FormData 请求带 `multipart/form-data; boundary=...`、自定义头保留、token 注入成功；
- 对备份代码断言 `ORIGINAL_DEFECT_CONFIRMED`，修复后断言 `REQUEST_ISOLATION_PASS`；
- 路径已相对化（`path.resolve(__dirname, ...)`），可在任意工作目录复跑。

回归命令（项目根）：

```bash
node --check acceptance/verify-request-isolation.cjs
node acceptance/verify-request-isolation.cjs
```

## 坑

- 只修 `uploadImg` 一个入口无效——根因在共享实例，必须扫全族。
- 用 `node -e` 传含 `!==` 的脚本会被 bash 历史扩展改写；落盘 `.cjs` + `node --check`。
- 仅看 HTTP 200 会把 `{code:500}` 的业务失败当成通过，必须断言响应信封。
