#!/usr/bin/env node
'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { randomUUID } = require('crypto');
const { compareProbes, parseInput, runCli } = require('./compare-probes.cjs');

function loadHarnessEvolve() {
  return require('./harness-evolve.cjs');
}

const QODER_SURFACE_SPEC = Object.freeze({
  name: 'qoder-client',
  alwaysOn: ['AGENTS.md'],
  alwaysOnMax: 24000,
  skillDir: 'skills',
  skillNameRule: 'must_match',
  hooksFile: 'settings.json',
  hookEvents: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'PreCompact', 'PostCompact'],
  extraAllowedPrefixes: ['rules'],
});

function isOrdinaryFile(p) {
  try {
    const st = fs.lstatSync(p);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

const HOME = os.homedir();
const CLIENT_ROOT = (() => {
  if (process.env.QODER_HOME) return path.resolve(process.env.QODER_HOME);
  // Node resolves __dirname through shared skill-library junctions. argv[1]
  // retains the invoking client's path even when both clients are installed.
  const entry = path.resolve(process.argv[1]);
  const client = path.resolve(path.dirname(entry), '..', '..', '..');
  const relative = path.relative(client, entry).split(path.sep).join('/');
  if (/^skills(?:-library)?\/self-evolution\/scripts\/evolution\.js$/i.test(relative)) {
    if (/^\.qoder(?:-cn)?$/i.test(path.basename(client)) || isOrdinaryFile(path.join(client, 'package-activation.json'))) return client;
  }
  // Standalone source and package copies retain the previous client selection.
  try { return require(path.join(__dirname, '..', '..', '..', 'scripts', 'client-root.js')).clientRoot(); } catch (e) { return path.join(HOME, '.qoder'); }
})();
const DEFAULT_ROOT = path.join(CLIENT_ROOT, 'evolution');
const KINDS = new Set(['observation', 'correction', 'capability-gap', 'rejection']);
const SOURCES = new Set(['user', 'local-validation', 'memory', 'external']);

function fail(message) {
  const err = new Error(message);
  err.exitCode = 2;
  throw err;
}

function checkNoSymlink(value) {
  const parts = [];
  let cur = path.resolve(value);
  parts.unshift(cur);
  while (true) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
    parts.unshift(cur);
  }
  for (const p of parts) {
    try {
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) {
        fail('Symlink/reparse paths are forbidden: ' + p);
      }
      if (process.platform === 'win32' && st.isFile() && (st.modules || 0)) {
        // Windows reparse point check via attributes
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}

function safePath(value, mustExist = true) {
  const resolved = path.resolve(value);
  checkNoSymlink(resolved);
  if (mustExist && !fs.existsSync(resolved)) {
    fail('Path does not exist: ' + resolved);
  }
  return resolved;
}

function digest(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function now() {
  return new Date().toISOString();
}

async function atomicWrite(filePath, data) {
  const dir = path.dirname(filePath);
  safePath(dir, false);
  const tmp = path.join(dir, '.tmp-' + randomUUID());
  try {
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, filePath);
  } finally {
    try { await fsp.unlink(tmp); } catch (e) { /* ignore */ }
  }
}

async function writeJSON(filePath, data) {
  const content = JSON.stringify(data, null, 2) + '\n';
  await atomicWrite(filePath, Buffer.from(content, 'utf-8'));
}

async function readJSON(filePath, parse = JSON.parse) {
  const p = safePath(filePath);
  const raw = await fsp.readFile(p);
  const text = raw.toString('utf-8').replace(/^\uFEFF/, '');
  return parse(text);
}

async function inputJSON(filePath) {
  const p = safePath(filePath);
  const raw = await fsp.readFile(p);
  if (raw.length > 16384) {
    fail('Input exceeds 16 KiB; store concise evidence, not raw logs/content');
  }
  const text = raw.toString('utf-8').replace(/^\uFEFF/, '');
  let value;
  try {
    value = parseInput(text);
  } catch (err) {
    if (err instanceof SyntaxError) fail('invalid-input');
    throw err;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('Input must be a JSON object');
  }
  return value;
}

function checkFields(value, required, optional = []) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('Missing or unknown fields; required: ' + required.join(', '));
  }
  const keys = new Set(Object.keys(value));
  const reqSet = new Set(required);
  const optSet = new Set(optional);
  for (const r of required) {
    if (!keys.has(r)) fail('Missing or unknown fields; required: ' + required.join(', '));
  }
  for (const k of keys) {
    if (!reqSet.has(k) && !optSet.has(k)) {
      fail('Missing or unknown fields; required: ' + required.join(', '));
    }
  }
}

function shortStr(value, label, maximum = 600) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    fail(label + ' must be a nonempty string of at most ' + maximum + ' characters');
  }
  return value;
}

async function acquireLock(root) {
  const lockPath = path.join(root, '.lock');
  try {
    const fd = fs.openSync(lockPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, created_at: now() }));
    fs.closeSync(fd);
    return lockPath;
  } catch (e) {
    if (e.code === 'EEXIST') {
      fail('Journal lock busy; retry later. After a crash, inspect .lock before removing it');
    }
    throw e;
  }
}

function releaseLock(lockPath) {
  try { fs.unlinkSync(lockPath); } catch (e) { /* ignore */ }
}

async function isEnabled(root) {
  safePath(root, false);
  const controlPath = safePath(path.join(root, 'control.json'), false);
  if (!fs.existsSync(controlPath)) return true;
  const value = await readJSON(controlPath, parseInput);
  if (typeof value !== 'object' || value === null || Array.isArray(value) || typeof value.enabled !== 'boolean') {
    fail('Invalid control.json: enabled must be a JSON boolean; inspect before proceeding');
  }
  return value.enabled;
}

async function listRecords(root) {
  safePath(root, false);
  const dir = safePath(path.join(root, 'records'), false);
  if (!fs.existsSync(dir)) return [];
  const files = (await fsp.readdir(dir)).filter(f => f.endsWith('.json')).sort();
  const result = [];
  for (const f of files) {
    result.push(await readJSON(path.join(dir, f), parseInput));
  }
  return result;
}

// Old journal identifiers may contain private paths. Never copy them into a probe.
function probeLabel(value) {
  if (typeof value !== 'string' || !value.trim()) fail('Invalid journal identifier');
  if (/^[a-zA-Z0-9\u3400-\u9fff][a-zA-Z0-9\u3400-\u9fff_.-]{0,47}$/u.test(value) &&
      !value.includes('..') && !['constructor', 'prototype'].includes(value)) return value;
  return 'ref-' + digest(value).slice(0, 12);
}

function evaluateTrial(trial) {
  if (Object.hasOwn(trial, 'history')) throw new TypeError('journal-history-only');
  return compareProbes(trial);
}

function verifyTrialRecord(record) {
  const { trial, evidence } = record;
  const result = evaluateTrial(trial);
  if (record.verified !== true || evidence.source !== 'local-validation' || record.explicit !== false ||
      !['observation', 'correction'].includes(record.type) ||
      trial.scope !== probeLabel(record.scope) || trial.cue !== probeLabel(record.topic) ||
      trial.baseline.task !== probeLabel(evidence.task_id)) {
    fail('Trial requires matching verified local task, topic and scope');
  }
  return result;
}

function compareWithRecords(trial, records) {
  const current = evaluateTrial(trial);
  const { scope, cue, baseline: { task, suite } } = trial;
  const proposals = new Set(current.probes.map(probe => probe.id));
  if (current.combined) proposals.add(current.combined.id);
  const blocks = new Map();
  const support = new Map();
  const nowMs = Date.now();
  const recent = nowMs - 30 * 86400000;
  const matching = records.filter(record => (record?.trial || record?.type === 'rejection') &&
    record.topic && record.scope && probeLabel(record.topic) === cue && probeLabel(record.scope) === scope);
  const retracted = new Set();
  for (const record of matching) {
    if (record.type !== 'rejection' || record.explicit !== true || record.evidence?.source !== 'user') continue;
    if (record.retract) {
      retracted.add(record.retract);
      continue;
    }
    // Legacy explicit rejections had no operation ID. They cover the topic.
    for (const id of proposals) {
      blocks.set(id, { scope, cue, suite, id, task: probeLabel(record.evidence.task_id),
        evidence: probeLabel(record.id), outcome: 'retracted' });
    }
  }
  for (const record of matching) {
    if (!record.trial || record.trial.baseline?.suite !== suite) continue;
    const at = Date.parse(record.created_at);
    if (!Number.isFinite(at) || at > nowMs) throw new TypeError('invalid-journal-date');
    // Recompute the actual deltas. Never accept a supplied history or verdict.
    const result = verifyTrialRecord(record);
    for (const row of result.observations) {
      if (!proposals.has(row.id)) continue;
      if (row.outcome === 'regressed') blocks.set(row.id, row);
      else if (record.selected === row.id) {
        if (retracted.has(record.id)) blocks.set(row.id, { ...row, outcome: 'retracted' });
        else if (at >= recent && row.task !== task) support.set(JSON.stringify([row.id, row.task]), row);
      }
    }
  }
  // Each of the at most seven operations gets its veto before the history cap.
  const history = [...blocks.values(), ...support.values()].slice(0, 64);
  return compareProbes({ ...trial, history });
}

async function doRecord(root, value, userRequested = false) {
  checkFields(value, ['type', 'topic', 'scope', 'summary', 'evidence', 'explicit'], ['verified', 'trial', 'retract']);
  if (!KINDS.has(value.type) || typeof value.explicit !== 'boolean' ||
      (value.verified !== undefined && typeof value.verified !== 'boolean')) {
    fail('Invalid type/explicit/verified');
  }
  for (const [key, max] of [['topic', 160], ['scope', 240], ['summary', 600]]) {
    shortStr(value[key], key, max);
  }
  const evidence = value.evidence;
  checkFields(evidence, ['task_id', 'source', 'detail'], ['session_id']);
  shortStr(evidence.task_id, 'task_id', 160);
  shortStr(evidence.detail, 'detail', 600);
  if (evidence.session_id !== undefined) {
    shortStr(evidence.session_id, 'session_id', 160);
  }
  if (!SOURCES.has(evidence.source) || (value.explicit && evidence.source !== 'user')) {
    fail('source must be user/local-validation/memory/external; explicit requires user');
  }
  if (userRequested && !value.explicit) {
    fail('--user-requested record requires explicit=true and source=user');
  }
  const existing = await listRecords(root);
  if (Object.hasOwn(value, 'trial')) {
    verifyTrialRecord(value);
    value.selected = compareWithRecords(value.trial, existing).selected;
  }
  if (Object.hasOwn(value, 'retract')) {
    const target = existing.find(r => r.id === value.retract);
    if (value.type !== 'rejection' || !value.explicit || typeof value.retract !== 'string' ||
        !target?.selected || target.topic !== value.topic || target.scope !== value.scope ||
        !verifyTrialRecord(target).observations.some(row => row.id === target.selected && row.outcome === 'supported')) {
      fail('Retraction requires an explicit user rejection of a selected trial in this topic and scope');
    }
  }
  const dup = existing.find(r =>
    r.topic === value.topic && r.scope === value.scope && r.evidence.task_id === evidence.task_id
  );
  const item = {
    ...value,
    id: randomUUID().replace(/-/g, ''),
    created_at: now(),
    verified: value.verified || false,
    duplicate_of: dup ? dup.id : null,
    user_requested: userRequested,
  };
  await writeJSON(path.join(root, 'records', item.id + '.json'), item);
  return { id: item.id, independent: !dup, duplicate_of: dup ? dup.id : null, selected: item.selected };
}

async function doStatus(root) {
  const items = await listRecords(root);
  items.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '') || (a.id || '').localeCompare(b.id || ''));
  const grouped = {};
  for (const item of items) {
    const key = JSON.stringify([item.topic, item.scope]);
    if (!grouped[key]) {
      grouped[key] = {
        topic: item.topic, scope: item.scope,
        task_ids: new Set(), local_task_ids: new Set(),
        qualified_task_ids: new Set(), qualified_session_ids: new Set(),
        counts_by_type: {}, counts_by_source: {},
        rejection_count: 0, record_count: 0,
      };
    }
    const g = grouped[key];
    g.task_ids.add(item.evidence.task_id);
    if (['user', 'local-validation'].includes(item.evidence.source)) {
      g.local_task_ids.add(item.evidence.task_id);
    }
    g.counts_by_type[item.type] = (g.counts_by_type[item.type] || 0) + 1;
    g.counts_by_source[item.evidence.source] = (g.counts_by_source[item.evidence.source] || 0) + 1;
    if (item.type === 'rejection') g.rejection_count++;
    if (!item.duplicate_of && !Object.hasOwn(item, 'trial') && ['observation', 'correction'].includes(item.type) &&
        (item.evidence.source === 'user' ||
         (item.evidence.source === 'local-validation' && item.verified === true))) {
      const task = typeof item.evidence.task_id === 'string' && item.evidence.task_id.trim();
      const session = typeof item.evidence.session_id === 'string' && item.evidence.session_id.trim();
      if (task && !g.qualified_task_ids.has(task) && session) {
        g.qualified_session_ids.add(session);
      }
      if (task) g.qualified_task_ids.add(task);
    }
    g.record_count++;
    g.last_at = item.created_at;
  }
  const groups = Object.values(grouped);
  for (const g of groups) {
    for (const k of ['task_ids', 'local_task_ids', 'qualified_task_ids', 'qualified_session_ids']) {
      g[k.replace('ids', 'count')] = g[k].size;
      g[k] = [...g[k]].sort().slice(-10);
    }
  }
  groups.sort((a, b) => (b.last_at || '').localeCompare(a.last_at || ''));

  const changes = [];
  const changesDir = path.join(root, 'changes');
  if (fs.existsSync(changesDir)) {
    for (const name of await fsp.readdir(changesDir)) {
      if (/^[a-f0-9]{32}$/.test(name)) {
        try {
          const manifest = await readJSON(path.join(changesDir, name, 'checkpoint.json'));
          let state = 'checkpointed';
          if (fs.existsSync(path.join(changesDir, name, 'rolled-back.json'))) state = 'rolled-back';
          else if (fs.existsSync(path.join(changesDir, name, 'committed.json'))) state = 'committed';
          changes.push({
            id: manifest.id, reason: manifest.reason, scope: manifest.scope,
            created_at: manifest.created_at, state,
          });
        } catch (e) { /* skip corrupt */ }
      }
    }
  }
  changes.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  return {
    enabled: await isEnabled(root),
    record_count: items.length,
    count_note: 'Descriptive evidence only; inspect contrary evidence before promotion. Missing session_id is unknown.',
    groups: groups.slice(0, 10),
    last_records: items.slice(-10).map(({ trial, ...summary }) => summary),
    changes: changes.slice(0, 10),
  };
}

function isSamePath(a, b) {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function relativeInside(base, resolved) {
  const rel = path.relative(base, resolved);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return rel;
}

function getManagedClientDirs() {
  if (!CLIENT_ROOT) return [];
  const resolvedClient = path.resolve(CLIENT_ROOT);
  const base = path.basename(resolvedClient);
  if (/^\.qoder(?:-cn)?$/i.test(base) || isOrdinaryFile(path.join(resolvedClient, 'package-activation.json'))) {
    return [resolvedClient];
  }
  return [];
}

function getManagedRoots() {
  const out = [];
  for (const dir of getManagedClientDirs()) {
    out.push(path.join(dir, 'AGENTS.md'));
    out.push(path.join(dir, 'settings.json'));
  }
  return out;
}

function getManagedBases() {
  const out = [];
  for (const dir of getManagedClientDirs()) {
    out.push({ dir: path.join(dir, 'skills'), mdOnly: false });
    out.push({ dir: path.join(dir, 'skills-library'), mdOnly: false });
    out.push({ dir: path.join(dir, 'rules'), mdOnly: true });
  }
  return out;
}

function isManaged(value, root) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    fail('Managed paths must be absolute');
  }
  const resolved = safePath(value);
  if (!fs.existsSync(resolved) || !fs.lstatSync(resolved).isFile()) {
    fail('Only existing regular files can be checkpointed');
  }
  if (getManagedRoots().some(p => isSamePath(p, resolved))) {
    return resolved;
  }
  for (const base of getManagedBases()) {
    const rel = relativeInside(base.dir, resolved);
    if (rel !== null) {
      const parts = rel.split(path.sep);
      if (parts.some(p => p.toLowerCase() === '.system')) {
        continue;
      }
      if (base.mdOnly) {
        if (parts.length !== 1) continue;
        const fileName = parts[0];
        if (fileName.startsWith('.') || !/\.md$/i.test(fileName)) continue;
      }
      return resolved;
    }
  }
  fail('Outside managed AGENTS.md/settings.json/rules/*.md/skills/skills-library files: ' + resolved);
}

async function doCheckpoint(root, value, userRequested = false) {
  checkFields(value, ['scope', 'reason', 'paths']);
  shortStr(value.scope, 'scope', 240);
  shortStr(value.reason, 'reason', 1000);
  if (!Array.isArray(value.paths) || value.paths.length < 1 || value.paths.length > 32) {
    fail('paths must contain 1..32 existing files');
  }
  const paths = value.paths.map(p => isManaged(p, root));
  const normKey = p => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (new Set(paths.map(normKey)).size !== paths.length) {
    fail('Duplicate checkpoint paths');
  }
  const contents = [];
  for (const p of paths) {
    const data = await fsp.readFile(p);
    if (data.length > 2 * 1024 * 1024) {
      fail('Managed files must not exceed 2 MiB');
    }
    contents.push(data);
  }
  const changeId = randomUUID().replace(/-/g, '');
  const stage = path.join(root, 'changes', '.pending-' + changeId);
  await fsp.mkdir(stage, { recursive: true });
  const files = [];
  for (let i = 0; i < paths.length; i++) {
    const snapshot = i + '.before';
    await atomicWrite(path.join(stage, snapshot), contents[i]);
    files.push({
      path: paths[i],
      snapshot,
      before_sha256: digest(contents[i]),
    });
  }
  await writeJSON(path.join(stage, 'checkpoint.json'), {
    id: changeId, created_at: now(), scope: value.scope,
    reason: value.reason, files, user_requested: userRequested,
  });
  await fsp.rename(stage, path.join(root, 'changes', changeId));
  return { id: changeId, files: files.length, state: 'checkpointed' };
}

async function loadChange(root, changeId) {
  if (!/^[a-f0-9]{32}$/.test(changeId)) {
    fail('Invalid change ID');
  }
  const dir = safePath(path.join(root, 'changes', changeId));
  const manifest = await readJSON(path.join(dir, 'checkpoint.json'));
  for (let i = 0; i < manifest.files.length; i++) {
    const item = manifest.files[i];
    isManaged(item.path, root);
    if (item.snapshot !== i + '.before') {
      fail('Invalid snapshot name');
    }
    const snapData = await fsp.readFile(path.join(dir, item.snapshot));
    if (digest(snapData) !== item.before_sha256) {
      fail('Snapshot integrity check failed');
    }
  }
  return { dir, manifest };
}

async function doCommit(root, changeId, validation, userRequested = false) {
  shortStr(validation, 'validation', 1000);
  const { dir, manifest } = await loadChange(root, changeId);
  if (fs.existsSync(path.join(dir, 'committed.json'))) {
    fail('Change already committed');
  }
  const contents = {};
  for (const f of manifest.files) {
    const data = await fsp.readFile(f.path);
    if (data.length > 2 * 1024 * 1024) {
      fail('Managed files must not exceed 2 MiB');
    }
    contents[f.path] = data;
  }
  const after = {};
  const afterSnapshots = {};
  for (const [p, data] of Object.entries(contents)) {
    const idx = manifest.files.findIndex(f => f.path === p);
    const snapshot = idx + '.after';
    await atomicWrite(path.join(dir, snapshot), data);
    after[p] = digest(data);
    afterSnapshots[p] = snapshot;
  }
  for (const [p, data] of Object.entries(contents)) {
    const current = await fsp.readFile(p);
    if (!current.equals(data)) {
      fail('Concurrent change during commit: ' + p);
    }
  }
  await writeJSON(path.join(dir, 'committed.json'), {
    created_at: now(), validation, after_sha256: after,
    after_snapshots: afterSnapshots, user_requested: userRequested,
  });
  return { id: changeId, state: 'committed', files: Object.keys(after).length };
}

async function doRollback(root, changeId, apply) {
  const { dir, manifest } = await loadChange(root, changeId);
  if (!fs.existsSync(path.join(dir, 'committed.json'))) {
    fail('No committed after-hashes; record actual validation/failure with commit before guarded rollback');
  }
  const committed = await readJSON(path.join(dir, 'committed.json'));
  if (fs.existsSync(path.join(dir, 'rolled-back.json'))) {
    fail('Change already rolled back');
  }
  const files = manifest.files;
  for (let i = 0; i < files.length; i++) {
    const item = files[i];
    const snapshot = i + '.after';
    if (committed.after_snapshots[item.path] !== snapshot) {
      fail('After-snapshot integrity check failed');
    }
    const snapData = await fsp.readFile(path.join(dir, snapshot));
    if (digest(snapData) !== committed.after_sha256[item.path]) {
      fail('After-snapshot integrity check failed');
    }
  }
  const current = {};
  for (const f of files) {
    current[f.path] = await fsp.readFile(f.path);
  }
  const conflicts = [];
  for (const f of files) {
    if (digest(current[f.path]) !== committed.after_sha256[f.path]) {
      conflicts.push(f.path);
    }
  }
  const preview = {
    id: changeId, state: 'preview', can_apply: conflicts.length === 0,
    conflicts, files: files.map(f => f.path),
  };
  if (!apply) return preview;
  if (conflicts.length > 0) {
    fail('Rollback refused; newer/concurrent changes in: ' + conflicts.join(', '));
  }
  const attempt = path.join(dir, 'restore-' + randomUUID().replace(/-/g, ''));
  await fsp.mkdir(attempt);
  for (let i = 0; i < files.length; i++) {
    await atomicWrite(path.join(attempt, i + '.current'), current[files[i].path]);
  }
  for (const f of files) {
    const recheck = await fsp.readFile(f.path);
    if (!recheck.equals(current[f.path])) {
      fail('Concurrent change detected before restore: ' + f.path);
    }
  }
  const restored = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const recheck = await fsp.readFile(f.path);
      if (!recheck.equals(current[f.path])) {
        fail('Concurrent change during restore; inspect restore attempt before continuing: ' + f.path);
      }
      const beforeData = await fsp.readFile(path.join(dir, f.snapshot));
      await atomicWrite(f.path, beforeData);
      restored.push(f.path);
    }
  } finally {
    await writeJSON(path.join(attempt, 'result.json'), {
      created_at: now(), restored, expected: files.length,
    });
  }
  await writeJSON(path.join(dir, 'rolled-back.json'), {
    created_at: now(), restored,
  });
  return { id: changeId, state: 'rolled-back', files: restored };
}

async function readStdinJson(maxBytes, parser) {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxBytes) fail('input-too-large');
    chunks.push(chunk);
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    fail('invalid-utf8');
  }
  try {
    return parser(text);
  } catch (err) {
    if (err instanceof SyntaxError) fail('invalid-input');
    if (err instanceof TypeError && /^[a-z-]+$/.test(err.message)) fail(err.message);
    fail('invalid-input');
  }
}

async function readBoundedUtf8(filePath, maxBytes = 512 * 1024) {
  const p = safePath(filePath, true);
  const st = fs.lstatSync(p);
  if (!st.isFile()) fail('Expected regular file: ' + p);
  if (st.size > maxBytes) fail('File exceeds snapshot size limit: ' + p);
  const raw = await fsp.readFile(p);
  return raw.toString('utf-8').replace(/^\uFEFF/, '');
}

async function doClientSurfaceAudit(clientDir, harness) {
  const resolvedClient = safePath(clientDir, false);
  if (!fs.existsSync(resolvedClient) || !fs.lstatSync(resolvedClient).isDirectory()) {
    fail('Client root directory does not exist: ' + resolvedClient);
  }
  const tree = {};
  const truncated = { rules: 0, skills: 0 };
  const extraWarnings = [];

  for (const name of ['AGENTS.md', 'settings.json']) {
    const fp = safePath(path.join(resolvedClient, name), false);
    if (fs.existsSync(fp)) {
      if (!fs.lstatSync(fp).isFile()) fail('Expected regular file: ' + fp);
      tree[name] = await readBoundedUtf8(fp);
    }
  }

  const rulesDir = safePath(path.join(resolvedClient, 'rules'), false);
  if (fs.existsSync(rulesDir)) {
    if (!fs.lstatSync(rulesDir).isDirectory()) fail('Expected directory: ' + rulesDir);
    const mdNames = (await fsp.readdir(rulesDir)).filter(n => !n.startsWith('.') && /\.md$/i.test(n)).sort();
    const ruleFiles = [];
    for (const name of mdNames) {
      const fp = safePath(path.join(rulesDir, name), false);
      if (fs.existsSync(fp) && fs.lstatSync(fp).isFile()) {
        ruleFiles.push({ name, fp });
      }
    }
    if (ruleFiles.length > 16) {
      truncated.rules = ruleFiles.length - 16;
      extraWarnings.push(`rules snapshot truncated to 16 of ${ruleFiles.length} files`);
    }
    for (const { name, fp } of ruleFiles.slice(0, 16)) {
      tree['rules/' + name] = await readBoundedUtf8(fp);
    }
  }

  const scannedSkills = [];
  const skillsDir = safePath(path.join(resolvedClient, 'skills'), false);
  if (fs.existsSync(skillsDir)) {
    if (!fs.lstatSync(skillsDir).isDirectory()) fail('Expected directory: ' + skillsDir);
    const names = (await fsp.readdir(skillsDir)).filter(n => !n.startsWith('.')).sort();
    const skillFiles = [];
    for (const name of names) {
      const subDir = safePath(path.join(skillsDir, name), true);
      if (!fs.lstatSync(subDir).isDirectory()) continue;
      const skillMd = safePath(path.join(subDir, 'SKILL.md'), false);
      if (fs.existsSync(skillMd) && fs.lstatSync(skillMd).isFile()) {
        skillFiles.push({ name, skillMd });
      }
    }
    if (skillFiles.length > 40) {
      truncated.skills = skillFiles.length - 40;
      extraWarnings.push(`skills snapshot truncated to 40 of ${skillFiles.length} files`);
    }
    for (const { name, skillMd } of skillFiles.slice(0, 40)) {
      scannedSkills.push(name);
      tree['skills/' + name + '/SKILL.md'] = await readBoundedUtf8(skillMd);
    }
  }

  // Discover existing regular scripts under <client>/scripts/ and <client>/skills/<name>/scripts/
  // so real installed Qoder scripts do not false-positive as danglingScripts.
  const existingRel = new Set();
  const discoveredEntries = [];
  const SCRIPT_EXT_RE = /\.(?:py|cjs|mjs|js|ps1)$/i;

  const topScriptsDir = safePath(path.join(resolvedClient, 'scripts'), false);
  if (fs.existsSync(topScriptsDir)) {
    if (!fs.lstatSync(topScriptsDir).isDirectory()) fail('Expected directory: ' + topScriptsDir);
    const entries = (await fsp.readdir(topScriptsDir)).filter(n => !n.startsWith('.') && SCRIPT_EXT_RE.test(n)).sort().slice(0, 256);
    for (const name of entries) {
      const fp = safePath(path.join(topScriptsDir, name), false);
      if (fs.existsSync(fp) && fs.lstatSync(fp).isFile()) {
        const rel = 'scripts/' + name;
        existingRel.add(rel);
        discoveredEntries.push({ rel, base: name });
      }
    }
  }

  for (const skillName of scannedSkills) {
    const skillScriptsDir = safePath(path.join(resolvedClient, 'skills', skillName, 'scripts'), false);
    if (!fs.existsSync(skillScriptsDir)) continue;
    if (!fs.lstatSync(skillScriptsDir).isDirectory()) fail('Expected directory: ' + skillScriptsDir);
    const entries = (await fsp.readdir(skillScriptsDir)).filter(n => !n.startsWith('.') && SCRIPT_EXT_RE.test(n)).sort().slice(0, 64);
    for (const file of entries) {
      const fp = safePath(path.join(skillScriptsDir, file), false);
      if (fs.existsSync(fp) && fs.lstatSync(fp).isFile()) {
        const rel = `skills/${skillName}/scripts/${file}`;
        existingRel.add(rel);
        discoveredEntries.push({ rel, base: file });
      }
    }
  }

  const reservedSet = new Set();
  const addReserved = item => {
    if (typeof item === 'string' && item.length > 0 && item.length <= 200 && reservedSet.size < 64) {
      reservedSet.add(item);
    }
  };
  const scriptCallRx = /(?:python3?|node)\s+(?:\.\/)?((?:skills\/[a-z0-9_-]+\/)?scripts\/[A-Za-z0-9_.-]+\.(?:py|cjs|mjs|js))/g;
  for (const [rel, content] of Object.entries(tree)) {
    const skillMatch = /^skills\/([a-z0-9][a-z0-9_-]*)\/SKILL\.md$/.exec(rel);
    if (!skillMatch && rel !== 'AGENTS.md') continue;
    scriptCallRx.lastIndex = 0;
    let m;
    while ((m = scriptCallRx.exec(content)) !== null) {
      const ref = m[1];
      if (existingRel.has(ref)) {
        addReserved(ref);
      } else if (skillMatch && ref.startsWith('scripts/') && existingRel.has(`skills/${skillMatch[1]}/${ref}`)) {
        addReserved(ref);
      }
    }
  }
  for (const item of discoveredEntries) {
    addReserved(item.rel);
    addReserved(item.base);
  }

  const surfaceSpec = {
    ...QODER_SURFACE_SPEC,
    ...(reservedSet.size > 0 ? { reservedScripts: [...reservedSet] } : {}),
  };

  const result = harness.auditSurface({ version: 1, surface: surfaceSpec, tree });
  return {
    ...result,
    warnings: [...result.warnings, ...extraWarnings],
    clientRoot: resolvedClient,
    snapshot: { files: Object.keys(tree).length, truncated },
  };
}

function inferComponent(record, opId) {
  const text = `${record.topic || ''} ${record.summary || ''}`.toLowerCase();
  if (/hook|门禁|拦截|guard|gate/.test(text)) return 'hook-plugin';
  if (/脚本|script|\.(?:cjs|mjs|js|py|ps1)\b/.test(text)) return 'script';
  if (/子代理|subagent|sub_agent/.test(text)) return 'subagent';
  if (/mcp|tool-guidance|工具/.test(text)) return 'tool-guidance';
  if (/记忆|memory/.test(text)) return 'memory';
  if (/安全红线|guardrail/.test(text)) return 'guardrails';
  if (/agents\.md|always-on|常驻规则/.test(text)) return 'always-on-rules';
  if (opId && record.trial && Array.isArray(record.trial.candidates)) {
    const cand = record.trial.candidates.find(c => c && c.id === opId);
    if (cand && cand.kind === 'general') return 'always-on-rules';
  }
  return 'skill';
}

async function doLibraryIndex(root, opts, harness) {
  safePath(root, false);
  const scopeFilter = opts.scope || 'all';
  const domainFilter = opts.domain || 'all';
  const currentTaskLabel = opts.currentTask ? probeLabel(opts.currentTask) : undefined;

  const allRecords = await listRecords(root);
  allRecords.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '') || (a.id || '').localeCompare(b.id || ''));

  const scopeMatches = record => {
    if (scopeFilter === 'all') return true;
    return record.scope === scopeFilter || (record.scope && probeLabel(record.scope) === probeLabel(scopeFilter));
  };
  const domainMatches = record => {
    if (domainFilter === 'all') return true;
    return record.topic === domainFilter || (record.topic && probeLabel(record.topic) === probeLabel(domainFilter));
  };

  // True prefix-causal timeline cutoff on full chronological allRecords BEFORE
  // scope/domain filtering and BEFORE collecting retractions, so neither future
  // tasks after an out-of-domain currentTask nor future retractions leak backward.
  let timelineRecords = allRecords;
  const excludedByTimeline = new Set();
  let hasTimelineCutoff = false;
  if (currentTaskLabel) {
    const cutIdx = allRecords.findIndex(r => r && r.evidence?.task_id && probeLabel(r.evidence.task_id) === currentTaskLabel);
    if (cutIdx >= 0) {
      hasTimelineCutoff = true;
      timelineRecords = allRecords.slice(0, cutIdx);
      for (let i = cutIdx; i < allRecords.length; i++) {
        const r = allRecords[i];
        if (r && typeof r === 'object' && r.topic && r.scope && scopeMatches(r) && domainMatches(r) && r.evidence?.task_id) {
          excludedByTimeline.add(probeLabel(r.evidence.task_id));
        }
      }
    }
  }

  const matching = timelineRecords.filter(r => r && typeof r === 'object' && r.topic && r.scope && scopeMatches(r) && domainMatches(r));

  const retractedByRecordId = new Map();
  const retractedTopicScopes = new Map();
  for (const r of matching) {
    if (r.type !== 'rejection' || r.explicit !== true || r.evidence?.source !== 'user') continue;
    if (typeof r.retract === 'string' && r.retract.trim()) {
      retractedByRecordId.set(r.retract, r.id);
    } else {
      const key = JSON.stringify([probeLabel(r.topic), probeLabel(r.scope)]);
      retractedTopicScopes.set(key, r.id);
    }
  }

  const nowMs = Date.now();
  const suspendedRaw = [];
  const activeRaw = [];

  for (const r of matching) {
    if (r.type === 'rejection') continue;
    if (r.verified !== true || r.evidence?.source !== 'local-validation' || !['observation', 'correction'].includes(r.type)) {
      continue;
    }
    const at = Date.parse(r.created_at);
    if (!Number.isFinite(at) || at > nowMs) continue;
    const taskLabel = probeLabel(r.evidence.task_id);
    const topicScopeKey = JSON.stringify([probeLabel(r.topic), probeLabel(r.scope)]);
    const retractorId = retractedByRecordId.get(r.id) || retractedTopicScopes.get(topicScopeKey) || null;
    const cueText = String(r.topic).trim().slice(0, 400);
    const lessonText = String(r.summary).trim().slice(0, 500);

    if (Object.hasOwn(r, 'trial')) {
      const result = verifyTrialRecord(r);
      const suiteLabel = probeLabel(r.trial.baseline.suite);
      for (const obs of result.observations) {
        if (obs.outcome !== 'regressed') continue;
        const opKey = probeLabel(`${probeLabel(r.scope)}.${probeLabel(r.topic)}.${probeLabel(obs.id)}`);
        suspendedRaw.push({
          id: opKey,
          task: taskLabel,
          adoptedLabel: probeLabel(obs.id),
          component: inferComponent(r, obs.id),
          cue: cueText,
          lesson: lessonText,
          evidence: `local-validation trial suite=${suiteLabel} run=${probeLabel(obs.evidence)}`,
          confidence: 'low',
          outcome: 'regressed',
        });
      }
      if (r.selected) {
        const obs = result.observations.find(o => o.id === r.selected && o.outcome === 'supported');
        if (obs) {
          const opKey = probeLabel(`${probeLabel(r.scope)}.${probeLabel(r.topic)}.${probeLabel(r.selected)}`);
          const entry = {
            id: opKey,
            task: taskLabel,
            adoptedLabel: probeLabel(r.selected),
            component: inferComponent(r, r.selected),
            cue: cueText,
            lesson: lessonText,
            evidence: `local-validation trial suite=${suiteLabel} run=${probeLabel(obs.evidence)}`,
            confidence: retractorId ? 'low' : 'high',
            outcome: retractorId ? 'retracted' : 'supported',
            ...(retractorId ? { retractedBy: probeLabel(retractorId) } : {}),
          };
          (retractorId ? suspendedRaw : activeRaw).push(entry);
        }
      }
    } else {
      if (r.duplicate_of) continue;
      const entry = {
        id: probeLabel(r.id),
        task: taskLabel,
        adoptedLabel: probeLabel(`${r.type}-${String(r.id || '').slice(0, 8)}`),
        component: inferComponent(r, null),
        cue: cueText,
        lesson: lessonText,
        evidence: `local-validation record=${probeLabel(r.id)} task=${taskLabel}`,
        confidence: retractorId ? 'low' : 'medium',
        outcome: retractorId ? 'retracted' : 'supported',
        ...(retractorId ? { retractedBy: probeLabel(retractorId) } : {}),
      };
      (retractorId ? suspendedRaw : activeRaw).push(entry);
    }
  }

  const maxEntries = 128;
  const keptSuspended = suspendedRaw.slice(-maxEntries);
  const activeBudget = Math.max(0, maxEntries - keptSuspended.length);
  const keptActive = activeBudget > 0 ? activeRaw.slice(-activeBudget) : [];
  const entries = [...keptSuspended, ...keptActive];

  let precedingTasks;
  if (hasTimelineCutoff) {
    const prev = new Set();
    for (const e of entries) {
      if (e.task !== currentTaskLabel) prev.add(e.task);
    }
    precedingTasks = [...prev].slice(-256);
  }

  const input = {
    version: 1,
    domain: probeLabel(domainFilter),
    entries,
    ...(currentTaskLabel ? { currentTask: currentTaskLabel } : {}),
    ...(precedingTasks !== undefined ? { precedingTasks } : {}),
  };
  const result = harness.buildLibraryIndex(input);
  const excludedFutureTasks = [...new Set([...result.excludedFutureTasks, ...excludedByTimeline])].sort();
  return { ...result, excludedFutureTasks, root: path.resolve(root), scope: scopeFilter };
}

async function main() {
  const args = process.argv.slice(2);
  let root = DEFAULT_ROOT;
  let rootExplicit = false;
  let command = null;
  let inputFile = null;
  let changeId = null;
  let validation = null;
  let apply = false;
  let userRequested = false;
  let clientMode = false;
  let scopeFilter = null;
  let domainFilter = null;
  let currentTask = null;

  const KNOWN_FLAGS = new Set([
    '--root', '--input', '--id', '--validation', '--apply', '--user-requested',
    '--client', '--scope', '--domain', '--current-task',
  ]);

  function takeValue(flag, idx) {
    if (idx + 1 >= args.length || !args[idx + 1] || (flag !== '--validation' && KNOWN_FLAGS.has(args[idx + 1]))) {
      fail(flag + ' requires a value');
    }
    return args[idx + 1];
  }

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root') { root = takeValue('--root', i++); rootExplicit = true; }
    else if (args[i] === '--input') { inputFile = takeValue('--input', i++); }
    else if (args[i] === '--id') { changeId = takeValue('--id', i++); }
    else if (args[i] === '--validation') { validation = takeValue('--validation', i++); }
    else if (args[i] === '--apply') { apply = true; }
    else if (args[i] === '--user-requested') { userRequested = true; }
    else if (args[i] === '--client') { clientMode = true; }
    else if (args[i] === '--scope') { scopeFilter = takeValue('--scope', i++); }
    else if (args[i] === '--domain') { domainFilter = takeValue('--domain', i++); }
    else if (args[i] === '--current-task') { currentTask = takeValue('--current-task', i++); }
    else if (!command) { command = args[i]; }
    else { fail('Unknown argument: ' + args[i]); }
  }
  if (!command) {
    fail('Command required: compare|reflect|blind-select|recursion|surface-audit|library-index|status|pause|resume|record|checkpoint|commit|rollback');
  }

  if (command === 'compare') {
    if (args.length !== 1 && !(args.length === 3 && root && (args[0] === '--root' || args[1] === '--root'))) {
      fail('Usage: evolution.js compare [--root directory] < trial.json');
    }
    safePath(root, false);
    if (!(await isEnabled(root))) fail('Self-evolution paused');
    await runCli(async trial => {
      const result = compareWithRecords(trial, await listRecords(root));
      if (!(await isEnabled(root))) throw new TypeError('self-evolution-paused');
      return result;
    });
    return process.exitCode || 0;
  }

  if (command === 'reflect' || command === 'blind-select' || command === 'recursion') {
    if (inputFile || changeId || validation || apply || userRequested || clientMode || scopeFilter || domainFilter || currentTask) {
      fail(`Usage: evolution.js ${command} [--root directory] < input.json`);
    }
    safePath(root, false);
    const requiresEnabled = command === 'reflect' || command === 'recursion';
    if (requiresEnabled && !(await isEnabled(root))) fail('Self-evolution paused');
    const harness = loadHarnessEvolve();
    const payload = await readStdinJson(32768, harness.parseInput);
    const result = command === 'reflect'
      ? harness.reflectTrial(payload)
      : command === 'blind-select'
        ? harness.blindSelect(payload)
        : harness.evaluateRecursion(payload);
    if (requiresEnabled && !(await isEnabled(root))) fail('Self-evolution paused');
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (command === 'surface-audit') {
    if (inputFile || changeId || validation || apply || userRequested || scopeFilter || domainFilter || currentTask) {
      fail('Usage: evolution.js surface-audit [--client] [--root directory]');
    }
    safePath(root, false);
    const harness = loadHarnessEvolve();
    let result;
    if (clientMode) {
      let clientDir = CLIENT_ROOT;
      if (rootExplicit) {
        const resolvedRoot = safePath(root, false);
        clientDir = path.basename(resolvedRoot).toLowerCase() === 'evolution'
          ? path.dirname(resolvedRoot)
          : resolvedRoot;
      }
      result = await doClientSurfaceAudit(clientDir, harness);
    } else {
      const payload = await readStdinJson(65536, harness.parseInput);
      result = harness.auditSurface(payload);
    }
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (command === 'library-index') {
    if (inputFile || changeId || validation || apply || userRequested || clientMode) {
      fail('Usage: evolution.js library-index [--root directory] [--scope s|all] [--domain d] [--current-task t]');
    }
    const harness = loadHarnessEvolve();
    const result = await doLibraryIndex(root, { scope: scopeFilter || 'all', domain: domainFilter || 'all', currentTask }, harness);
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  if (clientMode || scopeFilter || domainFilter || currentTask) {
    fail('Read-only Harness2 flags are not valid for command: ' + command);
  }

  // Ensure directories exist
  for (const d of [root, path.join(root, 'records'), path.join(root, 'changes')]) {
    await fsp.mkdir(d, { recursive: true });
  }

  const lockPath = await acquireLock(root);
  try {
    let result;
    if (command === 'status') {
      result = await doStatus(root);
    } else if (command === 'pause' || command === 'resume') {
      result = { enabled: command === 'resume', updated_at: now() };
      await writeJSON(path.join(root, 'control.json'), result);
    } else if (command === 'rollback') {
      if (!changeId) fail('--id required for rollback');
      result = await doRollback(root, changeId, apply);
    } else {
      if (!(await isEnabled(root)) && !userRequested) {
        fail('Self-evolution paused; status and rollback remain available');
      }
      if (command === 'record') {
        if (!inputFile) fail('--input required for record');
        result = await doRecord(root, await inputJSON(inputFile), userRequested);
      } else if (command === 'checkpoint') {
        if (!inputFile) fail('--input required for checkpoint');
        result = await doCheckpoint(root, await inputJSON(inputFile), userRequested);
      } else if (command === 'commit') {
        if (!changeId) fail('--id required for commit');
        if (!validation) fail('--validation required for commit');
        result = await doCommit(root, changeId, validation, userRequested);
      } else {
        fail('Unknown command: ' + command);
      }
    }
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (e) {
    if (e instanceof SyntaxError) {
      process.stderr.write(JSON.stringify({ error: 'invalid-input' }) + '\n');
      return 2;
    }
    if (e.exitCode === 2 || e.message) {
      process.stderr.write(JSON.stringify({ error: e.message }) + '\n');
      return 2;
    }
    throw e;
  } finally {
    releaseLock(lockPath);
  }
}

main().then(code => { process.exitCode = code; }).catch(e => {
  const message = e instanceof SyntaxError ? 'invalid-input' : (e && e.message ? e.message : 'invalid-input');
  process.stderr.write(JSON.stringify({ error: message }) + '\n');
  process.exit(2);
});
