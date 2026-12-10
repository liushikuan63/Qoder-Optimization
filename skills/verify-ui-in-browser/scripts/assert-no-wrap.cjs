#!/usr/bin/env node
'use strict';

/**
 * 控件换行 / 行高异常 / 单元格横向溢出判据（可失败）。
 *
 * 用途：验收表格操作列等「一行多个按钮」的场景，防止按钮换行导致行高不齐、
 * 单元格内容横向溢出。只判元素存在不算过，必须量测布局。
 *
 * 用法：
 *   node assert-no-wrap.cjs <measure.json> [--height-tolerance 2] [--expect-pass|--expect-fail]
 *   node assert-no-wrap.cjs --selftest
 *
 * measure.json 结构（浏览器侧量测产出）：
 * {
 *   "page": "url",
 *   "rows": [
 *     { "rowIndex": 0, "rowTop": 0, "rowHeight": 56,
 *       "cellScrollWidth": 440, "cellClientWidth": 446,
 *       "buttons": [ { "text": "Edit", "top": 12, "left": 8, "width": 48, "visible": true } ] }
 *   ]
 * }
 *
 * 断言：
 *  1) 每行所有可见按钮 top 相同（±tolerance）=> 单行（核心判据）；
 *  2) 若给出单元格宽度，cellScrollWidth <= cellClientWidth + 1（无横向溢出；row.overflowAllowed=true 时跳过，用于带 title 的合法省略）；
 *  3) 可选：--check-row-height 时要求各行 rowHeight 一致（±tolerance）。
 *     默认关闭——文本列（如长名称）合法换行会让行高不同，不能当换行判据。
 *
 * 退出码：0=断言全部通过；1=有断言失败；2=用法/输入错误。
 * --selftest 内置正负例（负例必须判红），全部符合预期才 EXIT 0。
 */
const fs = require('node:fs');

const DEFAULT_TOLERANCE = 2;

function assertMeasure(measure, options = {}) {
  const tolerance = options.heightTolerance == null ? DEFAULT_TOLERANCE : options.heightTolerance;
  const failures = [];
  const rows = measure && Array.isArray(measure.rows) ? measure.rows : [];
  if (rows.length === 0) {
    failures.push('rows 为空：没有可量测的行（量测失败不等于通过）');
    return { ok: false, failures };
  }
  rows.forEach((row, index) => {
    const label = 'row#' + (row.rowIndex == null ? index : row.rowIndex);
    const buttons = (row.buttons || []).filter(b => b && b.visible !== false);
    if (buttons.length === 0) {
      failures.push(label + ' 无可见按钮，无法判定（量测缺失按失败处理）');
      return;
    }
    const tops = buttons.map(b => Number(b.top));
    const minTop = Math.min(...tops);
    const maxTop = Math.max(...tops);
    if (maxTop - minTop > tolerance) {
      const wrapped = buttons.filter(b => Number(b.top) - minTop > tolerance).map(b => b.text || '(unnamed)');
      failures.push(label + ' 按钮换行：同组按钮 top 差 ' + (maxTop - minTop) + 'px（> ' + tolerance
        + '），疑似被挤到下一行：' + wrapped.join(', '));
    }
    // overflowAllowed=true：内容本身是带 title 的省略文本（合法截断），跳过横向溢出判定
    if (row.overflowAllowed !== true && row.cellScrollWidth != null && row.cellClientWidth != null
      && Number(row.cellScrollWidth) > Number(row.cellClientWidth) + 1) {
      failures.push(label + ' 单元格横向溢出：scrollWidth=' + row.cellScrollWidth
        + ' > clientWidth=' + row.cellClientWidth);
    }
  });
  if (options.checkRowHeight) {
    const heights = rows.map(r => Number(r.rowHeight)).filter(h => Number.isFinite(h));
    if (heights.length >= 2) {
      const minH = Math.min(...heights);
      const maxH = Math.max(...heights);
      if (maxH - minH > tolerance) {
        failures.push('行高不一致：min=' + minH + 'px, max=' + maxH + 'px（> ' + tolerance + 'px）；注意文本列合法换行也会导致高度差，需人工判断是否由按钮换行引起');
      }
    }
  }
  return { ok: failures.length === 0, failures };
}

function fixturePass() {
  return {
    page: 'selftest-pass',
    rows: [
      { rowIndex: 0, rowHeight: 56, cellScrollWidth: 440, cellClientWidth: 446,
        buttons: [
          { text: 'Edit', top: 12, visible: true },
          { text: 'Copy', top: 12, visible: true },
          { text: 'Simulate', top: 12, visible: true },
          { text: 'Forwarding Rules', top: 12, visible: true },
          { text: 'Delete', top: 12, visible: true }
        ] },
      { rowIndex: 1, rowHeight: 56, cellScrollWidth: 440, cellClientWidth: 446,
        buttons: [
          { text: 'Edit', top: 12, visible: true },
          { text: 'Delete', top: 12, visible: true }
        ] }
    ]
  };
}

function fixtureWrap() {
  const wrapped = fixturePass();
  wrapped.page = 'selftest-wrap';
  wrapped.rows[0].rowHeight = 76;
  wrapped.rows[0].buttons[4].top = 44; // Delete 被挤到第二行
  return wrapped;
}

function runSelfTest() {
  const positive = assertMeasure(fixturePass());
  const negative = assertMeasure(fixtureWrap());
  const negativeWithHeight = assertMeasure(fixtureWrap(), { checkRowHeight: true });
  const textWrapAllowed = assertMeasure({
    page: 'selftest-text-wrap',
    rows: [
      { rowIndex: 0, rowHeight: 54, buttons: [{ text: 'Edit', top: 10 }, { text: 'Delete', top: 10 }] },
      { rowIndex: 1, rowHeight: 40, buttons: [{ text: 'Edit', top: 10 }, { text: 'Delete', top: 10 }] }
    ]
  });
  const ok = positive.ok === true
    && negative.ok === false && negative.failures.some(f => /按钮换行/.test(f))
    && negativeWithHeight.ok === false && negativeWithHeight.failures.some(f => /行高不一致/.test(f))
    && textWrapAllowed.ok === true; // 文本列换行导致的行高差，默认不判红
  console.log(JSON.stringify({ selftest: ok ? 'PASS' : 'FAIL', positive, negative, negativeWithHeight, textWrapAllowed }, null, 2));
  process.exit(ok ? 0 : 1);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    runSelfTest();
    return;
  }
  const file = args.find(a => !a.startsWith('--'));
  if (!file) {
    console.error('USAGE: node assert-no-wrap.cjs <measure.json> [--height-tolerance 2] [--expect-pass|--expect-fail] | --selftest');
    process.exit(2);
  }
  let measure;
  try {
    measure = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error('INPUT_ERROR: ' + e.message);
    process.exit(2);
  }
  const idx = args.indexOf('--height-tolerance');
  const tolerance = idx >= 0 ? Number(args[idx + 1]) : DEFAULT_TOLERANCE;
  const result = assertMeasure(measure, {
    heightTolerance: tolerance,
    checkRowHeight: args.includes('--check-row-height')
  });
  const expectFail = args.includes('--expect-fail');
  const expectPass = args.includes('--expect-pass');
  const verdict = result.ok ? 'PASS' : 'FAIL';
  console.log(JSON.stringify({ page: measure.page || null, verdict, failures: result.failures }, null, 2));
  if (expectFail) {
    process.exit(result.ok ? 1 : 0);
  }
  if (expectPass) {
    process.exit(result.ok ? 0 : 1);
  }
  process.exit(result.ok ? 0 : 1);
}

main();