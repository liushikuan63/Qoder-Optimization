# 整体新建 spec 示例（形态: 整体新建）

> 用法：从零新建页面 / 站点 / 演示原型时，复制下面的骨架；完整示例展示七块写到什么颗粒度（颜色、字体、间距、动效全部有数值，区块与资产逐条可查）。
> 写法（技能 §4.2）：一条要求一行；必须 / 不得 / 应当 / 可以（英文 MUST / MUST NOT / SHOULD / MAY）表强度；关键约束放开头与验收处；禁隐喻与不可判定词；歧义处给正例 + 反例。
> 生成前读一遍再落笔；版本号一律现查并标注日期，不写"最新版"。
> 按技能 §9.5：交给用户审核的 spec 需中文 + English 双语成对；本示例为便于阅读只展开中文正文，实际交付时每节后附英文对照（结构、数字与判定一致），标题已按双语示范。
> 带 `<!-- fixture:build-spec.md -->` 的代码块会被校验脚本抽取做正例回归，改示例时别破坏块边界。

## 1. 骨架模板（复制后填）

````text
# <项目名>（整体新建）

形态: 整体新建
强度: 小 | 中 | 大

## 1. 目标与成功画面 / Goal & Success
Brief：受众 / 要促成的可观察动作（用户完成后做什么）/ 语调（2–3 个形容词 + 一个示例）/ 打开后第一屏是什么。
English: audience / the observable action the user takes after reading / tone in 2–3 adjectives with one example / what the first screen shows.

## 2. 明确不做 / Out of Scope
- 无后端 / 无支付结账 / 不冒充真实机构或品牌 / 不做 SEO 专项……（每条可核查）
- No backend / no payment or checkout / no impersonating real organizations or brands / no SEO work. (each verifiable)

## 3. 关键路径 / Key Paths
- UC1: 谁 → 动作 → 结果（含空态 / 失败 / 降级）

## 4. 数据与行为约束 / Data & Behavior
- 变量表：[VAR] + 默认值 + 派生规则（如 [BRAND_SLUG]）
- 所有文案 / 数据 / 图片路径 / 链接集中 <内容文件>，组件不硬编码
- 示例数据必须带示例标注，不用真实时钟计算

## 5. 非功能约束 / Non-functional
- 构建命令 / base 路径 / sourcemap / 产物体积预算
- 资源全部自托管；无障碍降级（prefers-reduced-motion）

## 6. 验收标准 / Acceptance
```bash
<build command> && <test command>
```
- [ ] 关键路径在真实浏览器走通并截图（含一条负向用例）
- [ ] 降级行为实测（如 reduced-motion 下动效停止）
- [ ] 产物体积与 sourcemap 检查、无外链资源
- [ ] 最终检测审计：production-readiness-audit 报告校验 exit 0

## 7. 设计令牌 / Design Tokens
- 颜色：十六进制 + 语义角色 + 只允许出现在哪
- 字体：族 / 字重 / 来源（自托管）
- 间距 / 圆角 / 栅格数值；动效时长表 + 降级行为

## 8. 区块解剖 / Section Anatomy
### <区块名 / Section name>
结构 / 文案来源 / 桌面与移动布局 / 动效 / 数据来源（至少 3 个区块，用 ### 标题）

## 9. 资产清单 / Assets
- 文件名 / 尺寸或比例 / 格式 / alt / 来源与再分发 / 自托管声明

## 10. 禁止事项 / Implementation Red Lines
- 实现红线 ≥3 条：不硬编码文案 / 不引 CDN / 不伪造品牌 / 不频闪……全部可核查
````

### 双语版式（§1 示例）

```text
## 1. 目标与成功画面 / Goal & Success
中文：为虚构的「山脊夜观天文台」做单页站点，受众是夜间上山的家庭；目标是让访客选好场次并保存预约；语调克制、具体。
English: A single-page site for the fictional Ridge Night Observatory; the audience is families heading up the ridge at night; the goal is to move visitors to pick a slot and save a pick; the tone is restrained and concrete.
```

中文与 English 语义等价；数字、命令、路径与代码不翻译。发给模型的执行提示词只带英文版（§9.5）。

## 2. 完整示例（虚构项目）

<!-- fixture:build-spec.md -->
````markdown
# 山脊夜观天文台（整体新建）

形态: 整体新建
强度: 中
判据: 单页展示站、无后端、内容与视觉占主导、一次性交付

## 1. 目标与成功画面 / Goal & Success
为虚构的「山脊夜观天文台」做单页站点：三个观测穹顶的介绍、每周开放场次表、一个只在本机保存的预约选择器，以及两档安静的支持会员。受众是计划夜间上山的家庭与天文爱好者；目标是让访客从浏览穹顶走到选好场次并保存预约；语调克制、具体，像一位夜观向导在耳边说话。打开后第一屏是深色夜空下的主穹顶照片与一句话介绍。

## 2. 明确不做 / Out of Scope
- 不做后端、账号、支付或任何会提交到服务器的表单
- 不使用真实机构、真实地名或真实人名；全部内容为虚构示例
- 不做地图、导航或第三方嵌入
- 不做 SEO 专项：只保留 title 与 favicon
- 不做多语言与明暗主题切换

## 3. 关键路径 / Key Paths
- UC1: 访客打开首页 → 看到主视觉与三个穹顶卡片 → 向下滚动浏览
- UC2: 访客查看场次表 → 切换工作日 / 周末 → 列表即时更新
- UC3: 访客在预约卡选择日期与场次 → 调整人数 → 点「保存预约」→ 本机保存成功面板
- UC4: 未选择场次直接保存 → 行内提示「请先选择场次」，不写入本机存储

## 4. 数据与行为约束 / Data & Behavior
- 变量表：`[SITE_NAME]`（默认「山脊夜观天文台」）、`[RIDGE_NAME]`（默认「北脊」）、`[ADULT_PRICE]`（默认「¥80」）；派生 `[SITE_SLUG]` 用于本机存储键（小写、连字符）
- 所有文案、穹顶数据、场次、价格与链接集中在 `src/content.ts`，按区块导出类型化对象；组件不得硬编码文案
- 替换变量后，标题、段落与图片 alt 必须按同长度、同语调重写
- 场次与余位为示例数据，界面必须标注「示例排期，非实时场次」
- 预约只存 localStorage（键 `[SITE_SLUG]-booking`），加载时恢复；不上传、不校验库存

## 5. 非功能约束 / Non-functional
- 构建：`npm run build` 输出静态文件；base 为 `./`，关闭 sourcemap，产物 < 5 MB
- 资源全部自托管：图片放 `public/images/`，字体走本地包，不引 CDN、不带统计脚本
- 动效遵守 prefers-reduced-motion：降级为静态渐变，交互状态保留
- 所有按钮有可见 focus ring；键盘可完成 UC3 全流程

## 6. 验收标准 / Acceptance
```bash
npm ci && npm run build
```
- [ ] UC1–UC4 在真实浏览器走通并截图（含 UC4 负向用例）
- [ ] prefers-reduced-motion 模拟下动效停止、点击态保留
- [ ] dist/ 产物 < 5 MB 且无 .map 文件
- [ ] grep 构建产物无外部 http(s) 资源引用（许可链接除外）
- [ ] 最终检测审计：production-readiness-audit 报告经 readiness-report-check.cjs 校验 exit 0（不适用项写理由）

## 7. 设计令牌 / Design Tokens
- 颜色：夜底 `#0B1020`（页面背景）、卡片 `#141B2E`、细线 `#24304A`、主文字 `#EDEFF5`、弱化文字 `#9AA6BF`、强调 `#7FB2FF`（仅链接、焦点环与选中态）；穹顶标记色 `#FFB86B` / `#7FB2FF` / `#9AE6B4` 只用于 3px 顶边与圆点
- 字体：展示 Outfit 600，正文 Inter 400/500，时间与标签 IBM Plex Mono 400；字体包本地引入，不连字体 CDN
- 间距与圆角：区块内边距桌面 96px / 移动 64px，容器最大宽 1120px；卡片圆角 16px，按钮胶囊圆角 999px；纵向节奏为 8px 倍数
- 动效：卡片滚动显现 500ms ease-out、上移 24px，同组错开 60ms；按钮按下缩放 0.96、200ms；背景星点漂移 120s 循环、透明度上限 0.12，不脉冲
- 降级：prefers-reduced-motion 下星点与浮动停在静态渐变，显现即时可见，按下状态保留

## 8. 区块解剖 / Section Anatomy
### 顶部导航
结构：字标 → 三个锚点链接 → 「场次预约」胶囊按钮；文案取自内容文件 nav 与 cta。桌面单行，移动端折叠为菜单抽屉；滚动 80px 后获得底色与细线。动效：抽屉下滑 250ms。
### 主视觉
结构：眉题 → 大标题（含 `[SITE_NAME]`）→ 一段说明 → 两个按钮 → 主穹顶照片。桌面 55/45 双栏，移动端上下堆叠；照片 3:4、圆角 16px，左下角等宽说明牌。动效：标题行错开上浮 90ms，照片从 1.04 缩放归位；星点图层透明度 0.16。
### 穹顶卡片
结构：三张卡片，每张 = 编号 → 名称 → 口径与用途一行 → 一句介绍；数据来自内容文件 domes 数组，卡片顶部 3px 标记色。桌面三列、移动单列；进入视口时显现，其余保持静态。
### 场次表
结构：工作日 / 周末切换 → 场次列表（时间、名称、穹顶标签）；数据来自内容文件 schedule。切换时列表 200ms 交叉淡入；列表行静态，仅悬停提亮。
### 预约卡与页脚
结构：日期与场次按钮 → 人数步进 → 合计行 → 保存按钮；保存后内联面板替换按钮行。页脚含字标、开放信息与示例数据声明。动效：确认面板淡入放大 250ms。
（区块数量与顺序以本节为准，组件按此拆分。）

## 9. 资产清单 / Assets
- `public/images/hero-dome.webp` — 3:4，主视觉照片；alt「夜色中的白色穹顶被一束柔光照亮」；生成图，随模板再分发
- `public/images/dome-a.webp`、`dome-b.webp`、`dome-c.webp` — 1:1，三张穹顶卡片；alt 分别为「圆顶内可见赤道仪」「穹顶缝隙露出星轨」「控制室里的老式转盘」；生成图
- 图标：lucide-react（ISC），只用 menu、x、clock、check、minus、plus、map-pin
- 字体：@fontsource/outfit 600、@fontsource/inter 400/500、@fontsource/ibm-plex-mono 400；本地打包
- 全部资产自托管，无 CDN、无外部图片链接

## 10. 禁止事项 / Implementation Red Lines
- 组件不得硬编码任何文案；改文案只能改内容文件
- 不得引入后端、第三方 API、统计脚本或 CDN 资源
- 不得使用真实机构名称、真实品牌标志或暗示官方合作
- 不得用真实时钟计算日期或场次；示例排期必须带示例标注
- 不得频闪、脉冲或让透明度大幅波动；不得复制参考站的文案、素材与代码
````

## 3. 与普通窄契约的差异（对照）

| 维度 | 窄契约 spec.md | 整体新建 spec.md |
|---|---|---|
| 交付形态 | 增量功能，按 UC 验收 | 一次性成型，整站可交付 |
| §2 | 功能范围禁令 | 范围禁令（无后端 / 无真实实体） |
| §4 | 业务规则（唯一性 / 权限 / 幂等） | 内容参数化（变量表 / 内容文件 / 示例标注） |
| §5 | 性能 / 安全 / 错误处理 | 构建不变量 + 无障碍降级 |
| 加档 | 「强度: 大」的 §7–10 高配四节 | 固定 §7–10：设计令牌 / 区块解剖 / 资产 / 禁止事项 |
| 验收 | 命令 + 勾选清单 | 再加真实浏览器截图、降级实测、产物与外链检查 |

两套加档互斥：标了 `形态: 整体新建` 就不要再套「强度: 大」的字段级契约与 UI 四态；需要分步实施时补 `plan.md` / `tasks.md`，不另造格式。
