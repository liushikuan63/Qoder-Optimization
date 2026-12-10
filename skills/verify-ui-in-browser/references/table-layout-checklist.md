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
| 操作列按钮换行 | 每行可见按钮 `top` 同组（±2px）；行内不得出现第二行按钮 | `scripts/assert-no-wrap.cjs` | `rows[].buttons[].top` |
| 单元格横向溢出 | `cellScrollWidth <= cellClientWidth+1`；带 title 的合法省略可声明 `overflowAllowed` | `assert-no-wrap.cjs` | `cellScrollWidth/clientWidth` |
| 表头换行 | `thWrapped=false`；表头行高 ≈ 数据行行高中位数（±12px，兼容组件库表头最小高与紧凑行固有差） | `scripts/assert-column-align.cjs` | `headerRowHeight/bodyRowHeights[]/thWrapped` |
| 表头 / 单元格对齐不一致 | th/td `text-align` 相同；左对齐比左缘、右对齐比右缘、居中比中心（≤2px）；操作列与按钮组比起点/中心 | `assert-column-align.cjs` | `thAlign/tdAlign/thTextLeft/Right/Center/actionLeft/Right/Center` |
| 表头省略无提示 | `thEllipsis=true` 时必须可获全文（`title` 或可操作 tooltip） | `assert-column-align.cjs` | `thEllipsis/thHasTitle` |
| 固定列遮挡 | 滚到最右后，非固定列内容右缘不得越过固定列左缘（>1px 判红）；未滚到最右的记录不得判绿 | `assert-column-align.cjs` | `fixedContentRight/fixedLeft/scrolledToEnd` |
| 量测缺失 | 行高/列读数为空按失败（量测失败 ≠ 通过） | 两个脚本 | 空数组/缺字段 |
| 贴边/内缩、塌陷、矮屏 | 既有三件套 | `assert-edge-gutter.cjs`、`assert-layout-collapse.cjs`、`assert-shortscreen.cjs` | 见各自清单 |

**纪律**：
1. 先对旧构建/复现件跑 `--expect-fail` 证明判据能失败，再对新构建 `--expect-pass`；只报绿不算建立判据。
2. 全路由 × 全部页签 × 弹窗内表格一次量测（flat 整批），不要只测被点名的页。
3. `assert-no-wrap.cjs` 只对**末列确有按钮**的表运行；非操作列（指标展示、健康分等）必须排除，否则「无按钮」会误报为量测缺失。
4. 验收输出逐条列出「脚本名 + EXIT + 截图路径（纯文本绝对路径）+ 比对结论」。

## 3. 浏览器侧量测片段（配 headless Edge/CDP `Runtime.evaluate`）

列对齐量测（产出 `assert-column-align.cjs` 需要的 `{ page, tables }`）。**先把表体滚到最右再量固定列**，否则 `fixedContentRight` 无意义：

```js
(() => {
  const directTextRect = (cell) => {
    if (!cell) return null;
    for (const node of cell.childNodes) {
      if (node.nodeType === 3) {
        if (!node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), center: Math.round((r.left + r.right) / 2) };
      }
      return null; // 首个内容不是纯文本（图标/标签/按钮）→ 不做文字像素比较
    }
    return null;
  };
  return [...document.querySelectorAll('.el-table')].filter(t => t.offsetParent).map((t, ti) => {
    const bodyWrap = t.querySelector('.el-table__body-wrapper .el-scrollbar__wrap, .el-table__body-wrapper');
    if (bodyWrap) bodyWrap.scrollLeft = bodyWrap.scrollWidth; // 先滚到最右
    const rows = [...t.querySelectorAll('.el-table__body-wrapper .el-table__row')];
    if (!rows.length) return null;
    const headTr = t.querySelector('.el-table__header-wrapper thead tr');
    const bodyRowHeights = rows.slice(0, 10).map(r => Math.round(r.getBoundingClientRect().height));
    const ths = [...t.querySelectorAll('.el-table__header-wrapper th')]
      .filter(th => th.offsetParent && !th.classList.contains('gutter'));
    const tds = [...rows[0].querySelectorAll('td')];
    const columns = ths.map((th, i) => {
      const thCell = th.querySelector('.cell');
      const tdCell = tds[i] ? tds[i].querySelector('.cell') : null;
      if (!thCell || !tdCell) return null;
      const cs = getComputedStyle(thCell);
      const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4 || 16;
      const thText = directTextRect(thCell);
      const tdText = directTextRect(tdCell);
      const actionWrap = tdCell.querySelector('.table-actions');
      let actionGroup = null;
      if (actionWrap) {
        const btns = [...actionWrap.querySelectorAll('button')].filter(b => b.offsetParent);
        if (btns.length) {
          const rects = btns.map(b => b.getBoundingClientRect());
          const left = Math.round(Math.min(...rects.map(r => r.left)));
          const right = Math.round(Math.max(...rects.map(r => r.right)));
          actionGroup = { left, right, center: Math.round((left + right) / 2) };
        }
      }
      return {
        index: i,
        header: (th.innerText || '').trim(),
        thAlign: cs.textAlign,
        tdAlign: getComputedStyle(tdCell).textAlign,
        thWrapped: thCell.scrollHeight > lineH * 1.6,
        thEllipsis: thCell.scrollWidth > thCell.clientWidth + 1,
        thHasTitle: !!(thCell.getAttribute('title') || thCell.querySelector('[title]')),
        thTextLeft: thText ? thText.left : null,
        thTextRight: thText ? thText.right : null,
        thTextCenter: thText ? thText.center : null,
        tdTextLeft: tdText ? tdText.left : null,
        tdTextRight: tdText ? tdText.right : null,
        tdTextCenter: tdText ? tdText.center : null,
        actionLeft: actionGroup ? actionGroup.left : null,
        actionRight: actionGroup ? actionGroup.right : null,
        actionCenter: actionGroup ? actionGroup.center : null
      };
    }).filter(Boolean);
    // 固定列：EP2 用 .el-table-fixed-column--right，EP1 用 .el-table__fixed-right 容器
    const fixedCell = t.querySelector('.el-table__body-wrapper td.el-table-fixed-column--right');
    const fixedWrap = t.querySelector('.el-table__fixed-right');
    const fixedLeft = fixedCell
      ? Math.round(fixedCell.getBoundingClientRect().left)
      : (fixedWrap ? Math.round(fixedWrap.getBoundingClientRect().left) : null);
    // 非固定列内容右缘：滚到最右后取非固定 td 的最右缘
    const nonFixedRights = rows.slice(0, 1).flatMap(row =>
      [...row.querySelectorAll('td')]
        .filter(td => !td.classList.contains('el-table-fixed-column--right') && !td.closest('.el-table__fixed-right'))
        .map(td => Math.round(td.getBoundingClientRect().right)));
    const fixedContentRight = nonFixedRights.length ? Math.max(...nonFixedRights) : null;
    const scrolledToEnd = bodyWrap ? Math.abs(bodyWrap.scrollLeft + bodyWrap.clientWidth - bodyWrap.scrollWidth) <= 2 : false;
    return columns.length ? {
      tableIndex: ti,
      headerRowHeight: headTr ? Math.round(headTr.getBoundingClientRect().height) : null,
      bodyRowHeights, columns, fixedLeft, fixedContentRight, scrolledToEnd
    } : null;
  }).filter(Boolean);
})()
```

控件换行量测（产出 `assert-no-wrap.cjs` 需要的 `{ page, rows }`）：

```js
(() => {
  const rows = [...document.querySelectorAll('.el-table__body-wrapper .el-table__row')];
  return { page: location.href, rows: rows.map((row, i) => {
    const cell = row.querySelector('td:last-child');
    const buttons = [...row.querySelectorAll('button, .el-button')]
      .filter(b => b.offsetParent !== null)
      .map(b => ({ text: (b.textContent || '').trim(), top: Math.round(b.getBoundingClientRect().top), visible: true }));
    const r = row.getBoundingClientRect();
    return { rowIndex: i, rowTop: Math.round(r.top), rowHeight: Math.round(r.height), buttons,
             cellScrollWidth: cell ? cell.scrollWidth : null, cellClientWidth: cell ? cell.clientWidth : null };
  })};
})()
```

**运行**（Git Bash 先 `export MSYS2_ARG_CONV_EXCL="*"`，否则带路径的参数会被改写）：

```bash
node scripts/assert-no-wrap.cjs measure-no-wrap.json --expect-pass
node scripts/assert-column-align.cjs measure-columns.json --expect-pass
node scripts/assert-edge-gutter.cjs measure-edge.json --expect r1 [--min-x 12] [--min-y 8]
```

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
- 2026-12-10：公开版通用化；补齐固定列 `fixedContentRight` 量测与 `scrolledToEnd` 前置、EP1/EP2 选择器回退、`lineHeight` 回退，新增无障碍/交互/多语言/溢出菜单约定。
