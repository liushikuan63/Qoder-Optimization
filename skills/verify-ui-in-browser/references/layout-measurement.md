# 布局量测与修复

在本技能的 `scripts/` 目录中用 `node` 运行 `.cjs`，用 `python` 运行 `.py`。表格以[表格布局清单](table-layout-checklist.md)的判据、量测代码和覆盖要求为准。

## 操作列与行高

1. 裁剪放大高密度操作列查按钮同行、行高与固定列裁切。用 headless Edge/CDP `Runtime.evaluate` 及清单 §3 量测。全部声明路由 × 页签 × 弹窗表格合并为 flat measure。
2. 独立路由清单另存 coverage，列全页面、表、预期行列索引。虚拟表声明 `virtualized: true` 和完整稳定 `expectedRowIds`，采全数据窗口。`source` 只供追溯。内联 coverage 无效，缺 manifest 判 `INCONCLUSIVE`。
3. `assert-no-wrap.cjs <measure.json> --coverage-file <coverage.json>` 查同一行可见按钮 `top`（±2px）与 `scrollWidth > clientWidth+1` 溢出。仅要求等高时加 `--check-row-height --height-tolerance 2`，文本合法换行可变高。无操作列可从该量测省略，或用 `hasOperationColumn:false` 得 `NOT_APPLICABLE`。仍验路由和列覆盖。
4. `assert-column-align.cjs <measure.json> --coverage-file <coverage.json>` 默认 `--tolerance 2 --height-tolerance 12`。逐列验完整几何、th/td 物理对齐、`thWrapped=false`、表头与正文行高中位数差（12px）。复合控件记录跳过坐标比较的理由。省略提示须全文相等、真实交互可见、键盘/触屏可达且 Esc 关闭。
5. 固定列按物理 `left/right` 分侧声明，独立滚动到各自逻辑边界取渲染内容边缘，误差 >1 CSS px 判红。LTR 左/右为 start/end，RTL 为 end/start，双侧各取一次。
6. 两脚本跑 `--selftest` 和隔离量测件，逐条证实正例通过、内置换行或对齐缺陷判红。仅已知缺陷旧构建设 `--expect-fail`，新构建用完整 coverage 和 `--expect-pass`。

按实测宽度设置列宽、换行与省略，操作组与表头对齐，按钮容器用 `display:flex; flex-wrap:nowrap; white-space:nowrap;`。超过 3 个操作优先收进「更多」，禁用 `show-overflow-tooltip` 遮掩换行。

## 量测工具与陷阱

机器判据脚本（本技能 scripts/，均可失败、EXIT 1 判红）：

- `assert-shortscreen.cjs <measurements.json>`：矮屏布局断言（横向溢出、双滚动条、未声明溢出、首屏关键操作可见），测量 JSON 由清单内 harness 导出。
- `assert-scrollbar.py <shot.png> "--thumb=#…" "--track=#…" --width 8 "--forbid=#…,#…"`：滚动条视觉语言像素断言（带宽/反例色/暗轨存在/WCAG ≥3:1）；负对照＝注入旧调色板截图判红后移除复绿。

- `assert-edge-gutter.cjs <measure.json> --expect r1,r2,… [--min-x 12] [--min-y 8]` 检查文本轴、块轴、四向内缩、路由与稳定性。先验 `pageLoadedMeasured` 和 `transitionSettled`，超时、缺主容器或过渡残留判红。Git Bash 先 `export MSYS2_ARG_CONV_EXCL="*"`，否则 `--expect /,/source` 会被转为 Windows 路径，退出 2。
- `harness-inset-probe.cjs` 在同源 iframe 稳定后二次量测，排除表头误入文本轴与滚动条宽度误判。超时补量要冻结读数，结束清掉计时器。
- `assert-layout-collapse.cjs <measure.json> [--min-list 200] [--gap-min 8] [--gap-max 20] [--dead-max 40] [--overflow-wide 0] [--overflow-narrow 200]` 验列表高度、分页间距、留白、横溢与错误解释。兼容 `tableHeight`/`listHeight`、`pageFillBottom`/`containerBottom`。仅 `paneIsAncestor` 为真时要求面板不矮于列表，否则只验下限。仅有 alert 或错误 toast 才要求错误解释，允许真实空表。
- `harness-layout-probe.cjs` 核实溢出容器 `overflow-x` 为 `auto/scroll`，否则记 `hOverflowUnusable`。外层 hidden 可造成恒零。

## 贴边与布局塌陷

- 同向偏移先查 `hostVisibility`、`transitionStuck`、`residueCleared`。隐藏页 rAF 节流会残留过渡，右/底轴可偏 20px。细则见[内缩清单](edge-gutter-layout-checklist.md)。禁止为过检将阈值改为零或放任分页贴底。
- 查同一组件使用点，`--expect` 列全部受影响路由，缺一判红。共用壳层影响全站才全扫。结合背景、盒模型、gap、滚动容器和产品约定确认文字内缩或块间距，保护合法全宽背景。
- 在拥有 padding/margin 的共用布局或局部组件消除重复定义，验证无关页面行为。阈值变更后重跑有缺陷的旧量测件，确认判红，记录旧标准漏项。
