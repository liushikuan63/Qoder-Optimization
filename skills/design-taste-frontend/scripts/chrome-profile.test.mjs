import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cleanupChrome, createProfile, removeProfile, terminateChild, waitForChromePort } from './chrome-profile.mjs';

test('a cold Chrome can publish its complete port after 15s, within a bounded deadline', async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-cold-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = path.join(base, 'DevToolsActivePort');
  const child = new EventEmitter();
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  fs.writeFileSync(file, '42'); // Incomplete first line, still being written.
  const ready = waitForChromePort(base, child);
  elapsed = 16500;
  fs.writeFileSync(file, '42317\n/devtools/browser/test');
  assert.equal(await ready, 42317);

  fs.writeFileSync(file, '65536\n/devtools/browser/test');
  const stalled = waitForChromePort(base, child);
  elapsed += 30001;
  await assert.rejects(stalled, /Chrome did not start.*DevToolsActivePort/);
});

test('Chrome startup reports an early exit or signal even if the port file exists', async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-exited-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(path.join(base, 'DevToolsActivePort'), '42001\n/devtools/browser/test');
  for (const status of [{ exitCode: 0 }, { exitCode: 23 }, { signalCode: 'SIGTERM' }]) {
    const child = Object.assign(new EventEmitter(), status);
    await assert.rejects(waitForChromePort(base, child), /Chrome exited before startup/);
  }
});

test('simultaneous capture runs preserve the supplied directory and other runs', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-profile-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const existing = path.join(base, 'run-123'); fs.mkdirSync(existing);
  fs.writeFileSync(path.join(existing, 'sentinel'), 'unrelated');
  fs.writeFileSync(path.join(base, 'user-settings'), 'preserve');
  const one = createProfile(base), two = createProfile(base);
  assert.notEqual(one, two);
  fs.writeFileSync(path.join(one, 'DevToolsActivePort'), '1');
  fs.writeFileSync(path.join(two, 'DevToolsActivePort'), '2');
  removeProfile(one);
  assert.equal(fs.existsSync(one), false);
  assert.equal(fs.readFileSync(path.join(two, 'DevToolsActivePort'), 'utf8'), '2');
  assert.equal(fs.readFileSync(path.join(existing, 'sentinel'), 'utf8'), 'unrelated');
  assert.equal(fs.readFileSync(path.join(base, 'user-settings'), 'utf8'), 'preserve');
  removeProfile(one); // idempotent for the owned run
  removeProfile(two);
  assert.throws(() => removeProfile(base), /not owned/);
});

test('profile cleanup refuses a replacement directory link', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-profile-link-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const outside = path.join(base, 'unrelated'); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'sentinel'), 'preserve');
  const run = createProfile(path.join(base, 'profiles'));
  fs.rmdirSync(run); fs.symlinkSync(outside, run, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => removeProfile(run), /replaced/);
  assert.equal(fs.readFileSync(path.join(outside, 'sentinel'), 'utf8'), 'preserve');
});

test('profile cleanup refuses a different ordinary directory at the same path', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-profile-replaced-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const run = createProfile(base);
  fs.renameSync(run, run + '-moved');
  fs.mkdirSync(run);
  fs.writeFileSync(path.join(run, 'sentinel'), 'not this run');
  assert.throws(() => removeProfile(run), /replaced/);
  assert.equal(fs.readFileSync(path.join(run, 'sentinel'), 'utf8'), 'not this run');
});

test('failed Windows taskkill falls back to the owned child process', () => {
  for (const runTaskkill of [
    () => ({ status: 5 }),
    () => ({ error: new Error('taskkill unavailable'), status: null }),
  ]) {
    let kills = 0;
    terminateChild({ pid: 123, kill: signal => { assert.equal(signal, 'SIGKILL'); kills++; } }, { platform: 'win32', runTaskkill });
    assert.equal(kills, 1);
  }
  let kills = 0;
  terminateChild({ pid: 123, kill: () => { kills++; } }, { platform: 'win32', runTaskkill: () => ({ status: 0 }) });
  assert.equal(kills, 0, 'successful process-tree cleanup does not send a second signal');
});

test('effects cleanup failure sets a nonzero exit status and preserves replaced profiles', async t => {
  t.mock.method(console, 'warn', () => {});
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-profile-cleanup-error-'));
  const previousExitCode = process.exitCode;
  t.after(() => {
    process.exitCode = previousExitCode;
    fs.rmSync(base, { recursive: true, force: true });
  });
  const run = createProfile(base);
  fs.renameSync(run, run + '-moved');
  fs.mkdirSync(run);
  fs.writeFileSync(path.join(run, 'sentinel'), 'preserve');
  process.exitCode = 0;
  const cleaned = await cleanupChrome(run, { pid: 123, exitCode: 0, signalCode: null });
  assert.equal(cleaned, false);
  assert.equal(process.exitCode, 1);
  assert.equal(fs.readFileSync(path.join(run, 'sentinel'), 'utf8'), 'preserve');
  process.exitCode = 2;
  assert.equal(await cleanupChrome(run, { pid: 123, exitCode: 0, signalCode: null }), false);
  assert.equal(process.exitCode, 2, 'cleanup failure must preserve an existing failure status');
});

test('a capture watchdog exiting the process cleans only its child and owned profile', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-profile-exit-'));
  let childPid;
  t.after(() => {
    if (childPid) {
      if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(childPid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else { try { process.kill(childPid, 'SIGKILL'); } catch {} }
    }
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  });
  fs.writeFileSync(path.join(base, 'sentinel'), 'not a capture');
  const entry = path.join(base, 'watchdog.mjs');
  fs.writeFileSync(entry, `import fs from 'node:fs';
import { createProfile, spawnChrome } from ${JSON.stringify(new URL('./chrome-profile.mjs', import.meta.url).href)};
const dir = createProfile(${JSON.stringify(base)});
const child = await spawnChrome(dir, process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(path.join(base, 'child.json'))}, JSON.stringify({ pid: child.pid, dir }));
setTimeout(() => process.exit(2), 50);
`);
  const result = spawnSync(process.execPath, [entry], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.equal(result.error, undefined, result.stderr);
  assert.equal(result.status, 2, result.stderr);
  const child = JSON.parse(fs.readFileSync(path.join(base, 'child.json'), 'utf8'));
  childPid = child.pid;
  assert.equal(fs.existsSync(child.dir), false, 'forced exit left the owned profile behind');
  assert.throws(() => process.kill(child.pid, 0), /ESRCH/, 'forced exit left the owned child running');
  childPid = undefined;
  assert.equal(fs.readFileSync(path.join(base, 'sentinel'), 'utf8'), 'not a capture');
});
