#!/usr/bin/env node
// 主包能力安装：核对已有更新、筛选缺失能力，并事务安装可实际触发的任务路由。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const { spawnSync } = require('node:child_process');
const { clientRoot } = require('./client-root.js');
const { dependenciesFor } = require('./package-dependencies.cjs');
const { readCatalog } = require('./pkg-catalog.cjs');
const { isPublicFile } = require('./pack-share-extras.cjs');
const { readResident } = require('./tier-skills.cjs');
const { HOOKS, CORE_SKILLS, COMPLETE_IDS, RULES, managedRule, completeSettings, localHookTimeout } = require('./workflow-profile.cjs');
const capabilityRoots = require('./capability-roots.cjs');
const { activeProviders } = require('./plugin-providers.cjs');

const BASE_IDS = [
  'script:rules-reminder.js', 'script:capability-advisor.cjs',
  'script:skill-load.cjs', 'script:pkg-catalog.cjs', 'script:build-skills-index.cjs',
  'script:parallel-plan.cjs', 'script:parallel-context.cjs', 'script:prune-merged-skills.cjs',
  'skill:skills-router', 'command:skill-load', 'command:pkg-find',
];
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const normalized = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const inside = (root, file) => { const rel = path.relative(root, file); return !rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); };
const MIN_NODE = [24, 16, 0];
function nodeTooOld(version = process.versions.node) {
  const parts = String(version).split('.').map(part => Number(part));
  for (let i = 0; i < MIN_NODE.length; i += 1) {
    const actual = Number.isFinite(parts[i]) ? parts[i] : 0;
    if (actual > MIN_NODE[i]) return false;
    if (actual < MIN_NODE[i]) return true;
  }
  return false;
}
function assertNodeVersion(version = process.versions.node) {
  if (nodeTooOld(version)) throw new Error('需要 Node.js 24.16+（当前 ' + version + '）；请升级 Node 后重试');
}

function parseArgs(argv) {
  const result = { install: [], resident: [], yes: false, dryRun: false };
  const seen = new Set();
  const flags = new Map([['--yes', 'yes'], ['--dry-run', 'dryRun'], ['--json', 'json'], ['--continuity', 'continuity'], ['--no-auto-bind', 'noAutoBind'], ['--help', 'help'], ['-h', 'help'], ['--no', 'skip'], ['--skip', 'skip'], ['--non-interactive', 'nonInteractive'], ['--status', 'status']]);
  const values = new Map([['--client-root', 'client'], ['--catalog', 'catalogFile'], ['--previous-catalog', 'previousCatalogFile'], ['--bind-library', 'bindLibrary'], ['--profile', 'profile'], ['--preferences', 'preferencesFile'], ['--install', 'install'], ['--resident', 'resident'], ['--workflow-mode', 'workflowMode'], ['--skills-scope', 'skillsScope'], ['--kickoff-resident', 'kickoffResident'], ['--response-style', 'responseStyle']]);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!['--install', '--resident'].includes(arg) && seen.has(arg)) throw new Error('重复参数：' + arg);
    seen.add(arg);
    if (arg === '--update-plugin') {
      const file = argv[++i];
      if (!file || file.startsWith('-') || !file.toLowerCase().endsWith('.zip')) throw new Error('--update-plugin 需要插件 ZIP 路径');
      result.updatePlugin = path.resolve(file);
    } else if (arg === '--plugins') {
      const selection = argv[++i];
      if (!/^(all|none|qo-[a-z0-9-]+(?:,qo-[a-z0-9-]+)*)$/.test(selection)) throw new Error('--plugins 需要 all、none 或逗号分隔的插件名');
      result.plugins = selection;
    } else if (flags.has(arg)) result[flags.get(arg)] = true;
    else if (values.has(arg)) {
      const value = argv[++i];
      if (!value || !value.trim() || value.startsWith('-')) throw new Error(arg + ' 需要明确值');
      if (arg === '--profile') {
        if (!['routing', 'complete'].includes(value)) throw new Error('--profile 只接受 routing 或 complete');
        result.profile = value;
      } else if (arg === '--workflow-mode') {
        if (!['route', 'model'].includes(value)) throw new Error('--workflow-mode 只接受 route 或 model');
        result.workflowMode = value;
      } else if (arg === '--skills-scope') {
        if (!['all', 'base'].includes(value)) throw new Error('--skills-scope 只接受 all 或 base');
        result.skillsScope = value;
      } else if (arg === '--kickoff-resident') {
        if (!['yes', 'no'].includes(value)) throw new Error('--kickoff-resident 只接受 yes 或 no');
        result.kickoffResident = value === 'yes';
      } else if (arg === '--response-style') {
        if (!['plain', 'terminology'].includes(value)) throw new Error('--response-style 只接受 plain 或 terminology');
        result.responseStyle = value;
      } else if (arg === '--install' || arg === '--resident') {
        if (!/^(?:skill|script|command|agent):[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) throw new Error(arg + ' 需要完整的精确条目 id');
        const list = result[values.get(arg)];
        if (list.includes(value)) throw new Error('重复选择：' + value);
        list.push(value);
      } else result[values.get(arg)] = path.resolve(value);
    } else throw new Error('未知参数：' + arg);
  }
  return result;
}

function physical(file) {
  const parts = [];
  let cursor = path.resolve(file);
  for (;;) {
    try { return path.join(fs.realpathSync.native(cursor), ...parts.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      // A dangling link is not a missing directory that we may create through.
      try { fs.lstatSync(cursor); throw new Error('路径含悬空链接：' + cursor); }
      catch (statError) { if (statError.code !== 'ENOENT') throw statError; }
      const parent = path.dirname(cursor);
      if (parent === cursor) throw error;
      parts.push(path.basename(cursor)); cursor = parent;
    }
  }
}

function snapshot(file) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const hash = crypto.createHash('sha256');
  const walk = (current, rel) => {
    const s = fs.lstatSync(current);
    if (s.isSymbolicLink() || (!s.isDirectory() && !s.isFile())) throw new Error('安装目标必须是普通文件或目录：' + current);
    hash.update(JSON.stringify([rel, s.dev, s.ino, s.isDirectory() ? 'directory' : 'file']));
    if (s.isDirectory()) for (const name of fs.readdirSync(current).sort()) walk(path.join(current, name), rel + '/' + name);
    else hash.update(fs.readFileSync(current));
  };
  walk(file, '');
  return { ino: stat.ino, dev: stat.dev, hash: hash.digest('hex') };
}
const same = (a, b) => !a || !b ? a === b : a.ino === b.ino && a.dev === b.dev && a.hash === b.hash;

function publicSourceProof(file, sourceRel) {
  if (!isPublicFile(sourceRel)) throw new Error('条目来源不属于公开分发文件');
  const proof = [];
  const walk = (current, rel) => {
    if (!isPublicFile(sourceRel + (rel ? '/' + rel : ''))) return;
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new Error('公开安装源不是普通对象：' + current);
    if (stat.isDirectory()) {
      proof.push([rel, 'directory']);
      for (const name of fs.readdirSync(current).sort()) walk(path.join(current, name), rel ? rel + '/' + name : name);
    } else proof.push([rel, 'file', digest(fs.readFileSync(current))]);
  };
  walk(file, '');
  return digest(JSON.stringify(proof));
}

function sourceSnapshot(file, sourceRel) {
  const stat = fs.lstatSync(file);
  return { ino: stat.ino, dev: stat.dev, hash: publicSourceProof(file, sourceRel) };
}

function withPending(result) {
  const committed = result.status !== 'DRY_RUN';
  const completed = new Set(committed ? result.receipt?.installedIds || [] : []);
  const accepted = new Set(committed ? result.plan.acceptedInstallIds : []);
  const incomplete = result.plan.items.filter(item => ['ASK_INSTALL', 'REVIEW_UPDATE', 'UPDATE'].includes(item.action) && !completed.has(item.id));
  const pendingItems = incomplete.filter(item => item.action !== 'ASK_INSTALL' || !accepted.has(item.id))
    .map(({ id, action, reason, present, installedPaths }) => ({ id, action: committed && action === 'UPDATE' ? 'REVIEW_UPDATE' : action, reason: committed && action === 'UPDATE' ? 'AUTHORIZED_UPDATE_BLOCKED_REVIEW_REQUIRED' : reason, present, installedPaths }));
  const blockedItems = incomplete.filter(item => accepted.has(item.id) && (item.action === 'ASK_INSTALL' || item.action === 'UPDATE'))
    .map(({ id, action }) => ({ id, action, reason: 'ALREADY_AUTHORIZED_BUT_BLOCKED', requiresConfirmation: false }));
  const nextActions = [...new Set(pendingItems.map(item => item.action === 'ASK_INSTALL' ? 'ASK_INSTALL' : 'ASK_UPDATE'))];
  return { ...result, pendingItems, blockedItems, nextActions };
}

function assertPath(plan, file) {
  if (plan.bindings) capabilityRoots.validateBindings(plan.client, plan.bindings);
  if (!inside(plan.client, file) || normalized(file) === normalized(plan.client)) throw new Error('安装目标越界');
  if (normalized(physical(plan.client)) !== normalized(plan.realClient)) throw new Error('客户端目录在安装期间改变');
  capabilityRoots.assertClientPath(plan.client, file, plan.bindings);
  if (plan.bindingSnapshotReady && !same(snapshot(path.join(plan.client, capabilityRoots.FILE)), plan.bindingExpected)) throw new Error('能力目录绑定在安装期间改变');
  if (plan.clientIdentity) {
    const now = fs.statSync(plan.client);
    if (now.ino !== plan.clientIdentity.ino || now.dev !== plan.clientIdentity.dev) throw new Error('客户端目录归属在安装期间改变');
  }
}

function targetFor(entry, client, item, resident = new Set()) {
  if (item?.installedPaths?.length === 1) return path.resolve(item.installedPaths[0]);
  if (entry.category === 'skill') return path.join(client, resident.has(entry.id) || entry.install?.tier === 'core' || entry.tier === 'core' ? 'skills' : 'skills-library', entry.name);
  return path.join(client, { script: 'scripts', command: 'commands', agent: 'agents' }[entry.category], path.basename(entry.source));
}

function settingsFor(bytes, target, workflowMode) {
  if (workflowMode !== undefined && !['route', 'model'].includes(workflowMode)) throw new Error('--workflow-mode 只接受 route 或 model');
  let settings;
  try { settings = bytes ? JSON.parse(bytes.toString('utf8')) : {}; }
  catch { throw new Error('settings.json 无效，未修改配置'); }
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(settings)) throw new Error('settings.json 顶层必须是对象');
  if (settings.hooks === undefined) settings.hooks = {};
  if (!object(settings.hooks)) throw new Error('settings.hooks 必须是对象');
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups) || groups.some(group => !object(group) || !Array.isArray(group.hooks) || group.hooks.some(hook => !object(hook)))) throw new Error('settings.hooks.' + event + ' 结构无效');
  }
  const client = path.dirname(path.dirname(target));
  // A checkout/client alias can spell the same actual scope differently. Keep
  // identity checks physical, including native Windows short-name expansion.
  const sameLocation = (left, right) => normalized(physical(left)) === normalized(physical(right));
  let command = '"' + process.execPath + '" "' + target + '" --client-root "' + client + '"';
  const groups = settings.hooks.UserPromptSubmit || [];
  const found = groups.flatMap(group => group.hooks.filter(hook => String(hook.command || '').includes('rules-reminder.js') || (Array.isArray(hook.args) && String(hook.args[0]).includes('rules-reminder.js'))).map(hook => ({ group, hook })));
  let state = 'ADD';
  // 本地余量与随包默认不同时点名保留值，不静默（三路合并的「保留现役较新」要可核对）。
  let preservedTimeout;
  if (found.length) {
    const { group, hook } = found[0];
    if (hook.timeout !== 10) preservedTimeout = hook.timeout;
    if (Array.isArray(hook.args)) {
      const args = hook.args;
      if (found.length !== 1 || group.matcher !== undefined || hook.type !== 'command' || !localHookTimeout(hook.timeout, 10) || hook.env || hook.shell || !sameLocation(hook.command, process.execPath)
        || args.length !== 5 || !sameLocation(args[0], target) || args[1] !== '--client-root' || !path.isAbsolute(args[2]) || !sameLocation(args[2], client) || args[3] !== '--workflow-mode' || !['route', 'model'].includes(args[4])) throw new Error('已有 rules-reminder exec 接线冲突，保留配置供核对');
      const nextArgs = [target, '--client-root', client, '--workflow-mode', workflowMode || args[4]];
      state = hook.command === process.execPath && JSON.stringify(args) === JSON.stringify(nextArgs) ? 'KEEP' : 'UPDATE';
      hook.command = process.execPath; hook.args = nextArgs;
      return { bytes: Buffer.from(JSON.stringify(settings, null, 2) + '\n'), state, ...(preservedTimeout !== undefined ? { preservedTimeout } : {}) };
    }
    const match = String(hook.command || '').match(/^\s*(?:"([^"\r\n]+)"|([^\s"'`|&;<>$()]+))\s+(?:"([^"\r\n]+)"|([^\s"'`|&;<>$()]+))(?:\s+--client-root\s+(?:"([^"\r\n]+)"|([^\s"'`|&;<>$()]+)))?(?:\s+--workflow-mode\s+(route|model))?\s*$/);
    const node = match && (match[1] || match[2]).split(/[\\/]/).pop();
    const boundClient = match && (match[5] || match[6]);
    if (found.length !== 1 || hook.env || hook.shell || !match || !/^node(?:\.exe)?$/i.test(node) || !sameLocation(match[3] || match[4], target)
      || (boundClient !== undefined && (!path.isAbsolute(boundClient) || !sameLocation(boundClient, client)))
      || group.matcher !== undefined || hook.type !== 'command' || !localHookTimeout(hook.timeout, 10)) throw new Error('已有 rules-reminder 接线与完整命令/client-root/matcher/type/timeout 冲突，保留配置供核对');
    if (match[7] || workflowMode) command += ' --workflow-mode ' + (workflowMode || match[7]);
    state = hook.command === command ? 'KEEP' : 'UPDATE';
    hook.command = command;
  } else {
    command += ' --workflow-mode ' + (workflowMode || 'model');
    settings.hooks.UserPromptSubmit = [...groups, { hooks: [{ type: 'command', command, timeout: 10 }] }];
  }
  return { bytes: Buffer.from(JSON.stringify(settings, null, 2) + '\n'), state, ...(preservedTimeout !== undefined ? { preservedTimeout } : {}) };
}

function readPreferences(file) {
  if (!file) return undefined;
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.schema !== 1) throw new Error('能力偏好需要 schema=1 对象');
  return data;
}

function packageEdition(root, catalog) {
  const file = path.join(root, 'edition.json');
  if (!fs.existsSync(file)) return 'source';
  const { edition, version } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!['rules', 'full'].includes(edition) || version !== catalog.package.version) throw new Error('edition.json 与包目录不一致');
  return edition;
}

// Rules distributions carry no plugin payloads. Keep active providers and
// defer restoring non-rule commands until a full package can supply them.
function existingPlugins(client, previous) {
  const saved = previous.pluginProviders || [];
  const restore = new Set(previous.pluginRestore || []);
  const active = activeProviders(client, saved);
  const providers = [], ids = new Set();
  for (const row of saved) {
    if (row.components.every(id => active.get(id)?.plugin === row.id)) {
      providers.push(row);
      for (const id of row.components) ids.add(id);
    } else {
      for (const id of row.restore || []) restore.add(id);
    }
  }
  return { providers, ids, restore, candidates: [], archives: [] };
}

function verifyProviders(plan) {
  if (plan.edition !== 'rules') return require('../plugins/handoff.cjs').verifyPlugins(plan);
  const active = activeProviders(plan.client, plan.handoff.providers);
  for (const row of plan.handoff.providers) {
    if (row.components.some(id => active.get(id)?.plugin !== row.id)) throw new Error('接续插件在安装期间改变：' + row.id);
  }
}

function prepare(options = {}) {
  const catalogFile = path.resolve(options.catalogFile || path.join(__dirname, '..', 'catalog.json'));
  const catalog = readCatalog(catalogFile), root = path.dirname(catalogFile);
  const edition = packageEdition(root, catalog);
  if (options.updatePlugin && (options.install?.length || options.resident?.length || options.plugins || options.profile ||
      options.skillsScope || options.continuity || options.bindLibrary || options.previousCatalogFile || options.preferencesFile ||
      options.workflowMode || options.kickoffResident !== undefined || options.responseStyle)) {
    throw new Error('--update-plugin 只更新单个插件，请单独执行');
  }
  if (edition === 'rules') {
    if (options.plugins || options.updatePlugin || options.profile === 'routing' || options.skillsScope || options.install?.length || options.resident?.length || options.continuity) {
      throw new Error('规则版固定整套安装。选装、更新插件或其他组件请使用完整版。');
    }
    options = { ...options, profile: 'complete' };
  } else if (edition === 'full' && !options.updatePlugin) {
    options = { ...options, profile: options.profile || 'complete' };
  }
  const client = path.resolve(options.client || clientRoot());
  const pointer = path.join(client, 'share-package.json'), settings = path.join(client, 'settings.json'), residentFile = path.join(client, 'skills-resident.json');
  const plan = { edition, catalogFile, catalogHash: digest(fs.readFileSync(catalogFile)), root, client, realClient: physical(client), items: [], changes: [], baseIds: BASE_IDS, diagnostics: [] };
  const bindingFile = path.join(client, capabilityRoots.FILE);
  plan.bindingBefore = snapshot(bindingFile); plan.bindingExpected = plan.bindingBefore; plan.bindingSnapshotReady = true;
  plan.bindings = options.bindLibrary ? capabilityRoots.bindLibrary(client, options.bindLibrary) : capabilityRoots.readBindings(client);
  if (options.bindLibrary) {
    const bytes = Buffer.from(JSON.stringify(plan.bindings, null, 2) + '\n');
    plan.bindingBytes = fs.existsSync(bindingFile) && fs.readFileSync(bindingFile).equals(bytes) ? null : bytes;
  }
  try { const stat = fs.statSync(client); if (!stat.isDirectory()) throw new Error('客户端路径不是目录'); plan.clientIdentity = { ino: stat.ino, dev: stat.dev }; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const file of [pointer, settings, path.join(client, 'skills-index.json'), path.join(client, 'SKILLS.md'), path.join(client, 'package-activation.json'), residentFile]) { assertPath(plan, file); snapshot(file); }
  let previous = {};
  if (fs.existsSync(pointer)) {
    try { previous = JSON.parse(fs.readFileSync(pointer, 'utf8')); }
    catch { throw new Error('share-package.json 无效，保留原登记供核对'); }
    if (!previous || typeof previous !== 'object' || Array.isArray(previous)) throw new Error('share-package.json 必须是对象');
  }
  let previousActivation = {};
  const activationFile = path.join(client, 'package-activation.json');
  plan.receiptBefore = snapshot(activationFile);
  plan.settingsBefore = snapshot(settings);
  plan.settingsBytes = fs.existsSync(settings) ? fs.readFileSync(settings) : null;
  if (fs.existsSync(activationFile)) {
    try { previousActivation = JSON.parse(fs.readFileSync(activationFile, 'utf8')); }
    catch { throw new Error('package-activation.json 无效，保留供核对'); }
    if (!previousActivation || typeof previousActivation !== 'object' || Array.isArray(previousActivation)) throw new Error('package-activation.json 必须是对象');
  }
  plan.profile = options.profile || previousActivation.profile || (previous.catalog ? 'routing' : 'complete');
  plan.previousActivation = { profile: previousActivation.profile || 'routing', managedRules: previousActivation.managedRules || {}, requiredFiles: previousActivation.requiredFiles || [] };
  if (!['routing', 'complete'].includes(plan.profile)) throw new Error('未知安装 profile');
  if (previousActivation.profile === 'complete' && plan.profile === 'routing') throw new Error('已启用完整工作流；不能用 routing 隐式卸载已有保护');
  plan.baseIds = [...new Set([...BASE_IDS, ...(plan.profile === 'complete' ? COMPLETE_IDS : [])])];
  if (edition === 'rules') {
    const installer = new Set(['script:install-package.cjs', 'script:install-node.ps1']);
    plan.baseIds = [...new Set([...plan.baseIds, ...catalog.entries.map(entry => entry.id).filter(id => !installer.has(id))])];
  } else if (edition === 'full' && plan.profile === 'complete' && !options.updatePlugin) {
    // The same rule references must resolve even with an empty plugin selection.
    const { ruleEntries } = require('../plugins/rules-edition.cjs');
    plan.baseIds = [...new Set([...plan.baseIds, ...ruleEntries])];
  }
  plan.profileUpgradeAvailable = plan.profile === 'routing';
  const defaultPreferences = path.join(client, 'capability-preferences.json');
  let preferences = readPreferences(options.preferencesFile || (fs.existsSync(defaultPreferences) ? defaultPreferences : undefined));
  if (options.install?.length) {
    preferences = { ...(preferences || { schema: 1 }), preferredIds: [...new Set([...(preferences?.preferredIds || []), ...options.install])], excludedIds: (preferences?.excludedIds || []).filter(id => !options.install.includes(id)) };
  }
  const entries = new Map(catalog.entries.map(entry => [entry.id, entry]));
  for (const id of [...plan.baseIds, ...(options.install || []), ...(options.resident || [])]) if (!entries.has(id)) throw new Error('包内缺少精确条目：' + id);
  const resident = new Set(options.resident || []);
  for (const id of resident) {
    if (entries.get(id).category !== 'skill') throw new Error('--resident 只接受技能：' + id);
    if (!(options.install || []).includes(id)) throw new Error('--resident 需要同时用 --install 选择该技能：' + id);
  }
  const previousResident = readResident(residentFile).sort();
  plan.residentBefore = snapshot(residentFile);
  plan.residentNames = [...new Set([...previousResident, ...[...resident].map(id => entries.get(id).name)])].sort();
  plan.residentChanged = plan.residentNames.join('\u0000') !== previousResident.join('\u0000');
  // 开工提示卡常驻偏好：安装时问一次。未显式选择（非交互且无 flag）时保留
  // 既有文件；没有文件即默认开启，不因升级静默改写用户选择。
  plan.kickoffFile = path.join(client, 'kickoff-preference.json');
  assertPath(plan, plan.kickoffFile);
  plan.kickoffBefore = snapshot(plan.kickoffFile);
  let existingKickoff = true;
  try {
    const data = JSON.parse(fs.readFileSync(plan.kickoffFile, 'utf8'));
    if (data && data.schema === 1 && typeof data.resident === 'boolean') existingKickoff = data.resident;
    else if (data && data.schema === 1 && typeof data.inject === 'boolean') existingKickoff = data.inject !== false && data.enforce !== false;
  } catch {}
  plan.kickoffResident = options.kickoffResident === undefined ? existingKickoff : options.kickoffResident;
  if (options.kickoffResident !== undefined) {
    const bytes = Buffer.from(JSON.stringify({ schema: 1, resident: options.kickoffResident, inject: options.kickoffResident, enforce: options.kickoffResident }, null, 2) + '\n');
    plan.kickoffBytes = fs.existsSync(plan.kickoffFile) && fs.readFileSync(plan.kickoffFile).equals(bytes) ? null : bytes;
  }
  // 回复风格偏好：安装流程问一次，非交互只认 --response-style；未给值不覆盖既有选择。
  plan.responseStyleFile = path.join(client, 'response-style.json');
  assertPath(plan, plan.responseStyleFile);
  plan.responseStyleBefore = snapshot(plan.responseStyleFile);
  let existingResponseStyle = null;
  try {
    const data = JSON.parse(fs.readFileSync(plan.responseStyleFile, 'utf8'));
    if (data && data.schema === 1 && ['plain', 'terminology'].includes(data.style)) existingResponseStyle = data.style;
  } catch {}
  plan.responseStyle = options.responseStyle === undefined ? existingResponseStyle : options.responseStyle;
  if (options.responseStyle !== undefined) {
    const bytes = Buffer.from(JSON.stringify({ schema: 1, style: options.responseStyle }, null, 2) + '\n');
    plan.responseStyleBytes = fs.existsSync(plan.responseStyleFile) && fs.readFileSync(plan.responseStyleFile).equals(bytes) ? null : bytes;
  }
  const closure = ids => {
    const order = [], visiting = new Set(), visited = new Set();
    const visit = id => {
      if (visited.has(id)) return;
      if (visiting.has(id)) throw new Error('包内循环依赖：' + id);
      const entry = entries.get(id);
      if (!entry || entry.status !== 'shipped' || !entry.install || !['copy-skill', 'copy-script', 'copy-file', 'copy-directory', 'copy-command', 'copy-agent'].includes(entry.install.mode)) throw new Error('条目不是可复制的随包能力：' + id);
      const expected = { skill: 'skills/' + entry.name, script: 'scripts/' + entry.name, command: 'commands/' + entry.name + '.md', agent: 'agents/' + entry.name + '.md' }[entry.category];
      if (!expected || entry.source !== expected || /[\\/:]/.test(entry.name) || entry.name === '.' || entry.name === '..') throw new Error('条目 source/name 无效：' + id);
      const source = path.join(root, expected);
      if (!inside(fs.realpathSync(root), fs.realpathSync(source))) throw new Error('包内来源越界：' + id);
      visiting.add(id);
      for (const dependency of dependenciesFor(root, entry)) visit(dependency);
      visiting.delete(id); visited.add(id); order.push(id);
    };
    ids.forEach(visit); return order;
  };
  if (options.updatePlugin) {
    plan.handoff = require('../plugins/handoff.cjs').singleUpdate(plan, previousActivation, options.updatePlugin, snapshot);
    plan.originalReceipt = previousActivation;
    plan.skillsScope = 'plugin';
    plan.baseReady = true;
    plan.baseBlocked = [];
    plan.verifyTargets = [];
    plan.stageDependencies = [];
    plan.rules = [];
    plan.hook = { state: 'KEEP', bytes: plan.settingsBytes };
    plan.indexBefore = snapshot(path.join(client, 'skills-index.json'));
    plan.catalogBefore = snapshot(path.join(client, 'SKILLS.md'));
    plan.approvedSources = closure(['script:build-skills-index.cjs']).map(id => {
      const sourceRel = entries.get(id).source;
      const source = path.join(root, sourceRel);
      return { id, source, sourceRel, sourceBefore: sourceSnapshot(source, sourceRel) };
    });
    return plan;
  }
  const baseClosure = closure(plan.baseIds);
  plan.requiredIds = baseClosure;
  // Resolve the provider before selecting local targets. Commands and agents
  // return to disk only if previously installed or explicitly requested.
  plan.skillsScope = options.skillsScope || 'all';
  // An empty selection is deliberate. Never replay a stale list of names
  // after an uninstall. candidates() follows the live user registrations.
  plan.hasPluginChoice = Array.isArray(previousActivation.pluginSelection) ||
    previousActivation.edition === 'full' || Boolean(previousActivation.pluginProviders?.length);
  if (edition === 'full' && plan.skillsScope === 'all' && !options.plugins) {
    options = { ...options, plugins: plan.hasPluginChoice || options.promptPlugins ? 'none' : 'all' };
  }
  const handoff = edition === 'rules' ? null : require('../plugins/handoff.cjs');
  plan.handoff = handoff ? handoff.candidates(plan, previousActivation, options, snapshot) : existingPlugins(client, previousActivation);
  let fullSkillIds = [], strandedSkills = [];
  if (plan.skillsScope === 'all') {
    const candidates = catalog.entries.filter(entry => entry.category === 'skill' && entry.status === 'shipped' &&
      entry.install?.mode === 'copy-skill' && !plan.handoff.optionalSkills?.has(entry.id));
    fullSkillIds = candidates.filter(entry => fs.existsSync(path.join(root, entry.source))).map(entry => entry.id);
    strandedSkills = candidates.filter(entry => !fs.existsSync(path.join(root, entry.source))).map(entry => entry.id);
  }
  const restoring = plan.skillsScope === 'all' ? [...plan.handoff.restore].filter(id => entries.has(id)) : [];
  const explicitClosure = closure([...plan.baseIds, ...(options.install || []), ...fullSkillIds, ...restoring]);
  // An exact install choice includes its necessary technical dependencies.
  // Preferences control suggestions, never veto that current choice; local
  // differences still go through the advisor's pristine-baseline checks.
  const { planCapabilities } = require('./capability-advisor.cjs');
  const prompt = explicitClosure.map(id => '安装 ' + id).join('；');
  const advice = planCapabilities({ catalogFile, clientRoot: client, prompt, phase: 'install', handoff: plan.handoff.ids, preferences, bindings: plan.bindings, previousCatalogFile: options.previousCatalogFile || (typeof previous.catalog === 'string' ? path.resolve(client, previous.catalog) : undefined) });
  plan.items = advice.items || [];
  plan.diagnostics.push(...(advice.diagnostics || advice.warnings || []));
  try { if (!plan.bindings && fs.lstatSync(path.join(client, 'skills-library')).isSymbolicLink()) plan.diagnostics.push('BIND_LIBRARY_REQUIRED：按需库为未核验链接；先确认真实目标，再用 --bind-library <真实目录> 登记，不将未知当缺失。'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (strandedSkills.length) plan.diagnostics.push('FULL_SKILLS_SOURCE_MISSING：' + strandedSkills.length + ' 项随包技能在包内缺少目录，未纳入全量安装：' + strandedSkills.join(', '));
  const items = new Map(plan.items.map(item => [item.id || item.entry?.id, item]));
  for (const id of resident) if (items.get(id)?.action === 'KEEP' || items.get(id)?.installedPaths?.length) throw new Error('已安装技能不能通过 --resident 换层，请用 tier-skills --promote：' + id);
  const blocked = id => items.get(id)?.action === 'REVIEW_UPDATE' || items.get(id)?.present === null || (items.get(id)?.installedPaths?.length || 0) > 1;
  plan.baseBlocked = baseClosure.filter(blocked);
  plan.baseReady = plan.baseBlocked.length === 0;
  if (!plan.baseReady && previousActivation.pluginProviders?.length) throw new Error('基础能力需先审阅，保留已有插件接续：' + plan.baseBlocked.join(', '));
  if (edition === 'rules' && !plan.baseReady) throw new Error('规则版需整套更新，请先核对本地差异：' + plan.baseBlocked.join(', '));
  const provided = handoff ? handoff.select(plan, items, options, snapshot) : plan.handoff.ids;
  if (edition === 'rules') for (const id of provided) {
    if (items.has(id)) Object.assign(items.get(id), { action: 'KEEP', reason: 'PLUGIN_PROVIDER', requiresConfirmation: false });
  }
  if (plan.bindingBytes && !plan.baseReady) throw new Error('基础能力存在待审差异，暂不登记新目录绑定或写入迁移库：' + plan.baseBlocked.join(', '));
  const requested = new Set();
  for (const id of options.install || []) {
    if (!['ASK_INSTALL', 'KEEP', 'UPDATE'].includes(items.get(id)?.action)) throw new Error('所选能力不适配或需要先审阅本地差异：' + id);
    requested.add(id);
  }
  for (const item of plan.items) if (item.action === 'UPDATE' && (plan.baseReady || !baseClosure.includes(item.id || item.entry.id))) requested.add(item.id || item.entry.id);
  if (plan.baseReady) plan.baseIds.forEach(id => requested.add(id));
  if (plan.skillsScope === 'all') fullSkillIds.forEach(id => requested.add(id));
  if (plan.baseReady) for (const id of restoring) requested.add(id);
  const selected = new Set();
  const scopeHeld = [];
  const explicitChoice = id => plan.baseIds.includes(id) || (options.install || []).includes(id);
  for (const id of requested) {
    if (provided.has(id)) continue;
    const needed = closure([id]);
    const conflicts = needed.filter(blocked);
    if (conflicts.length) {
      // 全量范围内被本地差异挡下的技能只是本轮没装成，不能伪装成用户选择；
      // 明确选择与基础能力仍逐条报告，避免把审阅责任推给一次批量安装。
      if (!explicitChoice(id)) scopeHeld.push(id);
      else plan.diagnostics.push(id + ' 的依赖需要审阅：' + conflicts.join(', '));
      continue;
    }
    for (const dependency of needed) selected.add(dependency);
  }
  if (scopeHeld.length) plan.diagnostics.push('FULL_SKILLS_HELD：' + scopeHeld.length + ' 项技能因本地差异、多层同名或状态不可核验而未纳入本次全量安装，保留在待审清单：' + scopeHeld.join(', '));
  // 全量范围本身即"本轮已授权安装"的口径：挡在依赖上的技能记为已授权但受阻，
  // 不再逐条追问，但仍出现在 blockedItems 与 FULL_SKILLS_HELD 里。
  plan.acceptedInstallIds = [...new Set([...explicitClosure, ...plan.items.filter(item => item.action === 'UPDATE').map(item => item.id)])];
  plan.verifyTargets = [];
  for (const id of closure([...selected])) {
    if (!selected.has(id) || provided.has(id)) continue;
    const entry = entries.get(id), item = items.get(id);
    const target = targetFor(entry, client, item, resident);
    assertPath(plan, target);
    const before = snapshot(target);
    const source = path.join(root, entry.source);
    const sourceBefore = sourceSnapshot(source, entry.source);
    if (item?.action === 'KEEP') { plan.verifyTargets.push({ id, target, before, source, sourceRel: entry.source, sourceBefore }); continue; }
    if (before && item?.action !== 'UPDATE') throw new Error('已有目标没有安全更新基线：' + id);
    plan.changes.push({ id, entry, source, sourceBefore, target, before, tier: entry.category === 'skill' ? path.basename(path.dirname(target)) === 'skills' ? 'core' : 'library' : undefined });
  }
  // A staged script must be able to load its unchanged sibling modules; otherwise
  // the staged index rebuild fails even though the real client has those files.
  const changedIds = new Set(plan.changes.map(item => item.id));
  plan.stageDependencies = [...new Set(closure(plan.changes.filter(item => item.entry.category === 'script').map(item => item.id)))]
    .filter(id => !changedIds.has(id))
    .map(id => entries.get(id))
    .filter(entry => entry && entry.category === 'script')
    .map(entry => path.join(client, 'scripts', path.basename(entry.source)))
    .filter(file => fs.existsSync(file) && fs.lstatSync(file).isFile());
  const approvedSources = new Map([...plan.changes, ...plan.verifyTargets].map(item => [item.id, { id: item.id, source: item.source, sourceRel: item.entry?.source || item.sourceRel, sourceBefore: item.sourceBefore }]));
  // The catalog installer and index builder execute code as well as copy data.
  // Approve their closure even when activation is blocked and only an
  // independent capability update is selected.
  const executionIds = closure(['script:pkg-catalog.cjs', ...(plan.baseReady ? ['script:build-skills-index.cjs', 'script:prune-merged-skills.cjs'] : []), ...(options.continuity ? ['script:install-continuity.cjs'] : [])]);
  for (const id of executionIds) if (!approvedSources.has(id)) {
    const entry = entries.get(id), source = path.join(root, entry.source);
    approvedSources.set(id, { id, source, sourceRel: entry.source, sourceBefore: sourceSnapshot(source, entry.source) });
  }
  plan.approvedSources = [...approvedSources.values()];
  plan.hook = settingsFor(plan.settingsBytes, path.join(client, 'scripts/rules-reminder.js'), options.workflowMode);
  plan.rules = [];
  if (plan.profile === 'complete') {
    const fullHook = completeSettings(plan.hook.bytes, client);
    plan.hook = { bytes: fullHook.bytes, state: plan.hook.state === 'KEEP' && fullHook.state === 'KEEP' ? 'KEEP' : plan.settingsBytes ? 'UPDATE' : 'ADD', ...(plan.hook.preservedTimeout !== undefined ? { preservedTimeout: plan.hook.preservedTimeout } : {}) };
    for (const rel of Object.keys(RULES)) {
      const target = path.join(client, rel); assertPath(plan, target);
      const before = snapshot(target);
      const rule = managedRule(before ? fs.readFileSync(target) : null, rel, previousActivation.managedRules?.[rel], provided.has('command:clarify'));
      plan.rules.push({ rel, target, before, ...rule });
    }
  }
  plan.pointerBefore = snapshot(pointer);
  plan.pointerValue = { ...previous, catalog: catalogFile, ...(typeof previous.catalog === 'string' && previous.catalog !== catalogFile ? { previous_catalog: previous.catalog } : {}), registered_at: new Date().toISOString().slice(0, 10) };
  plan.indexBefore = snapshot(path.join(client, 'skills-index.json'));
  plan.catalogBefore = snapshot(path.join(client, 'SKILLS.md'));
  return plan;
}

function createExclusive(source, target, owned) {
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new Error('暂存源不是普通对象');
  if (stat.isDirectory()) {
    fs.mkdirSync(target);
    const now = fs.lstatSync(target);
    owned.push({ file: target, ino: now.ino, dev: now.dev, directory: true });
    for (const name of fs.readdirSync(source)) createExclusive(path.join(source, name), path.join(target, name), owned);
    return;
  }
  const bytes = fs.readFileSync(source), fd = fs.openSync(target, 'wx', stat.mode);
  const now = fs.fstatSync(fd), item = { file: target, ino: now.ino, dev: now.dev, hash: digest(Buffer.alloc(0)) };
  owned.push(item);
  try {
    let at = 0;
    while (at < bytes.length) {
      const written = fs.writeSync(fd, bytes, at, bytes.length - at);
      if (!written) throw new Error('文件写入没有进展');
      at += written; item.hash = digest(bytes.subarray(0, at));
    }
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

function restoreExclusive(source, target) {
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new Error('恢复源不是普通对象');
  if (stat.isFile()) { fs.linkSync(source, target); return; }
  fs.mkdirSync(target);
  for (const name of fs.readdirSync(source)) restoreExclusive(path.join(source, name), path.join(target, name));
}

function apply(plan, options = {}) {
  if (!options.yes || options.dryRun) return withPending({ status: 'DRY_RUN', ready: false, plan });
  if (plan.update && !plan.handoff.candidates[0].install) {
    verifyProviders(plan);
    return withPending({ status: 'UP_TO_DATE', ready: true, receipt: plan.originalReceipt, plan });
  }
  if (digest(fs.readFileSync(plan.catalogFile)) !== plan.catalogHash) throw new Error('包目录在规划后已变化');
  if (!plan.clientIdentity) {
    if (fs.existsSync(plan.client)) throw new Error('客户端目录在规划后被创建');
    fs.mkdirSync(path.dirname(plan.client), { recursive: true });
    fs.mkdirSync(plan.client, { mode: 0o700 });
    const stat = fs.statSync(plan.client); plan.clientIdentity = { ino: stat.ino, dev: stat.dev };
  }
  assertPath(plan, path.join(plan.client, 'share-package.json'));
  const stage = fs.mkdtempSync(path.join(plan.client, '.package-activation-'));
  const stageToken = capabilityRoots.directoryToken(stage, plan.client);
  const stagedClient = path.join(stage, 'client'); fs.mkdirSync(stagedClient);
  const frozenPackage = path.join(stage, 'frozen-package');
  const frozenCatalog = path.join(frozenPackage, 'catalog.json');
  const logs = [], applied = [], createdParents = [], externalStages = [], stageTokens = new Map([[stage, stageToken]]);
  let mergedCleanup = null;
  const verifyStages = () => { for (const [dir, token] of stageTokens) capabilityRoots.assertDirectory(dir, token); };
  const operationStage = target => {
    if (!plan.bindings || inside(plan.realClient, physical(path.dirname(target)))) return stage;
    capabilityRoots.assertClientPath(plan.client, target, plan.bindings);
    if (!externalStages.length) {
      const dir = fs.mkdtempSync(path.join(plan.bindings.library.real, '.package-activation-'));
      externalStages.push(dir);
      stageTokens.set(dir, capabilityRoots.directoryToken(dir, plan.bindings.library.real));
      capabilityRoots.validateBindings(plan.client, plan.bindings);
    }
    capabilityRoots.assertDirectory(externalStages[0], stageTokens.get(externalStages[0]));
    return externalStages[0];
  };
  const verifySources = () => {
    if (digest(fs.readFileSync(plan.catalogFile)) !== plan.catalogHash) throw new Error('包目录在暂存或发布期间改变');
    for (const item of plan.approvedSources) if (!same(sourceSnapshot(item.source, item.sourceRel), item.sourceBefore)) throw new Error('包内源在规划后改变：' + item.id);
  };
  const verifyFrozen = () => {
    if (digest(fs.readFileSync(frozenCatalog)) !== plan.catalogHash) throw new Error('冻结包索引与批准版本不一致');
    for (const item of plan.approvedSources) if (publicSourceProof(path.join(frozenPackage, item.sourceRel), item.sourceRel) !== item.sourceBefore.hash) throw new Error('冻结来源与批准内容不一致：' + item.id);
  };
  const verifyStaged = () => {
    for (const item of plan.changes) if (!item.staged || publicSourceProof(item.staged, item.entry.source) !== item.sourceBefore.hash) throw new Error('暂存内容与规划时批准的公开来源不一致：' + item.id);
  };
  const verifyPublished = () => {
    verifyStages();
    // Settings, rules, pointer and index are equally part of activation. A
    // concurrent writer may change metadata after its publication, so checking
    // only capability entries could otherwise produce a false ready receipt.
    for (const item of applied) {
      assertPath(plan, item.target);
      if (item.remove && snapshot(item.target)) throw new Error('已归档技能在事务期间重新出现：' + item.id);
      if (item.remove && !same(snapshot(item.backup), item.before)) throw new Error('已归档技能在事务期间改变：' + item.id);
      if (item.mergedPrimary && (!capabilityRoots.ordinaryWithin(plan.client, item.mergedPrimary, false, plan.bindings)
        || !capabilityRoots.ordinaryWithin(plan.client, path.join(item.mergedReference, 'SKILL.md'), false, plan.bindings)
        || !require(path.join(frozenPackage, 'scripts/prune-merged-skills.cjs')).sameContents(item.backup, item.mergedReference))) {
        throw new Error('合并引用副本在归档后改变：' + item.id);
      }
      for (const owned of item.owned) {
        const stat = fs.lstatSync(owned.file);
        if (stat.isSymbolicLink() || stat.ino !== owned.ino || stat.dev !== owned.dev || (owned.directory ? !stat.isDirectory() : !stat.isFile() || digest(fs.readFileSync(owned.file)) !== owned.hash)) throw new Error('已发布内容在事务期间改变：' + item.id);
      }
      if (item.entry && publicSourceProof(item.target, item.entry.source) !== item.sourceBefore.hash) throw new Error('已发布内容在事务期间改变：' + item.id);
    }
  };
  const mkdirParents = dir => {
    if (normalized(dir) === normalized(plan.client)) return;
    try { if (!fs.statSync(dir).isDirectory()) throw new Error('目标父路径不是目录'); return; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    mkdirParents(path.dirname(dir)); assertPath(plan, path.join(dir, 'placeholder'));
    fs.mkdirSync(dir); const stat = fs.lstatSync(dir); createdParents.push({ file: dir, ino: stat.ino, dev: stat.dev });
  };
  const publish = (item, archiveBatch = false) => {
    // Check every source and every staged payload before each publication.
    // A source changed just for the child copy and then restored is caught by
    // the content proof of the staged bytes, not merely a final source read.
    if (!archiveBatch) {
      verifySources(); verifyFrozen(); verifyStaged();
      verifyPublished();
    } else verifyStages();
    assertPath(plan, item.target);
    if (!same(snapshot(item.target), item.before)) throw new Error('安装目标在规划后改变：' + (item.id || item.target));
    mkdirParents(path.dirname(item.target));
    item.owned = []; item.operationStage = operationStage(item.target); item.backup = path.join(item.operationStage, 'prior-' + applied.length); applied.push(item);
    if (item.before) {
      capabilityRoots.assertDirectory(item.operationStage, stageTokens.get(item.operationStage));
      fs.renameSync(item.target, item.backup); item.moved = true;
      // Our exclusive move temporarily removes the old binding. Keep its
      // absence as the expected state, including restoration of a concurrent
      // version actually moved into the backup rather than the preview bytes.
      if (item.id === 'metadata:capability-roots') plan.bindingExpected = null;
      capabilityRoots.assertDirectory(item.operationStage, stageTokens.get(item.operationStage));
      if (!same(snapshot(item.backup), item.before)) throw new Error('目标在发布时发生并发改变：' + (item.id || item.target));
      if (item.originalDigest && require('./capability-advisor.cjs').treeDigest(item.backup) !== item.originalDigest) {
        throw new Error('插件归档与已核验的旧包内容不一致：' + item.id);
      }
    }
    assertPath(plan, item.target);
    try {
      if (item.mergedReference) {
        const prune = require(path.join(frozenPackage, 'scripts/prune-merged-skills.cjs'));
        if (!prune.sameContents(item.backup, item.mergedReference)) throw new Error('合并清理发现本地差异，旧技能将恢复：' + item.id);
      } else if (!item.remove) createExclusive(item.staged, item.target, item.owned);
    }
    finally {
      if (item.id === 'metadata:capability-roots') {
        const owned = item.owned.find(file => file.file === item.target && !file.directory);
        try {
          const current = fs.lstatSync(item.target);
          if (owned && !current.isSymbolicLink() && current.isFile() && current.ino === owned.ino && current.dev === owned.dev && digest(fs.readFileSync(item.target)) === owned.hash) plan.bindingExpected = snapshot(item.target);
        } catch (error) { if (error.code === 'ENOENT' && (!item.before || item.moved && same(snapshot(item.backup), item.before))) plan.bindingExpected = null; }
      }
    }
    if (item.entry && publicSourceProof(item.target, item.entry.source) !== item.sourceBefore.hash) throw new Error('实际发布内容与批准版本不一致：' + item.id);
  };
  try {
    verifySources();
    // Freeze only approved public sources and executable dependencies. No
    // mutable original-package script is used as a child-process entry point.
    fs.mkdirSync(frozenPackage);
    fs.copyFileSync(plan.catalogFile, frozenCatalog, fs.constants.COPYFILE_EXCL);
    for (const item of plan.approvedSources) {
      const target = path.join(frozenPackage, item.sourceRel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(item.source, target, { recursive: true, force: false, errorOnExist: true,
        filter: file => isPublicFile(path.relative(plan.root, file).split(path.sep).join('/')) });
    }
    verifySources(); verifyFrozen();
    // Only touched entries are staged: no account, transcript or unrelated
    // node_modules tree is copied from the user's client.
    for (const item of plan.changes) if (item.before) {
      assertPath(plan, item.target);
      if (!same(snapshot(item.target), item.before)) throw new Error('安装目标在暂存前改变：' + item.id);
      const target = path.join(stagedClient, path.relative(plan.client, item.target));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(item.target, target, { recursive: true, force: false, errorOnExist: true });
      assertPath(plan, item.target);
      if (!same(snapshot(item.target), item.before)) throw new Error('安装目标在暂存时改变：' + item.id);
    }
    for (const source of plan.stageDependencies) {
      const target = path.join(stagedClient, 'scripts', path.basename(source));
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
    const env = { ...process.env, QODER_HOME: stagedClient };
    for (const item of plan.changes) {
      verifySources(); verifyFrozen();
      const args = [path.join(frozenPackage, 'scripts/pkg-catalog.cjs'), 'install', item.id, '--catalog', frozenCatalog, '--apply'];
      if (item.before) args.push('--force');
      if (item.tier) args.push('--tier', item.tier);
      const result = spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 120000 });
      logs.push({ id: item.id, exit: result.status, stdout: result.stdout || '', stderr: result.stderr || '' });
      if (result.status !== 0) throw new Error('条目暂存安装失败：' + item.id + '（exit=' + result.status + '）');
      item.staged = path.join(stagedClient, path.relative(plan.client, item.target));
    }
    verifySources(); verifyFrozen(); verifyStaged();
    if (plan.bindingBytes && plan.baseReady) {
      const file = path.join(stage, capabilityRoots.FILE); fs.writeFileSync(file, plan.bindingBytes, { flag: 'wx', mode: 0o600 });
      publish({ id: 'metadata:capability-roots', target: path.join(plan.client, capabilityRoots.FILE), before: plan.bindingBefore, staged: file });
    }
    for (const item of plan.changes) publish(item);
    if (plan.baseReady) {
      for (const item of plan.verifyTargets) {
        assertPath(plan, item.target);
        if (!same(snapshot(item.target), item.before)) throw new Error('基础路由在安装期间改变：' + item.id);
      }
      if (plan.handoff.candidates.some(item => item.install)) require('../plugins/handoff.cjs').stagePlugins(plan, stage, publish);
      const publishSettings = () => {
        const target = path.join(plan.client, 'settings.json');
        if (plan.hook.state === 'KEEP') {
          if (!same(snapshot(target), plan.settingsBefore)) throw new Error('既有hook配置在安装期间改变');
          return;
        }
        const file = path.join(stage, 'settings.json');
        fs.writeFileSync(file, plan.hook.bytes, { flag: 'wx', mode: 0o600 });
        publish({ id: 'metadata:settings', target, before: plan.settingsBefore, staged: file });
      };
      const enablingPlugins = plan.handoff.candidates.some(item => item.install);
      if (enablingPlugins) publishSettings();
      verifyProviders(plan);
      // Only move verified originals after the replacement is discoverable.
      // Each rename checks the exact target before and after, and the complete
      // set of sources, backups and providers is rechecked before commit.
      for (const item of plan.handoff.archives) publish(item, true);
      if (!plan.update) {
        const prune = require(path.join(frozenPackage, 'scripts/prune-merged-skills.cjs'));
        const stale = prune.plan(plan.client);
        for (const candidate of stale.candidates) {
          const target = path.join(plan.client, candidate.tier, candidate.member);
          const mergedReference = path.join(plan.client, candidate.tier, candidate.primary, 'references', candidate.member);
          const mergedPrimary = path.join(plan.client, candidate.tier, candidate.primary, 'SKILL.md');
          publish({ id: 'merged:' + candidate.member, target, before: snapshot(target), remove: true, mergedReference, mergedPrimary });
        }
        mergedCleanup = { archived: stale.candidates.map(item => item.tier + '/' + item.member), archive: stage, skipped: stale.skipped };
      }
      // Collect only after merged members are archived, with both views in this transaction.
      const index = path.join(stage, 'skills-index.json');
      const catalog = path.join(stage, 'SKILLS.md');
      // Both views must describe the same collected tiers and share rollback.
      const code = "const fs=require('node:fs'),b=require(process.argv[1]);const entries=b.collectSkills(undefined,{pluginProviders:JSON.parse(fs.readFileSync(0,'utf8'))});fs.writeFileSync(process.argv[2],JSON.stringify({generated_at:new Date().toISOString(),count:entries.length,entries,diagnostics:entries.diagnostics||[]},null,1),{flag:'wx',mode:0o600});fs.writeFileSync(process.argv[3],b.renderCatalog(entries),{flag:'wx',mode:0o600});";
      verifySources(); verifyFrozen();
      const result = spawnSync(process.execPath, ['-e', code, path.join(frozenPackage, 'scripts/build-skills-index.cjs'), index, catalog], { input: JSON.stringify(plan.handoff.providers), env: { ...process.env, QODER_HOME: plan.client }, encoding: 'utf8', timeout: 60000 });
      if (result.status !== 0) throw new Error('真实客户端技能索引生成失败：' + String(result.stderr || '').slice(0, 200));
      publish({ id: 'metadata:skills-index', target: path.join(plan.client, 'skills-index.json'), before: plan.indexBefore, staged: index });
      publish({ id: 'metadata:skills-catalog', target: path.join(plan.client, 'SKILLS.md'), before: plan.catalogBefore, staged: catalog });
      for (const rule of plan.rules) {
        const file = path.join(stage, 'rule-' + path.basename(rule.rel));
        fs.writeFileSync(file, rule.bytes, { flag: 'wx', mode: 0o600 });
        publish({ id: 'metadata:' + rule.rel, target: rule.target, before: rule.before, staged: file });
      }
      if (!enablingPlugins) publishSettings();
    }
    if (plan.baseReady && !plan.update) {
      const pointer = path.join(stage, 'share-package.json'); fs.writeFileSync(pointer, JSON.stringify(plan.pointerValue, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      publish({ id: 'metadata:share-package', target: path.join(plan.client, 'share-package.json'), before: plan.pointerBefore, staged: pointer });
    }
    if (plan.residentChanged) {
      const file = path.join(stage, 'skills-resident.json');
      fs.writeFileSync(file, JSON.stringify({ schema: 1, skills: plan.residentNames }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      publish({ id: 'metadata:skills-resident', target: path.join(plan.client, 'skills-resident.json'), before: plan.residentBefore, staged: file });
    }
    if (plan.kickoffBytes) {
      const file = path.join(stage, 'kickoff-preference.json');
      fs.writeFileSync(file, plan.kickoffBytes, { flag: 'wx', mode: 0o600 });
      publish({ id: 'metadata:kickoff-preference', target: plan.kickoffFile, before: plan.kickoffBefore, staged: file });
    }
    if (plan.responseStyleBytes) {
      const file = path.join(stage, 'response-style.json');
      fs.writeFileSync(file, plan.responseStyleBytes, { flag: 'wx', mode: 0o600 });
      publish({ id: 'metadata:response-style', target: plan.responseStyleFile, before: plan.responseStyleBefore, staged: file });
    }
    const receipt = plan.update
      ? { ...plan.originalReceipt, pluginUpdatedAt: new Date().toISOString(), recoveryDirectory: stage }
      : { schema: 1, installedAt: new Date().toISOString(), catalog: plan.catalogFile, catalogSha256: plan.catalogHash, ready: plan.baseReady, kickoffResident: plan.kickoffResident, hook: plan.baseReady ? plan.hook.state : 'BLOCKED', ...(plan.baseReady ? { profile: plan.profile, managedRules: Object.fromEntries(plan.rules.map(rule => [rule.rel, rule.hash])), requiredFiles: [...plan.changes, ...plan.verifyTargets].filter(item => plan.requiredIds.includes(item.id)).map(item => path.relative(plan.client, path.join(item.target, item.entry?.category === 'skill' || item.id.startsWith('skill:') ? 'SKILL.md' : '')).split(path.sep).join('/')) } : plan.previousActivation), baseBlocked: plan.baseBlocked, installedIds: plan.changes.map(item => item.id), recoveryDirectory: stage, externalRecoveryDirectories: externalStages };
    if (!plan.update && plan.edition !== 'source') receipt.edition = plan.edition;
    if (plan.handoff.providers.length) receipt.pluginProviders = plan.handoff.providers;
    if (plan.hasPluginChoice || plan.edition === 'full' || plan.handoff.providers.length) {
      receipt.pluginSelection = plan.handoff.providers.map(row => row.id.split('@')[0]);
    }
    const localIds = new Set([...plan.changes, ...plan.verifyTargets].map(item => item.id));
    const pendingRestore = [...plan.handoff.restore].filter(id => !localIds.has(id));
    if (pendingRestore.length) receipt.pluginRestore = pendingRestore;
    const receiptFile = path.join(stage, 'package-activation.json'); fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    publish({ id: 'metadata:activation', target: path.join(plan.client, 'package-activation.json'), before: plan.receiptBefore, staged: receiptFile });
    verifyPublished();
    verifyProviders(plan);
    // Retain the original target mapping even on success: anonymous prior-N
    // directories may live on a separately bound library volume.
    const backups = applied.filter(item => item.moved).map(item => ({ id: item.id, target: item.target, backup: item.backup }));
    fs.writeFileSync(path.join(stage, 'transaction.json'), JSON.stringify({ status: 'COMMITTED', receipt, externalRecoveryDirectories: externalStages, backups, logs }, null, 2));
    return withPending({ status: plan.baseReady ? 'INSTALLED' : 'ACTIVATION_BLOCKED', ready: plan.baseReady, recoveryDirectory: stage, frozenPackage, receipt, logs, plan, ...(mergedCleanup ? { mergedCleanup } : {}) });
  } catch (error) {
    const conflicts = [];
    for (const item of applied.reverse()) {
      try {
        assertPath(plan, item.target);
        capabilityRoots.assertDirectory(item.operationStage || stage, stageTokens.get(item.operationStage || stage));
        for (const owned of item.owned.reverse()) {
          let stat;
          try { stat = fs.lstatSync(owned.file); } catch (missing) { if (missing.code === 'ENOENT') continue; throw missing; }
          if (stat.ino !== owned.ino || stat.dev !== owned.dev || stat.isSymbolicLink()) { conflicts.push(owned.file); continue; }
          if (owned.directory) { if (fs.readdirSync(owned.file).length) { conflicts.push(owned.file); continue; } fs.rmdirSync(owned.file); }
          else if (digest(fs.readFileSync(owned.file)) === owned.hash) {
            // Detach before the final ownership check so a replacement in the
            // read-to-unlink window is retained rather than deleted.
            const withdrawn = path.join(item.operationStage || stage, 'withdrawn-' + crypto.randomUUID());
            fs.renameSync(owned.file, withdrawn);
            const actual = fs.lstatSync(withdrawn);
            if (actual.ino === owned.ino && actual.dev === owned.dev && actual.isFile() && !actual.isSymbolicLink() && digest(fs.readFileSync(withdrawn)) === owned.hash) fs.unlinkSync(withdrawn);
            else {
              try { fs.linkSync(withdrawn, owned.file); } catch {}
              conflicts.push(owned.file);
            }
          } else conflicts.push(owned.file);
        }
        if (item.moved) {
          // Same-volume hardlinks restore the old bytes without a second data
          // allocation after ENOSPC, and still refuse a concurrent target.
          restoreExclusive(item.backup, item.target);
        }
      } catch { conflicts.push(item.target); }
    }
    for (const parent of createdParents.reverse()) {
      try { const stat = fs.lstatSync(parent.file); if (stat.ino === parent.ino && stat.dev === parent.dev && !stat.isSymbolicLink() && fs.readdirSync(parent.file).length === 0) fs.rmdirSync(parent.file); } catch {}
    }
    try { fs.writeFileSync(path.join(stage, 'transaction.json'), JSON.stringify({ status: conflicts.length ? 'RECOVERY_REQUIRED' : 'ROLLED_BACK', error: error.message, conflicts, externalRecoveryDirectories: externalStages, backups: applied.map(item => ({ id: item.id, target: item.target, backup: item.backup })), logs }, null, 2)); } catch {}
    error.message += '；' + (conflicts.length ? '并发内容与备份均保留，需核对' : '本事务变更已回滚') + '；恢复目录：' + stage;
    throw error;
  }
}

function skillChanges(plan) {
  const count = tier => plan.changes.filter(item => item.tier === tier).length;
  return '本地新增或更新技能，常驻 ' + count('core') + ' 项，按需 ' + count('library') + ' 项';
}

function printSummary(result) {
  const plan = result.plan;
  if (plan.update) {
    const { id, from, to, sha256 } = plan.update;
    console.log('客户端 ' + plan.client + '，单独更新 ' + id + ' ' + from + ' → ' + to + '，' + result.status);
    console.log('ZIP SHA256 ' + sha256);
    if (result.recoveryDirectory) console.log('事务备份 ' + result.recoveryDirectory);
    return;
  }
  const pendingItems = result.pendingItems || withPending(result).pendingItems;
  console.log('Qoder-Optimization 包能力核对：' + plan.catalogFile);
  console.log('客户端：' + plan.client + '；工作流：' + plan.profile + '；状态：' + result.status);
  console.log('技能安装范围：' + (plan.skillsScope === 'all'
    ? 'all（全量更新，接续的入口由用户插件提供，其他技能按原有层级安装或更新）'
    : 'base（只装工作流基础能力与 --install 明确选择，其余保持逐条询问）'));
  console.log(skillChanges(plan));
  if (plan.bindings) console.log('按需库真实目录：' + plan.bindings.library.real + '；绑定：' + (plan.bindingBytes ? '本次明确登记' : '保留已有登记'));
  console.log('开工提示卡：' + (plan.kickoffResident ? '常驻（自动注入开工确认并启用 R16/R17）' : '已关闭（不自动触发；--kickoff-resident yes 可恢复）') + '；配置：' + plan.kickoffFile);
  const styleLabel = plan.responseStyle === 'terminology' ? '术语优先' : plan.responseStyle === 'plain' ? '白话为主' : '未设置（安装时询问）';
  console.log('回复风格：' + styleLabel + '；配置：' + plan.responseStyleFile);
  for (const diagnostic of plan.diagnostics) console.log('NOTE: ' + diagnostic);
  if (plan.handoff.providers.length) {
    const components = plan.handoff.providers.flatMap(row => row.components);
    const count = type => components.filter(id => id.startsWith(type + ':')).length;
    console.log('用户级插件接续 ' + plan.handoff.providers.length + ' 个，提供技能 ' + count('skill') + ' 项、命令 ' + count('command') + ' 项、代理 ' + count('agent') + ' 项。');
    for (const { provider, install } of plan.handoff.candidates) {
      console.log('  ' + (install ? '安装或更新 ' : '沿用 ') + provider.id + ' ' + provider.version + ' → ' + provider.components.join(', '));
    }
    console.log('本地原件移入事务备份 ' + plan.handoff.archives.length + ' 项。');
    for (const item of plan.handoff.archives) console.log('  归档 ' + item.target);
    if (components.includes('command:clarify')) {
      console.log('澄清命令改用 /qo-planning:clarify 和 /qo-planning:grill-me。');
    }
  }
  if (plan.profileUpgradeAvailable) console.log('完整工作流尚未启用；--profile complete 可安装公开通用规则、' + CORE_SKILLS.length + '个核心技能与' + (HOOKS.length + 1) + '条hook，不含账号/私有BYOK守护。');
  if (result.receipt?.installedIds?.length) console.log('APPLIED: ' + result.receipt.installedIds.join(', '));
  for (const action of ['UPDATE', 'ASK_INSTALL', 'REVIEW_UPDATE', 'KEEP', 'SKIP']) {
    const items = (action === 'KEEP' || action === 'SKIP' ? plan.items : pendingItems).filter(item => item.action === action);
    console.log(action + ': ' + items.length);
    // 全量范围下的 ASK_INSTALL 就是"本轮已授权要装"的清单，逐行铺开只会淹没需要
    // 裁决的差异项；计数保留、明细限量，完整清单在 --json 的 items 里。
    const listed = action === 'ASK_INSTALL' && plan.skillsScope === 'all' ? items.slice(0, 10) : items;
    if (action !== 'KEEP' && action !== 'SKIP') for (const item of listed) console.log('  ' + (item.id || item.entry.id) + ' — ' + (item.reason || item.reasonCode || action));
    if (listed.length < items.length) console.log('  …另 ' + (items.length - listed.length) + ' 项同范围（明细见 --json 的 items）');
  }
  if (result.status === 'DRY_RUN') console.log(plan.skillsScope === 'all'
    ? '预览完成。--yes 执行上述工作流、技能更新和已列出的插件接续，需审阅的本地差异将保留。'
    : '未写盘；--yes 接受上述工作流基础能力与有旧包基线的 UPDATE。新可选能力只在 --install <exact-id> 明确选择后安装。');
  if (!plan.baseReady) console.log('基础路由因本地差异未接线：' + plan.baseBlocked.join(', '));
  // 只在确有本地余量差异时多印一行；无差异时输出与改动前逐字节相同（模式隔离）。
  if (plan.hook.preservedTimeout !== undefined) console.log('保留现役 rules-reminder 本地 timeout=' + plan.hook.preservedTimeout + '（随包默认 10 是下限，更长的余量不覆盖）。');
  if (result.recoveryDirectory) console.log('备份/事务记录：' + result.recoveryDirectory);
  if (pendingItems.length) console.log('NEXT_ACTION: ASK_INSTALL_OR_UPDATE — 仅询问上述未完成的候选/差异；已完成的基础安装、更新与精确选择无需重复批准。');
}

function printStatus(options) {
  const client = path.resolve(options.client || clientRoot());
  const read = name => { try { return JSON.parse(fs.readFileSync(path.join(client, name), 'utf8')); } catch { return null; } };
  const activation = read('package-activation.json') || {};
  const pref = read('kickoff-preference.json');
  const styleFile = read('response-style.json');
  const responseStyle = styleFile && styleFile.schema === 1 && ['plain', 'terminology'].includes(styleFile.style) ? styleFile.style : null;
  const resident = pref && typeof pref.resident === 'boolean'
    ? pref.resident
    : pref && (typeof pref.inject === 'boolean' || typeof pref.enforce === 'boolean')
      ? pref.inject !== false && pref.enforce !== false
      : true;
  const inject = pref && typeof pref.inject === 'boolean' ? pref.inject : resident;
  const enforce = pref && typeof pref.enforce === 'boolean' ? pref.enforce : resident;
  const status = {
    client,
    installedAt: activation.installedAt || null,
    profile: activation.profile || null,
    ready: activation.ready === undefined ? null : activation.ready,
    pluginProviders: (activation.pluginProviders || []).map(({ id, version, components }) => ({ id, version, components })),
    hook: activation.hook || null,
    kickoff: { resident, inject, enforce, receiptResident: activation.kickoffResident === undefined ? null : activation.kickoffResident, configured: Boolean(pref), file: path.join(client, 'kickoff-preference.json') },
    responseStyle: { style: responseStyle, configured: Boolean(responseStyle), file: path.join(client, 'response-style.json') },
  };
  if (options.json) console.log(JSON.stringify(status, null, 2));
  else console.log('客户端：' + client + '\n安装：' + (status.installedAt || '未记录') + '（' + (status.profile || '未知') + '，ready=' + status.ready + '）\n开工提示卡：' + (resident ? '常驻' : '已关闭') + '（inject=' + inject + '，enforce=' + enforce + '）\n回复风格：' + (responseStyle === 'terminology' ? '术语优先' : responseStyle === 'plain' ? '白话为主' : '未设置') + '\n配置：' + status.kickoff.file);
  if (!options.json && status.pluginProviders.length) console.log('上次接续的用户插件：' + status.pluginProviders.map(row => row.id).join(', '));
  return 0;
}

async function choosePlugins(rl, plan) {
  const domains = JSON.parse(fs.readFileSync(path.join(plan.root, 'plugins/domains.json'), 'utf8'));
  console.log('目标客户端 ' + plan.client);
  console.log('按领域切换为用户插件需要 qodercli。回车沿用现有安装方式。');
  for (const plugin of domains.plugins) console.log('  ' + plugin.name + '  ' + plugin.description.split(' · ')[0]);
  const choice = await rl.question('选装插件（多个用逗号分开，如 qo-java,qo-api，全部填 all，默认回车） ');
  return choice.trim().replace(/\s*[,，]\s*/g, ',');
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log('规则版整套安装。完整版首次交互推荐组合，首次非交互默认全选，之后沿用启用的选择。--plugins none 不新增。单独更新用 --update-plugin <插件.zip>，先 --dry-run 查看，再 --yes 应用。');
    console.log('全量安装时用 --plugins qo-java,qo-data 或 --plugins all 接续用户级插件。--dry-run 核对来源，--yes 安装并备份旧入口。以后全量更新自动识别启用的同包插件，停用或卸载后恢复原有入口。');
    console.log('用法：node scripts/install-package.cjs [--yes] [--dry-run] [--client-root <目录>] [--catalog <catalog.json>] [--install <exact-id>] [--resident <exact-id>] [--skills-scope all|base] [--plugins all|none|qo-java,qo-api] [--update-plugin <插件.zip>] [--kickoff-resident yes|no] [--response-style plain|terminology] [--preferences <json>] [--workflow-mode route|model] [--bind-library <已有真实目录>] [--continuity] [--no-auto-bind] [--json]\n默认只核对；新装默认 complete（' + CORE_SKILLS.length + '公开核心技能/规则/' + (HOOKS.length + 1) + '条exec hook），已有登记保留 routing；--profile complete|routing 明确选择，--previous-catalog <可信旧catalog> 指定可追溯旧源。--yes 安装所选工作流基础能力并更新与旧包一致的已安装条目。技能默认按 --skills-scope all 全量安装：已接续的技能从启用的用户插件加载，完整版未选领域只维护原有入口和规则依赖；--skills-scope base 回到只装基础能力与 --install 明确选择的旧路径。插件可带命令和 agent，基础工作流和插件之外的可选脚本、命令、agent 与 hook 需明确选择；本地有差异（REVIEW_UPDATE）只报告，不覆盖。所选技能默认进按需库；交互运行会询问是否常驻，非交互用 --resident 选择常驻（需与 --install 同时给出）。已安装技能换层请用 tier-skills --promote。--workflow-mode 显式切换已有 rules-reminder 接线；省略时新装默认 model、已有选择保留。--kickoff-resident 决定是否常驻开工提示卡：交互安装会问一次（默认沿用现状），非交互用 yes/no 显式写入；选 no 后不再自动注入开工确认，也不启用 R16/R17。--response-style 决定回复风格：plain 为白话为主（推荐），terminology 为术语优先；写入 <客户端>/response-style.json，由 rules-reminder 每轮注入。接续存储仅在 --continuity 单独同意时调用旧安装器。--status 只读查看安装回执与开工提示卡偏好（可与 --json 同用）。');
    return 0;
  }
  if (options.skip) { console.log('已跳过，未修改任何文件。'); return 0; }
  if (options.status) return printStatus(options);
  assertNodeVersion();
  const interactive = !options.yes && !options.dryRun && !options.nonInteractive && process.stdin.isTTY && process.stdout.isTTY;
  const promptPlugins = interactive && !options.plugins && !options.updatePlugin && options.skillsScope !== 'base';
  let plan = prepare({ ...options, promptPlugins });
  if (interactive) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      if (plan.edition === 'full' && promptPlugins) {
        options.plugins = await require('../plugins/choose.cjs').choosePlugins(rl, plan);
        plan = prepare(options);
      } else if (plan.edition === 'source' && (!argv.length || (argv.length === 2 && options.client))) {
        const selection = await choosePlugins(rl, plan);
        if (selection) {
          options.plugins = selection;
          plan = prepare(options);
        }
      }
      printSummary({ status: 'DRY_RUN', plan });
      const question = plan.update ? '单独更新 ' + plan.update.id + ' 到 ' + plan.update.to + '？[y/N] ' : '安装 ' + plan.profile + ' 工作流，' + skillChanges(plan)
        + (plan.handoff.providers.length ? '，由 ' + plan.handoff.providers.length + ' 个用户插件提供对应入口，归档 ' + plan.handoff.archives.length + ' 个旧副本' : '')
        + '？[y/N] ';
      options.yes = /^(?:y|yes|是|同意)$/i.test((await rl.question(question)).trim());
      if (options.yes && !plan.update) {
        // Updating a skill keeps its installed tier, including design add-ons.
        const selected = new Set(options.install);
        const newSkills = plan.items
          .filter(item => item.action === 'ASK_INSTALL' && !item.installedPaths?.length)
          .map(item => item.id || item.entry.id)
          .filter(id => id.startsWith('skill:') && selected.has(id));
        if (newSkills.length && !options.resident.length) {
          const answer = await rl.question('本次选择的技能（' + newSkills.join(', ') + '）是否设为常驻？常驻描述每轮注入。[y/N] ');
          if (/^(?:y|yes|是|同意)$/i.test(answer.trim())) options.resident = newSkills;
        }
        if (options.kickoffResident === undefined) {
          const hint = plan.kickoffResident ? '[Y/n]' : '[y/N]';
          const answer = (await rl.question('是否常驻开工提示卡（自动注入开工确认并启用 R16/R17 门禁）？' + hint + ' ')).trim();
          if (/^(?:y|yes|是|同意)$/i.test(answer)) options.kickoffResident = true;
          else if (/^(?:n|no|否|不|不用)$/i.test(answer)) options.kickoffResident = false;
        }
        if (!plan.responseStyle) {
          const style = (await rl.question('回复风格选择：1 白话为主（推荐），2 术语优先，回车跳过 [1/2] ')).trim();
          if (/^(?:1|plain|白话为主)$/i.test(style)) options.responseStyle = 'plain';
          else if (/^(?:2|terminology|术语优先)$/i.test(style)) options.responseStyle = 'terminology';
          else if (style) console.log('未识别的选择，跳过回复风格设置。');
        }
        plan = prepare(options);
      }
    } finally { rl.close(); }
  }
  const result = apply(plan, options);
  if (!options.json && result.mergedCleanup?.archived.length) {
    console.log('同域合并：已归档 ' + result.mergedCleanup.archived.length + ' 个相同旧技能；事务恢复目录：' + result.mergedCleanup.archive);
  }
  if (!plan.update && options.yes && options.kickoffResident === undefined && !options.dryRun && !options.json) {
    console.log('开工提示卡：沿用现状（' + (plan.kickoffResident ? '常驻' : '已关闭') + '）；变更用 --kickoff-resident yes|no。');
  }
  let continuityExit = 0;
  if (options.yes && !options.dryRun && options.continuity) {
    const args = [path.resolve(result.frozenPackage, 'scripts/install-continuity.cjs'), '--yes', '--client-root', plan.client];
    if (options.noAutoBind) args.push('--no-auto-bind');
    const continuation = spawnSync(process.execPath, args, { stdio: options.json ? 'pipe' : 'inherit', encoding: 'utf8', env: process.env });
    continuityExit = continuation.status === null ? 1 : continuation.status;
    result.continuity = { exit: continuityExit, ...(options.json ? { stdout: continuation.stdout || '', stderr: continuation.stderr || '' } : {}) };
  }
  if (options.json) {
    // Existing settings may contain credentials; never serialize the private
    // snapshots or merged settings bytes held by the transaction plan.
    const publicPlan = { catalogFile: plan.catalogFile, client: plan.client, profile: plan.profile, skillsScope: plan.skillsScope, kickoffResident: plan.kickoffResident, kickoffPreferenceChanged: Boolean(plan.kickoffBytes), profileUpgradeAvailable: plan.profileUpgradeAvailable, libraryBinding: plan.bindings ? { realDirectory: plan.bindings.library.real, changes: Boolean(plan.bindingBytes) } : null, baseReady: plan.baseReady, baseBlocked: plan.baseBlocked, diagnostics: plan.diagnostics, changes: plan.changes.map(item => ({ id: item.id, target: item.target, update: Boolean(item.before) })), items: plan.items.map(({ id, action, reason, present, installedPaths }) => ({ id, action, reason, present, installedPaths })) };
    publicPlan.edition = plan.edition;
    if (plan.update) publicPlan.update = plan.update;
    publicPlan.pluginProviders = plan.handoff.providers.map(provider => ({ ...provider, install: plan.handoff.candidates.some(item => item.provider === provider && item.install) }));
    publicPlan.pluginArchives = plan.handoff.archives.map(({ id, target }) => ({ id, target }));
    console.log(JSON.stringify({ ...result, nextAction: result.pendingItems.length ? 'ASK_INSTALL_OR_UPDATE' : null, plan: publicPlan }));
  } else printSummary(result);
  if (continuityExit !== 0) { if (!options.json) console.error('基础包结果已保留；可选 continuity 未完成。'); return continuityExit; }
  return result.status === 'ACTIVATION_BLOCKED' ? 3 : 0;
}

module.exports = { BASE_IDS, parseArgs, prepare, apply, settingsFor, nodeTooOld, assertNodeVersion };
if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => { console.error('PACKAGE_INSTALL_ERROR: ' + error.message); process.exitCode = 1; });
