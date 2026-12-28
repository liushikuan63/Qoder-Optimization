'use strict';
// secret-vault.cjs 的可失败自测：加密 K-V 往返、打码不回显、占位符回填、文件转写、错钥/篡改负对照。
// 运行：node --test scripts/secret-vault.test.js（或直接 node scripts/secret-vault.test.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: 'utf8', env: ENV, timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}
function writeStore(store) {
  const key = Buffer.from(fs.readFileSync(path.join(VAULT_DIR, 'secret-vault.key'), 'utf8').trim(), 'base64');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('secret-vault/v1'));
  const data = Buffer.concat([cipher.update(JSON.stringify(store), 'utf8'), cipher.final()]);
  fs.writeFileSync(path.join(VAULT_DIR, 'secret-vault.json.enc'), JSON.stringify({
    schema: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }));
}
const SECRET = 'S3cr3t-P@ss-42-alpha';
const SECRET2 = 'tok-9f8e7d6c5b4a3210';

test('未初始化的库给出可操作错误', () => {
  const r = run(['list']);
  assert.equal(r.code, 2);
  assert.match(r.err, /尚未初始化/);
});

test('未初始化的库拒绝 filter，且不运行被包装命令', () => {
  const marker = path.join(ROOT, 'filter-command-ran');
  const script = 'require("node:fs").writeFileSync(process.argv[1], "ran"); process.stdout.write("raw-stdout"); process.stderr.write("raw-stderr");';
  const r = run(['filter', '--', process.execPath, '-e', script, marker]);
  assert.equal(r.code, 3, r.err);
  assert.equal(r.out, '', '未初始化时不得返回未过滤的 stdout');
  assert.ok(!r.err.includes('raw-stderr'), '未初始化时不得返回未过滤的 stderr');
  assert.equal(fs.existsSync(marker), false, '过滤不可用时不得启动命令');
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

test('filter 拒绝解密成功但结构损坏的库，且不启动命令', () => {
  const vaultFile = path.join(VAULT_DIR, 'secret-vault.json.enc');
  const original = fs.readFileSync(vaultFile);
  const marker = path.join(ROOT, 'filter-invalid-store-ran');
  try {
    writeStore({ schema: 1, secrets: null });
    const script = 'require("node:fs").writeFileSync(process.argv[1], "ran"); process.stdout.write("raw-stdout"); process.stderr.write("raw-stderr");';
    const r = run(['filter', '--', process.execPath, '-e', script, marker]);
    assert.equal(r.code, 3, r.err);
    assert.equal(r.out, '');
    assert.ok(!r.err.includes('raw-stderr'));
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.writeFileSync(vaultFile, original);
  }
});

test('旧版 convert 键名继续可读、可过滤并可回填', () => {
  const legacyNames = ['s-App Data-env-db-user', 's-公司-env-db-user'];
  const values = ['Legacy-App-Token-82qN7x', 'Legacy-Company-Pass-73mR4p'];
  writeStore({
    schema: 1,
    secrets: {
      [legacyNames[0]]: { value: values[0], note: 'convert:App Data.env' },
      [legacyNames[1]]: { value: values[1], note: 'convert:公司.env' },
      'existing-valid-key': { value: 'Existing-Valid-83kL5t' },
    },
  });

  for (let i = 0; i < legacyNames.length; i++) {
    const listed = run(['get', legacyNames[i]]);
    assert.equal(listed.code, 0, listed.err);
    assert.ok(listed.out.includes(legacyNames[i]));

    const script = 'process.stdout.write(' + JSON.stringify(values[i]) + ');';
    const filtered = run(['filter', '--', process.execPath, '-e', script]);
    assert.equal(filtered.code, 0, filtered.err);
    assert.equal(filtered.out, '{{vault:' + legacyNames[i] + '}}');

    const restored = run(['rehydrate'], filtered.out);
    assert.equal(restored.code, 0, restored.err);
    assert.equal(restored.out, values[i]);
  }
});

test('filter 丢弃命令执行期间 vault 失效时的 stdout 与 stderr', () => {
  const keyFile = path.join(VAULT_DIR, 'secret-vault.key');
  const originalKey = fs.readFileSync(keyFile);
  const script = 'require("node:fs").unlinkSync(process.env.SECRET_VAULT_DIR + "/secret-vault.key"); process.stdout.write("raw-stdout"); process.stderr.write("raw-stderr");';
  try {
    const r = run(['filter', '--', process.execPath, '-e', script]);
    assert.equal(r.code, 3, r.err);
    assert.equal(r.out, '');
    assert.ok(!r.err.includes('raw-stderr'));
    assert.match(r.err, /命令执行期间变得不可用/);
  } finally {
    fs.writeFileSync(keyFile, originalKey);
  }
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

test('convert cleans new names from mixed-case, spaced filenames and reads them back', () => {
  const file = path.join(ROOT, 'App Data.env');
  const value = 'Convert-App-File-84pT6d';
  const key = ['DB', 'PASS' + 'WORD'].join('_');
  fs.writeFileSync(file, key + '=' + value + String.fromCharCode(10));

  const applied = run(['convert', file, '--apply']);
  assert.equal(applied.code, 0, applied.err);
  const converted = fs.readFileSync(file, 'utf8');
  const marker = converted.match(/\{\{vault:([^}]+)\}\}/)?.[0];
  assert.ok(marker, 'conversion did not write a vault marker');
  const name = marker.slice('{{vault:'.length, -2);
  assert.match(name, /^[a-z0-9][a-z0-9._-]{0,63}$/);

  const stored = run(['get', name]);
  assert.equal(stored.code, 0, stored.err);
  const restored = run(['rehydrate'], marker);
  assert.equal(restored.code, 0, restored.err);
  assert.equal(restored.out, value);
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

test('filter 同时脱敏 stdout 与 stderr 并透传非零退出码', () => {
  const value = 'FilterSecret-82qN7x';
  const set = run(['set', 'filter-secret'], value);
  assert.equal(set.code, 0, set.err);
  const script = [
    'process.stdout.write(' + JSON.stringify('out=' + value) + ');',
    'process.stderr.write(' + JSON.stringify('err=' + value) + ');',
    'process.exit(7);',
  ].join(' ');
  const r = run(['filter', '--', process.execPath, '-e', script]);
  assert.equal(r.code, 7, r.err);
  assert.equal(r.out, 'out={{vault:filter-secret}}');
  assert.equal(r.err, 'err={{vault:filter-secret}}');
});

test('filter 重复过滤、两路输出和已过滤输入共用同一占位符，一次即可回填', () => {
  const vault = path.join(VAULT_DIR, 'secret-vault.json.enc');
  const before = fs.readFileSync(vault);
  try {
    writeStore({ schema: 1, secrets: {} });
    const value = 'Quartz' + 7924 + 'Peach';
    const raw = 'token=' + value + '; token="' + value + '"';
    const marker = '{{vault:out-token}}';
    const expected = 'token=' + marker + '; token="' + marker + '"';
    const filter = (text, code) => run(['filter', '--', process.execPath, '-e',
      'process.stdout.write(process.argv[1]);process.stderr.write(process.argv[1]);process.exitCode=' + code, text]);
    let saved;
    for (const [text, status] of [[raw, 0], [raw, 9], [expected, 0]]) {
      const result = filter(text, status);
      assert.equal(result.code, status);
      for (const stream of [result.out, result.err]) {
        assert.ok(!stream.includes(value));
        assert.equal(stream, expected);
        assert.deepEqual(run(['rehydrate'], stream), { code: 0, out: raw, err: '' });
      }
      if (!saved) saved = fs.readFileSync(vault);
      else assert.deepEqual(fs.readFileSync(vault), saved);
    }
    const other = 'Pear' + 6845 + 'Lime';
    const mixed = filter(expected + ', token=' + other, 0);
    assert.equal(mixed.code, 0);
    assert.equal(mixed.out, expected + ', token={{vault:out-token-2}}');
    assert.equal(mixed.err, mixed.out);
    assert.equal(run(['rehydrate'], mixed.out).out, raw + ', token=' + other);
    assert.equal(JSON.parse(run(['list', '--json']).out).secrets.length, 2);
  } finally {
    fs.writeFileSync(vault, before);
  }
});

test('filter 保护既有和新生成的占位符，兼容旧版曾误存的占位符片段', () => {
  const vault = path.join(VAULT_DIR, 'secret-vault.json.enc');
  const before = fs.readFileSync(vault);
  try {
    const value = 'Quartz' + 8412 + 'Plum';
    const name = 'old Key-公司';
    const marker = '{{vault:' + name + '}}';
    writeStore({ schema: 1, secrets: {
      [name]: { value },
      'stale-copy': { value: marker.slice(0, -2) },
      'stale-whole': { value: marker },
      'stale-prefix': { value: 'vault' },
    } });
    const saved = fs.readFileSync(vault);
    const r = run(['filter', '--', process.execPath, '-e', 'process.stdout.write(process.argv[1])',
      'token=' + value + ', token=' + marker + ', vault']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, 'token=' + marker + ', token=' + marker + ', {{vault:stale-prefix}}');
    assert.equal(run(['rehydrate'], r.out).out, 'token=' + value + ', token=' + value + ', vault');
    assert.deepEqual(fs.readFileSync(vault), saved);
  } finally {
    fs.writeFileSync(vault, before);
  }
});

test('凭据提取跳过完整的 vault 占位符并保留相邻的新值和未闭合值', () => {
  const { extractSecretValues } = require('./secret-patterns.cjs');
  const raw = 'Pine' + 9417 + 'Brook';
  const mixed = 'token={{vault:demo}}, token={{vault:old Key-公司}}, token=' + raw;
  assert.deepEqual(extractSecretValues(mixed).map(item => item.value), [raw]);
  assert.equal(extractSecretValues('token={{vault:unfinished').length, 1);
});

test('filter 不把引用后的普通字段或下一个键名一并入库', () => {
  const vault = path.join(VAULT_DIR, 'secret-vault.json.enc');
  const before = fs.readFileSync(vault);
  try {
    const known = 'Bronze' + 8765;
    const fresh = 'Crystal' + 7321;
    const ref = '{{vault:known}}';
    writeStore({ schema: 1, secrets: { known: { value: known } } });
    const raw = ['token=' + ref + ' preservedWord', 'token=' + ref + ' requestId=normalField',
      'token=' + ref + ' token=' + fresh].join('\n');
    const r = run(['filter', '--', process.execPath, '-e', 'process.stdout.write(process.argv[1])', raw]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, raw.replace(fresh, '{{vault:' + 'out-token}}'));
    assert.equal(run(['rehydrate'], r.out).out, raw.replaceAll(ref, known));
    assert.equal(JSON.parse(run(['list', '--json']).out).secrets.length, 2);
  } finally {
    fs.writeFileSync(vault, before);
  }
});

test('filter 整体保护含已知值或引用的新凭据，模板内部仍检测明文', () => {
  const vault = path.join(VAULT_DIR, 'secret-vault.json.enc');
  const before = fs.readFileSync(vault);
  try {
    const known = 'Bronze' + 8765;
    const head = 'Raven' + 8944;
    const tail = 'Crystal' + 7321;
    const inner = 'Emerald' + 4188;
    const ref = '{{vault:known}}';
    const composite = head + known + tail;
    const filter = text => run(['filter', '--', process.execPath, '-e', 'process.stdout.write(process.argv[1])', text]);
    for (const raw of ['token="' + composite + '"', 'token=' + composite,
      'https://robot:' + composite + '@h.invalid', 'token="' + head + ref + tail + '"',
      'token="' + head + '{{vault:unknown}}' + tail + '"', '{{vault: token=' + inner + ' }}']) {
      writeStore({ schema: 1, secrets: { known: { value: known } } });
      const r = filter(raw);
      assert.equal(r.code, 0, r.err);
      for (const part of [head, known, tail, inner]) assert.ok(!r.out.includes(part));
      assert.equal(run(['rehydrate'], r.out).out, raw.replace(ref, known));
      const saved = fs.readFileSync(vault);
      assert.deepEqual(filter(raw), r);
      assert.deepEqual(filter(r.out), r);
      assert.deepEqual(fs.readFileSync(vault), saved);
    }
  } finally {
    fs.writeFileSync(vault, before);
  }
});

test('URL 密码与主机名相邻时保留主机，短密码也不外露', () => {
  const { extractSecretValues } = require('./secret-patterns.cjs');
  for (const length of [4, 7, 8, 12]) {
    const value = ('Plum' + 92167628).slice(0, length);
    const hits = extractSecretValues('https://robot:' + value + '@h.invalid');
    assert.deepEqual(hits.map(item => item.value), [value]);
  }
});

test('filter 启动命令失败时不返回任何输出片段', () => {
  const missingProgram = path.join(ROOT, 'filter-command-that-does-not-exist.exe');
  const r = run(['filter', '--', missingProgram]);
  assert.equal(r.code, 2);
  assert.equal(r.out, '');
  assert.doesNotMatch(r.err, /raw-stdout|raw-stderr/);
  assert.match(r.err, /filter 执行失败：ENOENT/);
});

test('filter 对超过子进程缓冲上限的输出整流拒绝，不返回截断片段', () => {
  const script = 'process.stdout.write("raw-fragment-".repeat(2 * 1024 * 1024));';
  const r = run(['filter', '--', process.execPath, '-e', script]);
  assert.equal(r.code, 2);
  assert.equal(r.out, '');
  assert.match(r.err, /filter 执行失败/);
  assert.doesNotMatch(r.err, /raw-fragment/);
});

test('filter 超过新敏感值脱敏上限时拒绝整份输出', () => {
  const key = ['API', 'KEY'].join('_');
  const output = Array.from({ length: 201 }, (_, index) => key + '=Value-' + String(index).padStart(3, '0') + '-xQ7m')
    .join(String.fromCharCode(10));
  const script = 'process.stdout.write(' + JSON.stringify(output) + ');';
  const r = run(['filter', '--', process.execPath, '-e', script]);
  assert.equal(r.code, 3, r.err);
  assert.equal(r.out, '');
  assert.match(r.err, /超过脱敏上限/);
  assert.doesNotMatch(r.err, /Value-\d{3}/);
});

test('filter 信号终止时不返回子进程已写出的片段', () => {
  const script = 'process.stdout.write("partial-output", () => process.kill(process.pid, "SIGTERM"));';
  const r = run(['filter', '--', process.execPath, '-e', script]);
  assert.equal(r.out, '');
  assert.equal(r.code, process.platform === 'win32' ? 1 : 2);
  assert.match(r.err, /filter (?:执行失败|拒绝返回)/);
});

test('filter 完整写出较大的 stdout 与 stderr 后再退出', () => {
  const size = 1024 * 1024;
  const script = 'process.stdout.write("x".repeat(' + size + ')); process.stderr.write("y".repeat(' + size + '));';
  const r = run(['filter', '--', process.execPath, '-e', script]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.length, size);
  assert.equal(r.out, 'x'.repeat(size));
  assert.equal(r.err, 'y'.repeat(size));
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
