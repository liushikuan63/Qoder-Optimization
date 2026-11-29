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
      if (process.platform === 'win32') {
        const result = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
        if (result.error) { try { child.kill('SIGKILL'); } catch {} }
      } else { try { child.kill('SIGKILL'); } catch {} }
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
  fs.rmSync(run, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  state.removed = true;
  active.delete(run);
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
