#!/usr/bin/env node
// T-01 / F1 / A3 / A4: single description parser + differential criterion.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseDescription } = require('./skill-description.cjs');

const ROOT = path.resolve(__dirname, '..');
let fail = 0;
const check = (label, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' :: ' + detail : ''}`); if (!ok) fail++; };
const fm = (body) => `---\nname: probe\n${body}\nversion: 1.0.0\n---\n\n# body\n`;

// ---- unit: scalar styles ----
check('plain 单行', parseDescription(fm('description: hello world')) === 'hello world');
check('块标量描述去掉格式标记并保留内容', parseDescription(fm('description: |\n  first\n\n  Context: second')) === 'first Context: second');
check('折叠描述里的引号是正文', parseDescription(fm('description: >-\n  "title"\n  words')) === '"title" words');
check('双引号剥除', parseDescription(fm('description: "hello world"')) === 'hello world');
check('双引号 \\\\ 解码', parseDescription(fm('description: "path D:\\\\Program\\\\x"')) === 'path D:\\Program\\x');
check('双引号 \\n 解码', parseDescription(fm('description: "a\\nb"')) === 'a\nb');
check('双引号 \\uXXXX 解码', parseDescription(fm('description: "caf\\u00e9"')) === 'café');
check('双引号 \\" 解码', parseDescription(fm('description: "say \\"hi\\""')) === 'say "hi"');
check("单引号 '' 转义", parseDescription(fm("description: 'it''s fine'")) === "it's fine");
check('多行 plain 折叠', parseDescription(fm('description: first line\n  second line')) === 'first line second line');
check('多行双引号折叠', parseDescription(fm('description: "first\n  second"')) === 'first second');
check('续行遇到下一个顶层键即停', parseDescription(fm('description: only this\nmetadata:\n  category: x')) === 'only this');

// ---- unit: error paths (must throw, never return a half value) ----
const throws = (body) => { try { parseDescription(body); return false; } catch (e) { return true; } };
check('缺 frontmatter 抛错', throws('# no frontmatter\ndescription: x'));
check('缺 description 抛错', throws(fm('version: 1.0.0')));
check('空 description 抛错', throws(fm('description:')));
check('空块标量抛错', throws(fm('description: |')));
check('双引号未闭合抛错', throws(fm('description: "unterminated')));
check('非法转义抛错', throws(fm('description: "bad \\q escape"')));

// ---- differential: catalog vs unified parser over the whole corpus ----
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.json'), 'utf8'));
const byId = new Map(catalog.entries.map(e => [e.id, e]));
const dirs = fs.readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
let compared = 0; const drift = [];
for (const d of dirs) {
  const f = path.join(ROOT, 'skills', d, 'SKILL.md');
  if (!fs.existsSync(f)) continue;
  let value; try { value = parseDescription(fs.readFileSync(f, 'utf8')); } catch (e) { drift.push({ skill: d, error: e.code }); continue; }
  const e = byId.get('skill:' + d);
  if (!e) { drift.push({ skill: d, error: 'NOT_IN_CATALOG' }); continue; }
  compared++;
  if (e.description !== value) drift.push({ skill: d, catalogLen: e.description.length, parsedLen: value.length });
}
// F85：空语料时 drift=[] 恒真 ⇒ 差分判据形同不存在（2026-11-12 probe-f83-85 A 修前：compared=0 仍 PASS）。
// compared>0 是这条判据的前置：没比过任何一条就不许判绿。
check('全量语料 catalog 与统一解析一致（差分判据）', compared > 0 && drift.length === 0, `compared=${compared} drift=${JSON.stringify(drift.slice(0, 6))}`);

// ---- differential: the enforcer's own descOf must equal the unified parser ----
// F85：只查「源码里出现过 skill-description.cjs」＝注释里提一句也算共用真源（假绿）。
// F88：改成「有 require(」仍然不够——旧正则直接扫全文，`// const d = require('./skill-description.cjs')`
//      同样命中，而当时的负对照只测「提路径不带 require(」，照不到「require 被注释掉」。
//      修前取证 D:/tmp/qo-f88/probe-old.cjs：三个执行器把真 require 行注释/块注释/塞进字符串后
//      旧判据全部仍判 true（HOLES=3/3）。现在先做字符扫描：注释与正则字面量整段抹成空格，
//      字符串字面量保留原文但记下区间；require 调用只有起点落在代码上下文（不在任何字符串区间内）才算。
//      行为层面的证据仍是下面 M1/M2 的三处一致差分（那才是判据本体），这里是「不许退回自带裸正则」的守门。
function codeRequireCalls(src, moduleFile) {
  const n = src.length;
  const clean = src.split('');
  const strings = [];
  const OPS = new Set('(,=:[!&|?{};+-*%~^<>'.split(''));
  const KEYWORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else', 'do', 'yield', 'await']);
  const blank = (a, b) => { for (let k = a; k < b && k < n; k++) if (clean[k] !== '\n') clean[k] = ' '; };
  let prev = '', word = '', i = 0;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { let j = i; while (j < n && src[j] !== '\n') j++; blank(i, j); i = j; continue; }
    if (c === '/' && d === '*') { let j = i + 2; while (j < n && !(src[j] === '*' && src[j + 1] === '/')) j++; blank(i, Math.min(n, j + 2)); i = Math.min(n, j + 2); continue; }
    if (c === '"' || c === "'" || c === '`') {
      // 模板串里的 ${...} 也按字符串处理（其中的 require 会被漏判＝fail-closed，不会假绿）
      let j = i + 1;
      while (j < n) { if (src[j] === '\\') { j += 2; continue; } if (src[j] === c) { j++; break; } j++; }
      j = Math.min(n, j); strings.push([i, j]); i = j; prev = c; word = ''; continue;
    }
    if (c === '/' && (prev === '' || OPS.has(prev) || KEYWORDS.has(word))) {
      let j = i + 1, inClass = false;
      while (j < n) {
        const ch = src[j];
        if (ch === '\\') { j += 2; continue; }
        if (ch === '\n') break;
        if (ch === '[') inClass = true; else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { j++; break; }
        j++;
      }
      while (j < n && /[a-z]/.test(src[j])) j++;
      blank(i, j); i = j; prev = '/'; word = ''; continue;
    }
    if (/[A-Za-z0-9_$]/.test(c)) { word += c; prev = c; i++; continue; }
    if (/\s/.test(c)) { if (KEYWORDS.has(word)) { prev = ''; word = ''; } i++; continue; }
    word = ''; prev = c; i++;
  }
  const text = clean.join('');
  const esc = moduleFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('require\\(\\s*[\'"][^\'"]*' + esc + '[\'"]\\s*\\)', 'g');
  const hits = [];
  for (const m of text.matchAll(re)) {
    const at = m.index;
    if (strings.some(([a, b]) => at >= a && at < b)) continue;
    hits.push(m[0]);
  }
  return hits;
}
const requiresRealSource = (src) => codeRequireCalls(src, 'skill-description.cjs').length > 0;
const verifySrc = fs.readFileSync(path.join(ROOT, 'scripts/share-package-verify.cjs'), 'utf8');
const extrasSrc = fs.readFileSync(path.join(ROOT, 'scripts/pack-share-extras.cjs'), 'utf8');
const collSrc = fs.readFileSync(path.join(ROOT, 'scripts/skill-collisions.cjs'), 'utf8');

// F88 判据自测：正反双向夹具 + 扫描器不被「带引号的正则字面量 / URL 里的 //」带偏
check('F88 正对照：真 require 调用算共用真源', requiresRealSource('const d = require(\'./skill-description.cjs\');\n'));
check('F88 负对照：只在注释里提路径不算 require', !requiresRealSource('// 详见 skill-description.cjs\nconst x = 1;\n'));
check('F88 负对照：行注释里的 require 不算', !requiresRealSource('// const d = require(\'./skill-description.cjs\');\nconst x = 1;\n'));
check('F88 负对照：块注释里的 require 不算', !requiresRealSource('/* const d = require(\'./skill-description.cjs\'); */\nconst x = 1;\n'));
check('F88 负对照：字符串里的 require 文本不算', !requiresRealSource('const s = "require(\'./skill-description.cjs\')";\n'));
check('F88 扫描器抗干扰：带引号正则 + URL 双斜杠之后仍认出真 require',
  requiresRealSource('const re = /["\']/; const u = \'https://x//y\';\nconst d = require(\'./skill-description.cjs\');\n'));

// F88 变异证明（用真实执行器源码，不是玩具夹具）：把那一行真 require 注释掉，判据必须翻红
const REQ_LINE = /^.*require\('\.\/skill-description\.cjs'\).*$/m;
const reqLineHits = (verifySrc.match(new RegExp(REQ_LINE.source, 'gm')) || []).length;
check('F88 变异前提：执行器里真 require 恰好 1 行（否则变异打空＝负对照恒真）', reqLineHits === 1, `hits=${reqLineHits}`);
const mutLine = verifySrc.replace(REQ_LINE, (m) => '// ' + m.trim());
const mutBlock = verifySrc.replace(REQ_LINE, (m) => '/* ' + m.trim() + ' */');
check('F88 变异证明：行注释掉真 require 后必须判红', mutLine !== verifySrc && requiresRealSource(verifySrc) && !requiresRealSource(mutLine));
check('F88 变异证明：块注释包住真 require 后必须判红', mutBlock !== verifySrc && !requiresRealSource(mutBlock));

check('执行器已改为共用真源（真的 require，且不再自带裸正则）', requiresRealSource(verifySrc) && !/t\.match\(\/\^description:\\s\*\(\.\+\)\$\/m\)/.test(verifySrc));
check('生产者已改为共用真源（真的 require）', requiresRealSource(extrasSrc));
check('碰撞扫描已改为共用真源（真的 require）', requiresRealSource(collSrc));

// ---- mutation control: the OLD enforcer regex must disagree on the quoted corpus ----
const oldEnforcer = (text) => (text.match(/^description:\s*(.+)$/m) || [])[1] || null;
let oldDiff = 0;
for (const d of dirs) {
  const f = path.join(ROOT, 'skills', d, 'SKILL.md');
  if (!fs.existsSync(f)) continue;
  const t = fs.readFileSync(f, 'utf8');
  let v; try { v = parseDescription(t); } catch (e) { continue; }
  if (oldEnforcer(t) !== v) oldDiff++;
}
check('变异负对照：旧执行器裸正则与真源分歧数 > 0（证明判据能失败）', oldDiff > 0, `oldDiff=${oldDiff}`);

// ---- length headroom report (contract is String.length) ----
const capsSrc = fs.readFileSync(path.join(ROOT, 'scripts/skills-doctor.cjs'), 'utf8');
const capsBlock = (capsSrc.match(/const DESC_CARRIERS = \{([\s\S]*?)\n\};/) || [])[1] || '';
const caps = {}; for (const m of capsBlock.matchAll(/'([a-z0-9-]+)':\s*\{\s*max:\s*(\d+)/g)) caps[m[1]] = Number(m[2]);
let over = 0;
for (const d of dirs) {
  const f = path.join(ROOT, 'skills', d, 'SKILL.md');
  if (!fs.existsSync(f)) continue;
  let v; try { v = parseDescription(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
  if (v.length > (caps[d] || 300)) over++;
}
check('按载体上限无超限描述', over === 0, `over=${over}`);

// ---- T-01 补：astral 字符（契约口径＝String.length，即 UTF-16 码元，不是码点数）----
const astral = parseDescription(fm('description: "a\\ud83d\\ude00b"'));
const astralWant = 'a' + String.fromCodePoint(0x1F600) + 'b';
check('astral \\uD83D\\uDE00 正确解码', astral === astralWant, JSON.stringify(astral));
check('astral 长度按 UTF-16 计＝4（码点数是 3，口径不能混）', astral.length === 4, 'len=' + astral.length);

// ---- T-01 补：多行 description 三处同一结论（契约＝折叠拼接；不是拒绝、也不是取首行）----
// 三处＝执行器 share-package-verify、生产者 pack-share-extras、碰撞扫描 skill-collisions。
// 判别力来自 M2：首行 299 字符、折叠后 301 ⇒ 取首行的实现会判绿，折叠的实现必须判红。
const extras = require('./pack-share-extras.cjs');
const VERIFY = path.join(ROOT, 'scripts', 'share-package-verify.cjs');
const COLL = path.join(ROOT, 'scripts', 'skill-collisions.cjs');
const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), 'desc-threeway-'));
const SK = 'probe-skill';
const skillMd = (l1, l2) => `---\nname: ${SK}\ndescription: ${l1}\n  ${l2}\nversion: 1.0.0\n---\n\n# body\n`;
function verifyPkg(tag, text) {
  const dir = path.join(tmp3, tag);
  fs.mkdirSync(path.join(dir, 'skills', SK), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', SK, 'SKILL.md'), text);
  for (const f of ['VERSION', 'README-安装说明.md', 'Qoder-AI编码通用规则.md', 'INDEX.md']) fs.writeFileSync(path.join(dir, f), 'x\n');
  fs.writeFileSync(path.join(dir, 'skills-manifest.json'), JSON.stringify({ total: 1, skills: [] }));
  // F90/F91：夹具必须带一条真实 shipped 来源。原来 entries:[]，执行器加「空集不算通过」守门后
  // 立刻把 M1 拖红（实测 FAIL 2）——exit 码是「描述合规」的代理，夹具里别的红会让代理失真。
  fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
    counts: { skill: 1, command: 0, agent: 0, script: 0 },
    entries: [{ id: 'skill:' + SK, status: 'shipped', source: `skills/${SK}/SKILL.md` }],
  }));
  return spawnSync(process.execPath, [VERIFY, dir], { encoding: 'utf8' });
}
function collisionsLen(text) {
  // 沙箱 HOME：只放这一个技能，于是 sum(cn) = desc.length + name.length + 4 可反解出解析长度。
  const home = path.join(tmp3, 'home-' + Math.random().toString(36).slice(2, 8));
  for (const side of ['.qoder', '.qoder-cn']) {
    const d = path.join(home, side, 'skills', SK);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), text);
  }
  const r = spawnSync(process.execPath, [COLL], { encoding: 'utf8', env: Object.assign({}, process.env, { HOME: home, USERPROFILE: home }) });
  const m = /CN 侧当前每轮注入≈(\d+) 字符/.exec(r.stdout || '');
  return m ? Number(m[1]) - SK.length - 4 : null;
}
const M1 = skillMd('x'.repeat(298), 'y');   // 折叠后 300
const M2 = skillMd('x'.repeat(299), 'y');   // 首行 299、折叠后 301
const want1 = 'x'.repeat(298) + ' y';
const want2 = 'x'.repeat(299) + ' y';
const f1 = path.join(tmp3, 'm1.md'); fs.writeFileSync(f1, M1);
const f2 = path.join(tmp3, 'm2.md'); fs.writeFileSync(f2, M2);
// 每处只跑一次，结果留变量：既避免重复 spawn，也让「三处一致」能拿真实判定来比。
const e1 = extras.descriptionOf(f1), e2 = extras.descriptionOf(f2);
const c1 = collisionsLen(M1), c2 = collisionsLen(M2);
const r1 = verifyPkg('m1', M1), r2 = verifyPkg('m2', M2);
check('多行 M1：生产者给出折叠值（精确比对，不只比长度）', e1 === want1, 'len=' + String(e1 || '').length);
check('多行 M1：碰撞扫描解析长度＝300', c1 === 300, 'got=' + c1);
check('多行 M1：执行器判绿 exit 0', r1.status === 0, 'exit=' + r1.status);
check('多行 M2：生产者折叠后精确等于 want2（301 字符，不是取首行 299）', e2 === want2, 'len=' + String(e2 || '').length);
check('多行 M2：碰撞扫描解析长度＝301', c2 === 301, 'got=' + c2);
check('多行 M2：执行器判红 exit 2（取首行的实现会在这里假绿）', r2.status === 2, 'exit=' + r2.status);
// F91：exit 码只是「描述是否合规」的**代理**，必须断言归因，否则夹具里任何别的红/绿都会冒充结论。
const failLines = (r) => String(r.stdout || '').split('\n').filter((l) => l.startsWith('FAIL'));
check('多行 M1：执行器一条 FAIL 都没有（exit 0 不是别道关卡凑出来的）', failLines(r1).length === 0, JSON.stringify(failLines(r1)));
check('多行 M2：执行器唯一 FAIL 来自 description 超限（红得可归因）',
  failLines(r2).length === 1 && /description 超限/.test(failLines(r2)[0]), JSON.stringify(failLines(r2)));
// 三处一致＝把三处对同一夹具的「是否合规」归一成布尔后必须相同。
// 旧写法比的是 want1.length===300 && want2.length===301，那是我自己算的常数，恒真、无判别力。
const compliant = (e, c, r) => [String(e || '').length <= 300, c !== null && c <= 300, r.status === 0];
const v1 = compliant(e1, c1, r1), v2 = compliant(e2, c2, r2);
check('多行三处判定一致（M1 三处同判合规 / M2 三处同判超限）',
  v1.every((x) => x === true) && v2.every((x) => x === false),
  'M1=' + JSON.stringify(v1) + ' M2=' + JSON.stringify(v2));
fs.rmSync(tmp3, { recursive: true, force: true });

// ---- T-01 补：余量 ≤5 字符的技能逐个复核仍合规 ----
const tight = [];
for (const d of dirs) {
  const f = path.join(ROOT, 'skills', d, 'SKILL.md');
  if (!fs.existsSync(f)) continue;
  let v; try { v = parseDescription(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
  const cap = caps[d] || 300;
  const head = cap - v.length;
  if (head <= 5) tight.push({ skill: d, cap, len: v.length, head });
}
tight.sort((a, b) => a.head - b.head);
check('余量 ≤5 的技能全部仍合规（headroom ≥ 0，且清单非空以免空集恒真）', tight.length > 0 && tight.every((t) => t.head >= 0), 'count=' + tight.length);
console.log('TIGHT_HEADROOM=' + tight.length + ' ' + JSON.stringify(tight));

console.log(fail ? `\nskill-description FAIL ${fail}` : '\nskill-description ALL PASS');
process.exitCode = fail ? 1 : 0;
