'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const noWrap = require('./assert-no-wrap.cjs');
const columnAlign = require('./assert-column-align.cjs');
const { SCHEMA_VERSION, validateCoverageContract } = require('./measurement-contract.cjs');

function completeCoverage() {
  return noWrap.fixtureCoverage();
}

test('external coverage manifest makes valid no-wrap and column measurements PASS', () => {
  const noWrapResult = noWrap.assertMeasure(noWrap.fixturePass(), { coverage: completeCoverage() });
  assert.equal(noWrapResult.status, 'PASS');

  const columnCoverage = columnAlign.fixtureCoverage();
  const columnResult = columnAlign.assertTables(columnAlign.fixturePass(), { coverage: columnCoverage });
  assert.equal(columnResult.status, 'PASS');
});

test('coverage is INCONCLUSIVE when omitted or supplied only inline by measurement', () => {
  const measurement = noWrap.fixturePass();
  measurement.coverage = completeCoverage();
  assert.equal(noWrap.assertMeasure(measurement).status, 'INCONCLUSIVE');
  assert.equal(noWrap.assertMeasure(noWrap.fixturePass()).status, 'INCONCLUSIVE');
  assert.equal(columnAlign.assertTables(columnAlign.fixturePass()).status, 'INCONCLUSIVE');
});

test('schema v2 measurements and malformed external coverage fail closed', () => {
  const oldMeasurement = noWrap.fixturePass();
  oldMeasurement.schemaVersion = 2;
  const noWrapOldMeasurement = noWrap.assertMeasure(oldMeasurement, { coverage: completeCoverage() });
  assert.equal(noWrapOldMeasurement.status, 'FAIL');
  assert.match(noWrapOldMeasurement.failures.join('\n'), /schemaVersion=3/);

  const oldColumnMeasurement = columnAlign.fixturePass();
  oldColumnMeasurement.schemaVersion = 2;
  const columnOldMeasurement = columnAlign.assertTables(oldColumnMeasurement, {
    coverage: columnAlign.fixtureCoverage()
  });
  assert.equal(columnOldMeasurement.status, 'FAIL');
  assert.match(columnOldMeasurement.failures.join('\n'), /schemaVersion=3/);

  const oldCoverage = completeCoverage();
  oldCoverage.schemaVersion = 2;
  const failures = [];
  const notes = [];
  const result = validateCoverageContract(oldCoverage, failures, notes);
  assert.equal(result.state, 'invalid');
  assert.match(failures.join('\n'), /schemaVersion=3/);

  const noWrapOldCoverage = noWrap.assertMeasure(noWrap.fixturePass(), { coverage: oldCoverage });
  assert.equal(noWrapOldCoverage.status, 'FAIL');
  const columnOldCoverage = columnAlign.assertTables(columnAlign.fixturePass(), { coverage: oldCoverage });
  assert.equal(columnOldCoverage.status, 'FAIL');

  const inconclusiveWithoutReason = { ...completeCoverage(), status: 'inconclusive' };
  const inconclusiveFailures = [];
  validateCoverageContract(inconclusiveWithoutReason, inconclusiveFailures, []);
  assert.match(inconclusiveFailures.join('\n'), /必须记录 reason/);
});

test('coverage row and column expectations are independently checked', () => {
  const rowMismatch = completeCoverage();
  rowMismatch.expectedTables[0].expectedRowIndexes = [99];
  const noWrapResult = noWrap.assertMeasure(noWrap.fixturePass(), { coverage: rowMismatch });
  assert.equal(noWrapResult.status, 'FAIL');
  assert.match(noWrapResult.failures.join('\n'), /行覆盖与 expectedRowIndexes 不一致/);

  const columnMismatch = columnAlign.fixtureCoverage();
  columnMismatch.expectedTables[0].expectedColumnIndexes = [0, 1];
  const columnResult = columnAlign.assertTables(columnAlign.fixturePass(), { coverage: columnMismatch });
  assert.equal(columnResult.status, 'FAIL');
  assert.match(columnResult.failures.join('\n'), /列覆盖与 expectedColumnIndexes 不一致/);
});

test('observed row and column structures, indexes, and heights reject malformed measurements', () => {
  const noWrapRowObject = noWrap.fixturePass();
  noWrapRowObject.tables[0].rows[0] = null;
  const noWrapRowResult = noWrap.assertMeasure(noWrapRowObject, { coverage: completeCoverage() });
  assert.equal(noWrapRowResult.status, 'FAIL');
  assert.match(noWrapRowResult.failures.join('\n'), /量测项必须是对象/);

  const noWrapRowIndex = noWrap.fixturePass();
  noWrapRowIndex.tables[0].rows[0].rowIndex = -1;
  const noWrapIndexResult = noWrap.assertMeasure(noWrapRowIndex, { coverage: completeCoverage() });
  assert.equal(noWrapIndexResult.status, 'FAIL');
  assert.match(noWrapIndexResult.failures.join('\n'), /rowIndex 缺失或无效/);

  const columnRowHeight = columnAlign.fixturePass();
  columnRowHeight.tables[0].rows[0].height = 0;
  const heightResult = columnAlign.assertTables(columnRowHeight, { coverage: columnAlign.fixtureCoverage() });
  assert.equal(heightResult.status, 'FAIL');
  assert.match(heightResult.failures.join('\n'), /行高缺失或无效/);

  const columnObject = columnAlign.fixturePass();
  columnObject.tables[0].columns[0] = null;
  const columnObjectResult = columnAlign.assertTables(columnObject, { coverage: columnAlign.fixtureCoverage() });
  assert.equal(columnObjectResult.status, 'FAIL');
  assert.match(columnObjectResult.failures.join('\n'), /columns 含非对象项/);

  const columnIndex = columnAlign.fixturePass();
  columnIndex.tables[0].columns[0].index = -1;
  const columnIndexResult = columnAlign.assertTables(columnIndex, { coverage: columnAlign.fixtureCoverage() });
  assert.equal(columnIndexResult.status, 'FAIL');
  assert.match(columnIndexResult.failures.join('\n'), /index 缺失或无效/);
});

test('no-action measurements reject a free-form reason instead of treating it as coverage', () => {
  const measurement = noWrap.fixturePass();
  const cell = measurement.tables[0].rows[0].operationCell;
  cell.groups = [];
  cell.noActionsReason = 'selector-missed';

  const result = noWrap.assertMeasure(measurement, { coverage: completeCoverage() });
  assert.equal(result.status, 'FAIL');
  assert.match(result.failures.join('\n'), /noActionsReason 必须使用受控枚举/);
});

test('no-operation tables are NOT_APPLICABLE without claiming button-row coverage', () => {
  const measurement = noWrap.fixturePass();
  measurement.tables[0].hasOperationColumn = false;
  measurement.tables[0].rows = [];

  const result = noWrap.assertMeasure(measurement, { coverage: completeCoverage() });
  assert.equal(result.status, 'NOT_APPLICABLE');

  measurement.tables[0].columnIndexes = [1];
  const wrongColumns = noWrap.assertMeasure(measurement, { coverage: completeCoverage() });
  assert.equal(wrongColumns.status, 'FAIL');
  assert.match(wrongColumns.failures.join('\n'), /列覆盖与 expectedColumnIndexes 不一致/);
});

test('inconclusive external manifest propagates INCONCLUSIVE after a valid reason', () => {
  const coverage = completeCoverage();
  coverage.status = 'inconclusive';
  coverage.reason = 'route inventory was unavailable';
  assert.equal(noWrap.assertMeasure(noWrap.fixturePass(), { coverage }).status, 'INCONCLUSIVE');

  const columnCoverage = columnAlign.fixtureCoverage();
  columnCoverage.status = 'inconclusive';
  columnCoverage.reason = 'virtual-scroll end state was not observed';
  assert.equal(columnAlign.assertTables(columnAlign.fixturePass(), { coverage: columnCoverage }).status, 'INCONCLUSIVE');
});

test('CLI requires a separate coverage manifest path', () => {
  const noWrapArgs = noWrap.parseArgs(['measure.json', '--coverage-file', 'coverage.json', '--expect-pass']);
  assert.equal(noWrapArgs.coverageFile, 'coverage.json');
  assert.throws(() => noWrap.parseArgs(['measure.json', '--coverage-file']), /requires one path/);
  assert.throws(() => noWrap.parseArgs(['measure.json', '--coverage-file', 'measure.json']), /separate files/);

  const columnArgs = columnAlign.parseArgs(['measure.json', '--coverage-file', 'coverage.json', '--expect-pass']);
  assert.equal(columnArgs.coverageFile, 'coverage.json');
  assert.throws(() => columnAlign.parseArgs(['measure.json', '--coverage-file', 'measure.json']), /separate files/);
  assert.equal(SCHEMA_VERSION, 3);
});
