#!/usr/bin/env node
'use strict';
// PostToolUse 守卫：工具返回疑似包含凭据明文时发出"已泄露、无法撤回"提醒。
//
// 为什么是提醒而不是拦截：PostToolUse 拿到的返回已经进入模型上下文，此时 block/截断都是假动作
// （见 scripts/README-rule-enforcement.md）。真正防泄露靠 PreToolUse 的读取拦截与占位符回填；
// 这里是最后一道可见化：告诉你哪个值/键已经进了上下文，应立即轮换。
//
// 配置：<客户端根>/secret-leak-guard.json {"disabled":true} 关闭。
// 台账：<客户端根>/tmp/secret-leak-guard/decisions.log
require('./hook-crash-guard.js').install('secret-leak-guard');
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');
const { scanSecrets } = require('./secret-patterns.cjs');
const CLIENT_ROOT = clientRoot();

const CONFIG = path.join(CLIENT_ROOT, 'secret-leak-guard.json');
const STATE_DIR = process.env.SECRET_LEAK_GUARD_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'secret-leak-guard');
const MAX_SCAN = 8 * 1024 * 1024;

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch {}
if (cfg.disabled === true) process.exit(0);

function ledger(row) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.appendFileSync(path.join(STATE_DIR, 'decisions.log'), `${new Date().toISOString()}|${row}\n`); } catch {}
}

function responseText(payload) {
  const raw = payload.tool_response ?? payload.toolResponse ?? payload.tool_result ?? payload.toolResult ?? payload.result ?? '';
  if (typeof raw === 'string') return raw.length > MAX_SCAN ? raw.slice(0, MAX_SCAN) : raw;
  try { return JSON.stringify(raw).slice(0, MAX_SCAN); } catch { return ''; }
}

function loadVaultValues() {
  try {
    const { tryLoadStore } = require('./secret-vault.cjs');
    const got = tryLoadStore();
    return got ? Object.entries(got.store.secrets).map(([n, it]) => [n, String(it.value)]) : [];
  } catch { return []; }
}

let payload = {};
try { payload = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }
const event = payload.hook_event_name || payload.hookEventName || '';
if (event && event !== 'PostToolUse') process.exit(0);

const text = responseText(payload);
if (!text) process.exit(0);
const { types, names } = scanSecrets(text, loadVaultValues());
if (!types.length) process.exit(0);

const tool = payload.tool_name || payload.toolName || payload.tool || '未知工具';
ledger('hit|' + tool + '|' + types.join(',') + (names.length ? '|' + names.join(',') : ''));
const CRED = new Set(['PRIVATE_KEY', 'OPENAI_KEY', 'GITHUB_TOKEN', 'AWS_KEY', 'SLACK_TOKEN', 'JWT', 'BEARER_TOKEN', 'URL_CREDENTIALS', 'CREDENTIAL_KV', 'VAULT_VALUE']);
const hasCred = types.some((t) => CRED.has(t));
const advice = hasCred
  ? '该值已经进入模型上下文，**无法撤回**。建议：① 立即轮换该凭据；② 后续用 secret-vault 管理，命令里只写 {{vault:name}} 占位符；③ 不要把该值再粘贴到对话、日志或提交里。'
  : '这些敏感信息已进入模型上下文，无法撤回。后续请用脱敏视图（Read 守卫的 mask）或 `secret-vault filter -- <命令>` 输出过滤，避免再次外发原文。';
const warn = '【泄露提醒】' + tool + ' 的返回疑似包含' + (hasCred ? '凭据明文' : '敏感信息') + '（类型：' + types.join(', ')
  + (names.length ? '；命中 vault 键：' + names.join(', ') : '') + '）。'
  + '\n' + advice
  + '\n（配置 <客户端根>/secret-leak-guard.json {"disabled":true} 可关闭本提醒）';
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: warn } }) + '\n');
process.exit(0);