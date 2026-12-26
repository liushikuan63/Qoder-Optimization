#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { createHash } = require('node:crypto');
const gov = require('./context-governor.cjs');

const DEFAULT_DATA_DIR = gov.DEFAULT_DATA_DIR;
const COOLDOWN_TURNS = 8;
const SOFT_RATIO = 0.65;
const PRESSURE_RATIO = 0.75;
const EMERGENCY_RATIO = 0.88;
const SENTINEL_BYTES = 64;
const SCAN_CHUNK_BYTES = 64 * 1024;

function dataDir() {
  return path.resolve(process.env.CONTEXT_GOVERNOR_DATA || DEFAULT_DATA_DIR);
}

function safeSession(sessionId) {
  return String(sessionId || 'unknown-session').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
}

function stateFile(sessionId) {
  return path.join(dataDir(), 'hook-state', safeSession(sessionId) + '.json');
}

function readState(sessionId) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8'));
  } catch (err) {
    return {};
  }
}

function writeState(sessionId, state) {
  const file = stateFile(sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function logError(sessionId, error) {
  try {
    const dir = path.join(dataDir(), 'hook-state');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'errors.log'), JSON.stringify({
      at: new Date().toISOString(),
      sessionId: sessionId || null,
      error: error && error.message ? error.message : String(error),
    }) + '\n', 'utf8');
  } catch (err) {
    // fail-open: diagnostics must never break the hook
  }
}

function emit(eventName, additionalContext) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: eventName, additionalContext },
  }) + '\n');
}

function normalizeEventName(event) {
  const raw = event.hook_event_name || event.hookEventName || event.event || '';
  return String(raw);
}

function sessionIdOf(event) {
  return event.session_id || event.sessionId || 'unknown-session';
}

function transcriptOf(event) {
  return event.transcript_path || event.transcriptPath || null;
}

function injectEnabled() {
  const raw = process.env.CONTEXT_GOVERNOR_INJECT;
  if (raw === '1') return true;
  if (raw === '0') return false;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dataDir(), 'config.json'), 'utf8'));
    return Boolean(cfg) && cfg.inject === true;
  } catch (err) {
    return false;
  }
}

function sentinelAt(fd, position, length) {
  if (position <= 0) return '';
  const start = Math.max(0, position - length);
  const buf = Buffer.alloc(position - start);
  const read = fs.readSync(fd, buf, 0, buf.length, start);
  if (read !== buf.length) throw new Error('transcript changed during read');
  // The offset anchor can contain a user's message. Never persist its reversible bytes.
  return createHash('sha256').update(buf).digest('hex');
}

function scanUsages(fd, start, end) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let lastUsage = null;
  let parts = [];
  let nextOffset = start;
  let pos = start;
  while (pos < end) {
    const len = Math.min(SCAN_CHUNK_BYTES, end - pos);
    const buf = Buffer.alloc(len);
    const read = fs.readSync(fd, buf, 0, len, pos);
    if (!read) throw new Error('transcript changed during read');
    const chunk = buf.subarray(0, read);
    let lineStart = 0;
    let nl;
    while ((nl = chunk.indexOf(0x0a, lineStart)) !== -1) {
      const piece = chunk.subarray(lineStart, nl);
      const raw = parts.length ? Buffer.concat([...parts, piece]) : piece;
      parts = [];
      lineStart = nl + 1;
      nextOffset = pos + lineStart;
      let obj;
      try { obj = JSON.parse(decoder.decode(raw)); }
      catch { continue; }
      const usage = gov.extractUsage(obj, obj?.message);
      if (usage) {
        const { inputTokens, ratio, window } = usage;
        lastUsage = { inputTokens, ratio, window };
      }
    }
    if (lineStart < read) parts.push(chunk.subarray(lineStart));
    pos += read;
  }
  return { lastUsage, nextOffset };
}

function snapshotFor(event, state) {
  const transcript = transcriptOf(event);
  if (!transcript) return null;
  const abs = path.resolve(transcript);
  let fd;
  try {
    fd = fs.openSync(abs, 'r');
  } catch {
    return null;
  }
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    if (!stat.isFile()) return null;
    const size = Number(stat.size);
    const fileId = String(stat.dev) + ':' + stat.ino;
    const mtime = String(stat.mtimeNs);
    const cache = state.snapshotCache;
    // A rewrite can change the usage record while leaving the final line identical.
    const incremental = cache?.path === abs && cache.fileId === fileId
      && Number.isSafeInteger(cache.offset) && cache.offset > 0 && cache.offset <= cache.size
      && (size > cache.size || (size === cache.size && mtime === cache.mtime))
      && sentinelAt(fd, cache.offset, SENTINEL_BYTES) === cache.sentinel;
    const offset = incremental ? cache.offset : 0;
    const scanned = scanUsages(fd, offset, size);
    const lastUsage = scanned.lastUsage ?? (incremental ? cache.lastUsage : null);
    const metrics = gov.usageMetrics(lastUsage);
    const sentinel = sentinelAt(fd, scanned.nextOffset, SENTINEL_BYTES);
    const after = fs.fstatSync(fd, { bigint: true });
    if (after.size !== stat.size || after.mtimeNs !== stat.mtimeNs) return null;
    state.snapshotCache = {
      path: abs,
      fileId,
      mtime,
      size,
      offset: scanned.nextOffset,
      sentinel,
      lastUsage,
      usageBasis: metrics.usageBasis,
      updatedAt: new Date().toISOString(),
    };
    state.lastScanBytes = size - offset;
    state.lastScanFull = !incremental;
    return metrics;
  } finally {
    fs.closeSync(fd);
  }
}

function pointerText() {
  // 指针必须指向随包兄弟脚本：写死某台机器的工具目录会让其他机器的恢复指引指向不存在的文件。
  const continuity = path.join(__dirname, 'continuity.cjs').split(path.sep).join('/');
  return `[context-governor] 压缩已发生：仅恢复指针，不申报输入减量，也没有 fold 句柄。先核对当前请求/授权；需要原文时用 continuity 档案检索（node "${continuity}" search --cwd <目录> --session <会话> --query "<关键词>"），或直接读取原始 transcript；未核对前不要把摘要当事实。`;
}

function injectText(ratio, level) {
  const percent = Math.round(ratio * 100);
  const levelLabel = level >= 3 ? 'emergency' : level >= 2 ? 'pressure' : 'soft';
  return `[context-governor] 上下文使用率约 ${percent}%（${levelLabel}）。先核对下一步信息缺口；复用已读证据/句柄，不自动折叠、不扩权。`;
}

function decideUserPrompt(event) {
  if (!injectEnabled()) return { status: 'disabled' };
  const sessionId = sessionIdOf(event);
  const state = readState(sessionId);
  state.turnsSinceInject = Number.isFinite(state.turnsSinceInject) ? state.turnsSinceInject + 1 : 1;
  const snapshot = snapshotFor(event, state);
  state.usageBasis = snapshot?.usageBasis ?? 'unknown';
  if (!snapshot || snapshot.U === null || snapshot.U < SOFT_RATIO) {
    writeState(sessionId, state);
    return { status: 'below-threshold' };
  }
  const level = snapshot.U >= EMERGENCY_RATIO ? 3 : snapshot.U >= PRESSURE_RATIO ? 2 : 1;
  const lastLevel = Number.isFinite(state.lastInjectLevel) ? state.lastInjectLevel : 0;
  if (lastLevel > 0 && level <= lastLevel && state.turnsSinceInject < COOLDOWN_TURNS) {
    writeState(sessionId, state);
    return { status: 'cooldown' };
  }
  state.lastInjectLevel = level;
  state.turnsSinceInject = 0;
  state.lastInjectAt = new Date().toISOString();
  writeState(sessionId, state);
  return { status: 'inject', text: injectText(snapshot.U, level), level, ratio: snapshot.U };
}

function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help')) {
    process.stdout.write('context-governor-hook: reads one hook event from stdin and exits 0.\n' +
      'Events: PreCompact, PostCompact, SessionStart, UserPromptSubmit.\n' +
      'Default: zero injection. Enable with CONTEXT_GOVERNOR_INJECT=1 (or 0 to force off) or {"inject":true} in <data-dir>/config.json; env wins.\n');
    return 0;
  }
  let event = {};
  let sessionId = 'unknown-session';
  try {
    const raw = fs.readFileSync(0, 'utf8');
    event = raw.trim() ? JSON.parse(raw) : {};
    sessionId = sessionIdOf(event);
    const name = normalizeEventName(event);
    if (name === 'PreCompact') {
      const state = readState(sessionId);
      const snapshot = snapshotFor(event, state);
      state.lastPreCompactAt = new Date().toISOString();
      state.lastKnownInputTokens = snapshot ? snapshot.P : null;
      state.lastKnownRatio = snapshot ? snapshot.U : null;
      state.usageBasis = snapshot?.usageBasis ?? 'unknown';
      writeState(sessionId, state);
      return 0;
    }
    if (name === 'PostCompact') {
      const state = readState(sessionId);
      state.pendingRestore = true;
      state.pendingAt = new Date().toISOString();
      writeState(sessionId, state);
      return 0;
    }
    if (name === 'SessionStart') {
      const state = readState(sessionId);
      if (state.pendingRestore) {
        state.pendingRestore = false;
        state.pendingAt = null;
        state.lastRestoreAt = new Date().toISOString();
        writeState(sessionId, state);
        emit('SessionStart', pointerText());
      }
      return 0;
    }
    if (name === 'UserPromptSubmit') {
      const decision = decideUserPrompt(event);
      if (decision.status === 'inject') emit('UserPromptSubmit', decision.text);
      return 0;
    }
    return 0;
  } catch (err) {
    logError(sessionId, err);
    return 0;
  }
}

module.exports = {
  COOLDOWN_TURNS,
  SOFT_RATIO,
  PRESSURE_RATIO,
  EMERGENCY_RATIO,
  pointerText,
  injectText,
  decideUserPrompt,
  main,
};

if (require.main === module) {
  process.exit(main());
}
