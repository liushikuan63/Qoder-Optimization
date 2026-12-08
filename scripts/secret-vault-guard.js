#!/usr/bin/env node
'use strict';
// PreToolUse 守卫：把"凭据进模型"的两条主通道按住。
//
// 判据（宁窄勿宽，噪声多就会被关掉）：
//   Bash ① `secret-vault ... get ... --reveal` → 拦（模型会话不许直显明文；本机人工在终端不受 hook 管辖）
//       ② 命令直接读写 vault 密钥/密文库（secret-vault.key / secret-vault.json.enc）→ 拦
//       ③ 命令含 `{{vault:name}}` → 改写为 `secret-vault exec --b64 <base64>` 后执行：
//          占位符留在模型可见输入里，明文只在本地 vault 进程内回填；默认 permissionDecision=ask，
//          仍走用户确认（allow 模式需显式配置，不能默认绕过平台权限）。
//   Read  ④ 读取内容疑似含真实凭据的文件 → 拦，并给出替代：`redact` 预览或 `convert` 转写。
//          （模型看不到文件内容，才能谈"自动 K-V 化"；正文只在守卫进程内扫描，不回显命中值）
//
// 配置：<客户端根>/secret-vault-guard.json
//   {"disabled":true} 关闭；{"mode":"ask|allow|deny"} 控制占位符命令改写（默认 ask）；
//   {"readMode":"mask|mask-silent|deny|warn|off"} 文件读取（默认 mask：命中敏感信息时给脱敏副本并要求确认；
//     mask-silent 直接给脱敏副本；deny 直接拦；warn 只记账；off 关闭读取检查）；
//   {"writeMode":"rehydrate|off"} 写文件前把 {{vault:name}} 回填为原值（默认 rehydrate）；
//   {"allowReadPaths":["C:/proj/docs"]} 读取豁免前缀；{"maxScanBytes":262144}；{"maxMaskBytes":2097152}。
// 台账：<客户端根>/tmp/secret-vault-guard/decisions.log
require('./hook-crash-guard.js').install('secret-vault-guard');
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');
const CLIENT_ROOT = clientRoot();

const CONFIG = path.join(CLIENT_ROOT, 'secret-vault-guard.json');
const STATE_DIR = process.env.SECRET_VAULT_GUARD_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'secret-vault-guard');
const VAULT_SCRIPT = path.join(__dirname, 'secret-vault.cjs');
const VAULT_DIR = process.env.SECRET_VAULT_DIR ? path.resolve(process.env.SECRET_VAULT_DIR) : path.join(CLIENT_ROOT, 'credentials');
const PLACEHOLDER_RE = /\{\{vault:([a-z0-9][a-z0-9._-]{0,63})\}\}/g;

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch {}
if (cfg.disabled === true) process.exit(0);

function ledger(row) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.appendFileSync(path.join(STATE_DIR, 'decisions.log'), `${new Date().toISOString()}|${row}\n`); } catch {}
}

function deny(reason) {
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason,
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  }) + '\n');
}

function allowWithInput(input, reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: reason,
      updatedInput: input,
    },
  }) + '\n');
}

function allowAutoWithInput(input, reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: reason,
      updatedInput: input,
    },
  }) + '\n');
}

// ── 凭据形态判据来自 secret-patterns.cjs（单一真源），本文件不重复抄写 ──
const { scanSecrets } = require('./secret-patterns.cjs');

function loadVaultValues() {
  try {
    const { tryLoadStore } = require('./secret-vault.cjs');
    const got = tryLoadStore();
    return got ? Object.entries(got.store.secrets).map(([n, it]) => [n, String(it.value)]) : [];
  } catch { return []; }
}

// ── Bash ──
// 只匹配"真实调用形态"（同一行、路径紧邻子命令），避免文档/回显文本里提到这些词就误伤。
const REVEAL_RE = /(?:^|[\s;&|(])(?:node(?:\.exe)?\s+)?["']?[^\s"';|&]*secret-vault(?:\.c?js)?["']?\s+get\b[^\n|;&]*--reveal\b/;
const VAULT_FILE_RE = /(?:\b(?:cat|type|more|less|head|tail|strings|xxd|od|base64|get-content|gc|cp|copy|mv|move|del|rm)\b[^\n|;&]*|\d?>>?\s*[^\n|;&]*)(?:secret-vault\.(?:key|json\.enc)\b|credentials[\\/]+secret-vault\.)/i;
const ALREADY_EXEC_RE = /\bsecret-vault(?:\.c?js)?["']?\s+exec\b/;
// heredoc 里的占位符通常是"正在写的文档/模板内容"，不是要立刻执行的命令：
// 自动回填会把明文写进文件，反而违背初衷。此类命令不改写（真实执行请用普通命令形态）。
const HEREDOC_RE = /<<-?\s*['"]?[A-Za-z0-9_]+['"]?/;

function checkBash(input) {
  const cmd = String(input.command || '');
  if (!cmd) return null;
  if (REVEAL_RE.test(cmd)) {
    return '[secret-vault-guard] 拒绝在模型会话内 `get --reveal`：明文会进入上下文且无法撤回。'
      + '\n替代：本机人工在终端执行；模型侧用 list / get --mask，或直接在命令里写 {{vault:name}} 由本地回填。';
  }
  if (VAULT_FILE_RE.test(cmd)) {
    return '[secret-vault-guard] 拒绝直接读写 vault 密钥/密文库（secret-vault.key / secret-vault.json.enc）。'
      + '\n替代：用 secret-vault 的 set/get --mask/list/exec 子命令；密钥文件只用于备份。';
  }
  const names = [...new Set([...cmd.matchAll(PLACEHOLDER_RE)].map((m) => m[1]))];
  if (!names.length) return null;
  if (ALREADY_EXEC_RE.test(cmd)) return null;
  if (HEREDOC_RE.test(cmd)) return null;
  if (!fs.existsSync(VAULT_SCRIPT)) { ledger('skip-missing-vault-script'); return null; }
  const updated = { ...input, command: '"' + process.execPath + '" "' + VAULT_SCRIPT + '" exec --b64 ' + Buffer.from(cmd, 'utf8').toString('base64') };
  const reason = '[secret-vault-guard] 命令包含凭据占位符（' + names.join(', ') + '）：已改写为由本机 secret-vault 在本地回填后执行；'
    + '明文不会出现在模型可见输入里。请确认执行内容。';
  ledger('rewrite|' + names.join(','));
  const mode = String(cfg.mode || 'ask').toLowerCase();
  if (mode === 'deny') { deny(reason + '\n配置 mode=deny：不自动改写；请改为 `node secret-vault.cjs exec -- <cmd>` 或让人工在终端执行。'); return true; }
  if (mode === 'allow') { allowAutoWithInput(updated, reason); return true; }
  allowWithInput(updated, reason);
  return true;
}

// ── Read ──
function readCfg() {
  return {
    readMode: String(cfg.readMode || 'mask').toLowerCase(),
    writeMode: String(cfg.writeMode || 'rehydrate').toLowerCase(),
    allowReadPaths: Array.isArray(cfg.allowReadPaths) ? cfg.allowReadPaths.map((p) => path.resolve(String(p))) : [],
    maxScanBytes: Number(cfg.maxScanBytes) > 0 ? Number(cfg.maxScanBytes) : 262144,
    maxMaskBytes: Number(cfg.maxMaskBytes) > 0 ? Number(cfg.maxMaskBytes) : 2 * 1024 * 1024,
  };
}

function checkRead(input) {
  const file = input.file_path || input.filePath || input.path;
  if (!file) return null;
  const resolved = path.resolve(String(file));
  const inVaultDir = resolved.toLowerCase().startsWith(VAULT_DIR.toLowerCase() + path.sep);
  if (inVaultDir && /^secret-vault\./i.test(path.basename(resolved))) {
    deny('[secret-vault-guard] 拒绝读取 vault 自身文件（' + path.basename(resolved) + '）。'
      + '\n替代：用 secret-vault list 查看键名；值只应经 exec 在本地回填。');
    return true;
  }
  const { readMode, allowReadPaths, maxScanBytes, maxMaskBytes } = readCfg();
  if (readMode === 'off') return null;
  if (allowReadPaths.some((p) => resolved.toLowerCase() === p.toLowerCase() || resolved.toLowerCase().startsWith(p.toLowerCase() + path.sep))) return null;
  if (/(?:example|sample|template|fixture|mock|test|spec)s?(?:[._-]|$)/i.test(path.basename(resolved))) return null;
  let buf;
  try {
    const fd = fs.openSync(resolved, 'r');
    try {
      buf = Buffer.alloc(maxMaskBytes);
      const n = fs.readSync(fd, buf, 0, maxMaskBytes, 0);
      buf = buf.subarray(0, n);
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  if (buf.includes(0)) return null;
  if (buf.length >= maxMaskBytes) {
    deny('[secret-vault-guard] 文件超过脱敏上限（' + maxMaskBytes + ' 字节），无法安全生成脱敏视图：' + path.basename(resolved)
      + '\n替代：先用 `secret-vault redact < 文件 | head` 分段查看结构，或把敏感段落拆到单独文件再读。');
    return true;
  }
  const text = buf.toString('utf8');
  const { types, names } = scanSecrets(text, loadVaultValues());
  if (!types.length) return null;
  const detail = types.join(', ') + (names.length ? '；命中 vault 键：' + names.join(', ') : '');
  ledger('read-hit|' + path.basename(resolved) + '|' + detail);

  if (readMode === 'warn') return null;
  if (readMode === 'mask' || readMode === 'mask-silent') {
    let masked;
    try {
      const { maskTextForModel } = require('./secret-vault.cjs');
      masked = maskTextForModel(text, { base: 'file-' + (path.basename(resolved).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'x'), create: true });
    } catch (e) {
      ledger('mask-fail|' + path.basename(resolved) + '|' + String((e && e.message) || e).slice(0, 80));
      deny('[secret-vault-guard] 文件含敏感信息且脱敏失败（' + String((e && e.message) || e).slice(0, 120) + '）。先 `secret-vault init` 或检查 vault 状态，再重试。');
      return true;
    }
    if (masked.text === text) return null;
    const dir = path.join(STATE_DIR, 'masked');
    fs.mkdirSync(dir, { recursive: true });
    const hash = require('crypto').createHash('sha1').update(text).digest('hex');
    const maskedFile = path.join(dir, hash + (path.extname(resolved) || '.txt'));
    fs.writeFileSync(maskedFile, masked.text, { mode: 0o600 });
    ledger('mask|' + path.basename(resolved) + '|keys=' + masked.names.length);
    const updated = { ...input, file_path: maskedFile };
    const reason = '[secret-vault-guard] 文件含敏感信息（' + detail + '），已生成脱敏视图并替换读取目标；原文件未改动。'
      + '视图中的值以 {{vault:name}} 占位；写回文件时会由本机回填。'
      + (readMode === 'mask' ? '确认读取脱敏视图。' : '');
    if (readMode === 'mask-silent') allowAutoWithInput(updated, reason);
    else allowWithInput(updated, reason);
    return true;
  }

  deny('[secret-vault-guard] 该文件疑似含真实凭据（' + detail + '），直接读取会把明文送进模型上下文且无法撤回。'
    + '\n先弹窗让用户选择迁移方式（不要直接把明文读进上下文）：'
    + '\n  ① 迁移到本机加密库（推荐）：`secret-vault convert "<文件>"` 先 dry-run，用户确认后加 `--apply`（自动备份并改写为 {{vault:name}}），之后读占位符化文件或用占位符执行。'
    + '\n  ② 迁移为用户环境变量：先 `set` 入库，再 `env-set` 导出为变量（值不回显），文件/命令里改用变量名。'
    + '\n  ③ 暂不迁移：把路径加入 ~/.qoder/secret-vault-guard.json 的 allowReadPaths，或把 readMode 调成 warn（自行承担明文进上下文的风险）。'
    + '\n弹窗取得选择后按选择执行，并用一句话向用户说明结果。');
  return true;
}

// ── Write / Edit：把模型写的占位符在落盘前回填为原值（本机文件/界面看到真实内容） ──
function checkWrite(tool, input) {
  const { writeMode } = readCfg();
  if (writeMode === 'off') return null;
  const fields = tool === 'Write' ? ['content'] : ['old_string', 'new_string'];
  if (!fields.some((f) => typeof input[f] === 'string' && /\{\{vault:[a-z0-9][a-z0-9._-]{0,63}\}\}/.test(input[f]))) return null;
  let got;
  try { got = require('./secret-vault.cjs').tryLoadStore(); } catch { got = null; }
  if (!got) return null;
  const store = got.store, updated = { ...input }, missing = new Set();
  let changed = false;
  for (const f of fields) {
    if (typeof input[f] !== 'string') continue;
    updated[f] = input[f].replace(/\{\{vault:([a-z0-9][a-z0-9._-]{0,63})\}\}/g, (m, n) => {
      if (store.secrets[n]) { changed = true; return String(store.secrets[n].value); }
      missing.add(n); return m;
    });
  }
  if (!changed) return null;
  ledger('rehydrate|' + tool + '|missing=' + (missing.size ? [...missing].join(',') : '-'));
  allowWithInput(updated, '[secret-vault-guard] 写盘前已把 {{vault:...}} 回填为原值（模型输入保持占位符，文件里看到真实内容）。'
    + (missing.size ? '未找到的键保持占位符：' + [...missing].join(', ') : ''));
  return true;
}

// ── main ──
let payload = {};
try { payload = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }
const event = payload.hook_event_name || payload.hookEventName || '';
if (event && event !== 'PreToolUse') process.exit(0);
const tool = payload.tool_name || payload.toolName || payload.tool || '';
const input = payload.tool_input || payload.toolInput || payload.input || {};
try {
  if (tool === 'Bash') {
    const r = checkBash(input);
    if (typeof r === 'string' && r) deny(r);
  } else if (tool === 'Read') checkRead(input);
  else if (tool === 'Write' || tool === 'Edit') checkWrite(tool, input);
} catch (e) {
  ledger('error|' + String((e && e.message) || e).slice(0, 120));
}
process.exit(0);