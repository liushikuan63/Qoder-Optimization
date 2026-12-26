'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const inset = require('./harness-inset-probe.cjs');
const layoutProbe = require('./harness-layout-probe.cjs');

function check(script, measure, expected, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-layout-'));
  try {
    const file = path.join(dir, 'measure.json');
    fs.writeFileSync(file, JSON.stringify(measure));
    const cli = path.join(__dirname, 'assert-' + script + '.cjs');
    const result = spawnSync(process.execPath, [cli, file, ...args], { encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    if (expected === 1) assert.match(result.stdout + result.stderr, /FAIL/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const viewport = { width: 1366, height: 768 };
const layout = { viewport, tableHeight: 300, panelHeight: 240, pagerBottom: 752, pageFillBottom: 768, hOverflowPx: 0 };
const short = {
  viewport,
  page: { clientWidth: 1366, scrollWidth: 1366, clientHeight: 768, scrollHeight: 768 },
  keyControls: [{ name: 'Save', top: 728, bottom: 768 }]
};
const route = { rt: '/x', tn: 2, tx: { L: 15, R: 15, T: 10, B: 8 }, bh: [] };

test('layout requires actual samples, viewport and scroll measurements, including for old field names', () => {
  check('layout-collapse', JSON.stringify([layout]), 0);
  check('layout-collapse', [], 1);
  for (const change of [
    { viewport: { height: 768 } }, { tableHeight: '300' }, { pagerBottom: '752' },
    { hOverflowPx: -2 }, { hOverflowUnusable: 'hidden' }, { unstable: true },
    { errorToastCount: 1, alertCount: -1 }, { paneIsAncestor: true, panelHeight: null }
  ]) check('layout-collapse', [layout, { ...layout, ...change }], 1);
});

test('short screens require a positive viewport, valid page metrics and visible controls', () => {
  check('shortscreen', short, 0);
  check('shortscreen', { page: {}, viewport: {}, keyControls: [{}] }, 1);
  for (const change of [
    { viewport: { ...viewport, width: 0 } }, { page: { ...short.page, scrollWidth: null } },
    { keyControls: [{}] }, { keyControls: [{ top: 0, bottom: 0 }] },
    { keyControls: [{ top: 0, bottom: 30, visible: false }] }, { keyControls: [null] }
  ]) check('shortscreen', { ...short, ...change }, 1);
});

test('a legitimate vertical overflow requires a nonempty explanation', () => {
  const sample = { ...short, page: { ...short.page, scrollHeight: 800 } };
  check('shortscreen', { ...sample, legitOverflow: 'Stacked mobile form' }, 0);
  for (const legitOverflow of [false, true, '   ', 1]) check('shortscreen', { ...sample, legitOverflow }, 1);
});

test('block inset is an inclusive failure threshold, including zero and custom probe thresholds', () => {
  const sample = { ...route, bn: 1, bx: { L: 3, R: 8 } };
  check('edge-gutter', sample, 0, '--expect', '/x');
  check('edge-gutter', sample, 1, '--expect', '/x', '--block-inset', '8');
  check('edge-gutter', sample, 1, '--expect', '/x', '--block-inset', '3');
  check('edge-gutter', { ...sample, bx: { L: 8, R: 1 } }, 1, '--expect', '/x');
  check('edge-gutter', { ...sample, bx: { L: 8, R: 1 }, bh: ['card R1'] }, 0, '--expect', '/x', '--block-inset', '0');
  check('edge-gutter', { ...sample, bx: { L: 8, R: 0 } }, 1, '--expect', '/x', '--block-inset', '0');
  check('edge-gutter', { ...sample, blockInset: 8, bh: ['card L3'] }, 0, '--expect', '/x');
});

test('legacy block hits support the default threshold, missing new geometry cannot pass', () => {
  check('edge-gutter', JSON.stringify({ routes: [route] }), 0, '--expect', '/x');
  check('edge-gutter', [{ ...route, bh: ['card R0'] }], 1, '--expect', '/x');
  check('edge-gutter', route, 1, '--expect', '/x', '--block-inset', '8');
  check('edge-gutter', { ...route, bn: 0, bx: { L: null, R: null } }, 0, '--expect', '/x');
  for (const change of [{ bn: 2 }, { tn: -1 }, { bh: undefined }, { tx: { ...route.tx, L: null } }]) {
    check('edge-gutter', { ...route, ...change }, 1, '--no-coverage', '--min-x', '0');
  }
});

test('layout threshold typos and nonfinite or inverted limits are usage errors', () => {
  check('layout-collapse', layout, 2, '--overflow-wide', 'Infinity');
  check('layout-collapse', layout, 2, '--gap-min', '22');
  check('edge-gutter', route, 2, '--no-coverage', '--block--inset', '8');
  check('edge-gutter', route, 2, '--no-coverage', '--block-inset', '-1');
});

test('browser probe sources validate measurement parameters before serialization', () => {
  const options = { base: 'http://localhost', vw: 800, vh: 600, rt: '/x', routes: ['/x'] };
  for (const probe of [layoutProbe, inset]) {
    assert.throws(() => probe.probeSource({ ...options, vw: -1 }));
    assert.throws(() => probe.probeSource({ ...options, vh: Infinity }));
  }
  assert.throws(() => inset.probeSource({ ...options, blockInset: -1 }));
  assert.throws(() => inset.probeSource({ ...options, routes: '/x' }));
});

test('serialized probes time out and remove only the iframe they own', async () => {
  const options = { base: 'http://localhost', vw: 800, vh: 600, rt: '/x', routes: ['/x'], loadTimeout: 5 };
  let foreignRemoved = false;
  let removed = 0;
  const document = {
    getElementById: () => ({ remove() { foreignRemoved = true; } }),
    createElement: () => ({ style: {}, remove() { removed++; } }),
    body: { appendChild() {} }
  };
  for (const probe of [layoutProbe, inset]) {
    const execute = vm.runInNewContext(probe.probeSource(options), { document, setTimeout, clearTimeout });
    const data = JSON.parse(await execute());
    assert.equal((data.routes?.[0] || data).timeout, true);
  }
  assert.equal(foreignRemoved, false);
  assert.equal(removed, 2);
});
