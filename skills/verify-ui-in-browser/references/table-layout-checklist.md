# 数据表格布局验收清单（单一真源）

> 触发：任何含 `<table>` / `el-table` / 数据网格的列表页验收。目标：把「逐条被用户提醒」变成默认检查。
> 设计约定与机器判据分开：约定管「应该长什么样」，判据管「机器能证明它没坏」；约定里无法自动判的（如 ID 居中）只写文字，不判红。

## 1. 设计约定（审美）

| 项 | 约定 | 说明 / 反例 |
|---|---|---|
| 数字列对齐 | 金额 / 可比较的计量数字**右对齐**；表头与数据同对齐 | 反例：金额左对齐，个位参差 |
| ID / 短编号 | 居中可作项目约定（例外，不作机器判据）；无约定时按文本列左对齐 | 反例：窄列 ID 贴左边框，视觉发空 |
| 文本列 | 左对齐；不居中长短文案 | 反例：名称居中导致参差、扫读困难 |
| 表头 | **单行**；窄列用省略号 + `title`/tooltip，**禁止换行** | 反例：表头两行 → 表头行高≈数据行 2 倍，看起来像列不齐 |
| 行高 | 同表一致；文本列合法换行导致的高度差可接受（判据取中位数） | 反例：按钮换行造成行高忽高忽低 |
| 斑马纹 / 分隔线 | 浅灰斑马纹 + 1px 分隔线；暗色主题下边框与文字对比 ≥4.5:1 | 反例：暗色下分隔线消失 |
| 固定列 | 固定列需有分隔投影/边框提示；滚到最右时内容不得被固定列压住 | 反例：中间列文字被固定列遮挡（antd#16645 类） |
| 操作列 | 按钮单行；容器 `justify` 与表头对齐一致（左表头 → `flex-start`） | 反例：th 左对齐、按钮居中 → 差数十像素 |
| 操作数量 | 超过 3 个操作优先收进「更多」溢出菜单，主操作外露 | 反例：一行 6 个按钮硬塞，窄屏/长语言下换行 |
| 多语言列宽 | Element Plus 表头国际化用 `min-width`（不用固定 `width`）；按目标市场最长语言预留，超长省略可获全文 | 反例：英文/长语言表头被挤换行或无提示裁切 |
| 数字字体 | 数字列用 `font-variant-numeric: tabular-nums`，避免逐行抖动 | 见 `better-typography` |
| RTL | 对齐用逻辑属性（`start/end`），不写死 `left/right` | 反例：RTL 下数字与文本对齐方向相反 |
| 状态 | 加载遮罩不得吞行内操作点击；空态必须可解释；错误态可重试 | 反例：刷新中点击开关无效 |

## 2. 判据矩阵（缺陷类 → 脚本 → 量测字段）

| 缺陷类 | 判据 | 脚本 | 量测字段 |
|---|---|---|---|
| 操作列按钮换行 | 每个实际按钮组内可见控件的 `top` 差不得超过容差；缺少坐标、单元格或选择器判失败 | `scripts/assert-no-wrap.cjs` | `schemaVersion=3`、独立 coverage manifest、`columnIndexes`、`operationCell`、`groups[].buttons[].top` |
| 操作列横向溢出 | `scrollWidth <= clientWidth+1`，不接受未声明的溢出豁免 | `assert-no-wrap.cjs` | `operationCell.scrollWidth/clientWidth` |
| 表头换行 | 每个表头 `thWrapped=false`；缺失字段、非有限行高或列集合为空判失败；合法正文换行不按行高差误报 | `scripts/assert-column-align.cjs` | `headerRowHeight`、`rows[].height`、`columns[].thWrapped` |
| 表头 / 单元格对齐不一致 | `thAlign/tdAlign` 解析到相同物理方向；`start/end` 按各自 `ltr/rtl` 解析；文字列及操作组的位置差不超过容差 | `assert-column-align.cjs` | 对齐枚举、方向、有限 `headerRect/bodyRect/actionGroup.rect` |
| 表头省略无提示 | 完整文案逐字匹配，提示可见、键盘/触屏可达并支持 Esc；仅有 `title` 不自动算可达 | `assert-column-align.cjs` | `thEllipsis`、`headerText`、`fullTextAccess` |
| 固定列遮挡 | 明确检测到固定列、滚动容器已到对应逻辑边界、每个物理固定侧记录至少一行；渲染内容边缘越过固定区域 >1px 判红 | `assert-column-align.cjs` | `fixedColumnDetected`、`fixedSidesExpected/Detected`、`fixedChecks[]`、边界坐标 |
| 不适用 / 覆盖缺口 | 无表格、无操作列返回 `NOT_APPLICABLE`，进程码 3；不能当作通过或覆盖 | 两个脚本 | `verdict` 与覆盖台账 |
| 量测缺失 / CLI 错配 | 必需字段缺失、`NaN`、无效容差、缺少独立 coverage、期望参数互斥、旧 schema 按失败 | 两个脚本 | fail-closed schema 与严格 CLI |
| 贴边/内缩、塌陷、矮屏 | 既有三件套 | `assert-edge-gutter.cjs`、`assert-layout-collapse.cjs`、`assert-shortscreen.cjs` | 见各自清单 |

**纪律**：
1. 先对脚本运行 `--selftest`，确认有效正例通过、每类已知缺陷负例失败。对旧构建只有在已知缺陷真实存在时才使用 `--expect-fail`，不能为了造红破坏共享页面；否则使用隔离量测负例校准。
2. 全路由 × 全部页签 × 弹窗内表格一次量测，按表名和页面保留完整来源，不要只测被点名页。路由/表格/行列预期必须来自独立 coverage manifest，不能从量测文件自身复制。虚拟滚动表须滚完整个数据窗口并按行 ID 去重后量测，避免只采首屏。
3. `assert-no-wrap.cjs` 只对确有操作列的表提供完整量测。非操作表可从该输入排除；如果明确传入 `hasOperationColumn:false`，脚本返回 `NOT_APPLICABLE`，不计入覆盖。空数据态只证明没有数据行，按钮换行本身为 `NOT_APPLICABLE`。
4. 完整量测中的无操作行要记录已知权限/状态原因；不能用空控件结果掩盖选择器失效。操作列选择器必须在单元格范围内查找组和按钮。
5. 表头全文提示需单独真实触发 hover/focus/touch，并验证 Esc 关闭。未做真实触发时不能把 JSON 布尔值填成 `true`。
6. `NOT_APPLICABLE` 不等于通过。流水线只接受目标路由实际要求的 `PASS`，并单独统计 N/A 路由和未覆盖路由。
7. 验收输出逐条列出「脚本名 + verdict + EXIT + 截图路径（纯文本绝对路径）+ 比对结论」。无操作列/无表格退出码 3，不能汇总成绿色通过。

## 3. 浏览器侧量测片段（配 headless Edge/CDP `Runtime.evaluate`）

列量测使用 schema v3。量测 JSON 只记录 observed tables，预期路由/表格/行列来自单独的 coverage manifest 文件。manifest 顶层必须提供 `schemaVersion: 3`、`status`、非空 `source` 和唯一 `expectedTables`。`source` 是可审计的来源描述，验证器不认证其真实性。每张预期表提供唯一 `name/page`、预期行索引和列索引。无法证明完整路由或滚动窗口时使用 `status: "inconclusive"` 与原因，脚本返回 `INCONCLUSIVE`。缺少外部 manifest 时也返回 `INCONCLUSIVE`，量测 JSON 中的内联 `coverage` 不作为预期来源。量测输出与 manifest 的 `page` 必须使用完全相同的稳定路由标识。本例使用 `location.pathname`，不记录 origin、端口或任意查询参数；确需区分查询状态时，由项目只纳入明确允许且已脱敏的参数。hash 路由也应由项目提供稳定且不含敏感值的路由键。虚拟列表需在每个垂直窗口采集 `rowIndex` 和稳定、非敏感的 `rowId`，按 ID 合并并校验索引一致；manifest 对 `virtualized: true` 的表提供完整 `expectedRowIds`。普通非虚拟列表可使用局部 `rowIndex`。**固定列按物理侧分别滚到其对应逻辑边界，等待布局稳定后采集**。`fixedChecks[].contentEdge` 必须取实际渲染内容边界，不能用单元格外框代替。以下片段为 Element Plus 起点，项目需配置真实表名、操作列和固定列选择器：

```js
(async () => {
const page = location.pathname;
const tableConfigByName = {
  'replace-with-real-table-name': {
    virtualized: false,
    hasFixedColumns: false,
    fixedSidesExpected: { left: false, right: false },
    scrollModel: 'ltr', // RTL 项目须填写已实测的 rtl-negative / rtl-reverse / rtl-default
    // RTL 项目还须提供按逻辑边界滚动和验证边界的项目适配器。
    // reachLogicalEdge(container, edge) 与 isAtLogicalEdge(container, edge)
    fixedColumnSelector: 'td.el-table-fixed-column--right, td.el-table-fixed-column--left, .el-table__fixed-right td, .el-table__fixed td',
    actionGroupSelector: '.table-actions',
    actionColumnIndexes: [3]
  }
};
const isVisible = element => {
  if (!element) return false;
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.display !== 'none' && style.visibility !== 'hidden'
    && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
};
const elementRect = element => {
  if (!element || !isVisible(element)) return null;
  const rect = element.getBoundingClientRect();
  const left = rect.left;
  const right = rect.right;
  return { left, right, center: (left + right) / 2 };
};
const textRect = element => {
  if (!element) return null;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const rects = [];
  let node;
  while ((node = walker.nextNode())) {
    if (!node.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width > 0 && rect.height > 0) rects.push(rect);
    }
  }
  if (!rects.length) return null;
  const left = Math.min(...rects.map(rect => rect.left));
  const right = Math.max(...rects.map(rect => rect.right));
  const lines = [...new Set(rects.map(rect => Math.round(rect.top)))];
  return { rect: { left, right, center: (left + right) / 2 }, lineCount: lines.length };
};
const renderedContentRects = cell => {
  if (!cell) return [];
  const output = [];
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (!node.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    output.push(...[...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0));
  }
  for (const element of cell.querySelectorAll('img, svg, canvas, input, button, [role="img"]')) {
    if (isVisible(element)) output.push(element.getBoundingClientRect());
  }
  return output;
};
const waitForLayout = () => new Promise(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(resolve));
});
const reachLogicalEdge = async (bodyWrap, edge, direction, config) => {
  if (!bodyWrap || !['ltr', 'rtl'].includes(direction)) return false;
  const rtl = direction === 'rtl';
  if (rtl && (typeof config.reachLogicalEdge !== 'function'
    || typeof config.isAtLogicalEdge !== 'function')) return false;
  const scrollRange = () => {
    const { clientWidth, scrollWidth } = bodyWrap;
    if (!Number.isFinite(clientWidth) || clientWidth <= 0 || !Number.isFinite(scrollWidth)) return 0;
    return scrollWidth - clientWidth;
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const range = scrollRange();
    if (range <= 0) return false;
    const target = edge === 'start' ? 0 : range;
    if (rtl) {
      if (await config.reachLogicalEdge(bodyWrap, edge) === false) return false;
    } else {
      bodyWrap.scrollLeft = target;
    }
    await waitForLayout();
    if (range !== scrollRange()) continue;
    // 短距离也要区分起点和终点，避免两侧的容差重叠。
    const tolerance = Math.min(2, range / 3);
    const reached = rtl ? config.isAtLogicalEdge(bodyWrap, edge) === true
      : Number.isFinite(bodyWrap.scrollLeft) && Math.abs(bodyWrap.scrollLeft - target) <= tolerance;
    if (reached) return true;
  }
  return false;
};

return await (async () => {
  const tables = [];
  for (const [tableIndex, element] of [...document.querySelectorAll('.el-table')]
    .filter(isVisible).entries()) {
    const name = element.getAttribute('data-table-name') || `table-${tableIndex}`;
    const config = tableConfigByName[name] || {};
    const virtualized = config.virtualized === true;
    const actionGroupSelector = config.actionGroupSelector;
    // 组合选择器按 DOM 顺序返回首项，会先选到没有横向滚动范围的外层。
    const bodyWrap = element.querySelector('.el-table__body-wrapper .el-scrollbar__wrap')
      || element.querySelector('.el-table__body-wrapper');
    const direction = getComputedStyle(element).direction;
    const head = element.querySelector('.el-table__header-wrapper thead tr');
    const headerCells = [...element.querySelectorAll('.el-table__header-wrapper th')]
      .filter(th => isVisible(th) && !th.classList.contains('gutter'));
    const rows = [...element.querySelectorAll('.el-table__body-wrapper .el-table__row')].filter(isVisible);
    const emptyState = rows.length === 0 && !!element.querySelector('.el-table__empty-block');
    const headerHeight = head?.getBoundingClientRect().height ?? null;
    const columns = headerCells.map((th, index) => {
      const headerCell = th.querySelector('.cell') || th;
      const bodyCell = rows[0]?.querySelectorAll('td')[index]?.querySelector('.cell')
        || rows[0]?.querySelectorAll('td')[index] || null;
      const headerText = (headerCell.textContent || '').replace(/\s+/gu, ' ').trim();
      const measuredHeaderText = textRect(headerCell);
      const thStyle = getComputedStyle(headerCell);
      const headerKind = measuredHeaderText ? 'text' : 'composite';
      const actionColumnIndexes = Array.isArray(config.actionColumnIndexes) ? config.actionColumnIndexes : [];
      const bodyIsAction = actionColumnIndexes.includes(index);
      const bodyText = bodyCell && !bodyIsAction ? textRect(bodyCell) : null;
      const actionGroupElement = bodyIsAction && bodyCell && typeof actionGroupSelector === 'string'
        ? bodyCell.querySelector(actionGroupSelector) : null;
      const controls = actionGroupElement
        ? [...actionGroupElement.querySelectorAll('button, [role="button"], .el-button')].filter(isVisible)
        : [];
      const actionRects = controls.map(elementRect).filter(Boolean);
      const actionLeft = actionRects.length ? Math.min(...actionRects.map(rect => rect.left)) : null;
      const actionRight = actionRects.length ? Math.max(...actionRects.map(rect => rect.right)) : null;
      const actionGroup = actionGroupElement && actionLeft !== null ? {
        selector: actionGroupSelector, present: true, visibleControls: controls.length,
        rect: { left: actionLeft, right: actionRight, center: (actionLeft + actionRight) / 2 }
      } : null;
      const thEllipsis = headerCell.scrollWidth > headerCell.clientWidth + 1;
      const fullTextAccess = window.__tableHeaderInteractionEvidence?.[`${tableIndex}:${index}`] || null;
      return {
        index, headerText, headerKind,
        headerReason: headerKind === 'composite' ? '表头没有可测的文字范围，按复合控件记录' : undefined,
        thAlign: thStyle.textAlign, thDirection: thStyle.direction,
        tdAlign: emptyState ? undefined : bodyCell ? getComputedStyle(bodyCell).textAlign : undefined,
        tdDirection: emptyState ? undefined : bodyCell ? getComputedStyle(bodyCell).direction : undefined,
        thWrapped: measuredHeaderText ? measuredHeaderText.lineCount > 1
          : headerCell.scrollHeight > headerCell.clientHeight + 1,
        thEllipsis, headerRect: measuredHeaderText?.rect || elementRect(headerCell),
        fullTextAccess,
        bodyKind: emptyState ? 'not-applicable'
          : bodyIsAction ? 'actions' : bodyText ? 'text' : 'composite',
        bodyReason: emptyState ? '空态没有数据单元格'
          : !bodyIsAction && !bodyText ? '单元格为图标/复合控件，无可比文字范围' : undefined,
        bodyRect: bodyText?.rect || undefined,
        actionGroup: actionGroup || undefined
      };
    });

    const fixedColumnSelector = config.fixedColumnSelector;
    const detectedFixedCells = typeof fixedColumnSelector === 'string'
      ? [...element.querySelectorAll(fixedColumnSelector)].filter(isVisible) : [];
    const fixedColumnDetected = detectedFixedCells.length > 0;
    const fixedSideOf = cell => {
      if (cell.classList.contains('el-table-fixed-column--left') || cell.closest('.el-table__fixed')) return 'left';
      if (cell.classList.contains('el-table-fixed-column--right') || cell.closest('.el-table__fixed-right')) return 'right';
      return null;
    };
    const fixedCellsBySide = { left: detectedFixedCells.filter(cell => fixedSideOf(cell) === 'left'), right: detectedFixedCells.filter(cell => fixedSideOf(cell) === 'right') };
    const fixedSidesDetected = { left: fixedCellsBySide.left.length > 0, right: fixedCellsBySide.right.length > 0 };
    const fixedSidesExpected = {
      left: config.fixedSidesExpected?.left === true,
      right: config.fixedSidesExpected?.right === true
    };
    const fixedChecks = [];
    for (const physicalSide of ['left', 'right']) {
      if (!fixedSidesDetected[physicalSide]) continue;
      const logicalEdge = physicalSide === 'left'
        ? (direction === 'rtl' ? 'end' : 'start')
        : (direction === 'rtl' ? 'start' : 'end');
      const reachedLogicalEdge = await reachLogicalEdge(bodyWrap, logicalEdge, direction, config);
      const fixedRects = fixedCellsBySide[physicalSide].map(elementRect).filter(Boolean);
      if (!fixedRects.length) continue;
      const fixedEdge = physicalSide === 'left'
        ? Math.max(...fixedRects.map(rect => rect.right))
        : Math.min(...fixedRects.map(rect => rect.left));
      const rowsAtBoundary = [...element.querySelectorAll('.el-table__body-wrapper .el-table__row')].filter(isVisible);
      const edgeValues = [];
      let rowsMeasured = 0;
      for (const row of rowsAtBoundary) {
        const cells = [...row.querySelectorAll('td')].filter(cell =>
          !cell.classList.contains('el-table-fixed-column--right')
          && !cell.classList.contains('el-table-fixed-column--left')
          && !cell.closest('.el-table__fixed-right, .el-table__fixed'));
        const rowRects = cells.flatMap(renderedContentRects);
        if (!rowRects.length) continue;
        rowsMeasured++;
        edgeValues.push(...rowRects.map(rect => physicalSide === 'left' ? rect.left : rect.right));
      }
      fixedChecks.push({
        physicalSide,
        logicalEdge,
        reachedLogicalEdge,
        scrollModel: config.scrollModel || (direction === 'ltr' ? 'ltr' : null),
        fixedEdge,
        contentEdge: edgeValues.length
          ? (physicalSide === 'left' ? Math.min(...edgeValues) : Math.max(...edgeValues)) : null,
        geometryBasis: 'rendered-content',
        rowsMeasured
      });
    }
    tables.push({
      name, page, virtualized, emptyState, headerRowHeight: headerHeight,
      rows: rows.map((row, rowIndex) => {
        const dataIndex = row.getAttribute('data-row-index');
        return {
          rowIndex: virtualized ? (dataIndex === null ? null : Number(dataIndex))
            : (dataIndex === null ? rowIndex : Number(dataIndex)),
          ...(virtualized ? { rowId: row.getAttribute('data-row-id') } : {}),
          height: row.getBoundingClientRect().height
        };
      }),
      direction, scrollModel: config.scrollModel || (direction === 'ltr' ? 'ltr' : null),
      hasFixedColumns: config.hasFixedColumns, fixedColumnDetected,
      fixedSidesExpected, fixedSidesDetected, fixedChecks,
      columns,
      columnIndexes: columns.map(column => column.index),
      actionGroupSelector
    });
  }
  return { schemaVersion: 3, page, tables };
})()
})()
```

每个物理固定侧都会单独滚到对应逻辑边界，再等待两帧并采集该侧的固定边缘与渲染内容边缘；双侧固定列会在两个滚动位置各采一次。LTR 由片段执行起点/终点滚动，RTL 与自定义滚动模型必须在配置中实现 `reachLogicalEdge(container, edge)` 和 `isAtLogicalEdge(container, edge)`，并填写已实测的 `scrollModel`，不得默认边界已到达。虚拟滚动还需在每个垂直窗口执行量测，按稳定行 ID 合并去重后再生成完整 `rows`，以匹配独立 manifest 中的行索引。`headerRect/bodyRect/actionGroup.rect` 使用 CSS 像素坐标。自动片段不能证明 tooltip 可达性。`window.__tableHeaderInteractionEvidence` 只能由单独的真实 hover/focus/touch 与 Escape 交互验收写入；未经实测不得填真。操作列识别、data-row-index 和 Element Plus 选择器均须对当前组件版本核实。

LTR 和 RTL 量测均要求视口宽度和横向滚动范围为正值。布局变化或首次未到边界时，按新范围再定位一次。范围为零、持续变化或视口仍未到边界时，`reachedLogicalEdge` 为 `false`。保留该结果，检查实际滚动容器和渲染状态后重新采集。

控件换行量测（输出 `assert-no-wrap.cjs` 的 schema v3）：

```js
(() => {
  const page = location.pathname;
  const tableConfigByName = {
    'replace-with-real-table-name': {
      virtualized: false,
      hasOperationColumn: true,
      operationColumnSelector: 'td[data-column="actions"]',
      actionGroupSelector: '.table-actions'
    }
  };
  const visible = element => {
    if (!element) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden'
      && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
  };
  const tables = [...document.querySelectorAll('.el-table')].filter(visible).map((table, tableIndex) => {
    const name = table.getAttribute('data-table-name') || `table-${tableIndex}`;
    const config = tableConfigByName[name] || {};
    const hasOperationColumn = config.hasOperationColumn;
    const operationColumnSelector = config.operationColumnSelector;
    const actionGroupSelector = config.actionGroupSelector;
    const virtualized = config.virtualized === true;
    const rows = hasOperationColumn === true
      ? [...table.querySelectorAll('.el-table__body-wrapper .el-table__row')].filter(visible) : [];
    const emptyState = hasOperationColumn === true && rows.length === 0
      && !!table.querySelector('.el-table__empty-block');
    return {
      name,
      page,
      virtualized,
      hasOperationColumn,
      operationColumnSelector: hasOperationColumn === true ? operationColumnSelector : undefined,
      actionGroupSelector: hasOperationColumn === true ? actionGroupSelector : undefined,
       emptyState,
       columnIndexes: [...table.querySelectorAll('.el-table__header-wrapper th')]
         .filter(th => visible(th) && !th.classList.contains('gutter')).map((_, index) => index),
      rows: hasOperationColumn ? rows.map((row, rowIndex) => {
        const dataIndex = row.getAttribute('data-row-index');
        const cell = typeof operationColumnSelector === 'string' ? row.querySelector(operationColumnSelector) : null;
        const groups = cell && typeof actionGroupSelector === 'string'
          ? [...cell.querySelectorAll(actionGroupSelector)] : [];
        return {
          rowIndex: virtualized ? (dataIndex === null ? null : Number(dataIndex))
            : (dataIndex === null ? rowIndex : Number(dataIndex)),
          ...(virtualized ? { rowId: row.getAttribute('data-row-id') } : {}),
          operationCell: {
            present: !!cell,
            selector: operationColumnSelector,
            scrollWidth: cell?.scrollWidth ?? null,
            clientWidth: cell?.clientWidth ?? null,
            noActionsReason: cell?.getAttribute('data-no-actions-reason') || undefined,
            groups: groups.map(group => ({
              selector: actionGroupSelector,
              present: true,
              buttons: [...group.querySelectorAll('button, [role="button"], .el-button')].map(button => ({
                text: (button.innerText || button.getAttribute('aria-label') || '').trim(),
                visible: visible(button),
                top: visible(button) ? button.getBoundingClientRect().top : null
              }))
            }))
          }
        };
      }) : []
    };
  });
  return { schemaVersion: 3, page, tables };
})()
```

此示例会记录选择器实际匹配到的组内控件。每个表的操作列状态仍须按用户权限和页面状态核对。若首个数据行没有操作组，`hasOperationColumn` 不应仅凭首行判断，需检查表头/列定义后固定该表配置；否则可能把选择器错误当成“无操作列”。片段输出的是 observed 数据，不生成 coverage 预期。验收前应由路由清单生成独立 manifest，例如：

```json
{
  "schemaVersion": 3,
  "status": "complete",
  "source": "routes/table-inventory.json",
  "expectedTables": [
    {
      "name": "records",
      "page": "/records",
      "virtualized": false,
      "expectedRowIndexes": [0, 1, 2],
      "expectedColumnIndexes": [0, 1, 2, 3]
    }
  ]
}
```

虚拟表在 manifest 中设为 `"virtualized": true`，并在 `expectedRowIds` 中列出完整且不含敏感数据的稳定 ID。`source` 便于追溯记录者与生成依据，字段本身不提供来源认证。仓库自测覆盖数据契约和模拟滚动行为。项目验收仍需独立核对选择器、固定列 DOM、虚拟滚动窗口和截图。Element Plus 使用内层 `.el-scrollbar__wrap` 时，记录它的 `scrollLeft`、`scrollWidth` 和 `clientWidth`，在布局稳定后核对实际位移与最新滚动范围。仅在没有内层容器时回退到 `.el-table__body-wrapper`。

将 manifest 与量测文件分开保存，并通过 `--coverage-file <coverage.json>` 传给两个断言脚本。若路由清单或完整滚动窗口无法证明，将 manifest 的 `status` 设为 `inconclusive` 并填写 `reason`。

**运行**（Git Bash 先 `export MSYS2_ARG_CONV_EXCL="*"`，否则带路径的参数会被改写）：

```bash
node scripts/assert-no-wrap.cjs measure-no-wrap.json --coverage-file coverage.json --expect-pass
node scripts/assert-column-align.cjs measure-columns.json --coverage-file coverage.json --expect-pass
node scripts/assert-edge-gutter.cjs measure-edge.json --expect r1 [--min-x 12] [--min-y 8]
```

两个表格脚本默认退出码为 `0=PASS`、`1=FAIL`、`2=用法/输入错误`、`3=NOT_APPLICABLE`、`4=INCONCLUSIVE`。`--expect-pass` 与 `--expect-fail` 互斥，前者只接受 PASS，后者要求完整独立 coverage、有效量测和实际界面缺陷同时成立才返回 0。判红时发现缺字段、零宽文字、无效单元格宽度或覆盖不完整，即使另有真实缺陷，`--expect-fail` 也会返回 2。所有容差必须是有限且在支持范围内的数值。

## 4. 无障碍与交互判据（与布局判据一起过）

- **语义**：数据表用原生 `table`；列头 `th scope="col"`；可排序列带 `aria-sort="ascending|descending|none"`。
- **可访问名**：icon-only 操作按钮必须有 `aria-label` 或可见 tooltip；不靠图标形状传达唯一含义。
- **键盘与焦点**：操作按钮/菜单可 Tab 到达，焦点可见（WCAG 2.4.7）；Esc 关闭菜单并把焦点还给触发按钮。
- **触控目标**：触屏与窄屏下操作目标 ≥ 24×24 CSS px（WCAG 2.5.8），相邻目标不重叠。
- **提示可持久**：截断提示 tooltip 可 hover / focus 触发、可 Esc 关闭、不遮挡数据（WCAG 1.4.13）。
- **reflow 例外**：数据表本身允许二维滚动（WCAG 1.4.10 例外），但页面外壳在 320px 宽不得出现横向滚动；表格滚动容器 `overflow-x:auto` 且滚动条可见/可发现，不隐藏。
- **层级**：粘性表头与固定列同时存在时，z-index 不互相覆盖；纵向滚动时表头与列内容保持对齐（含滚动条 gutter 宽度）。
- **状态**：加载（骨架/遮罩不吞行内交互）、空态（可解释）、错误态（可重试）、排序/筛选状态可辨、行选择（含全选 indeterminate）、展开行与固定列叠加正常。
- **暗色主题**：表头、斑马纹、hover、分隔线、禁用态逐项核对对比度，不只看主页面。

## 5. 来源与口径

- WCAG 1.4.10 Reflow：<https://www.w3.org/WAI/WCAG21/Understanding/reflow.html>
- WCAG 1.4.13 Content on Hover or Focus、2.4.7 Focus Visible、2.5.8 Target Size (Minimum)：W3C WAI 对应 Understanding 页面
- Material Data tables：数字右对齐、表头随数据（m2.material.io/components/data-tables）
- Ant Design Table：窄列须设 `width`，表头/内容错位多为列宽未设（ant.design/components/table-cn）；固定列遮挡 issue：ant-design/ant-design#16645
- Element Plus Table：固定列 / 表头固定 / `show-overflow-tooltip` 的表体与表头差异（element-plus.org/en-US/component/table）
- 操作溢出：PatternFly Overflow menu（工具栏避免 >3 个全展示）、Carbon Data table
- ID 居中属项目可选约定（不违反可用性，但不作机器判据）

## 6. 更新记录

- 2026-12-10：建立；补入数字右对齐、表头省略无提示、固定列遮挡、量测缺失四类判据与全站扫描纪律（来源：连续多轮用户点出按钮换行/表头换行/对齐/ID 贴边）。
- 2026-12-10：公开版通用化；补齐固定列 `fixedChecks[]` 渲染内容量测与逻辑边界前置、EP1/EP2 选择器回退，新增无障碍/交互/多语言/溢出菜单约定。
