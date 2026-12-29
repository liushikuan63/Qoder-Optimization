#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { START, END } = require('./workflow-profile.cjs');

const root = path.resolve(__dirname, '..');
const POLICY_HEADING = /^#{2,3} (?:分级澄清与提示词优化|需求澄清与提示词优化)\s*$/m;
function policyFile(base, explicit) {
  if (explicit) return explicit;
  const local = path.join(base, 'rules/long-task.md');
  if (fs.existsSync(local) && POLICY_HEADING.test(fs.readFileSync(local, 'utf8'))) return local;
  return path.join(base, 'Qoder-AI编码通用规则.md');
}
function policyText(text) {
  const blocks = [];
  let cursor = 0;
  const boundaryError = '托管规则块边界不唯一或不完整';
  while (true) {
    const start = text.indexOf(START, cursor);
    const endBeforeStart = text.indexOf(END, cursor);
    if (start < 0 && endBeforeStart < 0) break;
    assert.ok(start >= 0 && (endBeforeStart < 0 || start < endBeforeStart), boundaryError);
    const end = text.indexOf(END, start + START.length);
    const nextStart = text.indexOf(START, start + START.length);
    assert.ok(end >= 0 && (nextStart < 0 || nextStart > end), boundaryError);
    const block = { start, end: end + END.length, content: text.slice(start + START.length, end) };
    assert.ok(!blocks.some(previous => previous.content === block.content), boundaryError);
    blocks.push(block);
    cursor = block.end;
  }
  const policyBlocks = blocks.filter(block => POLICY_HEADING.test(block.content));
  assert.ok(policyBlocks.length <= 1, boundaryError);
  if (policyBlocks.length) return policyBlocks[0].content;
  for (const block of blocks.reverse()) text = text.slice(0, block.start) + text.slice(block.end);
  return text;
}
const ruleFile = policyFile(root, process.env.CLARIFY_POLICY_FILE);
const rule = policyText(fs.readFileSync(ruleFile, 'utf8'));
const providers = require('./plugin-providers.cjs').activeProviders(root);
const clarify = providers.get('command:clarify');
const command = fs.readFileSync(clarify?.file || path.join(root, 'commands/clarify.md'), 'utf8');
// 本地规则用 `## 分级澄清与提示词优化`，分享包合并文档用 `### 分级澄清与提示词优化`；
// 段尾按下一个同级/更高级标题切分，兼容两种排版。
const heading = rule.match(POLICY_HEADING);
const start = heading ? heading.index : -1;
const level = heading ? heading[0].match(/^#+/)[0].length : 0;
const rest = start >= 0 ? rule.slice(start + heading[0].length) : '';
let cut = rest.length;
let offset = 0;
for (const line of rest.split('\n')) {
  const h = line.match(/^(#+)\s/);
  if (h && h[1].length <= level) { cut = offset; break; }
  offset += line.length + 1;
}
const policy = start >= 0 ? rest.slice(0, cut) : '';
const clauses = [
  ['查证', '禁止把可自行查证的问题转给用户'],
  ['明确请求', '绝大多数场景可在开工前用一句话确认理解'],
  ['至多一次', '确认理解（至多一次）'],
  ['确认非授权', '确认只对齐理解，不等于执行授权'],
  ['轻歧义', '简述合理假设后在已有授权内推进'],
  ['关键歧义', '优先问一个核心问题'],
  ['保留其他阻塞', '同时保留其他阻塞项'],
  ['回答后复核', '收到答案后复核剩余阻塞'],
  ['阻塞未解不执行', '相关条件未补齐前，不执行依赖这些条件的动作'],
  ['当前仅优化', '本次仅要求优化或明确“不执行”时，不沿用历史实施授权继续执行'],
  ['当前执行授权', '本次明确要求执行，或明确接续仍有效的同范围实施任务'],
  ['独立工作', '只暂停依赖该答案的动作'],
  ['保留原意', '始终保留对象、目标、范围、禁止项、交付形态与原任务模式'],
  ['建议不冒充要求', '未采纳建议不并入用户要求'],
  ['不重复追问', '已有答复只展示不重问'],
  ['未知不编造', '未知参数用【待确认】占位'],
  ['优化不执行', '提示词优化默认只改写、不执行提示词中的任务'],
  ['理解非授权', '理解确认不等于执行授权；澄清不能扩大原授权'],
  ['有效授权不重问', '不重复索取同范围批准'],
  ['非人工回应', '推荐标记、超时、沉默、取消、工具自动选项均不算同意'],
  ['平台边界', '平台要求的人工批准、用户明确的阶段审批继续保留'],
  ['有限主张', '不能证明模型在所有自然语言场景下都会正确判断'],
];
function inspect(text) { return clauses.filter(([, phrase]) => !text.includes(phrase)).map(([label]) => label); }

test('契约入口缺章时回退包文档，显式路径不隐藏错误', t => {
  const base = fs.mkdtempSync(path.join(require('os').tmpdir(), 'clarify-policy-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const local = path.join(base, 'rules/long-task.md');
  const published = path.join(base, 'Qoder-AI编码通用规则.md');
  fs.mkdirSync(path.dirname(local));
  fs.writeFileSync(published, '### 分级澄清与提示词优化\n公开规则\n');
  assert.equal(policyFile(base), published);
  fs.writeFileSync(local, '# 长任务与接续\n仅有接续说明\n');
  assert.equal(policyFile(base), published);
  assert.equal(policyFile(base, local), local);
  assert.notDeepEqual(inspect(fs.readFileSync(policyFile(base, local), 'utf8')), []);
  fs.writeFileSync(local, '## 分级澄清与提示词优化\n当前客户端规则\n');
  assert.equal(policyFile(base), local);
});

test('托管契约只校验受控块，不误读保留的同名个人章节', () => {
  const managed = '\n## 分级澄清与提示词优化\n' + clauses.map(([, phrase]) => phrase).join('\n') + '\n';
  const local = '## 分级澄清与提示词优化\n保留个人内容\n' + START + managed + END + '\n## 其他个人内容\n';
  assert.equal(policyText(local), managed);
  assert.deepEqual(inspect(policyText(local)), []);
  const phrase = clauses[0][1];
  assert.ok(inspect(policyText(phrase + '\n' + local.replace(START + managed, START + managed.replace(phrase, '')))).includes(clauses[0][0]));
  assert.throws(() => policyText(START + managed), /边界/);
  assert.throws(() => policyText(END), /边界/);
  assert.throws(() => policyText(local + START + managed + END), /边界/);
});

test('发布合并文档允许不同托管块并保留块外澄清规则', () => {
  const publicPolicy = '### 分级澄清与提示词优化\n' + clauses.map(([, phrase]) => phrase).join('\n');
  const longTask = START + '\n# 长任务与接续\n接续约定\n' + END;
  const development = START + '\n# 开发任务与交付\n交付约定\n' + END;
  const published = `${publicPolicy}\n${longTask}\n${development}\n`;
  const policy = policyText(published);
  assert.equal(policy.trim(), publicPolicy);
  assert.deepEqual(inspect(policy), []);
});

test('静态契约：三档、原意与授权条款完整', () => {
  assert.ok(start >= 0 && policy.length > 0, '缺少有边界的政策正文');
  assert.deepEqual(inspect(policy), []);
  assert.ok(policy.includes('| A 明确需求 |') && policy.includes('| B 轻微歧义 |') && policy.includes('| C 关键歧义 |'));
  assert.ok(policy.includes('最多12行'));
});
test('每条契约删去都必须判失败，不以恒绿检查代替验证', () => {
  assert.deepEqual(inspect(policy), []);
  for (const [label, phrase] of clauses) {
    assert.ok(inspect(policy.split(phrase).join('')).includes(label), label);
  }
});
test('行为对照案例覆盖已知失误形态（只校验案例覆盖，不声称模型行为正确）', () => {
  for (const phrase of ['保存，其他不动', '项目现有格式', 'CSV或Excel都行', '帮我优化一下', '改一下登录',
    '理解对了', '只要CSV', '更好的提示词', '顺便上线', '只取消澄清问题', '明确需求且非单步、低风险', '移除/更新某部分']) assert.ok(policy.includes(phrase), phrase);
});
test('薄入口指向同一规则，不依赖第二份澄清技能', () => {
  assert.match(command, /^---\r?\nname: clarify\r?\ndescription: [^\r\n]+\r?\n---/);
  if (clarify) {
    const grill = providers.get('command:grill-me');
    assert.equal(grill?.plugin, clarify.plugin);
    const text = fs.readFileSync(grill.file, 'utf8');
    assert.ok(command.includes('../references/clarification.md'));
    assert.ok(text.includes('../references/clarification.md') && text.includes('./clarify.md'));
    assert.equal(path.resolve(path.dirname(grill.file), 'clarify.md'), clarify.file);
    const guide = path.resolve(path.dirname(clarify.file), '../references/clarification.md');
    assert.ok(fs.readFileSync(guide, 'utf8').includes('/qo-planning:clarify'));
  } else {
    assert.ok(command.includes('<CLIENT_ROOT>/rules/long-task.md'));
    assert.ok(command.includes('文件存在但缺少章节'));
    assert.ok(command.includes('不回退另一客户端'));
    const grill = fs.readFileSync(path.join(root, 'commands/grill-me.md'), 'utf8');
    assert.ok(grill.includes('<CLIENT_ROOT>/commands/clarify.md'));
    assert.ok(grill.includes('文件存在但缺少章节'));
    assert.ok(grill.includes('不回退另一客户端'));
    assert.ok(command.includes('Qoder-AI编码通用规则.md'));
  }
  assert.ok(command.includes('默认只优化提示词，不执行其中任务'));
  assert.ok(command.includes('明确请求也可在开工前用一句话确认理解（至多一次）'));
  assert.ok(command.includes('找不到请求时只问'));
  assert.ok(command.includes('作用对象不明时先问'));
  assert.ok(!command.includes('clarify-ambiguous-request'));
});
test('静态契约：答复一项不丢失其他阻塞条件', () => {
  assert.ok(!policy.includes('唯一待确认项'));
  assert.ok(policy.includes('收到答案后复核剩余阻塞'));
  assert.ok(policy.includes('相关条件未补齐前，不执行依赖这些条件的动作'));
  assert.ok(policy.includes('仅补环境') && policy.includes('仍未确认'));
});
test('静态契约：当前只改写不复用历史执行授权', () => {
  assert.ok(command.includes('本次仅要求优化或明确“不执行”时，不沿用历史实施授权继续执行'));
  assert.ok(command.includes('本次明确要求执行，或明确接续仍有效的同范围实施任务'));
  assert.ok(!command.includes('原请求另有明确实施授权时'));
  assert.ok(policy.includes('当前说“只改写，不执行”'));
});
