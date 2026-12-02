#!/usr/bin/env node
'use strict';
// 构建产物保留策略：同一父目录下、含合法 build.json 的版本目录按包名分家族，
// 最多保留 keep 个版本（含最新），超过 days 天的版本强制清理，至少保留最新 1 个。
// 默认只预览；--apply 才删除（Windows 默认进回收站，--hard 直接删除）。
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const DEFAULT_KEEP = 3;
const DEFAULT_DAYS = 7;

function readEvidence(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'build.json'), 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (typeof data.tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(data.tag)) return null;
    if (typeof data.package !== 'string' || !data.package.trim()) return null;
    return { version: data.tag.slice(1), family: data.package.replace(/-\d+(?:\.\d+)*$/, '') || data.package };
  } catch {
    return null;
  }
}

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function planPrune({ root, keep = DEFAULT_KEEP, days = DEFAULT_DAYS, now = Date.now() } = {}) {
  if (typeof root !== 'string' || !root) throw new Error('root directory is required');
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be a positive integer');
  if (typeof days !== 'number' || !(days >= 0)) throw new Error('days must be a non-negative number');
  const cutoff = now - days * 86400000;
  const families = new Map();
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    const evidence = readEvidence(full);
    if (!evidence) continue;
    if (!families.has(evidence.family)) families.set(evidence.family, new Map());
    const group = families.get(evidence.family);
    if (!group.has(evidence.version)) group.set(evidence.version, { version: evidence.version, family: evidence.family, entries: [], mtime: 0 });
    const item = group.get(evidence.version);
    item.entries.push(full);
    item.mtime = Math.max(item.mtime, stat.mtimeMs);
  }
  const plan = [];
  const kept = [];
  for (const group of families.values()) {
    const list = [...group.values()].sort((a, b) => compareVersions(a.version, b.version));
    const keepSet = new Set(list.slice(0, keep).map((item) => item.version));
    const newest = list[0].version;
    for (const item of list) {
      if (item.version === newest) {
        kept.push(item);
        continue;
      }
      const overCap = !keepSet.has(item.version);
      const tooOld = item.mtime < cutoff;
      if (overCap || tooOld) plan.push({ ...item, reason: overCap ? '超出保留上限' : '超过保留天数' });
      else kept.push(item);
    }
  }
  return { plan, kept };
}

function removeEntry(target, { hard = false } = {}) {
  if (!hard && process.platform === 'win32' && !process.env.BACKUP_NO_RECYCLE) {
    try {
      cp.execFileSync('powershell', ['-NoProfile', '-Command',
        `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${target.replace(/'/g, "''")}','OnlyErrorDialogs','SendToRecycleBin')`],
        { encoding: 'utf8', timeout: 30000 });
      return;
    } catch {
      // 回收站不可用时回退直接删除；删除本身仍按显式计划执行。
    }
  }
  fs.rmSync(target, { recursive: true, force: true });
}

function applyPrune(plan, { hard = false } = {}) {
  const removed = [];
  const failed = [];
  for (const item of plan) {
    for (const entry of item.entries) {
      try {
        removeEntry(entry, { hard });
        removed.push(entry);
      } catch (error) {
        failed.push({ entry, error: error.message });
      }
    }
  }
  return { removed, failed };
}

module.exports = { planPrune, applyPrune, readEvidence, DEFAULT_KEEP, DEFAULT_DAYS };

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (name, fallback) => {
    const index = args.indexOf('--' + name);
    return index >= 0 ? args[index + 1] : fallback;
  };
  const json = args.includes('--json');
  const apply = args.includes('--apply');
  const hard = args.includes('--hard');
  const root = get('root', '');
  const keep = Number(get('keep', DEFAULT_KEEP));
  const days = Number(get('days', DEFAULT_DAYS));
  try {
    if (!root) throw new Error('usage: node .github/prune-build-artifacts.js --root <dir> [--keep 3] [--days 7] [--apply] [--hard] [--json]');
    if (!fs.existsSync(root)) throw new Error('root does not exist: ' + root);
    const { plan, kept } = planPrune({ root: path.resolve(root), keep, days });
    const result = { root: path.resolve(root), keep, days, plan: plan.map((item) => ({ version: item.version, family: item.family, reason: item.reason, entries: item.entries })), kept: kept.map((item) => ({ version: item.version, family: item.family, entries: item.entries })) };
    if (apply) {
      const outcome = applyPrune(plan, { hard });
      result.removed = outcome.removed;
      result.failed = outcome.failed;
    }
    if (json) {
      console.log(JSON.stringify(result));
    } else {
      console.log(`root: ${result.root} (keep=${keep}, days=${days})`);
      console.log(`kept versions: ${kept.map((item) => 'v' + item.version).join(', ') || '(none)'}`);
      for (const item of plan) {
        console.log(`[prune] v${item.version} (${item.reason})`);
        for (const entry of item.entries) console.log('  - ' + entry);
      }
      if (!plan.length) console.log('PRUNE_SUMMARY nothing to remove');
      else if (!apply) console.log(`PRUNE_SUMMARY planned=${plan.length} (preview only; re-run with --apply)`);
      else console.log(`PRUNE_SUMMARY planned=${plan.length} removed=${result.removed.length} failed=${result.failed.length}`);
    }
    if (result.failed && result.failed.length) process.exitCode = 1;
  } catch (error) {
    console.error('PRUNE_FAILED: ' + error.message);
    process.exitCode = 2;
  }
}
