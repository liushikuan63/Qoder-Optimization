#!/usr/bin/env node
'use strict';
// 合并 PreToolUse 守卫为单入口。
// WHY：Qoder 在 Windows 上把每个 hook 都用 Git Bash 包一层执行，一次工具调用会并发拉起 6~12 个
// MSYS 进程。MSYS2 的挂载表共享段（\BaseNamedObjects\msys-2.0S5-<key>）若在首个进程初始化中途
// 被杀，version 永远停在 0xFFFFFFFF，之后每个 bash 自旋 ~15.7s 后 add_item("/") 报 EPERM。
// 这里用 node 原生 spawnSync 串行调用原守卫，守卫逻辑零改动，只把每次工具调用的 MSYS 进程数从 N 降到 1。
// 关掉：~/.qoder/pre-tool-dispatcher.json 写 {"disabled":true}
// 台账：~/.qoder/tmp/pre-tool-dispatcher/decisions.log
require('./hook-crash-guard.js').install('pre-tool-dispatcher');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const os = require('os');
const { clientRoot } = require('./client-root.js');
const CLIENT_ROOT = clientRoot();

const STATE_DIR = process.env.PRE_TOOL_DISPATCHER_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'pre-tool-dispatcher');
const LEDGER = path.join(STATE_DIR, 'decisions.log');
const CONFIG = path.join(CLIENT_ROOT, 'pre-tool-dispatcher.json');
const PER_GUARD_TIMEOUT = Number(process.env.PRE_TOOL_GUARD_TIMEOUT_MS || 8000);
const MAX_REASON = 4000;
const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const INVALID_INPUT = '[memory-risk-guard] PreToolUse 输入为空、格式无效或达到读取上限，无法完整确认写入目标。请核对原始请求。';

// 顺序与原 settings.json 中 PreToolUse 的条目顺序一致；matcher 为空表示所有工具。
const GUARDS = [
  { name: 'secret-vault-guard', file: path.join(__dirname, 'secret-vault-guard.js'), matcher: /^Bash$|^Read$|^Write$|^Edit$/ },
  { name: 'memory-risk-guard', file: path.join(__dirname, 'memory-risk-guard.js'), matcher: /^(Write|Edit|MultiEdit|Bash|mcp_call|(?:mcp__qoder-memory__)?UpdateMemory)$/ },
  { name: 'edit-guard', file: path.join(__dirname, 'edit-guard.js'), matcher: null },
  { name: 'huge-output-guard', file: path.join(__dirname, 'huge-output-guard.js'), matcher: null },
  { name: 'commit-scope-guard', file: path.join(__dirname, 'commit-scope-guard.js'), matcher: null },
  { name: 'cua-cursor-guard', file: path.join(__dirname, 'cua-cursor-guard.js'), matcher: /mcp_call|mcp__cua[_-]?(?:driver|computer[_-]?use)__.*|^Bash$/ },
  { name: 'risky-match-guard', file: path.join(__dirname, 'risky-match-guard.js'), matcher: null },
  { name: 'win-path-guard', file: path.join(__dirname, 'win-path-guard.js'), matcher: /^Bash$/ },
  { name: 'svn-sync-guard', file: path.join(__dirname, 'svn-sync-guard.js'), matcher: null },
];

function ledger(row) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LEDGER, `${new Date().toISOString()}|${row}\n`);
  } catch (e) {}
}

function readStdin() {
  const chunks = [];
  const block = Buffer.alloc(65536);
  let size = 0;
  while (size < MAX_INPUT_BYTES) {
    const count = fs.readSync(0, block, 0, Math.min(block.length, MAX_INPUT_BYTES - size), null);
    if (count === 0) return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    chunks.push(Buffer.from(block.subarray(0, count)));
    size += count;
  }
  throw new Error('HOOK_INPUT_LIMIT');
}

function parseJsonLines(s) {
  const out = [];
  for (const line of String(s || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch (e) {}
  }
  return out;
}

function clip(s) {
  const t = String(s || '');
  return t.length > MAX_REASON ? t.slice(0, MAX_REASON) + '\n…(已截断)' : t;
}

function toolCwd(payload, input) {
  const value = input.cwd || input.workdir || input.working_directory || input.dir_path || payload.cwd;
  return typeof value === 'string' && value.trim() ? path.resolve(value) : process.cwd();
}

function memoryStoreRoots() {
  const home = path.resolve(process.env.HOME || process.env.USERPROFILE || os.homedir());
  const onDDrive = process.platform === 'win32' && fs.existsSync(['D:', ''].join(path.sep));
  const contextDefault = onDDrive ? ['D:', 'qoder-data', 'context-governor'].join(path.sep) : path.join(home, '.qoder', 'context-governor');
  const continuityDefault = onDDrive ? ['D:', 'qoder-data', 'context-continuity'].join(path.sep) : path.join(home, '.qoder', 'context-continuity');
  return [
    { kind: 'qoder', root: CLIENT_ROOT },
    { kind: 'qoder', root: path.join(home, '.qoder') },
    { kind: 'qoder', root: path.join(home, '.qoder-cn') },
    { kind: 'context', root: process.env.CONTEXT_GOVERNOR_DATA || contextDefault },
    { kind: 'context', root: contextDefault },
    { kind: 'continuity', root: process.env.CONTINUITY_STORE || continuityDefault },
    { kind: 'continuity', root: continuityDefault },
  ].map(item => ({ ...item, root: path.resolve(item.root) }));
}

function protectedWritePath(value, cwd) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const file = path.resolve(cwd, value);
  const qoderRoots = [CLIENT_ROOT, ...memoryStoreRoots().filter(item => item.kind === 'qoder').map(item => item.root)];
  for (const root of new Set(qoderRoots)) {
    const normalizedRoot = path.resolve(root);
    const relative = path.relative(normalizedRoot, file).replace(/\\/g, '/');
    if (/^memory(?:\/|$)/i.test(relative)
      || /^projects\/[^/]+\/memory(?:\/|$)/i.test(relative)
      || /^memory-risk-guard\.json$/i.test(relative)
      || /^context-risk-guard\.json$/i.test(relative)
      || /^pre-tool-dispatcher\.json$/i.test(relative)
      || /^post-tool-dispatcher\.json$/i.test(relative)
      || /^memories\/db\/memory\.db(?:-(?:wal|shm|journal))?$/i.test(relative)) return true;
  }
  for (const item of memoryStoreRoots()) {
    const relative = path.relative(item.root, file).replace(/\\/g, '/');
    if (item.kind === 'context' && /^ledgers\/[a-z0-9._-]{1,120}\.db(?:-(?:wal|shm|journal))?$/i.test(relative)) return true;
    if (item.kind === 'continuity' && /^[a-f0-9]{20}\/[a-f0-9]{20}\/continuity\.sqlite(?:-(?:wal|shm|journal))?$/i.test(relative)) return true;
    if (item.kind === 'continuity' && /^[a-f0-9]{20}\/[a-f0-9]{20}\/records\/[a-f0-9]{64}\.json$/i.test(relative)) return true;
  }
  return false;
}

function shellParts(command) {
  const parts = [];
  let quote = '';
  let escaped = false;
  let start = 0;
  let separatorBefore = '';
  for (let index = 0; index < command.length; index++) {
    const character = command[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    let separator = '';
    if ((character === '&' || character === '|') && command[index + 1] === character) {
      separator = character + character;
      index++;
    } else if (character === ';' || character === '|' || character === '\n') separator = character;
    if (!separator) continue;
    const end = index + 1 - separator.length;
    parts.push({ text: command.slice(start, end), separatorBefore });
    start = index + 1;
    separatorBefore = separator;
  }
  parts.push({ text: command.slice(start), separatorBefore });
  return parts;
}

function shellWords(text) {
  return (text.match(/(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|`[^`]*`|[^\s;&|<>]+)/g) || [])
    .map(word => word.replace(/^(?:"([\s\S]*)"|'([\s\S]*)'|`([\s\S]*)`)$/, (_, double, single, backtick) => double ?? single ?? backtick));
}

function shellChangeDirectory(text, cwd) {
  const words = shellWords(text);
  const command = path.basename(words[0] || '').toLowerCase();
  if (!['cd', 'pushd', 'set-location'].includes(command)) return cwd;
  const target = words.slice(1).find(word => !word.startsWith('-'));
  return target ? path.resolve(cwd, target) : cwd;
}

function hasShellInputRedirect(text) {
  let quote = '';
  let escaped = false;
  for (const character of text) {
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') quote = character;
    else if (character === '<') return true;
  }
  return false;
}

function hasShellCommandSubstitution(text) {
  let quote = '';
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (quote !== "'" && character === '$' && text[index + 1] === '(') return true;
      if (character === quote) quote = '';
      continue;
    }
    if (character === '`') return true;
    if (character === '$' && text[index + 1] === '(') return true;
    if (character === '"' || character === "'") quote = character;
  }
  return false;
}

function hasShellOutputRedirect(text) {
  let quote = '';
  let escaped = false;
  let inDoubleBracket = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    if (text.slice(index, index + 2) === '[[') { inDoubleBracket = true; index++; continue; }
    if (text.slice(index, index + 2) === ']]') { inDoubleBracket = false; index++; continue; }
    if (character === '>' && !inDoubleBracket) return true;
  }
  return false;
}

function sqlMayWrite(sql) {
  const writes = new Set(['insert', 'update', 'delete', 'replace', 'create', 'drop', 'alter', 'vacuum', 'reindex', 'analyze', 'attach', 'detach']);
  const statements = [];
  let statement = '';
  let quote = '';
  let depth = 0;
  for (let index = 0; index < sql.length; index++) {
    const character = sql[index];
    if (quote) {
      if (character === quote) {
        if (sql[index + 1] === quote) { statement += '  '; index++; continue; }
        quote = '';
      }
      statement += ' ';
      continue;
    }
    if ((character === '-' && sql[index + 1] === '-') || (character === '/' && sql[index + 1] === '*')) {
      const lineComment = character === '-';
      index += 1;
      while (index + 1 < sql.length && (lineComment ? sql[index + 1] !== '\n' : !(sql[index] === '*' && sql[index + 1] === '/'))) index++;
      statement += ' ';
      continue;
    }
    if (character === "'" || character === '"' || character === '`' || character === '[') {
      quote = character === '[' ? ']' : character;
      statement += ' ';
      continue;
    }
    if (character === '(') depth++;
    if (character === ')') depth = Math.max(0, depth - 1);
    if (character === ';' && depth === 0) {
      statements.push(statement);
      statement = '';
    } else statement += character;
  }
  statements.push(statement);

  for (const value of statements) {
    const tokens = value.match(/[a-z_][a-z0-9_$]*|[()=]/gi) || [];
    if (!tokens.length) continue;
    const words = [];
    let depth = 0;
    for (const token of tokens) {
      if (token === ')') depth = Math.max(0, depth - 1);
      if (/^[a-z_]/i.test(token)) words.push({ word: token.toLowerCase(), depth });
      if (token === '(') depth++;
    }
    if (!words.length) continue;
    let verb = words[0].word;
    if (verb === 'explain') continue;
    if (verb === 'with') verb = words.find(token => token.depth === 0 && ['select', ...writes].includes(token.word))?.word;
    if (writes.has(verb)) return true;
    if (verb === 'pragma' && /\b(?:optimize)\b|=|\(/i.test(value)) return true;
  }
  return false;
}

function sqliteInputMayWrite(text, separatorBefore) {
  const words = shellWords(text);
  const index = words.findIndex(word => /^sqlite3(?:\.exe)?$/i.test(path.basename(word)));
  if (index < 0) return false;
  let cursor = index + 1;
  let indirect = false;
  const valueOptions = new Set(['-init', '-cmd', '-separator', '-nullvalue', '-lookaside']);
  while (cursor < words.length && words[cursor].startsWith('-')) {
    const option = words[cursor].split('=')[0].toLowerCase();
    if (option === '-init' || option === '-cmd') indirect = true;
    cursor += valueOptions.has(option) && !words[cursor].includes('=') ? option === '-lookaside' ? 4 : 2 : 1;
  }
  const database = words[cursor];
  if (!database) return false;
  const tail = words.slice(cursor + 1);
  return indirect || separatorBefore === '|' || hasShellInputRedirect(text)
    || hasShellCommandSubstitution(text)
    || /(?:^|[\s"'`])\.(?:read|import|restore|load|open|shell|system|output|once|save)\b/i.test(tail.join(' '))
    || sqlMayWrite(tail.join(' '));
}

function sqliteDatabaseArgument(words, commandIndex) {
  let cursor = commandIndex + 1;
  const valueOptions = new Set(['-cmd', '-init', '-separator', '-nullvalue', '-lookaside']);
  while (cursor < words.length && words[cursor].startsWith('-')) {
    const option = words[cursor].split('=')[0].toLowerCase();
    cursor += valueOptions.has(option) && !words[cursor].includes('=') ? option === '-lookaside' ? 4 : 2 : 1;
  }
  return words[cursor] === '--' ? words[cursor + 1] : words[cursor];
}

// MCP lazy loading wraps the actual memory tool in mcp_call. Keep the
// dispatcher fail-closed decision aligned with the child guard by unwrapping
// only the declared toolName + arguments shape.
function normalizeToolEvent(payload) {
  const outerTool = payload.tool_name || payload.toolName || payload.tool || '';
  const outerInput = payload.tool_input || payload.toolInput || payload.input || {};
  if (/^mcp_call$/i.test(String(outerTool)) && outerInput && typeof outerInput === 'object' && !Array.isArray(outerInput)) {
    const innerTool = outerInput.toolName || outerInput.tool_name;
    const innerInput = outerInput.arguments ?? outerInput.tool_input ?? outerInput.input;
    if (typeof innerTool === 'string' && innerTool.trim()
      && innerInput && typeof innerInput === 'object' && !Array.isArray(innerInput)) {
      return { tool: innerTool, input: innerInput, wrapped: true };
    }
  }
  return { tool: outerTool, input: outerInput, wrapped: false };
}

function memoryWriteMayNeedGuard(payload, depth = 0) {
  const normalized = normalizeToolEvent(payload);
  const input = normalized.input;
  const tool = String(normalized.tool || '');
  if (/^(?:mcp__qoder-memory__)?UpdateMemory$/.test(tool)) return true;
  const cwd = toolCwd(payload, input);
  if (['Write', 'Edit', 'MultiEdit'].includes(tool)) {
    return protectedWritePath(input.file_path || input.filePath || input.path, cwd);
  }
  if (tool !== 'Bash') return false;
  const command = String(input.command || input.cmd || '')
    .replace(/(?:\$env:|\$\{?|%)(HOME|USERPROFILE|QODER_HOME|CONTEXT_GOVERNOR_DATA|CONTINUITY_STORE)\b[}%]?/gi,
      (original, name) => process.env[name.toUpperCase()] || original)
    .replace(/(^|[\s"'=])~(?=[\\/])/g, (_, before) => before + (process.env.HOME || process.env.USERPROFILE || os.homedir()))
    .replace(/\\/g, '/');
  let currentDirectory = cwd;
  for (const part of shellParts(command)) {
    const words = shellWords(part.text);
    const sqliteIndex = words.findIndex(word => /^sqlite3(?:\.exe)?$/i.test(path.basename(word)));
    if (sqliteIndex >= 0) {
      const database = sqliteDatabaseArgument(words, sqliteIndex);
      if (database && protectedWritePath(database, currentDirectory)
        && sqliteInputMayWrite(part.text, part.separatorBefore)) return true;
      for (const word of words.slice(sqliteIndex + 1)) {
        const output = /^\.(?:output|once|save)\s+(.+)$/is.exec(word);
        if (output && protectedWritePath(output[1].trim().replace(/^(['"])(.*)\1$/, '$2'), currentDirectory)) return true;
      }
    }
    const protectedPathIndex = words.findIndex(word => protectedWritePath(word, currentDirectory));
    const commandName = path.basename(words[0] || '').toLowerCase();
    const commandWritesPath = /^(?:rm|del|erase|unlink|touch|truncate|mkdir|rmdir|chmod|chown|remove-item|new-item|set-content|add-content|clear-content|out-file|rename-item|writealltext|writeallbytes|appendalltext|cp|mv|copy|copy-item|move-item|install|tee|tee\.exe)$/.test(commandName)
      || hasShellOutputRedirect(part.text)
      || (/^sqlite3(?:\.exe)?$/i.test(commandName) && /(?:^|[\s"'`])\.(?:output|once|save)\b/i.test(part.text))
      || (['sed', 'perl'].includes(commandName) && /(?:^|\s)(?:-\w*i\w*|--in-place)\b/i.test(part.text));
    if (protectedPathIndex >= 0 && commandWritesPath) return true;
    const isNode = /^node(?:\.exe)?$/.test(commandName);
    const isPython = /^(?:python3?|py)(?:\.exe)?$/.test(commandName);
    if (isNode || isPython) {
      const flagAt = words.findIndex((word, index) => index > 0 && (isNode ? /^(?:-e|--eval)(?:=|$)/ : /^-c$/).test(word));
      if (flagAt >= 0) {
        const source = words[flagAt].startsWith('--eval=') ? words[flagAt].slice(7) : words[flagAt + 1] || '';
        const writes = isNode
          ? /\b(?:writefile(?:sync)?|appendfile(?:sync)?|createwritestream|open(?:sync)?\s*\([^)]*,\s*['"][wa+])/i
          : /\b(?:write_text|write_bytes|unlink|touch|mkdir|rmdir|rename|replace|remove|makedirs|copy|copy2|copyfile|move|rmtree)\s*\(|\bopen\s*\([^)]*,\s*['"][^'"]*[wax+]/i;
        if (writes.test(source) && [...source.matchAll(/(['"])([^'"\r\n]+)\1/g)].some(match => protectedWritePath(match[2], currentDirectory))) return true;
      }
    }
    if (isNode && /\bnew\s+(?:[A-Za-z_$][\w$]*\.)?DatabaseSync\s*\(/i.test(part.text)
      && /\.\s*(?:exec|prepare)\s*\(/i.test(part.text)) {
      const api = /\bnew\s+(?:[A-Za-z_$][\w$]*\.)?DatabaseSync\s*\(\s*(['"])(.*?)\1/ig;
      let match;
      while ((match = api.exec(part.text))) {
        if (!protectedWritePath(match[2], currentDirectory)) continue;
        const tail = part.text.slice(api.lastIndex);
        const call = /\.\s*(?:exec|prepare)\s*\(\s*(['"])(.*?)\1/ig;
        let sql;
        while ((sql = call.exec(tail))) if (sqlMayWrite(sql[2])) return true;
      }
    }
    if (depth < 4) {
      const executable = path.basename(words[0] || '').toLowerCase();
      if (['bash', 'bash.exe', 'sh', 'sh.exe', 'dash', 'zsh', 'pwsh', 'powershell', 'cmd', 'cmd.exe'].includes(executable)) {
        const shellFlags = new Set(['-c', '-lc', '-cl', '--command', '-command', '/c', '/k']);
        const flag = words.findIndex((word, index) => index > 0 && shellFlags.has(word.toLowerCase()));
        if (flag >= 0 && words[flag + 1]
          && memoryWriteMayNeedGuard({ tool_name: 'Bash', tool_input: { cwd: currentDirectory, command: words[flag + 1] } }, depth + 1)) return true;
      }
    }
    currentDirectory = shellChangeDirectory(part.text, currentDirectory);
  }
  return false;
}

function memoryGuardResult(stdout) {
  let result;
  try { result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(stdout)); }
  catch { return null; }
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  if ('continue' in result || 'memoryGuardChecked' in result) {
    return result.continue === true && result.memoryGuardChecked === true && Object.keys(result).length === 2 ? result : null;
  }
  if (result.decision === 'block' && typeof result.reason === 'string' && result.reason.trim()) return result;
  const decision = result.hookSpecificOutput;
  if (result.decision || !decision || decision.hookEventName !== 'PreToolUse'
      || !['allow', 'ask', 'deny'].includes(decision.permissionDecision)
      || typeof decision.permissionDecisionReason !== 'string' || !decision.permissionDecisionReason.trim()) return null;
  return result;
}

function fixedAsk(reason, category) {
  ledger('ask|' + category);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason,
  } }) + '\n');
}

// 拦截正文若只有守卫名、没有改法，补一条可复制的定位入口（只补说明，不改判定结果）。
const HINT_MARK = /改法|建议|请|可用|试试|预览|负对照|参考|换成|先跑|instead|hint|try\b/i;
function actionableReason(guardName, guardFile, tool, base) {
  const text = String(base || '').trim();
  if (text && HINT_MARK.test(text)) return text;
  const head = text || `[${guardName}] 已拦截${tool ? '（工具 ' + tool + '）' : ''}，守卫未附原因正文`;
  return head
    + '\n改法：读守卫首段注释拿判据 → ' + guardFile
    + '\n可从决策台账核对命中时间和守卫名：' + LEDGER;
}

function main() {
  let raw, payload;
  try { raw = readStdin(); payload = JSON.parse(raw); }
  catch { fixedAsk(INVALID_INPUT, 'INVALID_HOOK_INPUT'); return; }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fixedAsk(INVALID_INPUT, 'INVALID_HOOK_INPUT');
    return;
  }
  const event = payload.hook_event_name || payload.hookEventName;
  if (event && event !== 'PreToolUse') return;
  const tool = payload.tool_name || payload.toolName || payload.tool;
  if (typeof tool !== 'string' || !tool.trim() || tool.length > 256 || /[\r\n|]/.test(tool)) {
    fixedAsk(INVALID_INPUT, 'INVALID_HOOK_INPUT');
    return;
  }
  let disabled = false;
  try { disabled = JSON.parse(fs.readFileSync(CONFIG, 'utf8')).disabled === true; } catch {}
  if (disabled) {
    if (memoryWriteMayNeedGuard(payload)) fixedAsk('[memory-risk-guard] 分发器处于停用状态，请确认这次受保护的记忆或配置写入。', 'DISABLED_MEMORY_WRITE');
    return;
  }

  const denyReasons = [];
  const blockReasons = [];
  const askReasons = [];
  const allowReasons = [];
  let askInput = null;
  let updatedInput = null;

  for (const g of GUARDS) {
    if (g.matcher && !g.matcher.test(tool)) continue;
    const file = g.file;
    const isMemoryGuard = g.name === 'memory-risk-guard';
    if (!fs.existsSync(file)) {
      ledger(`skip-missing|${g.name}`);
      if (isMemoryGuard && memoryWriteMayNeedGuard(payload)) askReasons.unshift('[memory-risk-guard] 受保护记忆写入未能检查，安全守卫文件缺失，需先确认后再继续。');
      continue;
    }
    const r = spawnSync(process.execPath, [file], {
      input: raw,
      env: isMemoryGuard ? { ...process.env, QODER_MEMORY_GUARD_RECEIPT: '1' } : process.env,
      timeout: PER_GUARD_TIMEOUT,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (r.error) {
      ledger(`skip-error|${g.name}|${r.error.code || 'GUARD_ERROR'}`);
      if (isMemoryGuard && memoryWriteMayNeedGuard(payload)) askReasons.unshift('[memory-risk-guard] 受保护记忆写入的安全检查启动失败或超时，需先确认后再继续。');
      continue;
    }
    let objs;
    if (isMemoryGuard) {
      const checked = r.status === 0 && memoryGuardResult(r.stdout);
      if (!checked) {
        ledger('skip-invalid|memory-risk-guard');
        if (memoryWriteMayNeedGuard(payload)) askReasons.unshift('[memory-risk-guard] 受保护记忆写入的安全守卫返回错误或无效结果，需先确认后再继续。');
        continue;
      }
      if (checked.memoryGuardChecked === true) continue;
      objs = [checked];
    } else {
      objs = parseJsonLines(r.stdout);
    }
    let hit = false;
    for (const o of objs) {
      if (!o || typeof o !== 'object') continue;
      if (o.continue === true) continue;
      const hso = o.hookSpecificOutput || {};
      hit = true;
      if (hso.permissionDecision === 'deny') {
        const reason = actionableReason(g.name, file, tool, hso.permissionDecisionReason || o.reason || '');
        if (isMemoryGuard) denyReasons.unshift(reason); else denyReasons.push(reason);
      } else if (o.decision === 'block') {
        blockReasons.push(actionableReason(g.name, file, tool, o.reason || ''));
      } else if (hso.permissionDecision === 'allow') {
        if (hso.permissionDecisionReason) allowReasons.push(String(hso.permissionDecisionReason));
        if (hso.updatedInput && !updatedInput) updatedInput = hso.updatedInput;
      } else if (hso.permissionDecision === 'ask') {
        if (hso.permissionDecisionReason) {
          const reason = String(hso.permissionDecisionReason);
          if (isMemoryGuard) askReasons.unshift(reason); else askReasons.push(reason);
        }
        if (hso.updatedInput && !askInput) askInput = hso.updatedInput;
      } else if (o.decision === 'approve' && o.reason) {
        allowReasons.push(String(o.reason));
      }
    }
    if (r.status === 2) {
      hit = true;
      blockReasons.push(actionableReason(g.name, file, tool, String(r.stderr || '').trim()));
    }
    if (hit) ledger(`hit|${g.name}|${tool}`);
  }

  if (denyReasons.length || blockReasons.length) {
    const reason = clip([...denyReasons, ...blockReasons].join('\n\n'));
    ledger(`deny|${tool}`);
    process.stdout.write(JSON.stringify({
      decision: 'block',
      reason,
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    }) + '\n');
    return;
  }
  if (askReasons.length || askInput) {
    const hso = { hookEventName: 'PreToolUse', permissionDecision: 'ask' };
    if (askReasons.length) hso.permissionDecisionReason = clip(askReasons.join('\n\n'));
    if (askInput) hso.updatedInput = askInput;
    ledger(`ask|${tool}`);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: hso }) + '\n');
    return;
  }
  if (allowReasons.length || updatedInput) {
    const reason = clip(allowReasons.join('\n\n'));
    const hso = { hookEventName: 'PreToolUse', permissionDecision: 'allow' };
    if (reason) hso.permissionDecisionReason = reason;
    if (updatedInput) hso.updatedInput = updatedInput;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: hso }) + '\n');
    return;
  }
  ledger(`pass|${tool || 'unknown'}`);
}

try { main(); } catch { fixedAsk('[memory-risk-guard] PreToolUse 检查异常，需核对请求后再继续。', 'DISPATCHER_ERROR'); }
process.exit(0);
