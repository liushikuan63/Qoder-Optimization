'use strict';
// secret-vault-guard.js 的可失败自测：占位符改写、明文读取拦截、放行负对照、warn/allow 模式。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GUARD = path.join(__dirname, 'secret-vault-guard.js');
const VAULT = path.join(__dirname, 'secret-vault.cjs');
const TEST_ROOT = process.env.SECRET_VAULT_TEST_ROOT
  || (process.platform === 'win32' && fs.existsSync('D:/tmp') ? 'D:/tmp' : os.tmpdir());
const ROOT = path.join(TEST_ROOT, `secret-vault-guard-test-${process.pid}-${Date.now()}`);
const HOME = path.join(ROOT, 'home');
const CLIENT = path.join(HOME, '.qoder');
const VAULT_DIR = path.join(ROOT, 'vault');
const STATE = path.join(ROOT, 'state');
fs.mkdirSync(CLIENT, { recursive: true });
fs.mkdirSync(STATE, { recursive: true });

const SECRET = 'P@ssw0rd-9x8y7z';
const ENV = {
  ...process.env,
  USERPROFILE: HOME,
  HOME,
  QODER_HOME: CLIENT,
  SECRET_VAULT_DIR: VAULT_DIR,
  SECRET_VAULT_GUARD_STATE_DIR: STATE,
  HOOK_CRASH_LOG: path.join(ROOT, 'hooks-crash.log'),
};
function vault(args, input = '') { return spawnSync(process.execPath, [VAULT, ...args], { input, encoding: 'utf8', env: ENV, timeout: 30000 }); }
vault(['init']);
vault(['set', 'demo'], SECRET + '\n');

function guard(event) {
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(event), encoding: 'utf8', env: ENV, timeout: 30000 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}
function bash(command) { return guard({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }); }
function readFile(file_path) { return guard({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path } }); }
const json = (r) => r.out.trim() ? JSON.parse(r.out.trim()) : null;

test('含占位符的 Bash 被改写为 vault exec，占位符不消失于输入但明文不出现', () => {
  const r = bash('curl -H "Authorization: Bearer {{vault:demo}}" https://example.test/api');
  assert.equal(r.code, 0, r.err);
  const o = json(r);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'ask', '默认必须走用户确认，不得自动放行');
  assert.match(o.hookSpecificOutput.updatedInput.command, /secret-vault\.cjs"? exec --b64 /);
  const b64 = o.hookSpecificOutput.updatedInput.command.split('--b64 ').pop().trim();
  assert.match(Buffer.from(b64, 'base64').toString('utf8'), /\{\{vault:demo\}\}/, '改写后仍由执行侧解析占位符');
  assert.ok(!JSON.stringify(o).includes(SECRET), 'hook 输出不得带入明文');
});

test('普通命令原样放行（负对照）', () => {
  const r = bash('ls -la');
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '');
});

test('get --reveal 在模型会话内被拒', () => {
  const r = bash('node ~/.qoder/scripts/secret-vault.cjs get demo --reveal');
  const o = json(r);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(o.hookSpecificOutput.permissionDecisionReason, /无法撤回|拒绝/);
});

test('文档/回显文本里提到 get --reveal 不误伤（负对照）', () => {
  const r = bash("cat > note.md <<'EOF'\n文档说明：get --reveal 会明文显示；secret-vault 也这么约定。\nEOF");
  assert.equal(r.out.trim(), '', '仅在文本里提到相关词不得拦截');
});

test('heredoc 写文档时出现占位符不触发回填（负对照）', () => {
  const r = bash("cat > note.md <<'EOF'\n命令写成 {{vault:demo}} 即可，由本机回填。\nEOF");
  assert.equal(r.out.trim(), '', '写文档内容不是执行命令，不得改写为 vault exec');
});

test('直接读 vault 密钥/密文库被拒', () => {
  for (const cmd of ['cat ~/.qoder/credentials/secret-vault.key', 'type C:/Users/x/.qoder/credentials/secret-vault.json.enc']) {
    const o = json(bash(cmd));
    assert.equal(o.hookSpecificOutput.permissionDecision, 'deny', cmd);
  }
});

test('读取含真实凭据的文件被拒，正文提示替代路径且不回显值', () => {
  const file = path.join(ROOT, 'conf', 'app.properties');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'db.password = "Xk9mN2pQ7rS"\n');
  const r = readFile(file);
  const o = json(r);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
  const reason = o.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /弹窗/);
  assert.match(reason, /convert|env-set/);
  assert.ok(!reason.includes('Xk9mN2pQ7rS'), '拦截理由不得回显命中值');
});

test('占位符化文件放行（负对照）', () => {
  const file = path.join(ROOT, 'conf', 'safe.properties');
  fs.writeFileSync(file, 'db.password = {{vault:demo}}\n');
  const r = readFile(file);
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '');
});

test('示例/测试夹具文件名豁免（负对照）', () => {
  const file = path.join(ROOT, 'conf', 'example.env');
  fs.writeFileSync(file, 'api_key = "Zx8Yw7Vu6Ts"\n');
  const r = readFile(file);
  assert.equal(r.out.trim(), '');
});

test('读 vault 自身文件被拒', () => {
  const o = json(readFile(path.join(VAULT_DIR, 'secret-vault.json.enc')));
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
});

test('mode=allow 时自动放行但仍改写（显式配置才启用）', () => {
  fs.writeFileSync(path.join(CLIENT, 'secret-vault-guard.json'), JSON.stringify({ mode: 'allow' }));
  const o = json(bash('echo {{vault:demo}}'));
  assert.equal(o.hookSpecificOutput.permissionDecision, 'allow');
  assert.match(o.hookSpecificOutput.updatedInput.command, /exec --b64 /);
  fs.unlinkSync(path.join(CLIENT, 'secret-vault-guard.json'));
});

test('readMode=warn 只记账不阻断', () => {
  fs.writeFileSync(path.join(CLIENT, 'secret-vault-guard.json'), JSON.stringify({ readMode: 'warn' }));
  const file = path.join(ROOT, 'conf', 'warn.properties');
  fs.writeFileSync(file, 'api_key = "Qw3Er4Ty5Ui"\n');
  const r = readFile(file);
  assert.equal(r.out.trim(), '', 'warn 模式不得输出拦截');
  const ledger = fs.readFileSync(path.join(STATE, 'decisions.log'), 'utf8');
  assert.match(ledger, /read-hit/);
  fs.unlinkSync(path.join(CLIENT, 'secret-vault-guard.json'));
});