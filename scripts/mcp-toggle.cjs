#!/usr/bin/env node
// MCP server 开关：默认只读列表，--apply 才逐文件原子替换 settings.json。
// 退出码：0 成功 / 1 运行错误（可能有条件回滚/冲突） / 2 用法错误。
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { clientRoot, counterpart } = require('./client-root.js');

const USAGE = '用法：node mcp-toggle.cjs [--list | --enable <name> | --disable <name>] [--apply] [--config-dir <dir> | --both] [--json]';
const HINT = '改后需 /mcp reload 或新会话/重启生效；本脚本不能卸载当前会话已加载的工具。';
const WRITE_BOUNDARY = '--both 是逐文件原子替换，不是跨文件原子事务；非协作写者仍有最后检查至 rename/unlink 的 TOCTOU 窗口。失败仅条件回滚本次仍拥有的文件。';
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const WINDOWS_SECURITY_TIMEOUT_MS = 10000;

function safeError(message, conflict = false) {
  const error = new Error(message);
  error.mcpToggleSafe = true;
  error.conflict = conflict;
  return error;
}

function errorCode(error) {
  return error && /^[A-Z][A-Z0-9_]{0,30}$/.test(error.code || '') ? error.code : 'IO_ERROR';
}

function usageError(message) {
  const error = safeError(message || USAGE);
  error.exitCode = 2;
  return error;
}

function parseArgs(argv) {
  const options = { action: 'list', name: null, apply: false, configDir: null, both: false, json: false, help: false };
  let selector = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--list' || arg === '--enable' || arg === '--disable') {
      if (selector) throw usageError('action 只能指定一次：--list / --enable / --disable 不可重复或混用');
      selector = arg;
      options.action = arg.slice(2);
      if (arg !== '--list') {
        const value = argv[i + 1];
        if (!value || value.startsWith('--')) throw usageError(`${arg} 需要 server 名称`);
        options.name = value;
        i += 1;
      }
    } else if (arg === '--apply') options.apply = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--both') options.both = true;
    else if (arg === '--config-dir') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw usageError('--config-dir 需要目录路径');
      options.configDir = value;
      i += 1;
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw usageError(`未知参数：${arg}`);
  }
  if (options.configDir && options.both) throw usageError('--config-dir 与 --both 不能同时使用');
  return options;
}

function targetRoots(options) {
  if (options.configDir) return [path.resolve(options.configDir)];
  const root = clientRoot();
  if (!options.both) return [root];
  const other = counterpart(root);
  return other ? [root, other] : [root];
}

const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const identity = (stat) => `${stat.dev}:${stat.ino}`;

// 只用系统 Windows PowerShell/.NET；路径和 SDDL 作为环境数据，不进入脚本文本。
// Owner/Group/Access 不含 SACL（不请求额外特权）；SDDL 保留 DACL 的继承/保护标志。
const SECURITY_COMMAND = Buffer.from(`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  [Console]::Error.WriteLine('MCP_SECURITY_PHASE=bootstrap')
  $env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
  Import-Module ([IO.Path]::Combine($PSHOME, 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop
  $PSModuleAutoLoadingPreference = 'None'
  [Console]::Error.WriteLine('MCP_SECURITY_PHASE=decode')
  $request = ConvertFrom-Json $env:MCP_TOGGLE_SECURITY_REQUEST
  $sections = [System.Security.AccessControl.AccessControlSections]'Access, Owner, Group'
  [Console]::Error.WriteLine('MCP_SECURITY_PHASE=read')
  $acl = [System.IO.File]::GetAccessControl($request.file, $sections)
  if ($request.operation -eq 'copy') {
    if ($acl.GetSecurityDescriptorSddlForm($sections) -cne $request.before) { exit 2 }
    if ($request.before -cne $request.descriptor) {
      $copy = New-Object System.Security.AccessControl.FileSecurity
      $copy.SetSecurityDescriptorSddlForm($request.descriptor, $sections)
      $sidType = [System.Security.Principal.SecurityIdentifier]
      # 不把未变化的 owner/group 标为写入；若确需变更但无 WRITE_OWNER，按异常安全拒绝。
      if ($acl.GetOwner($sidType) -ne $copy.GetOwner($sidType)) { $acl.SetOwner($copy.GetOwner($sidType)) }
      if ($acl.GetGroup($sidType) -ne $copy.GetGroup($sidType)) { $acl.SetGroup($copy.GetGroup($sidType)) }
      $acl.SetSecurityDescriptorSddlForm($request.descriptor, [System.Security.AccessControl.AccessControlSections]::Access)
      [Console]::Error.WriteLine('MCP_SECURITY_PHASE=copy')
      [System.IO.File]::SetAccessControl($request.file, $acl)
    }
    [Console]::Error.WriteLine('MCP_SECURITY_PHASE=verify')
    $acl = [System.IO.File]::GetAccessControl($request.file, $sections)
    if ($acl.GetSecurityDescriptorSddlForm($sections) -cne $request.descriptor) { exit 3 }
  } elseif ($request.operation -ne 'read') { exit 4 }
  [Console]::Error.WriteLine('MCP_SECURITY_PHASE=encode')
  [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($acl.GetSecurityDescriptorSddlForm($sections))))
} catch { exit 1 }
`, 'utf16le').toString('base64');

function windowsSecurity(file, copy) {
  if (process.platform !== 'win32') return null;
  const root = process.env.SystemRoot;
  if (!root || !path.isAbsolute(root)) throw safeError('无法定位系统 Windows PowerShell，拒绝写入安全描述符');
  const request = { file, operation: copy ? 'copy' : 'read', ...copy };
  const env = { ...process.env, MCP_TOGGLE_SECURITY_REQUEST: JSON.stringify(request) };
  for (const key of Object.keys(env)) if (/^(?:PSModulePath|WinPSModulePath)$/i.test(key)) delete env[key];
  env.PSModulePath = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');
  const started = Date.now();
  const result = spawnSync(path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', SECURITY_COMMAND,
  ], { encoding: 'utf8', timeout: WINDOWS_SECURITY_TIMEOUT_MS, maxBuffer: 256 * 1024, windowsHide: true, env });
  // 不转发子进程错误或描述符；权限不足/复制后不等价均安全拒绝，不降级继承 ACL。
  const encoded = (result.stdout || '').trim();
  if (result.error || result.status !== 0 || !encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    const knownCodes = ['EACCES', 'EPERM', 'ENOENT', 'ETIMEDOUT', 'ENOBUFS', 'EINVAL', 'EIO'];
    const code = result.error ? (knownCodes.includes(result.error.code) ? result.error.code : 'PROCESS_ERROR') :
      (Number.isInteger(result.status) && result.status !== 0 ? 'PROCESS_EXIT' : result.status === 0 ? 'PROCESS_OUTPUT' : 'PROCESS_ERROR');
    const phase = [...String(result.stderr || '').matchAll(/^MCP_SECURITY_PHASE=(bootstrap|decode|read|copy|verify|encode)\r?$/gm)].at(-1)?.[1] || 'unknown';
    const signal = ['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGBREAK'].includes(result.signal) ? result.signal : 'none';
    const diagnostic = `code=${code}; phase=${phase}; status=${Number.isInteger(result.status) ? result.status : 'none'}; signal=${signal}; elapsedMs=${Date.now() - started}; timeoutMs=${WINDOWS_SECURITY_TIMEOUT_MS}`;
    throw safeError(`Windows 安全描述符${copy ? '复制/核验' : '读取'}失败（${diagnostic}），拒绝继续：${file}`, result.status === 2);
  }
  const descriptor = Buffer.from(encoded, 'base64').toString('utf8');
  if (copy && descriptor !== copy.descriptor) throw safeError(`CONFLICT Windows 安全描述符复制后不等价：${file}`, true);
  return descriptor;
}

function parentsOf(file) {
  const parents = [];
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const stat = fs.lstatSync(dir, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw safeError(`拒绝目录重定向：${dir}`, true);
    parents.push({ dir, identity: identity(stat) });
    if (dir === path.dirname(dir)) break;
  }
  return parents;
}

function sameParents(left, right) {
  return left.length === right.length && left.every((entry, i) => entry.dir === right[i].dir && entry.identity === right[i].identity);
}

function regular(stat, file) {
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.ino === 0n) {
    throw safeError(`拒绝非常规文件、symlink/hardlink 或不可识别的文件身份：${file}`, true);
  }
}

function sameState(left, right) {
  return ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'mode', 'nlink', 'uid', 'gid'].every((key) => left[key] === right[key]);
}

// 路径与打开句柄双重核验；不把跟随链接的一次读取当作文件身份凭据。
function readSnapshot(file, allowMissing = false) {
  let fd;
  try {
    let before;
    try { before = fs.lstatSync(file, { bigint: true }); } catch (error) {
      if (allowMissing && error.code === 'ENOENT') return null;
      throw error;
    }
    regular(before, file);
    const parents = parentsOf(file);
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const opened = fs.fstatSync(fd, { bigint: true });
    regular(opened, file);
    if (!sameState(before, opened)) throw safeError(`CONFLICT 读取前文件发生变化：${file}`, true);
    const bytes = fs.readFileSync(fd);
    const security = windowsSecurity(file);
    const after = fs.fstatSync(fd, { bigint: true });
    const named = fs.lstatSync(file, { bigint: true });
    regular(named, file);
    if (!sameState(opened, after) || !sameState(after, named) || !sameParents(parents, parentsOf(file))) {
      throw safeError(`CONFLICT 读取期间文件发生变化：${file}`, true);
    }
    return { file, bytes, digest: digest(bytes), identity: identity(after), mode: after.mode, uid: after.uid, gid: after.gid, parents, security };
  } catch (error) {
    if (error.mcpToggleSafe) throw error;
    throw safeError(`无法安全读取文件（${errorCode(error)}）：${file}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function sameSnapshot(current, expected) {
  return current && current.identity === expected.identity && current.mode === expected.mode && current.uid === expected.uid && current.gid === expected.gid && current.security === expected.security &&
    current.digest === expected.digest && current.bytes.equals(expected.bytes) && sameParents(current.parents, expected.parents);
}

function requireSnapshot(file, expected, phase) {
  let current;
  try { current = readSnapshot(file); } catch {
    throw safeError(`CONFLICT ${phase}，文件缺失、重定向或身份变化：${file}`, true);
  }
  if (!sameSnapshot(current, expected)) throw safeError(`CONFLICT ${phase}，文件身份或字节发生变化：${file}`, true);
  return current;
}

function readSide(root) {
  const file = path.join(root, 'settings.json');
  const original = readSnapshot(file, true);
  if (!original) return { root, file, missing: true, raw: '', data: null, servers: {} };
  const bom = original.bytes.subarray(0, BOM.length).equals(BOM);
  const body = original.bytes.subarray(bom ? BOM.length : 0);
  const raw = body.toString('utf8');
  if (!Buffer.from(raw, 'utf8').equals(body)) throw safeError(`settings.json 不是有效 UTF-8：${file}`);
  let data;
  try { data = JSON.parse(raw); } catch {
    // JSON.parse 报错可包含私有值；不转发内容或备份子进程输出。
    throw safeError(`settings.json 解析失败：${file}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw safeError(`settings.json 顶层不是对象：${file}`);
  const servers = data.mcpServers;
  if (servers !== undefined && (!servers || typeof servers !== 'object' || Array.isArray(servers))) {
    throw safeError(`mcpServers 不是对象：${file}`);
  }
  return { root, file, missing: false, raw, bom, original, data, servers: servers || {} };
}

function summarize(name, server) {
  return {
    name,
    type: server && server.type ? String(server.type) : (server && server.url ? 'http' : 'stdio'),
    disabled: Boolean(server && server.disabled),
    includeTools: Array.isArray(server && server.includeTools) ? server.includeTools : [],
    excludeTools: Array.isArray(server && server.excludeTools) ? server.excludeTools : [],
  };
}

function withDisabled(server, disabled) {
  const copy = { ...server };
  if (disabled) copy.disabled = true;
  else delete copy.disabled;
  return copy;
}

function ensureBackup(side) {
  requireSnapshot(side.file, side.original, '备份前');
  const tool = path.join(__dirname, 'backup-file.js');
  if (!fs.existsSync(tool)) throw safeError(`缺少备份脚本：${tool}`);
  const result = spawnSync(process.execPath, [tool, side.file, '--label', 'mcp-toggle'], { encoding: 'utf8', timeout: 30000 });
  if (result.status !== 0) throw safeError(`备份失败（退出 ${Number.isInteger(result.status) ? result.status : 'unknown'}）：${side.file}`);
  const matches = [...(result.stdout || '').matchAll(/^\[备份\] (.+)$/gm)];
  const file = matches.length === 1 ? path.resolve(matches[0][1].trim()) : '';
  if (path.dirname(file) !== path.dirname(side.file) || !file.startsWith(`${side.file}.bak-mcp-toggle.`)) {
    throw safeError(`备份路径校验失败：${side.file}`);
  }
  const backup = readSnapshot(file);
  if (backup.identity === side.original.identity || backup.digest !== side.original.digest || !backup.bytes.equals(side.original.bytes)) {
    throw safeError(`CONFLICT 备份不是读取时的原始字节：${side.file}`, true);
  }
  return backup;
}

function intendedBytes(side) {
  const eol = side.raw.includes('\r\n') ? '\r\n' : side.raw.includes('\r') && !side.raw.includes('\n') ? '\r' : '\n';
  const trailing = /\s*$/.exec(side.raw)[0];
  const body = Buffer.from(JSON.stringify(side.data, null, 2).replace(/\n/g, eol) + trailing, 'utf8');
  return side.bom ? Buffer.concat([BOM, body]) : body;
}

function writeStage(side, bytes, kind, stages) {
  let fd;
  try {
    if (!sameParents(parentsOf(side.file), side.original.parents)) throw safeError(`CONFLICT 暂存目录身份发生变化：${side.file}`, true);
    const file = path.join(side.root, `.settings.json.mcp-toggle-${process.pid}-${crypto.randomBytes(12).toString('hex')}-${kind}.tmp`);
    fd = fs.openSync(file, 'wx', 0o600);
    const created = fs.fstatSync(fd, { bigint: true });
    regular(created, file);
    // 先认领空文件；失败时只清理本句柄已确认写入的前缀，绝不预认领完整私密内容。
    const empty = Buffer.alloc(0);
    const stage = { file, snapshot: { file, bytes: empty, digest: digest(empty), identity: identity(created),
      mode: created.mode, uid: created.uid, gid: created.gid, parents: side.original.parents, security: process.platform === 'win32' ? undefined : null } };
    stages.push(stage);
    stage.snapshot.security = windowsSecurity(file);
    if (process.platform === 'win32') {
      requireSnapshot(file, stage.snapshot, '空暂存所有权检查');
      stage.snapshot.security = windowsSecurity(file, { before: stage.snapshot.security, descriptor: side.original.security });
    } else {
      requireSnapshot(file, stage.snapshot, '空暂存所有权检查');
      if (created.uid !== side.original.uid || created.gid !== side.original.gid) {
        fs.fchownSync(fd, Number(side.original.uid), Number(side.original.gid));
        const owned = fs.fstatSync(fd, { bigint: true });
        if (identity(owned) !== stage.snapshot.identity || owned.uid !== side.original.uid || owned.gid !== side.original.gid) {
          throw safeError(`CONFLICT 空暂存所有者或属组未保留：${file}`, true);
        }
        stage.snapshot.uid = owned.uid;
        stage.snapshot.gid = owned.gid;
        stage.snapshot.mode = owned.mode;
      }
      fs.fchmodSync(fd, Number(side.original.mode & 0o777n));
      const secured = fs.fstatSync(fd, { bigint: true });
      if ((secured.mode & 0o777n) !== (side.original.mode & 0o777n)) throw safeError(`CONFLICT 空暂存权限未保留：${file}`, true);
      stage.snapshot.mode = secured.mode;
    }
    // Windows ACL 已在空文件上复制并核验；不以 fchmod 冒充 DACL。元数据不随写次数起 shell。
    requireSnapshot(file, stage.snapshot, '私密字节写入前安全校验');
    for (let offset = 0; offset < bytes.length;) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!Number.isInteger(written) || written <= 0 || written > bytes.length - offset) {
        throw safeError(`暂存写入未取得可确认进展：${side.file}`);
      }
      offset += written;
      stage.snapshot.bytes = bytes.subarray(0, offset);
      stage.snapshot.digest = digest(stage.snapshot.bytes);
      const current = fs.fstatSync(fd, { bigint: true });
      regular(current, file);
      if (identity(current) !== stage.snapshot.identity || current.mode !== stage.snapshot.mode || current.uid !== stage.snapshot.uid || current.gid !== stage.snapshot.gid || current.size !== BigInt(offset)) {
        throw safeError(`CONFLICT 暂存写入期间身份、权限、所有权或长度变化：${file}`, true);
      }
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    stage.snapshot = requireSnapshot(file, stage.snapshot, '暂存后完整字节校验');
    return stage;
  } catch (error) {
    if (error.mcpToggleSafe) throw error;
    throw safeError(`暂存失败（${errorCode(error)}）：${side.file}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function removeOwnedStage(stage) {
  try {
    const current = readSnapshot(stage.file, true);
    if (!current) return true;
    if (!sameSnapshot(current, stage.snapshot)) return false;
    fs.unlinkSync(stage.file);
    return true;
  } catch { return false; }
}

function rollback(changed, stages) {
  const result = { rolledBack: 0, conflicts: 0, rollbackFailed: 0 };
  for (const entry of [...changed].reverse()) {
    // rename 抛错也先查回实际状态，不假设它一定没有副作用。
    if (entry.attempted && !entry.published) {
      try {
        const current = readSnapshot(entry.side.file);
        if (sameSnapshot(current, entry.stage.snapshot)) entry.published = true;
        else if (!sameSnapshot(current, entry.side.original)) result.conflicts += 1;
      } catch { result.conflicts += 1; }
    }
    if (!entry.published) continue;
    let restore;
    try {
      requireSnapshot(entry.side.file, entry.stage.snapshot, '回滚所有权检查');
      restore = writeStage(entry.side, entry.side.original.bytes, 'rollback', stages);
      requireSnapshot(restore.file, restore.snapshot, '回滚暂存校验');
      requireSnapshot(entry.side.file, entry.stage.snapshot, '回滚发布前');
      fs.renameSync(restore.file, entry.side.file);
      requireSnapshot(entry.side.file, restore.snapshot, '回滚后完整字节校验');
      result.rolledBack += 1;
    } catch (error) {
      // 若恢复 rename 成功后才报告错误，用恢复暂存的身份与字节确认结果。
      let restored = false;
      if (restore) {
        try { restored = sameSnapshot(readSnapshot(entry.side.file), restore.snapshot); } catch {}
      }
      if (restored) result.rolledBack += 1;
      else if (error.conflict) result.conflicts += 1;
      else result.rollbackFailed += 1;
    }
  }
  return result;
}

function applyChanges(changes) {
  const changed = changes.filter((entry) => entry.changed);
  if (!changed.length) return;
  const stages = [];
  let failure;
  let restored;
  let cleanupConflicts = 0;
  try {
    // 所有备份及其原始字节都就绪，所有同目录独占暂存都校验后，才允许首次发布。
    for (const entry of changed) entry.backup = ensureBackup(entry.side);
    for (const entry of changed) entry.stage = writeStage(entry.side, intendedBytes(entry.side), 'publish', stages);
    for (const entry of changed) requireSnapshot(entry.backup.file, entry.backup, '全部备份再次校验');
    for (const entry of changes) requireSnapshot(entry.side.file, entry.side.original, '全部计划目标发布前');
    for (const entry of changed) {
      requireSnapshot(entry.stage.file, entry.stage.snapshot, '发布暂存校验');
      requireSnapshot(entry.side.file, entry.side.original, '原子替换前');
      entry.attempted = true;
      fs.renameSync(entry.stage.file, entry.side.file);
      entry.published = true;
      requireSnapshot(entry.side.file, entry.stage.snapshot, '发布后完整字节校验');
    }
    // 不只验证 disabled：连身份、全部预期字节和未变侧都一起核对。
    for (const entry of changes) requireSnapshot(entry.side.file, entry.changed ? entry.stage.snapshot : entry.side.original, '最终完整校验');
  } catch (error) {
    failure = error.mcpToggleSafe ? error.message : `发布失败（${errorCode(error)}）`;
    restored = rollback(changed, stages);
  } finally {
    for (const stage of stages) if (!removeOwnedStage(stage)) cleanupConflicts += 1;
  }
  if (failure) {
    const published = changed.filter((entry) => entry.published).length;
    const partial = restored.conflicts > 0 || restored.rollbackFailed > 0;
    const state = partial ? '[partial] 部分状态，冲突文件未覆盖' : published ? '已回滚本次发布' : '未发布';
    throw safeError(`${failure}；${state}；published=${published} rolledBack=${restored.rolledBack} conflicts=${restored.conflicts} rollbackFailed=${restored.rollbackFailed} cleanupConflicts=${cleanupConflicts}`);
  }
  if (cleanupConflicts) throw safeError(`配置已发布，但暂存清理冲突，未删除身份或字节不符的文件；cleanupConflicts=${cleanupConflicts}`);
}

function listSides(options) {
  const sides = targetRoots(options).map(readSide);
  if (options.json) {
    console.log(JSON.stringify({
      action: 'list',
      hint: HINT,
      sides: sides.map((side) => ({
        root: side.root,
        settings: side.file,
        missing: side.missing,
        servers: Object.entries(side.servers).map(([name, server]) => summarize(name, server)),
      })),
    }, null, 2));
    return 0;
  }
  for (const side of sides) {
    console.log(`[settings] ${side.file}${side.missing ? '（不存在）' : ''}`);
    const rows = Object.entries(side.servers).map(([name, server]) => summarize(name, server));
    if (!rows.length && !side.missing) console.log('  （未配置 mcpServers）');
    for (const row of rows) {
      const filters = [];
      if (row.includeTools.length) filters.push('include=' + row.includeTools.join(','));
      if (row.excludeTools.length) filters.push('exclude=' + row.excludeTools.join(','));
      console.log(`  ${row.name}\t${row.type}\t${row.disabled ? 'disabled' : 'enabled'}${filters.length ? '\t' + filters.join(' ') : ''}`);
    }
  }
  console.log(HINT);
  return 0;
}

function toggleSides(options) {
  const sides = targetRoots(options).map(readSide);
  const changes = [];
  for (const side of sides) {
    if (side.missing) throw safeError(`settings.json 不存在：${side.file}`);
    if (!Object.prototype.hasOwnProperty.call(side.servers, options.name)) {
      throw safeError(`server 不存在：${options.name}（${side.file}）`);
    }
    const current = side.servers[options.name];
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      throw safeError(`server 配置不是对象：${options.name}（${side.file}）`);
    }
    const next = withDisabled(current, options.action === 'disable');
    const changed = JSON.stringify(next) !== JSON.stringify(current);
    const entry = {
      side,
      root: side.root,
      settings: side.file,
      before: summarize(options.name, current),
      after: summarize(options.name, next),
      changed,
    };
    if (changed) side.servers[options.name] = next;
    changes.push(entry);
  }
  return changes;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    console.log(WRITE_BOUNDARY);
    console.log(HINT);
    return 0;
  }
  if (options.action === 'list') return listSides(options);
  const changes = toggleSides(options);
  const changed = changes.filter((entry) => entry.changed);
  if (options.apply) applyChanges(changes);
  if (options.json) {
    console.log(JSON.stringify({
      action: options.action,
      name: options.name,
      apply: options.apply,
      hint: HINT,
      sides: changes.map((entry) => ({
        root: entry.root,
        settings: entry.settings,
        changed: entry.changed,
        applied: options.apply && entry.changed,
        before: entry.before,
        after: entry.after,
      })),
    }, null, 2));
    return 0;
  }
  for (const entry of changes) {
    const label = !entry.changed ? '[无需修改]' : options.apply ? '[已写入]' : '[预览]';
    const tail = entry.changed && !options.apply ? '（未写入，加 --apply 生效）' : '';
    console.log(`${label} ${entry.settings}：${options.name} ${entry.before.disabled ? 'disabled' : 'enabled'} -> ${entry.after.disabled ? 'disabled' : 'enabled'}${tail}`);
  }
  if (options.apply && changed.length) console.log('备份已生成在同目录 settings.json.bak.*。');
  console.log(HINT);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.mcpToggleSafe ? error.message : `操作失败（${errorCode(error)}）`);
  process.exitCode = error.exitCode || 1;
}
