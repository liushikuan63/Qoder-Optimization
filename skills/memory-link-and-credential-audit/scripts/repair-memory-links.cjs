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

const H = os.homedir();
const USER_MEM = path.join(H, '.qoder', 'memory');
const PROJ_MEM_BASE = path.join(H, '.qoder', 'projects');
const BACKUP_SCRIPT = path.join(H, '.qoder', 'scripts', 'backup-file.js');

// ─── 工具函数 ───────────────────────────────────────────────────────────────

// 提取 frontmatter
function extractFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? m[1].replace(/\r/g, '') : null;
}

// 提取 name 字段
function extractName(frontmatter) {
  if (!frontmatter) return null;
  const m = frontmatter.match(/^name:\s*(.+)$/m);
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : null;
}

// 剥离代码块（``` 和 `）
function stripCodeBlocks(text) {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '');
}

// 提取所有 [[link]]
function extractLinks(text) {
  const stripped = stripCodeBlocks(text);
  const links = [];
  for (const m of stripped.matchAll(/\[\[([\w.\-\/]+)\]\]/g)) {
    links.push(m[1]);
  }
  return links;
}

// Levenshtein 编辑距离
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

// 判断是否包含关系
function isSubstring(a, b) {
  return a.includes(b) || b.includes(a);
}

// ─── 构建别名映射 ────────────────────────────────────────────────────────────

function buildAliasMap() {
  const alias = new Map(); // key → { file, scope, ... }
  const conflicts = new Set();

  // 用户记忆
  const userFiles = fs.readdirSync(USER_MEM).filter(f => f.endsWith('.md') && f !== 'MEMORY.md');
  for (const f of userFiles) {
    const stem = f.replace(/\.md$/, '');
    const fmText = extractFrontmatter(fs.readFileSync(path.join(USER_MEM, f), 'utf8'));
    const declared = extractName(fmText);
    
    for (const key of [stem, declared].filter(Boolean)) {
      if (alias.has(key) && alias.get(key).file !== f) {
        conflicts.add(key);
      } else {
        alias.set(key, { file: f, scope: 'user' });
      }
    }
  }

  // 项目记忆
  if (fs.existsSync(PROJ_MEM_BASE)) {
    for (const proj of fs.readdirSync(PROJ_MEM_BASE)) {
      const projMem = path.join(PROJ_MEM_BASE, proj, 'memory');
      if (!fs.existsSync(projMem)) continue;
      const projFiles = fs.readdirSync(projMem).filter(f => f.endsWith('.md') && f !== 'MEMORY.md');
      for (const f of projFiles) {
        const stem = f.replace(/\.md$/, '');
        const fmText = extractFrontmatter(fs.readFileSync(path.join(projMem, f), 'utf8'));
        const declared = extractName(fmText);
        const fullPath = `projects/${proj}/memory/${f}`;
        
        for (const key of [stem, declared].filter(Boolean)) {
          if (alias.has(key) && alias.get(key).file !== f) {
            conflicts.add(key);
          } else {
            alias.set(key, { file: f, fullPath, scope: 'project', project: proj });
          }
        }
      }
    }
  }

  return { alias, conflicts };
}

// ─── 扫描所有链接 ────────────────────────────────────────────────────────────

function scanAllLinks() {
  const { alias, conflicts } = buildAliasMap();
  const resolved = [];
  const dangling = [];

  // 扫描用户记忆
  const userFiles = fs.readdirSync(USER_MEM).filter(f => f.endsWith('.md'));
  for (const f of userFiles) {
    const text = fs.readFileSync(path.join(USER_MEM, f), 'utf8');
    const links = extractLinks(text);
    for (const link of links) {
      if (alias.has(link) && !conflicts.has(link)) {
        resolved.push({ source: f, link, target: alias.get(link) });
      } else {
        dangling.push({ source: f, link, scope: 'user' });
      }
    }
  }

  // 扫描项目记忆
  if (fs.existsSync(PROJ_MEM_BASE)) {
    for (const proj of fs.readdirSync(PROJ_MEM_BASE)) {
      const projMem = path.join(PROJ_MEM_BASE, proj, 'memory');
      if (!fs.existsSync(projMem)) continue;
      const projFiles = fs.readdirSync(projMem).filter(f => f.endsWith('.md'));
      for (const f of projFiles) {
        const text = fs.readFileSync(path.join(projMem, f), 'utf8');
        const links = extractLinks(text);
        for (const link of links) {
          if (alias.has(link) && !conflicts.has(link)) {
            resolved.push({ source: `${proj}/${f}`, link, target: alias.get(link) });
          } else {
            dangling.push({ source: `${proj}/${f}`, link, scope: 'project', project: proj });
          }
        }
      }
    }
  }

  return { resolved, dangling, alias };
}

// ─── 搜索候选 ────────────────────────────────────────────────────────────────

function findCandidates(link, alias) {
  const candidates = [];
  const linkLower = link.toLowerCase();

  for (const [key, value] of alias.entries()) {
    const keyLower = key.toLowerCase();
    
    // 编辑距离 ≤ 3
    if (levenshtein(linkLower, keyLower) <= 3) {
      candidates.push({ key, ...value, distance: levenshtein(linkLower, keyLower) });
      continue;
    }
    
    // 包含关系
    if (isSubstring(linkLower, keyLower)) {
      candidates.push({ key, ...value, distance: -1 }); // -1 表示包含关系
    }
  }

  // 按距离排序（-1 排最后）
  candidates.sort((a, b) => {
    if (a.distance === -1 && b.distance === -1) return 0;
    if (a.distance === -1) return 1;
    if (b.distance === -1) return -1;
    return a.distance - b.distance;
  });

  return candidates;
}

// ─── 备份文件 ────────────────────────────────────────────────────────────────

function backupFile(filePath) {
  try {
    execFileSync('node', [BACKUP_SCRIPT, filePath], { encoding: 'utf8', timeout: 5000 });
    return true;
  } catch (e) {
    console.error(`备份失败: ${filePath}`, e.message);
    return false;
  }
}

// ─── 修复链接 ────────────────────────────────────────────────────────────────

function fixLinksInFile(filePath, replacements) {
  let text = fs.readFileSync(filePath, 'utf8');
  
  for (const { oldLink, newLink } of replacements) {
    const regex = new RegExp(`\\[\\[${oldLink.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\]`, 'g');
    if (newLink) {
      text = text.replace(regex, `[[${newLink}]]`);
    } else {
      // 降级：删除链接标记，保留纯文本
      text = text.replace(regex, oldLink);
    }
  }
  
  fs.writeFileSync(filePath, text, 'utf8');
}

// ─── 主流程 ──────────────────────────────────────────────────────────────────

function main() {
  const mode = process.argv[2];
  
  if (!mode || !['--scan', '--candidates', '--fix'].includes(mode)) {
    console.error('用法: node repair-memory-links.cjs --scan | --candidates | --fix');
    process.exit(1);
  }

  const { resolved, dangling, alias } = scanAllLinks();

  if (mode === '--scan') {
    console.log(`\n可解析链接: ${resolved.length} 条`);
    console.log(`悬空链接: ${dangling.length} 条\n`);
    
    if (dangling.length) {
      console.log('悬空清单:');
      for (const d of dangling) {
        console.log(`  ${d.source}: [[${d.link}]]`);
      }
    }
    
    process.exit(0);
  }

  if (mode === '--candidates') {
    console.log(`\n悬空链接: ${dangling.length} 条\n`);
    
    for (const d of dangling) {
      const candidates = findCandidates(d.link, alias);
      console.log(`${d.source}: [[${d.link}]]`);
      
      if (candidates.length === 0) {
        console.log('  无候选\n');
      } else {
        console.log(`  候选 (${candidates.length}):`);
        for (const c of candidates.slice(0, 5)) {
          const dist = c.distance === -1 ? '包含' : `距离${c.distance}`;
          console.log(`    ${c.file} (${dist})`);
        }
        if (candidates.length > 5) {
          console.log(`    ... 还有 ${candidates.length - 5} 个`);
        }
        console.log();
      }
    }
    
    process.exit(0);
  }

  if (mode === '--fix') {
    console.log(`\n开始修复 ${dangling.length} 条悬空链接...\n`);
    
    // 按源文件分组
    const byFile = new Map();
    for (const d of dangling) {
      const key = d.scope === 'user' ? path.join(USER_MEM, d.source) : path.join(PROJ_MEM_BASE, d.project, 'memory', d.source.split('/').pop());
      if (!byFile.has(key)) byFile.set(key, []);
      byFile.get(key).push(d);
    }
    
    // 备份所有待改文件
    console.log('备份文件...');
    for (const filePath of byFile.keys()) {
      if (!backupFile(filePath)) {
        console.error(`备份失败，中止: ${filePath}`);
        process.exit(1);
      }
    }
    console.log(`已备份 ${byFile.size} 个文件\n`);
    
    // 修复
    let fixedCount = 0;
    let degradedCount = 0;
    
    for (const [filePath, items] of byFile.entries()) {
      const replacements = [];
      
      for (const item of items) {
        const candidates = findCandidates(item.link, alias);
        
        if (candidates.length === 1) {
          // 唯一候选：重指向
          const c = candidates[0];
          let newLink;
          
          if (c.scope === 'user') {
            // 候选在用户记忆：直接用文件名
            newLink = c.file.replace(/\.md$/, '');
          } else if (item.scope === 'project' && item.project === c.project) {
            // 候选在同一项目：用文件名
            newLink = c.file.replace(/\.md$/, '');
          } else {
            // 候选在不同项目：降级
            replacements.push({ oldLink: item.link, newLink: null });
            degradedCount++;
            console.log(`  ${item.source}: [[${item.link}]] → ${item.link} (降级，跨项目)`);
            continue;
          }
          
          replacements.push({ oldLink: item.link, newLink });
          fixedCount++;
          console.log(`  ${item.source}: [[${item.link}]] → [[${newLink}]]`);
        } else {
          // 无候选或多候选：降级
          replacements.push({ oldLink: item.link, newLink: null });
          degradedCount++;
          console.log(`  ${item.source}: [[${item.link}]] → ${item.link} (降级)`);
        }
      }
      
      fixLinksInFile(filePath, replacements);
    }
    
    console.log(`\n修复完成: 重指向 ${fixedCount} 条, 降级 ${degradedCount} 条`);
    console.log('请运行 verify-global-setup.js 验证结果\n');
    
    process.exit(0);
  }
}

main();
