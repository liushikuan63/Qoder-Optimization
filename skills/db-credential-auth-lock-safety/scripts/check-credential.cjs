#!/usr/bin/env node
'use strict';
// check-credential.cjs —— 校验"从配置文件/环境变量取出的秘密值"是否干净（防 CRLF 尾巴等不可见字符把认证打成错密码）。
// 按字节分析（不被解码口径骗），只输出长度、结构标记与 sha256 前 12 位指纹，**绝不打印值本身**。
//
// 用法：
//   node check-credential.cjs --file <路径> --key <键名> [--expect-sha <12位十六进制>]
//   node check-credential.cjs --env <环境变量名> [--expect-sha <12位十六进制>]
// 键名：properties / .env 用完整键（spring.datasource.password）；YAML 用叶子键名（password）。
// 退出码：0 = 可直接使用；1 = 先修取值方式再连接；2 = 用法或读取错误。

const fs = require('fs');
const crypto = require('crypto');

const HELP =
  '用法: node check-credential.cjs --file <路径> --key <键名> | --env <环境变量名> [--expect-sha <12位>]\n' +
  '输出脱敏：只给长度 / 结构标记 / sha256(12)，不打印值。退出码 0 可用 / 1 需修 / 2 用法错误。';

function die(msg) { console.log('ERROR ' + msg); process.exit(2); }
function arg(flag) { const i = process.argv.indexOf(flag); return i > -1 ? process.argv[i + 1] : undefined; }

const filePath = arg('--file');
const key = arg('--key');
const envName = arg('--env');
const expectSha = arg('--expect-sha');

if (process.argv.includes('--help')) { console.log(HELP); process.exit(0); }
if (!filePath && !envName) { console.log(HELP); process.exit(2); }
if (filePath && !key) die('--file 需配 --key');

// ---------- 字节层工具 ----------
const INVISIBLE = [
  ['零宽空格 U+200B', [0xE2, 0x80, 0x8B]],
  ['零宽不连字 U+200C', [0xE2, 0x80, 0x8C]],
  ['零宽连字 U+200D', [0xE2, 0x80, 0x8D]],
  ['WORD JOINER U+2060', [0xE2, 0x81, 0xA0]],
  ['LRM U+200E', [0xE2, 0x80, 0x8E]],
  ['RLM U+200F', [0xE2, 0x80, 0x8F]],
];
const BOM = [0xEF, 0xBB, 0xBF];

function hasSeq(buf, seq) {
  for (let i = 0; i + seq.length <= buf.length; i++) {
    let ok = true;
    for (let j = 0; j < seq.length; j++) if (buf[i + j] !== seq[j]) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}
function startsWith(buf, seq) {
  for (let j = 0; j < seq.length; j++) if ((buf[j] === undefined ? -1 : buf[j]) !== seq[j]) return false;
  return true;
}
function sha12(buf) { return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12); }

// ---------- 提取 ----------
function escKey(k) { return k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function extract(fileBuf, k) {
  const text = fileBuf.toString('latin1');
  const lines = text.split('\n');
  // 用 [\s\S] 而不是 .：JS 里 `.` 不匹配 0x0D，`(.*)$` 在 CRLF 文件上**永远匹不上**（真机第一版就栽在这，
  // 而 CRLF 恰恰是本工具要抓的那一类）
  const re = new RegExp('^[\\t ]*(?:-[\\t ]+)?["\']?' + escKey(k) + '["\']?[\\t ]*[:=][\\t ]*([\\s\\S]*)$');
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) hits.push({ line: i + 1, raw: m[1] });
  }
  return hits;
}

// ---------- 分析 ----------
const risks = [];   // RISK：不改就别去连接
const warns = [];   // WARN：需人工确认

function analyze(buf) {
  if (buf.length === 0) risks.push('值为空（0 字节）——键取到了但没值');

  const tailCtrl = [];
  let end = buf.length;
  while (end > 0 && buf[end - 1] === 0x0D) { tailCtrl.push('0x0D'); end--; }
  if (tailCtrl.length) risks.push('尾部 CR ×' + tailCtrl.length + '（CRLF 文件按行截取的典型尾巴，连发就是错密码）');

  if (startsWith(buf, BOM)) risks.push('前导 UTF-8 BOM（EF BB BF）被当值取走');

  for (const [name, seq] of INVISIBLE) if (hasSeq(buf, seq)) risks.push('含' + name);

  const ctrl = [];
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b < 0x20 && b !== 0x09 && !(i === buf.length - 1 && b === 0x0D)) ctrl.push('0x' + b.toString(16).toUpperCase().padStart(2, '0'));
  }
  if (ctrl.length) risks.push('含控制字符 ' + ctrl.slice(0, 6).join(',') + (ctrl.length > 6 ? ' 等' + ctrl.length + '个' : ''));

  const asText = buf.toString('latin1');
  if (/^[\t ]/.test(asText)) risks.push('前导空格/Tab（YAML 缩进被吃进值里的信号）');
  if (/[\t ]$/.test(asText.replace(/\r+$/, ''))) risks.push('尾部空格/Tab');

  const utf8 = buf.toString('utf8');
  if (utf8.includes('\uFFFD')) risks.push('非 UTF-8 字节（可能是 GBK 存的中文口令；解码口径不同则指纹不同，先按字节核）');

  const core = utf8.replace(/\r+$/, '');
  if (/^\$\{[^}]*\}$/.test(core) || /\$\{[^}]*\}/.test(core)) risks.push('占位符未替换（${...}）——环境注入没生效，连上的话就是拿字面量当密码');
  if (/^@[^@\s]+@$/.test(core)) risks.push('构建期占位符未替换（@key@）');
  if (/(CHANGE[_-]?ME|YOUR[_-]?(PASSWORD|TOKEN|KEY)|PLACEHOLDER|TOGGLEME)/i.test(core)) risks.push('疑似模板值未改成真实凭据');
  if (/^ENC\(/.test(core)) risks.push('Jasypt 密文未解密（ENC(...) 原样送上去必然认证失败）');
  if (/(["']).*\1$/.test(core) && /^(["'])/.test(core)) risks.push('值被引号包裹且引号进了值里（去掉引号再取指纹）');
  if (/ #/.test(core)) warns.push('值里出现「空格 + #」：YAML 里这是行内注释起点；若口令本身含 # 则忽略本条');
}

// 候选变体：逐项剥离，剥到哪步报哪步
function buildCandidate(buf) {
  let b = buf;
  const steps = [];
  while (b.length && b[b.length - 1] === 0x0D) { b = b.subarray(0, b.length - 1); if (!steps.includes('去尾部 0x0D')) steps.push('去尾部 0x0D'); }
  if (startsWith(b, BOM)) { b = b.subarray(3); steps.push('去前导 BOM'); }
  let s = b.toString('latin1');
  const before = s;
  s = s.replace(/^[\t ]+|[\t ]+$/g, '');
  if (s !== before) steps.push('去首尾空格/Tab');
  let out = Buffer.from(s, 'latin1');
  if (out.length >= 2 && ((out[0] === 0x22 && out[out.length - 1] === 0x22) || (out[0] === 0x27 && out[out.length - 1] === 0x27))) {
    out = out.subarray(1, out.length - 1); steps.push('去成对引号');
  }
  return { buf: out, steps };
}

// ---------- 主流程 ----------
let source = '';
let valueBuf;

if (envName) {
  if (process.env[envName] === undefined) die('环境变量不存在或为空: ' + envName);
  source = 'env:' + envName;
  valueBuf = Buffer.from(process.env[envName], 'utf8');
} else {
  let fileBuf;
  try { fileBuf = fs.readFileSync(filePath); } catch (e) { die('读不到文件: ' + filePath); }
  const hits = extract(fileBuf, key);
  if (!hits.length) die('文件里没找到键: ' + key + '（YAML 用叶子键名，properties/.env 用完整键）');
  const used = hits[hits.length - 1];
  source = 'file:' + filePath + '  key=' + key + '  命中第 ' + used.line + ' 行';
  valueBuf = Buffer.from(used.raw, 'latin1');
  if (hits.length > 1) risks.push('同名键命中 ' + hits.length + ' 处（第 ' + hits.map(h => h.line).join('/') + ' 行）：哪个生效取决于框架口径（SnakeYAML 取后者，部分工具取前者），先定权威源再连接');
  const text = fileBuf.toString('latin1');
  const crlf = text.split('\n').filter(l => l.endsWith('\r')).length;
  if (crlf > 0) warns.push('源文件是 CRLF（' + crlf + ' 行带尾巴）：同文件其他键的取值方式要一起验');
}

analyze(valueBuf);
const cand = buildCandidate(valueBuf);
const candSha = sha12(cand.buf);
const rawSha = sha12(valueBuf);

const L = [];
L.push('== 凭据字节校验（脱敏输出：长度 / 结构 / 指纹，不含值本身）==');
L.push('来源: ' + source);
L.push('原值: 字节数 ' + valueBuf.length + '  sha256(12) ' + rawSha);
L.push('候选: 字节数 ' + cand.buf.length + '  sha256(12) ' + candSha +
  (cand.steps.length ? '  清洗步骤: ' + cand.steps.join(' → ') : '  与原值逐字节一致'));

if (risks.length) { L.push('RISK:'); risks.forEach(r => L.push('  [RISK] ' + r)); }
else L.push('RISK: 无');
if (warns.length) { L.push('WARN:'); warns.forEach(w => L.push('  [WARN] ' + w)); }

let verdict = 'PASS', hint = '值干净，可用候选指纹去做双端比对，然后连接';
if (risks.length || Buffer.compare(valueBuf, cand.buf) !== 0) {
  verdict = 'NEEDS-FIX';
  hint = '别用原值直连（每次都是错密码，累计就是给自己锁号）。先修取值方式，用候选变体并复核指纹';
}
if (expectSha) {
  const norm = String(expectSha).trim().toLowerCase();
  const match = norm === candSha || norm === rawSha;
  L.push('指纹比对: 期望 ' + norm + ' → ' + (match ? 'MATCH' : 'MISMATCH（两处取到的不是同一个值）'));
  if (!match) { verdict = 'NEEDS-FIX'; hint = '两端指纹不一致，先确认哪一侧是权威来源，不要拿连接去试'; }
}
L.push('判定: ' + verdict + ' —— ' + hint);
console.log(L.join('\n'));
process.exit(verdict === 'PASS' ? 0 : 1);
