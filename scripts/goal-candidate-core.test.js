'use strict';

const { classifyGoalCandidate, goalCandidateNote } = require('./goal-candidate-core.js');

let failures = 0;
function check(label, ok) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures++;
}

const longTask = '开始代码实现，完成前后端联调，部署线上验证通过后提交SVN';
const candidate = classifyGoalCandidate(longTask);
check('多阶段实现+联调+部署+提交命中候选', candidate.candidate && candidate.matchedStages.length === 4);
const note = goalCandidateNote(longTask);
check('候选提醒要求AskUserQuestion确认Goal', note.includes('AskUserQuestion') && note.includes('创建目标并持续推进'));
check('候选提醒主动询问Vibecoding文档', note.includes('Vibecoding 四层文档') && note.includes('创建或更新'));
for (const prompt of [longTask, '请设为 Goal 模式并持续推进']) {
  const text = goalCandidateNote(prompt, { askTool: false });
  check('无弹窗时正文保留文档选择及目标授权边界 ' + prompt, text.includes('正文') && text.includes('CreateGoal')
    && text.includes('Vibecoding 四层文档') && !/弹窗|AskUserQuestion/.test(text));
}

const explicit = classifyGoalCandidate('请设为Goal模式并持续推进到完成');
check('显式Goal请求直接识别授权', explicit.candidate && explicit.explicitGoal);
check('显式Goal仍检查Vibecoding文档', goalCandidateNote('请设为Goal模式并持续推进到完成').includes('Vibecoding'));
check('祈使式开启目标模式 → 显式授权', classifyGoalCandidate('开启目标模式，把这个重构做完').explicitGoal);
check('提问“是否开启目标模式” → 不算显式授权', !classifyGoalCandidate('现在还会自动根据任务询问是否开启目标模式吗').explicitGoal);
check('元提及“目标模式是什么” → 不算显式授权', !classifyGoalCandidate('目标模式是什么').explicitGoal);
check('否定“不要开启目标模式” → 不算显式授权', !classifyGoalCandidate('不要开启目标模式，直接做').explicitGoal);
check('关闭目标模式 → 不算显式授权', !classifyGoalCandidate('关闭目标模式').explicitGoal);
const stageOnly = classifyGoalCandidate('部署测试通过 + 提交 + 推送 +发布');
check('多阶段任务仍命中候选且不算显式授权', stageOnly.candidate && !stageOnly.explicitGoal);
check('多阶段候选仍要求弹窗确认两项', (() => {
  const n = goalCandidateNote('部署测试通过 + 提交 + 推送 +发布');
  return n.includes('需弹窗确认') && n.includes('AskUserQuestion') && n.includes('创建目标并持续推进') && n.includes('Vibecoding 四层文档') && !n.includes('已获显式授权');
})());

const reviewDoc = '审查项目，列缺陷项修复方案，形成vibecoding文档';
const reviewDocResult = classifyGoalCandidate(reviewDoc);
check('审查项目+成文 → 命中长任务候选', reviewDocResult.candidate && reviewDocResult.matchedStages.includes('review') && reviewDocResult.matchedStages.includes('document'));
check('审查+成文候选仍要求弹窗确认', (() => {
  const n = goalCandidateNote(reviewDoc);
  return n.includes('需弹窗确认') && n.includes('审查+成文') && !n.includes('已获显式授权');
})());
check('多版本审查+成文 → 命中长任务候选', classifyGoalCandidate('审查项目，列缺陷项修复方案，完整版/lite git/lite svn版本分别形成vibecoding文档').candidate);
check('全项目分析+优化建议 → 命中长任务候选', classifyGoalCandidate('分析介绍一下本项目，并告诉我是否有可完善优化的地方').candidate);
check('窄范围审查+方案不命中', !classifyGoalCandidate('审查这个按钮文案并给修复方案').candidate);
check('窄范围分析+建议不命中', !classifyGoalCandidate('分析这个函数并给建议').candidate);
check('只读审查+文档不命中', !classifyGoalCandidate('只读审查项目并形成文档，不要修改文件').candidate);

check('单点小修复不命中', !classifyGoalCandidate('修复一个按钮文案并提交').candidate);
check('纯只读审阅不命中', !classifyGoalCandidate('只读审查这个方案并给建议，不要修改文件').candidate);
check('普通实现但无部署交付边界不命中', !classifyGoalCandidate('实现一个本地解析函数并测试').candidate);
check('目录任务包文字本身不命中', !classifyGoalCandidate('看看目录里的vibecoding任务包').candidate);
check('阈值变异后原候选翻转', !classifyGoalCandidate(longTask, { minStages: 5 }).candidate);

console.log(failures ? `\n${failures} 项失败` : '\nALL PASS');
process.exit(failures ? 1 : 0);
