'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const AMB = fs.mkdtempSync(path.join(os.tmpdir(), 'ambiguity-test-'));
process.env.AMBIGUITY_STATE_DIR = AMB;
const core = require('./ambiguity-core.cjs');
const { classifyAmbiguity, buildAmbiguityNote } = core;
after(() => { try { fs.rmSync(AMB, { recursive: true, force: true }); } catch {} });

const HIGH = [
  '帮我优化一下',
  '这个改一下',
  '优化一下',
  '随便弄一下就行',
  '需求有点含糊，帮我理一下',
  '帮我梳理下需求，我不太确定要什么',
  '你看下这个提需求怎么改比较好',
  '你看怎么弄',
  '帮我看看怎么弄',
  '恢复用户指令不清，提示词纠正提示推荐能力',
  '指令不清，帮我看看',
  '需求不清，先做哪个',
  '意图不明，你猜一下',
  '表述不清，改一下',
  '需求含糊，先出一版',
  '表述含糊，你决定',
];
const MEDIUM = ['看看这个', '看下这个'];
const CLEAR = [
  '把 src/auth.ts 的 login 改成返回 401',
  '解释一下 JWT 是什么',
  '跑 npm test',
  '修复登录页点击无响应',
  '这个按钮改成蓝色',
  '看下这个报错：TypeError: x is undefined',
  '确认之前提示词优化技能是否能稳定触发，给出用户选择空间',
  '/clarify 帮我优化一下',
  '把导出改成 CSV',
  '帮我优化一下提示词技能的描述长度',
  '优化需求文档的结构',
];

function missed(list, expected) {
  return list.filter((text) => classifyAmbiguity(text).level !== expected);
}

test('高置信含混请求必须命中', () => {
  assert.deepEqual(missed(HIGH, 'high'), []);
});
test('中置信短句必须命中', () => {
  assert.deepEqual(missed(MEDIUM, 'medium'), []);
});
test('带对象、路径、报错、命令或元讨论的明确请求不得误报', () => {
  const wrong = CLEAR.filter((text) => classifyAmbiguity(text).level !== null);
  assert.deepEqual(wrong, []);
});
test('负对照：判定被掏空时正向断言必须失败', () => {
  const hollow = (text) => ({ level: null, signals: [], text });
  const high = HIGH.filter((text) => hollow(text).level !== 'high');
  assert.equal(high.length, HIGH.length);
});
test('高置信提示要求弹窗给备选且禁止猜测开工', () => {
  const note = buildAmbiguityNote({ level: 'high', signals: ['光杆动作'] });
  for (const phrase of ['AskUserQuestion', '2–4 个真实备选', '推荐项在前', '不得凭猜测直接开工', '只问一个核心问题']) {
    assert.ok(note.includes(phrase), phrase);
  }
});
test('含混提示推荐 /clarify 提示词纠正，但明确不构成执行授权', () => {
  for (const level of ['high', 'medium']) {
    const note = buildAmbiguityNote({ level, signals: ['显式指令不清'] });
    for (const phrase of ['提示词纠正', '/clarify', '纠正稿', '不构成执行授权']) {
      assert.ok(note.includes(phrase), level + ' 缺少 ' + phrase);
    }
  }
  const high = buildAmbiguityNote({ level: 'high', signals: ['显式指令不清'] });
  assert.ok(high.includes('不得借改写扩大范围'));
});
test('显式指令不清必须主动提问：即使带对象也不得自行判 clear', () => {
  for (const text of ['指令不清，把 src/auth.ts 的 login 改成 401', '需求不清，按你说的改', '意图不明，先做这个']) {
    const result = classifyAmbiguity(text);
    assert.equal(result.level, 'high', text);
    assert.ok(result.signals.includes('显式指令不清'), text);
  }
  const note = buildAmbiguityNote({ level: 'high', signals: ['显式指令不清'] });
  for (const phrase of ['必须先提问', '不得自行选择一种理解直接开工', '2–4 个真实备选', '用户回答前只做只读调查']) {
    assert.ok(note.includes(phrase), phrase);
  }
});
test('clear 路径按开工确认卡确认后推进', () => {
  const note = buildAmbiguityNote({ level: 'high', signals: ['光杆动作'] });
  assert.ok(note.includes('开工确认卡'));
  assert.ok(!note.includes('可直接做'));
  const explicit = buildAmbiguityNote({ level: 'high', signals: ['显式指令不清'] });
  assert.ok(!explicit.includes('直接推进'), '显式不清不得直接推进');
  assert.ok(explicit.includes('必须先提问'));
});
test('初筛必须声明不是结论，并要求模型三档判别与 clear 证据门槛', () => {
  for (const level of ['high', 'medium']) {
    const note = buildAmbiguityNote({ level, signals: ['泛化动作'] });
    for (const phrase of ['规则初筛', '不是结论', '模型判别', 'clear', 'assumption', 'clarify']) {
      assert.ok(note.includes(phrase), level + ' 缺少 ' + phrase);
    }
  }
  const high = buildAmbiguityNote({ level: 'high', signals: ['光杆动作'] });
  assert.ok(high.includes('写明对象与验收依据'));
  assert.ok(high.includes('不得先猜着执行再补问'));
});
test('中置信提示按开工确认卡确认，但不得制造第二道确认门', () => {
  const note = buildAmbiguityNote({ level: 'medium', signals: ['空指代短句'] });
  assert.ok(note.includes('开工确认卡'));
  assert.ok(note.includes('说明假设后按卡确认'));
  assert.ok(note.includes('不要为内部命名或参数增加第二道确认门'));
});
test('grill 指引只作为 C 档收敛选项：高/中置信可升级，无信号不出现', () => {
  for (const level of ['high', 'medium']) {
    const note = buildAmbiguityNote({ level, signals: ['泛化动作'] });
    for (const phrase of ['grill', '1–3 轮', '每轮 ≤4 问', '2–4 个真实备选']) {
      assert.ok(note.includes(phrase), level + ' 缺少 ' + phrase);
    }
  }
  assert.ok(!buildAmbiguityNote({ level: null, signals: [] }).includes('grill'));
});
test('无信号时不注入', () => {
  assert.equal(buildAmbiguityNote({ level: null, signals: [] }), '');
  assert.equal(buildAmbiguityNote(null), '');
});
test('无开工卡与无提问工具时保留正文澄清，不虚构弹窗与卡片', () => {
  for (const result of [classifyAmbiguity('帮我优化一下'), classifyAmbiguity('指令不清'), { level: 'medium', signals: ['泛化动作'] }]) {
    const note = buildAmbiguityNote(result, undefined, { hasCard: false, askTool: false });
    assert.match(note, /正文/);
    assert.match(note, /2–4 个真实备选/);
    assert.doesNotMatch(note, /AskUserQuestion|开工确认卡|按卡确认/);
  }
});
test('CN 端按提示命令回写判别，保留特殊字符的 JSON 参数', () => {
  const client = path.join(AMB, 'home with space', '.qoder-cn');
  const scripts = path.join(client, 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  for (const name of ['ambiguity-core.cjs', 'client-root.js']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(scripts, name));
  }
  const env = { ...process.env, HOME: path.dirname(client), USERPROFILE: path.dirname(client) };
  delete env.AMBIGUITY_STATE_DIR;
  delete env.QODER_HOME;
  fs.mkdirSync(path.join(env.HOME, '.qoder'));
  const context = core.createAmbiguityContext({ sessionId: 's-"cn', decisionId: 'd-cn', level: 'high', signals: ['光杆动作'] });
  const dir = path.join(client, 'tmp', 'ambiguity');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pending-s-_cn.json'), JSON.stringify(context));
  const note = buildAmbiguityNote(context, context, { clientRoot: client, hasCard: false, askTool: false });
  const command = JSON.parse(note.match(/^AMBIGUITY_COMMAND (.+)$/m)[1]);
  const input = JSON.parse(note.match(/^AMBIGUITY_INPUT (.+)$/m)[1]);
  assert.equal(input.sessionId, context.sessionId);
  assert.doesNotMatch(note, /AskUserQuestion|~\/.qoder/);
  const run = require('child_process').spawnSync(command.executable, command.args, {
    input: JSON.stringify({ ...input, verdict: 'clear', reason: '对象明确', sourceRefs: ['工具栏按钮调整为 12px'] }),
    encoding: 'utf8', env, timeout: 15000, windowsHide: true,
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(JSON.parse(run.stdout).action, 'proceed');
  assert.ok(fs.existsSync(path.join(dir, 'resolved-s-_cn.json')));
  assert.deepEqual(fs.readdirSync(path.join(env.HOME, '.qoder')), []);
});
test('判别记录：合法 clear 落盘、清 pending、写审计日志', () => {
  const context = core.createAmbiguityContext({ sessionId: 's-clear', decisionId: 'd-clear', level: 'high', signals: ['光杆动作'] });
  core.writePending(context);
  const result = core.evaluateDecision({
    schema: 1, sessionId: 's-clear', decisionId: 'd-clear', verdict: 'clear',
    reason: '对象是 src/auth.ts 的 login，验收是返回 401', sourceRefs: ['src/auth.ts login', '验收：返回 401'],
  }, context.binding);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'proceed');
  assert.equal(core.readPending('s-clear'), null);
  assert.ok(fs.readFileSync(path.join(AMB, 'decisions.log'), 'utf8').includes('|clear|'));
});
test('判别记录：错误 binding、证据不足、决策 id 不符必须拒绝', () => {
  const context = core.createAmbiguityContext({ sessionId: 's-bad', decisionId: 'd-bad', level: 'high', signals: ['空指代'] });
  core.writePending(context);
  assert.equal(core.evaluateDecision({ schema: 1, sessionId: 's-bad', decisionId: 'd-bad', verdict: 'clear', reason: 'x', sourceRefs: ['ab'] }, 'wrong').code, 'BINDING_MISMATCH');
  assert.equal(core.evaluateDecision({ schema: 1, sessionId: 's-bad', decisionId: 'd-bad', verdict: 'clear', reason: 'x', sourceRefs: ['ab'] }, context.binding).code, 'INSUFFICIENT_EVIDENCE');
  assert.equal(core.evaluateDecision({ schema: 1, sessionId: 's-bad', decisionId: 'd-bad', verdict: 'clear', reason: 'x', sourceRefs: ['a'] }, context.binding).code, 'INVALID_SOURCE_REFS');
  assert.equal(core.evaluateDecision({ schema: 1, sessionId: 's-bad', decisionId: 'other', verdict: 'clear', reason: 'x', sourceRefs: ['abcdefgh'] }, context.binding).code, 'DECISION_ID_MISMATCH');
  assert.ok(core.readPending('s-bad'));
});
test('判别记录：clarify 保留 pending，交由门禁确认弹窗', () => {
  const context = core.createAmbiguityContext({ sessionId: 's-clarify', decisionId: 'd-clarify', level: 'high', signals: ['空指代'] });
  core.writePending(context);
  const result = core.evaluateDecision({
    schema: 1, sessionId: 's-clarify', decisionId: 'd-clarify', verdict: 'clarify',
    reason: '缺少操作对象', sourceRefs: ['用户只说“这个改一下”'],
  }, context.binding);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'ask');
  assert.ok(core.readPending('s-clarify'));
});
test('判别记录：CLI 可用 stdin 提交并返回 proceed', () => {
  const context = core.createAmbiguityContext({ sessionId: 's-cli', decisionId: 'd-cli', level: 'high', signals: ['光杆动作'] });
  core.writePending(context);
  const { spawnSync } = require('child_process');
  const run = spawnSync(process.execPath, [path.join(__dirname, 'ambiguity-core.cjs'), '--decision', '-', '--binding', context.binding], {
    input: JSON.stringify({ schema: 1, sessionId: 's-cli', decisionId: 'd-cli', verdict: 'assumption', reason: '按现有格式先用 CSV', sourceRefs: ['现有 CSV 组件'] }),
    encoding: 'utf8',
    env: { ...process.env, AMBIGUITY_STATE_DIR: AMB },
  });
  assert.equal(run.status, 0);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.action, 'proceed');
});
