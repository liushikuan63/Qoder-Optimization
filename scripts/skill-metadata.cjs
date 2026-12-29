'use strict';
// 索引、技能目录、常驻选择与用量清理共用的文件事务。仅发布同一客户端根目录下的普通文件。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { directoryToken, assertDirectory } = require('./capability-roots.cjs');

function fileSnapshot(file) {
  let stat;
  try { stat = fs.lstatSync(file, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('元数据必须是普通文件：' + file);
  return { ino: stat.ino, dev: stat.dev, hash: createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
}
const sameFile = (a, b) => !a || !b ? a === b : a.ino === b.ino && a.dev === b.dev && a.hash === b.hash;

function publishFile(file, staged, expected, stage, applied) {
  if (!sameFile(fileSnapshot(file), expected)) throw new Error('元数据在规划后已变化：' + path.basename(file));
  const item = { file, backup: path.join(stage, 'prior-' + applied.length), moved: false, owned: null };
  applied.push(item);
  if (expected) {
    fs.renameSync(file, item.backup);
    item.moved = true;
    if (!sameFile(fileSnapshot(item.backup), expected)) throw new Error('元数据在提交时已变化：' + path.basename(file));
  }
  // Stage and destination share a volume. Linking publishes exclusively without
  // replacing a concurrently recreated file or requiring another allocation.
  const stagedIdentity = fileSnapshot(staged);
  fs.linkSync(staged, file);
  item.owned = stagedIdentity;
}

function rollbackFiles(applied, stage) {
  const conflicts = [];
  for (const item of applied.slice().reverse()) {
    try {
      if (item.owned) {
        const current = fileSnapshot(item.file);
        if (current && !sameFile(current, item.owned)) { conflicts.push(item.file); continue; }
        if (current) {
          // Recheck the actual withdrawn bytes in case a writer won the rename race.
          const withdrawn = path.join(stage, 'withdrawn-' + applied.indexOf(item));
          fs.renameSync(item.file, withdrawn);
          if (sameFile(fileSnapshot(withdrawn), item.owned)) fs.unlinkSync(withdrawn);
          else {
            try { fs.linkSync(withdrawn, item.file); } catch {}
            conflicts.push(item.file); continue;
          }
        }
      }
      if (item.moved) fs.linkSync(item.backup, item.file);
    } catch { conflicts.push(item.file); }
  }
  return conflicts;
}

function replaceFiles(changes) {
  const root = path.dirname(changes[0].file);
  const stage = fs.mkdtempSync(path.join(root, '.skill-metadata-'));
  const token = directoryToken(stage, root);
  const applied = [];
  let preserve = false;
  try {
    const files = changes.map(({ file, bytes, expected }, i) => {
      if (path.dirname(file) !== root) throw new Error('元数据目录不一致');
      const staged = path.join(stage, 'new-' + i);
      fs.writeFileSync(staged, bytes, { flag: 'wx', mode: 0o600 });
      return { file, staged, expected };
    });
    for (const change of files) {
      assertDirectory(stage, token);
      publishFile(change.file, change.staged, change.expected, stage, applied);
    }
  } catch (error) {
    assertDirectory(stage, token);
    const conflicts = rollbackFiles(applied, stage);
    preserve = conflicts.length > 0;
    if (preserve) error.message += '；保留并发内容与恢复目录：' + stage;
    throw error;
  } finally {
    if (!preserve) {
      assertDirectory(stage, token);
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
}

module.exports = { fileSnapshot, sameFile, publishFile, rollbackFiles, replaceFiles };
