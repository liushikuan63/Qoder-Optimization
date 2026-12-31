'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { plan } = require('../plugins/build.cjs');
const domains = require('../plugins/domains.json');
const catalog = require('../catalog.json');
const { archiveEntries } = require('../scripts/archive-entries.cjs');
const { checkFrontendNotices } = require('./check-release.js');
const script = path.resolve(__dirname, '../plugins/build.cjs');

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', timeout: 120000 });
  if (result.error) throw result.error;
  return result;
}

function unzip(dir, file) {
  const data = fs.readFileSync(path.join(dir, file));
  return new Map(archiveEntries(file, data).map(entry => [entry.name, entry.data]));
}

function checkGuide(files, count) {
  const guide = files.get('README.md').toString();
  assert.equal(guide.match(/^> .+/gm)?.length, count);
  for (const [, target] of guide.matchAll(/\]\(([^)]+)\)/g)) {
    assert.ok(files.has(target), 'Missing guide link: ' + target);
  }
  return guide;
}

test('catalog ownership rejects duplicates, omissions and missing dependencies', () => {
  const duplicate = structuredClone(domains);
  duplicate.installer.skills.push('java-architect');
  assert.throws(() => plan(catalog, duplicate), /重复归属.*java-architect/);
  const missing = structuredClone(domains);
  missing.installer.commands = missing.installer.commands.filter(command => command !== 'checkpoint');
  assert.throws(() => plan(catalog, missing), /未分配组件.*checkpoint/);
  const broken = structuredClone(catalog);
  broken.entries.find(entry => entry.id === 'script:verification-benchmark.cjs').dependencies = ['script:missing.cjs'];
  assert.throws(() => plan(broken, domains), /缺少脚本.*missing\.cjs/);
});

test('standalone ZIPs and the marketplace contain the same independent, documented plugins', t => {
  const dir = path.join(workspace(t), '自选 plugins');
  const build = run(os.tmpdir(), '--out', dir);
  assert.equal(build.status, 0, build.stderr);
  const version = catalog.package.version;
  const marketZip = 'qoder-optimization-plugins-' + version + '.zip';
  const files = unzip(dir, marketZip);
  const index = JSON.parse(files.get('.qoder-plugin/marketplace.json'));
  assert.equal(index.name, 'qoder-optimization');
  assert.deepEqual(index.plugins.map(p => p.name), domains.plugins.map(p => p.name));
  const guide = checkGuide(files, domains.plugins.length);
  const checksums = [];
  for (const file of [...index.plugins.map(p => 'zips/' + p.name + '.zip'), marketZip]) {
    const digest = createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex');
    checksums.push(digest + '  ' + file);
  }
  assert.deepEqual(fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8').trim().split('\n'), checksums);
  for (const entry of index.plugins) {
    const prefix = 'plugins/' + entry.name + '/';
    assert.equal(entry.source, './plugins/' + entry.name);
    const plugin = unzip(dir, 'zips/' + entry.name + '.zip');
    const manifest = JSON.parse(plugin.get('.qoder-plugin/plugin.json'));
    assert.equal(manifest.name, entry.name);
    const pluginVersion = domains.plugins.find(plugin => plugin.name === entry.name).version;
    assert.equal(manifest.version, pluginVersion);
    assert.equal(entry.version, pluginVersion);
    assert.equal(manifest.skills, './skills/');
    // Qoder CLI 1.1.65 discovers agents/ by default but rejects an explicit directory.
    assert.equal(manifest.agents, undefined);
    const readme = checkGuide(plugin, 1);
    assert.ok(guide.includes(readme.match(/^> .+/m)[0]));
    assert.match(readme, /\]\(skills\//);
    assert.ok(plugin.has('LICENSE'));
    assert.equal(plugin.size, [...files.keys()].filter(f => f.startsWith(prefix)).length);
    for (const [file, data] of plugin) {
      assert.ok(data.equals(files.get(prefix + file)), prefix + file);
      assert.doesNotMatch(file, /(^|\/)(?:node_modules|\.env|\.git|settings\.json)(?:\/|$)/);
      assert.doesNotMatch(file, /^(?:hooks|mcp|skills\/skills-router|skills\/design-taste-frontend\/assets)\//);
    }
    assert.deepEqual(checkFrontendNotices(path.join(dir, 'marketplace', prefix), [...plugin.keys()]), []);
  }
  const get = file => files.get('plugins/' + file).toString();
  assert.match(get('qo-planning/commands/grill-me.md'), /\.\.\/references\/clarification\.md.*\.\/clarify\.md/);
  assert.match(get('qo-planning/commands/clarify.md'), /\/qo-planning:grill-me/);
  const clarify = get('qo-planning/references/clarification.md');
  assert.match(clarify, /\/qo-planning:clarify/);
  // Standalone planning keeps the human decision rules even though the host owns the hook.
  assert.match(clarify, /含混自检/);
  assert.doesNotMatch(clarify, /ambiguity-core[.]cjs|AMBIGUITY_COMMAND/);
  const verify = 'qo-acceptance/skills/verify-before-claim/';
  for (const file of ['SKILL.md', 'references/evidence-audit.md']) {
    assert.ok(get(verify + file).includes('node "<插件根>/scripts/evidence-audit.cjs"'), file);
  }
  assert.ok(files.has('plugins/qo-acceptance/scripts/evidence-audit.cjs'));
  assert.ok(files.has('plugins/qo-acceptance/scripts/evidence-audit.test.js'));
  assert.match(get('qo-acceptance/agents/runtime-truth-verifier.md'), /- qo-acceptance:verify-before-claim\s+mcpServers:\s+- dbhub/);
  assert.ok(files.has('plugins/qo-acceptance/scripts/verification-policy.cjs'));
  assert.ok(files.has('plugins/qo-acceptance/scripts/verification-benchmark.cjs'));
  const excelRoot = 'qo-office/skills/excel-export/';
  const excel = get(excelRoot + 'SKILL.md');
  assert.doesNotMatch(excel, /~\/\.openclaw/);
  assert.ok(excel.includes('current directory to the installed `excel-export` skill'));
  for (const script of ['scripts/build_xlsx.py', 'scripts/test_build_xlsx.py']) {
    assert.ok(files.has('plugins/' + excelRoot + script));
    assert.ok(excel.includes('"$PY" ' + script));
    assert.ok(excel.includes('& $PY ' + script));
  }
  const charts = 'qo-python/skills/python-programmer/references/python-dataviz/';
  assert.ok(files.has('plugins/' + charts + 'pyproject.toml'));
  for (const file of ['SKILL.md', 'README.md']) {
    assert.doesNotMatch(get(charts + file), /~\/\.openclaw|cd skills\/python-dataviz|requirements\.txt|includes a venv/);
  }
  const readiness = 'qo-readiness/skills/';
  const check = 'node "<插件根>/scripts/readiness-report-check.cjs" ';
  assert.ok(files.has('plugins/qo-readiness/scripts/readiness-report-check.cjs'));
  const contract = get(readiness + 'production-readiness-audit/references/report-contract.md');
  assert.ok(contract.includes(check + '"<report.json>" --checklist "<清单.md>" --json'));
  for (const [file, bytes] of files) {
    if (!file.startsWith('plugins/' + readiness) || !file.endsWith('.md')) continue;
    for (const line of bytes.toString().split('\n')) {
      if (line.includes('readiness-report-check.cjs') && line.includes('node ')) assert.ok(line.includes(check), file);
    }
  }
  const batch = 'qo-readiness/skills/vibecoding-doc/references/vibecoding-batch-append/';
  assert.ok(files.has('plugins/' + batch + 'scripts/line-refs.mjs'));
  assert.ok(get(batch + 'SKILL.md').includes('node scripts/line-refs.mjs'));
  const fixture = 'skills/encrypted-office-visual-inspection/scripts/fixture-selftest.ps1';
  assert.ok(files.has('plugins/qo-office/' + fixture));
  assert.ok(get('qo-office/skills/encrypted-office-visual-inspection/SKILL.md').includes("$Test = '<插件根>/" + fixture + "'"));
  const design = 'qo-design/skills/impeccable/';
  for (const [file, bytes] of files) {
    if (!file.startsWith('plugins/' + design) || !file.endsWith('.md')) continue;
    assert.ok(!bytes.toString().includes('.qoder/skills/impeccable/'), file);
  }
  assert.ok(files.has('plugins/' + design + 'scripts/impeccable.cmd'));
  assert.ok(!get(design + 'SKILL.md').includes('Bash(<skill-base-dir>'));
  assert.ok(get(design + 'SKILL.md').includes('<skill-base-dir>/scripts/impeccable.cmd'));
  assert.ok(get(design + 'reference/doctor.md').includes('<skill-base-dir>/scripts/impeccable doctor --json'));
  assert.ok(get(design + 'reference/doctor.md').includes('Qoder plugin adaptation'));
});

test('selection builds only requested plugins, is repeatable and never overwrites an existing output', t => {
  const dir = workspace(t);
  const list = run(dir, '--list', 'qo-java');
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /skill:java-architect/);
  assert.doesNotMatch(list.stdout, /qo-data/);
  assert.deepEqual(fs.readdirSync(dir), []);
  for (const args of [['qo-unknown'], ['qo-java', '--with-design-assets']]) {
    assert.equal(run(dir, '--out', 'invalid', ...args).status, 2);
    assert.equal(fs.existsSync(path.join(dir, 'invalid')), false);
  }
  for (const out of ['first', 'second']) {
    const result = run(dir, '--out', out, 'qo-java', 'qo-data');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(path.join(dir, out, 'zips')).sort(), ['qo-data.zip', 'qo-java.zip']);
    const market = unzip(path.join(dir, out), 'qoder-optimization-plugins-' + catalog.package.version + '.zip');
    assert.doesNotMatch(checkGuide(market, 2), /qo-planning/);
  }
  assert.equal(run(dir, '--out', 'first', 'qo-office').status, 2);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'first/SHA256SUMS')), fs.readFileSync(path.join(dir, 'second/SHA256SUMS')));
});
