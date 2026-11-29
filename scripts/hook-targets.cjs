'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const MAX_COMMAND = 65536;
const MAX_ARGUMENTS = 256;
const MAX_ARGUMENT = 32768;
const MAX_PATH = 4096;
const SCRIPT = /\.(?:c?js|mjs)$/i;
const basename = value => value.split(/[\\/]/).pop();

function scriptsInCommand(command) {
  if (typeof command !== 'string' || !command || command.length > MAX_COMMAND) return [];
  const found = new Set();
  for (const match of command.matchAll(/["']([^"']*[\\/]scripts[\\/][A-Za-z0-9._-]+\.(?:c?js|mjs))["']/g)) found.add(match[1]);
  for (const match of command.matchAll(/([A-Za-z]:[\\/][^"'\s]*[\\/]scripts[\\/][A-Za-z0-9._-]+\.(?:c?js|mjs))/g)) found.add(match[1]);
  return [...found];
}

// Deliberately a bounded tokenizer, not a shell: no expansion, subprocesses or
// loading a referenced module. Native command+args retains argv boundaries.
function commandWords(command) {
  if (typeof command !== 'string' || !command || command.length > MAX_COMMAND) return null;
  const words = [];
  let word = '', quote = '', active = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\\' && quote === '"' && command[i + 1] === '"') word += command[++i];
      else word += c;
    } else if (c === '"' || c === "'") { quote = c; active = true; }
    else if (/\s/.test(c)) {
      if (active) { words.push(word); word = ''; active = false; }
    } else { word += c; active = true; }
    if (word.length > MAX_ARGUMENT || words.length > MAX_ARGUMENTS) return null;
  }
  if (quote) return null;
  if (active) words.push(word);
  return words.length && words.length <= MAX_ARGUMENTS + 1 ? words : null;
}

function validArguments(args) {
  return Array.isArray(args) && args.length <= MAX_ARGUMENTS
    && args.every(arg => typeof arg === 'string' && arg.length <= MAX_ARGUMENT && !arg.includes('\0'))
    && args.reduce((total, arg) => total + arg.length, 0) <= MAX_COMMAND;
}

function scriptPath(value) {
  return typeof value === 'string' && value.length <= MAX_PATH && !/[\x00-\x1f]/.test(value)
    && !value.startsWith('-') && SCRIPT.test(value);
}

function absolutePath(value) {
  return path.posix.isAbsolute(value) || path.win32.isAbsolute(value);
}

function packagePayload(token) {
  if (typeof token !== 'string' || token.length > MAX_ARGUMENT || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.toString('base64url') !== token) return null;
    const input = JSON.parse(bytes.toString('utf8'));
    if (!input || Array.isArray(input) || typeof input !== 'object'
      || !['args,client,event,script', 'args,client,event,script,timeout'].includes(Object.keys(input).sort().join(','))
      || (Object.hasOwn(input, 'timeout') && (!Number.isSafeInteger(input.timeout) || input.timeout < 1 || input.timeout > Math.floor(0x7fffffff / 1000)))
      || typeof input.client !== 'string' || input.client.length > MAX_PATH
      || /[\x00-\x1f]/.test(input.client) || !absolutePath(input.client)
      || typeof input.event !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,127}$/.test(input.event)
      || typeof input.script !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(?:c?js|mjs)$/.test(input.script)
      || !validArguments(input.args)) return null;
    return input;
  } catch { return null; }
}

function inspectHookTargets(hook) {
  const out = { targets: [], invocation: null, packageHook: null };
  if (!hook || typeof hook !== 'object' || typeof hook.command !== 'string') return out;
  const targets = new Set(scriptsInCommand(hook.command));
  let words;
  if (hook.args === undefined) words = commandWords(hook.command);
  else if (validArguments(hook.args) && hook.command.length && hook.command.length <= MAX_ARGUMENT) {
    // Quoting a native executable is unnecessary, but old settings may have it.
    const command = hook.command.replace(/^(["'])(.*)\1$/, '$2');
    words = [command, ...hook.args];
  }
  if (words && words.length) {
    const [executable, ...args] = words;
    out.invocation = { executable, args };
    if (scriptPath(executable)) targets.add(executable);
    if (scriptPath(args[0])) targets.add(args[0]);
    const fileFlag = args.findIndex(arg => /^-File$/i.test(arg));
    if (fileFlag >= 0 && scriptPath(args[fileFlag + 1])) targets.add(args[fileFlag + 1]);
    if (/^node(?:js)?(?:\.exe)?$/i.test(basename(executable)) && args.length === 2
      && scriptPath(args[0]) && basename(args[0]) === 'run-package-hook.cjs') {
      const payload = packagePayload(args[1]);
      if (payload) {
        out.packageHook = payload;
        // The runner loads a sibling of itself, not an arbitrary payload.client
        // path. Keep the client binding for parity checks, but never join an
        // unvalidated script name (or require/execute any part of the payload).
        const paths = /^[A-Za-z]:[\\/]|\\/.test(args[0]) ? path.win32 : path.posix;
        targets.add(paths.join(paths.dirname(args[0]), payload.script));
      }
    }
  }
  out.targets = [...targets];
  return out;
}

function targetExists(target, scriptsDir) {
  const expanded = target.replace(/^~(?=[\\/])/, process.env.HOME || process.env.USERPROFILE || os.homedir());
  if (absolutePath(expanded)) return fs.existsSync(expanded);
  return fs.existsSync(path.join(scriptsDir, basename(expanded)));
}

function findMissingHookTargets(settingsFile, scriptsDir) {
  let settings;
  try { settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); }
  catch { return []; }
  if (!settings || typeof settings !== 'object' || !settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) return [];
  const missing = new Set();
  for (const groups of Object.values(settings.hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!group || !Array.isArray(group.hooks)) continue;
      for (const hook of group.hooks) {
        if (!hook || typeof hook.command !== 'string') continue;
        for (const target of inspectHookTargets(hook).targets) {
          if (!targetExists(target, scriptsDir)) missing.add(basename(target));
        }
      }
    }
  }
  return [...missing].sort();
}

module.exports = { scriptsInCommand, findMissingHookTargets, inspectHookTargets };
