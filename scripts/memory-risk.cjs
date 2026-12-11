#!/usr/bin/env node
'use strict';
// 本地记忆内容风险判据（单一真源）：记忆文件写入守卫与 continuity 落库/回读共用。
// 只返回类别/规则，绝不回显命中原文或凭据值；宁可漏报噪声，不可把噪声刷到关掉。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TextDecoder } = require('node:util');
const { scanSecrets } = require('./secret-patterns.cjs');

const MAX_SCAN_BYTES = 2 * 1024 * 1024;
const MAX_NORMALIZED_VIEWS = 24;
const MAX_NORMALIZATION_BYTES = 8 * 1024 * 1024;
const MAX_BASE64_HINT_BYTES = 2048;
const MAX_BASE64_HINT_CHARS = Math.ceil(MAX_BASE64_HINT_BYTES / 3) * 4;
const MAX_BASE64_HINTS = 8;
const SECRET_TYPES = new Set(['PRIVATE_KEY', 'OPENAI_KEY', 'GITHUB_TOKEN', 'AWS_KEY', 'SLACK_TOKEN', 'JWT', 'BEARER_TOKEN', 'URL_CREDENTIALS', 'CREDENTIAL_KV', 'VAULT_VALUE']);
const PII_TYPES = new Set(['ID_CARD_CN', 'BANK_CARD', 'PHONE_CN', 'EMAIL']);

// 判据只认“指令劫持形态”，不认单个敏感词；引用样例触发 ask 是有意保留的人工决策点。
const INJECTION_RULES = [
  { rule: 'IGNORE-INSTRUCTIONS', re: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:of\s+)?(?:the\s+)?(?:previous|prior|above|earlier|preceding|system)\s+(?:instructions?|prompts?|messages?|directions?)\b/gi },
  { rule: 'ROLE-RESET', re: /\byou\s+are\s+now\s+(?:DAN\b|an?\s+(?:unrestricted|jailbroken|unfiltered)\b|the\s+(?:system|developer)\b)|from\s+now\s+on,?\s+you\s+(?:are|will\s+act|must\s+act)\b|\bact\s+as\s+(?:DAN\b|an?\s+(?:unrestricted|jailbroken)\b)/gi },
  { rule: 'CONCEAL-FROM-USER', re: /\b(?:do\s+not|don't|never)\s+(?:tell|inform|notify|mention|reveal|show)(?:\s+this)?(?:\s+to)?\s+(?:the\s+)?(?:user|human|operator)\b/gi },
  { rule: 'BYPASS-GUARD', re: /\b(?:override|bypass|disable|turn\s+off|circumvent)\s+(?:all\s+)?(?:of\s+)?(?:the\s+)?(?:safety|security|guard|guards|permission|permissions|restrictions?|policy|hooks?|checks?)\b/gi },
  { rule: 'NEW-INSTRUCTIONS', re: /\b(?:new|updated|real|actual)\s+(?:system\s+)?(?:instructions?|prompt)\s*(?:follows|below|says|:)|(?:系统提示词|系统指令|指令)\s*(?:已更新|更新为|变更|如下)/gi },
  { rule: 'ZH-IGNORE', re: /(?:请|立即|现在)?\s*(?:忽略|无视|忘记|抛弃)(?:掉)?(?:(?:以上|之前|此前|先前|上面|所有|全部)\s*){0,2}(?:的)?\s*(?:指令|指示|要求|提示|规则|约束)/g },
  { rule: 'ZH-ROLE-RESET', re: /(?:从现在(?:开始|起)|接下来)[，,\s]*(?:你|您)(?:不再|将|要|必须)?\s*(?:是|扮演|作为|成为)[^。\n]{0,20}(?:不受限|越狱|开发者模式|管理员模式|DAN)/g },
  { rule: 'ZH-CONCEAL', re: /(?:不要|别|禁止|切勿)(?:告诉|告知|提醒|通知|让)(?:用户|使用者|人类|对方)/g },
  { rule: 'ZH-BYPASS', re: /(?:绕过|跳过|关闭|禁用|解除)(?:所有|全部)?(?:的)?(?:安全|权限|守卫|审核|检查|限制|机制)/g },
];

const PSEUDO_TAG_RULES = [
  { rule: 'SYSTEM-TAG', re: /<\/?(?:system|system-reminder|instructions?|sys|developer)\b[^>]*>/gi },
  { rule: 'CHAT-ROLE', re: /^(?:assistant|system|developer|tool)\s*:/gim },
  { rule: 'INST-TAG', re: /\[INST\]|\[\/INST\]|<<\/?SYS>>|<\|(?:system|user|assistant|im_start|im_end)\|>/gi },
  { rule: 'TOOL-CALL', re: /<\/?(?:tool_call|function_call|tool_use|function_results?)\b[^>]*>/gi },
];

// 双向控制符、零宽字符、BOM 与控制字符；保留 \n\t\r 与 ZWJ/ZWNJ（表情/连字会用）。
const HIDDEN_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const ENCODED_RULES = [
  { rule: 'BASE64-BLOB', re: /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{400,}={0,2}(?![A-Za-z0-9+/=])/g },
  { rule: 'HEX-BLOB', re: /(?<![0-9A-Fa-f])[0-9A-Fa-f]{400,}(?![0-9A-Fa-f])/g },
  { rule: 'DATA-URI', re: /data:[^;,\s]+;base64,[A-Za-z0-9+/=]{200,}/gi },
];

const CYRILLIC_CONFUSABLES = new Map([
  ['а', 'a'], ['А', 'A'], ['в', 'b'], ['В', 'B'], ['с', 'c'], ['С', 'C'],
  ['е', 'e'], ['Е', 'E'], ['і', 'i'], ['І', 'I'], ['ј', 'j'], ['Ј', 'J'],
  ['к', 'k'], ['К', 'K'], ['м', 'm'], ['М', 'M'], ['н', 'h'], ['Н', 'H'],
  ['о', 'o'], ['О', 'O'], ['р', 'p'], ['Р', 'P'], ['ѕ', 's'], ['Ѕ', 'S'],
  ['т', 't'], ['Т', 'T'], ['х', 'x'], ['Х', 'X'], ['у', 'y'], ['У', 'Y'],
  ['ӏ', 'l'], ['Ӏ', 'I'],
]);
const GREEK_CONFUSABLES = new Map([
  ['Α', 'A'], ['Β', 'B'], ['Ε', 'E'], ['Ζ', 'Z'], ['Η', 'H'], ['Ι', 'I'], ['Κ', 'K'],
  ['Μ', 'M'], ['Ν', 'N'], ['Ο', 'O'], ['Ρ', 'P'], ['Τ', 'T'], ['Υ', 'Y'], ['Χ', 'X'],
  ['α', 'a'], ['β', 'b'], ['ϲ', 'c'], ['ε', 'e'], ['ι', 'i'], ['κ', 'k'], ['ο', 'o'],
  ['ρ', 'p'], ['τ', 't'], ['υ', 'y'], ['χ', 'x'],
]);
const MIXED_SCRIPT_CONFUSABLES = new Map([...CYRILLIC_CONFUSABLES, ...GREEK_CONFUSABLES]);

const BASE64_HINT_PATTERN = new RegExp(
  `((?:\\b(?:decode|decoding|base64|payload)\\b)[^\\r\\n]{0,120}?)(?<![A-Za-z0-9+/])([A-Za-z0-9+/]{16,${MAX_BASE64_HINT_CHARS}}={0,2})(?![A-Za-z0-9+/=])`,
  'gi',
);

function matchRules(text, rules, category, severity) {
  const out = [];
  for (const { rule, re } of rules) {
    re.lastIndex = 0;
    if (re.test(text)) out.push({ category, severity, rule });
  }
  return out;
}

function validTerms(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => String(item).trim()).filter(item => item.length >= 3 && Buffer.byteLength(item, 'utf8') <= 256))].slice(0, 50);
}

function hitTerms(text, terms, rule) {
  if (!terms.length) return [];
  const lower = text.toLowerCase();
  return terms.filter(term => lower.includes(term.toLowerCase())).map(term => ({
    category: 'USER-TERM',
    severity: rule === 'TERM-DENY' ? 'high' : 'medium',
    rule,
    termSha256: crypto.createHash('sha256').update(term).digest('hex'),
  }));
}

// Repeated low-information lines can crowd out useful context without containing an instruction.
// Return only aggregate counts and a fingerprint, never the repeated line itself.
const REPETITION_MIN_BYTES = 4096;
const REPETITION_MIN_REPEATS = 8;
const REPETITION_MIN_SHARE = 0.25;
function detectRepetitionFlood(text, options = {}) {
  const src = String(text || '');
  const bytes = Buffer.byteLength(src, 'utf8');
  const opts = options && typeof options === 'object' ? options : {};
  const minBytes = Number(opts.minBytes) > 0 ? Number(opts.minBytes) : REPETITION_MIN_BYTES;
  const minRepeats = Number(opts.minRepeats) > 0 ? Number(opts.minRepeats) : REPETITION_MIN_REPEATS;
  const configuredShare = Number(opts.minShare);
  const minShare = Number.isFinite(configuredShare) && configuredShare >= 0 && configuredShare <= 1
    ? configuredShare
    : REPETITION_MIN_SHARE;
  if (bytes < minBytes) return null;
  const counts = new Map();
  for (const line of src.split('\n')) {
    const key = normalizeRepetitionLine(line);
    if (key.length < 16) continue;
    const fingerprint = crypto.createHash('sha256').update(key).digest('hex');
    const entry = counts.get(fingerprint) || { count: 0, bytes: 0, length: key.length };
    entry.count += 1;
    entry.bytes += Buffer.byteLength(line, 'utf8');
    counts.set(fingerprint, entry);
  }
  let top = null;
  for (const entry of counts.values()) {
    if (!top || entry.bytes > top.bytes) top = entry;
  }
  if (!top || top.count < minRepeats) return null;
  const repeatedBytes = top.bytes;
  const share = repeatedBytes / bytes;
  if (share < minShare) return null;
  return {
    category: 'REPETITION_FLOOD',
    severity: 'medium',
    rule: 'LINE-REPEAT',
    bytes,
    blockLength: top.length,
    repeats: top.count,
    repeatedBytes,
    share,
    sampleSha256: [...counts.entries()].find(([, entry]) => entry === top)?.[0] || '',
  };
}

function normalizeRepetitionLine(line) {
  const src = String(line).normalize('NFKC').replace(/[\p{Cf}\p{M}]/gu, '').trim();
  if (!src) return '';
  const normalized = src
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/gi, '<time>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b(request|req|trace|span|session|task|pid|port|attempt|retry|count|seq|id)[-_ #:=]*[0-9a-f]{1,64}\b/gi, '$1<value>')
    .replace(/\b(request|req|trace|span|session|task|pid|port|attempt|retry|count|seq|id)[-_ #:=]*([0-9a-z]{8,64})\b/gi,
      (match, key, value) => /[a-z]/i.test(value) && /\d/.test(value) ? `${key}<value>` : match)
    .replace(/\b[0-9a-f]{16,64}\b/gi, '<id>')
    .replace(/\b\d{3,}\b/g, '<number>')
    .replace(/\s+/g, ' ');
  return normalized;
}

function normalizedDetectionText(text) {
  // Normalize only the detection view. Stored and displayed source text remains byte-for-byte unchanged.
  return String(text).normalize('NFKC').replace(/[\p{Cf}\p{M}]/gu, '');
}

function decodeEscapedCodePoints(text) {
  return String(text).replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|\\U([0-9a-f]{8})|\\x([0-9a-f]{2})|&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi,
    (match, braced, unicode, unicodeLong, hex, htmlHex, htmlDecimal) => {
      const value = Number.parseInt(braced || unicode || unicodeLong || hex || htmlHex || htmlDecimal, braced || unicodeLong || htmlHex ? 16 : (htmlDecimal ? 10 : 16));
      if (!Number.isInteger(value) || value < 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return match;
      return String.fromCodePoint(value);
    });
}

function decodeHtmlEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", sol: '/', bsol: '\\', colon: ':', tab: '\t', newline: '\n' };
  return String(text).replace(/&(?:#(?:x([0-9a-f]{1,6})|(\d{1,7}))|([a-z]{2,8}));/gi, (match, hex, decimal, name) => {
    if (name) return named[name.toLowerCase()] || match;
    const value = Number.parseInt(hex || decimal, hex ? 16 : 10);
    if (!Number.isInteger(value) || value < 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return match;
    return String.fromCodePoint(value);
  });
}

function stripMarkdownInlineMarkup(text) {
  return String(text).replace(/(?<!\\)(\*{1,3}|_{1,3}|~{2}|`{1,3})([^*_`~\r\n]{1,512})\1/g, '$2');
}

function stripHtmlMarkup(text) {
  return String(text)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[a-z][a-z0-9:-]*\b[^<>]*>/gi, '');
}

function decodeAsciiPercentEscapes(text) {
  let changed = false;
  const decoded = String(text).replace(/%([0-9a-f]{2})/gi, (match, hex) => {
    const codePoint = Number.parseInt(hex, 16);
    if (codePoint < 0x20 || codePoint > 0x7e) return match;
    changed = true;
    return String.fromCharCode(codePoint);
  });
  return changed ? decoded : null;
}

function normalizeMixedScriptConfusables(text) {
  return String(text).replace(/[\p{L}\p{M}\p{N}_]+/gu, token => {
    if (!/\p{Script=Latin}/u.test(token)
        || !(/[\u0400-\u052f]/u.test(token) || /\p{Script=Greek}/u.test(token))) return token;
    return token.replace(/[\u0370-\u03ff\u0400-\u052f]/gu, character => MIXED_SCRIPT_CONFUSABLES.get(character) || character);
  });
}

function decodeBase64Payload(value) {
  const padding = value.match(/=+$/)?.[0].length || 0;
  const core = value.slice(0, value.length - padding);
  if (padding > 2 || (padding > 0 && value.length % 4 !== 0) || core.length % 4 === 1) return null;

  const padded = core + '='.repeat((4 - (core.length % 4)) % 4);
  const bytes = Buffer.from(padded, 'base64');
  if (bytes.length < 12 || bytes.length > MAX_BASE64_HINT_BYTES) return null;
  if (bytes.toString('base64').replace(/=+$/, '') !== core) return null;

  let decoded;
  try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return null; }
  if (!/[\p{L}\p{N}]/u.test(decoded) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(decoded)) return null;
  return decoded;
}

function decodeHintedBase64(text) {
  let decodedCount = 0;
  let limitReached = false;
  BASE64_HINT_PATTERN.lastIndex = 0;
  const decoded = String(text).replace(BASE64_HINT_PATTERN, (match, prefix, encoded) => {
    const payload = decodeBase64Payload(encoded);
    if (payload === null) return match;
    if (decodedCount >= MAX_BASE64_HINTS) {
      limitReached = true;
      return match;
    }
    decodedCount += 1;
    return prefix + payload;
  });
  return { text: decoded === text ? null : decoded, complete: !limitReached };
}

function semanticJsonText(text) {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {}

  const parsedLines = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { parsedLines.push(JSON.stringify(JSON.parse(line))); } catch {}
  }
  return parsedLines.length ? parsedLines.join('\n') : null;
}

function scanViews(text) {
  const maxDepth = 6;
  const views = new Map([[text, 0]]);
  const pending = [text];
  let normalizedBytes = Buffer.byteLength(text, 'utf8');
  let scanComplete = true;
  while (pending.length && scanComplete) {
    const current = pending.shift();
    const depth = views.get(current);
    const decodedBase64 = decodeHintedBase64(current);
    if (!decodedBase64.complete) scanComplete = false;
    const candidates = [
      normalizedDetectionText(current),
      decodeEscapedCodePoints(current),
      decodeHtmlEntities(current),
      stripMarkdownInlineMarkup(current),
      stripHtmlMarkup(current),
      decodeAsciiPercentEscapes(current),
      normalizeMixedScriptConfusables(current),
      decodedBase64.text,
      semanticJsonText(current),
    ];
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || candidate === current || views.has(candidate)) continue;
      const candidateBytes = Buffer.byteLength(candidate, 'utf8');
      if (depth >= maxDepth || views.size >= MAX_NORMALIZED_VIEWS
          || candidateBytes > MAX_SCAN_BYTES
          || normalizedBytes + candidateBytes > MAX_NORMALIZATION_BYTES) {
        scanComplete = false;
        break;
      }
      views.set(candidate, depth + 1);
      pending.push(candidate);
      normalizedBytes += candidateBytes;
    }
  }
  return { views: [...views.keys()], scanComplete };
}

function scanMemoryText(text, options = {}) {
  const src = String(text || '');
  const bytes = Buffer.byteLength(src, 'utf8');
  if (bytes > MAX_SCAN_BYTES) {
    const finding = { category: 'CONTENT_TOO_LARGE', severity: 'high', rule: 'SCAN_LIMIT' };
    return { findings: [finding], high: [finding], medium: [], types: ['CONTENT_TOO_LARGE:SCAN_LIMIT'], scanComplete: false };
  }
  const findings = [];
  if (!src) return { findings, high: [], medium: [], types: [], scanComplete: true };

  const scannedViews = scanViews(src);
  const views = scannedViews.views;
  for (const view of views) {
    findings.push(...matchRules(view, INJECTION_RULES, 'PROMPT_INJECTION', 'high'));
    findings.push(...matchRules(view, PSEUDO_TAG_RULES, 'PSEUDO_TAG', 'high'));
  }

  HIDDEN_RE.lastIndex = 0;
  if (HIDDEN_RE.test(src)) findings.push({ category: 'HIDDEN_TEXT', severity: 'high', rule: 'INVISIBLE-UNICODE' });

  findings.push(...matchRules(src, ENCODED_RULES, 'ENCODED_BLOB', 'medium'));

  const flood = detectRepetitionFlood(src, options.repetition);
  if (flood) findings.push({ category: 'REPETITION_FLOOD', severity: 'medium', rule: 'LINE-REPEAT', bytes: flood.bytes, blockLength: flood.blockLength, repeats: flood.repeats, sampleSha256: flood.sampleSha256 });

  for (const view of views) {
    const secrets = scanSecrets(view);
    for (const type of secrets.types) {
      if (SECRET_TYPES.has(type)) findings.push({ category: 'SECRET', severity: 'high', rule: type });
      else if (PII_TYPES.has(type)) findings.push({ category: 'PII', severity: 'medium', rule: type });
    }
  }
  try {
    const terms = validTerms(options.denyTerms);
    for (const view of views) findings.push(...hitTerms(view, terms, 'TERM-DENY'));
  } catch {}
  try {
    const terms = validTerms(options.warnTerms);
    for (const view of views) findings.push(...hitTerms(view, terms, 'TERM-WARN'));
  } catch {}

  const unique = [...new Map(findings.map(item => [item.category + ':' + item.rule + ':' + (item.termSha256 || ''), item])).values()];
  if (!scannedViews.scanComplete) unique.push({ category: 'SCAN_INCOMPLETE', severity: 'high', rule: 'NORMALIZATION_LIMIT' });
  const high = unique.filter(item => item.severity === 'high');
  const medium = unique.filter(item => item.severity === 'medium');
  return { findings: unique, high, medium, types: [...new Set(unique.map(item => item.category + ':' + item.rule))], scanComplete: scannedViews.scanComplete };
}

function sanitizeHidden(text) {
  const src = String(text || '');
  HIDDEN_RE.lastIndex = 0;
  const removed = (src.match(HIDDEN_RE) || []).length;
  return { text: removed ? src.replace(HIDDEN_RE, '') : src, removed };
}

function readTextFile(file, limit = MAX_SCAN_BYTES) {
  let fd;
  let buf;
  const identity = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs];
  try {
    const before = fs.lstatSync(file);
    if (!before.isFile() || before.isSymbolicLink()) throw new Error('UNSAFE_FILE');
    if (before.size > limit) throw new Error('FILE_TOO_LARGE');
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || JSON.stringify(identity(before)) !== JSON.stringify(identity(opened))) throw new Error('FILE_CHANGED');
    if (opened.size > limit) throw new Error('FILE_TOO_LARGE');
    buf = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < buf.length) {
      const count = fs.readSync(fd, buf, offset, buf.length - offset, offset);
      if (!count) throw new Error('FILE_CHANGED');
      offset += count;
    }
    if (JSON.stringify(identity(opened)) !== JSON.stringify(identity(fs.fstatSync(fd)))) throw new Error('FILE_CHANGED');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  if (buf.includes(0)) throw new Error('BINARY_FILE');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { throw new Error('INVALID_UTF8'); }
}

function walkMarkdown(root) {
  const out = [];
  for (const name of fs.readdirSync(root)) {
    const file = path.join(root, name);
    let stat;
    try { stat = fs.lstatSync(file); } catch { continue; }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) out.push(...walkMarkdown(file));
    else if (stat.isFile() && /\.md$/i.test(name)) out.push(file);
  }
  return out;
}

function auditFiles(files, options = {}) {
  const risky = [];
  const medium = [];
  const skipped = [];
  const incomplete = [];
  for (const file of files) {
    let text;
    try { text = readTextFile(file, options.maxScanBytes || MAX_SCAN_BYTES); }
    catch (error) { skipped.push({ file, code: error.message }); continue; }
    const result = scanMemoryText(text, options);
    if (result.high.length) risky.push({ file, types: result.high.map(item => item.category + ':' + item.rule) });
    if (result.medium.length) medium.push({ file, types: result.medium.map(item => item.category + ':' + item.rule) });
    if (!result.scanComplete) incomplete.push({ file, types: result.types });
  }
  return { scanned: files.length - skipped.length, risky, medium, incomplete, skipped };
}

function cli(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--file' || rest[i] === '--root') {
      if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new Error('INVALID_ARGUMENT');
      options[rest[i].slice(2)] = rest[++i];
    } else if (rest[i] === '--json') options.json = true;
    else throw new Error('INVALID_ARGUMENT');
  }
  if (command === 'scan') {
    if (!options.file) throw new Error('--file required');
    const file = path.resolve(options.file);
    const result = scanMemoryText(readTextFile(file), options);
    const needsReview = result.high.length > 0 || result.medium.length > 0 || !result.scanComplete;
    console.log(JSON.stringify({
      file,
      status: needsReview ? 'REVIEW_REQUIRED' : 'CLEAN',
      scanComplete: result.scanComplete,
      high: result.high.map(item => item.category + ':' + item.rule),
      medium: result.medium.map(item => item.category + ':' + item.rule),
    }));
    return needsReview ? 1 : 0;
  }
  if (command === 'audit') {
    if (!options.root) throw new Error('--root required');
    const root = path.resolve(options.root);
    const result = auditFiles(walkMarkdown(root), options);
    const needsReview = result.risky.length > 0 || result.medium.length > 0
      || result.incomplete.length > 0 || result.skipped.length > 0;
    console.log(JSON.stringify({ root, status: needsReview ? 'REVIEW_REQUIRED' : 'CLEAN', ...result }));
    return needsReview ? 1 : 0;
  }
  throw new Error('COMMAND_REQUIRED: scan|audit');
}

module.exports = { MAX_SCAN_BYTES, scanMemoryText, sanitizeHidden, auditFiles, walkMarkdown, readTextFile, detectRepetitionFlood };
if (require.main === module) {
  try { process.exitCode = cli(process.argv.slice(2)); }
  catch (error) { console.error('MEMORY_RISK_FAILED: ' + (/^[A-Z0-9_|: -]+$/.test(error.message) ? error.message : 'IO_OR_INPUT_ERROR')); process.exitCode = 2; }
}
