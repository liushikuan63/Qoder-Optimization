'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { LOG_FILE, readUsage, aggregate } = require('../scripts/skill-usage.cjs');

const combinations = [
  ['写 Java 后端、对接口、查数据库', ['qo-java', 'qo-api', 'qo-data']],
  ['做页面，检查布局和交互', ['qo-frontend', 'qo-design', 'qo-acceptance']],
  ['写 Python、处理数据和表格', ['qo-python', 'qo-data', 'qo-office']],
  ['排查线上问题、部署和验收', ['qo-troubleshooting', 'qo-devops', 'qo-readiness']],
  ['梳理需求、写代码和测试', ['qo-planning', 'qo-engineering', 'qo-testing']],
];

function recommend(plugins, client, now = Date.now()) {
  const { entries } = readUsage(path.join(client, LOG_FILE));
  const usage = aggregate(entries, now);
  const ranked = [];
  for (const plugin of plugins) {
    const hits = [...plugin.skills, ...(plugin.optionalSkills || [])]
      .map(skill => ({ skill, count: usage.get(skill)?.d90 || 0 }))
      .filter(hit => hit.count).sort((a, b) => b.count - a.count);
    if (hits.length) ranked.push({ name: plugin.name, top: hits[0], count: hits.reduce((n, hit) => n + hit.count, 0) });
  }
  return ranked.sort((a, b) => b.count - a.count).slice(0, 3);
}

async function choosePlugins(rl, plan, log = console.log) {
  const { plugins } = JSON.parse(fs.readFileSync(path.join(plan.root, 'plugins/domains.json'), 'utf8'));
  const names = new Set(plugins.map(plugin => plugin.name));
  const current = plan.handoff.providers.map(row => row.id.split('@')[0]);
  log('目标客户端 ' + plan.client + '。安装用户插件需要 qodercli。');
  const returning = plan.hasPluginChoice || current.length > 0;
  let suggested = [];
  if (returning) {
    log('沿用上次选择中仍启用的插件和当前已接续插件：' + (current.join(', ') || '暂无插件'));
  } else {
    try {
      suggested = recommend(plugins, plan.client);
    } catch {
      log('无法读取本机技能使用记录，可以直接按工作内容选。');
    }
    if (suggested.length) {
      log('按这个客户端近 90 天的技能使用记录，建议先装这些插件：');
      for (const { name, count, top } of suggested) {
        log('  ' + name + '  共 ' + count + ' 次，最常用 ' + top.skill + '（' + top.count + ' 次）');
      }
    } else log('近 90 天缺少可用记录。你平时最常做哪些事？');
  }
  for (const [i, [title, group]] of combinations.entries()) log('  ' + (i + 1) + '  ' + title + '  ' + group.join(', '));
  log('可填场景编号或插件名，多项用逗号分隔。list 列出插件，all 选全部，none 不新增。');
  const defaults = suggested.map(row => row.name);
  const prompt = returning ? '回车沿用，或输入要补充的插件和场景：' :
    '回车' + (defaults.length ? '采用推荐，也可输入其他选择，+ 表示在推荐上追加' : '暂不新增，或输入你的选择') + '：';
  for (;;) {
    const value = (await rl.question(prompt)).trim().toLowerCase();
    if (!value) return defaults.join(',') || 'none';
    if (value === 'all' || value === 'none') return value;
    if (value === 'list') {
      for (const plugin of plugins) log('  ' + plugin.name + '  ' + plugin.description.split(' · ')[0]);
      continue;
    }
    const selected = new Set(value.startsWith('+') ? defaults : []);
    const parts = value.replace(/^\+/, '').trim().split(/[，,\s]+/);
    const unknown = [];
    for (const part of parts) {
      const group = /^[1-9]$/.test(part) && combinations[Number(part) - 1];
      if (group) for (const name of group[1]) selected.add(name);
      else if (names.has(part)) selected.add(part);
      else unknown.push(part);
    }
    if (!unknown.length) return [...selected].join(',');
    log('请核对选项 ' + unknown.join(', ') + '，输入 list 可查看插件名。');
  }
}

module.exports = { recommend, choosePlugins };
