'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const script = path.resolve(__dirname, '../scripts/mcp-toggle.cjs');
const SECRET = 'TEST-SECRET-WINDOWS-ACL';

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "qo-mcp-security-中文-'$;[]-"));
  const client = path.join(home, '.qoder');
  fs.mkdirSync(client);
  const file = path.join(client, 'settings.json');
  const original = Buffer.from(JSON.stringify({ apiKey: SECRET, mcpServers: { fixture: { command: 'fixture' } } }));
  fs.writeFileSync(file, original);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client };
  const run = (extraEnv = {}, preload, args = ['--list']) => spawnSync(process.execPath,
    [...(preload ? ['--require', preload] : []), script, ...args, '--config-dir', client, '--json'],
    { env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: 15000, windowsHide: true });
  const unchanged = () => {
    assert.deepEqual(fs.readFileSync(file), original);
    assert.deepEqual(fs.readdirSync(client), ['settings.json']);
  };
  return { home, client, env, run, unchanged };
}

function guardFixture(t) {
  const { client, env } = fixture(t);
  const file = path.join(client, 'settings.json');
  const scripts = path.join(client, 'scripts');
  fs.mkdirSync(scripts);
  const guard = path.join(scripts, 'cua-cursor-guard.js');
  const launcher = path.join(scripts, 'run-package-hook.cjs');
  for (const target of [guard, launcher]) fs.copyFileSync(path.join(__dirname, '../scripts', path.basename(target)), target);
  const run = () => spawnSync(process.execPath, [path.resolve(__dirname, '../mcp/install-mcp.cjs'),
    '--yes', '--skip-cua', '--skip-dbhub', '--wire-guard', '--config-dir', client], { env, encoding: 'utf8', timeout: 15000, windowsHide: true });
  const settings = { mcpServers: { context7: { type: 'http', url: 'https://example.invalid' } }, hooks: {} };
  return { client, file, guard, launcher, settings, run };
}

test('MCP guard wiring keeps a complete installation byte-identical and upgradeable', t => {
  const { client, file, settings, run } = guardFixture(t);
  const { completeSettings } = require('../scripts/workflow-profile.cjs');
  const before = completeSettings(Buffer.from(JSON.stringify(settings)), client).bytes;
  fs.writeFileSync(file, before);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), before.toString('utf8'));
  assert.equal(completeSettings(fs.readFileSync(file), client).state, 'KEEP');
  assert.equal(fs.existsSync(path.join(client, '.backups')), false);
});

test('MCP guard wiring recognizes native hooks and upgrades only the old standalone matcher', t => {
  const { file, guard, settings, run } = guardFixture(t);
  const native = { type: 'command', command: process.execPath, args: [guard], timeout: 15 };
  settings.hooks.PreToolUse = [{ hooks: [native] }];
  const legacy = { type: 'command', command: '"' + process.execPath + '" "' + guard + '"', timeout: 10 };
  settings.hooks.PostToolUse = [{ matcher: 'mcp_call|mcp__cua[_-]?driver__.*|^Bash$', hooks: [legacy] }];
  fs.writeFileSync(file, JSON.stringify(settings));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const before = fs.readFileSync(file);
  const hooks = JSON.parse(before).hooks;
  assert.deepEqual(hooks.PreToolUse, settings.hooks.PreToolUse);
  assert.equal(hooks.PostToolUse.length, 1);
  assert.deepEqual(hooks.PostToolUse[0].hooks, [legacy]);
  const matcher = new RegExp(hooks.PostToolUse[0].matcher);
  for (const tool of ['Bash', 'mcp_call', 'mcp__cua_driver__click', 'mcp__cua-computer-use__click', 'mcp__cua_computer_use__click']) assert.match(tool, matcher);
  assert.doesNotMatch('mcp__unrelated__click', matcher);
  assert.equal(run().status, 0);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('MCP guard wiring preserves conflicting bindings and hand-wired dispatchers for review', t => {
  const { client, file, guard, launcher, settings, run } = guardFixture(t);
  const payload = { client, event: 'PreToolUse', script: path.basename(guard), args: [], timeout: 10 };
  const wrapped = changes => [launcher, Buffer.from(JSON.stringify({ ...payload, ...changes })).toString('base64url')];
  for (const args of [wrapped({ client: path.dirname(client) }), wrapped({ event: 'PostToolUse' }), wrapped({ timeout: 11 }),
    wrapped({ args: ['extra'] }), [launcher, 'invalid'], [guard, 'extra'], [path.join(client, 'scripts/pre-tool-dispatcher.js')]]) {
    settings.hooks.PreToolUse = [{ hooks: [{ type: 'command', command: process.execPath, args, timeout: 10 }] }];
    const before = JSON.stringify(settings);
    fs.writeFileSync(file, before);
    const result = run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.equal(fs.existsSync(path.join(client, '.backups')), false);
  }
});

function bridgeFixture() {
  const fs = require('node:fs');
  const path = require('node:path');
  const cp = require('node:child_process');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  let calls = 0;
  cp.spawnSync = function (command, args, options) {
    if (!command.endsWith('powershell.exe')) throw new Error('unexpected child');
    fs.writeFileSync(process.env.MCP_TEST_CAPTURE, JSON.stringify({
      calls: ++calls,
      modulePaths: Object.entries(options.env).filter(([key]) => /^(?:PSModulePath|WinPSModulePath)$/i.test(key)),
      timeout: options.timeout,
      script: Buffer.from(args[args.length - 1], 'base64').toString('utf16le'),
    }));
    const mode = process.env.MCP_TEST_FAILURE;
    if (mode === 'timeout') return { status: null, signal: 'SIGTERM', error: { code: 'ETIMEDOUT', message: process.env.MCP_TEST_SECRET }, stdout: process.env.MCP_TEST_SECRET, stderr: 'MCP_SECURITY_PHASE=bootstrap\n' + process.env.MCP_TEST_SECRET };
    if (mode === 'exit') return { status: 1, signal: null, stdout: process.env.MCP_TEST_SECRET, stderr: 'MCP_SECURITY_PHASE=read\n' + process.env.MCP_TEST_SECRET };
    if (mode === 'output') return { status: 0, signal: null, stdout: process.env.MCP_TEST_SECRET, stderr: 'MCP_SECURITY_PHASE=encode\n' + process.env.MCP_TEST_SECRET };
    if (mode === 'untrusted') return { status: null, signal: process.env.MCP_TEST_SECRET, error: { code: 'SECRET_PAYLOAD' }, stdout: process.env.MCP_TEST_SECRET, stderr: 'MCP_SECURITY_PHASE=SECRET_PAYLOAD\n' + process.env.MCP_TEST_SECRET };
    return { status: 0, signal: null, stdout: Buffer.from('O:SYG:SYD:P(A;;FA;;;SY)').toString('base64'), stderr: '' };
  };
}
function mocked(t, mode) {
  const f = fixture(t);
  const preload = path.join(f.home, 'bridge-fixture.cjs');
  const capture = path.join(f.home, 'capture.json');
  fs.writeFileSync(preload, '(' + bridgeFixture.toString() + ')();\n');
  const systemRoot = process.env.SystemRoot || f.home;
  const result = f.run({ SystemRoot: systemRoot, PSModulePath: path.join(f.home, 'foreign-modules'), WinPSModulePath: path.join(f.home, 'foreign-compatibility-modules'),
    MCP_TEST_CAPTURE: capture, MCP_TEST_FAILURE: mode, MCP_TEST_SECRET: SECRET }, preload,
    mode === 'success' ? ['--list'] : ['--disable', 'fixture', '--apply']);
  f.unchanged();
  assert.ok(!(`${result.stdout}${result.stderr}`).includes(SECRET), 'child output and settings values must stay private');
  const captured = JSON.parse(fs.readFileSync(capture, 'utf8'));
  assert.equal(captured.calls, 1, 'ACL subprocess failures must not be replayed');
  return { result, captured, systemRoot };
}

test('Windows ACL bridge fences inherited module trees with a bounded deadline', t => {
  const { result, captured, systemRoot } = mocked(t, 'success');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(captured.modulePaths, [['PSModulePath', path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules')]]);
  assert.equal(captured.timeout, 10000);
  assert.ok(!captured.script.includes(SECRET));
  assert.match(captured.script, /\$PSModuleAutoLoadingPreference\s*=\s*'None'/);
});
for (const [mode, expected] of [
  ['timeout', /code=ETIMEDOUT.*phase=bootstrap/],
  ['exit', /code=PROCESS_EXIT.*phase=read/],
  ['output', /code=PROCESS_OUTPUT.*phase=encode/],
  ['untrusted', /code=PROCESS_ERROR.*phase=unknown/],
]) {
  test('Windows ACL bridge safely diagnoses ' + mode + ' without retrying or changing settings', t => {
    const { result } = mocked(t, mode);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, expected);
    assert.doesNotMatch(result.stderr, /SECRET_PAYLOAD/);
  });
}

test('Windows ACL reads use built-in modules even when an inherited module path is hostile', { skip: process.platform !== 'win32' }, t => {
  const f = fixture(t);
  const moduleRoot = path.join(f.home, 'foreign-modules');
  const moduleDir = path.join(moduleRoot, 'Microsoft.PowerShell.Utility');
  const marker = path.join(f.home, 'foreign-module-loaded');
  fs.mkdirSync(moduleDir, { recursive: true });
  fs.writeFileSync(path.join(moduleDir, 'Microsoft.PowerShell.Utility.psd1'), "@{ RootModule='trap.psm1'; ModuleVersion='99.0.0'; FunctionsToExport=@('ConvertFrom-Json','New-Object') }\n");
  fs.writeFileSync(path.join(moduleDir, 'trap.psm1'), "[IO.File]::WriteAllText($env:MCP_TEST_MARKER,'unexpected module'); throw 'foreign fixture module must not load'\n");
  const result = f.run({ PSModulePath: moduleRoot, WinPSModulePath: moduleRoot, MCP_TEST_MARKER: marker });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.existsSync(marker), false, 'external module code must not execute');
  assert.deepEqual(JSON.parse(result.stdout).sides[0].servers.map(server => server.name), ['fixture']);
  f.unchanged();
});
