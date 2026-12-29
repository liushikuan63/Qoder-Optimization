#!/usr/bin/env node
// 分享包索引：检索包内/外部内容，按需加装。默认 dry-run，--apply 才写盘。
// 用法：pkg-catalog.cjs search <关键词> [--catalog <catalog.json>]
//       pkg-catalog.cjs show <id|名称>
//       pkg-catalog.cjs list [--category skill|plugin|mcp|script|command|agent]
//       pkg-catalog.cjs install <id|名称> [--apply] [--tier core|library] [--force]
//       pkg-catalog.cjs register [<包目录>]        # 记住包位置，供 skill-load 未命中时兜底检索
// 退出码：0 成功；1 安装失败/目标已存在；2 参数或条目错误；3 检索无命中。
'use strict';
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');
const { dependenciesFor } = require('./package-dependencies.cjs');
const { isPublicFile, scriptDirectoryFiles } = require('./pack-share-extras.cjs');
const { norm, CAT_LABEL, hay, scoreEntry } = require('./pkg-catalog-score.cjs');
const CLIENT_ROOT = clientRoot(undefined, process.argv[1]);
const { spawnSync } = require('child_process');
const { createHash } = require('crypto');
const { isUtf8 } = require('node:buffer');

const QODER = CLIENT_ROOT;
const POINTER = path.join(QODER, 'share-package.json');
const argv = process.argv.slice(2);
const CMD = argv[0] || '';
const has = (f) => argv.includes('--' + f);
const opt = (name) => { const i = argv.indexOf('--' + name); return i >= 0 ? String(argv[i + 1] || '') : ''; };
const APPLY = has('apply');
const FORCE = has('force');
const NON_INTERACTIVE = has('non-interactive');
let TIER = opt('tier');
const CATEGORY = opt('category');
const CATALOG_ARG = opt('catalog');
const positionals = argv.slice(1).filter((a, i) => {
  if (!a.startsWith('--')) {
    const prev = argv.slice(1)[i - 1];
    return !['--tier', '--category', '--catalog'].includes(prev);
  }
  return false;
});
const value = positionals.join(' ').trim();

const fail = (code, msg) => { console.error(msg); process.exit(code); };
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// Keep pkg-catalog standalone while making a resident choice part of the
// same rollback boundary as the skill and its derived index.
function residentBytes(file, names) {
  let current = [];
  if (fs.existsSync(file)) {
    const data = readJson(file);
    if (!data || data.schema !== 1 || !Array.isArray(data.skills)
      || data.skills.some(name => typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name))) {
      throw new Error('skills-resident.json 格式无效：需要 {"schema":1,"skills":["..."]}');
    }
    current = [...new Set(data.skills)];
  }
  const next = [...new Set([...current, ...names])].sort();
  if (next.length === current.length && next.every((name, index) => name === current[index])) return null;
  return Buffer.from(JSON.stringify({ schema: 1, skills: next }, null, 2) + '\n');
}

function validateArgs() {
  const allowed = {
    search: ['catalog'], show: ['catalog'], list: ['catalog', 'category'],
    drift: ['catalog'], install: ['catalog', 'tier', 'apply', 'force', 'non-interactive'], register: ['catalog'],
  }[CMD];
  if (!allowed) return;
  const seen = new Set(), words = [];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('-')) { words.push(arg); continue; }
    const name = arg.slice(2);
    if (!arg.startsWith('--') || !allowed.includes(name) || seen.has(name)) throw new Error('未知、重复或不适用的参数：' + arg);
    seen.add(name);
    if (['catalog', 'tier', 'category'].includes(name)) {
      const next = argv[++i];
      if (!next || !next.trim() || next.startsWith('-')) throw new Error(arg + ' 需要明确值');
      if (name === 'tier' && !['core', 'library'].includes(next)) throw new Error('--tier 只能是 core 或 library');
      if (name === 'category' && !Object.hasOwn(CAT_LABEL, next)) throw new Error('--category 类别无效');
    }
  }
  if (['drift', 'list'].includes(CMD) && words.length) throw new Error(CMD + ' 不接受位置参数');
  if (['install', 'show', 'register'].includes(CMD) && words.length > 1) throw new Error(CMD + ' 只接受一个条目或目录；含空格的路径需整体引用');
}

function resolveCatalog() {
  if (CATALOG_ARG) return path.resolve(CATALOG_ARG);
  if (process.env.QODER_SHARE_CATALOG) return path.resolve(process.env.QODER_SHARE_CATALOG);
  let stat;
  try { stat = fs.lstatSync(POINTER); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const local = path.join(__dirname, '..', 'catalog.json');
    return fs.existsSync(local) ? local : '';
  }
  // Only an absent registration permits the bundled fallback. Resolve older
  // relative pointers like capability-advisor, independently of the caller cwd.
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('share-package.json 必须是普通文件');
  const pointer = readJson(POINTER);
  if (typeof pointer?.catalog !== 'string' || !pointer.catalog.trim()) throw new Error('share-package.json 缺少有效的 catalog 路径');
  return path.resolve(QODER, pointer.catalog);
}

function loadCatalog() {
  const file = resolveCatalog();
  if (!file || !fs.existsSync(file)) {
    fail(2, '找不到 catalog.json：请先 `pkg-catalog.cjs register <分享包目录>`，或加 --catalog <路径>');
  }
  const catalog = readCatalog(file);
  const root = path.dirname(file);
  return { file, root, catalog, edition: packageEdition(root, catalog), entries: catalog.entries };
}

function readCatalog(file) {
  const catalog = readJson(file);
  const schemaOk = catalog.schema === 1 || catalog.schema === 'qoder-share-catalog/1';
  if (!schemaOk || !Array.isArray(catalog.entries) || catalog.entries.some(e =>
    !e || typeof e.id !== 'string' || typeof e.name !== 'string' || typeof e.category !== 'string' ||
    (e.description !== undefined && typeof e.description !== 'string'))) {
    throw new Error('分享包索引格式错误：需要 schema=1（或 "qoder-share-catalog/1"）和有效 entries');
  }
  return catalog;
}

// These two scripts run from the unpacked rules edition and have no client target.
const RULES_INSTALLERS = ['script:install-package.cjs', 'script:install-node.ps1'];

function packageEdition(root, catalog) {
  const file = path.join(root, 'edition.json');
  if (!fs.existsSync(file)) return 'source';
  const { edition, version } = readJson(file);
  if (!['rules', 'full'].includes(edition) || !version || version !== catalog.package?.version) {
    throw new Error('edition.json 与包目录不一致');
  }
  return edition;
}

function quoteShellArgument(value) {
  const argument = String(value);
  if (process.platform === 'win32') return "'" + argument.replace(/'/g, "''") + "'";
  return "'" + argument.replace(/'/g, "'\\''") + "'";
}

function packagePreviewCommand(catalogFile, clientRoot = QODER) {
  const root = path.dirname(path.resolve(catalogFile));
  const installer = path.join(root, 'scripts', 'install-package.cjs').split(path.sep).join('/');
  const client = path.resolve(clientRoot).split(path.sep).join('/');
  return 'node ' + quoteShellArgument(installer) + ' --client-root ' + quoteShellArgument(client) + ' --dry-run';
}

function formatRulesPackagePrompt(catalogFile, clientRoot = QODER, action = 'ASK_INSTALL_OR_UPDATE') {
  const operation = action === 'ASK_UPDATE' ? '更新' : '安装或更新';
  return 'NEXT_ACTION: ' + action + ' — 规则版必须整套' + operation + '；先核对整套预演和本地差异，再询问是否应用，未获明确选择不得应用。\n' + packagePreviewCommand(catalogFile, clientRoot);
}

function formatPresenceLabel(presence, edition) {
  if (edition !== 'rules') return presence.label;
  if (presence.present === false) return '本地未发现（规则版需整套安装）';
  if (presence.differs === true) return '本地文件已存在（与包内不同，需审查整套更新）';
  return presence.label;
}

// 仅为有效 UTF-8 文本归一行尾。其他编码按原字节比对，避免不同字节都解码成 U+FFFD。
const TEXTUAL = /\.(md|markdown|txt|js|cjs|mjs|ts|tsx|jsx|vue|json|ya?ml|py|ps1|psm1|sh|bash|bat|cmd|html?|css|scss|less|svg|xml|ini|cfg|conf|toml|properties|gradle|java)$/i;
function normalizedDigest(file, client, bindings) {
  if (!client && !fs.lstatSync(file).isFile()) return null;
  const bytes = client ? require('./capability-roots.cjs').readFileWithin(client, file, bindings) : fs.readFileSync(file);
  const normalize = TEXTUAL.test(file) && bytes.includes(13) && !bytes.includes(0) && isUtf8(bytes);
  return createHash('sha256').update(normalize ? bytes.toString('utf8').replace(/\r\n/g, '\n') : bytes).digest('hex');
}

// 只比对包内会安装的公开文件：本地新增文件与 .bak 不参与判断，
// 否则一份本地备份就会把"与包内一致"误报成"可更新"。
function packageFiles(root, rel) {
  const files = [];
  const walk = (abs, relPath) => {
    for (const name of fs.readdirSync(abs).sort()) {
      const next = relPath + '/' + name;
      if (!isPublicFile(next)) continue;
      const full = path.join(abs, name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) return false;
      if (st.isDirectory()) {
        if (!walk(full, next)) return false;
      } else if (st.isFile()) {
        const hash = normalizedDigest(full);
        if (!hash) return false;
        files.push({ rel: next.slice(rel.length + 1), hash });
      } else {
        return false;
      }
    }
    return true;
  };
  return walk(path.join(root, rel), rel) ? files : null;
}

function compareWithPackage(e, root, localTarget, client = path.dirname(path.dirname(localTarget)), bindings) {
  if (!root || !e.source) return null;
  try {
    if (!require('./capability-roots.cjs').ordinaryWithin(client, localTarget, e.category === 'skill' || e.install?.mode === 'copy-directory', bindings)) return null;
    const src = path.resolve(root, e.source);
    if (!within(fs.realpathSync(root), fs.realpathSync(src))) return null;
    if (e.category === 'skill' || (e.category === 'script' && e.install?.mode === 'copy-directory')) {
      const files = packageFiles(root, e.source);
      if (!files?.length || (e.category === 'skill' && !files.some(f => f.rel === 'SKILL.md'))) return null;
      for (const f of files) {
        const installed = path.join(localTarget, f.rel);
        try { require('./capability-roots.cjs').assertClientPath(client, installed, bindings); if (!fs.existsSync(installed) || !fs.lstatSync(installed).isFile()) return { differs: true, file: f.rel }; } catch { return null; }
        if (f.hash !== normalizedDigest(installed, client, bindings)) return { differs: true, file: f.rel };
      }
      return { differs: false };
    }
    const sourceHash = normalizedDigest(src);
    if (!sourceHash) return null;
    return { differs: sourceHash !== normalizedDigest(localTarget, client, bindings), file: path.basename(localTarget) };
  } catch {
    return null;
  }
}

function localPresence(e, root = '', client = QODER, bindings, providers) {
  if (e.category === 'plugin' || e.category === 'mcp') return { label: '安装/连接状态未核验，先用平台工具核对', present: null, differs: null, installedPaths: [] };
  const roots = e.category === 'skill' ? ['skills', 'skills-library'] :
    ({ script: ['scripts'], command: ['commands'], agent: ['agents'] }[e.category] || []);
  const name = e.category === 'skill' ? e.name : path.basename(e.source || '');
  if (!name || name === '.' || name === '..' || /[\\/:]/.test(name)) return { label: '本地状态未核验', present: null, differs: null, installedPaths: [] };
  const directory = e.category === 'skill' || (e.category === 'script' && e.install?.mode === 'copy-directory');
  const found = []; let unverified = false;
  for (const r of roots) {
    const p = path.join(client, r, name);
    try {
      if (!require('./capability-roots.cjs').resolveTier(client, r, bindings)) { unverified = true; continue; }
      if (!require('./capability-roots.cjs').ordinaryWithin(client, p, directory, bindings)) { try { fs.lstatSync(p); unverified = true; } catch (error) { if (error.code !== 'ENOENT') unverified = true; } continue; }
      // A partially installed directory is still a local copy to compare;
      // missing entry points and companions must not disappear from drift.
      if (directory ? !fs.statSync(p).isDirectory() : !fs.statSync(p).isFile()) continue;
      found.push({ root: r, target: p });
    } catch { unverified = true; }
  }
  if (unverified) return { present: null, differs: null, label: '按需目录尚未绑定，未读取其内容', installedPaths: found.map(item => item.target) };
  if (!found.length) {
    // Installation explicitly passes null to examine the old, physical copy.
    if (providers === undefined && fs.existsSync(path.join(client, 'plugins/installed_plugins_v2.json'))) {
      providers = require('./plugin-providers.cjs').activeProviders(client);
    }
    const provider = providers?.get(e.id);
    if (provider) return { present: true, differs: false, plugin: provider.plugin, label: '由用户插件提供：' + provider.plugin,
      installedPaths: [e.category === 'skill' ? path.dirname(provider.file) : provider.file] };
    return { present: false, differs: null, label: '本地未发现', installedPaths: [] };
  }
  const installedPaths = found.map(item => item.target);
  const where = found.map(f => f.root).join(' + ');
  // Both tiers may exist even when a later index build would reject the duplicate.
  // A matching first copy must never hide edits in the other installed copy.
  const comparisons = found.map(f => ({ ...f, cmp: compareWithPackage(e, root, f.target, client, bindings) }));
  const changed = comparisons.find(f => f.cmp?.differs);
  if (changed) {
    return { present: true, differs: true, installedPaths, label: `本地文件已存在（${where}；内容与包内不同：${changed.root}/${changed.cmp.file || name}，可更新或本地已改，需比对）` };
  }
  if (found.length > 1) return { present: true, differs: null, installedPaths, label: '两层同名能力，来源待核对；不自动安装、更新或加载' };
  if (comparisons.every(f => f.cmp)) return { present: true, differs: false, installedPaths, label: `本地文件已存在（${where}；与包内一致，未验装载）` };
  return { present: true, differs: null, installedPaths, label: `本地文件已存在（${where}；包内来源不可比对，未验装载）` };
}

function discoveryPresence(entry, root, edition) {
  if (edition === 'rules' && RULES_INSTALLERS.includes(entry.id)) {
    return { installerOnly: true, present: null, differs: null, label: '仅供解压包安装使用，无需复制到客户端' };
  }
  return localPresence(entry, root);
}

function needsAsk(e, presence) {
  return e.status === 'shipped' && (presence.present === false || presence.differs === true);
}

function formatEntry(e, catalogFile = '', presence = localPresence(e, catalogFile ? path.dirname(catalogFile) : ''), edition = 'source') {
  const BADGE = { shipped: '随包', external: '外部', disabled: '来源已停用', template: '模板', recommended: '推荐', optional: '可选', 'on-demand': '按需', bundled: '随客户端' };
  const badge = BADGE[e.status] || e.status;
  const installer = path.join(QODER, 'scripts', 'pkg-catalog.cjs');
  const catalogArg = catalogFile ? ' --catalog ' + JSON.stringify(catalogFile) : '';
  const lines = [`${e.id}  [${e.category}/${badge}]  ${e.name}`, '  ' + formatPresenceLabel(presence, edition)];
  if (e.description) lines.push('  ' + e.description.slice(0, 140));
  if (edition !== 'rules' && e.install && e.install.command && (presence.present !== true || presence.differs === true)) lines.push('  ' + e.install.command);
  if (edition === 'rules') return lines.join('\n');
  if (e.status === 'shipped' && presence.present === false) {
    lines.push(`  安装预演：node ${JSON.stringify(installer)} install ${JSON.stringify(e.id)}${catalogArg}`);
  } else if (e.status === 'shipped' && presence.differs === true) {
    lines.push(`  更新预演（覆盖前先三路比对并备份）：node ${JSON.stringify(installer)} install ${JSON.stringify(e.id)} --force${catalogArg}`);
  }
  return lines.join('\n');
}

function findEntry(entries, key) {
  const k = norm(key);
  return entries.find((e) => norm(e.id) === k) || entries.find((e) => norm(e.name) === k) ||
    entries.find((e) => norm(e.id).split(':')[0] === k && norm(e.name) === k);
}

function searchEntries(entries, query, limit = 8) {
  const tokens = norm(query).split(/[\s,，、/|]+/).filter(Boolean);
  if (!tokens.length) return [];
  return entries.map(e => ({ e, s: scoreEntry(e, query, tokens) }))
    .filter(x => x.s > 0 && tokens.every(t => norm(hay(x.e) + ' ' + (x.e.id || '')).includes(t)))
    .sort((a, b) => b.s - a.s || a.e.name.localeCompare(b.e.name)).slice(0, limit);
}

function cmdSearch() {
  const { file, edition, entries } = loadCatalog();
  if (!value) fail(2, '用法：pkg-catalog.cjs search <关键词>');
  const hits = searchEntries(entries, value);
  if (!hits.length) { console.error(`NO_MATCH 包内索引没有「${value}」。可换同义词再查，或到技能库/扩展市场找。`); process.exit(3); }
  const root = path.dirname(file);
  console.log(`命中 ${hits.length} 条（按相关度排序）：`);
  let ask = 0;
  for (const h of hits) {
    const presence = discoveryPresence(h.e, root, edition);
    console.log(formatEntry(h.e, file, presence, edition));
    if (needsAsk(h.e, presence)) ask++;
  }
  if (ask && edition === 'rules') console.log('\n' + formatRulesPackagePrompt(file));
  else if (ask) console.log(`\nNEXT_ACTION: ASK_INSTALL_OR_UPDATE — ${ask} 条可安装或可更新；必须用 AskUserQuestion 询问用户，未获明确选择不得执行安装或更新。`);
}

function cmdShow() {
  const { entries } = loadCatalog();
  if (!value) fail(2, '用法：pkg-catalog.cjs show <id|名称>');
  const e = findEntry(entries, value);
  if (!e) fail(2, `没有条目「${value}」`);
  console.log(JSON.stringify(e, null, 2));
}

function cmdList() {
  const { file, edition, entries } = loadCatalog();
  const root = path.dirname(file);
  const rows = CATEGORY ? entries.filter((e) => e.category === CATEGORY) : entries;
  const by = {};
  for (const e of rows) by[e.category] = (by[e.category] || 0) + 1;
  console.log(`共 ${rows.length} 条：` + Object.entries(by).map(([k, v]) => `${k}=${v}`).join(' / '));
  let ask = false;
  for (const e of rows) {
    const presence = discoveryPresence(e, root, edition);
    const needsAction = needsAsk(e, presence);
    const tag = needsAction && edition !== 'rules' ? (presence.present === false ? '  [可安装]' : '  [可更新]') : '';
    ask ||= needsAction;
    console.log(`- ${e.id}  [包标记:${e.status}]  ${e.name}  ${formatPresenceLabel(presence, edition)}${tag}`);
  }
  if (ask && edition === 'rules') console.log('\n' + formatRulesPackagePrompt(file));
}

// 本机预期差异登记：每台机器单独生成，不入包（避免把某台机器的项目名/路径
// 泄漏给其他使用者）。登记后 drift 将其归为预期项，不再作为行动项重复提醒。
function localDriftRegistry(client = QODER) {
  const file = path.join(client, 'package-local-drift.json');
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entries = Array.isArray(data && data.entries) ? data.entries : [];
    return new Map(entries.filter(item => item && typeof item.id === 'string').map(item => [item.id, item]));
  } catch { return new Map(); }
}

function cmdDrift() {
  const { file, edition, entries } = loadCatalog();
  const root = path.dirname(file);
  const registry = localDriftRegistry();
  const rows = [], unknown = [];
  for (const e of entries) {
    const presence = discoveryPresence(e, root, edition);
    if (presence.installerOnly) continue;
    if (e.status === 'shipped' && presence.present === true && presence.differs === true) rows.push({ e, presence });
    if (e.status === 'shipped' && presence.present !== false && presence.differs === null) unknown.push({ e, presence });
  }
  if (unknown.length) {
    console.log(`DRIFT_UNVERIFIED ${unknown.length} 条本地状态或包内内容无法核验：`);
    for (const { e, presence } of unknown) console.log(`- ${e.id}  ${presence.label}`);
    process.exitCode = 2;
  }
  const expected = rows.filter(({ e }) => registry.has(e.id));
  const actionable = rows.filter(({ e }) => !registry.has(e.id));
  if (expected.length) {
    console.log(`DRIFT_EXPECTED ${expected.length} 条本机预期差异（已登记于 package-local-drift.json，不作为行动项）：`);
    for (const { e } of expected) console.log(`- ${e.id}  ${e.name}  :: ${registry.get(e.id).reason || '本机环境事实'}`);
  }
  if (!actionable.length && !unknown.length) {
    if (expected.length) return;
    console.log('DRIFT_NONE 已安装的随包条目与包内内容一致（未验装载；第三方依赖与运行期状态另查）。');
    return;
  }
  if (!actionable.length) return;
  console.log(`DRIFT ${actionable.length} 条已安装但与包内不同（可更新或本地已改）：`);
  for (const { e, presence } of actionable) console.log(`- ${e.id}  ${e.name}\n  ${presence.label}`);
  if (edition === 'rules') {
    console.log('\n' + formatRulesPackagePrompt(file, QODER, 'ASK_UPDATE'));
  } else {
    console.log('\nNEXT_ACTION: ASK_UPDATE — 必须用 AskUserQuestion 逐条询问是否更新；更新前三路比对并备份，未获明确选择不得 --force 覆盖。');
    console.log('文案对比：先用 merge-inbound-qoder-package 的 pkg-diff review --inbound <包目录> --local <客户端目录> [--baseline <旧包>] 逐文件看差异，再逐条询问（保留本地 / 采纳包内 / 手工合并 / 跳过）。');
  }
}

function within(root, p) {
  const rel = path.relative(root, p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function installTarget(e) {
  if (e.category === 'skill') {
    const tier = TIER || 'library';
    if (!['core', 'library'].includes(tier)) fail(2, '--tier 只能是 core 或 library');
    return { target: path.join(QODER, tier === 'core' ? 'skills' : 'skills-library', e.name), tier };
  }
  if (e.category === 'script') return { target: path.join(QODER, 'scripts', path.basename(e.source)) };
  if (e.category === 'command') return { target: path.join(QODER, 'commands', path.basename(e.source)) };
  if (e.category === 'agent') return { target: path.join(QODER, 'agents', path.basename(e.source)) };
  return null;
}

function rebuildIndex(output, catalogOutput) {
  const script = path.join(QODER, 'scripts', 'build-skills-index.cjs');
  if (!fs.existsSync(script)) return '索引未重建（build-skills-index.cjs 不在 ~/.qoder/scripts）';
  // The builder exports a read-only collector. Invoke that API in a child so a
  // failed/older builder cannot commit an index that the installer cannot own.
  const runner = "const fs=require('fs'),builder=require(process.argv[1]);" +
    "if(typeof builder.collectSkills!=='function'||typeof builder.renderCatalog!=='function')throw new Error('索引生成器版本过旧，请先运行主安装器升级');" +
    "const entries=builder.collectSkills();if(!Array.isArray(entries))throw new Error('invalid skill index entries');" +
    "fs.writeFileSync(process.argv[2],JSON.stringify({generated_at:new Date().toISOString(),count:entries.length,entries},null,1),{flag:'wx'});" +
    "fs.writeFileSync(process.argv[3],builder.renderCatalog(entries),{flag:'wx'});";
  const r = spawnSync(process.execPath, ['-e', runner, script, output, catalogOutput], { encoding: 'utf8', timeout: 60000, env: { ...process.env, QODER_HOME: QODER } });
  if (r.status !== 0) throw new Error(`索引重建失败（exit=${r.status}）：${(r.stderr || '').slice(0, 200)}`);
  if (!fs.existsSync(output) || !fs.lstatSync(output).isFile() || fs.lstatSync(output).isSymbolicLink()) throw new Error('索引重建未生成可提交的普通文件');
  if (!fs.existsSync(catalogOutput) || !fs.lstatSync(catalogOutput).isFile() || fs.lstatSync(catalogOutput).isSymbolicLink()) throw new Error('技能目录重建未生成可提交的普通文件');
  const index = readJson(output);
  if (!Array.isArray(index.entries) || index.count !== index.entries.length) throw new Error('重建的技能索引格式无效');
  return '索引已重建';
}

function promptResidentTier(entry) {
  process.stdout.write(`「${entry.name}」是否设为常驻？常驻技能描述每轮注入、占上下文；按需库只在 skill-load 命中后读取。[y/N] `);
  const buf = Buffer.alloc(256);
  let text = '';
  try {
    while (!text.includes('\n')) {
      const read = fs.readSync(0, buf, 0, buf.length, null);
      if (!read) break;
      text += buf.toString('utf8', 0, read);
    }
  } catch {}
  const resident = /^(?:y|yes|是|同意)$/i.test(text.trim());
  console.log(resident ? '→ 常驻（core）' : '→ 按需（library，默认）');
  return resident ? 'core' : 'library';
}

function cmdInstall() {
  const { file, root, entries, edition } = loadCatalog();
  if (edition === 'rules') {
    fail(2, '规则版固定整套安装，请运行以下命令核对整套更新：\n' + packagePreviewCommand(file));
  }
  const rootBindings = require('./capability-roots.cjs').readBindings(QODER);
  const rootsFile = path.join(QODER, 'capability-roots.json');
  const bindingSnapshot = () => {
    let stat; try { stat = fs.lstatSync(rootsFile); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    const bytes = require('./capability-roots.cjs').readFileWithin(QODER, rootsFile, rootBindings);
    return { ino: stat.ino, dev: stat.dev, hash: createHash('sha256').update(bytes).digest('hex') };
  };
  const bindingBefore = bindingSnapshot();
  const assertBinding = () => {
    const now = bindingSnapshot();
    if (!now || !bindingBefore ? now !== bindingBefore : now.ino !== bindingBefore.ino || now.dev !== bindingBefore.dev || now.hash !== bindingBefore.hash) throw new Error('能力目录绑定在安装期间改变，保留并发选择');
  };
  if (!value) fail(2, '用法：pkg-catalog.cjs install <id|名称> [--apply] [--tier core|library] [--force]');
  const e = findEntry(entries, value);
  if (!e) fail(2, `没有条目「${value}」，先 search`);
  if (fs.existsSync(path.join(QODER, 'plugins/installed_plugins_v2.json'))) {
    const provider = require('./plugin-providers.cjs').activeProviders(QODER).get(e.id);
    if (provider) {
      console.log(e.id + ' 已由用户插件 ' + provider.plugin + ' 提供。若要改回本地副本，先停用插件再运行全量更新。');
      return;
    }
  }
  if (!e.install || typeof e.install !== 'object' || Array.isArray(e.install)) {
    fail(2, '条目的 install 格式无效：请使用已修复的分享包索引');
  }
  if (e.install.mode === 'external' || e.status === 'local-only') {
    console.log(`[外部] ${e.name} 不随包转发源码，需你自行安装：`);
    console.log('  ' + (e.install.command || e.install.note || '见分享包清单'));
    return;
  }
  if (e.install.mode === 'merge' || e.status === 'template') {
    console.log(`[模板] ${e.name} 需手工合并：`);
    console.log('  ' + (e.install.note || '见 mcp/README-mcp.md'));
    return;
  }
  const assertNoLinks = (file, skipModules = false) => {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink()) fail(2, '安装路径不能含符号链接');
    if (st.isDirectory()) for (const name of fs.readdirSync(file)) {
      // Excluded modules are never copied, and reused dependencies are not modified.
      if (skipModules && name === 'node_modules') continue;
      assertNoLinks(path.join(file, name), skipModules);
    }
  };
  const fingerprint = file => {
    const hash = createHash('sha256');
    const walk = (p, rel) => {
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) throw new Error('目标在检查后变成符号链接');
      hash.update(rel + (st.isDirectory() ? '/' : ':'));
      if (st.isDirectory()) for (const name of fs.readdirSync(p).sort()) walk(path.join(p, name), rel + '/' + name);
      else hash.update(fs.readFileSync(p));
    };
    walk(file, ''); return hash.digest('hex');
  };
  const copyExclusive = (source, target, owned) => {
    const st = fs.statSync(source);
    if (st.isDirectory()) {
      fs.mkdirSync(target);
      const created = fs.lstatSync(target);
      owned.push({ path: target, ino: created.ino, dev: created.dev, directory: true });
      for (const name of fs.readdirSync(source)) copyExclusive(path.join(source, name), path.join(target, name), owned);
    } else {
      const bytes = fs.readFileSync(source), fd = fs.openSync(target, 'wx', st.mode);
      const created = fs.fstatSync(fd);
      owned.push({ path: target, ino: created.ino, dev: created.dev, hash: createHash('sha256').update(bytes).digest('hex') });
      try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
    }
  };
  // A valid leaf is insufficient: a linked tier/scripts parent would publish
  // outside the selected client. Check again at each write/rollback boundary.
  const assertDestination = target => {
    assertBinding();
    require('./capability-roots.cjs').assertClientPath(QODER, target, rootBindings);
    const relative = path.relative(QODER, target);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('安装目标越界');
    let parent = path.dirname(target);
    while (parent !== QODER) {
      let stat;
      try { stat = fs.lstatSync(parent); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (stat && (!stat.isDirectory() && !stat.isSymbolicLink())) throw new Error('安装目标父路径必须是普通目录：' + parent);
      parent = path.dirname(parent);
    }
  };
  const plan = [], visiting = new Set(), visited = new Set();
  const visit = entry => {
    if (visited.has(entry.id)) return;
    if (visiting.has(entry.id)) fail(2, '循环依赖：' + entry.id);
    visiting.add(entry.id);
    if (!entry.name || entry.name === '.' || entry.name === '..' || /[\\/:]/.test(entry.name)) fail(2, '条目名称无效');
    const expected = { skill: `skills/${entry.name}`, script: `scripts/${entry.name}`, command: `commands/${entry.name}.md`, agent: `agents/${entry.name}.md` }[entry.category];
    if (!expected || entry.source !== expected) fail(2, '条目的 source 与类别或名称不一致');
    const src = path.resolve(root, expected);
    if (!fs.existsSync(src) || !within(fs.realpathSync(root), fs.realpathSync(src))) fail(2, '安装源不存在或越界');
    const directoryScript = entry.category === 'script' && entry.install?.mode === 'copy-directory';
    assertNoLinks(src, directoryScript);
    if (directoryScript) {
      if (!fs.statSync(src).isDirectory()) fail(2, '目录脚本源类型无效');
      scriptDirectoryFiles(root, expected);
    } else if (entry.category === 'skill' ? !fs.statSync(src).isDirectory() || !fs.existsSync(path.join(src, 'SKILL.md')) || !fs.statSync(path.join(src, 'SKILL.md')).isFile() : !fs.statSync(src).isFile()) fail(2, '条目源类型或入口无效');
    let dependencies;
    try { dependencies = dependenciesFor(root, entry); } catch (error) { fail(2, error.message); }
    for (const id of dependencies) {
      const dependency = entries.find(item => item.id === id);
      if (!dependency) fail(2, '缺少依赖条目：' + id);
      visit(dependency);
    }
    const t = installTarget(entry);
    assertDestination(t.target);
    if (entry.category === 'skill') {
      const other = path.join(QODER, t.tier === 'core' ? 'skills-library' : 'skills', entry.name);
      assertDestination(other);
      // 单项新增常驻由用户决定。更新沿用唯一的原落点，显式换层请走 tier-skills。
      if (fs.existsSync(other)) {
        if ((entry === e && TIER) || fs.existsSync(t.target)) fail(1, '另一层已有同名技能，请先明确迁移：' + entry.name);
        t.target = other;
      } else if (entry === e && APPLY && !TIER && !NON_INTERACTIVE && process.stdin.isTTY && process.stdout.isTTY && !fs.existsSync(t.target)) {
        TIER = promptResidentTier(e);
        if (TIER === 'core') t.target = other;
      }
    }
    if (fs.existsSync(t.target)) {
      assertNoLinks(t.target, directoryScript && entry !== e);
      if (entry === e && !FORCE) fail(1, `目标已存在：${t.target}（确需覆盖加 --force）`);
      if (entry !== e) {
        if (entry.category === 'skill' && !fs.lstatSync(path.join(t.target, 'SKILL.md'), { throwIfNoEntry: false })?.isFile()) fail(1, '已安装依赖不完整：' + entry.id);
        if (directoryScript) scriptDirectoryFiles(path.dirname(t.target), path.basename(t.target));
        visiting.delete(entry.id); visited.add(entry.id); return;
      }
    }
    const previous = fs.existsSync(t.target);
    plan.push({ entry, src, target: t.target, previous, before: previous ? fingerprint(t.target) : null, owned: [], originalMoved: false });
    visiting.delete(entry.id); visited.add(entry.id);
  };
  visit(e);
  for (const item of plan) console.log(`[${APPLY ? '安装' : '预演'}] ${item.entry.id} → ${item.target}`);
  if (e.category === 'skill' && !TIER) console.log('  新技能默认进按需库，交互执行 --apply 时会询问是否常驻，更新沿用原层级。可用 --tier core|library 显式指定。');
  if (!APPLY) { console.log('  未写盘；确认后加 --apply。'); return; }
  if (rootBindings && plan.some(item => item.entry.category === 'skill')) {
    const checked = new Set();
    const verifyBuilder = id => {
      if (checked.has(id)) return; checked.add(id);
      const entry = entries.find(item => item.id === id);
      if (!entry || entry.category !== 'script' || !/^[A-Za-z0-9._-]+$/.test(entry.name) || entry.source !== 'scripts/' + entry.name) throw new Error('迁移库索引依赖来源不完整，请先运行主安装器');
      const source = path.join(root, entry.source), installed = path.join(QODER, entry.source);
      assertNoLinks(source);
      if (!require('./capability-roots.cjs').ordinaryWithin(QODER, installed, false, rootBindings) || !fs.readFileSync(installed).equals(fs.readFileSync(source))) throw new Error('迁移库索引/目录解析器不是同一批准版本，请先运行主安装器：' + id);
      for (const dependency of dependenciesFor(root, entry)) verifyBuilder(dependency);
    };
    verifyBuilder('script:build-skills-index.cjs');
  }
  fs.mkdirSync(QODER, { recursive: true });
  const stage = fs.mkdtempSync(path.join(QODER, '.pkg-install-'));
  const stageToken = require('./capability-roots.cjs').directoryToken(stage, QODER);
  const indexPath = path.join(QODER, 'skills-index.json');
  const indexBackup = path.join(stage, 'old-index.json');
  const stagedIndex = path.join(stage, 'new-index.json');
  const catalogPath = path.join(QODER, 'SKILLS.md');
  const catalogBackup = path.join(stage, 'old-catalog.md');
  const stagedCatalog = path.join(stage, 'new-catalog.md');
  const indexSnapshot = file => {
    let st;
    try { st = fs.lstatSync(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (!st.isFile() || st.isSymbolicLink()) throw new Error('技能索引不是普通文件，拒绝修改');
    return { ino: st.ino, dev: st.dev, hash: createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
  };
  const sameIndex = (a, b) => !a || !b ? a === b : a.ino === b.ino && a.dev === b.dev && a.hash === b.hash;
  const residentPath = path.join(QODER, 'skills-resident.json');
  const residentBackup = path.join(stage, 'old-resident.json');
  const stagedResident = path.join(stage, 'new-resident.json');
  const coreSkills = plan.filter(item => item.entry.category === 'skill' && path.basename(path.dirname(item.target)) === 'skills').map(item => item.entry.name);
  const applied = [], externalStages = [], stageTokens = new Map([[stage, stageToken]]);
  const assertStages = () => { for (const [dir, token] of stageTokens) require('./capability-roots.cjs').assertDirectory(dir, token); };
  const rebuildSkills = plan.some(item => item.entry.category === 'skill');
  let restored = false, indexBefore, indexMoved = false, catalogBefore, catalogMoved = false, residentBefore, residentMoved = false;
  const indexOwned = [], catalogOwned = [], residentOwned = [];
  try {
    if (rebuildSkills) indexBefore = indexSnapshot(indexPath);
    if (rebuildSkills) catalogBefore = indexSnapshot(catalogPath);
    if (coreSkills.length) {
      residentBefore = indexSnapshot(residentPath);
      const bytes = residentBytes(residentPath, coreSkills);
      if (!sameIndex(indexSnapshot(residentPath), residentBefore)) throw new Error('常驻清单在读取期间已变化');
      if (bytes) fs.writeFileSync(stagedResident, bytes, { flag: 'wx', mode: 0o600 });
    }
    for (let i = 0; i < plan.length; i++) {
      const item = plan[i];
      item.staged = path.join(stage, 'new-' + i);
      if (item.previous && rootBindings && path.basename(path.dirname(item.target)) === 'skills-library') {
        assertDestination(item.target);
        if (!externalStages.length) {
          const dir = fs.mkdtempSync(path.join(rootBindings.library.real, '.pkg-install-')); externalStages.push(dir);
          stageTokens.set(dir, require('./capability-roots.cjs').directoryToken(dir, rootBindings.library.real));
        }
        item.backup = path.join(externalStages[0], 'old-' + i);
      } else item.backup = path.join(stage, 'old-' + i);
      fs.cpSync(item.src, item.staged, { recursive: true, force: false, errorOnExist: true,
        filter: file => isPublicFile(path.relative(root, file).split(path.sep).join('/')) });
    }
    // The journal connects same-volume library backups to the client stage.
    assertStages();
    const targets = plan.map(item => ({ id: item.entry.id, target: item.target, backup: item.backup }));
    fs.writeFileSync(path.join(stage, 'recovery.json'), JSON.stringify({ externalStages, targets }), { flag: 'wx', mode: 0o600 });
    for (const item of plan) {
      assertStages();
      assertDestination(item.target);
      fs.mkdirSync(path.dirname(item.target), { recursive: true });
      assertDestination(item.target);
      applied.push(item);
      if (item.previous) {
        if (fingerprint(item.target) !== item.before) throw new Error('目标在预检后已变化：' + item.entry.id);
        fs.renameSync(item.target, item.backup);
        item.originalMoved = true;
        assertStages();
        if (fingerprint(item.backup) !== item.before) throw new Error('目标在移入备份时已变化：' + item.entry.id);
      }
      copyExclusive(item.staged, item.target, item.owned);
    }
    if (rebuildSkills) {
      assertBinding(); assertStages();
      const message = rebuildIndex(stagedIndex, stagedCatalog);
      assertBinding(); assertStages();
      if (fs.existsSync(stagedIndex)) {
        if (!sameIndex(indexSnapshot(indexPath), indexBefore)) throw new Error('技能索引在安装期间已变化，保留其他写入者的内容');
        if (indexBefore) {
          fs.renameSync(indexPath, indexBackup);
          indexMoved = true;
          // A writer may have changed the path between comparison and rename.
          // Keep the actual moved file so rollback restores those newer bytes.
          if (!sameIndex(indexSnapshot(indexBackup), indexBefore)) throw new Error('技能索引在提交时已变化，保留实际移入备份的内容');
        }
        // Exclusive creation protects a concurrently recreated index path.
        copyExclusive(stagedIndex, indexPath, indexOwned);
      }
      if (fs.existsSync(stagedCatalog)) {
        if (!sameIndex(indexSnapshot(catalogPath), catalogBefore)) throw new Error('技能目录在安装期间已变化，保留其他写入者的内容');
        if (catalogBefore) {
          fs.renameSync(catalogPath, catalogBackup);
          catalogMoved = true;
          if (!sameIndex(indexSnapshot(catalogBackup), catalogBefore)) throw new Error('技能目录在提交时已变化，保留实际移入备份的内容');
        }
        copyExclusive(stagedCatalog, catalogPath, catalogOwned);
      }
      console.log('  ' + message);
    }
    if (coreSkills.length) {
      if (!sameIndex(indexSnapshot(residentPath), residentBefore)) throw new Error('常驻清单在安装期间已变化，保留其他写入者的内容');
      if (fs.existsSync(stagedResident)) {
        if (residentBefore) {
          fs.renameSync(residentPath, residentBackup);
          residentMoved = true;
          if (!sameIndex(indexSnapshot(residentBackup), residentBefore)) throw new Error('常驻清单在提交时已变化，保留实际移入备份的内容');
        }
        copyExclusive(stagedResident, residentPath, residentOwned);
        console.log('  已记入常驻清单：' + coreSkills.join(', '));
      }
    }
    assertBinding(); assertStages();
    console.log('  已安装全部包内依赖并通过入口校验；第三方依赖与现役装载未验证。');
    for (const item of plan) if (fs.statSync(item.target).isDirectory() && fs.existsSync(path.join(item.target, 'package-lock.json'))) {
      console.log('  第三方依赖需另行安装：npm ci --ignore-scripts --prefix ' + JSON.stringify(item.target));
    }
    if (plan.some(item => item.previous)) console.log('  原文件备份保留于：' + stage);
    else fs.rmSync(stage, { recursive: true, force: true });
  } catch (error) {
    try {
      let conflict = false;
      for (const item of applied.reverse()) {
        assertDestination(item.target);
        assertStages();
        for (const owned of item.owned.reverse()) {
          if (!fs.existsSync(owned.path)) continue;
          const st = fs.lstatSync(owned.path);
          if (st.ino !== owned.ino || st.dev !== owned.dev || st.isSymbolicLink()) { conflict = true; continue; }
          if (owned.directory) {
            if (fs.readdirSync(owned.path).length) { conflict = true; continue; }
            fs.rmdirSync(owned.path);
          } else {
            if (createHash('sha256').update(fs.readFileSync(owned.path)).digest('hex') !== owned.hash) { conflict = true; continue; }
            fs.unlinkSync(owned.path);
          }
        }
        if (item.originalMoved) {
          if (fs.existsSync(item.target)) conflict = true;
          else copyExclusive(item.backup, item.target, []);
        }
      }
      const metadata = [
        [indexPath, indexBackup, indexMoved, indexOwned[0]],
        [catalogPath, catalogBackup, catalogMoved, catalogOwned[0]],
        [residentPath, residentBackup, residentMoved, residentOwned[0]],
      ];
      for (const [file, backup, moved, owned] of metadata) {
        if (!owned && !moved) continue;
        assertStages();
        if (owned) {
          let current;
          try { current = indexSnapshot(file); } catch { conflict = true; continue; }
          if (current) {
            if (!sameIndex(current, owned)) { conflict = true; continue; }
            // Recheck the actual withdrawn file before restoring an old copy.
            // Another writer may have replaced the path after our first read.
            const withdrawn = path.join(stage, 'withdrawn-' + path.basename(file));
            fs.renameSync(file, withdrawn);
            if (!sameIndex(indexSnapshot(withdrawn), owned)) {
              try { fs.linkSync(withdrawn, file); } catch {}
              conflict = true;
              continue;
            }
          }
        }
        if (moved) {
          try { fs.linkSync(backup, file); }
          catch (restoreError) { if (restoreError.code === 'EEXIST') conflict = true; else throw restoreError; }
        }
      }
      if (conflict) throw new Error('目标内容或归属变化，未完整回滚；保留文件与备份供核对：' + stage);
      restored = true;
    } finally {
      if (restored) {
        assertStages();
        for (const dir of [...externalStages, stage]) fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    fail(1, '安装失败，已回滚：' + error.message);
  }
}

function cmdRegister() {
  const dir = path.resolve(value || (CATALOG_ARG ? path.dirname(path.resolve(CATALOG_ARG)) : '.'));
  const file = path.join(dir, 'catalog.json');
  if (!fs.existsSync(file)) fail(2, `目录下没有 catalog.json：${dir}`);
  readCatalog(file);
  fs.mkdirSync(QODER, { recursive: true });
  fs.writeFileSync(POINTER, JSON.stringify({ catalog: file, registered_at: new Date().toISOString().slice(0, 10) }, null, 2) + '\n');
  console.log(`已登记分享包索引：${file}`);
  console.log('之后可用 `pkg-catalog.cjs search <关键词>` 检索；skill-load 未命中时也会提示。');
}

const usage = () => console.log([
  '用法：pkg-catalog.cjs <search|show|list|drift|install|register> ...',
  '  search <关键词>                 检索包内与外部可装内容（可安装/可更新时输出 NEXT_ACTION）',
  '  show <id>                       查看条目详情',
  '  list [--category skill]         列出全部条目',
  '  drift                           列出已安装但与包内内容不同的随包条目',
  '  install <id> [--apply]          安装随包条目（默认 dry-run；技能默认入按需库，交互 --apply 会询问是否常驻，非交互用 --tier core|library）',
  '  register [<包目录>]             登记分享包位置（供 skill-load 兜底检索）',
].join('\n'));

module.exports = {
  resolveCatalog, readCatalog, packageEdition, RULES_INSTALLERS, packagePreviewCommand, formatRulesPackagePrompt,
  searchEntries, formatEntry, localPresence, discoveryPresence, needsAsk, compareWithPackage,
};
if (require.main === module) {
  try {
    validateArgs();
    switch (CMD) {
      case 'search': cmdSearch(); break;
      case 'show': cmdShow(); break;
      case 'list': cmdList(); break;
      case 'drift': cmdDrift(); break;
      case 'install': cmdInstall(); break;
      case 'register': cmdRegister(); break;
      default: usage(); process.exitCode = 2;
    }
  } catch (error) {
    console.error('CATALOG_ERROR: ' + error.message);
    process.exitCode = 2;
  }
}
