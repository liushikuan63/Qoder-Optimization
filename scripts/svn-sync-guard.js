#!/usr/bin/env node
'use strict';
// PreToolUse + PostToolUse: SVN 同步守卫（2026-12-17 用户要求强化「提交/部署/修改前先拉取远端」）。
//
// 规则：修改 SVN 工作副本文件、部署、svn commit 之前，必须先检查远端是否有更新
// （`svn status -u`）；有更新要先 `svn update` 合并（有冲突先解决）后再动手。
//
// 判定：
//   - PostToolUse（Bash）：从 `svn status -u` / `svn update` 的输出更新 state
//       status -u 无 `*` 行 → clean；有 `*` 行 → pendingRemote（必须先 update）
//       update 成功 → clean；有冲突 / svn: E 报错 → pendingRemote
//   - PreToolUse：
//       Edit/Write/MultiEdit 目标在 SVN 工作副本内 → 需 clean（本会话已确认无远端更新）
//       Bash 里 svn commit/ci → 需 clean 且 cleanAt > 上次 commit 时间（每次提交前都重新检查）
//       Bash 里部署类命令（deploy / scp / rsync / sftp / ssh 写操作）→ 同 commit 条件
//   - 显式跳过：Bash 命令前加 `SVN_SYNC_GUARD_OK=1`（会记台账）
//   - 关闭：<客户端根>/svn-sync-guard.json 写 {"disabled":true}
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');

const CLIENT_ROOT = clientRoot();
const STATE_DIR = process.env.SVN_SYNC_GUARD_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'svn-sync-guard');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const CONFIG = process.env.SVN_SYNC_GUARD_CONFIG || path.join(CLIENT_ROOT, 'svn-sync-guard.json');
const LEDGER = path.join(STATE_DIR, 'decisions.log');
const MAX_TEXT = 200000;

let input = {};
try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }
try { if (JSON.parse(fs.readFileSync(CONFIG, 'utf8')).disabled === true) process.exit(0); } catch {}

const event = String(input.hook_event_name || input.hookEventName || '');
const tool = String(input.tool_name || input.toolName || input.tool || '');
const ti = input.tool_input || input.toolInput || {};
const sess = String(input.session_id || input.sessionId || 'nosess').slice(0, 64);
const rawCwd = input.cwd || input.workdir || input.working_directory || input.dir_path || '';
const cwd = rawCwd ? path.resolve(String(rawCwd)) : process.cwd();

function ledger(row) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.appendFileSync(LEDGER, new Date().toISOString() + '|' + row + '\n'); } catch {}
}
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {}; } catch { return {}; }
}
function saveState(s) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s)); } catch {}
}
function wcKey(wc) {
  return path.resolve(wc).replace(/\\/g, '/').toLowerCase();
}
function getSlot(st, sessKey, wc) {
  const s = st[sessKey] || (st[sessKey] = {});
  const k = wcKey(wc);
  return s[k] || (s[k] = { cleanAt: 0, pendingRemote: false, lastCommitAt: 0, updatedAt: 0 });
}

function findSvnWc(p) {
  try {
    let cur = path.resolve(p);
    for (let i = 0; i < 64; i++) {
      if (fs.existsSync(path.join(cur, '.svn'))) return cur;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  } catch {}
  return null;
}

function cdTargets(cmd) {
  const out = [];
  const re = /\bcd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g;
  let m;
  while ((m = re.exec(cmd))) {
    const t = m[1] || m[2] || m[3];
    if (t && t !== '-' && !t.startsWith('$')) out.push(t);
  }
  return out;
}

function findWcForBash(cmd) {
  const cands = [cwd];
  for (const t of cdTargets(cmd)) {
    try { cands.push(path.resolve(cwd, t)); } catch {}
  }
  for (const c of cands) {
    const w = findSvnWc(c);
    if (w) return w;
  }
  const re = /[A-Za-z]:[\\/][^\s"'`;&|)]+/g;
  let m;
  while ((m = re.exec(cmd))) {
    const w = findSvnWc(m[0]);
    if (w) return w;
  }
  return null;
}

function isSvnUpdate(cmd) { return /\bsvn\b[^|;&\n]*\s(update|up)\b/i.test(cmd); }
function isSvnStatusU(cmd) { return /\bsvn\b[^|;&\n]*\s(st|status)\b[^|;&\n]*(\s-u\b|\s--show-updates\b)/i.test(cmd); }
function isSvnCommit(cmd) { return /\bsvn\b[^|;&\n]*\s(commit|ci)\b/i.test(cmd); }
function isDeploy(cmd) {
  if (/\bdeploy\b/i.test(cmd)) return true;
  if (/\b(scp|rsync|sftp)\b/i.test(cmd)) return true;
  if (/\bssh\b[^\n]*\b(systemctl\s+(restart|start|stop|reload)|unzip|chmod|chown|docker\s+(cp|run|restart)|mv\s|cp\s|rm\s|tar\s+-?[a-zA-Z]*x)/i.test(cmd)) return true;
  return false;
}

function collectStrings(v, out, depth) {
  if (depth > 6 || out.length > 2000) return;
  if (typeof v === 'string') { out.push(v); return; }
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) collectStrings(v[k], out, depth + 1);
  }
}
function responseText(p) {
  const raw = p.tool_response !== undefined ? p.tool_response
    : p.toolResponse !== undefined ? p.toolResponse
      : p.tool_result !== undefined ? p.tool_result
        : p.toolResult !== undefined ? p.toolResult
          : p.tool_output !== undefined ? p.tool_output
            : p.result !== undefined ? p.result : '';
  if (typeof raw === 'string') return raw.slice(0, MAX_TEXT);
  const out = [];
  collectStrings(raw, out, 0);
  return out.join('\n').slice(0, MAX_TEXT);
}

function handlePost() {
  if (!/bash|shell/i.test(tool)) return;
  const cmd = String(ti.command || '');
  const wc = findWcForBash(cmd);
  if (!wc) return;
  const text = responseText(input);
  if (!text) return;
  const st = loadState();
  const slot = getSlot(st, sess, wc);
  let changed = false;
  if (isSvnUpdate(cmd)) {
    const failed = /svn:\s*E\d+|Summary of conflicts:|^[ \t]*C[ \t]+\S/m.test(text);
    if (!failed && /(Updated to revision|Update to revision|At revision|Completed At revision)/i.test(text)) {
      slot.cleanAt = Date.now();
      slot.pendingRemote = false;
      slot.updatedAt = Date.now();
      changed = true;
      ledger('post|update-clean|' + wcKey(wc) + '|' + sess.slice(0, 8));
    } else {
      slot.pendingRemote = true;
      slot.cleanAt = 0;
      changed = true;
      ledger('post|update-fail-or-conflict|' + wcKey(wc) + '|' + sess.slice(0, 8));
    }
  } else if (isSvnStatusU(cmd)) {
    if (/svn:\s*E\d+/.test(text) || !/Status against revision:/.test(text)) return;
    const has = /^[ \t]*\*[ \t]+\d+/m.test(text);
    if (has) {
      slot.pendingRemote = true;
      slot.cleanAt = 0;
      changed = true;
      ledger('post|status-u-has-remote|' + wcKey(wc) + '|' + sess.slice(0, 8));
    } else {
      slot.cleanAt = Date.now();
      slot.pendingRemote = false;
      slot.updatedAt = Date.now();
      changed = true;
      ledger('post|status-u-clean|' + wcKey(wc) + '|' + sess.slice(0, 8));
    }
  }
  if (changed) saveState(st);
}

function deny(reason) {
  ledger('pre|deny|' + reason.slice(0, 80));
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason,
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }) + '\n');
  process.exit(0);
}

const REASON_PENDING = '[svn-sync-guard] 远端有更新尚未合并（上次 `svn status -u` 显示落后）。请先 `svn update` 拉取并解决冲突，再继续。';
const REASON_NOCHECK = '[svn-sync-guard] 提交/部署前必须先检查远端是否有更新：本会话还没有在该工作副本执行过 `svn status -u`（或上次提交后尚未重新检查）。请先 `svn status -u`；若显示有远端更新（`*` 行）先 `svn update` 合并处理冲突后再提交/部署。（确需跳过：命令前加 `SVN_SYNC_GUARD_OK=1`）';
const REASON_EDIT_PENDING = '[svn-sync-guard] 远端有更新尚未合并（上次 `svn status -u` 显示落后）。请先 `svn update` 合并并解决冲突，再修改该 SVN 工作副本的文件。';
const REASON_EDIT_NOCHECK = '[svn-sync-guard] 修改 SVN 工作副本文件前必须先检查远端是否有更新：请先执行 `svn status -u`；若显示有远端更新（`*` 行），先 `svn update` 合并处理冲突后再修改。';

function handlePre() {
  if (/^(Edit|Write|MultiEdit)$/i.test(tool)) {
    const fp = ti.file_path || ti.filePath || ti.path || '';
    if (!fp) return;
    const abs = path.resolve(cwd, String(fp));
    const wc = findSvnWc(path.dirname(abs));
    if (!wc) return;
    const slot = getSlot(loadState(), sess, wc);
    if (slot.pendingRemote) deny(REASON_EDIT_PENDING);
    if (!slot.cleanAt) deny(REASON_EDIT_NOCHECK);
    return;
  }
  if (!/bash|shell/i.test(tool)) return;
  const cmd = String(ti.command || '');
  if (/\bSVN_SYNC_GUARD_OK=1\b/.test(cmd)) { ledger('pre|bypass|' + sess.slice(0, 8)); return; }
  const commit = isSvnCommit(cmd);
  const deploy = !commit && isDeploy(cmd);
  if (!commit && !deploy) return;
  const wc = findWcForBash(cmd);
  if (!wc) return;
  const st = loadState();
  const slot = getSlot(st, sess, wc);
  const fresh = slot.cleanAt && slot.cleanAt > (slot.lastCommitAt || 0) && !slot.pendingRemote;
  if (fresh) {
    if (commit) {
      slot.lastCommitAt = Date.now();
      saveState(st);
      ledger('pre|allow-commit|' + wcKey(wc) + '|' + sess.slice(0, 8));
    } else {
      ledger('pre|allow-deploy|' + wcKey(wc) + '|' + sess.slice(0, 8));
    }
    return;
  }
  if (slot.pendingRemote) deny(REASON_PENDING);
  deny(REASON_NOCHECK);
}

if (/post/i.test(event)) handlePost();
else handlePre();
process.exit(0);
