'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { buildRules } = require('../plugins/rules-edition.cjs');
const { BASE_IDS } = require('../scripts/install-package.cjs');
const { CORE_SKILLS, COMPLETE_IDS } = require('../scripts/workflow-profile.cjs');
const { dependenciesFor } = require('../scripts/package-dependencies.cjs');
const { filesUnder } = require('../scripts/pack-share-extras.cjs');
const root = path.resolve(__dirname, '..');
const readJson = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));

function workspace(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-rules-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  return temp;
}

test('rules edition ships only workflow entries, runtime files and aligned metadata', t => {
  const dir = path.join(workspace(t), '规则 edition');
  const version = readJson(root, 'catalog.json').package.version;
  const result = buildRules(root, dir);
  const catalog = readJson(dir, 'catalog.json');
  const manifest = readJson(dir, 'skills-manifest.json');
  assert.deepEqual(readJson(dir, 'edition.json'), { edition: 'rules', version });
  assert.deepEqual(result, { edition: 'rules', version, counts: catalog.counts });
  assert.equal(catalog.package.version, version);
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.skills.filter(s => s.tier === 'core').map(s => s.name).sort(), [...CORE_SKILLS].sort());
  assert.equal(CORE_SKILLS.length, 5);
  const skills = [...CORE_SKILLS, 'secret-vault', 'self-evolution', 'goal-driven-execution', 'continuation-state-audit',
    'safe-text-editing', 'image-detail-inspect', 'parallel-orchestration', 'production-readiness-audit'];
  assert.deepEqual(manifest.skills.map(s => s.name).sort(), skills.sort());
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')).sort(), skills);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'commands')).sort(), [
    'checkpoint.md', 'clarify.md', 'fact.md', 'grill-me.md', 'mcp-toggle.md', 'pkg-find.md', 'skill-load.md',
  ]);
  const ids = new Set(catalog.entries.map(e => e.id));
  for (const id of [...BASE_IDS, ...COMPLETE_IDS, 'script:install-package.cjs', 'script:install-node.ps1',
    'script:tmp-round-scan.cjs', 'script:verification-benchmark.cjs', 'script:clarify-contract.test.js',
    'script:readiness-report-check.cjs', 'script:convention-runtime', 'script:continuity.cjs',
    'script:disk-migration-candidates.sh', 'script:plugin-providers.cjs']) assert.ok(ids.has(id), id);
  for (const id of ['script:install-continuity.cjs', 'script:office', 'script:integration-doc-check.cjs']) {
    assert.equal(ids.has(id), false, id);
  }
  const files = ['README.md', 'VERSION', 'LICENSE', 'install.cmd', 'edition.json', 'catalog.json',
    'skills-manifest.json', 'Qoder-AI编码通用规则.md'];
  const counts = { skill: 0, script: 0, command: 0, agent: 0 };
  for (const entry of catalog.entries) {
    counts[entry.category]++;
    assert.equal(entry.status, 'shipped');
    assert.deepEqual(dependenciesFor(dir, entry), entry.dependencies, entry.id);
    for (const id of entry.dependencies) assert.ok(ids.has(id), id);
    const members = entry.install.mode === 'copy-file' ? [entry.source] : filesUnder(root, entry.source);
    if (entry.category === 'skill') {
      assert.equal(manifest.skills.find(s => s.name === entry.name).files, members.length);
    }
    for (const file of members) {
      assert.ok(fs.readFileSync(path.join(dir, file)).equals(fs.readFileSync(path.join(root, file))), file);
    }
    files.push(...members);
  }
  assert.equal(counts.agent, 0);
  assert.deepEqual(counts, catalog.counts);
  const actual = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(file => file.isFile())
    .map(file => path.relative(dir, path.join(file.parentPath, file.name)).split(path.sep).join('/'));
  assert.deepEqual(actual.sort(), files.sort());
  const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  assert.match(readme, /规则版整套安装/);
  assert.match(readme, /qodercli plugin install --scope local/);
  assert.match(readme, /完整版.*--update-plugin/);
});

test('rules edition previews the whole workflow and rejects individual installs through both entry points', t => {
  const home = workspace(t);
  const dir = path.join(home, 'rules');
  const client = path.join(home, '.qoder-cn');
  buildRules(root, dir);
  function run(...args) {
    const result = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 30000,
      env: { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client } });
    if (result.error) throw result.error;
    return result;
  }
  const preview = ['scripts/install-package.cjs', '--client-root', client, '--no-auto-bind', '--dry-run', '--json'];
  const result = run(...preview);
  assert.equal(result.status, 0, result.stderr);
  const { plan } = JSON.parse(result.stdout);
  assert.equal(plan.edition, 'rules');
  assert.equal(plan.profile, 'complete');
  assert.equal(plan.baseReady, true);
  const expected = readJson(dir, 'catalog.json').entries.map(e => e.id)
    .filter(id => !['script:install-package.cjs', 'script:install-node.ps1'].includes(id));
  assert.deepEqual(plan.changes.map(e => e.id).sort(), expected.sort());
  for (const args of [
    [...preview, '--install', 'skill:skills-router'],
    [...preview, '--plugins', 'all'],
    ['scripts/pkg-catalog.cjs', 'install', 'skill:skills-router', '--catalog', 'catalog.json', '--apply', '--non-interactive'],
  ]) {
    const rejected = run(...args);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /规则版固定整套安装/);
  }
  assert.equal(fs.existsSync(client), false);
});

test('a fresh build excludes private files, refuses overwrites and fails closed on invalid source metadata', t => {
  const temp = workspace(t);
  const source = path.join(temp, 'source');
  const target = path.join(temp, 'rules');
  buildRules(root, source);
  const backup = 'skills/skills-router/SKILL.md.bak';
  fs.writeFileSync(path.join(source, backup), 'private');
  buildRules(source, target);
  assert.equal(fs.existsSync(path.join(target, backup)), false);
  assert.throws(() => buildRules(source, target), { code: 'EEXIST' });
  assert.equal(readJson(target, 'edition.json').edition, 'rules');
  const failed = path.join(temp, 'failed');
  const catalog = readJson(source, 'catalog.json');
  const entry = catalog.entries.find(e => e.id === 'script:install-package.cjs');
  entry.dependencies.push('script:unrelated.cjs');
  fs.writeFileSync(path.join(source, 'catalog.json'), JSON.stringify(catalog));
  assert.throws(() => buildRules(source, failed), /依赖与 catalog 不一致/);
  entry.dependencies.pop();
  catalog.entries = catalog.entries.filter(e => e.id !== 'script:plugin-providers.cjs');
  fs.writeFileSync(path.join(source, 'catalog.json'), JSON.stringify(catalog));
  assert.throws(() => buildRules(source, failed), /缺少随包条目.*plugin-providers/);
  assert.equal(fs.existsSync(failed), false);
});
