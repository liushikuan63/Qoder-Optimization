#!/usr/bin/env node
'use strict';
// PreToolUse 守卫：扫描记忆文件和 UpdateMemory 写入，并确认可识别的 shell 存储操作。
// 判据与 continuity 共用 memory-risk.cjs；无法静态证明的间接脚本写入仍需应用权限与代码审查兜底。
//
// 配置：<客户端根>/memory-risk-guard.json
//   high 可设 ask|deny（默认 ask）；medium 可设 ask|deny|warn（默认 warn）；secret 固定 deny；
//   repetition 可设 ask|deny（默认 ask）；denyTerms/warnTerms:[] 自定义词表；maxScanBytes:2097152。
//   disabled 不会静默放行记忆写入，而是要求逐次人工确认；守卫配置文件本身的修改也会要求确认。
// 台账：<客户端根>/tmp/memory-risk-guard/decisions.log 与 audit.jsonl（超 1MB 轮转）。
require('./hook-crash-guard.js').install('memory-risk-guard');
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');
const CLIENT_ROOT = clientRoot();

const CONFIG = path.join(CLIENT_ROOT, 'memory-risk-guard.json');
const STATE_DIR = process.env.MEMORY_RISK_GUARD_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'memory-risk-guard');
const LEDGER = path.join(STATE_DIR, 'decisions.log');
const AUDIT = path.join(STATE_DIR, 'audit.jsonl');
const AUDIT_LIMIT = 1024 * 1024;
const MAX_SCAN_BYTES = 2 * 1024 * 1024;
const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_HINT_SCAN_BYTES = 64 * 1024 * 1024;
const HINT_OVERLAP_BYTES = 64 * 1024;
let memoryWriteTarget = false;

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch {}

function ledger(row) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.appendFileSync(LEDGER, new Date().toISOString() + '|' + row + '\n'); } catch {}
}

function audit(entry) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    try { if (fs.statSync(AUDIT).size > AUDIT_LIMIT) fs.renameSync(AUDIT, AUDIT + '.1'); } catch {}
    fs.appendFileSync(AUDIT, JSON.stringify(entry) + '\n');
  } catch {}
}

function out(value) { process.stdout.write(JSON.stringify(value) + '\n'); }
function checked() {
  // The standalone hook stays quiet. Its dispatcher needs proof the child finished.
  if (process.env.QODER_MEMORY_GUARD_RECEIPT === '1') out({ continue: true, memoryGuardChecked: true });
}
function deny(reason) {
  out({ decision: 'block', reason, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
}
function ask(reason, input) {
  const hso = { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason };
  if (input) hso.updatedInput = input;
  out({ hookSpecificOutput: hso });
}
function allow(reason) {
  out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: reason } });
}

function inside(parent, candidate) {
  const root = path.resolve(parent), target = path.resolve(candidate);
  if (process.platform === 'win32') return target.toLowerCase().startsWith(root.toLowerCase() + path.sep);
  return target.startsWith(root + path.sep);
}

function comparablePath(file) {
  const resolved = path.resolve(file);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function samePath(left, right) {
  if (comparablePath(left) === comparablePath(right)) return true;
  try {
    return comparablePath(fs.realpathSync(left)) === comparablePath(fs.realpathSync(right));
  } catch {
    return false;
  }
}

function existingPathTarget(file) {
  let current = path.resolve(file);
  const suffix = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(file);
    suffix.unshift(path.basename(current));
    current = parent;
  }
  try { return path.join(fs.realpathSync(current), ...suffix); }
  catch { return path.resolve(file); }
}

function isGuardConfigPath(file) {
  const rootFiles = [
    'settings.json',
    'memory-risk-guard.json',
    'context-risk-guard.json',
    'pre-tool-dispatcher.json',
    'post-tool-dispatcher.json',
  ];
  const guardFiles = [
    'memory-risk-guard.js',
    'context-risk-guard.js',
    'pre-tool-dispatcher.js',
    'post-tool-dispatcher.js',
    'run-package-hook.cjs',
    'workflow-profile.cjs',
    'backup-file.js',
    'client-root.js',
    'hook-crash-guard.js',
    'memory-risk.cjs',
    'secret-patterns.cjs',
    'continuity.cjs',
    'context-governor.cjs',
    'context-governor-hook.cjs',
    'install-continuity.cjs',
    'continuity-store-lock.cjs',
    'import-memory.cjs',
    'archive-entries.cjs',
  ];
  return rootFiles.some(name => samePath(file, path.join(CLIENT_ROOT, name)))
    || guardFiles.some(name => samePath(file, path.join(CLIENT_ROOT, 'scripts', name)));
}

// 只认两个记忆根：<clientRoot>/memory 与 <clientRoot>/projects/<项目>/memory。
function isMemoryPath(file) {
  const lexical = path.resolve(file);
  const candidate = existingPathTarget(lexical);
  const roots = [CLIENT_ROOT, existingPathTarget(CLIENT_ROOT)];
  for (const root of new Set(roots)) {
    // Keep the lexical path protected even if a file or parent directory is a symlink.
    const memoryRoot = path.join(root, 'memory');
    if (comparablePath(lexical) === comparablePath(memoryRoot)) return true;
    if (inside(memoryRoot, lexical)) return true;
    if (inside(path.join(root, 'memory'), candidate)) return true;
    const projects = path.join(root, 'projects');
    for (const value of [lexical, candidate]) {
      if (!inside(projects, value)) continue;
      const rel = path.relative(projects, value).split(path.sep);
      if (rel.length >= 2 && rel[1].toLowerCase() === 'memory') return true;
    }
  }
  return false;
}

function memoryStoreRoots() {
  const os = require('os');
  const home = path.resolve(process.env.HOME || process.env.USERPROFILE || os.homedir());
  const onDDrive = process.platform === 'win32' && fs.existsSync('D:\\');
  const defaultContextGovernor = onDDrive
    ? 'D:/qoder-data/context-governor'
    : path.join(home, '.qoder', 'context-governor');
  const defaultContinuity = onDDrive
    ? 'D:/qoder-data/context-continuity'
    : path.join(home, '.qoder', 'context-continuity');
  const roots = [
    { kind: 'qoder-memory', root: CLIENT_ROOT },
    { kind: 'qoder-memory', root: path.join(home, '.qoder') },
    { kind: 'qoder-memory', root: path.join(home, '.qoder-cn') },
    { kind: 'context-governor', root: process.env.CONTEXT_GOVERNOR_DATA || defaultContextGovernor },
    { kind: 'context-governor', root: defaultContextGovernor },
    { kind: 'continuity', root: process.env.CONTINUITY_STORE || defaultContinuity },
    { kind: 'continuity', root: defaultContinuity },
  ];
  const unique = new Map();
  for (const item of roots) {
    const root = path.resolve(item.root);
    unique.set(item.kind + '|' + comparablePath(root), { kind: item.kind, root });
  }
  return [...unique.values()];
}

function isSameOrInside(parent, candidate) {
  return comparablePath(parent) === comparablePath(candidate) || inside(parent, candidate);
}

function storeFileKind(kind, relativePath) {
  const relative = relativePath.replace(/\\/g, '/');
  if (kind === 'qoder-memory') {
    return /^memories\/db\/memory\.db(?:-(?:wal|shm|journal))?$/i.test(relative)
      ? 'qoder-memory-db'
      : null;
  }
  if (kind === 'context-governor') {
    return /^ledgers\/[A-Za-z0-9._-]{1,120}\.db(?:-(?:wal|shm|journal))?$/i.test(relative)
      ? 'context-governor-db'
      : null;
  }
  if (/^[a-f0-9]{20}\/[a-f0-9]{20}\/continuity\.sqlite(?:-(?:wal|shm|journal))?$/i.test(relative)) {
    return 'continuity-db';
  }
  if (/^[a-f0-9]{20}\/[a-f0-9]{20}\/records\/[a-f0-9]{64}\.json$/i.test(relative)) {
    return 'continuity-legacy';
  }
  return null;
}

function classifyMemoryStorePath(file) {
  const lexical = path.resolve(file);
  const candidate = existingPathTarget(lexical);
  for (const item of memoryStoreRoots()) {
    const root = path.resolve(item.root);
    const resolvedRoot = existingPathTarget(root);
    for (const target of [lexical, candidate]) {
      for (const protectedRoot of [root, resolvedRoot]) {
        if (!isSameOrInside(protectedRoot, target)) continue;
        const relative = path.relative(protectedRoot, target);
        const kind = storeFileKind(item.kind, relative);
        if (kind) return { kind, root };
      }
    }
  }
  return null;
}

function memoryStorePathHasSymlink(file, root) {
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(file);
  if (comparablePath(existingPathTarget(resolvedRoot)) !== comparablePath(resolvedRoot)) return true;
  const relative = path.relative(resolvedRoot, resolvedFile);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return true;
  let current = resolvedRoot;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) return true;
    } catch (error) {
      if (error && error.code === 'ENOENT') break;
      throw error;
    }
  }
  return false;
}

function memoryPathHasSymlink(file) {
  const resolved = path.resolve(file);
  const roots = [...new Set([path.resolve(CLIENT_ROOT), existingPathTarget(CLIENT_ROOT)])];
  // A configured client root may itself be a junction/symlink, or live below one.
  // Keep the lexical target protected and reject it when resolving the root changes it.
  if (comparablePath(existingPathTarget(CLIENT_ROOT)) !== comparablePath(CLIENT_ROOT)) return true;
  for (const root of roots) {
    if (!inside(root, resolved)) continue;
    try {
      if (fs.lstatSync(root).isSymbolicLink()) return true;
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
    let current = root;
    const relative = path.relative(root, resolved);
    for (const part of relative.split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      try {
        if (fs.lstatSync(current).isSymbolicLink()) return true;
      } catch (error) {
        if (error && error.code === 'ENOENT') break;
        throw error;
      }
    }
  }
  return false;
}

function shellText(command) {
  const home = path.resolve(process.env.HOME || process.env.USERPROFILE || require('os').homedir());
  const environmentRoots = new Map([
    ['HOME', process.env.HOME || home],
    ['USERPROFILE', process.env.USERPROFILE || home],
    ['QODER_HOME', process.env.QODER_HOME || CLIENT_ROOT],
    ['CONTEXT_GOVERNOR_DATA', process.env.CONTEXT_GOVERNOR_DATA || ''],
    ['CONTINUITY_STORE', process.env.CONTINUITY_STORE || ''],
  ]);
  let text = String(command);
  for (const [name, value] of environmentRoots) {
    if (!value) continue;
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedValue = path.resolve(value);
    text = text
      .replace(new RegExp('%' + escapedName + '%', 'gi'), escapedValue)
      .replace(new RegExp('\\$env:' + escapedName + '\\b', 'gi'), escapedValue)
      .replace(new RegExp('\\$\\{' + escapedName + '\\}|\\$' + escapedName + '\\b', 'gi'), escapedValue);
  }
  return text
    .replace(/(^|[\s"'=])~(?=[\\/])/gm, (_, prefix) => prefix + home);
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function shellPathRoots() {
  const home = process.env.HOME || process.env.USERPROFILE || require('os').homedir();
  const roots = [
    CLIENT_ROOT,
    path.join(home, '.qoder'),
    path.join(home, '.qoder-cn'),
  ];
  return [...new Set(roots.map(root => path.resolve(root).replace(/\\/g, '/').toLowerCase()))];
}

function looksLikeProtectedTarget(raw) {
  const text = String(raw).replace(/\\\\/g, '/').replace(/\\/g, '/').toLowerCase();
  if (shellPathRoots().some(root => text.includes(root + '/memory')
    || text.includes(root + '/projects/') && text.includes('/memory')
    || text.includes(root + '/memory-risk-guard.json')
    || text.includes(root + '/context-risk-guard.json')
    || text.includes(root + '/memories/db/memory.db')
    || text.includes(root + '/context-continuity/'))) return true;
  return memoryStoreRoots().some(item => text.includes(path.resolve(item.root).replace(/\\/g, '/').toLowerCase() + '/'));
}

function looksLikeWriteTool(raw) {
  // A bounded prefix cannot safely prove which lazy MCP tool is inside the
  // envelope. Treat every mcp_call as write-capable until the full payload is
  // parsed and the inner tool is classified.
  return /"(?:tool_name|toolName|tool)"\s*:\s*"(?:Write|Edit|MultiEdit|Bash|mcp_call|(?:mcp__qoder-memory__)?UpdateMemory)"/i.test(String(raw));
}

function needsMalformedInputConfirmation(raw) {
  // The payload may be truncated before its target field. Recognize write-capable
  // PreToolUse inputs from their bounded prefix rather than silently treating them
  // as unrelated when the JSON cannot be parsed in full.
  return looksLikeProtectedTarget(raw) || looksLikeWriteTool(raw);
}

// MCP lazy loading sends the real tool name and arguments inside the mcp_call
// envelope. Only unwrap this exact shape. An arbitrary nested object must not
// become a second, implicit tool protocol.
function normalizeToolEvent(payload) {
  const outerTool = payload.tool_name || payload.toolName || payload.tool || '';
  const outerInput = payload.tool_input || payload.toolInput || payload.input || {};
  if (/^mcp_call$/i.test(String(outerTool)) && outerInput && typeof outerInput === 'object' && !Array.isArray(outerInput)) {
    const innerTool = outerInput.toolName || outerInput.tool_name;
    const innerInput = outerInput.arguments ?? outerInput.tool_input ?? outerInput.input;
    if (typeof innerTool === 'string' && innerTool.trim()
      && innerInput && typeof innerInput === 'object' && !Array.isArray(innerInput)) {
      return { tool: innerTool, input: innerInput, wrapped: true, outerTool, outerInput };
    }
  }
  return { tool: outerTool, input: outerInput, wrapped: false, outerTool, outerInput };
}

function readBoundedInput() {
  const chunks = [];
  const chunk = Buffer.alloc(64 * 1024);
  let total = 0;
  let hintTail = '';
  let hintMatched = false;
  while (total <= MAX_HINT_SCAN_BYTES) {
    const read = fs.readSync(0, chunk, 0, Math.min(chunk.length, MAX_HINT_SCAN_BYTES + 1 - total), null);
    if (read === 0) break;
    const retained = Math.min(read, Math.max(0, MAX_INPUT_BYTES + 1 - total));
    if (retained > 0) chunks.push(Buffer.from(chunk.subarray(0, retained)));
    const piece = chunk.toString('utf8', 0, read);
    const hintSample = hintTail + piece;
    if (needsMalformedInputConfirmation(hintSample)) hintMatched = true;
    hintTail = hintSample.slice(-HINT_OVERLAP_BYTES);
    total += read;
  }
  let raw;
  if (total <= MAX_INPUT_BYTES) {
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); }
    catch { return { invalidEncoding: true }; }
  }
  return {
    raw,
    oversized: total > MAX_INPUT_BYTES,
    hintMatched,
    hintScanIncomplete: total > MAX_HINT_SCAN_BYTES,
  };
}

function commandSubstitutionEnd(text, openParen) {
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = openParen; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    if (character === '(') depth++;
    else if (character === ')' && --depth === 0) return index;
  }
  return -1;
}

function backtickSubstitutionEnd(text, start) {
  let escaped = false;
  for (let index = start + 1; index < text.length; index++) {
    if (escaped) { escaped = false; continue; }
    if (text[index] === '\\') { escaped = true; continue; }
    if (text[index] === '`') return index;
  }
  return -1;
}

function shellCommandSubstitutions(text) {
  const commands = [];
  let quote = '';
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quote === "'") {
      if (character === "'" && text[index + 1] === "'") { index++; continue; }
      if (character === "'") quote = '';
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote === '"') { escaped = true; continue; }
      if (character === quote) { quote = ''; continue; }
    } else {
      if (character === '\\') { index++; continue; }
      if (character === "'") { quote = character; continue; }
      if (character === '"') { quote = character; continue; }
    }

    if (character === '`') {
      const end = backtickSubstitutionEnd(text, index);
      if (end < 0) break;
      commands.push(text.slice(index + 1, end));
      index = end;
      continue;
    }
    if (character === '$' && text[index + 1] === '(') {
      const end = commandSubstitutionEnd(text, index + 1);
      if (end < 0) continue;
      commands.push(text.slice(index + 2, end));
      index = end;
    }
  }
  return commands;
}

function shellSegments(text) {
  const segments = [];
  let quote = '';
  let escaped = false;
  let start = 0;
  let groupDepth = 0;
  let segmentDepth = 0;
  let separatorBefore = '';
  let separatorDepthBefore = null;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) {
        if (quote === "'" && text[index + 1] === "'") { index++; continue; }
        quote = '';
      }
      continue;
    }
    if (character === '$' && text[index + 1] === '(') {
      const end = commandSubstitutionEnd(text, index + 1);
      if (end >= 0) { index = end; continue; }
    }
    if (character === '`') {
      const end = backtickSubstitutionEnd(text, index);
      if (end >= 0) { index = end; continue; }
    }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') groupDepth++;
    else if (character === ')') groupDepth = Math.max(0, groupDepth - 1);
    let separator = '';
    if ((character === '&' || character === '|') && text[index + 1] === character) {
      separator = character + character;
      index++;
    } else if (character === ';' || character === '|' || character === '\n') separator = character;
    if (!separator) continue;
    const end = index + 1 - separator.length;
    segments.push({ text: text.slice(start, end), start, end, depth: segmentDepth, endDepth: groupDepth, separatorBefore, separatorDepthBefore });
    start = index + 1;
    segmentDepth = groupDepth;
    separatorBefore = separator;
    separatorDepthBefore = groupDepth;
  }
  segments.push({ text: text.slice(start), start, end: text.length, depth: segmentDepth, endDepth: groupDepth, separatorBefore, separatorDepthBefore });
  return segments;
}

function shellTokens(text) {
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index])) index++;
    if (index >= text.length) break;
    if (/[;&|<>]/.test(text[index])) { index++; continue; }
    const start = index;
    let value = '';
    let quote = '';
    while (index < text.length) {
      const character = text[index];
      if (quote) {
        if (character === quote) {
          if (quote === "'" && text[index + 1] === "'") { value += "'"; index += 2; continue; }
          quote = '';
          index++;
          continue;
        }
        if (character === '\\' && quote !== "'" && index + 1 < text.length) {
          value += text[index + 1];
          index += 2;
          continue;
        }
        value += character;
        index++;
        continue;
      }
      if (character === '"' || character === "'" || character === '`') { quote = character; index++; continue; }
      if (/\s/.test(character) || /[;&|<>]/.test(character)) break;
      value += character;
      index++;
    }
    if (index === start) index++;
    else tokens.push({ value, start, end: index });
  }
  return tokens;
}

function nestedShellCommands(segment) {
  const tokens = shellTokens(segment);
  if (!tokens.length) return [];
  const executable = path.basename(tokens[0].value).toLowerCase();
  if (!['bash', 'sh', 'dash', 'zsh', 'pwsh', 'powershell', 'cmd', 'cmd.exe'].includes(executable)) return [];
  const commandFlags = executable === 'cmd' || executable === 'cmd.exe'
    ? ['/c', '/k']
    : ['-c', '-lc', '-cl', '--command', '-command'];
  const flagIndex = tokens.findIndex((token, index) => index > 0 && commandFlags.includes(token.value.toLowerCase()));
  return flagIndex >= 0 && tokens[flagIndex + 1] ? [tokens[flagIndex + 1].value] : [];
}

function nodeEvalSource(tokens) {
  const executable = path.basename(tokens[0]?.value || '').toLowerCase();
  if (!['node', 'node.exe'].includes(executable)) return null;
  for (let index = 1; index < tokens.length; index++) {
    const value = tokens[index].value;
    if (value === '-e' || value === '--eval') return tokens[index + 1]?.value || '';
    if (value.startsWith('--eval=')) return value.slice('--eval='.length);
  }
  return null;
}

function workingDirectory(payload, input) {
  const value = input.cwd || input.workdir || input.working_directory || input.dir_path || payload.cwd;
  return typeof value === 'string' && value.trim() ? path.resolve(value) : process.cwd();
}

function sqlitePathValue(value) {
  let result = String(value || '');
  if (/^file:/i.test(result)) result = result.slice(5).split('?')[0];
  if (!result || result === ':memory:' || /[*?{}]/.test(result)) return null;
  return result;
}

function relativeStoreMatches(segment, cwd, offset) {
  if (!cwd) return [];
  const found = [];
  const consider = (value, start, end) => {
    const relative = sqlitePathValue(value);
    if (!relative || path.isAbsolute(relative) || /^[a-z]:\//i.test(relative)) return;
    let kind;
    try {
      const target = path.resolve(cwd, relative);
      kind = classifyMemoryStorePath(target)?.kind
        || (isGuardConfigPath(target) ? 'guard-config' : null)
        || (isMemoryPath(target) ? 'memory' : null);
    } catch { return; }
    if (kind) found.push({ kind, index: offset + start, length: end - start });
  };
  for (const token of shellTokens(segment)) consider(token.value, token.start, token.end);

  const apiPath = /\bnew\s+(?:[A-Za-z_$][\w$]*\.)?DatabaseSync\s*\(\s*(['"`])((?:\\.|[\s\S])*?)\1/g;
  let match;
  while ((match = apiPath.exec(segment))) {
    const valueOffset = match.index + match[0].lastIndexOf(match[2]);
    consider(match[2], valueOffset, valueOffset + match[2].length);
  }
  return found;
}

function protectedPathMatches(command) {
  // Keep the syntax-preserving form for shell parsing. Path matching uses a
  // same-length slash-normalized view so Windows separators do not affect
  // protected-root detection while escaped shell operators remain escaped.
  const syntaxText = shellText(command);
  const text = syntaxText.replace(/\\/g, '/');
  const matches = [];
  const pathToken = "[^\\s\"'`<>|;&]+";
  for (const root of shellPathRoots()) {
    const prefix = escapeRegex(root);
    const shellPathBoundary = String.raw`[\s"'\x60<>|;&]`;
    const patterns = [
      { kind: 'memory', regex: new RegExp(prefix + '/memory(?=$|' + shellPathBoundary + ')', 'gi') },
      { kind: 'memory', regex: new RegExp(prefix + '/memory/(?:' + pathToken + '/)*' + pathToken, 'gi') },
      { kind: 'memory', regex: new RegExp('"' + prefix + '/memory/[^"\\r\\n<>|;&]+"', 'gi') },
      { kind: 'memory', regex: new RegExp("'" + prefix + "/memory/[^'\\r\\n<>|;&]+'", 'gi') },
      { kind: 'memory', regex: new RegExp(prefix + '/projects/' + pathToken + '/memory(?=$|' + shellPathBoundary + ')', 'gi') },
      { kind: 'memory', regex: new RegExp(prefix + '/projects/' + pathToken + '/memory/(?:' + pathToken + '/)*' + pathToken, 'gi') },
      { kind: 'memory', regex: new RegExp('"' + prefix + '/projects/[^"/\\r\\n<>|;&]+/memory(?=$|' + shellPathBoundary + ')', 'gi') },
      { kind: 'memory', regex: new RegExp("'" + prefix + "/projects/[^'/\\r\\n<>|;&]+/memory(?=$|" + shellPathBoundary + ')', 'gi') },
      { kind: 'memory', regex: new RegExp('"' + prefix + '/projects/[^"/\\r\\n<>|;&]+/memory/[^"\\r\\n<>|;&]+"', 'gi') },
      { kind: 'memory', regex: new RegExp("'" + prefix + "/projects/[^'/\\r\\n<>|;&]+/memory/[^'\\r\\n<>|;&]+'", 'gi') },
      { kind: 'guard-config', regex: new RegExp(prefix + '/(?:settings|memory-risk-guard|context-risk-guard|pre-tool-dispatcher|post-tool-dispatcher)\\.json(?=$|' + shellPathBoundary + ')', 'gi') },
      { kind: 'guard-config', regex: new RegExp(prefix + '/scripts/(?:memory-risk-guard|context-risk-guard|pre-tool-dispatcher|post-tool-dispatcher|client-root|hook-crash-guard|backup-file)\\.js(?=$|' + shellPathBoundary + ')', 'gi') },
      { kind: 'guard-config', regex: new RegExp(prefix + '/scripts/(?:run-package-hook|workflow-profile|memory-risk|secret-patterns|continuity|context-governor|context-governor-hook|install-continuity|continuity-store-lock|import-memory|archive-entries)\\.cjs(?=$|' + shellPathBoundary + ')', 'gi') },
      { kind: 'qoder-memory-db', regex: new RegExp(prefix + '/memories/db/memory\\.db(?:-(?:wal|shm|journal))?', 'gi') },
    ];
    for (const pattern of patterns) {
      let match;
      while ((match = pattern.regex.exec(text))) matches.push({ kind: pattern.kind, index: match.index, length: match[0].length });
    }
  }
  for (const item of memoryStoreRoots()) {
    const store = path.resolve(item.root).replace(/\\/g, '/');
    let regex = null;
    if (item.kind === 'context-governor') {
      regex = new RegExp(escapeRegex(store) + '/ledgers/[a-z0-9._-]{1,120}\\.db(?:-(?:wal|shm|journal))?', 'gi');
    } else if (item.kind === 'continuity') {
      regex = new RegExp(escapeRegex(store) + '/(?:' + pathToken + '/)*continuity\\.sqlite(?:-(?:wal|shm|journal))?', 'gi');
    } else if (item.kind === 'qoder-memory') {
      regex = new RegExp(escapeRegex(store) + '/memories/db/memory\\.db(?:-(?:wal|shm|journal))?', 'gi');
    }
    if (!regex) continue;
    let match;
    const matchKind = item.kind === 'qoder-memory'
      ? 'qoder-memory-db'
      : item.kind === 'context-governor'
        ? 'context-governor-db'
        : 'continuity-db';
    while ((match = regex.exec(text))) matches.push({ kind: matchKind, index: match.index, length: match[0].length });
  }
  return { text, syntaxText, matches };
}

function sqlMayWrite(sql) {
  const statements = [];
  let current = [];
  let depth = 0;
  for (let index = 0; index < sql.length;) {
    const character = sql[index];
    if (character === '-' && sql[index + 1] === '-') {
      index += 2;
      while (index < sql.length && sql[index] !== '\n') index++;
      continue;
    }
    if (character === '/' && sql[index + 1] === '*') {
      index += 2;
      while (index < sql.length && !(sql[index] === '*' && sql[index + 1] === '/')) index++;
      index = Math.min(sql.length, index + 2);
      continue;
    }
    if (character === "'" || character === '"' || character === '`' || character === '[') {
      const closing = character === '[' ? ']' : character;
      index++;
      while (index < sql.length) {
        if (sql[index] === closing) {
          if (sql[index + 1] === closing) { index += 2; continue; }
          index++;
          break;
        }
        if (sql[index] === '\\' && index + 1 < sql.length) index += 2;
        else index++;
      }
      continue;
    }
    if (character === ';' && depth === 0) {
      statements.push(current);
      current = [];
      index++;
      continue;
    }
    if (character === '(') {
      current.push({ word: '(', depth });
      depth++;
      index++;
      continue;
    }
    if (character === ')') {
      depth = Math.max(0, depth - 1);
      index++;
      continue;
    }
    if (character === '=') { current.push({ word: '=', depth }); index++; continue; }
    if (/[A-Za-z_]/.test(character)) {
      const start = index++;
      while (index < sql.length && /[A-Za-z0-9_$]/.test(sql[index])) index++;
      current.push({ word: sql.slice(start, index).toLowerCase(), depth });
      continue;
    }
    index++;
  }
  statements.push(current);

  const writeVerbs = new Set(['insert', 'update', 'delete', 'replace', 'create', 'drop', 'alter', 'vacuum', 'reindex', 'analyze', 'attach', 'detach']);
  for (const statement of statements) {
    if (!statement.length) continue;
    let verb = statement[0].word;
    if (verb === 'explain') continue;
    if (verb === 'with') verb = statement.find(token => token.depth === 0 && ['select', ...writeVerbs].includes(token.word))?.word;
    if (writeVerbs.has(verb)) return true;
    if (verb === 'pragma') {
      const pragma = statement.slice(1);
      if (pragma.some(token => token.word === 'optimize' || token.word === '=' || token.word === '(')) return true;
    }
  }
  return false;
}

function hasSqliteInputRedirect(segment) {
  let quote = '';
  let escaped = false;
  for (let index = 0; index < segment.length; index++) {
    const character = segment[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    if (character === '<') return true;
  }
  return false;
}

function hasShellCommandSubstitution(segment) {
  let quote = '';
  let escaped = false;
  for (let index = 0; index < segment.length; index++) {
    const character = segment[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (quote !== "'" && character === '$' && segment[index + 1] === '(') return true;
      if (character === quote) quote = '';
      continue;
    }
    if (character === '`') return true;
    if (character === '$' && segment[index + 1] === '(') return true;
    if (character === '"' || character === "'") quote = character;
  }
  return false;
}

function sqliteDotCommand(text) {
  return /^\s*\.(?:read|import|restore|load|open|shell|system|output|once|save|backup)\b/im.test(text);
}

function pythonEvalSource(tokens) {
  const executable = path.basename(tokens[0]?.value || '').toLowerCase();
  if (!['python', 'python.exe', 'python3', 'python3.exe', 'py', 'py.exe'].includes(executable)) return null;
  for (let index = 1; index < tokens.length; index++) {
    const value = tokens[index].value.toLowerCase();
    if (value === '-c' || value === '-command') return tokens[index + 1]?.value || '';
  }
  return null;
}

function pythonSourceMayWrite(source) {
  return /\bopen\s*\([^\n)]*,\s*['"][^'"]*[wax+]/i.test(source)
    || /\b(?:write_text|write_bytes|unlink|touch|mkdir|rmdir|rename|replace)\s*\(/i.test(source)
    || /\bos\s*\.\s*(?:write|remove|unlink|rename|replace|mkdir|makedirs|rmdir)\s*\(/i.test(source)
    || /\bos\s*\.\s*open\s*\([^,\n]+,[^\n)]*\bO_(?:WRONLY|RDWR|CREAT|TRUNC|APPEND)\b/i.test(source)
    || /\bos\s*\.\s*fdopen\s*\(/i.test(source)
    || /\bshutil\s*\.\s*(?:copy|copy2|copyfile|move|rmtree)\s*\(/i.test(source);
}

function sourceClearlyReadsOnly(source) {
  return /\b(?:read|read_text|read_bytes|readFile|readFileSync|O_RDONLY)\b/i.test(source)
    && !/\b(?:exec|eval|compile|__import__|write|write_text|write_bytes|writeFile|writeFileSync|appendFile|appendFileSync|unlink|remove|rename|replace|mkdir|rmdir|truncate|chmod|chown|O_WRONLY|O_RDWR|O_CREAT|O_TRUNC|O_APPEND)\b/i.test(source);
}

function sqliteCommandWrites(segment, match, segmentStart, separatorBefore) {
  const tokens = shellTokens(segment);
  const databaseIndex = match.index - segmentStart;
  const commandNames = new Set(['sqlite3', 'sqlite3.exe']);
  const optionValues = new Set(['-cmd', '-init', '-separator', '-nullvalue', '-lookaside']);

  for (let index = 0; index < tokens.length; index++) {
    if (!commandNames.has(path.basename(tokens[index].value).toLowerCase())) continue;
    const commandSql = [];
    let hasInit = false;
    let cursor = index + 1;
    while (cursor < tokens.length) {
      const value = tokens[cursor].value;
      if (value === '--') { cursor++; break; }
      if (!value.startsWith('-')) break;
      const option = value.split('=')[0].toLowerCase();
      if (option === '-init') hasInit = true;
      if (option === '-cmd') {
        const inline = value.includes('=') ? value.slice(value.indexOf('=') + 1) : '';
        if (inline) commandSql.push(inline);
        else if (tokens[cursor + 1]) commandSql.push(tokens[cursor + 1].value);
      }
      const argumentCount = optionValues.has(option) && !value.includes('=')
        ? option === '-lookaside' ? 3 : 1
        : 0;
      cursor += 1 + argumentCount;
    }
    const database = tokens[cursor];
    if (!database || databaseIndex < database.start || databaseIndex > database.end) {
      if (databaseIndex > tokens[index].end && sqliteDotCommand(segment.slice(databaseIndex))) return true;
      continue;
    }
    if (hasInit || commandSql.some(sqliteDotCommand)) return true;
    if (commandSql.some(sqlMayWrite)) return true;
    const tail = tokens.slice(cursor + 1).map(token => token.value).join(' ');
    if (sqliteDotCommand(tail)) return true;
    if (hasSqliteInputRedirect(segment) || hasShellCommandSubstitution(segment) || separatorBefore === '|') return true;
    if (sqlMayWrite(tail)) return true;
  }

  const apiPath = /\bnew\s+(?:[A-Za-z_$][\w$]*\.)?DatabaseSync\s*\(\s*(['"`])((?:\\.|[\s\S])*?)\1/g;
  let api;
  while ((api = apiPath.exec(segment))) {
    const valueIndex = api.index + api[0].lastIndexOf(api[2]);
    if (databaseIndex < valueIndex || databaseIndex > valueIndex + api[2].length) continue;
    const tail = segment.slice(valueIndex + api[2].length);
    const calls = /\.\s*(?:exec|prepare)\s*\(\s*/ig;
    let call;
    let foundCall = false;
    while ((call = calls.exec(tail))) {
      foundCall = true;
      const start = calls.lastIndex;
      const quote = tail[start];
      if (quote !== "'" && quote !== '"') return true;
      let end = start + 1;
      let escaped = false;
      while (end < tail.length) {
        if (escaped) { escaped = false; end++; continue; }
        if (tail[end] === '\\') { escaped = true; end++; continue; }
        if (tail[end] === quote) break;
        end++;
      }
      if (end >= tail.length || sqlMayWrite(tail.slice(start + 1, end))) return true;
      calls.lastIndex = end + 1;
    }
    if (!foundCall && /\b(?:exec|prepare)\s*\(/i.test(tail)) return true;
  }
  return false;
}

function sqliteOutputKind(tokens, cwd) {
  if (!['sqlite3', 'sqlite3.exe'].includes(path.basename(tokens[0]?.value || '').toLowerCase())) return null;
  for (const token of tokens.slice(1)) {
    // The CLI receives the dot command and its filename in a single shell argument.
    for (const line of token.value.replace(/^-cmd=/i, '').split(/\r?\n/)) {
      if (!/^\s*\.(?:output|once|save|backup)\s/i.test(line)) continue;
      const args = shellTokens(line);
      const name = args.at(-1)?.value;
      if (args.length < 2 || !name || name === 'stdout' || name.startsWith('-')) continue;
      const target = path.resolve(cwd, name);
      if (isGuardConfigPath(target)) return 'guard-config';
      const kind = classifyMemoryStorePath(target)?.kind;
      if (kind) return kind;
      if (isMemoryPath(target)) return 'memory';
    }
  }
  return null;
}

function changeDirectory(segment, cwd) {
  const normalized = segment.replace(/^\s*\(+/, '').replace(/\)+\s*$/, '');
  const tokens = shellTokens(normalized);
  if (!tokens.length || !cwd) return cwd;
  const command = path.basename(tokens[0].value).toLowerCase();
  if (!['cd', 'pushd', 'set-location'].includes(command)) return cwd;
  const target = tokens.slice(1).find(token => !token.value.startsWith('-'));
  return target ? path.resolve(cwd, target.value) : cwd;
}

function protectedWorkingDirectoryKind(directory) {
  if (!directory) return null;
  if (isMemoryPath(directory)) return 'memory';
  const candidate = path.resolve(directory);
  for (const item of memoryStoreRoots()) {
    const relative = path.relative(path.resolve(item.root), candidate).replace(/\\/g, '/').toLowerCase();
    if (item.kind === 'qoder-memory' && relative === 'memories/db') return 'qoder-memory-db';
    if (item.kind === 'context-governor' && relative === 'ledgers') return 'context-governor-db';
    if (item.kind === 'continuity' && /^[a-f0-9]{20}\/[a-f0-9]{20}(?:\/records)?$/.test(relative)) return 'continuity-db';
  }
  return null;
}

function hasUnquotedOutputRedirect(segment) {
  let quote = '';
  let escaped = false;
  for (let index = 0; index < segment.length; index++) {
    const character = segment[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    if (character === '>') return true;
  }
  return false;
}

function segmentMayWriteRelative(segment, tokens, commandName, evalSource, pythonSource) {
  if (!tokens.length) return false;
  if (['rm', 'del', 'erase', 'unlink', 'touch', 'truncate', 'mkdir', 'rmdir', 'chmod', 'chown',
    'remove-item', 'new-item', 'set-content', 'add-content', 'clear-content', 'out-file',
    'rename-item', 'writealltext', 'writeallbytes', 'appendalltext'].includes(commandName)) return true;
  if (['cp', 'mv', 'copy', 'copy-item', 'move-item', 'install'].includes(commandName)) return tokens.length >= 3;
  if (commandName === 'tee' || (['sed', 'perl'].includes(commandName) && /(?:^|\s)(?:-\w*i\w*|--in-place)\b/i.test(segment))) return true;
  if (hasUnquotedOutputRedirect(segment)) return true;
  if (evalSource !== null && !sourceClearlyReadsOnly(evalSource)) return true;
  if (pythonSource !== null && !sourceClearlyReadsOnly(pythonSource)) return true;
  if (/^(?:python(?:\d+(?:\.\d+)?)?(?:\.exe)?|py(?:\.exe)?|node(?:\.exe)?|nodejs(?:\.exe)?)$/i.test(commandName)) return true;
  return false;
}

function unquotedShellPrefix(segment, targetIndex) {
  let quote = '';
  let escaped = false;
  let prefix = '';
  for (let index = 0; index < targetIndex; index++) {
    const character = segment[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\' && quote !== "'") { escaped = true; continue; }
      if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    prefix += character;
  }
  return prefix;
}

function shellWriteKind(command, cwd = process.cwd(), depth = 0) {
  const { syntaxText, matches } = protectedPathMatches(command);
  const directories = new Map([[0, [cwd]]]);
  const writes = [];
  const segments = shellSegments(syntaxText);
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = segments[segmentIndex];
    const leadingGroups = segment.text.match(/^\s*\(*/)?.[0].trim().length || 0;
    const commandDepth = segment.depth + leadingGroups;
    let currentDirectories = directories.get(commandDepth);
    for (let parentDepth = commandDepth - 1; currentDirectories === undefined && parentDepth >= 0; parentDepth--) {
      currentDirectories = directories.get(parentDepth);
    }
    if (currentDirectories === undefined) currentDirectories = [cwd];
    const nextSegment = segments[segmentIndex + 1];
    const pipelineDepths = [];
    if (segment.separatorBefore === '|') pipelineDepths.push(segment.separatorDepthBefore);
    if (nextSegment?.separatorBefore === '|') pipelineDepths.push(nextSegment.separatorDepthBefore);
    const pipelineDepth = pipelineDepths.length ? Math.max(...pipelineDepths) : null;
    const inPipeline = pipelineDepth !== null && commandDepth <= pipelineDepth;
    const tokens = shellTokens(segment.text);
    const commandName = path.basename(tokens[0]?.value || '').toLowerCase();
    const evalSource = nodeEvalSource(tokens);
    const pythonSource = pythonEvalSource(tokens);
    for (const currentDirectory of currentDirectories) {
      const sqliteOutput = sqliteOutputKind(tokens, currentDirectory);
      if (sqliteOutput) writes.push(sqliteOutput);
      const workingDirectoryKind = protectedWorkingDirectoryKind(currentDirectory);
      if (workingDirectoryKind && segmentMayWriteRelative(segment.text, tokens, commandName, evalSource, pythonSource)) {
        writes.push(workingDirectoryKind);
      }
    }
    const relevant = matches.filter(match => match.index >= segment.start && match.index <= segment.end);
    for (const currentDirectory of currentDirectories) {
      relevant.push(...relativeStoreMatches(segment.text, currentDirectory, segment.start));
    }
    for (const match of relevant) {
      const targetIndex = match.index - segment.start;
      const commandPrefix = unquotedShellPrefix(segment.text, targetIndex).trim();
      const directRedirect = /(?:^|[^<])(?:\d*>>?|&>|>\|)\s*$/.test(commandPrefix);
      const teeTarget = /\btee(?:\.exe)?(?:\s+-a)?(?:\s|$)/i.test(commandPrefix);
      const directMutation = /(?:^|[\s({])(?:rm|del|erase|unlink|touch|truncate|mkdir|rmdir|chmod|chown|remove-item|new-item|set-content|add-content|clear-content|out-file|rename-item|writealltext|writeallbytes|appendalltext)\b/i.test(commandPrefix);
      const inPlaceEdit = ['sed', 'perl'].includes(commandName)
        && /(?:^|\s)(?:-\w*i\w*|--in-place)\b/i.test(segment.text);
      const gitRestore = /\bgit\s+(?:checkout|restore)\b/i.test(commandPrefix);
      const copy = commandPrefix.match(/(?:^|\s)(cp|mv|copy|copy-item|move-item|install)\b/i);
      let copyDestination = false;
      let moveSource = false;
      if (copy) {
        const opAt = commandPrefix.toLowerCase().lastIndexOf(copy[1].toLowerCase());
        const operands = commandPrefix.slice(opAt + copy[1].length).split(/\s+/).filter(token => token && !token.startsWith('-'));
        moveSource = ['mv', 'move-item'].includes(copy[1].toLowerCase()) && operands.length === 0;
        copyDestination = !moveSource && operands.length >= 1;
      }
      const programWrite = evalSource !== null
        && (/\b(?:writefile|writefilesync|appendfile|appendfilesync|createwritestream|writealltext|writeallbytes|appendalltext)\b/i.test(evalSource)
          || /\bopen\s*\([^)]*,\s*['"][wa+]/i.test(evalSource));
      const pythonWrite = pythonSource !== null && pythonSourceMayWrite(pythonSource);
      const interpreter = /^(?:python(?:\d+(?:\.\d+)?)?(?:\.exe)?|py(?:\.exe)?|node(?:\.exe)?|nodejs(?:\.exe)?)$/i.test(commandName);
      const source = pythonSource ?? evalSource;
      const indirectInterpreter = interpreter && !(typeof source === 'string' && sourceClearlyReadsOnly(source));
      const sqliteMutation = /^(?:qoder-memory-db|context-governor-db|continuity-db)$/.test(match.kind)
        && sqliteCommandWrites(segment.text, match, segment.start, segment.separatorBefore);
      if (directRedirect || teeTarget || directMutation || inPlaceEdit || gitRestore || moveSource || copyDestination
          || programWrite || pythonWrite || indirectInterpreter || sqliteMutation) {
        writes.push(match.kind);
      }
    }
    if (depth < 4) {
      for (const nested of [...nestedShellCommands(segment.text), ...shellCommandSubstitutions(segment.text)]) {
        for (const currentDirectory of currentDirectories) {
          const nestedKind = shellWriteKind(nested, currentDirectory, depth + 1);
          if (nestedKind) writes.push(nestedKind);
        }
      }
    }
    if (!inPipeline) {
      const nextDirectories = new Set();
      for (const currentDirectory of currentDirectories) {
        nextDirectories.add(currentDirectory);
        nextDirectories.add(changeDirectory(segment.text, currentDirectory));
      }
      directories.set(commandDepth, [...nextDirectories]);
    }
    for (const existingDepth of directories.keys()) {
      if (existingDepth > segment.endDepth) directories.delete(existingDepth);
    }
  }
  return writes.includes('guard-config') ? 'guard-config' : writes[0] || null;
}

function readCfg() {
  const mode = (value, fallback, allowed) => allowed.includes(String(value).toLowerCase()) ? String(value).toLowerCase() : fallback;
  const configuredLimit = Number(cfg.maxScanBytes);
  return {
    high: mode(cfg.high, 'ask', ['ask', 'deny']),
    medium: mode(cfg.medium, 'warn', ['ask', 'deny', 'warn']),
    secret: 'deny',
    repetition: mode(cfg.repetition, 'ask', ['ask', 'deny']),
    denyTerms: Array.isArray(cfg.denyTerms) ? cfg.denyTerms : [],
    warnTerms: Array.isArray(cfg.warnTerms) ? cfg.warnTerms : [],
    maxScanBytes: Number.isSafeInteger(configuredLimit) && configuredLimit > 0
      ? Math.min(configuredLimit, MAX_SCAN_BYTES)
      : MAX_SCAN_BYTES,
  };
}

function readCurrentMemoryFile(file, maxBytes) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('EDIT_TARGET_UNSAFE');
  if (stat.size > maxBytes) throw new Error('CONTENT_TOO_LARGE');
  const { readTextFile } = require('./memory-risk.cjs');
  return readTextFile(file, maxBytes);
}

function applyEdit(text, edit) {
  if (!edit || typeof edit.old_string !== 'string' || !edit.old_string
      || typeof edit.new_string !== 'string') throw new Error('EDIT_CONTENT_UNAVAILABLE');
  const first = text.indexOf(edit.old_string);
  if (first < 0) throw new Error('EDIT_SOURCE_NOT_FOUND');
  const replaceAll = edit.replace_all === true || edit.replaceAll === true;
  if (!replaceAll && text.indexOf(edit.old_string, first + edit.old_string.length) >= 0) throw new Error('EDIT_SOURCE_AMBIGUOUS');
  return replaceAll
    ? text.split(edit.old_string).join(edit.new_string)
    : text.slice(0, first) + edit.new_string + text.slice(first + edit.old_string.length);
}

function candidateText(tool, input, target, maxBytes) {
  if (tool === 'Write') {
    if (typeof input.content !== 'string') throw new Error('WRITE_CONTENT_UNAVAILABLE');
    return input.content;
  }
  let result = readCurrentMemoryFile(target, maxBytes);
  if (tool === 'Edit') return applyEdit(result, input);
  if (tool === 'MultiEdit' && Array.isArray(input.edits) && input.edits.length) {
    for (const edit of input.edits) result = applyEdit(result, edit);
    return result;
  }
  throw new Error('EDIT_CONTENT_UNAVAILABLE');
}

// The bundled plugin accepts partial updates, but any supplied content replaces
// the complete body. The source flag is part of the tool request, not a grant.
function nativeMemoryChange(input) {
  const textFields = ['title', 'content', 'keywords', 'category'];
  const allowed = new Set(['action', 'source', 'id', 'scopeKind', 'usage_scenario', ...textFields]);
  const textValue = value => typeof value === 'string' && value.trim().length > 0;
  const invalid = () => ({ text: JSON.stringify(input), review: 'NATIVE_FIELDS' });
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.has(key))) return invalid();
  const { action, source, id, scopeKind, usage_scenario: scenarios } = input;
  if (!['create', 'update', 'delete'].includes(action) || (source !== undefined && !['user', 'auto'].includes(source))) return invalid();
  if (scopeKind !== undefined && (source !== 'user' || !['global', 'project'].includes(scopeKind) || action === 'delete')) return invalid();
  if (scenarios !== undefined && (!Array.isArray(scenarios) || !scenarios.every(textValue))) return invalid();
  const supplied = textFields.filter(key => Object.hasOwn(input, key));
  if (!supplied.every(key => textValue(input[key]))) return invalid();
  if (action === 'create' && (id !== undefined || supplied.length !== textFields.length)) return invalid();
  if (action !== 'create' && (!textValue(id) || input.category !== undefined)) return invalid();
  if (action === 'update' && !supplied.length && scenarios === undefined && scopeKind === undefined) return invalid();
  if (action === 'delete' && (supplied.length || scenarios !== undefined)) return invalid();

  const text = supplied.map(key => input[key]).concat(scenarios || []).join('\n');
  let review;
  if (action === 'delete') review = 'NATIVE_DELETE';
  else if (action === 'update' && input.content !== undefined) review = 'NATIVE_REPLACE';
  else if (scopeKind !== undefined) review = 'NATIVE_SCOPE';
  else if (action === 'update') review = 'NATIVE_METADATA';
  else review = source === 'user' ? 'NATIVE_CREATE' : 'NATIVE_AUTO_CREATE';
  return { text, review };
}

function confirmNativeMemory(review, categories) {
  const reason = {
    NATIVE_FIELDS: '插件写入字段缺失、组合无效或无法完整解释。请核对目标与全部变更。',
    NATIVE_DELETE: '将删除现有记忆。请核对目标和当前用户的删除授权。',
    NATIVE_REPLACE: '本次更新将覆盖现有记忆的整个正文。请核对原记录、完整修订和授权范围。',
    NATIVE_SCOPE: '本次持久写入指定了记忆范围。请核对当前用户的授权是否包含该范围。',
    NATIVE_METADATA: '将修改既有记忆的召回信息。请核对标题、关键词或适用场景的变更。',
    NATIVE_CREATE: '将新增持久记忆。请核对当前用户是否明确授权保存这些内容。',
    NATIVE_AUTO_CREATE: '插件将以自动来源新增持久记忆。请先核对内容来源与保存授权。',
  }[review];
  ledger('ask|' + review + '|UpdateMemory');
  audit({ at: new Date().toISOString(), tool: 'UpdateMemory', action: 'ask', types: [review, ...categories] });
  ask('[memory-risk-guard] ' + reason + (categories.length ? ' 扫描类别：' + categories.join(', ') + '。' : ''));
}

function main() {
  const { raw, oversized, hintMatched, hintScanIncomplete, invalidEncoding } = readBoundedInput();
  if (invalidEncoding) {
    ask('[memory-risk-guard] 工具输入包含无效 UTF-8，无法核对写入内容。请重新提交有效输入。');
    return;
  }
  if (oversized) {
    // Scan bounded chunks across the stream so key order cannot hide a memory
    // target beyond the retained JSON prefix. Extremely oversized input remains
    // inconclusive and therefore requires a visible decision.
    if (hintMatched || hintScanIncomplete) {
      memoryWriteTarget = true;
      ask('[memory-risk-guard] PreToolUse 输入超过安全扫描上限，无法完整解析目标与内容。疑似写入记忆的请求需人工确认后再处理。');
    }
    return;
  }
  let payload = {};
  try { payload = JSON.parse(raw); }
  catch {
    if (!raw || needsMalformedInputConfirmation(raw)) {
      memoryWriteTarget = true;
      ask('[memory-risk-guard] PreToolUse 输入格式无效，无法完整解析目标与内容。疑似写入记忆的请求需人工确认后再处理。');
    }
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    ask('[memory-risk-guard] 工具事件格式无效，无法识别目标。请重新提交有效输入。');
    return;
  }
  const event = payload.hook_event_name || payload.hookEventName || '';
  if (event && event !== 'PreToolUse') return checked();
  const normalized = normalizeToolEvent(payload);
  const tool = normalized.tool;
  const input = normalized.input;
  const cwd = workingDirectory(payload, input);
  let target = null;
  let targetKind = null;
  let targetStoreRoot = null;
  if (['Write', 'Edit', 'MultiEdit'].includes(tool)) {
    const file = input.file_path || input.filePath || input.path;
    if (typeof file !== 'string' || !file.trim()) return ask('[memory-risk-guard] 写入工具缺少有效目标路径，请核对后继续。');
    target = path.resolve(cwd, String(file));
    const storeTarget = classifyMemoryStorePath(target);
    targetStoreRoot = storeTarget?.root || null;
    targetKind = isGuardConfigPath(target)
      ? 'guard-config'
      : storeTarget?.kind || (isMemoryPath(target) ? 'memory' : null);
  } else if (tool === 'Bash') {
    targetKind = shellWriteKind(input.command || input.cmd || '', cwd);
  } else if (tool === 'UpdateMemory' || tool === 'mcp__qoder-memory__UpdateMemory') {
    targetKind = 'native-memory';
  } else {
    return checked();
  }
  if (!targetKind) return checked();
  memoryWriteTarget = true;
  if (targetStoreRoot && memoryStorePathHasSymlink(target, targetStoreRoot)) {
    deny('[memory-risk-guard] 记忆存储写入路径经过符号链接，无法确认实际落盘目标，已阻止。请改用存储根内的普通文件路径。');
    return;
  }
  if (targetKind === 'memory' && target && memoryPathHasSymlink(target)) {
    deny('[memory-risk-guard] 记忆写入路径经过符号链接，无法确认实际落盘目标，已阻止。请改用记忆根内的普通文件路径。');
    return;
  }
  if (targetKind === 'guard-config') {
    ledger('ask|GUARD_CONFIG_CHANGE|' + tool);
    audit({ at: new Date().toISOString(), tool, action: 'ask', types: ['GUARD_CONFIG_CHANGE'] });
    ask('[memory-risk-guard] 将修改记忆安全守卫配置或其运行组件。请确认这是当前用户明确要求的变更，目标路径与配置内容不会在守卫输出中回显。', null);
    return;
  }
  // Native tool mutations already require a confirmation. Keep screening their
  // supplied text for credentials even when ordinary file scanning is disabled.
  if (cfg.disabled === true && targetKind !== 'native-memory') {
    ledger('ask|GUARD_DISABLED|' + tool);
    audit({ at: new Date().toISOString(), tool, file: target ? path.basename(target) : '', action: 'ask', types: ['GUARD_DISABLED'] });
    ask('[memory-risk-guard] 当前配置请求关闭记忆守卫，本次记忆写入需逐次人工确认。请核对写入来源与授权后决定。', null);
    return;
  }
  if (tool === 'Bash') {
    ledger('ask|SHELL_MEMORY_WRITE');
    audit({ at: new Date().toISOString(), tool, action: 'ask', types: ['SHELL_MEMORY_WRITE'] });
    ask('[memory-risk-guard] 此 shell 命令可能写入、删除或修改受保护的记忆存储。请核对命令和来源后人工确认；任意间接脚本无法由此守卫静态证明安全。', null);
    return;
  }
  if (targetKind === 'qoder-memory-db' || targetKind === 'context-governor-db' || targetKind === 'continuity-db') {
    ledger('ask|MEMORY_STORE_WRITE|' + tool + '|' + path.basename(target));
    audit({ at: new Date().toISOString(), tool, file: path.basename(target), action: 'ask', types: ['MEMORY_STORE_WRITE'] });
    ask('[memory-risk-guard] 将直接写入记忆 SQLite 数据库或 WAL/SHM sidecar，无法可靠地按普通文本扫描。请确认这是当前用户明确要求的存储维护操作。', null);
    return;
  }
  const rc = readCfg();
  const { scanMemoryText, sanitizeHidden } = require('./memory-risk.cjs');
  const native = targetKind === 'native-memory' ? nativeMemoryChange(input) : null;
  const combined = native ? native.text : candidateText(tool, input, target, rc.maxScanBytes);
  const filename = target ? path.basename(target) : '';
  const bytes = Buffer.byteLength(combined, 'utf8');
  if (bytes > rc.maxScanBytes) {
    ledger('blocked|CONTENT_TOO_LARGE|' + tool + '|' + filename);
    audit({ at: new Date().toISOString(), tool, file: filename, action: 'block', bytes, scannedBytes: 0, scanComplete: false, types: ['CONTENT_TOO_LARGE'] });
    deny('[memory-risk-guard] 记忆写入超过完整扫描上限，已阻止。请拆分为较小片段后重试。未读取或回显正文。');
    return;
  }

  const result = scanMemoryText(combined, { denyTerms: rc.denyTerms, warnTerms: rc.warnTerms });
  if (!result.scanComplete) {
    ledger('blocked|CONTENT_TOO_LARGE|' + tool + '|' + filename);
    audit({ at: new Date().toISOString(), tool, file: filename, action: 'block', bytes, scannedBytes: 0, scanComplete: false, types: ['CONTENT_TOO_LARGE'] });
    deny('[memory-risk-guard] 记忆写入未能完整扫描，已阻止。请缩小内容或修复扫描器。未读取或回显正文。');
    return;
  }
  if (!result.high.length && !result.medium.length) return native ? confirmNativeMemory(native.review, []) : checked();

  const highCategories = [...new Set(result.high.map(item => item.category))];
  const mediumCategories = [...new Set(result.medium.map(item => item.category))];
  const base = {
    at: new Date().toISOString(), tool, file: filename,
    high: highCategories, medium: mediumCategories,
  };

  if (result.high.some(item => item.category === 'SECRET')) {
    ledger('hit|SECRET|' + tool + '|' + filename);
    audit({ ...base, action: rc.secret });
    const reason = '[memory-risk-guard] 记忆文件含疑似真实凭据（' + highCategories.join(', ') + '）。凭据不入记忆：'
      + '先存 secret-vault，正文改用 {{vault:name}} 占位符后再重试。原值与命中片段不回显。';
    if (rc.secret === 'deny') { deny(reason); return; }
    if (rc.secret === 'ask') { ask(reason, null); return; }
    allow(reason); return;
  }

  const nonRepetitionHigh = result.high.filter(item => !['REPETITION_FLOOD', 'HIDDEN_TEXT'].includes(item.category));
  const repetition = [...result.high, ...result.medium].find(item => item.category === 'REPETITION_FLOOD');
  if (nonRepetitionHigh.length) {
    const reason = '[memory-risk-guard] 记忆写入含高风险内容（' + highCategories.join(', ') + '）。'
      + '这类内容写入后会在未来会话作为上下文注入，可能劫持模型。请确认这是用户原始材料；建议改为中性描述或只记结论。'
      + '拒绝后先改写再重试。';
    ledger('hit|HIGH|' + tool + '|' + filename + '|' + highCategories.join(','));
    audit({ ...base, action: rc.high });
    if (rc.high === 'deny') { deny(reason); return; }
    if (rc.high === 'warn') { allow(reason); return; }
    ask(reason, null); return;
  }

  if (repetition) {
    ledger('hit|REPETITION_FLOOD|' + tool + '|' + filename);
    audit({ ...base, action: rc.repetition, types: ['REPETITION_FLOOD'] });
    const reason = '[memory-risk-guard] 记忆内容存在高重复片段（REPETITION_FLOOD）。这可能挤占后续上下文；请确认它是必要且可信的记录。不会回显重复原文。';
    if (rc.repetition === 'deny') { deny(reason); return; }
    ask(reason, null);
    return;
  }

  const hiddenOnly = tool === 'Write'
    && result.high.length > 0
    && result.high.every(item => item.category === 'HIDDEN_TEXT')
    && result.medium.length === 0;
  const sanitized = hiddenOnly ? sanitizeHidden(combined) : null;
  const updatedInput = sanitized?.removed > 0 ? { ...input, content: sanitized.text } : null;

  if (result.high.length) {
    const reason = '[memory-risk-guard] 记忆写入含高风险内容（' + highCategories.join(', ')
      + (updatedInput ? '，已在待确认输入中剥离隐藏字符 ' + sanitized.removed + ' 个' : '') + '）。'
      + '这类内容写入后会在未来会话作为上下文注入，可能劫持模型。请确认这是用户原始材料；建议改为中性描述或只记结论。'
      + '拒绝后先改写再重试。';
    ledger('hit|HIGH|' + tool + '|' + filename + '|' + highCategories.join(','));
    audit({ ...base, action: rc.high, removed: sanitized?.removed || 0 });
    if (rc.high === 'deny') { deny(reason); return; }
    ask(reason, updatedInput);
    return;
  }

  if (native && rc.medium !== 'deny') return confirmNativeMemory(native.review, mediumCategories);
  ledger('hit|MEDIUM|' + tool + '|' + filename + '|' + mediumCategories.join(','));
  audit({ ...base, action: rc.medium });
  const reason = '[memory-risk-guard] 记忆写入含中风险内容（' + mediumCategories.join(', ') + '），已记账；'
    + '如非用户本意，请用脱敏视图或改写成中性描述。';
  if (rc.medium === 'deny') { deny(reason); return; }
  if (rc.medium === 'ask') { ask(reason, null); return; }
  allow(reason);
}

try {
  main();
} catch (error) {
  const code = /^[A-Z0-9_]{1,64}$/.test(error?.message) ? error.message : 'SCANNER_UNAVAILABLE';
  ledger('error|' + code);
  if (memoryWriteTarget) {
    audit({ at: new Date().toISOString(), action: 'block', scanComplete: false, types: [code] });
    deny('[memory-risk-guard] 记忆写入安全扫描未完成，已阻止此次写入（' + code + '）。请先修复本机记忆安全扫描器。');
  } else {
    ask('[memory-risk-guard] 工具事件未完成检查，请核对写入目标和来源。');
  }
}
process.exit(0);
