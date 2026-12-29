#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { dependenciesFor } = require('./package-dependencies.cjs');
const { archiveEntries, encodeTar, normalizeGzipHeader } = require('./archive-entries.cjs');
const { gzipSync } = require('zlib');

function memoryArchiveFor(root) {
  const name = 'qoder-memory-export-generic.tar.gz';
  const entries = new Map(archiveEntries(name, fs.readFileSync(path.join(root, name))).map(e => [e.name, e.data]));
  entries.set('scripts/import-memory.sh', Buffer.from('#!/bin/bash\nset -euo pipefail\nSCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"\nexec node "$SCRIPT_DIR/import-memory.cjs" "$@"\n'));
  for (const file of ['import-memory.cjs', 'archive-entries.cjs', 'client-root.js', 'capability-roots.cjs', 'continuity-store-lock.cjs', 'memory-risk.cjs', 'secret-patterns.cjs']) entries.set('scripts/' + file, fs.readFileSync(path.join(root, 'scripts', file)));
  return normalizeGzipHeader(gzipSync(encodeTar([...entries].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, data]) => ({ name, data }))), { level: 9 }));
}

const PUBLIC_PATHS = [
  '.gitattributes', '.gitignore', 'VERSION', 'README.md', 'LICENSE', 'CHANGELOG.md',
  'INDEX.md', 'README-安装说明.md', 'Qoder-AI编码通用规则.md', 'Qoder-个人规则生成提示词.md',
  'SKILLS-清单.md', 'catalog.json', 'skills-manifest.json', 'qoder-memory-export-generic.tar.gz',
  'install.cmd', 'edition.json', 'skills', 'scripts', 'commands', 'agents', 'hooks', 'mcp', 'plugins',
];
const PRIVATE_FILE = /(^|\/)(?:\.git|\.github|node_modules|logs?|backups|credentials(?:\.[^/]*)?|settings\.json|share-package\.json|capability-roots\.json|\.env(?:\.[^/]*)?|\.qoder-work-queue\.md|\.export-[^/]*|Thumbs\.db|desktop\.ini|\.DS_Store)(?:\/|$)|\.bak(?:[._-]|\d|$)|(?:~|\.tmp|\.swp|\.orig|\.log|\.pem|\.key)$/i;

function isPublicFile(rel) {
  return typeof rel === 'string' && !/[\\:\x00-\x1f]/.test(rel) &&
    !rel.split('/').some(p => !p || p === '.' || p === '..') &&
    PUBLIC_PATHS.includes(rel.split('/')[0]) && !PRIVATE_FILE.test(rel);
}

function hasSplitDesignAssets(version) {
  const [major, minor, patch] = version.replace(/^v/, '').split('.').map(Number);
  return major > 0 || minor > 2 || (minor === 2 && patch >= 9);
}

function isDesignAsset(file) {
  return file.startsWith('skills/design-taste-frontend/assets/');
}

function filesUnder(root, rel) {
  const result = [];
  for (const name of fs.readdirSync(path.join(root, rel)).sort()) {
    const next = rel + '/' + name;
    if (PRIVATE_FILE.test(next)) continue;
    const st = fs.lstatSync(path.join(root, next));
    if (st.isSymbolicLink()) throw new Error('不读取符号链接：' + next);
    if (st.isDirectory()) result.push(...filesUnder(root, next));
    else if (st.isFile()) result.push(next);
  }
  return result;
}

function scriptDirectoryFiles(root, rel) {
  const files = filesUnder(root, rel);
  for (const name of ['package.json', 'package-lock.json']) {
    if (!files.includes(rel + '/' + name)) throw new Error('目录脚本缺少 ' + name + '：' + rel);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, rel, 'package.json'), 'utf8'));
  const main = manifest.main || 'index.js';
  if (!/^[A-Za-z0-9_.-]+\.[cm]?js$/.test(main) || !files.includes(rel + '/' + main)) throw new Error('目录脚本入口无效：' + rel);
  return files;
}

function descriptionOf(file) {
  // 唯一解析真源；此前只取首行，多行 description 被静默截断
  // （实测 postgresql 系技能丢了续行 "PostgreSQL operations."）。
  return require('./skill-description.cjs').descriptionOfFile(file);
}

// Use the first bullet in each language as the short download-table entry.
function releaseHighlights(changelog, version) {
  const sections = changelog.split(/^## /m);
  const release = sections.find(section => section.startsWith('[' + version + ']')) || '';
  const headings = release.split(/^### /m);
  function firstBullet(title, fallback) {
    const section = headings.find(text => text.startsWith(title + '\n'));
    const bullet = section?.match(/^[-*][ \t]+(.+)$/m);
    return bullet ? bullet[1].trim().replace(/(?<!\\)\|/g, '\\|') : fallback;
  }
  return [firstBullet('English Summary', 'See release notes'), firstBullet('中文摘要', '详见发布说明')];
}

function metadataFor(root, options = {}) {
  const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const previous = readJson('catalog.json');
  const previousManifest = readJson('skills-manifest.json');
  if (![1, 'qoder-share-catalog/1'].includes(previous.schema) || !Array.isArray(previous.entries)) {
    throw new Error('catalog schema 或 entries 无效');
  }
  const versionLines = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim().split(/\r?\n/);
  const originalVersion = versionLines[0].replace(/^v/, '');
  const version = String(options.version || originalVersion).replace(/^v/, '');
  const date = options.date || (version === originalVersion ? versionLines[1] : new Date().toISOString().slice(0, 10));
  const name = options.name || previous.package?.name || previousManifest.package_name;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('版本必须为 x.y.z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('VERSION 第二行需要有效日期');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name || '')) throw new Error('包名不能为空或包含空格');
  const oldEntries = new Map(previous.entries.map(e => [e.id, e]));
  const oldSkills = new Map((previousManifest.skills || []).map(s => [s.name, s]));
  const skills = [];
  const entries = [];
  for (const skill of fs.readdirSync(path.join(root, 'skills')).sort()) {
    const dir = path.join(root, 'skills', skill);
    if (PRIVATE_FILE.test('skills/' + skill)) continue;
    if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('技能不能是符号链接：' + skill);
    if (!fs.statSync(dir).isDirectory() || !fs.existsSync(path.join(dir, 'SKILL.md'))) throw new Error('技能缺少 SKILL.md：' + skill);
    const old = oldEntries.get('skill:' + skill) || {};
    const tier = oldSkills.get(skill)?.tier || old.tier || 'library';
    if (!['core', 'library'].includes(tier)) throw new Error('技能层级无效：' + skill);
    const files = filesUnder(root, 'skills/' + skill).filter(file => !isDesignAsset(file));
    // 只从安全扫描得到的随包正文重建别名，不继承旧 catalog 或把普通参考目录当成员。
    const prefix = 'skills/' + skill + '/references/';
    const aliases = files.filter(file => file.startsWith(prefix) && /^[a-z0-9][a-z0-9-]*\/SKILL\.md$/.test(file.slice(prefix.length)))
      .map(file => file.slice(prefix.length).split('/')[0]).sort();
    skills.push({ ...oldSkills.get(skill), name: skill, tier, files: files.length,
      ...(skill === 'design-taste-frontend' ? { optionalAssets: 'design-assets' } : {}) });
    entries.push({ ...old, id: 'skill:' + skill, category: 'skill', name: skill, status: 'shipped', tier, aliases,
      description: descriptionOf(path.join(dir, 'SKILL.md')), source: 'skills/' + skill, install: { mode: 'copy-skill', tier } });
  }
  for (const [category, dir] of Object.entries({ script: 'scripts', command: 'commands', agent: 'agents' })) {
    const sources = category === 'script'
      ? fs.readdirSync(path.join(root, dir)).sort().map(name => dir + '/' + name).filter(file => !PRIVATE_FILE.test(file))
      : filesUnder(root, dir);
    for (const file of sources) {
      if (path.posix.dirname(file) !== dir) throw new Error('目录条目只支持直接文件：' + file);
      const stat = fs.lstatSync(path.join(root, file));
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error('无效目录条目：' + file);
      if (stat.isDirectory()) scriptDirectoryFiles(root, file);
      if (category !== 'script' && !file.endsWith('.md')) throw new Error('命令和 agent 必须为 Markdown：' + file);
      const name = category === 'script' ? path.posix.basename(file) : path.posix.basename(file, '.md');
      const id = category + ':' + name;
      entries.push({ ...oldEntries.get(id), id, category, name, status: 'shipped', source: file, install: { mode: stat.isDirectory() ? 'copy-directory' : 'copy-file' } });
    }
  }
  for (const entry of entries) entry.dependencies = dependenciesFor(root, entry);
  const ids = new Set(entries.map(e => e.id));
  for (const entry of entries) for (const id of entry.dependencies) if (!ids.has(id)) throw new Error('缺少依赖条目：' + id);
  for (const entry of previous.entries) {
    if (entry.status !== 'shipped' && !ids.has(entry.id)) {
      entries.push(entry);
      ids.add(entry.id);
    }
  }
  const counts = entries.reduce((result, entry) => { result[entry.category] = (result[entry.category] || 0) + 1; return result; }, {});
  for (const category of ['skill', 'script', 'command', 'agent']) counts[category] ||= 0;
  const statusLegend = {
    shipped: '随包可直接安装',
    external: '仅提供官方安装方式，不在包内',
    template: '提供合并说明，不直接安装',
  };
  const catalog = {
    ...previous,
    schema: 1,
    package: { name, version },
    generated: date,
    usage: 'node ~/.qoder/scripts/pkg-catalog.cjs register <包目录> → search "<关键词>" → install <id> [--apply]',
    statusLegend,
    counts,
    entries,
  };
  const manifest = { ...previousManifest, package_name: name, version, generated: date, skills };
  const index = [
    `# ${name} - ${version}`, '', '## 分享包索引（按需加装）', '',
    `共 ${entries.length} 条（全部为 \`shipped\`，可直接安装）：` + Object.entries(counts).map(([kind, count]) => `${kind}=${count}`).join(' / '), '',
    '- 状态：`shipped` 随包可直接装；`external` 只给官方安装方式；`template` 给合并说明。`external` / `template` 仅在收录非随包条目时出现，当前计数为 0。',
    '- 检索结果会标「本地未发现 / 与包内一致 / 内容与包内不同」；出现 `NEXT_ACTION` 时必须先询问用户是否安装/更新，未获明确选择不得写盘。',
    '- 机器可读版：`catalog.json`。文件存在不代表已安装或已装载。',
    '- `design-taste-frontend` 的规则与脚本随核心包提供；`assets/` 由同版本可选 `*-design-assets.zip` 提供，补装步骤见 `README-安装说明.md`。v0.2.8 及以前的已发布包未拆分素材。', '',
    '```bash', 'node scripts/pkg-catalog.cjs register <分享包目录>',
    'node scripts/pkg-catalog.cjs search "<关键词>"',
    'node scripts/pkg-catalog.cjs install <id>',
    'node scripts/pkg-catalog.cjs install <id> --apply',
    'node scripts/pkg-catalog.cjs drift', '```', '',
  ].join('\n');
  const core = entries.filter(e => e.category === 'skill' && e.tier === 'core');
  const skillEntries = entries.filter(e => e.category === 'skill');
  const coreChars = core.reduce((n, e) => n + e.description.length, 0);
  const totalChars = skillEntries.reduce((n, e) => n + e.description.length, 0);
  const percentage = (coreChars * 100 / totalChars).toFixed(1);
  const fmt = n => n.toLocaleString('en-US');
  const readDoc = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
  let readme = readDoc('README.md').replace(/version-\d+\.\d+\.\d+-/g, 'version-' + version + '-');
  for (const [label, count] of Object.entries({ Skills: counts.skill, 技能: counts.skill, Scripts: counts.script, 脚本: counts.script, Commands: counts.command, 命令: counts.command, 'Sub-agents': counts.agent, 子智能体: counts.agent, 'Catalog entries': entries.length, 目录条目: entries.length })) {
    readme = readme.replace(new RegExp('(\\| ' + label + ' \\| )\\d+( \\|)', 'g'), (_, before, after) => before + count + after);
  }
  readme = readme.replace(/\d+ core skill descriptions total [\d,]+ characters/g, `${core.length} core skill descriptions total ${fmt(coreChars)} characters`)
    .replace(/all \d+ skill descriptions total [\d,]+ characters/g, `all ${skills.length} skill descriptions total ${fmt(totalChars)} characters`)
    .replace(/\d+ 个常驻技能的描述共 [\d,]+ 字符/g, `${core.length} 个常驻技能的描述共 ${fmt(coreChars)} 字符`)
    .replace(/\d+ 个技能的描述共 [\d,]+ 字符/g, `${skills.length} 个技能的描述共 ${fmt(totalChars)} 字符`)
    .replace(/(The core descriptions are |常驻描述占全部技能描述文本的 )\d+\.\d+%/g, (_, label) => label + percentage + '%')
    .replace(/catalog generated on \d{4}-\d{2}-\d{2}/g, 'catalog generated on ' + date)
    .replace(/截至 \d{4}-\d{2}-\d{2} 生成的目录/g, '截至 ' + date + ' 生成的目录');
  if (version !== originalVersion && !readme.includes('| ' + version + ' |')) {
    const highlights = releaseHighlights(readDoc('CHANGELOG.md'), version);
    const editions = fs.existsSync(path.join(root, 'plugins/rules-edition.cjs'));
    let row = 0;
    readme = readme.split('\n').flatMap(line => {
      if (!line.startsWith('| ' + originalVersion + ' |')) return [line];
      const summary = highlights[row++];
      const url = 'https://github.com/liushikuan63/Qoder-Optimization/releases/';
      const archive = url + 'download/v' + version + '/' + name + '-' + version;
      const rules = editions ? ' · [' + (row === 1 ? 'rules' : '规则版') + '](' + archive + '-rules.zip)' : '';
      return ['| ' + version + ' | ' + date + ' | ' + summary + ' | [zip](' + archive + '.zip)' + rules + ' · [notes](' + url + 'tag/v' + version + ') |', line];
    }).join('\n');
  }
  const offlineUrl = 'https://github.com/liushikuan63/Qoder-Optimization/releases/download/v' + version + '/' + name + '-' + version + '-offline.zip';
  readme = readme.replace(/\n<!-- offline-bundle:start -->[\s\S]*?<!-- offline-bundle:end -->\n?/g, '').trimEnd() + '\n\n<!-- offline-bundle:start -->\n### Optional offline bundle / 可选离线附件\n\nThe core ZIP excludes MCP offline binaries. Download the [offline bundle](' + offlineUrl + ') only when needed; verify its separate .sha256 and extract both ZIPs into the same directory. Links become available when that version is published.\n\n核心包不含 MCP 离线二进制；需要时单独下载离线附件，核对各自的 .sha256 后解压到同一目录。无需离线组件时只取核心包；链接仅在对应版本发布后可用。\n<!-- offline-bundle:end -->\n';
  const designName = name + '-' + version + '-design-assets.zip';
  const designDownload = hasSplitDesignAssets(version)
    ? '[design assets](https://github.com/liushikuan63/Qoder-Optimization/releases/download/v' + version + '/' + designName + ')'
    : '`Qoder-Optimization-<version>-design-assets.zip` (next split release; not available for v0.2.8 or earlier)';
  readme = readme.replace(/\n<!-- design-assets:start -->[\s\S]*?<!-- design-assets:end -->\n?/g, '').trimEnd() + '\n\n<!-- design-assets:start -->\n### Optional frontend design assets / 可选前端设计素材\n\nSplit builds keep the design skill rules, references and scripts in the core ZIP; photos, icons, demos, system.css, system.js and starter.html are in ' + designDownload + '. Verify its separate .sha256, then extract it beside the same-version core ZIP so both merge into one package directory. Install the skill from that merged directory. Without this attachment, use the design guidance only, not bundled templates or asset-copying commands.\n\n拆包版本另行提供素材附件；v0.2.8 及以前的已发布核心包仍内置素材，没有独立素材附件。拆包版本需要素材时，下载同版本 `*-design-assets.zip` 及 `.sha256`，校验后与核心包解压到同一父目录，合并到 `skills/design-taste-frontend/assets/`，再按安装说明安装或补装。只需规则时不必下载；源码仓库仍保留完整素材。\n<!-- design-assets:end -->\n';
  let install = readDoc('README-安装说明.md').replace(/^# Qoder-Optimization[^\n]*/, '# Qoder-Optimization-' + version + ' 安装说明');
  install = install.replace(/^包内实物：.*$/m, `包内实物：${skills.length} 个技能（${core.length} 常驻 + ${skills.length - core.length} 按需）；常驻描述 ${coreChars} 字符，全部技能描述 ${totalChars} 字符，占比 ${percentage}%。按 catalog 计算，不是接收者的已安装数量；${core.length} 只是默认起点，常驻数量由使用者按习惯在安装时与使用中决定。`);
  const oldList = readDoc('SKILLS-清单.md');
  const exclusion = oldList.indexOf('## 明确不随包');
  const skillRows = skillEntries.map(entry => {
    const aliases = entry.aliases.length ? '；合并入口：' + entry.aliases.map(alias => '`' + alias + '`').join('、') : '';
    return '- `' + entry.name + '`（' + (entry.tier === 'core' ? '常驻' : '按需') + '）—— ' + entry.description + aliases;
  });
  const skillList = [`# ${name} - ${version} 技能清单`, '', `共 ${skills.length} 个源码随包技能：常驻 ${core.length} / 按需 ${skills.length - core.length}。机器可读版见 skills-manifest.json 与 catalog.json。`, '', '完整版默认全量更新（`--skills-scope all`）。选中的领域由插件提供，规则依赖随工作流安装。未选领域保留已有本地技能。只装基础能力和明确选择的条目时用 `--skills-scope base`。更新保留已有层级。', '', '- `design-taste-frontend` 的完整建站素材由同版本可选 `*-design-assets.zip` 提供；核心包保留规则、参考与脚本，安装与补装见 `README-安装说明.md`。v0.2.8 及以前的已发布包未拆分素材。', '', '## 源码随包', '', ...skillRows, '', exclusion >= 0 ? oldList.slice(exclusion).trimEnd() : '', ''].join('\n');
  return { catalog, manifest, files: {
    VERSION: `v${version}\n${date}\n`,
    'README.md': readme,
    'README-安装说明.md': install,
    'SKILLS-清单.md': skillList,
    'Qoder-AI编码通用规则.md': readDoc('Qoder-AI编码通用规则.md').replace(/^# Qoder-Optimization[^\n]*/, '# Qoder-Optimization - ' + version).replace(/^> 版本：.*$/m, '> 版本：' + version + '；制作日期：' + date + '。版本、计数与目录由公开包元数据同步；是否已发布以对应 Release 为准。').replace(/^> (?:制作端家用机实际装.*|包内技能 .*)$/m, '> 包内技能 ' + skills.length + ' 个（' + core.length + ' 常驻 + ' + (skills.length - core.length) + ' 按需），不等于接收者已安装数量；常驻数量由使用者按习惯在安装时与使用中决定。'),
    'Qoder-个人规则生成提示词.md': readDoc('Qoder-个人规则生成提示词.md').replace(/配套包：Qoder-Optimization-\d+\.\d+\.\d+（\d{4}-\d{2}-\d{2}）/, '配套包：Qoder-Optimization-' + version + '（' + date + '）'),
    'catalog.json': JSON.stringify(catalog, null, 1) + '\n',
    'skills-manifest.json': JSON.stringify(manifest, null, 1) + '\n',
    'INDEX.md': index,
    'qoder-memory-export-generic.tar.gz': memoryArchiveFor(root),
  } };
}

function main(argv) {
  const args = [...argv];
  const rootArg = args.shift();
  if (!rootArg || rootArg.startsWith('--')) throw new Error('用法：pack-share-extras.cjs <公开仓库或包目录> [--version x.y.z] [--date YYYY-MM-DD] [--apply|--check]');
  const options = {};
  let apply = false;
  let check = false;
  while (args.length) {
    const arg = args.shift();
    if (arg === '--apply') apply = true;
    else if (arg === '--check') check = true;
    else if (['--version', '--date', '--name'].includes(arg) && args[0] && !args[0].startsWith('--')) options[arg.slice(2)] = args.shift();
    else throw new Error('未知或缺值参数：' + arg);
  }
  if (apply && check) throw new Error('--apply 与 --check 不能混用');
  const root = path.resolve(rootArg);
  const generated = metadataFor(root, options);
  const changed = Object.entries(generated.files).filter(([file, text]) => !fs.existsSync(path.join(root, file)) || !fs.readFileSync(path.join(root, file)).equals(Buffer.from(text)));
  console.log(`公开目录：${root}；不读取 HOME，不复制或删除本机载体`);
  for (const [file] of changed) console.log(`${apply ? 'WRITE' : 'DIFF'} ${file}`);
  if (apply) for (const [file, text] of changed) fs.writeFileSync(path.join(root, file), text);
  console.log(`${apply ? 'APPLIED' : check ? 'CHECK' : 'DRY-RUN'} entries=${generated.catalog.entries.length} changed=${changed.length}`);
  return check && changed.length ? 1 : 0;
}

module.exports = { PUBLIC_PATHS, PRIVATE_FILE, isPublicFile, isDesignAsset, hasSplitDesignAssets, filesUnder, scriptDirectoryFiles, descriptionOf, metadataFor };
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error('PACKAGE_ERROR: ' + error.message); process.exitCode = 2; }
}
