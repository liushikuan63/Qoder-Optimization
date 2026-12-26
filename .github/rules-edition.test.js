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

test('rules discovery previews one whole package for missing and modified skills', t => {
  const home = workspace(t);
  const dir = path.join(home, '规则 edition');
  const client = path.join(home, "客户端's 空间", '.qoder-cn');
  const catalogFile = path.join(dir, 'catalog.json');
  buildRules(root, dir);
  const run = (script, ...args) => {
    const result = spawnSync(process.execPath, [path.join(dir, 'scripts', script), ...args], {
      cwd: home, encoding: 'utf8', timeout: 30000,
      env: { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client, QODER_SHARE_CATALOG: catalogFile },
    });
    if (result.error) throw result.error;
    return result;
  };
  const name = 'skills-router';
  const normalized = file => file.split(path.sep).join('/');
  const escapedClient = normalized(client).replace(/'/g, process.platform === 'win32' ? "''" : "'\\''");
  const preview = result => {
    assert.match(result.stdout, /NEXT_ACTION: ASK_(?:INSTALL_OR_UPDATE|UPDATE).*规则版.*整套/);
    assert.doesNotMatch(result.stdout, /pkg-catalog[.]cjs.* install |--force|--apply|逐条询问/);
    const lines = result.stdout.split(/\r?\n/).filter(line => line.startsWith('node '));
    assert.equal(lines.length, 1, result.stdout);
    assert.ok(lines[0].includes(normalized(path.join(dir, 'scripts', 'install-package.cjs'))), lines[0]);
    assert.ok(lines[0].includes("'" + escapedClient + "'"), lines[0]);
    assert.match(lines[0], /--client-root .* --dry-run$/);
  };
  const search = () => run('pkg-catalog.cjs', 'search', name);
  const missing = search();
  assert.equal(missing.status, 0, missing.stderr);
  preview(missing);
  const fallback = run('skill-load.cjs', name);
  assert.equal(fallback.status, 3, fallback.stderr);
  preview(fallback);
  const list = run('pkg-catalog.cjs', 'list', '--category', 'skill');
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /skills-router.*整套/);
  assert.doesNotMatch(list.stdout, /可安装|可更新/);
  assert.equal(fs.existsSync(client), false);
  const hookPrompt = '请使用 safe-text-editing 修改文件';
  const advise = (prompt, ...flags) => run('capability-advisor.cjs', '--client-root', client, '--catalog', catalogFile, '--phase', 'task', '--prompt', prompt, ...flags);
  const advisor = advise(hookPrompt, '--json');
  assert.equal(advisor.status, 0, advisor.stderr);
  const advice = JSON.parse(advisor.stdout);
  assert.equal(advice.summary.edition, 'rules');
  assert.ok(advice.summary.packagePreview.includes("'" + escapedClient + "'"));
  assert.match(advice.summary.packagePreview, /--dry-run$/);
  assert.ok(advice.items.some(item => item.action === 'ASK_INSTALL'), JSON.stringify(advice.items));
  fs.mkdirSync(client, { recursive: true });
  fs.writeFileSync(path.join(client, 'share-package.json'), JSON.stringify({ catalog: catalogFile }));
  const submit = prompt => spawnSync(process.execPath, [path.join(dir, 'scripts', 'rules-reminder.js')], {
    cwd: home, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client },
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'rules-edition-hook', request_message_id: 'rules-edition-install', prompt, cwd: home }),
  });
  const hook = submit(hookPrompt);
  assert.equal(hook.status, 0, hook.stdout + hook.stderr);
  const hookContext = JSON.parse(hook.stdout).hookSpecificOutput.additionalContext;
  assert.match(hookContext, /NEXT_ACTION: ASK_INSTALL_OR_UPDATE.*规则版必须整套安装或更新/);
  assert.match(hookContext, /本次匹配.*safe-text-editing/);
  assert.match(hookContext, /install-package[.]cjs.*--dry-run/);
  assert.doesNotMatch(hookContext, /\(ASK_INSTALL\)|是否安装 safe-text-editing/);

  const replay = JSON.parse(submit(hookPrompt).stdout).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(replay, /install-package[.]cjs.*--dry-run/);
  preview(advise(hookPrompt));
  for (const trigger of ['verify-before-claim', 'parallel-orchestration', 'self-evolution']) {
    fs.cpSync(path.join(dir, 'skills', trigger), path.join(client, 'skills', trigger), { recursive: true });
  }
  const crowded = '使用 verify-before-claim；使用 parallel-orchestration；使用 self-evolution；安装 safe-text-editing';
  const ranked = JSON.parse(advise(crowded, '--json').stdout);
  assert.equal(ranked.items.length, 3);
  assert.ok(ranked.items.every(item => item.action === 'KEEP' && item.authorized));
  assert.ok(ranked.summary.omitted > 0);
  assert.ok(ranked.summary.packageMaintenance.install > 0);
  const combined = advise(crowded);
  preview(combined);
  assert.match(combined.stdout, /本次匹配.*safe-text-editing/);
  assert.equal(ranked.summary.requiresConfirmation, 1);
  const reminder = JSON.parse(submit(crowded).stdout).hookSpecificOutput.additionalContext;
  assert.equal(reminder.match(/install-package[.]cjs.*--dry-run/g)?.length, 1, reminder);
  assert.match(reminder, /已明确指定 verify-before-claim/);
  const local = path.join(client, 'skills', name);
  fs.cpSync(path.join(dir, 'skills', name), local, { recursive: true });
  const file = path.join(local, 'SKILL.md');
  fs.appendFileSync(file, '\nLocal change.\n');
  for (const result of [search(), run('skill-load.cjs', name), run('pkg-catalog.cjs', 'drift')]) {
    assert.equal(result.status, 0, result.stderr);
    preview(result);
  }
  const changed = advise('安装 skills-router');
  preview(changed);
  assert.match(changed.stdout, /本次匹配.*skills-router/);
  assert.match(changed.stdout, /NEXT_ACTION: ASK_UPDATE/);
  const mixed = advise('安装 skills-router；安装 safe-text-editing');
  preview(mixed);
  assert.match(mixed.stdout, /本次匹配.*safe-text-editing.*skills-router/);
  assert.doesNotMatch(advise('请使用 skills-router').stdout, /--dry-run/);
  assert.match(fs.readFileSync(file, 'utf8'), /Local change/);
  fs.copyFileSync(path.join(dir, 'skills', name, 'SKILL.md'), file);
  const current = run('skill-load.cjs', name);
  assert.equal(current.status, 0, current.stderr);
  assert.doesNotMatch(current.stdout, /NEXT_ACTION|--dry-run/);
  for (const installer of ['install-package.cjs', 'install-node.ps1']) {
    const result = run('pkg-catalog.cjs', 'search', installer);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /仅供解压包安装/);
    assert.doesNotMatch(result.stdout, /NEXT_ACTION|--dry-run/);
  }
  fs.writeFileSync(path.join(dir, 'edition.json'), JSON.stringify({ edition: 'rules', version: '0.0.0' }));
  const damaged = run('skill-load.cjs', 'safe-text-editing');
  assert.match(damaged.stderr, /CATALOG_UNAVAILABLE/);
  assert.doesNotMatch(damaged.stdout, /NEXT_ACTION|pkg-catalog[.]cjs.* install /);
  const rejected = run('install-package.cjs', '--client-root', client, '--dry-run');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /edition.json 与包目录不一致/);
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
