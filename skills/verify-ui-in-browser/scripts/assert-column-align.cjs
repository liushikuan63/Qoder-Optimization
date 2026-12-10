#!/usr/bin/env node
'use strict';

/**
 * 表头/单元格对齐一致性判据（可失败）。完整清单见 references/table-layout-checklist.md。
 *
 * 断言（每表）：
 *  1) 表头行高 ≈ 各数据行行高的中位数（默认容差 12px；bodyRowHeights 缺失按失败）；
 *  2) 每列 th/td text-align 一致；left 比文字左缘、right 比文字右缘、center 比内容中心（≤2px）；
 *     操作列（.table-actions）与表头比按钮组起点/右缘/中心；
 *  3) 表头不得换行（thWrapped=false）；
 *  4) 表头省略时必须可获全文（thEllipsis=true 且 thHasTitle!=true → 判红）；
 *  5) 固定列遮挡：fixedContentRight > fixedLeft+1 → 判红（滚到最右时量测）。
 *  标签/开关等复合控件（首个内容非纯文本）只查 2) 的对齐方式，不做像素比较，避免误报。
 *
 * 用法：node assert-column-align.cjs <measure.json> [--tolerance 2] [--height-tolerance 12]
 *       [--expect-pass|--expect-fail] | --selftest
 * 退出码：0=通过；1=有失败；2=用法/输入错误。
 */
const fs = require('node:fs');

const DEFAULT_TOLERANCE = 2;
const DEFAULT_HEIGHT_TOLERANCE = 12;

function median(values) {
  const nums = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function assertTables(measure, options = {}) {
  const tolerance = options.tolerance == null ? DEFAULT_TOLERANCE : options.tolerance;
  const heightTolerance = options.heightTolerance == null ? DEFAULT_HEIGHT_TOLERANCE : options.heightTolerance;
  const failures = [];
  const tables = measure && Array.isArray(measure.tables) ? measure.tables : [];
  if (tables.length === 0) {
    failures.push('tables 为空：没有可量测的表（量测失败不等于通过）');
    return { ok: false, failures };
  }
  for (const table of tables) {
    const name = table.name || ('table#' + (table.index == null ? '?' : table.index));
    const hh = Number(table.headerRowHeight);
    const rowHeights = Array.isArray(table.bodyRowHeights) ? table.bodyRowHeights : (table.bodyRowHeight != null ? [table.bodyRowHeight] : []);
    const rh = median(rowHeights);
    if (rh == null) {
      failures.push(name + ' 缺少数据行行高读数（量测缺失按失败）');
    } else if (Number.isFinite(hh) && Math.abs(hh - rh) > heightTolerance) {
      failures.push(name + ' 表头行高异常：header=' + hh + 'px, 行高中位数=' + rh + 'px（差 > '
        + heightTolerance + 'px），常见根因是表头文字换行');
    }
    if (Number.isFinite(table.fixedContentRight) && Number.isFinite(table.fixedLeft)
      && table.fixedContentRight > table.fixedLeft + 1) {
      failures.push(name + ' 固定列遮挡：非固定内容右缘=' + table.fixedContentRight
        + 'px 越过固定列左缘=' + table.fixedLeft + 'px（> 1px）');
    }
    for (const col of Array.isArray(table.columns) ? table.columns : []) {
      const label = name + ' 列[' + col.index + ']「' + (col.header || '') + '」';
      if (col.thWrapped === true) {
        failures.push(label + ' 表头换行（需 nowrap + 省略号或加宽列）');
      }
      if (col.thEllipsis === true && col.thHasTitle !== true) {
        failures.push(label + ' 表头已省略但无 title/tooltip，用户无法获知全文（补 title 或加宽列）');
      }
      if (col.thAlign && col.tdAlign && col.thAlign !== col.tdAlign) {
        failures.push(label + ' 对齐方式不一致：th=' + col.thAlign + ', td=' + col.tdAlign);
        continue;
      }
      const align = col.thAlign || col.tdAlign;
      const hasAction = Number.isFinite(col.actionLeft) || Number.isFinite(col.actionCenter) || Number.isFinite(col.actionRight);
      const pair = {
        left: hasAction ? [col.thTextLeft, col.actionLeft] : [col.thTextLeft, col.tdTextLeft],
        right: hasAction ? [col.thTextRight, col.actionRight] : [col.thTextRight, col.tdTextRight],
        center: hasAction ? [col.thTextCenter, col.actionCenter] : [col.thTextCenter, col.tdTextCenter]
      };
      const pick = align === 'right' ? 'right' : (align === 'center' ? 'center' : 'left');
      const headerPos = pair[pick][0];
      const cellPos = pair[pick][1];
      if (Number.isFinite(headerPos) && Number.isFinite(cellPos) && Math.abs(headerPos - cellPos) > tolerance) {
        const where = pick === 'right' ? '右缘' : (pick === 'center' ? '中心' : '左缘');
        const who = hasAction ? '按钮组' : '单元格文字';
        failures.push(label + ' ' + where + '错位：表头与' + who + '差 '
          + Math.round(Math.abs(headerPos - cellPos)) + 'px（> ' + tolerance + 'px'
          + (hasAction && pick === 'left' ? '；检查 .table-actions 的 justify 与表头对齐一致' : '') + '）');
      }
    }
  }
  return { ok: failures.length === 0, failures };
}

function fixturePass() {
  return {
    tables: [{
      name: 'selftest/pass', headerRowHeight: 40, bodyRowHeights: [40, 54, 40],
      columns: [
        { index: 0, header: 'ID', thAlign: 'center', tdAlign: 'center', thWrapped: false, thTextCenter: 60, tdTextCenter: 61 },
        { index: 1, header: 'Amount', thAlign: 'right', tdAlign: 'right', thWrapped: false, thTextRight: 200, tdTextRight: 201 },
        { index: 2, header: 'Name', thAlign: 'left', tdAlign: 'left', thWrapped: false, thTextLeft: 248, tdTextLeft: 248 },
        { index: 3, header: 'Action', thAlign: 'left', tdAlign: 'left', thWrapped: false, thTextLeft: 1332, actionLeft: 1333 }
      ]
    }]
  };
}

function fixtureHeaderWrap() {
  const m = fixturePass();
  m.tables[0].name = 'selftest/header-wrap';
  m.tables[0].headerRowHeight = 86;
  m.tables[0].columns[2].thWrapped = true;
  return m;
}

function fixtureAlignMismatch() {
  const m = fixturePass();
  m.tables[0].name = 'selftest/align-mismatch';
  m.tables[0].columns[3].tdAlign = 'center';
  return m;
}

function fixtureRightOffset() {
  const m = fixturePass();
  m.tables[0].name = 'selftest/right-offset';
  m.tables[0].columns[1].tdTextRight = 226;
  return m;
}

function fixtureEllipsisNoTitle() {
  const m = fixturePass();
  m.tables[0].name = 'selftest/ellipsis-no-title';
  m.tables[0].columns[2].thEllipsis = true;
  m.tables[0].columns[2].thHasTitle = false;
  return m;
}

function fixtureFixedOverlap() {
  const m = fixturePass();
  m.tables[0].name = 'selftest/fixed-overlap';
  m.tables[0].fixedLeft = 1200;
  m.tables[0].fixedContentRight = 1230;
  return m;
}

function fixtureMissingHeights() {
  const m = fixturePass();
  m.tables[0].name = 'selftest/missing-heights';
  m.tables[0].bodyRowHeights = [];
  return m;
}

function runSelfTest() {
  const results = {
    positive: assertTables(fixturePass()),
    wrap: assertTables(fixtureHeaderWrap()),
    mismatch: assertTables(fixtureAlignMismatch()),
    rightOffset: assertTables(fixtureRightOffset()),
    ellipsisNoTitle: assertTables(fixtureEllipsisNoTitle()),
    fixedOverlap: assertTables(fixtureFixedOverlap()),
    missingHeights: assertTables(fixtureMissingHeights())
  };
  const expectMsg = {
    wrap: /表头换行/,
    mismatch: /对齐方式不一致/,
    rightOffset: /右缘错位/,
    ellipsisNoTitle: /无 title/,
    fixedOverlap: /固定列遮挡/,
    missingHeights: /缺少数据行行高读数/
  };
  let ok = results.positive.ok === true;
  for (const key of Object.keys(expectMsg)) {
    const r = results[key];
    if (r.ok !== false || !r.failures.some(f => expectMsg[key].test(f))) {
      ok = false;
    }
  }
  console.log(JSON.stringify({ selftest: ok ? 'PASS' : 'FAIL', results }, null, 2));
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
    console.error('USAGE: node assert-column-align.cjs <measure.json> [--tolerance 2] [--height-tolerance 12] [--expect-pass|--expect-fail] | --selftest');
    process.exit(2);
  }
  let measure;
  try {
    measure = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error('INPUT_ERROR: ' + e.message);
    process.exit(2);
  }
  const tIdx = args.indexOf('--tolerance');
  const hIdx = args.indexOf('--height-tolerance');
  const result = assertTables(measure, {
    tolerance: tIdx >= 0 ? Number(args[tIdx + 1]) : DEFAULT_TOLERANCE,
    heightTolerance: hIdx >= 0 ? Number(args[hIdx + 1]) : DEFAULT_HEIGHT_TOLERANCE
  });
  console.log(JSON.stringify({ page: measure.page || null, verdict: result.ok ? 'PASS' : 'FAIL', failures: result.failures }, null, 2));
  if (args.includes('--expect-fail')) {
    process.exit(result.ok ? 1 : 0);
  }
  process.exit(result.ok ? 0 : 1);
}

main();