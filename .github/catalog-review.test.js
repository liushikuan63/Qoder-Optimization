'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const source = path.resolve(__dirname, '..');

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-review-'));
  const pkg = path.join(base, 'package'), client = path.join(base, 'client');
  const put = (p, bytes) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes); };
  const entry = { id: 'skill:demo', category: 'skill', name: 'demo', status: 'shipped', source: 'skills/demo', install: { mode: 'copy-skill', tier: 'library' } };
  const catalog = path.join(pkg, 'catalog.json');
  const body = '---\nname: demo\ndescription: catalog review\n---\n# Packaged skill\n';
  put(path.join(pkg, 'skills/demo/SKILL.md'), body);
  put(catalog, JSON.stringify({ schema: 1, entries: [entry] }));
  const env = { ...process.env, HOME: path.join(base, 'home'), USERPROFILE: path.join(base, 'home'), QODER_HOME: client, QODER_SHARE_CATALOG: catalog, TEMP: base, TMP: base, TMPDIR: base };
  const run = args => spawnSync(process.execPath, [path.join(source, 'scripts/pkg-catalog.cjs'), ...args], { env, encoding: 'utf8', timeout: 20000 });
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, pkg, client, entry, catalog, body, put, run };
}

for (const args of [
  ['install', 'skill:demo', '--apply', '--tier'],
  ['install', 'skill:demo', '--apply', '--tier', ''],
  ['install', 'skill:demo', '--apply', '--catalog'],
  ['install', 'skill:demo', '--apply', '--catalog', ''],
  ['install', 'skill:demo', '--apply', '--aply'],
  ['install', 'skill:demo', '--apply', '--tier', 'core', '--tier', 'library'],
  ['register', '--apply'],
  ['drift', 'unexpected-target'],
]) {
  test('catalog CLI rejects ambiguous arguments before writing: ' + JSON.stringify(args), t => {
    const f = fixture(t), r = f.run(args);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(fs.existsSync(f.client), false, 'invalid arguments created a client or installed files');
  });
}

test('each shipped legacy name ranks its owning skill first ahead of incidental mentions', () => {
  const { searchEntries } = require('../scripts/pkg-catalog.cjs');
  const { entries } = JSON.parse(fs.readFileSync(path.join(source, 'catalog.json'), 'utf8'));
  const { clusters } = JSON.parse(fs.readFileSync(path.join(source, 'scripts/merged-skills.json'), 'utf8'));
  for (const { primary, members } of clusters) {
    for (const name of members) assert.equal(searchEntries(entries, name, 1)[0]?.e.id, 'skill:' + primary, name);
  }
});

test('drift compares every installed tier instead of only the first copy', t => {
  const f = fixture(t);
  f.put(path.join(f.client, 'skills/demo/SKILL.md'), f.body);
  f.put(path.join(f.client, 'skills-library/demo/SKILL.md'), 'local edits in the second tier');
  const r = f.run(['drift']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRIFT 1/);
  assert.match(r.stdout, /skills-library/);
  assert.doesNotMatch(r.stdout, /DRIFT_NONE/);
});

test('drift reports an unavailable package source instead of asserting equality', t => {
  const f = fixture(t);
  f.put(path.join(f.client, 'skills-library/demo/SKILL.md'), f.body);
  fs.rmSync(path.join(f.pkg, 'skills/demo'), { recursive: true });
  const r = f.run(['drift']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /DRIFT_UNVERIFIED/);
  assert.doesNotMatch(r.stdout, /DRIFT_NONE/);
});

for (const cause of ['unbound library', 'missing source entry point']) test('drift reports ' + cause + ' as unverified', t => {
  const f = fixture(t);
  f.put(path.join(f.client, 'skills/demo/SKILL.md'), f.body);
  if (cause === 'unbound library') {
    const library = path.join(f.base, 'library');
    fs.mkdirSync(library);
    fs.symlinkSync(library, path.join(f.client, 'skills-library'), process.platform === 'win32' ? 'junction' : 'dir');
  } else {
    fs.unlinkSync(path.join(f.pkg, 'skills/demo/SKILL.md'));
    for (const dir of [f.pkg, f.client]) f.put(path.join(dir, 'skills/demo/reference.md'), 'same');
  }
  const r = f.run(['drift']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /DRIFT_UNVERIFIED/);
  assert.doesNotMatch(r.stdout, /DRIFT_NONE/);
});

test('non-UTF-8 text bytes remain distinct while UTF-8 line endings compare equally', t => {
  const f = fixture(t);
  f.put(path.join(f.client, 'skills/demo/SKILL.md'), f.body);
  const local = path.join(f.client, 'skills/demo/legacy.txt');
  const bundled = path.join(f.pkg, 'skills/demo/legacy.txt');
  f.put(local, Buffer.from([0xfe, 0x0a]));
  f.put(bundled, Buffer.from([0xff, 0x0a]));
  assert.match(f.run(['drift']).stdout, /DRIFT 1/);
  f.put(local, '中文\r\n');
  f.put(bundled, '中文\n');
  assert.match(f.run(['drift']).stdout, /DRIFT_NONE/);
});

test('single-entry installs default to library and updates preserve an existing tier', t => {
  const f = fixture(t);
  const args = ['install', f.entry.id, '--non-interactive'];
  const setTier = tier => {
    f.entry.install.tier = tier;
    f.put(f.catalog, JSON.stringify({ schema: 1, entries: [f.entry] }));
  };
  setTier('core');
  assert.match(f.run(args).stdout, /skills-library/);
  const installed = f.run([...args, '--apply']);
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-resident.json')), false);
  assert.equal(fs.readFileSync(path.join(f.client, 'skills-library/demo/SKILL.md'), 'utf8'), f.body);
  fs.renameSync(path.join(f.client, 'skills-library'), path.join(f.client, 'skills'));
  f.put(path.join(f.client, 'skills/demo/SKILL.md'), 'old');
  setTier('library');
  const updated = f.run([...args, '--force', '--apply']);
  assert.equal(updated.status, 0, updated.stderr);
  assert.equal(fs.readFileSync(path.join(f.client, 'skills/demo/SKILL.md'), 'utf8'), f.body);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/demo')), false);
});

for (const tier of ['skills', 'skills-library']) test('scripts reject an incomplete skill dependency in ' + tier, t => {
  const f = fixture(t);
  const script = { id: 'script:helper.js', name: 'helper.js', category: 'script', status: 'shipped', source: 'scripts/helper.js', install: { mode: 'copy-file' } };
  f.put(path.join(f.pkg, script.source), "resolveSkillFile('demo', 'SKILL.md');");
  f.put(f.catalog, JSON.stringify({ schema: 1, entries: [f.entry, script] }));
  f.put(path.join(f.client, tier, 'demo/user-file.md'), 'local');
  const args = ['install', script.id, '--apply'];
  const incomplete = f.run(args);
  assert.notEqual(incomplete.status, 0, incomplete.stdout + incomplete.stderr);
  assert.equal(fs.existsSync(path.join(f.client, script.source)), false);
  f.put(path.join(f.client, tier, 'demo/SKILL.md'), 'my version');
  const complete = f.run(args);
  assert.equal(complete.status, 0, complete.stderr);
  assert.equal(fs.readFileSync(path.join(f.client, tier, 'demo/SKILL.md'), 'utf8'), 'my version');
});

test('a partial skill directory with a missing entry point is reported as drift', t => {
  const f = fixture(t);
  f.put(path.join(f.client, 'skills-library/demo/local.md'), 'preserve local notes');
  const r = f.run(['drift']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRIFT 1/);
  assert.doesNotMatch(r.stdout, /DRIFT_NONE/);
});

test('ordinary installed copies compare cleanly while extra local files remain outside the comparison', t => {
  const f = fixture(t);
  f.put(path.join(f.client, 'skills-library/demo/SKILL.md'), f.body);
  f.put(path.join(f.client, 'skills-library/demo/local-notes.md'), 'local only');
  const r = f.run(['drift']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRIFT_NONE/);
});

test('catalog valid install remains dry-run unless apply is explicit', t => {
  const f = fixture(t);
  const preview = f.run(['install', 'skill:demo', '--tier', 'core']);
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(fs.existsSync(f.client), false);
  const applied = f.run(['install', 'skill:demo', '--tier', 'core', '--apply']);
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
  assert.equal(fs.readFileSync(path.join(f.client, 'skills/demo/SKILL.md'), 'utf8'), f.body);
});
