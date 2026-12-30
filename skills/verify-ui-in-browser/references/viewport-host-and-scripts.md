# 视口 / 宿主能力与布局判据脚本

> 本文件由 `verify-ui-in-browser/SKILL.md` 按需引用：多断点、宿主 viewport 能力、布局脚本参数与退出码、六个真跑坑时读；多断点清单仍见 [multi-breakpoint-checklist.md](multi-breakpoint-checklist.md)。

先读取实际视口、DPR 与可见性，不沿用其他会话的固定尺寸。宿主有 viewport/resize 仿真工具时优先使用，测试结束恢复本轮更改；无该能力时用项目已有浏览器测试、隔离后台浏览器或同源 iframe。没有真实运行的断点明确标未验证，CSS 注入不冒充真实响应式实测。

### 多断点实测

按项目支持范围选择宽度与高度组合，使用现有 viewport 仿真、headless Edge/CDP 或同源 iframe harness；iframe 只能证明嵌入视口的布局，不能替代顶层移动设备、触控与宿主行为。`responsive-craft` 的 `preview.js <页面或URL> --breakpoints 375,768,1024,1440` 与 `--sizes 1366x768,1280x720,825x785` 是可选工具示例。按 [references/multi-breakpoint-checklist.md](references/multi-breakpoint-checklist.md) 检查横向溢出、sticky、触控目标、IME、矮屏关键操作及合法滚动，并在自有隔离实例验证负对照。

机器判据脚本（本技能 scripts/，均可失败、EXIT 1 判红）：

- `assert-shortscreen.cjs <measurements.json>`：矮屏布局断言（横向溢出、双滚动条、未声明溢出、首屏关键操作可见），测量 JSON 由清单内 harness 导出。
- `assert-scrollbar.py <shot.png> --thumb #… --track #… --width 8 --forbid #…,#…`：滚动条视觉语言像素断言（带宽/反例色/暗轨存在/WCAG ≥3:1）；负对照＝注入旧调色板截图判红后移除复绿。
- `assert-edge-gutter.cjs <measure.json> --expect r1,r2,… [--min-x 12] [--min-y 8]`：四向内缩与贴边断言（文本轴 + 内容块轴 + 路由覆盖率 + 量测稳定性），消费 `harness-inset-probe.cjs` 的产出。除阈值外还先判 `pageLoadedMeasured`（超时/缺主容器的记录没有可信读数，判红而不是让阈值各报一次 null 不达标）与 `transitionSettled`（过渡类残留会让右/底轴系统性偏移，实测 −20px）。**Git Bash 下必须先 `export MSYS2_ARG_CONV_EXCL="*"`**，否则 `--expect /,/source` 会被改写成 Windows 路径，脚本会直接 exit 2 报出来。
- `harness-inset-probe.cjs`：内缩量测 harness（同源 iframe、settle 后取第二次；已内置「表头误入文本轴」「滚动条宽度误判贴边」两处修正的参数化版本）。
- `assert-layout-collapse.cjs <measure.json> [--min-list 200] [--gap-min 8] [--gap-max 20] [--dead-max 40] [--overflow-wide 0] [--overflow-narrow 200]`：列表塌陷 / 分页死白 / 分页贴底 / 横向溢出 / 错误态可解释断言，兼容新旧字段名（`tableHeight`/`listHeight`、`pageFillBottom`/`containerBottom`）。面板高度规则按 `paneIsAncestor` 分叉：pane 是 list 的祖先才判「面板不该比表格矮」，否则只能按下限判塌陷（`.el-table` 含表头本就比 `.el-table__body-wrapper` 高，直接判 `pane>=list` 是反的）；错误态只在**确有 alert/错误 toast 信号**时要求可解释，真实空集显示空表不是缺陷。
- `harness-layout-probe.cjs`：上述布局量测 harness；会校验溢出容器 `overflow-x` 确为 `auto/scroll`，不是则记 `hOverflowUnusable` 而不是产出恒 0 的假绿读数。
- `assert-no-wrap.cjs <measure.json> --coverage-file <coverage.json> [--height-tolerance 2] [--check-row-height] [--expect-pass|--expect-fail] | --selftest`：操作组逐组检查按钮 top、操作单元格横向溢出及无可见操作时的受控原因。measure.json 要提供 schema v3 observed 数据，独立 coverage manifest 提供预期页面、表名、行索引和列索引，完整 `columnIndexes`，每行提供唯一 `rowIndex`、操作单元格范围、组与按钮读数；内联 coverage 会被忽略。`--check-row-height` 增加有限行高检查。状态码为 PASS `0`、FAIL `1`、用法/输入错误 `2`、NOT_APPLICABLE `3`、coverage 缺失 `INCONCLUSIVE` `4`。
- `assert-column-align.cjs <measure.json> --coverage-file <coverage.json> [--tolerance 2] [--height-tolerance 12] [--expect-pass|--expect-fail] | --selftest`：检查表头/正文行高中位数差、完整行列覆盖、th-td 对齐、截断全文可达与固定列遮挡。表格需声明方向、空态、实际固定侧检测结果和 schema v3 observed 数据，独立 coverage manifest 提供预期覆盖。`fixedChecks[]` 每个物理固定侧独立记录逻辑边界、边缘坐标、渲染内容基准及采样行数；RTL 使用已识别的 `scrollModel`。全文提示 `text` 必须与 `headerText` 逐字相等。退出码与 `assert-no-wrap.cjs` 相同。

**六个坑只有真跑才暴露**（A 表头进文本轴 / B 外层 `overflow-x:hidden` 恒 0 / C settle 后二次量测 / D 超时后补量必须冻结读数 / E 隐藏标签页 rAF 被节流→过渡类永久残留→读数系统性偏 20px 并造假出「壳层底边缺陷」/ F 超时定时器未 clear 会把已完成的记录标成 timeout）：细则、参数与本轮实跑数字见 [references/edge-gutter-layout-checklist.md](references/edge-gutter-layout-checklist.md)。
