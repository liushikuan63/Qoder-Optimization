'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { archiveEntries } = require('../scripts/archive-entries.cjs');
const { isDesignAsset, isPublicFile } = require('../scripts/pack-share-extras.cjs');
const { loadPlan, payload, validateEntry, validateDesignAssets } = require('./build.cjs');
const { userPlugins, activeProviders } = require('../scripts/plugin-providers.cjs');
const { treeDigest } = require('../scripts/capability-advisor.cjs');
const roots = require('../scripts/capability-roots.cjs');

const registryFile = 'plugins/installed_plugins_v2.json';
const designStarter = 'skills/design-taste-frontend/assets/starter.html';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const json = value => JSON.stringify(value, null, 2) + '\n';

// A name or manifest alone is insufficient evidence for removing a local copy.
// Compare every file in the actual distribution, including private plugin scripts.
function fingerprint(files) {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name);
    const data = name.endsWith('.md') ? Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n')) : bytes;
    hash.update(JSON.stringify([name, data.length])).update(data);
  }
  return hash.digest('hex');
}

function cacheDigest(client, dir, orphanMarker) {
  roots.assertClientPath(client, dir);
  // npm ci creates this runtime tree after installation. The project's
  // package-lock.json and other shipped files stay in the fingerprint.
  const officeModules = path.join(dir, 'skills/office-docs/node_modules');
  const files = new Map();
  function visit(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (file === orphanMarker && entry.isFile()) continue;
      if (file === officeModules && entry.isDirectory()) continue;
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) files.set(path.relative(dir, file).split(path.sep).join('/'), fs.readFileSync(file));
      else throw new Error('插件缓存含链接或特殊文件：' + file);
    }
  }
  visit(dir);
  return fingerprint(files);
}

// A single-plugin release may change its implementation and bundled helpers.
// Moving a public entry point between plugins requires a full migration.
function readUpdate(file) {
  const bytes = fs.readFileSync(file);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (fs.existsSync(file + '.sha256')) {
    const expected = fs.readFileSync(file + '.sha256', 'utf8').trim().split(/\s+/)[0];
    if (expected !== sha256) throw new Error('插件 ZIP 与 .sha256 校验值不符');
  }
  const files = new Map(archiveEntries(path.basename(file), bytes).map(entry => [entry.name, entry.data]));
  if (!files.has('.qoder-plugin/plugin.json')) throw new Error('需要单个插件 ZIP，根目录缺少 .qoder-plugin/plugin.json');
  const manifest = JSON.parse(files.get('.qoder-plugin/plugin.json'));
  const { name, version } = manifest;
  const allowed = ['name', 'version', 'description', 'author', 'skills', 'commands'];
  if (!/^qo-[a-z0-9-]+$/.test(name) || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
      typeof name !== 'string' || typeof version !== 'string' || manifest.author?.name !== 'Qoder-Optimization' ||
      manifest.skills !== './skills/' || Object.keys(manifest).some(key => !allowed.includes(key))) {
    throw new Error('单插件清单无效或含不支持的入口');
  }
  const components = [];
  const names = new Set();
  for (const file of files.keys()) {
    if (!isPublicFile('plugins/' + file)) throw new Error('插件 ZIP 含非公开路径：' + file);
    const normalized = file.toLowerCase();
    if (names.has(normalized) || file.split('/').some(part => /[. ]$/.test(part))) throw new Error('插件路径重复或无效：' + file);
    names.add(normalized);
    if (['README.md', 'LICENSE', '.qoder-plugin/plugin.json', 'references/clarification.md'].includes(file)) continue;
    if (/^scripts\/[a-zA-Z0-9._-]+$/.test(file)) continue;
    const skill = /^skills\/([a-z0-9-]+)\/(.+)$/.exec(file);
    if (skill && files.has('skills/' + skill[1] + '/SKILL.md')) {
      if (skill[2] === 'SKILL.md') {
        validateEntry(skill[1], file, files.get(file).toString('utf8'));
        components.push('skill:' + skill[1]);
      } else if (/(^|\/)skill\.md$/i.test(skill[2]) && !/^references\/[a-z0-9-]+\/SKILL\.md$/.test(skill[2])) {
        throw new Error('存在嵌套技能入口：' + file);
      }
      continue;
    }
    const item = /^(command|agent)s\/([a-z0-9-]+)\.md$/.exec(file);
    if (!item) throw new Error('插件含未知入口：' + file);
    validateEntry(item[2], file, files.get(file).toString('utf8'));
    components.push(item[1] + ':' + item[2]);
  }
  const commands = components.some(id => id.startsWith('command:'));
  if (manifest.commands !== (commands ? './commands/' : undefined)) throw new Error('插件命令清单不符');
  if ([...files.keys()].some(isDesignAsset)) validateDesignAssets(files);
  return { name, version, components, files, sha256 };
}

function losesDesignAssets(current, files) {
  return current.name === 'qo-design' && !files.has(designStarter) && fs.existsSync(path.join(current.dir, designStarter));
}

function singleUpdate(plan, previous, file, snapshot) {
  const { client } = plan;
  const { name, version, components, files, sha256 } = readUpdate(file);
  const id = name + '@local';
  const prior = previous.pluginProviders?.find(row => row.id === id);
  const current = userPlugins(client).get(name);
  if (!previous.ready || !prior || current?.id !== id || current.version !== prior.version || cacheDigest(client, current.dir) !== prior.digest) {
    throw new Error('请先用完整版接续并启用该用户插件，核对现有版本与本地改动：' + id);
  }
  if (!sameMembers(prior.components, components)) throw new Error('插件入口有增减或改名，请用新版完整版迁移：' + name);
  const digest = fingerprint(files);
  const order = version.localeCompare(current.version, 'en', { numeric: true });
  if (order > 0 && losesDesignAssets(current, files)) {
    throw new Error('当前设计插件已含素材，请使用带素材的插件 ZIP 或合并同版本 design-assets 附件后用完整版更新');
  }
  if (order < 0 || (!order && digest !== prior.digest)) throw new Error('拒绝插件降级或同版本替换不同内容：' + name);
  const registry = path.join(client, registryFile);
  const registryBefore = snapshot(registry);
  const records = JSON.parse(roots.readFileWithin(client, registry));
  const dir = path.join(client, 'plugins/cache/local', name, version);
  roots.assertClientPath(client, dir);
  const before = order > 0 ? snapshot(dir) : null;
  if (before && cacheDigest(client, dir) !== digest) throw new Error('目标插件缓存已有不同内容：' + dir);
  const provider = { ...prior, version, digest };
  plan.update = { id, from: prior.version, to: version, sha256 };
  return {
    candidates: [{ name, provider, files, dir, before, install: order > 0, current, prior }],
    providers: previous.pluginProviders.map(row => row === prior ? provider : row),
    archives: [], restore: new Set(previous.pluginRestore || []), registry, registryBefore, records,
  };
}

function candidates(plan, previous, options, snapshot) {
  const { client, root } = plan;
  const registry = path.join(client, registryFile);
  const saved = previous.pluginProviders || [];
  const deferred = previous.pluginRestore || [];
  if (!Array.isArray(saved) || !Array.isArray(deferred)) throw new Error('插件接续回执无效');
  const state = { providers: [], candidates: [], archives: [], ids: new Set(), restore: new Set(), registry };
  if (!options.plugins && !saved.length && !deferred.length && !fs.existsSync(registry)) return state;
  if (options.plugins && plan.skillsScope !== 'all') throw new Error('--plugins 需要全量更新（--skills-scope all）');
  const diagnostics = [];
  const active = userPlugins(client, diagnostics);
  plan.diagnostics.push(...diagnostics);
  if (!options.plugins && !saved.length && !deferred.length && !active.size) return state;
  const bundle = loadPlan(root);
  const designDigest = plan.edition === 'full' ? JSON.parse(fs.readFileSync(path.join(root, 'edition.json'))).designPluginDigest : undefined;
  state.designDigest = designDigest;
  const names = bundle.plugins.map(plugin => plugin.name);
  const selection = options.plugins === 'none' ? undefined : options.plugins;
  const selected = selection === 'all' ? names : selection?.split(',') || [];
  if (plan.edition === 'full') {
    // Rule dependencies are installed by the base closure, archived copies
    // by restore, and existing local copies by the ordinary update path.
    state.optionalSkills = new Set(bundle.plugins.flatMap(plugin =>
      plugin.components.filter(entry => entry.category === 'skill').map(entry => entry.id)));
  }
  for (const name of selected) if (!names.includes(name)) throw new Error('未知插件：' + name + '，请用 node plugins/build.cjs --list 核对');
  if (new Set(selected).size !== selected.length) throw new Error('--plugins 含重复名称');
  roots.assertClientPath(client, registry);
  state.registryBefore = snapshot(registry);
  const records = state.registryBefore ? JSON.parse(roots.readFileWithin(client, registry)) : { version: 2, plugins: {} };
  if (records.version !== 2 || !object(records.plugins)) throw new Error('无法核验 Qoder 用户插件登记版本');
  state.records = records;
  const enabled = plan.settingsBytes ? JSON.parse(plan.settingsBytes).enabledPlugins : undefined;
  if (enabled !== undefined && !object(enabled)) throw new Error('settings.enabledPlugins 必须是对象');
  for (const plugin of bundle.plugins) {
    const { name } = plugin;
    const current = active.get(name);
    const prior = saved.find(row => row.id === name + '@local' || row.id === name + '@qoder-optimization');
    const components = plugin.components.filter(entry => entry.category !== 'script').map(entry => entry.id);
    // A base-only update can run between disabling a plugin and restoring
    // its local commands. Only accept IDs still owned by this distribution.
    const restore = components.filter(id => prior?.restore?.includes(id) || deferred.includes(id));
    for (const id of restore) state.restore.add(id);
    if (!current && !selected.includes(name)) {
      if (prior) plan.diagnostics.push('PLUGIN_RESTORE：' + prior.id + ' 已停用、卸载或不可用，全量更新恢复原有本地入口。');
      continue;
    }
    if (plan.skillsScope !== 'all' && !prior) continue;
    const id = current?.id || name + '@local';
    const entries = Object.keys(records.plugins).filter(key => key.startsWith(name + '@'));
    if (!current && (entries.length || enabled?.[id] === false)) {
      plan.diagnostics.push('PLUGIN_HELD：' + name + ' 存在项目登记、停用选择或未核验来源，保留现状。');
      continue;
    }
    const assets = name === 'qo-design' && fs.existsSync(path.join(root, designStarter));
    const files = payload(plugin, { ...bundle, assets });
    const digest = fingerprint(files);
    if (assets && designDigest && digest !== designDigest) throw new Error('设计素材与本版发布清单不符，请核对同版本 design-assets 附件');
    const version = plugin.version;
    const dir = path.join(client, 'plugins/cache', id.split('@')[1], name, version);
    let install = !current;
    let addAssets = false;
    if (current) {
      const actual = cacheDigest(client, current.dir);
      if (actual !== digest) {
        const order = current.version.localeCompare(version, 'en', { numeric: true });
        const managed = prior?.id === id && prior.digest === actual && prior.version === current.version;
        if (name === 'qo-design' && !assets && !order && actual === designDigest) {
          // The lightweight ZIP pins its full variant. A repeat install can
          // retain a verified design cache without downloading the assets.
          state.candidates.push({ name, provider: { id, version, components, restore, digest: actual }, dir, install: false, current, prior });
          for (const component of components) state.ids.add(component);
          plan.diagnostics.push('PLUGIN_ASSETS_KEPT：沿用已核验的设计素材。');
          continue;
        }
        // Keep a separately updated plugin or its verified assets when the
        // incoming bundle would remove them. Entry changes need a full migration.
        const keepAssets = managed && order < 0 && losesDesignAssets(current, files);
        const compatible = managed && sameMembers(prior.components, components);
        if (keepAssets && !compatible) throw new Error('设计插件入口有变化，请先合并同版本 design-assets 附件再升级');
        if (compatible && (order > 0 || keepAssets)) {
          state.candidates.push({ name, provider: { ...prior, restore }, dir: current.dir, install: false, current, prior });
          for (const component of components) state.ids.add(component);
          plan.diagnostics.push(keepAssets
            ? 'PLUGIN_ASSETS_KEPT：沿用 ' + id + ' ' + current.version + ' 及素材，请合并同版本 design-assets 附件后再升级到 ' + version
            : 'PLUGIN_NEWER：沿用 ' + id + ' ' + current.version + '，随包版本 ' + version);
          continue;
        }
        addAssets = assets && !order && managed && id.endsWith('@local') && records.plugins[id].length === 1 &&
          actual === fingerprint(payload(plugin, bundle));
        if (!addAssets && (!managed || order >= 0 || !id.endsWith('@local'))) {
          // Never overwrite a cache manually installed from a marketplace, or
          // replace same-version contents shared with a project registration.
          if (prior) throw new Error('已接续插件内容或版本有差异：' + id + '，请核对后更新插件或停用再恢复本地副本');
          plan.diagnostics.push('PLUGIN_HELD：' + id + ' 与随包版本或内容不符，请先核对插件，保留本地来源。');
          continue;
        }
        if (addAssets) plan.diagnostics.push('PLUGIN_ASSETS_ADD：补装同版本设计素材，原缓存移入事务备份。');
        install = true;
      }
    }
    roots.assertClientPath(client, dir);
    const before = install ? snapshot(dir) : null;
    let orphan;
    if (install && before) {
      // CLI 1.1.65 leaves a millisecond timestamp after the final uninstall.
      // Retire only this marker, and only after validating the entire payload.
      const marker = path.join(dir, '.orphaned_at');
      const markerBefore = snapshot(marker);
      if (markerBefore && !entries.length && /^[0-9]{13}$/.test(roots.readFileWithin(client, marker).toString('utf8'))) {
        orphan = { id: 'plugin-cache-marker:' + name, target: marker, before: markerBefore, remove: true };
      }
      if (cacheDigest(client, dir, orphan?.target) !== (addAssets ? prior.digest : digest)) {
        throw new Error('目标插件缓存已有不同内容，保留原缓存：' + dir);
      }
    }
    const provider = { id, version, components, restore, digest };
    state.candidates.push({ name, provider, files, dir, before, install, current, prior, orphan, addAssets });
    for (const component of components) state.ids.add(component);
  }
  return state;
}

function sameMembers(left, right) {
  return Array.isArray(left) && left.length === right.length && right.every(id => left.includes(id));
}

function select(plan, items, options, snapshot) {
  const state = plan.handoff;
  const provided = new Set();
  for (const candidate of state.candidates) {
    const { provider } = candidate;
    const pending = [];
    const conflicts = [];
    for (const id of provider.components) {
      const item = items.get(id);
      if (id.startsWith('skill:') && plan.residentNames.includes(id.slice(6))) {
        conflicts.push(id + ' 已指定常驻');
        continue;
      }
      if (item?.present === false) continue;
      const target = item?.installedPaths[0];
      // A bound library may serve several clients. A user plugin on one of
      // them cannot replace files in a directory the others still read.
      if (target && plan.bindings && path.relative(plan.client, target).split(path.sep)[0] === 'skills-library') {
        conflicts.push(target + ' 位于外置按需库');
        continue;
      }
      const verified = item?.baseline?.targets?.[0];
      if (!target || item.installedPaths.length !== 1 || !item.baseline.verified ||
          verified?.path !== target || verified.digest !== item.baseline.sourceDigest) {
        conflicts.push(target || id);
        continue;
      }
      const before = snapshot(target);
      if (!before || treeDigest(target) !== verified.digest) {
        conflicts.push(target + ' 在核对后发生变化');
        continue;
      }
      pending.push({ id, target, before, remove: true, originalDigest: verified.digest });
    }
    const legacyDesign = pending.find(item => item.id === 'skill:design-taste-frontend');
    if (legacyDesign && candidate.files && !candidate.files.has(designStarter) &&
        fs.existsSync(path.join(legacyDesign.target, 'assets/starter.html'))) {
      const assetsBase = path.dirname(items.get(legacyDesign.id).baseline.catalogFile);
      const bundle = loadPlan(plan.root);
      const plugin = bundle.plugins.find(row => row.name === candidate.name);
      const withAssets = payload(plugin, { ...bundle, assets: true, assetsBase });
      const digest = fingerprint(withAssets);
      if (candidate.install && !candidate.before && !candidate.current && digest === state.designDigest) {
        candidate.files = withAssets;
        provider.digest = digest;
        plan.diagnostics.push('PLUGIN_ASSETS_KEPT：旧包素材与本版清单一致，随设计插件接续。');
      } else conflicts.push('请先合并同版本 design-assets 附件');
    }
    if (conflicts.length || !plan.baseReady) {
      if (candidate.prior && candidate.current) {
        throw new Error('已接续插件与本地选择冲突：' + provider.id + '，请先核对或停用插件：' + conflicts.join(', '));
      }
      plan.diagnostics.push('PLUGIN_HELD：' + provider.id + ' 保留整组本地入口，请核对 ' + (conflicts.length ? conflicts : plan.baseBlocked).join(', '));
      continue;
    }
    const restore = new Set(provider.restore);
    for (const item of pending) restore.add(item.id);
    for (const id of provider.components) {
      if (id.startsWith('skill:') || options.install?.includes(id)) restore.add(id);
      const item = items.get(id);
      Object.assign(item, { action: 'KEEP', reason: 'PLUGIN_PROVIDER', plugin: provider.id, requiresConfirmation: false });
      state.restore.delete(id);
      provided.add(id);
    }
    provider.restore = [...restore].sort();
    state.providers.push(provider);
    state.archives.push(...pending);
  }
  state.candidates = state.candidates.filter(row => state.providers.includes(row.provider));
  return provided;
}

// Run Qoder only against an isolated home. Commit its user row, never its
// settings file or its view of other scopes, via the main installer transaction.
function stagePlugins(plan, stage, publish) {
  const state = plan.handoff;
  const installing = state.candidates.filter(row => row.install);
  if (!installing.length) return;
  const home = path.join(stage, 'plugin-home');
  const client = path.join(home, '.qoder');
  const project = path.join(home, 'empty-project');
  fs.mkdirSync(client, { recursive: true });
  fs.mkdirSync(project);
  const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client,
    APPDATA: path.join(home, 'AppData/Roaming'), LOCALAPPDATA: path.join(home, 'AppData/Local'),
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache') };
  const settings = JSON.parse(plan.hook.bytes);
  settings.enabledPlugins ||= {};
  for (const { name, provider, files, dir, before, orphan, addAssets } of installing) {
    const source = path.join(home, 'source', name);
    for (const [file, bytes] of files) {
      const target = path.join(source, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: 'wx' });
    }
    const args = ['--config-dir', client, '--cwd', project, 'plugin', 'install', '--scope', 'user', '--json', source];
    const result = spawnSync('qodercli', args, { env, cwd: project, encoding: 'utf8', timeout: 60000, windowsHide: true });
    if (result.status !== 0) throw new Error('Qoder CLI 暂存插件失败：' + name + '（' + (result.error?.code || 'exit ' + result.status) + '），请检查 qodercli 与本地插件安装支持');
    const installed = userPlugins(client).get(name);
    if (installed?.id !== provider.id || installed.version !== provider.version || cacheDigest(client, installed.dir) !== provider.digest) {
      throw new Error('Qoder 暂存登记或缓存与预览不一致：' + name);
    }
    if (!before || addAssets) publish({ id: 'plugin:' + name, target: dir, before, staged: installed.dir });
    if (orphan) publish(orphan);
    const data = JSON.parse(roots.readFileWithin(client, path.join(client, registryFile)));
    const row = data.plugins[provider.id].find(record => record.scope === 'user');
    const others = (state.records.plugins[provider.id] || []).filter(record => record.scope !== 'user');
    state.records.plugins[provider.id] = [...others, { ...row, installPath: dir }];
    settings.enabledPlugins[provider.id] = true;
  }
  const staged = path.join(stage, 'installed_plugins_v2.json');
  fs.writeFileSync(staged, json(state.records), { flag: 'wx', mode: 0o600 });
  publish({ id: 'metadata:plugin-registry', target: state.registry, before: state.registryBefore, staged });
  if (!plan.update) {
    plan.hook.bytes = Buffer.from(json(settings));
    if (plan.hook.state === 'KEEP') plan.hook.state = 'UPDATE';
  }
}

function verifyPlugins(plan) {
  const state = plan.handoff;
  if (!state.providers.length) return;
  const active = activeProviders(plan.client, state.providers);
  for (const { provider, dir } of state.candidates) {
    if (provider.components.some(id => active.get(id)?.plugin !== provider.id) || cacheDigest(plan.client, dir) !== provider.digest) {
      throw new Error('接续插件在安装期间改变：' + provider.id);
    }
  }
}

module.exports = { candidates, select, stagePlugins, verifyPlugins, singleUpdate, readUpdate, fingerprint };
