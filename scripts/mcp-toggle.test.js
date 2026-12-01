#!/usr/bin/env node
'use strict';
// mcp-toggle.cjs 的自测：仅沙箱 HOME/QODER_HOME；确定性 preload 注入备份、发布和并发故障。
// 覆盖精确字节、参数拒绝、条件回滚、重定向拒绝、保留策略与无敏感内容输出。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'mcp-toggle.cjs');
const ROOT = path.join(os.tmpdir(), `mcp-toggle-sb-${process.pid}-${Date.now()}`);
const CLIENT = path.join(ROOT, '.qoder');
const SETTINGS = path.join(CLIENT, 'settings.json');
const FIXTURE = {
  mcpServers: {
    dbhub: { type: 'stdio', command: 'node', args: ['dbhub.js'] },
    'cua-driver': { type: 'stdio', command: 'cua.exe' },
    'workflow-ops': { command: 'node', args: ['index.js'] },
    Context7: { type: 'http', url: 'https://example.invalid/mcp', disabled: true },
  },
};
fs.mkdirSync(CLIENT, { recursive: true });
fs.writeFileSync(SETTINGS, JSON.stringify(FIXTURE, null, 2) + '\n');

const ENV = { ...process.env, QODER_HOME: CLIENT, HOME: ROOT, USERPROFILE: ROOT, BACKUP_NO_RECYCLE: '1', CI: 'true' };
const run = (args, env = ENV) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 30000, env });
const sha = (file = SETTINGS) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const backups = (dir = CLIENT) => fs.readdirSync(dir).filter((name) => /^settings\.json\.bak/.test(name));
const read = (file = SETTINGS) => JSON.parse(fs.readFileSync(file, 'utf8'));

let fail = 0;
let passed = 0;
let skipped = 0;
const check = (label, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' :: ' + detail : ''}`);
  if (!ok) fail += 1;
  else passed += 1;
};
const skip = (label, reason) => { skipped += 1; console.log(`SKIP  ${label} :: ${reason}`); };

const hash1 = sha();
const r1 = run(['--list', '--json']);
let j1 = {};
try { j1 = JSON.parse(r1.stdout); } catch {}
const servers1 = j1.sides && j1.sides[0] ? j1.sides[0].servers : [];
check('① --list --json 列出 4 个 server 且 Context7 为 disabled',
  r1.status === 0 && servers1.length === 4 && (servers1.find((s) => s.name === 'Context7') || {}).disabled === true,
  `exit=${r1.status}; error=${r1.error?.code || 'none'}; stderr=${String(r1.stderr || '').trim().slice(0, 1200)}`);
check('①-补 list 不写盘、不备份', sha() === hash1 && backups().length === 0);

const r2 = run(['--disable', 'dbhub']);
check('② 预览提及 dbhub 且不写盘/不备份',
  r2.status === 0 && /dbhub/.test(r2.stdout) && sha() === hash1 && backups().length === 0,
  `exit=${r2.status}; error=${r2.error?.code || 'none'}; stderr=${String(r2.stderr || '').trim().slice(0, 1200)}`);

const r3 = run(['--disable', 'dbhub', '--apply']);
const after3 = read();
check('③ --disable --apply 写入 disabled 且有备份',
  r3.status === 0 && after3.mcpServers.dbhub.disabled === true && backups().length === 1,
  `exit=${r3.status}`);

const hash4 = sha();
const count4 = backups().length;
const r4 = run(['--disable', 'dbhub', '--apply']);
check('④ 重复禁用幂等：无写盘、无新备份',
  r4.status === 0 && sha() === hash4 && backups().length === count4,
  `exit=${r4.status}`);

const r5 = run(['--enable', 'dbhub', '--apply']);
const after5 = read();
check('⑤ --enable --apply 移除 disabled 键',
  r5.status === 0 && !Object.prototype.hasOwnProperty.call(after5.mcpServers.dbhub, 'disabled'),
  `exit=${r5.status}`);

const hash6 = sha();
const count6 = backups().length;
const r6 = run(['--disable', 'missing-server']);
check('⑥ 未知 server：exit 1 且不写盘',
  r6.status === 1 && sha() === hash6 && backups().length === count6,
  `exit=${r6.status}`);

const CORRUPT = path.join(ROOT, 'corrupt');
fs.mkdirSync(CORRUPT, { recursive: true });
fs.writeFileSync(path.join(CORRUPT, 'settings.json'), '{ not json');
const r7 = spawnSync(process.execPath, [SCRIPT, '--disable', 'dbhub', '--apply'], {
  encoding: 'utf8',
  env: { ...ENV, QODER_HOME: CORRUPT },
});
check('⑦ 损坏 JSON：exit 1 且文件不变',
  r7.status === 1 && fs.readFileSync(path.join(CORRUPT, 'settings.json'), 'utf8') === '{ not json',
  `exit=${r7.status}`);

const ONE = path.join(ROOT, 'one');
const ONE_CLIENT = path.join(ONE, '.qoder');
fs.mkdirSync(ONE_CLIENT, { recursive: true });
fs.writeFileSync(path.join(ONE_CLIENT, 'settings.json'), JSON.stringify(FIXTURE, null, 2) + '\n');
const r8 = spawnSync(process.execPath, [SCRIPT, '--list', '--both', '--json'], {
  encoding: 'utf8',
  env: { ...ENV, QODER_HOME: ONE_CLIENT },
});
let j8 = {};
try { j8 = JSON.parse(r8.stdout); } catch {}
check('⑧ --both 只有一侧：只处理存在侧、不创建另一侧',
  r8.status === 0 && j8.sides.length === 1 && !fs.existsSync(path.join(ONE, '.qoder-cn')),
  `exit=${r8.status}`);

const r9a = run(['--bogus']);
const r9b = run(['--enable']);
const r9c = run(['--config-dir', CLIENT, '--both']);
check('⑨ 非法参数 / 缺名称 / 互斥开关：exit 2',
  r9a.status === 2 && r9b.status === 2 && r9c.status === 2,
  `exit=${r9a.status}/${r9b.status}/${r9c.status}`);

const hash10 = sha();
const count10 = backups().length;
const r10 = run(['--enable', 'dbhub']);
check('⑩ 预览路径绝不调用备份',
  r10.status === 0 && sha() === hash10 && backups().length === count10,
  `exit=${r10.status}`);

// 每个故障用独立 HOME；preload 只拦截该子进程的 fixture 路径，不是生产测试后门。
const assert = require('assert/strict');
const SECRET = 'TEST-SECRET-mcp-toggle-do-not-print';
const UTF8_BOM = String.fromCharCode(0xfeff);
function sandbox(label, options = {}) {
  const home = path.join(ROOT, label);
  const client = path.join(home, '.qoder');
  const other = path.join(home, '.qoder-cn');
  const data = {
    ...JSON.parse(JSON.stringify(FIXTURE)),
    providers: { custom: { apiKey: SECRET, endpoint: 'https://example.invalid/private' } },
    permissions: { allow: ['private-tool'], deny: ['dangerous-tool'] },
    hooks: { Stop: [{ hooks: [{ command: 'private-hook', timeout: 90 }] }] },
    localCustomization: { untouched: true, values: ['中文', '$quoted'] },
  };
  Object.assign(data.mcpServers.dbhub, { env: { TOKEN: SECRET }, includeTools: ['query'], excludeTools: ['drop'] });
  const eol = options.crlf ? '\r\n' : '\n';
  const original = Buffer.from((options.bom ? UTF8_BOM : '') + JSON.stringify(data, null, 2).replace(/\n/g, eol) + eol);
  fs.mkdirSync(client, { recursive: true });
  fs.writeFileSync(path.join(client, 'settings.json'), original);
  if (options.both) {
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'settings.json'), original);
  }
  return {
    home, client, other, data, original, file: path.join(client, 'settings.json'), second: path.join(other, 'settings.json'),
    env: { ...ENV, HOME: home, USERPROFILE: home, QODER_HOME: client },
  };
}
function scenario(label, fn) {
  try { fn(); check(label, true); } catch (error) { check(label, false, error.message); }
}
function intended(fixture, disabled = true) {
  const data = JSON.parse(JSON.stringify(fixture.data));
  if (disabled) data.mcpServers.dbhub.disabled = true;
  else delete data.mcpServers.dbhub.disabled;
  const source = fixture.original.toString('utf8');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const trailing = /\s*$/.exec(source)[0];
  return Buffer.from((source.startsWith(UTF8_BOM) ? UTF8_BOM : '') + JSON.stringify(data, null, 2).replace(/\n/g, eol) + trailing);
}
const stages = (dir) => fs.readdirSync(dir).filter((name) => /^\.settings\.json\.mcp-toggle-/.test(name));
function noSecrets(result, descriptors = []) {
  const output = `${result.stdout}${result.stderr}`;
  assert(!output.includes(SECRET), 'settings 内容不得泄露到输出');
  for (const descriptor of descriptors) {
    assert(!output.includes(descriptor) && !output.includes(Buffer.from(descriptor, 'utf8').toString('base64')), '安全描述符不得泄露到输出');
  }
}
function securityEnv(env) {
  const path = require('path');
  const copy = { ...env };
  for (const key of Object.keys(copy)) if (/^(?:PSModulePath|WinPSModulePath)$/i.test(key)) delete copy[key];
  copy.PSModulePath = path.join(copy.SystemRoot || copy.SYSTEMROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');
  return copy;
}
function preloadFixture(securityEnv) {
  const fs = require('fs');
  const path = require('path');
  const cp = require('child_process');
  if (path.basename(process.argv[1] || '') !== 'mcp-toggle.cjs') return;
  const mode = process.env.MCP_TOGGLE_FIXTURE_MODE;
  const first = path.join(process.env.QODER_HOME, 'settings.json');
  const second = path.join(path.dirname(process.env.QODER_HOME), '.qoder-cn', 'settings.json');
  const competitor = Buffer.from(process.env.MCP_TOGGLE_FIXTURE_BYTES || '', 'base64');
  const write = fs.writeFileSync;
  const writeSync = fs.writeSync;
  const fsync = fs.fsyncSync;
  const fchmod = fs.fchmodSync;
  const fchown = fs.fchownSync;
  const posixOwnership = mode.startsWith('posix-') ? fs.statSync(first, { bigint: true }) : null;
  const rename = fs.renameSync;
  const open = fs.openSync;
  const close = fs.closeSync;
  const lstat = fs.lstatSync;
  const spawn = cp.spawnSync;
  const openedStages = new Map();
  const stageWrites = new Map();
  const trace = (event) => { if (process.env.MCP_TOGGLE_FIXTURE_TRACE) fs.appendFileSync(process.env.MCP_TOGGLE_FIXTURE_TRACE, `${event}\n`); };
  function changeFixtureAcl(file) {
    const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  Import-Module ([IO.Path]::Combine($PSHOME, 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop
  $PSModuleAutoLoadingPreference = 'None'
  $file = $env:MCP_TOGGLE_FIXTURE_ACL_FILE
  $acl = [System.IO.File]::GetAccessControl($file)
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRuleSpecific($rule) }
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'Allow')
  $acl.SetAccessRule($rule)
  [System.IO.File]::SetAccessControl($file, $acl)
} catch { exit 1 }
`;
    const result = spawn(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { encoding: 'utf8', timeout: 10000, windowsHide: true, env: { ...securityEnv(process.env), MCP_TOGGLE_FIXTURE_ACL_FILE: file } });
    if (result.status !== 0) throw new Error('sandbox ACL race injector failed');
    trace('fixture-acl-changed');
  }
  function changeFixtureGroup(file) {
    const stat = fs.statSync(file, { bigint: true });
    const gid = stat.gid === BigInt(process.getgid()) ? posixOwnership.gid : BigInt(process.getgid());
    fs.chownSync(file, Number(stat.uid), Number(gid));
    trace('fixture-group-changed');
  }
  let backups = 0;
  let publications = 0;
  fs.lstatSync = function (file, options) {
    if (String(file) === first) {
      if (mode === 'reject-settings-read') throw new Error('参数错误必须先于 settings 读取');
      if (mode === 'file-symlink') {
        const stat = lstat.call(this, file, options);
        stat.isSymbolicLink = () => true;
        return stat;
      }
    }
    return lstat.call(this, file, options);
  };
  fs.openSync = function (file, flags, permissions) {
    const target = String(file);
    if (mode === 'second-stage-fail' && flags === 'wx' && path.dirname(target) === path.dirname(second)) {
      throw Object.assign(new Error('injected stage failure'), { code: 'EIO' });
    }
    const fd = open.call(this, file, flags, permissions);
    if (flags === 'wx' && /^\.settings\.json\.mcp-toggle-/.test(path.basename(target))) openedStages.set(fd, target);
    return fd;
  };
  fs.closeSync = function (fd) {
    const stage = openedStages.get(fd);
    const count = stageWrites.get(fd);
    const result = close.call(this, fd);
    openedStages.delete(fd);
    stageWrites.delete(fd);
    if (mode === 'stage-replace-prefix' && stage && count === 1) {
      const replacement = `${stage}.competitor`;
      write(replacement, fs.readFileSync(stage));
      rename(replacement, stage);
      trace('prefix-replaced');
    }
    return result;
  };
  const partialModes = ['stage-enospc-partial', 'stage-replace-prefix', 'stage-rewrite-prefix', 'stage-acl-after-prefix', 'posix-stage-after-prefix'];
  fs.writeSync = function (fd, bytes, offset = 0, length = bytes.length - offset, position) {
    const stage = openedStages.get(fd);
    if (stage && posixOwnership) {
      const stat = fs.fstatSync(fd, { bigint: true });
      if (stat.uid !== posixOwnership.uid || stat.gid !== posixOwnership.gid) throw new Error('private bytes require original uid/gid first');
    }
    if (stage && !stage.includes('rollback')) {
      const count = stageWrites.get(fd) || 0;
      if (mode === 'stage-short-writes') {
        const actual = writeSync.call(this, fd, bytes, offset, Math.min(64, length), position);
        trace(`short-write=${actual}`);
        return actual;
      }
      if (mode === 'stage-zero-fail') { trace('zero-failure'); throw Object.assign(new Error('injected no-space failure'), { code: 'ENOSPC' }); }
      if (partialModes.includes(mode)) {
        if (count === 0) {
          const actual = writeSync.call(this, fd, bytes, offset, Math.min(64, length), position);
          stageWrites.set(fd, count + 1);
          trace(`prefix-written=${actual}`);
          return actual;
        }
        if (mode === 'stage-rewrite-prefix') {
          const prefix = Buffer.from(competitor.subarray(0, 64));
          prefix[0] ^= 0xff; // replacement JSON shares the leading bytes; force a real differing prefix.
          write(stage, prefix);
          trace('prefix-rewritten');
        }
        if (mode === 'stage-acl-after-prefix') changeFixtureAcl(stage);
        if (mode === 'posix-stage-after-prefix') changeFixtureGroup(stage);
        trace('partial-failure');
        throw Object.assign(new Error('injected no-space failure'), { code: 'ENOSPC' });
      }
      if (mode === 'stage-corrupt-unrelated') {
        const changed = Buffer.from(bytes.subarray(offset, offset + length).toString('utf8').replace('"untouched": true', '"untouched": null'));
        if (changed.length !== length || changed.equals(bytes.subarray(offset, offset + length))) throw new Error('corruption injector must change equal-length bytes');
        trace('stage-corrupted');
        return writeSync.call(this, fd, changed, 0, changed.length, position);
      }
    }
    return writeSync.call(this, fd, bytes, offset, length, position);
  };
  fs.fchownSync = function (fd, uid, gid) {
    const stage = openedStages.get(fd);
    if (stage && posixOwnership) {
      if (fs.fstatSync(fd).size !== 0) throw new Error('ownership copy must precede private stage bytes');
      trace(stage.includes('rollback') ? 'fchown-empty-rollback' : 'fchown-empty-publish');
      if (mode === 'posix-fchown-fail') throw Object.assign(new Error('injected chown failure'), { code: 'EPERM' });
      if (mode === 'posix-fchown-noop') return;
    }
    return fchown.call(this, fd, uid, gid);
  };
  fs.fchmodSync = function (fd, permissions) {
    if (mode === 'stage-fchmod-fail' && openedStages.has(fd)) {
      trace('fchmod-failure');
      throw Object.assign(new Error('injected fchmod failure'), { code: 'EACCES' });
    }
    return fchmod.call(this, fd, permissions);
  };
  fs.fsyncSync = function (fd) {
    if (mode === 'stage-fsync-fail' && openedStages.has(fd)) {
      trace('fsync-failure');
      throw Object.assign(new Error('injected fsync failure'), { code: 'EIO' });
    }
    return fsync.call(this, fd);
  };
  fs.writeFileSync = function (file, bytes, options) {
    if ((String(file) === first || String(file) === second) && mode === 'forbid-inplace') {
      throw new Error('truncate-in-place is forbidden');
    }
    const stage = openedStages.get(file);
    if (stage && !stage.includes('rollback') && (partialModes.includes(mode) || mode === 'stage-zero-fail' || mode === 'stage-corrupt-unrelated')) {
      const buffer = Buffer.from(bytes);
      for (let offset = 0; offset < buffer.length;) offset += fs.writeSync(file, buffer, offset, buffer.length - offset);
      return;
    }
    return write.call(this, file, bytes, options);
  };
  cp.spawnSync = function (command, args, options) {
    if (Array.isArray(args) && path.basename(args[0] || '') === 'backup-file.js') {
      backups += 1;
      if (mode === 'second-backup-fail' && backups === 2) return { status: 9, stderr: process.env.MCP_TOGGLE_FIXTURE_SECRET, stdout: '' };
      if (mode === 'backup-edit-before' && backups === 1) write(first, competitor);
      const result = spawn.call(this, command, args, options);
      if (mode === 'backup-edit-after' && backups === 1) write(first, competitor);
      if (mode === 'backup-replace-same-bytes' && backups === 1) {
        const replacement = path.join(path.dirname(first), '.competitor.json');
        write(replacement, fs.readFileSync(first));
        rename(replacement, first);
      }
      if (mode === 'first-edit-during-second-backup' && backups === 2) write(first, competitor);
      if (mode === 'backup-corrupt' && backups === 1) {
        const match = /\[备份\] (.+)/.exec(result.stdout || '');
        if (match) write(match[1].trim(), competitor);
      }
      if (mode === 'settings-acl-after-backup' && backups === 1) changeFixtureAcl(first);
      if (mode === 'posix-after-backup' && backups === 1) changeFixtureGroup(first);
      return result;
    }
    const requestText = options && options.env && options.env.MCP_TOGGLE_SECURITY_REQUEST;
    if (requestText) {
      const request = JSON.parse(requestText);
      trace(`security-${request.operation}`);
      if (mode === 'stage-acl-copy-fail' && request.operation === 'copy') {
        if (fs.statSync(request.file).size !== 0) throw new Error('ACL copy must precede private stage bytes');
        trace('acl-copy-failed-empty');
        return { status: 1, stdout: request.descriptor, stderr: `${request.before} ${process.env.MCP_TOGGLE_FIXTURE_SECRET}` };
      }
    }
    return spawn.call(this, command, args, options);
  };
  fs.renameSync = function (source, destination) {
    const target = String(destination);
    const stage = String(source);
    if ((target === first || target === second) && /^\.settings\.json\.mcp-toggle-/.test(path.basename(stage))) {
      // rollback 暂存文件名包含 rollback，不计入向前发布次数。
      if (!/rollback/.test(path.basename(stage))) {
        publications += 1;
        if ((mode === 'second-publish-fail' || mode === 'concurrent-after-first' || mode === 'replace-after-first' || mode === 'replace-same-bytes-after-first' || mode === 'posix-rollback') && publications === 2) {
          const error = new Error(process.env.MCP_TOGGLE_FIXTURE_SECRET || 'injected publication failure');
          error.code = 'EIO';
          throw error;
        }
        if (mode === 'rollback-fail' && publications === 2) throw Object.assign(new Error('injected publication failure'), { code: 'EIO' });
        const result = rename.call(this, source, destination);
        if (publications === 1 && mode === 'settings-acl-after-first') changeFixtureAcl(first);
        if (publications === 1 && mode === 'posix-after-first') changeFixtureGroup(first);
        if (publications === 1 && mode === 'concurrent-after-first') write(first, competitor);
        if (publications === 1 && (mode === 'replace-after-first' || mode === 'replace-same-bytes-after-first')) {
          const replacement = path.join(path.dirname(first), '.competitor.json');
          write(replacement, mode === 'replace-after-first' ? competitor : fs.readFileSync(first));
          rename(replacement, first);
        }
        if (publications === 1 && mode === 'edit-second-after-first') write(second, competitor);
        if (publications === 1 && mode === 'unrelated-edit-after-first') {
          write(first, fs.readFileSync(first, 'utf8').replace('"untouched": true', '"untouched": false'));
        }
        if (publications === 1 && mode === 'publish-then-throw') throw Object.assign(new Error('injected post-rename error'), { code: 'EIO' });
        return result;
      }
      if (mode === 'rollback-fail') throw Object.assign(new Error('injected rollback failure'), { code: 'EIO' });
    }
    return rename.call(this, source, destination);
  };
}
const PRELOAD = path.join(ROOT, 'failure-preload.cjs');
fs.writeFileSync(PRELOAD, `(${preloadFixture.toString()})(${securityEnv.toString()});\n`);
function injected(fixture, mode, args = ['--disable', 'dbhub', '--both', '--apply', '--json'], bytes) {
  const replacement = bytes || Buffer.from(JSON.stringify({ ...fixture.data, concurrentWriter: SECRET }, null, 2) + '\n');
  const traceFile = path.join(fixture.home, 'preload-trace.txt');
  const result = spawnSync(process.execPath, ['--require', PRELOAD, SCRIPT, ...args], {
    encoding: 'utf8', timeout: 30000,
    env: { ...fixture.env, MCP_TOGGLE_FIXTURE_MODE: mode, MCP_TOGGLE_FIXTURE_BYTES: replacement.toString('base64'), MCP_TOGGLE_FIXTURE_SECRET: SECRET, MCP_TOGGLE_FIXTURE_TRACE: traceFile },
  });
  noSecrets(result);
  return { result, replacement, trace: fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '' };
}

scenario('⑪ 显式 action 互斥且不得重复，exit 2 / 零副作用', () => {
  const fixture = sandbox('selector-conflicts');
  for (const selectors of [
    ['--list', '--disable', 'dbhub'], ['--enable', 'dbhub', '--list'],
    ['--enable', 'dbhub', '--disable', 'dbhub'], ['--list', '--list'],
    ['--disable', 'dbhub', '--disable', 'dbhub'], ['--enable', 'dbhub', '--enable', 'Context7'],
  ]) {
    const result = run([...selectors, '--apply', '--json'], fixture.env);
    assert.equal(result.status, 2, JSON.stringify(selectors));
    assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
    assert.equal(backups(fixture.client).length, 0);
  }
  assert.equal(run(['--json'], fixture.env).status, 0, '未指定 action 仍默认 list');
});
scenario('⑫ 精确 BOM/CRLF 与未涉及的配置/工具过滤器保留', () => {
  const fixture = sandbox('bom-crlf', { bom: true, crlf: true });
  const result = run(['--disable', 'dbhub', '--apply', '--json'], fixture.env);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert.deepEqual(fs.readFileSync(path.join(fixture.client, backups(fixture.client)[0])), fixture.original);
  noSecrets(result);
  assert.equal(stages(fixture.client).length, 0);
});
for (const mode of ['backup-edit-before', 'backup-edit-after', 'first-edit-during-second-backup']) scenario(`⑬ 备份期间并发改动必须拒绝 ${mode}`, () => {
  const fixture = sandbox(mode, { both: true });
  const { result, replacement } = injected(fixture, mode);
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(fs.readFileSync(fixture.file), replacement);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /CONFLICT|冲突|变化/);
  assert.equal(stages(fixture.client).length + stages(fixture.other).length, 0);
});
scenario('⑭ 第二侧备份失败前第一侧不得发布', () => {
  const fixture = sandbox('second-backup-fail', { both: true });
  const { result } = injected(fixture, 'second-backup-fail');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /未发布|published=0/);
  assert.equal(stages(fixture.client).length + stages(fixture.other).length, 0);
});
scenario('⑮ 备份实际字节损坏必须阻止发布', () => {
  const fixture = sandbox('backup-corrupt', { both: true });
  const { result } = injected(fixture, 'backup-corrupt');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /备份|BACKUP/);
});
scenario('⑯ 第二侧发布失败，只回滚本次发布且恢复原始字节', () => {
  const fixture = sandbox('second-publish-fail', { both: true, bom: true, crlf: true });
  const { result } = injected(fixture, 'second-publish-fail');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /rolledBack=1|已回滚/);
  assert.equal(stages(fixture.client).length + stages(fixture.other).length, 0);
});
for (const mode of ['concurrent-after-first', 'replace-after-first']) scenario(`⑰ 首次发布后其他写者不可被回滚覆盖 ${mode}`, () => {
  const fixture = sandbox(mode, { both: true });
  const { result, replacement } = injected(fixture, mode);
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), replacement);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /CONFLICT|冲突/);
  assert.match(result.stderr, /partial|部分/);
  assert.equal(stages(fixture.client).length + stages(fixture.other).length, 0);
});
scenario('⑱ 回滚失败必须报告部分状态并保留实际已发布内容', () => {
  const fixture = sandbox('rollback-fail', { both: true });
  const { result } = injected(fixture, 'rollback-fail');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /partial|部分/);
  assert.match(result.stderr, /rollbackFailed=1|回滚失败/);
});
scenario('⑲ hardlink / 非常规文件不允许成为发布目标', () => {
  const fixture = sandbox('hardlink');
  const alias = path.join(fixture.home, 'settings-alias.json');
  fs.linkSync(fixture.file, alias);
  const result = run(['--disable', 'dbhub', '--apply'], fixture.env);
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(alias), fixture.original);
  assert.equal(backups(fixture.client).length, 0);
  fs.unlinkSync(fixture.file);
  fs.mkdirSync(fixture.file);
  assert.equal(run(['--disable', 'dbhub', '--apply'], fixture.env).status, 1);
});
scenario('⑳ 目录 junction 重定向拒绝（无需 Windows symlink 特权）', () => {
  const fixture = sandbox('junction');
  const real = path.join(fixture.home, 'real-client');
  fs.renameSync(fixture.client, real);
  fs.symlinkSync(real, fixture.client, process.platform === 'win32' ? 'junction' : 'dir');
  const result = run(['--disable', 'dbhub', '--apply'], fixture.env);
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(path.join(real, 'settings.json')), fixture.original);
  assert.equal(backups(real).length, 0);
});
scenario('㉑ 预览/幂等不产生副作用，备份按同源最多三份/七天裁剪', () => {
  const fixture = sandbox('retention');
  for (let i = 0; i < 4; i += 1) {
    const old = `${fixture.file}.bak-old-${i}`;
    fs.writeFileSync(old, fixture.original);
    const time = new Date(Date.now() - (10 + i) * 86400000);
    fs.utimesSync(old, time, time);
  }
  const before = backups(fixture.client);
  const preview = run(['--disable', 'dbhub'], fixture.env);
  assert.equal(preview.status, 0);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(backups(fixture.client), before);
  for (let i = 0; i < 6; i += 1) {
    const result = run([i % 2 ? '--enable' : '--disable', 'dbhub', '--apply'], fixture.env);
    assert.equal(result.status, 0, result.stderr);
    noSecrets(result);
    assert(backups(fixture.client).length >= 1 && backups(fixture.client).length <= 3);
    assert(!backups(fixture.client).some((name) => name.includes('bak-old')));
  }
  const bytes = fs.readFileSync(fixture.file);
  const retained = backups(fixture.client);
  assert.equal(run(['--enable', 'dbhub', '--apply'], fixture.env).status, 0);
  assert.deepEqual(fs.readFileSync(fixture.file), bytes);
  assert.deepEqual(backups(fixture.client), retained);
  assert.equal(stages(fixture.client).length, 0);
});

scenario('㉒ 参数拒绝在 settings 首次读取之前', () => {
  const fixture = sandbox('selectors-before-read');
  const { result } = injected(fixture, 'reject-settings-read', ['--disable', 'dbhub', '--list', '--apply']);
  assert.equal(result.status, 2);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(backups(fixture.client).length, 0);
});
scenario('㉓ 两侧正常发布与完整字节/身份验证，不 truncate-in-place', () => {
  const fixture = sandbox('both-success', { both: true, bom: true, crlf: true });
  const originalId = fs.statSync(fixture.file, { bigint: true }).ino;
  const { result } = injected(fixture, 'forbid-inplace');
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(fs.statSync(fixture.file, { bigint: true }).ino, originalId);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert.deepEqual(fs.readFileSync(fixture.second), intended(fixture));
  assert(JSON.parse(result.stdout).sides.every((side) => side.applied));
  assert.equal(backups(fixture.client).length, 1);
  assert.equal(backups(fixture.other).length, 1);
});
scenario('㉔ 相同字节但不同文件身份也不能覆盖', () => {
  const fixture = sandbox('backup-replace-same-bytes', { both: true });
  const originalId = fs.statSync(fixture.file, { bigint: true }).ino;
  const { result } = injected(fixture, 'backup-replace-same-bytes');
  assert.equal(result.status, 1);
  assert.notEqual(fs.statSync(fixture.file, { bigint: true }).ino, originalId);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /CONFLICT/);
});
scenario('㉕ 并发替换恰好等于输出字节，也不得据此认领回滚', () => {
  const fixture = sandbox('replace-same-bytes-after-first', { both: true });
  const { result } = injected(fixture, 'replace-same-bytes-after-first');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /partial/);
  assert.match(result.stderr, /conflicts=1/);
  assert.match(result.stderr, /rolledBack=0/);
});
scenario('㉖ 每侧紧邻发布前再查，拒绝首次发布后第二侧改动', () => {
  const fixture = sandbox('edit-second-after-first', { both: true });
  const { result, replacement } = injected(fixture, 'edit-second-after-first');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), replacement);
  assert.match(result.stderr, /CONFLICT/);
  assert.match(result.stderr, /rolledBack=1/);
});
scenario('㉗ 第二侧暂存失败不得提前发布第一侧', () => {
  const fixture = sandbox('second-stage-fail', { both: true });
  const { result } = injected(fixture, 'second-stage-fail');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /published=0/);
  assert.equal(stages(fixture.client).length + stages(fixture.other).length, 0);
});
scenario('㉘ 暂存校验涵盖未涉及字段，不发布已损坏字节', () => {
  const fixture = sandbox('stage-corrupt-unrelated', { both: true });
  const { result, trace } = injected(fixture, 'stage-corrupt-unrelated');
  assert.equal(result.status, 1);
  assert.match(trace, /stage-corrupted/, 'the original corruption negative must exercise the actual stage write');
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /CONFLICT/);
  assert.match(result.stderr, /published=0/);
  assert.match(result.stderr, /cleanupConflicts=1/, '已被其他写者更改的暂存不删除');
});
scenario('㉙ 发布校验不能只看 disabled，未涉及字段变化仍为冲突', () => {
  const fixture = sandbox('unrelated-edit-after-first', { both: true });
  const { result } = injected(fixture, 'unrelated-edit-after-first');
  assert.equal(result.status, 1);
  const expected = Buffer.from(intended(fixture).toString('utf8').replace('"untouched": true', '"untouched": false'));
  assert.deepEqual(fs.readFileSync(fixture.file), expected);
  assert.equal(JSON.parse(expected).mcpServers.dbhub.disabled, true);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /CONFLICT/);
  assert.match(result.stderr, /partial/);
});
scenario('㉚ rename 成功后抛错，先查回现场再恢复', () => {
  const fixture = sandbox('publish-then-throw', { both: true });
  const { result } = injected(fixture, 'publish-then-throw');
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert.match(result.stderr, /published=1/);
  assert.match(result.stderr, /rolledBack=1/);
});
scenario('㉛ 文件 symlink 分支拒绝（preload 确定性模拟，无系统特权）', () => {
  const fixture = sandbox('file-symlink');
  const { result } = injected(fixture, 'file-symlink', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(backups(fixture.client).length, 0);
});
scenario('㉜ 坏 JSON/UTF-8 不泄漏内容；无尾换行保持无尾换行', () => {
  const fixture = sandbox('invalid-encoding');
  const invalidJson = Buffer.from(`{"token":"${SECRET}", bad`);
  fs.writeFileSync(fixture.file, invalidJson);
  const badJson = run(['--disable', 'dbhub', '--apply'], fixture.env);
  assert.equal(badJson.status, 1);
  noSecrets(badJson);
  assert.deepEqual(fs.readFileSync(fixture.file), invalidJson);
  const invalidUtf8 = Buffer.concat([fixture.original, Buffer.from([0xff])]);
  fs.writeFileSync(fixture.file, invalidUtf8);
  assert.equal(run(['--disable', 'dbhub', '--apply'], fixture.env).status, 1);
  assert.deepEqual(fs.readFileSync(fixture.file), invalidUtf8);
  fixture.original = Buffer.from(fixture.original.toString('utf8').trimEnd());
  fs.writeFileSync(fixture.file, fixture.original);
  assert.equal(run(['--disable', 'dbhub', '--apply'], fixture.env).status, 0);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
});

function fixtureAcl(fixture, file = fixture.file, protect = false) {
  const command = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  Import-Module ([IO.Path]::Combine($PSHOME, 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop
  $PSModuleAutoLoadingPreference = 'None'
  $file = $env:MCP_TOGGLE_ACL_FIXTURE
  $sections = [System.Security.AccessControl.AccessControlSections]'Access, Owner, Group'
  $acl = [System.IO.File]::GetAccessControl($file, $sections)
  if ($env:MCP_TOGGLE_ACL_PROTECT -eq 'true') {
    $acl.SetAccessRuleProtection($true, $false)
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'Allow')
    $acl.SetAccessRule($rule)
    [System.IO.File]::SetAccessControl($file, $acl)
    $acl = [System.IO.File]::GetAccessControl($file, $sections)
  }
  $inherited = $false
  foreach ($rule in $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])) { if ($rule.IsInherited) { $inherited = $true } }
  @{ sddl = $acl.GetSecurityDescriptorSddlForm($sections); protected = $acl.AreAccessRulesProtected; inherited = $inherited } | ConvertTo-Json -Compress
} catch { exit 1 }
`;
  const result = spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64'),
  ], { encoding: 'utf8', timeout: 10000, windowsHide: true, env: { ...securityEnv(fixture.env), MCP_TOGGLE_ACL_FIXTURE: file, MCP_TOGGLE_ACL_PROTECT: String(protect) } });
  assert.equal(result.status, 0, `sandbox ACL helper must succeed (code=${result.error?.code || 'none'}; status=${result.status}; signal=${result.signal || 'none'})`);
  return JSON.parse(result.stdout.replace(/^﻿/, ''));
}
function windowsScenario(label, fn) {
  if (process.platform !== 'win32') skip(label, 'Windows DACL 专项未在非 Windows 平台运行');
  else scenario(label, fn);
}
windowsScenario('新增 Windows protected DACL publish 保留 owner/group/继承保护', () => {
  const fixture = sandbox("protected-acl-publish-中文-'$;[]");
  const original = fixtureAcl(fixture, fixture.file, true);
  assert(original.protected && !original.inherited, 'fixture must start with a protected non-inherited DACL');
  const result = run(['--disable', 'dbhub', '--apply', '--json'], fixture.env);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert(fixtureAcl(fixture).sddl === original.sddl, 'published owner/group/DACL or inheritance protection changed');
  assert.equal(stages(fixture.client).length, 0);
  noSecrets(result, [original.sddl]);
});
windowsScenario('新增 Windows 第二侧发布失败后条件 rollback 保留 protected DACL', () => {
  const fixture = sandbox('protected-acl-rollback', { both: true });
  const first = fixtureAcl(fixture, fixture.file, true);
  const second = fixtureAcl(fixture, fixture.second, true);
  const { result } = injected(fixture, 'second-publish-fail');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /published=1.*rolledBack=1.*conflicts=0.*rollbackFailed=0/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.deepEqual(fs.readFileSync(fixture.second), fixture.original);
  assert(fixtureAcl(fixture).sddl === first.sddl && fixtureAcl(fixture, fixture.second).sddl === second.sddl, 'rollback must retain both original security descriptors');
  assert.equal(stages(fixture.client).length + stages(fixture.other).length, 0);
  noSecrets(result, [first.sddl, second.sddl]);
});
windowsScenario('新增 Windows ACL 复制失败在空暂存上安全拒绝且不泄漏描述符', () => {
  const fixture = sandbox('acl-copy-failure');
  const original = fixtureAcl(fixture, fixture.file, true);
  const { result, trace } = injected(fixture, 'stage-acl-copy-fail', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /acl-copy-failed-empty/);
  assert.match(result.stderr, /安全描述符.*复制\/核验.*失败/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert(fixtureAcl(fixture).sddl === original.sddl, 'rejected copy must leave original security unchanged');
  assert.equal(stages(fixture.client).length, 0);
  assert.match(result.stderr, /published=0.*cleanupConflicts=0/);
  noSecrets(result, [original.sddl]);
});
windowsScenario('新增 Windows 原件仅 ACL 被修改也必须拒绝发布', () => {
  const fixture = sandbox('settings-acl-after-backup');
  const original = fixtureAcl(fixture);
  const { result, trace } = injected(fixture, 'settings-acl-after-backup', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /fixture-acl-changed/);
  assert.match(result.stderr, /CONFLICT.*published=0/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  const concurrent = fixtureAcl(fixture);
  assert(concurrent.sddl !== original.sddl && concurrent.protected, 'concurrent fixture ACL must actually differ');
  assert.equal(stages(fixture.client).length, 0);
  noSecrets(result, [original.sddl, concurrent.sddl]);
});
windowsScenario('新增 Windows 已发布文件仅 ACL 变化时不得回滚覆盖', () => {
  const fixture = sandbox('settings-acl-after-first');
  const original = fixtureAcl(fixture);
  const { result, trace } = injected(fixture, 'settings-acl-after-first', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /fixture-acl-changed/);
  assert.match(result.stderr, /published=1.*rolledBack=0.*conflicts=1/);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  const concurrent = fixtureAcl(fixture);
  assert(concurrent.sddl !== original.sddl && concurrent.protected, 'competing ACL must survive conditional rollback');
  assert.equal(stages(fixture.client).length, 0);
  noSecrets(result, [original.sddl, concurrent.sddl]);
});
windowsScenario('新增 Windows 暂存前缀仅 ACL 改变不得据字节删除', () => {
  const fixture = sandbox('stage-acl-after-prefix');
  const { result, trace } = injected(fixture, 'stage-acl-after-prefix', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /prefix-written=64\nfixture-acl-changed\npartial-failure/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 1);
  const stage = path.join(fixture.client, stages(fixture.client)[0]);
  assert.deepEqual(fs.readFileSync(stage), intended(fixture).subarray(0, 64));
  assert(fixtureAcl(fixture, stage).protected, 'competing stage ACL must survive cleanup');
  assert.match(result.stderr, /cleanupConflicts=1/);
});
scenario('新增连续 64 字节短写最终完整发布且 ACL 调用次数有界', () => {
  const fixture = sandbox('stage-short-writes');
  const { result, trace } = injected(fixture, 'stage-short-writes', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal((trace.match(/short-write=/g) || []).length, Math.ceil(intended(fixture).length / 64));
  const securityCalls = (trace.match(/security-(?:read|copy)/g) || []).length;
  assert(process.platform === 'win32' ? securityCalls > 0 && securityCalls <= 16 : securityCalls === 0, 'security subprocess count must not scale with short writes');
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert.equal(stages(fixture.client).length, 0);
});
function posixOwnershipScenario(label, fn) {
  if (process.platform === 'win32') return skip(label, 'POSIX uid/gid 专项未在 Windows 运行');
  const gid = process.getgroups().find(value => value !== process.getgid()) ?? (process.getuid() === 0 ? 2000 : null);
  if (gid === null) return skip(label, '当前进程无可设置的非默认属组');
  scenario(label, () => fn(gid));
}
function withPosixOwnership(fixture, gid) {
  for (const file of [fixture.file, fixture.second].filter(file => fs.existsSync(file))) {
    fs.chownSync(file, process.getuid() === 0 ? 1001 : process.getuid(), gid);
    fs.chmodSync(file, 0o640);
  }
  return fs.statSync(fixture.file, { bigint: true });
}
function assertPosixOwnership(file, expected) {
  const current = fs.statSync(file, { bigint: true });
  assert.equal(current.uid, expected.uid);
  assert.equal(current.gid, expected.gid);
  assert.equal(current.mode & 0o777n, expected.mode & 0o777n);
}
posixOwnershipScenario('新增 POSIX publish 在私密字节前保留非默认 uid/gid/mode', gid => {
  const fixture = sandbox('posix-publish');
  const expected = withPosixOwnership(fixture, gid);
  const { result, trace } = injected(fixture, 'posix-preserve', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(trace, /fchown-empty-publish/);
  assertPosixOwnership(fixture.file, expected);
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert.equal(stages(fixture.client).length, 0);
});
posixOwnershipScenario('新增 POSIX 第二侧失败后 rollback 保留原 uid/gid/mode', gid => {
  const fixture = sandbox('posix-rollback', { both: true });
  const expected = withPosixOwnership(fixture, gid);
  const { result, trace } = injected(fixture, 'posix-rollback');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /published=1.*rolledBack=1.*conflicts=0.*rollbackFailed=0/);
  assert.match(trace, /fchown-empty-rollback/);
  for (const file of [fixture.file, fixture.second]) {
    assertPosixOwnership(file, expected);
    assert.deepEqual(fs.readFileSync(file), fixture.original);
  }
  assert.equal(stages(fixture.client).length + stages(fixture.other).length, 0);
});
for (const mode of ['posix-fchown-fail', 'posix-fchown-noop']) posixOwnershipScenario(`新增 POSIX ${mode} 空暂存拒绝且不发布`, gid => {
  const fixture = sandbox(mode);
  const expected = withPosixOwnership(fixture, gid);
  const { result, trace } = injected(fixture, mode, ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /fchown-empty-publish/);
  assert.match(result.stderr, /published=0.*cleanupConflicts=0/);
  assertPosixOwnership(fixture.file, expected);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 0);
});
posixOwnershipScenario('新增 POSIX 原件仅属组变化也拒绝发布', gid => {
  const fixture = sandbox('posix-after-backup');
  withPosixOwnership(fixture, gid);
  const { result, trace } = injected(fixture, 'posix-after-backup', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /fixture-group-changed/);
  assert.match(result.stderr, /CONFLICT.*published=0/);
  assert.equal(fs.statSync(fixture.file).gid, process.getgid());
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 0);
});
posixOwnershipScenario('新增 POSIX 已发布文件仅属组变化不得回滚覆盖', gid => {
  const fixture = sandbox('posix-after-first');
  withPosixOwnership(fixture, gid);
  const { result, trace } = injected(fixture, 'posix-after-first', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /fixture-group-changed/);
  assert.match(result.stderr, /published=1.*rolledBack=0.*conflicts=1/);
  assert.equal(fs.statSync(fixture.file).gid, process.getgid());
  assert.deepEqual(fs.readFileSync(fixture.file), intended(fixture));
  assert.equal(stages(fixture.client).length, 0);
});
posixOwnershipScenario('新增 POSIX 暂存前缀仅属组变化不得据字节删除', gid => {
  const fixture = sandbox('posix-stage-after-prefix');
  withPosixOwnership(fixture, gid);
  const { result, trace } = injected(fixture, 'posix-stage-after-prefix', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /prefix-written=64\nfixture-group-changed\npartial-failure/);
  assert.match(result.stderr, /cleanupConflicts=1/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 1);
  const stage = path.join(fixture.client, stages(fixture.client)[0]);
  assert.deepEqual(fs.readFileSync(stage), intended(fixture).subarray(0, 64));
  assert.equal(fs.statSync(stage).gid, process.getgid());
});

if (process.platform === 'win32') skip('新增 POSIX fchmod 失败安全清理', '当前 Windows 平台不以 fchmod 代表 DACL；POSIX 专项未运行');
else scenario('新增 POSIX fchmod 失败安全清理', () => {
  const fixture = sandbox('stage-fchmod-fail');
  const { result, trace } = injected(fixture, 'stage-fchmod-fail', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /fchmod-failure/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 0);
  assert.match(result.stderr, /cleanupConflicts=0/);
});
scenario('新增 ENOSPC：确认 64 字节前缀后失败，原件不变且无暂存残片', () => {
  const fixture = sandbox('partial-enospc');
  const { result, trace } = injected(fixture, 'stage-enospc-partial', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /prefix-written=64\npartial-failure/);
  assert.match(result.stderr, /ENOSPC/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 0, 'our confirmed private prefix must be removed');
  assert.match(result.stderr, /cleanupConflicts=0/);
});
scenario('新增零字节写失败安全清理空暂存', () => {
  const fixture = sandbox('zero-byte-failure');
  const { result, trace } = injected(fixture, 'stage-zero-fail', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /zero-failure/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 0);
  assert.match(result.stderr, /cleanupConflicts=0/);
});
scenario('新增完整写后 fsync 失败安全清理', () => {
  const fixture = sandbox('fsync-failure');
  const { result, trace } = injected(fixture, 'stage-fsync-fail', ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /fsync-failure/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 0);
  assert.match(result.stderr, /cleanupConflicts=0/);
});
for (const mode of ['stage-replace-prefix', 'stage-rewrite-prefix']) scenario(`新增并发暂存 ${mode} 不删除第三方内容并报告 cleanup conflict`, () => {
  const fixture = sandbox(mode);
  const { result, replacement, trace } = injected(fixture, mode, ['--disable', 'dbhub', '--apply']);
  assert.equal(result.status, 1);
  assert.match(trace, /prefix-written=64/);
  assert.match(trace, mode === 'stage-replace-prefix' ? /prefix-replaced/ : /prefix-rewritten/);
  assert.deepEqual(fs.readFileSync(fixture.file), fixture.original);
  assert.equal(stages(fixture.client).length, 1);
  const remaining = fs.readFileSync(path.join(fixture.client, stages(fixture.client)[0]));
  const expected = Buffer.from(mode === 'stage-replace-prefix' ? intended(fixture).subarray(0, 64) : replacement.subarray(0, 64));
  if (mode === 'stage-rewrite-prefix') expected[0] ^= 0xff;
  assert.deepEqual(remaining, expected);
  assert.match(result.stderr, /cleanupConflicts=1/);
});

try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
console.log(`\n${passed} 项通过，${fail} 项失败，${skipped} 项跳过`);
process.exitCode = fail ? 1 : 0;
