#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createHash } = require('crypto');
const { clientRoot } = require('./client-root.js');
const roots = require('./capability-roots.cjs');
const { fileSnapshot, sameFile, publishFile, rollbackFiles, replaceFiles } = require('./skill-metadata.cjs');

// 常驻层与 catalog 的 core 定义同源（2026-11-30 用户定：常驻降到最小集，
// 其余靠 advisor 路由 + skill-load 按需召回；这里只保护"不能被降层"的常驻入口）。
const CORE = [
  'skills-router', 'verify-before-claim', 'verify-ui-in-browser', 'ship-clean-pr', 'vibecoding-doc',
];
// 分层检索入口本身不能被降层，否则"按需技能仍可被找出"的前提失效。
const LOADER_ENTRY = 'skills-router';
const RESIDENT_FILE = 'skills-resident.json';

function readResident(file) {
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || data.schema !== 1 || !Array.isArray(data.skills)
    || data.skills.some(name => typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name))) {
    throw new Error(RESIDENT_FILE + ' 格式无效：需要 {"schema":1,"skills":["..."]}');
  }
  return [...new Set(data.skills)];
}

function treeHash(dir) {
  const out = Object.create(null);
  (function walk(d, rel) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const r = rel ? rel + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        out[r] = null;
        walk(path.join(d, entry.name), r);
      } else if (entry.isFile()) out[r] = createHash('sha256').update(fs.readFileSync(path.join(d, entry.name))).digest('hex');
      else throw new Error('技能目录含非普通文件，不迁移：' + r);
    }
  })(dir, '');
  return out;
}

// Same-volume renames are atomic. An EXDEV copy stays private until both trees
// match and the original binding has been revalidated.
function moveTree(from, to, assertTiers) {
  assertTiers();
  if (fs.lstatSync(to, { throwIfNoEntry: false })) throw new Error('目标已有其他内容：' + to);
  try { fs.renameSync(from, to); return; }
  catch (error) { if (error.code !== 'EXDEV') throw error; }
  const expected = JSON.stringify(treeHash(from));
  const parent = path.dirname(to);
  const stage = fs.mkdtempSync(path.join(parent, '.tier-copy-'));
  const token = roots.directoryToken(stage, parent);
  const staged = path.join(stage, 'new');
  try {
    fs.cpSync(from, staged, { recursive: true, errorOnExist: true, force: false });
    roots.assertDirectory(stage, token);
    assertTiers();
    if (expected !== JSON.stringify(treeHash(staged)) || expected !== JSON.stringify(treeHash(from))) {
      throw new Error('跨卷复制校验失败，保留源：' + path.basename(from));
    }
    if (fs.lstatSync(to, { throwIfNoEntry: false })) throw new Error('目标已有其他内容：' + to);
    fs.renameSync(staged, to);
    try { fs.rmSync(from, { recursive: true, force: true }); }
    catch (error) {
      error.publishedCopy = to;
      throw error;
    }
  } finally {
    roots.assertDirectory(stage, token);
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

function writeResident(file, skills, expected = fileSnapshot(file)) {
  const bytes = JSON.stringify({ schema: 1, skills: [...new Set(skills)].sort() }, null, 2) + '\n';
  replaceFiles([{ file, bytes, expected }]);
}

function rememberResident(file, names) {
  const before = fileSnapshot(file), current = readResident(file);
  if (!sameFile(fileSnapshot(file), before)) throw new Error('常驻清单在读取期间已变化');
  const next = [...new Set([...current, ...names])].sort();
  if (next.length === current.length && next.every((name, index) => name === current[index])) return false;
  writeResident(file, next, before);
  return true;
}

function main(argv) {
  let apply = false, restoreAll = false, keep = [], restore = [], only = [], overrideCore = false;
  const names = value => {
    const result = value.split(',').map(name => name.trim()).filter(Boolean);
    if (!result.length || result.some(name => !/^[a-z0-9][a-z0-9-]*$/.test(name))) throw new Error('技能名必须为小写字母、数字或连字符');
    return [...new Set(result)];
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') apply = true;
    else if (argv[i] === '--restore-all') restoreAll = true;
    else if (argv[i] === '--override-core') overrideCore = true;
    else if (['--keep', '--restore', '--promote', '--only', '--demote'].includes(argv[i]) && argv[i + 1] && !argv[i + 1].startsWith('--')) {
      const option = argv[i++];
      if (option === '--keep') keep = [...new Set([...keep, ...names(argv[i])])];
      else if (option === '--only' || option === '--demote') only = [...new Set([...only, ...names(argv[i])])];
      else restore = [...new Set([...restore, ...names(argv[i])])];
    } else if (argv[i] === '--help') {
      console.log('tier-skills.cjs [--apply] [--keep a,b] [--demote a,b | --only a,b [--override-core]] | [--apply] (--promote a,b | --restore a,b | --restore-all)\n--promote/--demote 会写入 <客户端>/skills-resident.json；--keep 与 --restore-all 只影响本次。\n--override-core 默认不启用，仅配合显式 --demote/--only 名单解除默认地板；检索入口技能不能降层。');
      return 0;
    } else throw new Error('未知或缺值参数：' + argv[i]);
  }
  if ((restoreAll && restore.length) || ((restoreAll || restore.length) && (keep.length || only.length))) throw new Error('迁移与恢复参数不能混用');
  if (overrideCore && (!only.length || restoreAll || restore.length)) throw new Error('--override-core 只配合显式 --demote/--only 名单使用，且不能用于恢复');
  const root = clientRoot(undefined, process.argv[1]);
  const resident = path.join(root, 'skills');
  const binding = roots.readBindings(root);
  const library = roots.resolveTier(root, 'skills-library', binding);
  const residentFile = path.join(root, RESIDENT_FILE);
  const assertTiers = () => {
    if (!library || roots.resolveTier(root, 'skills-library', binding) !== library || !roots.resolveTier(root, 'skills')) {
      throw new Error('技能层级必须是普通目录或已绑定的按需库');
    }
  };
  assertTiers();
  const residentBefore = fileSnapshot(residentFile), extras = readResident(residentFile);
  if (!sameFile(fileSnapshot(residentFile), residentBefore)) throw new Error('常驻清单在读取期间已变化');
  const list = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => fs.existsSync(path.join(dir, name, 'SKILL.md'))).sort() : [];
  const restoring = restoreAll || restore.length > 0;
  const kept = new Set([...CORE, ...extras, ...keep]);
  const residentNames = list(resident);
  const movable = residentNames.filter(name => !kept.has(name));
  // Explicit demote must also reach skills the user previously promoted; the
  // extras list only protects them from the default whole-tier migration.
  // --override-core lifts the default floor only for the named demote list, and
  // never for the on-demand loader entry itself.
  const floor = overrideCore ? [LOADER_ENTRY] : CORE;
  const demotable = residentNames.filter(name => !floor.includes(name) && !keep.includes(name));
  if (only.some(name => !demotable.includes(name))) throw new Error('--only 含不存在或应保留的技能');
  const selected = restoring ? (restoreAll ? list(library) : restore) : (only.length ? only : movable);
  const plan = selected.map(name => ({ name, from: path.join(restoring ? library : resident, name), to: path.join(restoring ? resident : library, name) }));
  for (const item of plan) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(item.name) || !fs.lstatSync(item.from, { throwIfNoEntry: false })?.isDirectory()
      || !fs.lstatSync(path.join(item.from, 'SKILL.md'), { throwIfNoEntry: false })?.isFile()) {
      throw new Error('源技能不存在、入口不是普通文件或名称无效：' + item.name);
    }
    if (fs.lstatSync(item.to, { throwIfNoEntry: false })) throw new Error('目标已有同名技能，未执行任何迁移：' + item.name);
    item.sourceToken = roots.directoryToken(item.from);
  }
  if (overrideCore) console.log('OVERRIDE_CORE floor_lifted=' + plan.map(item => item.name).filter(name => CORE.includes(name)).join(','));
  console.log(`${apply ? 'APPLY' : 'DRY-RUN'} ${restoring ? 'restore' : 'library'}=${plan.length}`);
  for (const item of plan) console.log(`${item.name} -> ${restoring ? 'core' : 'library'}`);
  if (!apply || !plan.length) return 0;
  const builder = path.join(__dirname, 'build-skills-index.cjs');
  if (!fs.existsSync(builder)) throw new Error('缺少 build-skills-index.cjs，未执行迁移');
  const indexFile = path.join(root, 'skills-index.json'), indexBefore = fileSnapshot(indexFile);
  const catalogFile = path.join(root, 'SKILLS.md'), catalogBefore = fileSnapshot(catalogFile);
  const stage = fs.mkdtempSync(path.join(root, '.tier-transaction-'));
  const stagedIndex = path.join(stage, 'new-index.json');
  const stagedCatalog = path.join(stage, 'new-catalog.md');
  const moved = [], applied = [];
  let preserve = false;
  try {
    assertTiers();
    fs.mkdirSync(restoring ? resident : library, { recursive: true });
    for (const item of plan) {
      roots.assertDirectory(item.from, item.sourceToken);
      moveTree(item.from, item.to, assertTiers);
      moved.push(item);
      item.targetToken = roots.directoryToken(item.to);
    }
    // Collect into our private stage. A failed resident CAS must not leave an
    // index pointing at tier moves that are about to be rolled back.
    const code = "const fs=require('node:fs'),b=require(process.argv[1]);const entries=b.collectSkills();if(!Array.isArray(entries))throw new Error('invalid index entries');fs.writeFileSync(process.argv[2],JSON.stringify({generated_at:new Date().toISOString(),count:entries.length,entries},null,1),{flag:'wx',mode:0o600});fs.writeFileSync(process.argv[3],b.renderCatalog(entries),{flag:'wx',mode:0o600});";
    const result = spawnSync(process.execPath, ['-e', code, builder, stagedIndex, stagedCatalog], { encoding: 'utf8', timeout: 60000, env: { ...process.env, QODER_HOME: root } });
    if (result.error || result.status !== 0) throw new Error('索引重建失败，exit=' + result.status);
    assertTiers();
    for (const item of moved) roots.assertDirectory(item.to, item.targetToken);
    if (!sameFile(fileSnapshot(residentFile), residentBefore)) throw new Error('常驻清单在迁移期间已变化，保留其他写入者的选择');
    publishFile(indexFile, stagedIndex, indexBefore, stage, applied);
    publishFile(catalogFile, stagedCatalog, catalogBefore, stage, applied);
    // Persist only explicit promote/demote choices; --keep and --restore-all
    // remain one-off operations. Package upgrades never own this file.
    if (restoring && !restoreAll) writeResident(residentFile, [...extras, ...restore], residentBefore);
    else if (only.length) writeResident(residentFile, extras.filter(name => !only.includes(name)), residentBefore);
    process.stdout.write(result.stdout || '');
    console.log('VERIFIED moved=' + moved.length);
    return 0;
  } catch (error) {
    const failed = error.publishedCopy ? [error.publishedCopy] : [];
    for (const item of moved.reverse()) {
      try {
        roots.assertDirectory(item.to, item.targetToken);
        moveTree(item.to, item.from, assertTiers);
      } catch { failed.push(item.name); }
    }
    failed.push(...rollbackFiles(applied, stage));
    preserve = failed.length > 0;
    console.error('TIER_FAILED: ' + error.message);
    console.error(failed.length ? '回滚未完成，请保留现场：' + failed.join(',') + '；恢复目录：' + stage : '目录迁移与本事务派生索引已回滚，其他写入者的选择与索引保留。');
    return 1;
  } finally { if (!preserve) fs.rmSync(stage, { recursive: true, force: true }); }
}

module.exports = { CORE, LOADER_ENTRY, RESIDENT_FILE, readResident, writeResident, rememberResident };
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error('TIER_ERROR: ' + error.message); process.exitCode = 2; }
}
