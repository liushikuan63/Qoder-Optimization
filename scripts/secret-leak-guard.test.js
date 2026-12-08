'use strict';
// secret-leak-guard.js 的可失败自测：命中已知 vault 值/令牌形态时提醒且不回显明文；干净输出静默。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GUARD = path.join(__dirname, 'secret-leak-guard.js');
const VAULT = path.join(__dirname, 'secret-vault.cjs');
const TEST_ROOT = process.env.SECRET_VAULT_TEST_ROOT
  || (process.platform === 'win32' && fs.existsSync('D:/tmp') ? 'D:/tmp' : os.tmpdir());
const ROOT = path.join(TEST_ROOT, `secret-leak-guard-test-${process.pid}-${Date.now()}`);
const HOME = path.join(ROOT, 'home');
const CLIENT = path.join(HOME, '.qoder');
const VAULT_DIR = path.join(ROOT, 'vault');
const STATE = path.join(ROOT, 'state');
fs.mkdirSync(CLIENT, { recursive: true });
fs.mkdirSync(STATE, { recursive: true });

const LEAK_VALUE = 'Lk8Jh7Gf6Dd5Ss4';
const ENV = {
  ...process.env,
  USERPROFILE: HOME,
  HOME,
  QODER_HOME: CLIENT,
  SECRET_VAULT_DIR: VAULT_DIR,
  SECRET_LEAK_GUARD_STATE_DIR: STATE,
  HOOK_CRASH_LOG: path.join(ROOT, 'hooks-crash.log'),
};
spawnSync(process.execPath, [VAULT, 'init'], { encoding: 'utf8', env: ENV });
spawnSync(process.execPath, [VAULT, 'set', 'leaky'], { input: LEAK_VALUE + '\n', encoding: 'utf8', env: ENV });

function post(payload) {
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(payload), encoding: 'utf8', env: ENV, timeout: 30000 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

test('返回含 vault 明文值 → 提醒，且不回显该值', () => {
  const r = post({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: 'output: ' + LEAK_VALUE + ' end' });
  assert.equal(r.code, 0, r.err);
  const o = JSON.parse(r.out.trim());
  const ctx = o.hookSpecificOutput.additionalContext;
  assert.match(ctx, /泄露提醒/);
  assert.match(ctx, /leaky/, '应点名命中的 vault 键');
  assert.ok(!ctx.includes(LEAK_VALUE), '提醒正文不得包含明文');
});

test('干净返回静默（负对照）', () => {
  const r = post({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: 'nothing sensitive here' });
  assert.equal(r.out.trim(), '');
});

test('占位符文本不算泄露（负对照）', () => {
  const r = post({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: 'use {{vault:leaky}} instead' });
  assert.equal(r.out.trim(), '');
});

test('令牌形态命中（GitHub PAT）', () => {
  const r = post({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_response: 'token ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8' });
  const o = JSON.parse(r.out.trim());
  assert.match(o.hookSpecificOutput.additionalContext, /GITHUB_TOKEN/);
});

test('对象形态的 tool_response 也会被扫描', () => {
  const r = post({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_response: { content: [{ type: 'text', text: 'pw=' + LEAK_VALUE }] } });
  const o = JSON.parse(r.out.trim());
  assert.match(o.hookSpecificOutput.additionalContext, /VAULT_VALUE|CREDENTIAL_KV/);
});

test('disabled 配置关闭提醒', () => {
  fs.writeFileSync(path.join(CLIENT, 'secret-leak-guard.json'), JSON.stringify({ disabled: true }));
  const r = post({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: LEAK_VALUE });
  assert.equal(r.out.trim(), '');
  fs.unlinkSync(path.join(CLIENT, 'secret-leak-guard.json'));
});