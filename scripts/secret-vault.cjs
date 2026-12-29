#!/usr/bin/env node
'use strict';
// secret-vault.cjs —— 本机加密 K-V 凭据库 + {{vault:name}} 占位符回填执行器。
//
// 威胁模型：模型（含日志/转录）可见的一切文本都可能外泄，因此明文凭据只允许存在于
//   ① 本机 vault 文件（AES-256-GCM，密钥独立文件）与 ② 执行瞬间的子进程内存/环境。
// 模型侧只写占位符 `{{vault:name}}`；回填发生在本地 exec 进程内，模型输入/输出均不见明文。
// 语法与 share-secret-scan 的占位白名单一致（`{{...}}` 视为占位符而非凭据）。
//
// 用法：
//   node secret-vault.cjs init                         初始化密钥与空库
//   node secret-vault.cjs set <name> [--note 说明]     从 stdin 读入值（不经 argv，避免命令历史泄露）
//   node secret-vault.cjs get <name> [--mask|--reveal] 默认打码（长度+指纹）；--reveal 仅供本机人工
//   node secret-vault.cjs list [--json]                只列键名/备注，不显示值
//   node secret-vault.cjs rm <name> --yes              删除
//   node secret-vault.cjs convert <file> [--apply] [--prefix p]  明文 K-V 文件 → vault + 占位符改写
//   node secret-vault.cjs exec --b64 <base64>          回填占位符后执行（脚本经 stdin 交给 bash，不进 argv）
//   node secret-vault.cjs exec [--only a,b] -- <cmd...> 以环境变量注入后执行程序（MCP/CLI 包裹）
//   node secret-vault.cjs redact                        stdin → 用占位符替换已知秘密值（可先看文件内容再决定）
//   node secret-vault.cjs env-set <name> [--var VAR]    把库里已有值导出为用户环境变量（值经 stdin 传递，不回显）
//   node secret-vault.cjs env-unset <VAR>               删除该用户环境变量
//   node secret-vault.cjs filter --b64 <base64> | -- <cmd...>  执行命令并把输出中的敏感值换成占位符
//   node secret-vault.cjs rehydrate                     stdin 中的 {{vault:name}} → 原值（本机展示/落盘用）
//   node secret-vault.cjs mask add|list|rm              自定义敏感词（如姓名/单位/内部代号）入库
//   node secret-vault.cjs status                       自检：库位置/密钥/条目数
//
// 关闭/换库：环境变量 SECRET_VAULT_DIR 指定目录（默认 <客户端根>/credentials）。
// 退出码：0 成功；1 参数/使用错误；2 库或密钥错误；3 解密失败；子进程退出码原样透传。

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
let clientRoot;
try { ({ clientRoot } = require('./client-root.js')); } catch { clientRoot = () => path.join(process.env.USERPROFILE || process.env.HOME || os.homedir(), '.qoder'); }

const DIR = process.env.SECRET_VAULT_DIR ? path.resolve(process.env.SECRET_VAULT_DIR) : path.join(clientRoot(), 'credentials');
const VAULT_FILE = path.join(DIR, 'secret-vault.json.enc');
const KEY_FILE = path.join(DIR, 'secret-vault.key');
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// Legacy convert keys may contain spaces, upper-case letters, or Unicode.
const STORE_NAME_RE = /^[^\u0000-\u001f\u007f]{1,128}$/;
// 未闭合的外层模板不能吞掉内层可独立回填的引用。
const PLACEHOLDER_RE = /\{\{vault:((?:(?!\{\{vault:)[^\u0000-\u001f\u007f]){1,128}?)\}\}/g;
const AAD = Buffer.from('secret-vault/v1');
const SCHEMA = 1;

function validStore(store) {
  if (!store || store.schema !== SCHEMA || !store.secrets || typeof store.secrets !== 'object' || Array.isArray(store.secrets)) return false;
  return Object.entries(store.secrets).every(([name, item]) => STORE_NAME_RE.test(name) && item && typeof item === 'object'
    && !Array.isArray(item) && typeof item.value === 'string');
}

function die(code, msg) { console.error(msg); process.exit(code); }
function ensureDir() { fs.mkdirSync(DIR, { recursive: true }); }

function readKey({ create = false } = {}) {
  if (fs.existsSync(KEY_FILE)) {
    const raw = fs.readFileSync(KEY_FILE, 'utf8').trim();
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32) die(2, '密钥文件无效（需 32 字节 base64）：' + KEY_FILE);
    return key;
  }
  if (!create) die(2, '尚未初始化：先运行 node secret-vault.cjs init（库目录 ' + DIR + '）');
  ensureDir();
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('base64') + '\n', { mode: 0o600 });
  try { fs.chmodSync(KEY_FILE, 0o600); } catch {}
  return key;
}

function decryptWith(key) {
  if (!fs.existsSync(VAULT_FILE)) return { schema: SCHEMA, secrets: {} };
  let box;
  try { box = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')); } catch (e) { die(3, '凭据库不是合法 JSON：' + VAULT_FILE); }
  if (!box || box.schema !== SCHEMA || !box.iv || !box.tag || !box.data) die(3, '凭据库格式不支持：' + VAULT_FILE);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(box.tag, 'base64'));
    const text = Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8');
    const store = JSON.parse(text);
    if (!validStore(store)) die(3, '凭据库内容格式不支持');
    return store;
  } catch (e) {
    if (e && e.syscall) throw e;
    die(3, '凭据库解密失败：密钥不匹配或文件被篡改（原文件未改动）。密钥备份见 ' + KEY_FILE);
  }
}

function save(store, key) {
  ensureDir();
  store.updatedAt = new Date().toISOString();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(AAD);
  const data = Buffer.concat([c.update(Buffer.from(JSON.stringify(store), 'utf8')), c.final()]);
  const box = { schema: SCHEMA, alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
  const tmp = VAULT_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(box, null, 1) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, VAULT_FILE);
}

function loadStore({ create = false } = {}) {
  const key = readKey({ create });
  const store = decryptWith(key);
  if (!store.secrets) store.secrets = {};
  if (!fs.existsSync(VAULT_FILE) && create) save(store, key);
  return { key, store };
}

function putSecretInto(store, key, base, value, note = '') {
  for (const [n, it] of Object.entries(store.secrets)) if (String(it.value) === String(value)) return n;
  const finalName = uniqueName(base, value, store);
  const now = new Date().toISOString();
  store.secrets[finalName] = { value: String(value), note, createdAt: now, updatedAt: now };
  return finalName;
}

// 供 hook 静默入库：同值复用已有键名；库存在但解不开时拒绝写入（绝不重建丢数据）。
function putSecret(name, value, note = '') {
  const got = tryLoadStore();
  let key, store;
  if (got) ({ key, store } = got);
  else if (fs.existsSync(VAULT_FILE)) throw new Error('vault 存在但无法解密，拒绝自动写入');
  else { key = readKey({ create: true }); store = { schema: SCHEMA, secrets: {}, createdAt: new Date().toISOString() }; }
  if (!store.secrets) store.secrets = {};
  const before = Object.keys(store.secrets).length;
  const finalName = putSecretInto(store, key, name, value, note);
  if (Object.keys(store.secrets).length > before || !fs.existsSync(VAULT_FILE)) save(store, key);
  return finalName;
}

// 旧库中可能已有半个占位符或与键名重合的敏感词。只在可回填引用以外做字面替换，
// 以免下一次替换破坏刚生成的引用。未知键仍参与已知值匹配。
function replaceOutsideReferences(text, value, marker, store) {
  const replace = part => part.includes(value) ? part.split(value).join(marker()) : part;
  if (!text.includes('{{vault:')) return replace(text);
  let result = '', start = 0;
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    if (!Object.hasOwn(store.secrets, match[1])) continue;
    if (value !== match[0] && value.includes(match[0])) continue;
    result += replace(text.slice(start, match.index)) + match[0];
    start = match.index + match[0].length;
  }
  return result + replace(text.slice(start));
}

// 把"要发给模型"的文本脱敏：已知值（含自定义敏感词）→ 占位符；新出现的凭据/PII 自动入库 → 占位符。
// 返回的文本只含占位符；名字可回填。调用方负责不把原文外发。
function maskTextForModel(text, { base = 'auto', maxNew = 200, create = false } = {}) {
  let got = tryLoadStore();
  if (!got && create) { try { got = loadStore({ create: true }); } catch { got = null; } }
  let out = String(text);
  const names = new Set();
  if (!got) throw new Error('secret vault unavailable');
  const { key, store } = got;
  if (!store.secrets) store.secrets = {};
  // 在原文上提取，长值先于已知短词处理。只保存实际替换的新值，避免把引用片段入库。
  const { extractSecretValues } = require('./secret-patterns.cjs');
  const candidates = new Map(), byValue = new Map();
  for (const [name, { value }] of Object.entries(store.secrets)) {
    if (byValue.has(value)) continue;
    byValue.set(value, name);
    if (value.length >= 4 && out.includes(value)) candidates.set(value, { name });
  }
  for (const item of extractSecretValues(out)) {
    if (!candidates.has(item.value)) candidates.set(item.value, { label: item.key || item.type });
  }
  let added = 0;
  for (const [value, item] of [...candidates].sort(([a], [b]) => b.length - a.length)) {
    if (!out.includes(value)) continue;
    const marker = () => {
      if (!item.name) {
        // 复合凭据中的已知引用在本机展开一次，确保一次 rehydrate 即可还原。
        const plain = value.replace(PLACEHOLDER_RE, (ref, n) =>
          Object.hasOwn(store.secrets, n) ? store.secrets[n].value : ref);
        item.name = byValue.get(plain);
        if (!item.name) {
          if (added >= maxNew) throw new Error('sensitive value limit exceeded');
          item.name = putSecretInto(store, key, base + '-' + slug(item.label), plain, 'masked outbound');
          byValue.set(plain, item.name);
          added++;
        }
      }
      names.add(item.name);
      return '{{vault:' + item.name + '}}';
    };
    out = replaceOutsideReferences(out, value, marker, store);
  }
  if (added) save(store, key);
  return { text: out, names: [...names] };
}

// 守卫进程用：库不存在/密钥不匹配时返回 null，绝不退出进程（hook 里 exit≠0 会被当成拦截）。
function tryLoadStore() {
  try {
    if (!fs.existsSync(KEY_FILE) || !fs.existsSync(VAULT_FILE)) return null;
    const key = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'base64');
    if (key.length !== 32) return null;
    const box = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8'));
    if (!box || box.schema !== SCHEMA || !box.iv || !box.tag || !box.data) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(box.tag, 'base64'));
    const store = JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
    if (!validStore(store)) return null;
    return { key, store };
  } catch { return null; }
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch (e) {
    const chunks = [], buf = Buffer.alloc(65536);
    try { let r; while ((r = fs.readSync(0, buf, 0, buf.length, null)) > 0) chunks.push(Buffer.from(buf.subarray(0, r))); } catch {}
    return Buffer.concat(chunks).toString('utf8');
  }
}

function fingerprint(value) { return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 8); }
function maskOf(value) { const v = String(value); return '******(len=' + v.length + ', sha256=' + fingerprint(v) + ')'; }

function envName(name) { return 'VAULT_' + name.toUpperCase().replace(/[^A-Z0-9]/g, '_'); }

function placeholderValueMap(store, text) {
  const names = [...new Set([...String(text).matchAll(PLACEHOLDER_RE)].map((m) => m[1]))];
  const values = {}, missing = [];
  for (const n of names) {
    if (store.secrets[n]) values[n] = String(store.secrets[n].value);
    else missing.push(n);
  }
  return { names, values, missing };
}

function findShell() {
  const cands = [];
  const add = (p) => { if (p && !cands.includes(p)) cands.push(p); };
  add(process.env.SECRET_VAULT_SHELL);
  if (process.env.SHELL && /^\/[^\0]*\/bash(?:\.exe)?$/i.test(process.env.SHELL)) {
    const base = path.basename(process.env.SHELL);
    if (process.env.EXEPATH) add(path.join(process.env.EXEPATH, base));
  }
  if (process.platform === 'win32') {
    add('C:/Program Files/Git/bin/bash.exe');
    add('C:/Program Files (x86)/Git/bin/bash.exe');
    // hook 进程由宿主直接拉起，可能没有 SHELL/EXEPATH；从 git 安装位置反推 Git Bash。
    try {
      const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      if (r.status === 0 && r.stdout) {
        const root = path.resolve(String(r.stdout).trim(), '..', '..', '..');
        add(path.join(root, 'bin', 'bash.exe'));
        add(path.join(root, 'usr', 'bin', 'bash.exe'));
        add(path.join(root, 'mingw64', 'bin', 'bash.exe'));
      }
    } catch {}
    try {
      const r = spawnSync('where', ['git'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      if (r.status === 0 && r.stdout) {
        for (const line of String(r.stdout).split(/\r?\n/).filter(Boolean)) {
          const root = path.resolve(path.dirname(line.trim()), '..');
          add(path.join(root, 'bin', 'bash.exe'));
          add(path.join(root, 'usr', 'bin', 'bash.exe'));
        }
      }
    } catch {}
    try {
      const r = spawnSync('where', ['bash'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      if (r.status === 0 && r.stdout) {
        for (const line of String(r.stdout).split(/\r?\n/).filter(Boolean)) {
          const p = line.trim();
          if (/System32|WindowsApps/i.test(p)) continue;
          add(p);
        }
      }
    } catch {}
  } else {
    add('/bin/bash');
    add('/usr/bin/bash');
  }
  for (const c of cands) {
    try {
      const r = spawnSync(c, ['-c', 'exit 0'], { timeout: 5000, windowsHide: true });
      if (!r.error && r.status === 0) return c;
    } catch {}
  }
  return null;
}

function cmdInit() {
  ensureDir();
  const key = readKey({ create: true });
  if (!fs.existsSync(VAULT_FILE)) save({ schema: SCHEMA, secrets: {}, createdAt: new Date().toISOString() }, key);
  const { store } = loadStore();
  console.log('init: ' + DIR + '（' + Object.keys(store.secrets).length + ' 条）');
}

function cmdSet(argv) {
  const name = argv[0];
  if (!name || !NAME_RE.test(name)) die(1, '用法：set <name>（小写字母/数字/._-，≤64）[--note 说明]；值从 stdin 读入');
  const ni = argv.indexOf('--note');
  const note = ni >= 0 ? String(argv[ni + 1] || '') : '';
  let value = readStdin();
  value = value.replace(/\r?\n$/, '');
  if (!value) die(1, '值为空：请通过 stdin 提供（echo -n 或终端粘贴）');
  const { key, store } = loadStore({ create: true });
  const now = new Date().toISOString();
  const prev = store.secrets[name];
  store.secrets[name] = { value, note: note || (prev && prev.note) || '', createdAt: (prev && prev.createdAt) || now, updatedAt: now };
  save(store, key);
  console.log('set: ' + name + ' ' + maskOf(value));
}

function cmdGet(argv) {
  const name = argv[0];
  if (!name || !storeHasName(name)) die(1, '用法：get <name> [--mask|--reveal]');
  const { store } = loadStore();
  const item = store.secrets[name];
  if (!item) die(1, '未找到：' + name);
  if (argv.includes('--reveal')) {
    process.stderr.write('[secret-vault] 正在输出明文；只应用于本机管道，勿粘贴进对话/日志。\n');
    process.stdout.write(String(item.value) + '\n');
    return;
  }
  console.log(name + ': ' + maskOf(item.value) + (item.note ? '  # ' + item.note : ''));
}
function storeHasName(name) { return STORE_NAME_RE.test(name); }

function cmdList(argv) {
  const { store } = loadStore({ create: false });
  const names = Object.keys(store.secrets).sort();
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ schema: SCHEMA, secrets: names.map((n) => ({ name: n, note: store.secrets[n].note || '', updatedAt: store.secrets[n].updatedAt || '' })) }, null, 1));
    return;
  }
  if (!names.length) { console.log('（空）'); return; }
  for (const n of names) {
    const it = store.secrets[n];
    console.log(n + (it.note ? '  # ' + it.note : '') + '  (' + (it.updatedAt || '') + ')');
  }
}

function cmdRm(argv) {
  const name = argv[0];
  if (!name || !storeHasName(name)) die(1, '用法：rm <name> --yes');
  if (!argv.includes('--yes')) die(1, '删除需要显式 --yes');
  const { key, store } = loadStore();
  if (!store.secrets[name]) die(1, '未找到：' + name);
  delete store.secrets[name];
  save(store, key);
  console.log('rm: ' + name);
}

const SECRET_KEY = /(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|credential|密钥|口令|密码)/i;
const PLACEHOLDER_VALUE = /^(?:\{\{[\s\S]*\}\}|\[REDACTED[^\]]*\]|<[^>]*>|x{3,}|your[_-][\s\S]*|example[\s\S]*|dummy[\s\S]*|placeholder[\s\S]*|changeme[\s\S]*|\$\{[\s\S]*\}|\$[A-Za-z_][A-Za-z0-9_]*|%[^%]+%|ENC\([\s\S]*\)|ENC\[[\s\S]*\]|os\.environ[\s\S]*|process\.env[\s\S]*|getenv[\s\S]*|\{\{vault:[\s\S]*\}\})$/i;
const JSON_LINE = /^(\s*)"((?:[^"\\]|\\.)+)"\s*:\s*"((?:[^"\\]|\\.)*)"(\s*,?\s*)$/;
const KV_LINE = /^(\s*)(export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*([:=：])\s*(.*?)(\s*)$/;

function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'secret'; }
function uniqueName(base, value, store) {
  const normalizedBase = slug(base);
  let name = normalizedBase;
  let i = 2;
  for (;;) {
    const cur = Object.hasOwn(store.secrets, name) ? store.secrets[name] : null;
    if (!cur) return name;
    if (String(cur.value) === String(value)) return name;
    name = normalizedBase + '-' + i++;
  }
}

function decodeJsonValue(raw) { try { return JSON.parse('"' + raw + '"'); } catch { return raw; } }
function encodeJsonValue(v) { return JSON.stringify(String(v)).slice(1, -1); }

function planConvert(file, prefix, store) {
  const text = fs.readFileSync(file, 'utf8');
  if (text.length > 2 * 1024 * 1024) die(2, '文件超过 2MB，拒绝自动转写：' + file);
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const items = [];
  let applied = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    let m = line.match(JSON_LINE);
    if (m) {
      const key = decodeJsonValue(m[2]), rawValue = m[3];
      if (!SECRET_KEY.test(key)) continue;
      const value = decodeJsonValue(rawValue);
      if (!value || value.length < 4 || PLACEHOLDER_VALUE.test(value)) continue;
      const name = uniqueName((prefix || path.basename(file).replace(/\.[^.]+$/, '')) + '-' + slug(key), value, store);
      store.secrets[name] = { value };
      items.push({ idx, name, value, json: true, pre: m[1], key, post: m[4] });
      applied++;
      continue;
    }
    m = line.match(KV_LINE);
    if (!m) continue;
    const [, indent, exp, key, sep, rawValue] = m;
    if (!SECRET_KEY.test(key)) continue;
    let value = rawValue.trim(), quote = '';
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) { quote = value[0]; value = value.slice(1, -1); }
    if (!value || value.length < 4 || PLACEHOLDER_VALUE.test(value)) continue;
    const name = uniqueName((prefix || path.basename(file).replace(/\.[^.]+$/, '')) + '-' + slug(key), value, store);
    store.secrets[name] = { value };
    items.push({ idx, name, value, json: false, pre: indent + (exp || '') + key + sep, quote });
    applied++;
  }
  return { items, lines, eol, count: applied };
}

function cmdConvert(argv) {
  const file = argv[0];
  if (!file || !fs.existsSync(file)) die(1, '用法：convert <file> [--apply] [--prefix p]（文件不存在）');
  const pi = argv.indexOf('--prefix');
  const prefix = pi >= 0 ? slug(argv[pi + 1] || '') : '';
  const apply = argv.includes('--apply');
  const { key, store } = loadStore({ create: true });
  const plan = planConvert(file, prefix, store);
  if (!plan.items.length) { console.log('convert: 未发现可转写的明文凭据（' + file + '）'); return; }
  for (const it of plan.items) console.log((apply ? 'converted' : 'candidate') + ': ' + it.name + ' <- ' + (it.json ? it.key : it.pre.trim().replace(/[:=：]$/, '')) + '  ' + maskOf(it.value));
  if (!apply) { console.log('dry-run：共 ' + plan.count + ' 条；确认后加 --apply（会先备份原文件）。'); return; }
  for (const it of plan.items) {
    const prev = store.secrets[it.name];
    const now = new Date().toISOString();
    store.secrets[it.name] = { value: it.value, note: 'convert:' + path.basename(file), createdAt: (prev && prev.createdAt) || now, updatedAt: now };
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
  const backup = file + '.bak.' + stamp;
  fs.copyFileSync(file, backup);
  for (const it of plan.items) {
    const ph = '{{vault:' + it.name + '}}';
    if (it.json) {
      plan.lines[it.idx] = it.pre + '"' + it.key + '"' + ': "' + ph + '"' + it.post;
    } else {
      const sep = it.pre.slice(-1), join = sep === ':' || sep === '：' ? ' ' : '';
      plan.lines[it.idx] = it.pre + join + (it.quote || '') + ph + (it.quote || '');
    }
  }
  fs.writeFileSync(file, plan.lines.join(plan.eol));
  save(store, key);
  console.log('convert: 已转写 ' + plan.count + ' 条到 K-V；原文件备份 ' + backup);
}

function cmdExec(argv) {
  const bi = argv.indexOf('--b64');
  if (bi >= 0) {
    const b64 = String(argv[bi + 1] || '');
    let script;
    try { script = Buffer.from(b64, 'base64').toString('utf8'); } catch { die(1, '--b64 负载无法解码'); }
    const { store } = loadStore();
    const { values, missing } = placeholderValueMap(store, script);
    if (missing.length) die(2, '占位符引用了不存在的键：' + missing.join(', '));
    let resolved = script;
    for (const [n, v] of Object.entries(values)) resolved = resolved.split('{{vault:' + n + '}}').join(v);
    const shell = findShell();
    if (!shell) die(2, '找不到 bash：可用 SECRET_VAULT_SHELL 指定（Git Bash 路径）');
    const env = { ...process.env };
    for (const [n, v] of Object.entries(values)) env[envName(n)] = v;
    const r = spawnSync(shell, ['-s'], { input: resolved, stdio: ['pipe', 'inherit', 'inherit'], env, windowsHide: true });
    process.exit(r.status === null ? 2 : r.status);
  }
  const sep = argv.indexOf('--');
  if (sep < 0) die(1, '用法：exec --b64 <base64> 或 exec [--only a,b] -- <cmd...>');
  const oi = argv.indexOf('--only');
  const only = oi >= 0 ? String(argv[oi + 1] || '').split(',').map((s) => s.trim()).filter(Boolean) : null;
  const { store } = loadStore();
  const env = { ...process.env };
  const names = only || Object.keys(store.secrets);
  for (const n of names) {
    if (!store.secrets[n]) die(2, '未找到：' + n);
    env[envName(n)] = String(store.secrets[n].value);
  }
  const cmd = argv.slice(sep + 1);
  if (!cmd.length) die(1, 'exec 缺少要执行的程序');
  const r = spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', env, windowsHide: true });
  process.exit(r.status === null ? 2 : r.status);
}

function cmdRedact() {
  const { store } = loadStore();
  let text = readStdin();
  const pairs = Object.entries(store.secrets).filter(([, it]) => String(it.value).length >= 4).sort((a, b) => String(b[1].value).length - String(a[1].value).length);
  for (const [n, it] of pairs) text = text.split(String(it.value)).join('{{vault:' + n + '}}');
  process.stdout.write(text);
}

function cmdStatus() {
  const keyExists = fs.existsSync(KEY_FILE), vaultExists = fs.existsSync(VAULT_FILE);
  let count = 0, readable = false;
  if (keyExists && vaultExists) {
    try { const { store } = loadStore(); count = Object.keys(store.secrets).length; readable = true; } catch {}
  }
  let mode = '';
  try { mode = (fs.statSync(KEY_FILE).mode & 0o777).toString(8); } catch {}
  console.log(JSON.stringify({ dir: DIR, key: keyExists, vault: vaultExists, readable, count, keyMode: mode || null }, null, 1));
}

function validVarName(v) { return /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(String(v)); }

// 环境变量后端：默认写 Windows 用户级变量（值经 stdin 传入，不进 argv/日志）；
// 测试或便携场景可用 SECRET_VAULT_ENV_STORE=<json 文件> 落到隔离文件。
function envBackendSet(varName, value) {
  const storeFile = process.env.SECRET_VAULT_ENV_STORE;
  if (storeFile) {
    let db = {};
    try { db = JSON.parse(fs.readFileSync(storeFile, 'utf8')) || {}; } catch {}
    if (value === null) delete db[varName];
    else db[varName] = String(value);
    fs.mkdirSync(path.dirname(storeFile), { recursive: true });
    fs.writeFileSync(storeFile, JSON.stringify(db, null, 1) + '\n', { mode: 0o600 });
    return;
  }
  if (process.platform !== 'win32') die(2, '用户环境变量写入目前仅支持 Windows；请改用 {{vault:name}} 占位符或 SECRET_VAULT_ENV_STORE 后端');
  const ps = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = value === null
    ? '[Environment]::SetEnvironmentVariable($env:VAULT_TARGET_NAME, $null, "User")'
    : '$v=[Console]::In.ReadToEnd();$v=$v.TrimEnd("`r","`n");[Environment]::SetEnvironmentVariable($env:VAULT_TARGET_NAME,$v,"User")';
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: value === null ? '' : String(value), encoding: 'utf8', env: { ...process.env, VAULT_TARGET_NAME: varName }, timeout: 30000, windowsHide: true,
  });
  if (r.status !== 0) die(2, '写入用户环境变量失败（exit=' + r.status + '）：' + String((r.stderr || '') + (r.stdout || '')).slice(0, 300));
}

function cmdEnvSet(argv) {
  const name = argv[0];
  if (!name || !storeHasName(name)) die(1, '用法：env-set <vault 名> [--var VAR_NAME]（把库里已有值导出为用户环境变量）');
  const vi = argv.indexOf('--var');
  const varName = vi >= 0 ? String(argv[vi + 1] || '') : envName(name);
  if (!validVarName(varName)) die(1, '变量名不合法：' + varName);
  const { store } = loadStore();
  const item = store.secrets[name];
  if (!item) die(1, '未找到：' + name);
  envBackendSet(varName, String(item.value));
  console.log('env-set: ' + varName + '（用户级，新开的进程/终端才可见；值来自 vault:' + name + '，未回显）');
  console.log('回填变量名示例：PowerShell $env:' + varName + ' / cmd %' + varName + '% / Git Bash $' + varName);
  console.log('提醒：用户环境变量以明文存放在注册表；能用 {{vault:' + name + '}} 的场景优先用占位符。');
}

function cmdEnvUnset(argv) {
  const varName = argv[0];
  if (!varName || !validVarName(varName)) die(1, '用法：env-unset <VAR_NAME>');
  envBackendSet(varName, null);
  console.log('env-unset: ' + varName);
}

// 对外发送前的输出过滤：执行命令，把 stdout/stderr 里的已知敏感值与新出现的凭据/PII 换成占位符。
function cmdFilter(argv) {
  const bi = argv.indexOf('--b64');
  let cmdText = null, program = null, args = [];
  if (bi >= 0) cmdText = Buffer.from(String(argv[bi + 1] || ''), 'base64').toString('utf8');
  else {
    const sep = argv.indexOf('--');
    if (sep < 0) die(1, '用法：filter --b64 <base64> | filter -- <cmd...>');
    program = argv[sep + 1]; args = argv.slice(sep + 2);
    if (!program) die(1, 'filter 缺少命令');
  }
  if (!tryLoadStore()) {
    die(3, '输出过滤已停止：本机 vault 未初始化或无法解密；被包装命令未运行。');
  }
  let r;
  if (cmdText !== null) {
    const shell = findShell();
    if (!shell) die(2, '找不到 bash：可用 SECRET_VAULT_SHELL 指定（Git Bash 路径）');
    r = spawnSync(shell, ['-s'], { input: cmdText, encoding: 'utf8', env: process.env, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  } else {
    r = spawnSync(program, args, { encoding: 'utf8', env: process.env, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  }
  if (r.error || r.status === null) {
    const reason = r.error ? (r.error.code || r.error.message) : '子进程被信号结束（' + (r.signal || 'unknown') + '）';
    process.stderr.write('filter 执行失败：' + reason + '\n');
    process.exitCode = 2;
    return;
  }
  if (process.platform === 'win32' && r.status === 1) {
    process.stderr.write('filter 拒绝返回状态 1 的输出：Windows 可能无法区分普通退出与信号终止。\n');
    process.exitCode = 1;
    return;
  }
  let out, err;
  try {
    out = maskTextForModel(r.stdout || '', { base: 'out' });
    err = maskTextForModel(r.stderr || '', { base: 'err' });
  } catch (error) {
    const reason = error && error.message === 'sensitive value limit exceeded'
      ? '输出中的敏感条目超过脱敏上限'
      : '本机 vault 在命令执行期间变得不可用';
    die(3, '输出过滤已停止：' + reason + '；命令输出未返回。');
  }
  if (out.text) process.stdout.write(out.text);
  if (err.text) process.stderr.write(err.text);
  process.exitCode = r.status;
}

function cmdRehydrate() {
  const { store } = loadStore();
  let text = readStdin();
  const missing = new Set();
  text = text.replace(PLACEHOLDER_RE, (m, n) => {
    if (store.secrets[n]) return String(store.secrets[n].value);
    missing.add(n); return m;
  });
  if (missing.size) process.stderr.write('[secret-vault] 未找到的键（保持占位符）：' + [...missing].join(', ') + '\n');
  process.stdout.write(text);
}

function cmdMask(argv) {
  const sub = argv[0];
  if (sub === 'add') {
    const name = String(argv[1] || '');
    if (!name || !NAME_RE.test(name)) die(1, '用法：mask add <名称>（小写字母/数字/._-；敏感词从 stdin 读入）');
    const term = readStdin().replace(/\r?\n$/, '');
    if (!term) die(1, '敏感词为空');
    const finalName = putSecret('sensitive-' + name, term, 'sensitive term');
    console.log('mask add: ' + finalName + ' ' + maskOf(term));
    return;
  }
  if (sub === 'list') {
    const { store } = loadStore();
    const names = Object.keys(store.secrets).filter((n) => n.startsWith('sensitive-')).sort();
    for (const n of names) console.log(n);
    if (!names.length) console.log('（空）');
    return;
  }
  if (sub === 'rm') {
    const name = 'sensitive-' + String(argv[1] || '');
    if (!NAME_RE.test(name.replace(/^sensitive-/, '')) || !argv.includes('--yes')) die(1, '用法：mask rm <名称> --yes');
    const full = 'sensitive-' + String(argv[1] || '');
    const { key, store } = loadStore();
    if (!store.secrets[full]) die(1, '未找到：' + full);
    delete store.secrets[full];
    save(store, key);
    console.log('mask rm: ' + full);
    return;
  }
  die(1, '用法：mask add|list|rm');
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const table = { init: cmdInit, set: cmdSet, get: cmdGet, list: cmdList, rm: cmdRm, convert: cmdConvert, exec: cmdExec, redact: cmdRedact, status: cmdStatus, 'env-set': cmdEnvSet, 'env-unset': cmdEnvUnset, filter: cmdFilter, rehydrate: cmdRehydrate, mask: cmdMask };
  if (!cmd || !table[cmd]) die(1, '命令：init|set|get|list|rm|convert|exec|redact|env-set|env-unset|filter|rehydrate|mask|status');
  table[cmd](rest);
}

if (require.main === module) main();

module.exports = { DIR, VAULT_FILE, KEY_FILE, NAME_RE, PLACEHOLDER_RE, loadStore, tryLoadStore, putSecret, maskTextForModel, maskOf, envName, readStdin };
