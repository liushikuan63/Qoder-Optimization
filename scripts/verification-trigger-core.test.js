'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyVerificationTrigger, buildTriggerNote } = require('./verification-trigger-core.js');

test('可执行任务触发选档', () => {
  const prompts = [
    '实现用户导出功能',
    '修复登录接口的鉴权缺陷',
    '给 B05 加上自动触发接线',
    '帮我加个导出功能',
    '重构订单模块并补充回归测试，然后部署上线',
    '另外把接口鉴权也加上',
    '帮我修一下这个报错',
    '重写这个组件',
    '把超时时间调成 30 秒',
    '生成一份月度报表',
    '把数据导出成 Excel',
    '跑一下端到端测试',
    '把这个模块拆分一下',
  ];
  for (const prompt of prompts) {
    const result = classifyVerificationTrigger(prompt);
    assert.equal(result.trigger, true, prompt + ' → ' + result.reason);
  }
});

test('问答、确认、只读、琐碎改动与同任务续做不触发', () => {
  const prompts = [
    '',
    '现在多段检测机制，是否已经在本机生效',
    '继续',
    '确认',
    '只读分析这个仓库的目录结构',
    '为什么构建失败了？',
    '怎么修复这个问题',
    '是否已经部署上线',
    '修复一个按钮文案并提交',
    '继续修复这个问题',
    '把日志改成 UTC',
    '帮我把这段话润色一下',
    '检查一下这段代码有没有问题',
    '看一下这个文件',
    '继续重写这个组件',
    '修一下按钮文案',
  ];
  for (const prompt of prompts) {
    const result = classifyVerificationTrigger(prompt);
    assert.equal(result.trigger, false, prompt + ' → ' + result.reason);
  }
});

test('显式要求选档时即使没有动作词也触发', () => {
  assert.equal(classifyVerificationTrigger('按难度选验证').reason, 'EXPLICIT');
});

test('请求式问句按任务触发，纯咨询/状态问句不触发', () => {
  assert.equal(classifyVerificationTrigger('是否可以给 B05 加个开关').trigger, true);
  assert.equal(classifyVerificationTrigger('能否帮我修复登录接口').trigger, true);
  assert.equal(classifyVerificationTrigger('是否应该重构这个模块').trigger, false);
  assert.equal(classifyVerificationTrigger('现在是否已经部署上线').trigger, false);
});

test('解释后接明确实施仍触发，纯解释和引用示例保持静默', () => {
  for (const prompt of [
    '先解释一下这段代码，然后修复登录接口并补充测试',
    '解释一下配置，再把超时改为 30 秒',
    'Explain this config, then update the timeout to 30 seconds',
    '实现 read-only API，并补充回归测试',
    'Implement the read-only endpoint and add regression tests',
    '先只读检查，然后修复登录接口并补充测试',
  ]) assert.equal(classifyVerificationTrigger(prompt).trigger, true, prompt);
  for (const prompt of [
    '解释一下这段代码',
    '这是什么配置？',
    '请说明配置里的超时含义',
    'How should I fix the login API?',
    'Should we update the configuration?',
    'Is the API fix already applied?',
    '这个示例写着“修复登录接口并补充测试”，请解释一下',
    'Explain this config; example: `fix login and add tests`',
    '“修复登录接口并补充测试”',
    '"Implement the read-only endpoint"',
    '> Implement the API',
    '~~~text\nImplement the API\n~~~',
    '全程只读，示例“修复登录接口并补充测试”',
  ]) assert.equal(classifyVerificationTrigger(prompt).trigger, false, prompt);
});

test('实际测试验证和口语修复不被附带说明要求吞掉', () => {
  for (const prompt of [
    '测试这两个接口，并说明原因',
    '修一下接口并说明原因',
    '测试说明接口',
    '验证接口并解释结果',
    '先说明配置，再测试这两个接口',
    '跑一下接口测试并说明结果',
    'Test these APIs, then explain the result',
    'Verify the API and describe the result',
  ]) assert.equal(classifyVerificationTrigger(prompt).reason, 'TRIGGER', prompt);
});

test('普通报告输出与纯验证不会解除明确只读', () => {
  for (const prompt of [
    '只读审查，生成报告',
    '只读审查，创建审查报告',
    '只读审查，生成结论',
    'read-only review, generate a report',
    '只读审查，然后测试这两个接口并说明原因',
    '只读审查，然后验证接口并说明原因',
    'Read-only review, then test the API and explain the result',
  ]) assert.equal(classifyVerificationTrigger(prompt).reason, 'READ_ONLY', prompt);
  for (const prompt of [
    '请说明如何测试接口',
    '测试接口是什么意思？',
    '验证接口的方法是什么？',
    'How do I test these APIs?',
    'Is the API test passing?',
    '解释“测试这两个接口”的意思',
    'Explain this: `test the API`',
    '```text\ntest the API and explain the result\n```',
  ]) assert.equal(classifyVerificationTrigger(prompt).trigger, false, prompt);
});

test('禁写强于实施词，选档退出、确认、续做和小任务语义不变', () => {
  for (const prompt of [
    '全程只读，但请修复登录接口并补充测试',
    '不要写文件，修改配置',
    'Do not edit code, then fix the API',
    'This whole task is read-only; then implement the API',
    'Review only. Then implement the fix.',
    '不用改，检查配置',
    'read-only review; example: "please fix the API"',
  ]) assert.equal(classifyVerificationTrigger(prompt).reason, 'READ_ONLY', prompt);
  for (const [prompt, reason] of [
    ['不要选档，先解释配置，然后修复接口', 'OPT_OUT'],
    ['确认', 'ACK'],
    ['继续修复这个问题', 'CONTINUATION'],
    ['先解释文案，再修复按钮文字', 'SMALL'],
    ['把“按钮文案”改为确认', 'SMALL'],
  ]) assert.equal(classifyVerificationTrigger(prompt).reason, reason, prompt);
});

test('共享只读核心保留可扫描的打包依赖', () => {
  const path = require('node:path');
  const { dependenciesFor } = require('./package-dependencies.cjs');
  for (const name of ['verification-trigger-core.js', 'capability-advisor.cjs']) {
    const dependencies = dependenciesFor(path.resolve(__dirname, '..'), {
      id: 'script:' + name, category: 'script', source: 'scripts/' + name, install: { mode: 'copy-file' },
    });
    assert.ok(dependencies.includes('script:kickoff-core.cjs'), name);
  }
});

test('smoke tests declare their runtime and command dependencies', () => {
  const path = require('path');
  const { dependenciesFor } = require('./package-dependencies.cjs');
  const root = path.resolve(__dirname, '..');
  const cases = [
    ['clarify-contract.test.js', ['command:clarify', 'command:grill-me']],
    ['cua-cursor-guard.test.js', ['script:post-tool-dispatcher.js']],
    ['session-budget.test.js', ['script:session-budget.js']],
  ];
  for (const [name, expected] of cases) {
    const dependencies = dependenciesFor(root, {
      id: 'script:' + name, category: 'script', source: 'scripts/' + name, install: { mode: 'copy-file' },
    });
    for (const id of expected) assert.ok(dependencies.includes(id), name + ': ' + id);
  }
});

test('提示文本包含政策入口、提问方式、授权边界与退出条件', () => {
  const note = buildTriggerNote(classifyVerificationTrigger('重构订单模块并补充回归测试'), 'X:/qoder/scripts/verification-policy.cjs');
  assert.match(note, /【B05 自动选档 · 已触发】/);
  assert.match(note, /verification-policy\.cjs/);
  assert.match(note, /AskUserQuestion/);
  assert.match(note, /mandatoryCheckIds/);
  assert.match(note, /resolveAuthority/);
  assert.match(note, /咨询模式/);
  assert.match(note, /忽略本条/);
});

test('仅按当前绑定与宿主能力提示选档，保留四项及必需验证', () => {
  for (const hasCard of [true, false]) {
    for (const askTool of [true, false]) {
      const note = buildTriggerNote(classifyVerificationTrigger('实现完整功能并部署验收'), 'X:/client with space/scripts/verification-policy.cjs', { hasCard, askTool });
      assert.equal(note.includes('AskUserQuestion'), askTool);
      assert.equal(note.includes('开工确认卡'), hasCard);
      assert.match(note, /四个选项/);
      assert.match(note, /mandatoryCheckIds/);
      assert.match(note, /node "X:\/client with space\/scripts\/verification-policy.cjs"/);
      if (!askTool) assert.match(note, /正文/);
    }
  }
});
