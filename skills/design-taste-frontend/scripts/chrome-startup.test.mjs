import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const cases = [
  ['shoot', 'shoot.mjs', ['--url', 'http://127.0.0.1:1/', '--out', 'unused.png', '--no-tiles']],
  ['perf', 'perf.mjs', ['http://127.0.0.1:1/', '--w', '390', '--runs', '1']],
  ['effects', 'effects.mjs', ['shot', '--url', 'http://127.0.0.1:1/', '--out', 'unused.png']],
  ['moments', 'moments.mjs', ['shoot', '--out', 'unused', '--url', 'unused.html', '--port', '0']],
  ['consistency', 'consistency.mjs', ['http://127.0.0.1:1/', '--quick', '--widths', '390', '--out', 'unused']],
  ['icons', 'icons.mjs', ['measure']],
];

for (const [name, file, args] of cases) test(`${name} reports a failed Chrome spawn and preserves the profile parent`, t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-startup-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 }));
  const profile = path.join(base, 'profiles'); fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, 'user-settings'), 'preserve');
  let entry = path.join(scripts, file);
  if (name === 'icons') {
    const kit = path.join(base, 'kit'); fs.mkdirSync(path.join(kit, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(kit, 'assets', 'icons'), { recursive: true });
    for (const module of ['icons.mjs', 'chrome-profile.mjs']) fs.copyFileSync(path.join(scripts, module), path.join(kit, 'scripts', module));
    fs.writeFileSync(path.join(kit, 'assets', 'icons', 'index.json'), JSON.stringify({ apps: [], files: [] }));
    entry = path.join(kit, 'scripts', file);
  }
  // A real existing directory passes the legacy discovery check but cannot be spawned.
  // No browser or external service is started; all six public CLI paths must clean up.
  const result = spawnSync(process.execPath, [entry, ...args, '--profile', profile], {
    cwd: base, env: { ...process.env, CHROME_PATH: base, CHROME: base, TASTE_SKILL_TMP: path.join(base, 'runtime') },
    encoding: 'utf8', timeout: 10000, windowsHide: true,
  });
  const output = result.stdout + result.stderr;
  assert.equal(result.error, undefined, output);
  assert.notEqual(result.status, 0, output);
  assert.match(output, /Chrome failed to start:/, output);
  assert.doesNotMatch(output, /Unhandled 'error' event/);
  assert.deepEqual(fs.readdirSync(profile), ['user-settings'], output);
  assert.equal(fs.readFileSync(path.join(profile, 'user-settings'), 'utf8'), 'preserve');
});
