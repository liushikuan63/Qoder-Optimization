#!/usr/bin/env node
// 接口文档落盘后的可失败断言器：文件非空 / 总览条目数=取证数 / 内网地址与凭据命中 0 / 占位符命中 0 / 固定章节齐全
// 用法: node check-api-doc.cjs <doc.md> [--expect N] [--sections a,b,c]
const fs = require('fs');

const DEFAULT_SECTIONS = ['调用约定', '接口总览', '枚举', '已知限制', '代码入口'];
const MAX_SAMPLES = 3;

function usage() {
  console.log('用法: node check-api-doc.cjs <doc.md> [--expect N] [--sections a,b,c]');
  console.log('  --expect   接口总览表应有的数据行数（= 取证阶段数出的接口个数）');
  console.log('  --sections 必须存在的小节标题关键词，逗号分隔（默认：' + DEFAULT_SECTIONS.join(',') + '）');
}

const args = process.argv.slice(2);
let docPath = null;
let expect = null;
let sections = DEFAULT_SECTIONS;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--expect') {
    expect = Number(args[++i]);
    if (!Number.isFinite(expect)) { console.log('FAIL: --expect 需要数字'); process.exit(2); }
  } else if (a === '--sections') {
    const v = args[++i];
    if (!v) { console.log('FAIL: --sections 需要逗号分隔列表'); process.exit(2); }
    sections = v.split(',').map((s) => s.trim()).filter(Boolean);
  } else if (a === '--help' || a === '-h') {
    usage(); process.exit(0);
  } else if (!docPath && !a.startsWith('--')) {
    docPath = a;
  }
}

if (!docPath) { usage(); console.log('FAIL: 缺少文档路径'); process.exit(2); }

let raw;
try {
  raw = fs.readFileSync(docPath, 'utf8');
} catch (e) {
  console.log('FAIL: 读不到文档 ' + docPath + '（' + (e.code || e.message) + '）');
  process.exit(1);
}

const lines = raw.split(/\r?\n/);
const bytes = Buffer.byteLength(raw, 'utf8');
const failures = [];

function report(name, ok, detail, samples) {
  const tag = ok ? 'PASS' : 'FAIL';
  console.log('[' + tag + '] ' + name + ' ' + detail);
  if (!ok) {
    failures.push(name);
    (samples || []).forEach((s) => console.log('        ' + s));
  }
}

// 1. 非空 + 有结构
report('文件非空', bytes > 512, 'bytes=' + bytes, []);
const headings = [];
lines.forEach((l, i) => {
  const m = /^(#{1,6})\s+(.+)$/.exec(l.trim());
  if (m) headings.push({ level: m[1].length, title: m[2].trim(), line: i });
});
report('存在标题结构', headings.length > 0, '标题数=' + headings.length, []);

// 2. 固定章节齐全
const missing = sections.filter((kw) => !headings.some((h) => h.title.includes(kw)));
report('固定章节齐全', missing.length === 0,
  '要求=' + sections.length + ' 缺失=' + missing.length + (missing.length ? ' [' + missing.join(' / ') + ']' : ''), []);

// 3. 接口总览表数据行数 = 取证数
function overviewRows() {
  const anchor = headings.find((h) => h.title.includes('总览') || /overview/i.test(h.title));
  if (!anchor) return { found: false, rows: 0 };
  const end = headings.find((h) => h.line > anchor.line && h.level <= anchor.level);
  const region = lines.slice(anchor.line + 1, end ? end.line : lines.length);
  const pipe = region.filter((l) => l.trim().startsWith('|'));
  const data = pipe.filter((l) => !/^\|[\s|:-]+\|$/.test(l.trim()));
  const body = data.slice(1); // 首行是列头
  return { found: true, rows: body.length };
}
const ov = overviewRows();
if (expect === null) {
  report('接口总览表可数', ov.found, '条目数=' + ov.rows + '（未传 --expect，仅检查表存在）', []);
} else {
  report('总览条目数=取证数', ov.found && ov.rows === expect,
    '期望=' + expect + ' 实际=' + (ov.found ? ov.rows : '无总览表'), []);
}

// 4. 内网地址与凭据泄漏（必须 0 命中）
const SECRET_RULES = [
  { name: '内网 IPv4', re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d+)?\b/ },
  { name: '凭据赋值', re: /(?:password|passwd|secret|appkey|app_key|access[_-]?key|api[_-]?key)\s*[:=]\s*["']?[^\s"'<>]{4,}/i },
  { name: 'Bearer 明文值', re: /\bBearer\s+[A-Za-z0-9\-_.]{12,}/ },
];
const leakHits = [];
lines.forEach((l, i) => {
  for (const rule of SECRET_RULES) {
    if (rule.re.test(l)) leakHits.push('L' + (i + 1) + ' [' + rule.name + '] ' + l.trim().slice(0, 90));
  }
});
report('内网地址与凭据泄漏', leakHits.length === 0, '命中=' + leakHits.length, leakHits.slice(0, MAX_SAMPLES));

// 5. 占位符与未完成标记（必须 0 命中）
const PLACEHOLDER_RE = /(\bTO-?DO\b|\bTBD\b|\bFIXME\b|待补充|待定|占位符|<[a-z_]+占位|XXX{2,})/i;
const phHits = [];
lines.forEach((l, i) => {
  if (PLACEHOLDER_RE.test(l)) phHits.push('L' + (i + 1) + ' ' + l.trim().slice(0, 90));
});
report('占位符/未完成标记', phHits.length === 0, '命中=' + phHits.length, phHits.slice(0, MAX_SAMPLES));

// 6. 未验证项必须显式标注（有"仓库外/外部服务"章节时）
const ext = headings.find((h) => /外部|仓库外|未验证/.test(h.title));
if (ext) {
  const end = headings.find((h) => h.line > ext.line && h.level <= ext.level);
  const region = lines.slice(ext.line + 1, end ? end.line : lines.length).join('\n');
  const marked = /未验证|不在本仓库|源码不在|成功路径/.test(region);
  report('外部服务已显式标注验证状态', marked, '小节=' + ext.title, []);
}

if (failures.length) {
  console.log('RESULT=FAIL ' + failures.join(' / '));
  process.exit(1);
}
console.log('RESULT=OK bytes=' + bytes + ' 标题=' + headings.length + ' 总览条目=' + ov.rows + ' 泄漏=0 占位符=0');
