'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scriptsInCommand, findMissingHookTargets, inspectHookTargets } = require('./hook-targets.cjs');

function fixture(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-hook-targets-'));
  try { return fn(root); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('extracts quoted and absolute script targets', () => {
  assert.deepStrictEqual(
    scriptsInCommand('"C:/node/node.exe" "C:/Users/user/.qoder/scripts/rules-reminder.js" --client-root "C:/Users/user/.qoder"'),
    ['C:/Users/user/.qoder/scripts/rules-reminder.js'],
  );
  assert.deepStrictEqual(
    scriptsInCommand('C:\\node\\node.exe C:\\Users\\user\\.qoder\\scripts\\stop-gate.js'),
    ['C:\\Users\\user\\.qoder\\scripts\\stop-gate.js'],
  );
});

test('reports a missing hook target and ignores a present one', () => fixture(root => {
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.writeFileSync(path.join(scripts, 'present.js'), '');
  const settings = path.join(root, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: '"C:/node/node.exe" "' + path.join(scripts, 'present.js').replace(/\\/g, '/') + '"' }] }],
      PreToolUse: [{ hooks: [{ type: 'command', command: '"C:/node/node.exe" "' + path.join(scripts, 'missing.js').replace(/\\/g, '/') + '"' }] }],
    },
  }));
  assert.deepStrictEqual(findMissingHookTargets(settings, scripts), ['missing.js']);
}));

test('invalid settings is ignored', () => fixture(root => {
  fs.writeFileSync(path.join(root, 'settings.json'), '{not json');
  fs.mkdirSync(path.join(root, 'scripts'));
  assert.deepStrictEqual(findMissingHookTargets(path.join(root, 'settings.json'), path.join(root, 'scripts')), []);
}));

test('reports native argv script targets and accepts present targets', () => fixture(root => {
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.writeFileSync(path.join(scripts, 'present.js'), '');
  const settings = path.join(root, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [
    { type: 'command', command: process.execPath, args: [path.join(scripts, 'present.js')] },
    { type: 'command', command: process.execPath, args: [path.join(scripts, 'missing.js')] },
  ] }] } }));
  assert.deepStrictEqual(findMissingHookTargets(settings, scripts), ['missing.js']);
}));

test('reports a validated package wrapper child without executing it', () => fixture(root => {
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.writeFileSync(path.join(scripts, 'run-package-hook.cjs'), 'throw new Error("must not execute")');
  const payload = Buffer.from(JSON.stringify({ client: root, event: 'Stop', script: 'stop-gate.js', args: [] })).toString('base64url');
  const settings = path.join(root, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [{
    type: 'command', command: process.execPath,
    args: [path.join(scripts, 'run-package-hook.cjs'), payload],
  }] }] } }));
  assert.deepStrictEqual(findMissingHookTargets(settings, scripts), ['stop-gate.js']);
  fs.writeFileSync(path.join(scripts, 'stop-gate.js'), 'throw new Error("child must not execute")');
  assert.deepStrictEqual(findMissingHookTargets(settings, scripts), []);
}));

test('timeout-bearing package payload retains child target diagnostics', () => fixture(root => {
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.writeFileSync(path.join(scripts, 'run-package-hook.cjs'), 'throw new Error("must not execute")');
  const payload = { client: root, event: 'Stop', script: 'stop-gate.js', args: [], timeout: 45 };
  const hook = { command: process.execPath, args: [path.join(scripts, 'run-package-hook.cjs'), Buffer.from(JSON.stringify(payload)).toString('base64url')], timeout: 45 };
  assert.deepStrictEqual(inspectHookTargets(hook).packageHook, payload);
  const settings = path.join(root, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [hook] }] } }));
  assert.deepStrictEqual(findMissingHookTargets(settings, scripts), ['stop-gate.js']);
  for (const timeout of [0, -1, 2.5, '45', null, 2147484, Number.MAX_SAFE_INTEGER]) {
    const token = Buffer.from(JSON.stringify({ ...payload, timeout })).toString('base64url');
    assert.equal(inspectHookTargets({ ...hook, args: [hook.args[0], token] }).packageHook, null);
  }
}));

test('quoted command wrappers and native argv preserve exact script paths', () => fixture(root => {
  const scripts = path.join(root, 'client space $ cash', 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  const wrapper = path.join(scripts, 'run-package-hook.cjs');
  const target = path.join(scripts, 'stop-gate.js');
  const payload = { client: path.dirname(scripts), event: 'Stop', script: 'stop-gate.js', args: [] };
  const token = Buffer.from(JSON.stringify(payload)).toString('base64url');
  for (const hook of [
    { command: process.execPath, args: [wrapper, token] },
    { command: '"' + process.execPath + '" "' + wrapper + '" ' + token },
  ]) {
    const details = inspectHookTargets(hook);
    assert.deepStrictEqual(details.targets, [wrapper, target]);
    assert.deepStrictEqual(details.packageHook, payload);
  }
}));

test('bounds and validates malformed wrapper payloads before joining child paths', () => fixture(root => {
  const wrapper = path.join(root, 'scripts', 'run-package-hook.cjs');
  const valid = { client: root, event: 'Stop', script: 'stop-gate.js', args: [] };
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const malformed = [
    '', '%not-base64url%', 'A'.repeat(32769), encode(valid) + '=',
    encode(null), encode([]), encode({ ...valid, unknown: true }),
    encode({ ...valid, client: 'relative-client' }),
    encode({ ...valid, client: root + '\0suffix' }),
    encode({ ...valid, event: {} }), encode({ ...valid, args: ['x', 1] }),
    encode({ ...valid, args: Array(257).fill('x') }),
    ...['../outside.js', '..\\outside.js', '/outside.js', 'a/b.js', 'a\\b.js', 'bad.cjs\0', 'x'.repeat(170) + '.js']
      .map(script => encode({ ...valid, script })),
  ];
  for (const token of malformed) {
    const details = inspectHookTargets({ command: process.execPath, args: [wrapper, token] });
    assert.equal(details.packageHook, null);
    assert.ok(!details.targets.some(target => target !== wrapper));
  }
  for (const hook of [null, {}, { command: null }, { command: '"unterminated' },
    { command: process.execPath, args: {} }, { command: process.execPath, args: [1] },
    { command: 'x'.repeat(65537) }]) {
    assert.doesNotThrow(() => inspectHookTargets(hook));
  }
}));
test('does not join malformed wrapper script names into targets', () => fixture(root => {
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.writeFileSync(path.join(scripts, 'run-package-hook.cjs'), '');
  const payload = Buffer.from(JSON.stringify({ client: root, event: 'Stop', script: '../outside.js', args: [] })).toString('base64url');
  const settings = path.join(root, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [{
    type: 'command', command: process.execPath,
    args: [path.join(scripts, 'run-package-hook.cjs'), payload],
  }] }] } }));
  assert.deepStrictEqual(findMissingHookTargets(settings, scripts), []);
}));
