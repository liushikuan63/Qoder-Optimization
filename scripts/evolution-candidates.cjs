#!/usr/bin/env node
'use strict';
// 自进化证据晋升候选扫描（2026-11-02；2026-11-12 增第四源 inbox）：只读汇总四源，输出四类候选报告。
// 四源＝memory/feedback、stop-gate 违规台账、evolution/records、evolution/inbox.jsonl（Stop hook 采集）。
// 不写规则 / 技能 / hook / 数据库；报告是候选入口，不是晋升授权。
// 用法：
//   node evolution-candidates.cjs [--days 30] [--json] [--write] [--out <dir>]
// 退出码：0 正常（含无候选）；2 参数或输出目录错误。

const fs = require('fs');
const path = require('path');
const { clientRoot } = require('./client-root.js');

const KIND_ORDER = {
  'promote-global': 0,
  'promote-local': 1,
  observe: 2,
  rejected: 3,
  covered: 4,
};
const KIND_LABEL = {
  'promote-global': '建议全局晋升',
  'promote-local': '建议局部沉淀',
  observe: '证据不足 / 观察',
  rejected: '已拒绝',
  covered: '已有载体覆盖',
};
const STOPWORDS = new Set([
  '用户', '要求', '必须', '不要', '可以', '已经', '通过', '进行', '出现', '问题', '这个', '那个',
  '以及', '或者', '如果', '因为', '所以', '需要', '应该', '没有', '不能', '一个', '使用', '时候',
  '之后', '之前', '现在', '仍然', '还是', '就是', '只是', '不是', '可能', '默认', '内容', '行为',
  '场景', '情况', '方式', '结果', '证据',
]);
const SPLIT_WORDS = /(?:必须|需要|不要|不能|应该|可以|已经|通过|出现|使用|进行|以及|或者|如果|因为|所以)/g;

function parseArgs(argv) {
  const options = { days: 30, json: false, write: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--days') {
      const raw = argv[++i];
      if (!raw || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0) return { error: '--days 需要安全范围内的正整数' };
      options.days = Number(raw);
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--write') {
      options.write = true;
    } else if (arg === '--out') {
      const raw = argv[++i];
      if (!raw || !raw.trim() || raw.startsWith('-')) return { error: '--out 需要目录' };
      options.out = path.resolve(raw);
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      return { error: '未知参数：' + arg };
    }
  }
  return { options };
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function parseFrontmatter(text) {
  if (!text || !text.startsWith('---')) return { meta: {}, body: text || '' };
  const end = text.indexOf('\n---', 3);
  if (end < 0) return { meta: {}, body: text };
  const raw = text.slice(3, end).replace(/^\r?\n/, '');
  const meta = {};
  let section = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const nested = /^\s+([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (nested && section) {
      meta[section] = meta[section] || {};
      meta[section][nested[1]] = nested[2].replace(/^["']|["']$/g, '');
      continue;
    }
    const top = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (top) {
      section = top[1];
      meta[section] = top[2].replace(/^["']|["']$/g, '');
    }
  }
  return { meta, body: text.slice(end + 4) };
}

function scanFeedback(root) {
  const dir = path.join(root, 'memory');
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md');
  } catch {
    return { status: 'missing', count: 0, items: [] };
  }
  const items = [];
  for (const file of files) {
    const text = readText(path.join(dir, file));
    if (!text) continue;
    const { meta, body } = parseFrontmatter(text);
    const type = (meta.metadata && meta.metadata.type) || meta.type || '';
    if (type !== 'feedback') continue;
    items.push({
      file,
      name: meta.name || file.replace(/\.md$/, ''),
      description: meta.description || '',
      body,
    });
  }
  return { status: 'ok', count: items.length, items };
}

function extractKeywords(item) {
  const out = new Set();
  const name = String(item.name || '').replace(/^feedback[-_]/, '');
  for (const word of name.split(/[-_\s]+/)) {
    if (/^[A-Za-z][A-Za-z0-9]{2,}$/.test(word)) out.add(word.toLowerCase());
  }
  const desc = String(item.description || '');
  for (const word of desc.match(/[A-Za-z][A-Za-z0-9_-]{3,}/g) || []) out.add(word.toLowerCase());
  const parts = desc.split(/[，。；：、！？,.;:!?（）()\s/]+/).map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    for (const piece of part.split(SPLIT_WORDS)) {
      const trimmed = piece.trim();
      if (/^[\u4e00-\u9fa5]{2,20}$/.test(trimmed) && !STOPWORDS.has(trimmed)) out.add(trimmed);
    }
  }
  return [...out].slice(0, 16);
}

function loadCarrierText(root) {
  const chunks = [];
  const files = [];
  const push = (file, limit) => {
    const text = readText(file);
    if (!text) return;
    files.push(file);
    chunks.push(limit ? text.split(/\r?\n/).slice(0, limit).join('\n') : text);
  };
  push(path.join(root, 'AGENTS.md'));
  try {
    for (const file of fs.readdirSync(path.join(root, 'rules')).filter((f) => f.endsWith('.md'))) {
      push(path.join(root, 'rules', file));
    }
  } catch {}
  for (const tier of ['skills', 'skills-library']) {
    try {
      for (const name of fs.readdirSync(path.join(root, tier))) {
        push(path.join(root, tier, name, 'SKILL.md'), 200);
      }
    } catch {}
  }
  return { text: chunks.join('\n').toLowerCase(), files };
}

function countSessions(text) {
  const ids = new Set((String(text).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || []).map((s) => s.toLowerCase()));
  return ids.size;
}

function suggestCarrier(name, description) {
  const text = (String(name).replace(/^feedback[-_]/, '') + ' ' + description).toLowerCase();
  if (/记忆|memory|记忆条目|索引更新/.test(text)) return 'self-evolution / memory-link-and-credential-audit 技能';
  if (/回复|语言|中文|风格|语气|输出格式|reply|language|style/.test(text)) return 'AGENTS.md（个人偏好）';
  if (/hook|门禁|拦截|guard|gate/.test(text)) return 'hook（确定性纪律）';
  if (/(?:数据库|\bsql\b|\bdb\b|mysql|postgres|redis|mongodb|瀚高|慢查询)/.test(text)) return 'rules/databases.md 或领域技能';
  if (/部署|发布|推送|deploy|release/.test(text)) return '技能或交付规则';
  return '技能（按需库）或项目规则';
}

function classifyFeedback(item, carrierText) {
  const keywords = extractKeywords(item);
  const hits = keywords.filter((k) => carrierText.includes(k));
  const coverage = keywords.length ? hits.length / keywords.length : 0;
  const sessions = countSessions(item.body);
  const reasons = [];
  let kind;
  if (!item.description && String(item.body).trim().length < 20) {
    kind = 'observe';
    reasons.push('描述与正文都过短，证据不足');
  } else if (coverage >= 0.5) {
    kind = 'covered';
    reasons.push(`关键词覆盖 ${Math.round(coverage * 100)}%（${hits.length}/${keywords.length}）`);
  } else if (coverage >= 0.2) {
    kind = 'promote-local';
    reasons.push(`已有部分覆盖 ${Math.round(coverage * 100)}%，建议并入既有载体`);
  } else {
    kind = 'promote-local';
    reasons.push(`未覆盖；正文 ${sessions} 个会话标识仅供定位，不能证明独立任务与来源，先核对最窄局部载体`);
  }
  return {
    id: 'feedback:' + item.file,
    source: 'feedback',
    title: item.name,
    kind,
    score: Number(coverage.toFixed(3)),
    evidence: {
      file: item.file,
      description: String(item.description || '').slice(0, 160),
      keywords: keywords.length,
      matched: hits.length,
      coverage: Number(coverage.toFixed(3)),
      sessions,
    },
    suggested_carrier: suggestCarrier(item.name, item.description),
    reasons,
  };
}

function scanViolations(root, days, warnings) {
  const file = path.join(root, 'tmp', 'stop-gate', 'violations.log');
  const text = readText(file);
  if (text === null) {
    warnings.push('violations.log 缺失，违规源跳过');
    return { status: 'missing', lines: 0, items: [] };
  }
  const now = Date.now();
  const since = now - days * 86400000;
  const groups = new Map();
  let lines = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    lines++;
    const parts = line.split('|');
    if (parts.length < 2) continue;
    const at = Date.parse(parts[0]);
    if (!Number.isFinite(at) || at < since || at > now) continue;
    const rawRule = parts[1];
    if (rawRule === 'SECOND-STOP') continue;
    const suppressed = /-SUPPRESSED$/.test(rawRule);
    const rule = rawRule.replace(/-SUPPRESSED$/, '');
    const session = (parts[2] || '').replace(/^sess=/, '') || 'unknown';
    const group = groups.get(rule) || { rule, count: 0, suppressed: 0, sessions: new Set(), lastAt: 0 };
    group.count++;
    if (suppressed) group.suppressed++;
    group.sessions.add(session);
    group.lastAt = Math.max(group.lastAt, at);
    groups.set(rule, group);
  }
  const items = [...groups.values()].map((group) => {
    // 违规台账没有 task_id；重复拦截与跨会话不等于三个独立任务。
    const kind = 'observe';
    return {
      id: 'violation:' + group.rule,
      source: 'violation',
      title: group.rule,
      kind,
      score: group.count,
      evidence: {
        count: group.count,
        sessions: group.sessions.size,
        suppressed: group.suppressed,
        lastAt: group.lastAt ? new Date(group.lastAt).toISOString() : null,
      },
      suggested_carrier: 'hook / 规则（先核对是否该机制化）',
      reasons: [
        group.count >= 3 && group.sessions.size >= 2
          ? `近 ${days} 天命中 ${group.count} 次、${group.sessions.size} 个会话；缺少独立任务与范围证据，核对后补规范 records`
          : `近 ${days} 天命中 ${group.count} 次，继续观察`,
      ],
    };
  });
  return { status: 'ok', lines, items };
}

function scanRecords(root, days, warnings) {
  const dir = path.join(root, 'evolution', 'records');
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    warnings.push('evolution/records 缺失，记录源跳过');
    return { status: 'missing', count: 0, items: [] };
  }
  const now = Date.now();
  const since = now - days * 86400000;
  const groups = new Map();
  let count = 0;
  let invalid = 0;
  for (const file of files) {
    const text = readText(path.join(dir, file));
    if (!text) continue;
    let data;
    try { data = JSON.parse(text); } catch { invalid++; continue; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) { invalid++; continue; }
    const at = Date.parse(data.created_at || data.at || '');
    if (!Number.isFinite(at) || at > now) { invalid++; continue; }
    if (at < since) continue;
    const topic = data.topic || data.summary || file;
    if (typeof topic !== 'string' || !topic.trim()) { invalid++; continue; }
    const scope = typeof data.scope === 'string' ? data.scope : '';
    const key = JSON.stringify([topic, scope]);
    const group = groups.get(key) || {
      topic, scope, types: {}, tasks: new Set(), sessions: new Set(), firstByTask: new Map(),
      explicit: false, verified: 0, records: 0, trials: 0,
    };
    group.records++;
    group.types[data.type || 'observation'] = (group.types[data.type || 'observation'] || 0) + 1;
    const evidence = data.evidence && typeof data.evidence === 'object' && !Array.isArray(data.evidence) ? data.evidence : {};
    const task = typeof evidence.task_id === 'string' ? evidence.task_id.trim() : '';
    const session = typeof evidence.session_id === 'string' ? evidence.session_id.trim() : '';
    if (task) group.tasks.add(task);
    if (session) group.sessions.add(session);
    const trusted = evidence.source === 'user' || (evidence.source === 'local-validation' && data.verified === true);
    if (Object.hasOwn(data, 'trial')) {
      // A verified experiment may document a regression. It does not attest adoption.
      group.trials++;
    } else if (scope && task && trusted && ['observation', 'correction', 'preference'].includes(data.type)) {
      const first = group.firstByTask.get(task);
      if (!data.duplicate_of && (!first || at < first.at)) group.firstByTask.set(task, { at, session });
      if (data.type === 'preference' && data.explicit === true && evidence.source === 'user') group.explicit = true;
      if (data.verified === true) group.verified++;
    }
    groups.set(key, group);
    count++;
  }
  const items = [...groups.values()].map((group) => {
    let kind;
    const reasons = [];
    const tasks = group.firstByTask.size;
    const sessions = new Set([...group.firstByTask.values()].map(first => first.session).filter(Boolean)).size;
    if ((group.types.rejection || 0) > 0) {
      kind = 'rejected';
      reasons.push('存在 rejection 记录，不进入晋升候选');
    } else if (group.trials) {
      kind = 'observe';
      reasons.push('有同题对照记录，先核对适用范围、回归与撤回，再用 compare 复验');
    } else if (group.verified > 0) {
      kind = 'covered';
      reasons.push(`已有 ${group.verified} 条 verified 记录`);
    } else if (group.explicit || (tasks >= 3 && sessions >= 2)) {
      kind = group.scope === 'global' ? 'promote-global' : 'promote-local';
      reasons.push(group.explicit ? '用户明确的长期偏好，仍按原范围与当前授权处理' : `合格独立任务 ${tasks} 个、${sessions} 个会话，达到候选门槛`);
    } else {
      kind = 'observe';
      reasons.push(`合格独立任务 ${tasks} 个、${sessions} 个会话，继续观察`);
    }
    return {
      id: 'record:' + group.topic + (group.scope === 'global' ? '' : ':' + require('crypto').createHash('sha256').update(group.scope).digest('hex').slice(0, 12)),
      source: 'record',
      title: group.topic,
      kind,
      score: group.records,
      evidence: {
        records: group.records,
        types: group.types,
        tasks: group.tasks.size,
        sessions: group.sessions.size,
        verified: group.verified,
        trials: group.trials,
      },
      suggested_carrier: '按 self-evolution 证据门槛选择最窄载体',
      reasons,
    };
  });
  if (invalid) warnings.push(`忽略 ${invalid} 条无效 records（结构、主题或时间窗口无效）`);
  return { status: 'ok', count, items };
}

// —— 第四源：Stop hook 采集的候选 inbox（2026-11-12）。
// 采集层只记事实，晋升判断在这里：跨会话/跨项目才建议全局，其余先落最窄局部载体。
// task 以工作目录名为代理，不等于独立任务；报告只是候选入口，采纳仍需当轮授权与证据核对。
const CARRIER_LABEL = {
  memory: '记忆条目',
  rules: 'rules/ 领域规则',
  agents: 'AGENTS.md（个人偏好）',
  skill: '技能（按需库）',
  hook: 'hook（确定性纪律）',
  mcp: 'MCP 连接（先核实已有能力）',
  script: '脚本（确定性校验）',
};

function inboxFiles(root) {
  const dir = path.join(root, 'evolution');
  let names;
  try { names = fs.readdirSync(dir); } catch { return null; }
  return names.filter((n) => n === 'inbox.jsonl' || /^inbox\.archive-\d{8}T\d{6}Z?\.jsonl$/.test(n))
    .map((n) => path.join(dir, n)).sort();
}

function scanInbox(root, days, warnings, carrierText) {
  const files = inboxFiles(root);
  if (files === null) {
    warnings.push('evolution/inbox.jsonl 缺失，采集源跳过（核对 Stop 接线与 evolution-capture 心跳）');
    return { status: 'missing', records: 0, items: [] };
  }
  const signal = require('./evolution-signal-core.js');
  const { redact } = require('./parallel-context-redact.cjs');
  const now = Date.now();
  const since = now - days * 86400000;
  const groups = new Map();
  let total = 0;
  let inWindow = 0;
  for (const file of files) {
    const text = readText(file);
    if (text === null) continue;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (!record || !record.topic || !record.kind) continue;
      total++;
      const at = Date.parse(record.at);
      if (!Number.isFinite(at) || at < since || at > now) continue;
      inWindow++;
      const group = groups.get(record.topic) || {
        topic: record.topic, kind: record.kind, family: record.family || 'preference',
        count: 0, sessions: new Set(), tasks: new Set(), occurrences: 0, lastAt: 0, excerpt: '', carriers: record.carriers || [],
      };
      group.count++;
      if (record.session) group.sessions.add(record.session);
      if (record.task) group.tasks.add(record.task);
      group.occurrences = Math.max(group.occurrences, Number(record.evidence && record.evidence.occurrences) || 1);
      if (at > group.lastAt) { group.lastAt = at; group.excerpt = String(record.excerpt || ''); }
      groups.set(record.topic, group);
    }
  }
  const items = [...groups.values()].map((group) => {
    const keywords = extractKeywords({ name: group.topic, description: group.excerpt });
    const hits = keywords.filter((k) => carrierText.includes(k));
    const coverage = keywords.length ? hits.length / keywords.length : 0;
    const sessions = group.sessions.size;
    const tasks = group.tasks.size;
    const reasons = [];
    let kind;
    if (coverage >= 0.5) {
      kind = 'covered';
      reasons.push(`关键词覆盖 ${Math.round(coverage * 100)}%（${hits.length}/${keywords.length}），先核对是否已由现有载体承载`);
    } else if (group.family === 'experience') {
      kind = 'promote-local';
      reasons.push('助手自述的已否证/验证结论属技术经验，按项目或技术栈沉淀；结论本身仍须本轮复验，不能从一个项目推广全机');
    } else if (group.kind === 'capability-gap') {
      kind = sessions >= 2 || tasks >= 2 ? 'promote-local' : 'observe';
      reasons.push(kind === 'promote-local'
        ? `同一能力缺口出现在 ${sessions} 个会话 / ${tasks} 个工作目录；先核实内置能力与已装工具，再决定 MCP / 技能 / 脚本`
        : `仅 ${group.count} 条、${sessions} 个会话，未达"2 个独立任务同一缺口"，继续观察`);
    } else if (group.kind === 'repeated-failure') {
      kind = sessions >= 2 ? 'promote-local' : 'observe';
      reasons.push(kind === 'promote-local'
        ? `跨 ${sessions} 个会话重复失败（单轮最多 ${group.occurrences} 次）；先定位根因，再判断该补技能还是 hook`
        : `同一轮内重复 ${group.occurrences} 次不算独立任务，继续观察`);
    } else if (group.kind === 'explicit-sedimentation') {
      kind = 'promote-local';
      reasons.push('用户明确要求沉淀，一次即可采纳；先落最窄载体并说明作用范围');
    } else {
      kind = sessions >= 2 && tasks >= 2 ? 'promote-global' : 'promote-local';
      reasons.push(kind === 'promote-global'
        ? `跨 ${sessions} 个会话、${tasks} 个工作目录的一致长期要求/纠正，具备全局候选证据`
        : `${group.count} 条 / ${sessions} 个会话 / ${tasks} 个工作目录；未同时跨会话与跨项目，先局部沉淀`);
    }
    reasons.push('task 以工作目录名为代理，不等于独立任务；采纳前核对用户原话、真实任务与反例');
    const carriers = (group.carriers && group.carriers.length ? group.carriers : signal.suggestCarriers(group.kind));
    return {
      id: 'inbox:' + group.topic,
      source: 'inbox',
      title: group.topic,
      kind,
      score: group.count,
      evidence: {
        records: group.count,
        sessions,
        tasks,
        occurrences: group.occurrences,
        signal: group.kind,
        family: group.family,
        keywords: keywords.length,
        matched: hits.length,
        coverage: Number(coverage.toFixed(3)),
        lastAt: group.lastAt ? new Date(group.lastAt).toISOString() : null,
        excerpt: redact(group.excerpt).slice(0, 120),
      },
      suggested_carrier: carriers.map((c) => CARRIER_LABEL[c] || c).join(' → ') + '（先跑 carrier-preflight）',
      reasons,
    };
  });
  return { status: 'ok', records: total, inWindow, items };
}

const LEVER_ORDER = 'skill > script > hook > always-on-rules';
const FORBIDDEN_JSON_KEYS = new Set(['constructor', 'prototype', '__proto__']);

function parseJsonNoDuplicateKeys(text) {
  const value = JSON.parse(text);
  const stack = [];
  for (const [token] of String(text).matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/gu)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (token.endsWith(':')) {
      const name = JSON.parse(token.slice(0, -1));
      if (FORBIDDEN_JSON_KEYS.has(name)) throw new TypeError('forbidden-key');
      const cur = stack[stack.length - 1];
      if (!cur || cur.has(name)) throw new TypeError('duplicate-key');
      cur.add(name);
    }
  }
  return value;
}

function checkNoSymlinkPath(root, relParts) {
  let cur = path.resolve(root);
  const segments = [cur];
  for (const part of relParts) {
    cur = path.join(cur, part);
    segments.push(cur);
  }
  for (const p of segments) {
    try {
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) return { ok: false, symlink: p };
    } catch (e) {
      if (e && e.code !== 'ENOENT') return { ok: false, error: e.code || String(e) };
    }
  }
  return { ok: true };
}

function annotateHarness2(candidate) {
  const ev = candidate.evidence || {};
  const carrier = String(candidate.suggested_carrier || '');
  const title = String(candidate.title || '');
  const desc = String(ev.description || '');
  const signalKind = String(ev.signal || '');
  const isRecordCapGap = candidate.source === 'record' && Boolean(ev.types && (ev.types['capability-gap'] || 0) > 0);

  let dimension = 'DOM';
  if (candidate.source === 'violation') {
    dimension = 'INV';
  } else if (candidate.source === 'inbox') {
    if (['capability-gap', 'repeated-failure', 'repeat-correction', 'discipline-gap'].includes(signalKind)) {
      dimension = 'INV';
    } else if (!['long-term-preference', 'explicit-sedimentation', 'disproven-prescription', 'verified-conclusion'].includes(signalKind)
      && /(?:hook|门禁|拦截|guard|gate|脚本|script)/i.test(carrier)) {
      dimension = 'INV';
    }
  } else if (candidate.source === 'record') {
    if (isRecordCapGap || /(?:hook|门禁|拦截|guard|gate|脚本|script|procedure|workflow|verify|ci-evidence)/i.test(title)) {
      dimension = 'INV';
    }
  } else if (candidate.source === 'feedback') {
    if (/(?:hook|门禁|拦截|guard|gate|脚本|script)/i.test(`${carrier} ${title} ${desc}`)) {
      dimension = 'INV';
    }
  }

  // Cheapest effective lever order: skill > script > hook > always-on-rules.
  let lever = 'skill';
  if (candidate.source === 'violation' || signalKind === 'discipline-gap') {
    lever = 'hook';
  } else if (signalKind === 'repeated-failure') {
    lever = /(?:技能|skill)/i.test(carrier) ? 'skill' : 'hook';
  } else if (signalKind === 'capability-gap' || isRecordCapGap) {
    lever = 'script';
  } else if (/(?:技能|skill)/i.test(carrier)) {
    lever = 'skill';
  } else if (/(?:脚本|script)/i.test(carrier)) {
    lever = 'script';
  } else if (/(?:hook|门禁|拦截|guard|gate)/i.test(carrier)) {
    lever = 'hook';
  } else if (/AGENTS\.md/i.test(carrier) && candidate.kind === 'promote-global') {
    lever = 'always-on-rules';
  }

  return {
    ...candidate,
    dimension,
    leverHint: `${lever} (order: ${LEVER_ORDER})`,
  };
}

function readTailText(filePath, maxBytes = 16384) {
  let fd = null;
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    const size = st.size;
    const start = Math.max(0, size - maxBytes);
    const len = size - start;
    if (len === 0) return { text: '', mtime: st.mtime.toISOString() };
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(len);
    const bytesRead = fs.readSync(fd, buf, 0, len, start);
    return { text: buf.subarray(0, bytesRead).toString('utf8'), mtime: st.mtime.toISOString() };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function inspectCaptureHealth(root, warnings) {
  const { redact } = require('./parallel-context-redact.cjs');
  const controlFile = path.join(root, 'evolution', 'control.json');
  let control;
  const controlLinkCheck = checkNoSymlinkPath(root, ['evolution', 'control.json']);
  if (!controlLinkCheck.ok) {
    control = { status: 'invalid', valid: false, enabled: null, exists: true, error: 'symlink path rejected' };
  } else {
    let st = null;
    try { st = fs.lstatSync(controlFile); } catch (e) { if (e && e.code !== 'ENOENT') st = false; }
    if (st === null) {
      control = { status: 'default-enabled', valid: true, enabled: true, exists: false };
    } else if (st === false || st.isSymbolicLink() || !st.isFile()) {
      control = { status: 'invalid', valid: false, enabled: null, exists: true, error: 'control.json must be a regular file' };
    } else {
      try {
        const raw = fs.readFileSync(controlFile, 'utf8').replace(/^\uFEFF/, '');
        const parsed = parseJsonNoDuplicateKeys(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.enabled !== 'boolean') {
          control = { status: 'invalid', valid: false, enabled: null, exists: true, error: 'enabled must be a JSON boolean' };
        } else {
          control = {
            status: parsed.enabled ? 'enabled' : 'paused',
            valid: true,
            enabled: parsed.enabled,
            exists: true,
          };
        }
      } catch (err) {
        control = {
          status: 'invalid',
          valid: false,
          enabled: null,
          exists: true,
          error: err instanceof TypeError && err.message === 'duplicate-key'
            ? 'duplicate key in control.json'
            : 'invalid JSON in control.json',
        };
      }
    }
  }
  if (!control.valid) {
    warnings.push('evolution/control.json 非法（enabled 必须为唯一 JSON 布尔值且非符号链接），采集与自动写入已停止；请核对后修复，不自动重置');
  }

  const hbFile = path.join(root, 'tmp', 'evolution-capture', 'heartbeat.log');
  let heartbeat;
  const hbLinkCheck = checkNoSymlinkPath(root, ['tmp', 'evolution-capture', 'heartbeat.log']);
  if (!hbLinkCheck.ok) {
    heartbeat = { status: 'invalid', exists: true, lastLine: null, mtime: null, error: 'symlink path rejected' };
  } else {
    let st = null;
    try { st = fs.lstatSync(hbFile); } catch (e) { if (e && e.code !== 'ENOENT') st = false; }
    if (st === null) {
      heartbeat = { status: 'missing', exists: false, lastLine: null, mtime: null };
    } else if (st === false || st.isSymbolicLink() || !st.isFile()) {
      heartbeat = { status: 'invalid', exists: true, lastLine: null, mtime: null };
    } else {
      const tail = readTailText(hbFile);
      if (!tail) {
        heartbeat = { status: 'invalid', exists: true, lastLine: null, mtime: null };
      } else {
        const lines = tail.text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (!lines.length) {
          heartbeat = { status: 'empty', exists: true, lastLine: null, mtime: tail.mtime };
        } else {
          heartbeat = {
            status: 'ok',
            exists: true,
            lastLine: redact(lines[lines.length - 1]).slice(0, 200),
            mtime: tail.mtime,
          };
        }
      }
    }
  }
  if (heartbeat.status === 'invalid') {
    warnings.push('tmp/evolution-capture/heartbeat.log 非法或命中符号链接，已拒绝读取');
  }

  let status;
  if (!control.valid) status = 'control-invalid';
  else if (!control.enabled) status = 'paused';
  else if (heartbeat.status === 'ok') status = 'healthy';
  else if (heartbeat.status === 'empty') status = 'heartbeat-empty';
  else if (heartbeat.status === 'invalid') status = 'heartbeat-invalid';
  else status = 'heartbeat-missing';

  return {
    ok: control.valid && (!control.enabled || heartbeat.status === 'ok'),
    status,
    control,
    heartbeat,
  };
}

function buildReport(options) {
  const root = clientRoot(undefined, process.argv[1]);
  const warnings = [];
  const feedback = scanFeedback(root);
  const carrier = loadCarrierText(root);
  const records = scanRecords(root, options.days, warnings);
  const violations = scanViolations(root, options.days, warnings);
  const inbox = scanInbox(root, options.days, warnings, carrier.text);
  const captureHealth = inspectCaptureHealth(root, warnings);
  if (feedback.status === 'missing') warnings.push('memory 目录或 feedback 文件缺失，记忆源跳过');
  if (!carrier.files.length) warnings.push('未找到 AGENTS/rules/skills 载体，覆盖检测结果不可用');
  warnings.push('feedback 无统一时间字段，--days 不作用于记忆源');
  warnings.push('覆盖检测是关键词初筛，需人工核对语义与反例');
  warnings.push('inbox 候选由 Stop hook 自动采集，verified 一律 false；助手"验证结论"也只是待核对材料');

  const candidates = [
    ...feedback.items.map((item) => classifyFeedback(item, carrier.text)),
    ...violations.items,
    ...records.items,
    ...inbox.items,
  ].map(annotateHarness2).sort((a, b) => (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (b.score - a.score));

  const counts = { 'promote-global': 0, 'promote-local': 0, observe: 0, rejected: 0, covered: 0 };
  for (const candidate of candidates) counts[candidate.kind] = (counts[candidate.kind] || 0) + 1;

  return {
    generated_at: new Date().toISOString(),
    days: options.days,
    root,
    sources: {
      feedback: { status: feedback.status, count: feedback.count },
      violations: { status: violations.status, lines: violations.lines },
      records: { status: records.status, count: records.count },
      inbox: { status: inbox.status, records: inbox.records, inWindow: inbox.inWindow || 0, topics: inbox.items.length },
      carriers: { files: carrier.files.length },
    },
    captureHealth,
    counts,
    candidates,
    warnings,
  };
}

function escapeCell(value) {
  return String(value == null ? '' : value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# 自进化候选报告 ' + report.generated_at.slice(0, 10));
  lines.push('');
  lines.push('- 扫描窗口：近 ' + report.days + ' 天');
  lines.push('- 数据根：`' + report.root + '`');
  lines.push('- 数据源：feedback ' + report.sources.feedback.count + '（' + report.sources.feedback.status + '）；'
    + 'violations ' + report.sources.violations.lines + ' 行（' + report.sources.violations.status + '）；'
    + 'records ' + report.sources.records.count + '（' + report.sources.records.status + '）；'
    + 'inbox ' + (report.sources.inbox ? report.sources.inbox.records : 0) + ' 条 / 窗口内 ' + (report.sources.inbox ? report.sources.inbox.inWindow : 0) + '（' + (report.sources.inbox ? report.sources.inbox.status : 'missing') + '）；'
    + '载体 ' + report.sources.carriers.files + ' 个');
  lines.push('');
  if (report.captureHealth) {
    const ch = report.captureHealth;
    lines.push('## 采集链路健康（captureHealth）');
    lines.push('');
    lines.push('- 状态：`' + ch.status + '`（ok=' + ch.ok + '）');
    lines.push('- control.json：`' + ch.control.status + '`（valid=' + ch.control.valid + '，enabled=' + ch.control.enabled + (ch.control.error ? '，error=' + ch.control.error : '') + '）');
    lines.push('- heartbeat.log：`' + ch.heartbeat.status + '`'
      + (ch.heartbeat.mtime ? '，mtime=' + ch.heartbeat.mtime : '')
      + (ch.heartbeat.lastLine ? '，末行=`' + escapeCell(ch.heartbeat.lastLine) + '`' : ''));
    lines.push('');
  }
  lines.push('## 计数');
  lines.push('');
  lines.push('| 分类 | 数量 |');
  lines.push('|---|---|');
  for (const kind of Object.keys(KIND_ORDER)) lines.push('| ' + KIND_LABEL[kind] + ' | ' + (report.counts[kind] || 0) + ' |');
  lines.push('');
  lines.push('## 候选');
  lines.push('');
  lines.push('只列非 covered 项；covered 已在现有载体中出现，仅计数。');
  lines.push('');
  lines.push('| 分类 | 维度 | 来源 | 主题 | 证据 | 建议落点 | 杠杆建议 |');
  lines.push('|---|---|---|---|---|---|---|');
  const visible = report.candidates.filter((candidate) => candidate.kind !== 'covered');
  for (const candidate of visible) {
    const evidence = candidate.source === 'feedback'
      ? '覆盖 ' + Math.round((candidate.evidence.coverage || 0) * 100) + '%，会话 ' + candidate.evidence.sessions
      : candidate.source === 'violation'
        ? '命中 ' + candidate.evidence.count + ' 次，会话 ' + candidate.evidence.sessions
        : candidate.source === 'inbox'
          ? '候选 ' + candidate.evidence.records + ' 条，会话 ' + candidate.evidence.sessions + '，目录 ' + candidate.evidence.tasks + '，覆盖 ' + Math.round((candidate.evidence.coverage || 0) * 100) + '%'
          : '记录 ' + candidate.evidence.records + ' 条，任务 ' + candidate.evidence.tasks
            + (candidate.evidence.trials ? '，对照 ' + candidate.evidence.trials + ' 条，需 compare 复验' : '');
    lines.push('| ' + KIND_LABEL[candidate.kind] + ' | ' + escapeCell(candidate.dimension || 'DOM')
      + ' | ' + candidate.source + ' | ' + escapeCell(candidate.title)
      + ' | ' + escapeCell(evidence) + ' | ' + escapeCell(candidate.suggested_carrier)
      + ' | ' + escapeCell(candidate.leverHint || '') + ' |');
  }
  if (!visible.length) lines.push('| - | - | - | 无候选 | - | - | - |');
  lines.push('');
  lines.push('## 警告');
  lines.push('');
  for (const warning of report.warnings) lines.push('- ' + warning);
  lines.push('');
  lines.push('> 报告是候选入口，不是晋升授权。处理前逐条核对用户原话、现有载体、反例与适用范围；');
  lines.push('> 晋升落到最窄载体并验证，然后写 `evolution.js record`。');
  return lines.join('\n') + '\n';
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error('[evolution-candidates] ' + parsed.error);
    process.exit(2);
  }
  const options = parsed.options;
  if (options.help) {
    console.log('用法: node evolution-candidates.cjs [--days 30] [--json] [--write] [--out <dir>]');
    return;
  }
  const report = buildReport(options);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  const summary = `自进化候选：promote-global ${report.counts['promote-global']} / promote-local ${report.counts['promote-local']}`
    + ` / observe ${report.counts.observe} / rejected ${report.counts.rejected} / covered ${report.counts.covered}`;
  if (!options.write) {
    console.log(summary);
    for (const warning of report.warnings) console.log('[warn] ' + warning);
    return;
  }
  const outDir = options.out || path.join(report.root, 'evolution', 'candidates');
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch (error) {
    console.error('[evolution-candidates] 输出目录不可写：' + outDir + ' :: ' + error.message);
    process.exit(2);
  }
  const day = report.generated_at.slice(0, 10);
  const mdFile = path.join(outDir, day + '.md');
  const jsonFile = path.join(outDir, day + '.json');
  try {
    fs.writeFileSync(mdFile, renderMarkdown(report), 'utf8');
    fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  } catch (error) {
    console.error('[evolution-candidates] 报告写入失败：' + error.message);
    process.exit(2);
  }
  console.log(summary);
  console.log('报告：' + mdFile);
  console.log('数据：' + jsonFile);
  for (const warning of report.warnings) console.log('[warn] ' + warning);
}

main();
