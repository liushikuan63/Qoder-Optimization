#!/usr/bin/env node
'use strict';

// 只归档完整重复树；缺主技能或存在本地差异时，旧目录可能是唯一副本。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isUtf8 } = require('node:buffer');
const { clientRoot, counterpart } = require('./client-root.js');
const roots = require('./capability-roots.cjs');

const TIERS = ['skills', 'skills-library'];

function loadMap() {
  const file = path.join(__dirname, 'merged-skills.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || data.schema !== 1 || !Array.isArray(data.clusters)) throw new Error('merged-skills.json: invalid schema');
  const byMember = new Map();
  for (const c of data.clusters) {
    if (typeof c.primary !== 'string' || !Array.isArray(c.members)) throw new Error('merged-skills.json: invalid cluster');
    for (const m of c.members) byMember.set(m, c.primary);
  }
  return byMember;
}

const TEXT = /\.(?:md|txt|[cm]?js|json|ya?ml|py|ps1|sh|html?|css|svg|xml)$/i;

function treeProof(directory) {
  const entries = [];
  const walk = (file, rel) => {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new Error('合并清理不读取链接或特殊对象');
    if (stat.isDirectory()) {
      entries.push([rel, 'directory']);
      for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name), rel ? rel + '/' + name : name);
    } else {
      let bytes = fs.readFileSync(file);
      if (TEXT.test(rel) && !bytes.includes(0) && isUtf8(bytes)) bytes = Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
      entries.push([rel, crypto.createHash('sha256').update(bytes).digest('hex')]);
    }
  };
  walk(directory, '');
  return JSON.stringify(entries);
}

function sameContents(left, right) {
  try { return treeProof(left) === treeProof(right); } catch { return false; }
}

function plan(client) {
  const byMember = loadMap();
  const candidates = [];
  const skipped = [];
  const bindings = roots.readBindings(client);
  for (const tier of TIERS) {
    const tierDir = path.join(client, tier);
    if (!roots.resolveTier(client, tier, bindings) || !fs.existsSync(tierDir)) continue;
    for (const [member, primary] of byMember) {
      const memberDir = path.join(tierDir, member);
      if (!roots.ordinaryWithin(client, path.join(memberDir, 'SKILL.md'), false, bindings)) continue;
      const primaryDir = path.join(tierDir, primary);
      const mergedDir = path.join(primaryDir, 'references', member);
      if (!roots.ordinaryWithin(client, path.join(primaryDir, 'SKILL.md'), false, bindings)
        || !roots.ordinaryWithin(client, path.join(mergedDir, 'SKILL.md'), false, bindings)) {
        skipped.push({ tier, member, primary, reason: 'primary-missing' });
        continue;
      }
      if (!sameContents(memberDir, mergedDir)) {
        skipped.push({ tier, member, primary, reason: 'content-differs' });
        continue;
      }
      candidates.push({ tier, member, primary });
    }
  }
  return { client, candidates, skipped };
}

function apply(client, result) {
  if (path.resolve(client) !== path.resolve(result.client)) throw new Error('合并清理客户端与预演不一致');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomUUID();
  const bindings = roots.readBindings(client);
  const archived = [], archives = [];
  for (const c of result.candidates) {
    const from = path.join(client, c.tier, c.member);
    const merged = path.join(client, c.tier, c.primary, 'references', c.member);
    const base = bindings && c.tier === 'skills-library' ? path.join(client, c.tier) : client;
    const archive = path.join(base, '.backups', 'merged-skills-' + stamp);
    const to = path.join(archive, c.tier, c.member);
    roots.assertClientPath(client, from, bindings);
    roots.assertClientPath(client, merged, bindings);
    roots.assertClientPath(client, to, bindings);
    const primary = path.join(client, c.tier, c.primary, 'SKILL.md');
    if (!roots.ordinaryWithin(client, primary, false, bindings) || !sameContents(from, merged)) throw new Error('合并清理内容在预演后改变，旧目录已保留：' + from);
    const before = fs.lstatSync(from);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    roots.assertClientPath(client, to, bindings);
    fs.renameSync(from, to);
    const moved = fs.lstatSync(to);
    if (moved.ino !== before.ino || moved.dev !== before.dev || !roots.ordinaryWithin(client, primary, false, bindings) || !sameContents(to, merged)) {
      throw new Error('合并清理遇到并发变化，已保留归档供恢复：' + to);
    }
    if (!archives.includes(archive)) archives.push(archive);
    archived.push({ ...c, archivedTo: to });
  }
  return { archive: archives[0] || null, archives, archived };
}

function parseArgs(argv) {
  const options = { apply: false, check: false, json: false, allSides: false, client: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') options.apply = true;
    else if (a === '--check') options.check = true;
    else if (a === '--json') options.json = true;
    else if (a === '--all-sides') options.allSides = true;
    else if (a === '--client-root') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('--client-root requires a directory');
      options.client = path.resolve(argv[++i]);
    } else if (a === '--help' || a === '-h') options.help = true;
    else throw new Error('unknown option: ' + a);
  }
  return options;
}

function run(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log('用法：node scripts/prune-merged-skills.cjs [--client-root <目录>] [--all-sides] [--apply] [--check] [--json]\n'
      + '默认 dry-run 列出完整重复的旧技能目录；--apply 归档到 <client>/.backups/merged-skills-<时间戳>/，已绑定按需库则归档到库内同卷 .backups/；'
      + '--check 有候选时 exit 2。主技能或 references 副本未就位、全树内容不一致或含链接时保留旧目录。');
    return 0;
  }
  const roots = [];
  const current = options.client || clientRoot();
  roots.push(current);
  if (options.allSides) {
    const other = counterpart(current);
    if (other) roots.push(other);
  }
  const results = roots.map(plan);
  let exit = 0;
  for (const result of results) {
    if (result.candidates.length && options.check) exit = 2;
    if (options.apply && result.candidates.length) result.applied = apply(result.client, result);
  }
  if (options.json) console.log(JSON.stringify({ schema: 1, dryRun: !options.apply, clients: results }, null, 2));
  else {
    for (const result of results) {
      console.log('客户端：' + result.client + '（' + (options.apply ? '已归档' : '预演') + '）');
      for (const c of result.candidates) console.log('  ' + c.tier + '/' + c.member + ' → ' + c.primary + '/references/' + c.member);
      for (const s of result.skipped) console.log('  SKIP ' + s.tier + '/' + s.member + '（' + s.reason + '：保留旧目录供核对）');
      if (!result.candidates.length && !result.skipped.length) console.log('  无合并残留');
      if (result.applied) for (const archive of result.applied.archives) console.log('  归档目录：' + archive);
    }
    if (!options.apply && results.some(r => r.candidates.length)) console.log('确认后加 --apply 归档；还原：把 .backups/merged-skills-<时间戳>/<tier>/<member> 移回原目录。');
  }
  return exit;
}

module.exports = { loadMap, plan, apply, sameContents };

if (require.main === module) {
  try { process.exitCode = run(process.argv.slice(2)); }
  catch (error) { console.error('PRUNE_MERGED_SKILLS_ERROR: ' + error.message); process.exitCode = 1; }
}