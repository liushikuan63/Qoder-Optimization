#!/usr/bin/env node
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function fixture(t, source = "process.stdout.write(JSON.stringify({ home: process.env.QODER_HOME, input: JSON.parse(require('node:fs').readFileSync(0, 'utf8')) }));") {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'package-hook-budget-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const client = path.join(home, '.qoder'), scripts = path.join(client, 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  const launcher = path.join(scripts, 'run-package-hook.cjs');
  fs.copyFileSync(path.join(__dirname, 'run-package-hook.cjs'), launcher);
  fs.writeFileSync(path.join(scripts, 'workflow-profile.cjs'), "module.exports = { HOOKS: [['UserPromptSubmit', 'probe.cjs', 2]], MAX_HOOK_TIMEOUT: 2147483 };\n");
  fs.writeFileSync(path.join(scripts, 'probe.cjs'), source);
  const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: path.join(home, 'wrong-client') };
  const payload = { client, event: 'UserPromptSubmit', script: 'probe.cjs', args: [] };
  const input = { hook_event_name: 'UserPromptSubmit', prompt: 'isolated budget probe' };
  const run = (value = payload, raw = input) => spawnSync(process.execPath, [launcher, Buffer.from(JSON.stringify(value)).toString('base64url')], {
    cwd: home, env, input: JSON.stringify(raw), encoding: 'utf8', timeout: 10000, windowsHide: true,
  });
  return { home, client, scripts, payload, input, run };
}

test('legacy four-field payload retains client and event binding', t => {
  const f = fixture(t), result = f.run();
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), { home: f.client, input: f.input });
});

test('effective local budget reaches the real child instead of the shipped floor', t => {
  const f = fixture(t, "setTimeout(() => process.stdout.write('child-finished'), 900);");
  const result = f.run({ ...f.payload, timeout: 4 });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, 'child-finished');
});

test('legacy default budget still terminates an over-budget child', t => {
  const f = fixture(t, "setTimeout(() => process.stdout.write('child-finished'), 2200);");
  const result = f.run();
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /PACKAGE_HOOK_UNAVAILABLE: hook child unavailable: ETIMEDOUT/);
});

for (const timeout of [1, 0, -1, 2.5, '4', null, 2147484, Number.MAX_SAFE_INTEGER]) {
  test('invalid effective budget is rejected before child execution: ' + String(timeout), t => {
    const f = fixture(t, "process.stdout.write('must-not-run');");
    const result = f.run({ ...f.payload, timeout });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /PACKAGE_HOOK_UNAVAILABLE: invalid timeout/);
  });
}

for (const timeout of [2, 2147483]) {
  test('effective budget accepts the shipped floor and Node-safe maximum: ' + timeout, t => {
    const f = fixture(t), result = f.run({ ...f.payload, timeout });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.equal(JSON.parse(result.stdout).home, f.client);
  });
}

test('new payload preserves child stdout, stderr and deny exit code', t => {
  const f = fixture(t, "process.stdout.write('deny-result'); process.stderr.write('deny-reason'); process.exitCode = 2;");
  const result = f.run({ ...f.payload, timeout: 4 });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, 'deny-result');
  assert.equal(result.stderr, 'deny-reason');
});

test('new payload does not loosen hook, argument, event or client bindings', t => {
  const f = fixture(t, "process.stdout.write('must-not-run');");
  const invalid = [
    { ...f.payload, script: '../probe.cjs', timeout: 4 },
    { ...f.payload, args: ['--unexpected'], timeout: 4 },
    { ...f.payload, extra: true, timeout: 4 },
    { ...f.payload, client: f.home, timeout: 4 },
    { ...f.payload, client: '.qoder', timeout: 4 },
  ];
  for (const payload of invalid) {
    const result = f.run(payload);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /PACKAGE_HOOK_UNAVAILABLE:/);
  }
  const wrongEvent = f.run({ ...f.payload, timeout: 4 }, { hook_event_name: 'Stop' });
  assert.equal(wrongEvent.stdout, '');
  assert.match(wrongEvent.stderr, /event binding mismatch/);
});
