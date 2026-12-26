#!/usr/bin/env node
/* 矮屏（低视口高度）布局断言（可失败）。消费同源 iframe harness 导出的测量 JSON：
 * {
 *   viewport: {width, height},
 *   page: {scrollWidth, clientWidth, scrollHeight, clientHeight},
 *   region: {selector, scrollable: bool, scrollHeight, clientHeight} | null,
 *   legitOverflow: null | "原因字符串（如：竖排搜索表单导致的合法纵向溢出）",
 *   keyControls: [{name, top, bottom, width, visible}]   // 旧量测可省略 width、visible
 * }
 * 判据（任一不满足即 EXIT 1）：
 *   1 无横向溢出：page.scrollWidth <= page.clientWidth + 1
 *   2 双滚动条缺陷：存在独立滚动区(region.scrollable)时，整页纵向溢出 > 8px 且未声明合法 → FAIL
 *   3 溢出声明义务：整页纵向溢出 > 8px 必须给 legitOverflow 原因，否则 FAIL
 *   4 首屏可操作性：每个 keyControl 可见且 0 <= top < bottom <= viewport.height + 1
 * 用法: node assert-shortscreen.cjs <measurements.json>
 * 负对照：双滚动条/首屏操作被挤出视口的测量必须 EXIT 1；只跑正例出绿是假绿。
 */
'use strict';
const { readLayoutInput, validViewport, finiteMetric } = require('./measurement-contract.cjs');

const { measure: m } = readLayoutInput();
if (!validViewport(m?.viewport) || !['clientWidth', 'scrollWidth', 'clientHeight', 'scrollHeight']
  .every(key => finiteMetric(m.page?.[key], 1))) {
  console.error('FAIL: viewport and page dimensions must be positive measurements');
  process.exit(1);
}
const fails = [];
const pageOverflow = m.page.scrollHeight - m.page.clientHeight;
const reason = typeof m.legitOverflow === 'string' ? m.legitOverflow.trim() : '';

if (m.page.scrollWidth > m.page.clientWidth + 1) {
  fails.push(`horizontal overflow: scrollWidth ${m.page.scrollWidth} > clientWidth ${m.page.clientWidth}`);
}
if (pageOverflow > 8 && !reason) {
  if (m.region?.scrollable) fails.push(`double scrollbar: independent region "${m.region.selector}" and page both scroll`);
  fails.push(`undeclared vertical overflow ${pageOverflow}px: set legitOverflow reason or fix layout`);
}
const controls = Array.isArray(m.keyControls) ? m.keyControls : [];
for (const c of controls) {
  if (!Number.isFinite(c?.top) || !Number.isFinite(c.bottom) || c.bottom <= c.top ||
      (c.width !== undefined && !(Number.isFinite(c.width) && c.width > 0)) ||
      (c.visible !== undefined && c.visible !== true)) {
    fails.push(`key control "${c?.name || '?'}" hidden or missing a valid rectangle`);
  } else if (c.top < 0 || c.bottom > m.viewport.height + 1) {
    fails.push(`key control "${c.name}" outside first screen: top=${c.top} bottom=${c.bottom} viewportH=${m.viewport.height}`);
  }
}
if (!controls.length) {
  fails.push('no keyControls measured: first-screen operability unverified');
}

console.log(`viewport ${m.viewport.width}x${m.viewport.height} pageOverflow=${pageOverflow}px region=${m.region?.selector || 'none'} legit=${reason || 'none'}`);
if (fails.length) {
  console.log('FAIL: ' + fails.join('; '));
  process.exit(1);
}
console.log('PASS: no horizontal overflow, no undeclared/double scrollbar, all key controls within first screen');
