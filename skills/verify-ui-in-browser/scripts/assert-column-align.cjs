#!/usr/bin/env node
'use strict';

/**
 * Fail-closed table header, alignment, truncation and fixed-column assertions.
 * The measurement schema and browser collection guidance live in
 * references/table-layout-checklist.md.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  SCHEMA_VERSION,
  MAX_METRIC,
  MAX_ROW_HEIGHT,
  isRecord,
  finiteMetric,
  validateCoverageContract,
  compareCoverage,
  finishCoverage,
  median
} = require('./measurement-contract.cjs');

const DEFAULT_TOLERANCE = 2;
const DEFAULT_HEIGHT_TOLERANCE = 12;
const MAX_TOLERANCE = 64;
const FIXED_OVERLAP_TOLERANCE = 1;
const ALIGNMENTS = new Set(['left', 'right', 'center', 'start', 'end']);
const DIRECTIONS = new Set(['ltr', 'rtl']);
const ACCESS_MECHANISMS = new Set(['tooltip', 'disclosure']);

function normalizeText(value) {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
}

function physicalAlignment(alignment, direction) {
  if (alignment === 'left' || alignment === 'right' || alignment === 'center') return alignment;
  if (alignment === 'start') return direction === 'rtl' ? 'right' : 'left';
  if (alignment === 'end') return direction === 'rtl' ? 'left' : 'right';
  return null;
}

function logicalEdgeForPhysicalSide(side, direction) {
  if (side === 'left') return direction === 'rtl' ? 'end' : 'start';
  return direction === 'rtl' ? 'start' : 'end';
}

function validateRect(rect, label, failures) {
  if (!isRecord(rect)
    || !finiteMetric(rect.left, -MAX_METRIC)
    || !finiteMetric(rect.right, -MAX_METRIC)
    || !finiteMetric(rect.center, -MAX_METRIC)
    || rect.right < rect.left) {
    failures.push(label + ' 缺少完整且有限的 left/right/center 边界');
    return false;
  }
  const calculatedCenter = (rect.left + rect.right) / 2;
  if (Math.abs(rect.center - calculatedCenter) > 1) {
    failures.push(label + ' center 与 left/right 不一致');
    return false;
  }
  return true;
}

function validateFullTextAccess(column, label, failures) {
  if (column.thEllipsis !== true) return;
  const access = column.fullTextAccess;
  if (!isRecord(access)) {
    failures.push(label + ' 表头已省略，但缺少完整文本可达性量测');
    return;
  }
  if (!ACCESS_MECHANISMS.has(access.mechanism)
    || typeof access.text !== 'string' || access.text !== column.headerText
    || access.visible !== true
    || access.keyboardReachable !== true
    || access.touchReachable !== true
    || access.escDismissible !== true) {
    failures.push(label + ' 省略表头的全文提示必须内容完整，且可见、可键盘/触屏访问并支持 Esc 关闭');
  }
}

function validateFixedChecks(table, tableLabel, expectedSides, failures, notes) {
  if (!Array.isArray(table.fixedChecks)) {
    failures.push(tableLabel + ' fixedChecks 必须是数组，逐固定侧记录对应逻辑边界量测');
    return;
  }
  const expected = ['left', 'right'].filter(side => expectedSides[side]);
  if (table.emptyState === true) {
    if (table.fixedChecks.length !== 0) failures.push(tableLabel + ' 空态不应伪造固定内容遮挡量测');
    notes.push(tableLabel + ' 空态没有正文内容，固定列遮挡判据不适用');
    return;
  }
  if (table.fixedChecks.length !== expected.length) {
    failures.push(tableLabel + ' fixedChecks 数量必须与声明的固定物理侧数量一致');
  }

  const measuredSides = new Set();
  table.fixedChecks.forEach((check, index) => {
    const label = tableLabel + ' fixedChecks[' + index + ']';
    if (!isRecord(check)) {
      failures.push(label + ' 必须是对象');
      return;
    }
    if (!['left', 'right'].includes(check.physicalSide)) {
      failures.push(label + ' physicalSide 必须是 left 或 right');
      return;
    }
    if (measuredSides.has(check.physicalSide)) failures.push(label + ' physicalSide 重复');
    measuredSides.add(check.physicalSide);
    if (!expectedSides[check.physicalSide]) {
      failures.push(label + ' 测量了未声明的固定物理侧');
      return;
    }
    const expectedLogicalEdge = logicalEdgeForPhysicalSide(check.physicalSide, table.direction);
    if (check.logicalEdge !== expectedLogicalEdge) {
      failures.push(label + ' ' + check.physicalSide + ' 固定列在 ' + table.direction
        + ' 下必须检查逻辑' + (expectedLogicalEdge === 'start' ? '起点' : '终点'));
    }
    if (check.reachedLogicalEdge !== true) failures.push(label + ' 必须实测到对应逻辑边界');
    if (check.scrollModel !== table.scrollModel) failures.push(label + ' scrollModel 与表级滚动模型不一致');
    if (!finiteMetric(check.fixedEdge, -MAX_METRIC)) failures.push(label + ' fixedEdge 缺失或无效');
    if (!finiteMetric(check.contentEdge, -MAX_METRIC)) failures.push(label + ' contentEdge 缺失或无效');
    if (check.geometryBasis !== 'rendered-content') {
      failures.push(label + ' geometryBasis 必须为 rendered-content，不能使用单元格外框');
    }
    if (!Number.isSafeInteger(check.rowsMeasured) || check.rowsMeasured < 1) {
      failures.push(label + ' rowsMeasured 必须证明至少量测一行非固定内容');
    }
    if (check.physicalSide === 'left'
      && finiteMetric(check.fixedEdge, -MAX_METRIC)
      && finiteMetric(check.contentEdge, -MAX_METRIC)
      && check.contentEdge < check.fixedEdge - FIXED_OVERLAP_TOLERANCE) {
      failures.push(label + ' 左固定列遮挡：非固定内容左缘=' + check.contentEdge
        + 'px 越过固定区域右缘=' + check.fixedEdge + 'px');
    }
    if (check.physicalSide === 'right'
      && finiteMetric(check.fixedEdge, -MAX_METRIC)
      && finiteMetric(check.contentEdge, -MAX_METRIC)
      && check.contentEdge > check.fixedEdge + FIXED_OVERLAP_TOLERANCE) {
      failures.push(label + ' 右固定列遮挡：非固定内容右缘=' + check.contentEdge
        + 'px 越过固定区域左缘=' + check.fixedEdge + 'px');
    }
  });
  for (const side of expected) {
    if (!measuredSides.has(side)) failures.push(tableLabel + ' 缺少 ' + side + ' 固定列边界量测');
  }
}

function validateColumn(table, column, tableLabel, tableIsEmpty, tolerance, failures, notes) {
  if (!isRecord(column)) {
    failures.push(tableLabel + ' columns 含非对象项');
    return;
  }

  const columnLabel = tableLabel + ' 列[' + (Number.isSafeInteger(column.index) ? column.index : '?')
    + ']「' + (normalizeText(column.headerText) || '(无标题)') + '」';
  if (!Number.isSafeInteger(column.index) || column.index < 0) failures.push(columnLabel + ' index 缺失或无效');
  if (typeof column.thWrapped !== 'boolean') failures.push(columnLabel + ' 缺少 thWrapped 布尔量测');
  else if (column.thWrapped) failures.push(columnLabel + ' 表头换行');
  if (typeof column.thEllipsis !== 'boolean') failures.push(columnLabel + ' 缺少 thEllipsis 布尔量测');
  if (!['text', 'composite'].includes(column.headerKind)) failures.push(columnLabel + ' headerKind 必须为 text 或 composite');
  if (column.headerKind === 'composite'
    && (typeof column.headerReason !== 'string' || !column.headerReason.trim())) {
    failures.push(columnLabel + ' 复合表头必须记录不适用文字几何比较的原因');
  }
  if (column.headerKind === 'text' && !normalizeText(column.headerText)) {
    failures.push(columnLabel + ' 文本表头缺少完整 headerText');
  }
  let headerRectValid = false;
  if (column.headerKind === 'text') {
    headerRectValid = validateRect(column.headerRect, columnLabel + ' 表头文字', failures);
  }
  if (column.thEllipsis === true && column.headerKind !== 'text') {
    failures.push(columnLabel + ' 复合表头不能在缺少完整文本来源时声明省略');
  }

  const thAlignment = ALIGNMENTS.has(column.thAlign) ? column.thAlign : null;
  const tdAlignment = ALIGNMENTS.has(column.tdAlign) ? column.tdAlign : null;
  const thDirection = DIRECTIONS.has(column.thDirection) ? column.thDirection : null;
  const tdDirection = DIRECTIONS.has(column.tdDirection) ? column.tdDirection : null;
  if (!thAlignment) failures.push(columnLabel + ' thAlign 缺失或不支持');
  if (!thDirection) failures.push(columnLabel + ' thDirection 必须为 ltr 或 rtl');
  if (!tableIsEmpty && !tdAlignment) failures.push(columnLabel + ' tdAlign 缺失或不支持');
  if (!tableIsEmpty && !tdDirection) failures.push(columnLabel + ' tdDirection 必须为 ltr 或 rtl');
  if (!thAlignment || !thDirection || (!tableIsEmpty && (!tdAlignment || !tdDirection))) return;

  if (tableIsEmpty) {
    if (column.bodyKind !== 'not-applicable'
      || typeof column.bodyReason !== 'string' || !column.bodyReason.trim()) {
      failures.push(columnLabel + ' 空态下 bodyKind 必须为 not-applicable 并记录原因');
    }
  } else {
    const resolvedHeader = physicalAlignment(thAlignment, thDirection);
    const resolvedBody = physicalAlignment(tdAlignment, tdDirection);
    if (resolvedHeader !== resolvedBody) {
      failures.push(columnLabel + ' th/td 视觉对齐不一致：解析后 th=' + resolvedHeader + ', td=' + resolvedBody);
      return;
    }

    if (column.bodyKind === 'text') {
      const bodyRectValid = validateRect(column.bodyRect, columnLabel + ' 单元格文字', failures);
      if (headerRectValid && bodyRectValid) {
        const edge = resolvedHeader;
        const headerPosition = column.headerRect[edge];
        const bodyPosition = column.bodyRect[edge];
        const difference = Math.abs(headerPosition - bodyPosition);
        if (difference > tolerance) {
          failures.push(columnLabel + ' ' + edge + ' 错位：表头与单元格文字差 '
            + Math.round(difference) + 'px（> ' + tolerance + 'px）');
        }
      }
    } else if (column.bodyKind === 'actions') {
      const group = column.actionGroup;
      if (typeof table.actionGroupSelector !== 'string' || !table.actionGroupSelector.trim()) {
        failures.push(columnLabel + ' actions 列缺少表级 actionGroupSelector');
      }
      if (!isRecord(group)
        || group.selector !== table.actionGroupSelector
        || group.present !== true
        || !Number.isSafeInteger(group.visibleControls) || group.visibleControls < 1) {
        failures.push(columnLabel + ' 操作组选择器、存在状态或可见控件数量缺失');
      } else {
        if (!headerRectValid) {
          headerRectValid = validateRect(column.headerRect, columnLabel + ' 表头对齐边界', failures);
        }
        const actionRectValid = validateRect(group.rect, columnLabel + ' 操作组', failures);
        if (headerRectValid && actionRectValid) {
          const edge = resolvedHeader;
          const difference = Math.abs(column.headerRect[edge] - group.rect[edge]);
          if (difference > tolerance) {
            failures.push(columnLabel + ' 表头与操作组 ' + edge + ' 错位：差 '
              + Math.round(difference) + 'px（> ' + tolerance + 'px）');
          }
        }
      }
    } else if (column.bodyKind === 'composite') {
      if (typeof column.bodyReason !== 'string' || !column.bodyReason.trim()) {
        failures.push(columnLabel + ' 复合控件跳过像素位置比较时必须记录原因');
      } else {
        notes.push(columnLabel + ' 仅核对解析后的对齐方式：' + column.bodyReason.trim());
      }
    } else {
      failures.push(columnLabel + ' bodyKind 必须为 text、actions 或 composite');
    }

    if (column.headerKind === 'composite'
      && (typeof column.headerReason !== 'string' || !column.headerReason.trim())) {
      failures.push(columnLabel + ' 复合表头必须说明文字坐标不可比的原因');
    }
  }

  validateFullTextAccess(column, columnLabel, failures);
}

function assertTables(measure, options = {}) {
  const tolerance = options.tolerance === undefined ? DEFAULT_TOLERANCE : options.tolerance;
  const heightTolerance = options.heightTolerance === undefined ? DEFAULT_HEIGHT_TOLERANCE : options.heightTolerance;
  const failures = [];
  const notes = [];
  if (!isRecord(measure) || measure.schemaVersion !== SCHEMA_VERSION) {
    return { status: 'FAIL', ok: false, failures: ['量测契约无效：需要 schemaVersion=' + SCHEMA_VERSION], notes };
  }
  if (typeof measure.page !== 'string' || !measure.page.trim()) failures.push('缺少 page 来源');
  if (!finiteMetric(tolerance) || tolerance > MAX_TOLERANCE) {
    return { status: 'FAIL', ok: false, failures: ['tolerance 必须是 0 到 ' + MAX_TOLERANCE + ' 之间的有限数值'], notes };
  }
  if (!finiteMetric(heightTolerance) || heightTolerance > MAX_TOLERANCE) {
    return { status: 'FAIL', ok: false, failures: ['heightTolerance 必须是 0 到 ' + MAX_TOLERANCE + ' 之间的有限数值'], notes };
  }
  if (!Array.isArray(measure.tables)) {
    return { status: 'FAIL', ok: false, failures: ['tables 必须是数组'], notes };
  }
  const coverage = validateCoverageContract(options.coverage, failures, notes, measure);

  const tableIdentities = new Set();
  let applicableTables = 0;
  let measuredColumns = 0;
  let measuredRows = 0;
  measure.tables.forEach((table, tableIndex) => {
    const name = isRecord(table) && typeof table.name === 'string' && table.name.trim()
      ? table.name.trim() : 'table#' + tableIndex;
    const page = isRecord(table) && typeof table.page === 'string' ? table.page.trim() : '';
    const label = name + (page ? ' @ ' + page : '');
    if (!isRecord(table)) {
      failures.push('table#' + tableIndex + ' 量测项必须是对象');
      return;
    }
    if (!page) failures.push(label + ' 缺少 page 来源');
    const identity = page + '\0' + name;
    if (tableIdentities.has(identity)) failures.push(label + ' 表名与页面组合重复');
    tableIdentities.add(identity);
    if (typeof table.name !== 'string' || !table.name.trim()) failures.push(label + ' 缺少稳定表名');
    if (!['ltr', 'rtl'].includes(table.direction)) failures.push(label + ' direction 必须为 ltr 或 rtl');
    if (table.direction === 'ltr' && table.scrollModel !== 'ltr') failures.push(label + ' LTR scrollModel 必须为 ltr');
    if (table.direction === 'rtl'
      && !['rtl-negative', 'rtl-reverse', 'rtl-default'].includes(table.scrollModel)) {
      failures.push(label + ' RTL scrollModel 必须声明为 rtl-negative、rtl-reverse 或 rtl-default');
    }
    if (typeof table.emptyState !== 'boolean') failures.push(label + ' 必须明确 emptyState');
    if (typeof table.hasFixedColumns !== 'boolean') failures.push(label + ' 必须明确 hasFixedColumns');
    if (typeof table.fixedColumnDetected !== 'boolean') failures.push(label + ' 必须记录实际检测到的固定列状态');
    else if (typeof table.hasFixedColumns === 'boolean' && table.fixedColumnDetected !== table.hasFixedColumns) {
      failures.push(label + ' hasFixedColumns 与 DOM 检测结果不一致');
    }
    if (!finiteMetric(table.headerRowHeight, 1, MAX_ROW_HEIGHT)) failures.push(label + ' headerRowHeight 缺失或无效');
    if (!Array.isArray(table.rows)) failures.push(label + ' 缺少 rows 数组');
    if (!Array.isArray(table.columns) || table.columns.length === 0) {
      failures.push(label + ' columns 为空，无法证明表头量测覆盖');
      return;
    }
    compareCoverage(table, coverage.expectedByKey, failures, { requireRows: true, requireColumns: true });
    if (table.emptyState === true) {
      if (Array.isArray(table.rows) && table.rows.length !== 0) failures.push(label + ' emptyState=true 但 rows 非空');
      else notes.push(label + ' 空态：仅核验表头、全文提示和固定列存在性');
    } else if (table.emptyState === false) {
      if (!Array.isArray(table.rows) || table.rows.length === 0) failures.push(label + ' 有数据态必须提供 rows 量测');
    }

    const rowIndexes = new Set();
    if (Array.isArray(table.rows)) {
      table.rows.forEach((row, rowOffset) => {
        const rowLabel = label + ' row#' + (isRecord(row) && Number.isSafeInteger(row.rowIndex) ? row.rowIndex : rowOffset);
        if (!isRecord(row)) {
          failures.push(rowLabel + ' 量测项必须是对象');
          return;
        }
        if (!Number.isSafeInteger(row.rowIndex) || row.rowIndex < 0) failures.push(rowLabel + ' rowIndex 缺失或无效');
        else if (rowIndexes.has(row.rowIndex)) failures.push(rowLabel + ' rowIndex 重复');
        else rowIndexes.add(row.rowIndex);
        if (!finiteMetric(row.height, 1, MAX_ROW_HEIGHT)) failures.push(rowLabel + ' 行高缺失或无效');
        else measuredRows++;
      });
    }

    if (table.emptyState === false && Array.isArray(table.rows) && table.rows.length > 0
      && finiteMetric(table.headerRowHeight, 1, MAX_ROW_HEIGHT)) {
      const bodyMedian = median(table.rows.map(row => row && row.height));
      if (bodyMedian === null) failures.push(label + ' 没有可用于表头/正文高度比较的正文行高');
      else if (Math.abs(table.headerRowHeight - bodyMedian) > heightTolerance) {
        failures.push(label + ' headerRowHeight 与正文行高中位数差 '
          + Math.round(Math.abs(table.headerRowHeight - bodyMedian)) + 'px（> '
          + heightTolerance + 'px）');
      }
    }

    const columnIndexes = new Set();
    table.columns.forEach(column => {
      if (isRecord(column) && Number.isSafeInteger(column.index)) {
        if (columnIndexes.has(column.index)) failures.push(label + ' 列 index 重复：' + column.index);
        columnIndexes.add(column.index);
      }
      validateColumn(table, column, label, table.emptyState === true, tolerance, failures, notes);
      measuredColumns++;
    });

    const expectedSides = table.fixedSidesExpected;
    const detectedSides = table.fixedSidesDetected;
    const hasExpectedSides = isRecord(expectedSides)
      && typeof expectedSides.left === 'boolean' && typeof expectedSides.right === 'boolean';
    const hasDetectedSides = isRecord(detectedSides)
      && typeof detectedSides.left === 'boolean' && typeof detectedSides.right === 'boolean';
    if (!hasExpectedSides) failures.push(label + ' fixedSidesExpected 必须明确 left/right');
    if (!hasDetectedSides) failures.push(label + ' fixedSidesDetected 必须明确 left/right');
    if (hasExpectedSides && hasDetectedSides
      && (expectedSides.left !== detectedSides.left || expectedSides.right !== detectedSides.right)) {
      failures.push(label + ' fixedSidesExpected 与 fixedSidesDetected 不一致');
    }
    if (typeof table.hasFixedColumns === 'boolean' && hasExpectedSides
      && table.hasFixedColumns !== (expectedSides.left || expectedSides.right)) {
      failures.push(label + ' hasFixedColumns 与 fixedSidesExpected 不一致');
    }
    if (typeof table.fixedColumnDetected === 'boolean' && hasDetectedSides
      && table.fixedColumnDetected !== (detectedSides.left || detectedSides.right)) {
      failures.push(label + ' fixedColumnDetected 与 fixedSidesDetected 不一致');
    }
    if (hasExpectedSides) validateFixedChecks(table, label, expectedSides, failures, notes);
    applicableTables++;
  });

  finishCoverage(measure, coverage.expectedByKey, failures, { coverageState: coverage.state });
  const status = failures.length > 0 ? 'FAIL'
    : coverage.state === 'inconclusive' ? 'INCONCLUSIVE'
      : applicableTables === 0 ? 'NOT_APPLICABLE' : 'PASS';
  if (status === 'NOT_APPLICABLE') notes.push('没有可判定的数据表；此结果不计入表格布局覆盖率');
  return { status, ok: status === 'PASS', failures, notes, applicableTables, measuredColumns, measuredRows };
}

function fixturePass() {
  return {
    schemaVersion: SCHEMA_VERSION,
    page: '/records',
    tables: [{
      name: 'records', page: '/records', emptyState: false, headerRowHeight: 40,
      direction: 'ltr', scrollModel: 'ltr',
      actionGroupSelector: '.table-actions',
      rows: [
        { rowIndex: 0, height: 40 },
        { rowIndex: 1, height: 56 },
        { rowIndex: 2, height: 40 }
      ],
      hasFixedColumns: false, fixedColumnDetected: false,
      fixedSidesExpected: { left: false, right: false },
      fixedSidesDetected: { left: false, right: false },
      fixedChecks: [],
      columns: [
        {
          index: 0, headerText: 'ID', headerKind: 'text', thAlign: 'center', tdAlign: 'center',
          thDirection: 'ltr', tdDirection: 'ltr', thWrapped: false, thEllipsis: false,
          headerRect: { left: 50, right: 70, center: 60 }, bodyKind: 'text',
          bodyRect: { left: 51, right: 71, center: 61 }
        },
        {
          index: 1, headerText: 'Amount', headerKind: 'text', thAlign: 'right', tdAlign: 'right',
          thDirection: 'ltr', tdDirection: 'ltr', thWrapped: false, thEllipsis: false,
          headerRect: { left: 150, right: 200, center: 175 }, bodyKind: 'text',
          bodyRect: { left: 176, right: 201, center: 188.5 }
        },
        {
          index: 2, headerText: 'Name', headerKind: 'text', thAlign: 'left', tdAlign: 'left',
          thDirection: 'ltr', tdDirection: 'ltr', thWrapped: false, thEllipsis: false,
          headerRect: { left: 248, right: 280, center: 264 }, bodyKind: 'text',
          bodyRect: { left: 248, right: 310, center: 279 }
        },
        {
          index: 3, headerText: 'Action', headerKind: 'text', thAlign: 'start', tdAlign: 'left',
          thDirection: 'ltr', tdDirection: 'ltr', thWrapped: false, thEllipsis: false,
          headerRect: { left: 1332, right: 1380, center: 1356 }, bodyKind: 'actions',
          actionGroup: {
            selector: '.table-actions', present: true, visibleControls: 2,
            rect: { left: 1333, right: 1390, center: 1361.5 }
          }
        }
      ]
    }]
  };
}

function fixtureCoverage() {
  return {
    schemaVersion: SCHEMA_VERSION,
    status: 'complete',
    source: 'selftest route inventory',
    expectedTables: [{ name: 'records', page: '/records',
      expectedRowIndexes: [0, 1, 2], expectedColumnIndexes: [0, 1, 2, 3] }]
  };
}

function runSelfTest() {
  const check = (measure, options = {}) => assertTables(measure, { ...options, coverage: fixtureCoverage() });
  const positive = fixturePass();
  const cases = {};
  cases.positive = check(positive);

  const missingHeaders = fixturePass();
  missingHeaders.tables[0].headerRowHeight = null;
  missingHeaders.tables[0].columns[0].thAlign = null;
  cases.missingHeaderMetrics = check(missingHeaders);

  const invalidRect = fixturePass();
  invalidRect.tables[0].columns[0].bodyRect.center = Number.NaN;
  cases.invalidRect = check(invalidRect);

  const rtlLogicalAlignment = fixturePass();
  rtlLogicalAlignment.tables[0].columns[0].thAlign = 'start';
  rtlLogicalAlignment.tables[0].columns[0].tdAlign = 'right';
  rtlLogicalAlignment.tables[0].columns[0].thDirection = 'rtl';
  rtlLogicalAlignment.tables[0].columns[0].tdDirection = 'rtl';
  rtlLogicalAlignment.tables[0].columns[0].headerRect = { left: 30, right: 70, center: 50 };
  rtlLogicalAlignment.tables[0].columns[0].bodyRect = { left: 31, right: 71, center: 51 };
  cases.rtlLogicalAlignment = check(rtlLogicalAlignment);

  const rtlMismatch = fixturePass();
  rtlMismatch.tables[0].columns[0].thAlign = 'start';
  rtlMismatch.tables[0].columns[0].tdAlign = 'start';
  rtlMismatch.tables[0].columns[0].thDirection = 'rtl';
  rtlMismatch.tables[0].columns[0].tdDirection = 'ltr';
  cases.rtlMismatch = check(rtlMismatch);

  const fixedOverlap = fixturePass();
  Object.assign(fixedOverlap.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: false, right: true }, fixedSidesDetected: { left: false, right: true },
    fixedChecks: [{ physicalSide: 'right', logicalEdge: 'end', reachedLogicalEdge: true,
      scrollModel: 'ltr', fixedEdge: 1200, contentEdge: 1230,
      geometryBasis: 'rendered-content', rowsMeasured: 3 }]
  });
  cases.fixedOverlap = check(fixedOverlap);

  const fixedMissingScroll = fixturePass();
  Object.assign(fixedMissingScroll.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: false, right: true }, fixedSidesDetected: { left: false, right: true },
    fixedChecks: [{ physicalSide: 'right', logicalEdge: 'end', reachedLogicalEdge: false,
      scrollModel: 'ltr', fixedEdge: 1200, contentEdge: 1100,
      geometryBasis: 'rendered-content', rowsMeasured: 3 }]
  });
  cases.fixedMissingScroll = check(fixedMissingScroll);

  const fixedCellEdge = fixturePass();
  Object.assign(fixedCellEdge.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: false, right: true }, fixedSidesDetected: { left: false, right: true },
    fixedChecks: [{ physicalSide: 'right', logicalEdge: 'end', reachedLogicalEdge: true,
      scrollModel: 'ltr', fixedEdge: 1200, contentEdge: 1100,
      geometryBasis: 'td-border-box', rowsMeasured: 3 }]
  });
  cases.fixedCellEdge = check(fixedCellEdge);

  const fixedLeftPass = fixturePass();
  Object.assign(fixedLeftPass.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: true, right: false }, fixedSidesDetected: { left: true, right: false },
    fixedChecks: [{ physicalSide: 'left', logicalEdge: 'start', reachedLogicalEdge: true,
      scrollModel: 'ltr', fixedEdge: 220, contentEdge: 221,
      geometryBasis: 'rendered-content', rowsMeasured: 3 }]
  });
  cases.fixedLeftPass = check(fixedLeftPass);

  const fixedLeftOverlap = fixturePass();
  Object.assign(fixedLeftOverlap.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: true, right: false }, fixedSidesDetected: { left: true, right: false },
    fixedChecks: [{ physicalSide: 'left', logicalEdge: 'start', reachedLogicalEdge: true,
      scrollModel: 'ltr', fixedEdge: 220, contentEdge: 180,
      geometryBasis: 'rendered-content', rowsMeasured: 3 }]
  });
  cases.fixedLeftOverlap = check(fixedLeftOverlap);

  const fixedRtlPass = fixturePass();
  fixedRtlPass.tables[0].direction = 'rtl';
  fixedRtlPass.tables[0].scrollModel = 'rtl-negative';
  Object.assign(fixedRtlPass.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: false, right: true }, fixedSidesDetected: { left: false, right: true },
    fixedChecks: [{ physicalSide: 'right', logicalEdge: 'start', reachedLogicalEdge: true,
      scrollModel: 'rtl-negative', fixedEdge: 1200, contentEdge: 1199,
      geometryBasis: 'rendered-content', rowsMeasured: 3 }]
  });
  cases.fixedRtlPass = check(fixedRtlPass);

  const fixedRtlLeftPass = fixturePass();
  fixedRtlLeftPass.tables[0].direction = 'rtl';
  fixedRtlLeftPass.tables[0].scrollModel = 'rtl-reverse';
  Object.assign(fixedRtlLeftPass.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: true, right: false }, fixedSidesDetected: { left: true, right: false },
    fixedChecks: [{ physicalSide: 'left', logicalEdge: 'end', reachedLogicalEdge: true,
      scrollModel: 'rtl-reverse', fixedEdge: 220, contentEdge: 221,
      geometryBasis: 'rendered-content', rowsMeasured: 3 }]
  });
  cases.fixedRtlLeftPass = check(fixedRtlLeftPass);

  const fixedDualSidesPass = fixturePass();
  Object.assign(fixedDualSidesPass.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: true, right: true }, fixedSidesDetected: { left: true, right: true },
    fixedChecks: [
      { physicalSide: 'left', logicalEdge: 'start', reachedLogicalEdge: true,
        scrollModel: 'ltr', fixedEdge: 220, contentEdge: 221,
        geometryBasis: 'rendered-content', rowsMeasured: 3 },
      { physicalSide: 'right', logicalEdge: 'end', reachedLogicalEdge: true,
        scrollModel: 'ltr', fixedEdge: 1200, contentEdge: 1199,
        geometryBasis: 'rendered-content', rowsMeasured: 3 }
    ]
  });
  cases.fixedDualSidesPass = check(fixedDualSidesPass);

  const fixedDualSidesSameSnapshot = fixturePass();
  Object.assign(fixedDualSidesSameSnapshot.tables[0], {
    hasFixedColumns: true, fixedColumnDetected: true,
    fixedSidesExpected: { left: true, right: true }, fixedSidesDetected: { left: true, right: true },
    fixedChecks: [
      { physicalSide: 'left', logicalEdge: 'start', reachedLogicalEdge: true,
        scrollModel: 'ltr', fixedEdge: 220, contentEdge: 221,
        geometryBasis: 'rendered-content', rowsMeasured: 3 },
      { physicalSide: 'right', logicalEdge: 'start', reachedLogicalEdge: true,
        scrollModel: 'ltr', fixedEdge: 1200, contentEdge: 1199,
        geometryBasis: 'rendered-content', rowsMeasured: 3 }
    ]
  });
  cases.fixedDualSidesSameSnapshot = check(fixedDualSidesSameSnapshot);

  const missingEllipsisAccess = fixturePass();
  Object.assign(missingEllipsisAccess.tables[0].columns[2], {
    thEllipsis: true,
    fullTextAccess: {
      mechanism: 'tooltip', text: 'Different full label', visible: true,
      keyboardReachable: true, touchReachable: true, escDismissible: true
    }
  });
  cases.missingEllipsisAccess = check(missingEllipsisAccess);

  const incompleteTooltip = fixturePass();
  Object.assign(incompleteTooltip.tables[0].columns[2], {
    thEllipsis: true,
    fullTextAccess: {
      mechanism: 'tooltip', text: 'Name', visible: true,
      keyboardReachable: false, touchReachable: false, escDismissible: false
    }
  });
  cases.incompleteTooltip = check(incompleteTooltip);

  const longTextRows = fixturePass();
  longTextRows.tables[0].rows[1].height = 120;
  cases.longTextRows = check(longTextRows);

  const emptyState = fixturePass();
  emptyState.tables[0].emptyState = true;
  emptyState.tables[0].rows = [];
  const emptyStateCoverage = fixtureCoverage();
  emptyStateCoverage.expectedTables[0].expectedRowIndexes = [];
  emptyState.tables[0].columns.forEach(column => {
    column.bodyKind = 'not-applicable';
    column.bodyReason = 'empty state has no data cell';
    delete column.bodyRect;
    delete column.actionGroup;
    delete column.tdAlign;
    delete column.tdDirection;
  });
  cases.emptyState = assertTables(emptyState, { coverage: emptyStateCoverage });

  const noTables = assertTables({ schemaVersion: SCHEMA_VERSION, page: '/empty', tables: [] }, {
    coverage: { schemaVersion: SCHEMA_VERSION, status: 'complete', source: 'selftest route inventory', expectedTables: [] }
  });
  const missingCoverage = assertTables({ schemaVersion: SCHEMA_VERSION, page: '/records', tables: [fixturePass().tables[0]] });
  const headerHeightMismatch = fixturePass();
  headerHeightMismatch.tables[0].headerRowHeight = 120;
  cases.headerHeightMismatch = check(headerHeightMismatch);
  const inlineCoverageOnly = fixturePass();
  inlineCoverageOnly.coverage = fixtureCoverage();
  const invalidTolerance = check(positive, { tolerance: Number.NaN });

  const failed = (key, pattern) => cases[key].status === 'FAIL'
    && cases[key].failures.some(message => pattern.test(message));
  let ok = cases.positive.status === 'PASS'
    && cases.rtlLogicalAlignment.status === 'PASS'
    && cases.fixedLeftPass.status === 'PASS'
    && cases.fixedRtlPass.status === 'PASS'
    && cases.fixedRtlLeftPass.status === 'PASS'
    && cases.fixedDualSidesPass.status === 'PASS'
    && cases.longTextRows.status === 'PASS'
    && cases.emptyState.status === 'PASS'
    && noTables.status === 'NOT_APPLICABLE'
    && missingCoverage.status === 'INCONCLUSIVE'
    && assertTables(inlineCoverageOnly).status === 'INCONCLUSIVE'
    && invalidTolerance.status === 'FAIL'
    && failed('missingHeaderMetrics', /headerRowHeight|thAlign/)
    && failed('invalidRect', /center/)
    && failed('rtlMismatch', /视觉对齐不一致/)
    && failed('fixedOverlap', /固定列遮挡/)
    && failed('fixedMissingScroll', /实测到对应逻辑边界/)
    && failed('fixedCellEdge', /单元格外框/)
    && failed('fixedLeftOverlap', /左固定列遮挡/)
    && failed('fixedDualSidesSameSnapshot', /必须检查逻辑终点/)
    && failed('headerHeightMismatch', /headerRowHeight 与正文行高中位数/)
    && failed('missingEllipsisAccess', /全文提示/)
    && failed('incompleteTooltip', /可键盘\/触屏访问/);

  let cliArgs;
  try {
    parseArgs(['measure.json', '--expect-pass', '--expect-fail']);
    cliArgs = false;
  } catch {
    cliArgs = true;
  }
  let invalidCliTolerance;
  try {
    parseArgs(['measure.json', '--tolerance', 'NaN']);
    invalidCliTolerance = false;
  } catch {
    invalidCliTolerance = true;
  }
  let invalidCliHeightTolerance;
  try {
    parseArgs(['measure.json', '--height-tolerance', 'NaN']);
    invalidCliHeightTolerance = false;
  } catch {
    invalidCliHeightTolerance = true;
  }
  let duplicateCoverageFile;
  try {
    parseArgs(['measure.json', '--coverage-file', 'coverage.json', '--coverage-file', 'other.json']);
    duplicateCoverageFile = false;
  } catch {
    duplicateCoverageFile = true;
  }
  let sameMeasurementFile;
  try {
    parseArgs(['measure.json', '--coverage-file', 'measure.json']);
    sameMeasurementFile = false;
  } catch {
    sameMeasurementFile = true;
  }
  ok = ok && cliArgs && invalidCliTolerance && invalidCliHeightTolerance
    && duplicateCoverageFile && sameMeasurementFile;
  console.log(JSON.stringify({
    selftest: ok ? 'PASS' : 'FAIL',
    cases,
    noTables,
    invalidTolerance: { status: invalidTolerance.status, failures: invalidTolerance.failures },
    cliArgs: { mutuallyExclusiveExpectationsRejected: cliArgs,
      nonFiniteToleranceRejected: invalidCliTolerance, nonFiniteHeightToleranceRejected: invalidCliHeightTolerance,
      duplicateCoverageFileRejected: duplicateCoverageFile, sameMeasurementFileRejected: sameMeasurementFile }
  }, null, 2));
  process.exit(ok ? 0 : 1);
}

function parseArgs(args) {
  const parsed = { expectPass: false, expectFail: false, tolerance: DEFAULT_TOLERANCE, heightTolerance: DEFAULT_HEIGHT_TOLERANCE };
  let file = null;
  let coverageFile = null;
  let coverageFileSeen = false;
  let toleranceSeen = false;
  let heightToleranceSeen = false;
  let expectPassSeen = false;
  let expectFailSeen = false;
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (value === '--selftest') {
      if (args.length !== 1) throw new Error('--selftest cannot be combined with other arguments');
      return { selftest: true };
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
    if (value === '--tolerance') {
      if (toleranceSeen || index + 1 >= args.length) throw new Error('--tolerance requires one value and may appear once');
      toleranceSeen = true;
      parsed.tolerance = Number(args[++index]);
      if (!Number.isFinite(parsed.tolerance) || parsed.tolerance < 0 || parsed.tolerance > MAX_TOLERANCE) {
        throw new Error('--tolerance must be a finite number from 0 to ' + MAX_TOLERANCE);
      }
      continue;
    }
    if (value === '--height-tolerance') {
      if (heightToleranceSeen || index + 1 >= args.length) throw new Error('--height-tolerance requires one value and may appear once');
      heightToleranceSeen = true;
      parsed.heightTolerance = Number(args[++index]);
      if (!Number.isFinite(parsed.heightTolerance) || parsed.heightTolerance < 0 || parsed.heightTolerance > MAX_TOLERANCE) {
        throw new Error('--height-tolerance must be a finite number from 0 to ' + MAX_TOLERANCE);
      }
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
  if (parsed.expectPass && parsed.expectFail) throw new Error('--expect-pass and --expect-fail are mutually exclusive');
  if (coverageFile && path.resolve(coverageFile) === path.resolve(file)) {
    throw new Error('measure and --coverage-file must be separate files');
  }
  return { ...parsed, file, coverageFile };
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error('USAGE_ERROR: ' + error.message);
    process.exitCode = 2;
    return;
  }
  if (args.selftest) {
    runSelfTest();
    return;
  }

  let measure;
  try {
    measure = JSON.parse(fs.readFileSync(args.file, 'utf8'));
  } catch (error) {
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
  const result = assertTables(measure, { tolerance: args.tolerance, heightTolerance: args.heightTolerance, coverage });
  console.log(JSON.stringify({
    page: measure && measure.page || null,
    verdict: result.status,
    applicableTables: result.applicableTables || 0,
    measuredColumns: result.measuredColumns || 0,
    measuredRows: result.measuredRows || 0,
    failures: result.failures,
    notes: result.notes
  }, null, 2));
  if (args.expectFail) process.exitCode = result.status === 'FAIL' ? 0 : 1;
  else if (args.expectPass) process.exitCode = result.status === 'PASS' ? 0 : 1;
  else process.exitCode = result.status === 'FAIL' ? 1
    : (result.status === 'NOT_APPLICABLE' ? 3 : (result.status === 'INCONCLUSIVE' ? 4 : 0));
}

if (require.main === module) main();

module.exports = { assertTables, fixturePass, fixtureCoverage, runSelfTest, parseArgs };
