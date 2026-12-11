#!/usr/bin/env node
'use strict';

/**
 * Fail-closed table action wrapping and cell overflow assertions.
 * The complete design and measurement contract lives in references/table-layout-checklist.md.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  SCHEMA_VERSION,
  MAX_ROW_HEIGHT,
  NO_ACTION_REASON_CODES,
  isRecord,
  finiteMetric,
  normalizeIndexList,
  validateCoverageContract,
  compareCoverage,
  finishCoverage
} = require('./measurement-contract.cjs');

const DEFAULT_TOLERANCE = 2;
const MAX_TOLERANCE = 64;

function assertMeasure(measure, options = {}) {
  const tolerance = options.heightTolerance === undefined ? DEFAULT_TOLERANCE : options.heightTolerance;
  const failures = [];
  const notes = [];
  if (!isRecord(measure) || measure.schemaVersion !== SCHEMA_VERSION) {
    return {
      ok: false, status: 'FAIL', failures: ['量测契约无效：需要 schemaVersion=' + SCHEMA_VERSION + '；旧版整行按钮量测无法证明按钮属于操作单元格或同一组'], notes
    };
  }
  if (typeof measure.page !== 'string' || !measure.page.trim()) {
    failures.push('缺少 page 来源，不能确认量测对应的页面');
  }
  if (!finiteMetric(tolerance, 0) || tolerance > MAX_TOLERANCE) {
    return {
      ok: false, status: 'FAIL',
      failures: ['heightTolerance 必须是 0 到 ' + MAX_TOLERANCE + ' 之间的有限数值'], notes
    };
  }
  if (!Array.isArray(measure.tables)) {
    return { ok: false, status: 'FAIL', failures: ['tables 必须是数组'], notes };
  }
  const coverage = validateCoverageContract(options.coverage, failures, notes, measure);

  let applicableTables = 0;
  let measuredRows = 0;
  let measuredButtons = 0;
  const tableNames = new Set();

  measure.tables.forEach((table, tableIndex) => {
    const name = isRecord(table) && typeof table.name === 'string' && table.name.trim()
      ? table.name.trim() : 'table#' + tableIndex;
    const label = name + (isRecord(table) && typeof table.page === 'string' ? ' @ ' + table.page : '');
    if (!isRecord(table)) {
      failures.push('table#' + tableIndex + ' 量测项必须是对象');
      return;
    }
    if (typeof table.page !== 'string' || !table.page.trim()) failures.push(label + ' 缺少 page 来源');
    const tableIdentity = String(table.page || '') + '\0' + name;
    if (tableNames.has(tableIdentity)) failures.push(label + ' 表名与页面组合重复，不能区分量测来源');
    tableNames.add(tableIdentity);
    if (typeof table.hasOperationColumn !== 'boolean') {
      failures.push(label + ' 缺少 hasOperationColumn 布尔值，不能判断本检查是否适用');
      return;
    }
    const columnIndexes = normalizeIndexList(table.columnIndexes, label + '.columnIndexes', failures);
    if (columnIndexes && columnIndexes.length === 0) {
      failures.push(label + ' 缺少 columnIndexes，不能证明列覆盖完整');
    }
    compareCoverage(table, coverage.expectedByKey, failures, {
      requireRows: table.hasOperationColumn,
      requireColumns: true
    });
    if (!table.hasOperationColumn) {
      notes.push(label + ' 明确声明没有操作列，跳过按钮换行检查');
      return;
    }

    if (typeof table.operationColumnSelector !== 'string' || !table.operationColumnSelector.trim()) {
      failures.push(label + ' 缺少操作列选择器');
    }
    if (typeof table.actionGroupSelector !== 'string' || !table.actionGroupSelector.trim()) {
      failures.push(label + ' 缺少操作按钮组选择器');
    }
    if (!Array.isArray(table.rows)) {
      failures.push(label + ' 缺少 rows 数组');
      return;
    }
    if (table.rows.length === 0) {
      if (table.emptyState === true) notes.push(label + ' 明确记录为空态，本按钮换行判据不适用');
      else failures.push(label + ' 没有数据行且未声明 emptyState，无法证明量测完整');
      return;
    }
    if (table.emptyState === true) failures.push(label + ' 同时包含数据行与 emptyState=true');
    applicableTables++;

    const rowIndexes = new Set();
    table.rows.forEach((row, rowOffset) => {
      const rowLabel = label + ' row#' + (isRecord(row) && Number.isSafeInteger(row.rowIndex) ? row.rowIndex : rowOffset);
      if (!isRecord(row)) {
        failures.push(rowLabel + ' 量测项必须是对象');
        return;
      }
      if (!Number.isSafeInteger(row.rowIndex) || row.rowIndex < 0) failures.push(rowLabel + ' rowIndex 缺失或无效');
      else if (rowIndexes.has(row.rowIndex)) failures.push(rowLabel + ' rowIndex 重复');
      else rowIndexes.add(row.rowIndex);
      if (options.checkRowHeight && !finiteMetric(row.height, 1, MAX_ROW_HEIGHT)) {
        failures.push(rowLabel + ' --check-row-height 要求 1 到 ' + MAX_ROW_HEIGHT + ' 之间的有限 height');
      }

      const cell = row.operationCell;
      if (!isRecord(cell) || cell.present !== true) {
        failures.push(rowLabel + ' 操作单元格缺失或未测量');
        return;
      }
      if (typeof cell.selector !== 'string' || !cell.selector.trim()
        || cell.selector !== table.operationColumnSelector) {
        failures.push(rowLabel + ' 操作单元格 selector 与表级选择器不一致');
      }
      if (!finiteMetric(cell.scrollWidth, 0) || !finiteMetric(cell.clientWidth, 1)) {
        failures.push(rowLabel + ' 操作单元格宽度读数缺失、非有限或不可见');
      } else if (cell.scrollWidth > cell.clientWidth + 1) {
        failures.push(rowLabel + ' 操作单元格横向溢出：scrollWidth=' + cell.scrollWidth
          + ' > clientWidth=' + cell.clientWidth + ' + 1');
      }
      if (!Array.isArray(cell.groups)) {
        failures.push(rowLabel + ' 缺少按 .table-actions 分组的 groups 数组');
        return;
      }

      let rowVisibleButtons = 0;
      cell.groups.forEach((group, groupIndex) => {
        const groupLabel = rowLabel + ' group#' + groupIndex;
        if (!isRecord(group) || typeof group.selector !== 'string' || !group.selector.trim()
          || group.selector !== table.actionGroupSelector
          || group.present !== true || !Array.isArray(group.buttons)) {
          failures.push(groupLabel + ' 分组选择器、present=true 或 buttons 数组缺失');
          return;
        }
        const visible = [];
        group.buttons.forEach((button, buttonIndex) => {
          const buttonLabel = groupLabel + ' button#' + buttonIndex;
          if (!isRecord(button) || typeof button.visible !== 'boolean') {
            failures.push(buttonLabel + ' 缺少 visible 布尔值');
            return;
          }
          if (!button.visible) return;
          if (!finiteMetric(button.top, -10_000_000)) {
            failures.push(buttonLabel + ' 可见按钮缺少有限的 top 坐标');
            return;
          }
          visible.push(button);
          measuredButtons++;
        });
        rowVisibleButtons += visible.length;
        if (visible.length > 1) {
          const tops = visible.map(button => button.top);
          const minTop = Math.min(...tops);
          const maxTop = Math.max(...tops);
          if (maxTop - minTop > tolerance) {
            const wrapped = visible.filter(button => button.top - minTop > tolerance)
              .map(button => typeof button.text === 'string' && button.text.trim() ? button.text.trim() : '(unnamed)');
            failures.push(groupLabel + ' 同一操作组按钮换行：top 差 ' + (maxTop - minTop) + 'px（> '
              + tolerance + '），疑似被挤到第二行：' + wrapped.join(', '));
          }
        }
      });
      const reasons = [];
      if (Object.prototype.hasOwnProperty.call(cell, 'noActionsReason')) {
        if (typeof cell.noActionsReason !== 'string' || !NO_ACTION_REASON_CODES.has(cell.noActionsReason)) {
          failures.push(rowLabel + ' noActionsReason 必须使用受控枚举');
        } else {
          reasons.push(cell.noActionsReason);
        }
      }
      cell.groups.forEach(group => {
        if (!isRecord(group) || !Object.prototype.hasOwnProperty.call(group, 'noVisibleButtonsReason')) return;
        if (typeof group.noVisibleButtonsReason !== 'string'
          || !NO_ACTION_REASON_CODES.has(group.noVisibleButtonsReason)) {
          failures.push(rowLabel + ' noVisibleButtonsReason 必须使用受控枚举');
        } else {
          reasons.push(group.noVisibleButtonsReason);
        }
      });
      if (rowVisibleButtons === 0 && reasons.length === 0) {
        failures.push(rowLabel + ' 操作列没有可见操作，必须记录受控的权限/状态原因，避免选择器失效被误判为通过');
      }
      measuredRows++;
    });
  });

  finishCoverage(measure, coverage.expectedByKey, failures, { coverageState: coverage.state });
  if (applicableTables > 0 && measuredRows === 0) {
    failures.push('没有完成任何操作行量测');
  }
  const status = failures.length > 0 ? 'FAIL'
    : coverage.state === 'inconclusive' ? 'INCONCLUSIVE'
      : applicableTables === 0 ? 'NOT_APPLICABLE' : 'PASS';
  if (status === 'NOT_APPLICABLE') notes.push('没有声明含操作列的表，本判据不适用；该结果不计入表格布局覆盖率');
  return { ok: status === 'PASS', status, failures, notes, measuredRows, measuredButtons, applicableTables };
}

function fixturePass() {
  return {
    schemaVersion: SCHEMA_VERSION,
    page: '/records',
    tables: [{
      name: 'selftest/pass', page: '/records', hasOperationColumn: true,
      columnIndexes: [0], operationColumnSelector: 'td.actions', actionGroupSelector: '.table-actions', rows: [
        { rowIndex: 0, height: 40, operationCell: { present: true, selector: 'td.actions', scrollWidth: 200, clientWidth: 202,
          groups: [{ selector: '.table-actions', present: true, buttons: [
            { text: 'Edit', top: 12, visible: true }, { text: 'Delete', top: 12, visible: true }
          ] }] } }
      ]
    }]
  };
}

function fixtureCoverage() {
  return {
    schemaVersion: SCHEMA_VERSION,
    status: 'complete',
    source: 'selftest route inventory',
    expectedTables: [{ name: 'selftest/pass', page: '/records',
      expectedRowIndexes: [0], expectedColumnIndexes: [0] }]
  };
}

function runSelfTest() {
  const check = (measure, options = {}) => assertMeasure(measure, { ...options, coverage: fixtureCoverage() });
  const positive = fixturePass();
  const unrelatedGroupOffset = fixturePass();
  unrelatedGroupOffset.tables[0].rows[0].operationCell.groups.push({
    selector: '.table-actions', present: true,
    buttons: [{ text: 'Audit', top: 52, visible: true }, { text: 'History', top: 52, visible: true }]
  });
  const wrapped = fixturePass();
  wrapped.tables[0].rows[0].operationCell.groups[0].buttons[1].top = 44;
  const missingTop = fixturePass();
  missingTop.tables[0].rows[0].operationCell.groups[0].buttons[1].top = null;
  const cellOverflow = fixturePass();
  cellOverflow.tables[0].rows[0].operationCell.scrollWidth = 230;
  const missingCell = fixturePass();
  missingCell.tables[0].rows[0].operationCell.present = false;
  const noOperationTable = fixturePass();
  noOperationTable.tables[0].hasOperationColumn = false;
  const invalidReason = fixturePass();
  invalidReason.tables[0].rows[0].operationCell.groups = [];
  invalidReason.tables[0].rows[0].operationCell.noActionsReason = 'selector-missed';
  const hugeHeight = fixturePass();
  hugeHeight.tables[0].rows[0].height = MAX_ROW_HEIGHT + 1;
  const missingCoverage = fixturePass();
  missingCoverage.coverage = fixtureCoverage();
  const missingColumnCoverage = fixturePass();
  const invalidCoverage = fixtureCoverage();
  invalidCoverage.expectedTables[0].expectedColumnIndexes = [];
  const inlineCoverageOnly = fixturePass();
  inlineCoverageOnly.coverage = fixtureCoverage();
  const results = {
    positive: check(positive),
    unrelatedGroupOffset: check(unrelatedGroupOffset),
    wrapped: check(wrapped),
    missingTop: check(missingTop),
    cellOverflow: check(cellOverflow),
    missingCell: check(missingCell),
    noOperationTable: check(noOperationTable),
    invalidReason: check(invalidReason),
    hugeHeight: check(hugeHeight, { checkRowHeight: true }),
    missingCoverage: assertMeasure(missingCoverage),
    missingColumnCoverage: assertMeasure(missingColumnCoverage, { coverage: invalidCoverage }),
    inlineCoverageOnly: assertMeasure(inlineCoverageOnly),
    invalidTolerance: check(positive, { heightTolerance: Number.NaN })
  };
  const ok = results.positive.ok
    && results.unrelatedGroupOffset.ok
    && !results.wrapped.ok && results.wrapped.failures.some(item => item.includes('换行'))
    && !results.missingTop.ok && results.missingTop.failures.some(item => item.includes('有限的 top'))
    && !results.cellOverflow.ok && results.cellOverflow.failures.some(item => item.includes('横向溢出'))
    && !results.missingCell.ok && results.missingCell.failures.some(item => item.includes('操作单元格'))
    && results.noOperationTable.status === 'NOT_APPLICABLE'
    && !results.invalidReason.ok && results.invalidReason.failures.some(item => item.includes('受控枚举'))
    && !results.hugeHeight.ok && results.hugeHeight.failures.some(item => item.includes('height'))
    && results.missingCoverage.status === 'INCONCLUSIVE'
    && !results.missingColumnCoverage.ok && results.missingColumnCoverage.failures.some(item => item.includes('expectedColumnIndexes'))
    && results.inlineCoverageOnly.status === 'INCONCLUSIVE'
    && !results.invalidTolerance.ok;
  console.log(JSON.stringify({ selftest: ok ? 'PASS' : 'FAIL', results }, null, 2));
  process.exit(ok ? 0 : 1);
}

function parseArgs(args) {
  const parsed = { checkRowHeight: false, expectPass: false, expectFail: false, tolerance: DEFAULT_TOLERANCE };
  let file = null;
  let coverageFile = null;
  let coverageFileSeen = false;
  let toleranceSeen = false;
  let checkRowHeightSeen = false;
  let expectPassSeen = false;
  let expectFailSeen = false;
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (value === '--selftest') {
      if (args.length !== 1) throw new Error('--selftest cannot be combined with other arguments');
      return { selftest: true };
    }
    if (value === '--check-row-height') {
      if (checkRowHeightSeen) throw new Error('--check-row-height may appear once');
      checkRowHeightSeen = true;
      parsed.checkRowHeight = true;
      continue;
    }
    if (value === '--expect-pass') {
      if (expectPassSeen) throw new Error('--expect-pass may appear once');
      expectPassSeen = true;
      parsed.expectPass = true;
      continue;
    }
    if (value === '--expect-fail') {
      if (expectFailSeen) throw new Error('--expect-fail may appear once');
      expectFailSeen = true;
      parsed.expectFail = true;
      continue;
    }
    if (value === '--height-tolerance') {
      if (toleranceSeen || index + 1 >= args.length) throw new Error('--height-tolerance requires one value and may appear once');
      toleranceSeen = true;
      parsed.tolerance = Number(args[++index]);
      continue;
    }
    if (value === '--coverage-file') {
      if (coverageFileSeen || index + 1 >= args.length || args[index + 1].startsWith('--')) {
        throw new Error('--coverage-file requires one path and may appear once');
      }
      coverageFileSeen = true;
      coverageFile = args[++index];
      continue;
    }
    if (value.startsWith('--')) throw new Error('unknown option: ' + value);
    if (file !== null) throw new Error('exactly one measure file is allowed');
    file = value;
  }
  if (!file) throw new Error('measure file is required');
  if (coverageFile && path.resolve(coverageFile) === path.resolve(file)) {
    throw new Error('measure and --coverage-file must be separate files');
  }
  if (parsed.expectPass && parsed.expectFail) throw new Error('--expect-pass and --expect-fail are mutually exclusive');
  if (toleranceSeen && (!Number.isFinite(parsed.tolerance) || parsed.tolerance < 0 || parsed.tolerance > MAX_TOLERANCE)) {
    throw new Error('--height-tolerance must be a finite number from 0 to ' + MAX_TOLERANCE);
  }
  return { ...parsed, file, coverageFile };
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (error) {
    console.error('USAGE_ERROR: ' + error.message);
    process.exitCode = 2;
    return;
  }
  if (args.selftest) { runSelfTest(); return; }
  let measure;
  try { measure = JSON.parse(fs.readFileSync(args.file, 'utf8')); }
  catch (error) {
    console.error('INPUT_ERROR: ' + error.message);
    process.exitCode = 2;
    return;
  }
  let coverage;
  if (args.coverageFile) {
    try { coverage = JSON.parse(fs.readFileSync(args.coverageFile, 'utf8')); }
    catch (error) {
      console.error('INPUT_ERROR: coverage manifest: ' + error.message);
      process.exitCode = 2;
      return;
    }
  }
  const result = assertMeasure(measure, {
    heightTolerance: args.tolerance, checkRowHeight: args.checkRowHeight, coverage
  });
  console.log(JSON.stringify({
    page: measure && measure.page || null,
    verdict: result.status,
    measuredRows: result.measuredRows || 0,
    measuredButtons: result.measuredButtons || 0,
    applicableTables: result.applicableTables || 0,
    failures: result.failures,
    notes: result.notes
  }, null, 2));
  if (args.expectFail) process.exitCode = result.status === 'FAIL' ? 0 : 1;
  else if (args.expectPass) process.exitCode = result.status === 'PASS' ? 0 : 1;
  else process.exitCode = result.status === 'FAIL' ? 1
    : (result.status === 'NOT_APPLICABLE' ? 3 : (result.status === 'INCONCLUSIVE' ? 4 : 0));
}

if (require.main === module) main();

module.exports = { assertMeasure, fixturePass, fixtureCoverage, runSelfTest, parseArgs };
