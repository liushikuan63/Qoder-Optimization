'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const installer = path.join(root, 'scripts/install-package.cjs');
const { BASE_IDS } = require(installer);
const { dependenciesFor } = require('../scripts/package-dependencies.cjs');
const { isPublicFile } = require('../scripts/pack-share-extras.cjs');

function fixture(t, tempRoot = os.tmpdir()) {
  const home = fs.mkdtempSync(path.join(tempRoot, 'qo-package-activation-'));
  const client = path.join(home, 'client'); fs.mkdirSync(client);
  const temp = path.join(home, 'temp'); fs.mkdirSync(temp);
  const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client, TEMP: temp, TMP: temp, TMPDIR: temp, CONTINUITY_STORE: path.join(home, 'store') };
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8'));
  if (!catalog.entries.some(entry => entry.id === 'script:capability-advisor.cjs')) catalog.entries.push({ id: 'script:capability-advisor.cjs', name: 'capability-advisor.cjs', source: 'scripts/capability-advisor.cjs', category: 'script', status: 'shipped', install: { mode: 'copy-file' } });
  const entries = [], seen = new Set();
  const visit = id => {
    if (seen.has(id)) return; seen.add(id);
    const entry = catalog.entries.find(item => item.id === id); assert.ok(entry, id);
    dependenciesFor(root, entry).forEach(visit); entries.push(entry);
  };
  BASE_IDS.forEach(visit);
  entries.push({ id: 'script:fixture-update.js', name: 'fixture-update.js', category: 'script', status: 'shipped', source: 'scripts/fixture-update.js', install: { mode: 'copy-file' } });
  for (const name of ['office-docs', 'write-repowiki', 'fixture-specialized']) entries.push({ id: 'skill:' + name, name, category: 'skill', tier: 'library', status: 'shipped', source: 'skills/' + name, description: 'fixture capability', install: { mode: 'copy-skill', tier: 'library' } });
  const packageAt = (label, version) => {
    const pkg = path.join(home, label); fs.mkdirSync(pkg);
    for (const entry of entries) {
      const target = path.join(pkg, entry.source); fs.mkdirSync(path.dirname(target), { recursive: true });
      if (entry.id === 'script:fixture-update.js') fs.writeFileSync(target, 'console.log(' + JSON.stringify(version) + ');\n');
      else if (['skill:office-docs', 'skill:write-repowiki', 'skill:fixture-specialized'].includes(entry.id)) { fs.mkdirSync(target); fs.writeFileSync(path.join(target, 'SKILL.md'), '---\nname: ' + entry.name + '\ndescription: fixture capability\n---\nFixture.\n'); }
      else fs.cpSync(path.join(root, entry.source), target, { recursive: true, force: false, errorOnExist: true, filter: file => isPublicFile(path.relative(root, file).split(path.sep).join('/')) });
    }
    const file = path.join(pkg, 'catalog.json'); fs.writeFileSync(file, JSON.stringify({ schema: 1, package: { name: 'Qoder-Optimization', version }, entries }));
    return { root: pkg, catalog: file };
  };
  const old = packageAt('old-package', 'old-fixture'), next = packageAt('next-package', 'new-fixture');
  t.after(() => { assert.ok(path.resolve(home).startsWith(path.resolve(tempRoot) + path.sep)); fs.rmSync(home, { recursive: true, force: true }); });
  const run = (args = [], extra = {}) => spawnSync(process.execPath, [installer, '--profile', 'routing', '--client-root', client, '--catalog', next.catalog, ...args], { env, encoding: 'utf8', input: '', timeout: 120000, ...extra });
  const put = (rel, value) => { const file = path.join(client, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file; };
  return { home, client, env, old, next, run, put };
}

test('activation fixture follows the host temporary directory by default', t => {
  const selected = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-host-temp-'));
  t.after(() => fs.rmSync(selected, { recursive: true, force: true }));
  const original = os.tmpdir;
  try {
    os.tmpdir = () => selected;
    const f = fixture(t);
    assert.equal(path.dirname(f.home), path.resolve(selected));
  } finally { os.tmpdir = original; }
});

test('routing preview reports the actual complete-profile hook count', t => {
  const f = fixture(t);
  const result = f.run(['--dry-run']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { HOOKS, CORE_SKILLS } = require('../scripts/workflow-profile.cjs');
  assert.ok(result.stdout.includes(CORE_SKILLS.length + '个核心技能与' + (HOOKS.length + 1) + '条hook'), result.stdout);
});

test('installer help reports the actual complete-profile hook count', t => {
  const f = fixture(t);
  const result = f.run(['--help']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { HOOKS, CORE_SKILLS } = require('../scripts/workflow-profile.cjs');
  assert.ok(result.stdout.includes(CORE_SKILLS.length + '公开核心技能/规则/' + (HOOKS.length + 1) + '条exec hook'), result.stdout);
  assert.deepEqual(fs.readdirSync(f.client), []);
});

function designAssetsFixture(t) {
  const f = fixture(t);
  const entry = { id: 'skill:design-taste-frontend', name: 'design-taste-frontend', category: 'skill', tier: 'library', status: 'shipped', source: 'skills/design-taste-frontend', description: 'Optional design assets fixture', install: { mode: 'copy-skill', tier: 'library' } };
  for (const pkg of [f.old, f.next]) {
    const catalog = JSON.parse(fs.readFileSync(pkg.catalog, 'utf8'));
    catalog.entries.push(entry);
    fs.writeFileSync(pkg.catalog, JSON.stringify(catalog));
    const skill = path.join(pkg.root, entry.source);
    fs.mkdirSync(path.join(skill, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: design-taste-frontend\ndescription: Optional design assets fixture\n---\nRules remain without assets.\n');
    fs.writeFileSync(path.join(skill, 'scripts/probe.cjs'), 'process.stdout.write(require("node:fs").readFileSync(require("node:path").join(__dirname, "../assets/system.css")));\n');
  }
  const asset = path.join(f.next.root, entry.source, 'assets/system.css');
  fs.mkdirSync(path.dirname(asset));
  fs.writeFileSync(asset, 'body { color: black; }\n');
  const runDesign = (pkg, args) => spawnSync(process.execPath, [installer, '--profile', 'routing', '--client-root', f.client, '--catalog', pkg.catalog, '--install', entry.id, '--json', ...args], { env: f.env, encoding: 'utf8', input: '', timeout: 120000 });
  return { ...f, runDesign };
}

for (const tier of ['library', 'core']) test('design assets can be added after core-only install without changing ' + tier + ' tier', t => {
  const f = designAssetsFixture(t);
  const initial = f.runDesign(f.old, ['--yes', ...(tier === 'core' ? ['--resident', 'skill:design-taste-frontend'] : [])]);
  assert.equal(initial.status, 0, initial.stdout + initial.stderr);
  const skill = path.join(f.client, tier === 'core' ? 'skills' : 'skills-library', 'design-taste-frontend');
  assert.equal(fs.existsSync(path.join(skill, 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(skill, 'assets')), false);
  const preview = f.runDesign(f.next, ['--dry-run', '--previous-catalog', f.old.catalog]);
  assert.equal(preview.status, 0, preview.stdout + preview.stderr);
  assert.equal(JSON.parse(preview.stdout).plan.items.find(item => item.id === 'skill:design-taste-frontend').action, 'UPDATE');
  assert.equal(fs.existsSync(path.join(skill, 'assets')), false);
  const update = f.runDesign(f.next, ['--yes', '--previous-catalog', f.old.catalog]);
  assert.equal(update.status, 0, update.stdout + update.stderr);
  assert.equal(fs.readFileSync(path.join(skill, 'assets/system.css'), 'utf8'), 'body { color: black; }\n');
  assert.equal(fs.existsSync(path.join(f.client, tier === 'core' ? 'skills-library' : 'skills', 'design-taste-frontend')), false);
  const probe = spawnSync(process.execPath, [path.join(skill, 'scripts/probe.cjs')], { env: f.env, encoding: 'utf8' });
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(probe.stdout, 'body { color: black; }\n');
});

test('design add-on installation preserves local edits instead of forcing replacement', t => {
  const f = designAssetsFixture(t);
  const initial = f.runDesign(f.old, ['--yes']);
  assert.equal(initial.status, 0, initial.stdout + initial.stderr);
  const file = path.join(f.client, 'skills-library/design-taste-frontend/SKILL.md');
  fs.appendFileSync(file, '\nLocal design guidance.\n');
  const local = fs.readFileSync(file, 'utf8');
  const preview = f.run(['--dry-run', '--previous-catalog', f.old.catalog, '--json']);
  assert.equal(preview.status, 0, preview.stdout + preview.stderr);
  assert.equal(JSON.parse(preview.stdout).plan.items.find(item => item.id === 'skill:design-taste-frontend').action, 'REVIEW_UPDATE');
  const result = f.runDesign(f.next, ['--yes', '--previous-catalog', f.old.catalog]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /需要先审阅本地差异/);
  assert.equal(fs.readFileSync(file, 'utf8'), local);
  assert.equal(fs.existsSync(path.join(path.dirname(file), 'assets')), false);
});

test('a merged design package cold-installs the assets and a later core-only update removes them', t => {
  const f = designAssetsFixture(t);
  const initial = f.runDesign(f.next, ['--yes']);
  assert.equal(initial.status, 0, initial.stdout + initial.stderr);
  const asset = path.join(f.client, 'skills-library/design-taste-frontend/assets/system.css');
  assert.equal(fs.existsSync(asset), true);
  fs.appendFileSync(path.join(f.old.root, 'skills/design-taste-frontend/SKILL.md'), '\nUpdated design rules without materials.\n');
  const update = f.runDesign(f.old, ['--yes', '--previous-catalog', f.next.catalog]);
  assert.equal(update.status, 0, update.stdout + update.stderr);
  assert.equal(JSON.parse(update.stdout).plan.items.find(item => item.id === 'skill:design-taste-frontend').action, 'UPDATE');
  assert.equal(fs.existsSync(asset), false);
  assert.equal(fs.existsSync(path.join(path.dirname(path.dirname(asset)), 'SKILL.md')), true);
});

function mcpToggleFixture(t) {
  const sources = ['commands/mcp-toggle.md', ...['mcp-toggle.cjs', 'backup-file.js', 'client-root.js', 'capability-roots.cjs'].map(name => 'scripts/' + name)];
  const frozen = new Map(sources.map(source => [source, fs.readFileSync(path.join(root, source))]));
  const entries = JSON.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8')).entries.filter(entry => frozen.has(entry.source));
  assert.equal(entries.length, sources.length);
  const f = fixture(t);
  for (const pkg of [f.old, f.next]) {
    const catalog = JSON.parse(fs.readFileSync(pkg.catalog, 'utf8'));
    for (const entry of entries) {
      if (!catalog.entries.some(item => item.id === entry.id)) catalog.entries.push(entry);
      const target = path.join(pkg.root, entry.source);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, frozen.get(entry.source));
    }
    // Exercise the live resolver, not dependencies from a regenerated catalog.
    for (const entry of catalog.entries) delete entry.dependencies;
    fs.writeFileSync(pkg.catalog, JSON.stringify(catalog));
  }
  return { ...f, frozen };
}

test('mcp-toggle command cold install includes its runtime and lists only the explicit CN client', t => {
  const f = mcpToggleFixture(t), client = path.join(f.home, '.qoder-cn'), international = path.join(f.home, '.qoder');
  fs.mkdirSync(client); fs.mkdirSync(international);
  const env = { ...f.env, QODER_HOME: client };
  assert.deepEqual(fs.readdirSync(client), []);
  const installed = spawnSync(process.execPath, [path.join(f.next.root, 'scripts/pkg-catalog.cjs'), 'install', 'command:mcp-toggle', '--catalog', f.next.catalog, '--apply'], {
    env, cwd: f.home, encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  for (const [source, bytes] of f.frozen) {
    const target = path.join(client, source);
    assert.equal(fs.existsSync(target), true, 'cold command install missing runtime: ' + source);
    assert.ok(fs.readFileSync(target).equals(bytes), source + ' must match the frozen package');
  }
  const settings = new Map([
    [client, Buffer.from(JSON.stringify({ mcpServers: { 'fixture-cn-only': { command: 'fixture-cn', disabled: false } } }))],
    [international, Buffer.from(JSON.stringify({ mcpServers: { 'fixture-international-only': { command: 'fixture-international', disabled: true } } }))],
  ]);
  for (const [dir, bytes] of settings) fs.writeFileSync(path.join(dir, 'settings.json'), bytes);
  delete env.QODER_HOME;
  const list = dir => spawnSync(process.execPath, [path.join(client, 'scripts/mcp-toggle.cjs'), '--list', '--config-dir', dir, '--json'], {
    env, cwd: f.home, encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  const cn = list(client);
  assert.equal(cn.status, 0, cn.stdout + cn.stderr);
  const result = JSON.parse(cn.stdout);
  assert.equal(result.sides.length, 1);
  assert.equal(result.sides[0].root, path.resolve(client));
  assert.deepEqual(result.sides[0].servers.map(server => server.name), ['fixture-cn-only']);
  assert.doesNotMatch(cn.stdout, /fixture-international-only/);
  const other = list(international);
  assert.equal(other.status, 0, other.stdout + other.stderr);
  assert.deepEqual(JSON.parse(other.stdout).sides[0].servers.map(server => server.name), ['fixture-international-only']);
  for (const [dir, bytes] of settings) {
    assert.ok(fs.readFileSync(path.join(dir, 'settings.json')).equals(bytes), '--list must preserve settings bytes');
    assert.equal(fs.readdirSync(dir).some(name => name.startsWith('settings.json.bak')), false);
  }
});

test('mcp-toggle command routing preview includes runtime only when explicitly selected', t => {
  const f = mcpToggleFixture(t);
  const preview = extra => f.run(['--dry-run', '--skills-scope', 'base', '--json', ...extra]);
  const unselected = preview([]);
  assert.equal(unselected.status, 0, unselected.stdout + unselected.stderr);
  assert.equal(JSON.parse(unselected.stdout).plan.changes.some(item => ['command:mcp-toggle', 'script:mcp-toggle.cjs'].includes(item.id)), false);
  const selected = preview(['--install', 'command:mcp-toggle']);
  assert.equal(selected.status, 0, selected.stdout + selected.stderr);
  const result = JSON.parse(selected.stdout);
  assert.equal(result.status, 'DRY_RUN');
  for (const id of ['command:mcp-toggle', 'script:mcp-toggle.cjs', 'script:backup-file.js', 'script:client-root.js', 'script:capability-roots.cjs']) {
    assert.equal(result.plan.changes.some(item => item.id === id), true, 'routing preview missing runtime: ' + id);
  }
  assert.deepEqual(fs.readdirSync(f.client), []);
});

test('mcp-toggle command runtime dependencies use an explicit allowlist without reading Markdown', () => {
  const absentRoot = path.join(root, 'nonexistent-command-fixture');
  assert.deepEqual(dependenciesFor(absentRoot, { id: 'command:mcp-toggle', category: 'command', source: 'commands/not-readable.md' }), ['script:mcp-toggle.cjs']);
  for (const id of ['command:other', 'command:untrusted-mcp-toggle']) {
    assert.deepEqual(dependenciesFor(absentRoot, { id, category: 'command', source: 'commands/mcp-toggle.md' }), []);
  }
  assert.deepEqual(dependenciesFor(absentRoot, { id: 'agent:mcp-toggle', category: 'agent', source: 'commands/mcp-toggle.md' }), []);
});

test('mcp-toggle command documentation binds every invocation to a confirmed client root', () => {
  const text = fs.readFileSync(path.join(root, 'commands/mcp-toggle.md'), 'utf8');
  assert.doesNotMatch(text, /node\s+["']?~\/\.qoder\/scripts\/mcp-toggle\.cjs/);
  assert.match(text, /当前命令实际所属的客户端根/);
  assert.match(text, /<CLIENT_ROOT>.*(?:解析|替换)/s);
  assert.match(text, /根目录不确定.*先确认/s);
  assert.match(text, /\.qoder-cn/);
  assert.match(text, /不.*回退.*国际版/);
  const commands = text.split(/\r?\n/).filter(line => /^node\s/.test(line));
  assert.ok(commands.length >= 3, 'document list, disable and enable as concrete bound invocations');
  for (const command of commands) {
    assert.match(command, /^node "<CLIENT_ROOT>\/scripts\/mcp-toggle\.cjs" /);
    assert.ok(command.includes('--config-dir "<CLIENT_ROOT>"'), command);
    assert.doesNotMatch(command, /--both/);
  }
  for (const action of ['--list', '--disable', '--enable']) assert.ok(commands.some(command => command.includes(action)), action);
  assert.match(text, /--both.*明确选择/);
  assert.match(text, /不.*跨文件.*事务/);
  assert.match(text, /--list.*--enable.*--disable/);
  assert.match(text, /备份/);
  assert.match(text, /回滚/);
  assert.match(text, /不能.*卸载当前会话/);
});

test('installed skill catalog follows base-scope install, direct install and tier changes', t => {
  const f = fixture(t);
  const check = () => {
    const r = spawnSync(process.execPath, [path.join(f.client, 'scripts/build-skills-index.cjs'), '--check'], { env: f.env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  const installed = f.run(['--yes', '--skills-scope', 'base', '--json']);
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  check();
  const selected = spawnSync(process.execPath, [path.join(root, 'scripts/pkg-catalog.cjs'), 'install', 'skill:fixture-specialized', '--catalog', f.next.catalog, '--apply'], { env: f.env, encoding: 'utf8', timeout: 60000 });
  assert.equal(selected.status, 0, selected.stdout + selected.stderr);
  check();
  for (const flag of ['--promote', '--demote']) {
    const moved = spawnSync(process.execPath, [path.join(root, 'scripts/tier-skills.cjs'), flag, 'fixture-specialized', '--apply'], { env: f.env, encoding: 'utf8', timeout: 60000 });
    assert.equal(moved.status, 0, moved.stdout + moved.stderr);
    check();
  }
});

test('pkg-catalog installs the complete pre-tool dispatcher runtime into an empty client', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-dispatcher-install-'));
  const client = path.join(home, "client ' dollar$ 中文"), state = path.join(home, 'state');
  fs.mkdirSync(client);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client,
    PRE_TOOL_DISPATCHER_STATE_DIR: state, HUGE_OUTPUT_GUARD_STATE_DIR: path.join(home, 'hog-state'), PRE_TOOL_DISPATCHER_DUMP: '0' };
  assert.deepEqual(fs.readdirSync(client), []);
  const installed = spawnSync(process.execPath, [path.join(root, 'scripts/pkg-catalog.cjs'), 'install', 'script:pre-tool-dispatcher.js', '--catalog', path.join(root, 'catalog.json'), '--apply'], {
    env, cwd: home, encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  const run = (command, mode = 'deny') => spawnSync(process.execPath, [path.join(client, 'scripts/pre-tool-dispatcher.js')], {
    env: { ...env, HOG_MODE: mode }, cwd: home, input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  const ledger = () => fs.readFileSync(path.join(state, 'decisions.log'), 'utf8');
  const denied = run('grep -rn needle .');
  assert.equal(denied.status, 0, denied.stderr);
  assert.ok(denied.stdout.trim(), 'installed dispatcher must deny the unbounded command; ledger=' + ledger());
  const output = JSON.parse(denied.stdout);
  assert.equal(output.decision, 'block');
  assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(ledger(), /hit\|huge-output-guard\|Bash/);
  const guards = ['edit-guard.js', 'huge-output-guard.js', 'commit-scope-guard.js', 'cua-cursor-guard.js', 'risky-match-guard.js', 'win-path-guard.js'];
  const entry = JSON.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8')).entries.find(item => item.id === 'script:pre-tool-dispatcher.js');
  const dependencies = dependenciesFor(root, entry);
  for (const script of guards) {
    assert.ok(dependencies.includes('script:' + script), 'dependency closure: ' + script);
    assert.ok(fs.readFileSync(path.join(client, 'scripts', script)).equals(fs.readFileSync(path.join(root, 'scripts', script))), script);
  }
  const rewritten = run('grep -rn needle .', 'rewrite');
  assert.equal(rewritten.status, 0, rewritten.stderr);
  const allowed = JSON.parse(rewritten.stdout).hookSpecificOutput;
  assert.equal(allowed.permissionDecision, 'allow');
  assert.equal(allowed.updatedInput.command, 'grep -rn needle . | head -100');
  for (const command of ['grep -rn needle . | head -20', 'git status --short']) {
    const passed = run(command);
    assert.equal(passed.status, 0, passed.stderr);
    assert.equal(passed.stdout.trim(), '', command);
  }
  assert.doesNotMatch(ledger(), /skip-missing|skip-error/);
});

test('pkg-catalog installs post-tool image-detail routing into an empty client', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-post-dispatcher-install-'));
  const client = path.join(home, "client ' dollar$ 中文"), state = path.join(home, 'state');
  fs.mkdirSync(client);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: client, POST_TOOL_DISPATCHER_STATE_DIR: state };
  const installed = spawnSync(process.execPath, [path.join(root, 'scripts/pkg-catalog.cjs'), 'install', 'script:post-tool-dispatcher.js', '--catalog', path.join(root, 'catalog.json'), '--apply'], {
    env, cwd: home, encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  const target = path.join(client, 'scripts/image-detail-trigger.js');
  assert.ok(fs.readFileSync(target).equals(fs.readFileSync(path.join(root, 'scripts/image-detail-trigger.js'))));
  const run = file => spawnSync(process.execPath, [path.join(client, 'scripts/post-tool-dispatcher.js')], {
    env, cwd: home, input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: path.join(home, file) }, tool_response: { ok: true } }),
    encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  const image = run('detail.png');
  assert.equal(image.status, 0, image.stderr);
  assert.match(JSON.parse(image.stdout).hookSpecificOutput.additionalContext, /精确识图·主动触发/);
  const text = run('detail.txt');
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout.trim(), '');
  assert.doesNotMatch(fs.readFileSync(path.join(state, 'decisions.log'), 'utf8'), /skip-missing|skip-error/);
});

test('new install selects model workflow while an existing route selection survives reconciliation', t => {
  const f = fixture(t), target = path.join(f.client, 'scripts/rules-reminder.js');
  const { settingsFor } = require(installer);
  const fresh = JSON.parse(settingsFor(null, target).bytes);
  assert.match(fresh.hooks.UserPromptSubmit[0].hooks[0].command, /--workflow-mode model$/);
  const settings = JSON.parse(JSON.stringify(fresh));
  settings.hooks.UserPromptSubmit[0].hooks[0].command = settings.hooks.UserPromptSubmit[0].hooks[0].command.replace(' --workflow-mode model', ' --workflow-mode route');
  settings.permissions = { fixture: 'unchanged' };
  const bytes = Buffer.from(JSON.stringify(settings));
  const result = settingsFor(bytes, target);
  assert.equal(result.state, 'KEEP');
  assert.deepEqual(JSON.parse(result.bytes), settings);
  assert.equal(bytes.toString(), JSON.stringify(settings));
});

test('installer refuses invalid workflow flags rather than reverting the selected mode', t => {
  const f = fixture(t), target = path.join(f.client, 'scripts/rules-reminder.js');
  const { settingsFor } = require(installer);
  for (const flags of [' --workflow-mode automatic', ' --workflow-mode model --workflow-mode route', ' --workflow-mode model --unexpected']) {
    const settings = JSON.parse(settingsFor(null, target).bytes);
    settings.hooks.UserPromptSubmit[0].hooks[0].command += flags;
    assert.throws(() => settingsFor(Buffer.from(JSON.stringify(settings)), target), /冲突/);
  }
});

test('clean installed model workflow has its validators and remains selected on reinstallation', t => {
  const f = fixture(t);
  const first = f.run(['--yes', '--json']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const file = path.join(f.client, 'settings.json'), settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(settings.hooks.UserPromptSubmit[0].hooks[0].command, /--workflow-mode model$/);
  const next = f.run(['--yes', '--json']);
  assert.equal(next.status, 0, next.stdout + next.stderr);
  const selected = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(selected.hooks.UserPromptSubmit[0].hooks[0].command, /--workflow-mode model$/);
  assert.equal(selected.hooks.UserPromptSubmit.length, 1);
  for (const name of ['parallel-plan.cjs', 'verification-policy.cjs']) assert.equal(fs.existsSync(path.join(f.client, 'scripts', name)), true, name);
  const result = spawnSync(process.execPath, [path.join(f.client, 'scripts/rules-reminder.js'), '--client-root', f.client, '--workflow-mode', 'model'], {
    env: f.env, input: JSON.stringify({ prompt: '分别核对两个入口后再实施', session_id: 'installed-workflow', cwd: f.home }), encoding: 'utf8', timeout: 20000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /WORKFLOW_CONTEXT/);
  assert.doesNotMatch(result.stderr, /WORKFLOW_NOTE_UNAVAILABLE/);
});

test('explicit workflow mode switches an existing selection and rejects invalid values', t => {
  const f = fixture(t), target = path.join(f.client, 'scripts/rules-reminder.js');
  const { settingsFor, parseArgs } = require(installer);
  const route = JSON.parse(settingsFor(null, target, 'route').bytes);
  assert.match(route.hooks.UserPromptSubmit[0].hooks[0].command, /--workflow-mode route$/);
  const switched = settingsFor(Buffer.from(JSON.stringify(route)), target, 'model');
  assert.equal(switched.state, 'UPDATE');
  assert.match(JSON.parse(switched.bytes).hooks.UserPromptSubmit[0].hooks[0].command, /--workflow-mode model$/);
  assert.equal(parseArgs(['--workflow-mode', 'model']).workflowMode, 'model');
  for (const argv of [['--workflow-mode', 'automatic'], ['--workflow-mode', 'model', '--workflow-mode', 'route'], ['--workflow-mode']]) {
    assert.throws(() => parseArgs(argv), /workflow-mode/);
  }
});

test('private activation metadata keeps owner-only permissions on POSIX', { skip: process.platform === 'win32' }, t => {
  const f = fixture(t), file = f.put('settings.json', '{"fixtureSecret":"private"}'); fs.chmodSync(file, 0o600);
  const runner = path.join(f.home, 'private-modes.cjs');
  fs.writeFileSync(runner, `process.umask(0o022);const installer=require(${JSON.stringify(installer)});installer.apply(installer.prepare({profile:'routing',client:${JSON.stringify(f.client)},catalogFile:${JSON.stringify(f.next.catalog)}}),{yes:true});`);
  const r = spawnSync(process.execPath, [runner], { env: f.env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const name of ['settings.json', 'share-package.json', 'skills-index.json', 'package-activation.json']) assert.equal(fs.statSync(path.join(f.client, name)).mode & 0o777, 0o600, name);
});

test('default and explicit dry-run are read-only, even without SQLite', t => {
  const f = fixture(t), preload = path.join(f.home, 'no-sqlite.cjs');
  fs.writeFileSync(preload, `const Module=require('node:module'),load=Module._load;Module._load=function(request,...args){if(request==='node:sqlite')throw new Error('SQLite must remain optional');return load.call(this,request,...args);};`);
  for (const args of [[], ['--yes', '--dry-run']]) {
    const r = f.run([...args, '--json'], { env: { ...f.env, NODE_OPTIONS: '--require ' + preload } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(JSON.parse(r.stdout).status, 'DRY_RUN');
    assert.deepEqual(fs.readdirSync(f.client), []);
    assert.equal(fs.existsSync(f.env.CONTINUITY_STORE), false);
  }
});

test('--yes activates routing without SQLite and base scope leaves new optional capabilities pending', t => {
  const f = fixture(t), preload = path.join(f.home, 'no-sqlite.cjs');
  fs.writeFileSync(preload, `const Module=require('node:module'),load=Module._load;Module._load=function(request,...args){if(request==='node:sqlite')throw new Error('SQLite must remain optional');return load.call(this,request,...args);};`);
  const r = f.run(['--yes', '--skills-scope', 'base', '--json'], { env: { ...f.env, NODE_OPTIONS: '--require ' + preload } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.ready, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.client, 'share-package.json'))).catalog, f.next.catalog);
  const settings = JSON.parse(fs.readFileSync(path.join(f.client, 'settings.json')));
  assert.equal(settings.hooks.UserPromptSubmit.length, 1);
  assert.match(settings.hooks.UserPromptSubmit[0].hooks[0].command, /rules-reminder\.js" --client-root "/);
  for (const file of ['rules-reminder.js', 'capability-advisor.cjs', 'pkg-catalog.cjs', 'skill-load.cjs', 'build-skills-index.cjs']) assert.equal(fs.existsSync(path.join(f.client, 'scripts', file)), true, file);
  assert.equal(fs.existsSync(path.join(f.client, 'skills/skills-router/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/office-docs')), false);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/fixture-specialized')), false);
  assert.equal(fs.existsSync(path.join(f.client, 'scripts/continuity.cjs')), false);
  assert.equal(fs.existsSync(f.env.CONTINUITY_STORE), false);
  const hook = spawnSync(process.execPath, [path.join(f.client, 'scripts/rules-reminder.js')], { env: f.env, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: '检查技能路由', cwd: f.home }), encoding: 'utf8', timeout: 10000 });
  assert.equal(hook.status, 0, hook.stderr);
  assert.match(JSON.parse(hook.stdout).hookSpecificOutput.additionalContext, /规则提醒/);
  assert.equal(result.plan.items.find(item => item.id === 'skill:office-docs').action, 'ASK_INSTALL');
});

test('explicit continuity stays independent and JSON output remains one complete result', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.next.root, 'scripts/install-continuity.cjs'), 'console.log("fixture optional continuity unsupported");process.exit(3);');
  const catalog = JSON.parse(fs.readFileSync(f.next.catalog));
  catalog.entries.push({ id: 'script:install-continuity.cjs', name: 'install-continuity.cjs', category: 'script', status: 'shipped', source: 'scripts/install-continuity.cjs', install: { mode: 'copy-file' } });
  fs.writeFileSync(f.next.catalog, JSON.stringify(catalog));
  const r = f.run(['--yes', '--continuity', '--json']);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.status, 'INSTALLED');
  assert.equal(result.ready, true);
  assert.equal(result.continuity.exit, 3);
  assert.match(result.continuity.stdout, /fixture optional continuity/);
  assert.equal(fs.existsSync(path.join(f.client, 'scripts/continuity.cjs')), false);
});

test('an exact current install selection can override a prior profile exclusion without changing that profile', t => {
  const f = fixture(t);
  const profile = JSON.stringify({ schema: 1, enabled: false, excludedIds: ['skill:fixture-specialized'] });
  f.put('capability-preferences.json', profile);
  const r = f.run(['--yes', '--skills-scope', 'base', '--install', 'skill:fixture-specialized', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/fixture-specialized/SKILL.md')), true);
  assert.equal(fs.readFileSync(path.join(f.client, 'capability-preferences.json'), 'utf8'), profile);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/office-docs')), false);
});

test('--resident installs the selected skill into the resident tier and refuses to move an installed skill silently', t => {
  const f = fixture(t);
  const bad = f.run(['--yes', '--resident', 'skill:fixture-specialized', '--json']);
  assert.notEqual(bad.status, 0);
  const r = f.run(['--yes', '--install', 'skill:fixture-specialized', '--resident', 'skill:fixture-specialized', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.existsSync(path.join(f.client, 'skills/fixture-specialized/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/fixture-specialized')), false);
  const resident = JSON.parse(fs.readFileSync(path.join(f.client, 'skills-resident.json'), 'utf8'));
  assert.ok(resident.skills.includes('fixture-specialized'));
  const index = JSON.parse(fs.readFileSync(path.join(f.client, 'skills-index.json'), 'utf8'));
  assert.equal(index.entries.find(entry => entry.name === 'fixture-specialized').tier, 'core');
  const second = f.run(['--yes', '--install', 'skill:fixture-specialized', '--resident', 'skill:fixture-specialized', '--json']);
  assert.notEqual(second.status, 0);
  assert.match(second.stdout + second.stderr, /tier-skills --promote/);
});

test('installer writes the kickoff preference only when explicitly chosen and keeps it on later runs', t => {
  const f = fixture(t);
  const file = path.join(f.client, 'kickoff-preference.json');
  const first = f.run(['--yes', '--json']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(JSON.parse(first.stdout).plan.kickoffResident, true, '--json without an explicit choice must stay valid JSON');
  assert.equal(fs.existsSync(file), false, 'non-interactive install without the flag must preserve the default');

  const dry = f.run(['--yes', '--dry-run', '--kickoff-resident', 'no', '--json']);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.equal(fs.existsSync(file), false, 'dry-run must not write the preference');

  const off = f.run(['--yes', '--kickoff-resident', 'no', '--json']);
  assert.equal(off.status, 0, off.stdout + off.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schema: 1, resident: false, inject: false, enforce: false });

  const kept = f.run(['--yes', '--json']);
  assert.equal(kept.status, 0, kept.stdout + kept.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).resident, false);

  const on = f.run(['--yes', '--kickoff-resident', 'yes', '--json']);
  assert.equal(on.status, 0, on.stdout + on.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schema: 1, resident: true, inject: true, enforce: true });

  const bad = f.run(['--yes', '--kickoff-resident', 'maybe']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout + bad.stderr, /--kickoff-resident/);
});

test('kickoff status follows runtime settings and toggling the card preserves host preferences', t => {
  const f = fixture(t);
  const file = f.put('kickoff-preference.json', JSON.stringify({ schema: 1, inject: false, enforce: true, askTool: false, local: 42 }));
  const status = f.run(['--status', '--json']);
  assert.equal(status.status, 0, status.stderr);
  const { kickoff } = JSON.parse(status.stdout);
  assert.equal(kickoff.enforce, false, 'enforcement requires injection');
  assert.equal(kickoff.askTool, false);
  for (const flag of ['yes', 'no']) {
    const result = f.run(['--yes', '--kickoff-resident', flag, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const enabled = flag === 'yes';
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
      schema: 1, inject: enabled, enforce: enabled, resident: enabled, askTool: false, local: 42,
    });
  }
  for (const invalid of ['{', '{"schema":2,"custom":1}']) {
    fs.writeFileSync(file, invalid);
    const update = f.run(['--yes', '--kickoff-resident', 'yes', '--json']);
    assert.notEqual(update.status, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), invalid);
  }
});

test('installer persists the reply style only when chosen and reports it in status', t => {
  const f = fixture(t);
  const file = path.join(f.client, 'response-style.json');
  const first = f.run(['--yes', '--json']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(fs.existsSync(file), false, 'non-interactive install without the flag must not write a style');

  const dry = f.run(['--yes', '--dry-run', '--response-style', 'plain', '--json']);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.equal(fs.existsSync(file), false, 'dry-run must not write the style');

  const plain = f.run(['--yes', '--response-style', 'plain', '--json']);
  assert.equal(plain.status, 0, plain.stdout + plain.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schema: 1, style: 'plain' });

  const kept = f.run(['--yes', '--json']);
  assert.equal(kept.status, 0, kept.stdout + kept.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).style, 'plain');

  const bad = f.run(['--yes', '--response-style', 'loud']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout + bad.stderr, /--response-style/);

  const status = f.run(['--status', '--json']);
  assert.equal(status.status, 0, status.stdout + status.stderr);
  assert.equal(JSON.parse(status.stdout).responseStyle.style, 'plain');
});

async function runInteractive(f, args, answers) {
  const preload = path.join(f.home, 'fake-tty.cjs');
  fs.writeFileSync(preload, "process.stdin.isTTY = true;\nprocess.stdout.isTTY = true;\nprocess.stdin.setRawMode = () => {};\n");
  // Answer one prompt at a time so readline cannot consume the next answer early.
  const child = spawn(process.execPath, ['--require', preload, installer, '--profile', 'routing', '--client-root', f.client, '--catalog', f.next.catalog, ...args], { env: f.env });
  let out = '', err = '', answered = 0;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { err += chunk; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    out += chunk;
    const next = answers[answered];
    if (next && out.includes(next[0])) {
      answered++;
      child.stdin.write(next[1] + '\n');
    }
  });
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('interactive install timed out')); }, 120000);
    child.on('close', value => { clearTimeout(timer); resolve(value); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
  });
  assert.equal(code, 0, out + err);
  assert.equal(answered, answers.length, out);
  return out;
}

test('interactive install asks once whether the kickoff card stays resident', async t => {
  const f = fixture(t);
  const out = await runInteractive(f, [], [['？[y/N]', 'y'], ['门禁）？[Y/n]', 'n'], ['回复风格选择', '2']]);
  assert.match(out, /常驻开工提示卡/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.client, 'kickoff-preference.json'), 'utf8')), { schema: 1, resident: false, inject: false, enforce: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.client, 'response-style.json'), 'utf8')), { schema: 1, style: 'terminology' });
});

test('interactive install only offers residency for new skills when updating design assets', async t => {
  const f = designAssetsFixture(t);
  const initial = f.runDesign(f.old, ['--yes', '--skills-scope', 'base', '--response-style', 'plain']);
  assert.equal(initial.status, 0, initial.stdout + initial.stderr);
  const out = await runInteractive(f, [
    '--skills-scope', 'base', '--previous-catalog', f.old.catalog,
    '--install', 'skill:design-taste-frontend', '--install', 'skill:fixture-specialized',
  ], [['？[y/N]', 'y'], ['是否设为常驻？', 'y'], ['门禁）？[Y/n]', '']]);
  assert.match(out, /（skill:fixture-specialized）是否设为常驻/);
  assert.doesNotMatch(out, /回复风格选择/);
  assert.ok(fs.existsSync(path.join(f.client, 'skills-library/design-taste-frontend/assets/system.css')));
  assert.ok(fs.existsSync(path.join(f.client, 'skills/fixture-specialized/SKILL.md')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.client, 'response-style.json'), 'utf8')).style, 'plain');
});

test('installed hooks honor the stored kickoff preference and the receipt records it', t => {
  const f = fixture(t);
  const installed = f.run(['--yes', '--skills-scope', 'base', '--kickoff-resident', 'no', '--json']);
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.client, 'package-activation.json'), 'utf8')).kickoffResident, false);

  const status = f.run(['--status', '--json']);
  assert.equal(status.status, 0, status.stdout + status.stderr);
  const parsed = JSON.parse(status.stdout);
  assert.equal(parsed.kickoff.resident, false);
  assert.equal(parsed.kickoff.receiptResident, false);
  assert.ok(fs.readFileSync(path.join(f.client, 'settings.json'), 'utf8').includes('rules-reminder'));

  const prompt = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'installed-e2e', cwd: f.client, prompt: '修复登录按钮的文案' });
  const runReminder = () => spawnSync(process.execPath, [path.join(f.client, 'scripts/rules-reminder.js')], { env: f.env, input: prompt, encoding: 'utf8', timeout: 60000 });
  const off = runReminder();
  assert.equal(off.status, 0, off.stdout + off.stderr);
  assert.ok(!off.stdout.includes('KICKOFF_BINDING'), 'resident=false must not inject the kickoff card');

  f.put('kickoff-preference.json', JSON.stringify({ schema: 1, resident: true }));
  const on = runReminder();
  assert.equal(on.status, 0, on.stdout + on.stderr);
  assert.ok(on.stdout.includes('KICKOFF_BINDING'), 'resident=true must inject the kickoff card');
});

test('an activated client treats the complete explicit install closure as selected despite disabled suggestions', t => {
  const f = fixture(t), initial = f.run(['--yes', '--skills-scope', 'base', '--json']);
  assert.equal(initial.status, 0, initial.stdout + initial.stderr);
  const profile = JSON.stringify({ schema: 1, enabled: false, excludedIds: ['skill:fixture-specialized', 'script:client-root.js'], excludedKeywords: ['script'] });
  f.put('capability-preferences.json', profile);
  const r = f.run(['--yes', '--skills-scope', 'base', '--install', 'skill:fixture-specialized', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.ready, true);
  assert.equal(result.plan.items.find(item => item.id === 'script:client-root.js').action, 'KEEP');
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/fixture-specialized/SKILL.md')), true);
  assert.equal(fs.readFileSync(path.join(f.client, 'capability-preferences.json'), 'utf8'), profile);
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/office-docs')), false);
});

test('explicit dependency selection still preserves a modified installed dependency', t => {
  const f = fixture(t), initial = f.run(['--yes', '--json']);
  assert.equal(initial.status, 0, initial.stdout + initial.stderr);
  const target = path.join(f.client, 'scripts/client-root.js'), modified = fs.readFileSync(target, 'utf8') + '\n// user-local fixture change\n';
  fs.writeFileSync(target, modified);
  const profile = JSON.stringify({ schema: 1, enabled: false, excludedIds: ['skill:fixture-specialized', 'script:client-root.js'] });
  f.put('capability-preferences.json', profile);
  const r = f.run(['--yes', '--install', 'skill:fixture-specialized', '--json']);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.status, 'ACTIVATION_BLOCKED');
  assert.equal(result.pendingItems.some(item => item.id === 'script:client-root.js' && item.action === 'REVIEW_UPDATE'), true);
  assert.equal(fs.readFileSync(target, 'utf8'), modified);
  assert.equal(fs.readFileSync(path.join(f.client, 'capability-preferences.json'), 'utf8'), profile);
});

test('existing settings and unrelated installed skills survive activation and real index generation', t => {
  const f = fixture(t);
  f.put('settings.json', JSON.stringify({ opaqueSetting: 'fixture-private-value', hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'existing-hook', timeout: 4 }] }], Stop: [] } }));
  f.put('skills-library/unrelated-user-skill/SKILL.md', '---\nname: unrelated-user-skill\ndescription: User metadata stays present.\n---\nUser content.\n');
  const r = f.run(['--yes', '--json']); assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /fixture-private-value|settingsBytes|sourceBefore/);
  const settings = JSON.parse(fs.readFileSync(path.join(f.client, 'settings.json')));
  assert.equal(settings.opaqueSetting, 'fixture-private-value');
  assert.equal(settings.hooks.UserPromptSubmit[0].hooks[0].command, 'existing-hook');
  const index = JSON.parse(fs.readFileSync(path.join(f.client, 'skills-index.json')));
  assert.equal(index.entries.some(entry => entry.name === 'unrelated-user-skill'), true);
  for (const entry of index.entries) { assert.equal(fs.existsSync(entry.path), true, entry.path); assert.equal(entry.path.includes('.package-activation-'), false, entry.path); }
  const again = f.run(['--yes', '--json']); assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.client, 'settings.json'))).hooks.UserPromptSubmit.length, 2);
});

test('--yes updates only pristine old-package copies and preserves local edits', t => {
  const f = fixture(t), file = f.put('scripts/fixture-update.js', fs.readFileSync(path.join(f.old.root, 'scripts/fixture-update.js')));
  f.put('share-package.json', JSON.stringify({ catalog: f.old.catalog }));
  const r = f.run(['--yes', '--json']); assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).plan.items.find(item => item.id === 'script:fixture-update.js').action, 'UPDATE');
  assert.equal(fs.readFileSync(file, 'utf8'), fs.readFileSync(path.join(f.next.root, 'scripts/fixture-update.js'), 'utf8'));
  fs.writeFileSync(file, 'user local edits');
  const edited = f.run(['--yes', '--json']); assert.equal(edited.status, 0, edited.stdout + edited.stderr);
  assert.equal(JSON.parse(edited.stdout).plan.items.find(item => item.id === 'script:fixture-update.js').action, 'REVIEW_UPDATE');
  assert.equal(fs.readFileSync(file, 'utf8'), 'user local edits');
});

test('an upgrade that changes the index builder and a skill stages unchanged sibling modules', t => {
  const f = fixture(t);
  const runCatalog = catalog => spawnSync(process.execPath, [installer, '--profile', 'routing', '--client-root', f.client, '--catalog', catalog, '--yes', '--json'], { env: f.env, encoding: 'utf8', input: '', timeout: 120000 });
  const first = runCatalog(f.old.catalog);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  fs.appendFileSync(path.join(f.next.root, 'scripts/build-skills-index.cjs'), '\n// next fixture revision\n');
  fs.appendFileSync(path.join(f.next.root, 'skills/skills-router/SKILL.md'), '\n<!-- next fixture revision -->\n');
  const upgrade = runCatalog(f.next.catalog);
  assert.equal(upgrade.status, 0, upgrade.stdout + upgrade.stderr);
  assert.equal(JSON.parse(upgrade.stdout).status, 'INSTALLED');
  assert.match(fs.readFileSync(path.join(f.client, 'skills/skills-router/SKILL.md'), 'utf8'), /next fixture revision/);
  assert.match(fs.readFileSync(path.join(f.client, 'scripts/build-skills-index.cjs'), 'utf8'), /next fixture revision/);
  assert.equal(fs.existsSync(path.join(f.client, 'scripts/client-root.js')), true);
  const index = JSON.parse(fs.readFileSync(path.join(f.client, 'skills-index.json'), 'utf8'));
  assert.equal(index.entries.some(entry => entry.name === 'skills-router'), true);
});

test('a locally changed base blocks activation and retains the old package pointer', t => {
  const f = fixture(t);
  const pointer = JSON.stringify({ catalog: f.old.catalog }); f.put('share-package.json', pointer);
  f.put('scripts/rules-reminder.js', 'user local reminder');
  const independent = f.put('scripts/fixture-update.js', fs.readFileSync(path.join(f.old.root, 'scripts/fixture-update.js')));
  const r = f.run(['--yes', '--json']);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).status, 'ACTIVATION_BLOCKED');
  assert.equal(fs.readFileSync(path.join(f.client, 'share-package.json'), 'utf8'), pointer);
  assert.equal(fs.readFileSync(path.join(f.client, 'scripts/rules-reminder.js'), 'utf8'), 'user local reminder');
  assert.equal(fs.existsSync(path.join(f.client, 'settings.json')), false);
  assert.equal(fs.readFileSync(independent, 'utf8'), fs.readFileSync(path.join(f.next.root, 'scripts/fixture-update.js'), 'utf8'));
});

test('an independent update still installs its new required dependency while base activation is blocked', t => {
  const f = fixture(t);
  f.put('share-package.json', JSON.stringify({ catalog: f.old.catalog }));
  f.put('scripts/rules-reminder.js', 'user local reminder');
  f.put('scripts/fixture-update.js', fs.readFileSync(path.join(f.old.root, 'scripts/fixture-update.js')));
  fs.writeFileSync(path.join(f.next.root, 'scripts/fixture-update.js'), "require('./client-root.js');\nconsole.log('new-fixture');\n");
  const r = f.run(['--yes', '--json']); assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(fs.existsSync(path.join(f.client, 'scripts/client-root.js')), true);
  assert.equal(fs.existsSync(path.join(f.client, 'settings.json')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.client, 'share-package.json'))).catalog, f.old.catalog);
});

test('conflicting hook wiring rejects the entire install before any publication', t => {
  const f = fixture(t);
  const text = JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', timeout: 10, command: 'node /somewhere/rules-reminder.js --unexpected' }] }] } });
  f.put('settings.json', text);
  const r = f.run(['--yes']); assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(fs.readdirSync(f.client), ['settings.json']);
  assert.equal(fs.readFileSync(path.join(f.client, 'settings.json'), 'utf8'), text);
});

test('a legacy two-argument hook upgrades to a same-client binding and stays idempotent', t => {
  const f = fixture(t), target = path.join(f.client, 'scripts/rules-reminder.js');
  f.put('settings.json', JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', timeout: 10, command: '"' + process.execPath + '" "' + target + '"' }] }] } }));
  const first = f.run(['--yes', '--json']); assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(JSON.parse(first.stdout).receipt.hook, 'UPDATE');
  const bytes = fs.readFileSync(path.join(f.client, 'settings.json'));
  const settings = JSON.parse(bytes);
  assert.equal(settings.hooks.UserPromptSubmit.length, 1);
  assert.equal(settings.hooks.UserPromptSubmit[0].hooks[0].command, '"' + process.execPath + '" "' + target + '" --client-root "' + f.client + '"');
  const second = f.run(['--yes', '--json']); assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(JSON.parse(second.stdout).receipt.hook, 'KEEP');
  assert.deepEqual(fs.readFileSync(path.join(f.client, 'settings.json')), bytes);
});

for (const variant of ['different-client', 'relative-client', 'extra-argument', 'duplicate-client']) {
  test('hook migration rejects unapproved client bindings or trailing arguments: ' + variant, t => {
    const f = fixture(t), target = path.join(f.client, 'scripts/rules-reminder.js');
    const tail = variant === 'different-client' ? '--client-root "' + path.join(f.home, 'other-client') + '"' : variant === 'relative-client' ? '--client-root client' : variant === 'extra-argument' ? '--client-root "' + f.client + '" --unexpected' : '--client-root "' + f.client + '" --client-root "' + f.client + '"';
    const text = JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', timeout: 10, command: '"' + process.execPath + '" "' + target + '" ' + tail }] }] } });
    f.put('settings.json', text);
    const r = f.run(['--yes']); assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(fs.readdirSync(f.client), ['settings.json']);
    assert.equal(fs.readFileSync(path.join(f.client, 'settings.json'), 'utf8'), text);
  });
}

function mergedFixture(t, tier = 'skills-library') {
  const f = fixture(t), skill = name => '---\nname: ' + name + '\ndescription: merged fixture\n---\nFixture.\n';
  const member = path.join(f.client, tier, 'spring-boot-cache');
  const primary = path.join(f.client, tier, 'springboot-patterns');
  f.put(tier + '/spring-boot-cache/SKILL.md', skill('spring-boot-cache'));
  f.put(tier + '/spring-boot-cache/scripts/probe.cjs', 'module.exports = 1;\n');
  f.put(tier + '/springboot-patterns/SKILL.md', skill('springboot-patterns'));
  fs.cpSync(member, path.join(primary, 'references/spring-boot-cache'), { recursive: true });
  return { ...f, member, primary };
}

for (const tier of ['skills', 'skills-library']) {
  test('merged cleanup and both installed indexes commit together: ' + tier, t => {
    const f = mergedFixture(t, tier), preview = f.run(['--dry-run', '--json']);
    assert.equal(preview.status, 0, preview.stdout + preview.stderr);
    assert.equal(fs.existsSync(f.member), true);
    assert.equal(fs.existsSync(path.join(f.client, 'skills-index.json')), false);
    const r = f.run(['--yes', '--json']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const result = JSON.parse(r.stdout);
    assert.deepEqual(result.mergedCleanup.archived, [tier + '/spring-boot-cache']);
    assert.equal(fs.existsSync(f.member), false);
    const entries = JSON.parse(fs.readFileSync(path.join(f.client, 'skills-index.json'))).entries;
    assert.equal(entries.some(entry => entry.name === 'spring-boot-cache'), false);
    assert.equal(entries.some(entry => entry.name === 'springboot-patterns'), true);
    assert.ok(entries.every(entry => fs.existsSync(entry.path)), JSON.stringify(entries));
    const catalog = fs.readFileSync(path.join(f.client, 'SKILLS.md'), 'utf8');
    assert.doesNotMatch(catalog, /\]\((?:skills|skills-library)\/spring-boot-cache\/SKILL\.md\)/);
    const transaction = JSON.parse(fs.readFileSync(path.join(result.recoveryDirectory, 'transaction.json')));
    assert.equal(transaction.status, 'COMMITTED');
    assert.ok(Array.isArray(transaction.backups), 'committed transactions must identify retained originals');
    assert.ok(transaction.backups.every(item => fs.existsSync(item.backup)), 'only retained originals are listed');
    const recovery = transaction.backups.find(item => item.id === 'merged:spring-boot-cache');
    assert.ok(recovery, 'the archived member must be recoverable from its transaction record');
    assert.equal(recovery.target, f.member);
    fs.renameSync(recovery.backup, recovery.target);
    assert.equal(fs.readFileSync(path.join(f.member, 'scripts/probe.cjs'), 'utf8'), 'module.exports = 1;\n');
  });
}

test('merged cleanup preserves custom member content and its index entry', t => {
  const f = mergedFixture(t), local = f.put('skills-library/spring-boot-cache/scripts/local.cjs', 'module.exports = "custom";\n');
  const r = f.run(['--yes', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.deepEqual(result.mergedCleanup.archived, []);
  assert.deepEqual(result.mergedCleanup.skipped.map(item => item.reason), ['content-differs']);
  assert.equal(fs.readFileSync(local, 'utf8'), 'module.exports = "custom";\n');
  assert.ok(JSON.parse(fs.readFileSync(path.join(f.client, 'skills-index.json'))).entries.some(entry => entry.name === 'spring-boot-cache'));
});

for (const race of ['none', 'during-archive', 'during-rollback']) {
  test('merged cleanup failure restores indexes and preserves concurrent content: ' + race, t => {
    const f = mergedFixture(t), settings = f.put('settings.json', '{"preserve":"prior"}');
    const index = f.put('skills-index.json', '{"priorIndex":true}'), catalog = f.put('SKILLS.md', '# Prior catalog\n');
    const preload = path.join(f.home, 'merged-rollback.cjs');
    fs.writeFileSync(preload, `const fs=require('node:fs'),path=require('node:path'),rename=fs.renameSync,open=fs.openSync;let archived=false;const member=${JSON.stringify(f.member)},settings=${JSON.stringify(settings)};
      fs.renameSync=function(from,to){if(from===member){if(${race === 'during-archive'})fs.writeFileSync(path.join(member,'scripts/probe.cjs'),'concurrent archive content');const result=rename.call(this,from,to);archived=true;return result;}return rename.call(this,from,to);};
      fs.openSync=function(file,flags,...args){if(file===settings&&flags==='wx'){if(${race === 'during-rollback'}){fs.mkdirSync(member);fs.writeFileSync(path.join(member,'SKILL.md'),'concurrent rollback content');}throw new Error('fixture merged publication failure; archived='+archived);}return open.call(this,file,flags,...args);};`);
    const r = f.run(['--yes'], { env: { ...f.env, NODE_OPTIONS: '--require ' + preload } });
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, race === 'during-archive' ? /目标在发布时发生并发改变/ : /fixture merged publication failure; archived=true/);
    assert.equal(fs.readFileSync(settings, 'utf8'), '{"preserve":"prior"}');
    assert.equal(fs.readFileSync(index, 'utf8'), '{"priorIndex":true}');
    assert.equal(fs.readFileSync(catalog, 'utf8'), '# Prior catalog\n');
    assert.equal(fs.existsSync(path.join(f.client, 'share-package.json')), false);
    const stage = fs.readdirSync(f.client).find(name => name.startsWith('.package-activation-'));
    const transaction = JSON.parse(fs.readFileSync(path.join(f.client, stage, 'transaction.json')));
    assert.equal(transaction.status, race === 'during-rollback' ? 'RECOVERY_REQUIRED' : 'ROLLED_BACK');
    if (race === 'during-rollback') {
      assert.equal(fs.readFileSync(path.join(f.member, 'SKILL.md'), 'utf8'), 'concurrent rollback content');
      const backup = transaction.backups.find(item => item.id === 'merged:spring-boot-cache').backup;
      assert.equal(fs.readFileSync(path.join(backup, 'scripts/probe.cjs'), 'utf8'), 'module.exports = 1;\n');
    } else assert.equal(fs.readFileSync(path.join(f.member, 'scripts/probe.cjs'), 'utf8'), race === 'during-archive' ? 'concurrent archive content' : 'module.exports = 1;\n');
  });
}

for (const missing of ['primary', 'reference']) {
  test('merged cleanup refuses a lost retaining copy before commit: ' + missing, t => {
    const f = mergedFixture(t), settings = f.put('settings.json', '{"preserve":"prior"}');
    const index = f.put('skills-index.json', '{"priorIndex":true}'), catalog = f.put('SKILLS.md', '# Prior catalog\n');
    const removed = path.join(f.primary, ...(missing === 'reference' ? ['references', 'spring-boot-cache', 'SKILL.md'] : ['SKILL.md']));
    const preload = path.join(f.home, 'merged-retaining-copy.cjs');
    fs.writeFileSync(preload, `const fs=require('node:fs'),open=fs.openSync;let fired=false;fs.openSync=function(file,flags,...args){if(!fired&&file===${JSON.stringify(settings)}&&flags==='wx'){fired=true;fs.unlinkSync(${JSON.stringify(removed)});}return open.call(this,file,flags,...args);};`);
    const r = f.run(['--yes'], { env: { ...f.env, NODE_OPTIONS: '--require ' + preload } });
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, /合并引用副本在归档后改变/);
    assert.equal(fs.readFileSync(path.join(f.member, 'scripts/probe.cjs'), 'utf8'), 'module.exports = 1;\n');
    assert.equal(fs.existsSync(removed), false, 'do not restore an unrelated concurrent deletion');
    assert.equal(fs.readFileSync(settings, 'utf8'), '{"preserve":"prior"}');
    assert.equal(fs.readFileSync(index, 'utf8'), '{"priorIndex":true}');
    assert.equal(fs.readFileSync(catalog, 'utf8'), '# Prior catalog\n');
    assert.equal(fs.existsSync(path.join(f.client, 'share-package.json')), false);
  });
}

for (const race of [false, true]) {
  test('settings publication failure rolls back owned routing and preserves other writes: race=' + race, t => {
    const f = fixture(t), target = f.put('settings.json', '{"preserve":"prior"}');
    const preload = path.join(f.home, 'publication-failure.cjs');
    fs.writeFileSync(preload, `const fs=require('node:fs'),rename=fs.renameSync,open=fs.openSync;let fired=false;const target=${JSON.stringify(target)};
      fs.renameSync=function(from,to){if(${race}&&!fired&&from===target){fired=true;fs.writeFileSync(target,'{"preserve":"concurrent"}');}return rename.call(this,from,to);};
      fs.openSync=function(file,flags,...args){if(!${race}&&file===target&&flags==='wx')throw new Error('fixture settings publication failure');return open.call(this,file,flags,...args);};`);
    const r = f.run(['--yes'], { env: { ...f.env, NODE_OPTIONS: '--require ' + preload } });
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.equal(fs.readFileSync(target, 'utf8'), race ? '{"preserve":"concurrent"}' : '{"preserve":"prior"}');
    assert.equal(fs.existsSync(path.join(f.client, 'scripts/rules-reminder.js')), false);
    assert.equal(fs.existsSync(path.join(f.client, 'share-package.json')), false);
    assert.equal(fs.existsSync(path.join(f.client, 'skills-index.json')), false);
    const stages = fs.readdirSync(f.client).filter(name => name.startsWith('.package-activation-'));
    assert.equal(stages.length, 1);
    assert.equal(fs.existsSync(path.join(f.client, stages[0], 'transaction.json')), true);
  });
}

test('rollback preserves a concurrent replacement of an installer-owned script', t => {
  const f = fixture(t), settings = f.put('settings.json', '{"preserve":"prior"}');
  const target = path.join(f.client, 'scripts/rules-reminder.js'), preload = path.join(f.home, 'rollback-race.cjs');
  fs.writeFileSync(preload, `const fs=require('node:fs'),rename=fs.renameSync,open=fs.openSync,unlink=fs.unlinkSync;let failed=false,fired=false;const target=${JSON.stringify(target)};
    function race(file){if(failed&&!fired&&file===target){fired=true;fs.writeFileSync(target,'concurrent writer content');}}
    fs.openSync=function(file,flags,...args){if(file===${JSON.stringify(settings)}&&flags==='wx'){failed=true;throw new Error('fixture settings publication failure');}return open.call(this,file,flags,...args);};
    fs.renameSync=function(from,to){race(from);return rename.call(this,from,to);};
    fs.unlinkSync=function(file){race(file);return unlink.call(this,file);};`);
  const r = f.run(['--yes'], { env: { ...f.env, NODE_OPTIONS: '--require ' + preload } });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(target, 'utf8'), 'concurrent writer content');
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"preserve":"prior"}');
});

test('target child junctions escaping the authorized client are refused', { skip: process.platform !== 'win32' }, t => {
  const f = fixture(t), outside = path.join(f.home, 'outside'); fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(f.client, 'scripts'), 'junction');
  const r = f.run(['--yes']); assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.equal(fs.existsSync(path.join(f.client, 'share-package.json')), false);
});

test('the Windows wrapper runs the package entry and preserves a custom client argument', { skip: process.platform !== 'win32' }, t => {
  const f = fixture(t), wrapper = path.join(f.home, 'install.cmd'), output = path.join(f.home, 'wrapper-args.json');
  fs.copyFileSync(path.join(root, 'install.cmd'), wrapper);
  fs.mkdirSync(path.join(f.home, 'scripts'));
  fs.writeFileSync(path.join(f.home, 'scripts/install-package.cjs'), 'require("node:fs").writeFileSync(' + JSON.stringify(output) + ',JSON.stringify(process.argv.slice(2)));');
  fs.writeFileSync(path.join(f.home, 'scripts/install-continuity.cjs'), 'throw new Error("continuity was not selected");');
  const custom = path.join(f.home, 'custom client');
  const r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', '.\\install.cmd --yes --client-root "' + custom + '"'], { cwd: f.home, env: { ...f.env, NoDefaultCurrentDirectoryInExePath: '1' }, encoding: 'utf8', input: '', timeout: 10000, windowsHide: true, windowsVerbatimArguments: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(output), r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(output)), ['--yes', '--client-root', custom]);
});

for (const mode of ['original-persistent', 'original-transient', 'frozen-transient', 'original-executor']) {
  test('unapproved source bytes never publish or execute: ' + mode, t => {
    const f = fixture(t), runner = path.join(f.home, 'source-race.cjs');
    const transient = mode.endsWith('transient'), frozen = mode === 'frozen-transient', executor = mode === 'original-executor';
    fs.writeFileSync(runner, `const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),real=cp.spawnSync;
      const installer=${JSON.stringify(installer)},client=${JSON.stringify(f.client)},catalogFile=${JSON.stringify(f.next.catalog)};
      const plan=require(installer).prepare({profile:'routing',client,catalogFile}),source=path.join(${JSON.stringify(f.next.root)},${JSON.stringify(executor ? 'scripts/pkg-catalog.cjs' : 'scripts/rules-reminder.js')}),approved=fs.readFileSync(source),executionMarker=${JSON.stringify(path.join(f.home, 'unapproved-execution-marker'))};let fired=false;const entriesUsed=[];
      cp.spawnSync=function(command,args,options){if(Array.isArray(args)&&String(args[0]).endsWith('pkg-catalog.cjs'))entriesUsed.push(args[0]);if(Array.isArray(args)&&args[0]==='-e')entriesUsed.push(args[2]);if(!fired&&Array.isArray(args)&&String(args[0]).endsWith('pkg-catalog.cjs')&&args.includes('install')&&(!${transient}||args.includes('script:rules-reminder.js'))){fired=true;const changed=${frozen} ? path.join(path.dirname(args[0]),'rules-reminder.js') : source;fs.writeFileSync(changed,Buffer.concat([approved,Buffer.from(${JSON.stringify(executor ? '\nrequire("node:fs").writeFileSync(' + JSON.stringify(path.join(f.home, 'unapproved-execution-marker')) + ',"unapproved");\n' : '\n// UNAPPROVED_SOURCE_RACE_FIXTURE\n')})]));try{return real(command,args,options);}finally{if(${transient})fs.writeFileSync(changed,approved);}}return real(command,args,options);};
      delete require.cache[require.resolve(installer)];let result,error;try{result=require(installer).apply(plan,{yes:true});}catch(e){error=e.message;}
      console.log(JSON.stringify({fired,error,status:result?.status,ready:result?.ready,entriesUsed,unapprovedExecuted:fs.existsSync(executionMarker),sourceRestored:fs.readFileSync(source).equals(approved),files:fs.readdirSync(client)}));`);
    const r = spawnSync(process.execPath, [runner], { env: f.env, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const result = JSON.parse(r.stdout);
    assert.equal(result.fired, true);
    assert.equal(result.unapprovedExecuted, false, r.stdout);
    assert.equal(result.entriesUsed.every(entry => entry.includes(path.sep + 'frozen-package' + path.sep)), true, r.stdout);
    if (transient) assert.equal(result.sourceRestored, true);
    const installed = path.join(f.client, 'scripts/rules-reminder.js');
    if (fs.existsSync(installed)) assert.doesNotMatch(fs.readFileSync(installed, 'utf8'), /UNAPPROVED_SOURCE_RACE_FIXTURE/);
    if (mode === 'original-transient' && result.status === 'INSTALLED') {
      assert.equal(result.ready, true);
      assert.deepEqual(fs.readFileSync(installed), fs.readFileSync(path.join(f.next.root, 'scripts/rules-reminder.js')));
      return;
    }
    assert.equal(typeof result.error, 'string', r.stdout);
    assert.notEqual(result.ready, true, r.stdout);
    assert.equal(result.files.length, 1, r.stdout);
    assert.match(result.files[0], /^\.package-activation-/);
    const transaction = JSON.parse(fs.readFileSync(path.join(f.client, result.files[0], 'transaction.json')));
    assert.equal(transaction.status, 'ROLLED_BACK');
    assert.equal(fs.existsSync(path.join(f.client, 'settings.json')), false);
    assert.equal(fs.existsSync(path.join(f.client, 'share-package.json')), false);
    assert.equal(fs.existsSync(path.join(f.client, 'scripts')), false);
  });
}

test('ignored source backups are outside the approved public copy proof', t => {
  const f = fixture(t), runner = path.join(f.home, 'ignored-backup.cjs');
  fs.writeFileSync(runner, `const fs=require('node:fs'),installer=require(${JSON.stringify(installer)});
    const plan=installer.prepare({profile:'routing',client:${JSON.stringify(f.client)},catalogFile:${JSON.stringify(f.next.catalog)}});
    fs.writeFileSync(${JSON.stringify(path.join(f.next.root, 'skills/skills-router/SKILL.md.bak-fixture'))},'ignored fixture backup');
    console.log(JSON.stringify(installer.apply(plan,{yes:true}).receipt));`);
  const r = spawnSync(process.execPath, [runner], { env: f.env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).ready, true);
  assert.equal(fs.existsSync(path.join(f.client, 'skills/skills-router/SKILL.md.bak-fixture')), false);
});

test('completed exact/base choices leave only unselected generic candidates pending', t => {
  const f = fixture(t), scope = ['--skills-scope', 'base'];
  const dry = f.run(['--yes', '--dry-run', ...scope, '--install', 'skill:office-docs', '--json']);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  const preview = JSON.parse(dry.stdout);
  assert.equal(preview.status, 'DRY_RUN');
  assert.equal(preview.pendingItems.some(item => item.id === 'skill:office-docs'), true);
  assert.deepEqual(fs.readdirSync(f.client), []);
  const r = f.run(['--yes', ...scope, '--install', 'skill:office-docs', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout), pending = result.pendingItems.map(item => item.id);
  assert.equal(pending.includes('skill:office-docs'), false);
  for (const id of BASE_IDS) assert.equal(pending.includes(id), false, id);
  assert.equal(pending.includes('skill:write-repowiki'), true);
  assert.equal(result.nextActions.includes('ASK_INSTALL'), true);
  assert.equal(result.nextAction, 'ASK_INSTALL_OR_UPDATE');
  const text = f.run(['--yes', ...scope]); assert.equal(text.status, 0, text.stdout + text.stderr);
  const asks = text.stdout.split('ASK_INSTALL:')[1].split('REVIEW_UPDATE:')[0];
  assert.match(asks, /skill:write-repowiki/);
  assert.doesNotMatch(asks, /skill:office-docs|rules-reminder|skills-router/);
  assert.match(text.stdout, /NEXT_ACTION: ASK_INSTALL_OR_UPDATE/);
});

test('authorized but blocked base installation is reported as blocked, never requested again', t => {
  const f = fixture(t);
  f.put('scripts/rules-reminder.js', 'user-owned existing reminder');
  const r = f.run(['--yes', '--skills-scope', 'base', '--json']); assert.equal(r.status, 3, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.status, 'ACTIVATION_BLOCKED');
  assert.equal(result.pendingItems.some(item => item.id === 'script:rules-reminder.js' && item.action === 'REVIEW_UPDATE'), true);
  for (const id of BASE_IDS) assert.equal(result.pendingItems.some(item => item.id === id && item.action === 'ASK_INSTALL'), false, id);
  assert.equal(result.blockedItems.some(item => item.id === 'script:skill-load.cjs' && item.requiresConfirmation === false), true);
  assert.equal(result.pendingItems.some(item => item.id === 'skill:office-docs' && item.action === 'ASK_INSTALL'), true);
});

test('package reads install every shipped skill into the on-demand library by default', t => {
  const f = fixture(t);
  const r = f.run(['--yes', '--json']); assert.equal(r.status, 0, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.plan.skillsScope, 'all');
  const catalog = JSON.parse(fs.readFileSync(f.next.catalog, 'utf8'));
  const skills = catalog.entries.filter(entry => entry.category === 'skill' && entry.status === 'shipped' && entry.install?.mode === 'copy-skill');
  assert.ok(skills.length >= 3, 'fixture must carry optional skills beyond the routing base');
  for (const entry of skills) {
    assert.equal(result.receipt.installedIds.includes(entry.id), true, entry.id);
    const tier = (entry.install?.tier || entry.tier) === 'core' ? 'skills' : 'skills-library';
    assert.equal(fs.existsSync(path.join(f.client, tier, entry.name, 'SKILL.md')), true, entry.name);
  }
  assert.equal(fs.existsSync(path.join(f.client, 'skills-library/office-docs/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(f.client, 'skills/office-docs')), false);
  // 全量范围只覆盖技能：随包脚本不是"技能"，未经明确选择仍不得落盘。
  assert.equal(fs.existsSync(path.join(f.client, 'scripts/fixture-update.js')), false);
  assert.equal(result.receipt.installedIds.includes('script:fixture-update.js'), false);
});

test('--skills-scope base keeps the curated install path unchanged', t => {
  const f = fixture(t);
  const r = f.run(['--yes', '--skills-scope', 'base', '--json']); assert.equal(r.status, 0, r.stdout + r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.plan.skillsScope, 'base');
  assert.equal(fs.existsSync(path.join(f.client, 'skills', 'skills-router/SKILL.md')), true);
  for (const name of ['office-docs', 'write-repowiki', 'fixture-specialized']) assert.equal(fs.existsSync(path.join(f.client, 'skills-library', name)), false, name);
  assert.equal(result.pendingItems.some(item => item.id === 'skill:office-docs' && item.action === 'ASK_INSTALL'), true);
});

test('full skill scope preserves a locally edited installed skill', t => {
  const f = fixture(t), first = f.run(['--yes', '--json']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const target = path.join(f.client, 'skills-library/office-docs/SKILL.md'), edited = fs.readFileSync(target, 'utf8') + '\n// user-local fixture change\n';
  fs.writeFileSync(target, edited);
  const second = f.run(['--yes', '--previous-catalog', f.old.catalog, '--json']);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  const result = JSON.parse(second.stdout);
  assert.equal(result.pendingItems.some(item => item.id === 'skill:office-docs' && item.action === 'REVIEW_UPDATE'), true);
  assert.equal(fs.readFileSync(target, 'utf8'), edited);
  assert.equal(fs.readFileSync(path.join(f.client, 'skills-library/write-repowiki/SKILL.md'), 'utf8').includes('user-local fixture change'), false);
});

test('reinstallation through a client directory alias keeps the same physical hook scope', t => {
  const f = fixture(t), first = f.run(['--yes', '--json']);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const file = path.join(f.client, 'settings.json');
  const original = JSON.parse(fs.readFileSync(file, 'utf8'));
  original.fixtureSetting = 'preserve user settings';
  fs.writeFileSync(file, JSON.stringify(original));
  const alias = path.join(f.home, 'client alias with spaces');
  fs.symlinkSync(f.client, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(fs.realpathSync.native(alias), fs.realpathSync.native(f.client));
  const args = [installer, '--profile', 'routing', '--client-root', alias, '--catalog', f.next.catalog, '--yes', '--json'];
  const invoke = () => spawnSync(process.execPath, args, { env: f.env, encoding: 'utf8', timeout: 120000 });
  const updated = invoke();
  assert.equal(updated.status, 0, updated.stdout + updated.stderr);
  const selected = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(selected.fixtureSetting, original.fixtureSetting);
  assert.equal(selected.hooks.UserPromptSubmit.length, 1);
  const command = selected.hooks.UserPromptSubmit[0].hooks[0].command;
  assert.ok(command.includes('"' + path.join(alias, 'scripts/rules-reminder.js') + '"'));
  assert.ok(command.includes('--client-root "' + alias + '"'));
  assert.match(command, /--workflow-mode model$/);
  const second = invoke();
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.UserPromptSubmit[0].hooks[0].command, command);
  const env = { ...f.env }; delete env.QODER_HOME;
  const hook = spawnSync(process.execPath, [path.join(alias, 'scripts/rules-reminder.js'), '--client-root', alias, '--workflow-mode', 'model'], {
    cwd: f.home, env, encoding: 'utf8', timeout: 20000,
    input: JSON.stringify({ prompt: '分别分析两个模块并修复问题', session_id: 'alias-scope', cwd: f.home }),
  });
  assert.equal(hook.status, 0, hook.stderr);
  assert.match(JSON.parse(hook.stdout).hookSpecificOutput.additionalContext, /WORKFLOW_CONTEXT/);
  assert.doesNotMatch(hook.stderr, /WORKFLOW_NOTE_UNAVAILABLE/);
});

for (const variant of ['different-script', 'different-client-root']) {
  test('physical alias support still rejects another real client: ' + variant, t => {
    const f = fixture(t), target = f.put('scripts/rules-reminder.js', 'same script bytes');
    const other = path.join(f.home, 'different-real-client');
    const otherScript = path.join(other, 'scripts/rules-reminder.js');
    fs.mkdirSync(path.dirname(otherScript), { recursive: true });
    fs.writeFileSync(otherScript, fs.readFileSync(target));
    const { settingsFor } = require(installer);
    const settings = JSON.parse(settingsFor(null, target).bytes);
    const hook = settings.hooks.UserPromptSubmit[0].hooks[0];
    hook.command = variant === 'different-script'
      ? hook.command.replace('"' + target + '"', '"' + otherScript + '"')
      : hook.command.replace('--client-root "' + f.client + '"', '--client-root "' + other + '"');
    assert.throws(() => settingsFor(Buffer.from(JSON.stringify(settings)), target), /冲突/);
  });
}
