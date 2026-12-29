'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { BASE_IDS } = require('../scripts/install-package.cjs');
const { RULES_INSTALLERS } = require('../scripts/pkg-catalog.cjs');
const { COMPLETE_IDS, CORE_SKILLS, HOOKS } = require('../scripts/workflow-profile.cjs');
const { filesUnder, isPublicFile, scriptDirectoryFiles } = require('../scripts/pack-share-extras.cjs');
const { dependenciesFor } = require('../scripts/package-dependencies.cjs');

// Commands in managed rules, hook messages and core skill guides are not
// visible to the installer's CommonJS dependency scanner.
const ruleEntries = [
  'skill:secret-vault', 'skill:self-evolution', 'skill:parallel-orchestration',
  'skill:goal-driven-execution', 'skill:continuation-state-audit',
  'skill:image-detail-inspect', 'skill:safe-text-editing', 'skill:production-readiness-audit',
  'script:clarify-contract.test.js', 'script:tmp-round-scan.cjs', 'script:disk-migration-candidates.sh',
  'script:continuity.cjs',
  'script:convention-session.cjs', 'script:verification-session.test.js',
  'script:verification-benchmark.cjs', 'script:evidence-audit.test.js',
];

function selectEntries(root, catalog) {
  const entries = new Map(catalog.entries.map(entry => [entry.id, entry]));
  if (entries.size !== catalog.entries.length) throw new Error('catalog 条目重复');
  const selected = new Set([...BASE_IDS, ...COMPLETE_IDS, ...ruleEntries, ...RULES_INSTALLERS]);
  for (const id of selected) {
    const entry = entries.get(id);
    if (entry?.status !== 'shipped' || id !== entry.category + ':' + entry.name) {
      throw new Error('规则版缺少随包条目：' + id);
    }
    const { category, name, source } = entry;
    const expected = { skill: 'skills/' + name, command: 'commands/' + name + '.md', script: 'scripts/' + name };
    if (source !== expected[category] || !isPublicFile(source) || path.posix.basename(name) !== name) {
      throw new Error('规则版来源无效：' + id);
    }
    const stat = fs.lstatSync(path.join(root, source));
    const directory = category === 'skill' || (category === 'script' && stat.isDirectory());
    const mode = category === 'skill' ? 'copy-skill' : directory ? 'copy-directory' : 'copy-file';
    if (entry.install?.mode !== mode || (directory ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error('规则版安装方式与来源不一致：' + source);
    }
    const dependencies = dependenciesFor(root, entry);
    if (JSON.stringify(dependencies) !== JSON.stringify(entry.dependencies)) {
      throw new Error('规则版依赖与 catalog 不一致：' + id);
    }
    for (const dependency of dependencies) selected.add(dependency);
  }
  return catalog.entries.filter(entry => selected.has(entry.id));
}

function instructions(version, counts) {
  return [
    '# Qoder-Optimization ' + version + ' 规则版', '',
    '规则版整套安装和更新，含托管规则、' + (HOOKS.length + 1) + ' 条 Hook、' + counts.skill + ' 个技能和 ' + counts.command + ' 个命令。',
    '默认常驻 ' + CORE_SKILLS.join('、') + '。其余技能可通过 `/skill-load` 检索。', '',
    '## 安装与更新', '',
    '使用 Node.js 24.16 或更高版本。在解压目录打开终端，将下列路径替换为目标客户端的绝对路径。国际版通常使用用户目录下的 .qoder，国内版使用 .qoder-cn。', '',
    '先预览，核对目标和本地差异，再执行安装和工作流检查。', '',
    '```sh',
    'node scripts/install-package.cjs --client-root "<客户端目录>" --dry-run',
    'node scripts/install-package.cjs --client-root "<客户端目录>" --yes',
    'node scripts/workflow-profile.cjs "<客户端目录>"',
    '```', '',
    'Windows 也可双击 `install.cmd`。工作流检查应返回 `READY`。打开新会话后可用 `/clarify` 澄清需求、`/checkpoint` 记录进度。', '',
    '更新时请将新版解压到新目录，保留原版目录供安装器比对。看到 `REVIEW_UPDATE` 时先核对本地定制。', '',
    '组件和依赖见 [catalog.json](catalog.json)，技能分层见 [skills-manifest.json](skills-manifest.json)。', '',
    '## 按项目加装领域插件', '',
    '从发布页下载所需插件的独立 ZIP，例如 `qo-java.zip`。解压到独立目录，核对其中的 README 和上面的组件清单，避免重复安装同名技能或命令。', '',
    '在目标项目中执行下列命令，路径指向含 `.qoder-plugin/plugin.json` 的目录。', '',
    '```sh',
    'qodercli plugin install --scope local "<插件目录的绝对路径>"',
    'qodercli plugin list',
    '```', '',
    '支持 ZIP 导入的客户端可直接导入版本号更高的同名插件。需要把已有技能和命令交给用户级插件管理时，请用完整版接续，随后用完整版安装器的 `--update-plugin <插件.zip>` 单独更新。', '',
  ].join('\n');
}

function buildRules(root, destination) {
  root = path.resolve(root);
  destination = path.resolve(destination);
  const read = file => {
    const source = path.join(root, file);
    if (!fs.lstatSync(source).isFile()) throw new Error('需要普通文件：' + file);
    return fs.readFileSync(source);
  };
  const catalog = JSON.parse(read('catalog.json'));
  const manifest = JSON.parse(read('skills-manifest.json'));
  const version = read('VERSION').toString().split(/\r?\n/)[0].replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || catalog.package.version !== version || manifest.version !== version) {
    throw new Error('规则版 VERSION、catalog 和技能清单版本不一致');
  }
  for (const dir of ['scripts', 'skills', 'commands']) {
    if (!fs.lstatSync(path.join(root, dir)).isDirectory()) throw new Error('需要普通目录：' + dir);
  }
  const entries = selectEntries(root, catalog);
  const counts = { skill: 0, script: 0, command: 0, agent: 0 };
  const skills = [];
  const files = ['VERSION', 'LICENSE', 'install.cmd', 'Qoder-AI编码通用规则.md'];
  for (const entry of entries) {
    counts[entry.category]++;
    if (entry.category === 'skill') {
      const members = filesUnder(root, entry.source);
      const skill = manifest.skills.find(item => item.name === entry.name);
      const tier = CORE_SKILLS.includes(entry.name) ? 'core' : 'library';
      if (!members.includes(entry.source + '/SKILL.md') || skill?.files !== members.length ||
          skill.tier !== tier || entry.tier !== tier || entry.install.tier !== tier) {
        throw new Error('规则版技能清单不一致：' + entry.name);
      }
      skills.push(skill);
      files.push(...members);
    } else if (entry.install.mode === 'copy-directory') {
      files.push(...scriptDirectoryFiles(root, entry.source));
    } else files.push(entry.source);
  }
  const edition = { edition: 'rules', version };
  const write = (file, bytes) => {
    const target = path.join(destination, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx' });
  };
  const writeJson = (file, data) => write(file, JSON.stringify(data, null, 1) + '\n');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.mkdirSync(destination);
  try {
    for (const file of files) {
      if (!isPublicFile(file)) throw new Error('规则版不能包含非公开文件：' + file);
      write(file, read(file));
    }
    writeJson('catalog.json', { ...catalog, usage: 'node scripts/install-package.cjs --dry-run', counts, entries });
    writeJson('skills-manifest.json', { ...manifest, skills });
    write('README.md', instructions(version, counts));
    writeJson('edition.json', edition);
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
  return { ...edition, counts };
}

module.exports = { buildRules, ruleEntries };
