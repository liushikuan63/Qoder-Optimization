'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { TextDecoder } = require('node:util');
const { archiveEntries, MAX_BYTES: MAX_ARCHIVE_BYTES } = require('./archive-entries.cjs');
const { clientRoot } = require('./client-root.js');
const { scanMemoryText, MAX_SCAN_BYTES } = require('./memory-risk.cjs');

const QUARANTINE_DIRECTORY = '.memory-quarantine';
const IMPORTS_DIRECTORY = 'imports';
// Keep the replay manifest bounded while leaving enough room for the archive
// member ceiling. The writer checks this exact budget before publication, so a
// successful import can always be read back by a later replay.
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_ENTRIES = 20000;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function codedError(code) {
  return Object.assign(new Error(code), { code });
}

function sameFileIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function directoryIdentity(directory) {
  let stat;
  try { stat = fs.lstatSync(directory); }
  catch { throw codedError('DIRECTORY_UNAVAILABLE'); }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw codedError('UNSAFE_DIRECTORY');
  let realpath;
  try { realpath = fs.realpathSync.native(directory); }
  catch { throw codedError('DIRECTORY_UNAVAILABLE'); }
  return {
    directory: path.resolve(directory),
    realpath: process.platform === 'win32' ? realpath.toLowerCase() : realpath,
    dev: stat.dev,
    ino: stat.ino,
    mode: stat.mode,
    birthtimeMs: stat.birthtimeMs,
  };
}

function sameDirectoryIdentity(expected, directory) {
  let actual;
  try { actual = directoryIdentity(directory); }
  catch { return false; }
  return actual.directory === expected.directory
    && actual.realpath === expected.realpath
    && actual.dev === expected.dev
    && actual.ino === expected.ino
    && actual.mode === expected.mode
    && actual.birthtimeMs === expected.birthtimeMs;
}

function captureDirectoryChain(...directories) {
  return directories.map(directoryIdentity);
}

function assertDirectoryChain(chain) {
  if (!Array.isArray(chain) || !chain.length || chain.some(entry => !sameDirectoryIdentity(entry, entry.directory))) {
    throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  }
}

function assertDirectoryPrefix(chain, count) {
  if (!Array.isArray(chain) || count < 1 || chain.length < count
    || chain.slice(0, count).some(entry => !sameDirectoryIdentity(entry, entry.directory))) {
    throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  }
}

function readStableFile(file, maxBytes) {
  let fd;
  try {
    let before;
    try { before = fs.lstatSync(file); }
    catch (error) { throw codedError(error.code === 'ENOENT' ? 'FILE_NOT_FOUND' : 'FILE_UNAVAILABLE'); }
    if (!before.isFile() || before.isSymbolicLink()) throw codedError('UNSAFE_FILE');
    if (before.size > maxBytes) throw codedError('FILE_TOO_LARGE');
    try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); }
    catch { throw codedError('FILE_UNAVAILABLE'); }
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || !sameFileIdentity(before, opened)) throw codedError('FILE_CHANGED');
    if (opened.size > maxBytes) throw codedError('FILE_TOO_LARGE');
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw codedError('FILE_CHANGED');
      offset += count;
    }
    if (!sameFileIdentity(opened, fs.fstatSync(fd))) throw codedError('FILE_CHANGED');
    return bytes;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function verifyStableFileHash(file, expectedHash, expectedSize, maxBytes) {
  let fd;
  try {
    let before;
    try { before = fs.lstatSync(file); }
    catch { throw codedError('FILE_NOT_FOUND'); }
    if (!before.isFile() || before.isSymbolicLink()) throw codedError('UNSAFE_FILE');
    if (before.size > maxBytes || before.size !== expectedSize) throw codedError('FILE_CHANGED');
    try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); }
    catch { throw codedError('FILE_UNAVAILABLE'); }
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || !sameFileIdentity(before, opened)) throw codedError('FILE_CHANGED');
    const digest = crypto.createHash('sha256');
    const chunk = Buffer.allocUnsafe(Math.min(1024 * 1024, Math.max(1, opened.size)));
    let offset = 0;
    while (offset < opened.size) {
      const count = fs.readSync(fd, chunk, 0, Math.min(chunk.length, opened.size - offset), offset);
      if (!count) throw codedError('FILE_CHANGED');
      digest.update(chunk.subarray(0, count));
      offset += count;
    }
    if (!sameFileIdentity(opened, fs.fstatSync(fd)) || digest.digest('hex') !== expectedHash) {
      throw codedError('FILE_CHANGED');
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function sourceDigest(file) {
  let resolved;
  try { resolved = fs.realpathSync(file); }
  catch { throw codedError('SOURCE_UNAVAILABLE'); }
  if (process.platform === 'win32') resolved = resolved.toLowerCase();
  return hash(resolved);
}

function scannerVersion() {
  const scannerFile = require.resolve('./memory-risk.cjs');
  return 'memory-risk@sha256:' + hash(readStableFile(scannerFile, MAX_SCAN_BYTES * 4));
}

function archivePlan(file, archiveBytes) {
  let entries;
  try { entries = archiveEntries(file, archiveBytes); }
  catch { throw codedError('ARCHIVE_INVALID'); }
  if (!entries) throw codedError('ARCHIVE_UNSUPPORTED');
  const indexes = entries.filter(entry => entry.name === 'MEMORY.md'
    || /^qoder-memory-export-[^/]+\/MEMORY\.md$/.test(entry.name));
  if (indexes.length !== 1) throw codedError('ARCHIVE_MEMORY_INDEX_INVALID');
  const prefix = indexes[0].name.slice(0, -'MEMORY.md'.length);
  const plan = entries.filter(entry => entry.name.startsWith(prefix))
    .map(entry => ({ ...entry, name: entry.name.slice(prefix.length) }))
    .filter(entry => /^[^/]+\.md$/u.test(entry.name) && entry.name !== 'CREDENTIALS-TEMPLATE.md')
    .map(entry => ({ ...entry, itemSha256: hash(entry.data) }));
  if (!plan.some(entry => entry.name === 'MEMORY.md')) throw codedError('ARCHIVE_MEMORY_INDEX_INVALID');
  const seenNames = new Set();
  const seenHashes = new Set();
  for (const entry of plan) {
    if (seenNames.has(entry.name)) throw codedError('ARCHIVE_DUPLICATE_ENTRY');
    if (seenHashes.has(entry.itemSha256)) throw codedError('ARCHIVE_DUPLICATE_CONTENT');
    seenNames.add(entry.name);
    seenHashes.add(entry.itemSha256);
  }
  return plan;
}

function scanEntry(entry) {
  if (entry.data.length > MAX_SCAN_BYTES) return { complete: false };
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(entry.data); }
  catch { return { complete: false }; }
  try {
    const result = scanMemoryText(text);
    return { complete: result.scanComplete === true };
  } catch {
    return { complete: false };
  }
}

function receipt(manifest, preview) {
  return {
    sourceSha256: manifest.sourceSha256,
    archiveSha256: manifest.archiveSha256,
    items: manifest.entries.map(entry => ({
      itemSha256: entry.itemSha256,
      scannerVersion: entry.scannerVersion,
      reviewStatus: preview ? 'preview-only' : entry.status === 'promoted' ? 'historical-promoted-unverified' : 'pending-review',
    })),
  };
}

function assertDirectory(directory, create = false) {
  let stat;
  try { stat = fs.lstatSync(directory); }
  catch (error) {
    if (error.code !== 'ENOENT' || !create) throw codedError('DIRECTORY_UNAVAILABLE');
    try { fs.mkdirSync(directory, { mode: 0o700 }); }
    catch (mkdirError) {
      if (mkdirError.code !== 'EEXIST') throw mkdirError;
    }
    try { stat = fs.lstatSync(directory); }
    catch { throw codedError('DIRECTORY_UNAVAILABLE'); }
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw codedError('UNSAFE_DIRECTORY');
}

function ensureClientRoot(root) {
  const resolved = path.resolve(root);
  try { fs.mkdirSync(resolved, { recursive: true, mode: 0o700 }); }
  catch { throw codedError('CLIENT_ROOT_UNAVAILABLE'); }
  assertDirectory(resolved);
  return resolved;
}

function quarantineRoot(root, create = false) {
  const quarantine = path.join(root, QUARANTINE_DIRECTORY);
  assertDirectory(quarantine, create);
  return quarantine;
}

function sameDirectoryStat(stat, identity) {
  return stat.isDirectory() && !stat.isSymbolicLink()
    && stat.dev === identity.dev
    && stat.ino === identity.ino
    && stat.mode === identity.mode
    && stat.birthtimeMs === identity.birthtimeMs;
}

function captureChildDirectory(parentChain, directory, observedStat) {
  const identity = directoryIdentity(directory);
  if (!sameDirectoryStat(observedStat, identity)) throw codedError('QUARANTINE_DIRECTORY_CHANGED');
  const chain = [...parentChain, identity];
  assertDirectoryChain(chain);
  return chain;
}

function findLegacyImports(quarantine, directoryChain) {
  const imports = path.join(quarantine, IMPORTS_DIRECTORY);
  let stat;
  try { stat = fs.lstatSync(imports); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE');
  }
  const chain = captureChildDirectory(directoryChain, imports, stat);
  return { directory: imports, chain };
}

function readManifest(batchDirectory) {
  const file = path.join(batchDirectory, 'manifest.json');
  let bytes;
  try { bytes = readStableFile(file, MAX_MANIFEST_BYTES); }
  catch { throw codedError('QUARANTINE_MANIFEST_UNAVAILABLE'); }
  let manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw codedError('QUARANTINE_MANIFEST_INVALID'); }
  if (!manifest || manifest.schema !== 1 || !/^[a-f0-9]{64}$/.test(manifest.sourceSha256 || '')
      || !/^[a-f0-9]{64}$/.test(manifest.archiveSha256 || '') || !Array.isArray(manifest.entries)
      || manifest.entries.length > MAX_MANIFEST_ENTRIES) throw codedError('QUARANTINE_MANIFEST_INVALID');
  const seen = new Set();
  for (const entry of manifest.entries) {
    if (!entry || !/^[a-f0-9]{64}$/.test(entry.itemSha256 || '')
        || typeof entry.scannerVersion !== 'string' || typeof entry.scanComplete !== 'boolean'
        || !['pending-review', 'promotion-in-progress', 'promoted'].includes(entry.status)
        || seen.has(entry.itemSha256)) throw codedError('QUARANTINE_MANIFEST_INVALID');
    seen.add(entry.itemSha256);
  }
  return manifest;
}

function itemFile(batchDirectory, itemSha256) {
  return path.join(batchDirectory, 'items', itemSha256 + '.bin');
}

function verifyBatch(batchDirectory, expected) {
  assertDirectory(batchDirectory);
  let batchEntries;
  try { batchEntries = fs.readdirSync(batchDirectory, { withFileTypes: true }); }
  catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
  if (batchEntries.length !== 2 || batchEntries.some(entry =>
    (entry.name === 'manifest.json' && (!entry.isFile() || entry.isSymbolicLink()))
    || (entry.name === 'items' && (!entry.isDirectory() || entry.isSymbolicLink()))
    || !['manifest.json', 'items'].includes(entry.name))) {
    throw codedError('QUARANTINE_BATCH_MISMATCH');
  }
  const manifest = readManifest(batchDirectory);
  if (manifest.sourceSha256 !== expected.sourceSha256 || manifest.archiveSha256 !== expected.archiveSha256) {
    throw codedError('SOURCE_CHANGED');
  }
  const expectedItems = [...expected.itemHashes].sort();
  const actualItems = manifest.entries.map(entry => entry.itemSha256).sort();
  if (JSON.stringify(actualItems) !== JSON.stringify(expectedItems)) throw codedError('QUARANTINE_BATCH_MISMATCH');
  const itemsDirectory = path.join(batchDirectory, 'items');
  assertDirectory(itemsDirectory);
  const expectedNames = new Set(manifest.entries.map(entry => entry.itemSha256 + '.bin'));
  let actualNames;
  try { actualNames = fs.readdirSync(itemsDirectory, { withFileTypes: true }); }
  catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
  if (actualNames.length !== expectedNames.size || actualNames.some(entry => !entry.isFile() || entry.isSymbolicLink() || !expectedNames.has(entry.name))) {
    throw codedError('QUARANTINE_BATCH_MISMATCH');
  }
  for (const entry of manifest.entries) {
    let stat;
    try { stat = fs.lstatSync(itemFile(batchDirectory, entry.itemSha256)); }
    catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
    try { verifyStableFileHash(itemFile(batchDirectory, entry.itemSha256), entry.itemSha256, stat.size, MAX_ARCHIVE_BYTES); }
    catch (error) {
      if (error && error.code === 'FILE_CHANGED') throw codedError('QUARANTINE_ITEM_CHANGED');
      throw codedError('QUARANTINE_ITEM_UNAVAILABLE');
    }
  }
  return manifest;
}

function assertBatchUnlocked(batchDirectory, directoryChain) {
  assertDirectoryChain(directoryChain);
  let lock;
  try { lock = fs.lstatSync(path.join(batchDirectory, 'operation.lock')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
  }
  assertDirectoryChain(directoryChain);
  if (lock) throw codedError('QUARANTINE_BUSY');
}

function verifyExistingBatch(batchDirectory, expected, parentChain, observedStat) {
  const batchChain = captureChildDirectory(parentChain, batchDirectory, observedStat);
  const itemsDirectory = path.join(batchDirectory, 'items');
  let itemsStat;
  try { itemsStat = fs.lstatSync(itemsDirectory); }
  catch { throw codedError('QUARANTINE_ITEM_UNAVAILABLE'); }
  const batchContentsChain = captureChildDirectory(batchChain, itemsDirectory, itemsStat);
  assertBatchUnlocked(batchDirectory, batchContentsChain);
  const manifest = verifyBatch(batchDirectory, expected);
  assertBatchUnlocked(batchDirectory, batchContentsChain);
  return manifest;
}

function acquireQuarantineLock(quarantineDirectory) {
  const lock = path.join(quarantineDirectory, 'operation.lock');
  let fd;
  try { fd = fs.openSync(lock, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw codedError('QUARANTINE_BUSY');
    throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
  }
  let owned;
  try { owned = fs.fstatSync(fd); }
  catch {
    try { fs.closeSync(fd); } catch {}
    throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
  }
  return () => {
    try { fs.closeSync(fd); } catch {}
    try {
      const current = fs.lstatSync(lock);
      if (current.isFile() && !current.isSymbolicLink() && sameFileIdentity(owned, current)) fs.unlinkSync(lock);
    } catch {}
  };
}

function acquireParseLock(root) {
  let key = path.resolve(root);
  let current = key;
  const missingParts = [];
  for (;;) {
    try {
      key = path.resolve(fs.realpathSync(current), ...missingParts.slice().reverse());
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
      const parent = path.dirname(current);
      if (parent === current) break;
      missingParts.push(path.basename(current));
      current = parent;
    }
  }
  if (process.platform === 'win32') key = key.toLowerCase();
  const lock = path.join(os.tmpdir(), 'qoder-memory-import-' + hash(key) + '.lock');
  let fd;
  try { fd = fs.openSync(lock, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw codedError('QUARANTINE_BUSY');
    throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
  }
  let owned;
  try { owned = fs.fstatSync(fd); }
  catch {
    try { fs.closeSync(fd); } catch {}
    throw codedError('QUARANTINE_LOCK_UNAVAILABLE');
  }
  return () => {
    try { fs.closeSync(fd); } catch {}
    try {
      const current = fs.lstatSync(lock);
      if (current.isFile() && !current.isSymbolicLink() && sameFileIdentity(owned, current)) fs.unlinkSync(lock);
    } catch {}
  };
}

function stageBatch(root, expected, items, version, quarantine, directoryChain) {
  if (!quarantine) quarantine = quarantineRoot(root, true);
  if (!directoryChain) directoryChain = captureDirectoryChain(root, quarantine);
  const assertStableDirectories = () => assertDirectoryChain(directoryChain);
  assertStableDirectories();
  // New batches are published directly under the already-validated
  // quarantine directory. The legacy imports child is consulted only for
  // read-only replay below, so replacing it cannot redirect a new publish.
  const finalDirectory = path.join(quarantine, expected.archiveSha256);
  let existing;
  try { existing = fs.lstatSync(finalDirectory); }
  catch (error) { if (error.code !== 'ENOENT') throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE'); }
  assertStableDirectories();
  if (existing) {
    return verifyExistingBatch(finalDirectory, expected, directoryChain, existing);
  }

  // Batches written by pre-0.4.0 importers remain readable in place. A
  // legacy imports directory is never created or written by this path. Replay
  // checks its directory identities around each read and observes historical
  // batch locks without creating one.
  const legacyImports = findLegacyImports(quarantine, directoryChain);
  if (legacyImports) {
    const legacyDirectory = path.join(legacyImports.directory, expected.archiveSha256);
    assertDirectoryChain(legacyImports.chain);
    let legacyExisting;
    try { legacyExisting = fs.lstatSync(legacyDirectory); }
    catch (error) {
      if (error.code !== 'ENOENT') throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE');
    }
    assertDirectoryChain(legacyImports.chain);
    if (legacyExisting) {
      return verifyExistingBatch(legacyDirectory, expected, legacyImports.chain, legacyExisting);
    }
  }

  // Stage and publish under the already-validated quarantine parent. The
  // legacy imports child is outside this write path, so replacing it cannot
  // redirect a new batch. Root and quarantine identity checks remain
  // path-based and therefore are still non-atomic against their replacement.
  const stage = path.join(quarantine, '.stage-' + crypto.randomUUID());
  assertStableDirectories();
  fs.mkdirSync(stage, { mode: 0o700 });
  let published = false;
  try {
    const itemsDirectory = path.join(stage, 'items');
    assertStableDirectories();
    fs.mkdirSync(itemsDirectory, { mode: 0o700 });
    assertStableDirectories();
    for (const entry of items) {
      const target = path.join(itemsDirectory, entry.itemSha256 + '.bin');
      assertStableDirectories();
      fs.writeFileSync(target, entry.data, { flag: 'wx', mode: 0o600 });
      assertStableDirectories();
      try { verifyStableFileHash(target, entry.itemSha256, entry.data.length, MAX_ARCHIVE_BYTES); }
      catch { throw codedError('QUARANTINE_WRITE_VERIFY_FAILED'); }
    }
    const manifest = {
      schema: 1,
      sourceSha256: expected.sourceSha256,
      archiveSha256: expected.archiveSha256,
      entries: items.map(entry => ({
        itemSha256: entry.itemSha256,
        scannerVersion: version,
        scanComplete: entry.scan.complete,
        status: 'pending-review',
      })),
    };
    const manifestBytes = Buffer.from(JSON.stringify(manifest) + '\n');
    if (manifestBytes.length > MAX_MANIFEST_BYTES) throw codedError('QUARANTINE_MANIFEST_TOO_LARGE');
    assertStableDirectories();
    fs.writeFileSync(path.join(stage, 'manifest.json'), manifestBytes, { flag: 'wx', mode: 0o600 });
    assertStableDirectories();
    try {
      fs.renameSync(stage, finalDirectory);
      published = true;
      assertStableDirectories();
      return manifest;
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      let winner;
      try { winner = fs.lstatSync(finalDirectory); }
      catch { throw codedError('QUARANTINE_DIRECTORY_UNAVAILABLE'); }
      assertStableDirectories();
      return verifyExistingBatch(finalDirectory, expected, directoryChain, winner);
    }
  } finally {
    if (!published) {
      // A replaced parent must never turn failure cleanup into a recursive
      // delete outside the directory identity captured for this import.
      try {
        // The stage is outside imports, so cleanup may proceed when only the
        // imports child changed. Never recurse after the trusted quarantine
        // parent itself was replaced.
        assertDirectoryPrefix(directoryChain, 2);
        const stageStat = fs.lstatSync(stage);
        if (stageStat.isDirectory() && !stageStat.isSymbolicLink()) fs.rmSync(stage, { recursive: true, force: true });
      } catch {}
    }
  }
}

function importMemory(file, root, apply = false) {
  const resolvedFile = path.resolve(file);
  const resolvedRoot = path.resolve(root);
  const releaseParse = acquireParseLock(resolvedRoot);
  let release;
  try {
    const archiveBytes = readStableFile(resolvedFile, MAX_ARCHIVE_BYTES);
    const plan = archivePlan(resolvedFile, archiveBytes);
    const archiveSha256 = hash(archiveBytes);
    const expected = {
      sourceSha256: sourceDigest(resolvedFile),
      archiveSha256,
      itemHashes: plan.map(entry => entry.itemSha256),
    };
    const version = scannerVersion();
    const scanned = plan.map(entry => ({ ...entry, scan: scanEntry(entry) }));
    let manifest = {
      schema: 1,
      sourceSha256: expected.sourceSha256,
      archiveSha256,
      entries: scanned.map(entry => ({
        itemSha256: entry.itemSha256,
        scannerVersion: version,
        status: 'pending-review',
      })),
    };
    if (apply) {
      ensureClientRoot(resolvedRoot);
      const quarantine = quarantineRoot(resolvedRoot, true);
      const directoryChain = captureDirectoryChain(resolvedRoot, quarantine);
      release = acquireQuarantineLock(quarantine);
      assertDirectoryChain(directoryChain);
      manifest = stageBatch(resolvedRoot, expected, scanned, version, quarantine, directoryChain);
    }
    return receipt(manifest, !apply);
  } finally {
    if (release) release();
    releaseParse();
  }
}

// Keep the legacy API callable so old clients receive a stable rejection. The
// caller already knows each digest from preview; it cannot attest to a review.
function promoteMemory() {
  throw codedError('AUTOMATIC_PROMOTION_DISABLED');
}

function parseCli(argv) {
  const args = [...argv];
  const file = args.shift();
  if (file === 'promote') promoteMemory();
  if (!file) throw codedError('ARCHIVE_REQUIRED');
  let root;
  let apply = false;
  while (args.length) {
    const flag = args.shift();
    if (flag === '--client-root') {
      const value = args.shift();
      if (!value || !value.trim() || value.startsWith('--')) throw codedError('INVALID_ARGUMENT');
      root = path.resolve(value);
    } else if (flag === '--apply') apply = true;
    else if (flag !== '--allow-risk') throw codedError('INVALID_ARGUMENT');
  }
  return { file: path.resolve(file), root: root || clientRoot(), apply };
}

if (require.main === module) {
  try {
    const input = parseCli(process.argv.slice(2));
    const result = importMemory(input.file, input.root, input.apply);
    console.log(JSON.stringify(result));
  } catch (error) {
    const code = error && typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
      ? error.code
      : 'IMPORT_IO_OR_ARCHIVE_ERROR';
    console.error('IMPORT_FAILED: ' + code);
    process.exitCode = 2;
  }
}

module.exports = { importMemory, promoteMemory, scannerVersion, MAX_MANIFEST_BYTES, MAX_MANIFEST_ENTRIES };
