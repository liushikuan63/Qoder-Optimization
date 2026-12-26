# 四向内缩 / 布局塌陷 / 报错可读性 判据清单

来源：真实前端验收与线上负对照实测（多页面、多视口、真实点击与截图）沉淀出的判据，不是通用审美口号。
用法：在浏览器执行 `scripts/harness-inset-probe.cjs` 和 `scripts/harness-layout-probe.cjs` 导出的探针，把两种量测分别存成 JSON，再用
`scripts/assert-edge-gutter.cjs` / `scripts/assert-layout-collapse.cjs` 判红绿。**每条判据都必须能失败**——
判据上线前先拿「已知有缺陷的旧构建」量测件跑一遍，跑出红才算成立。

项目布局契约优先。表中的 12px / 8px、200px、8–20px、40px 等是已有布局的样例默认值，采用前核对产品设计并通过对应 CLI 参数声明；不应把合法的全宽、分页或滚动设计改成样例外观。路由覆盖范围取本次改动影响面；只有共用壳层影响全站时才要求全路由。下文历史量测数字只解释判据来源，不证明当前项目通过。所有故障与 CSS 注入只用于自有隔离实例；不得据此停共享服务或修改生产页面。

## 一、判据表

| # | 缺陷类别 | 可量化判据 | 怎么量 | 常见假绿陷阱 | 根因修法 |
|---|---|---|---|---|---|
| A | 文字/内容块贴边（四向） | 文本框距主容器左/右内缩 ≥12px、上/下 ≥8px；块（卡片/告警/tabs/筛选表单）左或右内缩 ≤1px 即命中 | `assert-edge-gutter.cjs` | 只量**容器盒子**会把天生全宽的布局壳（`.page-fill`、页脚）误报成贴边；文本轴用「父元素自身 className 排除」会把表头算进来，量出假贴边 | 在布局契约里补**唯一真源**：区块级 `padding`，整块脱离边缘要用 `margin`（padding 只让背景贴边）；页脚脱离契约容器时单独补内缩 |
| B | 列表区被压扁 + 下方死白 | 列表可视高度 ≥200px；分页条底边与主容器底边差值落在 8–20px；分页条距视口底 ≤40px | `assert-layout-collapse.cjs` | **把「分页条紧贴容器底」当奖励**（旧判据 `|容器底-分页底|≤2` 实为贴边）；只看有没有滚动条不看高度 | 页面主体走与同类页相同的布局契约（tabs/表格放同一弹性容器，表格给 `height:100%`），内缩由全局契约提供 |
| C | 窄屏横向溢出 | 宽视口档溢出 =0；窄视口档 ≤约定上限（与同类页实测基线对齐，不凭空定） | 同上（`hOverflowPx`） | 量了 `overflow-x:hidden` 的外层——`scrollWidth-clientWidth` 恒为 0，怎么都不报红 | 组件库真实滚动容器是内层 `overflow-x:auto` 那层（如 `.el-scrollbar__wrap`）；列宽用 `min-width` 收敛而不是加断点 |
| D | 报错刷屏 | 同一错误文案在窗口期内只出现 1 个 toast；被门禁/停轮询时**请求数 0、toast 数 0** | 真实点击 N 次 + 计数控制台/网络 | 「连点只弹 1 个」可能是去重把不同文案也吞了——要同时验 403 与超时两种文案都显示 | 请求层按文案去重（时间窗），门禁/降级态停止轮询而不是继续打 |
| E | 状态假绿 / 空态不可解释 | 拉取失败时状态显示「未知」而非上次的「运行中/已配对」；空表文案说明**为什么空**（含错误码与重试入口） | 断网/403 场景实拍 + 文本断言 | 生产页面用合成数据兜底充数；只判「有没有行」不判「为什么没行」 | 失败态单独建模，卡内给可解释告警（错误码 + 重新检测按钮），告警块高度 ≤90px 不塌陷布局 |
| F | 量测态污染（过渡类残留 / 加载超时） | `transitionSettled` 与 `pageLoadedMeasured` 两条前置判据先过，阈值读数才有意义：残留 >0 或超时即判红并**丢弃该条读数** | 两个 harness 的 `transitionStuck`/`residueCleared`/`hostVisibility`/`timeout` 字段 | **把隐藏标签页的 rAF 节流当成业务缺陷**——本项目实例：上一轮登记的「壳层底边整体偏低 15px」实为 `fade-slide-enter-from` 残留带来的 −20px 假读数，清理后 `containerBottom=768`＝视口高、`gap=16` | harness 默认注入 `*{transition:none!important;animation:none!important}` 并剥掉残留类（`clearTransitionResidue:false` 可关掉做负对照）；确认是真缺陷才登记，见 §四 |
| G | 多语言列宽 | 有 i18n 的表格列一律 `min-width`（不是 `width`）；逐键核对各 locale 键数一致，且**用实际取键方式**比对而不是文本猜测 | `npm run build` + i18n 检查脚本 + 切语言实拍 | 只看中文视图；用正则数文件里的键（漏动态键、漏回退） | 列宽 `min-width`；最长语言（如英文/阿姆哈拉语）实拍一遍再放行 |
| H | 覆盖率 | 声明的路由清单必须**全部**测到（缺一个直接判红），只测单页不得报「全站通过」 | `assert-edge-gutter.cjs --expect` | 抽样 top-N 后汇报「全部通过」 | 路由清单来自路由表本身，不手写省略；额外路由也报出来 |
| I | 量测稳定 | settle 后测两次，差 >2px 记 `unstable` 并判红，稳定时使用第二次读数 | 两个 harness 内置 | 首测就当真值（异步数据/图表落地前的框不同），或「多测取平均」掩盖抖动 | 等本轮网络静默再量；判据等待条件要能失败（不等空表、不等 svg 存在） |
| J | 像素 vs DOM 冲突 | 启发式像素扫描只作交叉核对，**与 DOM 盒模型冲突时以 DOM 为准** | 白块扫描 + `getBoundingClientRect` 对照 | 像素启发式把表格内部白色单元格当成卡片边，读出「已内缩」的假绿 | 记录冲突并保留 DOM 读数；截图用于视觉确认，不用于唯一裁决 |
| K | 线上对照真伪 | 对照组用**不存在路径 + content-type** 判定，不看 HTTP 状态码 | 真实请求对照 | SPA fallback 下任何不存在路径都回 200，「旧 hash 仍 200」被误判成异常 | 真实资产 `application/javascript`，回退页 `text/html`；部署验收另按内容级 hash/md5 集合比对 |
| L | 卡片/栅格沿边不齐 + 容器空白带（2026-12-01 补） | ①同一行并排卡片底边差 ≤1px；②跨行卡（如左列画面卡跨两行）拉伸后底边与右侧末卡差 ≤1px；③内容容器内最后一行卡片底边距容器可视底边 = 容器 padding（>padding+8px 即空白带缺陷）；④同行卡片顶边差 ≤1px | 对每张卡片取 `getBoundingClientRect()` 的 top/bottom，按行分组两两比对（见 §三 片段） | **`align-items:start` 让同行卡各按内容高度收缩**，看图「差不多」实际差 20–200px；只量一列/只截一张图就报通过；把滚动容器里被藏起来的溢出当成「铺满」 | 同行/跨行卡 `align-self:stretch`；弹性容器链（`display:flex; flex-direction:column` + 中间层 `flex:1; min-height:0` + 栅格 `flex:1` + 末行 `minmax(min-content,1fr)`）让内容铺满、末行吸收剩余高度；不要用固定 px 高度硬编码 |
| M | 缺陷族覆盖（只修点名处） | 用户点名一处错位/空白带/贴边＝触发了**整类判据**：同页所有卡片的沿边、跨列/跨行边界、容器空白带必须全量测（按 L/H），只修点名处即判不合格 | 全页卡片 rect 全量采样后汇报总量与红项 | 修完点名的两处就收工——用户会再提醒「检查的时候要看整体效果，不要每次都让我提醒」（2026-12-01 原话） | 把 L 的量测做成一次性全页扫描，红项批量修；同族问题在负对照里留一个已知缺陷夹具 |

## 二、判据本身会被升级（留证方法）

抬高阈值后，**上一轮"已通过"的数据件必须重跑**：若旧数据件在新判据下变红，说明上一轮标准放过了缺陷（本项目实测：分页条 gap=0 的读数在新阈值下判 FAIL）。这类记录要写进缺陷清单，而不是只改脚本。

## 三、命令速查（Windows + Git Bash）

在技能目录使用 Node 调用 `probeSource(options)`。它返回零参数异步函数的源码。下例中的 `page` 是已打开同源站点的 Playwright 页面，路由、视口和选择器按项目填写。使用 `evaluate_script` 时可把同一段函数源码传给 `function` 参数，保存它执行后返回的 JSON 字符串。

```js
const fs = require('node:fs');
const inset = require('./scripts/harness-inset-probe.cjs');
const layout = require('./scripts/harness-layout-probe.cjs');
async function capture(page) {
  const options = { base: new URL(page.url()).origin, vw: 1366, vh: 768, mainSelector: '.app-main' };
  const save = async (file, source) => fs.writeFileSync(file, await page.evaluate('(' + source + ')()'));
  await save('inset.json', inset.probeSource({ ...options, routes: ['/forward'], blockInset: 1 }));
  await save('layout.json', layout.probeSource({ ...options, rt: '/forward',
    scrollSelector: '.el-table__body-wrapper .el-scrollbar__wrap' }));
}
```

```bash
export MSYS2_ARG_CONV_EXCL='*'
node scripts/assert-edge-gutter.cjs inset.json --expect /forward --block-inset 1
node scripts/assert-layout-collapse.cjs layout.json
```

`blockInset` 控制采样时的命中清单 `bh`。断言按 `--block-inset` 复核块数 `bn` 和两侧最小值 `bx`，任一侧 ≤ 指定值即失败，默认 1px，允许 0。旧量测只有 `bh` 时仅能验证默认阈值。空批次、缺失读数、隐藏的滚动容器以及两次量测间超过 2px 的几何变化均须复查。列表判据只计可见告警，告警文本还须按业务语义人工核实。

### 卡片沿边/空白带全页量测片段（判据 L/M 用）

```js
// 在目标页 evaluate：把所有卡片按 rect 采样，按行分组输出底边差与容器空白带
const cards = [...document.querySelectorAll('[class*=card], .panel, .vmsProgram, .vmsRoad')]
  .filter(el => el.getBoundingClientRect().height > 40);
const rects = cards.map(el => { const r = el.getBoundingClientRect();
  return { cls: String(el.className).slice(0, 50), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
const rows = {};                                   // 以 top 归组（±2px 视为同行）
for (const x of rects) { const key = Object.keys(rows).find(k => Math.abs(k - x.top) <= 2) ?? x.top;
  (rows[key] ??= []).push(x); }
const rowGaps = Object.entries(rows).map(([top, list]) =>
  ({ top: +top, bottoms: list.map(x => x.bottom), spread: Math.max(...list.map(x => x.bottom)) - Math.min(...list.map(x => x.bottom)) }));
const container = document.querySelector('[class*=con], main, .ant-modal-body');   // 内容容器按现场选
const lastBottom = Math.max(...rects.map(x => x.bottom));
const containerBottom = container.getBoundingClientRect().bottom - parseFloat(getComputedStyle(container).paddingBottom);
console.log(JSON.stringify({ spreadPerRow: rowGaps, blankBandPx: Math.round(containerBottom - lastBottom) }));
// 红：任一 spread > 1；blankBandPx 超出容器 padding 约定（>8 即疑空白带；合法留白须声明原因）
```

Git Bash 两个坑（都会静默改变结论）：路由串以 `/` 开头会被 MSYS 当路径转换，须
`export MSYS2_ARG_CONV_EXCL='*'`；数据件路径要给 Windows 形式（`D:/proj/...`），传 `/d/proj/...`
会被 Node 解析成 `C:\d\...` 而 MODULE_NOT_FOUND / ENOENT。脚本已对前者做**硬防呆**：`--expect`
里出现盘符或反斜杠时直接 `exit 2` 并报出该先设的环境变量，而不是让覆盖率假报缺失。

### 负对照两种模式（不改业务代码，harness 参数即可）

在隔离页面用上面的 `capture(page)` 重新采样，给负对照单独命名文件，并按相同阈值运行断言。

- 在 `inset.probeSource` 选项中加入 `probeCss: '.el-card{margin-left:0}'`，按实际布局选择能剥离内缩的样式。检查 `probeCssApplied`、实际读数和 `noFlushBlock` 判红，退出码须为 1。
- 在确有过渡类残留的页面设置 `clearTransitionResidue: false`。出现 `transitionResidue` 后应由 `transitionSettled` 判红，退出码为 1。没有残留时这条负对照尚未建立。

移除注入、恢复清理后重新采样和验证，交付时使用恢复后的记录。

## 四、只有真跑才暴露的坑（2026-11-21 实跑台账）

本轮把两个 harness 在真实浏览器里跑起来（Vite dev + 同源 iframe），暴露出静态读码发现不了的 3 个
harness 缺陷和 2 个判据语义错误，全部已修：

| 坑 | 症状 | 根因 | 修法 |
|---|---|---|---|
| D | 超时后 iframe 仍在后台加载完，补量污染旧记录 | 超时后 onload 还会再跑一次 | 每条路由独享 iframe，超时后只保留超时记录并回收该 iframe |
| E | 右/底轴系统性 −20px，并造假出「壳层底边偏低 15px」缺陷 | 隐藏标签页 rAF 被节流，Vue 路由过渡类（`fade-slide-enter-from/-active`，含 `position:absolute;width/height:100%;transform:translateX(20px)`）永久残留 | 默认注入 `transition:none` 并剥残留类，残留清不掉记 `transitionStuck` 判红；同时记录 `hostVisibility` |
| F | 已完成的记录被标成 `timeout:true` | 超时定时器没随正常完成一起 clear | `measureFrame()` 在 `finally` 里执行 `clearTimeout(timer)` |
| 判据语义 1 | 每条健康页面都报 `errorStateExplained` 红 | 无条件要求"解释空态"，而真实空集显示空表本来就正确 | 只在 `alertCount+errorToastCount>0` 时要求可解释 |
| 判据语义 2 | `paneHeight>=listHeight` 恒红 | `.el-table` 含表头，本就比 `.el-table__body-wrapper` 高，方向是反的 | 按 `paneIsAncestor` 分叉：祖先才判"面板不该比表格矮"，否则按下限判塌陷 |

**本轮数字（可复算）**：内缩判据 14 路由 × 预热二跑 = **85/85 PASS（EXIT=0，0 超时）**；负对照 A（留残留）
`/forward` 报「残留 8 个过渡类」EXIT=1；负对照 B（剥契约）`L=0/T=0/B=6` + 三个 flush block，EXIT=1；恢复后
13/13 PASS。布局判据 **31/32**，唯一红项 `1366x768@/dead-msg hOverflowPx<=0（实测 83）` 是**新发现的真实缺陷**
（不是判据错），根因见 `views/DeadMsg.vue` 固定列宽合计 1155px > 主区可用 ≈1078px。

**像素侧**：内置浏览器面板 `visibilityState=hidden` 时 `take_screenshot` 报
`NATIVE_BROWSER_VIEWPORT_UNAVAILABLE`，改由 CUA 后台启动 Edge（隔离 `--user-data-dir`）+
`get_window_state(screenshot_out_file=…)` 取真实窗口图；`set_window_frame` 把外框设到 1368×801
可让截图宽度正好等于 1366 视口，与量测档位对齐。要读列裁切等细节用 `zoom`（区域宽 ≤500px）。

