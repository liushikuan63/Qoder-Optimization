#!/usr/bin/env node
'use strict';
// 对接文档 ⟷ 代码契约 交叉校验器（通用、零依赖）
//
// 解决：对接文档反复出现"漏写入口前缀 / 漏列错误码 / 字段缺必填说明"等问题，
// 靠人读发现不了。本脚本把可判定的缺漏做成可失败断言，交付前跑一次即可判红。
//
// 用法：
//   node integration-doc-check.cjs --doc <doc.md> [--code <fileOrDir>] [--contract <cfg.json>] [--json] [--strict]
//   node integration-doc-check.cjs --selftest        # 内置好/坏样例，验证判据能红能绿
//
// 退出码：0 通过（可带 warning）／1 有违约／2 用法或环境错误
//
// 契约配置（--contract，JSON）：
//   {
//     "requiredSections": ["鉴权", "错误码", "示例"],
//     "allowedUrlPrefixes": ["/HiatmpPro/vmss", "/HiatmpPro/vmsopen"],
//     "deploymentNotes": { "/HiatmpPro/vmsopen": ["nginx", "rewrite"] },
//     "codePattern": "OPEN_[A-Z0-9_]+",
//     "codeSource": "map.put",
//     "allowDocOnlyCodes": ["OPEN_TIME_LIST_REQUIRED"],
//     "checkEndpointExamples": true
//   }
//
// 检查项：
//   SECTIONS        必备章节是否齐全
//   URL_PREFIX      档中每个完整 URL 的路径是否命中白名单前缀
//   ENTRY_NOTE      需要说明部署方式的入口前缀，其出现的段落是否含必需关键词
//   CODE_COVERAGE   代码里的错误码与文档错误码表的双向差集
//   CODE_REF        正文引用的错误码是否都在错误码表内
//   FIELD_REQUIRED  字段/参数表是否带"必填"列
//   ENDPOINT_EXAMPLE 每个接口小节是否含响应说明或示例代码块
//   SECRET/PRIVATE_IP 明文凭据与内网地址扫描（默认 warning，--strict 判红）
const fs = require('node:fs');
const path = require('node:path');

const USAGE = 'USAGE: node integration-doc-check.cjs --doc <doc.md> [--code <fileOrDir>] [--contract <cfg.json>] [--json] [--strict] | --selftest';

function failEnv(message) {
  const err = new Error(message);
  err.exitCode = 2;
  throw err;
}

function parseArgs(argv) {
  const out = { doc: null, code: null, contract: null, json: false, strict: false, selftest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
    else if (a === '--json') out.json = true;
    else if (a === '--strict') out.strict = true;
    else if (a === '--selftest') out.selftest = true;
    else if (a === '--doc') out.doc = argv[++i];
    else if (a === '--code') out.code = argv[++i];
    else if (a === '--contract') out.contract = argv[++i];
    else failEnv('未知参数: ' + a);
  }
  if (!out.selftest && !out.doc) failEnv('缺少 --doc');
  return out;
}

function readContract(file) {
  if (!file) return {};
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { failEnv('契约文件不可读: ' + file + ' (' + e.message + ')'); }
  try { return JSON.parse(raw); } catch (e) { failEnv('契约 JSON 解析失败: ' + e.message); }
}

function collectFiles(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return [target];
  const out = [];
  const walk = dir => {
    for (const name of fs.readdirSync(dir)) {
      if (name === 'node_modules' || name === '.git' || name === 'target') continue;
      const p = path.join(dir, name);
      const s = fs.statSync(p);
      if (s.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(target);
  return out;
}

function codeSetFrom(target, contract) {
  const files = collectFiles(target).filter(f => /\.(java|kt|ts|js|py|go|cs)$/.test(f));
  // 只认引号内的字符串字面量：避免把 OPEN_PUBLISH_EXECUTOR 这类常量名当成错误码
  const pattern = new RegExp('"(' + (contract.codePattern || 'OPEN_[A-Z0-9_]+') + ')"', 'g');
  const codes = new Set();
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    let m;
    while ((m = pattern.exec(text)) !== null) {
      const code = m[1] || m[0];
      if (/XXX|_$/.test(code)) continue;
      codes.add(code);
    }
  }
  return codes;
}

function lineNoAt(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

function headingLevel(line) {
  const m = /^(#{1,6})\s+/.exec(line);
  return m ? m[1].length : 0;
}

// 错误码表区域：标题含"错误码/错误与状态"起始，到下一个同级或更高级标题结束
function errorTableRegion(lines) {
  let start = -1;
  let level = 7;
  for (let i = 0; i < lines.length; i++) {
    if (/^#{1,6}\s+/.test(lines[i]) && /错误码|错误与状态|error\s*code/i.test(lines[i])) {
      start = i;
      level = headingLevel(lines[i]);
      break;
    }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const lv = headingLevel(lines[i]);
    if (lv && lv <= level) { end = i; break; }
  }
  return { start, end };
}

function extractCodes(text, pattern) {
  const re = new RegExp(pattern || 'OPEN_[A-Z0-9_]+', 'g');
  const set = new Set();
  let m;
  while ((m = re.exec(text)) !== null) {
    // 占位/通配（OPEN_XXX、OPEN_AUTH_）不算真实错误码
    if (/XXX|_$/.test(m[0])) continue;
    set.add(m[0]);
  }
  return set;
}

function checkDoc(docPath, options) {
  const contract = options.contract || {};
  let text;
  try { text = fs.readFileSync(docPath, 'utf8'); } catch (e) { failEnv('文档不可读: ' + docPath + ' (' + e.message + ')'); }
  const lines = text.split(/\r?\n/);
  const checks = [];
  const add = (id, status, message, details) => checks.push({ id, status, message, details: details || [] });

  // 1. 必备章节
  if (Array.isArray(contract.requiredSections) && contract.requiredSections.length) {
    const missing = contract.requiredSections.filter(kw => !lines.some(l => /^#{1,6}\s+/.test(l) && l.includes(kw)));
    add('SECTIONS', missing.length ? 'fail' : 'pass',
      missing.length ? '缺少必备章节: ' + missing.join(', ') : '必备章节齐全', missing);
  } else {
    add('SECTIONS', 'warn', '未配置 requiredSections，章节检查跳过');
  }

  // 2. URL 前缀
  const prefixes = Array.isArray(contract.allowedUrlPrefixes) ? contract.allowedUrlPrefixes : [];
  const urls = [];
  const urlRe = /https?:\/\/[^\s)<>"'`]+/g;
  let um;
  while ((um = urlRe.exec(text)) !== null) urls.push({ url: um[0], line: lineNoAt(text, um.index) });
  if (prefixes.length) {
    const bad = [];
    for (const item of urls) {
      if (/\/\/<|:<\w+>/.test(item.url)) continue; // 占位符主机，跳过
      if (/\.\.\.$|…$/.test(item.url)) continue;   // https://... 这类示例占位，跳过
      let p;
      try { p = new URL(item.url).pathname; } catch { bad.push({ line: item.line, url: item.url, reason: 'URL 无法解析' }); continue; }
      if (!prefixes.some(pre => p === pre || p.startsWith(pre + '/'))) {
        bad.push({ line: item.line, url: item.url, reason: '路径 ' + p + ' 未命中白名单前缀' });
      }
    }
    add('URL_PREFIX', bad.length ? 'fail' : 'pass',
      bad.length ? bad.length + ' 个 URL 前缀不在白名单内' : 'URL 前缀全部命中白名单', bad);
  } else {
    add('URL_PREFIX', 'warn', '未配置 allowedUrlPrefixes，URL 前缀检查跳过');
  }

  // 3. 入口部署说明
  const notes = contract.deploymentNotes && typeof contract.deploymentNotes === 'object' ? contract.deploymentNotes : {};
  const noteProblems = [];
  for (const [prefix, keywords] of Object.entries(notes)) {
    const hits = [];
    lines.forEach((line, idx) => { if (line.includes(prefix)) hits.push({ line: idx + 1, text: line }); });
    if (!hits.length) {
      noteProblems.push({ prefix, reason: '文档未提及该入口前缀' });
      continue;
    }
    const missingKw = (keywords || []).filter(kw => !hits.some(h => h.text.toLowerCase().includes(String(kw).toLowerCase())));
    if (missingKw.length) noteProblems.push({ prefix, reason: '缺少部署/映射说明关键词: ' + missingKw.join(', '), lines: hits.map(h => h.line) });
  }
  if (Object.keys(notes).length) {
    add('ENTRY_NOTE', noteProblems.length ? 'fail' : 'pass',
      noteProblems.length ? '入口部署说明缺漏' : '入口部署说明齐全', noteProblems);
  } else {
    add('ENTRY_NOTE', 'warn', '未配置 deploymentNotes，入口部署说明检查跳过');
  }

  // 4/5. 错误码覆盖与正文引用
  const pattern = contract.codePattern || 'OPEN_[A-Z0-9_]+';
  const allowedDocOnly = new Set(contract.allowDocOnlyCodes || []);
  const region = errorTableRegion(lines);
  let tableCodes = new Set();
  if (region) {
    tableCodes = extractCodes(lines.slice(region.start, region.end).join('\n'), pattern);
  }
  if (options.code) {
    const codeCodes = codeSetFrom(options.code, contract);
    top: {
      if (!region) { add('CODE_COVERAGE', 'fail', '文档未找到错误码表章节'); break top; }
      const missingInDoc = [...codeCodes].filter(c => !tableCodes.has(c) && !allowedDocOnly.has(c));
      const unknownInDoc = [...tableCodes].filter(c => !codeCodes.has(c) && !allowedDocOnly.has(c));
      const ok = !missingInDoc.length && !unknownInDoc.length;
      add('CODE_COVERAGE', ok ? 'pass' : 'fail',
        ok ? '错误码双向覆盖一致（代码 ' + codeCodes.size + ' / 文档 ' + tableCodes.size + '）'
           : '错误码覆盖不一致：文档缺 ' + missingInDoc.length + ' 个，文档多 ' + unknownInDoc.length + ' 个',
        { missingInDoc, unknownInDoc });
    }
  } else {
    add('CODE_COVERAGE', 'warn', '未提供 --code，错误码覆盖检查跳过');
  }

  const refCodes = new Set();
  if (region) {
    const before = lines.slice(0, region.start).join('\n');
    const after = lines.slice(region.end).join('\n');
    for (const t of [before, after]) for (const c of extractCodes(t, pattern)) refCodes.add(c);
  } else {
    for (const c of extractCodes(text, pattern)) refCodes.add(c);
  }
  if (region) {
    const notInTable = [...refCodes].filter(c => !tableCodes.has(c) && !allowedDocOnly.has(c));
    add('CODE_REF', notInTable.length ? 'fail' : 'pass',
      notInTable.length ? '正文引用但未登记在错误码表: ' + notInTable.join(', ') : '正文错误码引用均已登记', notInTable);
  } else {
    add('CODE_REF', refCodes.size ? 'fail' : 'warn', region ? '' : '无错误码表章节，正文引用无法核对', [...refCodes]);
  }

  // 6. 字段表必填列
  const fieldProblems = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/^\|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map(s => s.trim());
    const isHeader = i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1]);
    if (!isHeader) continue;
    const norm = cells.map(c => c.replace(/[*`\s]/g, ''));
    const hasField = norm.some(c => /^(字段|参数|参数名|字段名|名称)$/.test(c));
    const hasDesc = cells.some(c => /说明|含义|描述/.test(c));
    if (hasField && hasDesc && !cells.some(c => /必填|是否必填|可选/.test(c))) {
      fieldProblems.push({ line: i + 1, header: cells.join(' | ') });
    }
    i++;
  }
  add('FIELD_REQUIRED', fieldProblems.length ? 'fail' : 'pass',
    fieldProblems.length ? fieldProblems.length + ' 个字段表缺少"必填"列' : '字段表均带必填列', fieldProblems);

  // 7. 接口小节示例
  if (contract.checkEndpointExamples !== false) {
    const epRe = /^(?:#{1,6}\s+)?(?:GET|POST|PUT|DELETE|PATCH)\s+\/\S+/;
    const problems = [];
    for (let i = 0; i < lines.length; i++) {
      if (!epRe.test(lines[i].trim())) continue;
      let lv = 0;
      for (let j = i; j >= 0; j--) {
        const h = headingLevel(lines[j]);
        if (h) { lv = h; break; }
      }
      let end = lines.length;
      if (lv) {
        for (let j = i + 1; j < lines.length; j++) {
          const h = headingLevel(lines[j]);
          if (h && h <= lv) { end = j; break; }
        }
      }
      const body = lines.slice(i, end).join('\n');
      if (!/```/.test(body) && !/响应|返回|Response|示例/i.test(body)) problems.push({ line: i + 1, endpoint: lines[i].trim() });
    }
    add('ENDPOINT_EXAMPLE', problems.length ? 'fail' : 'pass',
      problems.length ? problems.length + ' 个接口小节缺少响应说明或示例' : '接口小节均含响应说明/示例', problems);
  } else {
    add('ENDPOINT_EXAMPLE', 'warn', 'checkEndpointExamples=false，接口示例检查跳过');
  }

  // 8. 凭据与内网地址
  const secretHits = [];
  const secretPatterns = [
    /(?:secret|password|passwd|token)\s*[=:]\s*["']?[A-Za-z0-9+/=_-]{16,}/gi,
    /\bsk-[A-Za-z0-9]{20,}\b/g,
    /\b[0-9a-f]{40,64}\b/gi
  ];
  for (const re of secretPatterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      const line = lineNoAt(text, m.index);
      const snippet = lines[line - 1] || '';
      if (snippet.includes('<') || snippet.includes('redacted')) continue;
      if (/sha256|sha-256|哈希|hex|十六进制|示例/i.test(snippet)) continue;
      secretHits.push({ line, match: m[0].slice(0, 40) });
    }
  }
  const ipHits = [];
  const ipRe = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g;
  let im;
  while ((im = ipRe.exec(text)) !== null) ipHits.push({ line: lineNoAt(text, im.index), match: im[0] });
  const secretLevel = options.strict ? 'fail' : 'warn';
  add('SECRET', secretHits.length ? secretLevel : 'pass',
    secretHits.length ? secretHits.length + ' 处疑似明文凭据' : '未发现明文凭据', secretHits);
  add('PRIVATE_IP', ipHits.length ? secretLevel : 'pass',
    ipHits.length ? ipHits.length + ' 处内网地址' : '未发现内网地址', ipHits);

  const errors = checks.filter(c => c.status === 'fail').length;
  const warnings = checks.filter(c => c.status === 'warn').length;
  return { doc: docPath, checks, summary: { errors, warnings, pass: errors === 0 }, exitCode: errors ? 1 : 0 };
}

function printHuman(result) {
  const ok = result.exitCode === 0;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + result.doc + '  (errors=' + result.summary.errors + ', warnings=' + result.summary.warnings + ')');
  for (const c of result.checks) {
    const tag = c.status === 'fail' ? 'FAIL' : c.status === 'warn' ? 'WARN' : 'PASS';
    console.log('  [' + tag + '] ' + c.id + '  ' + c.message);
    const details = Array.isArray(c.details) ? c.details : (c.details ? [c.details] : []);
    for (const d of details.slice(0, 8)) console.log('         - ' + (typeof d === 'string' ? d : JSON.stringify(d)));
    if (details.length > 8) console.log('         ... 其余 ' + (details.length - 8) + ' 项见 --json');
  }
}

function runSelftest() {
  const dir = path.join(process.env.TMPDIR || 'D:/tmp', 'integration-doc-check-selftest-' + process.pid);
  const PRIVATE_IP = ['10', '1', '2', '3'].join('.');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  try {
    const good = [
      '# 示例对接文档', '', '## 1. 入口', '', '内部直连 `http://api.example.com:8080/HiatmpPro/vmss/vmsopen/publish`',
      '对外入口 `http://api.example.com/HiatmpPro/vmsopen/publish`（经 nginx rewrite 到 vmss）', '',
      '## 2. 鉴权', '', 'HMAC 签名。', '', '## 3. 错误码', '', '| errorCode | HTTP | 含义 |', '|---|---|---|', '| `OPEN_A` | 400 | A |', '| `OPEN_B` | 401 | B |', '',
      '## 4. 接口示例', '', '### POST /vmsopen/publish', '', '请求字段：', '', '| 字段 | 必填 | 说明 |', '|---|---|---|', '| `requestId` | 是 | 幂等键 |', '', '**响应**：202，`OPEN_A` 表示失败。', '',
      '## 5. 说明', '', '正文引用 `OPEN_A` 与 `OPEN_B`。'
    ].join('\n');
    const bad = [
      '# 坏样例', '', '## 1. 入口', '', '`http://api.example.com:8080/api/vmsopen/publish`', '',
      '## 2. 鉴权', '', '仅写鉴权，不说签名。', '',
      '## 3. 错误码', '', '| errorCode | HTTP | 含义 |', '|---|---|---|', '| `OPEN_A` | 400 | A |', '| `OPEN_STALE` | 400 | 过期项 |', '',
      '## 4. 接口', '', '### POST /vmsopen/publish', '', '只有请求字段：', '', '| 字段 | 说明 |', '|---|---|', '| `requestId` | 幂等键 |', '',
      '## 5. 说明', '', '正文引用 `OPEN_C`，部署在 ' + PRIVATE_IP + '。'
    ].join('\n');
    const java = 'class X { void f() { map.put("OPEN_A", "a"); map.put("OPEN_B", "b"); } }';
    const javaBad = 'class X { void f() { map.put("OPEN_A", "a"); map.put("OPEN_B", "b"); map.put("OPEN_C", "c"); } }';
    fs.writeFileSync(path.join(dir, 'good.md'), good);
    fs.writeFileSync(path.join(dir, 'bad.md'), bad);
    fs.writeFileSync(path.join(dir, 'Codes.java'), java);
    fs.writeFileSync(path.join(dir, 'CodesBad.java'), javaBad);
    const contract = {
      requiredSections: ['鉴权', '错误码', '示例'],
      allowedUrlPrefixes: ['/HiatmpPro/vmss', '/HiatmpPro/vmsopen'],
      deploymentNotes: { '/HiatmpPro/vmsopen': ['nginx', 'rewrite'] },
      codeSource: 'map.put',
      checkEndpointExamples: true
    };
    const goodResult = checkDoc(path.join(dir, 'good.md'), { contract, code: path.join(dir, 'Codes.java'), strict: false });
    const badResult = checkDoc(path.join(dir, 'bad.md'), { contract, code: path.join(dir, 'CodesBad.java'), strict: true });
    const badIds = new Set(badResult.checks.filter(c => c.status === 'fail').map(c => c.id));
    const expected = ['SECTIONS', 'URL_PREFIX', 'CODE_COVERAGE', 'CODE_REF', 'FIELD_REQUIRED', 'ENDPOINT_EXAMPLE', 'PRIVATE_IP'];
    const missed = expected.filter(id => !badIds.has(id));
    const goodOk = goodResult.exitCode === 0;
    const badOk = badResult.exitCode === 1 && missed.length === 0;
    if (!goodOk) {
      const goodFails = goodResult.checks.filter(c => c.status === 'fail');
      console.log('SELFTEST good failing checks: ' + goodFails.map(c => c.id + '=' + c.message).join(' | '));
    }
    console.log('SELFTEST good: ' + (goodOk ? 'PASS' : 'FAIL (exit=' + goodResult.exitCode + ')'));
    console.log('SELFTEST bad : ' + (badOk ? 'PASS' : 'FAIL') + (missed.length ? '  未触发: ' + missed.join(',') : '  触发: ' + [...badIds].join(',')));
    return goodOk && badOk ? 0 : 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) {
    console.error(e.message); console.error(USAGE); process.exit(2);
  }
  if (args.selftest) process.exit(runSelftest());
  let result;
  try {
    const contract = readContract(args.contract);
    result = checkDoc(args.doc, { contract, code: args.code, strict: args.strict });
  } catch (e) {
    if (args.json) console.log(JSON.stringify({ error: e.message, exitCode: 2 }));
    else { console.error('ENV ERROR: ' + e.message); console.error(USAGE); }
    process.exit(2);
  }
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else printHuman(result);
  process.exit(result.exitCode);
}

main();
