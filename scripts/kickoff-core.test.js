'use strict';
// 开工确认核心自测：画像、绑定、卡片校验、AskUserQuestion 载荷、台账与隐私。
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const crypto = require('crypto');

const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'kickoff-test-'));
process.env.KICKOFF_STATE_DIR = STATE;
// 定点回归也不能继承宿主的真实客户端或偏好文件。
process.env.HOME = process.env.USERPROFILE = path.join(STATE, 'home');
process.env.QODER_HOME = path.join(STATE, 'home', '.qoder');
process.env.KICKOFF_PREFERENCE_FILE = path.join(STATE, 'kickoff-preference.json');
const core = require('./kickoff-core.cjs');

let n = 0;
function check(label, fn) {
  try { fn(); console.log('PASS  ' + label); }
  catch (error) { n++; console.log('FAIL  ' + label + ' :: ' + (error.code ? error.code + ': ' : '') + error.message); }
}
function throwsCode(fn, code) {
  assert.throws(fn, error => error && error.code === code);
}
function freshState() {
  fs.rmSync(STATE, { recursive: true, force: true });
  fs.mkdirSync(STATE, { recursive: true });
}
function contextFor(prompt = '修复登录按钮的文案', session = 'sess-1') {
  return core.createKickoffContext({ sessionId: session, prompt, cwd: process.cwd(), requestMessageId: 'msg-' + session });
}
function simpleCard(context) {
  return {
    schema: 1,
    bindingDigest: context.binding,
    taskId: 'task-simple',
    profile: 'simple',
    understanding: {
      goal: '修复登录按钮文案',
      object: '登录页按钮',
      scope: '只改文案，不改样式',
      acceptance: '按钮显示新文案且页面无回归',
      prohibitions: ['不改样式', '不动接口'],
    },
    steps: ['定位按钮文案', '修改文案', '复跑页面测试'],
    parallel: { mode: 'serial', reason: '单文件小改动，串行即可' },
  };
}
function complexCard(context) {
  return {
    schema: 1,
    bindingDigest: context.binding,
    taskId: 'task-complex',
    profile: 'complex',
    understanding: {
      goal: '跨模块修复权限并发布',
      object: '权限模块与发布脚本',
      scope: '后端鉴权、hook、测试与发布',
      acceptance: '全量测试通过且 Release 资产可下载',
      prohibitions: ['不改生产凭据'],
    },
    steps: ['只读取证', '改鉴权', '改 hook', '跑全量', '发布复验'],
    parallel: { mode: 'parallel', reason: '只读调查可并行，写入收敛为单会话' },
    documentation: { mode: 'update', target: 'README.md', recommend: true, reason: '交接需要' },
    goal: { mode: 'create', title: '权限修复与发布', recommend: true, reason: '跨多回合' },
    verification: { tier: 'standard', reason: '跨模块改动，需回归与边界' },
  };
}

console.log('# classify');
check('纯问答：短问题不建卡', () => assert.strictEqual(core.classifyKickoffTask('这个函数是做什么的？').profile, 'question'));
check('纯问答：如何优化是问答', () => assert.strictEqual(core.classifyKickoffTask('如何优化这个函数？').profile, 'question'));
check('简单任务：单文件改文案', () => assert.strictEqual(core.classifyKickoffTask('把 README 的版本号改成 0.1.5').profile, 'simple'));
check('复杂任务：跨模块+发布', () => assert.strictEqual(core.classifyKickoffTask('跨模块重构权限校验，改 hook、测试并发布 0.1.5').profile, 'complex'));
check('复杂任务：长请求', () => assert.strictEqual(core.classifyKickoffTask('修复登录按钮文案。' + '补充上下文。'.repeat(30)).profile, 'complex'));
check('命令入口不建卡', () => assert.strictEqual(core.classifyKickoffTask('/clarify 帮我理一下').profile, 'question'));
// 业务名词里含动作词（“诱导发布”）：末句是问句时按问答处理，不因“发布”两字进入复杂任务
check('问答：业务名词含“发布”不误判为复杂', () => assert.strictEqual(core.classifyKickoffTask('诱导发布优先级如何设置，在哪个界面').profile, 'question'));
check('问答：有哪些界面', () => assert.strictEqual(core.classifyKickoffTask('诱导发布有哪些界面').profile, 'question'));
check('任务：新增需求仍是执行任务', () => assert.strictEqual(core.classifyKickoffTask('新增需求，可查看单个诱导屏信息，可在其他界面通过iframe调用相关诱导屏信息进行查看，要求做好响应式').profile, 'simple'));
check('用户显式跳过确认', () => assert.strictEqual(core.classifyKickoffTask('直接做，不用确认，改个文案').explicitSkip, true));
check('分行写出豁免仍生效', () => assert.strictEqual(core.classifyKickoffTask('修改标题\n不用确认').explicitSkip, true));
check('多步骤必须在合并空白前识别，引用示例不计入', () => {
  assert.strictEqual(core.classifyKickoffTask('1. 改配置\n2. 运行测试\n3. 提交').profile, 'complex');
  assert.strictEqual(core.classifyKickoffTask('改标题，示例\n> 1. 改配置\n> 2. 运行测试\n> 3. 提交').profile, 'simple');
});
for (const prompt of ['修改标题为“直接执行”', '不要直接执行，修改前先确认', '修改提示词，示例如下：\n> 不用确认，直接做', 'Please fix the API and test it.']) {
  check('引用、否定或英文实施不豁免：' + prompt, () => {
    const task = core.classifyKickoffTask(prompt);
    assert.strictEqual(task.explicitSkip, false);
    assert.notStrictEqual(task.profile, 'question');
  });
}
check('豁免确认不覆盖只读限制', () => {
  const task = core.classifyKickoffTask('只读审查，不用确认，不修改文件');
  assert.strictEqual(task.readOnly, true);
  assert.strictEqual(task.explicitSkip, false);
});
check('继续指令识别', () => assert.strictEqual(core.isContinuation('继续'), true));
check('带范围变化的继续不算', () => assert.strictEqual(core.isContinuation('继续，但把范围改成跨模块'), false));
for (const prompt of ['继续 `src/other.ts`', '继续。修复另一个接口', '继续。\n> 改为发布']) {
  check('续接不能删掉目标或忽略句号后的范围变化：' + prompt, () => assert.strictEqual(core.isContinuation(prompt), false));
}

console.log('# prepare');
freshState();
check('纯问答不创建 pending', () => {
  const result = core.prepareKickoff({ sessionId: 'sess-q', prompt: '这个函数是做什么的？', cwd: process.cwd() });
  assert.strictEqual(result.skip, true);
  assert.strictEqual(result.reason, 'QUESTION');
  assert.strictEqual(fs.readdirSync(STATE).filter(name => name.startsWith('pending-')).length, 0);
});
check('执行任务创建 pending 且不存原文', () => {
  const prompt = '修复登录按钮的文案';
  const result = core.prepareKickoff({ sessionId: 'sess-p', prompt, cwd: process.cwd() });
  assert.strictEqual(result.skip, false);
  const file = path.join(STATE, 'pending-sess-p.json');
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(result.context.binding));
  assert.ok(!text.includes(prompt), 'pending must not store raw prompt');
  const pending = core.readPending('sess-p');
  assert.ok(pending && pending.context.requestDigest === crypto.createHash('sha256').update(prompt).digest('hex'));
});
check('缺少 session 时跳过', () => {
  assert.strictEqual(core.prepareKickoff({ sessionId: '', prompt: '修复按钮', cwd: process.cwd() }).reason, 'NO_SESSION');
});
check('非法 cwd 报错', () => {
  throwsCode(() => core.prepareKickoff({ sessionId: 'sess-x', prompt: '修复按钮', cwd: 'relative' }), 'INVALID_KICKOFF_CONTEXT');
});
check('plan 只规划，批准后才为同一请求创建确认绑定', () => {
  const event = { sessionId: 'plan-only', prompt: '修复按钮', cwd: process.cwd() };
  const plan = core.prepareKickoff({ ...event, permissionMode: 'Plan' });
  assert.strictEqual(plan.reason, 'PLAN_MODE');
  assert.strictEqual(core.readPending(event.sessionId), null);
  const active = core.prepareKickoff(event);
  assert.strictEqual(active.skip, false);
  core.prepareKickoff({ ...event, permissionMode: 'plan', prompt: '修改另一个模块' });
  assert.strictEqual(core.readPending(event.sessionId).context.binding, active.context.binding);
});

console.log('# compose');
freshState();
check('简单卡只返回计划确认 1 问', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-c1');
  core.writePending(context);
  const result = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  assert.strictEqual(result.action, 'ASK_CONFIRMATION');
  assert.strictEqual(result.profile, 'simple');
  assert.strictEqual(result.questions.length, 1);
  assert.strictEqual(result.questions[0].options[0].label.includes('推荐'), true);
  assert.ok(result.cardDigest);
});
check('复杂卡返回计划/文档/目标/验证档 4 问（并行折进计划问）', () => {
  const context = contextFor('跨模块重构权限校验并发布', 'sess-c2');
  core.writePending(context);
  const result = core.composeCard({ schema: 1, context, card: complexCard(context) }, context.binding);
  assert.strictEqual(result.questions.length, 4);
  assert.deepStrictEqual(result.questions.map(item => item.header), ['开工确认', '文档', '目标', '验证档']);
  assert.ok(result.questions[1].options[0].label.includes('推荐'));
  assert.ok(result.questions[2].options[0].label.includes('推荐'));
  assert.ok(result.questions[3].options[0].label.includes('推荐'));
});
check('复杂串行卡同样 4 问，不再单独问并行', () => {
  const context = contextFor('跨模块重构权限校验并发布', 'sess-c2s');
  core.writePending(context);
  const card = { ...complexCard(context), parallel: { mode: 'serial', reason: '顺序依赖' } };
  const result = core.composeCard({ schema: 1, context, card }, context.binding);
  assert.strictEqual(result.questions.length, 4);
  assert.deepStrictEqual(result.questions.map(item => item.header), ['开工确认', '文档', '目标', '验证档']);
  assert.deepStrictEqual(result.questions[0].options.map(item => item.value), ['proceed', 'adjust', 'cancel']);
});
check('多种理解时列出 2–4 种供选择', () => {
  const context = contextFor('优化导出功能', 'sess-c2i');
  core.writePending(context);
  const card = {
    ...complexCard(context),
    parallel: { mode: 'serial', reason: '单会话' },
    interpretations: [
      { label: '只调整筛选项', description: '保留现有导出格式，只改筛选条件。' },
      { label: '重做导出页', description: '重新设计导出页布局与交互。' },
    ],
  };
  const result = core.composeCard({ schema: 1, context, card }, context.binding);
  const plan = result.questions[0];
  assert.ok(plan.question.startsWith('按哪种理解开工？'), plan.question);
  assert.strictEqual(plan.options.length, 3);
  assert.ok(plan.options[0].label.includes('推荐'));
  assert.strictEqual(plan.options[2].label, '都不对，我来补充');
});
check('理解数量越界拒绝', () => {
  const context = contextFor('优化导出功能', 'sess-c2j');
  core.writePending(context);
  const card = {
    ...complexCard(context),
    interpretations: [{ label: '只有一种', description: '不满足 2–4 种。' }],
  };
  throwsCode(() => core.composeCard({ schema: 1, context, card }, context.binding), 'INVALID_KICKOFF_CARD');
});
check('绑定不符拒绝', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-c3');
  core.writePending(context);
  throwsCode(() => core.composeCard({ schema: 1, context, card: simpleCard(context) }, '0'.repeat(64)), 'KICKOFF_SCOPE_MISMATCH');
});
check('步骤不足拒绝', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-c4');
  core.writePending(context);
  const card = { ...simpleCard(context), steps: ['只一步'] };
  throwsCode(() => core.composeCard({ schema: 1, context, card }, context.binding), 'INVALID_KICKOFF_CARD');
});
check('简单卡不得请求文档或目标', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-c5');
  core.writePending(context);
  const card = { ...simpleCard(context), documentation: { mode: 'update', target: 'README.md', recommend: true, reason: '需要' } };
  throwsCode(() => core.composeCard({ schema: 1, context, card }, context.binding), 'INVALID_KICKOFF_CARD');
});
check('复杂卡必须决定文档与目标', () => {
  const context = contextFor('跨模块重构权限校验并发布', 'sess-c6');
  core.writePending(context);
  const card = complexCard(context);
  delete card.goal;
  throwsCode(() => core.composeCard({ schema: 1, context, card }, context.binding), 'INVALID_KICKOFF_CARD');
});
check('compose 后 pending 记录卡片摘要与模式', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-c7');
  core.writePending(context);
  const result = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  const pending = core.readPending('sess-c7');
  assert.strictEqual(pending.cardDigest, result.cardDigest);
  assert.deepStrictEqual(pending.modes, { documentation: 'none', goal: 'none', parallel: 'serial', parallelOffered: false, verification: 'none' });
});

console.log('# record');
freshState();
check('未 compose 不能记录确认', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-r1');
  core.writePending(context);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: '0'.repeat(64), choice: 'proceed' }, context.binding), 'CARD_NOT_COMPOSED');
});
check('proceed 记录确认并清 pending', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-r2');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  const result = core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding);
  assert.strictEqual(result.action, 'proceed');
  assert.strictEqual(core.readPending('sess-r2'), null);
  const confirmed = core.readConfirmed('sess-r2');
  assert.strictEqual(confirmed.choice, 'proceed');
  assert.deepStrictEqual(confirmed.selections, { documentation: 'none', goal: 'none', parallel: 'serial' });
});
check('错误 cardDigest 拒绝', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-r3');
  core.writePending(context);
  core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: 'f'.repeat(64), choice: 'proceed' }, context.binding), 'STALE_KICKOFF_CARD');
});
check('adjust 保留 pending', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-r4');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  const result = core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'adjust' }, context.binding);
  assert.strictEqual(result.action, 'revise');
  assert.ok(core.readPending('sess-r4'));
});
check('cancel 记录取消并清 pending', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-r5');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'cancel' }, context.binding);
  assert.strictEqual(core.readPending('sess-r5'), null);
  assert.strictEqual(core.readConfirmed('sess-r5').choice, 'cancel');
});
check('已确认后继续指令不重复建卡', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-r6');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding);
  const result = core.prepareKickoff({ sessionId: 'sess-r6', prompt: '继续', cwd: process.cwd() });
  assert.strictEqual(result.reason, 'CONTINUATION');
  assert.ok(core.buildContinuationNote(result.continuation).includes('已确认继续'));
});

console.log('# state safety');
freshState();
check('篡改 pending 上下文后读取为空', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-t1');
  core.writePending(context);
  const file = path.join(STATE, 'pending-sess-t1.json');
  const pending = JSON.parse(fs.readFileSync(file, 'utf8'));
  pending.context.profileHint = 'complex';
  fs.writeFileSync(file, JSON.stringify(pending));
  assert.strictEqual(core.readPending('sess-t1'), null);
});
check('过期 pending 读取为空', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-t2');
  core.writePending(context);
  const file = path.join(STATE, 'pending-sess-t2.json');
  const pending = JSON.parse(fs.readFileSync(file, 'utf8'));
  pending.at = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  fs.writeFileSync(file, JSON.stringify(pending));
  assert.strictEqual(core.readPending('sess-t2'), null);
});
check('confirmed 只存哈希与选择', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-t3');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding);
  const text = fs.readFileSync(path.join(STATE, 'confirmed-sess-t3.json'), 'utf8');
  assert.ok(!text.includes('修复登录按钮的文案'));
  assert.ok(!text.includes('定位按钮文案'));
  assert.ok(text.includes(composed.cardDigest));
});

console.log('# CLI');
freshState();
check('compose CLI 从 stdin 读取并返回载荷', () => {
  const context = core.prepareKickoff({ sessionId: 'sess-cli', prompt: '修复登录按钮的文案', cwd: process.cwd() }).context;
  const input = JSON.stringify({ schema: 1, context, card: simpleCard(context) });
  const script = path.join(__dirname, 'kickoff-core.cjs');
  const result = spawnSync(process.execPath, [script, '--compose', '-', '--binding', context.binding, '--json'], {
    input, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, KICKOFF_STATE_DIR: STATE },
  });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.strictEqual(parsed.action, 'ASK_CONFIRMATION');
  assert.strictEqual(parsed.questions.length, 1);
});

console.log('# preference');
const prefFile = path.join(STATE, 'kickoff-preference.json');
process.env.KICKOFF_PREFERENCE_FILE = prefFile;
check('无配置时开工提示卡默认常驻', () => assert.strictEqual(core.kickoffResidentEnabled(), true));
check('安装选择关闭后不再建卡', () => {
  fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, resident: false }));
  assert.strictEqual(core.kickoffResidentEnabled(), false);
  const result = core.prepareKickoff({ sessionId: 'sess-pref', prompt: '修复登录按钮的文案', cwd: process.cwd() });
  assert.strictEqual(result.reason, 'USER_DISABLED');
  assert.strictEqual(fs.existsSync(path.join(STATE, 'pending-sess-pref.json')), false);
});
check('配置损坏时按默认常驻处理（不静默关闭）', () => {
  fs.writeFileSync(prefFile, '{not-json');
  assert.strictEqual(core.kickoffResidentEnabled(), true);
});
check('显式恢复常驻后重新建卡', () => {
  fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, resident: true }));
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-pref2', prompt: '修复登录按钮的文案', cwd: process.cwd() }).skip, false);
});
console.log('# read-only fast path');
freshState();
check('审阅加建议的纯审阅请求跳过开工卡', () => {
  const result = core.prepareKickoff({ sessionId: 'sess-ro1', prompt: '审阅之前的实现，按你的理解，相关方案是否可以更优，请给出更优的建议', cwd: process.cwd() });
  assert.strictEqual(result.skip, true);
  assert.strictEqual(result.reason, 'READ_ONLY');
});
check('显式只读且声明不实施时跳过', () => {
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-ro2', prompt: '只读审阅，提出修改建议，不实施', cwd: process.cwd() }).reason, 'READ_ONLY');
});
check('先只读检查后执行仍要开工卡', () => {
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-ro3', prompt: '先只读检查，然后按计划执行修改', cwd: process.cwd() }).skip, false);
});
check('审阅并修改仍要开工卡', () => {
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-ro4', prompt: '审阅并修改登录按钮文案', cwd: process.cwd() }).skip, false);
});
// —— A30（2026-11-13 用户采纳）：门禁 taskScope 优先走本函数，英文只读轮此前一律判成实施轮 ——
for (const text of [
  'Please review this read-only. Do not modify any files.',
  'This round is read-only.',
  'read-only review only, no writes',
  'Review only, without modifying any files.',
]) {
  check(`英文只读判为只读 :: ${text}`, () => {
    assert.strictEqual(core.isReadOnlyRequest(text), true);
  });
}
for (const text of [
  'Please add a retry to the uploader and run the tests.',
  'Implement the read-only endpoint for the dashboard.',
  'Read-only analysis first, then implement the fix.',
  'Could you modify the read-only banner text?',
]) {
  check(`英文实施请求不误判只读 :: ${text}`, () => {
    assert.strictEqual(core.isReadOnlyRequest(text), false);
  });
}
check('中文只读正例仍绿（英文分支未污染中文口径）', () => {
  assert.strictEqual(core.isReadOnlyRequest('只读审阅，提出修改建议，不实施'), true);
  assert.strictEqual(core.isReadOnlyRequest('先只读检查，然后按计划执行修改'), false);
});
check('全局禁写优先于动作词，描述性只读接口仍按实施处理', () => {
  for (const text of [
    '全程只读，但请修复接口',
    '不要写文件，修改配置',
    '不得改动任何代码，新增接口',
    'do not change any files, then fix the API',
    "never write code; add tests",
    '全程只读，示例“修改代码”',
  ]) assert.strictEqual(core.isReadOnlyRequest(text), true, text);
  for (const text of [
    '实现只读接口',
    '实现 read-only API，并补充回归测试',
    'Implement the read-only endpoint',
    '先只读检查，然后按计划执行修改',
    '先解释一下这段代码，然后修复登录接口并补充测试',
    '解释一下配置，再把超时改为30秒',
    '文档中写着“不要修改文件”，请修复接口',
    '请根据示例 `全程只读，不要修改文件` 修改代码',
  ]) assert.strictEqual(core.isReadOnlyRequest(text), false, text);
});
for (const text of [
  'Review only. Then implement the fix.',
  'Keep this whole task read-only, then add the endpoint.',
  'For the entire task, remain read-only. Please implement the API.',
  '不用改，检查配置',
  '只读审查，给出修复建议和实现方案',
  '只读分析，然后解释如何修复接口',
  'Read-only review; explain how to implement the endpoint.',
  '只读审查，示例“然后修复接口”',
  'read-only review; example: "please implement the endpoint"',
  'read-only review; example: ```\nplease fix the API\n```',
  'read-only review; example: ```\nplease fix the API',
  '只读评审，实现方案是否合理？',
  '只读审阅，修复建议是否可行？',
  'Read-only review. Implement or refactor?',
  '只读审查，示例：~~~text\nthen implement the API\n~~~',
  '只读审查\n> then implement the API',
]) check(`只读限制不被建议或示例提升 :: ${text}`, () => assert.strictEqual(core.isReadOnlyRequest(text), true, text));
for (const [index, text] of [
  '只读审查，生成报告',
  '只读审查，创建审查报告',
  '只读审查，生成结论',
  '只读审查，生成磁盘占用报告',
  'Read-only review, generate a disk usage report',
  '只读审查，创建文件保存策略的评估报告',
  '只读分析，然后创建实现方案',
  '只读审查，请生成评估意见',
  'read-only review, generate a report',
  'Read-only review; please create an implementation plan',
  'Read-only review, write a report',
  '只读审查，请把审查报告生成出来',
  '只读审查，生成 docs/source.md 的审查报告',
  'Read-only review, generate a report about docs/source.md',
  '只读审查，生成 `docs/source.md` 的审查报告',
  '只读审查，生成总结和建议',
].entries()) check(`普通回复产物不解除只读 :: ${text}`, () => {
  const sessionId = 'sess-output-' + index;
  assert.strictEqual(core.hasImplementationRequest(text), false, text);
  assert.strictEqual(core.isReadOnlyRequest(text), true, text);
  assert.strictEqual(core.prepareKickoff({ sessionId, prompt: text, cwd: process.cwd() }).reason, 'READ_ONLY');
  assert.strictEqual(core.readPending(sessionId), null);
});
for (const text of [
  '先只读审查，然后生成报告到 docs/review.md',
  '先只读审查，然后创建审查报告文件',
  '先只读审查，然后生成报告并保存到磁盘',
  'Read-only review first, then generate a report in docs/review.md',
  '先只读审查，然后生成报告到 `docs/review.md`',
  '先只读审查，然后生成报告到 "D:/tmp/review result.md"',
  '先只读审查，然后创建报告接口脚本 scripts/report.cjs',
  'Read-only review first, then save the report to disk',
  '先只读审查，然后修复接口并生成结论',
]) check(`真实文件实施仍能结束局部只读阶段 :: ${text}`, () => {
  assert.strictEqual(core.hasImplementationRequest(text), true, text);
  assert.strictEqual(core.isReadOnlyRequest(text), false, text);
});
for (const text of [
  '只读审查，然后测试这两个接口并说明原因',
  '只读审查，然后验证接口并说明原因',
  'read-only review, then test the API and explain the result',
]) check(`可执行验证不解除只读 :: ${text}`, () => {
  assert.strictEqual(core.hasImplementationRequest(text), false, text);
  assert.strictEqual(core.hasExecutionRequest(text), true, text);
  assert.strictEqual(core.isReadOnlyRequest(text), true, text);
});
for (const text of [
  '请说明如何测试接口',
  '解释“测试这两个接口，并说明原因”的意思',
  '> Test the APIs and explain the result',
  '```text\n测试这两个接口，并说明原因\n```',
]) check(`纯咨询和引文不提供执行谓词 :: ${text}`, () => {
  assert.strictEqual(core.hasExecutionRequest(text), false, text);
});
check('混合实施仍需当前请求的确认，不能借用只读或其他请求的绑定', () => {
  const prompt = '实现 read-only API，并补充回归测试';
  const result = core.prepareKickoff({ sessionId: 'sess-mixed-ro', prompt, cwd: process.cwd(), requestMessageId: 'mixed-current' });
  assert.strictEqual(result.skip, false);
  assert.strictEqual(core.readConfirmed('sess-mixed-ro'), null);
  const earlier = core.createKickoffContext({ sessionId: 'sess-mixed-ro', prompt: '全程只读，核对接口', cwd: process.cwd(), requestMessageId: 'earlier-read-only' });
  assert.notStrictEqual(result.context.binding, earlier.binding);
  throwsCode(() => core.composeCard({ schema: 1, context: result.context, card: simpleCard(result.context) }, earlier.binding), 'KICKOFF_SCOPE_MISMATCH');
});
check('英文只读轮跳过开工卡（与中文同口径）', () => {
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-ro-en', prompt: 'This round is read-only.', cwd: process.cwd() }).reason, 'READ_ONLY');
});

console.log('# conditional implementation after read-only review');
const conditionalRequests = [
  ['只读审查，之后视情况修复发现的问题', true],
  ['只读审查，之后修复发现的问题', true],
  ['只读审查，视情况修复发现的问题', true],
  ['只读审查，之后请视情况修复发现的问题', true],
  ['只读审查，之后视情况请修复发现的问题', true],
  ['只读审查，然后视情况把接口修复', true],
  ['只读审查，之后视情况生成报告到 D:/tmp/review.json', true],
  ['只读审查，之后报告视情况修复发现的问题的可行性', false],
  ['只读审查，之后给出视情况修复发现的问题的建议', false],
  ['只读审查，之后建议视情况修复发现的问题', false],
  ['只读审查，建议之后视情况修复发现的问题', false],
  ['只读审查，报告中建议之后视情况修复发现的问题', false],
  ['只读审查，之后解释如何视情况修复发现的问题', false],
  ['只读审查，之后不要视情况修复发现的问题', false],
  ['只读审查，之后不应视情况修复发现的问题', false],
  ['只读审查，之后视情况不要修复发现的问题', false],
  ['只读审查，之后不再视情况修复发现的问题', false],
  ['只读审查，之后不能再视情况修复发现的问题', false],
  ['只读审查，并非之后视情况修复发现的问题', false],
  ['只读审查，不是之后视情况修复发现的问题', false],
  ['只读审查，不要之后视情况修复发现的问题', false],
  ['只读审查，之后视情况修复建议', false],
  ['只读审查，之后请视情况修复方案', false],
  ['只读审查，之后视情况生成报告', false],
  ['只读审查，之后请视情况创建实现方案', false],
  ['只读审查，之后“视情况修复发现的问题”', false],
  ['只读审查，之后 "视情况修复发现的问题"', false],
  ['只读审查，之后 `视情况修复发现的问题`', false],
  ['只读审查\n> 之后视情况修复发现的问题', false],
  ['只读审查，示例：```text\n之后视情况修复发现的问题\n```', false],
];
const { classifyVerificationTrigger } = require('./verification-trigger-core.js');
for (const [index, [prompt, implementation]] of conditionalRequests.entries()) {
  check(`条件式请求保持祈使与只读边界 :: ${prompt}`, () => {
    const sessionId = 'sess-conditional-' + index;
    assert.strictEqual(core.hasImplementationRequest(prompt), implementation, prompt);
    assert.strictEqual(core.isReadOnlyRequest(prompt), !implementation, prompt);
    const result = core.prepareKickoff({ sessionId, prompt, cwd: process.cwd(), requestMessageId: 'conditional-' + index });
    assert.strictEqual(result.skip, !implementation, prompt);
    if (implementation) {
      assert.strictEqual(core.readPending(sessionId).context.binding, result.context.binding);
      assert.strictEqual(core.readConfirmed(sessionId), null, 'classification is not confirmation');
    } else {
      assert.strictEqual(result.reason, 'READ_ONLY');
      assert.strictEqual(core.readPending(sessionId), null);
    }
  });
  check(`真实 verification 共享条件式请求判定 :: ${prompt}`, () => {
    const result = classifyVerificationTrigger(prompt);
    assert.strictEqual(result.trigger, implementation, prompt + ' → ' + result.reason);
    assert.strictEqual(result.reason, implementation ? 'TRIGGER' : 'READ_ONLY');
  });
}
for (const prompt of [
  '全程只读，之后视情况修复发现的问题',
  '只读审查，不要修改任何文件，之后视情况修复发现的问题',
  '只读审查，之后视情况修复发现的问题，不要写入代码',
]) check(`条件式实施不覆盖全局禁写 :: ${prompt}`, () => {
  assert.strictEqual(core.hasImplementationRequest(prompt), true, prompt);
  assert.strictEqual(core.isReadOnlyRequest(prompt), true, prompt);
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-conditional-hard', prompt, cwd: process.cwd() }).reason, 'READ_ONLY');
  assert.strictEqual(classifyVerificationTrigger(prompt).reason, 'READ_ONLY');
});

console.log('# machine-readable selections');
freshState();
check('复杂卡选项带机读 value（含四档验证与并行）', () => {
  const context = contextFor(undefined, 'sess-sel1');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: complexCard(context) }, context.binding);
  const values = composed.questions.flatMap((question) => question.options.map((option) => option.value));
  for (const value of ['parallel', 'serial', 'adjust', 'cancel', 'update', 'create', 'none', 'light', 'standard', 'deep', 'manual']) assert.ok(values.includes(value), value);
});
check('串行卡的计划问仍给 proceed', () => {
  const context = contextFor(undefined, 'sess-sel1s');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: simpleCard(context) }, context.binding);
  assert.deepStrictEqual(composed.questions[0].options.map(item => item.value), ['proceed', 'adjust', 'cancel']);
});
check('复杂卡未显式选择文档与目标时拒绝记录', () => {
  const context = contextFor(undefined, 'sess-sel2');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: complexCard(context) }, context.binding);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding), 'MISSING_KICKOFF_SELECTION');
});
check('复杂卡显式选择 none 按用户选择落账', () => {
  const context = contextFor(undefined, 'sess-sel3');
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card: complexCard(context) }, context.binding);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none', parallel: 'serial', verification: 'light' } }, context.binding);
  assert.deepStrictEqual(core.readConfirmed('sess-sel3').selections, { documentation: 'none', goal: 'none', parallel: 'serial', verification: 'light' });
});
for (const selections of [{ documentation: 'update' }, { goal: 'create' }, { verification: 'deep' }]) {
  check('简单卡不能登记未展示的选项 ' + JSON.stringify(selections), () => {
    const { context, composed } = preparedCard('sess-hidden-' + Object.keys(selections)[0]);
    const input = { schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', selections };
    throwsCode(() => core.recordConfirmation(input, context.binding), 'INVALID_KICKOFF_SELECTION');
    assert.strictEqual(core.readConfirmed(context.sessionId), null);
    assert.ok(core.readPending(context.sessionId));
  });
}
check('复杂卡的更新文档不得回填为新建文档，串行和并行不得冲突', () => {
  const { context, composed } = preparedCard('sess-hidden-create', {}, true);
  const selections = { documentation: 'create', goal: 'none', verification: 'standard' };
  const input = { schema: 1, context, cardDigest: composed.cardDigest, choice: 'serial', selections };
  throwsCode(() => core.recordConfirmation(input, context.binding), 'INVALID_KICKOFF_SELECTION');
  selections.documentation = 'update';
  selections.parallel = 'parallel';
  throwsCode(() => core.recordConfirmation(input, context.binding), 'INVALID_KICKOFF_SELECTION');
  selections.parallel = 'serial';
  assert.strictEqual(core.recordConfirmation(input, context.binding).action, 'proceed');
});
check('按理解问的真实 value 记录，补充走调整，未展示的写并行仍须另行选择', () => {
  const context = contextFor('修复导出功能', 'sess-interpret');
  const interpretations = [{ label: '导出筛选', description: '只修筛选' }, { label: '导出格式', description: '修格式' }];
  const card = { ...simpleCard(context), interpretations, parallel: { mode: 'parallel', optInKind: 'worktree-write', reason: '独立工作树' } };
  core.writePending(context);
  const composed = core.composeCard({ schema: 1, context, card }, context.binding);
  const [first, second, clarify] = composed.questions[0].options.map(option => option.value);
  const answer = (choice, selections) => core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice, selections }, context.binding);
  throwsCode(() => answer('interpretation:2'), 'INVALID_KICKOFF_CHOICE');
  throwsCode(() => answer(first, { parallel: 'parallel' }), 'INVALID_KICKOFF_SELECTION');
  assert.strictEqual(answer(clarify).action, 'revise');
  assert.strictEqual(core.readConfirmed(context.sessionId).choice, 'adjust');
  assert.strictEqual(answer(second).action, 'proceed');
  assert.strictEqual(core.readConfirmed(context.sessionId).selections.interpretation, 1);
  assert.strictEqual(core.readConfirmed(context.sessionId).selections.parallel, 'serial');
  assert.strictEqual(core.readPending(context.sessionId), null);
});

console.log('# request binding');
check('requestId 命中即可匹配', () => assert.strictEqual(core.matchesRequest(contextFor(undefined, 'sess-bind1'), { requestMessageId: 'msg-sess-bind1' }), true));
check('空白差异时 promptKey 兜底匹配', () => assert.strictEqual(core.matchesRequest(contextFor('修复 登录按钮的文案', 'sess-bind2'), { text: '修复   登录按钮的文案' }), true));
check('不同请求不匹配', () => assert.strictEqual(core.matchesRequest(contextFor(undefined, 'sess-bind3'), { text: '把 README 版本号改成 0.1.6' }), false));
check('长请求等长不同后缀不共享请求锚点', () => {
  const prefix = '修复接口。' + '上下文保持不变。'.repeat(30);
  const first = prefix + '只改甲模块';
  const second = prefix + '只改乙模块';
  assert.strictEqual(first.length, second.length);
  assert.notStrictEqual(core.requestKey(first), core.requestKey(second));
  assert.strictEqual(core.matchesRequest(contextFor(first, 'sess-bind-long'), { text: second }), false);
});
for (const [label, first, second] of [
  ['反引号路径', '修复 `src/a.ts` 的接口', '修复 `src/b.ts` 的接口'],
  ['代码块目标', '按以下代码修复接口：\n```js\nwrite("a")\n```', '按以下代码修复接口：\n```js\nwrite("b")\n```'],
  ['引用内目标', '修复“甲接口”的超时', '修复“乙接口”的超时'],
  ['目标内有效空白', '修复 `src/a b.ts` 的接口', '修复 `src/a  b.ts` 的接口'],
]) check(label + '变化不能复用确认', () => {
  assert.notStrictEqual(core.requestKey(first), core.requestKey(second));
  assert.strictEqual(core.matchesRequest(contextFor(first, 'sess-bind-target'), { text: second }), false);
});
check('普通 NFKC 与空白差异仍可保守匹配完整请求', () => {
  const first = '修复 ＡＰＩ 的接口';
  const second = '  修复   API\n的接口  ';
  assert.strictEqual(core.requestKey(first), core.requestKey(second));
  assert.strictEqual(core.matchesRequest(contextFor(first, 'sess-bind-normal'), { text: second }), true);
});
check('真实消息 ID 冲突拒绝相同文本与 digest 回退', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-bind-conflict');
  assert.strictEqual(core.matchesRequest(context, { requestMessageId: 'another-message', text: '修复登录按钮的文案', digest: context.requestDigest }), false);
  assert.strictEqual(core.matchesRequest(context, { requestMessageId: 'another-message', digest: context.requestDigest }), false);
});
check('真实消息 ID 相同仍不能覆盖明确变化的请求正文', () => {
  const context = contextFor('修复 `src/a.ts` 的接口', 'sess-bind-same');
  assert.strictEqual(core.matchesRequest(context, { requestMessageId: context.requestMessageId, text: '修复 `src/b.ts` 的接口', digest: context.requestDigest }), false);
  assert.strictEqual(core.matchesRequest(context, { requestMessageId: context.requestMessageId, text: '修复 `src/a.ts` 的接口' }), true);
});
check('缺失 ID 的 decisionId 回退不冒充真实消息身份', () => {
  const context = core.createKickoffContext({ sessionId: 'sess-bind-noid', prompt: '修复甲接口', cwd: process.cwd() });
  assert.strictEqual(context.requestMessageIdSource, 'fallback');
  assert.strictEqual(core.matchesRequest(context, { requestMessageId: context.requestMessageId }), false);
  assert.strictEqual(core.matchesRequest(context, { requestMessageId: context.requestMessageId, text: '修复乙接口' }), false);
  assert.strictEqual(core.matchesRequest(context, { text: '修复甲接口' }), true);
  assert.strictEqual(core.matchesRequest(context, { digest: context.requestDigest }), true);
});
check('工作区或会话变化不能复用完整请求匹配', () => {
  const context = contextFor('修复甲接口', 'sess-bind-location');
  assert.strictEqual(core.matchesRequest(context, { text: '修复甲接口', cwd: path.join(STATE, 'other-workspace') }), false);
  assert.strictEqual(core.matchesRequest(context, { requestMessageId: context.requestMessageId, text: '修复甲接口', sessionId: 'sess-another' }), false);
  assert.strictEqual(core.matchesRequest(context, { text: '修复甲接口', cwd: process.cwd(), sessionId: context.sessionId }), true);
});
check('有真实 ID 但候选缺 ID 时只按完整文本或 digest 回退', () => {
  const context = contextFor('修复甲接口', 'sess-bind-partial');
  assert.strictEqual(core.matchesRequest(context, { text: '修复甲接口' }), true);
  assert.strictEqual(core.matchesRequest(context, { digest: context.requestDigest }), true);
  assert.strictEqual(core.matchesRequest(context, {}), false);
});
check('真实消息身份来源与完整请求锚点都受 binding 保护', () => {
  const context = contextFor('修复甲接口', 'sess-bind-provenance');
  assert.strictEqual(context.requestMessageIdSource, 'event');
  for (const changed of [{ ...context, requestMessageIdSource: 'fallback' }, { ...context, promptKey: '0'.repeat(64) }]) {
    assert.notStrictEqual(core.contextBinding(changed), context.binding);
  }
});

console.log('# pending event replay');
freshState();
function preparedCard(sessionId, overrides = {}, complex = false) {
  const event = { sessionId, prompt: '修复登录按钮的文案', cwd: process.cwd(), requestMessageId: 'event-' + sessionId, ...overrides };
  const prepared = core.prepareKickoff(event);
  const context = prepared.context;
  const composed = core.composeCard({ schema: 1, context, card: complex ? complexCard(context) : simpleCard(context) }, context.binding);
  return { event, context, composed, file: path.join(STATE, 'pending-' + sessionId + '.json') };
}
for (const [label, overrides, complex] of [
  ['真实 ID 简单卡', {}, false],
  ['真实 ID 复杂卡', {}, true],
  ['缺 ID 的未确认卡', { requestMessageId: undefined }, false],
]) check('同事件 compose → prepare → record 保留完整卡与原到期时间：' + label, () => {
  const { event, context, composed, file } = preparedCard('sess-replay-' + (complex ? 'complex' : overrides.requestMessageId === undefined && Object.keys(overrides).length ? 'noid' : 'simple'), overrides, complex);
  const pending = core.readPending(event.sessionId);
  pending.at = new Date(Date.now() - 60000).toISOString();
  pending.cardAt = pending.at;
  fs.writeFileSync(file, JSON.stringify(pending) + '\n');
  const before = fs.readFileSync(file, 'utf8');
  const replay = core.prepareKickoff(event);
  assert.strictEqual(replay.context.binding, context.binding);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'replay must not reset card fields or extend its lifetime');
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', ...(complex ? { selections: { documentation: 'none', goal: 'none', parallel: 'serial', verification: 'standard' } } : {}) }, context.binding);
  assert.strictEqual(core.readConfirmed(event.sessionId).choice, 'proceed');
});
for (const [index, [label, change]] of [
  ['新消息 ID', { requestMessageId: 'new-real-message' }],
  ['新增真实 ID', { requestMessageId: 'new-id-after-missing' }],
  ['丢失真实 ID', { requestMessageId: undefined }],
  ['工作区改变', { cwd: path.join(STATE, 'another-workspace') }],
  ['正文改变', { prompt: '修复登录接口的超时' }],
].entries()) check('pending 严格绑定变化必须重建：' + label, () => {
  const original = label === '新增真实 ID' ? { requestMessageId: undefined } : {};
  const { event, context, composed } = preparedCard('sess-rebuild-' + index, original);
  const next = core.prepareKickoff({ ...event, ...change });
  const pending = core.readPending(event.sessionId);
  assert.notStrictEqual(next.context.binding, context.binding);
  assert.strictEqual(pending.cardDigest, undefined);
  assert.strictEqual(pending.modes, undefined);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding), 'KICKOFF_SCOPE_MISMATCH');
});
check('已过期 pending 重建且旧 compose 不能直接确认', () => {
  const { event, context, composed, file } = preparedCard('sess-replay-expired');
  const pending = core.readPending(event.sessionId);
  pending.at = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  fs.writeFileSync(file, JSON.stringify(pending));
  assert.strictEqual(core.readPending(event.sessionId), null);
  core.prepareKickoff(event);
  const next = core.readPending(event.sessionId);
  assert.ok(Date.parse(next.at) > Date.parse(pending.at));
  assert.strictEqual(next.cardDigest, undefined);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding), 'CARD_NOT_COMPOSED');
});
for (const choice of ['cancel', 'adjust']) check(choice + ' 后事件重放与确认/卡片到期时间不变', () => {
  const { event, context, composed, file } = preparedCard('sess-replay-' + choice);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice }, context.binding);
  const confirmedFile = path.join(STATE, 'confirmed-' + event.sessionId + '.json');
  const confirmed = core.readConfirmed(event.sessionId);
  confirmed.at = new Date(Date.now() - 60000).toISOString();
  fs.writeFileSync(confirmedFile, JSON.stringify(confirmed) + '\n');
  if (choice === 'adjust') {
    const pending = core.readPending(event.sessionId);
    pending.at = confirmed.at;
    pending.cardAt = confirmed.at;
    fs.writeFileSync(file, JSON.stringify(pending) + '\n');
  }
  const confirmedBefore = fs.readFileSync(confirmedFile, 'utf8');
  const pendingBefore = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const replay = core.prepareKickoff(event);
  assert.strictEqual(replay.reason, 'CONFIRMED_REPLAY');
  assert.strictEqual(fs.readFileSync(confirmedFile, 'utf8'), confirmedBefore);
  assert.strictEqual(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, pendingBefore);
  assert.strictEqual(core.readConfirmed(event.sessionId).choice, choice);
  assert.notStrictEqual(core.prepareKickoff({ ...event, prompt: '继续', requestMessageId: 'continue-' + choice }).reason, 'CONTINUATION');
  assert.strictEqual(fs.readFileSync(confirmedFile, 'utf8'), confirmedBefore);
});
check('已确认续接仅限原工作区与原范围', () => {
  const { event, context, composed } = preparedCard('sess-continue-scope');
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding);
  assert.strictEqual(core.prepareKickoff({ ...event, prompt: '继续', requestMessageId: 'continue-same' }).reason, 'CONTINUATION');
  assert.notStrictEqual(core.prepareKickoff({ ...event, prompt: '继续', cwd: path.join(STATE, 'new-cwd') }).reason, 'CONTINUATION');
  assert.notStrictEqual(core.prepareKickoff({ ...event, prompt: '继续，但把范围改成跨模块' }).reason, 'CONTINUATION');
});
check('新任务的未确认 pending 不得借旧 proceed 续接', () => {
  const { event, context, composed } = preparedCard('sess-continue-pending');
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding);
  core.prepareKickoff({ ...event, prompt: '修复另一个接口', requestMessageId: 'next-task' });
  assert.notStrictEqual(core.prepareKickoff({ ...event, prompt: '继续' }).reason, 'CONTINUATION');
});

console.log('# preference split');
freshState();
check('inject 开 enforce 关：仍注入但不硬拦', () => {
  fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, inject: true, enforce: false }));
  assert.strictEqual(core.kickoffInjectEnabled(), true);
  assert.strictEqual(core.kickoffEnforceEnabled(), false);
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-split1', prompt: '修复登录按钮的文案', cwd: process.cwd() }).skip, false);
});
check('inject 关时单独 enforce 无执行路径', () => {
  fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, inject: false, enforce: true }));
  assert.strictEqual(core.kickoffEnforceEnabled(), false);
  assert.strictEqual(core.prepareKickoff({ sessionId: 'sess-split2', prompt: '修复登录按钮的文案', cwd: process.cwd() }).reason, 'USER_DISABLED');
});

console.log('# confirmation channel');
freshState();
check('askTool 默认和 true 保留确认卡 → AskUserQuestion → record', () => {
  for (const askTool of [undefined, true]) {
    if (askTool === undefined) fs.rmSync(prefFile, { force: true });
    else fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, resident: true, askTool }));
    const sessionId = 'sess-note-popup-' + String(askTool);
    const result = core.prepareKickoff({ sessionId, prompt: '修复登录按钮的文案', cwd: process.cwd() });
    assert.strictEqual(result.skip, false);
    assert.match(result.note, /正文确认卡[^\n]*→ AskUserQuestion → record/);
    assert.ok(result.note.includes('--compose → AskUserQuestion → --record'));
    assert.ok(result.note.includes('只弹1次'));
    assert.ok(!result.note.includes('不弹窗'));
    assert.ok(result.note.includes('推荐项、沉默、超时或模型自写 record 均非用户同意'));
    assert.strictEqual(core.readConfirmed(sessionId), null);
  }
});
check('askTool=false 不要求弹窗，但保留正文计划、真人明确同意与请求绑定记录', () => {
  const preference = JSON.stringify({ schema: 1, resident: true, askTool: false });
  fs.writeFileSync(prefFile, preference);
  const sessionId = 'sess-note-no-popup';
  const result = core.prepareKickoff({ sessionId, prompt: '修复登录按钮的文案', cwd: process.cwd(), requestMessageId: 'msg-no-popup' });
  assert.strictEqual(result.skip, false);
  assert.ok(result.note.includes('正文确认卡（理解/步骤/并行/影响与回滚）'));
  assert.ok(result.note.includes('当前请求真人明确同意（不弹窗）'));
  assert.ok(!result.note.includes('AskUserQuestion'));
  assert.ok(!result.note.includes('只弹1次'));
  assert.ok(result.note.includes('推荐项、沉默、超时或模型自写 record 均非用户同意'));
  assert.ok(result.note.includes('binding/cardDigest 落账'));
  assert.ok(result.note.includes('KICKOFF_BINDING ' + result.context.binding));
  assert.ok(result.note.includes('KICKOFF_RECORD_COMMAND '));
  assert.ok(result.note.includes('未确认前不写入、不执行副作用'));
  assert.ok(Buffer.byteLength(result.note) < 2200, 'note bytes=' + Buffer.byteLength(result.note));
  assert.ok(core.readPending(sessionId));
  assert.strictEqual(core.readConfirmed(sessionId), null);
  assert.strictEqual(fs.readFileSync(prefFile, 'utf8'), preference);
});
check('同一 pending 重放按当前 askTool 提示，不沿用旧弹窗要求或生成同意记录', () => {
  const event = { sessionId: 'sess-note-channel-switch', prompt: '修复登录按钮的文案', cwd: process.cwd(), requestMessageId: 'msg-channel-switch' };
  fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, resident: true, askTool: true }));
  const popup = core.prepareKickoff(event);
  fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, resident: true, askTool: false }));
  const text = core.prepareKickoff(event);
  assert.strictEqual(text.context.binding, popup.context.binding);
  assert.ok(popup.note.includes('AskUserQuestion'));
  assert.ok(!text.note.includes('AskUserQuestion'));
  fs.writeFileSync(prefFile, JSON.stringify({ schema: 1, resident: true, askTool: true }));
  assert.ok(core.prepareKickoff(event).note.includes('AskUserQuestion'));
  assert.strictEqual(core.readConfirmed(event.sessionId), null);
});
check('双端共存时按注入的 CN 命令独立完成 compose 和 record，续接只读回本端已确认选择', () => {
  const home = path.join(STATE, "home with ' quote");
  const cn = path.join(home, '.qoder-cn');
  const other = path.join(home, '.qoder');
  fs.mkdirSync(other, { recursive: true });
  fs.mkdirSync(path.join(cn, 'scripts'), { recursive: true });
  for (const file of ['kickoff-core.cjs', 'client-root.js']) {
    fs.copyFileSync(path.join(__dirname, file), path.join(cn, 'scripts', file));
  }
  fs.writeFileSync(path.join(cn, 'kickoff-preference.json'), JSON.stringify({ schema: 1, askTool: false }));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const name of ['QODER_HOME', 'KICKOFF_PREFERENCE_FILE', 'KICKOFF_STATE_DIR']) delete env[name];
  function invoke(args, input) {
    const child = spawnSync(process.execPath, args, { cwd: home, env, input: JSON.stringify(input), encoding: 'utf8', timeout: 15000 });
    assert.strictEqual(child.status, 0, child.stderr + child.stdout);
    return JSON.parse(child.stdout);
  }
  const hook = (prompt, id) => invoke([path.join(__dirname, 'rules-reminder.js'), '--client-root', cn, '--workflow-mode', 'model'], {
    hook_event_name: 'UserPromptSubmit', session_id: 'cn-client', cwd: home, request_message_id: id, prompt,
  }).hookSpecificOutput.additionalContext;
  const prompt = '修复登录按钮的文案';
  const note = hook(prompt, 'first');
  const field = name => JSON.parse(note.split('\n').find(line => line.startsWith(name + ' ')).slice(name.length + 1));
  const context = field('KICKOFF_CONTEXT');
  const compose = field('KICKOFF_COMPOSE_COMMAND'), record = field('KICKOFF_RECORD_COMMAND');
  for (const command of [compose, record]) {
    assert.strictEqual(command.executable, process.execPath);
    assert.strictEqual(command.args[0], path.join(cn, 'scripts', 'kickoff-core.cjs'));
  }
  const card = invoke(compose.args, { schema: 1, context, card: simpleCard(context) });
  assert.strictEqual(card.action, 'ASK_CONFIRMATION');
  const saved = invoke(record.args, { schema: 1, context, cardDigest: card.cardDigest, choice: 'proceed' });
  assert.strictEqual(saved.action, 'proceed');
  const next = hook('继续', 'next');
  assert.match(next, /已确认继续/);
  for (const text of [next, hook(prompt, 'first')]) {
    assert.doesNotMatch(text, /KICKOFF_BINDING|未出卡不得直接收尾|见 KICKOFF|AskUserQuestion|开工确认卡/);
  }
  assert.deepStrictEqual(fs.readdirSync(other), []);
});

console.log('# note size and ledger');
freshState();
delete process.env.KICKOFF_PREFERENCE_FILE;
check('注入块体积受控', () => {
  const result = core.prepareKickoff({ sessionId: 'sess-note', prompt: '修复登录按钮的文案', cwd: process.cwd() });
  const bytes = Buffer.byteLength(result.note);
  assert.ok(bytes < 2200, 'note bytes=' + bytes);
  assert.ok(result.note.includes('KICKOFF_BINDING') && result.note.includes('KICKOFF_COMPOSE_COMMAND'));
});
check('台账 status 列出文件且 gc 默认只预览', () => {
  const oldFile = path.join(STATE, 'pending-old.json');
  const newFile = path.join(STATE, 'pending-new.json');
  fs.writeFileSync(oldFile, JSON.stringify({ schema: 1, context: { schema: 1 }, at: '2020-01-01T00:00:00.000Z' }));
  fs.writeFileSync(newFile, JSON.stringify({ schema: 1, context: { schema: 1 }, at: new Date().toISOString() }));
  assert.ok(core.ledgerStatus(null).files.some((item) => item.name === 'pending-old.json'));
  const preview = core.gcLedger({});
  assert.deepStrictEqual(preview.expired.map((item) => path.basename(item.file)), ['pending-old.json']);
  assert.strictEqual(fs.existsSync(oldFile), true);
  const applied = core.gcLedger({ apply: true });
  assert.strictEqual(applied.deleted, 1);
  assert.strictEqual(fs.existsSync(oldFile), false);
  assert.strictEqual(fs.existsSync(newFile), true);
});
check('台账删除失败如实列出并支持重试', () => {
  const blocked = path.join(STATE, 'pending-blocked.json');
  const allowed = path.join(STATE, 'pending-allowed.json');
  for (const file of [blocked, allowed]) fs.writeFileSync(file, JSON.stringify({ at: '2020-01-01T00:00:00.000Z' }));
  const unlink = fs.unlinkSync;
  try {
    fs.unlinkSync = file => {
      if (file === blocked) throw Object.assign(new Error('fixture locked'), { code: 'EBUSY' });
      unlink(file);
    };
    const result = core.gcLedger({ apply: true });
    assert.strictEqual(result.deleted, 1);
    assert.deepStrictEqual(result.failures, [{ file: blocked, code: 'EBUSY' }]);
  } finally { fs.unlinkSync = unlink; }
  assert.strictEqual(core.gcLedger({ apply: true }).deleted, 1);
});

// ── C4：Windows 输入通道（--from-file 一次成功 / 解析失败回显位置与片段）──
console.log('# C4 input channel');
freshState();
const CLI_SCRIPT = path.join(__dirname, 'kickoff-core.cjs');
const C4_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kickoff-c4-'));
function runCli(script, args, stdin) {
  return spawnSync(process.execPath, [script, ...args], {
    input: stdin === undefined ? '' : stdin, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, KICKOFF_STATE_DIR: STATE, KICKOFF_PREFERENCE_FILE: prefFile },
  });
}
function replaceOnce(source, anchor, replacement) {
  assert.strictEqual(source.split(anchor).length - 1, 1, 'anchor must be unique: ' + anchor);
  return source.replace(anchor, replacement);
}
// 盘符 + 反斜杠：JSON.stringify 写成 \\，正是 Git Bash heredoc 会折叠成 \ 的形态。
const c4Context = core.createKickoffContext({ sessionId: 'sess-c4', prompt: '修复登录按钮的文案', cwd: process.cwd(), requestMessageId: 'msg-c4' });
c4Context.workspaceKey = 'D:\\project\\Qoder-Optimization';
c4Context.binding = core.contextBinding(c4Context);
core.writePending(c4Context);
const composeFile = path.join(C4_DIR, 'compose.json');
fs.writeFileSync(composeFile, JSON.stringify({ schema: 1, context: c4Context, card: simpleCard(c4Context) }));
const composeText = fs.readFileSync(composeFile, 'utf8');
const collapsedText = composeText.split('\\\\').join('\\');

check('夹具确实带转义后的盘符反斜杠', () => {
  assert.ok(composeText.includes('D:\\\\project\\\\'), 'fixture must contain escaped backslashes');
  assert.ok(collapsedText.includes('D:\\project\\'), 'collapsed fixture must contain bare backslashes');
  assert.throws(() => JSON.parse(collapsedText), /escaped character/i);
});
check('compose 经 --from-file 一次成功', () => {
  const run = runCli(CLI_SCRIPT, ['--compose', '--from-file', composeFile, '--binding', c4Context.binding, '--json']);
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(JSON.parse(run.stdout).action, 'ASK_CONFIRMATION');
});
check('含盘符反斜杠的 record JSON 经 --from-file 一次成功', () => {
  const composed = core.composeCard({ schema: 1, context: c4Context, card: simpleCard(c4Context) }, c4Context.binding);
  const recordFile = path.join(C4_DIR, 'record.json');
  fs.writeFileSync(recordFile, JSON.stringify({ schema: 1, context: c4Context, cardDigest: composed.cardDigest, choice: 'proceed' }));
  assert.ok(fs.readFileSync(recordFile, 'utf8').includes('D:\\\\project\\\\'));
  const run = runCli(CLI_SCRIPT, ['--record', '--from-file', recordFile, '--binding', c4Context.binding, '--json']);
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(JSON.parse(run.stdout).action, 'proceed');
  assert.strictEqual(core.readConfirmed('sess-c4').choice, 'proceed');
});
check('负对照：heredoc 折叠后必须回显位置与原始片段', () => {
  const run = runCli(CLI_SCRIPT, ['--compose', '-', '--binding', c4Context.binding, '--json'], collapsedText);
  assert.strictEqual(run.status, 2);
  const out = JSON.parse(run.stdout);
  assert.strictEqual(out.code, 'INVALID_JSON');
  assert.strictEqual(out.source, 'stdin');
  assert.ok(Number.isInteger(out.position.offset) && out.position.offset > 0, 'offset missing');
  assert.ok(Number.isInteger(out.position.line) && out.position.line >= 1, 'line missing');
  assert.ok(Number.isInteger(out.position.column) && out.position.column >= 1, 'column missing');
  assert.ok(out.snippet.includes('\\p'), 'snippet must show the offending escape: ' + out.snippet);
  assert.ok(out.hint && out.hint.includes('--from-file'), 'hint must point at the file channel');
});
check('解析失败不落台账、不留临时文件', () => {
  core.writePending(c4Context);
  const before = fs.readdirSync(STATE).sort();
  const run = runCli(CLI_SCRIPT, ['--record', '-', '--binding', c4Context.binding, '--json'], collapsedText);
  assert.strictEqual(run.status, 2);
  assert.deepStrictEqual(fs.readdirSync(STATE).sort(), before);
});
check('--from-file 缺路径判 USAGE', () => {
  const run = runCli(CLI_SCRIPT, ['--compose', '--from-file', '--binding', c4Context.binding, '--json']);
  assert.strictEqual(run.status, 2);
  assert.strictEqual(JSON.parse(run.stdout).code, 'USAGE');
});
check('--from-file 与位置参数互斥判 USAGE', () => {
  const run = runCli(CLI_SCRIPT, ['--compose', composeFile, '--from-file', composeFile, '--binding', c4Context.binding, '--json']);
  assert.strictEqual(run.status, 2);
  assert.strictEqual(JSON.parse(run.stdout).code, 'USAGE');
});
check('--from-file 指向不存在的文件判 INPUT_UNREADABLE', () => {
  const run = runCli(CLI_SCRIPT, ['--compose', '--from-file', path.join(C4_DIR, 'absent.json'), '--binding', c4Context.binding, '--json']);
  assert.strictEqual(run.status, 2);
  assert.strictEqual(JSON.parse(run.stdout).code, 'INPUT_UNREADABLE');
});
check('三条输入通道等价：--from-file / 位置文件 / stdin 得到同一 cardDigest', () => {
  const digests = [
    runCli(CLI_SCRIPT, ['--compose', '--from-file', composeFile, '--binding', c4Context.binding, '--json']),
    runCli(CLI_SCRIPT, ['--compose', composeFile, '--binding', c4Context.binding, '--json']),
    runCli(CLI_SCRIPT, ['--compose', '-', '--binding', c4Context.binding, '--json'], composeText),
  ].map(run => { assert.strictEqual(run.status, 0, run.stdout + run.stderr); return JSON.parse(run.stdout).cardDigest; });
  assert.strictEqual(new Set(digests).size, 1, digests.join(','));
});
check('文件通道的解析错误标出来源文件', () => {
  const broken = path.join(C4_DIR, 'broken.json');
  fs.writeFileSync(broken, collapsedText);
  const run = runCli(CLI_SCRIPT, ['--compose', '--from-file', broken, '--binding', c4Context.binding, '--json']);
  assert.strictEqual(run.status, 2);
  const out = JSON.parse(run.stdout);
  assert.strictEqual(out.source, 'file:' + broken);
  assert.ok(out.snippet.includes('\\p'));
});
check('变异负对照：退回只给错误码的旧分支后位置回显消失', () => {
  const source = fs.readFileSync(CLI_SCRIPT, 'utf8');
  const mutant = path.join(C4_DIR, 'opaque-error.cjs');
  fs.writeFileSync(mutant, replaceOnce(source,
    'console.log(JSON.stringify(jsonParseError(raw.text, error, raw.source)));',
    "console.log(JSON.stringify({ ok: false, code: 'INVALID_JSON' }));"));
  const real = JSON.parse(runCli(CLI_SCRIPT, ['--compose', '-', '--binding', c4Context.binding, '--json'], collapsedText).stdout);
  const bad = JSON.parse(runCli(mutant, ['--compose', '-', '--binding', c4Context.binding, '--json'], collapsedText).stdout);
  assert.ok(real.position && real.snippet, 'real implementation must echo position and snippet');
  assert.strictEqual(bad.position, undefined);
  assert.strictEqual(bad.snippet, undefined);
});
check('变异负对照：去掉 --from-file 分支后文件通道不再可用', () => {
  const source = fs.readFileSync(CLI_SCRIPT, 'utf8');
  const mutant = path.join(C4_DIR, 'no-from-file.cjs');
  fs.writeFileSync(mutant, replaceOnce(source, 'if (fromFileAt >= 0) {', 'if (false) {'));
  const args = ['--compose', '--from-file', composeFile, '--binding', c4Context.binding, '--json'];
  assert.strictEqual(runCli(CLI_SCRIPT, args).status, 0);
  const bad = runCli(mutant, args);
  assert.strictEqual(bad.status, 2);
  assert.strictEqual(JSON.parse(bad.stdout).code, 'INVALID_JSON');
});
fs.rmSync(C4_DIR, { recursive: true, force: true });

// ── C1：三套确认合并为一张卡（弹窗 ≤1 次、问题 ≤4 个），写并行 opt-in 不被默认启用 ──
console.log('# C1 one card, one dialog');
freshState();
process.env.KICKOFF_PREFERENCE_FILE = prefFile;
const C1_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kickoff-c1-'));
function c1Context(session) {
  const context = contextFor('跨模块重构权限校验并发布', session);
  core.writePending(context);
  return context;
}
function writeCard(context, overrides) {
  return {
    ...complexCard(context),
    parallel: { mode: 'parallel', reason: '只读调查可并行', optInKind: 'worktree-write', planDigest: 'a'.repeat(64), planRef: 'D:/tmp/parallel-plan.md' },
    ...overrides,
  };
}
function mutantModule(name, anchor, replacement) {
  const file = path.join(C1_DIR, name);
  fs.writeFileSync(file, replaceOnce(fs.readFileSync(CLI_SCRIPT, 'utf8'), anchor, replacement));
  return require(file);
}
check('复杂卡一次弹窗承载全部确认：≤4 问且不再单独问并行', () => {
  const context = c1Context('sess-c1a');
  const composed = core.composeCard({ schema: 1, context, card: writeCard(context) }, context.binding);
  assert.ok(composed.questions.length <= 4, 'questions=' + composed.questions.length);
  assert.deepStrictEqual(composed.questions.map(item => item.header), ['开工确认', '文档', '目标', '验证档']);
  assert.strictEqual(composed.action, 'ASK_CONFIRMATION');
});
check('验证档四选项齐全、推荐置首、不隐藏低档', () => {
  const context = c1Context('sess-c1b');
  const composed = core.composeCard({ schema: 1, context, card: writeCard(context) }, context.binding);
  const question = composed.questions[3];
  assert.deepStrictEqual(question.options.map(item => item.value), ['standard', 'light', 'deep', 'manual']);
  assert.ok(question.options[0].label.includes('推荐'));
  assert.ok(question.options.every(item => item.description && item.description.length > 0));
});
check('推荐档为 manual 时仍保留其余三档', () => {
  const context = c1Context('sess-c1b2');
  const card = writeCard(context, { verification: { tier: 'manual', reason: '交由人工验证' } });
  const composed = core.composeCard({ schema: 1, context, card }, context.binding);
  assert.deepStrictEqual(composed.questions[3].options.map(item => item.value), ['manual', 'light', 'standard', 'deep']);
});
check('负对照：隐藏任一档的 options 被拒', () => {
  const context = c1Context('sess-c1c');
  const card = writeCard(context, { verification: { tier: 'deep', reason: '发布', options: ['light', 'standard', 'deep'].map(id => ({ optionId: id, description: '选项说明' })) } });
  throwsCode(() => core.composeCard({ schema: 1, context, card }, context.binding), 'INVALID_KICKOFF_CARD');
});
check('负对照：非法验证档被拒', () => {
  const context = c1Context('sess-c1d');
  const card = writeCard(context, { verification: { tier: 'extreme', reason: '不存在的档' } });
  throwsCode(() => core.composeCard({ schema: 1, context, card }, context.binding), 'INVALID_KICKOFF_CARD');
});
check('写并行：推荐默认是串行，opt-in 是独立选项', () => {
  const context = c1Context('sess-c1e');
  const composed = core.composeCard({ schema: 1, context, card: writeCard(context) }, context.binding);
  const plan = composed.questions[0];
  assert.deepStrictEqual(plan.options.map(item => item.value), ['serial', 'parallel', 'adjust', 'cancel']);
  assert.ok(plan.options[0].label.includes('推荐'));
  assert.ok(plan.options[1].label.includes('opt-in'));
  assert.strictEqual(core.readPending('sess-c1e').modes.parallel, 'serial');
});
check('写并行：proceed 不带选择时落账串行，不默认启用并行', () => {
  const context = c1Context('sess-c1f');
  const composed = core.composeCard({ schema: 1, context, card: writeCard(context) }, context.binding);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none', verification: 'standard' } }, context.binding);
  assert.strictEqual(core.readConfirmed('sess-c1f').selections.parallel, 'serial');
});
check('写并行：显式选中 opt-in 才落账 parallel', () => {
  const context = c1Context('sess-c1g');
  const composed = core.composeCard({ schema: 1, context, card: writeCard(context) }, context.binding);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'parallel', selections: { documentation: 'none', goal: 'none', verification: 'standard' } }, context.binding);
  const confirmed = core.readConfirmed('sess-c1g');
  assert.strictEqual(confirmed.choice, 'proceed');
  assert.strictEqual(confirmed.selections.parallel, 'parallel');
});
check('读并行：推荐默认并行，serial 选项可直接回传', () => {
  const context = c1Context('sess-c1h');
  const card = writeCard(context, { parallel: { mode: 'parallel', reason: '只读调查', optInKind: 'read-only' } });
  const composed = core.composeCard({ schema: 1, context, card }, context.binding);
  assert.deepStrictEqual(composed.questions[0].options.map(item => item.value), ['parallel', 'serial', 'adjust', 'cancel']);
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'serial', selections: { documentation: 'none', goal: 'none', verification: 'standard' } }, context.binding);
  assert.strictEqual(core.readConfirmed('sess-c1h').selections.parallel, 'serial');
});
check('负对照：卡里没计划并行时拒绝 parallel 选择', () => {
  const context = c1Context('sess-c1i');
  const card = writeCard(context, { parallel: { mode: 'serial', reason: '顺序依赖' } });
  const composed = core.composeCard({ schema: 1, context, card }, context.binding);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none', parallel: 'parallel', verification: 'standard' } }, context.binding), 'INVALID_KICKOFF_SELECTION');
});
check('负对照：带验证档却不显式选档时拒绝记录', () => {
  const context = c1Context('sess-c1j');
  const composed = core.composeCard({ schema: 1, context, card: writeCard(context) }, context.binding);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none' } }, context.binding), 'MISSING_KICKOFF_SELECTION');
});
check('简单卡带验证档只 2 问，仍须显式选档', () => {
  const context = contextFor('修复登录按钮的文案', 'sess-c1k');
  core.writePending(context);
  const card = { ...simpleCard(context), verification: { tier: 'light', reason: '单文件小改动' } };
  const composed = core.composeCard({ schema: 1, context, card }, context.binding);
  assert.deepStrictEqual(composed.questions.map(item => item.header), ['开工确认', '验证档']);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed' }, context.binding), 'MISSING_KICKOFF_SELECTION');
  core.recordConfirmation({ schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', selections: { verification: 'light' } }, context.binding);
  assert.strictEqual(core.readConfirmed('sess-c1k').selections.verification, 'light');
});
check('验证档变化即换 cardDigest，旧确认被拒', () => {
  const context = c1Context('sess-c1l');
  const first = core.composeCard({ schema: 1, context, card: writeCard(context) }, context.binding);
  const second = core.composeCard({ schema: 1, context, card: writeCard(context, { verification: { tier: 'deep', reason: '改为发布' } }) }, context.binding);
  assert.notStrictEqual(first.cardDigest, second.cardDigest);
  throwsCode(() => core.recordConfirmation({ schema: 1, context, cardDigest: first.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none', verification: 'deep' } }, context.binding), 'STALE_KICKOFF_CARD');
});
check('advisor 预填推荐可直接落卡：policyDigest 与四项 options 原样承载', () => {
  const context = c1Context('sess-c1m');
  const policy = require('./verification-policy.cjs').evaluatePolicy({
    schema: 1, taskId: 'task-complex', sessionId: context.sessionId, requestMessageId: context.requestMessageId,
    workspaceKey: context.workspaceKey, environmentKey: 'isolated-test',
    facts: { action: 'local', risk: 'low', impact: 'local', uncertainty: 'gaps', uncertaintyScope: 'conclusion', reversible: true, sensitive: false, sourceRefs: ['request:current'] },
    modelSuggestedTier: 'standard',
    checks: [{ id: 'syntax', fromTier: 'light', mandatory: true, evidenceType: 'static', requirementIds: ['r:syntax'], dependencies: [], preconditions: [], commandRef: 'command:syntax', expectedOutcomeRef: 'expected:syntax' }],
    userCheckIds: [], baselineCheckIds: ['syntax'], baselineSourceRef: 'spec:baseline',
  });
  assert.deepEqual(policy.blockers, []);
  const card = writeCard(context, {
    verification: {
      tier: policy.recommendedTier, reason: 'advisor 预填推荐', policyDigest: policy.policyDigest,
      options: policy.options.map(item => ({ optionId: item.optionId, description: item.description })),
    },
  });
  const composed = core.composeCard({ schema: 1, context, card }, context.binding);
  assert.deepStrictEqual(composed.questions[3].options.map(item => item.value), ['standard', 'light', 'deep', 'manual']);
  assert.ok(composed.questions[3].options[0].description.includes('项检查'));
});
check('变异负对照：把写并行默认改成 parallel 后安全默认消失', () => {
  const mutant = mutantModule('write-default.cjs', "return card.parallel.optInKind === 'worktree-write' ? 'serial' : 'parallel';", "return 'parallel';");
  const context = c1Context('sess-c1n');
  const card = writeCard(context);
  const real = core.composeCard({ schema: 1, context, card }, context.binding);
  core.recordConfirmation({ schema: 1, context, cardDigest: real.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none', verification: 'standard' } }, context.binding);
  assert.strictEqual(core.readConfirmed('sess-c1n').selections.parallel, 'serial');
  const badContext = c1Context('sess-c1n2');
  const bad = mutant.composeCard({ schema: 1, context: badContext, card: writeCard(badContext) }, badContext.binding);
  mutant.recordConfirmation({ schema: 1, context: badContext, cardDigest: bad.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none', verification: 'standard' } }, badContext.binding);
  assert.strictEqual(core.readConfirmed('sess-c1n2').selections.parallel, 'parallel');
});
check('变异负对照：删掉验证档问后复杂卡只剩 3 问', () => {
  const mutant = mutantModule('no-verification.cjs',
    '  // C1：验证档与文档/目标同卡一次问全（复杂卡最多 4 问），不再单独弹窗。\n  if (card.verification) questions.push(verificationQuestion(card));',
    '  // mutant: verification question dropped');
  const context = c1Context('sess-c1o');
  const card = writeCard(context);
  assert.strictEqual(core.composeCard({ schema: 1, context, card }, context.binding).questions.length, 4);
  assert.strictEqual(mutant.composeCard({ schema: 1, context, card }, context.binding).questions.length, 3);
});
check('变异负对照：删掉 parallelOffered 守卫后凭空启用并行被放行', () => {
  const mutant = mutantModule('no-offer-guard.cjs', "if (selections.parallel === 'parallel' && modes.parallelOffered !== true) {", 'if (false) {');
  const context = c1Context('sess-c1p');
  const card = writeCard(context, { parallel: { mode: 'serial', reason: '顺序依赖' } });
  const composed = core.composeCard({ schema: 1, context, card }, context.binding);
  const payload = { schema: 1, context, cardDigest: composed.cardDigest, choice: 'proceed', selections: { documentation: 'none', goal: 'none', parallel: 'parallel', verification: 'standard' } };
  throwsCode(() => core.recordConfirmation(payload, context.binding), 'INVALID_KICKOFF_SELECTION');
  const bad = mutant.composeCard({ schema: 1, context, card }, context.binding);
  mutant.recordConfirmation({ ...payload, cardDigest: bad.cardDigest }, context.binding);
  assert.strictEqual(core.readConfirmed('sess-c1p').selections.parallel, 'parallel');
});
fs.rmSync(C1_DIR, { recursive: true, force: true });
delete process.env.KICKOFF_PREFERENCE_FILE;

fs.rmSync(STATE, { recursive: true, force: true });
if (n) {
  console.log(n + ' FAILURE(S)');
  process.exitCode = 1;
} else {
  console.log('ALL PASS');
}
