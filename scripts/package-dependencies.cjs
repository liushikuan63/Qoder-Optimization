'use strict';
const fs = require('fs');
const path = require('path');

function dependenciesFor(root, entry) {
  // First-party workflows name installed helpers, rather than shipping another
  // private copy inside the skill. Selecting the workflow includes its runtime.
  const skillRuntime = {
    'skill:secret-vault': ['script:secret-vault.cjs', 'script:secret-patterns.cjs', 'script:secret-vault-guard.js', 'script:secret-leak-guard.js', 'script:prompt-secret-guard.js'],
    'skill:parallel-orchestration': ['script:parallel-context.cjs', 'script:parallel-plan.cjs', 'script:parallel-write.cjs'],
    'skill:concurrent-edit-attribution-check': ['script:backup-file.js'],
    'skill:production-readiness-audit': ['script:readiness-report-check.cjs'],
    'skill:self-evolution': ['script:carrier-preflight.cjs'],
    'skill:skills-router': ['script:skill-load.cjs'],
    'skill:windows-gitbash-command-safety': ['script:shell-boundary-probe.cjs'],
  };
  const commandRuntime = {
    'command:mcp-toggle': ['script:mcp-toggle.cjs'],
  };
  const scriptRuntime = {
    'script:prune-merged-skills.cjs': ['script:merged-skills.json'],
    'script:clarify-contract.test.js': ['command:clarify', 'command:grill-me'],
    'script:cua-cursor-guard.test.js': ['script:post-tool-dispatcher.js'],
    'script:session-budget.test.js': ['script:session-budget.js'],
  };
  if (entry.category === 'skill') return skillRuntime[entry.id] || [];
  if (entry.category === 'command') return commandRuntime[entry.id] || [];
  if (entry.category !== 'script' || entry.install?.mode === 'copy-directory' || !/\.[cm]?js$/.test(entry.source || '')) return [];
  const source = path.join(root, entry.source);
  const text = fs.readFileSync(source, 'utf8');
  const ids = new Set(scriptRuntime[entry.id] || []);
  for (const match of text.matchAll(/require\(['"](\.\/[^'"]+)['"]\)/g)) {
    let file;
    try { file = require.resolve(path.resolve(path.dirname(source), match[1])); }
    catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
      if (!/\.test\.[cm]?js$/.test(source)) throw new Error('包内缺少脚本依赖：' + path.basename(match[1]));
      continue;
    }
    const relative = path.relative(path.resolve(root, 'scripts'), file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('依赖路径越界');
    ids.add('script:' + relative.split(path.sep)[0]);
  }
  for (const match of text.matchAll(/path\.join\((?:__dirname|SCRIPTS),\s*['"]([A-Za-z0-9_.-]+\.(?:cjs|js|sh))['"]\)/g)) {
    const file = path.join(root, 'scripts', match[1]);
    if (fs.existsSync(file)) ids.add('script:' + match[1]);
    else if (!/\.test\.[cm]?js$/.test(source)) throw new Error('包内缺少运行依赖：' + match[1]);
  }
  for (const match of text.matchAll(/resolveSkillFile\(['"]([a-z0-9-]+)['"]/g)) ids.add('skill:' + match[1]);
  ids.delete(entry.id);
  return [...ids].sort();
}

module.exports = { dependenciesFor };
