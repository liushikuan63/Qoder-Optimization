#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const SECRET_PATTERNS = [
  { name: 'password-assignment', pattern: /(?:password|passwd|pwd)\s*[=:]\s*['"][^'"]{8,}['"]/i, severity: 'high', description: '硬编码密码赋值' },
  { name: 'api-key-assignment', pattern: /(?:api[_-]?key|apikey)\s*[=:]\s*['"][A-Za-z0-9_\-]{16,}['"]/i, severity: 'high', description: '硬编码 API Key' },
  { name: 'token-assignment', pattern: /(?:token|access[_-]?token|auth[_-]?token)\s*[=:]\s*['"][A-Za-z0-9_\-\.]{20,}['"]/i, severity: 'high', description: '硬编码 Token' },
  { name: 'secret-assignment', pattern: /(?:secret|client[_-]?secret)\s*[=:]\s*['"][^'"]{16,}['"]/i, severity: 'high', description: '硬编码 Secret' },
  { name: 'private-key-block', pattern: /-----BEGIN (?:RSA |EC |DSA )?PRIVATE KEY-----/, severity: 'critical', description: '私钥块' },
  { name: 'aws-access-key', pattern: /AKIA[0-9A-Z]{16}/, severity: 'critical', description: 'AWS Access Key ID' },
  { name: 'connection-string-with-password', pattern: /(?:mongodb|postgres|mysql|redis):\/\/[^:]+:[^@]+@/i, severity: 'high', description: '含密码的连接字符串' },
  { name: 'env-file-secret', pattern: /^(?:DB_PASSWORD|API_KEY|SECRET_KEY|ACCESS_TOKEN)=.+$/m, severity: 'high', description: '.env 文件中的秘密' }
];

const SCAN_EXTENSIONS = new Set(['.js','.ts','.jsx','.tsx','.mjs','.cjs','.java','.py','.go','.rb','.php','.cs','.yml','.yaml','.json','.xml','.properties','.ini','.conf','.config','.env','.sh','.bash','.bat','.cmd','.ps1','.sql','.md','.txt']);
const EXCLUDE_DIRS = new Set(['node_modules','.git','.svn','.hg','dist','build','target','out','.idea','.vscode','.vs','coverage','__pycache__','.cache','vendor','bin','obj']);
const EXCLUDE_FILES = new Set(['package-lock.json','yarn.lock','pnpm-lock.yaml','README.md','CHANGELOG.md','LICENSE']);

function shouldExcludeDir(d) { return EXCLUDE_DIRS.has(d) || d.startsWith('.'); }
function shouldExcludeFile(f) { if (EXCLUDE_FILES.has(f)) return true; const e = path.extname(f).toLowerCase(); return !SCAN_EXTENSIONS.has(e) && !f.startsWith('.'); }

function scanFile(fp) {
  const findings = [];
  try {
    const content = fs.readFileSync(fp, 'utf-8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const p of SECRET_PATTERNS) {
        const m = p.pattern.exec(line);
        if (m) {
          findings.push({ file: fp, line: i+1, column: m.index+1, pattern: p.name, severity: p.severity, description: p.description, context: line.substring(Math.max(0,m.index-20), Math.min(line.length,m.index+m[0].length+20)) });
        }
      }
    }
  } catch (e) {}
  return findings;
}

function scanDirectory(targetDir) {
  const start = Date.now();
  const findings = [];
  const scanned = [];
  const types = new Set();
  let total = 0;
  function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const fp = path.join(dir, e.name);
      if (e.isDirectory()) { if (!shouldExcludeDir(e.name)) walk(fp); }
      else if (e.isFile()) {
        total++;
        if (!shouldExcludeFile(e.name)) {
          types.add(path.extname(e.name).toLowerCase() || e.name);
          scanned.push(fp);
          findings.push(...scanFile(fp));
        }
      }
    }
  }
  walk(targetDir);
  return { findings, coverage: { scannedFiles: scanned.length, totalFiles: total, excludedDirs: Array.from(EXCLUDE_DIRS), fileTypes: Array.from(types).sort() }, scanTime: Date.now() - start };
}

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log('用法: node secret-scan.cjs <目标目录> [--output <输出文件>]');
  process.exit(0);
}
const targetDir = args[0];
let outputFile = null;
const idx = args.indexOf('--output');
if (idx !== -1 && args[idx+1]) outputFile = args[idx+1];
if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
  console.error(`错误: 目标目录不存在: ${targetDir}`);
  process.exit(1);
}
const result = scanDirectory(targetDir);
const json = JSON.stringify(result, null, 2);
if (outputFile) { fs.writeFileSync(outputFile, json, 'utf-8'); console.log(`扫描完成: ${result.findings.length} 个发现，结果已写入 ${outputFile}`); }
else console.log(json);
process.exit(result.findings.some(f => f.severity === 'critical' || f.severity === 'high') ? 1 : 0);
