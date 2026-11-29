// --profile selects a parent, never a directory we may erase or a browser to attach to.
// Every capture owns a new child; concurrent runs and pre-existing files stay intact.
import fs from 'node:fs';
import path from 'node:path';
const owned = new Map();

export function createProfile(parent) {
  fs.mkdirSync(parent, { recursive: true });
  const base = fs.realpathSync(parent);
  const run = fs.mkdtempSync(path.join(base, 'capture-'));
  owned.set(run, { real: fs.realpathSync(run), removed: false });
  return run;
}

export function removeProfile(run) {
  const state = owned.get(run);
  if (!state) throw new Error('Browser profile is not owned by this run');
  if (state.removed) return;
  let stat;
  try { stat = fs.lstatSync(run); }
  catch (error) { if (error.code === 'ENOENT') { state.removed = true; return; } throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(run) !== state.real) {
    throw new Error('Browser profile directory was replaced; refusing cleanup');
  }
  fs.rmSync(run, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  state.removed = true;
}
