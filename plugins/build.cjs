#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { filesUnder, isDesignAsset, isPublicFile } = require('../scripts/pack-share-extras.cjs');
const { parseDescription } = require('../scripts/skill-description.cjs');
const { zipContents } = require('../scripts/pack-folder.js');

const root = path.resolve(__dirname, '..');
const market = 'qoder-optimization';
const author = { name: 'Qoder-Optimization' };
const categories = ['skill', 'command', 'agent'];
const json = value => JSON.stringify(value, null, 2) + '\n';

function source(file, directory = false, base = root) {
  if (!isPublicFile(file)) throw new Error('非公开路径：' + file);
  const full = path.join(base, file);
  const stat = fs.lstatSync(full);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error('需要普通文件或目录：' + file);
  return full;
}

function read(file, base = root) {
  return fs.readFileSync(source(file, false, base), 'utf8');
}

function write(dir, file, data) {
  const target = path.join(dir, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data, { flag: 'wx' });
}

// Every entry point has one owner. Each plugin gets its own script dependencies.
function plan(catalog, domains) {
  const entries = new Map();
  for (const entry of catalog.entries) {
    if (entry.status !== 'shipped') continue;
    if (entry.id !== entry.category + ':' + entry.name || entries.has(entry.id)) {
      throw new Error('catalog 条目无效或重复：' + entry.id);
    }
    entries.set(entry.id, entry);
  }
  const owners = new Map();
  const names = new Set();
  const plugins = [];
  for (const group of [...domains.plugins, domains.installer]) {
    const installer = group === domains.installer;
    const name = installer ? '主安装器' : group.name;
    if (!installer && (!/^qo-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || !group.description?.trim() || names.has(name))) {
      throw new Error('插件名或说明无效，或名称重复：' + name);
    }
    names.add(name);
    const components = [];
    const skills = [...group.skills];
    for (const skill of group.optionalSkills || []) {
      if (entries.has('skill:' + skill)) skills.push(skill);
    }
    for (const category of categories) {
      const members = category === 'skill' ? skills : group[category + 's'] || [];
      for (const member of members) {
        const id = category + ':' + member;
        if (!/^[a-z0-9][a-z0-9-]*$/.test(member) || !entries.has(id)) throw new Error(name + ' 缺少组件：' + id);
        if (owners.has(id)) throw new Error('重复归属：' + id + ' / ' + owners.get(id) + ' / ' + name);
        owners.set(id, name);
        components.push(entries.get(id));
      }
    }
    if (installer) continue;
    if (!skills.length) throw new Error('插件缺少技能：' + name);
    const scripts = new Set((group.scripts || []).map(file => 'script:' + file));
    function includeDependencies(entry) {
      for (const id of entry.dependencies || []) {
        if (id.startsWith('script:')) scripts.add(id);
        else if (owners.get(id) !== name) throw new Error(entry.id + ' 需要同包组件：' + id);
      }
    }
    for (const entry of components) includeDependencies(entry);
    // Set iteration includes transitive dependencies and terminates on cycles.
    for (const id of scripts) {
      const entry = entries.get(id);
      if (!entry || !/^script:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(id)) throw new Error(name + ' 缺少脚本：' + id);
      includeDependencies(entry);
      components.push(entry);
    }
    plugins.push({ ...group, skills, components });
  }
  for (const entry of entries.values()) {
    if (categories.includes(entry.category) && !owners.has(entry.id)) throw new Error('未分配组件：' + entry.id);
  }
  return plugins;
}

// Keep the scenario, sample prompt and evidence link in sync with the source guide.
function attachExamples(plugins, base) {
  const remaining = new Map(plugins.map(plugin => [plugin.name, plugin]));
  const guide = read('plugins/README-plugins.md', base).replaceAll('\r\n', '\n');
  for (const section of guide.split(/^#{2,3} /m)) {
    const heading = section.match(/^(qo-[a-z0-9-]+) · (.+)\n/);
    if (!heading) continue;
    const [, name, title] = heading;
    const plugin = remaining.get(name);
    if (!plugin) throw new Error('选装指南中插件重复或未知：' + name);
    const body = section.slice(heading[0].length).trim();
    if (!/^> .+/m.test(body)) throw new Error('缺少使用示例：' + name);
    plugin.example = { title, body: body.replaceAll('](../skills/', '](skills/') };
    remaining.delete(name);
  }
  if (remaining.size) throw new Error('选装指南缺少插件：' + [...remaining.keys()].join(', '));
}

function loadPlan(base = root) {
  source('plugins', true, base);
  const domains = JSON.parse(read('plugins/domains.json', base));
  const catalog = JSON.parse(read('catalog.json', base));
  const manifest = JSON.parse(read('skills-manifest.json', base));
  const version = read('VERSION', base).split(/\r?\n/)[0].replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || catalog.package.version !== version || manifest.version !== version) {
    throw new Error('VERSION、catalog 与技能清单版本不一致');
  }
  const counts = new Map(manifest.skills.map(skill => [skill.name, skill.files]));
  const plugins = plan(catalog, domains);
  for (const plugin of plugins) {
    plugin.version ??= version;
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(plugin.version)) {
      throw new Error('插件版本需要 X.Y.Z：' + plugin.name);
    }
  }
  attachExamples(plugins, base);
  return { version, counts, plugins, base };
}

function qualifyCommands(text, plugin) {
  return text.replace(/\/(clarify|grill-me)\b/g, (_, command) => '/' + plugin.name + ':' + command);
}

function validateEntry(name, file, text) {
  const metadata = text.split(/\r?\n---[ \t]*\r?$/m, 1)[0];
  const declared = metadata.match(/^name:[ \t]*(["']?)([a-z0-9-]+)\1[ \t]*\r?$/m)?.[2];
  if (declared !== name || !parseDescription(text).trim()) throw new Error('入口元数据无效：' + file);
}

function componentText(entry, text, plugin) {
  const { name } = entry;
  validateEntry(name, entry.source, text);
  if (entry.category === 'command') {
    const line = /^先从本命令实际安装位置确定 .*<CLIENT_ROOT>.*$/m;
    if (!line.test(text)) throw new Error('请核对命令的客户端路径：' + entry.source);
    const extra = name === 'grill-me' ? '，并读取 ./clarify.md 的「grill 模式」' : '';
    const command = qualifyCommands(text, plugin);
    return command.replace(line, '从本命令文件所在目录读取 ../references/clarification.md' + extra + '，按其中的分级澄清流程执行。');
  }
  if (entry.category === 'agent') {
    // Qualify only the skills list, never the adjacent mcpServers list.
    return text.replace(/^skills:\r?\n(?: +-[^\r\n]+\r?\n)+/m, block =>
      block.replace(/^( +- )([a-z0-9-]+)$/gm, (_, prefix, skill) => {
        if (!plugin.skills.includes(skill)) throw new Error(entry.id + ' 缺少技能：' + skill);
        return prefix + plugin.name + ':' + skill;
      }));
  }
  let body = text;
  if (name === 'excel-export') {
    body = body.replace(/^python3 -m venv .*\r?\n.*pip install xlsxwriter$/m, 'python -m pip install xlsxwriter')
      .replace('No credentials required.', 'Use the same Python 3 environment for setup and export.')
      .replaceAll('~/.openclaw/workspace/.venv_excel/bin/python skills/excel-export/scripts/build_xlsx.py',
        'python "<插件根>/skills/excel-export/scripts/build_xlsx.py"')
      .replace(/^Default export directory: .*$/m, 'Specify both input and output paths.')
      .replaceAll('~/.openclaw/workspace/exports/excel/', './').replaceAll('~/.openclaw/workspace/exports/', './');
  }
  if (name === 'office-docs') {
    body = body.replace(/^用 Node 读写 xlsx .*$/m, '使用 Node 读写 xlsx 和 docx。')
      .replace(/^有 Python 且装了.*$/m, '')
      .replace(/^npm i exceljs .*$/m, 'npm ci --ignore-scripts')
      .replace(/^\*\*必须带 .*$/m, '依赖按技能目录的 package-lock.json 安装。');
  }
  if (name === 'encrypted-office-visual-inspection') {
    body = body.replace("Join-Path $HOME '.qoder/skills-library/" + name + "/scripts/fixture-selftest.ps1'",
      "'<插件根>/" + entry.source + "/scripts/fixture-selftest.ps1'");
  }
  if (name === 'safe-text-editing') {
    body = body.replace(/^- \*\*本类问题已有门禁\*\*：.*win-path-guard\.js.*$/m,
      '- 使用主安装器配置了 win-path-guard.js 时，按其提示改写命令。');
  }
  return body;
}

function skillMarkdown(entry, file, plugin, base) {
  const main = file === entry.source + '/SKILL.md';
  let text = read(file, base);
  let note = '';
  if (main) text = componentText(entry, text, plugin);
  if (entry.name === 'impeccable' && text.includes('.qoder/skills/impeccable/')) {
    // The launcher lives inside this plugin. Do not pre-approve a project-local
    // copy or replace it with a wildcard permission for arbitrary locations.
    text = text.replace(/^  - Bash\(\.qoder\/skills\/impeccable\/scripts\/impeccable \*\)\r?\n/m, '')
      .replace(', and `.qoder/skills/impeccable/scripts` is the fallback only when the runtime reports no base directory', '')
      .replaceAll('.qoder/skills/impeccable/', '<skill-base-dir>/');
    note = 'Qoder plugin adaptation: resolve `<skill-base-dir>` to the installed Impeccable SKILL.md directory and quote the full launcher path.\n\n';
  }
  // Merged skills still use their old install names in nested examples.
  // Resolve only packaged tools, leaving user configuration and logs alone.
  text = text.replace(/(?:~|\$HOME)\/\.qoder(?:-cn)?\/skills(?:-library)?\/([a-z0-9-]+)(?=\/|\s|$)/g, (match, skill) => {
    if (skill === entry.name) return '<插件根>/' + entry.source;
    if (entry.aliases?.includes(skill)) return '<插件根>/' + entry.source + '/references/' + skill;
    return match;
  }).replace(/(?:~\/\.qoder|<当前已绑定客户端绝对路径>)\/scripts\/([a-z0-9_.-]+)/g, (match, script) => {
    if (!plugin.components.some(item => item.id === 'script:' + script)) return match;
    return '<插件根>/scripts/' + script;
  }).replace(/^node scripts\/readiness-report-check\.cjs/gm, 'node <插件根>/scripts/readiness-report-check.cjs');
  if (file.endsWith('/vibe-coding-workflow/SKILL.md')) {
    text = text.replace(/用 `node ~\/\.qoder\/scripts\/skill-load\.cjs "vibecoding"` 命中主技能后读本页/, '从主技能目录读取本页')
      .replace(/按 `skills-router` 的项目约定入口（先 `node .*?skill-load\.cjs .*?` 命中后读）/, '按当前项目约定');
  }
  if (file.endsWith('/references/adaptive-verification.md')) {
    text = text.replace(/^公开调用约定见本文件.*$/m, '在 <插件根> 运行以下示例，输入和输出文件使用绝对路径。')
      .replace(/^- `UserPromptSubmit` 的 .*$/m, '- 自动触发由主安装器的 Hook 提供，单独使用本插件时可按需手动选档。');
  }
  if (text.includes('<插件根>')) {
    note += '路径约定：<插件根> 指包含 .qoder-plugin/plugin.json 的本插件目录，执行前替换为实际绝对路径并用引号包住完整路径。\n\n';
  }
  if (!note) return text;
  return text.startsWith('---') ? text.replace(/\r?\n---\r?\n/, '\n---\n\n' + note) : note + text;
}

function clarification(plugin, base) {
  const rules = read('Qoder-AI编码通用规则.md', base);
  const section = rules.match(/^## 分级澄清与提示词优化\r?\n[\s\S]*?(?=^<!-- qoder-package-workflow:start -->)/m)?.[0];
  if (!section?.includes('C 档可升级为 grill') || !section.includes('### 行为对照案例')) throw new Error('缺少澄清规则章节');
  // The main installer owns the prompt hook and its binding check.
  const lines = section.split(/\r?\n/).filter(line => !/scripts\/(ambiguity-core\.cjs|clarify-contract\.test\.js)/.test(line));
  return qualifyCommands(lines.join('\n').trimEnd(), plugin) + '\n';
}

function validateDesignAssets(files) {
  for (const asset of ['LICENSE.txt', 'starter.html', 'system.css', 'system.js', 'ui/index.json']) {
    if (!files.has('skills/design-taste-frontend/assets/' + asset)) throw new Error('请先合并同版本 design-assets 附件，缺少 ' + asset);
  }
}

function copyComponent(add, entry, plugin, options) {
  const { name, category, source: file } = entry;
  const markdown = category === 'command' || category === 'agent';
  const folder = category + 's';
  if (file !== folder + '/' + name + (markdown ? '.md' : '')) throw new Error('来源与组件不符：' + entry.id);
  const base = options.base || root;
  source(folder, true, base);
  if (category === 'script') return add(file, fs.readFileSync(source(file, false, base)));
  if (markdown) return add(file, componentText(entry, read(file, base), plugin));
  source(file, true, base);
  const files = filesUnder(base, file);
  const core = files.filter(item => !isDesignAsset(item));
  const main = file + '/SKILL.md';
  if (!core.includes(main) || core.length !== options.counts.get(name)) throw new Error('技能文件与清单不符：' + name);
  if (name === 'design-taste-frontend' && options.assets) {
    // Reuse only the optional files from a verified previous package. The
    // skill itself, scripts and generated references always come from base.
    const assetBase = options.assetsBase || base;
    const assets = options.assetsBase ? filesUnder(assetBase, file + '/assets') : files.filter(isDesignAsset);
    validateDesignAssets(new Set(assets));
    for (const item of assets) add(item, fs.readFileSync(source(item, false, assetBase)));
  }
  for (const item of core) {
    const data = item.endsWith('.md') ? skillMarkdown(entry, item, plugin, base) : fs.readFileSync(source(item, false, base));
    add(item, data);
  }
}

// The installer compares the actual plugin payload, including rewritten paths,
// without creating files during a dry run. Both distribution formats use it too.
function payload(plugin, options) {
  const files = new Map();
  const add = (file, data) => {
    if (files.has(file)) throw new Error('插件内容重复：' + file);
    files.set(file, Buffer.from(data));
  };
  const { name, description, commands } = plugin;
  const manifest = { name, version: plugin.version, description, author, skills: './skills/' };
  if (commands?.length) manifest.commands = './commands/';
  // Use default agents/ discovery. CLI 1.1.65 rejects a directory here,
  // while the ZIP validator rejects an array of individual Markdown files.
  for (const entry of plugin.components) copyComponent(add, entry, plugin, options);
  if (commands?.includes('clarify')) add('references/clarification.md', clarification(plugin, options.base));
  add('.qoder-plugin/plugin.json', json(manifest));
  add('LICENSE', read('LICENSE', options.base));
  const lines = ['# ' + name + ' ' + plugin.version, description,
    '## ' + plugin.example.title, plugin.example.body,
    '## 使用方法', '收到 `' + name + '.zip` 时，解压到独立目录，在目标项目中执行下面的命令。路径换成这份 README 所在的目录。',
    '    qodercli plugin install --scope local "<插件目录的绝对路径>"\n    qodercli skills list',
    '如果已登记 qoder-optimization 市场，也可以按名称安装。两种方式选一种。',
    '    qodercli plugin install --scope local ' + name + '@' + market];
  if (name === 'qo-design' && options.assets) lines.push('本次构建包含 design-assets。');
  else if (plugin.note) lines.push(plugin.note);
  const labels = { skill: '技能', command: '命令', agent: '子智能体', script: '随包脚本' };
  for (const category of [...categories, 'script']) {
    const members = plugin.components.filter(entry => entry.category === category);
    if (members.length) {
      const links = members.map(entry => {
        const target = category === 'skill' ? entry.source + '/SKILL.md' : entry.source;
        return '- [' + entry.name + '](' + target + ')';
      });
      lines.push('## ' + labels[category], links.join('\n'));
    }
  }
  add('README.md', lines.join('\n\n') + '\n');
  return files;
}

function buildPlugin(dir, plugin, options) {
  const { name, description } = plugin;
  for (const [file, data] of payload(plugin, options)) write(dir, file, data);
  return { name, description, version: plugin.version, source: './plugins/' + name };
}

function marketGuide({ version, plugins }) {
  const example = plugins[0].name + '@' + market;
  const lines = ['# Qoder-Optimization ' + version,
    '解压后保留整个目录，包括 .qoder-plugin。在目标项目目录执行下面的命令，把路径换成这份 README 所在的目录。',
    '    qodercli plugin marketplace add --scope local "<市场目录的绝对路径>"\n    qodercli plugin list --available',
    '## 从手头的问题开始',
    '我会先挑最近反复碰到的那个问题，拿手上的项目试一次。点开标题可以查看完整组件和所需环境。标有「手记」的段落来自随包记录，其余为示例。',
    '每个插件可独立安装。已用主安装器安装同名技能时，先核对现有列表，避免重复加载。'];
  for (const plugin of plugins) {
    const dir = 'plugins/' + plugin.name + '/';
    lines.push('### [' + plugin.name + ' · ' + plugin.example.title + '](' + dir + 'README.md)', plugin.description,
      plugin.example.body.replaceAll('](skills/', '](' + dir + 'skills/'),
      '    qodercli plugin install --scope local ' + plugin.name + '@' + market);
  }
  lines.push('## 查看、更新和卸载', '    qodercli plugin list\n    qodercli skills list\n    qodercli agents list',
    '更新时在原登记路径放置新版市场的完整内容，再刷新市场和指定插件。下面以 ' + plugins[0].name + ' 为例。',
    '    qodercli plugin marketplace update ' + market + '\n    qodercli plugin update --scope local ' + example,
    '单独卸载并保留数据', '    qodercli plugin uninstall --scope local --keep-data ' + plugins[0].name);
  return lines.join('\n\n') + '\n';
}

function build(output, options) {
  const out = path.resolve(output);
  if (fs.existsSync(out)) throw new Error('输出目录已存在，请指定新目录：' + out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const stage = fs.mkdtempSync(path.join(path.dirname(out), '.qo-build-'));
  try {
    const marketplace = path.join(stage, 'marketplace');
    const index = { name: market, owner: author, plugins: [] };
    const checksums = [];
    function archive(dir, file) {
      const bytes = zipContents(dir);
      write(stage, file, bytes);
      checksums.push(crypto.createHash('sha256').update(bytes).digest('hex') + '  ' + file);
    }
    for (const plugin of options.plugins) {
      const dir = path.join(marketplace, 'plugins', plugin.name);
      index.plugins.push(buildPlugin(dir, plugin, options));
      archive(dir, 'zips/' + plugin.name + '.zip');
    }
    write(marketplace, '.qoder-plugin/marketplace.json', json(index));
    write(marketplace, 'LICENSE', read('LICENSE'));
    write(marketplace, 'README.md', marketGuide(options));
    archive(marketplace, market + '-plugins-' + options.version + '.zip');
    write(stage, 'SHA256SUMS', checksums.join('\n') + '\n');
    fs.renameSync(stage, out);
  } catch (error) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

function main(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    list: { type: 'boolean' }, out: { type: 'string' }, 'with-design-assets': { type: 'boolean' },
  } });
  const options = loadPlan();
  const requested = new Set(positionals);
  if (requested.size) {
    options.plugins = options.plugins.filter(plugin => requested.has(plugin.name));
    for (const plugin of options.plugins) requested.delete(plugin.name);
    if (requested.size) throw new Error('未知插件：' + [...requested].join(', '));
  }
  options.assets = values['with-design-assets'];
  if (options.assets && !options.plugins.some(plugin => plugin.name === 'qo-design')) throw new Error('素材需要选择 qo-design');
  if (args.length === 0 || values.list) {
    if (values.out !== undefined || options.assets) throw new Error('--list 仅列出组件');
    for (const plugin of options.plugins) {
      console.log(plugin.name + '  ' + plugin.version + '  ' + plugin.description);
      console.log('  ' + plugin.components.map(entry => entry.id).join(' '));
    }
    return;
  }
  if (!values.out?.trim()) throw new Error('用法：node plugins/build.cjs --out <新目录> [qo-java qo-data ...]');
  build(values.out, options);
  console.log('已生成 ' + options.plugins.length + ' 个插件：' + path.resolve(values.out));
}

module.exports = { plan, loadPlan, payload, buildPlugin, validateEntry, validateDesignAssets };
if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error('PLUGIN_ERROR: ' + error.message); process.exitCode = 2; }
}
