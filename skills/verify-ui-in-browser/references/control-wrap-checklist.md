# 控件换行 / 行高异常验收细则

> 本文件由 `verify-ui-in-browser/SKILL.md` 按需引用：操作列按钮换行、行高异常、多按钮条带量测与判据脚本用法。单一真源仍为 [table-layout-checklist.md](table-layout-checklist.md)。

> **单一真源**：缺陷类→判据→脚本→量测代码与设计约定统一见 [references/table-layout-checklist.md](references/table-layout-checklist.md)；本节只留操作要点，避免两处阈值漂移。

**教训**：截图里已经出现「操作列多个按钮放不下、Delete 被挤到第二行、行高忽高忽低」，验收却只核对了"元素存在"就报正常。**元素存在 ≠ 布局正确**；高密度操作列 / 标签组 / 工具栏是多按钮行，必须显式量测是否被挤换行。

**要求**（凡表格列表页、含按钮组的前台验收必做）：

1. 截图复核时**放大/裁剪检查高密度操作列**：按钮是否同行、行高是否一致、是否被固定列裁切；只看整图缩略不算。
2. 从独立路由清单生成 coverage manifest，分别保存量测 JSON 与预期 manifest，再运行 `assert-no-wrap.cjs <measure.json> --coverage-file <coverage.json>` 与 `assert-column-align.cjs <measure.json> --coverage-file <coverage.json>`：
   - 核心判据：每行所有可见按钮 `top` 相同（±2px）= 单行；单元格 `scrollWidth > clientWidth+1` 判红；
   - `--check-row-height` 默认关——**文本列长内容合法换行也会让行高不同**，不能当换行判据；
   - **独立 coverage**：manifest 声明完整页面、表名及预期行列索引。虚拟滚动表还声明 `virtualized: true` 与完整稳定 `expectedRowIds`。`source` 只是可追溯描述，脚本不认证其真实性。缺少 manifest 返回 `INCONCLUSIVE`，量测 JSON 内联的 coverage 不作为预期；虚拟滚动表需汇总完整数据窗口，不能只测当前视口；
   - **同类扫描（用户点出一处＝扫一片）**：把**全部声明路由 × 全部页签 × 弹窗内表格**一次量测汇总成 flat measure 再整批判定；非操作表可从 `assert-no-wrap.cjs` 的量测中省略，也可显式声明 `hasOperationColumn:false` 并获得 `NOT_APPLICABLE`，但仍由独立 coverage 与列量测检查路由和列覆盖；
   - **表头换行与列内对齐**：表头文字换行会把表头行高撑高，看起来像列不齐。判据比较表头行高与正文行高中位数（默认容差 12px），并要求每列提供完整几何、th/td 物理对齐一致、`thWrapped=false`。省略时验证全文字符串完全一致且提示经真实交互可见、键盘/触屏可达并能按 Esc 关闭。复合控件记录跳过坐标比较的理由。修法：按实测宽处理换行与省略，操作组对齐方式与表头一致；
   - **左右固定列与 RTL**：固定列按物理 `left/right` 分别声明；每个固定侧在其对应逻辑边界采集独立几何。LTR 的物理左/右分别对应逻辑 start/end，RTL 则分别对应逻辑 end/start。双侧固定列必须在两个滚动位置各采一次，不能用一张截图声称同时到达两端。脚本只接受渲染内容边缘，固定侧误差超过 1 CSS px 判红；
   - **正负例建立**：用自测及隔离量测件证明每个判据的有效正例通过、已知缺陷负例失败；只有旧构建确实存在对应缺陷时才用 `--expect-fail`，新构建使用完整 coverage 的 `--expect-pass`；
   - 两个脚本都自带 `--selftest`（内置换行/对齐负例必须判红）。
3. 量测片段（浏览器侧，配合 headless Edge/CDP `Runtime.evaluate`）见 [references/table-layout-checklist.md](references/table-layout-checklist.md) §3，包含覆盖清单、表头/正文行高和逐固定侧滚动证据。

**根因修法**：操作列按内容实测宽度给列宽（宁宽勿挤），按钮容器加 `display:flex; flex-wrap:nowrap; white-space:nowrap;`；超过 3 个操作优先收进「更多」溢出菜单；不要靠 `show-overflow-tooltip` 掩盖换行。
