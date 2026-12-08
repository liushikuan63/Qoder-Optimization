'use strict';
// prompt-secret-guard.js 的可失败自测：消息含真实凭据时静默入库 + 一句话说明且不回显；干净/占位符消息静默。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GUARD = path.join(__dirname, 'prompt-secret-guard.js');
const VAULT = path.join(__dirname, 'secret-vault.cjs');
const TEST_ROOT = process.env.SECRET_VAULT_TEST_ROOT
  || (process.platform === 'win32' && fs.existsSync('D:/tmp') ? 'D:/tmp' : os.tmpdir());
const ROOT = path.join(TEST_ROOT, `prompt-secret-guard-test-${process.pid}-${Date.now()}`);
const HOME = path.join(ROOT, 'home');
const CLIENT = path.join(HOME, '.qoder');
const VAULT_DIR = path.join(ROOT, 'vault');
const STATE = path.join(ROOT, 'state');
fs.mkdirSync(CLIENT, { recursive: true });
fs.mkdirSync(STATE, { recursive: true });

const LEAK_VALUE = 'Prompt-Leak-9f8e7d';
const ENV = {
  ...process.env,
  USERPROFILE: HOME,
  HOME,
  QODER_HOME: CLIENT,
  SECRET_VAULT_DIR: VAULT_DIR,
  PROMPT_SECRET_GUARD_STATE_DIR: STATE,
  HOOK_CRASH_LOG: path.join(ROOT, 'hooks-crash.log'),
};
const vault = (args, input = '') => spawnSync(process.execPath, [VAULT, ...args], { input, encoding: 'utf8', env: ENV, timeout: 30000 });
vault(['init']);
vault(['set', 'leaky'], LEAK_VALUE + '\n');

function prompt(text) {
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: text }), encoding: 'utf8', env: ENV, timeout: 30000 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}
const listed = () => JSON.parse(vault(['list', '--json']).stdout).secrets.map((s) => s.name);

test('消息含明文凭据 → 静默入库 + 一句话说明，且不回显', () => {
  const fresh = 'Fresh-Pass-2026x';
  const r = prompt('password: ' + fresh + '\n帮我连一下');
  assert.equal(r.code, 0, r.err);
  const ctx = JSON.parse(r.out.trim()).hookSpecificOutput.additionalContext;
  assert.match(ctx, /已静默处理/);
  assert.match(ctx, /\{\{vault:chat-password\}\}/, '说明里应给出回填用的占位符');
  assert.ok(!ctx.includes(fresh), '说明不得包含明文');
  assert.ok(!/①/.test(ctx), '不应再输出多选清单');
  const names = listed();
  assert.ok(names.includes('chat-password'), '新凭据应自动入库：' + names.join(','));
  assert.ok(names.includes('leaky'), '已有键不得被破坏');
});

test('消息只含库中已有值 → 一句话说明且不重复入库', () => {
  const before = listed().length;
  const r = prompt('继续用 ' + LEAK_VALUE);
  const ctx = JSON.parse(r.out.trim()).hookSpecificOutput.additionalContext;
  assert.match(ctx, /已处理|已静默处理/);
  assert.ok(!ctx.includes(LEAK_VALUE));
  assert.equal(listed().length, before, '同值不得重复入库');
});

test('令牌形态同样静默入库', () => {
  const token = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const r = prompt('用这个 token: ' + token);
  const ctx = JSON.parse(r.out.trim()).hookSpecificOutput.additionalContext;
  assert.match(ctx, /已静默处理/);
  assert.ok(!ctx.includes(token));
  assert.ok(listed().includes('chat-token'), '令牌应入库为 chat-token');
});

test('手机号等 PII 同样静默入库', () => {
  const r = prompt('联系电话 13812345678，帮我登记');
  const ctx = JSON.parse(r.out.trim()).hookSpecificOutput.additionalContext;
  assert.match(ctx, /已静默处理/);
  assert.ok(!ctx.includes('13812345678'));
  assert.ok(listed().includes('chat-phone-cn'), 'PII 应入库为 chat-phone-cn');
});

test('干净消息静默（负对照）', () => {
  assert.equal(prompt('帮我检查一下登录接口的返回结构').out.trim(), '');
});

test('占位符消息静默（负对照）', () => {
  assert.equal(prompt('命令里用 {{vault:leaky}} 就行').out.trim(), '');
});

test('disabled 配置关闭提醒', () => {
  fs.writeFileSync(path.join(CLIENT, 'prompt-secret-guard.json'), JSON.stringify({ disabled: true }));
  assert.equal(prompt(LEAK_VALUE).out.trim(), '');
  fs.unlinkSync(path.join(CLIENT, 'prompt-secret-guard.json'));
});