'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const report = path.resolve(__dirname, '../references/skill-tiering-lazy-load/scripts/skill-tier-report.cjs');
const mentions = path.resolve(__dirname, '../references/skill-trim-with-capability-transfer/scripts/skill-mention-scan.cjs');
const builder = path.resolve(__dirname, '../../../scripts/build-skills-index.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-skill-audit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function put(file, value) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof value === 'string' ? value : JSON.stringify(value));
  }
  function run(script, ...args) {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, QODER_HOME: root },
    });
    assert.ifError(result.error);
    return result;
  }
  function index() {
    const result = run(builder);
    assert.equal(result.status, 0, result.stderr);
  }
  function plugin(enabled) {
    const id = 'qo-api@local';
    const version = '0.4.6';
    const base = 'plugins/cache/local/qo-api/' + version;
    const installPath = path.join(root, base);
    put('settings.json', { enabledPlugins: { [id]: enabled } });
    put('plugins/installed_plugins_v2.json', { version: 2, plugins: { [id]: [{ scope: 'user', version, installPath }] } });
    put('package-activation.json', { pluginProviders: [{ id, version, components: ['skill:local-api-contracts'] }] });
    put(base + '/.qoder-plugin/plugin.json', { name: 'qo-api', version, author: { name: 'Qoder-Optimization' }, skills: './skills/' });
    put(base + '/skills/local-api-contracts/SKILL.md', '---\ndescription: API\n---\n');
  }
  put('skills/skills-router/SKILL.md', '---\ndescription: router\n---\n');
  put('skills-library/skill-authoring-closure/SKILL.md', '---\ndescription: authoring\n---\n');
  put('skills-library/skill-authoring-closure/references/old-name/SKILL.md', '# Merged');
  put('scripts/build-skills-index.cjs', 'throw new Error("must not load scripts from --root")');
  return { root, put, run, index, plugin };
}

test('report reconciles the live plugin selection with the saved index', t => {
  const { root, run, index, plugin } = fixture(t);
  index();
  plugin(true);
  const audit = () => run(report, '--root', root, '--json');
  const missing = audit();
  assert.equal(missing.status, 1, missing.stderr);
  assert.deepEqual(JSON.parse(missing.stdout).index.missing, ['local-api-contracts']);
  index();
  const current = audit();
  assert.equal(current.status, 0, current.stdout + current.stderr);
  assert.deepEqual(JSON.parse(current.stdout).counts, { core: 1, library: 1, plugin: 1, total: 3 });
  plugin(false);
  const disabled = audit();
  assert.equal(disabled.status, 1);
  assert.deepEqual(JSON.parse(disabled.stdout).index.extra, ['local-api-contracts']);
});

test('report detects alias and declared count drift and still flags cross-tier duplicates', t => {
  const { root, put, run, index } = fixture(t);
  index();
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'skills-index.json'), 'utf8'));
  snapshot.count++;
  put('skills-index.json', snapshot);
  put('skills-library/skill-authoring-closure/references/another-name/SKILL.md', '# More');
  const result = run(report, '--json');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).index.countMismatch, true);
  assert.deepEqual(JSON.parse(result.stdout).index.stale, ['skill-authoring-closure']);
  put('skills-library/skills-router/SKILL.md', '# duplicate');
  const duplicate = run(report, '--json');
  assert.equal(duplicate.status, 1);
  assert.deepEqual(JSON.parse(duplicate.stdout).index.duplicate, ['skills-router']);
});

test('standalone report checks two local tiers and flags unverifiable plugin data', t => {
  const { root, run, index, plugin } = fixture(t);
  const copy = path.join(root, 'standalone.cjs');
  fs.copyFileSync(report, copy);
  index();
  assert.equal(run(copy, '--root', root).status, 0);
  plugin(true);
  index();
  assert.equal(run(copy, '--root', root, '--json').status, 2);
});

test('mention scan skips active library skills, aliases and plugins, and finds broken references in library text', t => {
  const { root, put, run, plugin } = fixture(t);
  plugin(true);
  const active = ['skill-authoring-closure', 'old-name', 'local-api-contracts'];
  put('AGENTS.md', active.join(' '));
  put('names.txt', active.join('\n'));
  put('skills-disabled/old-name/SKILL.md', 'merged');
  const scan = () => run(mentions, '--root', root, '--names-file', path.join(root, 'names.txt'), '--strict');
  const clean = scan();
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  put('skills-disabled/retired/SKILL.md', 'retired');
  put('skills-library/skill-authoring-closure/guide.md', 'See retired for details');
  const broken = scan();
  assert.equal(broken.status, 2);
  assert.match(broken.stdout, /skills-library\/skill-authoring-closure\/guide.md:1/);
});

test('mention scan does not follow an unbound library link', t => {
  const { root, put, run } = fixture(t);
  put('skills-disabled/retired/SKILL.md', 'retired');
  const target = path.join(root, 'other');
  fs.renameSync(path.join(root, 'skills-library'), target);
  put('other/private.md', 'retired private-notes');
  fs.symlinkSync(target, path.join(root, 'skills-library'), process.platform === 'win32' ? 'junction' : 'dir');
  const result = run(mentions, '--root', root, '--strict');
  assert.doesNotMatch(result.stdout, /private-notes/);
  assert.equal(result.status, 1);
});
