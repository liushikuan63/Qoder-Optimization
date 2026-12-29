'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { prepare, apply, parseArgs } = require('../scripts/install-package.cjs');
const { buildPlugin, loadPlan } = require('../plugins/build.cjs');
const { zipContents } = require('../scripts/pack-folder.js');
const { collectSkills } = require('../scripts/build-skills-index.cjs');
const { activeProviders } = require('../scripts/plugin-providers.cjs');
const { planCapabilities } = require('../scripts/capability-advisor.cjs');

const root = path.resolve(__dirname, '..');
const catalog = path.join(root, 'catalog.json');
const bundle = loadPlan();

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qo plugin handoff '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const client = path.join(home, '.qoder-cn');
  const file = rel => path.join(client, rel);
  const put = (rel, value) => {
    fs.mkdirSync(path.dirname(file(rel)), { recursive: true });
    fs.writeFileSync(file(rel), JSON.stringify(value));
  };
  const register = (name, source = 'local', scope = 'user') => {
    const id = name + '@' + source;
    const plugin = bundle.plugins.find(row => row.name === name);
    const dir = file('plugins/cache/' + source + '/' + name + '/' + plugin.version);
    buildPlugin(dir, plugin, bundle);
    const row = { scope, installPath: dir, version: plugin.version };
    if (scope !== 'user') row.projectPath = home;
    put('plugins/installed_plugins_v2.json', { version: 2, plugins: { [id]: [row] } });
    put('settings.json', { enabledPlugins: { [id]: true } });
    return { dir, id, plugin };
  };
  const local = rel => {
    const target = file(rel.replace(/^skills\//, 'skills-library/'));
    fs.cpSync(path.join(root, rel), target, { recursive: true });
    return target;
  };
  put('share-package.json', { catalog });
  const plan = options => prepare({ client, profile: 'routing', ...options });
  return { client, home, file, put, register, local, plan };
}

function managedPlugin(t, name) {
  const f = fixture(t);
  const { dir, id, plugin } = f.register(name);
  const { providers } = f.plan().handoff;
  f.put('package-activation.json', { pluginProviders: providers, profile: 'routing', ready: true });
  const zip = path.join(f.home, name + '.zip');
  fs.writeFileSync(zip, zipContents(dir));
  const update = () => prepare({ client: f.client, updatePlugin: zip });
  return { ...f, dir, id, plugin, zip, update };
}

test('Office runtime dependencies do not block handoff or hide personal edits', t => {
  const f = managedPlugin(t, 'qo-office');
  const office = path.join(f.dir, 'skills/office-docs');
  const modules = path.join(office, 'node_modules');
  fs.mkdirSync(modules);
  fs.writeFileSync(path.join(modules, '.package-lock.json'), '{}');
  assert.equal(f.plan().handoff.candidates[0].install, false);
  assert.equal(apply(f.update(), { yes: true }).status, 'UP_TO_DATE');
  fs.appendFileSync(path.join(office, 'package-lock.json'), ' ');
  assert.throws(f.update, /本地改动/);
  assert.throws(() => f.plan(), /已接续插件内容/);
});

test('routing and single-plugin verification reject a registry switch after preview', t => {
  const f = managedPlugin(t, 'qo-api');
  const plan = f.update();
  const version = '9.8.7';
  const installPath = path.join(path.dirname(f.dir), version);
  buildPlugin(installPath, { ...f.plugin, version }, bundle);
  f.put('plugins/installed_plugins_v2.json', { version: 2, plugins: {
    [f.id]: [{ scope: 'user', installPath, version }],
  } });
  assert.throws(() => apply(plan, { yes: true }), /接续插件在安装期间改变/);
  assert.equal(activeProviders(f.client).size, 0);
  const { components } = plan.handoff.providers[0];
  assert.equal(activeProviders(f.client, [{ id: f.id, components }]).size, components.length);
});

test('single-plugin updates check public entry metadata and exclude local dependencies', t => {
  const f = managedPlugin(t, 'qo-planning');
  const next = path.join(f.home, 'next');
  buildPlugin(next, { ...f.plugin, version: '9.8.7' }, bundle);
  const save = () => fs.writeFileSync(f.zip, zipContents(next));
  save();
  assert.equal(f.update().handoff.candidates[0].install, true);
  const command = path.join(next, 'commands/clarify.md');
  const text = fs.readFileSync(command, 'utf8');
  fs.writeFileSync(command, text.replace(/^name:.*$/m, 'name: other'));
  save();
  assert.throws(f.update, /入口元数据无效.*clarify/);
  fs.writeFileSync(command, text);
  const deps = path.join(next, 'skills', f.plugin.skills[0], 'node_modules');
  fs.mkdirSync(deps);
  fs.writeFileSync(path.join(deps, '.package-lock.json'), '{}');
  save();
  assert.throws(f.update, /非公开路径.*node_modules/);
});

test('full update previews every domain without touching either client', t => {
  const f = fixture(t);
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/install-package.cjs'), '--client-root', f.client,
    '--plugins', 'all', '--dry-run', '--json'], {
    env: { ...process.env, HOME: f.home, USERPROFILE: f.home, QODER_HOME: path.join(f.home, '.qoder') },
    encoding: 'utf8', timeout: 120000, maxBuffer: 5 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  const { status, plan } = JSON.parse(result.stdout);
  assert.equal(status, 'DRY_RUN');
  assert.equal(plan.pluginProviders.length, bundle.plugins.length);
  const supplied = new Set(plan.pluginProviders.flatMap(row => row.components));
  assert.ok(supplied.has('command:clarify') && supplied.has('agent:deploy-verifier'));
  assert.ok(plan.changes.every(change => !supplied.has(change.id)));
  assert.ok(plan.changes.some(change => change.id === 'skill:skills-router'));
  assert.deepEqual(fs.readdirSync(f.home), ['.qoder-cn']);
  assert.deepEqual(fs.readdirSync(f.client), ['share-package.json']);
  assert.throws(() => parseArgs(['--plugins', 'qo-java,']), /--plugins/);
  assert.throws(() => f.plan({ plugins: 'qo-api', skillsScope: 'base' }), /全量/);
  assert.throws(() => f.plan({ plugins: 'qo-unknown' }), /未知插件/);
});

test('verified user installation takes ownership, routes once, and respects live switches', t => {
  const f = fixture(t);
  const { dir, id, plugin } = f.register('qo-api', 'qoder-optimization');
  const name = plugin.skills[0];
  const original = f.local('skills/' + name);
  const plan = f.plan();
  assert.deepEqual(plan.handoff.archives.map(item => item.target), [original]);
  assert.equal(plan.handoff.candidates[0].install, false);
  assert.equal(plan.handoff.providers[0].id, id);
  assert.ok(plan.changes.every(item => !plugin.skills.includes(item.entry.name)));
  fs.renameSync(original, path.join(f.home, 'saved'));
  f.put('package-activation.json', { pluginProviders: plan.handoff.providers });
  const live = collectSkills(f.client);
  assert.equal(live.length, plugin.skills.length);
  assert.ok(live.every(item => item.tier === 'plugin' && item.plugin === id));
  const task = planCapabilities({ clientRoot: f.client, catalogFile: catalog, prompt: '使用 skill:' + name });
  const item = task.items.find(row => row.id === 'skill:' + name);
  assert.equal(item.entryPath, path.join(dir, 'skills', name, 'SKILL.md'));
  assert.equal(item.plugin, id);
  assert.equal(f.plan().handoff.archives.length, 0);
  f.put('settings.json', { enabledPlugins: { [id]: false } });
  assert.equal(activeProviders(f.client).size, 0);
  assert.equal(collectSkills(f.client).length, 0);
  const off = f.plan();
  assert.equal(off.handoff.providers.length, 0);
  assert.ok(plugin.skills.every(skill => off.changes.some(change => change.id === 'skill:' + skill)));
});

test('personal additions, resident selections and project-only installs hold their domain', t => {
  const f = fixture(t);
  const dir = f.local('skills/java-quality');
  fs.writeFileSync(path.join(dir, 'my-notes.md'), 'personal');
  f.register('qo-api', 'local', 'local');
  const plan = f.plan({ plugins: 'qo-java,qo-api,qo-python,qo-planning', install: ['skill:interrogate'], resident: ['skill:interrogate'] });
  assert.deepEqual(plan.handoff.providers.map(row => row.id), ['qo-python@local']);
  assert.equal(plan.handoff.archives.length, 0);
  assert.ok(plan.diagnostics.some(message => message.includes('PLUGIN_PROJECT_ONLY')));
  assert.ok(plan.diagnostics.some(message => message.includes('java-quality')));
  assert.ok(plan.diagnostics.some(message => message.includes('interrogate')));
  assert.equal(plan.changes.find(item => item.id === 'skill:interrogate').tier, 'core');
  assert.equal(fs.readFileSync(path.join(dir, 'my-notes.md'), 'utf8'), 'personal');
});

test('an uninstalled cache may only retire a valid orphan timestamp with identical payload', t => {
  const f = fixture(t);
  const { dir } = f.register('qo-python');
  f.put('plugins/installed_plugins_v2.json', { version: 2, plugins: {} });
  f.put('settings.json', {});
  const marker = path.join(dir, '.orphaned_at');
  fs.writeFileSync(marker, '1797737005084');
  const preview = () => f.plan({ plugins: 'qo-python' });
  const [candidate] = preview().handoff.candidates;
  assert.equal(candidate.install, true);
  assert.equal(candidate.orphan.target, marker);
  assert.equal(candidate.orphan.remove, true);
  fs.writeFileSync(marker, 'custom');
  assert.throws(preview, /缓存已有不同内容/);
  fs.writeFileSync(marker, '1797737005084');
  fs.appendFileSync(path.join(dir, 'README.md'), 'personal');
  assert.throws(preview, /缓存已有不同内容/);
  assert.equal(fs.readFileSync(marker, 'utf8'), '1797737005084');
});

test('base update after disable keeps the original command choices until the next full update', t => {
  const f = fixture(t);
  const { id } = f.register('qo-planning');
  const command = f.local('commands/clarify.md');
  const first = f.plan();
  assert.equal(first.handoff.archives[0].target, command);
  fs.renameSync(command, path.join(f.home, 'saved.md'));
  f.put('package-activation.json', { pluginProviders: first.handoff.providers });
  f.put('settings.json', { enabledPlugins: { [id]: false } });
  const base = f.plan({ skillsScope: 'base' });
  assert.ok(!base.changes.some(item => item.id === 'command:clarify'));
  const installed = apply(base, { yes: true });
  assert.equal(installed.status, 'INSTALLED');
  const next = f.plan();
  assert.ok(next.changes.some(item => item.id === 'command:clarify'));
  assert.ok(!next.changes.some(item => item.id === 'command:grill-me'));
});
