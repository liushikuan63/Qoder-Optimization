#!/usr/bin/env node
'use strict';
// PreToolUse 守卫：记忆文件（~/.qoder/memory、~/.qoder/projects/*/memory）写入前做内容风险扫描。
// 判据与 continuity 共用 memory-risk.cjs；本文件只负责识别目标路径、决定 ask/deny/warn 并记账。
// 不处理其它路径与 Read/Bash：噪声会让人关掉守卫，保护要留在真正会回注上下文的那一格。
//
// 配置：<客户端根>/memory-risk-guard.json
//   {"disabled":true} 关闭；high/medium/secret 可配 ask|deny|warn（默认 secret=deny、high=ask、medium=warn）；
//   allowPaths:[] 豁免前缀；denyTerms/warnTerms:[] 自定义词表；maxScanBytes:2097152。
// 台账：<客户端根>/tmp/memory-risk-guard/decisions.log 与 audit.jsonl（超 1MB 轮转）。
require('./hook-crash-guard.js').install('memory-risk-guard');
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');
const { scanMemoryText, sanitizeHidden, MAX_SCAN_BYTES } = require('./memory-risk.cjs');
const CLIENT_ROOT = clientRoot();

const CONFIG = path.join(CLIENT_ROOT, 'memory-risk-guard.json');
const STATE_DIR = process.env.MEMORY_RISK_GUARD_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'memory-risk-guard');
const LEDGER = path.join(STATE_DIR, 'decisions.log');
const AUDIT = path.join(STATE_DIR, 'audit.jsonl');
const AUDIT_LIMIT = 1024 * 1024;

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch {}
if (cfg.disabled === true) process.exit(0);

function ledger(row) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.appendFileSync(LEDGER, new Date().toISOString() + '|' + row + '\n'); } catch {}
}

function audit(entry) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    try { if (fs.statSync(AUDIT).size > AUDIT_LIMIT) fs.renameSync(AUDIT, AUDIT + '.1'); } catch {}
    fs.appendFileSync(AUDIT, JSON.stringify(entry) + '\n');
  } catch {}
}

function out(value) { process.stdout.write(JSON.stringify(value) + '\n'); }
function deny(reason) {
  out({ decision: 'block', reason, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
}
function ask(reason, input) {
  const hso = { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason };
  if (input) hso.updatedInput = input;
  out({ hookSpecificOutput: hso });
}
function allow(reason) {
  out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: reason } });
}

function inside(parent, candidate) {
  const root = path.resolve(parent), target = path.resolve(candidate);
  if (process.platform === 'win32') return target.toLowerCase().startsWith(root.toLowerCase() + path.sep);
  return target.startsWith(root + path.sep);
}

// 只认两个记忆根：<clientRoot>/memory 与 <clientRoot>/projects/<项目>/memory。
function isMemoryPath(file) {
  if (inside(path.join(CLIENT_ROOT, 'memory'), file)) return true;
  if (!inside(path.join(CLIENT_ROOT, 'projects'), file)) return false;
  const rel = path.relative(path.join(CLIENT_ROOT, 'projects'), path.resolve(file)).split(path.sep);
  return rel.length >= 3 && rel[1].toLowerCase() === 'memory';
}

function readCfg() {
  const mode = (value, fallback, allowed) => allowed.includes(String(value).toLowerCase()) ? String(value).toLowerCase() : fallback;
  return {
    high: mode(cfg.high, 'ask', ['ask', 'deny', 'warn']),
    medium: mode(cfg.medium, 'warn', ['ask', 'deny', 'warn']),
    secret: mode(cfg.secret, 'deny', ['ask', 'deny', 'warn']),
    allowPaths: Array.isArray(cfg.allowPaths) ? cfg.allowPaths.map(value => path.resolve(String(value))) : [],
    denyTerms: Array.isArray(cfg.denyTerms) ? cfg.denyTerms : [],
    warnTerms: Array.isArray(cfg.warnTerms) ? cfg.warnTerms : [],
    maxScanBytes: Number(cfg.maxScanBytes) > 0 ? Number(cfg.maxScanBytes) : MAX_SCAN_BYTES,
  };
}

function collectFields(tool, input) {
  if (tool === 'Write') return typeof input.content === 'string' ? [['content', input.content]] : [];
  if (tool === 'Edit') return typeof input.new_string === 'string' ? [['new_string', input.new_string]] : [];
  if (tool === 'MultiEdit' && Array.isArray(input.edits)) {
    return input.edits.map((edit, index) => typeof edit?.new_string === 'string' ? ['edits[' + index + '].new_string', edit.new_string] : null).filter(Boolean);
  }
  return [];
}

function sanitizedInput(tool, input, removals) {
  if (!removals) return null;
  const updated = { ...input };
  if (tool === 'Write' && typeof input.content === 'string') updated.content = sanitizeHidden(input.content).text;
  if (tool === 'Edit' && typeof input.new_string === 'string') updated.new_string = sanitizeHidden(input.new_string).text;
  if (tool === 'MultiEdit' && Array.isArray(input.edits)) {
    updated.edits = input.edits.map(edit => typeof edit?.new_string === 'string' ? { ...edit, new_string: sanitizeHidden(edit.new_string).text } : edit);
  }
  return updated;
}

function main() {
  const raw = fs.readFileSync(0, 'utf8');
  let payload = {};
  try { payload = JSON.parse(raw || '{}'); } catch { return; }
  const event = payload.hook_event_name || payload.hookEventName || '';
  if (event && event !== 'PreToolUse') return;
  const tool = payload.tool_name || payload.toolName || payload.tool || '';
  if (!['Write', 'Edit', 'MultiEdit'].includes(tool)) return;
  const input = payload.tool_input || payload.toolInput || payload.input || {};
  const file = input.file_path || input.filePath || input.path;
  if (!file) return;
  const target = path.resolve(String(file));
  const rc = readCfg();
  if (rc.allowPaths.some(prefix => inside(prefix, target))) return;
  if (!isMemoryPath(target)) return;

  const fields = collectFields(tool, input);
  if (!fields.length) return;
  const combined = fields.map(([, text]) => text.slice(0, rc.maxScanBytes)).join('\n');
  const result = scanMemoryText(combined, { denyTerms: rc.denyTerms, warnTerms: rc.warnTerms });
  if (!result.high.length && !result.medium.length) return;

  const highCategories = [...new Set(result.high.map(item => item.category))];
  const mediumCategories = [...new Set(result.medium.map(item => item.category))];
  const base = {
    at: new Date().toISOString(), tool, file: path.basename(target),
    high: highCategories, medium: mediumCategories,
  };

  if (result.high.some(item => item.category === 'SECRET')) {
    ledger('hit|SECRET|' + tool + '|' + path.basename(target));
    audit({ ...base, action: rc.secret });
    const reason = '[memory-risk-guard] 记忆文件含疑似真实凭据（' + highCategories.join(', ') + '）。凭据不入记忆：'
      + '先存 secret-vault，正文改用 {{vault:name}} 占位符后再重试。原值与命中片段不回显。';
    if (rc.secret === 'deny') { deny(reason); return; }
    if (rc.secret === 'ask') { ask(reason, null); return; }
    allow(reason); return;
  }

  if (result.high.length) {
    const hiddenOnly = highCategories.length === 1 && highCategories[0] === 'HIDDEN_TEXT';
    const removed = hiddenOnly ? sanitizeHidden(combined).removed : 0;
    const updated = hiddenOnly ? sanitizedInput(tool, input, removed) : null;
    const reason = '[memory-risk-guard] 记忆写入含高风险内容（' + highCategories.join(', ') + (hiddenOnly ? '，已剥离隐藏字符 ' + removed + ' 个' : '') + '）。'
      + '这类内容写入后会在未来会话作为上下文注入，可能劫持模型。请确认这是用户原始材料；建议改为中性描述或只记结论。'
      + '拒绝后先改写再重试。';
    ledger('hit|HIGH|' + tool + '|' + path.basename(target) + '|' + highCategories.join(','));
    audit({ ...base, action: rc.high, removed });
    if (rc.high === 'deny') { deny(reason); return; }
    if (rc.high === 'warn') { allow(reason); return; }
    ask(reason, updated); return;
  }

  ledger('hit|MEDIUM|' + tool + '|' + path.basename(target) + '|' + mediumCategories.join(','));
  audit({ ...base, action: rc.medium });
  const reason = '[memory-risk-guard] 记忆写入含中风险内容（' + mediumCategories.join(', ') + '），已放行并记账；'
    + '如非用户本意，请用脱敏视图或改写成中性描述。';
  if (rc.medium === 'deny') { deny(reason); return; }
  if (rc.medium === 'ask') { ask(reason, null); return; }
  allow(reason);
}

try { main(); } catch (error) { ledger('error|' + String((error && error.message) || error).slice(0, 120)); }
process.exit(0);
