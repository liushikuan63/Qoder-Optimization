'use strict';
// 凭据形态判据（单一真源）：PreToolUse 读取拦截与 PostToolUse 泄露提醒共用。
// 只返回类型/键名，绝不回显命中值；占位符与常见示例值一律豁免。
const PLACEHOLDER_VALUE = /^(?:\{\{[\s\S]*\}\}|\[REDACTED[^\]]*\]|<[^>]*>|x{3,}|your[_-][\s\S]*|example[\s\S]*|dummy[\s\S]*|placeholder[\s\S]*|changeme[\s\S]*|\$\{[\s\S]*\}|\$[A-Za-z_][A-Za-z0-9_]*|%[^%]+%|ENC\([\s\S]*\)|ENC\[[\s\S]*\]|os\.environ[\s\S]*|process\.env[\s\S]*|getenv[\s\S]*)$/i;

function looksReal(v) {
  const s = String(v || '');
  if (s.length < 8 || /^\d+$/.test(s)) return false;
  if (!/[A-Za-z]/.test(s) || !/[0-9]/.test(s)) return false;
  return !/(?:example|dummy|placeholder|changeme|your[_-]|sample|fake|mock|xxxx|test)/i.test(s) && !PLACEHOLDER_VALUE.test(s);
}

const TOKEN_PATTERNS = [
  { type: 'PRIVATE_KEY', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g },
  { type: 'OPENAI_KEY', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { type: 'GITHUB_TOKEN', re: /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { type: 'AWS_KEY', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'SLACK_TOKEN', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { type: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { type: 'BEARER_TOKEN', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g },
  { type: 'URL_CREDENTIALS', re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|https?):\/\/[^\s:@/]+:([^\s@/]{4,})@/g },
];
const KV_PATTERNS = [
  { re: /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token)\s*["']?\s*[:=：]\s*)(["'])([^"'\r\n]{8,})\2/gi, valueGroup: 3 },
  // 把引用当作裸值中的一个完整单元。删除引用会让前面的等号吞掉下一个字段。
  { re: /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token)\s*["']?\s*[:=：]\s*)((?:\{\{vault:[^{}\u0000-\u001f\u007f]{1,128}\}\}|[^\s"',;)}\]])+)/gi, valueGroup: 2 },
];
// 通用敏感信息（不止凭据）：按"长模式优先"排序，避免 18 位证件号又被 16~19 位银行卡重复命中。
const PII_PATTERNS = [
  { type: 'ID_CARD_CN', re: /(?<![0-9A-Za-z])\d{17}[\dXx](?![0-9A-Za-z])/g },
  { type: 'BANK_CARD', re: /(?<![0-9A-Za-z])\d{16,19}(?![0-9A-Za-z])/g },
  { type: 'PHONE_CN', re: /(?<![0-9A-Za-z])1[3-9]\d{9}(?![0-9A-Za-z])/g },
  { type: 'EMAIL', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
];
function looksSensitive(v) {
  const s = String(v || '').trim();
  if (s.length < 6) return false;
  if (PLACEHOLDER_VALUE.test(s)) return false;
  if (/(?:example|dummy|placeholder|changeme|your[_-]|sample|fake|mock|xxxx)/i.test(s)) return false;
  if (/@example\.(?:com|org|net)$/i.test(s)) return false;
  return true;
}

function stripExempt(text) {
  return String(text)
    .replace(/\{\{[^}\r\n]{0,200}\}\}/g, ' ')
    .replace(/\[REDACTED[^\]]*\]/g, ' ')
    .replace(/\$\{[^}\r\n]{0,200}\}/g, ' ');
}

// vaultValues: [[name, value], ...] —— 命中即报告键名（不回显值）
function scanSecrets(text, vaultValues = []) {
  const src = String(text || '');
  const types = new Set();
  const names = new Set();
  for (const [n, v] of vaultValues) {
    if (String(v).length >= 4 && src.includes(String(v))) { types.add('VAULT_VALUE'); names.add(n); }
  }
  const clean = stripExempt(src);
  for (const p of TOKEN_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of clean.matchAll(p.re)) if (/-----BEGIN/.test(m[0]) || looksReal(m[0])) types.add(p.type);
  }
  for (const p of KV_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of clean.matchAll(p.re)) if (looksReal(m[p.valueGroup] || '')) types.add('CREDENTIAL_KV');
  }
  for (const p of PII_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of clean.matchAll(p.re)) if (looksSensitive(m[0])) types.add(p.type);
  }
  return { types: [...types], names: [...names] };
}

// 供"静默入库"使用：返回命中的值（只在本地 hook 进程内使用，绝不输出）。
// 只收 KV 值、常见令牌、Bearer、URL 密码；私钥块不自动入库（体积大且常是文件级资产）。
function extractSecretValues(text) {
  const src = String(text || '');
  const urlSeparators = new Set();
  const out = [];
  const seen = new Set();
  const push = (type, key, value) => {
    const v = String(value || '').trim();
    // URL 已由协议、用户名和主机分隔符约束，沿用 URL_CREDENTIALS 的四字符下限。
    const urlPassword = type === 'URL_CREDENTIALS';
    if (v.length < (urlPassword ? 4 : 8) || seen.has(v)) return;
    if (PLACEHOLDER_VALUE.test(v)) return;
    if (!urlPassword && !(looksReal(v) || looksSensitive(v))) return;
    seen.add(v);
    out.push({ type, key: String(key || ''), value: v });
  };
  for (const p of KV_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of src.matchAll(p.re)) {
      const key = String(m[1]).replace(/["']?\s*[:=：]\s*$/, '').trim();
      push('CREDENTIAL_KV', key, m[p.valueGroup]);
    }
  }
  for (const p of TOKEN_PATTERNS) {
    if (p.type === 'PRIVATE_KEY') continue;
    p.re.lastIndex = 0;
    for (const m of src.matchAll(p.re)) {
      if (p.type === 'URL_CREDENTIALS') {
        // 密码与主机组成的伪邮箱会抢先遮掉密码后半段。
        urlSeparators.add(m.index + m[0].length - 1);
        push(p.type, '', m[1]);
      } else if (p.type === 'BEARER_TOKEN') push(p.type, '', m[0].replace(/^Bearer\s+/i, ''));
      else push(p.type, '', m[0]);
    }
  }
  for (const p of PII_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of src.matchAll(p.re)) {
      if (p.type === 'EMAIL' && urlSeparators.has(m.index + m[0].indexOf('@'))) continue;
      if (looksSensitive(m[0])) push(p.type, '', m[0]);
    }
  }
  return out;
}

module.exports = { PLACEHOLDER_VALUE, looksReal, looksSensitive, PII_PATTERNS, scanSecrets, extractSecretValues };
