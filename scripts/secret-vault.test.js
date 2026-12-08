'use strict';
// secret-vault.cjs 的可失败自测：加密 K-V 往返、打码不回显、占位符回填、文件转写、错钥/篡改负对照。
// 运行：node --test scripts/secret-vault.test.js（或直接 node scripts/secret-vault.test.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, 'secret-vault.cjs');
const TEST_ROOT = process.env.SECRET_VAULT_TEST_ROOT
  || (process.platform === 'win32' && fs.existsSync('D:/tmp') ? 'D:/tmp' : os.tmpdir());
const ROOT = path.join(TEST_ROOT, `secret-vault-test-${process.pid}-${Date.now()}`);
const VAULT_DIR = path.join(ROOT, 'vault');
const HOME = path.join(ROOT, 'home');

function bashPath() {
  const cands = [];
  if (process.env.EXEPATH && fs.existsSync(path.join(process.env.EXEPATH, 'bash.exe'))) cands.push(path.join(process.env.EXEPATH, 'bash.exe'));
  cands.push('C:/Program Files/Git/bin/bash.exe', '/bin/bash', '/usr/bin/bash', 'bash');
  return cands.find((c) => c === 'bash' || fs.existsSync(c)) || 'bash';
}
const ENV = {
  ...process.env,
  USERPROFILE: HOME,
  HOME,
  QODER_HOME: path.join(HOME, '.qoder'),
  SECRET_VAULT_DIR: VAULT_DIR,
  SECRET_VAULT_SHELL: bashPath(),
  HOOK_CRASH_LOG: path.join(ROOT, 'hooks-crash.log'),
};
fs.mkdirSync(HOME, { recursive: true });

function run(args, input = '') {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: 'utf8', env: ENV, timeout: 30000 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}
const SECRET = 'S3cr3t-P@ss-42-alpha';
const SECRET2 = 'tok-9f8e7d6c5b4a3210';

test('未初始化的库给出可操作错误', () => {
  const r = run(['list']);
  assert.equal(r.code, 2);
  assert.match(r.err, /尚未初始化/);
});

test('init 生成密钥与空库', () => {
  const r = run(['init']);
  assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(path.join(VAULT_DIR, 'secret-vault.key')));
  assert.ok(fs.existsSync(path.join(VAULT_DIR, 'secret-vault.json.enc')));
  const list = run(['list', '--json']);
  assert.equal(list.code, 0, list.err);
  assert.deepEqual(JSON.parse(list.out).secrets, []);
});

test('set 从 stdin 入库；get 默认打码不回显；list 不含值', () => {
  const set = run(['set', 'demo', '--note', '测试条目'], SECRET + '\n');
  assert.equal(set.code, 0, set.err);
  assert.ok(!set.out.includes(SECRET), 'set 输出不得包含明文');
  assert.ok(!set.err.includes(SECRET), 'set stderr 不得包含明文');
  const get = run(['get', 'demo']);
  assert.equal(get.code, 0, get.err);
  assert.ok(!get.out.includes(SECRET), 'get 默认不得输出明文');
  assert.match(get.out, /len=/, '应输出长度指纹');
  const list = run(['list']);
  assert.ok(!list.out.includes(SECRET), 'list 不得输出明文');
  assert.match(list.out, /demo/);
  const reveal = run(['get', 'demo', '--reveal']);
  assert.equal(reveal.code, 0);
  assert.equal(reveal.out.trim(), SECRET, '--reveal 只供本机人工使用');
});

test('exec --b64 在本机回填并透传退出码', () => {
  const b64 = Buffer.from('echo "pv:{{vault:demo}}"\nexit 7', 'utf8').toString('base64');
  const r = run(['exec', '--b64', b64]);
  assert.equal(r.code, 7, '子进程退出码必须透传');
  assert.ok(r.out.includes('pv:' + SECRET), '占位符应在执行侧被回填');
});

test('exec 环境变量注入（MCP/CLI 包裹用法）', () => {
  run(['set', 'second', '--note', '令牌'], SECRET2);
  const r = spawnSync(process.execPath, [SCRIPT, 'exec', '--only', 'second', '--', process.execPath, '-p', 'process.env.VAULT_SECOND'], { encoding: 'utf8', env: ENV, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(String(r.stdout).trim(), SECRET2);
});

test('redact 把已知值替换为占位符', () => {
  const r = run(['redact'], `a=${SECRET} b=${SECRET2}`);
  assert.equal(r.code, 0);
  assert.equal(r.out, 'a={{vault:demo}} b={{vault:second}}');
});

test('convert dry-run 不改文件；--apply 改写为占位符并留备份', () => {
  const file = path.join(ROOT, 'conf', 'app.env');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = `# demo\nDB_PASSWORD=${SECRET}\napi_token="${SECRET2}"\nSAFE_VALUE=hello-world\n`;
  fs.writeFileSync(file, body);
  const dry = run(['convert', file, '--prefix', 'app']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(fs.readFileSync(file, 'utf8'), body, 'dry-run 不得改文件');
  assert.ok(!dry.out.includes(SECRET) && !dry.out.includes(SECRET2), 'dry-run 不得回显明文');
  const apply = run(['convert', file, '--prefix', 'app', '--apply']);
  assert.equal(apply.code, 0, apply.err);
  const after = fs.readFileSync(file, 'utf8');
  assert.ok(after.includes('DB_PASSWORD={{vault:app-db-password}}'), '应改写为占位符：' + after);
  assert.ok(after.includes('api_token="{{vault:app-api-token}}"'), '应保留引号：' + after);
  assert.ok(after.includes('SAFE_VALUE=hello-world'), '非凭据键不得改写');
  const baks = fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith('app.env.bak.'));
  assert.equal(baks.length, 1, '必须保留一份备份');
  assert.equal(fs.readFileSync(file + '.bak.' + baks[0].split('.bak.')[1], 'utf8'), body);
});

test('错误密钥与篡改密文都会拒绝，不覆盖原文件', () => {
  const before = fs.readFileSync(path.join(VAULT_DIR, 'secret-vault.json.enc'), 'utf8');
  const keyFile = path.join(VAULT_DIR, 'secret-vault.key');
  const goodKey = fs.readFileSync(keyFile, 'utf8');
  fs.writeFileSync(keyFile, Buffer.alloc(32, 7).toString('base64') + '\n');
  const wrong = run(['get', 'demo']);
  assert.equal(wrong.code, 3, '错误密钥必须 exit 3');
  assert.ok(!wrong.out.includes(SECRET));
  fs.writeFileSync(keyFile, goodKey);
  assert.equal(fs.readFileSync(path.join(VAULT_DIR, 'secret-vault.json.enc'), 'utf8'), before, '失败不得改写密文库');
  const box = JSON.parse(before);
  const raw = Buffer.from(box.data, 'base64');
  raw[0] ^= 0xff;
  const vaultFile = path.join(VAULT_DIR, 'secret-vault.json.enc');
  fs.writeFileSync(vaultFile, JSON.stringify({ ...box, data: raw.toString('base64') }));
  const tampered = run(['get', 'demo']);
  assert.equal(tampered.code, 3, '篡改必须被 GCM 拒绝');
  fs.writeFileSync(vaultFile, before, 'utf8');
});

test('未知占位符明确报错且不回显任何值', () => {
  const b64 = Buffer.from('echo {{vault:missing-name}}', 'utf8').toString('base64');
  const r = run(['exec', '--b64', b64]);
  assert.equal(r.code, 2);
  assert.match(r.err, /missing-name/);
  assert.ok(!r.out.includes(SECRET));
});

test('env-set 从库导出用户环境变量（文件后端）且不回显值', () => {
  run(['set', 'envdemo'], 'Env-Demo-7x9q2w\n');
  const envStore = path.join(ROOT, 'envstore.json');
  const env = { ...ENV, SECRET_VAULT_ENV_STORE: envStore };
  const set = spawnSync(process.execPath, [SCRIPT, 'env-set', 'envdemo', '--var', 'TEST_VAULT_ENV'], { encoding: 'utf8', env, timeout: 30000 });
  assert.equal(set.status, 0, set.stderr);
  assert.ok(!set.stdout.includes('Env-Demo-7x9q2w'), '不得回显值');
  const db = JSON.parse(fs.readFileSync(envStore, 'utf8'));
  assert.equal(db.TEST_VAULT_ENV, 'Env-Demo-7x9q2w');
  const un = spawnSync(process.execPath, [SCRIPT, 'env-unset', 'TEST_VAULT_ENV'], { encoding: 'utf8', env, timeout: 30000 });
  assert.equal(un.status, 0, un.stderr);
  assert.ok(!('TEST_VAULT_ENV' in JSON.parse(fs.readFileSync(envStore, 'utf8'))));
});

test('env-set 拒绝非法变量名', () => {
  assert.equal(run(['env-set', 'demo', '--var', '1BAD-NAME']).code, 1);
  assert.equal(run(['env-set', 'nope-missing']).code, 1);
});

test('filter 把输出里的已知值与新凭据/PII 换成占位符', () => {
  const b64 = Buffer.from('echo "pw=' + SECRET + ' phone=13812345678"', 'utf8').toString('base64');
  const r = run(['filter', '--b64', b64]);
  assert.equal(r.code, 0, r.err);
  assert.ok(!r.out.includes(SECRET), '已知值必须脱敏');
  assert.ok(!r.out.includes('13812345678'), 'PII 必须脱敏');
  assert.match(r.out, /\{\{vault:/);
});

test('rehydrate 把占位符还原为本机原值', () => {
  const r = run(['rehydrate'], 'a={{vault:demo}}');
  assert.equal(r.code, 0);
  assert.equal(r.out, 'a=' + SECRET);
});

test('mask add 的敏感词会被 filter 脱敏', () => {
  const add = run(['mask', 'add', 'org'], '海信集团\n');
  assert.equal(add.code, 0, add.err);
  const b64 = Buffer.from('echo "客户 海信集团 来访"', 'utf8').toString('base64');
  const r = run(['filter', '--b64', b64]);
  assert.ok(!r.out.includes('海信集团'), '自定义敏感词必须脱敏：' + r.out);
  assert.match(r.out, /\{\{vault:sensitive-org\}\}/);
});