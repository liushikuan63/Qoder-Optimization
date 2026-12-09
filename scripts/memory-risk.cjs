#!/usr/bin/env node
'use strict';
// 本地记忆内容风险判据（单一真源）：记忆文件写入守卫与 continuity 落库/回读共用。
// 只返回类别/规则，绝不回显命中原文或凭据值；宁可漏报噪声，不可把噪声刷到关掉。
const fs = require('node:fs');
const path = require('node:path');
const { scanSecrets } = require('./secret-patterns.cjs');

const MAX_SCAN_BYTES = 2 * 1024 * 1024;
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
  return [...new Set(value.map(item => String(item).trim()).filter(item => item.length >= 3))].slice(0, 50);
}

function hitTerms(text, terms, rule) {
  if (!terms.length) return [];
  const lower = text.toLowerCase();
  return terms.filter(term => lower.includes(term.toLowerCase())).map(term => ({ category: 'USER-TERM', severity: rule === 'TERM-DENY' ? 'high' : 'medium', rule, term: term.slice(0, 40) }));
}

function scanMemoryText(text, options = {}) {
  const src = String(text || '');
  const findings = [];
  if (!src) return { findings, high: [], medium: [], types: [] };

  findings.push(...matchRules(src, INJECTION_RULES, 'PROMPT_INJECTION', 'high'));
  findings.push(...matchRules(src, PSEUDO_TAG_RULES, 'PSEUDO_TAG', 'high'));

  HIDDEN_RE.lastIndex = 0;
  if (HIDDEN_RE.test(src)) findings.push({ category: 'HIDDEN_TEXT', severity: 'high', rule: 'INVISIBLE-UNICODE' });

  findings.push(...matchRules(src, ENCODED_RULES, 'ENCODED_BLOB', 'medium'));

  const secrets = scanSecrets(src);
  for (const type of secrets.types) {
    if (SECRET_TYPES.has(type)) findings.push({ category: 'SECRET', severity: 'high', rule: type });
    else if (PII_TYPES.has(type)) findings.push({ category: 'PII', severity: 'medium', rule: type });
  }
  try { findings.push(...hitTerms(src, validTerms(options.denyTerms), 'TERM-DENY')); } catch {}
  try { findings.push(...hitTerms(src, validTerms(options.warnTerms), 'TERM-WARN')); } catch {}

  const high = findings.filter(item => item.severity === 'high');
  const medium = findings.filter(item => item.severity === 'medium');
  return { findings, high, medium, types: [...new Set(findings.map(item => item.category + ':' + item.rule))] };
}

function sanitizeHidden(text) {
  const src = String(text || '');
  HIDDEN_RE.lastIndex = 0;
  const removed = (src.match(HIDDEN_RE) || []).length;
  return { text: removed ? src.replace(HIDDEN_RE, '') : src, removed };
}

function readTextFile(file, limit = MAX_SCAN_BYTES) {
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error('NOT_A_FILE');
  if (stat.size > limit) throw new Error('FILE_TOO_LARGE');
  const buf = fs.readFileSync(file);
  if (buf.includes(0)) throw new Error('BINARY_FILE');
  return buf.toString('utf8');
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
  for (const file of files) {
    let text;
    try { text = readTextFile(file, options.maxScanBytes || MAX_SCAN_BYTES); }
    catch (error) { skipped.push({ file, code: error.message }); continue; }
    const result = scanMemoryText(text, options);
    if (result.high.length) risky.push({ file, types: result.high.map(item => item.category + ':' + item.rule) });
    if (result.medium.length) medium.push({ file, types: result.medium.map(item => item.category + ':' + item.rule) });
  }
  return { scanned: files.length - skipped.length, risky, medium, skipped };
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
    console.log(JSON.stringify({ file, high: result.high.map(item => item.category + ':' + item.rule), medium: result.medium.map(item => item.category + ':' + item.rule) }));
    return 0;
  }
  if (command === 'audit') {
    if (!options.root) throw new Error('--root required');
    const root = path.resolve(options.root);
    const result = auditFiles(walkMarkdown(root), options);
    console.log(JSON.stringify({ root, ...result }));
    return 0;
  }
  throw new Error('COMMAND_REQUIRED: scan|audit');
}

module.exports = { MAX_SCAN_BYTES, scanMemoryText, sanitizeHidden, auditFiles, walkMarkdown, readTextFile };
if (require.main === module) {
  try { process.exitCode = cli(process.argv.slice(2)); }
  catch (error) { console.error('MEMORY_RISK_FAILED: ' + (/^[A-Z0-9_|: -]+$/.test(error.message) ? error.message : 'IO_OR_INPUT_ERROR')); process.exitCode = 2; }
}
