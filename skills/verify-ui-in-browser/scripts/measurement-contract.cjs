'use strict';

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

function coverageKey(page, name) {
  return String(page || '') + '\0' + String(name || '');
}

function sameIndexSet(actual, expected) {
  if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) return false;
  const a = [...actual].sort((x, y) => x - y);
  const b = [...expected].sort((x, y) => x - y);
  return a.every((value, index) => value === b[index]);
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
    expectedByKey.set(key, {
      name: entry.name.trim(), page: entry.page.trim(), expectedRowIndexes, expectedColumnIndexes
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
  if (options.requireRows !== false) {
    const actualRows = Array.isArray(table.rows)
      ? table.rows.filter(isRecord).map(row => row.rowIndex) : null;
    if (!sameIndexSet(actualRows, expected.expectedRowIndexes)) {
      failures.push(label + ' 行覆盖与 expectedRowIndexes 不一致');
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
  normalizeIndexList,
  coverageKey,
  sameIndexSet,
  validateCoverageContract,
  compareCoverage,
  finishCoverage,
  median
};
