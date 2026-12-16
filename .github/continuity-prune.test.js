'use strict';
const test = require('node:test');
const { after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const c = require('../scripts/continuity.cjs');
const { acquireStoreLock } = require('../scripts/continuity-store-lock.cjs');
const script = path.join(__dirname, '..', 'scripts', 'continuity.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-continuity-prune-'));
const previousTranscriptRoots = process.env.CONTINUITY_TRANSCRIPT_ROOTS;
process.env.CONTINUITY_TRANSCRIPT_ROOTS = root;
process.env.CONTINUITY_PRUNE_TMP = root;
after(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); }
  finally {
    if (previousTranscriptRoots === undefined) delete process.env.CONTINUITY_TRANSCRIPT_ROOTS;
    else process.env.CONTINUITY_TRANSCRIPT_ROOTS = previousTranscriptRoots;
  }
});
let seq = 0;

function pruneConfig(store, value = {}) {
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, 'prune.json'), JSON.stringify({
    schema: 1, enabled: true, retentionDays: 90, orphanGraceDays: 7,
    quarantineRoot: path.join(path.dirname(store), 'quarantine'), ...value,
  }));
}

function session(store, base, id, task, options = {}) {
  const auto = options.auto !== false;
  const cwd = path.join(base, 'ws-' + id.slice(0, 6));
  fs.mkdirSync(cwd, { recursive: true });
  const transcript = path.join(base, id + '.jsonl');
  fs.writeFileSync(transcript, '');
  const o = { store, cwd, session: id, task, transcript };
  c.enable(o);
  if (auto) {
    const file = path.join(c.location(o).dir, 'scope.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), auto: true }));
  }
  fs.appendFileSync(transcript, JSON.stringify({
    type: 'user', humanInput: true, sessionId: id, cwd, uuid: crypto.randomUUID(),
    timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'text', text: options.text || ('证据 ' + task) }] },
  }) + '\n');
  c.capture(o);
  if (options.days) ageSession(o, options.days);
  return o;
}

function ageSession(o, days) {
  const dir = c.location(o).dir;
  const at = new Date(Date.now() - days * 86400000);
  const scopeFile = path.join(dir, 'scope.json');
  const scope = JSON.parse(fs.readFileSync(scopeFile, 'utf8'));
  fs.writeFileSync(scopeFile, JSON.stringify({ ...scope, createdAt: at.toISOString() }));
  fs.writeFileSync(path.join(dir, 'last-UserPromptSubmit.json'), JSON.stringify({ schema: 1, event: 'UserPromptSubmit', at: at.toISOString(), session: o.session }));
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (/^(scope\.json|continuity\.sqlite(?:-wal|-shm)?)$/.test(name)) fs.utimesSync(file, at, at);
  }
}

function hashOf(o) { return c.location(o).dir.split(path.sep).at(-1); }

function snapshot(dir) {
  const out = [];
  const walk = current => {
    for (const name of fs.readdirSync(current).sort()) {
      const file = path.join(current, name);
      const stat = fs.statSync(file);
      if (stat.isDirectory()) walk(file);
      else out.push([path.relative(dir, file), stat.size, stat.mtimeMs]);
    }
  };
  walk(dir);
  return JSON.stringify(out);
}

test('store OS file lock serializes writers and process exit releases it', () => {
  const store = path.join(root, 'store-lock-' + (++seq));
  fs.mkdirSync(store, { recursive: true });
  const first = acquireStoreLock(store);
  assert.ok(first);
  assert.equal(acquireStoreLock(store), null, 'a second writer must observe the held OS file lock');
  if (process.platform === 'win32') {
    const lockFile = path.join(store, '.continuity-control.lock');
    assert.throws(() => fs.renameSync(lockFile, lockFile + '.moved'), undefined,
      'the native lock handle prevents replacing its path while held');
  }

  const lockModule = path.join(__dirname, '..', 'scripts', 'continuity-store-lock.cjs');
  const busyChild = spawnSync(process.execPath, ['-e', `
    const { acquireStoreLock } = require(${JSON.stringify(lockModule)});
    if (acquireStoreLock(process.argv[1])) process.exit(5);
  `, store], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(busyChild.status, 0, busyChild.stderr);

  first.release();
  const afterRelease = acquireStoreLock(store);
  assert.ok(afterRelease, 'release closes the OS lock handle');
  afterRelease.release();

  const child = spawnSync(process.execPath, ['-e', `
    const { acquireStoreLock } = require(${JSON.stringify(lockModule)});
    if (!acquireStoreLock(process.argv[1])) process.exit(4);
    process.stdout.write('LOCK_HELD');
    process.exit(0);
  `, store], { encoding: 'utf8', windowsHide: true });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, 'LOCK_HELD');
  let afterExit = null;
  const pause = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  for (let attempt = 0; attempt < 50 && !afterExit; attempt += 1) {
    afterExit = acquireStoreLock(store);
    if (!afterExit) Atomics.wait(pause, 0, 0, 20);
  }
  assert.ok(afterExit, 'the operating system releases the file lock when its owner exits');
  afterExit.release();
  assert.equal(fs.existsSync(path.join(store, '.continuity-control.lock')), true);
  assert.equal(fs.existsSync(path.join(store, '.continuity-control.sqlite')), false);
  assert.equal(fs.existsSync(path.join(store, 'prune.lock')), false);
});

test('store lock rejects symlink and hardlinked lock files', t => {
  const store = path.join(root, 'unsafe-store-lock-' + (++seq));
  fs.mkdirSync(store, { recursive: true });
  const victim = path.join(root, 'lock-victim-' + seq);
  fs.writeFileSync(victim, 'protected');
  const lockFile = path.join(store, '.continuity-control.lock');
  try { fs.symlinkSync(victim, lockFile); }
  catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) {
      t.skip('file symlink creation is unavailable in this Windows environment');
      return;
    }
    throw error;
  }
  assert.throws(() => acquireStoreLock(store));
  assert.equal(fs.readFileSync(victim, 'utf8'), 'protected');
  fs.unlinkSync(lockFile);

  fs.linkSync(victim, lockFile);
  assert.throws(() => acquireStoreLock(store));
  assert.equal(fs.readFileSync(victim, 'utf8'), 'protected');
});

test('POSIX store lock refuses a group-writable store directory', t => {
  if (process.platform === 'win32') {
    t.skip('POSIX lock-directory ownership and mode checks do not apply on Windows');
    return;
  }
  const store = path.join(root, 'group-writable-store-lock-' + (++seq));
  fs.mkdirSync(store, { recursive: true, mode: 0o770 });
  fs.chmodSync(store, 0o770);
  assert.throws(() => acquireStoreLock(store), error => error.code === 'DATABASE_LOCK_DIRECTORY_UNSAFE');
});

test('store lock leaves SQLite sidecar links and their targets untouched', t => {
  const store = path.join(root, 'sidecar-store-lock-' + (++seq));
  fs.mkdirSync(store, { recursive: true });
  const sidecars = ['-journal', '-wal', '-shm'].map(suffix => {
    const target = path.join(root, 'sidecar-victim-' + seq + suffix);
    const link = path.join(store, '.continuity-control.sqlite' + suffix);
    fs.writeFileSync(target, Buffer.alloc(8192, 0x41));
    return { target, link, before: crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex') };
  });
  try {
    for (const sidecar of sidecars) fs.symlinkSync(sidecar.target, sidecar.link);
  } catch (error) {
    for (const sidecar of sidecars) {
      try { fs.unlinkSync(sidecar.link); } catch {}
    }
    if (process.platform === 'win32' && ['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) {
      t.skip('file symlink creation is unavailable in this Windows environment');
      return;
    }
    throw error;
  }

  const lock = acquireStoreLock(store);
  assert.ok(lock);
  lock.release();
  for (const sidecar of sidecars) {
    assert.equal(fs.lstatSync(sidecar.link).isSymbolicLink(), true);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(sidecar.target)).digest('hex'), sidecar.before);
  }
});

test('prune 默认只干跑，apply 才把超期自动档移入隔离区且近期档不受影响', () => {
  const base = path.join(root, 'prune-core-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const old = session(store, base, 'aaaaaaaa-1111-4111-8111-111111111111', 'OLD-TASK', { days: 40 });
  session(store, base, 'bbbbbbbb-2222-4222-8222-222222222222', 'NEW-TASK', { days: 1 });
  const before = snapshot(store);
  const dry = c.prune({ store });
  assert.equal(dry.status, 'DRY_RUN');
  assert.deepEqual(dry.candidates.map(item => item.sessionHash), [hashOf(old)]);
  assert.match(dry.candidates[0].reasons.join(','), /expired/);
  assert.equal(snapshot(store), before);
  const applied = c.prune({ store, apply: true });
  assert.equal(applied.status, 'PRUNED');
  assert.equal(applied.deleted.length, 1);
  assert.equal(applied.errors.length, 0);
  assert.equal(fs.existsSync(c.location(old).dir), false);
  const manifest = JSON.parse(fs.readFileSync(path.join(applied.quarantineBatch, 'manifest.json'), 'utf8'));
  assert.equal(manifest.sessions.length, 1);
  assert.equal(manifest.sessions[0].sessionHash, hashOf(old));
  for (const file of manifest.sessions[0].files) {
    if (!file.sha256) continue;
    const moved = fs.readFileSync(path.join(applied.quarantineBatch, manifest.sessions[0].cwdHash, manifest.sessions[0].sessionHash, file.path));
    assert.equal(crypto.createHash('sha256').update(moved).digest('hex'), file.sha256);
  }
});

test('dry-run 不会为一个空存储创建 control lock 文件', () => {
  const store = path.join(root, 'dry-run-empty-store-' + (++seq));
  pruneConfig(store);
  const controlLock = path.join(store, '.continuity-control.lock');
  assert.equal(fs.existsSync(controlLock), false);
  const result = c.prune({ store });
  assert.equal(result.status, 'DRY_RUN');
  assert.equal(fs.existsSync(controlLock), false);
});

test('手工任务档案默认不被自动清理，显式 includeManual 才纳入', () => {
  const base = path.join(root, 'prune-manual-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const manual = session(store, base, 'cccccccc-3333-4333-8333-333333333333', 'REAL-EVIDENCE', { auto: false, days: 60 });
  const auto = session(store, base, 'dddddddd-4444-4444-8444-444444444444', 'AUTO-TASK', { days: 60 });
  const dry = c.prune({ store });
  assert.deepEqual(dry.candidates.map(item => item.sessionHash), [hashOf(auto)]);
  const forced = c.prune({ store, includeManual: true });
  assert.deepEqual(new Set(forced.candidates.map(item => item.sessionHash)), new Set([hashOf(manual), hashOf(auto)]));
  assert.ok(fs.existsSync(c.location(manual).dir));
});

test('来源 transcript 消失的孤儿档按宽限期清理，宽限内不动', () => {
  const base = path.join(root, 'prune-orphan-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 90, orphanGraceDays: 7 });
  const orphan = session(store, base, 'eeeeeeee-5555-4555-8555-555555555555', 'DELETED-SESSION', { days: 10 });
  const recent = session(store, base, 'ffffffff-6666-4666-8666-666666666666', 'RECENT-ORPHAN', { days: 1 });
  fs.unlinkSync(orphan.transcript);
  fs.unlinkSync(recent.transcript);
  const dry = c.prune({ store });
  assert.deepEqual(dry.candidates.map(item => item.sessionHash), [hashOf(orphan)]);
  assert.match(dry.candidates[0].reasons.join(','), /orphan/);
  assert.ok(fs.existsSync(c.location(recent).dir));
});

test('新鲜 capture.lock 阻止清理，陈旧锁不阻止', () => {
  const base = path.join(root, 'prune-lock-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const locked = session(store, base, '11111111-7777-4777-8777-777777777777', 'LOCKED', { days: 60 });
  const lock = path.join(c.location(locked).dir, 'capture.lock');
  fs.writeFileSync(lock, '');
  assert.equal(c.prune({ store }).candidates.length, 0);
  const old = new Date(Date.now() - 2 * 3600 * 1000);
  fs.utimesSync(lock, old, old);
  assert.deepEqual(c.prune({ store }).candidates.map(item => item.sessionHash), [hashOf(locked)]);
});

test('真正不存在的空档按宽限期清掉，零字节或不可读数据库受保护', () => {
  const base = path.join(root, 'prune-empty-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 90, orphanGraceDays: 7 });
  const empty = { store, cwd: path.join(base, 'ws-empty'), session: '22222222-8888-4888-8888-888888888888', task: 'EMPTY' };
  fs.mkdirSync(empty.cwd, { recursive: true });
  c.enable(empty);
  const emptyScope = path.join(c.location(empty).dir, 'scope.json');
  fs.writeFileSync(emptyScope, JSON.stringify({ ...JSON.parse(fs.readFileSync(emptyScope, 'utf8')), auto: true }));
  ageSession(empty, 10);
  const broken = session(store, base, '33333333-9999-4999-8999-999999999999', 'BROKEN', { days: 10 });
  const corrupt = session(store, base, '44444444-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'CORRUPT', { days: 10 });
  const at = new Date(Date.now() - 10 * 86400000);
  for (const o of [broken, corrupt]) {
    const file = path.join(c.location(o).dir, 'continuity.sqlite');
    fs.writeFileSync(file, o === broken ? '' : 'not-a-sqlite-database');
    fs.utimesSync(file, at, at);
  }
  const dry = c.prune({ store });
  const hashes = dry.candidates.map(item => item.sessionHash);
  assert.ok(hashes.includes(hashOf(empty)));
  assert.equal(hashes.includes(hashOf(broken)), false);
  assert.equal(hashes.includes(hashOf(corrupt)), false);
});

test('rollback journal 存在时数据库无法判空并且不会进入清理候选', () => {
  const base = path.join(root, 'prune-rollback-journal-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 1, orphanGraceDays: 0 });
  const item = session(store, base, '12121212-3434-4567-8989-121212121212', 'ROLLBACK-JOURNAL', { days: 10 });
  const database = c.databasePath(c.location(item));
  fs.writeFileSync(database + '-journal', 'fixture rollback journal');

  const dry = c.prune({ store });
  assert.equal(dry.candidates.some(candidate => candidate.sessionHash === hashOf(item)), false,
    JSON.stringify(c.planPrune(store, c.prunePolicy(store)).sessions.filter(candidate => candidate.sessionHash === hashOf(item))));
  assert.equal(fs.readFileSync(database + '-journal', 'utf8'), 'fixture rollback journal');
});

for (const changedFile of ['database', 'wal']) {
  test('database snapshot rejects source ' + changedFile + ' changes before prune decisions', () => {
    const base = path.join(root, 'prune-snapshot-change-' + changedFile + '-' + (++seq));
    const store = path.join(base, 'store');
    pruneConfig(store, { retentionDays: 1, orphanGraceDays: 0 });
    const item = session(store, base, '13131313-4545-4678-9a9a-131313131313', 'SNAPSHOT-CHANGE');
    const database = c.databasePath(c.location(item));
    const source = changedFile === 'database' ? database : database + '-wal';
    let liveDatabase;
    const originalWriteFileSync = fs.writeFileSync;
    let changed = false;
    try {
      if (changedFile === 'wal') {
        liveDatabase = new DatabaseSync(database);
        liveDatabase.exec('PRAGMA journal_mode = WAL');
        liveDatabase.exec('CREATE TABLE snapshot_wal_probe (value TEXT NOT NULL)');
        liveDatabase.prepare('INSERT INTO snapshot_wal_probe (value) VALUES (?)').run('stable wal fixture');
        assert.ok(fs.existsSync(source));
      }
      // Opening the writer refreshes WAL/SHM activity. Age the finished fixture
      // so the retention policy reaches the snapshot in both halves of the test.
      ageSession(item, 10);
      const stable = c.prune({ store });
      assert.deepEqual(stable.candidates.map(candidate => candidate.sessionHash), [hashOf(item)]);

      fs.writeFileSync = function (file, ...args) {
        const result = originalWriteFileSync.call(this, file, ...args);
        if (!changed && path.basename(String(file)) === 'copy.sqlite') {
          if (liveDatabase) liveDatabase.prepare('INSERT INTO snapshot_wal_probe (value) VALUES (?)').run('committed during copy');
          else fs.appendFileSync(source, 'changed');
          changed = true;
        }
        return result;
      };
      const dry = c.prune({ store });
      assert.equal(changed, true, 'the synthetic source must change after the private copy is written');
      assert.equal(dry.candidates.some(candidate => candidate.sessionHash === hashOf(item)), false);
    } finally {
      fs.writeFileSync = originalWriteFileSync;
      if (liveDatabase) liveDatabase.close();
    }
  });
}

test('hook 在 SessionStart 自动清理并每日节流，配置关闭时完全不执行', () => {
  const base = path.join(root, 'prune-hook-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const old = session(store, base, '55555555-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'OLD-HOOK', { days: 60 });
  const live = session(store, base, '66666666-cccc-4ccc-8ccc-cccccccccccc', 'LIVE', { days: 0 });
  c.hook({ cwd: live.cwd, session_id: live.session, transcript_path: live.transcript, hook_event_name: 'SessionStart', source: 'startup' }, { store });
  assert.equal(fs.existsSync(c.location(old).dir), false);
  assert.ok(fs.existsSync(path.join(store, 'prune-state.json')));
  const next = session(store, base, '77777777-dddd-4ddd-8ddd-dddddddddddd', 'SECOND-OLD', { days: 60 });
  c.hook({ cwd: live.cwd, session_id: live.session, transcript_path: live.transcript, hook_event_name: 'SessionStart', source: 'startup' }, { store });
  assert.ok(fs.existsSync(c.location(next).dir), '24h 内不重复清理');
  const stateFile = path.join(store, 'prune-state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), lastRunAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString() }));
  c.hook({ cwd: live.cwd, session_id: live.session, transcript_path: live.transcript, hook_event_name: 'SessionStart', source: 'startup' }, { store });
  assert.equal(fs.existsSync(c.location(next).dir), false);
  pruneConfig(store, { enabled: false, retentionDays: 30 });
  const off = session(store, base, '88888888-eeee-4eee-8eee-eeeeeeeeeeee', 'DISABLED-OLD', { days: 60 });
  c.hook({ cwd: live.cwd, session_id: live.session, transcript_path: live.transcript, hook_event_name: 'SessionStart', source: 'startup' }, { store });
  assert.ok(fs.existsSync(c.location(off).dir));
});

test('当前会话永远排除在清理之外', () => {
  const base = path.join(root, 'prune-current-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const current = session(store, base, '99999999-ffff-4fff-8fff-ffffffffffff', 'CURRENT', { days: 90 });
  const other = session(store, base, 'aaaaaaab-1111-4111-8111-aaaaaaaaaaaa', 'OTHER', { days: 90 });
  c.hook({ cwd: current.cwd, session_id: current.session, transcript_path: current.transcript, hook_event_name: 'SessionStart', source: 'resume' }, { store });
  assert.ok(fs.existsSync(c.location(current).dir));
  assert.equal(fs.existsSync(c.location(other).dir), false);
});

test('隔离区最多保留配置批次，非本工具目录不动', () => {
  const base = path.join(root, 'prune-quarantine-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 3, quarantineDays: 7 });
  fs.mkdirSync(rootDir, { recursive: true });
  for (const stamp of ['20260101T000000Z-aaaaaa', '20260102T000000Z-bbbbbb', '20260103T000000Z-cccccc', '20260104T000000Z-dddddd']) {
    fs.mkdirSync(path.join(rootDir, stamp), { recursive: true });
    fs.writeFileSync(path.join(rootDir, stamp, 'manifest.json'), JSON.stringify({
      schema: 1, tool: 'continuity-prune', status: 'complete', store, sessions: [],
    }));
  }
  fs.mkdirSync(path.join(rootDir, 'unrelated'), { recursive: true });
  const result = c.prune({ store, apply: true });
  assert.deepEqual(result.quarantineCleanup, ['20260101T000000Z-aaaaaa'], JSON.stringify(result.errors));
  assert.ok(fs.existsSync(path.join(rootDir, '20260102T000000Z-bbbbbb')));
  assert.ok(fs.existsSync(path.join(rootDir, '20260104T000000Z-dddddd')));
  assert.ok(fs.existsSync(path.join(rootDir, 'unrelated')));
});

test('清理隔离批次前将目录原子移入暂存区并复核身份，替换目录保留', () => {
  const base = path.join(root, 'prune-quarantine-replacement-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 3, quarantineDays: 7 });
  fs.mkdirSync(rootDir, { recursive: true });
  for (const stamp of ['20260101T000000Z-aaaaaa', '20260102T000000Z-bbbbbb', '20260103T000000Z-cccccc', '20260104T000000Z-dddddd']) {
    const batch = path.join(rootDir, stamp);
    fs.mkdirSync(batch, { recursive: true });
    fs.writeFileSync(path.join(batch, 'manifest.json'), JSON.stringify({
      schema: 1, tool: 'continuity-prune', status: 'complete', store, sessions: [],
    }));
  }

  const target = path.join(rootDir, '20260101T000000Z-aaaaaa');
  const trustedBatch = target + '.trusted';
  const externalDirectory = path.join(base, 'external-directory');
  fs.mkdirSync(externalDirectory);
  fs.writeFileSync(path.join(externalDirectory, 'sentinel.txt'), 'preserve concurrent replacement');
  const originalRenameSync = fs.renameSync;
  const originalSpawnSync = childProcess.spawnSync;
  let replaced = false;
  const injectReplacement = () => {
    if (replaced) return;
    replaced = true;
    originalRenameSync(target, trustedBatch);
    originalRenameSync(externalDirectory, target);
  };
  childProcess.spawnSync = function (command, args, options) {
    if (!replaced && typeof options?.input === 'string' && JSON.parse(options.input).action === 'move') injectReplacement();
    return originalSpawnSync.call(this, command, args, options);
  };

  let result;
  try { result = c.prune({ store, apply: true }); }
  finally { childProcess.spawnSync = originalSpawnSync; }

  assert.equal(replaced, true, '竞态必须在暂存移动或旧版递归删除的真实边界触发');
  assert.deepEqual(result.quarantineCleanup, []);
  assert.equal(fs.readFileSync(path.join(target, 'sentinel.txt'), 'utf8'), 'preserve concurrent replacement');
  assert.equal(JSON.parse(fs.readFileSync(path.join(trustedBatch, 'manifest.json'), 'utf8')).status, 'complete');
  assert.equal(fs.existsSync(externalDirectory), false);
  assert.equal(fs.readdirSync(rootDir).some(name => name.startsWith('.cleanup-')), false);
});

test('容量上限触发最旧自动档 LRU 清理，手工档仍保留', () => {
  const base = path.join(root, 'prune-quota-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 365, maxStoreBytes: 1 });
  const older = session(store, base, 'bbbbbbbc-2222-4222-8222-bbbbbbbbbbbb', 'OLDER', { days: 20 });
  session(store, base, 'cccccccd-3333-4333-8333-cccccccccccc', 'NEWER', { days: 2 });
  session(store, base, 'ddddddee-4444-4444-8444-dddddddddddd', 'MANUAL', { auto: false, days: 300 });
  const dry = c.prune({ store });
  assert.equal(dry.candidates[0].sessionHash, hashOf(older));
  assert.match(dry.candidates[0].reasons.join(','), /quota/);
  assert.equal(dry.candidates.some(item => item.manual), false);
});

test('prune 命令行 apply 返回 0，非法保留期返回 3 且不改档案', () => {
  const base = path.join(root, 'prune-cli-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const old = session(store, base, 'eeeeeeff-5555-4555-8555-eeeeeeeeeeee', 'CLI-OLD', { days: 60 });
  const env = { ...process.env, CONTINUITY_PRUNE_TMP: root };
  const invalid = spawnSync(process.execPath, [script, 'prune', '--store', store, '--retention-days', 'abc'], { encoding: 'utf8', env, timeout: 10000 });
  assert.equal(invalid.status, 3);
  assert.equal(JSON.parse(invalid.stdout).status, 'INVALID_CONFIG');
  assert.ok(fs.existsSync(c.location(old).dir));
  const applied = spawnSync(process.execPath, [script, 'prune', '--store', store, '--apply'], { encoding: 'utf8', env, timeout: 10000 });
  assert.equal(applied.status, 0);
  assert.equal(JSON.parse(applied.stdout).status, 'PRUNED');
  assert.equal(fs.existsSync(c.location(old).dir), false);
});

function legacyRecord(o, days) {
  const dir = c.location(o).dir;
  const scopeFile = path.join(dir, 'scope.json');
  const scope = JSON.parse(fs.readFileSync(scopeFile, 'utf8'));
  const at = new Date(Date.now() - days * 86400000).toISOString();
  fs.writeFileSync(scopeFile, JSON.stringify({ ...scope, auto: true, createdAt: at }));
  const transcript = path.join(o.cwd, o.session + '.jsonl');
  fs.writeFileSync(transcript, '');
  const body = { schema: 1, task: o.task, session: o.session, cwd: scope.cwd, kind: 'user-request', text: 'LEGACY-EVIDENCE', source: { file: transcript, byteOffset: 0, byteLength: 0, sha256: crypto.createHash('sha256').update('').digest('hex') } };
  const id = crypto.createHash('sha256').update(JSON.stringify({ ...body, origin: body.source })).digest('hex');
  const record = { id, capturedAt: at, integrity: crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex'), ...body };
  const records = path.join(dir, 'records');
  fs.mkdirSync(records, { recursive: true });
  const file = path.join(records, id + '.json');
  fs.writeFileSync(file, JSON.stringify(record));
  const old = new Date(Date.now() - days * 86400000);
  for (const item of [scopeFile, file]) fs.utimesSync(item, old, old);
  return file;
}

test('旧 JSON 档案不被误判为空档，0 字节库加 legacy 记录也受保护', () => {
  const base = path.join(root, 'prune-legacy-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const legacy = { store, cwd: path.join(base, 'ws-legacy'), session: '11111111-aaaa-4aaa-8aaa-111111111111', task: 'LEGACY-TASK' };
  fs.mkdirSync(legacy.cwd, { recursive: true });
  c.enable(legacy);
  legacyRecord(legacy, 20);
  assert.equal(c.prune({ store }).candidates.some(item => item.sessionHash === hashOf(legacy)), false);
  const db = path.join(c.location(legacy).dir, 'continuity.sqlite');
  fs.writeFileSync(db, '');
  const old = new Date(Date.now() - 20 * 86400000);
  fs.utimesSync(db, old, old);
  assert.equal(c.prune({ store }).candidates.some(item => item.sessionHash === hashOf(legacy)), false);
});

test('prune 排除指定当前会话，手工 apply 不会删它', () => {
  const base = path.join(root, 'prune-exclude-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const current = session(store, base, '22222222-bbbb-4bbb-8bbb-222222222222', 'CURRENT', { days: 60 });
  const other = session(store, base, '33333333-cccc-4ccc-8ccc-333333333333', 'OTHER', { days: 60 });
  const applied = c.prune({ store, apply: true, cwd: current.cwd, session: current.session });
  assert.equal(applied.deleted.length, 1);
  assert.ok(fs.existsSync(c.location(current).dir));
  assert.equal(fs.existsSync(c.location(other).dir), false);
  assert.equal(c.prune({ store, cwd: current.cwd }).status, 'INVALID_ARGUMENT');
});

test('transcript 移到已知根目录时不判孤儿', () => {
  const base = path.join(root, 'prune-alt-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 90, orphanGraceDays: 7 });
  const o = session(store, base, '44444444-dddd-4ddd-8ddd-444444444444', 'MOVED', { days: 10 });
  fs.unlinkSync(o.transcript);
  const alt = path.join(base, 'qoder-cn', 'projects', 'project-x', o.session + '.jsonl');
  fs.mkdirSync(path.dirname(alt), { recursive: true });
  fs.writeFileSync(alt, '');
  assert.equal(c.prune({ store }).candidates.some(item => item.sessionHash === hashOf(o)), false);
});

test('未完成隔离批次可通过 recover 移回，list 能列出批次', () => {
  const base = path.join(root, 'prune-recover-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const old = session(store, base, '55555555-eeee-4eee-8eee-555555555555', 'RECOVER', { days: 60 });
  const applied = c.prune({ store, apply: true });
  assert.equal(applied.deleted.length, 1);
  const manifestFile = path.join(applied.quarantineBatch, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.status = 'inprogress';
  for (const item of manifest.sessions) delete item.restoredAt;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  assert.equal(c.listQuarantine(store).batches.length, 1);
  const recovered = c.recoverQuarantine(store);
  assert.equal(recovered.status, 'RECOVERED');
  assert.equal(recovered.restored.length, 1);
  assert.ok(fs.existsSync(c.location(old).dir));
});

test('recover rejects manifest path traversal before constructing source or target paths', () => {
  const base = path.join(root, 'prune-recover-traversal-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const old = session(store, base, '57575757-eeee-4eee-8eee-575757575757', 'RECOVER-TRAVERSAL', { days: 60 });
  const applied = c.prune({ store, apply: true });
  assert.equal(applied.deleted.length, 1);
  const manifestFile = path.join(applied.quarantineBatch, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.status = 'incomplete';
  manifest.sessions[0].cwdHash = '../../outside';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const outside = path.join(base, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'sentinel.txt'), 'must remain untouched');

  const recovered = c.recoverQuarantine(store);
  assert.equal(recovered.status, 'RECOVERED');
  assert.deepEqual(recovered.restored, []);
  assert.equal(recovered.errors.length, 0);
  assert.equal(fs.readFileSync(path.join(outside, 'sentinel.txt'), 'utf8'), 'must remain untouched');
  assert.equal(fs.existsSync(c.location(old).dir), false);
  assert.deepEqual(c.listQuarantine(store).batches, []);
});

test('quarantine manifests are bound to the selected store before cleanup or recovery', () => {
  const base = path.join(root, 'prune-recover-store-binding-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const old = session(store, base, '58585858-eeee-4eee-8eee-585858585858', 'RECOVER-STORE', { days: 60 });
  const applied = c.prune({ store, apply: true });
  const manifestFile = path.join(applied.quarantineBatch, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.status = 'incomplete';
  manifest.store = path.join(base, 'another-store');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));

  const recovered = c.recoverQuarantine(store);
  assert.equal(recovered.status, 'RECOVERED');
  assert.deepEqual(recovered.restored, []);
  assert.equal(fs.existsSync(c.location(old).dir), false);
  assert.deepEqual(c.listQuarantine(store).batches, []);
});

test('recover refuses to read a manifest after its batch parent is replaced', t => {
  const base = path.join(root, 'prune-recover-parent-swap-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const old = session(store, base, '59595959-eeee-4eee-8eee-595959595959', 'RECOVER-PARENT-SWAP', { days: 60 });
  const applied = c.prune({ store, apply: true });
  const batch = applied.quarantineBatch;
  const manifestFile = path.join(batch, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.status = 'incomplete';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));

  const outside = path.join(base, 'external-batch');
  fs.mkdirSync(outside);
  const junctionProbe = path.join(base, 'junction-probe');
  try {
    fs.symlinkSync(outside, junctionProbe, 'junction');
    fs.rmSync(junctionProbe, { recursive: true, force: true });
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
      t.skip('platform does not permit creating a junction fixture');
      return;
    }
    throw error;
  }
  const outsideManifest = path.join(outside, 'manifest.json');
  fs.writeFileSync(outsideManifest, JSON.stringify({ schema: 1, tool: 'continuity-prune', sessions: [] }));
  const outsideIdentity = fs.statSync(outsideManifest);
  const movedBatch = batch + '.trusted';
  const originalOpenSync = fs.openSync;
  const originalReadSync = fs.readSync;
  const originalFstatSync = fs.fstatSync;
  let replaced = false;
  let externalManifestRead = false;
  let recovered;
  try {
    fs.openSync = function (file, ...args) {
      const openedPath = path.resolve(String(file));
      const expectedPath = path.resolve(manifestFile);
      if (!replaced && (process.platform === 'win32'
        ? openedPath.toLowerCase() === expectedPath.toLowerCase()
        : openedPath === expectedPath)) {
        replaced = true;
        fs.renameSync(batch, movedBatch);
        fs.symlinkSync(outside, batch, 'junction');
      }
      return originalOpenSync.call(this, file, ...args);
    };
    fs.readSync = function (fd, ...args) {
      const opened = originalFstatSync.call(fs, fd);
      if (opened.dev === outsideIdentity.dev && opened.ino === outsideIdentity.ino) externalManifestRead = true;
      return originalReadSync.call(this, fd, ...args);
    };
    recovered = c.recoverQuarantine(store);
  } finally {
    fs.openSync = originalOpenSync;
    fs.readSync = originalReadSync;
    try { fs.rmSync(batch, { recursive: true, force: true }); } catch {}
    try { fs.renameSync(movedBatch, batch); } catch {}
  }

  assert.equal(replaced, true);
  assert.equal(externalManifestRead, false);
  assert.deepEqual(recovered.restored, []);
  assert.equal(fs.existsSync(c.location(old).dir), false);
  assert.ok(fs.existsSync(path.join(batch, manifest.sessions[0].cwdHash, manifest.sessions[0].sessionHash)));
});

for (const [label, setup] of [
  ['quarantine root symlink', (base, target) => fs.symlinkSync(target, path.join(base, 'quarantine-link'), 'junction')],
  ['quarantine ancestor junction', (base, target) => {
    fs.symlinkSync(target, path.join(base, 'quarantine-parent'), 'junction');
  }],
]) {
  test(label + ' is rejected before pruning', t => {
    const base = path.join(root, 'prune-unsafe-root-' + (++seq));
    const store = path.join(base, 'store');
    const target = path.join(base, 'outside-quarantine');
    fs.mkdirSync(target, { recursive: true });
    try { setup(base, target); }
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
        t.skip('platform does not permit creating a junction fixture');
        return;
      }
      throw error;
    }
    const quarantineRoot = label.includes('ancestor')
      ? path.join(base, 'quarantine-parent', 'nested')
      : path.join(base, 'quarantine-link');
    pruneConfig(store, { quarantineRoot });
    const policy = c.prunePolicy(store);
    assert.equal(policy.invalid, 'INVALID_QUARANTINE');
    assert.equal(c.prune({ store }).status, 'INVALID_CONFIG');
  });
}

test('scope.json 的 mtime 不会给旧会话续命', () => {
  const base = path.join(root, 'prune-activity-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const o = session(store, base, '66666666-ffff-4fff-8fff-666666666666', 'OLD', { days: 60 });
  const now = new Date();
  fs.utimesSync(path.join(c.location(o).dir, 'scope.json'), now, now);
  assert.ok(c.prune({ store }).candidates.some(item => item.sessionHash === hashOf(o)));
});

test('apply 写审计与检查缓存，dry-run 零写入', () => {
  const base = path.join(root, 'prune-audit-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  session(store, base, '77777777-aaaa-4aaa-8aaa-777777777777', 'AUDIT', { days: 60 });
  const before = snapshot(store);
  c.prune({ store });
  assert.equal(snapshot(store), before);
  assert.equal(fs.existsSync(path.join(store, 'prune-audit.jsonl')), false);
  c.prune({ store, apply: true });
  assert.ok(fs.existsSync(path.join(store, 'prune-audit.jsonl')));
  assert.ok(fs.existsSync(path.join(store, 'prune-cache.json')));
});

// ---- T-04：跨设备隔离先核字节再删源 ----
// EXDEV 无法在单盘夹具里自然触发，只能注入；注入点严格限定为本会话目录，
// 免得把 atomic() 的 renameSync 也改成跨设备，污染 manifest 写入路径。
function withCrossDevice(dir, fault, run) {
  const realRename = fs.renameSync;
  const realCp = fs.cpSync;
  const hits = { exdev: 0, fault: 0 };
  const isTarget = value => path.resolve(String(value)) === path.resolve(dir);
  fs.renameSync = function (src) {
    if (isTarget(src)) {
      hits.exdev++;
      const error = new Error('cross-device link not permitted');
      error.code = 'EXDEV';
      throw error;
    }
    return realRename.apply(fs, arguments);
  };
  fs.cpSync = function (src, dest) {
    const result = realCp.apply(fs, arguments);
    if (isTarget(src) && fault) { fault(dest); hits.fault++; }
    return result;
  };
  try { return { value: run(), hits }; }
  finally { fs.renameSync = realRename; fs.cpSync = realCp; }
}

function payloadSession(store, base, id, task, days) {
  const o = session(store, base, id, task, { days });
  const dir = c.location(o).dir;
  const payload = path.join(dir, 'payload.bin');
  fs.writeFileSync(payload, Buffer.alloc(4096, 7));
  return { o, dir, payload };
}

function readManifest(applied) {
  return JSON.parse(fs.readFileSync(path.join(applied.quarantineBatch, 'manifest.json'), 'utf8'));
}

function crashAfterRename(base, source, phase, args) {
  const preload = path.join(base, 'crash-after-rename.cjs');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    const path = require('node:path');
    const rename = fs.renameSync;
    const expectedSource = path.resolve(process.env.CONTINUITY_TEST_RENAME_FROM);
    const expectedPhase = process.env.CONTINUITY_TEST_RENAME_PHASE;
    fs.renameSync = function (from, to, ...rest) {
      if (path.resolve(String(from)) !== expectedSource) return rename.call(this, from, to, ...rest);
      const batchRoot = expectedPhase === 'quarantine-move-pending'
        ? path.dirname(path.dirname(path.resolve(String(to))))
        : path.dirname(path.dirname(path.resolve(String(from))));
      const manifest = JSON.parse(fs.readFileSync(path.join(batchRoot, 'manifest.json'), 'utf8'));
      if (!manifest.sessions.some(item => item.phase === expectedPhase)) {
        process.stdout.write('INTENT_MISSING');
        process.exit(87);
      }
      const result = rename.call(this, from, to, ...rest);
      process.stdout.write('CRASH_AFTER_RENAME');
      process.exit(86);
      return result;
    };
  `);
  return spawnSync(process.execPath, ['--require', preload, script, ...args], {
    encoding: 'utf8', windowsHide: true,
    env: {
      ...process.env,
      CONTINUITY_TEST_RENAME_FROM: path.resolve(source),
      CONTINUITY_TEST_RENAME_PHASE: phase,
    },
  });
}

function crashBeforeManifestRename(base, store) {
  const preload = path.join(base, 'crash-before-manifest-rename.cjs');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    const path = require('node:path');
    const rename = fs.renameSync;
    const tempName = /^manifest\\.json\\.[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.tmp$/i;
    fs.renameSync = function (from, to, ...rest) {
      if (path.basename(String(to)) === 'manifest.json' && tempName.test(path.basename(String(from)))) {
        const stat = fs.lstatSync(from);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) {
          process.stdout.write('TEMP_NOT_COMPLETE');
          process.exit(87);
        }
        process.stdout.write('CRASH_BEFORE_MANIFEST_RENAME');
        process.exit(86);
      }
      return rename.call(this, from, to, ...rest);
    };
  `);
  return spawnSync(process.execPath, ['--require', preload, script, 'prune', '--store', store, '--recover'], {
    encoding: 'utf8', windowsHide: true,
  });
}

function crashCleanupAfterMove(base) {
  const preload = path.join(base, 'crash-after-cleanup-move.cjs');
  fs.writeFileSync(preload, `
    const childProcess = require('node:child_process');
    const originalSpawnSync = childProcess.spawnSync;
    childProcess.spawnSync = function (command, args, options) {
      let request;
      try { request = JSON.parse(options?.input); } catch {}
      if (request?.action !== 'move') return originalSpawnSync.call(this, command, args, options);
      const script = args[1];
      const marker = "fs.renameSync('../' + request.batch, 'batch');";
      if (!script.includes(marker)) {
        process.stdout.write('CLEANUP_MOVE_HOOK_MISSING');
        process.exit(87);
      }
      const injected = script.replace(marker, marker + "\\nprocess.stdout.write('CLEANUP_MOVE_DONE'); process.exit(86);");
      const result = originalSpawnSync.call(this, command, [...args.slice(0, 1), injected, ...args.slice(2)], options);
      if (result.status === 86 && result.stdout === 'CLEANUP_MOVE_DONE') {
        process.stdout.write(result.stdout);
        process.exit(86);
      }
      return result;
    };
  `);
  return preload;
}

function cleanupStageForBatch(rootDir, batchDir, store, { detach = true, intentPatch = {} } = {}) {
  const stage = fs.mkdtempSync(path.join(rootDir, '.cleanup-'));
  const stat = fs.lstatSync(batchDir);
  const manifestBytes = fs.readFileSync(path.join(batchDir, 'manifest.json'));
  const intent = {
    schema: 1,
    tool: 'continuity-prune-cleanup',
    batch: path.basename(batchDir),
    manifestSha256: crypto.createHash('sha256').update(manifestBytes).digest('hex'),
    store,
    batchIdentity: [stat.dev, stat.ino, stat.mode, stat.birthtimeMs],
    ...intentPatch,
  };
  const intentText = JSON.stringify(intent) + '\n';
  fs.writeFileSync(path.join(stage, 'intent.json'), intentText);
  if (detach) fs.renameSync(batchDir, path.join(stage, 'batch'));
  return { stage, intent, intentText };
}

function completeCleanupStage(record, { removeBatch = true, removeManifest = false } = {}) {
  const completion = {
    schema: 1,
    tool: 'continuity-prune-cleanup-complete',
    batch: record.intent.batch,
    manifestSha256: record.intent.manifestSha256,
    intentSha256: crypto.createHash('sha256').update(record.intentText).digest('hex'),
    batchIdentity: record.intent.batchIdentity,
  };
  fs.writeFileSync(path.join(record.stage, 'complete.json'), JSON.stringify(completion) + '\n');
  const batch = path.join(record.stage, 'batch');
  if (removeManifest && fs.existsSync(path.join(batch, 'manifest.json'))) fs.unlinkSync(path.join(batch, 'manifest.json'));
  if (removeBatch) fs.rmSync(batch, { recursive: true, force: true });
}

function emptyCompleteBatch(rootDir, name, store) {
  const directory = path.join(rootDir, name);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({
    schema: 1,
    tool: 'continuity-prune',
    status: 'complete',
    createdAt: new Date().toISOString(),
    store,
    policy: {},
    sessions: [],
  }));
  return directory;
}

function completeBatchWithPayload(rootDir, name, store) {
  const directory = path.join(rootDir, name);
  const cwdHash = 'a'.repeat(20);
  const sessionHash = 'b'.repeat(20);
  const sessionDirectory = path.join(directory, cwdHash, sessionHash);
  fs.mkdirSync(sessionDirectory, { recursive: true });
  const payload = Buffer.from('quarantine payload');
  fs.writeFileSync(path.join(sessionDirectory, 'payload.bin'), payload);
  const files = [{
    path: 'payload.bin',
    size: payload.length,
    symlink: false,
    sha256: crypto.createHash('sha256').update(payload).digest('hex'),
  }];
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({
    schema: 1,
    tool: 'continuity-prune',
    status: 'complete',
    createdAt: new Date().toISOString(),
    store,
    policy: {},
    sessions: [{ cwdHash, sessionHash, files, mode: 'rename', phase: 'quarantined' }],
  }));
  return { directory, payload: path.join(sessionDirectory, 'payload.bin') };
}

test('进程退出后的 quarantine rename 与 recovery rename 均能按持久化意图恢复', () => {
  const base = path.join(root, 'prune-process-exit-recovery-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const item = session(store, base, 'c1c2c3c4-1111-4111-8111-111111111111', 'CRASH-RECOVERY', { days: 60 });
  const pruneCrash = crashAfterRename(base, c.location(item).dir, 'quarantine-move-pending', ['prune', '--store', store, '--apply']);
  assert.equal(pruneCrash.status, 86, pruneCrash.stderr);
  assert.equal(pruneCrash.stdout, 'CRASH_AFTER_RENAME');
  assert.equal(fs.existsSync(c.location(item).dir), false);
  assert.deepEqual(c.listQuarantine(store).batches.map(batch => batch.status), ['inprogress']);

  const firstRecovery = c.recoverQuarantine(store);
  assert.equal(firstRecovery.errors.length, 0);
  assert.equal(fs.existsSync(c.location(item).dir), true);
  assert.equal(c.listQuarantine(store).batches[0].status, 'recovered');
  const firstScope = path.join(c.location(item).dir, 'scope.json');
  fs.writeFileSync(firstScope, JSON.stringify({ ...JSON.parse(fs.readFileSync(firstScope, 'utf8')), auto: false }));

  const second = session(store, base, 'd1d2d3d4-2222-4222-8222-222222222222', 'CRASH-RESTORE', { days: 60 });
  const applied = c.prune({ store, apply: true });
  assert.equal(applied.deleted.length, 1);
  const batch = JSON.parse(fs.readFileSync(path.join(applied.quarantineBatch, 'manifest.json'), 'utf8'));
  batch.status = 'partial';
  fs.writeFileSync(path.join(applied.quarantineBatch, 'manifest.json'), JSON.stringify(batch));
  const secondEntry = batch.sessions.find(entry => entry.sessionHash === hashOf(second));
  const quarantinedSession = path.join(applied.quarantineBatch, secondEntry.cwdHash, secondEntry.sessionHash);
  const recoveryCrash = crashAfterRename(base, quarantinedSession, 'restore-rename-pending', ['prune', '--store', store, '--recover']);
  assert.equal(recoveryCrash.status, 86, recoveryCrash.stderr);
  assert.equal(recoveryCrash.stdout, 'CRASH_AFTER_RENAME');
  assert.equal(fs.existsSync(c.location(second).dir), true);
  const finalRecovery = c.recoverQuarantine(store);
  assert.equal(finalRecovery.errors.length, 0, JSON.stringify(finalRecovery.errors));
  assert.equal(finalRecovery.restored.some(entry => entry.sessionHash === hashOf(second)), true);
  assert.equal(c.listQuarantine(store).batches[0].status, 'recovered');
});

test('cleanup intent 各阶段在恢复时可见并只复位完整批次', () => {
  const base = path.join(root, 'prune-cleanup-stages-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });

  const preparedBatch = emptyCompleteBatch(rootDir, '20260101T000000Z-aaaaaa', store);
  const prepared = cleanupStageForBatch(rootDir, preparedBatch, store, { detach: false });
  const finishedBatch = emptyCompleteBatch(rootDir, '20260102T000000Z-bbbbbb', store);
  const finished = cleanupStageForBatch(rootDir, finishedBatch, store);
  completeCleanupStage(finished);
  const completionPendingBatch = emptyCompleteBatch(rootDir, '20260103T000000Z-cccccc', store);
  const completionPending = cleanupStageForBatch(rootDir, completionPendingBatch, store);
  completeCleanupStage(completionPending, { removeBatch: false });
  const pendingBatch = emptyCompleteBatch(rootDir, '20260104T000000Z-dddddd', store);
  const pending = cleanupStageForBatch(rootDir, pendingBatch, store);
  const unprovenBatch = emptyCompleteBatch(rootDir, '20260105T000000Z-eeeeee', store);
  const unproven = cleanupStageForBatch(rootDir, unprovenBatch, store);
  const externalBatch = path.join(rootDir, 'external-batch');
  fs.renameSync(path.join(unproven.stage, 'batch'), externalBatch);

  const listed = c.listQuarantine(store).batches;
  assert.equal(listed.find(batch => batch.path === prepared.stage)?.status, 'cleanup-prepared');
  assert.equal(listed.find(batch => batch.path === finished.stage)?.status, 'cleanup-finished');
  assert.equal(listed.find(batch => batch.path === completionPending.stage)?.status, 'cleanup-finished');
  assert.equal(listed.find(batch => batch.path === pending.stage)?.status, 'cleanup-pending');
  assert.equal(listed.find(batch => batch.path === unproven.stage)?.status, 'cleanup-unverified');

  const result = c.recoverQuarantine(store);
  assert.equal(result.errors.length, 1, JSON.stringify(result.errors));
  assert.equal(fs.existsSync(preparedBatch), true, 'prepared stage cleanup leaves the original batch intact');
  assert.equal(fs.existsSync(finishedBatch), false, 'finished cleanup does not recreate a deleted batch');
  assert.equal(fs.existsSync(completionPendingBatch), false, 'completion receipt safely finishes manifest removal after a crash');
  assert.equal(fs.existsSync(pendingBatch), true, 'pending cleanup restores the full batch');
  assert.equal(fs.existsSync(externalBatch), true, 'a batch moved externally without a completion receipt is preserved');
  assert.equal(fs.existsSync(path.join(unproven.stage, 'intent.json')), true, 'unproven cleanup intent is retained for review');
  for (const stage of [prepared.stage, finished.stage, completionPending.stage, pending.stage]) assert.equal(fs.existsSync(stage), false);
});

test('部分删除、坏 intent、额外成员与原路径冲突均可见且不被自动清理', () => {
  const base = path.join(root, 'prune-cleanup-unsafe-stages-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });

  const partialSource = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const partial = cleanupStageForBatch(rootDir, partialSource.directory, store);
  fs.unlinkSync(path.join(partial.stage, 'batch', 'a'.repeat(20), 'b'.repeat(20), 'payload.bin'));

  const badStage = fs.mkdtempSync(path.join(rootDir, '.cleanup-'));
  fs.writeFileSync(path.join(badStage, 'intent.json'), '{invalid json');

  const extraSource = emptyCompleteBatch(rootDir, '20260102T000000Z-bbbbbb', store);
  const extra = cleanupStageForBatch(rootDir, extraSource, store);
  fs.writeFileSync(path.join(extra.stage, 'extra.txt'), 'preserve');

  const conflictSource = emptyCompleteBatch(rootDir, '20260103T000000Z-cccccc', store);
  const conflict = cleanupStageForBatch(rootDir, conflictSource, store);
  const replacement = emptyCompleteBatch(rootDir, path.basename(conflictSource), store);
  fs.writeFileSync(path.join(replacement, 'sentinel.txt'), 'concurrent replacement');

  const listed = c.listQuarantine(store).batches;
  assert.equal(listed.find(batch => batch.path === partial.stage)?.status, 'cleanup-incomplete');
  assert.equal(listed.find(batch => batch.path === badStage)?.status, 'cleanup-unverified');
  assert.equal(listed.find(batch => batch.path === extra.stage)?.status, 'cleanup-unverified');
  assert.equal(listed.find(batch => batch.path === conflict.stage)?.status, 'cleanup-conflict');

  const before = [partial.stage, badStage, extra.stage, conflict.stage].map(snapshot);
  const result = c.recoverQuarantine(store);
  assert.equal(result.errors.length, 4);
  assert.deepEqual([partial.stage, badStage, extra.stage, conflict.stage].map(snapshot), before);
  assert.equal(fs.existsSync(path.join(replacement, 'sentinel.txt')), true);
  assert.equal(fs.existsSync(path.join(conflict.stage, 'batch', 'manifest.json')), true);
});

test('cleanup 恢复前 quarantine root 被替换时不操作替换目录', () => {
  const base = path.join(root, 'prune-cleanup-root-replacement-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  const parkedRoot = rootDir + '.continuity-original';
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const batch = emptyCompleteBatch(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, batch, store);
  const sentinel = path.join(base, 'replacement-sentinel.txt');
  fs.writeFileSync(sentinel, 'preserve replacement root');
  const originalSpawnSync = childProcess.spawnSync;
  let replaced = false;
  childProcess.spawnSync = function(command, args, options) {
    let request;
    try { request = JSON.parse(options?.input); } catch {}
    if (!replaced && request?.action === 'restore') {
      replaced = true;
      fs.renameSync(rootDir, parkedRoot);
      fs.mkdirSync(rootDir);
      fs.writeFileSync(path.join(rootDir, 'sentinel.txt'), fs.readFileSync(sentinel));
    }
    return originalSpawnSync.call(this, command, args, options);
  };
  let result;
  try { result = c.recoverQuarantine(store); }
  finally { childProcess.spawnSync = originalSpawnSync; }

  assert.equal(replaced, true);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'ROOT_CHANGED');
  assert.equal(fs.readFileSync(path.join(rootDir, 'sentinel.txt'), 'utf8'), 'preserve replacement root');
  assert.equal(fs.existsSync(path.join(parkedRoot, path.basename(stage.stage), 'batch', 'manifest.json')), true);
});

test('cleanup 恢复在清单核验后发现 quarantine root 被替换时保留两边数据', () => {
  const base = path.join(root, 'prune-cleanup-root-replacement-after-inventory-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  const parkedRoot = path.join(base, 'quarantine-original');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const originalSpawnSync = childProcess.spawnSync;
  let replaced = false;
  childProcess.spawnSync = function(command, args, options) {
    let request;
    try { request = JSON.parse(options?.input); } catch {}
    if (!replaced && request?.action === 'restore') {
      replaced = true;
      fs.renameSync(rootDir, parkedRoot);
      fs.mkdirSync(rootDir);
      fs.writeFileSync(path.join(rootDir, 'sentinel.txt'), 'replacement root');
    }
    return originalSpawnSync.call(this, command, args, options);
  };
  let result;
  try { result = c.recoverQuarantine(store); }
  finally { childProcess.spawnSync = originalSpawnSync; }

  assert.equal(replaced, true);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'ROOT_CHANGED');
  assert.equal(fs.readFileSync(path.join(rootDir, 'sentinel.txt'), 'utf8'), 'replacement root');
  assert.equal(JSON.parse(fs.readFileSync(path.join(parkedRoot, path.basename(stage.stage), 'batch', 'manifest.json'), 'utf8')).tool,
    'continuity-prune');
  assert.equal(fs.readFileSync(path.join(parkedRoot, path.basename(stage.stage), 'batch', 'a'.repeat(20), 'b'.repeat(20), 'payload.bin'), 'utf8'), 'quarantine payload');
  assert.equal(fs.readFileSync(path.join(parkedRoot, path.basename(stage.stage), 'intent.json'), 'utf8'), stage.intentText);
});

test('cleanup 恢复检查目标后遇到并发创建时保留目标和隔离批次', () => {
  const base = path.join(root, 'prune-cleanup-destination-race-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const destination = path.join(rootDir, path.basename(source.directory));
  const previousHook = process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
  process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = 'create-destination';
  let result;
  try { result = c.recoverQuarantine(store); }
  finally {
    if (previousHook === undefined) delete process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
    else process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = previousHook;
  }

  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'BATCH_DESTINATION_EXISTS');
  assert.equal(fs.readFileSync(path.join(destination, 'concurrent-sentinel.txt'), 'utf8'), 'preserve');
  assert.equal(JSON.parse(fs.readFileSync(path.join(stage.stage, 'batch', 'manifest.json'), 'utf8')).tool,
    'continuity-prune');
  assert.equal(fs.readFileSync(path.join(stage.stage, 'batch', 'a'.repeat(20), 'b'.repeat(20), 'payload.bin'), 'utf8'), 'quarantine payload');
  assert.equal(fs.readFileSync(path.join(stage.stage, 'intent.json'), 'utf8'), stage.intentText);
});

test('cleanup 恢复 inventory 后发现 batch 目录被替换时保留原批次和替换目录', () => {
  const base = path.join(root, 'prune-cleanup-batch-replacement-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const previousHook = process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
  process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = 'replace-batch-after-inventory';
  let result;
  try { result = c.recoverQuarantine(store); }
  finally {
    if (previousHook === undefined) delete process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
    else process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = previousHook;
  }

  assert.equal(result.errors.length, 1, JSON.stringify(result.errors));
  const retainedStage = stage.stage;
  const originalBatch = path.join(retainedStage, 'batch.original');
  const replacementBatch = path.join(retainedStage, 'batch');
  assert.equal(JSON.parse(fs.readFileSync(path.join(originalBatch, 'manifest.json'), 'utf8')).tool, 'continuity-prune');
  assert.equal(fs.readFileSync(path.join(originalBatch, 'a'.repeat(20), 'b'.repeat(20), 'payload.bin'), 'utf8'), 'quarantine payload');
  assert.equal(fs.readFileSync(path.join(replacementBatch, 'concurrent-sentinel.txt'), 'utf8'), 'preserve replacement batch');
  assert.equal(fs.existsSync(path.join(rootDir, path.basename(source.directory))), false);
});

test('cleanup 恢复期间打开的 root 句柄阻止 quarantine root rename', { skip: process.platform !== 'win32' }, () => {
  const base = path.join(root, 'prune-cleanup-root-handle-race-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  const parkedRoot = path.join(base, 'quarantine-original');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const previousHook = process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
  process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = 'replace-root-after-open';
  let result;
  try { result = c.recoverQuarantine(store); }
  finally {
    if (previousHook === undefined) delete process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
    else process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = previousHook;
  }

  assert.equal(process.platform, 'win32', 'the Windows handle-sharing contract is platform-specific');
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(fs.existsSync(parkedRoot), false);
  assert.equal(fs.existsSync(rootDir + '.continuity-rename-probe'), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(rootDir, path.basename(source.directory), 'manifest.json'), 'utf8')).tool,
    'continuity-prune');
  assert.equal(fs.existsSync(stage.stage), false);
});

test('cleanup recovery helper catches batch replacement after source identity check', { skip: !['win32', 'linux'].includes(process.platform) }, () => {
  const base = path.join(root, 'prune-cleanup-batch-replacement-after-open-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const previousHook = process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
  process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = 'replace-batch-after-source-verify';
  let result;
  try { result = c.recoverQuarantine(store); }
  finally {
    if (previousHook === undefined) delete process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
    else process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = previousHook;
  }

  assert.deepEqual(result.errors.map(error => error.code), ['BATCH_CHANGED'], JSON.stringify(result.errors));
  const formalBatch = path.join(rootDir, path.basename(source.directory));
  assert.equal(fs.existsSync(path.join(formalBatch, 'concurrent-sentinel.txt')), false,
    'a replacement batch must never remain at the formal quarantine batch path');
  let originalBatch;
  if (process.platform === 'win32') {
    originalBatch = formalBatch;
    assert.equal(fs.existsSync(path.join(stage.stage, 'batch', 'concurrent-sentinel.txt')), true,
      'the replacement remains in the retained cleanup stage');
  } else {
    originalBatch = path.join(stage.stage, 'batch.original');
    const replacementName = fs.readdirSync(stage.stage).find(name => name.startsWith('batch.replacement-'));
    assert.ok(replacementName, 'the replacement is moved out of the formal batch path into a conflict entry');
    assert.equal(fs.readFileSync(path.join(stage.stage, replacementName, 'concurrent-sentinel.txt'), 'utf8'),
      'preserve replacement batch');
    assert.equal(fs.existsSync(formalBatch), false);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(originalBatch, 'manifest.json'), 'utf8')).tool, 'continuity-prune');
  assert.equal(fs.readFileSync(path.join(originalBatch, 'a'.repeat(20), 'b'.repeat(20), 'payload.bin'), 'utf8'), 'quarantine payload');
});

test('Linux cleanup helper keeps the opened root directory separate from a replacement path', { skip: process.platform !== 'linux' }, () => {
  const base = path.join(root, 'prune-cleanup-linux-root-dirfd-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  const parkedRoot = rootDir + '.continuity-original';
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const previousHook = process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
  process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = 'replace-root-after-open';
  let result;
  try { result = c.recoverQuarantine(store); }
  finally {
    if (previousHook === undefined) delete process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
    else process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = previousHook;
  }

  assert.deepEqual(result.errors.map(error => error.code), ['ROOT_CHANGED'], JSON.stringify(result.errors));
  assert.equal(fs.readFileSync(path.join(rootDir, 'sentinel.txt'), 'utf8'), 'replacement root');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(parkedRoot, path.basename(stage.stage), 'intent.json'), 'utf8')),
    stage.intent);
  assert.equal(JSON.parse(fs.readFileSync(path.join(parkedRoot, path.basename(stage.stage), 'batch', 'manifest.json'), 'utf8')).tool,
    'continuity-prune');
  assert.deepEqual(fs.readFileSync(path.join(parkedRoot, path.basename(stage.stage), 'batch', 'a'.repeat(20), 'b'.repeat(20), 'payload.bin')),
    Buffer.from('quarantine payload'));
});

test('Linux cleanup helper maps a replaced stage path to STAGE_CHANGED and preserves its contents', { skip: process.platform !== 'linux' }, () => {
  const base = path.join(root, 'prune-cleanup-linux-stage-race-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const parkedStage = stage.stage + '.continuity-original';
  const originalSpawnSync = childProcess.spawnSync;
  let replaced = false;
  childProcess.spawnSync = function(command, args, options) {
    let request;
    try { request = JSON.parse(options?.input); } catch {}
    if (!replaced && request?.action === 'restore') {
      replaced = true;
      fs.renameSync(stage.stage, parkedStage);
      fs.mkdirSync(stage.stage);
    }
    return originalSpawnSync.call(this, command, args, options);
  };
  let result;
  try { result = c.recoverQuarantine(store); }
  finally { childProcess.spawnSync = originalSpawnSync; }

  assert.equal(replaced, true);
  assert.deepEqual(result.errors.map(error => error.code), ['STAGE_CHANGED'], JSON.stringify(result.errors));
  assert.equal(fs.readFileSync(path.join(parkedStage, 'batch', 'manifest.json'), 'utf8').includes('continuity-prune'), true);
  assert.deepEqual(fs.readFileSync(path.join(parkedStage, 'batch', 'a'.repeat(20), 'b'.repeat(20), 'payload.bin')),
    Buffer.from('quarantine payload'));
  assert.equal(fs.readdirSync(stage.stage).length, 0, 'the replacement stage remains untouched');
  assert.equal(fs.existsSync(path.join(rootDir, path.basename(source.directory))), false);
});

test('Linux cleanup helper maps source disappearance after identity verification to BATCH_CHANGED', { skip: process.platform !== 'linux' }, () => {
  const base = path.join(root, 'prune-cleanup-linux-source-race-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 10 });
  fs.mkdirSync(rootDir, { recursive: true });
  const source = completeBatchWithPayload(rootDir, '20260101T000000Z-aaaaaa', store);
  const stage = cleanupStageForBatch(rootDir, source.directory, store);
  const previousHook = process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
  process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = 'remove-batch-after-source-verify';
  let result;
  try { result = c.recoverQuarantine(store); }
  finally {
    if (previousHook === undefined) delete process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK;
    else process.env.CONTINUITY_TEST_CLEANUP_RESTORE_HOOK = previousHook;
  }

  assert.deepEqual(result.errors.map(error => error.code), ['BATCH_CHANGED'], JSON.stringify(result.errors));
  assert.equal(fs.existsSync(path.join(rootDir, path.basename(source.directory))), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(stage.stage, 'batch.original', 'manifest.json'), 'utf8')).tool,
    'continuity-prune');
  assert.deepEqual(fs.readFileSync(path.join(stage.stage, 'batch.original', 'a'.repeat(20), 'b'.repeat(20), 'payload.bin')),
    Buffer.from('quarantine payload'));
});

test('清理批次 rename 后进程退出会留下可见 intent 并在 recovery 中复位', () => {
  const base = path.join(root, 'prune-cleanup-process-exit-' + (++seq));
  const store = path.join(base, 'store');
  const rootDir = path.join(base, 'quarantine');
  pruneConfig(store, { quarantineRoot: rootDir, maxQuarantineBatches: 3, quarantineDays: 7 });
  fs.mkdirSync(rootDir, { recursive: true });
  const names = [
    '20260101T000000Z-aaaaaa',
    '20260102T000000Z-bbbbbb',
    '20260103T000000Z-cccccc',
    '20260104T000000Z-dddddd',
  ];
  const batches = names.map(name => emptyCompleteBatch(rootDir, name, store));
  const preload = crashCleanupAfterMove(base);
  const crash = spawnSync(process.execPath, ['--require', preload, script, 'prune', '--store', store, '--apply'], {
    encoding: 'utf8', windowsHide: true,
  });
  assert.equal(crash.status, 86, crash.stderr);
  assert.equal(crash.stdout, 'CLEANUP_MOVE_DONE');
  const stages = c.listQuarantine(store).batches.filter(batch => batch.name.startsWith('.cleanup-'));
  assert.equal(stages.length, 1);
  assert.equal(stages[0].status, 'cleanup-pending');
  const result = c.recoverQuarantine(store);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(fs.existsSync(batches[0]), true, 'the detached batch is restored to its original path');
  assert.equal(fs.readdirSync(rootDir).some(name => name.startsWith('.cleanup-')), false);
});

function withDirectoryRemovalFault(directory, beforeRemoval, run) {
  const rm = fs.rmSync;
  const spawn = childProcess.spawnSync;
  let hits = 0;
  const isTarget = value => path.resolve(String(value)) === path.resolve(directory);
  fs.rmSync = function(target, ...args) {
    if (isTarget(target)) {
      hits++;
      beforeRemoval();
      fs.unlinkSync(path.join(directory, 'payload.bin'));
      throw Object.assign(new Error('fixture partial source removal denied'), { code: 'EACCES' });
    }
    return rm.call(this, target, ...args);
  };
  childProcess.spawnSync = function(command, args, options) {
    let request;
    try { request = JSON.parse(options?.input); } catch {}
    if (request?.action === 'verified-tree-remove' && isTarget(request.root)) {
      hits++;
      beforeRemoval();
      args = [...args];
      const index = args.indexOf('-EncodedCommand') + 1;
      const script = Buffer.from(args[index], 'base64').toString('utf16le');
      const marker = 'handles[i] = IntPtr.Zero;';
      assert.equal(script.split(marker).length, 2, 'fault must bind the native post-delete seam');
      const injected = script.replace(marker, marker
        + '\n        if (paths[i].EndsWith("payload.bin", StringComparison.OrdinalIgnoreCase)) throw new IOException("fixture partial source removal denied");');
      args[index] = Buffer.from(injected, 'utf16le').toString('base64');
    }
    return spawn.call(this, command, args, options);
  };
  try { return { value: run(), hits: () => hits }; }
  finally { fs.rmSync = rm; childProcess.spawnSync = spawn; }
}

function withVerifiedRemovalHook(directory, beforeRemoval, editScript, run) {
  const spawn = childProcess.spawnSync;
  let hits = 0;
  let nativeResult = null;
  const isTarget = value => path.resolve(String(value)) === path.resolve(directory);
  childProcess.spawnSync = function(command, args, options) {
    let request;
    try { request = JSON.parse(options?.input); } catch {}
    if (request?.action === 'verified-tree-remove' && isTarget(request.root)) {
      hits++;
      beforeRemoval(request);
      args = [...args];
      const index = args.indexOf('-EncodedCommand') + 1;
      const script = Buffer.from(args[index], 'base64').toString('utf16le');
      args[index] = Buffer.from(editScript(script), 'utf16le').toString('base64');
      nativeResult = spawn.call(this, command, args, options);
      return nativeResult;
    }
    return spawn.call(this, command, args, options);
  };
  try { return { value: run(), hits: () => hits, nativeResult: () => nativeResult }; }
  finally { childProcess.spawnSync = spawn; }
}

for (const [label, fault] of [
  ['截断 1 字节', dest => fs.writeFileSync(path.join(dest, 'payload.bin'), Buffer.alloc(4095, 7))],
  ['大小相同但内容不同', dest => fs.writeFileSync(path.join(dest, 'payload.bin'), Buffer.alloc(4096, 9))],
]) {
  test('T-04 跨设备复制' + label + '时保留源、不记 complete', () => {
    const base = path.join(root, 'prune-copy-bad-' + (++seq));
    const store = path.join(base, 'store');
    pruneConfig(store, { retentionDays: 30 });
    const { dir, payload } = payloadSession(store, base, 'a1b2c3d4-1111-4111-8111-111111111111', 'COPY-BAD', 60);
    const { value: applied, hits } = withCrossDevice(dir, fault, () => c.prune({ store, apply: true }));
    assert.equal(hits.exdev, 1, '必须真的走到 EXDEV 分支');
    assert.equal(hits.fault, 1, '必须真的注入了坏副本');
    assert.equal(applied.errors.length, 1);
    assert.equal(applied.errors[0].code, 'COPY_VERIFY_FAILED');
    assert.equal(applied.deleted.length, 0);
    assert.ok(fs.existsSync(dir), '核验失败时源目录必须保留');
    assert.equal(fs.statSync(payload).size, 4096);
    assert.equal(fs.readFileSync(payload).equals(Buffer.alloc(4096, 7)), true);
    assert.equal(applied.quarantineBatch, null, '失败且没有移动任何会话时不应留下不可恢复批次');
  });
}

test('T-04 正常跨设备复制逐文件核字节通过后删源并记 mode:copy', () => {
  const base = path.join(root, 'prune-copy-ok-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir } = payloadSession(store, base, 'a1b2c3d4-2222-4222-8222-222222222222', 'COPY-OK', 60);
  const { value: applied, hits } = withCrossDevice(dir, null, () => c.prune({ store, apply: true }));
  assert.equal(hits.exdev, 1);
  assert.equal(hits.fault, 0);
  assert.equal(applied.errors.length, 0);
  assert.equal(applied.deleted.length, 1);
  assert.equal(fs.existsSync(dir), false);
  const manifest = readManifest(applied);
  assert.equal(manifest.status, 'complete');
  assert.equal(manifest.sessions[0].mode, 'copy');
  const movedRoot = path.join(applied.quarantineBatch, manifest.sessions[0].cwdHash, manifest.sessions[0].sessionHash);
  for (const file of manifest.sessions[0].files) {
    const moved = fs.readFileSync(path.join(movedRoot, file.path));
    assert.equal(moved.length, file.size);
    if (file.sha256) assert.equal(crypto.createHash('sha256').update(moved).digest('hex'), file.sha256);
  }
});

test('T-04 restore-rename-pending 在完整 EXDEV 副本已落盘后可重试收敛', () => {
  const base = path.join(root, 'prune-copy-recovery-window-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const session = payloadSession(store, base, 'a1b2c3d4-8888-4888-8888-888888888888', 'COPY-RECOVERY-WINDOW', 60);
  const applied = withCrossDevice(session.dir, null, () => c.prune({ store, apply: true }));
  // The source was selected by prune and is now the quarantined session.
  assert.equal(applied.value.errors.length, 0);
  const manifestFile = path.join(applied.value.quarantineBatch, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const item = manifest.sessions[0];
  const source = path.join(applied.value.quarantineBatch, item.cwdHash, item.sessionHash);
  const target = path.join(store, item.cwdHash, item.sessionHash);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true });
  item.phase = 'restore-rename-pending';
  item.restoreMode = 'rename';
  manifest.status = 'partial';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));

  const recovered = c.recoverQuarantine(store);
  assert.deepEqual(recovered.errors, [], JSON.stringify(recovered));
  assert.equal(recovered.restored.length, 1);
  assert.equal(fs.existsSync(source), false, '完整目标已存在时应清理旧副本');
  const finalManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  assert.equal(finalManifest.sessions[0].phase, 'restored');
  assert.equal(finalManifest.sessions[0].restoreMode, 'copy');
});

test('T-04 atomic manifest rename 前进程退出后批次保持可见并可恢复', () => {
  const base = path.join(root, 'prune-manifest-temp-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const session = payloadSession(store, base, 'a1b2c3d4-9999-4999-8999-999999999999', 'MANIFEST-TEMP', 60);
  const applied = c.prune({ store, apply: true });
  const manifestFile = path.join(applied.quarantineBatch, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const item = manifest.sessions[0];
  const source = path.join(applied.quarantineBatch, item.cwdHash, item.sessionHash);
  const target = session.dir;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true });
  manifest.status = 'partial';
  item.phase = 'restore-rename-pending';
  item.restoreMode = 'rename';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));

  const crash = crashBeforeManifestRename(base, store);
  assert.equal(crash.status, 86, crash.stderr);
  assert.equal(crash.stdout, 'CRASH_BEFORE_MANIFEST_RENAME');
  assert.equal(fs.existsSync(source), false, 'recovery must have completed the verified source cleanup');
  assert.equal(fs.readdirSync(applied.quarantineBatch).some(name => /^manifest\.json\..+\.tmp$/.test(name)), true);
  const listed = c.listQuarantine(store);
  assert.equal(listed.batches.some(batch => batch.name === path.basename(applied.quarantineBatch)), true);

  const recovered = c.recoverQuarantine(store);
  assert.deepEqual(recovered.errors, [], JSON.stringify(recovered));
  assert.equal(recovered.restored.length, 1);
  assert.equal(c.listQuarantine(store).batches[0].status, 'recovered');
});

test('T-04 同设备仍走 rename 快路径，行为与改动前一致', () => {
  const base = path.join(root, 'prune-rename-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir } = payloadSession(store, base, 'a1b2c3d4-3333-4333-8333-333333333333', 'RENAME', 60);
  const applied = c.prune({ store, apply: true });
  assert.equal(applied.errors.length, 0);
  assert.equal(fs.existsSync(dir), false);
  const manifest = readManifest(applied);
  assert.equal(manifest.status, 'complete');
  assert.equal(manifest.sessions[0].mode, 'rename');
});

test('T-04 跨设备清单落盘期间副本损坏时保留完整源目录', () => {
  const base = path.join(root, 'prune-copy-after-manifest-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir, payload } = payloadSession(store, base, 'a1b2c3d4-6666-4666-8666-666666666666', 'COPY-AFTER-MANIFEST', 60);
  const rename = fs.renameSync;
  let damagedCopy;
  let applied;
  try {
    fs.renameSync = function(from, to) {
      const result = rename.apply(this, arguments);
      if (!damagedCopy && path.basename(to) === 'manifest.json') {
        const manifest = JSON.parse(fs.readFileSync(to, 'utf8'));
        const pending = manifest.sessions.find(item => item.phase === 'source-remove-pending');
        if (pending) {
          damagedCopy = path.join(path.dirname(to), pending.cwdHash, pending.sessionHash, 'payload.bin');
          fs.truncateSync(damagedCopy, 0);
        }
      }
      return result;
    };
    applied = withCrossDevice(dir, null, () => c.prune({ store, apply: true })).value;
  } finally { fs.renameSync = rename; }
  assert.ok(damagedCopy, 'fault must land after publication of the pending inventory');
  assert.deepEqual(applied.errors.map(error => error.code), ['COPY_VERIFY_FAILED']);
  assert.equal(applied.deleted.length, 0);
  assert.deepEqual(fs.readFileSync(payload), Buffer.alloc(4096, 7));
  assert.equal(readManifest(applied).status, 'incomplete');
});

test('T-04 跨设备部分删源失败仍保留可见批次并恢复同批成功项', () => {
  const base = path.join(root, 'prune-copy-partial-remove-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const successful = payloadSession(store, base, 'a1b2c3d4-4444-4444-8444-444444444444', 'MOVED-OK', 70);
  const failed = payloadSession(store, base, 'a1b2c3d4-5555-4555-8555-555555555555', 'REMOVE-FAIL', 60);
  let recordedBeforeRemoval = false;
  const removal = withDirectoryRemovalFault(failed.dir, () => {
    const quarantine = path.join(base, 'quarantine');
    const batch = fs.readdirSync(quarantine)[0];
    const pending = JSON.parse(fs.readFileSync(path.join(quarantine, batch, 'manifest.json'), 'utf8'));
    recordedBeforeRemoval = pending.sessions.some(item => item.sessionHash === hashOf(failed.o)
      && item.phase === 'source-remove-pending' && item.files.some(file => file.path === 'payload.bin'));
  }, () => withCrossDevice(failed.dir, null, () => c.prune({ store, apply: true })).value);
  const applied = removal.value;
  assert.equal(removal.hits(), 1);
  assert.equal(recordedBeforeRemoval, true, 'full inventory and pending phase must be durable before source removal');
  assert.equal(applied.errors.length, 1);
  assert.equal(applied.deleted.length, 1);
  assert.equal(applied.reclaimedBytes, applied.deleted[0].bytes);
  assert.equal(fs.existsSync(successful.dir), false);
  assert.equal(fs.existsSync(failed.payload), false);
  const manifest = readManifest(applied);
  assert.equal(manifest.status, 'incomplete');
  assert.equal(manifest.sessions.length, 2);
  const pending = manifest.sessions.find(item => item.sessionHash === hashOf(failed.o));
  assert.equal(pending.phase, 'source-remove-pending');
  const preservedPayload = path.join(applied.quarantineBatch, pending.cwdHash, pending.sessionHash, 'payload.bin');
  assert.equal(fs.readFileSync(preservedPayload).equals(Buffer.alloc(4096, 7)), true);
  assert.equal(c.listQuarantine(store).batches.length, 1);

  const partialBefore = snapshot(failed.dir);
  const recovered = c.recoverQuarantine(store);
  assert.equal(recovered.errors.length, 1);
  assert.equal(recovered.errors[0].code, 'PARTIAL_TARGET_CONFLICT');
  assert.equal(recovered.restored.length, 1);
  assert.equal(recovered.restored[0].sessionHash, hashOf(successful.o));
  assert.equal(snapshot(failed.dir), partialBefore, 'partial live target must remain untouched');
  assert.equal(fs.readFileSync(successful.payload).equals(Buffer.alloc(4096, 7)), true);
  assert.equal(fs.readFileSync(preservedPayload).equals(Buffer.alloc(4096, 7)), true);
  assert.equal(c.listQuarantine(store).batches[0].status, 'partial');
});

test('T-04 rename 后目标被替换时不把替换目录回滚到原会话路径', () => {
  const base = path.join(root, 'prune-rename-destination-replaced-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir } = payloadSession(store, base, 'a1b2c3d4-7777-4777-8777-777777777777', 'RENAME-REPLACED', 60);
  const parked = path.join(base, 'original-session');
  const victim = path.join(base, 'concurrent-directory');
  fs.mkdirSync(victim);
  fs.writeFileSync(path.join(victim, 'sentinel.txt'), 'preserve concurrent directory');
  const rename = fs.renameSync;
  let destination;
  let applied;
  try {
    fs.renameSync = function(from, to) {
      const result = rename.apply(this, arguments);
      if (!destination && path.resolve(String(from)) === dir) {
        destination = String(to);
        rename.call(fs, to, parked);
        rename.call(fs, victim, to);
      }
      return result;
    };
    applied = c.prune({ store, apply: true });
  } finally { fs.renameSync = rename; }
  assert.ok(destination, 'replacement must occur after the actual source rename');
  assert.deepEqual(applied.errors.map(error => error.code), ['QUARANTINE_COPY_VERIFY_FAILED']);
  assert.equal(applied.deleted.length, 0);
  assert.equal(fs.existsSync(dir), false, 'a replaced destination must never be renamed back into the store');
  assert.equal(fs.readFileSync(path.join(destination, 'sentinel.txt'), 'utf8'), 'preserve concurrent directory');
  assert.deepEqual(fs.readFileSync(path.join(parked, 'payload.bin')), Buffer.alloc(4096, 7));
});

test('T-04 recovery 跨设备部分删源失败后批次仍可列出并能核对完整恢复目标', () => {
  const base = path.join(root, 'recover-copy-partial-remove-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir, payload } = payloadSession(store, base, 'a1b2c3d4-8888-4888-8888-888888888888', 'RECOVER-PARTIAL', 60);
  const applied = c.prune({ store, apply: true });
  const manifestFile = path.join(applied.quarantineBatch, 'manifest.json');
  const manifest = readManifest(applied);
  manifest.status = 'incomplete';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const item = manifest.sessions[0];
  const source = path.join(applied.quarantineBatch, item.cwdHash, item.sessionHash);
  let pendingRecorded = false;
  const removal = withDirectoryRemovalFault(source, () => {
    pendingRecorded = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).sessions[0].phase === 'restore-remove-pending';
  }, () => withCrossDevice(source, null, () => c.recoverQuarantine(store)).value);
  const first = removal.value;
  assert.equal(removal.hits(), 1, 'fault must reach the recovery source-removal boundary');
  assert.equal(pendingRecorded, true, 'restore intent must be durable before removing any quarantine bytes');
  assert.equal(first.errors.length, 1);
  assert.equal(first.restored.length, 0);
  assert.equal(fs.existsSync(dir), true);
  assert.deepEqual(fs.readFileSync(payload), Buffer.alloc(4096, 7));
  const interrupted = readManifest(applied);
  assert.equal(interrupted.sessions[0].phase, 'restore-remove-pending');
  assert.ok(interrupted.sessions[0].restoreCleanupPendingAt);
  assert.equal(c.listQuarantine(store).batches.length, 1, 'partial recovery must remain visible');
  const second = c.recoverQuarantine(store);
  assert.equal(second.restored.length, 1, JSON.stringify(second));
  assert.deepEqual(second.errors, [], JSON.stringify(second));
  assert.deepEqual(fs.readFileSync(payload), Buffer.alloc(4096, 7));
  assert.equal(c.listQuarantine(store).batches[0].status, 'partial');
});

test('T-04 旧 schema-1 已恢复批次没有 phase 时仍可核对和列出', () => {
  for (const status of ['partial', 'recovered']) {
    const base = path.join(root, 'recover-legacy-phase-' + status + '-' + (++seq));
    const store = path.join(base, 'store');
    pruneConfig(store, { retentionDays: 30 });
    const { o } = payloadSession(store, base, 'a1b2c3d4-9999-4999-8999-999999999999', 'LEGACY-RESTORED', 60);
    const applied = c.prune({ store, apply: true });
    const manifestFile = path.join(applied.quarantineBatch, 'manifest.json');
    const manifest = readManifest(applied);
    const item = manifest.sessions[0];
    const quarantineSource = path.join(applied.quarantineBatch, item.cwdHash, item.sessionHash);
    const restoredTarget = c.location(o).dir;
    fs.cpSync(quarantineSource, restoredTarget, { recursive: true, errorOnExist: true });
    fs.rmSync(quarantineSource, { recursive: true });
    manifest.status = status;
    item.restoredAt = new Date().toISOString();
    delete item.phase;
    delete item.restoreMode;
    delete item.restoreCleanupPendingAt;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));

    const listed = c.listQuarantine(store);
    assert.equal(listed.batches.length, 1, status + ' legacy manifest must remain visible');
    assert.equal(listed.batches[0].status, status);
    if (status === 'partial') {
      const recovered = c.recoverQuarantine(store);
      assert.equal(recovered.restored.length, 1, JSON.stringify(recovered));
      assert.deepEqual(recovered.errors, []);
      assert.equal(c.listQuarantine(store).batches[0].status, 'recovered');
    }
  }
});

test('T-04 Windows 删源前根路径被替换时保留并发目录和隔离副本', { skip: process.platform !== 'win32' }, () => {
  const base = path.join(root, 'prune-handle-root-replaced-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir } = payloadSession(store, base, 'a1b2c3d4-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ROOT-REPLACED', 60);
  const parked = path.join(base, 'original-session');
  const victim = path.join(base, 'concurrent-directory');
  fs.mkdirSync(victim);
  fs.writeFileSync(path.join(victim, 'sentinel.txt'), 'preserve concurrent directory');
  const rename = fs.renameSync;
  const removal = withVerifiedRemovalHook(dir, () => {
    rename.call(fs, dir, parked);
    rename.call(fs, victim, dir);
  }, script => script, () => withCrossDevice(dir, null, () => c.prune({ store, apply: true })).value);
  const applied = removal.value;
  assert.equal(removal.hits(), 1, 'race must land after inventory creation and before the native handle opens');
  assert.notEqual(removal.nativeResult().status, 0);
  assert.deepEqual(applied.errors.map(error => error.code), ['VERIFIED_DIRECTORY_REMOVAL_FAILED']);
  assert.equal(applied.deleted.length, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'sentinel.txt'), 'utf8'), 'preserve concurrent directory');
  assert.deepEqual(fs.readFileSync(path.join(parked, 'payload.bin')), Buffer.alloc(4096, 7));
  assert.equal(c.listQuarantine(store).batches.length, 1, 'the verified quarantine copy remains recoverable');
  const recovery = c.recoverQuarantine(store);
  assert.deepEqual(recovery.errors.map(error => error.code), ['PARTIAL_TARGET_CONFLICT']);
  assert.equal(fs.readFileSync(path.join(dir, 'sentinel.txt'), 'utf8'), 'preserve concurrent directory');
});

test('T-04 Windows 打开并核验句柄后操作系统阻止根目录 rename', { skip: process.platform !== 'win32' }, () => {
  const base = path.join(root, 'prune-handle-rename-blocked-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir, payload } = payloadSession(store, base, 'a1b2c3d4-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'HANDLE-RENAME', 60);
  const probe = '// QODER_TREE_REMOVAL_READY';
  const removal = withVerifiedRemovalHook(dir, () => {}, script => {
    assert.equal(script.split(probe).length, 2, 'rename attempt must occur after native identity and content verification');
    const injected = `
      bool renameBlocked = false;
      int renameError = 0;
      try {
        Directory.Move(root, root + ".rename-probe");
      } catch (IOException error) {
        renameBlocked = true;
        renameError = error.HResult & 0xffff;
      }
      if (!renameBlocked) Directory.Move(root + ".rename-probe", root);
      if (renameBlocked && (renameError == 5 || renameError == 32))
        Console.Out.Write("REMOVE_RENAME_BLOCKED:" + renameError.ToString(System.Globalization.CultureInfo.InvariantCulture));
      else Console.Out.Write("REMOVE_RENAME_ALLOWED");
      if (System.Diagnostics.Process.GetCurrentProcess().Id > 0) throw new IOException("fixture stops before deletion");`;
    return script.replace(probe, probe + injected);
  }, () => withCrossDevice(dir, null, () => c.prune({ store, apply: true })).value);
  const applied = removal.value;
  assert.equal(removal.hits(), 1, 'native helper must reach the final deletion boundary');
  assert.notEqual(removal.nativeResult().status, 0);
  assert.match(removal.nativeResult().stdout, /REMOVE_RENAME_BLOCKED:(5|32)/,
    JSON.stringify({ status: removal.nativeResult().status, stdout: removal.nativeResult().stdout, stderr: removal.nativeResult().stderr }));
  assert.doesNotMatch(removal.nativeResult().stdout, /REMOVE_RENAME_ALLOWED/);
  assert.deepEqual(applied.errors.map(error => error.code), ['VERIFIED_DIRECTORY_REMOVAL_FAILED']);
  assert.equal(applied.deleted.length, 0);
  assert.deepEqual(fs.readFileSync(payload), Buffer.alloc(4096, 7));
  assert.equal(fs.existsSync(dir), true);
  assert.equal(fs.existsSync(path.join(dir, 'scope.json')), true);
});

test('T-04 Windows 跨设备删源按链接句柄移除内部相对符号链接', { skip: process.platform !== 'win32' }, t => {
  const base = path.join(root, 'prune-handle-symlink-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30 });
  const { dir } = payloadSession(store, base, 'a1b2c3d4-cccc-4ccc-8ccc-cccccccccccc', 'INTERNAL-LINK', 60);
  const link = path.join(dir, 'payload-link.bin');
  try { fs.symlinkSync('payload.bin', link, 'file'); }
  catch { t.skip('Windows policy does not permit this symlink fixture'); return; }
  const applied = withCrossDevice(dir, null, () => c.prune({ store, apply: true })).value;
  assert.deepEqual(applied.errors, []);
  assert.equal(applied.deleted.length, 1);
  assert.equal(fs.existsSync(dir), false);
  const manifest = readManifest(applied);
  const item = manifest.sessions[0];
  const archivedLink = path.join(applied.quarantineBatch, item.cwdHash, item.sessionHash, 'payload-link.bin');
  assert.equal(fs.lstatSync(archivedLink).isSymbolicLink(), true);
  assert.equal(fs.readlinkSync(archivedLink), 'payload.bin');
});

// ---- T-05：缓存键与活动判定纳入 WAL sidecar ----
function emptyAgedSession(store, base, id, task, days) {
  const cwd = path.join(base, 'ws-' + id.slice(0, 6));
  fs.mkdirSync(cwd, { recursive: true });
  const transcript = path.join(base, id + '.jsonl');
  fs.writeFileSync(transcript, '');
  const o = { store, cwd, session: id, task, transcript };
  c.enable(o);
  const dir = c.location(o).dir;
  const scopeFile = path.join(dir, 'scope.json');
  fs.writeFileSync(scopeFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(scopeFile, 'utf8')), auto: true }));
  c.capture(o);
  ageSession(o, days);
  return { o, dir, transcript };
}

function backdate(file, days) {
  const at = new Date(Date.now() - days * 86400000);
  fs.utimesSync(file, at, at);
}

function reasonsOf(plan, sessionHash) {
  const item = plan.sessions.find(entry => entry.sessionHash === sessionHash);
  return item ? item.reasons : null;
}

test('T-05 主库 mtime/size 不变、仅 -wal 增长时不得判 empty', () => {
  const base = path.join(root, 'prune-wal-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 90, orphanGraceDays: 7 });
  const { o, dir, transcript } = emptyAgedSession(store, base, 'b1b2c3d4-1111-4111-8111-111111111111', 'WAL-ONLY', 30);
  const dbFile = path.join(dir, 'continuity.sqlite');
  const first = c.planPrune(store, c.prunePolicy(store));
  assert.equal(first.inspected, 1);
  assert.deepEqual(reasonsOf(first, hashOf(o)), ['empty']);
  fs.writeFileSync(path.join(store, 'prune-cache.json'), JSON.stringify(first.cache));

  const before = fs.statSync(dbFile);
  const wal = new DatabaseSync(dbFile);
  let second;
  try {
    wal.exec('PRAGMA wal_autocheckpoint = 0');
    wal.prepare('INSERT INTO records (id,kind,text,source,task,session,cwd,captured_at,integrity) VALUES (?,?,?,?,?,?,?,?,?)')
      .run('wal-row-1', 'user-request', 'WAL-EVIDENCE', JSON.stringify({ file: transcript }), 'WAL-ONLY', o.session, o.cwd, new Date().toISOString(), 'ok');
    const walFile = dbFile + '-wal';
    assert.ok(fs.existsSync(walFile) && fs.statSync(walFile).size > 0, '夹具必须真的把记录留在 -wal 里');
    // 负对照必须在连接仍打开时取：close 会 checkpoint 并改主库 mtime，把归因混进活动闸门
    const during = fs.statSync(dbFile);
    assert.equal(during.mtimeMs, before.mtimeMs, '主库 mtime 必须未变');
    assert.equal(during.size, before.size, '主库 size 必须未变');
    for (const suffix of ['-wal', '-shm']) if (fs.existsSync(dbFile + suffix)) backdate(dbFile + suffix, 30);
    second = c.planPrune(store, c.prunePolicy(store));
  } finally { wal.close(); }
  assert.equal(second.inspected, 1, 'sidecar 指纹变了必须重新检查，不得命中过期缓存');
  const item = second.sessions.find(entry => entry.sessionHash === hashOf(o));
  assert.equal(item.records, 1);
  assert.deepEqual(item.reasons, []);
});

test('T-05 旧格式缓存条目缺 sidecar 字段必须失效并重查', () => {
  const base = path.join(root, 'prune-wal-legacy-cache-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 90, orphanGraceDays: 7 });
  const o = session(store, base, 'b1b2c3d4-2222-4222-8222-222222222222', 'OLD-CACHE', { days: 30 });
  const policy = c.prunePolicy(store);
  const first = c.planPrune(store, policy);
  assert.equal(first.inspected, 1);
  const stale = JSON.parse(JSON.stringify(first.cache));
  for (const entry of Object.values(stale.entries)) {
    for (const field of ['walMtime', 'walSize', 'shmMtime', 'shmSize']) delete entry[field];
  }
  fs.writeFileSync(path.join(store, 'prune-cache.json'), JSON.stringify(stale));
  const second = c.planPrune(store, policy);
  assert.equal(second.inspected, 1, '缺 sidecar 字段的旧条目不得当作命中');
  assert.equal(second.sessions.find(entry => entry.sessionHash === hashOf(o)).records, first.sessions[0].records);
});

test('T-05 无 sidecar 时缓存命中路径与改动前一致', () => {
  const base = path.join(root, 'prune-wal-hit-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 90, orphanGraceDays: 7 });
  const o = session(store, base, 'b1b2c3d4-3333-4333-8333-333333333333', 'CACHE-HIT', { days: 30 });
  const dbFile = path.join(c.location(o).dir, 'continuity.sqlite');
  assert.equal(fs.existsSync(dbFile + '-wal'), false);
  assert.equal(fs.existsSync(dbFile + '-shm'), false);
  const policy = c.prunePolicy(store);
  const first = c.planPrune(store, policy);
  assert.equal(first.inspected, 1);
  fs.writeFileSync(path.join(store, 'prune-cache.json'), JSON.stringify(first.cache));
  const second = c.planPrune(store, policy);
  assert.equal(second.inspected, 0);
  assert.deepEqual(reasonsOf(second, hashOf(o)), reasonsOf(first, hashOf(o)));
  assert.equal(second.sessions[0].records, first.sessions[0].records);
});

test('T-05 活动判定看 sidecar：仅 -wal 新鲜时不再显得陈旧', () => {
  const base = path.join(root, 'prune-wal-activity-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 30, orphanGraceDays: 7 });
  const { o, dir } = emptyAgedSession(store, base, 'b1b2c3d4-4444-4444-8444-444444444444', 'WAL-ACTIVE', 60);
  const dbFile = path.join(dir, 'continuity.sqlite');
  assert.ok(c.prune({ store }).candidates.some(item => item.sessionHash === hashOf(o)), '对照组：陈旧空档应被清理');
  const wal = new DatabaseSync(dbFile);
  try {
    wal.exec('PRAGMA wal_autocheckpoint = 0');
    wal.prepare('INSERT INTO records (id,kind,text,source,task,session,cwd,captured_at,integrity) VALUES (?,?,?,?,?,?,?,?,?)')
      .run('wal-row-2', 'user-request', 'FRESH-WAL', JSON.stringify({ file: path.join(base, 'missing.jsonl') }), 'WAL-ACTIVE', o.session, o.cwd, new Date().toISOString(), 'ok');
    assert.ok(fs.statSync(dbFile + '-wal').size > 0);
    assert.equal(c.prune({ store }).candidates.some(item => item.sessionHash === hashOf(o)), false, '-wal 刚写过就是活跃会话');
  } finally { wal.close(); }
});

// ---- T-06：quota 驱逐补年龄下限 ----
test('T-06 超配额时年轻自动会话不得被 quota 命中', () => {
  const base = path.join(root, 'prune-quota-young-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 365, orphanGraceDays: 7, maxStoreBytes: 1 });
  session(store, base, 'c1b2c3d4-1111-4111-8111-111111111111', 'YOUNG', { days: 1 });
  const dry = c.prune({ store });
  assert.ok(dry.totalBytes > 1, '夹具必须真的超配额');
  assert.deepEqual(dry.candidates, []);
});

test('T-06 超配额时超过宽限期的老会话仍被 quota 命中', () => {
  const base = path.join(root, 'prune-quota-old-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 365, orphanGraceDays: 7, maxStoreBytes: 1 });
  const old = session(store, base, 'c1b2c3d4-2222-4222-8222-222222222222', 'OLD', { days: 30 });
  const dry = c.prune({ store });
  assert.equal(dry.candidates.length, 1);
  assert.equal(dry.candidates[0].sessionHash, hashOf(old));
  assert.match(dry.candidates[0].reasons.join(','), /quota/);
});

test('T-06 超配额下 manual / current-session / capture-lock 命中数均为 0', () => {
  const base = path.join(root, 'prune-quota-protected-' + (++seq));
  const store = path.join(base, 'store');
  pruneConfig(store, { retentionDays: 365, orphanGraceDays: 7, maxStoreBytes: 1 });
  session(store, base, 'c1b2c3d4-3333-4333-8333-333333333333', 'MANUAL', { auto: false, days: 30 });
  const locked = session(store, base, 'c1b2c3d4-4444-4444-8444-444444444444', 'LOCKED', { days: 30 });
  fs.writeFileSync(path.join(c.location(locked).dir, 'capture.lock'), '');
  const current = session(store, base, 'c1b2c3d4-5555-4555-8555-555555555555', 'CURRENT', { days: 30 });
  const dry = c.prune({ store, cwd: current.cwd, session: current.session });
  assert.ok(dry.totalBytes > 1);
  assert.deepEqual(dry.candidates, []);
  const plan = c.planPrune(store, c.prunePolicy(store), { excludeDir: c.location(current).dir });
  assert.equal(plan.sessions.filter(item => item.reasons.includes('quota')).length, 0);
  assert.equal(plan.sessions.length, 3);
});
