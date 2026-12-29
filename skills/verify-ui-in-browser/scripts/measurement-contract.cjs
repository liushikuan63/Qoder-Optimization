'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

// Shared schema and coverage checks for the browser measurement assertions.
// The checker can validate a declaration, but it cannot prove that a browser
// actually visited every route or scroll window. Missing coverage evidence is
// therefore INCONCLUSIVE instead of PASS.
const SCHEMA_VERSION = 3;
const MAX_METRIC = 10_000_000;
const MAX_ROW_HEIGHT = 10_000;
const INDEX_LIMIT = 10_000_000;

const NO_ACTION_REASON_CODES = new Set([
  'permission-denied',
  'row-disabled',
  'row-locked',
  'row-loading',
  'row-completed',
  'state-hidden',
  'no-actions-by-design'
]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteMetric(value, min = 0, max = MAX_METRIC) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validViewport(viewport) {
  return finiteMetric(viewport?.width, 1) && finiteMetric(viewport?.height, 1);
}

// The layout probes return JSON strings. Browser bridges may encode the result a second time.
function readLayoutInput(defaults = {}) {
  const options = {};
  for (const [name, value] of Object.entries(defaults)) {
    options[name] = { type: typeof value === 'boolean' ? 'boolean' : 'string' };
  }
  try {
    const { values, positionals, tokens } = parseArgs({ options, allowPositionals: true, tokens: true });
    if (positionals.length !== 1) throw new Error('expected one measurement JSON file');
    const flags = tokens.filter(t => t.kind === 'option').map(t => t.name);
    if (new Set(flags).size !== flags.length) throw new Error('duplicate option');
    for (const [name, value] of Object.entries(values)) {
      if (typeof defaults[name] !== 'number') continue;
      if (!value.trim() || !finiteMetric(Number(value))) throw new Error('invalid limit: --' + name);
      values[name] = Number(value);
    }
    const file = positionals[0];
    let measure = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (typeof measure === 'string') measure = JSON.parse(measure);
    return { file, measure, limits: { ...defaults, ...values } };
  } catch (error) {
    console.error('INPUT_ERROR ' + error.message);
    process.exit(2);
  }
}

function normalizeIndexList(value, label, failures) {
  if (!Array.isArray(value) || value.some(index => !Number.isSafeInteger(index) || index < 0 || index > INDEX_LIMIT)) {
    failures.push(label + ' 必须是 0 到 ' + INDEX_LIMIT + ' 之间的非重复整数数组');
    return null;
  }
  const sorted = [...value].sort((a, b) => a - b);
  for (let index = 1; index < sorted.length; index++) {
    if (sorted[index] === sorted[index - 1]) {
      failures.push(label + ' 含重复索引：' + sorted[index]);
      return null;
    }
  }
  return sorted;
}

function normalizeIdList(value, label, failures) {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !id.trim()
    || id !== id.trim() || id.length > 512)) {
    failures.push(label + ' 必须是非空且长度不超过 512 的字符串数组');
    return null;
  }
  const sorted = [...value].sort();
  for (let index = 1; index < sorted.length; index++) {
    if (sorted[index] === sorted[index - 1]) {
      failures.push(label + ' 含重复行 ID：' + sorted[index]);
      return null;
    }
  }
  return sorted;
}

function sameFilePath(left, right) {
  const inspect = file => {
    const absolute = path.resolve(file);
    try {
      return { absolute, realpath: fs.realpathSync.native(absolute), stat: fs.statSync(absolute) };
    } catch {
      return { absolute, realpath: absolute, stat: null };
    }
  };
  const leftPath = inspect(left);
  const rightPath = inspect(right);
  if (leftPath.realpath === rightPath.realpath) return true;
  if (leftPath.stat && rightPath.stat) {
    return leftPath.stat.isFile() && rightPath.stat.isFile()
      && leftPath.stat.ino !== 0 && leftPath.stat.dev === rightPath.stat.dev
      && leftPath.stat.ino === rightPath.stat.ino;
  }
  const comparableLeft = process.platform === 'win32' ? leftPath.absolute.toLowerCase() : leftPath.absolute;
  const comparableRight = process.platform === 'win32' ? rightPath.absolute.toLowerCase() : rightPath.absolute;
  return comparableLeft === comparableRight;
}

function coverageKey(page, name) {
  return String(page || '') + '\0' + String(name || '');
}

function sameIndexSet(actual, expected) {
  if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) return false;
  const a = [...actual].sort((x, y) => x - y);
  const b = [...expected].sort((x, y) => x - y);
  return a.every((value, index) => value === b[index]);
}

function sameIdSet(actual, expected) {
  if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length
    || actual.some(id => typeof id !== 'string' || !id.trim() || id !== id.trim() || id.length > 512)) return false;
  const sortedActual = [...actual].sort();
  return sortedActual.every((value, index) => value === expected[index]);
}

function validateCoverageContract(coverage, failures, notes, measure = null) {
  if (!isRecord(coverage)) {
    notes.push(isRecord(measure) && Object.prototype.hasOwnProperty.call(measure, 'coverage')
      ? '量测文件中的内联 coverage 不可信且已忽略；缺少独立 coverage manifest，结果为 INCONCLUSIVE'
      : '缺少独立 coverage manifest，无法证明预期表格、行和列均已量测，结果为 INCONCLUSIVE');
    return { state: 'inconclusive', expectedByKey: null };
  }

  const coverageFailures = [];
  if (coverage.schemaVersion !== SCHEMA_VERSION) {
    coverageFailures.push('coverage manifest 需要 schemaVersion=' + SCHEMA_VERSION);
  }
  if (typeof coverage.source !== 'string' || !coverage.source.trim()) {
    coverageFailures.push('coverage manifest 必须记录非空 source');
  } else {
    notes.push('coverage.source 是可审计描述，验证器不认证其真实性');
  }
  if (coverage.status !== 'complete' && coverage.status !== 'inconclusive') {
    coverageFailures.push('coverage.status 必须为 complete 或 inconclusive');
  }
  if (coverage.status === 'inconclusive'
    && (typeof coverage.reason !== 'string' || !coverage.reason.trim())) {
    coverageFailures.push('coverage.status=inconclusive 时必须记录 reason');
  }
  if (!Array.isArray(coverage.expectedTables)) {
    coverageFailures.push('coverage manifest 必须提供 expectedTables 数组');
    failures.push(...coverageFailures);
    return { state: 'invalid', expectedByKey: null };
  }

  const expectedByKey = new Map();
  coverage.expectedTables.forEach((entry, index) => {
    const label = 'coverage.expectedTables[' + index + ']';
    if (!isRecord(entry) || typeof entry.name !== 'string' || !entry.name.trim()
      || typeof entry.page !== 'string' || !entry.page.trim()) {
      coverageFailures.push(label + ' 必须包含非空 name 和 page');
      return;
    }
    const key = coverageKey(entry.page.trim(), entry.name.trim());
    if (expectedByKey.has(key)) {
      coverageFailures.push(label + ' 的 name/page 重复');
      return;
    }
    const expectedRowIndexes = normalizeIndexList(entry.expectedRowIndexes, label + '.expectedRowIndexes', coverageFailures);
    const expectedColumnIndexes = normalizeIndexList(entry.expectedColumnIndexes, label + '.expectedColumnIndexes', coverageFailures);
    if (expectedColumnIndexes && expectedColumnIndexes.length === 0) {
      coverageFailures.push(label + '.expectedColumnIndexes 至少包含一个表格列');
    }
    if (Object.prototype.hasOwnProperty.call(entry, 'virtualized') && typeof entry.virtualized !== 'boolean') {
      coverageFailures.push(label + '.virtualized 必须是布尔值');
    }
    let expectedRowIds = null;
    if (entry.virtualized === true) {
      expectedRowIds = normalizeIdList(entry.expectedRowIds, label + '.expectedRowIds', coverageFailures);
      if (expectedRowIndexes && expectedRowIds && expectedRowIndexes.length !== expectedRowIds.length) {
        coverageFailures.push(label + ' 虚拟列表的 expectedRowIds 与 expectedRowIndexes 数量不一致');
      }
    } else if (Object.prototype.hasOwnProperty.call(entry, 'expectedRowIds')) {
      expectedRowIds = normalizeIdList(entry.expectedRowIds, label + '.expectedRowIds', coverageFailures);
    }
    expectedByKey.set(key, {
      name: entry.name.trim(), page: entry.page.trim(), expectedRowIndexes, expectedColumnIndexes,
      virtualized: entry.virtualized === true, expectedRowIds
    });
  });
  failures.push(...coverageFailures);
  if (coverageFailures.length) return { state: 'invalid', expectedByKey: null };
  if (coverage.status === 'inconclusive') return { state: 'inconclusive', expectedByKey: null };
  return { state: 'complete', expectedByKey };
}

function compareCoverage(table, expectedByKey, failures, options = {}) {
  if (!expectedByKey) return;
  const key = coverageKey(table.page, table.name);
  const expected = expectedByKey.get(key);
  const label = table.name + ' @ ' + table.page;
  if (!expected) {
    failures.push(label + ' 不在 coverage.expectedTables 中');
    return;
  }
  if (expected.virtualized && table.virtualized !== true) {
    failures.push(label + ' coverage 声明虚拟列表，但量测未声明 virtualized=true');
  }
  if (!expected.virtualized && table.virtualized === true) {
    failures.push(label + ' 量测声明 virtualized=true，但 coverage 未声明');
  }
  if (options.requireRows !== false) {
    const actualRows = Array.isArray(table.rows)
      ? table.rows.filter(isRecord).map(row => row.rowIndex) : null;
    if (!sameIndexSet(actualRows, expected.expectedRowIndexes)) {
      failures.push(label + ' 行覆盖与 expectedRowIndexes 不一致');
    }
    if (expected.virtualized) {
      const actualRowIds = Array.isArray(table.rows)
        ? table.rows.filter(isRecord).map(row => row.rowId) : null;
      if (!sameIdSet(actualRowIds, expected.expectedRowIds)) {
        failures.push(label + ' 虚拟列表行 ID 与 expectedRowIds 不一致');
      }
    }
  }
  if (options.requireColumns !== false) {
    const actualColumns = Array.isArray(table.columns)
      ? table.columns.filter(isRecord).map(column => column.index) : table.columnIndexes;
    if (!sameIndexSet(actualColumns, expected.expectedColumnIndexes)) {
      failures.push(label + ' 列覆盖与 expectedColumnIndexes 不一致');
    }
  }
}

function finishCoverage(measure, expectedByKey, failures, options = {}) {
  if (!expectedByKey || options.coverageState !== 'complete') return;
  const actualKeys = new Set(Array.isArray(measure.tables)
    ? measure.tables.filter(isRecord).map(table => coverageKey(table.page, table.name)) : []);
  for (const key of expectedByKey.keys()) {
    if (!actualKeys.has(key)) failures.push('coverage.expectedTables 中的表未出现在实际量测中');
  }
}

// Normal checks fail on either kind of error. A negative control only counts
// if a complete, valid measurement independently demonstrates a UI defect.
function tableResult({ coverage, failures, defects, notes, applicableTables }) {
  const validMeasurement = coverage.state === 'complete' && failures.length === 0;
  const status = failures.length > 0 || defects.length > 0 ? 'FAIL'
    : coverage.state === 'inconclusive' ? 'INCONCLUSIVE'
      : applicableTables === 0 ? 'NOT_APPLICABLE' : 'PASS';
  return { status, ok: status === 'PASS', validMeasurement, failures: failures.concat(defects), notes, applicableTables };
}

function tableExitCode(result, args) {
  if (args.expectFail) {
    if (result.status !== 'FAIL') return 1;
    if (result.validMeasurement) return 0;
    console.error('INPUT_ERROR: --expect-fail 需要完整的 coverage 和有效量测');
    return 2;
  }
  if (args.expectPass) return result.ok ? 0 : 1;
  return { PASS: 0, FAIL: 1, NOT_APPLICABLE: 3, INCONCLUSIVE: 4 }[result.status];
}

function median(values) {
  const sorted = values.filter(value => finiteMetric(value, 1, MAX_ROW_HEIGHT)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

module.exports = {
  SCHEMA_VERSION,
  MAX_METRIC,
  MAX_ROW_HEIGHT,
  NO_ACTION_REASON_CODES,
  isRecord,
  finiteMetric,
  validViewport,
  readLayoutInput,
  normalizeIndexList,
  normalizeIdList,
  sameFilePath,
  coverageKey,
  sameIndexSet,
  validateCoverageContract,
  compareCoverage,
  finishCoverage,
  tableResult,
  tableExitCode,
  median
};
