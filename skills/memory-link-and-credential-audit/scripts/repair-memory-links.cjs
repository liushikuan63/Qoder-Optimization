#!/usr/bin/env node
// repair-memory-links.cjs —— 记忆链接图修复工具
// 用法：
//   node repair-memory-links.cjs --scan        # 扫描并分类（可解析/悬空）
//   node repair-memory-links.cjs --candidates  # 对悬空链接搜索候选
//   node repair-memory-links.cjs --fix         # 批量修复（重指向/降级）
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { randomUUID } = require('node:crypto');

// 只从随脚本安装的同版包调用辅助工具。QODER_HOME 只决定要检查的数据。
const bundle = path.resolve(__dirname, '../../..');
const member = path.relative(bundle, __dirname).split(path.sep).join('/');
const backup = path.join(bundle, 'scripts/backup-file.js');
const bundled = /^(skills|skills-library)\/memory-link-and-credential-audit\/scripts$/.test(member)
  && fs.existsSync(backup) && fs.realpathSync(backup) === backup;
const client = path.resolve(process.env.QODER_HOME || path.join(os.homedir(), '.qoder'));

// ─── 工具函数 ───────────────────────────────────────────────────────────────

// 提取 frontmatter
function extractFrontmatter(text) {
  const m = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
  return m ? m[1].replace(/\r/g, '') : null;
}

// 提取 name 字段
function extractName(frontmatter) {
  if (!frontmatter) return null;
  const m = frontmatter.match(/^name:[ \t]*(.+)$/m);
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : null;
}

// 扫描时保存原文位置。修复只操作这些位置，避免同名示例和二次级联替换。
function extractLinks(text) {
  const links = [];
  let fence;
  for (const line of text.matchAll(/[^\n]+/g)) {
    const marker = /^\uFEFF? {0,3}(`{3,}|~{3,})(.*)/.exec(line[0]);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    for (const match of line[0].matchAll(/(`+).*?\1|\[\[([\p{L}\p{N}\p{M}._/ -]+)\]\]/gu)) {
      if (!match[2]) continue;
      const start = line.index + match.index;
      links.push({ link: match[2], start, end: start + match[0].length });
    }
  }
  return links;
}

// Levenshtein 编辑距离
function levenshtein(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost));
    }
    previous = current;
  }
  return previous[b.length];
}

function memoryFiles() {
  const files = [];
  const read = dir => {
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('记忆路径必须是普通目录：' + dir);
    return fs.readdirSync(dir, { withFileTypes: true });
  };
  function collect(dir, project) {
    for (const entry of read(dir)) {
      if (!entry.name.endsWith('.md')) continue;
      const file = path.join(dir, entry.name);
      if (!entry.isFile()) throw new Error('记忆条目必须是普通文件：' + file);
      const bytes = fs.readFileSync(file);
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      const name = entry.name.slice(0, -3);
      const source = project ? project + '/' + entry.name : entry.name;
      files.push({ file, name, project, text, source });
    }
  }
  collect(path.join(client, 'memory'), '');
  const projects = path.join(client, 'projects');
  if (fs.existsSync(projects)) {
    for (const entry of read(projects)) {
      if (entry.isSymbolicLink()) throw new Error('项目目录含链接，请核实：' + entry.name);
      if (!entry.isDirectory()) continue;
      const folder = path.join(projects, entry.name, 'memory');
      if (fs.existsSync(folder)) collect(folder, entry.name);
    }
  }
  return files;
}

// 同项目优先，项目可回查用户记忆。跨项目只能显式引用已扫描的目标。
function buildAliases(files) {
  const user = new Map();
  const projects = new Map();
  const qualified = new Map();
  for (const item of files) {
    if (item.name === 'MEMORY') continue;
    if (item.project) {
      if (!projects.has(item.project)) projects.set(item.project, new Map());
      qualified.set('projects/' + item.project + '/memory/' + item.name, item);
    }
    const aliases = item.project ? projects.get(item.project) : user;
    const declared = extractName(extractFrontmatter(item.text));
    for (const key of new Set([item.name, declared])) {
      if (key) aliases.set(key, aliases.has(key) ? null : item);
    }
  }
  const maps = new Map([['', user]]);
  function visible(project) {
    if (!maps.has(project)) maps.set(project, new Map([...user, ...(projects.get(project) || [])]));
    return maps.get(project);
  }
  return { visible, qualified };
}

function findCandidates(link, aliases) {
  if (link.includes('/') || aliases.has(link) || aliases.has(link.replace(/\.md$/, ''))) return [];
  const lower = link.toLowerCase();
  const candidates = new Map();
  for (const [key, target] of aliases) {
    if (!target || aliases.get(target.name) !== target) continue;
    const value = key.toLowerCase();
    let distance = Math.abs(lower.length - value.length) <= 3 ? levenshtein(lower, value) : Infinity;
    if (distance > 3) {
      if (!lower.includes(value) && !value.includes(lower)) continue;
      distance = Infinity;
    }
    const previous = candidates.get(target);
    if (!previous || distance < previous.distance) candidates.set(target, { target, distance });
  }
  return [...candidates.values()].sort((a, b) => a.distance - b.distance);
}

function scanAllLinks() {
  const files = memoryFiles();
  const { visible, qualified } = buildAliases(files);
  const dangling = [];
  let resolved = 0;
  for (const item of files) {
    const aliases = visible(item.project);
    for (const token of extractLinks(item.text)) {
      const key = token.link.replace(/\.md$/, '');
      if (qualified.has(key) || aliases.get(token.link) || aliases.get(key)) resolved++;
      else dangling.push({ ...token, item, aliases });
    }
  }
  return { dangling, resolved };
}

function backupFile(item) {
  if (bundled) {
    execFileSync(process.execPath, [backup, item.file], { timeout: 10000, windowsHide: true });
  } else {
    // 单独复制的工具也要有可恢复副本，且不运行客户端目录内的脚本。
    fs.copyFileSync(item.file, item.file + '.bak.' + randomUUID(), fs.constants.COPYFILE_EXCL);
  }
}

function assertCurrent(item, expected) {
  let cursor = item.file;
  while (cursor !== client) {
    if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error('路径已改变：' + item.source);
    cursor = path.dirname(cursor);
  }
  if (fs.readFileSync(item.file, 'utf8') !== expected) throw new Error('记忆已变更：' + item.source);
}

function replaceFile(item, expected, text) {
  assertCurrent(item, expected);
  const stage = item.file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(stage, text, { flag: 'wx', mode: fs.statSync(item.file).mode });
    assertCurrent(item, expected);
    fs.renameSync(stage, item.file);
  } finally {
    fs.rmSync(stage, { force: true });
  }
}

function apply(changes) {
  for (const item of changes.keys()) {
    assertCurrent(item, item.text);
    backupFile(item);
  }
  const applied = [];
  try {
    for (const [item, text] of changes) {
      replaceFile(item, item.text, text);
      applied.push(item);
    }
    if (scanAllLinks().dangling.length) throw new Error('复扫仍有悬空链接');
  } catch (error) {
    for (const item of applied.reverse()) {
      try { replaceFile(item, changes.get(item), item.text); }
      catch (failure) { console.error('请从备份核对回退：' + failure.message); }
    }
    throw error;
  }
}

function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !['--scan', '--candidates', '--fix'].includes(mode)) {
    throw new Error('用法: node repair-memory-links.cjs --scan | --candidates | --fix');
  }
  const { dangling, resolved } = scanAllLinks();
  console.log('可解析链接: ' + resolved + ' 条');
  console.log('悬空链接: ' + dangling.length + ' 条');
  let fixed = 0;
  const changes = new Map();
  // 逆序替换确保 token 的偏移量始终对应原文。
  for (const { item, aliases, link, start, end } of mode === '--fix' ? dangling.reverse() : dangling) {
    const label = item.source + ': [[' + link + ']]';
    if (mode === '--scan') {
      console.log('  ' + label);
      continue;
    }
    const candidates = findCandidates(link, aliases);
    if (mode === '--candidates') {
      console.log(label);
      console.log(candidates.length ? '  候选 (' + candidates.length + '):' : '  无候选');
      for (const { target, distance } of candidates.slice(0, 5)) {
        console.log('    ' + target.source + ' (' + (Number.isFinite(distance) ? '距离' + distance : '包含') + ')');
      }
      if (candidates.length > 5) console.log('    ... 还有 ' + (candidates.length - 5) + ' 个');
      continue;
    }
    const next = candidates.length === 1 ? '[[' + candidates[0].target.name + ']]' : link;
    if (next !== link) fixed++;
    const source = changes.get(item) || item.text;
    changes.set(item, source.slice(0, start) + next + source.slice(end));
    console.log('  ' + label + ' → ' + next);
  }
  if (mode === '--fix') {
    apply(changes);
    console.log('已备份 ' + changes.size + ' 个文件');
    console.log('修复完成: 重指向 ' + fixed + ' 条, 降级 ' + (dangling.length - fixed) + ' 条');
  }
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
