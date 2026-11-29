import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProfile, removeProfile } from './chrome-profile.mjs';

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
