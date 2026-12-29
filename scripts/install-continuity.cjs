#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawnSync } = require('node:child_process');
const { clientRoot } = require('./client-root.js');

const WINDOWS_PRIVATE_INSTALL_TRANSACTION_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$parent = [IO.Path]::GetFullPath($env:QODER_INSTALL_TRANSACTION_PARENT)
$directory = [IO.Path]::GetFullPath($env:QODER_INSTALL_TRANSACTION_DIRECTORY)
if ([IO.Path]::GetDirectoryName($directory).TrimEnd('\') -ine $parent.TrimEnd('\')) {
  throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE'
}
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$systemSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$adminsSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$allowed = @($currentSid.Value, $systemSid.Value, $adminsSid.Value)
$ownerAndAccess = [Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Access
$parentItem = Get-Item -LiteralPath $parent -Force
if (($parentItem.Attributes -band [IO.FileAttributes]::Directory) -eq 0 -or
    ($parentItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE'
}
$parentAcl = [IO.Directory]::GetAccessControl($parent, $ownerAndAccess)
if ($parentAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $allowed) {
  throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE'
}
$writeMask = (
  [Security.AccessControl.FileSystemRights]::WriteData -bor
  [Security.AccessControl.FileSystemRights]::AppendData -bor
  [Security.AccessControl.FileSystemRights]::CreateFiles -bor
  [Security.AccessControl.FileSystemRights]::CreateDirectories -bor
  [Security.AccessControl.FileSystemRights]::Delete -bor
  [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
  [Security.AccessControl.FileSystemRights]::WriteAttributes -bor
  [Security.AccessControl.FileSystemRights]::WriteExtendedAttributes -bor
  [Security.AccessControl.FileSystemRights]::ChangePermissions -bor
  [Security.AccessControl.FileSystemRights]::TakeOwnership
)
foreach ($rule in $parentAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
  if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
      ($rule.FileSystemRights -band $writeMask) -ne 0 -and $rule.IdentityReference.Value -notin $allowed) {
    throw 'CONTINUITY_INSTALL_TRANSACTION_PARENT_UNSAFE'
  }
}
if (Test-Path -LiteralPath $directory) { throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_EXISTS' }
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
[IO.Directory]::CreateDirectory($directory, $acl) | Out-Null
$created = Get-Item -LiteralPath $directory -Force
if (($created.Attributes -band [IO.FileAttributes]::Directory) -eq 0 -or
    ($created.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE'
}
$verified = [IO.Directory]::GetAccessControl($directory, $ownerAndAccess)
$verifiedRules = @($verified.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]))
if (-not $verified.AreAccessRulesProtected -or
    $verified.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $currentSid.Value -or
    $verifiedRules.Count -ne $allowed.Count) {
  throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE'
}
$seen = @{}
foreach ($rule in $verifiedRules) {
  if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
      $rule.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or
      $rule.IdentityReference.Value -notin $allowed -or $seen.ContainsKey($rule.IdentityReference.Value)) {
    throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE'
  }
  $seen[$rule.IdentityReference.Value] = $true
}
if ($seen.Count -ne $allowed.Count) { throw 'CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE' }
'CONTINUITY_INSTALL_TRANSACTION_READY'
`;

const SCRIPT_NAME = 'continuity.cjs';
const RUNTIME_FILES = [
  SCRIPT_NAME,
  'continuity-store-lock.cjs',
  'memory-risk.cjs',
  'secret-patterns.cjs',
];
const EVENTS = [
  { event: 'PreCompact' },
  { event: 'PostCompact' },
  { event: 'UserPromptSubmit' },
  { event: 'SessionStart', matcher: 'compact|resume' },
  { event: 'PostToolUse', matcher: '^(Write|Edit|Bash)$' },
];

function usage() {
  console.log(`用法：node scripts/install-continuity.cjs [选项]

  （无参数）        交互询问是否启用 SQLite 接续记忆与追回
  --yes             不询问，直接启用（含新会话自动绑定）
  --no              不询问，跳过
  --no-auto-bind    只安装并接线，不开启新会话自动绑定（保留按会话手工 enable）
  --dry-run         只显示计划，不写盘
  --client-root <目录>  指定客户端配置目录（默认按 client-root.js 解析）
  --help            显示本说明

本机支持（Node 24.16+ 且带 node:sqlite + FTS5 trigram）时写 auto-bind.json，新会话首个提示自动绑定；
显式 disable 过的会话不会被重开；不支持时保持原有按会话手工 enable 方式。`);
}

function parseArgs(argv) {
  const options = { mode: 'prompt' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--yes' || arg === '--enable') options.mode = 'enable';
    else if (arg === '--no' || arg === '--skip' || arg === '--non-interactive') options.mode = 'skip';
    else if (arg === '--no-auto-bind') options.autoBind = false;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--client-root') {
      if (!argv[i + 1]?.trim() || argv[i + 1].startsWith('--')) throw new Error('--client-root 缺少路径');
      options.clientRoot = argv[++i];
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error('未知参数：' + arg);
  }
  return options;
}

function sqliteSupport() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(':memory:');
    try { db.exec("CREATE VIRTUAL TABLE t USING fts5(x, tokenize='trigram')"); } finally { db.close(); }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function choose(title, labels) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return Promise.resolve({ index: labels.length - 1, interactive: false });
  return new Promise(resolve => {
    let index = 0;
    const stdin = process.stdin;
    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    const render = () => {
      process.stdout.write('\x1b[2J\x1b[H' + title + '\n\n' + labels.map((label, i) => i === index ? '  \x1b[36m> ' + label + '\x1b[0m' : '    ' + label).join('\n') + '\n\n↑/↓ 选择，Enter 确认，Esc 跳过\n');
    };
    const done = value => {
      stdin.removeListener('keypress', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      resolve({ index: value, interactive: true });
    };
    const onKey = (str, key) => {
      if (!key) return;
      if (key.ctrl && key.name === 'c') done(labels.length - 1);
      else if (key.name === 'up') { index = (index - 1 + labels.length) % labels.length; render(); }
      else if (key.name === 'down') { index = (index + 1) % labels.length; render(); }
      else if (key.name === 'return' || key.name === 'enter') done(index);
      else if (key.name === 'escape') done(labels.length - 1);
    };
    stdin.on('keypress', onKey);
    render();
  });
}

function planFor(client, nodePath, store) {
  const target = path.join(client, 'scripts', SCRIPT_NAME);
  const settings = path.join(client, 'settings.json');
  const command = '"' + nodePath + '" "' + target + '" hook';
  const hooks = EVENTS.map(({ event, matcher }) => ({
    event,
    matcher,
    group: { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command, timeout: 10 }] },
  }));
  return { client, target, settings, store, command, hooks };
}

function mergeHooks(settings, hooks, target) {
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(settings)) throw new Error('settings.json 顶层必须是对象');
  if (settings.hooks === undefined) settings.hooks = {};
  if (!object(settings.hooks)) throw new Error('settings.hooks 必须是对象');
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups) || groups.some(group => !object(group) || !Array.isArray(group.hooks) || group.hooks.some(hook => !object(hook)))) {
      throw new Error('settings.hooks.' + event + ' 接线结构无效，未做任何修改');
    }
  }
  const normalize = value => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const added = [];
  const updated = [];
  const existing = [];
  for (const { event, group } of hooks) {
    const groups = settings.hooks[event] || [];
    const found = groups.flatMap(item => item.hooks.filter(hook => String(hook.command || '').includes('continuity.cjs')).map(hook => ({ item, hook })));
    if (!found.length) {
      settings.hooks[event] = [...groups, group];
      added.push(event);
      continue;
    }
    const { item, hook } = found[0];
    const command = String(hook.command || '').match(/^\s*(?:"([^"\r\n]+)"|([^\s"'`|&;<>$()]+))\s+(?:"([^"\r\n]+)"|([^\s"'`|&;<>$()]+))\s+hook\s*$/);
    if (found.length !== 1 || !command || normalize(command[3] || command[4]) !== normalize(target)
        || item.matcher !== group.matcher || hook.type !== 'command' || hook.timeout !== 10) {
      throw new Error('settings.hooks.' + event + ' 已有 continuity 接线与完整命令/matcher/type/timeout 不匹配，未做任何修改');
    }
    if (hook.command === group.hooks[0].command) existing.push(event);
    else {
      hook.command = group.hooks[0].command;
      updated.push(event);
    }
  }
  return { added, updated, existing };
}

function backup(file) {
  const helper = path.join(__dirname, 'backup-file.js');
  if (!fs.existsSync(helper)) {
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    const target = file + '.bak.' + stamp;
    fs.copyFileSync(file, target);
    return target;
  }
  const result = spawnSync(process.execPath, [helper, file], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('备份失败：' + (result.stderr || result.stdout || '未知错误').trim());
  const match = String(result.stdout).match(/\[备份\]\s+(.+)/);
  return match ? match[1].trim() : file + '.bak.*';
}

function snapshot(file) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('安装目标必须是普通文件：' + file);
  return { stat, bytes: fs.readFileSync(file) };
}

function openSnapshotHandle(file) {
  const pathStat = fs.lstatSync(file);
  if (!pathStat.isFile() || pathStat.isSymbolicLink()) throw new Error('恢复对象必须是普通文件：' + file);
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const before = fs.fstatSync(descriptor);
    if (!before.isFile()) throw new Error('恢复句柄不是普通文件：' + file);
    const bytes = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    const currentPath = fs.lstatSync(file);
    const expectedHandle = { stat: before, bytes };
    if (!sameSnapshot(expectedHandle, { stat: after, bytes })
      || !sameSnapshot(expectedHandle, { stat: pathStat, bytes })
      || !sameSnapshot(expectedHandle, { stat: currentPath, bytes })) {
      throw new Error('恢复对象在打开或读取期间发生并发变更：' + file);
    }
    return { descriptor, snapshot: { stat: after, bytes } };
  } catch (error) {
    fs.closeSync(descriptor);
    throw error;
  }
}

function openedSnapshot(file) {
  const opened = openSnapshotHandle(file);
  try { return opened.snapshot; }
  finally { fs.closeSync(opened.descriptor); }
}

function sameSnapshot(a, b) {
  return a && b && a.stat.dev === b.stat.dev && a.stat.ino === b.stat.ino
    && a.stat.mtimeMs === b.stat.mtimeMs && a.stat.size === b.stat.size && a.bytes.equals(b.bytes);
}

function sameFileIdentity(a, b) {
  return a && b && a.stat.dev === b.stat.dev && a.stat.ino === b.stat.ino;
}

function preserveRecoveryBytes(directory, name, bytes) {
  const recovery = path.join(directory, name + '.recovery-' + crypto.randomUUID());
  fs.writeFileSync(recovery, bytes, { mode: 0o600, flag: 'wx' });
  if (!openedSnapshot(recovery).bytes.equals(bytes)) throw new Error('恢复副本内容核验失败：' + recovery);
  console.error('CONTINUITY_INSTALL_RECOVERY_FILE: ' + recovery);
  return recovery;
}

function samePath(left, right) {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function createPrivateTransactionDirectory(parent) {
  const absoluteParent = path.resolve(parent);
  const directory = path.join(absoluteParent, '.qoder-install-transaction-' + crypto.randomUUID());
  if (process.platform === 'win32') {
    const powershell = process.env.SystemRoot
      ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe';
    const result = spawnSync(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PRIVATE_INSTALL_TRANSACTION_SCRIPT,
    ], {
      encoding: 'utf8',
      timeout: 60000,
      windowsHide: true,
      env: {
        ...process.env,
        QODER_INSTALL_TRANSACTION_PARENT: absoluteParent,
        QODER_INSTALL_TRANSACTION_DIRECTORY: directory,
      },
    });
    if (result.error || result.status !== 0 || !String(result.stdout).includes('CONTINUITY_INSTALL_TRANSACTION_READY')) {
      throw new Error('CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE: ' + (result.stderr || result.error?.message || '').trim());
    }
  } else {
    if (typeof process.getuid !== 'function') throw new Error('CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNAVAILABLE');
    const parentStat = fs.lstatSync(absoluteParent, { bigint: true });
    if (!parentStat.isDirectory() || parentStat.isSymbolicLink()
      || parentStat.uid !== BigInt(process.getuid()) || (parentStat.mode & 0o022n) !== 0n
      || !samePath(fs.realpathSync(absoluteParent), absoluteParent)) {
      throw new Error('CONTINUITY_INSTALL_TRANSACTION_PARENT_UNSAFE');
    }
    fs.mkdirSync(directory, { mode: 0o700 });
    fs.chmodSync(directory, 0o700);
  }
  const parentStat = fs.statSync(absoluteParent);
  const directoryStat = fs.lstatSync(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()
    || directoryStat.dev !== parentStat.dev || !samePath(fs.realpathSync(directory), directory)) {
    throw new Error('CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE');
  }
  if (process.platform !== 'win32'
    && (directoryStat.uid !== process.getuid() || (directoryStat.mode & 0o077) !== 0)) {
    throw new Error('CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_UNSAFE');
  }
  return directory;
}

function transactionDirectoryFor(context, file) {
  const parent = path.resolve(path.dirname(file));
  const existing = context.directories.find(entry => samePath(entry.parent, parent));
  if (existing) {
    const current = fs.lstatSync(existing.directory);
    if (!current.isDirectory() || current.isSymbolicLink()
      || current.dev !== existing.device || current.ino !== existing.inode) {
      throw new Error('CONTINUITY_INSTALL_TRANSACTION_DIRECTORY_CHANGED');
    }
    return existing.directory;
  }
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const directory = createPrivateTransactionDirectory(parent);
  const stat = fs.statSync(directory);
  context.directories.push({ parent, directory, device: stat.dev, inode: stat.ino });
  return directory;
}

function cleanupTransactionDirectories(context) {
  for (const entry of context.directories) {
    try { fs.rmdirSync(entry.directory); }
    catch (error) {
      if (error.code !== 'ENOENT') console.error('CONTINUITY_INSTALL_RECOVERY_FILE: ' + entry.directory);
    }
  }
}

function retireOwnedFile(file, expected, transactionDirectory) {
  const recovery = path.join(transactionDirectory, path.basename(file) + '.retired-' + crypto.randomUUID());
  let moved = false;
  try {
    fs.renameSync(file, recovery);
    moved = true;
    const actual = openedSnapshot(recovery);
    if (!sameSnapshot(expected, actual)) throw new Error('移入恢复区的对象与预期所有权不符');
    // The private directory and keyed lock protect other accounts and cooperating installers.
    // Node has no identity-conditional unlink, so same-account hostile path replacement is outside this guarantee.
    fs.unlinkSync(recovery);
    if (fs.existsSync(file)) console.error('CONTINUITY_INSTALL_RECOVERY_FILE: ' + file);
    return true;
  } catch {
    const retained = moved ? recovery : file;
    console.error('CONTINUITY_INSTALL_RECOVERY_FILE: ' + retained);
    return false;
  }
}

function writeFile(file, data, exclusive = false, expected = null, transactionContext) {
  const transactionDirectory = transactionDirectoryFor(transactionContext, file);
  const fileName = path.basename(file);
  const temp = path.join(transactionDirectory, fileName + '.tmp-' + crypto.randomUUID());
  const moved = path.join(transactionDirectory, fileName + '.previous-' + crypto.randomUUID());
  let priorMoved = false;
  let published = false;
  let owned = null;
  const expectedBytes = Buffer.from(data);
  try {
    fs.writeFileSync(temp, data, { mode: 0o600, flag: 'wx' });
    owned = fs.lstatSync(temp);
    if (!exclusive && expected) {
      // Moving first lets us verify the actual object detached from the target,
      // rather than trusting a check made before an overwriting rename.
      fs.renameSync(file, moved);
      priorMoved = true;
      if (!sameSnapshot(expected, openedSnapshot(moved))) throw new Error('安装目标存在并发变更：' + file);
    }
    // A concurrent creator after the move must win its path, never be replaced.
    fs.linkSync(temp, file);
    published = true;
    return owned;
  } catch (error) {
    if (priorMoved && !published) {
      try {
        const prior = openedSnapshot(moved);
        if (!sameSnapshot(expected, prior)) throw new Error('恢复资料在回滚前发生并发变更');
        fs.linkSync(moved, file);
        if (!sameSnapshot(prior, snapshot(file))) throw new Error('回滚目标与受保护恢复资料不一致');
        priorMoved = false;
        retireOwnedFile(moved, prior, transactionDirectory);
      }
      catch (restoreError) { error.message += '；目标与原资料均保留，恢复路径：' + moved + '；' + restoreError.message; }
    }
    throw error;
  } finally {
    if (priorMoved && published) {
      retireOwnedFile(moved, expected, transactionDirectory);
    }
    if (owned) retireOwnedFile(temp, { stat: owned, bytes: expectedBytes }, transactionDirectory);
    else if (fs.existsSync(temp)) console.error('CONTINUITY_INSTALL_RECOVERY_FILE: ' + temp);
  }
}

function runtimeSources() {
  return RUNTIME_FILES.map(name => {
    const file = path.join(__dirname, name);
    let source;
    try { source = snapshot(file); }
    catch (error) { throw new Error('随包脚本不可用：' + file + '：' + error.message); }
    if (!source) throw new Error('缺少随包脚本：' + file + '（请从解压包目录运行本安装器）');
    return { name, file, bytes: source.bytes };
  });
}

function rollbackRuntimeFile(entry, transactionContext) {
  const transactionDirectory = transactionDirectoryFor(transactionContext, entry.target);
  const moved = path.join(transactionDirectory, path.basename(entry.target) + '.rollback-' + process.pid + '-' + crypto.randomUUID());
  const bound = openSnapshotHandle(entry.target);
  let verificationError = null;
  try {
    fs.renameSync(entry.target, moved);
    const movedSnapshot = snapshot(moved);
    if (!sameFileIdentity(bound.snapshot, movedSnapshot)) {
      verificationError = new Error('恢复路径在移动后与先前打开的句柄不一致');
    } else if (!sameSnapshot(bound.snapshot, movedSnapshot)) {
      verificationError = new Error('发布文件在回滚移动期间发生并发写入');
    } else if (bound.snapshot.stat.ino !== entry.owned.ino || bound.snapshot.stat.dev !== entry.owned.dev
      || !bound.snapshot.bytes.equals(entry.bytes)) {
      verificationError = new Error('发布文件句柄身份或内容不符');
    }
  } catch (error) {
    verificationError = error;
  } finally {
    fs.closeSync(bound.descriptor);
  }

  if (verificationError) {
    let restoreError = null;
    try {
      if (!sameFileIdentity(bound.snapshot, snapshot(moved))) throw new Error('恢复路径已被并发替换');
      fs.linkSync(moved, entry.target);
      if (!sameFileIdentity(bound.snapshot, snapshot(entry.target))) {
        throw new Error('恢复目标与已核验的恢复对象不一致');
      }
    } catch (error) {
      restoreError = error;
    }
    let priorRecovery = '';
    if (entry.prior) {
      try { priorRecovery = '；原文件恢复副本：' + preserveRecoveryBytes(transactionDirectory, path.basename(entry.target) + '.previous', entry.prior.bytes); }
      catch (error) { priorRecovery = '；原文件恢复副本创建失败：' + error.message; }
    }
    const result = restoreError
      ? '检测到并发变更且无法恢复原路径：' + moved + '：' + restoreError.message
      : '检测到并发变更，已恢复并保留恢复资料：' + moved;
    throw new Error(result + '；' + verificationError.message + priorRecovery);
  }

  if (entry.prior) writeFile(entry.target, entry.prior.bytes, true, null, transactionContext);
  console.error('CONTINUITY_INSTALL_RECOVERY_FILE: ' + moved);
}

function rollbackRuntimeGroup(published, cause, transactionContext) {
  const failures = [];
  for (const entry of published.reverse()) {
    try { rollbackRuntimeFile(entry, transactionContext); }
    catch (error) { failures.push(error.message); }
  }
  if (failures.length) cause.message += '；运行时组回滚未完成：' + failures.join('；');
}

function assertRuntimeGroupStable(runtime) {
  for (const entry of runtime) {
    const expected = entry.publishedSnapshot || entry.prior;
    const current = snapshot(entry.target);
    if (!expected || !sameSnapshot(expected, current) || !current.bytes.equals(entry.bytes)) {
      throw new Error('运行时脚本存在并发变更：' + entry.target);
    }
  }
}

function applyAutoBindPolicy(plan, options, transactionContext) {
  const file = path.join(plan.store, 'auto-bind.json');
  if (options.autoBind === false) return { state: 'skipped', file };
  let prior;
  let current = null;
  try { prior = snapshot(file); }
  catch (error) { return { state: 'failed', file, error: error.message }; }
  if (prior) {
    try { current = JSON.parse(prior.bytes.toString('utf8')); } catch { current = null; }
    if (current && current.enabled === false) return { state: 'preserved-disabled', file };
    if (current && current.schema === 1 && current.enabled === true) return { state: 'unchanged', file };
  }
  if (options.dryRun) return { state: prior ? 'update' : 'create', file };
  try {
    if (prior) backup(file);
    writeFile(file, JSON.stringify({ schema: 1, enabled: true }, null, 2) + '\n', false, prior, transactionContext);
    return { state: prior ? 'update' : 'create', file };
  } catch (error) {
    return { state: 'failed', file, error: error.message };
  }
}

function canonicalInstallRoot(root) {
  let current = path.resolve(root);
  const missingParts = [];
  for (;;) {
    try {
      const key = path.resolve(fs.realpathSync(current), ...missingParts.slice().reverse());
      return process.platform === 'win32' ? key.toLowerCase() : key;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw new Error('CONTINUITY_INSTALL_CLIENT_ROOT_UNAVAILABLE');
      missingParts.push(path.basename(current));
      current = parent;
    }
  }
}

function install(plan, options, sources = runtimeSources()) {
  if (options.dryRun) return installTransaction(plan, options, sources, null);
  const { acquireKeyedStoreLock } = require('./continuity-store-lock.cjs');
  const lock = acquireKeyedStoreLock(canonicalInstallRoot(plan.client), { wait: true });
  if (!lock) throw new Error('CONTINUITY_INSTALL_LOCK_UNAVAILABLE');
  const transactionContext = { directories: [] };
  try {
    return installTransaction(plan, options, sources, transactionContext);
  } finally {
    cleanupTransactionDirectories(transactionContext);
    lock.release();
  }
}

function installTransaction(plan, options, sources, transactionContext) {
  const runtime = sources.map(source => {
    const target = path.join(path.dirname(plan.target), source.name);
    const prior = snapshot(target);
    const state = !prior ? 'create' : prior.bytes.equals(source.bytes) ? 'unchanged' : 'upgrade';
    return { ...source, target, prior, state };
  });
  const script = runtime.find(entry => entry.name === SCRIPT_NAME);
  const installedTarget = path.resolve(plan.target);
  const runtimeTarget = script && path.resolve(script.target);
  const targetMatches = process.platform === 'win32'
    ? runtimeTarget?.toLowerCase() === installedTarget.toLowerCase()
    : runtimeTarget === installedTarget;
  if (!script || !targetMatches) throw new Error('CONTINUITY_RUNTIME_PLAN_INVALID');
  const priorSettings = snapshot(plan.settings);
  const scriptState = script.state;
  let settingsText = null;
  let settings = {};
  if (priorSettings) {
    settingsText = priorSettings.bytes.toString('utf8');
    try { settings = JSON.parse(settingsText); }
    catch (error) { throw new Error('settings.json 不是有效 JSON，未做任何修改：' + error.message); }
  }
  const { added, updated, existing } = mergeHooks(settings, plan.hooks, plan.target);
  const settingsChanged = added.length > 0 || updated.length > 0;
  const result = {
    scriptState,
    runtimeStates: runtime.map(entry => ({ name: entry.name, state: entry.state })),
    settingsState: settingsChanged ? (settingsText === null ? 'create' : 'update') : 'unchanged',
    added, updated, existing, autoBind: null, backups: [], wrote: false,
  };
  if (options.dryRun) {
    result.autoBind = applyAutoBindPolicy(plan, options, transactionContext);
    return result;
  }
  for (const entry of runtime) {
    if (entry.state === 'upgrade') result.backups.push(backup(entry.target));
  }
  if (settingsChanged && settingsText !== null) result.backups.push(backup(plan.settings));
  const published = [];
  let publishedSettings = null;
  try {
    for (const entry of runtime) {
      if (entry.state === 'unchanged') continue;
      const owned = writeFile(entry.target, entry.bytes, false, entry.prior, transactionContext);
      entry.publishedSnapshot = { stat: owned, bytes: entry.bytes };
      published.push({ ...entry, owned });
    }
    assertRuntimeGroupStable(runtime);
    if (settingsChanged) {
      const settingsBytes = Buffer.from(JSON.stringify(settings, null, 2) + '\n');
      const owned = writeFile(plan.settings, settingsBytes, false, priorSettings, transactionContext);
      publishedSettings = { target: plan.settings, bytes: settingsBytes, owned, prior: priorSettings };
      assertRuntimeGroupStable(runtime);
    }
  } catch (error) {
    if (publishedSettings) {
      try { rollbackRuntimeFile(publishedSettings, transactionContext); }
      catch (rollbackError) { error.message += '；settings 回滚未完成：' + rollbackError.message; }
    }
    rollbackRuntimeGroup(published, error, transactionContext);
    throw error;
  }
  result.autoBind = applyAutoBindPolicy(plan, options, transactionContext);
  result.wrote = true;
  return result;
}

function printPlan(plan, options) {
  console.log('客户端目录：' + plan.client);
  console.log('Node.js：' + process.version + '（' + process.execPath + '）');
  console.log('脚本落点：' + plan.target);
  console.log('hooks 落点：' + plan.settings);
  console.log('接续存储：' + plan.store);
  console.log('自动绑定：' + (options.autoBind === false ? '不开启（--no-auto-bind）' : '开启（写 auto-bind.json，新会话首个提示自动绑定）'));
  console.log('接线事件：' + plan.hooks.map(hook => hook.event).join(' / '));
  if (options.dryRun) console.log('（dry-run：只显示计划，不写盘）');
}

function printResult(plan, result) {
  const labels = { create: '新建', update: '更新', upgrade: '更新', unchanged: '已是最新' };
  console.log('脚本：' + labels[result.scriptState] + ' ' + plan.target);
  console.log('运行时依赖：' + result.runtimeStates.slice(1).map(entry => entry.name + '（' + labels[entry.state] + '）').join('、'));
  console.log('hooks：' + labels[result.settingsState] + (result.added.length ? '，新增 ' + result.added.join(' / ') : '') + (result.updated.length ? '，更新 ' + result.updated.join(' / ') : ''));
  if (result.existing.length) console.log('完整接线已匹配（未改动）：' + result.existing.join(' / '));
  const policy = result.autoBind || {};
  const policyLabels = {
    create: '已开启（新会话首个提示自动绑定）',
    update: '原策略无效，已重写并开启',
    unchanged: '已开启（保持不变）',
    'preserved-disabled': '保留此前的显式关闭（不重开）',
    skipped: '未开启（--no-auto-bind）',
    failed: '写入失败，已降级为按会话手工 enable' + (policy.error ? '：' + policy.error : ''),
  };
  console.log('自动绑定：' + (policyLabels[policy.state] || '未变更') + (policy.file ? '（' + policy.file + '）' : ''));
  for (const file of result.backups) console.log('备份：' + file);
  if (!result.wrote) return;
  const auto = ['create', 'update', 'unchanged'].includes(policy.state);
  console.log('\n下一步：');
  if (auto) {
    console.log('  新会话：首个提示自动绑定并采集，任务ID形如 AUTO-<日期>-<目录名>');
    console.log('  单会话关闭：node "' + plan.target + '" disable --cwd "<工作目录>" --session <真实会话ID>（关闭后不会被自动重开）');
    console.log('  全局关闭：把 ' + path.join(plan.store, 'auto-bind.json') + ' 的 enabled 改为 false 或删除该文件');
  } else {
    console.log('  按会话开启：node "' + plan.target + '" enable --cwd "<工作目录>" --session <真实会话ID> --task <任务ID>');
    console.log('  任务结束：node "' + plan.target + '" disable --cwd "<工作目录>" --session <真实会话ID>');
  }
  console.log('\n采集边界不变：只存用户正文与 决策：/已否证：/验证结论：/证据引用：/授权边界： 前缀的助手段落；本地脱敏存储、不读 Qoder 内部数据库、不上传。');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { usage(); return 0; }
  if (options.mode === 'skip') { console.log('已跳过，未修改任何文件。'); return 0; }
  const support = sqliteSupport();
  if (!support.ok) {
    console.error('当前 Node ' + process.version + ' 不支持 node:sqlite + FTS5 trigram，无法启用 SQLite 接续记忆与追回（需要 Node.js 24.16+）。');
    const nodeInstaller = path.join(__dirname, 'install-node.ps1');
    const canOfferInstall = options.mode === 'prompt' && !options.dryRun && process.platform === 'win32' && fs.existsSync(nodeInstaller) && process.stdin.isTTY && process.stdout.isTTY;
    if (canOfferInstall) {
      const choice = await choose('当前 Node 缺少接续记忆所需的 node:sqlite + FTS5，如何处理？', [
        '安装 Node.js LTS（运行 scripts\\install-node.ps1）',
        '保持原有方式（先不启用接续）',
      ]);
      if (choice.index === 0) {
        const shell = [
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell/7/pwsh.exe'),
          path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ].find(exe => fs.existsSync(exe)) || 'powershell.exe';
        const run = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', nodeInstaller], { stdio: 'inherit' });
        if (run.error) console.error('无法启动 PowerShell：' + run.error.message);
        else console.error('Node.js 安装流程结束（退出码 ' + (run.status === null ? 'unknown' : run.status) + '）。安装成功后请重新运行本安装器。');
        return 3;
      }
    }
    console.error('保持原有方式：本机先不启用接续记忆。Windows 可运行 scripts\\install-node.ps1 安装 Node.js 后重试。');
    return 3;
  }
  const sources = runtimeSources();
  const { defaultStore } = require('./continuity.cjs');
  const plan = planFor(path.resolve(options.clientRoot || clientRoot()), process.execPath, defaultStore());
  console.log('Qoder-Optimization：SQLite 接续记忆与追回\n');
  printPlan(plan, options);
  let mode = options.mode;
  if (mode === 'prompt') {
    if (options.dryRun) mode = 'enable';
    else {
      const choice = await choose('检测到可用的 Node.js。是否启用 SQLite 接续记忆与追回模式？', ['启用（安装脚本并接线 hooks）', '暂不启用（跳过）']);
      if (!choice.interactive) console.log('\n非交互环境：默认跳过；如需启用请加 --yes。');
      mode = choice.index === 0 ? 'enable' : 'skip';
    }
  }
  if (mode === 'skip') { console.log('已跳过，未修改任何文件。'); return 0; }
  const result = install(plan, options, sources);
  printResult(plan, result);
  return 0;
}

main().then(code => { process.exitCode = code; }).catch(error => {
  console.error('CONTINUITY_INSTALL_ERROR: ' + error.message);
  process.exitCode = 1;
});
