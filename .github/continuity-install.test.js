'use strict';
const test = require('node:test');
const { after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { acquireKeyedStoreLock } = require('../scripts/continuity-store-lock.cjs');
const { INSTALLER_OPERATION_TIMEOUT_MS, RUNTIME_HOOK_TIMEOUT_MS } = require('./test-timeouts.cjs');

const root = path.resolve(__dirname, '..');
const installer = path.join(root, 'scripts', 'install-continuity.cjs');
const runtimeNames = ['continuity.cjs', 'continuity-store-lock.cjs', 'memory-risk.cjs', 'secret-patterns.cjs'];
const testProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-continuity-install-profile-'));

if (process.platform === 'win32') {
  const script = String.raw`
$ErrorActionPreference = 'Stop'
$path = [IO.Path]::GetFullPath($env:QODER_INSTALL_TEST_PROFILE)
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$systemSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$adminsSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
$acl.SetOwner($currentSid)
$inheritance = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
foreach ($sid in @($currentSid, $systemSid, $adminsSid)) {
  $rule = [Security.AccessControl.FileSystemAccessRule]::new(
    $sid,
    [Security.AccessControl.FileSystemRights]::FullControl,
    $inheritance,
    [Security.AccessControl.PropagationFlags]::None,
    [Security.AccessControl.AccessControlType]::Allow)
  $acl.AddAccessRule($rule)
}
[IO.Directory]::SetAccessControl($path, $acl)
`;
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  const secured = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', timeout: 60000, windowsHide: true,
    env: { ...process.env, QODER_INSTALL_TEST_PROFILE: testProfile },
  });
  assert.equal(secured.status, 0, secured.stderr || secured.error?.message);
} else {
  fs.chmodSync(testProfile, 0o700);
}

after(() => fs.rmSync(testProfile, { recursive: true, force: true }));

function spawnDetails(result) {
  return JSON.stringify({
    status: result.status,
    signal: result.signal,
    elapsedMs: result.elapsedMs,
    error: result.error && { code: result.error.code, syscall: result.error.syscall, message: result.error.message },
    stdout: result.stdout,
    stderr: result.stderr,
  });
}

function timedSpawnSync(command, args, options) {
  const startedAt = Date.now();
  const result = spawnSync(command, args, options);
  result.elapsedMs = Date.now() - startedAt;
  return result;
}

function sandbox() {
  const home = fs.mkdtempSync(path.join(testProfile, 'qo-continuity-install-'));
  const client = path.join(home, '.qoder');
  const scripts = path.join(client, 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  const settings = path.join(client, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'existing-hook.js' }] }] } }, null, 2) + '\n');
  return { home, client, settings, store: path.join(home, 'store'), target: path.join(scripts, 'continuity.cjs') };
}

function env(o) {
  return {
    ...process.env,
    HOME: o.home,
    USERPROFILE: o.home,
    LOCALAPPDATA: testProfile,
    QODER_HOME: o.client,
    CONTINUITY_STORE: o.store,
    ...(o.transcriptRoot ? { CONTINUITY_TRANSCRIPT_ROOTS: o.transcriptRoot } : {}),
  };
}

test('installer waits on the shared per-client lock before publishing files', async () => {
  const o = sandbox();
  let lock;
  const originalLocalAppData = process.env.LOCALAPPDATA;
  const originalHome = process.env.HOME;
  try {
    process.env.LOCALAPPDATA = testProfile;
    if (process.platform !== 'win32') process.env.HOME = o.home;
    const key = path.resolve(fs.realpathSync(o.client));
    lock = acquireKeyedStoreLock(process.platform === 'win32' ? key.toLowerCase() : key);
    assert.ok(lock);
    const started = path.join(o.home, 'installer-lock-waiting');
    const preload = path.join(o.home, 'installer-lock-probe.cjs');
    fs.writeFileSync(preload, `
const fs = require('node:fs');
const workers = require('node:worker_threads');
const OriginalWorker = workers.Worker;
workers.Worker = class extends OriginalWorker {
  constructor(filename, options) {
    if (options && options.workerData && options.workerData.waitForLock) {
      fs.writeFileSync(${JSON.stringify(started)}, 'waiting');
    }
    super(filename, options);
  }
};
`);
    const child = spawn(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
      env: env(o), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
    child.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
    const closed = once(child, 'close');
    const deadline = Date.now() + INSTALLER_OPERATION_TIMEOUT_MS;
    while (!fs.existsSync(started) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(fs.existsSync(started), true, stderr);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(fs.existsSync(o.target), false, 'runtime publication must wait for the held installer lock');
    lock.release();
    lock = null;
    const [code, signal] = await closed;
    assert.equal(signal, null, stderr);
    assert.equal(code, 0, stdout + stderr);
    assertRuntimeFiles(o, true);
  } finally {
    if (lock) lock.release();
    if (originalLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = originalLocalAppData;
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    cleanup(o);
  }
});

function run(o, args = [], installerFile = installer) {
  return timedSpawnSync(process.execPath, [installerFile, '--client-root', o.client, ...args], {
    encoding: 'utf8',
    input: '',
    timeout: INSTALLER_OPERATION_TIMEOUT_MS,
    env: env(o),
  });
}

function cleanup(o) {
  fs.rmSync(o.home, { recursive: true, force: true });
}

function assertRuntimeFiles(o, installed) {
  for (const name of runtimeNames) {
    const target = path.join(o.client, 'scripts', name);
    assert.equal(fs.existsSync(target), installed, name);
    if (installed) assert.deepEqual(fs.readFileSync(target), fs.readFileSync(path.join(root, 'scripts', name)), name);
  }
}

function assertInstalledRuntime(o) {
  const session = 'auto-bind-session-0001';
  const ws = path.join(o.home, 'ws');
  fs.mkdirSync(ws);
  o.transcriptRoot = path.join(o.home, 'transcripts');
  const transcript = path.join(o.transcriptRoot, 'fixture', session + '.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.writeFileSync(transcript, JSON.stringify({
    sessionId: session, cwd: ws, type: 'user', humanInput: true, uuid: 'u1',
    message: { content: [{ type: 'text', text: '自动绑定测试请求' }] },
  }) + '\n');
  const options = ['--cwd', ws, '--session', session];
  const invoke = (args, input = '') => timedSpawnSync(process.execPath, [o.target, ...args], {
    input, encoding: 'utf8', timeout: RUNTIME_HOOK_TIMEOUT_MS, env: env(o),
  });
  const payload = { hook_event_name: 'UserPromptSubmit', cwd: ws, session_id: session, transcript_path: transcript };
  const first = invoke(['hook'], JSON.stringify(payload));
  assert.equal(first.status, 0, spawnDetails(first));
  assert.doesNotMatch(first.stderr, /CONTINUITY_NOT_SAVED/);
  const status = invoke(['status', ...options]);
  assert.equal(status.status, 0, spawnDetails(status));
  const afterBind = JSON.parse(status.stdout);
  assert.equal(afterBind.scope.enabled, true);
  assert.equal(afterBind.scope.auto, true);
  assert.match(afterBind.scope.task, /^AUTO-\d{8}-ws$/);
  assert.equal(afterBind.records, 1, 'the installed scanner must permit the trusted request');

  const capture = invoke(['capture', ...options, '--transcript', transcript]);
  assert.equal(capture.status, 0, spawnDetails(capture));
  assert.equal(JSON.parse(capture.stdout).status, 'CAPTURED');
  assert.equal(JSON.parse(capture.stdout).added, 0, 'the installed capture remains idempotent');
  const search = invoke(['search', ...options, '--query', '自动绑定']);
  assert.equal(search.status, 0, spawnDetails(search));
  const found = JSON.parse(search.stdout);
  assert.equal(found.status, 'FOUND');
  assert.equal(found.matches[0].state, 'historical-quote');
  assert.match(found.matches[0].snippet, /自动绑定测试请求/);
  const restored = invoke(['restore', ...options]);
  assert.equal(restored.status, 0, spawnDetails(restored));
  assert.match(restored.stdout, /自动绑定测试请求/);

  const disable = invoke(['disable', ...options]);
  assert.equal(disable.status, 0, spawnDetails(disable));
  const second = invoke(['hook'], JSON.stringify(payload));
  assert.equal(second.status, 0, spawnDetails(second));
  const disabled = invoke(['status', ...options]);
  assert.equal(disabled.status, 0, spawnDetails(disabled));
  assert.equal(JSON.parse(disabled.stdout).scope.enabled, false);
}

test('dry-run 只显示计划，不写脚本或 settings', () => {
  const o = sandbox();
  try {
    const before = fs.readFileSync(o.settings, 'utf8');
    const result = run(o, ['--dry-run']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /dry-run/);
    assertRuntimeFiles(o, false);
    assert.equal(fs.readFileSync(o.settings, 'utf8'), before);
  } finally { cleanup(o); }
});

test('--yes 安装脚本并合并 hooks，保留既有接线，重复运行幂等', () => {
  const o = sandbox();
  try {
    const first = run(o, ['--yes']);
    assert.equal(first.status, 0, first.stderr);
    assertRuntimeFiles(o, true);
    const settings = JSON.parse(fs.readFileSync(o.settings, 'utf8'));
    const commands = settings.hooks.UserPromptSubmit.map(group => group.hooks[0].command);
    assert.ok(commands.includes('existing-hook.js'));
    assert.ok(commands.some(value => value.includes('continuity.cjs') && value.endsWith(' hook')));
    for (const event of ['PreCompact', 'PostCompact', 'UserPromptSubmit', 'SessionStart', 'PostToolUse']) {
      assert.ok(Array.isArray(settings.hooks[event]) && settings.hooks[event].length >= 1, event);
    }
    assert.equal(settings.hooks.SessionStart.at(-1).matcher, 'compact|resume');
    assert.equal(settings.hooks.PostToolUse.at(-1).matcher, '^(Write|Edit|Bash)$');
    const backups = () => fs.readdirSync(o.client).filter(name => name.startsWith('settings.json.bak'));
    assert.equal(backups().length, 1);
    const afterFirst = fs.readFileSync(o.settings, 'utf8');
    const runtimeIdentity = () => runtimeNames.map(name => {
      const stat = fs.statSync(path.join(o.client, 'scripts', name));
      return { name, dev: stat.dev, ino: stat.ino, mtimeMs: stat.mtimeMs };
    });
    const installedIdentity = runtimeIdentity();
    const second = run(o, ['--yes']);
    assert.equal(second.status, 0, second.stderr);
    assertRuntimeFiles(o, true);
    assert.deepEqual(runtimeIdentity(), installedIdentity);
    assert.equal(fs.readFileSync(o.settings, 'utf8'), afterFirst);
    assert.equal(backups().length, 1);
  } finally { cleanup(o); }
});

test('同一脚本的 Node 路径变化时就地更新 hook', () => {
  const o = sandbox();
  try {
    assert.equal(run(o, ['--yes']).status, 0);
    const settings = JSON.parse(fs.readFileSync(o.settings, 'utf8'));
    settings.hooks.PreCompact[0].hooks[0].command = '"C:\\Program Files\\nodejs\\node.exe" "' + o.target + '" hook';
    fs.writeFileSync(o.settings, JSON.stringify(settings, null, 2) + '\n');
    const result = run(o, ['--yes']);
    assert.equal(result.status, 0, result.stderr);
    const updated = JSON.parse(fs.readFileSync(o.settings, 'utf8'));
    assert.equal(updated.hooks.PreCompact[0].hooks[0].command, '"' + process.execPath + '" "' + o.target + '" hook');
  } finally { cleanup(o); }
});

test('settings.json 损坏时拒绝写入', () => {
  const o = sandbox();
  try {
    fs.writeFileSync(o.settings, '{bad');
    const result = run(o, ['--yes']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CONTINUITY_INSTALL_ERROR/);
    assert.equal(fs.readFileSync(o.settings, 'utf8'), '{bad');
    assertRuntimeFiles(o, false);
  } finally { cleanup(o); }
});

test('非交互且未加 --yes 时默认跳过', () => {
  const o = sandbox();
  try {
    const before = fs.readFileSync(o.settings, 'utf8');
    const result = run(o, []);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /非交互环境：默认跳过|已跳过/);
    assertRuntimeFiles(o, false);
    assert.equal(fs.readFileSync(o.settings, 'utf8'), before);
  } finally { cleanup(o); }
});

test('--no skips every runtime file and preserves settings', () => {
  const o = sandbox();
  try {
    const before = fs.readFileSync(o.settings);
    const result = run(o, ['--no']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertRuntimeFiles(o, false);
    assert.deepEqual(fs.readFileSync(o.settings), before);
    assert.equal(fs.existsSync(o.store), false);
  } finally { cleanup(o); }
});

for (const missing of runtimeNames) {
  test('missing bundled runtime fails before any publication: ' + missing, () => {
    const o = sandbox();
    try {
      const packageScripts = path.join(o.home, 'package', 'scripts');
      fs.mkdirSync(packageScripts, { recursive: true });
      for (const name of ['install-continuity.cjs', 'client-root.js', ...runtimeNames]) {
        if (name !== missing) fs.copyFileSync(path.join(root, 'scripts', name), path.join(packageScripts, name));
      }
      const before = fs.readFileSync(o.settings);
      const result = run(o, ['--yes'], path.join(packageScripts, 'install-continuity.cjs'));
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, /缺少随包脚本/);
      assert.ok(result.stderr.includes(missing), result.stderr);
      assertRuntimeFiles(o, false);
      assert.deepEqual(fs.readFileSync(o.settings), before);
      assert.equal(fs.existsSync(o.store), false);
      assert.deepEqual(fs.readdirSync(path.join(o.client, 'scripts')), []);
    } finally { cleanup(o); }
  });
}

for (const mutation of ['matcher', 'type', 'timeout', 'operation', 'duplicate', 'malformed']) {
  test('conflicting continuity wiring is rejected without overwriting local settings: ' + mutation, () => {
    const o = sandbox();
    try {
      assert.equal(run(o, ['--yes']).status, 0);
      const settings = JSON.parse(fs.readFileSync(o.settings, 'utf8'));
      const group = settings.hooks.PostToolUse[0], hook = group.hooks[0];
      if (mutation === 'matcher') group.matcher = '^Read$';
      if (mutation === 'type') hook.type = 'prompt';
      if (mutation === 'timeout') hook.timeout = 1;
      if (mutation === 'operation') hook.command = hook.command.replace(/ hook$/, ' disable');
      if (mutation === 'duplicate') settings.hooks.PostToolUse.push(structuredClone(group));
      if (mutation === 'malformed') settings.hooks.PostToolUse = { preserve: true };
      const before = JSON.stringify(settings, null, 2) + '\n';
      fs.writeFileSync(o.settings, before);
      fs.writeFileSync(o.target, 'local script bytes');
      const result = run(o, ['--yes']);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.equal(fs.readFileSync(o.settings, 'utf8'), before);
      assert.equal(fs.readFileSync(o.target, 'utf8'), 'local script bytes');
    } finally { cleanup(o); }
  });
}

for (const failure of [...runtimeNames.slice(1), 'settings.json']) {
  for (const prior of [false, true]) {
    test('publication failure rolls back the runtime group: ' + failure + ', prior=' + prior, () => {
      const o = sandbox();
      try {
        const before = fs.readFileSync(o.settings);
        const originals = new Map(runtimeNames.map(name => [name, Buffer.from('prior bytes for ' + name)]));
        if (prior) {
          for (const [name, bytes] of originals) fs.writeFileSync(path.join(o.client, 'scripts', name), bytes);
        }
        const failureTarget = failure === 'settings.json' ? o.settings : path.join(o.client, 'scripts', failure);
        const preload = path.join(o.home, 'publication-failure.cjs');
        fs.writeFileSync(preload, `
const fs = require('node:fs');
const link = fs.linkSync;
let failed = false;
fs.linkSync = function(from, to) {
  if (!failed && to === ${JSON.stringify(failureTarget)} && String(from).includes('.tmp-')) {
    failed = true;
    throw new Error('injected publication failure');
  }
  return link.call(this, from, to);
};
`);
        const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
          encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
        });
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stderr, /injected publication failure/);
        assert.deepEqual(fs.readFileSync(o.settings), before);
        for (const [name, bytes] of originals) {
          const target = path.join(o.client, 'scripts', name);
          assert.equal(fs.existsSync(target), prior, name);
          if (prior) assert.deepEqual(fs.readFileSync(target), bytes, name);
        }
        for (const directory of [o.client, path.join(o.client, 'scripts')]) {
          assert.equal(fs.readdirSync(directory).some(name => /\.(?:tmp|previous)-/.test(name)), false);
        }
        const recoveryFiles = [...result.stderr.matchAll(/CONTINUITY_INSTALL_RECOVERY_FILE: (.+)/g)]
          .map(match => match[1])
          .filter(file => path.basename(file).includes('.rollback-'));
        assert.ok(recoveryFiles.length > 0, result.stderr);
        for (const file of recoveryFiles) {
          const runtimeName = runtimeNames.find(candidate => path.basename(file).startsWith(candidate + '.rollback-'));
          assert.ok(runtimeName, file);
          assert.deepEqual(fs.readFileSync(file), fs.readFileSync(path.join(root, 'scripts', runtimeName)));
        }
        assert.equal(fs.existsSync(o.store), false);
      } finally { cleanup(o); }
    });
  }
}

test('previous recovery retains both objects when its private path changes before opening', () => {
  const o = sandbox();
  try {
    for (const name of runtimeNames) fs.writeFileSync(path.join(o.client, 'scripts', name), 'prior bytes for ' + name);
    const before = fs.readFileSync(o.settings);
    const target = path.join(o.client, 'scripts', 'memory-risk.cjs');
    const preload = path.join(o.home, 'previous-recovery-race.cjs');
    fs.writeFileSync(preload, `
const fs = require('node:fs');
const path = require('node:path');
const link = fs.linkSync;
const rename = fs.renameSync;
const copyFile = fs.copyFileSync;
const lstat = fs.lstatSync;
const target = ${JSON.stringify(target)};
let failed = false;
let replaced = false;
fs.linkSync = function(from, to) {
  if (!failed && to === target && String(from).includes('.tmp-')) {
    failed = true;
    throw new Error('injected runtime publication failure');
  }
  return link.call(this, from, to);
};
fs.lstatSync = function(file, ...args) {
  const name = String(file);
  if (failed && !replaced && path.basename(name).startsWith('memory-risk.cjs.previous-')) {
    replaced = true;
    rename.call(this, name, name + '.concurrent-original');
    copyFile.call(this, name + '.concurrent-original', name);
  }
  return lstat.call(this, file, ...args);
};
`);
    const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
      encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.deepEqual(fs.readFileSync(o.settings), before);
    assert.equal(fs.existsSync(target), false);
    const recoveryPath = result.stderr.match(/恢复路径：(.+?)；恢复资料在回滚前发生并发变更/)?.[1];
    assert.ok(recoveryPath, result.stderr);
    const concurrentPath = recoveryPath + '.concurrent-original';
    assert.deepEqual(fs.readFileSync(recoveryPath, 'utf8'), 'prior bytes for memory-risk.cjs');
    assert.deepEqual(fs.readFileSync(concurrentPath, 'utf8'), 'prior bytes for memory-risk.cjs');
    assert.notEqual(fs.statSync(recoveryPath).ino, fs.statSync(concurrentPath).ino);
    assert.equal(fs.existsSync(path.dirname(recoveryPath)), true);
    assert.equal(fs.existsSync(o.store), false);
  } finally { cleanup(o); }
});

for (const cleanupTarget of ['secret-patterns.cjs', 'settings.json']) {
  test('temporary cleanup failure after publication preserves a complete install: ' + cleanupTarget, () => {
    const o = sandbox();
    try {
      const target = cleanupTarget === 'settings.json'
        ? o.settings
        : path.join(o.client, 'scripts', cleanupTarget);
      const before = fs.readFileSync(o.settings);
      const preload = path.join(o.home, 'temporary-cleanup-failure.cjs');
      fs.writeFileSync(preload, `
const fs = require('node:fs');
const path = require('node:path');
const unlink = fs.unlinkSync;
let failed = false;
fs.unlinkSync = function(file) {
  if (!failed && path.basename(String(file)).startsWith(${JSON.stringify(path.basename(target) + '.tmp-')})) {
    failed = true;
    const error = new Error('injected temporary cleanup failure');
    error.code = 'EIO';
    throw error;
  }
  return unlink.call(this, file);
};
`);
      const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
        encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, /CONTINUITY_INSTALL_RECOVERY_FILE/);
      assertRuntimeFiles(o, true);

      const temporary = result.stderr.match(/CONTINUITY_INSTALL_RECOVERY_FILE: (.+)/)?.[1];
      assert.ok(temporary, result.stderr);
      const recoveryDirectory = path.dirname(temporary);
      assert.equal(path.basename(recoveryDirectory).startsWith('.qoder-install-transaction-'), true);
      assert.equal(path.dirname(recoveryDirectory), path.dirname(target));
      const targetStat = fs.statSync(target);
      const temporaryStat = fs.statSync(temporary);
      assert.equal(temporaryStat.dev, targetStat.dev);
      assert.equal(temporaryStat.ino, targetStat.ino);

      if (cleanupTarget === 'settings.json') {
        assert.notDeepEqual(fs.readFileSync(o.settings), before);
        assert.doesNotThrow(() => JSON.parse(fs.readFileSync(o.settings, 'utf8')));
      } else {
        assert.deepEqual(fs.readFileSync(target), fs.readFileSync(path.join(root, 'scripts', cleanupTarget)));
        assert.notDeepEqual(fs.readFileSync(o.settings), before);
      }
    } finally { cleanup(o); }
  });
}

for (const kind of ['temporary', 'previous']) {
  test('cleanup preserves a path replacement after retiring the ' + kind + ' file', () => {
    const o = sandbox();
    try {
      const target = kind === 'previous' ? o.settings : o.target;
      const original = kind === 'previous' ? fs.readFileSync(target) : null;
      const preload = path.join(o.home, 'retirement-replacement.cjs');
      fs.writeFileSync(preload, `
const fs = require('node:fs');
const path = require('node:path');
const rename = fs.renameSync;
let replaced = false;
fs.renameSync = function(from, to) {
  const result = rename.call(this, from, to);
  const source = String(from);
  const destination = String(to);
  const isRetirement = path.basename(path.dirname(destination)).startsWith('.qoder-install-transaction-');
  const matchesKind = ${JSON.stringify(kind)} === 'temporary'
    ? path.basename(source).startsWith(${JSON.stringify(path.basename(target) + '.tmp-')})
    : path.basename(source).startsWith(${JSON.stringify(path.basename(target) + '.previous-')});
  if (!replaced && isRetirement && matchesKind) {
    replaced = true;
    rename.call(this, destination, destination + '.owned');
    fs.writeFileSync(destination, 'concurrent replacement bytes');
  }
  return result;
};
`);
      const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
        encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assertRuntimeFiles(o, true);
      const recoveryFile = result.stderr.match(/CONTINUITY_INSTALL_RECOVERY_FILE: (.+)/)?.[1];
      assert.ok(recoveryFile, result.stderr);
      assert.equal(fs.readFileSync(recoveryFile, 'utf8'), 'concurrent replacement bytes');
      const ownedFile = recoveryFile + '.owned';
      assert.equal(fs.existsSync(ownedFile), true);
      if (kind === 'previous') assert.deepEqual(fs.readFileSync(ownedFile), original);
      else assert.deepEqual(fs.readFileSync(ownedFile), fs.readFileSync(path.join(root, 'scripts', path.basename(target))));
    } finally { cleanup(o); }
  });
}

for (const replaced of runtimeNames) {
  for (const prior of [false, true]) {
    test('a concurrent runtime replacement during rollback is preserved: ' + replaced + ', prior=' + prior, () => {
      const o = sandbox();
      try {
        if (prior) {
          for (const name of runtimeNames) fs.writeFileSync(path.join(o.client, 'scripts', name), 'prior bytes for ' + name);
        }
        const replacedTarget = path.join(o.client, 'scripts', replaced);
        const preload = path.join(o.home, 'rollback-race.cjs');
        fs.writeFileSync(preload, `
const fs = require('node:fs');
const rename = fs.renameSync;
const link = fs.linkSync;
let failed = false;
let fired = false;
const target = ${JSON.stringify(replacedTarget)};
fs.linkSync = function(from, to) {
  if (to === ${JSON.stringify(o.settings)} && String(from).includes('.tmp-')) {
    failed = true;
    throw new Error('injected settings failure');
  }
  return link.call(this, from, to);
};
fs.renameSync = function(from, to) {
  if (failed && !fired && from === target) {
    fired = true;
    fs.writeFileSync(target, 'concurrent script bytes');
  }
  return rename.call(this, from, to);
};
`);
        const r = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
          encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
        });
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.equal(fs.readFileSync(replacedTarget, 'utf8'), 'concurrent script bytes');
        assert.match(r.stderr, /回滚未完成/);
        for (const name of runtimeNames.filter(name => name !== replaced)) {
          const target = path.join(o.client, 'scripts', name);
          assert.equal(fs.existsSync(target), prior, name);
          if (prior) assert.equal(fs.readFileSync(target, 'utf8'), 'prior bytes for ' + name);
        }
      } finally { cleanup(o); }
    });
  }
}

for (const unchanged of [false, true]) {
  test('runtime changes during group publication reject settings: unchanged=' + unchanged, () => {
    const o = sandbox();
    try {
      const before = fs.readFileSync(o.settings);
      if (unchanged) fs.copyFileSync(path.join(root, 'scripts', runtimeNames[0]), o.target);
      const lastTarget = path.join(o.client, 'scripts', runtimeNames.at(-1));
      const preload = path.join(o.home, 'runtime-publication-race.cjs');
      fs.writeFileSync(preload, `
const fs = require('node:fs');
const link = fs.linkSync;
fs.linkSync = function(from, to) {
  if (to === ${JSON.stringify(lastTarget)} && String(from).includes('.tmp-')) {
    fs.writeFileSync(${JSON.stringify(o.target)}, 'concurrent script bytes');
  }
  return link.call(this, from, to);
};
`);
      const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
        encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
      });
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, /运行时脚本存在并发变更/);
      assert.deepEqual(fs.readFileSync(o.settings), before);
      assert.equal(fs.readFileSync(o.target, 'utf8'), 'concurrent script bytes');
      for (const name of runtimeNames.slice(1)) {
        assert.equal(fs.existsSync(path.join(o.client, 'scripts', name)), false, name);
      }
      assert.equal(fs.existsSync(o.store), false);
    } finally { cleanup(o); }
  });
}

test('rollback preserves a different file object even when its bytes match the published script', () => {
  const o = sandbox();
  try {
    const before = fs.readFileSync(o.settings);
    const preload = path.join(o.home, 'rollback-file-identity.cjs');
    fs.writeFileSync(preload, `
const fs = require('node:fs');
const rename = fs.renameSync;
const link = fs.linkSync;
let failed = false;
let fired = false;
const target = ${JSON.stringify(o.target)};
fs.linkSync = function(from, to) {
  if (to === ${JSON.stringify(o.settings)} && String(from).includes('.tmp-')) {
    failed = true;
    throw new Error('injected settings failure');
  }
  return link.call(this, from, to);
};
fs.renameSync = function(from, to) {
  if (failed && !fired && from === target) {
    fired = true;
    const replacement = target + '.concurrent';
    fs.copyFileSync(target, replacement);
    fs.unlinkSync(target);
    rename.call(this, replacement, target);
  }
  return rename.call(this, from, to);
};
`);
    const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
      encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /检测到并发变更/);
    assert.deepEqual(fs.readFileSync(o.settings), before);
    assert.equal(fs.existsSync(o.target), false);
    const recoveryPath = result.stderr.match(/无法恢复原路径：(.+?)：恢复路径已被并发替换/)?.[1];
    assert.ok(recoveryPath, result.stderr);
    assert.deepEqual(fs.readFileSync(recoveryPath), fs.readFileSync(path.join(root, 'scripts', runtimeNames[0])));
    for (const name of runtimeNames.slice(1)) {
      assert.equal(fs.existsSync(path.join(o.client, 'scripts', name)), false, name);
    }
  } finally { cleanup(o); }
});

test('rollback checks an opened file handle when the recovery path is replaced after lstat', () => {
  const o = sandbox();
  try {
    const before = fs.readFileSync(o.settings);
    const preload = path.join(o.home, 'rollback-lstat-race.cjs');
    fs.writeFileSync(preload, `
const fs = require('node:fs');
const path = require('node:path');
const lstat = fs.lstatSync;
const link = fs.linkSync;
const rename = fs.renameSync;
const copyFile = fs.copyFileSync;
const target = ${JSON.stringify(o.target)};
let failed = false;
let replaced = false;
fs.linkSync = function(from, to) {
  if (to === ${JSON.stringify(o.settings)} && String(from).includes('.tmp-')) {
    failed = true;
    throw new Error('injected settings failure');
  }
  return link.call(this, from, to);
};
fs.lstatSync = function(file, ...args) {
  const name = String(file);
  if (failed && !replaced && path.basename(name).startsWith('continuity.cjs.rollback-')) {
    replaced = true;
    const original = name + '.concurrent-original';
    rename.call(this, name, original);
    copyFile.call(this, original, name);
  }
  return lstat.call(this, file, ...args);
};
`);
    const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], {
      encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o),
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /检测到并发变更/);
    assert.deepEqual(fs.readFileSync(o.settings), before);
    assert.equal(fs.existsSync(o.target), false);
    const recoveryPath = [...result.stderr.matchAll(/CONTINUITY_INSTALL_RECOVERY_FILE: (.+)/g)]
      .map(match => match[1])
      .find(file => path.basename(file).startsWith('continuity.cjs.rollback-'))
      || result.stderr.match(/无法恢复原路径：(.+?)：恢复路径已被并发替换/)?.[1];
    assert.ok(recoveryPath, result.stderr);
    const originalPath = recoveryPath + '.concurrent-original';
    assert.equal(fs.existsSync(originalPath), true);
    const source = fs.readFileSync(path.join(root, 'scripts', runtimeNames[0]));
    assert.deepEqual(fs.readFileSync(originalPath), source);
    assert.deepEqual(fs.readFileSync(recoveryPath), source);
    assert.notEqual(fs.statSync(originalPath).ino, fs.statSync(recoveryPath).ino);
    for (const name of runtimeNames.slice(1)) {
      assert.equal(fs.existsSync(path.join(o.client, 'scripts', name)), false, name);
    }
  } finally { cleanup(o); }
});

test('--yes 默认写入 auto-bind 策略', () => {
  const o = sandbox();
  try {
    const result = run(o, ['--yes']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const policy = JSON.parse(fs.readFileSync(path.join(o.store, 'auto-bind.json'), 'utf8'));
    assert.deepEqual(policy, { schema: 1, enabled: true });
    assert.match(result.stdout, /自动绑定：已开启/);
  } finally { cleanup(o); }
});

test('dry-run 不写 auto-bind 策略', () => {
  const o = sandbox();
  try {
    const before = fs.readFileSync(o.settings);
    const result = run(o, ['--yes', '--dry-run']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertRuntimeFiles(o, false);
    assert.deepEqual(fs.readFileSync(o.settings), before);
    assert.equal(fs.existsSync(path.join(o.store, 'auto-bind.json')), false);
    assert.match(result.stdout, /自动绑定：开启/);
  } finally { cleanup(o); }
});

test('显式关闭的 auto-bind 策略不被重开', () => {
  const o = sandbox();
  try {
    fs.mkdirSync(o.store, { recursive: true });
    const file = path.join(o.store, 'auto-bind.json');
    const prior = JSON.stringify({ schema: 1, enabled: false }, null, 2) + '\n';
    fs.writeFileSync(file, prior);
    const result = run(o, ['--yes']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertRuntimeFiles(o, true);
    assert.equal(fs.readFileSync(file, 'utf8'), prior);
    assert.match(result.stdout, /保留此前的显式关闭/);
  } finally { cleanup(o); }
});

test('--no-auto-bind 只接线不写策略', () => {
  const o = sandbox();
  try {
    const result = run(o, ['--yes', '--no-auto-bind']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertRuntimeFiles(o, true);
    assert.equal(fs.existsSync(path.join(o.store, 'auto-bind.json')), false);
    assert.match(result.stdout, /未开启（--no-auto-bind）/);
    const settings = JSON.parse(fs.readFileSync(o.settings, 'utf8'));
    assert.ok(settings.hooks.UserPromptSubmit.length >= 1);
  } finally { cleanup(o); }
});

test('损坏的 auto-bind 策略被重写为开启', () => {
  const o = sandbox();
  try {
    fs.mkdirSync(o.store, { recursive: true });
    const file = path.join(o.store, 'auto-bind.json');
    fs.writeFileSync(file, '{bad');
    const result = run(o, ['--yes']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schema: 1, enabled: true });
  } finally { cleanup(o); }
});

test('运行期 hook 自动绑定，显式 disable 后不再重开', () => {
  const o = sandbox();
  try {
    const result = run(o, ['--yes']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertRuntimeFiles(o, true);
    assertInstalledRuntime(o);
  } finally { cleanup(o); }
});

test('catalog installation includes the continuity installer runtime closure', () => {
  const o = sandbox();
  try {
    const childEnv = env(o);
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/pkg-catalog.cjs'), 'install', 'script:install-continuity.cjs', '--apply', '--catalog', path.join(root, 'catalog.json')], { env: childEnv, encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertRuntimeFiles(o, true);
    const installed = path.join(o.client, 'scripts/install-continuity.cjs');
    const preview = spawnSync(process.execPath, [installed, '--client-root', o.client, '--yes', '--dry-run'], { env: childEnv, encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS });
    assert.equal(preview.status, 0, preview.stdout + preview.stderr);
    const enable = spawnSync(process.execPath, [installed, '--client-root', o.client, '--yes'], { env: childEnv, encoding: 'utf8', timeout: INSTALLER_OPERATION_TIMEOUT_MS });
    assert.equal(enable.status, 0, enable.stdout + enable.stderr);
    assertInstalledRuntime(o);
  } finally { cleanup(o); }
});

test('unsupported Node keeps the original mode and writes nothing', () => {
  const o = sandbox();
  try {
    const preload = path.join(o.home, 'no-sqlite.cjs');
    fs.writeFileSync(preload, 'const Module=require("node:module"),load=Module._load;Module._load=function(request,...rest){if(request==="node:sqlite")throw new Error("unsupported");return load.call(this,request,...rest);};');
    const result = spawnSync(process.execPath, ['--require', preload, installer, '--client-root', o.client, '--yes'], { encoding: 'utf8', input: '', timeout: INSTALLER_OPERATION_TIMEOUT_MS, env: env(o) });
    assert.equal(result.status, 3, result.stdout + result.stderr);
    assert.match(result.stderr, /保持原有方式/);
    assertRuntimeFiles(o, false);
    assert.equal(fs.existsSync(o.settings), true);
    assert.equal(fs.existsSync(path.join(o.store, 'auto-bind.json')), false);
  } finally { cleanup(o); }
});
