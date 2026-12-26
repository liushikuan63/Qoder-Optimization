// --profile selects a parent, never a directory we may erase or a browser to attach to.
// Every capture owns a new child; concurrent runs and pre-existing files stay intact.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
const owned = new Map();
const active = new Map();
let exitHooks = false;

// CLI watchdogs and signals can bypass a caller's finally block. The exit hook is
// a last resort for only the children this module started, never a browser search.
function cleanupActive() {
  for (const [run, child] of active) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
        terminateChild(child);
    }
    try { removeProfile(run); }
    catch (error) { console.error('Chrome profile cleanup: ' + error.message); }
  }
}

function ensureExitHooks() {
  if (exitHooks) return;
  exitHooks = true;
  process.once('exit', cleanupActive);
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.once(signal, () => { cleanupActive(); process.exit(code); });
  }
}

export function createProfile(parent) {
  fs.mkdirSync(parent, { recursive: true });
  const base = fs.realpathSync(parent);
  const run = fs.mkdtempSync(path.join(base, 'capture-'));
  const identity = fs.lstatSync(run, { bigint: true });
  owned.set(run, { real: fs.realpathSync(run), dev: identity.dev, ino: identity.ino, removed: false });
  return run;
}

export function removeProfile(run) {
  const state = owned.get(run);
  if (!state) throw new Error('Browser profile is not owned by this run');
  if (state.removed) { active.delete(run); return; }
  let stat;
  try { stat = fs.lstatSync(run, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') { state.removed = true; active.delete(run); return; } throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(run) !== state.real || stat.dev !== state.dev || stat.ino !== state.ino) {
    throw new Error('Browser profile directory was replaced; refusing cleanup');
  }
  fs.rmSync(run, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  state.removed = true;
  active.delete(run);
}

// A cold launch may take more than 15s. Chrome writes the port on the first
// line and the browser path on the next, sometimes across separate writes.
export const CHROME_STARTUP_MS = 30000;

export async function waitForChromePort(profile, child) {
  const portFile = path.join(profile, 'DevToolsActivePort');
  const deadline = performance.now() + CHROME_STARTUP_MS;
  let launchError;
  const onError = error => { launchError = error; };
  child.once('error', onError);
  try {
    while (performance.now() < deadline) {
      if (launchError) throw launchError;
      const status = child.exitCode ?? child.signalCode;
      if (status != null) throw new Error('Chrome exited before startup: ' + status);
      try {
        const line = /^(\d{1,5})\r?\n/.exec(fs.readFileSync(portFile, 'utf8'));
        const port = Number(line?.[1]);
        if (port > 0 && port <= 65535) return port;
      } catch (error) {
        if (!['ENOENT', 'EBUSY', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Chrome did not start within ' + CHROME_STARTUP_MS + 'ms (no valid DevToolsActivePort)');
  } finally {
    child.off('error', onError);
  }
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    const done = value => {
      clearTimeout(timer);
      child.removeListener('exit', onExit);
      resolve(value);
    };
    const onExit = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    child.once('exit', onExit);
  });
}

// Close only the Chrome child started for this owned profile. Wait for the
// process tree to release profile locks before deleting the owned directory.
export async function closeChrome(profile, child, requestClose = null) {
  if (requestClose) {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 1500);
      Promise.resolve().then(requestClose).then(
        () => { clearTimeout(timer); resolve(); },
        () => { clearTimeout(timer); resolve(); },
      );
    });
  }

  if (!await waitForExit(child, 4000)) terminateChild(child);
  if (!await waitForExit(child, 5000)) {
    terminateChild(child);
  }
  if (!await waitForExit(child, 2000)) throw new Error(`Chrome process ${child.pid ?? '(unknown)'} did not exit; profile retained at ${profile}`);
  await new Promise(resolve => setTimeout(resolve, 250));
  removeProfile(profile);
}

export function terminateChild(child, { platform = process.platform, runTaskkill = (args, options) => spawnSync('taskkill.exe', args, options) } = {}) {
  if (platform === 'win32' && child.pid) {
    let result;
    try { result = runTaskkill(['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 }); }
    catch (error) { result = { error }; }
    if (!result || result.error || result.status !== 0) {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }
    return;
  }
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
}

// effects.mjs historically logged cleanup errors and could then exit successfully.
// Keep cleanup best-effort during an existing failure, but never let it report green.
export async function cleanupChrome(profile, child, requestClose = null) {
  try {
    await closeChrome(profile, child, requestClose);
    return true;
  } catch (error) {
    console.warn('Chrome profile cleanup: ' + error.message);
    if (!process.exitCode) process.exitCode = 1;
    return false;
  }
}

// Resolve the executable inside this boundary too: failed discovery or spawn must
// not strand a fresh profile before the caller's browser/session cleanup begins.
export async function spawnChrome(profile, executable, args, options = {}) {
  try {
    const child = spawn(typeof executable === 'function' ? executable() : executable, args, { windowsHide: true, ...options });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
    });
    active.set(profile, child);
    ensureExitHooks();
    return child;
  } catch (error) {
    try { removeProfile(profile); } catch (cleanupError) { error.message += `; profile cleanup: ${cleanupError.message}`; }
    throw new Error(`Chrome failed to start: ${error.message}`, { cause: error });
  }
}
