# 视口异常、原生端与浏览器自动化

## browser-use 无可见视口时的处理

遇 `NATIVE_BROWSER_VIEWPORT_UNAVAILABLE`、viewport=0x0 或 `visibilityState=hidden`，先检查页面、Browser 面板与宿主状态。优先已有面板，不抢系统前台焦点、不移动真实鼠标，不绕过工具拒绝。需要可见窗口时说明限制并请用户操作。按当前宿主能力取证，无法截图再用已有后台窗口截图或项目浏览器测试。

- 用页面检查工具读取可见文案、computed style 和持久化结果；模拟输入时，受控组件需要原生 setter + 对应事件。
- `textarea` 与 `input` 的 setter 不同；`Illegal invocation` 应先查 prototype 与目标对象。
- 导航或 reload 与导航后的断言分开调用；执行上下文被销毁时等页面可用后重新取证，不盲目重试同一调用。
- 截图拿不到就写明“DOM 断言通过，视觉未验证”，不宣称看到了界面。

## 非网页前台

- **小程序 / 小游戏**：调起**微信开发者工具**，在模拟器里实际点击走查并截图；涉及支付、相机、性能等真机相关能力时再走**预览 / 真机调试**。
  - 驱动方式：优先用开发者工具自带的 CLI / 自动化接口；否则用 computer-use MCP 对工具窗口 `launch_app` → `get_window_state` → `click` → 截图。
  - `miniprogram-ci` 的预览 / 上传只是产物交付，**不能替代**模拟器里的实际点击验证。
- **App（移动端）**：模拟器（Android emulator / iOS Simulator）或真机运行，`adb shell screencap` 等取截图；关键流程覆盖正反用例。
- **桌面客户端**：真实启动应用窗口，用窗口截图（computer-use `get_window_state`）取证，不能只看日志。
- Windows 下用 CUA 点击或输入前先读[窗口坐标、受控输入与截图守卫](windows-cua-guardrails.md)。

## Playwright / Cypress

- 复用项目框架，缺能力先查已有工具。优先 `role`、`label`、稳定 `test id` 和自动等待断言。等具体 UI 或请求，监听在操作前建立，避免固定 `sleep`、全站 `networkidle` 或反复重试。
- 找不到“查看 / View”先查 `svn log` 或 `git log` 对照时间与改动人。若已改为图标加 Tooltip，用 `.anticon-eye`、`aria-label`、`data-testid`，保留旧文案回退。新旧构建均要能点击，未匹配返回 null 并判红。同期服务重启后遇 `iframe count=0`，先用自有实例复验。
- 隔离登录与数据，服务、账号和产物互不干扰才并行。留首红及 trace/截图，排查选择器、数据竞争、异步顺序、环境差异。更换定位器或重试后的成功单列。
- OAuth、支付、邮件、短信须授权。mock、跳过单列。Tauri / Android / Cocos 另验原生端。

- 来源：Codex `local-browser-e2e`（2026-10-11 并入，原技能已停用）。

## 深度技巧（SPA / API 捕获 / 组件交互）

复杂 SPA、画布、API 交互见[浏览器专项](deep-browser-techniques.md)，包括 XHR/fetch 观测与自检、导航、点击、Vue 受控输入、双击和自动保存。静态对照方法见已有记忆 `tooling-frontend-api-archaeology`。
