'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const checker = path.join(__dirname, 'assert-control-placement.cjs');

function run(overrides = {}, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-control-placement-'));
  try {
    const file = path.join(dir, 'measure.json');
    fs.writeFileSync(file, JSON.stringify({
    page: '/settings',
    viewport: '1280x800',
    checks: [{
      name: 'save',
      control: { top: 40, bottom: 60 },
      row: { top: 32, bottom: 68 },
      siblings: [],
      neighbors: [{ top: 70, bottom: 100 }],
      ...overrides
    }]
    }));
    const result = spawnSync(process.execPath, [checker, file, '--json', ...args], { encoding: 'utf8' });
    assert.equal(result.error, undefined, result.error?.message);
    return { ...result, report: JSON.parse(result.stdout) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('standalone control requires a measured adjacent block', () => {
  const result = run({ neighbors: [] });
  assert.equal(result.status, 1);
  assert.equal(result.report.allPass, false);
  assert.ok(result.report.results[0].issues.includes('NEIGHBOR_MEASUREMENT_MISSING'));
});

test('a negative control needs a measured placement defect, not an invalid rectangle or absent evidence', () => {
  assert.equal(run({ control: {} }, '--expect-fail').status, 2);
  assert.equal(run({ neighbors: [] }, '--expect-fail').status, 2);
  assert.equal(run({ row: { top: 40, bottom: 62 } }, '--expect-fail').status, 0);
  assert.equal(run({}, '--expect-fail').status, 1);
});

test('sibling and neighbor measurement arrays are required and validated', () => {
  for (const [field, value, issue] of [
    ['siblings', undefined, 'INVALID_SIBLING_MEASUREMENTS'],
    ['neighbors', undefined, 'INVALID_NEIGHBOR_MEASUREMENTS'],
    ['siblings', [{ top: 50 }], 'INVALID_SIBLING_RECT'],
    ['neighbors', [{ top: 70 }], 'INVALID_NEIGHBOR_RECT']
  ]) {
    const result = run({ [field]: value });
    assert.equal(result.status, 1, `${field}=${JSON.stringify(value)}`);
    assert.equal(result.report.allPass, false, `${field}=${JSON.stringify(value)}`);
    assert.ok(result.report.results[0].issues.includes(issue), `${field}=${JSON.stringify(value)}`);
  }
});

test('same-row controls may omit a neighbor rectangle but still declare both arrays', () => {
  const result = run({
    siblings: [{ top: 34, bottom: 66 }],
    neighbors: []
  });
  assert.equal(result.status, 0);
  assert.equal(result.report.allPass, true);
});
