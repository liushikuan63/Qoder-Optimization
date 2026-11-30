#!/usr/bin/env node
'use strict';

// 0.3.2 同域合并后，旧独立技能目录的归档清理。
// 只在「主技能与新 references 副本都已就位」时移动旧目录：否则说明这台机器的库还没升到 0.3.2，
// 此时旧目录可能是唯一副本，必须原样保留（skipped: primary-missing）。
// 默认 dry-run；--apply 移到 <client>/.backups/merged-skills-<时间戳>/<tier>/<member>（可整目录还原）。
// --check 有残留候选时 exit 2，供安装器 / 门禁判断。

const fs = require('node:fs');
const path = require('node:path');
const { clientRoot, counterpart } = require('./client-root.js');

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

function plan(client) {
  const byMember = loadMap();
  const candidates = [];
  const skipped = [];
  for (const tier of TIERS) {
    const tierDir = path.join(client, tier);
    if (!fs.existsSync(tierDir)) continue;
    for (const [member, primary] of byMember) {
      const memberDir = path.join(tierDir, member);
      if (!fs.existsSync(path.join(memberDir, 'SKILL.md'))) continue;
      const primarySkill = path.join(tierDir, primary, 'SKILL.md');
      const mergedRef = path.join(tierDir, primary, 'references', member, 'SKILL.md');
      if (!fs.existsSync(primarySkill) || !fs.existsSync(mergedRef)) {
        skipped.push({ tier, member, primary, reason: 'primary-missing' });
        continue;
      }
      candidates.push({ tier, member, primary });
    }
  }
  return { client, candidates, skipped };
}

function apply(client, result) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const archive = path.join(client, '.backups', 'merged-skills-' + stamp);
  const archived = [];
  for (const c of result.candidates) {
    const from = path.join(client, c.tier, c.member);
    const to = path.join(archive, c.tier, c.member);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    archived.push({ ...c, archivedTo: to });
  }
  return { archive, archived };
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
      + '默认 dry-run 列出 0.3.2 合并后可清理的旧技能目录；--apply 归档到 <client>/.backups/merged-skills-<时间戳>/；'
      + '--check 有残留时 exit 2。主技能或 references 副本未就位时一律跳过（旧目录可能是唯一副本）。');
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
      for (const s of result.skipped) console.log('  SKIP ' + s.tier + '/' + s.member + '（' + s.reason + '：主技能或 references 副本未就位，保留旧目录）');
      if (!result.candidates.length && !result.skipped.length) console.log('  无合并残留');
      if (result.applied) console.log('  归档目录：' + result.applied.archive);
    }
    if (!options.apply && results.some(r => r.candidates.length)) console.log('确认后加 --apply 归档；还原：把 .backups/merged-skills-<时间戳>/<tier>/<member> 移回原目录。');
  }
  return exit;
}

module.exports = { loadMap, plan, apply };

if (require.main === module) {
  try { process.exitCode = run(process.argv.slice(2)); }
  catch (error) { console.error('PRUNE_MERGED_SKILLS_ERROR: ' + error.message); process.exitCode = 1; }
}