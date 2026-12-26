#!/usr/bin/env node
// 重建技能索引：扫描 ~/.qoder/skills（常驻）与 ~/.qoder/skills-library（按需），写 skills-index.json 与 SKILLS.md
const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');
let roots; try { roots = require('./capability-roots.cjs'); } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
const parser = fs.existsSync(path.join(__dirname, 'skill-description.cjs')) ? require('./skill-description.cjs') : null;
const Q = clientRoot(undefined, process.argv[1]);
const OUT = path.join(Q, 'skills-index.json');
const CATALOG = path.join(Q, 'SKILLS.md');

function desc(p, root, bindings) {
  const t = roots ? roots.readFileWithin(root, p, bindings).toString('utf8') : fs.readFileSync(p, 'utf8');
  if (parser) {
    try { return parser.parseDescription(t).replace(/^\|\s*/, '').replace(/\s+/g, ' '); }
    catch { /* Preserve discovery for legacy local frontmatter unsupported by the package parser. */ }
  }
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return '';
  const d = m[1].match(/^description:([\s\S]*?)(?=\r?\n[A-Za-z_][\w-]*:|(?![\s\S]))/m);
  return d ? d[1].trim().replace(/^\|\s*/, '').replace(/\s+/g, ' ').replace(/^"|"$/g, '') : '';
}

function ordinary(file, directory) {
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  return !stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile());
}

// Match the package's references/<member>/SKILL.md convention for merged names.
function mergedAliases(skillFile) {
  const refs = path.join(path.dirname(skillFile), 'references');
  let names = [];
  try {
    if (!ordinary(refs, true)) return [];
    names = fs.readdirSync(refs);
  } catch { return []; }
  return names.filter((d) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(d)) return false;
    try {
      return ordinary(path.join(refs, d), true) && ordinary(path.join(refs, d, 'SKILL.md'), false);
    } catch { return false; }
  }).sort();
}

// The installer builds both index views before publishing its new receipt.
// Standalone tools recheck the saved selection against the live registry.
function pluginEntries(root, providers) {
  if (!providers?.length && !fs.existsSync(path.join(root, 'plugins/installed_plugins_v2.json'))) return new Map();
  return require('./plugin-providers.cjs').activeProviders(root, providers);
}

// root 可显式指定：检索与每轮发现必须查询调用方绑定的客户端，不能落到默认一侧。
function collectSkills(root = Q, options = {}) {
  const entries = [];
  const names = new Set(), candidates = [], ambiguous = new Set();
  const bindings = roots ? (options.bindings === undefined ? roots.readBindings(root) : options.bindings ? roots.validateBindings(root, options.bindings) : null) : null;
  const sources = [['core', path.join(root, 'skills')], ['library', path.join(root, 'skills-library')]];
  for (const [tier, dir] of sources) {
    // Discovery must not read through a linked tier/skill/entry into unrelated
    // files. Ignore only the unsafe entry so ordinary local skills still route.
    const resolved = roots ? roots.resolveTier(root, path.basename(dir), bindings) : ordinary(dir, true) ? dir : null;
    if (!resolved || !fs.existsSync(resolved)) continue;
    for (const d of fs.readdirSync(dir)) {
      if (!ordinary(path.join(dir, d), true)) continue;
      const p = path.join(dir, d, 'SKILL.md');
      if (!ordinary(p, false)) continue;
      const key = d.toLowerCase();
      if (names.has(key)) { if (!bindings && !options.quarantineAmbiguous) throw new Error('两层技能重名，需核对真源后再建索引；重复项：' + d); ambiguous.add(key); }
      names.add(key);
      candidates.push({ name: d, tier, path: p.split(path.sep).join('/') });
    }
  }
  // Quarantine both ambiguous copies before reading either description. A
  // migrated library must not hide unrelated skills or silently select a tier.
  for (const item of candidates) if (!ambiguous.has(item.name.toLowerCase())) { if (roots && !roots.ordinaryWithin(root, item.path, false, bindings)) continue; const aliases = mergedAliases(item.path); entries.push({ ...item, description: desc(item.path, root, bindings), ...(aliases.length ? { aliases } : {}) }); }
  for (const [id, provider] of pluginEntries(root, options.pluginProviders)) {
    if (!id.startsWith('skill:')) continue;
    const name = id.slice(6);
    if (names.has(name.toLowerCase())) continue;
    const aliases = mergedAliases(provider.file);
    entries.push({ name, tier: 'plugin', plugin: provider.plugin, path: provider.file.split(path.sep).join('/'),
      description: desc(provider.file, root, bindings), ...(aliases.length ? { aliases } : {}) });
  }
  Object.defineProperty(entries, 'diagnostics', { value: [...ambiguous].sort().map(name => ({ code: 'AMBIGUOUS_SKILL_QUARANTINED', name })), enumerable: false });
  return entries.sort((a, b) => a.tier.localeCompare(b.tier) || a.name.localeCompare(b.name));
}

function catalogClue(description) {
  const text = (description || '').replace(/\s+/g, ' ').trim();
  const match = text.match(/(?:触发词|触发|triggers?)\s*[:：]\s*([^。；;\n]+)/i);
  if (match) return '触发：' + match[1].trim();
  return text.length > 120 ? text.slice(0, 117) + '…' : text;
}

function renderCatalog(entries, root = Q) {
  const groups = [
    ['常驻（core）', entries.filter((entry) => entry.tier === 'core')],
    ['按需（library）', entries.filter((entry) => entry.tier === 'library')],
  ];
  const plugins = entries.filter(entry => entry.tier === 'plugin');
  if (plugins.length) groups.push(['用户插件（plugin）', plugins]);
  const lines = [
    '# 技能目录',
    '',
    '> 由 `scripts/build-skills-index.cjs` 从 `skills/` 与 `skills-library/` 的 SKILL.md 生成；只读导航，不常驻注入。查询用 `skill-load.cjs`，增删技能后重建，`--check` 校验是否过期。',
    '',
    `core ${groups[0][1].length} / library ${groups[1][1].length}${plugins.length ? ' / plugin ' + plugins.length : ''}，合计 ${entries.length}。`,
    '',
  ];
  for (const [title, group] of groups) {
    lines.push(`## ${title}`, '');
    for (const entry of group) {
      const relative = path.relative(root, entry.path).split(path.sep).join('/');
      lines.push(`- \`${entry.name}\` — ${catalogClue(entry.description) || '（无 description）'}（\`${relative}\`）`);
    }
    lines.push('');
  }
  while (lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n') + '\n';
}

module.exports = { collectSkills, renderCatalog, pluginEntries, catalogPath: CATALOG };
if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') {
      console.log('用法：build-skills-index.cjs [--check]，默认一起重建索引和导航；--check 只检查 SKILLS.md 是否过期。');
      return;
    }
    if (args.length && (args.length !== 1 || args[0] !== '--check')) throw new Error('仅支持 --check 或 --help');
    const check = args[0] === '--check';
    const { fileSnapshot, replaceFiles } = require('./skill-metadata.cjs');
    const indexBefore = check ? null : fileSnapshot(OUT);
    const catalogBefore = check ? null : fileSnapshot(CATALOG);
    const entries = collectSkills();
    if (check) {
      let current = '';
      try { current = fs.readFileSync(CATALOG, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (current !== renderCatalog(entries)) {
        console.error('CATALOG_STALE: ' + CATALOG);
        process.exitCode = 1;
      } else {
        console.log('CATALOG_OK ' + CATALOG);
      }
    } else {
      // A linked or unbound tier scans empty. Publishing that over a populated
      // index would strand every route, so refuse instead of silently shrinking.
      let previousCount = 0;
      try { previousCount = JSON.parse(fs.readFileSync(OUT, 'utf8')).count || 0; } catch { previousCount = 0; }
      if (!entries.length && previousCount) {
        console.error('INDEX_EMPTY_REJECTED: 本次扫描 0 条，现有索引 ' + previousCount + ' 条（层级目录为链接或未绑定）；未写入，请先核对真实目录或用 --bind-library 登记');
        process.exitCode = 2;
        return;
      }
      const index = { generated_at: new Date().toISOString(), count: entries.length, entries, diagnostics: entries.diagnostics };
      replaceFiles([
        { file: OUT, bytes: JSON.stringify(index, null, 1), expected: indexBefore },
        { file: CATALOG, bytes: renderCatalog(entries), expected: catalogBefore },
      ]);
      console.log('index=' + entries.length + ' core=' + entries.filter((e) => e.tier === 'core').length + ' library=' + entries.filter((e) => e.tier === 'library').length);
      console.log(OUT);
      console.log(CATALOG);
    }
  } catch (error) {
    console.error('INDEX_ERROR: ' + error.message);
    process.exitCode = 2;
  }
}
