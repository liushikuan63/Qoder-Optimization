'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createNonSystemTemp } = require('./helpers/non-system-temp.cjs');

// Windows path/permission cases need an adapter on Linux; the final test also
// allocates, writes and cleans a real directory with the host's actual identity.
function windowsFixture(options = {}) {
  const created = [], removed = [];
  const aliases = options.aliases || {};
  const linked = new Set(options.linked || []);
  const normalize = value => path.win32.resolve(value).toLowerCase();
  const fake = {
    lstatSync(file) {
      const name = normalize(file);
      if ((options.missing || []).some(value => normalize(value) === name)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return { isDirectory: () => true, isSymbolicLink: () => linked.has(name) };
    },
    realpathSync(file) { return aliases[normalize(file)] || path.win32.resolve(file); },
    mkdtempSync(prefix) {
      if ((options.denied || []).some(value => normalize(path.win32.dirname(prefix)) === normalize(value))) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      const directory = prefix + '123456'; created.push(directory); return directory;
    },
    writeFileSync() { if (options.writeDenied) throw Object.assign(new Error('cannot write'), { code: 'EACCES' }); },
    unlinkSync() {},
    rmSync(file) { removed.push(file); },
  };
  return {
    created, removed,
    run(extra = {}) { return createNonSystemTemp({ platform: 'win32', env: { SystemDrive: 'C:' }, tempRoot: 'C:/Temp', source: 'E:/checkout/project', fsImpl: fake, ...extra }); },
  };
}

test('system-drive TEMP falls back to a writable source volume without changing environment', () => {
  const f = windowsFixture(), env = { SystemDrive: 'C:', TEMP: 'C:/Temp' };
  const result = f.run({ env });
  assert.match(result.base, /^E:\\maintenance-cua-test-/);
  assert.deepEqual(env, { SystemDrive: 'C:', TEMP: 'C:/Temp' });
  assert.equal(f.created.length, 1);
});

test('a usable host TEMP is preferred and an explicit test root overrides it', () => {
  assert.match(windowsFixture().run({ tempRoot: 'D:/Temp' }).base, /^D:\\Temp\\maintenance-cua-test-/);
  const result = windowsFixture().run({ tempRoot: 'D:/Temp', env: { SystemDrive: 'C:', QODER_MAINTENANCE_TEST_TEMP: 'F:/test root' } });
  assert.match(result.base, /^F:\\test root\\maintenance-cua-test-/);
});

test('RUNNER_TEMP can supply the writable volume when TEMP and checkout are on the system drive', () => {
  const result = windowsFixture().run({ source: 'C:/checkout', env: { SystemDrive: 'C:', RUNNER_TEMP: 'D:/runner-temp' } });
  assert.match(result.base, /^D:\\runner-temp\\maintenance-cua-test-/);
});

for (const candidate of ['C:/Temp', 'c:/Temp', '\\\\server\\share\\temp', '//server/share/temp', '\\\\?\\D:\\Temp', 'relative-temp', 'D:relative', '']) {
  test('invalid explicit root is reported without silently using another volume: ' + JSON.stringify(candidate), () => {
    const f = windowsFixture();
    const result = f.run({ env: { SystemDrive: 'C:', QODER_MAINTENANCE_TEST_TEMP: candidate } });
    assert.equal(result.base, null);
    assert.ok(result.reason.length > 0);
    assert.deepEqual(f.created, []);
  });
}

test('inaccessible candidate falls back, but unavailable candidates give an explicit skip reason', () => {
  const f = windowsFixture({ denied: ['D:/Temp', 'E:/'] });
  const unavailable = f.run({ tempRoot: 'D:/Temp' });
  assert.equal(unavailable.base, null);
  assert.match(unavailable.reason, /EACCES/);
  const available = windowsFixture({ denied: ['D:/Temp'] }).run({ tempRoot: 'D:/Temp' });
  assert.match(available.base, /^E:\\maintenance-cua-test-/);
});

test('junctions in the candidate or an ancestor are rejected before allocation', () => {
  for (const linked of [['d:\\linked'], ['d:\\linked\\temp']]) {
    const f = windowsFixture({ linked });
    const result = f.run({ env: { SystemDrive: 'C:', QODER_MAINTENANCE_TEST_TEMP: 'D:/linked/temp' } });
    assert.equal(result.base, null);
    assert.match(result.reason, /link|junction/i);
    assert.deepEqual(f.created, []);
  }
});

test('physical system-drive and UNC targets are rejected even if the logical path looks local', () => {
  for (const real of ['C:/actual', '\\\\server\\share\\actual']) {
    const f = windowsFixture({ aliases: { 'd:\\temp': real } });
    const result = f.run({ env: { SystemDrive: 'C:', QODER_MAINTENANCE_TEST_TEMP: 'D:/Temp' } });
    assert.equal(result.base, null);
    assert.deepEqual(f.created, []);
  }
});

test('failed write probe removes its own allocation and does not claim a writable root', () => {
  const f = windowsFixture({ writeDenied: true });
  const result = f.run({ env: { SystemDrive: 'C:', QODER_MAINTENANCE_TEST_TEMP: 'D:/Temp' } });
  assert.equal(result.base, null);
  assert.deepEqual(f.removed, f.created);
});

test('host allocation uses actual filesystem paths, writes successfully and rejects a real directory link', t => {
  const source = path.resolve(__dirname, '..');
  const result = createNonSystemTemp({ source });
  if (!result.base) { t.skip(result.reason); return; }
  const base = result.base;
  t.after(() => { assert.match(path.basename(base), /^maintenance-cua-test-/); fs.rmSync(base, { recursive: true, force: true }); });
  const marker = path.join(base, 'marker');
  fs.writeFileSync(marker, 'isolated actual filesystem');
  assert.equal(fs.readFileSync(marker, 'utf8'), 'isolated actual filesystem');
  const link = path.join(base, 'directory-link');
  try { fs.symlinkSync(base, link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) { t.skip('Directory link creation is unavailable: ' + error.code); return; }
    throw error;
  }
  const linked = createNonSystemTemp({ source, env: { ...process.env, QODER_MAINTENANCE_TEST_TEMP: link } });
  assert.equal(linked.base, null);
  assert.match(linked.reason, /link|junction/i);
  assert.equal(fs.readdirSync(base).some(file => file.startsWith('maintenance-cua-test-')), false);
});
