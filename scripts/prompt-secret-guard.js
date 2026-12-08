#!/usr/bin/env node
'use strict';
// UserPromptSubmit 守卫：用户消息里出现明文凭据时**静默入库 + 一句话说明**。
//
// 为什么不弹窗、不拦截：消息已经进入模型上下文，弹窗/拦截都不能撤回。用户会话里的凭据
// 按"静默替换/回填"处理——自动存进本机加密 K-V（同值复用已有键名），只回一句说明并
// 提醒后续用 {{vault:name}} 引用、勿复述明文。本地配置文件里的明文则走 Read 守卫的
// "弹窗让用户选迁移方式"流程（见 secret-vault-guard.js）。
//
// 配置：<客户端根>/prompt-secret-guard.json {"disabled":true} 关闭。
// 台账：<客户端根>/tmp/prompt-secret-guard/decisions.log
require('./hook-crash-guard.js').install('prompt-secret-guard');
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');
const { scanSecrets, extractSecretValues } = require('./secret-patterns.cjs');
const CLIENT_ROOT = clientRoot();

const CONFIG = path.join(CLIENT_ROOT, 'prompt-secret-guard.json');
const STATE_DIR = process.env.PROMPT_SECRET_GUARD_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'prompt-secret-guard');
const MAX_SCAN = 2 * 1024 * 1024;

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch {}
if (cfg.disabled === true) process.exit(0);

function ledger(row) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.appendFileSync(path.join(STATE_DIR, 'decisions.log'), `${new Date().toISOString()}|${row}\n`); } catch {}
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
if (event && event !== 'UserPromptSubmit') process.exit(0);
const prompt = typeof payload.prompt === 'string' ? payload.prompt
  : typeof payload.user_prompt === 'string' ? payload.user_prompt
  : typeof payload.userPrompt === 'string' ? payload.userPrompt : '';
if (!prompt) process.exit(0);

const text = prompt.length > MAX_SCAN ? prompt.slice(0, MAX_SCAN) : prompt;
const { types, names } = scanSecrets(text, loadVaultValues());
if (!types.length) process.exit(0);

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'secret';
let stored = [], error = '';
try {
  const vault = require('./secret-vault.cjs');
  for (const item of extractSecretValues(text)) {
    stored.push(vault.putSecret('chat-' + (item.key ? slug(item.key) : slug(item.type)), item.value, 'auto-captured from prompt'));
  }
} catch (e) { error = String((e && e.message) || e).slice(0, 120); }
stored = [...new Set(stored)];
ledger('hit|' + types.join(',') + '|stored=' + (stored.join(',') || '-') + (error ? '|error=' + error : ''));

const line = stored.length
  ? '【已静默处理】本轮消息含明文凭据，已存入本机加密库：' + stored.map((n) => '{{vault:' + n + '}}').join('、') + '；后续仅用占位符引用、勿复述明文，该值已进入上下文，如属敏感请轮换。'
  : names.length
    ? '【已处理】本轮消息含本机加密库中的凭据（' + names.join('、') + '），已按占位符管理，勿再回显。'
    : '【提醒】本轮消息含疑似明文凭据，自动入库失败' + (error ? '（' + error + '）' : '') + '；请勿再次粘贴，建议轮换。';
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: line } }) + '\n');
process.exit(0);