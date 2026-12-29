'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const noWrap = require('./assert-no-wrap.cjs');
const columnAlign = require('./assert-column-align.cjs');
const { SCHEMA_VERSION, sameFilePath, validateCoverageContract } = require('./measurement-contract.cjs');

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

test('coverage rejects missing, extra, duplicate and malformed table or row coverage', () => {
  const missingTable = noWrap.fixturePass();
  missingTable.tables = [];
  const missingTableResult = noWrap.assertMeasure(missingTable, { coverage: completeCoverage() });
  assert.equal(missingTableResult.status, 'FAIL');
  assert.match(missingTableResult.failures.join('\n'), /expectedTables 中的表未出现在实际量测中/);

  const extraTable = noWrap.fixturePass();
  extraTable.tables.push({ ...extraTable.tables[0], name: 'unexpected' });
  const extraTableResult = noWrap.assertMeasure(extraTable, { coverage: completeCoverage() });
  assert.equal(extraTableResult.status, 'FAIL');
  assert.match(extraTableResult.failures.join('\n'), /不在 coverage\.expectedTables 中/);

  const duplicateMeasuredTable = noWrap.fixturePass();
  duplicateMeasuredTable.tables.push({ ...duplicateMeasuredTable.tables[0] });
  const duplicateTableResult = noWrap.assertMeasure(duplicateMeasuredTable, { coverage: completeCoverage() });
  assert.equal(duplicateTableResult.status, 'FAIL');
  assert.match(duplicateTableResult.failures.join('\n'), /表名与页面组合重复/);

  const duplicateCoverage = completeCoverage();
  duplicateCoverage.expectedTables.push({ ...duplicateCoverage.expectedTables[0] });
  const duplicateCoverageResult = noWrap.assertMeasure(noWrap.fixturePass(), { coverage: duplicateCoverage });
  assert.equal(duplicateCoverageResult.status, 'FAIL');
  assert.match(duplicateCoverageResult.failures.join('\n'), /name\/page 重复/);

  const duplicateRows = noWrap.fixturePass();
  duplicateRows.tables[0].rows.push({ ...duplicateRows.tables[0].rows[0] });
  const duplicateRowResult = noWrap.assertMeasure(duplicateRows, { coverage: completeCoverage() });
  assert.equal(duplicateRowResult.status, 'FAIL');
  assert.match(duplicateRowResult.failures.join('\n'), /rowIndex 重复/);

  const duplicateExpectedIndexes = completeCoverage();
  duplicateExpectedIndexes.expectedTables[0].expectedColumnIndexes = [0, 0];
  const duplicateIndexResult = noWrap.assertMeasure(noWrap.fixturePass(), { coverage: duplicateExpectedIndexes });
  assert.equal(duplicateIndexResult.status, 'FAIL');
  assert.match(duplicateIndexResult.failures.join('\n'), /含重复索引/);

  const duplicateColumns = columnAlign.fixturePass();
  duplicateColumns.tables[0].columns.push({ ...duplicateColumns.tables[0].columns[0] });
  const duplicateColumnResult = columnAlign.assertTables(duplicateColumns, {
    coverage: columnAlign.fixtureCoverage()
  });
  assert.equal(duplicateColumnResult.status, 'FAIL');
  assert.match(duplicateColumnResult.failures.join('\n'), /列 index 重复/);
});

test('virtual-list coverage uses unique stable row IDs in addition to logical indexes', () => {
  const measurement = noWrap.fixturePass();
  const coverage = completeCoverage();
  coverage.expectedTables[0].virtualized = true;
  coverage.expectedTables[0].expectedRowIds = ['record-a'];
  measurement.tables[0].virtualized = true;
  measurement.tables[0].rows[0].rowId = 'record-a';

  const pass = noWrap.assertMeasure(measurement, { coverage });
  assert.equal(pass.status, 'PASS');
  assert.ok(pass.notes.some(note => /source 是可审计描述/.test(note)));

  measurement.tables[0].rows[0].rowId = 'record-b';
  const mismatch = noWrap.assertMeasure(measurement, { coverage });
  assert.equal(mismatch.status, 'FAIL');
  assert.match(mismatch.failures.join('\n'), /虚拟列表行 ID 与 expectedRowIds 不一致/);

  measurement.tables[0].rows[0].rowId = 'record-a';
  measurement.tables[0].virtualized = false;
  const missingMode = noWrap.assertMeasure(measurement, { coverage });
  assert.equal(missingMode.status, 'FAIL');
  assert.match(missingMode.failures.join('\n'), /未声明 virtualized=true/);

  coverage.expectedTables[0].expectedRowIds = ['record-a', 'record-a'];
  const duplicateIds = noWrap.assertMeasure(measurement, { coverage });
  assert.equal(duplicateIds.status, 'FAIL');
  assert.match(duplicateIds.failures.join('\n'), /含重复行 ID/);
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

test('CLI rejects physical aliases for the independent coverage manifest', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-coverage-alias-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const measureFile = path.join(directory, 'measure.json');
  const hardLink = path.join(directory, 'measure-hardlink.json');
  const symbolicLink = path.join(directory, 'measure-symlink.json');
  fs.writeFileSync(measureFile, '{}\n');
  fs.linkSync(measureFile, hardLink);
  fs.symlinkSync(measureFile, symbolicLink, 'file');

  assert.equal(sameFilePath(measureFile, hardLink), true);
  assert.equal(sameFilePath(measureFile, symbolicLink), true);
  assert.throws(() => noWrap.parseArgs([measureFile, '--coverage-file', hardLink]), /separate files/);
  assert.throws(() => columnAlign.parseArgs([measureFile, '--coverage-file', hardLink]), /separate files/);
  assert.throws(() => noWrap.parseArgs([measureFile, '--coverage-file', symbolicLink]), /separate files/);
  assert.throws(() => columnAlign.parseArgs([measureFile, '--coverage-file', symbolicLink]), /separate files/);

  if (process.platform === 'win32') {
    const caseAlias = path.join(directory, 'MEASURE.JSON');
    assert.equal(sameFilePath(measureFile, caseAlias), true);
    assert.throws(() => noWrap.parseArgs([measureFile, '--coverage-file', caseAlias]), /separate files/);
    assert.throws(() => columnAlign.parseArgs([measureFile, '--coverage-file', caseAlias]), /separate files/);
  }
});

test('CLI returns INCONCLUSIVE exit code 4 when coverage is absent', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-coverage-cli-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const measureFile = path.join(directory, 'measure.json');

  for (const script of ['assert-no-wrap.cjs', 'assert-column-align.cjs']) {
    const measurement = script === 'assert-no-wrap.cjs' ? noWrap.fixturePass() : columnAlign.fixturePass();
    fs.writeFileSync(measureFile, JSON.stringify(measurement) + '\n');
    const scriptPath = path.join(__dirname, script);
    const result = spawnSync(process.execPath, [scriptPath, measureFile], {
      encoding: 'utf8', timeout: 15000, windowsHide: true
    });
    assert.equal(result.error, undefined, script + ': ' + (result.error && result.error.message));
    assert.equal(result.status, 4, script + ': ' + result.stdout + result.stderr);
    assert.match(result.stdout, /"verdict": "INCONCLUSIVE"/);
  }
});

for (const [script, fixture] of [['assert-column-align.cjs', columnAlign], ['assert-no-wrap.cjs', noWrap]]) {
  test(script + ' requires a measured defect and full coverage for --expect-fail', t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-negative-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const measureFile = path.join(directory, 'measure.json');
    const coverageFile = path.join(directory, 'coverage.json');
    const measure = fixture.fixturePass();
    const coverage = fixture.fixtureCoverage();
    const table = measure.tables[0];
    function check(expected, includeCoverage = true) {
      fs.writeFileSync(measureFile, JSON.stringify(measure));
      fs.writeFileSync(coverageFile, JSON.stringify(coverage));
      const args = [path.join(__dirname, script), measureFile, '--expect-fail'];
      if (includeCoverage) args.push('--coverage-file', coverageFile);
      const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 15000, windowsHide: true });
      assert.ifError(result.error);
      assert.equal(result.status, expected, result.stdout + result.stderr);
    }
    check(1);
    if (fixture === noWrap) table.rows[0].operationCell.groups[0].buttons[1].top += 30;
    else table.columns[0].tdAlign = 'right';
    check(0);
    check(2, false);
    coverage.expectedTables[0].expectedRowIndexes.push(99);
    check(2);
    coverage.expectedTables[0].expectedRowIndexes.pop();
    if (fixture === noWrap) delete table.rows[0].operationCell.clientWidth;
    else delete table.columns[0].bodyRect;
    check(2);
    measure.schemaVersion = 2;
    check(2);
  });
}

test('zero-width table text and zero scrollWidth cannot establish a passing measurement', () => {
  const align = columnAlign.fixturePass();
  align.tables[0].columns[0].bodyRect = { left: 60, center: 60, right: 60 };
  assert.equal(columnAlign.assertTables(align, { coverage: columnAlign.fixtureCoverage() }).status, 'FAIL');
  const wrap = noWrap.fixturePass();
  wrap.tables[0].rows[0].operationCell.scrollWidth = 0;
  assert.equal(noWrap.assertMeasure(wrap, { coverage: completeCoverage() }).status, 'FAIL');
});

test('documented table examples use a stable page key that can match the manifest', () => {
  const checklist = fs.readFileSync(path.join(__dirname, '../references/table-layout-checklist.md'), 'utf8');
  const examples = [...checklist.matchAll(/```js\r?\n([\s\S]*?)```/g)]
    .map(match => match[1])
    .filter(source => source.includes('schemaVersion: 3'));

  assert.equal(examples.length, 2);
  for (const source of examples) {
    assert.match(source, /const page = location\.pathname;/);
    assert.doesNotMatch(source, /page:\s*location\.href/);
    assert.match(source, /virtualized \? \(dataIndex === null \? null : Number\(dataIndex\)\)/);
    assert.match(source, /rowId: row\.getAttribute\('data-row-id'\)/);
  }
  assert.match(checklist, /"page": "\/records"/);
  assert.match(checklist, /验证器不认证其真实性/);
  assert.match(checklist, /项目验收仍需独立核对选择器/);
});

test('the column collector scrolls the nested viewport and rechecks its range after layout', async () => {
  const checklist = fs.readFileSync(path.join(__dirname, '../references/table-layout-checklist.md'), 'utf8');
  const collector = checklist.match(/```js\r?\n([\s\S]*?)```/)[1];
  const outer = { scrollLeft: 0, scrollWidth: 800, clientWidth: 800 };
  const inner = { scrollLeft: 0, scrollWidth: 1194, clientWidth: 800 };
  const rect = () => ({ left: 700, right: 800, width: 100, height: 40 });
  const rightCell = {
    getBoundingClientRect: rect,
    classList: { contains: name => name === 'el-table-fixed-column--right' },
    closest: () => null
  };
  const table = {
    getBoundingClientRect: rect,
    getAttribute: () => 'replace-with-real-table-name',
    querySelector(selector) {
      // The outer wrapper comes first in document order for a selector list.
      if (selector.split(', ').includes('.el-table__body-wrapper')) return outer;
      if (selector === '.el-table__body-wrapper .el-scrollbar__wrap') return inner;
      return null;
    },
    querySelectorAll: selector => selector.includes('td.el-table-fixed-column--right') ? [rightCell] : []
  };
  const collect = (layout, direction = 'ltr', source = collector) => vm.runInNewContext(source, {
    location: { pathname: '/records' },
    document: { querySelectorAll: () => [table] },
    getComputedStyle: () => ({ direction, opacity: '1' }),
    requestAnimationFrame(callback) { layout(); callback(); }
  });
  const stable = await collect(() => {});
  assert.equal(inner.scrollLeft, 394);
  assert.equal(stable.tables[0].fixedChecks[0].reachedLogicalEdge, true);
  const changed = await collect(() => { inner.scrollWidth = 1234; });
  assert.equal(inner.scrollLeft, 434);
  assert.equal(changed.tables[0].fixedChecks[0].reachedLogicalEdge, true);
  let frames = 0;
  const unstable = await collect(() => { frames += 1; inner.scrollWidth += 1; });
  assert.equal(frames, 4);
  assert.equal(unstable.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  inner.scrollWidth = inner.clientWidth + 1;
  const stuck = await collect(() => { inner.scrollLeft = 0; });
  assert.equal(stuck.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  inner.scrollWidth = inner.clientWidth;
  const stationary = await collect(() => {});
  assert.equal(stationary.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  const rtlCollector = collector.replace("scrollModel: 'ltr',", `
    scrollModel: 'rtl-negative',
    reachLogicalEdge(viewport, edge) { viewport.scrollLeft = edge === 'start' ? 0 : -100; },
    isAtLogicalEdge(viewport, edge) { return edge === 'start' && viewport.scrollLeft === 0; },`);
  const rtlZero = await collect(() => {}, 'rtl', rtlCollector);
  assert.equal(rtlZero.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  inner.scrollWidth = 900;
  const noAdapter = await collect(() => {}, 'rtl');
  assert.equal(noAdapter.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  const rtl = await collect(() => {}, 'rtl', rtlCollector);
  assert.equal(rtl.tables[0].fixedChecks[0].logicalEdge, 'start');
  assert.equal(rtl.tables[0].fixedChecks[0].reachedLogicalEdge, true);
  const refused = rtlCollector.replace('reachLogicalEdge(viewport, edge) {',
    'reachLogicalEdge(viewport, edge) { return false;');
  const stalePosition = await collect(() => {}, 'rtl', refused);
  assert.equal(stalePosition.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  const rtlChanging = await collect(() => { inner.scrollWidth += 1; }, 'rtl', rtlCollector);
  assert.equal(rtlChanging.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  const rtlMiss = await collect(() => { inner.scrollLeft = -50; }, 'rtl', rtlCollector);
  assert.equal(rtlMiss.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  table.querySelector = selector => selector === '.el-table__body-wrapper' ? outer : null;
  const noRange = await collect(() => {});
  assert.equal(noRange.tables[0].fixedChecks[0].reachedLogicalEdge, false);
  outer.scrollWidth = 914;
  const legacy = await collect(() => {});
  assert.equal(outer.scrollLeft, 114);
  assert.equal(legacy.tables[0].fixedChecks[0].reachedLogicalEdge, true);
});
