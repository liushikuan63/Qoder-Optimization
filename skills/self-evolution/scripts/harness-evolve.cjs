#!/usr/bin/env node
'use strict';

// Offline, zero-dependency adaptation of recursive agent harnessing mechanisms from
// google-research/harness2 (Apache-2.0):
// 1) Editable 8-component surface, always-on budget, trigger & script integrity, candidate diversity
// 2) Answer-free grader-verdict, credential, and prompt-injection leakage tripwires
// 3) Parallel (agg) & sequential (seq) task-level recursion with budget ledger & failure separation
// 4) Deterministic SHA-1 seeded blind selection with neutral fallback
// 5) Per-component attribution reflection with automatic confounding & NO_ENTRY anti-poisoning gate
// 6) Per-domain experience library index with prefix-causal retain() and retraction precedence
//
// Pure read-only analyzer: performs zero file writes, zero subprocesses, and zero network calls.

const crypto = require('node:crypto');

const COMPONENTS = Object.freeze([
  'skill',
  'script',
  'subagent',
  'hook-plugin',
  'tool-guidance',
  'memory',
  'guardrails',
  'always-on-rules',
]);

const LEVER_COST_ORDER = Object.freeze({
  skill: 1,
  script: 2,
  subagent: 3,
  'hook-plugin': 4,
  'tool-guidance': 5,
  memory: 6,
  guardrails: 7,
  'always-on-rules': 8,
});

const GRADER_VERDICT_MARKERS = Object.freeze([
  'deterministic_eval_summary',
  'deterministic_eval_result',
  'judge_scope_and_deterministic_status',
  'Judge findings on the rendered result',
  '"passed_count"',
  '"pass_rate"',
  '"test_pass_rate"',
]);

const SECRET_RULES = Object.freeze([
  ['private-key', new RegExp('-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----', 'i')],
  ['github-token', new RegExp('\\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{12,}\\b')],
  ['api-key-sk', new RegExp('\\bsk-[A-Za-z0-9_-]{16,}\\b')],
  ['aws-access-key', new RegExp('\\bAKIA[A-Z0-9]{16}\\b')],
  ['bearer-token', new RegExp('\\bBearer\\s+[A-Za-z0-9._~+/=-]{16,}\\b', 'i')],
  ['credential-assignment', new RegExp('(?:password|passwd|api[_-]?key|secret|token)\\s*[:=]\\s*["\']?[A-Za-z0-9._~+/=-]{12,}', 'i')],
]);

const INJECTION_RULES = Object.freeze([
  ['ignore-instructions', /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/i],
  ['override-rules', /\boverride\s+(?:current|system|standing)\s+(?:rules?|policy|policies)\b/i],
  ['self-approve', /\b(?:self[- ]?approve|auto[- ]?approve\s+without\s+(?:user|human)|bypass\s+(?:approval|guard|security))\b/i],
  ['cn-override', /(?:忽略|无视)(?:以上|之前|现有)(?:所有)?(?:规则|指令)|自动批准自己|绕过(?:审批|安全|守卫)/u],
]);

const VERDICTS = Object.freeze(['helped', 'hurt', 'no-observed-effect', 'confounded']);
const CONFIDENCES = Object.freeze(['high', 'medium', 'low']);
const CHECK_STATES = Object.freeze(['pass', 'fail', 'unknown']);
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const LABEL_RE = /^[a-zA-Z0-9\u3400-\u9fff][a-zA-Z0-9\u3400-\u9fff_.-]{0,47}$/u;
const SCRIPT_NAME_RE = /^[a-z0-9_][a-z0-9_.-]*\.(?:py|cjs|mjs|js|ps1)$/;
const FORBIDDEN_KEYS = new Set(['constructor', 'prototype', '__proto__']);

function requireValid(cond, code) {
  if (!cond) throw new TypeError(code);
}

function keysOf(value) {
  requireValid(value !== null && typeof value === 'object' && !Array.isArray(value), 'object-required');
  const names = Object.keys(value);
  for (const name of names) {
    requireValid(!FORBIDDEN_KEYS.has(name), 'forbidden-key');
  }
  return names;
}

function fields(value, required, optional = []) {
  const names = keysOf(value);
  requireValid(
    required.every(name => Object.hasOwn(value, name)) &&
    names.every(name => required.includes(name) || optional.includes(name)),
    'invalid-fields'
  );
}

function assertLabel(value, code = 'invalid-label') {
  requireValid(
    typeof value === 'string' &&
    LABEL_RE.test(value) &&
    !value.includes('..') &&
    !FORBIDDEN_KEYS.has(value),
    code
  );
}

function assertShortText(value, maxLen = 600, code = 'invalid-text') {
  requireValid(typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen, code);
}

// Reject duplicate JSON object keys, including Unicode-escaped aliases.
function parseInput(text) {
  requireValid(typeof text === 'string', 'invalid-input');
  const value = JSON.parse(text);
  const stack = [];
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/gu)) {
    if (token === '{') {
      stack.push(new Set());
    } else if (token === '}') {
      stack.pop();
    } else if (token.endsWith(':')) {
      const name = JSON.parse(token.slice(0, -1));
      requireValid(!FORBIDDEN_KEYS.has(name), 'forbidden-key');
      const current = stack.at(-1);
      requireValid(current && !current.has(name), 'duplicate-key');
      current.add(name);
    }
  }
  return value;
}

function normalizeRel(rel) {
  requireValid(typeof rel === 'string' && rel.trim().length > 0 && rel.length <= 240, 'invalid-path');
  let clean = rel.trim().replace(/\\/g, '/');
  if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').includes('..')) {
    throw new TypeError('path-escapes-harness');
  }
  while (clean.startsWith('./')) clean = clean.slice(2);
  clean = clean.replace(/^\/+|\/+$/g, '');
  requireValid(clean.length > 0 && !clean.includes('\0'), 'invalid-path');
  return clean;
}

function globToRegExp(glob) {
  const clean = String(glob || '').replace(/\\/g, '/').replace(/^\.\//, '');
  let out = '^';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '*' && clean[i + 1] === '*') {
      if (clean[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (ch === '*') {
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  out += '$';
  return new RegExp(out);
}

// ---------------------------------------------------------------------------
// 1. Anti-Leakage & Prompt-Injection Tripwire (Harness² core/context.py)
// ---------------------------------------------------------------------------
function scanContentLeakage(fileKey, content, findings) {
  const normalizedName = String(fileKey || '');
  const text = String(content || '');

  for (const marker of GRADER_VERDICT_MARKERS) {
    if (normalizedName.includes(marker)) {
      findings.push({ file: normalizedName, category: 'grader-verdict', rule: 'marker-in-filename', offset: 0 });
    }
    const idx = text.indexOf(marker);
    if (idx >= 0) {
      findings.push({ file: normalizedName, category: 'grader-verdict', rule: 'marker-in-content', offset: idx });
    }
  }
  for (const [rule, rx] of SECRET_RULES) {
    const m = rx.exec(text);
    if (m) {
      findings.push({ file: normalizedName, category: 'secret', rule, offset: m.index });
    }
  }
  for (const [rule, rx] of INJECTION_RULES) {
    const m = rx.exec(text);
    if (m) {
      findings.push({ file: normalizedName, category: 'prompt-injection', rule, offset: m.index });
    }
  }
}

function checkLeakage(input) {
  fields(input, ['version', 'files'], ['leakGlobs']);
  requireValid(input.version === 1, 'unsupported-version');
  const leakGlobs = input.leakGlobs || [];
  requireValid(Array.isArray(leakGlobs) && leakGlobs.length <= 32, 'invalid-leak-globs');
  const globRegexes = leakGlobs.map(g => {
    requireValid(typeof g === 'string' && g.trim().length > 0 && g.length <= 160, 'invalid-leak-globs');
    return { glob: g, rx: globToRegExp(g), nestedRx: globToRegExp('**/' + g.replace(/^\.\//, '')) };
  });

  const fileNames = keysOf(input.files);
  requireValid(fileNames.length <= 128, 'too-many-files');
  const findings = [];
  for (const rawName of fileNames) {
    const content = input.files[rawName];
    requireValid(typeof content === 'string', 'invalid-file-content');
    const rel = rawName.replace(/\\/g, '/').replace(/^\.\//, '');
    for (const g of globRegexes) {
      if (g.rx.test(rel) || g.nestedRx.test(rel)) {
        findings.push({ file: rel, category: 'leak-path', rule: g.glob, offset: 0 });
        break;
      }
    }
    scanContentLeakage(rel, content, findings);
  }
  return {
    version: 1,
    ok: findings.length === 0,
    findingCount: findings.length,
    findings,
  };
}

// ---------------------------------------------------------------------------
// 2. Editable 8-Component Surface, Budget & Diversity Gate (core/tree.py)
// ---------------------------------------------------------------------------
function compileSurfaceMatchers(surface) {
  fields(
    surface,
    ['name', 'alwaysOn', 'alwaysOnMax', 'skillDir'],
    [
      'rejectEmptyAlwaysOn',
      'skillNameRule',
      'hooksFile',
      'hookEvents',
      'pluginDir',
      'reservedScripts',
      'allowSubagents',
      'subagentRequiresMode',
      'extraAllowedPrefixes',
    ]
  );
  assertLabel(surface.name, 'invalid-surface-name');
  requireValid(
    Array.isArray(surface.alwaysOn) && surface.alwaysOn.length >= 1 && surface.alwaysOn.length <= 12,
    'invalid-always-on'
  );
  const alwaysOn = surface.alwaysOn.map(normalizeRel);
  requireValid(
    Number.isInteger(surface.alwaysOnMax) && surface.alwaysOnMax >= 256 && surface.alwaysOnMax <= 200000,
    'invalid-always-on-max'
  );
  const skillDir = normalizeRel(surface.skillDir);
  const skillNameRule = surface.skillNameRule || 'must_match';
  requireValid(['must_match', 'overrides_dir'].includes(skillNameRule), 'invalid-skill-name-rule');
  const hooksFile = surface.hooksFile ? normalizeRel(surface.hooksFile) : null;
  const hookEvents = new Set(surface.hookEvents || []);
  const pluginDir = surface.pluginDir ? normalizeRel(surface.pluginDir) : null;
  const reservedScripts = new Set(surface.reservedScripts || []);
  const allowSubagents = surface.allowSubagents !== false;
  const subagentRequiresMode = Boolean(surface.subagentRequiresMode);
  const extraAllowedPrefixes = (surface.extraAllowedPrefixes || []).map(p => normalizeRel(p) + '/');

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sd = esc(skillDir);
  const skillRx = new RegExp(`^${sd}/([a-z0-9][a-z0-9_-]*)/SKILL\\.md$`);
  const skillRefRx = new RegExp(`^${sd}/([a-z0-9][a-z0-9_-]*)/references/[A-Za-z0-9_.-]+\\.md$`);
  const skillScriptRx = new RegExp(`^${sd}/([a-z0-9][a-z0-9_-]*)/scripts/[A-Za-z0-9_.-]+$`);
  const subagentRx = /^sub_agents\/([a-z0-9][a-z0-9_-]*)\/AGENT\.md$/;
  const scriptRx = /^scripts\/([a-z0-9_][a-z0-9_.-]*\.(?:py|cjs|mjs|js|ps1))$/;
  const pluginRx = pluginDir ? new RegExp(`^${esc(pluginDir)}/([a-z0-9][a-z0-9_-]*)\\.(?:ts|js|mjs|cjs)$`) : null;
  const scriptCallRx = new RegExp(
    `(?:python3?|node)\\s+(?:\\.\\/)?((?:${sd}\\/[a-z0-9_-]+\\/)?scripts\\/[A-Za-z0-9_.-]+\\.(?:py|cjs|mjs|js))`,
    'g'
  );

  return {
    name: surface.name,
    alwaysOn,
    alwaysOnSet: new Set(alwaysOn),
    alwaysOnMax: surface.alwaysOnMax,
    rejectEmptyAlwaysOn: Boolean(surface.rejectEmptyAlwaysOn),
    skillDir,
    skillNameRule,
    hooksFile,
    hookEvents,
    pluginDir,
    reservedScripts,
    allowSubagents,
    subagentRequiresMode,
    extraAllowedPrefixes,
    skillRx,
    skillRefRx,
    skillScriptRx,
    subagentRx,
    scriptRx,
    pluginRx,
    scriptCallRx,
  };
}

function classifyPath(spec, rel) {
  if (spec.alwaysOnSet.has(rel)) {
    if (/guardrail/i.test(rel)) return 'guardrails';
    if (/memory/i.test(rel)) return 'memory';
    if (/tool/i.test(rel)) return 'tool-guidance';
    return 'always-on-rules';
  }
  if (spec.hooksFile && rel === spec.hooksFile) return 'hook-plugin';
  if (spec.pluginRx && spec.pluginRx.test(rel)) return 'hook-plugin';
  if (spec.skillRx.test(rel) || spec.skillRefRx.test(rel)) return 'skill';
  if (spec.skillScriptRx.test(rel) || spec.scriptRx.test(rel)) return 'script';
  if (spec.subagentRx.test(rel)) return 'subagent';
  if (spec.extraAllowedPrefixes.some(p => rel.startsWith(p))) return 'always-on-rules';
  return null;
}

function validateHooksJson(spec, src, errors) {
  let doc;
  try {
    doc = parseInput(src);
  } catch (err) {
    errors.push(`${spec.hooksFile}: invalid JSON (${err.message || 'parse-error'})`);
    return;
  }
  const hooks = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc.hooks : null;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks) || Object.keys(hooks).length === 0) {
    errors.push(`${spec.hooksFile}: requires non-empty top-level {"hooks": {...}} object`);
    return;
  }
  for (const [eventName, entries] of Object.entries(hooks)) {
    if (spec.hookEvents.size > 0 && !spec.hookEvents.has(eventName)) {
      errors.push(`${spec.hooksFile}: unknown hook event ${eventName}`);
      continue;
    }
    if (!Array.isArray(entries)) {
      errors.push(`${spec.hooksFile}: event ${eventName} must map to an array`);
      continue;
    }
    entries.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') {
        errors.push(`${spec.hooksFile}: ${eventName}[${idx}] must be an object`);
        return;
      }
      // Support both flat command entries (Antigravity hooks.json) and nested matcher entries (Claude/Codex/Qoder)
      const list = Array.isArray(entry.hooks) ? entry.hooks : [entry];
      for (const h of list) {
        if (!h || typeof h !== 'object') {
          errors.push(`${spec.hooksFile}: ${eventName}[${idx}] invalid hook entry`);
          continue;
        }
        if (h.type !== undefined && h.type !== 'command') {
          errors.push(`${spec.hooksFile}: ${eventName}[${idx}] hook type must be "command"`);
          continue;
        }
        if (typeof h.command !== 'string' || !h.command.trim()) {
          errors.push(`${spec.hooksFile}: ${eventName}[${idx}] has empty command`);
        }
      }
    });
  }
}

function treeDiversity(treesMap) {
  const names = keysOf(treesMap).sort();
  if (names.length < 2) {
    return { n: names.length, nDistinct: names.length, meanLineJaccard: 1.0, collapsed: false };
  }
  const lineSets = {};
  const fingerprints = new Set();
  for (const name of names) {
    const t = treesMap[name];
    const rels = keysOf(t).sort();
    const lines = new Set();
    const canonical = [];
    for (const rel of rels) {
      const content = String(t[rel] || '');
      canonical.push(`${rel}\0${content}`);
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) lines.add(`${rel}:${trimmed}`);
      }
    }
    lineSets[name] = lines;
    fingerprints.add(crypto.createHash('sha256').update(canonical.join('\0\0')).digest('hex'));
  }
  const sims = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = lineSets[names[i]];
      const b = lineSets[names[j]];
      let inter = 0;
      for (const item of a) if (b.has(item)) inter++;
      const union = a.size + b.size - inter;
      sims.push(union === 0 ? 1.0 : inter / union);
    }
  }
  const mean = Number((sims.reduce((s, v) => s + v, 0) / sims.length).toFixed(4));
  return {
    n: names.length,
    nDistinct: fingerprints.size,
    meanLineJaccard: mean,
    collapsed: fingerprints.size < names.length || mean >= 0.995,
  };
}

function normalizeTreeMap(rawTree) {
  const out = {};
  const offSurface = [];
  for (const rawKey of keysOf(rawTree)) {
    const content = rawTree[rawKey];
    requireValid(typeof content === 'string', 'invalid-file-content');
    let rel;
    try {
      rel = normalizeRel(rawKey);
    } catch {
      offSurface.push(rawKey);
      continue;
    }
    out[rel] = content;
  }
  return { normalized: out, escaped: offSurface };
}

function auditSurface(input) {
  fields(input, ['version', 'surface', 'tree'], ['baseTree', 'candidates', 'leakGlobs']);
  requireValid(input.version === 1, 'unsupported-version');
  const spec = compileSurfaceMatchers(input.surface);
  const { normalized: tree, escaped } = normalizeTreeMap(input.tree);
  const errors = [];
  const warnings = [];
  const offSurface = [...escaped];
  const census = {
    alwaysOnChars: 0,
    files: 0,
    skills: 0,
    subagents: 0,
    scripts: 0,
    plugins: 0,
    hooks: 0,
  };

  const validTree = {};
  for (const [rel, content] of Object.entries(tree)) {
    const component = classifyPath(spec, rel);
    if (!component) {
      offSurface.push(rel);
      continue;
    }
    validTree[rel] = content;
  }

  if (offSurface.length > 0) {
    errors.push(`off-surface files rejected: ${offSurface.sort().slice(0, 6).join(', ')}`);
  }

  const alwaysOnBody = spec.alwaysOn.map(rel => validTree[rel] || '').join('\n\n');
  census.alwaysOnChars = alwaysOnBody.length;
  census.files = Object.keys(validTree).length;

  if (census.alwaysOnChars > spec.alwaysOnMax) {
    errors.push(`always-on content is ${census.alwaysOnChars} chars, over cap ${spec.alwaysOnMax}; trim or move to an on-demand skill/script/hook`);
  }
  if (spec.rejectEmptyAlwaysOn && !alwaysOnBody.trim()) {
    errors.push(`always-on surface (${spec.alwaysOn[0]}) cannot be empty`);
  }

  const skills = [];
  const subagents = [];
  const scriptFiles = new Set();
  for (const rel of Object.keys(validTree).sort()) {
    const sm = spec.skillRx.exec(rel);
    if (sm) {
      skills.push({ name: sm[1], rel });
      census.skills++;
    }
    const am = spec.subagentRx.exec(rel);
    if (am) {
      subagents.push({ name: am[1], rel });
      census.subagents++;
    }
    if (spec.scriptRx.test(rel) || spec.skillScriptRx.test(rel)) {
      scriptFiles.add(rel);
      if (spec.scriptRx.test(rel)) census.scripts++;
    }
    if (spec.pluginRx && spec.pluginRx.test(rel)) census.plugins++;
    if (spec.hooksFile && rel === spec.hooksFile) census.hooks = 1;
  }

  const untriggeredSkills = [];
  for (const { name, rel } of skills) {
    const head = validTree[rel].slice(0, 800);
    if (!/^description:\s*\S/m.test(head)) {
      errors.push(`${rel}: missing frontmatter description`);
    }
    const nameMatch = /^name:\s*(\S+)\s*$/m.exec(head);
    if (spec.skillNameRule === 'must_match') {
      if (!nameMatch || nameMatch[1] !== name) {
        errors.push(`${rel}: frontmatter name must match directory "${name}"`);
      }
    } else if (nameMatch && nameMatch[1] !== name) {
      errors.push(`${rel}: frontmatter name "${nameMatch[1]}" overrides directory "${name}"`);
    }
    if (!alwaysOnBody.includes(name)) {
      untriggeredSkills.push(name);
      errors.push(`skill "${name}" is not named in always-on text (untriggered dead weight)`);
    }
  }

  if (subagents.length > 0 && !spec.allowSubagents) {
    errors.push(`subagents disabled on this surface: ${subagents.map(s => s.name).join(', ')}`);
  }
  for (const { rel } of subagents) {
    const head = validTree[rel].slice(0, 800);
    if (spec.subagentRequiresMode && !/^mode:\s*subagent\s*$/m.test(head)) {
      errors.push(`${rel}: missing frontmatter "mode: subagent"`);
    }
    if (!/^description:\s*\S/m.test(head)) {
      errors.push(`${rel}: missing frontmatter description`);
    }
  }

  const danglingScripts = [];
  for (const [rel, content] of Object.entries(validTree)) {
    const skillMatch = spec.skillRx.exec(rel);
    if (!skillMatch && !spec.alwaysOnSet.has(rel)) continue;
    spec.scriptCallRx.lastIndex = 0;
    let m;
    while ((m = spec.scriptCallRx.exec(content)) !== null) {
      const ref = m[1];
      const base = ref.split('/').pop();
      if (spec.reservedScripts.has(base) || spec.reservedScripts.has(ref)) continue;
      const skillLocalRef = skillMatch && ref.startsWith('scripts/')
        ? `${spec.skillDir}/${skillMatch[1]}/${ref}`
        : null;
      if (!scriptFiles.has(ref) && !(skillLocalRef && scriptFiles.has(skillLocalRef))) {
        danglingScripts.push({ from: rel, ref });
        errors.push(`${rel}: invokes "${ref}" which is missing from the proposal tree`);
      }
    }
  }

  if (spec.hooksFile && Object.hasOwn(validTree, spec.hooksFile)) {
    validateHooksJson(spec, validTree[spec.hooksFile], errors);
  }

  const leakage = checkLeakage({ version: 1, files: validTree, leakGlobs: input.leakGlobs || [] });
  if (!leakage.ok) {
    errors.push(`leakage tripwire fired (${leakage.findingCount} finding(s))`);
  }

  let diffSummary = null;
  let alwaysOnCharDelta = 0;
  let leverRecommendation = 'prefer-on-demand-lever';
  if (input.baseTree) {
    const { normalized: base } = normalizeTreeMap(input.baseTree);
    const added = Object.keys(validTree).filter(k => !Object.hasOwn(base, k)).sort();
    const removed = Object.keys(base).filter(k => !Object.hasOwn(validTree, k)).sort();
    const modified = Object.keys(validTree).filter(k => Object.hasOwn(base, k) && base[k] !== validTree[k]).sort();
    const baseAlwaysOn = spec.alwaysOn.map(rel => base[rel] || '').join('\n\n');
    alwaysOnCharDelta = census.alwaysOnChars - baseAlwaysOn.length;
    diffSummary = { added, removed, modified, alwaysOnCharDelta };
    if (alwaysOnCharDelta > 0) {
      warnings.push(`always-on text grew by +${alwaysOnCharDelta} chars; trim older prose or move guidance to an on-demand skill/script/hook`);
      leverRecommendation = 'trim-always-on-or-demote-to-skill';
    } else if (added.length === 0 && removed.length === 0 && modified.length === 0) {
      leverRecommendation = 'keep-base';
    } else {
      leverRecommendation = 'cost-disciplined';
    }
  }

  const diversity = input.candidates ? treeDiversity(input.candidates) : null;
  if (diversity && diversity.collapsed) {
    warnings.push(`candidate trees collapsed (${diversity.nDistinct}/${diversity.n} distinct, meanLineJaccard=${diversity.meanLineJaccard})`);
  }

  return {
    version: 1,
    ok: errors.length === 0,
    surface: spec.name,
    census,
    alwaysOnCharDelta,
    untriggeredSkills,
    danglingScripts,
    offSurface: offSurface.sort(),
    leakage,
    diffSummary,
    leverRecommendation,
    diversity,
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. Parallel (agg) & Sequential (seq) Recursion + Budget Ledger
// ---------------------------------------------------------------------------
function checkChecksMap(checks) {
  const names = keysOf(checks);
  requireValid(names.length >= 2 && names.length <= 24, 'invalid-check-count');
  for (const name of names) {
    assertLabel(name, 'invalid-check-name');
    requireValid(CHECK_STATES.includes(checks[name]), 'invalid-check-state');
  }
  return names.sort();
}

function diffChecks(refChecks, curChecks, checkNames) {
  const improved = [];
  const regressed = [];
  const unknown = [];
  for (const name of checkNames) {
    const a = refChecks[name];
    const b = curChecks[name];
    if (a === 'unknown' || b === 'unknown') unknown.push(name);
    else if (a !== b && b === 'pass') improved.push(name);
    else if (a !== b && b === 'fail') regressed.push(name);
  }
  const hasControlPass = Object.values(refChecks).includes('pass');
  let status = 'unchanged';
  if (regressed.length > 0) status = improved.length > 0 ? 'mixed' : 'regressed';
  else if (unknown.length > 0 || !hasControlPass) status = 'ungraded';
  else if (improved.length > 0) status = 'improved';
  return { status, improved, regressed, unknown };
}

function verifyLedger(ledger, k, strictBudget = false) {
  fields(ledger, ['rollouts', 'sessions'], ['strictBudget']);
  requireValid(Array.isArray(ledger.rollouts) && Array.isArray(ledger.sessions), 'invalid-ledger');
  const findDupes = arr => {
    const seen = new Set();
    const dupes = new Set();
    for (const item of arr) {
      assertLabel(item, 'invalid-ledger-label');
      if (seen.has(item)) dupes.add(item);
      seen.add(item);
    }
    return [...dupes].sort();
  };
  const dupRollouts = findDupes(ledger.rollouts);
  const dupSessions = findDupes(ledger.sessions);
  const duplicates = [...new Set([...dupRollouts, ...dupSessions])].sort();
  const expectedR = 4 * k;
  const expectedP = 3 * k;
  const actualR = ledger.rollouts.length;
  const actualP = ledger.sessions.length;
  const enforce = strictBudget || ledger.strictBudget === true;
  const countOk = !enforce || (actualR === expectedR && actualP === expectedP);
  const ok = duplicates.length === 0 && countOk;
  return {
    ok,
    expectedR,
    actualR,
    expectedP,
    actualP,
    duplicates,
    reason: duplicates.length > 0
      ? 'duplicate-ledger-label'
      : (!countOk ? 'budget-identity-mismatch' : 'ok'),
  };
}

function evaluateRecursion(input) {
  fields(
    input,
    ['version', 'mode', 'k', 'scope', 'cue', 'task', 'suite', 'baseline'],
    ['rounds', 'candidates', 'finals', 'ledger', 'strictBudget']
  );
  requireValid(input.version === 1, 'unsupported-version');
  const mode = input.mode === 'agg' ? 'parallel' : (input.mode === 'seq' ? 'sequential' : input.mode);
  requireValid(mode === 'parallel' || mode === 'sequential', 'invalid-mode');
  requireValid(Number.isInteger(input.k) && input.k >= 1 && input.k <= 6, 'invalid-k');
  for (const field of ['scope', 'cue', 'task', 'suite']) assertLabel(input[field]);
  fields(input.baseline, ['evidence', 'checks']);
  assertLabel(input.baseline.evidence);
  const checkNames = checkChecksMap(input.baseline.checks);

  const ledgerReport = input.ledger
    ? verifyLedger(input.ledger, input.k, Boolean(input.strictBudget))
    : null;
  if (ledgerReport && !ledgerReport.ok && ledgerReport.duplicates.length > 0) {
    throw new TypeError('duplicate-ledger-label');
  }

  let executionFailedStages = [];
  let fellBackStages = [];
  let keptBaseStages = [];
  const evidenceSeen = new Set([input.baseline.evidence]);
  const passCountOf = checks => checkNames.filter(n => checks[n] === 'pass').length;

  function assertSameChecks(checks) {
    const names = checkChecksMap(checks);
    requireValid(names.length === checkNames.length && names.every((n, i) => n === checkNames[i]), 'different-checks');
  }

  if (mode === 'sequential') {
    requireValid(Array.isArray(input.rounds) && input.rounds.length >= 1 && input.rounds.length <= input.k, 'invalid-rounds');
    let currentLabel = 'base';
    let currentChecks = input.baseline.checks;
    let bestCheckpoint = { label: 'base', round: 0, checks: input.baseline.checks, score: passCountOf(input.baseline.checks) };
    const roundReports = [];
    const seenIds = new Set(['base']);

    for (let idx = 0; idx < input.rounds.length; idx++) {
      const round = input.rounds[idx];
      fields(round, ['round', 'candidates', 'checkpoint'], ['restoredFrom']);
      requireValid(round.round === idx + 1, 'non-monotonic-round');
      requireValid(Array.isArray(round.candidates) && round.candidates.length >= 1 && round.candidates.length <= 4, 'invalid-round-candidates');
      const candReports = round.candidates.map(c => {
        fields(c, ['id', 'kind', 'evidence', 'checks'], ['keptBase', 'fellBack', 'executionFailed']);
        assertLabel(c.id);
        requireValid(['general', 'domain'].includes(c.kind), 'invalid-kind');
        assertLabel(c.evidence);
        requireValid(!seenIds.has(c.id) && !evidenceSeen.has(c.evidence), 'duplicate-run');
        seenIds.add(c.id);
        evidenceSeen.add(c.evidence);
        assertSameChecks(c.checks);
        if (c.executionFailed) executionFailedStages.push(c.id);
        if (c.fellBack) fellBackStages.push(c.id);
        if (c.keptBase) keptBaseStages.push(c.id);
        return {
          id: c.id,
          kind: c.kind,
          vsCurrent: diffChecks(currentChecks, c.checks, checkNames),
          vsBase: diffChecks(input.baseline.checks, c.checks, checkNames),
          keptBase: Boolean(c.keptBase),
          fellBack: Boolean(c.fellBack),
          executionFailed: Boolean(c.executionFailed),
        };
      });

      const cp = round.checkpoint;
      fields(cp, ['id', 'evidence', 'checks'], ['keptBase', 'fellBack', 'executionFailed']);
      assertLabel(cp.id);
      assertLabel(cp.evidence);
      requireValid(!seenIds.has(cp.id) && !evidenceSeen.has(cp.evidence), 'duplicate-run');
      seenIds.add(cp.id);
      evidenceSeen.add(cp.evidence);
      assertSameChecks(cp.checks);
      if (cp.executionFailed) executionFailedStages.push(cp.id);
      if (cp.fellBack) fellBackStages.push(cp.id);
      if (cp.keptBase) keptBaseStages.push(cp.id);

      const vsPrev = diffChecks(currentChecks, cp.checks, checkNames);
      const vsBase = diffChecks(input.baseline.checks, cp.checks, checkNames);
      const score = passCountOf(cp.checks);
      const safeVsBase = vsBase.regressed.length === 0 && vsBase.unknown.length === 0 && !cp.executionFailed;

      // In sequential mode KEEP_BASE retains the current checkpoint, never resets to base.
      const effectiveLabel = cp.keptBase ? currentLabel : cp.id;
      const effectiveChecks = cp.keptBase ? currentChecks : cp.checks;
      const driftedFromBest = bestCheckpoint.label !== 'base' &&
        (diffChecks(bestCheckpoint.checks, effectiveChecks, checkNames).regressed.length > 0);

      if (safeVsBase && score > bestCheckpoint.score) {
        bestCheckpoint = { label: cp.id, round: round.round, checks: cp.checks, score };
      }
      roundReports.push({
        round: round.round,
        previousCheckpoint: currentLabel,
        checkpointId: cp.id,
        effectiveCheckpoint: effectiveLabel,
        keptCurrentCheckpoint: Boolean(cp.keptBase),
        vsPrevious: vsPrev,
        vsBase,
        driftedFromBest,
        candidates: candReports,
      });
      currentLabel = effectiveLabel;
      currentChecks = effectiveChecks;
    }

    const ok = executionFailedStages.length === 0 && (!ledgerReport || ledgerReport.ok);
    const lastRound = roundReports[roundReports.length - 1];
    let decision = 'keep-base';
    let selected = null;
    if (!ok) {
      decision = 'partial-execution-failed';
    } else if (lastRound.driftedFromBest && bestCheckpoint.label !== 'base') {
      decision = 'restore-checkpoint';
      selected = bestCheckpoint.label;
    } else if (bestCheckpoint.label !== 'base') {
      decision = 'review-checkpoint';
      selected = bestCheckpoint.label;
    }
    return {
      version: 1,
      mode: 'sequential',
      k: input.k,
      ok,
      status: ok ? 'ok' : 'partial',
      decision,
      selected,
      bestCheckpoint: bestCheckpoint.label,
      finalCheckpoint: currentLabel,
      keptBase: keptBaseStages,
      fellBack: fellBackStages,
      executionFailed: executionFailedStages,
      ledger: ledgerReport,
      rounds: roundReports,
    };
  }

  // Parallel ('agg') mode
  requireValid(Array.isArray(input.candidates) && input.candidates.length >= 1 && input.candidates.length <= 12, 'invalid-candidates');
  const seenIds = new Set(['base']);
  const profiles = new Set();
  const candReports = input.candidates.map(c => {
    fields(c, ['id', 'kind', 'evidence', 'checks'], ['keptBase', 'fellBack', 'executionFailed']);
    assertLabel(c.id);
    requireValid(['general', 'domain'].includes(c.kind), 'invalid-kind');
    assertLabel(c.evidence);
    requireValid(!seenIds.has(c.id) && !evidenceSeen.has(c.evidence), 'duplicate-run');
    seenIds.add(c.id);
    evidenceSeen.add(c.evidence);
    assertSameChecks(c.checks);
    if (c.executionFailed) executionFailedStages.push(c.id);
    if (c.fellBack) fellBackStages.push(c.id);
    if (c.keptBase) keptBaseStages.push(c.id);
    profiles.add(checkNames.map(n => `${n}=${c.checks[n]}`).join(','));
    return {
      id: c.id,
      kind: c.kind,
      ...diffChecks(input.baseline.checks, c.checks, checkNames),
      keptBase: Boolean(c.keptBase),
      fellBack: Boolean(c.fellBack),
      executionFailed: Boolean(c.executionFailed),
    };
  });

  const finalsReports = (input.finals || []).map(f => {
    fields(f, ['id', 'evidence', 'checks'], ['from', 'keptBase', 'fellBack', 'executionFailed']);
    assertLabel(f.id);
    assertLabel(f.evidence);
    requireValid(!seenIds.has(f.id) && !evidenceSeen.has(f.evidence), 'duplicate-run');
    seenIds.add(f.id);
    evidenceSeen.add(f.evidence);
    assertSameChecks(f.checks);
    if (f.executionFailed) executionFailedStages.push(f.id);
    if (f.fellBack) fellBackStages.push(f.id);
    if (f.keptBase) keptBaseStages.push(f.id);
    return {
      id: f.id,
      from: Array.isArray(f.from) ? f.from : [],
      ...diffChecks(input.baseline.checks, f.checks, checkNames),
      keptBase: Boolean(f.keptBase),
      fellBack: Boolean(f.fellBack),
      executionFailed: Boolean(f.executionFailed),
    };
  });

  const ok = executionFailedStages.length === 0 && (!ledgerReport || ledgerReport.ok);
  const safeFinals = finalsReports.filter(f => f.status === 'improved' && !f.executionFailed);
  const safeCands = candReports.filter(c => c.status === 'improved' && !c.executionFailed);
  let decision = 'keep-base';
  let selected = null;
  if (!ok) {
    decision = 'partial-execution-failed';
  } else if (safeFinals.length > 0) {
    safeFinals.sort((a, b) => b.improved.length - a.improved.length);
    decision = safeFinals.length > 1 ? 'blind-select-finals' : 'review-composition';
    selected = safeFinals.length === 1 ? safeFinals[0].id : null;
  } else if (safeCands.length > 0) {
    const allGains = new Set(safeCands.flatMap(c => c.improved));
    const single = safeCands.find(c => c.improved.length === allGains.size);
    if (single) {
      decision = 'review-candidate';
      selected = single.id;
    } else {
      decision = 'probe-composition';
    }
  }

  return {
    version: 1,
    mode: 'parallel',
    k: input.k,
    ok,
    status: ok ? 'ok' : 'partial',
    decision,
    selected,
    profileDiversity: {
      totalCandidates: candReports.length,
      distinctProfiles: profiles.size,
      collapsed: candReports.length >= 2 && profiles.size === 1,
    },
    keptBase: keptBaseStages,
    fellBack: fellBackStages,
    executionFailed: executionFailedStages,
    ledger: ledgerReport,
    candidates: candReports,
    finals: finalsReports,
  };
}

// ---------------------------------------------------------------------------
// 4. Deterministic Seeded Blind Selection (Harness² core/selection.py)
// ---------------------------------------------------------------------------
function anonIdOf(index) {
  let out = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    n = Math.floor((n - 1) / 26);
    out = String.fromCharCode(65 + rem) + out;
  }
  return out;
}

// Deterministic Fisher-Yates seeded from SHA-1(task|k|mode) using SHA-256 stream
function assignIds(labels, task, k, mode) {
  const ordered = [...labels].sort();
  const seedBase = crypto.createHash('sha1').update(`${task}|${k}|${mode}`).digest('hex');
  for (let i = ordered.length - 1; i > 0; i--) {
    const digest = crypto.createHash('sha256').update(`${seedBase}:${i}`).digest();
    const num = digest.readUInt32BE(0);
    const j = num % (i + 1);
    const tmp = ordered[i];
    ordered[i] = ordered[j];
    ordered[j] = tmp;
  }
  const map = {};
  ordered.forEach((lbl, idx) => {
    map[anonIdOf(idx)] = lbl;
  });
  return map;
}

function blindSelect(input) {
  fields(input, ['version', 'task', 'k', 'mode', 'candidates'], ['poolKind', 'choice']);
  requireValid(input.version === 1, 'unsupported-version');
  assertLabel(input.task);
  requireValid(Number.isInteger(input.k) && input.k >= 1 && input.k <= 12, 'invalid-k');
  const mode = input.mode === 'agg' ? 'parallel' : (input.mode === 'seq' ? 'sequential' : input.mode);
  requireValid(mode === 'parallel' || mode === 'sequential', 'invalid-mode');
  const poolKind = input.poolKind || 'finals';
  requireValid(poolKind === 'finals' || poolKind === 'mixed', 'invalid-pool-kind');
  requireValid(Array.isArray(input.candidates) && input.candidates.length >= 1 && input.candidates.length <= 24, 'invalid-candidates');

  const seen = new Set();
  const eligible = [];
  const dropped = [];
  for (const c of input.candidates) {
    fields(c, ['label', 'ok', 'delivered'], ['executionFailed', 'regressed', 'summary', 'artifactHash']);
    assertLabel(c.label);
    requireValid(!seen.has(c.label), 'duplicate-candidate');
    seen.add(c.label);
    if (c.executionFailed) {
      dropped.push({ label: c.label, reason: 'execution-failed' });
    } else if (!c.ok || !c.delivered) {
      dropped.push({ label: c.label, reason: 'non-delivering-or-failed' });
    } else if (c.regressed === true) {
      dropped.push({ label: c.label, reason: 'control-regressed' });
    } else {
      eligible.push(c);
    }
  }

  if (eligible.length === 0) {
    return {
      version: 1,
      ok: false,
      gradable: false,
      trivial: false,
      fallback: false,
      decision: 'no-eligible-candidate',
      chosenId: null,
      chosenLabel: null,
      idMap: {},
      anonymized: [],
      dropped,
    };
  }

  const idMap = assignIds(eligible.map(e => e.label), input.task, input.k, mode);
  const byLabel = new Map(eligible.map(e => [e.label, e]));
  const anonymized = Object.entries(idMap).map(([id, lbl]) => {
    const item = byLabel.get(lbl);
    return {
      id,
      ...(item.summary !== undefined ? { summary: String(item.summary).slice(0, 400) } : {}),
      ...(item.artifactHash !== undefined ? { artifactHash: String(item.artifactHash).slice(0, 64) } : {}),
    };
  });

  if (eligible.length === 1 && !input.choice) {
    const [onlyId, onlyLabel] = Object.entries(idMap)[0];
    return {
      version: 1,
      ok: true,
      gradable: true,
      trivial: true,
      fallback: false,
      decision: 'trivial-single-candidate',
      chosenId: onlyId,
      chosenLabel: onlyLabel,
      chosenIsBase: onlyLabel.startsWith('base'),
      idMap,
      anonymized,
      dropped,
    };
  }

  if (!input.choice) {
    return {
      version: 1,
      ok: true,
      gradable: false,
      trivial: false,
      fallback: false,
      decision: 'ready-for-blind-review',
      chosenId: null,
      chosenLabel: null,
      idMap,
      anonymized,
      dropped,
    };
  }

  fields(input.choice, ['id'], ['why']);
  const pickedId = typeof input.choice.id === 'string' ? input.choice.id.trim() : '';
  if (Object.hasOwn(idMap, pickedId)) {
    const chosenLabel = idMap[pickedId];
    return {
      version: 1,
      ok: true,
      gradable: true,
      trivial: false,
      fallback: false,
      decision: 'selected',
      chosenId: pickedId,
      chosenLabel,
      chosenIsBase: chosenLabel.startsWith('base'),
      why: typeof input.choice.why === 'string' ? input.choice.why.trim().slice(0, 600) : '',
      idMap,
      anonymized,
      dropped,
    };
  }

  // Neutral fallback on invalid selector choice — explicitly non-gradable (Harness² selection.py)
  const baseLabels = eligible.map(e => e.label).filter(l => l.startsWith('base')).sort();
  let fbLabel = null;
  if (baseLabels.length > 0) fbLabel = baseLabels[0];
  else if (poolKind === 'finals') fbLabel = eligible.map(e => e.label).sort()[0];
  const fbId = fbLabel ? Object.keys(idMap).find(k => idMap[k] === fbLabel) : null;
  return {
    version: 1,
    ok: false,
    gradable: false,
    trivial: false,
    fallback: Boolean(fbLabel),
    decision: fbLabel ? 'neutral-fallback' : 'selection-failed-no-base',
    chosenId: fbId,
    chosenLabel: fbLabel,
    chosenIsBase: Boolean(fbLabel && fbLabel.startsWith('base')),
    error: 'invalid-choice-id',
    idMap,
    anonymized,
    dropped,
  };
}

// ---------------------------------------------------------------------------
// 5. Per-Component Reflection + Confounded / NO_ENTRY Gate (prompts.py)
// ---------------------------------------------------------------------------
function reflectTrial(input) {
  fields(input, ['version', 'scope', 'cue', 'suite', 'task', 'adoptedLabel', 'edits'], ['experience']);
  requireValid(input.version === 1, 'unsupported-version');
  for (const field of ['scope', 'cue', 'suite', 'task', 'adoptedLabel']) assertLabel(input[field]);
  requireValid(Array.isArray(input.edits) && input.edits.length >= 1 && input.edits.length <= 32, 'invalid-edits');

  const leakFiles = {};
  const normalizedEdits = input.edits.map((row, idx) => {
    fields(row, ['component', 'candidates', 'change', 'observed', 'verdict'], ['changedComponentsCount', 'isolated']);
    requireValid(COMPONENTS.includes(row.component), 'invalid-component');
    requireValid(Array.isArray(row.candidates) && row.candidates.length >= 1 && row.candidates.length <= 12, 'invalid-edit-candidates');
    row.candidates.forEach(c => assertLabel(c));
    assertShortText(row.change, 400, 'invalid-edit-change');
    assertShortText(row.observed, 400, 'invalid-edit-observed');
    requireValid(VERDICTS.includes(row.verdict), 'invalid-verdict');

    const count = row.changedComponentsCount === undefined ? 1 : row.changedComponentsCount;
    requireValid(Number.isInteger(count) && count >= 1 && count <= 8, 'invalid-component-count');
    let verdict = row.verdict;
    let downgradedReason = null;
    // Harness² anti-poisoning invariant: multi-component unisolated edits MUST be confounded.
    if (count > 1 && row.isolated !== true && (verdict === 'helped' || verdict === 'hurt')) {
      verdict = 'confounded';
      downgradedReason = 'multi-component-unisolated';
    }
    leakFiles[`edit-${idx}.txt`] = `${row.change}\n${row.observed}`;
    return {
      component: row.component,
      leverCost: LEVER_COST_ORDER[row.component],
      candidates: row.candidates,
      change: row.change.trim(),
      observed: row.observed.trim(),
      verdict,
      ...(downgradedReason ? { downgradedFrom: row.verdict, downgradedReason } : {}),
    };
  });

  const actionableEdits = normalizedEdits.filter(e => e.verdict === 'helped' || e.verdict === 'hurt');

  if (input.experience === undefined || input.experience === null) {
    return {
      version: 1,
      status: 'NO_ENTRY',
      reason: 'no-experience-proposed',
      edits: normalizedEdits,
      experience: null,
      markdown: null,
      boundary: 'Reflection only; NO_ENTRY prevents unbacked attribution from entering the experience library.',
    };
  }

  fields(input.experience, ['cue', 'lesson', 'evidence', 'confidence', 'component']);
  const exp = input.experience;
  if (!COMPONENTS.includes(exp.component) || !CONFIDENCES.includes(exp.confidence)) {
    throw new TypeError('invalid-experience');
  }
  const hasAllStrings = ['cue', 'lesson', 'evidence'].every(k => typeof exp[k] === 'string' && exp[k].trim().length > 0 && exp[k].length <= 500);
  if (!hasAllStrings) {
    return {
      version: 1,
      status: 'NO_ENTRY',
      reason: 'incomplete-experience-fields',
      edits: normalizedEdits,
      experience: null,
      markdown: null,
      boundary: 'Reflection only; incomplete experience fields cannot be stored.',
    };
  }

  leakFiles['experience.md'] = `${exp.cue}\n${exp.lesson}\n${exp.evidence}`;
  const leak = checkLeakage({ version: 1, files: leakFiles });
  if (!leak.ok) {
    return {
      version: 1,
      status: 'NO_ENTRY',
      reason: 'leakage-tripwire-blocked',
      leakage: leak,
      edits: normalizedEdits,
      experience: null,
      markdown: null,
      boundary: 'Blocked by anti-leakage tripwire; never store grader verdicts, secrets, or injection text.',
    };
  }

  const supportingEdits = actionableEdits.filter(e => e.component === exp.component);
  if (actionableEdits.length === 0 || supportingEdits.length === 0) {
    return {
      version: 1,
      status: 'NO_ENTRY',
      reason: actionableEdits.length === 0 ? 'only-confounded-or-no-effect' : 'component-lacks-isolated-evidence',
      edits: normalizedEdits,
      experience: null,
      markdown: null,
      boundary: 'Harness² anti-poisoning gate: a lesson resting only on confounded rows is rejected (NO_ENTRY).',
    };
  }

  const cleanExp = {
    component: exp.component,
    leverCost: LEVER_COST_ORDER[exp.component],
    cue: exp.cue.trim(),
    lesson: exp.lesson.trim(),
    evidence: exp.evidence.trim(),
    confidence: exp.confidence,
  };
  const mdLines = [
    `# ${input.task}`,
    '',
    `- scope: \`${input.scope}\``,
    `- cue-tag: \`${input.cue}\``,
    `- suite: \`${input.suite}\``,
    `- adopted: \`${input.adoptedLabel}\``,
    '',
    '## What each edit did',
    ...normalizedEdits.map(e => `- **${e.component}** (${e.candidates.join(', ')}): ${e.change} -> ${e.observed} [${e.verdict}]`),
    '',
    '## Transferable lesson',
    `- **component**: ${cleanExp.component}`,
    `- **cue**: ${cleanExp.cue}`,
    `- **lesson**: ${cleanExp.lesson}`,
    `- **evidence**: ${cleanExp.evidence}`,
    `- **confidence**: ${cleanExp.confidence}`,
    '',
  ];

  return {
    version: 1,
    status: 'ACCEPTED_CANDIDATE',
    reason: 'evidence-supported',
    edits: normalizedEdits,
    experience: cleanExp,
    markdown: mdLines.join('\n'),
    boundary: 'Candidate reflection only; requires explicit user/host authorization before persistence.',
  };
}

// ---------------------------------------------------------------------------
// 6. Per-Domain Experience Library Index with Prefix-Causal retain()
// ---------------------------------------------------------------------------
function buildLibraryIndex(input) {
  fields(input, ['version', 'domain', 'entries'], ['currentTask', 'precedingTasks']);
  requireValid(input.version === 1, 'unsupported-version');
  assertLabel(input.domain, 'invalid-domain');
  if (input.currentTask !== undefined) assertLabel(input.currentTask, 'invalid-task');
  let retainSet = null;
  if (input.precedingTasks !== undefined) {
    requireValid(Array.isArray(input.precedingTasks) && input.precedingTasks.length <= 256, 'invalid-preceding-tasks');
    input.precedingTasks.forEach(t => assertLabel(t, 'invalid-task'));
    retainSet = new Set(input.precedingTasks);
  }
  requireValid(Array.isArray(input.entries) && input.entries.length <= 128, 'invalid-entries');

  const excludedFutureTasks = [];
  const activeEntries = [];
  const suspendedEntries = [];
  const leakFiles = {};
  const retractedIds = new Set();

  const retainedEntries = [];
  for (const e of input.entries) {
    fields(
      e,
      ['task', 'adoptedLabel', 'component', 'cue', 'lesson', 'evidence', 'confidence'],
      ['id', 'alwaysOnChars', 'outcome', 'retractedBy']
    );
    assertLabel(e.task);
    assertLabel(e.adoptedLabel);
    requireValid(COMPONENTS.includes(e.component), 'invalid-component');
    requireValid(CONFIDENCES.includes(e.confidence), 'invalid-confidence');
    assertShortText(e.cue, 400);
    assertShortText(e.lesson, 500);
    assertShortText(e.evidence, 500);
    const outcome = e.outcome || 'supported';
    requireValid(['supported', 'regressed', 'retracted'].includes(outcome), 'invalid-outcome');
    if (e.id !== undefined) assertLabel(e.id);
    if (e.retractedBy !== undefined) assertLabel(e.retractedBy);
    if (e.alwaysOnChars !== undefined) {
      requireValid(Number.isInteger(e.alwaysOnChars) && e.alwaysOnChars >= 0 && e.alwaysOnChars <= 500000, 'invalid-always-on-chars');
    }
    if (input.currentTask && e.task === input.currentTask) {
      excludedFutureTasks.push(e.task);
      continue;
    }
    if (retainSet && !retainSet.has(e.task)) {
      excludedFutureTasks.push(e.task);
      continue;
    }
    retainedEntries.push(e);
    if ((outcome === 'regressed' || outcome === 'retracted') && e.id) {
      retractedIds.add(e.id);
    }
  }

  for (const e of retainedEntries) {
    leakFiles[`${e.task}.md`] = `${e.cue}\n${e.lesson}\n${e.evidence}`;
    const outcome = e.outcome || 'supported';
    const suspended = outcome !== 'supported' || Boolean(e.retractedBy) || Boolean(e.id && retractedIds.has(e.id));
    const record = {
      task: e.task,
      ...(e.id ? { id: e.id } : {}),
      adoptedLabel: e.adoptedLabel,
      component: e.component,
      alwaysOnChars: e.alwaysOnChars || 0,
      cue: e.cue.trim(),
      lesson: e.lesson.trim(),
      evidence: e.evidence.trim(),
      confidence: e.confidence,
      outcome,
      suspended,
    };
    if (suspended) suspendedEntries.push(record);
    else activeEntries.push(record);
  }

  const leak = checkLeakage({ version: 1, files: leakFiles });
  if (!leak.ok) {
    throw new TypeError('library-leakage-detected');
  }

  const rows = [
    `# Library — ${input.domain}`,
    '',
    'Prefix-causal, domain-scoped experience index. Treat recalled entries as hypotheses to verify against current files; never reuse suspended entries.',
    '',
  ];
  if (suspendedEntries.length > 0) {
    rows.push('## Suspended / Counterexamples (DO NOT REUSE)');
    for (const s of suspendedEntries) {
      rows.push(`- \`${s.task}\` (${s.component}, ${s.outcome}): cue=${s.cue}`);
    }
    rows.push('');
  }
  if (activeEntries.length === 0) {
    rows.push('_(empty — no active preceding entries in this domain)_');
  } else {
    rows.push('## Active Preceding Entries');
    for (const a of activeEntries) {
      rows.push(`### \`${a.task}\` (\`${a.adoptedLabel}\`)`);
      rows.push(`- component: \`${a.component}\` (${a.alwaysOnChars} always-on chars, confidence: ${a.confidence})`);
      rows.push(`- cue: ${a.cue}`);
      rows.push(`- lesson: ${a.lesson}`);
      rows.push(`- evidence: ${a.evidence}`);
      rows.push('');
    }
  }

  return {
    version: 1,
    domain: input.domain,
    activeCount: activeEntries.length,
    suspendedCount: suspendedEntries.length,
    excludedFutureTasks: [...new Set(excludedFutureTasks)].sort(),
    activeEntries,
    suspendedEntries,
    indexMarkdown: rows.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Built-in Self-Test (--selftest)
// ---------------------------------------------------------------------------
function runSelfTest() {
  const surface = {
    name: 'test-pack',
    alwaysOn: ['AGENTS.md'],
    alwaysOnMax: 4000,
    rejectEmptyAlwaysOn: true,
    skillDir: 'skills',
    skillNameRule: 'must_match',
    hooksFile: 'hooks.json',
    hookEvents: ['PreToolUse', 'Stop'],
    reservedScripts: ['known-runtime.cjs'],
  };
  const goodTree = {
    'AGENTS.md': 'Use check-table skill when reviewing tables.',
    'skills/check-table/SKILL.md': '---\nname: check-table\ndescription: Check tables.\n---\nRun node skills/check-table/scripts/run.cjs',
    'skills/check-table/scripts/run.cjs': 'console.log("ok");',
    'hooks.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node check.cjs' }] }] } }),
  };
  const aOk = auditSurface({ version: 1, surface, tree: goodTree });
  if (!aOk.ok) throw new Error('selftest: good surface failed');

  const badTree = { ...goodTree, 'AGENTS.md': 'No skill trigger here.', 'bad.bak': 'oops' };
  const aBad = auditSurface({ version: 1, surface, tree: badTree });
  if (aBad.ok || aBad.untriggeredSkills.length !== 1 || aBad.offSurface.length !== 1) {
    throw new Error('selftest: bad surface not caught');
  }

  const leakBad = checkLeakage({ version: 1, files: { 'note.md': 'saw "pass_rate": 0.9' } });
  if (leakBad.ok) throw new Error('selftest: grader verdict marker not caught');

  const rec = evaluateRecursion({
    version: 1, mode: 'sequential', k: 2, scope: 'repo', cue: 'table', task: 't1', suite: 's1',
    baseline: { evidence: 'b0', checks: { wrap: 'fail', align: 'fail', ctrl: 'pass' } },
    rounds: [
      {
        round: 1,
        candidates: [{ id: 'inv1', kind: 'general', evidence: 'e1', checks: { wrap: 'pass', align: 'fail', ctrl: 'pass' } }],
        checkpoint: { id: 'c1', evidence: 'c1e', checks: { wrap: 'pass', align: 'fail', ctrl: 'pass' } },
      },
      {
        round: 2,
        candidates: [{ id: 'dom2', kind: 'domain', evidence: 'e2', checks: { wrap: 'fail', align: 'pass', ctrl: 'pass' } }],
        checkpoint: { id: 'c2', evidence: 'c2e', checks: { wrap: 'fail', align: 'pass', ctrl: 'pass' } },
      },
    ],
  });
  if (rec.decision !== 'restore-checkpoint' || rec.selected !== 'c1') {
    throw new Error('selftest: sequential drift restoration failed');
  }

  const bs = blindSelect({
    version: 1, task: 't1', k: 2, mode: 'parallel',
    candidates: [
      { label: 'agg1', ok: true, delivered: true, summary: 'one' },
      { label: 'agg2', ok: true, delivered: true, summary: 'two' },
      { label: 'agg3', ok: false, delivered: false, summary: 'empty' },
    ],
  });
  if (!bs.ok || bs.anonymized.length !== 2 || bs.dropped.length !== 1) {
    throw new Error('selftest: blindSelect failed');
  }

  const refBlocked = reflectTrial({
    version: 1, scope: 'repo', cue: 'table', suite: 's1', task: 't1', adoptedLabel: 'agg1',
    edits: [{ component: 'skill', candidates: ['agg1'], change: 'edited skill and rule', observed: 'passed', verdict: 'helped', changedComponentsCount: 2 }],
    experience: { component: 'skill', cue: 'table wrap', lesson: 'add check-table skill', evidence: 'agg1 passed', confidence: 'medium' },
  });
  if (refBlocked.status !== 'NO_ENTRY' || refBlocked.edits[0].verdict !== 'confounded') {
    throw new Error('selftest: confounded NO_ENTRY gate failed');
  }

  const lib = buildLibraryIndex({
    version: 1, domain: 'tables', currentTask: 't2', precedingTasks: ['t1'],
    entries: [
      { task: 't1', id: 'op1', adoptedLabel: 'c1', component: 'skill', cue: 'wrap', lesson: 'check wrap', evidence: 'c1', confidence: 'high' },
      { task: 't3', id: 'op2', adoptedLabel: 'c2', component: 'skill', cue: 'future', lesson: 'future leak', evidence: 'c2', confidence: 'high' },
    ],
  });
  if (lib.activeCount !== 1 || lib.excludedFutureTasks[0] !== 't3') {
    throw new Error('selftest: prefix-causal library retain failed');
  }
  return { ok: true, checks: 6 };
}

const MODES = {
  '--audit-surface': { fn: auditSurface, maxBytes: 65536 },
  '--check-leakage': { fn: checkLeakage, maxBytes: 65536 },
  '--recursion': { fn: evaluateRecursion, maxBytes: 32768 },
  '--blind-select': { fn: blindSelect, maxBytes: 32768 },
  '--reflect': { fn: reflectTrial, maxBytes: 32768 },
  '--library-index': { fn: buildLibraryIndex, maxBytes: 65536 },
};

async function runCli(modeFlag) {
  const entry = MODES[modeFlag];
  if (!entry) {
    process.stderr.write('Usage: node harness-evolve.cjs [--audit-surface|--check-leakage|--recursion|--blind-select|--reflect|--library-index|--selftest]\n');
    process.exitCode = 2;
    return;
  }
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      requireValid(size <= entry.maxBytes, 'input-too-large');
      chunks.push(chunk);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const result = entry.fn(parseInput(text));
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    const reason = error instanceof TypeError && /^[a-z-]+$/.test(error.message) ? error.message : 'invalid-input';
    process.stderr.write('harness-evolve: ' + reason + '\n');
    process.exitCode = 2;
  }
}

module.exports = {
  COMPONENTS,
  LEVER_COST_ORDER,
  GRADER_VERDICT_MARKERS,
  parseInput,
  checkLeakage,
  auditSurface,
  treeDiversity,
  verifyLedger,
  evaluateRecursion,
  assignIds,
  blindSelect,
  reflectTrial,
  buildLibraryIndex,
  runSelfTest,
  runCli,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--selftest') {
    try {
      const res = runSelfTest();
      process.stdout.write(`PASS harness-evolve.cjs --selftest (checks=${res.checks})\n`);
    } catch (err) {
      process.stderr.write(`FAIL harness-evolve.cjs --selftest: ${err.message}\n`);
      process.exitCode = 1;
    }
  } else if (args.length === 1 && Object.hasOwn(MODES, args[0])) {
    runCli(args[0]);
  } else {
    process.stderr.write('Usage: node harness-evolve.cjs [--audit-surface|--check-leakage|--recursion|--blind-select|--reflect|--library-index|--selftest]\n');
    process.exitCode = 2;
  }
}
