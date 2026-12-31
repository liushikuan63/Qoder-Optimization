'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const installer = require('../scripts/install-package.cjs');
const profile = require('../scripts/workflow-profile.cjs');
const { refsIn } = require('../scripts/skill-reference-integrity.cjs');

test('manual hook template matches the installed workflow events, matchers and timeouts', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'hooks.example.json'), 'utf8'));
  const actual = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap(group =>
    group.hooks.map(hook => {
      const script = hook.command.split('/scripts/')[1].split('"')[0];
      return [event, script, hook.timeout, group.matcher];
    })));
  const expected = profile.HOOKS.map(([event, script, timeout, matcher]) => [event, script, timeout, matcher]);
  expected.push(['UserPromptSubmit', 'rules-reminder.js', 10, undefined]);
  assert.deepEqual(actual.sort(), expected.sort());
});

const catalogEntries = JSON.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8')).entries;
const manifestSkills = JSON.parse(fs.readFileSync(path.join(root, 'skills-manifest.json'), 'utf8')).skills;
// 落位由 install-package.cjs 的 targetFor 按 tier 决定：core → skills/，library → skills-library/。
// 两份随包载体互校，常驻数量不写死（README「不写死常驻数量」），只要求常驻清单各就其位。
function coreSkillTier(name) {
  const entry = catalogEntries.find(item => item.id === 'skill:' + name);
  assert.ok(entry, 'catalog 缺少 skill:' + name);
  const manifest = manifestSkills.find(item => item.name === name);
  assert.ok(manifest, 'skills-manifest 缺少 ' + name);
  const tier = entry.install?.tier === 'core' || entry.tier === 'core' ? 'core' : 'library';
  assert.equal(manifest.tier, tier, 'catalog 与 manifest 默认层不一致：' + name);
  return tier === 'core' ? 'skills' : 'skills-library';
}
function setHookTimeout(hook, timeout, legacy = false) {
  hook.timeout = timeout;
  if (!hook.args?.[0].endsWith('run-package-hook.cjs')) return;
  const payload = JSON.parse(Buffer.from(hook.args[1], 'base64url'));
  if (legacy) delete payload.timeout;
  else payload.timeout = timeout;
  hook.args[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
}
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-complete-profile-'));
  const client = path.join(home, "client ' dollar$ 中文");
  const env = { ...process.env, HOME: home, USERPROFILE: home, QODER_HOME: path.join(home, 'decoy') };
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  // 本文件验规则块与 hook 接线，与安装范围无关：固定 base，避免整包技能进临时客户端。
  const install = (extra = {}) => installer.apply(installer.prepare({ client, skillsScope: 'base', catalogFile: path.join(root, 'catalog.json'), ...extra }), { yes: true });
  const hooks = () => Object.entries(JSON.parse(fs.readFileSync(path.join(client, 'settings.json'))).hooks).flatMap(([event, groups]) => groups.flatMap(group => group.hooks.map(hook => ({ event, group, hook }))));
  const run = (script, payload) => {
    const selected = hooks().find(item => item.event === payload.hook_event_name && (item.hook.args?.[0].endsWith('/' + script) || item.hook.args?.[0].endsWith('\\' + script) || (item.hook.args?.[1] && Buffer.from(item.hook.args[1], 'base64url').toString().includes('"script":"' + script + '"'))));
    assert.ok(selected, script);
    return spawnSync(selected.hook.command, selected.hook.args, { input: JSON.stringify(payload), env, encoding: 'utf8', cwd: home, timeout: 20000, windowsHide: true });
  };
  return { home, client, env, install, hooks, run };
}
test('clean complete installation owns the full set of exec hooks, deduplicated routable core entries and portable rules', t => {
  const f = fixture(t), result = f.install();
  assert.equal(result.ready, true);
  assert.equal(result.receipt.profile, 'complete');
  assert.equal(f.hooks().length, 23);
  assert.ok(f.hooks().every(({ hook }) => hook.command === process.execPath && Array.isArray(hook.args)));
  // 常驻数量不钉死（2026-11-30 用户口径：可继续下降，稳定召出即可）：只验去重、检索入口在内、逐项装对层。
  assert.ok(profile.CORE_SKILLS.length > 0 && profile.CORE_SKILLS.includes('skills-router'));
  assert.equal(profile.CORE_SKILLS.length, new Set(profile.CORE_SKILLS).size);
  for (const name of profile.CORE_SKILLS) {
    const tier = coreSkillTier(name), other = tier === 'skills' ? 'skills-library' : 'skills';
    assert.ok(fs.existsSync(path.join(f.client, tier, name, 'SKILL.md')), tier + '/' + name);
    assert.equal(fs.existsSync(path.join(f.client, other, name, 'SKILL.md')), false, '装错层 ' + other + '/' + name);
  }
  for (const rel of Object.keys(profile.RULES)) assert.match(fs.readFileSync(path.join(f.client, rel), 'utf8'), /qoder-package-workflow:start/);
  assert.equal(profile.health(f.client).status, 'READY');
  assert.equal(fs.existsSync(path.join(f.home, 'decoy')), false);
  const settings = fs.readFileSync(path.join(f.client, 'settings.json'));
  const second = f.install(); assert.equal(second.ready, true);
  assert.ok(fs.readFileSync(path.join(f.client, 'settings.json')).equals(settings));
  assert.equal(f.hooks().length, 23);
  // Stop 顺序约束：采集必须先于门禁（自进化建议先于清理 R14/R15）。按落盘真实顺序断言，
  // 不 sort——HOOKS 表把 stop-gate 排回前面时本条必须红（可失败负对照）。
  const stop = f.hooks().filter(item => item.event === 'Stop').map(item => JSON.parse(Buffer.from(item.hook.args[1], 'base64url').toString()).script);
  assert.deepEqual(stop, ['evolution-capture.cjs', 'stop-gate.js']);
});
test('Windows keeps the same Node command across extension casing, without accepting executable aliases', { skip: process.platform !== 'win32' }, t => {
  const f = fixture(t);
  f.install();
  const file = path.join(f.client, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(file));
  const otherCase = process.execPath.replace(/\.exe$/i, ext => ext === '.EXE' ? '.exe' : '.EXE');
  assert.notEqual(otherCase, process.execPath);
  assert.equal(fs.realpathSync.native(otherCase), fs.realpathSync.native(process.execPath));
  for (const groups of Object.values(settings.hooks)) {
    for (const group of groups) for (const hook of group.hooks) hook.command = otherCase;
  }
  const original = Buffer.from(JSON.stringify(settings, null, 2) + '\n');
  fs.writeFileSync(file, original);
  for (const node of [otherCase, process.execPath]) {
    const status = spawnSync(node, [path.join(f.client, 'scripts/workflow-profile.cjs'), f.client], {
      cwd: f.home, env: f.env, encoding: 'utf8', timeout: 20000, windowsHide: true,
    });
    assert.equal(status.status, 0, status.stdout + status.stderr);
    assert.equal(JSON.parse(status.stdout).status, 'READY');
  }
  assert.equal(profile.completeSettings(original, f.client).state, 'KEEP');
  assert.equal(f.install().ready, true);
  assert.deepEqual(fs.readFileSync(file), original);

  const alias = path.join(f.home, 'node-alias');
  fs.symlinkSync(path.dirname(process.execPath), alias, 'junction');
  const aliasExe = path.join(alias, path.basename(process.execPath));
  assert.equal(fs.realpathSync.native(aliasExe), fs.realpathSync.native(process.execPath));
  for (const script of ['rules-reminder.js', 'run-package-hook.cjs']) {
    const moved = structuredClone(settings);
    const hook = moved.hooks.UserPromptSubmit.flatMap(group => group.hooks).find(item => item.args[0].endsWith(script));
    hook.command = aliasExe;
    fs.writeFileSync(file, JSON.stringify(moved));
    assert.equal(profile.health(f.client).status, 'INCOMPLETE');
    if (script === 'rules-reminder.js') {
      assert.throws(() => installer.settingsFor(fs.readFileSync(file), hook.args[0]), /接线冲突/);
    } else {
      assert.throws(() => profile.completeSettings(fs.readFileSync(file), f.client), /接线冲突/);
    }
  }
});

test('installed prompt, rule and core skill sizes stay bounded without truncating requests', t => {
  const f = fixture(t);
  assert.equal(f.install().ready, true);
  const prompt = '什么是闭包？';
  const run = f.run('rules-reminder.js', {
    hook_event_name: 'UserPromptSubmit', cwd: f.home, session_id: 'budget', request_message_id: 'question', prompt,
  });
  assert.equal(run.status, 0, run.stderr);
  const note = JSON.parse(run.stdout).hookSpecificOutput.additionalContext;
  const [reminder, workflow] = note.split('\n【工作方式 · 模型判断】');
  assert.ok(workflow && workflow.includes('WORKFLOW_BINDING ') && workflow.includes('完整用户消息为准】' + prompt));
  assert.match(reminder, /先只读预览命中范围/);
  assert.match(reminder, /沉默.*取消.*不授权/);
  assert.match(reminder, /重置/);
  assert.match(reminder, /只读.*零文件写入/);
  // UTF-8 is reproducible across hosts. Exclude machine fields with variable paths and binding IDs.
  const sizes = {};
  function budget(label, body, limit) {
    const bytes = Buffer.byteLength(body.replaceAll('\r\n', '\n'));
    if (bytes > limit) sizes[label] = { bytes, limit };
  }
  budget('static reminder', reminder, 3100);
  budget('workflow prose and schema', workflow.split('\n').filter(line => !line.startsWith('WORKFLOW_')).join('\n'), 2300);
  const read = rel => fs.readFileSync(path.join(f.client, rel), 'utf8');
  budget('managed rules', Object.keys(profile.RULES).map(read).join('\n'), 14336);
  for (const name of profile.CORE_SKILLS) {
    const installed = path.join(coreSkillTier(name), name);
    const entry = read(path.join(installed, 'SKILL.md'));
    budget(name, entry, 12288);
    // Moving detail out of the entry saves context only if the installed link still works.
    const docs = new Set(['SKILL.md']);
    for (const doc of docs) {
      const source = fs.readFileSync(path.join(root, 'skills', name, doc), 'utf8');
      assert.ok(source.trim(), name + ': empty document ' + doc);
      assert.equal(read(path.join(installed, doc)), source, name + ': ' + doc);
      // Follow Markdown links from the document that contains them, including merged skills.
      for (const ref of refsIn(source)) {
        const target = ref.split('#')[0];
        if (target.endsWith('.md')) docs.add(path.join(path.dirname(doc), target));
      }
    }
  }
  assert.deepEqual(sizes, {});
});
test('clean complete installation supplies bounded clarify/grill policy and usable kickoff fields', t => {
  const f = fixture(t), result = f.install();
  assert.equal(result.ready, true);
  const file = path.join(f.client, 'rules/long-task.md'), text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^## 分级澄清与提示词优化$/m);
  // 公开章节是唯一同源判据；仅把可执行路径改成规则实际所属客户端，不能引导 CN 调国际版。
  const publicRule = fs.readFileSync(path.join(root, 'Qoder-AI编码通用规则.md'), 'utf8');
  const policy = publicRule.match(/^## 分级澄清与提示词优化\r?\n[\s\S]*?\r?\n文案契约检查：[^\r\n]*/m);
  assert.ok(policy, 'public bounded clarify policy must remain locatable');
  const expected = policy[0].replace(/\r\n/g, '\n').replaceAll('~/.qoder', '<CLIENT_ROOT>')
    .replace('node <CLIENT_ROOT>/scripts/ambiguity-core.cjs', 'node "<CLIENT_ROOT>/scripts/ambiguity-core.cjs"')
    .replace('node <CLIENT_ROOT>/scripts/clarify-contract.test.js', 'node "<CLIENT_ROOT>/scripts/clarify-contract.test.js"');
  assert.ok(text.includes(expected), 'installed policy must include the complete public policy and behavior cases');
  for (const phrase of ['仅在本轮注入开工确认卡时', 'askTool=false', '纯问答、只读审阅', '高置信仅要求复核']) {
    assert.ok(text.includes(phrase), 'missing scope in installed policy: ' + phrase);
  }
  assert.doesNotMatch(text, /高置信按 C 档处理|除简单纯问答外，确认后仍要按开工确认卡/);
  assert.ok(text.includes('<CLIENT_ROOT>') && text.includes('本规则文件所属客户端'));
  assert.equal(text.includes('~/.qoder/'), false, 'installed policy must not execute another client script');
  assert.match(text, /^## 开工确认卡字段（kickoff compose\/record）$/m);
  for (const field of ['KICKOFF_CONTEXT', 'KICKOFF_BINDING', 'KICKOFF_COMPOSE_COMMAND', 'KICKOFF_RECORD_COMMAND',
    'card.schema', 'card.taskId', 'card.profile', 'card.bindingDigest', 'card.understanding', 'card.steps', 'card.parallel',
    'card.interpretations', 'card.documentation', 'card.goal', 'card.verification', 'cardDigest',
    'selections.documentation', 'selections.goal', 'selections.parallel', 'selections.verification', '--compose', '--record', '--from-file']) {
    assert.ok(text.includes(field), 'missing kickoff field guide: ' + field);
  }
  // 真正检查安装产物，而不是让政策测试回退到仓库内完整文档后恒绿。
  const contract = spawnSync(process.execPath, ['--test', path.join(root, 'scripts/clarify-contract.test.js')], {
    env: { ...f.env, CLARIFY_POLICY_FILE: file }, cwd: f.home, encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  assert.equal(contract.status, 0, String(contract.stdout || '') + String(contract.stderr || '') + String(contract.error || ''));
});
test('long-task managed marker customization refuses publication while outside prose survives', t => {
  const f = fixture(t), file = path.join(f.client, 'rules/long-task.md');
  const prefix = '# Local continuation notes\nLOCAL_LONG_TASK_PREFIX\n', suffix = '\nLOCAL_LONG_TASK_SUFFIX\n';
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, prefix);
  f.install(); fs.appendFileSync(file, suffix); f.install();
  const baseline = fs.readFileSync(file, 'utf8');
  assert.ok(baseline.startsWith(prefix) && baseline.endsWith(suffix));
  assert.equal(baseline.split(profile.START).length, 2);
  const settings = fs.readFileSync(path.join(f.client, 'settings.json'));
  const receipt = fs.readFileSync(path.join(f.client, 'package-activation.json'));
  const cases = [
    ['local customization', baseline.replace('当前状态及本轮证据', 'LOCAL_LONG_TASK_CUSTOMIZATION'), /本地定制/],
    ['missing end', baseline.replace(profile.END, ''), /标记无效/],
    ['duplicate start', baseline.replace(profile.START, profile.START + '\n' + profile.START), /标记无效/],
    ['duplicate end', baseline.replace(profile.END, profile.END + '\n' + profile.END), /标记无效/],
  ];
  for (const [label, changed, error] of cases) {
    assert.notEqual(changed, baseline, label + ' negative fixture must really change the rule');
    fs.writeFileSync(file, changed);
    assert.throws(() => f.install(), error, label);
    assert.equal(fs.readFileSync(file, 'utf8'), changed, label + ' must preserve writer bytes');
    assert.ok(fs.readFileSync(path.join(f.client, 'settings.json')).equals(settings), label + ' changed settings');
    assert.ok(fs.readFileSync(path.join(f.client, 'package-activation.json')).equals(receipt), label + ' changed receipt');
  }
});
test('legacy long-task receipt upgrades its three-paragraph block and preserves local prose', t => {
  const f = fixture(t); f.install();
  const rel = 'rules/long-task.md', file = path.join(f.client, rel), receiptFile = path.join(f.client, 'package-activation.json');
  // 固定历史载体，不能从当前 RULES 派生，否则缺章回归会被新模板掩盖。
  const oldBlock = [profile.START, '# 长任务与接续',
    '沿现有任务卡记录目标与适用授权、当前状态及本轮证据、下一条具体操作、阻塞和关键文件入口。使用 /checkpoint 前先检查写入授权；只读任务在回复中交接，不写队列。',
    '上下文或会话接近承载上限时先保存可接续状态，再使用宿主支持的接续入口。检查真实进程、会话与写入归属，不删除锁、不改会话数据库、不停止其他活跃任务。队列和会话摘要只作线索，接手先核对当前用户意图与现场状态。',
    '目标只在明确要求时创建。使用 goal-driven-execution 或 continuation-state-audit 前读取真实技能入口；未验证的宿主接续能力标明前置条件，不假报自动接续。', profile.END].join('\n');
  const digest = value => crypto.createHash('sha256').update(value).digest('hex');
  const prefix = '# My task notes\nLEGACY_RULE_PREFIX\n\n', suffix = '\n\nLEGACY_RULE_SUFFIX\n';
  fs.writeFileSync(file, prefix + oldBlock + suffix);
  const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  receipt.managedRules[rel] = digest(oldBlock); fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n');
  const settings = fs.readFileSync(path.join(f.client, 'settings.json'));
  const upgraded = f.install(), text = fs.readFileSync(file, 'utf8');
  assert.equal(upgraded.ready, true);
  assert.notEqual(upgraded.receipt.managedRules[rel], digest(oldBlock), 'legacy block must actually gain the missing policy');
  assert.equal(upgraded.receipt.managedRules[rel], digest(profile.START + '\n' + profile.RULES[rel].trimEnd() + '\n' + profile.END));
  assert.ok(text.startsWith(prefix) && text.endsWith(suffix));
  assert.equal(text.split(profile.START).length, 2);
  assert.match(text, /^## 分级澄清与提示词优化$/m);
  assert.match(text, /^## 开工确认卡字段（kickoff compose\/record）$/m);
  assert.ok(fs.readFileSync(path.join(f.client, 'settings.json')).equals(settings));
  assert.equal(profile.health(f.client).status, 'READY');
  const bytes = fs.readFileSync(file); assert.equal(f.install().ready, true);
  assert.ok(fs.readFileSync(file).equals(bytes), 'second migration must be byte-for-byte idempotent');
});
test('installed async fact hook reads payload cwd and never the launcher cwd', t => {
  const f = fixture(t); f.install();
  const project = path.join(f.home, 'project-B'); fs.mkdirSync(project);
  const add = spawnSync(process.execPath, [path.join(f.client, 'scripts/fact-ledger.cjs'), '--add', 'FACT_SENTINEL_B'], { cwd: project, env: { ...f.env, QODER_HOME: f.client }, encoding: 'utf8' });
  assert.equal(add.status, 0, add.stderr);
  const result = f.run('fact-ledger.cjs', { hook_event_name: 'UserPromptSubmit', cwd: project, session_id: 'facts-B', prompt: '核对事实' });
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /FACT_SENTINEL_B/);
});
test('profile health detects removal of every declared hook, including routing', t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), bytes = fs.readFileSync(file);
  const all = f.hooks();
  for (const { event, hook } of all) {
    const settings = JSON.parse(bytes);
    for (const group of settings.hooks[event]) group.hooks = group.hooks.filter(item => JSON.stringify(item) !== JSON.stringify(hook));
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    assert.equal(profile.health(f.client).status, 'INCOMPLETE', event + ':' + hook.args[0]);
  }
  fs.writeFileSync(file, bytes);
  assert.equal(profile.health(f.client).status, 'READY');
});
test('managed rule changes require review while unrelated local prose survives updates', t => {
  const f = fixture(t); fs.mkdirSync(f.client, { recursive: true });
  fs.writeFileSync(path.join(f.client, 'AGENTS.md'), '# Personal rules\nLOCAL_SENTINEL\n');
  f.install(); f.install();
  const file = path.join(f.client, 'AGENTS.md'), text = fs.readFileSync(file, 'utf8');
  assert.match(text, /LOCAL_SENTINEL/); assert.equal(text.split(profile.START).length, 2);
  fs.writeFileSync(file, text.replace('默认简体中文', 'LOCAL_CUSTOMIZATION'));
  const changed = fs.readFileSync(file);
  assert.throws(() => f.install(), /本地定制/);
  assert.ok(fs.readFileSync(file).equals(changed));
  assert.equal(profile.health(f.client).status, 'INCOMPLETE');
});
test('legacy routing remains selected until an explicit complete upgrade', t => {
  const f = fixture(t); f.install({ profile: 'routing', workflowMode: 'route' });
  const keep = f.install(); assert.equal(keep.receipt.profile, 'routing'); assert.equal(f.hooks().length, 1);
  const upgrade = f.install({ profile: 'complete' }); assert.equal(upgrade.ready, true);
  assert.equal(f.hooks().length, 23);
  assert.equal(f.hooks().find(item => item.hook.args[0].endsWith('rules-reminder.js')).hook.args.at(-1), 'route');
  assert.throws(() => f.install({ profile: 'routing' }), /不能.*卸载/);
});
test('selected client budget ignores another client with the same session id', t => {
  const f = fixture(t); f.install();
  const cwd = path.join(f.home, 'project'), rel = cwd.replace(/[\\/:]/g, '-');
  const selected = path.join(f.client, 'projects', rel), other = path.join(f.home, '.qoder-cn/projects', rel);
  for (const dir of [selected, other]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(selected, 'same-session.jsonl'), '{}\n');
  fs.writeFileSync(path.join(other, 'same-session.jsonl'), 'x'.repeat(4096));
  const spec = profile.HOOKS.find(item => item[0] === 'UserPromptSubmit' && item[1] === 'session-budget.js'), call = profile.invocation(f.client, spec);
  const result = spawnSync(call.executable, call.args, { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd, session_id: 'same-session' }), env: { ...f.env, SB_YELLOW_MB: '0.001', SB_ORANGE_MB: '1', SB_RED_MB: '2' }, encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout.trim(), '');
});
test('legacy full hooks upgrade in place and preserve the private extra hook', t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), settings = JSON.parse(fs.readFileSync(file));
  for (const { event, hook } of f.hooks()) {
    if (hook.args[0].endsWith('rules-reminder.js')) continue;
    const payload = JSON.parse(Buffer.from(hook.args[1], 'base64url'));
    const target = settings.hooks[event].flatMap(group => group.hooks).find(item => JSON.stringify(item) === JSON.stringify(hook));
    target.command = '"' + process.execPath + '" "' + path.join(f.client, 'scripts', payload.script) + '"' + (payload.args.length ? ' --hook' : '');
    delete target.args;
  }
  settings.hooks.SessionStart.push({ hooks: [{ type: 'command', command: 'PRIVATE_BYOK_SENTINEL', timeout: 10 }] });
  fs.writeFileSync(file, JSON.stringify(settings));
  assert.equal(f.install().ready, true);
  assert.equal(f.hooks().length, 24);
  assert.equal(f.hooks().filter(item => item.hook.command === 'PRIVATE_BYOK_SENTINEL').length, 1);
  assert.equal(profile.health(f.client).status, 'READY');
});
test('launcher payload encodes safe effective timeout headroom instead of the shipped floor', () => {
  const client = path.resolve(os.tmpdir(), 'payload-client');
  assert.equal(profile.MAX_HOOK_TIMEOUT, Math.floor(0x7fffffff / 1000));
  assert.equal(profile.MAX_HOOK_TIMEOUT, 2147483);
  for (const spec of profile.HOOKS) {
    const defaultCall = profile.invocation(client, spec);
    assert.equal(JSON.parse(Buffer.from(defaultCall.args[1], 'base64url')).timeout, spec[2]);
    for (const timeout of [spec[2], 60, 2147483]) {
      const call = profile.invocation(client, spec, timeout), payload = JSON.parse(Buffer.from(call.args[1], 'base64url'));
      assert.equal(payload.timeout, timeout);
      assert.deepEqual(Object.keys(payload).sort(), ['args', 'client', 'event', 'script', 'timeout']);
    }
    for (const timeout of [spec[2] - 1, 1, 0, -1, 1.5, '60', null, false, NaN, Infinity, 2147484, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => profile.invocation(client, spec, timeout), /timeout/, spec[1] + '/' + String(timeout));
      assert.equal(profile.localHookTimeout(timeout, spec[2]), false);
    }
  }
});

test('legacy launcher budgets migrate while contradictory explicit budgets preserve settings', t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), settings = JSON.parse(fs.readFileSync(file));
  const hook = settings.hooks.PreToolUse[0].hooks[0];
  setHookTimeout(hook, 60, true);
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  assert.equal(profile.health(f.client).status, 'INCOMPLETE');
  const upgraded = profile.completeSettings(fs.readFileSync(file), f.client);
  assert.equal(upgraded.state, 'UPDATE');
  const next = JSON.parse(upgraded.bytes), canonical = next.hooks.PreToolUse[0].hooks[0];
  assert.equal(canonical.timeout, 60);
  assert.equal(JSON.parse(Buffer.from(canonical.args[1], 'base64url')).timeout, 60);
  assert.equal(profile.completeSettings(upgraded.bytes, f.client).state, 'KEEP');
  fs.writeFileSync(file, upgraded.bytes);
  assert.equal(profile.health(f.client).status, 'READY');
  const receipt = fs.readFileSync(path.join(f.client, 'package-activation.json'));
  for (const value of [30, 1, 1.5, '60', null, 2147484, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1]) {
    const broken = structuredClone(next), selected = broken.hooks.PreToolUse[0].hooks[0];
    const payload = JSON.parse(Buffer.from(selected.args[1], 'base64url'));
    payload.timeout = value; selected.args[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
    fs.writeFileSync(file, JSON.stringify(broken, null, 2) + '\n');
    const bytes = fs.readFileSync(file);
    assert.equal(profile.health(f.client).status, 'INCOMPLETE');
    assert.throws(() => f.install(), /完整工作流.*冲突/);
    assert.ok(fs.readFileSync(file).equals(bytes));
    assert.ok(fs.readFileSync(path.join(f.client, 'package-activation.json')).equals(receipt));
  }
});

test('launcher rejects noncanonical tokens and unknown payload fields before publication', async t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), baseline = JSON.parse(fs.readFileSync(file));
  const receipt = fs.readFileSync(path.join(f.client, 'package-activation.json'));
  const mutations = [
    ['unknown legacy field', (hook, payload) => { delete payload.timeout; payload.privateBudget = 60; }],
    ['unknown budget field', (hook, payload) => { payload.privateBudget = 60; }],
    ['non-object payload', hook => { hook.args[1] = Buffer.from('null').toString('base64url'); }],
    ['padded token', hook => { hook.args[1] += '='; }],
    ['oversized token', hook => { hook.args[1] = 'A'.repeat(32769); }],
    ['noncanonical legacy token', (hook, payload) => {
      delete payload.timeout;
      let text = JSON.stringify(payload);
      if (Buffer.byteLength(text) % 3 === 0) text += ' ';
      const canonical = Buffer.from(text).toString('base64url'), alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      hook.args[1] = canonical.slice(0, -1) + alphabet[alphabet.indexOf(canonical.at(-1)) + 1];
      assert.equal(Buffer.from(hook.args[1], 'base64url').toString(), text, 'negative control must decode to the same bytes');
    }],
  ];
  for (const [label, mutate] of mutations) await t.test(label, () => {
    const settings = structuredClone(baseline), hook = settings.hooks.PreToolUse[0].hooks[0];
    const payload = JSON.parse(Buffer.from(hook.args[1], 'base64url')), original = hook.args[1];
    mutate(hook, payload);
    if (hook.args[1] === original) hook.args[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    const bytes = fs.readFileSync(file);
    assert.equal(profile.health(f.client).status, 'INCOMPLETE', label);
    assert.throws(() => f.install(), /完整工作流.*冲突/, label);
    assert.ok(fs.readFileSync(file).equals(bytes), label + ' changed settings');
    assert.ok(fs.readFileSync(path.join(f.client, 'package-activation.json')).equals(receipt), label + ' changed receipt');
  });
});

test('native argv hooks upgrade once without duplicates and keep private metadata and headroom', t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), settings = JSON.parse(fs.readFileSync(file));
  for (const groups of Object.values(settings.hooks)) for (const group of groups) for (const hook of group.hooks) {
    if (!hook.args[0].endsWith('run-package-hook.cjs')) continue;
    const payload = JSON.parse(Buffer.from(hook.args[1], 'base64url'));
    hook.args = [path.join(f.client, 'scripts', payload.script), ...payload.args];
    hook.timeout = 60;
    hook.localNote = payload.event + '/' + payload.script;
    group.localNote = 'PRESERVE_GROUP';
  }
  settings.privatePolicy = { keep: 'PRIVATE_SETTINGS' };
  const privateHook = { type: 'command', command: 'PRIVATE_BYOK_SENTINEL', args: ['--private'], timeout: 90 };
  settings.hooks.SessionStart[0].hooks.splice(0, 0, privateHook);
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  assert.equal(profile.health(f.client).status, 'INCOMPLETE', 'native calls require the client-bound launcher upgrade');
  assert.equal(f.install().ready, true);
  const upgraded = JSON.parse(fs.readFileSync(file));
  assert.equal(f.hooks().length, 24, 'native aliases must be upgraded in their slots, never duplicated');
  assert.deepEqual(upgraded.privatePolicy, settings.privatePolicy);
  assert.deepEqual(upgraded.hooks.SessionStart[0].hooks[0], privateHook);
  const owned = f.hooks().filter(item => item.hook.args?.[0].endsWith('run-package-hook.cjs'));
  assert.equal(owned.length, profile.HOOKS.length);
  for (const { event, group, hook } of owned) {
    const payload = JSON.parse(Buffer.from(hook.args[1], 'base64url'));
    assert.equal(hook.timeout, 60);
    assert.equal(payload.timeout, hook.timeout);
    assert.equal(hook.localNote, event + '/' + payload.script);
    assert.equal(group.localNote, 'PRESERVE_GROUP');
    if (payload.script === 'fact-ledger.cjs') assert.deepEqual(payload.args, ['--hook']);
  }
  assert.equal(profile.health(f.client).status, 'READY');
  const bytes = fs.readFileSync(file);
  assert.equal(f.install().ready, true);
  assert.ok(fs.readFileSync(file).equals(bytes));
});

test('completeSettings upgrades dedicated MCP cursor guards without broadening local hooks', t => {
  const f = fixture(t);
  const guard = path.join(f.client, 'scripts', 'cua-cursor-guard.js');
  fs.mkdirSync(path.dirname(guard), { recursive: true });
  fs.writeFileSync(guard, '');
  for (const event of ['PreToolUse', 'PostToolUse']) {
    for (const matcher of ['mcp_call|mcp__cua[_-]?driver__.*|^Bash$', 'mcp_call|mcp__cua[_-]?(?:driver|computer[_-]?use)__.*|^Bash$']) {
      const group = { matcher, hooks: [{ type: 'command', command: '"' + process.execPath + '" "' + guard + '"', timeout: 10 }] };
      const upgrade = () => profile.completeSettings(Buffer.from(JSON.stringify({ hooks: { [event]: [group] } })), f.client);
      const result = upgrade();
      const upgraded = JSON.parse(result.bytes).hooks[event][0];
      assert.equal(upgraded.matcher, undefined);
      assert.equal(upgraded.hooks.length, 1);
      assert.ok(upgraded.hooks[0].args[0].endsWith('run-package-hook.cjs'));
      group.hooks.push({ type: 'command', command: 'private' });
      assert.throws(upgrade, /完整工作流 hook 冲突/);
      group.hooks.pop();
      group.matcher += '|private';
      assert.throws(upgrade, /完整工作流 hook 冲突/);
    }
  }
});

test('completeSettings migrates only exclusive historical matchers for memory writes and reads', t => {
  const f = fixture(t); f.install();
  const baseline = fs.readFileSync(path.join(f.client, 'settings.json'));
  const find = (settings, event, script) => settings.hooks[event].find(item => item.hooks.some(hook => {
    if (!Array.isArray(hook.args) || hook.args[0] !== path.join(f.client, 'scripts/run-package-hook.cjs')) return false;
    return JSON.parse(Buffer.from(hook.args[1], 'base64url')).script === script;
  }));
  const cases = [
    ['PreToolUse', 'memory-risk-guard.js', [
      '^(Write|Edit|MultiEdit)$',
      '^(Write|Edit|MultiEdit|Bash)$',
      '^(Write|Edit|MultiEdit|Bash|(mcp__qoder-memory__)?UpdateMemory)$',
    ],
      ['Write', 'Edit', 'MultiEdit', 'Bash', 'UpdateMemory', 'mcp__qoder-memory__UpdateMemory', 'mcp__other__UpdateMemory'], ['GetMemory', 'SearchMemory', 'OtherUpdateMemory']],
    ['PostToolUse', 'context-risk-guard.js', [
      '^Bash$|^Read$|^Agent$|^Task$|mcp_call',
      '^Bash$|^Read$|^Agent$|^Task$|mcp_call|^(mcp__qoder-memory__)?(GetMemory|SearchMemory)$',
    ],
      ['Bash', 'Read', 'Agent', 'Task', 'mcp_call', 'GetMemory', 'SearchMemory', 'mcp__qoder-memory__GetMemory', 'mcp__qoder-memory__SearchMemory', 'mcp__other__GetMemory'], ['UpdateMemory', 'SearchMemoryPreview', 'OtherGetMemory']],
  ];
  for (const [event, script, oldMatchers, positives, negatives] of cases) {
    for (const old of oldMatchers) {
      const settings = JSON.parse(baseline);
      const group = find(settings, event, script);
      group.matcher = old;
      group.localNote = 'PRESERVE_GROUP';
      group.hooks[0].localNote = 'PRESERVE_HOOK';
      const upgraded = profile.completeSettings(Buffer.from(JSON.stringify(settings)), f.client);
      const migrated = find(JSON.parse(upgraded.bytes), event, script);
      assert.equal(upgraded.state, 'UPDATE');
      assert.equal(migrated.localNote, 'PRESERVE_GROUP');
      assert.equal(migrated.hooks[0].localNote, 'PRESERVE_HOOK');
      const regex = new RegExp(migrated.matcher);
      for (const name of positives) assert.ok(regex.test(name), name);
      for (const name of negatives) assert.equal(regex.test(name), false, name);
      assert.equal(profile.completeSettings(upgraded.bytes, f.client).state, 'KEEP');

      group.hooks.push({ type: 'command', command: 'PRIVATE_EXTRA', timeout: 30 });
      assert.throws(() => profile.completeSettings(Buffer.from(JSON.stringify(settings)), f.client), /完整工作流 hook 冲突/);
      group.hooks.pop();
      group.matcher = old + '|^LOCAL_ONLY$';
      assert.throws(() => profile.completeSettings(Buffer.from(JSON.stringify(settings)), f.client), /完整工作流 hook 冲突/);
    }
  }
  assert.ok(fs.readFileSync(path.join(f.client, 'settings.json')).equals(baseline));
});

test('native argv hook conflicts refuse before publication and preserve settings bytes', async t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), baseline = JSON.parse(fs.readFileSync(file));
  const mutations = [
    ['wrong node executable', (s, h) => { h.command = path.join(f.home, 'other-node.exe'); }],
    ['wrong client script', (s, h) => { h.args[0] = path.join(root, 'scripts/edit-guard.js'); }],
    ['unexpected argv', (s, h) => { h.args.push('--hook'); }],
    ['string argv', (s, h) => { h.args = path.join(f.client, 'scripts/edit-guard.js'); }],
    ['node flags before script', (s, h) => { h.args.unshift('--trace-warnings'); }],
    ['wrong event', (s, h) => { s.hooks.PreToolUse[0].hooks = []; (s.hooks.UnknownEvent ||= []).push({ hooks: [h] }); }],
    ['wrong matcher', s => { s.hooks.PreToolUse[0].matcher = '^Read$'; }],
    ['wrong hook type', (s, h) => { h.type = 'prompt'; }],
    ['short timeout', (s, h) => { h.timeout = 1; }],
    ['environment override', (s, h) => { h.env = { PRIVATE: 'KEEP' }; }],
    ['shell override', (s, h) => { h.shell = 'PRIVATE_SHELL'; }],
    ['duplicate native', (s, h) => { s.hooks.PreToolUse[0].hooks.push(structuredClone(h)); }],
    ['native plus wrapper', s => { s.hooks.PreToolUse[0].hooks.push(structuredClone(baseline.hooks.PreToolUse[0].hooks[0])); }],
    ['missing required fact argv', s => {
      const fact = s.hooks.UserPromptSubmit.flatMap(g => g.hooks).find(h => h.args?.[0].endsWith('run-package-hook.cjs') && JSON.parse(Buffer.from(h.args[1], 'base64url')).script === 'fact-ledger.cjs');
      fact.args = [path.join(f.client, 'scripts/fact-ledger.cjs')];
    }],
  ];
  for (const [label, mutate] of mutations) await t.test(label, () => {
    const settings = structuredClone(baseline), hook = settings.hooks.PreToolUse[0].hooks[0];
    hook.command = process.execPath; hook.args = [path.join(f.client, 'scripts/edit-guard.js')]; hook.timeout = 60;
    mutate(settings, hook);
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    const bytes = fs.readFileSync(file);
    assert.equal(profile.health(f.client).status, 'INCOMPLETE', label);
    assert.throws(() => f.install(), /完整工作流.*冲突/, label);
    assert.ok(fs.readFileSync(file).equals(bytes), label + ' changed settings');
  });
});

test('complete profile refuses customized pre/post dispatchers without expanding or deleting them', async t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), baseline = JSON.parse(fs.readFileSync(file));
  const receipt = fs.readFileSync(path.join(f.client, 'package-activation.json'));
  for (const [event, script] of [['PreToolUse', 'pre-tool-dispatcher.js'], ['PostToolUse', 'post-tool-dispatcher.js']]) {
    for (const native of [false, true]) await t.test(script + (native ? ' native' : ' command'), () => {
      const settings = structuredClone(baseline), target = path.join(f.client, 'scripts', script);
      const dispatcher = { type: 'command', command: native ? process.execPath : '"' + process.execPath + '" "' + target + '" --private-mode', timeout: 600, env: { PRIVATE_DISPATCHER: 'KEEP' } };
      if (native) dispatcher.args = [target, '--private-mode'];
      settings.hooks[event] = [{ matcher: '^Bash$', privateGroup: 'KEEP', hooks: [{ type: 'command', command: 'PRIVATE_EXTRA', timeout: 30 }, dispatcher] }];
      fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
      const bytes = fs.readFileSync(file);
      assert.equal(profile.health(f.client).status, 'INCOMPLETE');
      assert.throws(() => f.install(), error => /dispatcher.*不兼容/.test(error.message) && error.message.includes(script));
      assert.ok(fs.readFileSync(file).equals(bytes), 'dispatcher settings must remain byte-for-byte unchanged');
      assert.ok(fs.readFileSync(path.join(f.client, 'package-activation.json')).equals(receipt));
    });
  }
});

test('reversed Stop hook slots upgrade capture before gate without moving private hooks or groups', async t => {
  for (const sameGroup of [true, false]) await t.test(sameGroup ? 'same group' : 'multiple groups', () => {
    const f = fixture(t); f.install();
    const file = path.join(f.client, 'settings.json'), settings = JSON.parse(fs.readFileSync(file));
    const [capture, gate] = settings.hooks.Stop.flatMap(g => g.hooks);
    setHookTimeout(capture, 60); capture.localNote = 'CAPTURE_HEADROOM';
    setHookTimeout(gate, 90); gate.localNote = 'GATE_HEADROOM';
    const privateHook = n => ({ type: 'command', command: 'PRIVATE_STOP_' + n, timeout: 30 });
    settings.hooks.Stop = sameGroup
      ? [{ localGroup: 'A', hooks: [privateHook(1), gate, privateHook(2), capture, privateHook(3)] }]
      : [{ localGroup: 'A', hooks: [privateHook(1), gate, privateHook(2)] }, { localGroup: 'B', hooks: [privateHook(3)] }, { localGroup: 'C', hooks: [privateHook(4), capture, privateHook(5)] }];
    const expected = structuredClone(settings);
    expected.hooks.Stop[0].hooks[1] = structuredClone(capture);
    expected.hooks.Stop[sameGroup ? 0 : 2].hooks[sameGroup ? 3 : 1] = structuredClone(gate);
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    assert.equal(profile.health(f.client).status, 'INCOMPLETE', 'reversed owned Stop order is not READY');
    assert.equal(f.install().ready, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), expected);
    assert.equal(profile.health(f.client).status, 'READY');
    const bytes = fs.readFileSync(file);
    assert.equal(f.install().ready, true);
    assert.ok(fs.readFileSync(file).equals(bytes));
  });
});

test('conflicting/disabled hooks refuse before publication and preserve settings', t => {
  const f = fixture(t); f.install();
  const file = path.join(f.client, 'settings.json'), settings = JSON.parse(fs.readFileSync(file));
  const first = settings.hooks.PreToolUse[0].hooks[0]; first.args[1] += 'INVALID';
  fs.writeFileSync(file, JSON.stringify(settings));
  const before = fs.readFileSync(file);
  assert.throws(() => f.install(), /冲突/);
  assert.ok(fs.readFileSync(file).equals(before));
  assert.equal(profile.health(f.client).status, 'INCOMPLETE');
  const disabled = { ...settings, disableAllHooks: true };
  fs.writeFileSync(file, JSON.stringify(disabled));
  assert.throws(() => f.install(), /已禁用/);
});
test('settings publication failure rolls back complete rules and newly installed capabilities', t => {
  const f = fixture(t); fs.mkdirSync(f.client, { recursive: true });
  const settings = path.join(f.client, 'settings.json'), agents = path.join(f.client, 'AGENTS.md');
  fs.writeFileSync(settings, '{"personal":"PRESERVE"}'); fs.writeFileSync(agents, '# Personal\nPRESERVE_RULE\n');
  const preload = path.join(f.home, 'fail-settings.cjs');
  fs.writeFileSync(preload, `const fs=require('node:fs'),open=fs.openSync;fs.openSync=function(file,flags,...args){if(file===${JSON.stringify(settings)}&&flags==='wx')throw new Error('fixture profile publication failure');return open.call(this,file,flags,...args);};`);
  // 本文件验规则块与 hook 接线，与安装范围无关：固定 base，避免整包技能进临时客户端。
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/install-package.cjs'), '--yes', '--skills-scope', 'base', '--client-root', f.client], { env: { ...f.env, NODE_OPTIONS: '--require ' + JSON.stringify(preload) }, input: '', encoding: 'utf8', timeout: 90000, windowsHide: true });
  assert.notEqual(result.status, 0); assert.match(result.stderr, /本事务变更已回滚/);
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"personal":"PRESERVE"}');
  assert.equal(fs.readFileSync(agents, 'utf8'), '# Personal\nPRESERVE_RULE\n');
  for (const rel of ['rules/long-task.md', 'rules/vibe-coding.md', 'scripts/run-package-hook.cjs', 'skills/skills-router/SKILL.md', 'skills-index.json', 'share-package.json']) assert.equal(fs.existsSync(path.join(f.client, rel)), false, rel);
});
test('concurrent managed rule edits after publication refuse ready and retain the writer bytes', t => {
  const f = fixture(t), settings = path.join(f.client, 'settings.json'), agents = path.join(f.client, 'AGENTS.md');
  const preload = path.join(f.home, 'concurrent-rule.cjs');
  fs.writeFileSync(preload, `const fs=require('node:fs'),open=fs.openSync;let fired=false;fs.openSync=function(file,flags,...args){if(!fired&&file===${JSON.stringify(settings)}&&flags==='wx'){fired=true;fs.writeFileSync(${JSON.stringify(agents)},'CONCURRENT_WRITER_RULE');}return open.call(this,file,flags,...args);};`);
  // 本文件验规则块与 hook 接线，与安装范围无关：固定 base，避免整包技能进临时客户端。
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/install-package.cjs'), '--yes', '--skills-scope', 'base', '--client-root', f.client], { env: { ...f.env, NODE_OPTIONS: '--require ' + JSON.stringify(preload) }, input: '', encoding: 'utf8', timeout: 90000, windowsHide: true });
  assert.notEqual(result.status, 0); assert.match(result.stderr, /已发布内容在事务期间改变/);
  assert.equal(fs.readFileSync(agents, 'utf8'), 'CONCURRENT_WRITER_RULE');
  assert.equal(fs.existsSync(path.join(f.client, 'package-activation.json')), false);
  assert.equal(fs.existsSync(path.join(f.client, 'share-package.json')), false);
});
test('health reports a missing required skill in every tier actually monitored and recovers after restore', t => {
  const f = fixture(t); f.install();
  // health 只监控 receipt.requiredFiles（base 依赖闭包 + 常驻清单），可选按需技能不进监控。
  // 负对照按实际监控的层取样：常驻最小集全在 skills/ 时就不会有 skills-library 样本；
  // 将来把按需技能纳入常驻清单时，这里会自动把该层加入负对照。
  const receipt = JSON.parse(fs.readFileSync(path.join(f.client, 'package-activation.json'), 'utf8'));
  const sample = new Map();
  for (const name of profile.CORE_SKILLS) { const tier = coreSkillTier(name); if (!sample.has(tier)) sample.set(tier, name); }
  for (const rel of receipt.requiredFiles || []) {
    const tier = rel.split('/')[0];
    if ((tier === 'skills' || tier === 'skills-library') && rel.endsWith('/SKILL.md') && !sample.has(tier)) sample.set(tier, rel.split('/')[1]);
  }
  assert.ok(sample.size >= 1, '至少应有一个被监控的技能层样本');
  for (const [tier, name] of sample) {
    const rel = tier + '/' + name + '/SKILL.md', file = path.join(f.client, ...rel.split('/'));
    const bytes = fs.readFileSync(file);
    fs.rmSync(file);
    const broken = profile.health(f.client);
    assert.equal(broken.status, 'INCOMPLETE', name);
    assert.ok(broken.issues.includes('FILE_MISSING:' + rel), name + ' :: ' + broken.issues.join(','));
    fs.writeFileSync(file, bytes);
    assert.equal(profile.health(f.client).status, 'READY', name);
  }
});

// ── 本地 timeout 余量：随包默认是下限，不是唯一合法值 ─────────────────────────────
// 根修背景：现役 profile 故意把 hook 余量调大（本机 12 条为 30），旧守卫硬要求 === 10，
// 于是 command 逐字一致、本该 KEEP 的接线被整体判冲突，包部署 fail-closed 拒绝。
// 修法只放开有界安全整数余量；短值、非整数和 Node 毫秒计时器溢出值仍判冲突。
test('local hook timeout predicate accepts only safe bounded integer headroom at or above the shipped floor', () => {
  for (const shipped of [10, 15, 20]) {
    for (const value of [shipped, shipped + 1, 30, 600, 2147483]) assert.equal(profile.localHookTimeout(value, shipped), true, shipped + '/' + value);
    for (const value of [shipped - 1, 1, 0, -1, 1.5, NaN, Infinity, 2147484, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1]) assert.equal(profile.localHookTimeout(value, shipped), false, shipped + '/' + value);
    for (const value of ['30', undefined, null, {}, []]) assert.equal(profile.localHookTimeout(value, shipped), false, shipped + '/' + JSON.stringify(value));
  }
  // 负对照：把下限当成「唯一合法值」的旧写法必须被这条断言否证（30 在旧写法下会被拒）。
  assert.equal(profile.localHookTimeout(30, 10), true);
});

test('completeSettings preserves larger local hook timeouts and still rejects shorter or non-integer ones', t => {
  const f = fixture(t);
  f.install();
  const file = path.join(f.client, 'settings.json');
  const shipped = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entries = () => Object.values(shipped.hooks).flatMap(groups => groups.flatMap(group => group.hooks));
  const before = entries().map(hook => hook.timeout);
  assert.ok(before.length >= 16, 'hooks=' + before.length);

  // 正例：全部调大到 30（>= 各自随包下限）⇒ 不抛错，且逐条保留 30，不被静默降回默认。
  // 旧四字段 payload 的外层余量升级后必须贯通到内层预算。
  for (const hook of entries()) setHookTimeout(hook, 30, true);
  fs.writeFileSync(file, JSON.stringify(shipped, null, 2) + '\n');
  const kept = profile.completeSettings(fs.readFileSync(file), f.client);
  const after = Object.values(JSON.parse(kept.bytes.toString()).hooks).flatMap(groups => groups.flatMap(group => group.hooks));
  assert.ok(after.length >= 16);
  for (const hook of after) {
    assert.equal(hook.timeout, 30, '本地余量被降回随包默认');
    if (hook.args?.[0].endsWith('run-package-hook.cjs')) assert.equal(JSON.parse(Buffer.from(hook.args[1], 'base64url')).timeout, 30);
  }

  // 负例：短值、非整数、字符串和超出 Node 毫秒计时器上限的预算仍判冲突。
  for (const bad of [9, 1, 0, -1, 1.5, '30', 2147484, Number.MAX_SAFE_INTEGER]) {
    const broken = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Object.values(broken.hooks).flatMap(groups => groups.flatMap(group => group.hooks));
    // 必须挑 completeSettings 真正拥有的 hook：rules-reminder 不在 HOOKS 表内，会被直接跳过，
    // 改它的 timeout 不触发本守卫（首版误挑 list[0] 正是它 ⇒ 假红，已按真实归属改正）。
    const owned = list.find(hook => {
      // 随包 hook 经 run-package-hook.cjs 包装，脚本名在 args[1] 的 base64url token 内，
      // 直接 stringify(args) 匹配不到字面名（第二版假红即此因），按夹具既有解码方式取。
      let decoded = '';
      const token = Array.isArray(hook.args) && hook.args[1];
      if (token) { try { decoded = Buffer.from(token, 'base64url').toString('utf8'); } catch { /* 非本格式 */ } }
      return decoded.includes('"script":"' + profile.HOOKS[0][1] + '"')
        || String(hook.command || '').includes(profile.HOOKS[0][1])
        || JSON.stringify(hook.args || []).includes(profile.HOOKS[0][1]);
    });
    assert.ok(owned, '找不到随包 hook ' + profile.HOOKS[0][1]);
    owned.timeout = bad;
    fs.writeFileSync(file, JSON.stringify(broken, null, 2) + '\n');
    assert.throws(() => profile.completeSettings(fs.readFileSync(file), f.client), /完整工作流 hook 冲突/, 'timeout=' + JSON.stringify(bad));
  }
});

test('completeSettings upgrades historical stop-gate 15 in all validated legacy forms', async t => {
  const f = fixture(t);
  f.install();
  const file = path.join(f.client, 'settings.json'), original = fs.readFileSync(file), baseline = JSON.parse(original);
  const stopGate = settings => Object.values(settings.hooks).flatMap(groups => groups.flatMap(group => group.hooks))
    .find(hook => hook.args?.[0].endsWith('run-package-hook.cjs') && JSON.parse(Buffer.from(hook.args[1], 'base64url')).script === 'stop-gate.js');
  assert.equal(profile.HOOKS.find(spec => spec[1] === 'stop-gate.js')[2], 20);

  // 0.2.5 随包 stop-gate 的真实历史下限为 15s；只在三种严格识别的旧接线中升级。
  for (const mode of ['legacy payload', 'native argv', 'command']) await t.test(mode, () => {
    const legacy = structuredClone(baseline), hook = stopGate(legacy);
    hook.localNote = 'preserve historical hook metadata';
    setHookTimeout(hook, 15, true);
    if (mode === 'native argv') hook.args = [path.join(f.client, 'scripts/stop-gate.js')];
    if (mode === 'command') { hook.command = '"' + process.execPath + '" "' + path.join(f.client, 'scripts/stop-gate.js') + '"'; delete hook.args; }
    const upgraded = profile.completeSettings(Buffer.from(JSON.stringify(legacy)), f.client), normalized = stopGate(JSON.parse(upgraded.bytes));
    assert.equal(upgraded.state, 'UPDATE');
    assert.equal(normalized.timeout, 20);
    assert.equal(JSON.parse(Buffer.from(normalized.args[1], 'base64url')).timeout, 20);
    assert.equal(normalized.localNote, 'preserve historical hook metadata');
    assert.equal(profile.completeSettings(upgraded.bytes, f.client).state, 'KEEP');
    assert.ok(fs.readFileSync(file).equals(original), 'pure reconciliation must not publish settings');
  });
});

test('completeSettings upgrades legacy stop-gate 10 to 20 without accepting other short or explicit budgets', t => {
  const f = fixture(t);
  f.install();
  const file = path.join(f.client, 'settings.json'), baseline = JSON.parse(fs.readFileSync(file));
  const stopGate = settings => Object.values(settings.hooks).flatMap(groups => groups.flatMap(group => group.hooks))
    .find(hook => {
      let decoded = '';
      const token = Array.isArray(hook.args) && hook.args[1];
      if (token) { try { decoded = Buffer.from(token, 'base64url').toString('utf8'); } catch { /* 非本格式 */ } }
      return decoded.includes('"script":"stop-gate.js"');
    });
  const shippedStopGate = profile.HOOKS.find(spec => spec[1] === 'stop-gate.js')[2];
  assert.equal(shippedStopGate, 20);

  // 只有历史四字段 / native argv / command 的 10s 允许显式升级；新预算不能低于下限。
  for (const mode of ['legacy payload', 'native argv', 'command']) {
    const legacy = structuredClone(baseline), hook = stopGate(legacy);
    setHookTimeout(hook, 10, true);
    if (mode === 'native argv') hook.args = [path.join(f.client, 'scripts/stop-gate.js')];
    if (mode === 'command') { hook.command = '"' + process.execPath + '" "' + path.join(f.client, 'scripts/stop-gate.js') + '"'; delete hook.args; }
    const upgraded = profile.completeSettings(Buffer.from(JSON.stringify(legacy)), f.client), normalized = JSON.parse(upgraded.bytes);
    assert.equal(upgraded.state, 'UPDATE', mode);
    assert.equal(stopGate(normalized).timeout, shippedStopGate, mode);
    assert.equal(JSON.parse(Buffer.from(stopGate(normalized).args[1], 'base64url')).timeout, shippedStopGate, mode);
    assert.equal(profile.completeSettings(upgraded.bytes, f.client).state, 'KEEP', mode);
  }

  for (const bad of [1, 9, 11, 14, 19]) {
    const short = structuredClone(baseline);
    setHookTimeout(stopGate(short), bad, true);
    assert.throws(() => profile.completeSettings(Buffer.from(JSON.stringify(short)), f.client), /完整工作流.*冲突/, String(bad));
  }
  for (const bad of [10, 15]) {
    const explicit = structuredClone(baseline);
    setHookTimeout(stopGate(explicit), bad);
    assert.throws(() => profile.completeSettings(Buffer.from(JSON.stringify(explicit)), f.client), /完整工作流.*冲突/, 'an explicit new ' + bad + 's budget is not a legacy migration');
  }

  const headroom = structuredClone(baseline);
  setHookTimeout(stopGate(headroom), 30, true);
  const kept = JSON.parse(profile.completeSettings(Buffer.from(JSON.stringify(headroom)), f.client).bytes);
  assert.equal(stopGate(kept).timeout, 30);
  assert.equal(JSON.parse(Buffer.from(stopGate(kept).args[1], 'base64url')).timeout, 30);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), baseline, 'pure reconciliation must not publish settings');
});

test('installer preserves and names a larger local rules-reminder timeout, and stays silent without deviation', t => {
  const f = fixture(t);
  f.install();
  const file = path.join(f.client, 'settings.json');
  const findRules = settings => Object.values(settings.hooks).flatMap(groups => groups.flatMap(group => group.hooks))
    .find(hook => String(hook.command || '').includes('rules-reminder.js') || (Array.isArray(hook.args) && String(hook.args[0]).includes('rules-reminder.js')));
  const prepare = () => installer.prepare({ client: f.client, skillsScope: 'base', catalogFile: path.join(root, 'catalog.json') });

  // 模式隔离：随包默认 10 时不报保留值，输出与改动前一致。
  const baseline = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(findRules(baseline).timeout, 10);
  assert.equal(prepare().hook.preservedTimeout, undefined);

  // 正例：本地余量 30 ⇒ 不再整体判冲突，保留值被点名，落盘字节仍是 30。
  const local = JSON.parse(fs.readFileSync(file, 'utf8'));
  findRules(local).timeout = 30;
  fs.writeFileSync(file, JSON.stringify(local, null, 2) + '\n');
  const plan = prepare();
  assert.equal(plan.hook.preservedTimeout, 30);
  assert.equal(findRules(JSON.parse(plan.hook.bytes.toString())).timeout, 30);

  // 负例：比随包下限更短仍判冲突，错误原文不变（不放宽危险方向）。
  for (const bad of [9, 1, 0, 1.5, '30']) {
    const broken = JSON.parse(fs.readFileSync(file, 'utf8'));
    findRules(broken).timeout = bad;
    fs.writeFileSync(file, JSON.stringify(broken, null, 2) + '\n');
    assert.throws(prepare, /rules-reminder .*接线.*冲突/, 'timeout=' + JSON.stringify(bad));
  }
});
