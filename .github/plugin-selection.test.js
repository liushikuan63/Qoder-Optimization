'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { choosePlugins, recommend } = require('../plugins/choose.cjs');
const { buildPlugin, loadPlan, payload } = require('../plugins/build.cjs');
const { fingerprint } = require('../plugins/handoff.cjs');
const { zipContents } = require('../scripts/pack-folder.js');
const { plugins } = require('../plugins/domains.json');
const { prepare } = require('../scripts/install-package.cjs');
const { LOG_FILE } = require('../scripts/skill-usage.cjs');
const { filesUnder, isDesignAsset } = require('../scripts/pack-share-extras.cjs');

const root = path.resolve(__dirname, '..');

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qo selection '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function usage(client, events, now = Date.now()) {
  const lines = events.map(([skill, days]) => JSON.stringify({
    ts: new Date(now - days * 86400000).toISOString(), source: 'use', skill,
  }));
  fs.writeFileSync(path.join(client, LOG_FILE), lines.join('\n'));
}

async function choose(plan, ...answers) {
  const transcript = [];
  const rl = {
    async question(prompt) {
      transcript.push(prompt);
      assert.ok(answers.length, 'Unexpected question: ' + prompt);
      return answers.shift();
    },
  };
  const selection = await choosePlugins(rl, plan, line => transcript.push(line));
  assert.deepEqual(answers, []);
  return { selection, text: transcript.join('\n') };
}

test('recommendations rank recent activity per domain and cap suggestions at three', async t => {
  const client = workspace(t);
  const now = Date.now();
  usage(client, [
    ['java-quality', 1], ['java-quality', 2], ['java-quality', 35], ['java-architect', 89],
    ['local-api-contracts', 3], ['local-api-contracts', 4], ['local-api-contracts', 6],
    ['mysql', 1], ['mysql', 7], ['vue-expert', 10], ['python-programmer', 91],
    ['local-rust-engineering', -1], ['unknown-skill', 1],
  ], now);
  fs.appendFileSync(path.join(client, LOG_FILE), '\n{invalid\n');
  assert.deepEqual(recommend(plugins, client, now), [
    { name: 'qo-java', count: 4, top: { skill: 'java-quality', count: 3 } },
    { name: 'qo-api', count: 3, top: { skill: 'local-api-contracts', count: 3 } },
    { name: 'qo-data', count: 2, top: { skill: 'mysql', count: 2 } },
  ]);
  const plan = { root, client, handoff: { providers: [] } };
  const result = await choose(plan, '');
  assert.equal(result.selection, 'qo-java,qo-api,qo-data');
  assert.match(result.text, /qo-java.*4.*java-quality.*3/);
  assert.equal((await choose(plan, '+ 3，qo-api')).selection, 'qo-java,qo-api,qo-data,qo-python,qo-office');
  assert.equal((await choose(plan, 'qo-rust')).selection, 'qo-rust');
  assert.equal((await choose(plan, 'none')).selection, 'none');

  usage(client, [['repair-contract', 90]], now);
  assert.equal(recommend(plugins, client, now)[0].name, 'qo-engineering');
  assert.deepEqual(recommend(plugins, client, now + 1), []);
});

test('missing, empty, stale and unreadable usage allow manual selection and a blank default', async t => {
  const client = workspace(t);
  const plan = { root, client, handoff: { providers: [] } };
  assert.equal((await choose(plan, '')).selection, 'none');
  usage(client, []);
  assert.equal((await choose(plan, '')).selection, 'none');
  usage(client, [['python-programmer', 91]]);
  assert.equal((await choose(plan, '')).selection, 'none');
  const file = path.join(client, LOG_FILE);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  const result = await choose(plan, '0，qo-typo', 'list', '1，qo-java, QO-RUST');
  assert.match(result.text, /无法读取/);
  assert.match(result.text, /核对选项.*qo-typo/);
  assert.ok(plugins.every(plugin => result.text.includes(plugin.name)));
  assert.equal(result.selection, 'qo-java,qo-api,qo-data,qo-rust');
  assert.equal((await choose(plan, 'all')).selection, 'all');
});

function fullEdition(dir) {
  const files = ['catalog.json', 'skills-manifest.json', 'VERSION', 'LICENSE', 'Qoder-AI编码通用规则.md'];
  for (const folder of ['plugins', 'scripts', 'skills', 'commands', 'agents']) {
    files.push(...filesUnder(root, folder).filter(file => !isDesignAsset(file)));
  }
  for (const file of files) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, file), target);
  }
  const bundle = loadPlan(dir);
  fs.writeFileSync(path.join(dir, 'edition.json'), JSON.stringify({ edition: 'full', version: bundle.version }));
  return bundle;
}

test('design assets can be added once and survive a lightweight update without replacing personal files', t => {
  const dir = workspace(t);
  const bundle = fullEdition(path.join(dir, 'full'));
  const client = path.join(dir, 'client');
  const plugin = bundle.plugins.find(row => row.name === 'qo-design');
  const installPath = path.join(client, 'plugins/cache/local/qo-design', plugin.version);
  const catalogFile = path.join(bundle.base, 'catalog.json');
  const preview = () => prepare({ client, catalogFile, plugins: 'qo-design' });
  const write = (file, value) => fs.writeFileSync(path.join(client, file), JSON.stringify(value));
  const row = { scope: 'user', installPath, version: plugin.version };
  buildPlugin(installPath, plugin, bundle);
  write('plugins/installed_plugins_v2.json', { version: 2, plugins: { 'qo-design@local': [row] } });
  write('settings.json', { enabledPlugins: { 'qo-design@local': true } });
  const original = preview().handoff.providers;
  write('package-activation.json', { pluginProviders: original });
  const assets = path.join(bundle.base, 'skills/design-taste-frontend/assets');
  fs.mkdirSync(path.join(assets, 'ui'), { recursive: true });
  for (const name of ['LICENSE.txt', 'starter.html', 'system.css', 'system.js', 'ui/index.json']) {
    fs.writeFileSync(path.join(assets, name), name);
  }
  const expanded = { ...bundle, assets: true };
  const designPluginDigest = fingerprint(payload(plugin, expanded));
  fs.writeFileSync(path.join(bundle.base, 'edition.json'), JSON.stringify({ edition: 'full', version: bundle.version, designPluginDigest }));
  const plan = preview();
  assert.equal(plan.handoff.candidates[0].addAssets, true);
  assert.equal(plan.handoff.providers[0].digest, designPluginDigest);
  fs.appendFileSync(path.join(assets, 'system.js'), 'different');
  assert.throws(preview, /设计素材与本版发布清单不符/);
  fs.writeFileSync(path.join(assets, 'system.js'), 'system.js');
  fs.appendFileSync(path.join(installPath, 'README.md'), 'personal');
  assert.throws(preview, /已接续插件内容/);
  fs.rmSync(installPath, { recursive: true });
  buildPlugin(installPath, plugin, expanded);
  write('package-activation.json', { pluginProviders: plan.handoff.providers, ready: true });
  fs.renameSync(assets, path.join(dir, 'separate-assets'));
  const keep = preview().handoff.candidates[0];
  assert.equal(keep.install, false);
  assert.equal(keep.provider.digest, designPluginDigest);

  // A later light package must also keep the verified cache until its
  // matching attachment is available. Exercise the single-ZIP path too.
  const domains = path.join(bundle.base, 'plugins/domains.json');
  const data = JSON.parse(fs.readFileSync(domains));
  data.plugins.find(row => row.name === plugin.name).version = '9.8.7';
  fs.writeFileSync(domains, JSON.stringify(data));
  const next = loadPlan(bundle.base).plugins.find(row => row.name === plugin.name);
  const source = path.join(dir, 'qo-design');
  const updatePlugin = source + '.zip';
  const single = () => prepare({ client, catalogFile, updatePlugin });
  buildPlugin(source, next, bundle);
  fs.writeFileSync(updatePlugin, zipContents(source));
  assert.throws(single, /design-assets/);
  const held = preview();
  assert.ok(held.diagnostics.some(line => line.includes('PLUGIN_ASSETS_KEPT') && line.includes('design-assets')));
  assert.equal(held.handoff.candidates[0].install, false);
  assert.equal(held.handoff.providers[0].version, plugin.version);
  assert.equal(held.handoff.providers[0].digest, designPluginDigest);

  fs.renameSync(path.join(dir, 'separate-assets'), assets);
  const nextDigest = fingerprint(payload(next, expanded));
  fs.writeFileSync(path.join(bundle.base, 'edition.json'), JSON.stringify({
    edition: 'full', version: bundle.version, designPluginDigest: nextDigest,
  }));
  const upgrade = preview().handoff.candidates[0];
  assert.equal(upgrade.install, true);
  assert.equal(upgrade.provider.digest, nextDigest);
  const complete = path.join(dir, 'with-assets');
  buildPlugin(complete, next, expanded);
  fs.writeFileSync(updatePlugin, zipContents(complete));
  assert.equal(single().handoff.candidates[0].provider.digest, nextDigest);
  fs.unlinkSync(path.join(complete, 'skills/design-taste-frontend/assets/system.js'));
  fs.writeFileSync(updatePlugin, zipContents(complete));
  assert.throws(single, /design-assets.*system.js/);
});

test('full edition resolves the interactive choices against actual package contents', async t => {
  const bundle = fullEdition(path.join(workspace(t), 'full'));
  const catalogFile = path.join(bundle.base, 'catalog.json');
  const all = plugins.map(plugin => plugin.name).sort();
  const names = plan => plan.handoff.providers.map(row => row.id.split('@')[0]).sort();
  const local = plan => plan.changes.map(change => change.id);
  const python = plugins.find(plugin => plugin.name === 'qo-python').skills.map(name => 'skill:' + name);

  await t.test('first prompt installs only the chosen domains and keeps the workflow', async t => {
    const client = workspace(t);
    const preview = prepare({ client, catalogFile, promptPlugins: true });
    assert.equal(preview.edition, 'full');
    assert.deepEqual(names(preview), []);
    const { selection } = await choose(preview, 'qo-java，qo-api');
    const plan = prepare({ client, catalogFile, plugins: selection });
    assert.deepEqual(names(plan), ['qo-api', 'qo-java']);
    assert.ok(plan.handoff.candidates.every(row => row.install));
    assert.ok(local(plan).includes('skill:skills-router'));
    const supplied = plan.handoff.providers.flatMap(row => row.components);
    assert.ok(supplied.includes('skill:java-quality') && supplied.includes('skill:local-api-contracts'));
    assert.deepEqual(local(plan).filter(id => supplied.includes(id) || python.includes(id)), []);
    assert.deepEqual(fs.readdirSync(client), []);
  });

  await t.test('a fresh unattended installation defaults to all domains', t => {
    const plan = prepare({ client: workspace(t), catalogFile });
    assert.deepEqual(names(plan), all);
    assert.ok(local(plan).includes('script:clarify-contract.test.js'));
    for (const id of ['command:clarify', 'command:grill-me']) {
      assert.ok(plan.approvedSources.some(source => source.id === id), 'missing from the frozen catalog: ' + id);
      assert.ok(!local(plan).includes(id), 'duplicate local command: ' + id);
    }
  });

  await t.test('an empty receipt persists across updates, with explicit additions or all available', async t => {
    const client = workspace(t);
    fs.writeFileSync(path.join(client, 'package-activation.json'), JSON.stringify({ pluginSelection: [] }));
    usage(client, [['python-programmer', 1]]);
    const plan = prepare({ client, catalogFile });
    assert.deepEqual(names(plan), []);
    assert.deepEqual(local(plan).filter(id => python.includes(id)), []);
    assert.equal((await choose(plan, '')).selection, 'none');
    assert.deepEqual(names(prepare({ client, catalogFile, plugins: 'qo-api' })), ['qo-api']);
    assert.deepEqual(names(prepare({ client, catalogFile, plugins: 'all' })), all);
  });

  await t.test('return keeps live plugins and additions do not replay uninstalled names', async t => {
    const client = workspace(t);
    const plugin = bundle.plugins.find(row => row.name === 'qo-java');
    const installPath = path.join(client, 'plugins/cache/local', plugin.name, plugin.version);
    buildPlugin(installPath, plugin, bundle);
    const row = { scope: 'user', installPath, version: plugin.version };
    fs.writeFileSync(path.join(client, 'plugins/installed_plugins_v2.json'), JSON.stringify({
      version: 2, plugins: { 'qo-java@local': [row] },
    }));
    fs.writeFileSync(path.join(client, 'settings.json'), JSON.stringify({ enabledPlugins: { 'qo-java@local': true } }));
    fs.writeFileSync(path.join(client, 'package-activation.json'), JSON.stringify({ pluginSelection: ['qo-java', 'qo-python'] }));
    usage(client, [['python-programmer', 1]]);
    const preview = prepare({ client, catalogFile, promptPlugins: true });
    const keep = await choose(preview, '');
    assert.match(keep.text, /沿用.*qo-java/);
    assert.equal(keep.selection, 'none');
    const current = prepare({ client, catalogFile, plugins: keep.selection });
    assert.deepEqual(names(current), ['qo-java']);
    assert.equal(current.handoff.candidates[0].install, false);
    const { selection } = await choose(preview, 'qo-api');
    const next = prepare({ client, catalogFile, plugins: selection });
    assert.deepEqual(names(next), ['qo-api', 'qo-java']);
    assert.deepEqual(next.handoff.candidates.filter(row => row.install).map(row => row.name), ['qo-api']);
  });
});
