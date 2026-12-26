'use strict';
const fs = require('node:fs');
const path = require('node:path');
const roots = require('./capability-roots.cjs');

function readJson(client, file) {
  return JSON.parse(roots.readFileWithin(client, path.join(client, file)).toString('utf8'));
}

// CLI list merges project overrides into the user row. Only the target
// client's own switch and user record can justify a global handoff.
function userPlugins(client, diagnostics = []) {
  const plugins = new Map();
  const registry = 'plugins/installed_plugins_v2.json';
  if (!fs.existsSync(path.join(client, registry))) return plugins;
  let records, enabled;
  try {
    const data = readJson(client, registry);
    if (data.version !== 2 || !data.plugins || typeof data.plugins !== 'object' || Array.isArray(data.plugins)) throw new Error();
    records = data.plugins;
    enabled = readJson(client, 'settings.json').enabledPlugins;
  } catch {
    diagnostics.push('PLUGIN_REGISTRY_UNVERIFIED：无法核对用户级插件登记，保留本地来源。');
    return plugins;
  }
  const seen = new Set();
  for (const [id, rows] of Object.entries(records)) {
    const match = /^(qo-[a-z0-9-]+)@(local|qoder-optimization)$/.exec(id);
    if (!match || !Array.isArray(rows)) continue;
    const [, name, source] = match;
    const users = rows.filter(row => row?.scope === 'user' && !row.projectPath);
    if (!users.length) {
      diagnostics.push('PLUGIN_PROJECT_ONLY：' + id + ' 只在项目内安装，全局副本继续保留。');
      continue;
    }
    if (enabled?.[id] !== true) continue;
    if (users.length !== 1 || seen.has(name)) {
      plugins.delete(name);
      seen.add(name);
      diagnostics.push('PLUGIN_AMBIGUOUS：' + name + ' 有多份用户级登记，请只启用其中一份。');
      continue;
    }
    seen.add(name);
    const { installPath, version } = users[0];
    try {
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version) || !path.isAbsolute(installPath)) throw new Error();
      const dir = path.join(client, 'plugins/cache', source, name, version);
      if (path.relative(dir, installPath) || !roots.ordinaryWithin(client, dir, true)) throw new Error();
      const manifest = readJson(client, path.relative(client, path.join(dir, '.qoder-plugin/plugin.json')));
      if (manifest.name !== name || manifest.version !== version || manifest.author?.name !== 'Qoder-Optimization' || manifest.skills !== './skills/') throw new Error();
      plugins.set(name, { id, name, version, dir });
    } catch {
      diagnostics.push('PLUGIN_UNVERIFIED：' + id + ' 的用户级缓存或清单无法核验，保留本地来源。');
    }
  }
  return plugins;
}

function componentFile(dir, id) {
  const match = /^(skill|command|agent):([a-z0-9][a-z0-9-]*)$/.exec(id);
  if (!match) return null;
  const [, type, name] = match;
  return type === 'skill' ? path.join(dir, 'skills', name, 'SKILL.md') : path.join(dir, type + 's', name + '.md');
}

// Store logical IDs only. Resolve the live cache again on each invocation so
// a disabled or uninstalled plugin stops routing even before the next update.
function activeProviders(client, providers) {
  const entries = new Map();
  if (providers === undefined) {
    try { providers = readJson(client, 'package-activation.json').pluginProviders; }
    catch { return entries; }
  }
  if (!Array.isArray(providers) || !providers.length) return entries;
  const plugins = userPlugins(client);
  for (const saved of providers) {
    if (typeof saved?.id !== 'string' || !Array.isArray(saved.components)) continue;
    const plugin = plugins.get(saved.id.split('@')[0]);
    // A CLI update can switch the registered cache between preview and apply.
    // Older activation records may only have an id and component names.
    if (plugin?.id !== saved.id || (saved.version !== undefined && saved.version !== plugin.version)) continue;
    for (const id of saved.components) {
      const file = componentFile(plugin.dir, id);
      if (file && roots.ordinaryWithin(client, file)) entries.set(id, { file, plugin: plugin.id });
    }
  }
  return entries;
}

module.exports = { userPlugins, activeProviders, componentFile };
