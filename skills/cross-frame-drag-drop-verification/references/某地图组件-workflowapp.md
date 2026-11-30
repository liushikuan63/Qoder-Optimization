# 产品实例：某地图组件 地图 iframe + 自定义图标拖放

来源：2026-10-29 workflowapp 项目（占道施工工作流）自定义图标拖放修复，已验证并上线。

## 拓扑

- 地图 SDK 运行在 iframe `/map/arcgis.html`，父页与地图**同源**，经 `iframe.contentWindow._MapApp` 直连。
- 可用方法：`showMonitor` / `showPolyline` / `showPolygon` / `addVectorLayer` / `mapCoord2Container`。
- 拖拽源：`CustomIconPanel.tsx`（图标列表）；投放目标：`EventMapCanvas.tsx`（地图容器）。
- 落点数据：工程 `custom_markers`，随工程保存。

## 真实失败模式

1. HTML5 `draggable` + `onDragStart` 在自动化与地图容器上「返回成功但不落点」——`dragend` 触发而地图上没有图标。
2. 修复：删除 HTML5 DnD，改 `onPointerDown` + `setPointerCapture(event.pointerId)` + 新 prop `onStartDrag`，移动中用指针坐标 + `elementFromPoint` 判定地图容器，`pointerup` 提交。

## 可复跑契约脚本

`acceptance/verify-icon-drop-contract.cjs`：从 `EventMapCanvas.tsx` 源码转译真实函数 `startIconDrag` / `cancelIconDrag` / `moveIcon` / `finishIconDrag` 做契约断言；路径用 `path.resolve(__dirname, ...)` 相对化。

回归命令（项目根）：

```bash
node acceptance/verify-icon-drop-contract.cjs
node acceptance/verify-request-isolation.cjs
node acceptance/verify-engineering-form-contract.cjs
```

## 验收证据口径（本轮实测）

- 图标拖入 → 保存发送 1 个 / 返回 1 个 → 数据库 1 个 → 刷新显示 1 个。
- 截图：`acceptance/shots/custom-icon-saved.png`；接口记录：`acceptance/workflowapp-final-interface-checks.json`。
- 临时放大的投放区与坐标高亮在验收后已还原。

## 坑

- 1×1 占位素材在缩放地图上看不见，容易误判「没落点」；必须用正常尺寸素材。
- `setPointerCapture` 要在 `pointerdown` 的同一元素上调用，否则指针移出元素后收不到 `pointermove`。
- 自动化合成的 HTML5 DnD 事件不带可信 `dataTransfer`，地图 SDK 会忽略——不要用它证明功能可用。
