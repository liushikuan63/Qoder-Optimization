---
name: cross-frame-drag-drop-verification
description: 跨 iframe/父页与子帧的拖放诊断与验收：先定位拖拽源与投放目标各属哪个 document，观测真实事件轨迹（类型、终点坐标、elementFromPoint），换算父页与 iframe 局部坐标；HTML5 DnD 无法合成时改用 PointerEvent+setPointerCapture，保留只读、区域外释放、Esc 取消负例；端到端验证保存载荷、数据库行、刷新回显与截图。触发词：跨iframe拖放、拖拽不落点、drop 不生效、指针捕获、elementFromPoint、地图图标拖放。
---

# 跨帧拖放诊断与验收

## 什么时候用

- 拖拽源和投放目标不在同一个 document：父页 → iframe、iframe → 父页、两个 iframe 之间。
- UI 显示「拖拽成功」但落点没有图标/卡片，或保存后刷新丢失。
- 自动化（CDP / Playwright `dragTo`）在 canvas / 地图 / 跨帧场景下不产生真实 drop。

不适用：同页面内纯 sortable 列表的前端库用法；跨域门户弹窗问题走 `cross-origin-portal-workflow-popup`。

## 1. 先画帧拓扑，别先改代码

1. 确认拖拽源、投放目标各在哪个 `window`/`document`：同源还是跨域，父页能否 `contentWindow` 直连，还是只能 `postMessage`。
2. 确认目标区是普通 DOM、canvas 还是第三方地图 SDK 的容器——它们的命中测试方式不同。
3. **返回成功 ≠ 已落点**：第三方拖拽库的 `onDrop` 回调、`dragend` 事件、HTTP 200 都可能在没有真实落点时触发。以「目标文档里出现一个可枚举的实体」为判据。

## 2. 观测真实事件轨迹

在拖拽源和目标文档分别挂探针，记录：

- 事件类型序列（`pointerdown` → `pointermove` → `pointerup` / `dragstart` → `dragover` → `drop`）；
- 每个事件的 `clientX/clientY`、`target`、`pointerId`；
- 用 `document.elementFromPoint(x, y)` 在**目标文档坐标系**里查实际命中的元素；
- 目标区 `getBoundingClientRect()` 与可见性（零尺寸、被遮挡、`pointer-events:none` 都会让投放失效）。

坐标换算：父页坐标 → iframe 局部坐标 = 父页坐标 − iframe 元素 `getBoundingClientRect().left/top`，再叠加 iframe 内部滚动。跨域时只能在 iframe 内探针里换算。

**判据**：落点坐标处 `elementFromPoint` 必须返回预期的投放容器（或其子元素白名单），否则先修可见区/坐标，不要继续调数据层。

## 3. HTML5 DnD 合成不了时改指针捕获

自动化和部分 canvas 场景无法合成真实 HTML5 drop 时：

- 拖拽源删除 `draggable`/`onDragStart`，改 `onPointerDown` + `setPointerCapture(event.pointerId)` + 向上层暴露 `onStartDrag`；
- 移动中用指针坐标 + `elementFromPoint` 判定落点，`pointerup` 时提交；
- `pointercancel` 与 `Esc` 必须走取消分支，不产生半成品实体；
- 保持一个非拖拽入口（点击选中 → 点击放置）作为可访问性兜底。

## 4. 验收矩阵（缺一不算完成）

| 用例 | 动作 | 期望 |
|---|---|---|
| 正常投放 | 用**正常尺寸**素材（不要 1×1 占位图）拖入可见区 | 目标文档出现 1 个实体；保存载荷 1 个；数据库 1 行；刷新回显 1 个 |
| 区域外释放 | 拖到投放区外松开 | 不新增实体、不发保存请求 |
| 只读态 | 只读/审批中打开 | 拖拽不启动或明确禁用 |
| 取消 | 拖拽中按 Esc / `pointercancel` | 无残留实体、无脏数据 |
| 重复投放 | 连续拖入两个不同素材 | 数量累加正确，id 不串 |

计数断言要写成可失败的：保存请求里的数组长度、DB 查询 `COUNT(*)`、刷新后 DOM 中实体数三者逐一比对，禁止只看「没有报错」。

## 5. 清理与边界

- 测试用的临时定位辅助（高亮框、坐标探针、放大投放区）验收后必须还原，并在报告里点名。
- 不把模拟事件或状态注入当成真实交互通过；上传、鉴权、凭据边界不得为了「让测试过」而绕过。
- 截图与请求/DB 记录一起留证；只有截图没有落库证据，不算验证。

## 产品实例

- 某地图组件 地图 iframe + 自定义图标拖放（同源 `contentWindow._MapApp`、指针捕获改造、契约脚本）：[references/某地图组件-workflowapp.md](references/某地图组件-workflowapp.md)
