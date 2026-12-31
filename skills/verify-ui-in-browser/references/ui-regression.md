# 图标、依赖、主题和数据回归

## 图标方框叉或空白（tofu）

先查 `@font-face` 或图片的绝对根路径（如 `/xxx/static/font/icon.woff2`）。dev server、子路径部署或网关若缺路由，SPA fallback 会以 `200 text/html` 返回页面。逐项取证，遇 5xx 或其它阻塞说明哪条未验及原因。

1. 用 CDP `Network.responseReceived` 筛静态扩展名（`woff2?|ttf|eot|otf|css|js|png|jpe?g|gif|svg|ico`）。列出 `status==200` 且 `mimeType` 命中 `text/html` 的 URL，应为空，排除正常 document 入口。
2. 对每个图标族在 `document.fonts` 找 `family` 匹配且 `status==='loaded'` 的项。无匹配或全未加载判红。`document.fonts.check('12px <family>')` 仅辅助，系统字体也能返回 true。
3. 改前/后同 bbox、同倍率 `compare`，`diff_pixels` 须 >0，同图自比须 ==0。
4. 逐一比对 dev 代理与生产网关/nginx 的前缀。按授权为缺失前缀补同源代理（dev 的 `pathRewrite`，生产的 `location` 和静态 `expires`）。代理中间件不热加载，重启自有 dev 再验前三项。

## 数据、失败态和主题

每种缺陷都应能触发失败断言，截图作佐证。修复后逐项检查本清单，补上缺失判据。

| 对象 | 可失败判据 |
|---|---|
| 实际版本 | `index.html` 加载的 `main.*.js` 哈希匹配部署或构建件，必要时加 cache-busting 参数整页重载 |
| 关键字段 | 对照后端同一单据的具体值，节点/办理人非空且非 `-`，终态有办结时间和审批结论 |
| 跨系统动作 | 回读依赖系统（如 AlphaFlow `workflow-history` 的 `apprCode 0/1`），与页面、单据状态三方对照 |
| 有数据的依赖请求 | 日志无 401/ERROR，响应体有预期业务数据，本侧 200 仍要查依赖侧 |
| 合法空集与失败 | 后端区分取数失败和命中 0 行，页面分别展示可读错误和空数据原因，各留截图 |
| 暗色主题 | 放大弹窗标签列核 `Descriptions`、`Table` 的实际底色，排查组件默认值如 `@descriptions-bg:#fafafa` |

在自有隔离实例用路由拦截、失败夹具或受控故障注入复验。确需停服务限本轮创建且已获授权的实例。故障和恢复成对取证，区分模拟、真实故障与真实恢复。

## 预览交互

按产品契约验证站内 Viewer、同页放大或新标签页。图片用 `naturalWidth/naturalHeight > 0` 或等效判据。对话框实测缩放/关闭、键盘与 Escape 策略、背景隔离、焦点回归和上下文恢复。新标签页查目标和安全属性。
