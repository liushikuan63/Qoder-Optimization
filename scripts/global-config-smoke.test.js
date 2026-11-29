#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const { test } = require('node:test');
const { resolveSkillFile } = require('./client-root.js');
const runner = resolveSkillFile('global-config-smoke-runner', 'scripts/smoke-runner.cjs');
const checkerNames = ['skills-doctor.cjs', 'skill-collisions.cjs', 'config-doctor.cjs', 'rules-weekly-audit.js'];

function setup(t, singleClient = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-boundary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const client = path.join(root, '.qoder');
  fs.mkdirSync(path.join(client, 'scripts'), { recursive: true });
  const scripts = path.join(client, 'scripts');
  if (!singleClient) fs.mkdirSync(path.join(root, '.qoder-cn'));
  for (const name of checkerNames) fs.writeFileSync(path.join(scripts, name), 'console.log("未指认=0");');
  fs.writeFileSync(path.join(scripts, 'probe.test.js'), 'process.exit(0);');
  function run(args = []) {
    const r = spawnSync(process.execPath, [runner, '--client-root', client, ...args], {
      encoding: 'utf8', timeout: 15000,
      env: { ...process.env, HOME: root, USERPROFILE: root, QODER_HOME: client, TMP: root, TEMP: root, TMPDIR: root, SMOKE_SCRIPTS_DIR: scripts },
    });
    const dir = fs.readdirSync(root).find(n => n.startsWith('qoder-smoke-'));
    const summary = dir ? JSON.parse(fs.readFileSync(path.join(root, dir, 'summary.json'), 'utf8')) : null;
    return { ...r, summary };
  }
  return { scripts, run, client, root };
}

function realDoctorFixture(t, clientName, drift, singleClient = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-real-doctor-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), parent = path.join(root, 'selected');
  const client = path.join(parent, clientName), scripts = path.join(client, 'scripts');
  const other = path.join(parent, clientName === '.qoder-cn' ? '.qoder' : '.qoder-cn');
  fs.mkdirSync(scripts, { recursive: true });
  // Copy the real checker and its local dependencies, never a stub verdict.
  for (const name of ['config-doctor.cjs', 'client-root.js', 'hook-targets.cjs']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(scripts, name));
  }
  const originals = new Map();
  function settings(dir, key) {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { [key]: { command: 'fixture' } } }));
    originals.set(file, { bytes: fs.readFileSync(file), mtime: fs.statSync(file).mtimeMs });
  }
  settings(client, 'selected');
  if (!singleClient) settings(other, drift ? 'selected-other' : 'selected');
  settings(path.join(home, '.qoder'), 'home');
  settings(path.join(home, '.qoder-cn'), drift ? 'home' : 'home-other');
  if (clientName === 'custom-client') settings(path.join(parent, '.qoder'), drift ? 'selected-other' : 'ignored-standard');
  function run() {
    const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: path.join(home, '.qoder'), TEMP: root, TMP: root, TMPDIR: root };
    delete env.SMOKE_SCRIPTS_DIR;
    const r = spawnSync(process.execPath, [runner, '--client-root', client, '--only', 'config-doctor'], { encoding: 'utf8', timeout: 15000, env });
    assert.ifError(r.error);
    const dir = fs.readdirSync(root).find(name => name.startsWith('qoder-smoke-'));
    assert.ok(dir, r.stdout + r.stderr);
    const summary = JSON.parse(fs.readFileSync(path.join(root, dir, 'summary.json'), 'utf8'));
    for (const [file, before] of originals) {
      assert.deepEqual(fs.readFileSync(file), before.bytes, 'checker changed fixture settings');
      assert.equal(fs.statSync(file).mtimeMs, before.mtime, 'checker rewrote fixture settings');
    }
    return { ...r, summary, output: summary.results[0].log ? fs.readFileSync(summary.results[0].log, 'utf8') : '' };
  }
  return { run, other, scripts };
}

for (const clientName of ['.qoder', '.qoder-cn', 'custom-client']) {
  for (const drift of [true, false]) {
    test(`真实 config-doctor：显式 ${clientName} ${drift ? 'drift 红且 HOME 一致' : '一致绿且 HOME drift'}`, t => {
      const f = realDoctorFixture(t, clientName, drift), r = f.run();
      assert.equal(r.status, drift ? 1 : 0, r.stdout + r.stderr + r.output);
      assert.equal(r.summary.scripts, f.scripts);
      assert.equal(r.summary.total, 1);
      assert.equal(r.summary.skip, 0);
      assert.equal(r.summary.red, drift ? 1 : 0);
      assert.equal(r.summary.green, drift ? 0 : 1);
      assert.equal(r.summary.results[0].name, 'config-doctor');
      assert.equal(r.summary.results[0].exit, drift ? 1 : 0);
      assert.match(r.output, drift ? /RED\s+MCP-SERVERS/ : /OK\s+MCP-SERVERS/);
      assert.match(r.output, drift ? /VERDICT=RED/ : /VERDICT=CLEAN/);
      assert.doesNotMatch(r.output, /CN=\[home|INTL=\[home/);
      if (drift) assert.match(r.output, clientName === '.qoder-cn'
        ? /CN=\[selected\] INTL=\[selected-other\]/ : /CN=\[selected-other\] INTL=\[selected\]/);
    });
  }
}

for (const clientName of ['.qoder', '.qoder-cn']) {
  test(`真实 config-doctor：单端 ${clientName} 跳过双端比较且不制造另一端`, t => {
    const f = realDoctorFixture(t, clientName, true, true), r = f.run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.summary.total, 1);
    assert.equal(r.summary.skip, 1);
    assert.equal(r.summary.red, 0);
    assert.equal(r.summary.green, 0);
    assert.equal(r.summary.results[0].kind, 'single-client');
    assert.equal(r.summary.results[0].exit, 'SKIP');
    assert.equal(fs.existsSync(f.other), false);
  });
}

test('显式客户端根覆盖共享环境，并装载对应端的检查器', t => {
  const f = setup(t);
  const other = path.join(f.root, '.qoder-cn');
  const otherScripts = path.join(other, 'scripts');
  fs.mkdirSync(otherScripts, { recursive: true });
  fs.writeFileSync(path.join(otherScripts, 'cn-only.test.js'), 'process.exit(0);');
  for (const name of checkerNames) fs.writeFileSync(path.join(otherScripts, name), 'console.log("未指认=0");');
  const env = { ...process.env, HOME: f.root, USERPROFILE: f.root, QODER_HOME: f.client, TEMP: f.root, TMP: f.root, TMPDIR: f.root };
  const r = spawnSync(process.execPath, [runner, '--client-root', other], { encoding: 'utf8', timeout: 15000, env });
  assert.equal(r.status, 0, r.stderr);
  const dir = fs.readdirSync(f.root).find(name => name.startsWith('qoder-smoke-'));
  const summary = JSON.parse(fs.readFileSync(path.join(f.root, dir, 'summary.json'), 'utf8'));
  assert.equal(summary.scripts, otherScripts);
  assert.deepEqual(summary.results.map(item => item.name), [
    'cn-only.test.js', 'skills-doctor', 'skill-collisions', 'config-doctor', 'rules-weekly-audit',
  ]);
  assert.equal(summary.green, 5);
});

test('QODER_HOME 路由共享技能链接所选客户端', t => {
  const f = setup(t);
  const other = path.join(f.root, '.qoder-cn');
  const otherScripts = path.join(other, 'scripts');
  fs.mkdirSync(otherScripts, { recursive: true });
  fs.writeFileSync(path.join(otherScripts, 'cn-only.test.js'), 'process.exit(0);');
  const env = { ...process.env, HOME: f.root, USERPROFILE: f.root, QODER_HOME: other, TEMP: f.root, TMP: f.root, TMPDIR: f.root };
  const r = spawnSync(process.execPath, [runner, '--tests-only'], { encoding: 'utf8', timeout: 15000, env });
  assert.equal(r.status, 0, r.stderr);
  const dir = fs.readdirSync(f.root).find(name => name.startsWith('qoder-smoke-'));
  const summary = JSON.parse(fs.readFileSync(path.join(f.root, dir, 'summary.json'), 'utf8'));
  assert.equal(summary.scripts, otherScripts);
  assert.deepEqual(summary.results.map(item => item.name), ['cn-only.test.js']);
});

test('测试进程保留自身沙箱，检查器绑定所选客户端', t => {
  const f = setup(t);
  const payload = 'process.stdout.write(JSON.stringify({ qoder: process.env.QODER_HOME || null, scripts: process.env.SMOKE_SCRIPTS_DIR || null }));';
  fs.writeFileSync(path.join(f.scripts, 'probe.test.js'), payload);
  fs.writeFileSync(path.join(f.scripts, 'skills-doctor.cjs'), payload);
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  const outputFor = name => {
    const item = r.summary.results.find(result => result.name === name);
    const line = fs.readFileSync(item.log, 'utf8').split(/\r?\n/).find(value => value.startsWith('{'));
    return JSON.parse(line);
  };
  assert.deepEqual(outputFor('probe.test.js'), { qoder: null, scripts: null });
  assert.deepEqual(outputFor('skills-doctor'), { qoder: f.client, scripts: null });
});
test('正常脚本和必需检查器全部执行', t => {
  const f = setup(t); const r = f.run();
  assert.equal(r.status, 0, r.stderr); assert.equal(r.summary.total, 5);
  assert.equal(r.summary.green, 5); assert.equal(r.summary.skip, 0);
  assert.equal(r.summary.timeoutMs, 180000);
  assert.ok(r.summary.results.every(item => item.timeoutMs === 180000));
});
test('精确文件预算只覆盖匹配测试，其余测试和检查器保留默认值', t => {
  const f = setup(t);
  fs.writeFileSync(path.join(f.scripts, 'mcp-toggle.test.js'), 'process.exit(0);');
  const r = f.run(['--timeout-for', 'mcp-toggle.test.js=360000']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.summary.timeoutMs, 180000);
  assert.equal(r.summary.total, 6);
  const target = r.summary.results.find(item => item.name === 'mcp-toggle.test.js');
  assert.equal(target.timeoutMs, 360000);
  assert.ok(r.summary.results.filter(item => item !== target).every(item => item.timeoutMs === 180000));
  assert.match(fs.readFileSync(target.log, 'utf8'), /timeoutMs=360000/);
  const md = fs.readFileSync(path.join(path.dirname(target.log), 'summary.md'), 'utf8');
  assert.match(md, /\| item \| exit \| ms \| timeoutMs \| log \|/);
  assert.match(md, /\| mcp-toggle\.test\.js \| 0 \| \d+ \| 360000 \|/);
});
test('文件预算可延长真实执行时间，未匹配项仍使用显式全局预算', t => {
  const f = setup(t);
  fs.writeFileSync(path.join(f.scripts, 'probe.test.js'), 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);');
  fs.writeFileSync(path.join(f.scripts, 'sibling.test.js'), 'process.exit(0);');
  const r = f.run(['--tests-only', '--timeout-ms', '1000', '--timeout-for', 'probe.test.js=4000']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.summary.timeoutMs, 1000);
  assert.equal(r.summary.green, 2);
  assert.equal(r.summary.results.find(item => item.name === 'probe.test.js').timeoutMs, 4000);
  assert.equal(r.summary.results.find(item => item.name === 'sibling.test.js').timeoutMs, 1000);
});
test('文件预算超时仍计红且继续执行其他测试', t => {
  const f = setup(t);
  fs.writeFileSync(path.join(f.scripts, 'probe.test.js'), 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);');
  fs.writeFileSync(path.join(f.scripts, 'sibling.test.js'), 'process.exit(0);');
  const r = f.run(['--tests-only', '--timeout-for', 'probe.test.js=1000']);
  assert.equal(r.status, 1);
  assert.equal(r.summary.red, 1);
  assert.equal(r.summary.green, 1);
  assert.equal(r.summary.results.find(item => item.name === 'probe.test.js').exit, 'TIMEOUT');
  assert.equal(r.summary.results.find(item => item.name === 'probe.test.js').timeoutMs, 1000);
  assert.equal(r.summary.results.find(item => item.name === 'sibling.test.js').timeoutMs, 180000);
});
test('多个不同文件可分别指定预算', t => {
  const f = setup(t);
  fs.writeFileSync(path.join(f.scripts, 'sibling.test.js'), 'process.exit(0);');
  const r = f.run(['--tests-only', '--timeout-for', 'probe.test.js=2000', '--timeout-for', 'sibling.test.js=3000']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.summary.results.find(item => item.name === 'probe.test.js').timeoutMs, 2000);
  assert.equal(r.summary.results.find(item => item.name === 'sibling.test.js').timeoutMs, 3000);
});
test('无效、重复和未选中的文件预算在执行测试前拒绝', t => {
  const f = setup(t), marker = path.join(f.scripts, 'executed');
  fs.writeFileSync(path.join(f.scripts, 'probe.test.js'), 'require("fs").writeFileSync(' + JSON.stringify(marker) + ', "ran");');
  fs.writeFileSync(path.join(f.scripts, 'sibling.test.js'), 'process.exit(0);');
  const cases = [
    ['--timeout-for'],
    ['--timeout-for', 'probe.test.js'],
    ['--timeout-for', '=1000'],
    ['--timeout-for', '../probe.test.js=1000'],
    ['--timeout-for', 'scripts\\probe.test.js=1000'],
    ['--timeout-for', 'probe.test.js='],
    ['--timeout-for', 'probe.test.js=NaN'],
    ['--timeout-for', 'probe.test.js=Infinity'],
    ['--timeout-for', 'probe.test.js=999'],
    ['--timeout-for', 'probe.test.js=-1000'],
    ['--timeout-for', 'probe.test.js=1000.5'],
    ['--timeout-for', 'probe.test.js=9007199254740992'],
    ['--timeout-for', 'probe.test.js=1000=2000'],
    ['--timeout-for', 'missing.test.js=1000'],
    ['--timeout-for', 'PROBE.test.js=1000'],
    ['--timeout-for', 'config-doctor=1000'],
    ['--timeout-for', 'probe.test.js=1000', '--timeout-for', 'probe.test.js=1000'],
    ['--timeout-for', 'probe.test.js=1000', '--timeout-for', 'probe.test.js=2000'],
    ['--only', 'sibling', '--timeout-for', 'probe.test.js=1000'],
  ];
  for (const args of cases) {
    const r = f.run(['--tests-only', ...args]);
    assert.equal(r.status, 2, JSON.stringify(args) + '\n' + r.stdout + r.stderr);
    assert.match(r.stderr, /--timeout-for/);
    assert.equal(r.summary, null, JSON.stringify(args));
    assert.equal(fs.existsSync(marker), false, JSON.stringify(args));
  }
});
test('必需检查器缺失必须非零，不计为合法跳过', t => {
  const f = setup(t); fs.unlinkSync(path.join(f.scripts, 'config-doctor.cjs'));
  const r = f.run(); assert.equal(r.status, 1);
  assert.equal(r.summary.red, 1); assert.equal(r.summary.skip, 0);
  assert.ok(r.summary.results.some(e => e.name === 'config-doctor' && e.exit === 'MISSING'));
});
test('单客户端不适用检查器仍合法跳过', t => {
  const f = setup(t, true);
  for (const n of checkerNames.slice(0, 3)) fs.unlinkSync(path.join(f.scripts, n));
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(r.summary.skip, 3); assert.equal(r.summary.green, 2);
});
test('子测试非零保留失败状态', t => {
  const f = setup(t); fs.writeFileSync(path.join(f.scripts, 'probe.test.js'), 'process.exit(7);');
  const r = f.run(['--tests-only']); assert.equal(r.status, 1);
  assert.equal(r.summary.results[0].exit, 7);
});
test('子测试超时计红，不当作退出0', t => {
  const f = setup(t);
  fs.writeFileSync(path.join(f.scripts, 'probe.test.js'), 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);');
  const r = f.run(['--tests-only', '--timeout-ms', '1000']);
  assert.equal(r.status, 1); assert.equal(r.summary.results[0].exit, 'TIMEOUT');
});
test('周检必须传只读参数', t => {
  const f = setup(t);
  fs.writeFileSync(path.join(f.scripts, 'rules-weekly-audit.js'), 'process.exit(process.argv.includes("--no-fix") ? 0 : 9);');
  const r = f.run(['--only', 'rules-weekly-audit']); assert.equal(r.status, 0, r.stdout);
});
