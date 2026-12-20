'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { resolvePlugin, verifyPlugin } = require('./check-plugin.js');
const { zipContents } = require('../scripts/pack-folder.js');
const checker = path.join(__dirname, 'check-plugin.js');

test('plugin tags use the explicit domain version, including hyphenated names', () => {
  const entry = { name: 'qo-game-design', version: '2.10.0' };
  const domains = { plugins: [entry] };
  assert.deepEqual(resolvePlugin({ plugin: entry.name }, domains), entry);
  assert.deepEqual(resolvePlugin({ tag: 'plugin-qo-game-design-v2.10.0' }, domains), entry);
  assert.throws(() => resolvePlugin({ tag: 'plugin-qo-game-design-v2.1.0' }, domains), /differs/);
  for (const version of [undefined, '01.1.1', '1.0.0-beta']) {
    const invalid = { plugins: [{ ...entry, version }] };
    assert.throws(() => resolvePlugin({ plugin: entry.name }, invalid), /explicit/);
  }
});

test('ambiguous or malformed selectors fail before building', () => {
  for (const input of [{}, { plugin: 'qo-java', tag: 'plugin-qo-api-v1.2.3' },
    { plugin: 'qo-api,qo-java' }, { plugin: 'qo-api\nother=bad' }, { plugin: 'qo-api/..' },
    { plugin: 'qo-nonexistent' }, { tag: 'v1.2.3' }, { tag: 'plugin-qo-api-v1.2.3-extra' }]) {
    assert.throws(() => resolvePlugin(input));
  }
  const result = spawnSync(process.execPath, [checker, '--plugin=qo-api', '--plugin=qo-java'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Duplicate option/);
});

function build(t, selector) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-single-plugin-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const out = path.join(temp, 'plugin output');
  const result = spawnSync(process.execPath, [checker, selector, '--out', out], {
    cwd: temp, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr);
  return { out, stdout: result.stdout.trim() };
}

test('manual builds stage only the chosen ZIP and its portable checksum', t => {
  const target = resolvePlugin({ plugin: 'qo-api' });
  const { out, stdout } = build(t, '--plugin=qo-api');
  const zip = path.join(out, 'zips', 'qo-api.zip');
  assert.deepEqual(fs.readdirSync(path.dirname(zip)).sort(), ['qo-api.zip', 'qo-api.zip.sha256']);
  const digest = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  assert.equal(fs.readFileSync(zip + '.sha256', 'utf8'), digest + '  qo-api.zip\n');
  assert.equal(stdout, 'plugin=qo-api\nversion=' + target.version + '\nsha256=' + digest);
});

test('tagged ZIP tampering fails even with a new checksum', t => {
  const target = resolvePlugin({ plugin: 'qo-api' });
  const { out } = build(t, '--tag=plugin-qo-api-v' + target.version);
  const zip = path.join(out, 'zips', 'qo-api.zip');
  fs.unlinkSync(zip + '.sha256');
  const source = path.join(out, 'marketplace/plugins/qo-api');
  fs.appendFileSync(path.join(source, 'README.md'), 'changed');
  const bytes = zipContents(source);
  fs.writeFileSync(zip, bytes);
  assert.throws(() => verifyPlugin(out, target), /checksum mismatch/);
  const changed = createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(path.join(out, 'SHA256SUMS'), changed + '  zips/qo-api.zip\n');
  assert.throws(() => verifyPlugin(out, target), /content mismatch: README.md/);
});
