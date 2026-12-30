# 图标 tofu 与 SPA fallback 排查细则

> 本文件由 `verify-ui-in-browser/SKILL.md` 按需引用：图标显示成方框叉、静态资源 200 text/html 或需要四层判据时读。

**症状**：按钮/标签前的图标显示成方框内 X 或空白方块（用户常直接红框圈出来指认）。

**根因模式（不是"环境问题"）**：CSS 里 `@font-face` / 图片用**绝对站点根路径**（如 `/xxx/static/font/icon.woff2`），而当前宿主（dev server、子路径部署、网关）没有该前缀的路由 ⇒ SPA history fallback 把它答成 **`200 text/html`（不是 404！）** ⇒ 浏览器拿 HTML 当字体/图片解析失败 ⇒ tofu。**关键迷惑点：状态码是 200，网络面板看着"成功"**，只看 `status` 的断言永远抓不到。

**四层判据（都要能失败）**：

1. **网络层（最省事的自动抓法）**：CDP `Network.responseReceived` 收集所有带静态扩展名（`woff2?|ttf|eot|otf|css|js|png|jpe?g|gif|svg|ico`）的响应，断言 `status==200 && mimeType` 命中 `text/html` 的集合**为空**。这里只判静态资源，SPA 入口 document 返回 `text/html` 是正常态；静态资源被答成 HTML 即缺陷，清单直接给出被吞的 URL。
2. **运行态**：对每个图标字体族枚举 `document.fonts`，找到 `family` 匹配项并断言 `status==='loaded'`；`document.fonts.check('12px <family>')` 只作辅助信号（系统字体也可能返回 true）。找不到匹配项或全部未加载，就是字体没拿到。
3. **像素层**：改前/改后**同 bbox、同倍率** `compare`，`diff_pixels` 必须 >0（图标真的变了）；同图自比必须 ==0（负对照，证明量具没坏）。
4. **双端 parity**：把 dev 代理表与生产网关/nginx 的 location 前缀**逐个比对**——生产修过、dev 没同步，是这类缺陷最常见的成因（同一根因在两个环境分别复发）。

**结案纪律**：不得以「headless 环境不加载字体」「第三方页面改不动」结案。先跑第 1 层拿 content-type——`200 text/html` 就是本侧路由缺失，属可修范围；确实上游不可达（5xx）时才可标注「修复效果未实测」，且要写明是哪一条断言因何未能判定。

**修复形态**：给该前缀补同源代理/反代（dev 代理表加一条 `pathRewrite`；生产加 `location` + 静态资源 `expires`），改完必须重启 dev（代理中间件不热加载），再跑第 1/2/3 层复验。
