#!/usr/bin/env node
'use strict';
// Only a declared hook can be loaded. Bind scope before any helper is required;
// __dirname alone identifies the shared scripts directory, not a CN client.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { TextDecoder } = require('node:util');
const { HOOKS, MAX_HOOK_TIMEOUT } = require('./workflow-profile.cjs');
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const MAX_GUARD_BYTES = 8 * 1024 * 1024;
const guardReceipts = new Map([
  ['memory-risk-guard.js', { event: 'PreToolUse', flag: 'QODER_MEMORY_GUARD_RECEIPT', field: 'memoryGuardChecked' }],
  ['context-risk-guard.js', { event: 'PostToolUse', flag: 'QODER_CONTEXT_GUARD_RECEIPT', field: 'contextGuardChecked' }],
]);

function readBounded(fd) {
  const chunks = [];
  const buffer = Buffer.allocUnsafe(64 * 1024);
  let size = 0;
  while (size < MAX_GUARD_BYTES) {
    const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, MAX_GUARD_BYTES - size), null);
    if (count === 0) return Buffer.concat(chunks, size);
    chunks.push(Buffer.from(buffer.subarray(0, count)));
    size += count;
  }
  throw new Error('guard input limit');
}

function blockOnIncomplete(client) {
  let fd;
  try {
    fd = fs.openSync(path.join(client, 'context-risk-guard.json'), fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    return fs.fstatSync(fd).isFile() && JSON.parse(strictUtf8.decode(readBounded(fd))).mode?.toLowerCase() === 'block';
  } catch { return false; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function incompleteGuard(input) {
  let reply;
  if (input.event === 'PreToolUse') {
    reply = { hookSpecificOutput: { hookEventName: input.event, permissionDecision: 'ask',
      permissionDecisionReason: '【记忆安全】写入守卫未能完成检查（SCAN_INCOMPLETE）。请核对目标、内容和来源后决定是否继续。' } };
  } else {
    const warning = '【上下文安全】工具返回尚未完成安全检查（SCAN_INCOMPLETE）。请独立核实来源，再决定是否保存记忆或执行操作。';
    reply = blockOnIncomplete(input.client) ? { decision: 'block', reason: warning }
      : { hookSpecificOutput: { hookEventName: input.event, additionalContext: warning } };
  }
  process.stdout.write(JSON.stringify(reply) + '\n');
}

function hasKeys(value, ...keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

const hasText = value => typeof value === 'string' && value.trim().length > 0;

// In syntactically valid JSON, each colon outside a string is one object
// member. JSON.parse drops earlier duplicate members, including their subtrees.
function jsonMemberCount(text) {
  let count = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (quoted && c === '\\') i++;
    else if (!quoted && c === ':') count++;
  }
  return count;
}

function guardReply(stdout, guard) {
  const text = strictUtf8.decode(stdout);
  const reply = JSON.parse(text);
  const canonical = JSON.stringify(reply);
  if (text.trim() !== canonical && jsonMemberCount(text) !== jsonMemberCount(canonical)) throw new Error('ambiguous guard reply');
  if (hasKeys(reply, 'continue', guard.field) && reply.continue === true && reply[guard.field] === true) return null;
  const block = reply?.decision === 'block' && hasText(reply.reason);
  if (block && hasKeys(reply, 'decision', 'reason')) return stdout;

  const output = reply?.hookSpecificOutput;
  if (output?.hookEventName === guard.event) {
    const outputOnly = hasKeys(reply, 'hookSpecificOutput');
    if (guard.event === 'PostToolUse') {
      if (outputOnly && hasKeys(output, 'hookEventName', 'additionalContext') && hasText(output.additionalContext)) return stdout;
    } else if (hasText(output.permissionDecisionReason)) {
      const fields = ['hookEventName', 'permissionDecision', 'permissionDecisionReason'];
      if (hasKeys(output, ...fields)) {
        if (outputOnly && ['allow', 'ask', 'deny'].includes(output.permissionDecision)) return stdout;
        if (block && hasKeys(reply, 'decision', 'reason', 'hookSpecificOutput')
            && output.permissionDecision === 'deny' && reply.reason === output.permissionDecisionReason) return stdout;
      } else if (outputOnly && hasKeys(output, ...fields, 'updatedInput') && ['ask', 'allow'].includes(output.permissionDecision)
          && output.updatedInput !== null && typeof output.updatedInput === 'object' && !Array.isArray(output.updatedInput)) return stdout;
    }
  }
  throw new Error('invalid guard reply');
}

function runGuard(input, guard, target, options) {
  let raw, payload;
  try {
    raw = readBounded(0);
    payload = JSON.parse(strictUtf8.decode(raw));
    if (!hasText(payload?.hook_event_name)) throw new Error('invalid guard event');
  } catch { incompleteGuard(input); return; }
  if (payload.hook_event_name !== input.event) throw new Error('event binding mismatch');
  const tool = payload.tool_name || payload.toolName || payload.tool;
  if (!hasText(tool) || tool.length > 256 || /[\r\n|]/.test(tool)) { incompleteGuard(input); return; }

  // Only the declared, client-bound child can provide the completion receipt.
  // Decode stdout after its exit status is known so partial results never reach the host.
  try {
    options.env[guard.flag] = '1';
    const result = spawnSync(process.execPath, [target, ...input.args], { ...options, input: raw, stdio: ['pipe', 'pipe', 'ignore'] });
    if (result.error || result.status !== 0) throw new Error('guard child unavailable');
    const reply = guardReply(result.stdout, guard);
    if (reply) process.stdout.write(reply);
  } catch { incompleteGuard(input); }
}

function main() {
  if (process.argv.length !== 3 || process.argv[2].length > 32768 || !/^[A-Za-z0-9_-]+$/.test(process.argv[2])) throw new Error('invalid payload');
  const encoded = Buffer.from(process.argv[2], 'base64url');
  if (encoded.toString('base64url') !== process.argv[2]) throw new Error('invalid payload');
  const input = JSON.parse(encoded.toString('utf8'));
  const keys = input && Object.keys(input).sort().join(',');
  if (!input || !['args,client,event,script', 'args,client,event,script,timeout'].includes(keys) || typeof input.client !== 'string' || !path.isAbsolute(input.client)) throw new Error('invalid binding');
  const spec = HOOKS.find(item => item[0] === input.event && item[1] === input.script);
  if (!spec || JSON.stringify(input.args) !== JSON.stringify(spec[4] || [])) throw new Error('unknown hook');
  const timeout = keys === 'args,client,event,script' ? spec[2] : input.timeout;
  if (!Number.isSafeInteger(timeout) || timeout < spec[2] || timeout > MAX_HOOK_TIMEOUT) throw new Error('invalid timeout');
  if (fs.realpathSync.native(path.join(input.client, 'scripts/run-package-hook.cjs')) !== fs.realpathSync.native(__filename)) throw new Error('client binding mismatch');
  const target = path.join(__dirname, input.script);
  const options = { env: { ...process.env, QODER_HOME: path.resolve(input.client) }, windowsHide: true, timeout: timeout * 1000 - 1500, maxBuffer: 4 * 1024 * 1024 };
  const guard = guardReceipts.get(input.script);
  if (guard?.event === input.event) return runGuard(input, guard, target, options);
  const raw = fs.readFileSync(0, 'utf8');
  let event; try { event = JSON.parse(raw).hook_event_name; } catch {}
  if (event !== input.event) throw new Error('event binding mismatch');
  // A child preserves both synchronous readFileSync(0) and asynchronous
  // process.stdin consumers (fact-ledger uses the latter). Never consume stdin
  // then monkey-patch only one API: that silently drops facts for another cwd.
  const result = spawnSync(process.execPath, [target, ...input.args], { ...options, input: raw, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error || result.status === null) throw new Error('hook child unavailable: ' + (result.error?.code || result.signal || 'unknown'));
  process.exitCode = result.status;
}

try { main(); } catch (error) { process.stderr.write('PACKAGE_HOOK_UNAVAILABLE: ' + error.message + '\n'); process.exitCode = 0; }
