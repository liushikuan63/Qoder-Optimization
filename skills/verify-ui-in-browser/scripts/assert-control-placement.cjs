#!/usr/bin/env node
'use strict';
/**
 * 控件落位判据：新增/移动控件不得贴线、不得成为孤立悬浮条。
 *
 * 输入 measure.json：
 * {
 *   "page": "/dynamic-log/data-view",
 *   "viewport": "1680x900",
 *   "checks": [{
 *     "name": "advanced-filter",
 *     "control": {"top": 94, "bottom": 112},          // 控件外接矩形
 *     "row": {"top": 101, "bottom": 103},             // 控件被放进的逻辑行/条带
 *     "siblings": [{"name": "export", "top": 59, "bottom": 91}], // 同组控件
 *     "neighbors": [{"top": 115, "bottom": 156}]      // 相邻区块（表头/卡片等）
 *   }]
 * }
 *
 * 判红（任一）：ROW_TOO_THIN（行高 < 控件高 + 8）/ OUTSIDE_ROW（控件越出逻辑行）
 *              / STANDALONE_FLOATING（不与同组控件同行且与相邻区块间距 < 8）
 * 同行按垂直中心判（差 ≤ 2px）：尺寸不同的控件 top 天然会差几个像素。
 *
 * 用法：node assert-control-placement.cjs <measure.json> [--expect-pass|--expect-fail] [--json]
 *       node assert-control-placement.cjs --selftest
 * 退出码：0 通过 / 1 判红（或 --expect-fail 未取到红）/ 2 输入或量具错误
 */
const fs = require('node:fs');

const MIN_ROW_EXTRA = 8;
const SAME_ROW_CENTER_TOL = 2;
const ROW_INSET_TOL = 2;

function num(v) { return typeof v === 'number' && Number.isFinite(v); }
function rectValid(r) { return r && num(r.top) && num(r.bottom) && r.bottom > r.top; }
function center(r) { return (r.top + r.bottom) / 2; }
function intervalGap(a, b) { return Math.max(b.top - a.bottom, a.top - b.bottom); }

function measuredRects(value, label, issues) {
  if (!Array.isArray(value)) {
    issues.push(`INVALID_${label.toUpperCase()}_MEASUREMENTS`);
    return [];
  }
  const valid = value.filter(rectValid);
  if (valid.length !== value.length) issues.push(`INVALID_${label.toUpperCase()}_RECT`);
  return valid;
}

function evaluateCheck(c) {
  const issues = [];
  if (!c || typeof c !== 'object') return { name: '?', pass: false, issues: ['INVALID_CHECK'] };
  if (!rectValid(c.control)) issues.push('INVALID_CONTROL_RECT');
  if (!rectValid(c.row)) issues.push('INVALID_ROW_RECT');
  if (issues.length) return { name: c.name || '?', pass: false, issues };

  const siblings = measuredRects(c.siblings, 'sibling', issues);
  const neighbors = measuredRects(c.neighbors, 'neighbor', issues);

  const ctrlH = c.control.bottom - c.control.top;
  const rowH = c.row.bottom - c.row.top;
  if (rowH < ctrlH + MIN_ROW_EXTRA) {
    issues.push(`ROW_TOO_THIN rowH=${rowH} < ctrlH+${MIN_ROW_EXTRA}=${ctrlH + MIN_ROW_EXTRA}`);
  }
  if (c.control.top < c.row.top - ROW_INSET_TOL || c.control.bottom > c.row.bottom + ROW_INSET_TOL) {
    issues.push(`OUTSIDE_ROW ctrl=[${c.control.top},${c.control.bottom}] row=[${c.row.top},${c.row.bottom}]`);
  }
  const cc = center(c.control);
  const sameRow = siblings.some(s => Math.abs(center(s) - cc) <= SAME_ROW_CENTER_TOL);
  if (!sameRow) {
    if (!neighbors.length) {
      issues.push('NEIGHBOR_MEASUREMENT_MISSING');
    } else {
      const gap = Math.min(...neighbors.map(n => intervalGap(c.control, n)));
      if (gap < MIN_ROW_EXTRA) issues.push(`STANDALONE_FLOATING gap=${gap} < ${MIN_ROW_EXTRA}`);
    }
  }
  return { name: c.name || '?', pass: issues.length === 0, issues };
}

function evaluateAll(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.checks) || doc.checks.length === 0) {
    return { error: 'measure.json 需要非空 checks 数组' };
  }
  const results = doc.checks.map(evaluateCheck);
  return { page: doc.page || '', viewport: doc.viewport || '', results, allPass: results.every(r => r.pass) };
}

const BEFORE = {
  page: '/dynamic-log/data-view', viewport: '1680x900',
  checks: [{
    name: 'advanced-filter(before)',
    control: { top: 94, bottom: 112 },
    row: { top: 101, bottom: 103 },
    siblings: [],
    neighbors: [{ top: 115, bottom: 156 }]
  }]
};
const AFTER_1680 = {
  page: '/dynamic-log/data-view', viewport: '1680x900',
  checks: [{
    name: 'advanced-filter(after 1680)',
    control: { top: 66, bottom: 84 },
    row: { top: 43, bottom: 113 },
    siblings: [{ name: 'export', top: 59, bottom: 91 }],
    neighbors: [{ top: 113, bottom: 154 }]
  }]
};
const AFTER_1366 = {
  page: '/dynamic-log/data-view', viewport: '1366x768',
  checks: [{
    name: 'advanced-filter(after 1366)',
    control: { top: 108, bottom: 126 },
    row: { top: 43, bottom: 155 },
    siblings: [{ name: 'export', top: 101, bottom: 133 }],
    neighbors: [{ top: 155, bottom: 196 }]
  }]
};

function selftest() {
  const cases = [
    ['before 必须判红', BEFORE, false],
    ['after 1680 必须判绿', AFTER_1680, true],
    ['after 1366 必须判绿（换行后仍与导出同行）', AFTER_1366, true]
  ];
  let ok = true;
  for (const [label, doc, expectPass] of cases) {
    const r = evaluateAll(doc);
    const pass = !r.error && r.allPass === expectPass;
    console.log((pass ? 'PASS' : 'FAIL') + ' ' + label + ' -> allPass=' + r.allPass);
    if (!pass) { ok = false; console.log(JSON.stringify(r)); }
  }
  const siblingByTop = evaluateAll({
    checks: [{
      name: 'center-rule', control: { top: 66, bottom: 84 }, row: { top: 43, bottom: 113 },
      siblings: [{ top: 59, bottom: 91 }], neighbors: []
    }]
  });
  const centerPass = !siblingByTop.error && siblingByTop.allPass;
  console.log((centerPass ? 'PASS' : 'FAIL') + ' 高度不同但垂直中心一致的控件按同行处理');
  if (!centerPass) ok = false;
  return ok;
}

const args = process.argv.slice(2);
if (args.includes('--selftest')) {
  const ok = selftest();
  process.exit(ok ? 0 : 1);
}

const file = args.find(a => !a.startsWith('--'));
const expectFail = args.includes('--expect-fail');
const expectPass = args.includes('--expect-pass');
const asJson = args.includes('--json');
if (!file || (expectFail && expectPass)) {
  console.error('用法：node assert-control-placement.cjs <measure.json> [--expect-pass|--expect-fail] [--json] | --selftest');
  process.exit(2);
}
let doc;
try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); }
catch (e) { console.error('READ_ERROR ' + e.message); process.exit(2); }

const report = evaluateAll(doc);
if (report.error) { console.error('INPUT_ERROR ' + report.error); process.exit(2); }

if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`page=${report.page} viewport=${report.viewport}`);
  for (const r of report.results) {
    console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.pass ? '' : ' :: ' + r.issues.join(' | ')));
  }
  console.log('ALL_PASS=' + report.allPass);
}

// A broken collector must not satisfy the negative control on an old build.
if (expectFail && report.results.some(r => r.issues.some(issue =>
  issue.startsWith('INVALID_') || issue === 'NEIGHBOR_MEASUREMENT_MISSING'))) {
  console.error('INPUT_ERROR --expect-fail 需要有效的控件、行和相邻区域量测');
  process.exit(2);
}
process.exit(report.allPass === expectFail ? 1 : 0);
