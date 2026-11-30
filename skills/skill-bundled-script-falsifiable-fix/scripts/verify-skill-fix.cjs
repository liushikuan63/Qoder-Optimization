#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const rows = [];
let seq = 0;
function add(cellId, name, ok, detail) {
  rows.push({ i: ++seq, cell: cellId, name, ok: !!ok, detail: detail == null ? '' : String(detail).replace(/\s+/g, ' ').slice(0, 220) });
}
function fatal(msg) {
  console.log('FATAL  ' + msg);
  process.exit(2);
}
function md5(file) {
  return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
}
function rel(root, p) { return path.relative(root, p).split('\\').join('/'); }
function walk(root, out, base) {
  base = base || root;
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    const abs = path.join(root, ent.name);
    if (ent.isDirectory()) walk(abs, out, base);
    else out.push(rel(base, abs));
  }
  return out;
}
function compile(pattern) {
  try { return new RegExp(pattern); } catch (e) { return null; }
}
function chars(s) { return Array.from(s || '').length; }

function main() {
  const argv = process.argv.slice(2);
  let specPath = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--spec') specPath = argv[++i];
    else if (argv[i] === '--keep') process.env.KEEP_WORKDIR = '1';
  }
  if (!specPath) fatal('usage: node verify-skill-fix.cjs --spec <spec.json> [--keep]');
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  const skillDir = path.resolve(spec.skillDir);
  if (!fs.existsSync(skillDir)) fatal('skillDir not found: ' + skillDir);
  const skillName = path.basename(skillDir);
  const delivery = (spec.delivery && spec.delivery.files) || [];

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-fix-'));
  const childEnv = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH };
  for (const k of spec.envAllow || []) if (process.env[k] != null) childEnv[k] = process.env[k];

  for (const f of spec.fixtures || []) {
    const abs = path.join(workDir, f.file);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content.replace(/\\r/g, '\r'), 'utf8');
  }

  const captured = [];
  function runCase(c, root) {
    const script = path.isAbsolute(c.cmd[0]) ? c.cmd[0] : path.join(root || skillDir, c.cmd[0]);
    const r = spawnSync(process.execPath, [script].concat(c.cmd.slice(1)), {
      cwd: workDir, env: childEnv, encoding: 'utf8', windowsHide: true,
    });
    if (r.error) return { code: -1, out: 'spawn error: ' + r.error.message };
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
  }

  function checkCase(cellId, c, root) {
    const r = runCase(c, root);
    captured.push(r.out);
    const problems = [];
    if (c.expectExit != null && r.code !== c.expectExit) problems.push('exit ' + r.code + ' != ' + c.expectExit);
    for (const m of c.mustMatch || []) {
      const re = compile(m);
      if (!re) problems.push('bad regex ' + m);
      else if (!re.test(r.out)) problems.push('missing ' + m);
    }
    for (const m of c.mustNotMatch || []) {
      const re = compile(m);
      if (!re) problems.push('bad regex ' + m);
      else if (re.test(r.out)) problems.push('present ' + m);
    }
    add(cellId, c.name, problems.length === 0, problems.join('; ') || ('exit=' + r.code));
    return r;
  }

  const syntax = (spec.scriptsToCheck || delivery).filter((f) => /\.(cjs|js|mjs)$/.test(f));
  for (const f of syntax) {
    const abs = path.join(skillDir, f);
    if (!fs.existsSync(abs)) { add('syntax', f, false, 'file missing'); continue; }
    const r = spawnSync(process.execPath, ['--check', abs], { cwd: workDir, env: childEnv, encoding: 'utf8', windowsHide: true });
    add('syntax', f, r.status === 0, r.status === 0 ? 'node --check 0' : String(r.stderr || r.stdout || 'exit ' + r.status));
  }

  for (const c of spec.cases || []) checkCase(c.cell || 'case', c, null);

  const baseline = {};
  for (const f of delivery) if (fs.existsSync(path.join(skillDir, f))) baseline[f] = md5(path.join(skillDir, f));

  let mutated = 0;
  for (const mut of spec.mutations || []) {
    const root = path.join(workDir, 'mut-' + (++mutated));
    fs.mkdirSync(root, { recursive: true });
    for (const f of walk(skillDir, [])) {
      const abs = path.join(root, f);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.copyFileSync(path.join(skillDir, f), abs);
    }
    const target = path.join(root, mut.target);
    if (!fs.existsSync(target)) { add('mutation', mut.name, false, 'target missing: ' + mut.target); continue; }
    const src = fs.readFileSync(target, 'utf8');
    const hits = src.split(mut.from).length - 1;
    if (hits !== 1) { add('mutation', mut.name, false, 'anchor hits=' + hits + ' (need exactly 1)'); continue; }
    fs.writeFileSync(target, src.split(mut.from).join(mut.to), 'utf8');
    const base = (spec.cases || []).find((x) => x.name === mut.case);
    if (!base) { add('mutation', mut.name, false, 'case not found: ' + mut.case); continue; }
    checkCase('mutation', {
      name: mut.name + ' <- ' + mut.case, cmd: base.cmd,
      expectExit: mut.expectExit, mustMatch: mut.mustMatch, mustNotMatch: mut.mustNotMatch,
    }, root);
  }

  let integrityRed = false;
  for (const f of Object.keys(baseline)) {
    const abs = path.join(skillDir, f);
    const now = fs.existsSync(abs) ? md5(abs) : 'gone';
    if (now !== baseline[f]) { integrityRed = true; add('integrity', 'md5 stable ' + f, false, baseline[f] + ' -> ' + now); }
  }
  if (!integrityRed) add('integrity', 'md5 stable', true, Object.keys(baseline).length + ' delivery file(s) unchanged across mutation runs');

  for (const s of spec.leaks || []) {
    const n = captured.filter((o) => o.indexOf(s) !== -1).length;
    add('leak', 'no ' + s.slice(0, 20), n === 0, n === 0 ? captured.length + ' output(s) clean' : 'found in ' + n + ' output(s)');
  }

  const fm = { name: null, desc: '', quoted: false, bodyLines: 0, why: [] };
  const skillMd = path.join(skillDir, 'SKILL.md');
  if (!fs.existsSync(skillMd)) fm.why.push('SKILL.md missing');
  else {
    const text = fs.readFileSync(skillMd, 'utf8');
    const lines = text.split(/\r?\n/);
    if (lines[0] !== '---') fm.why.push('frontmatter must open with ---');
    else {
      const end = lines.indexOf('---', 1);
      if (end < 0) fm.why.push('frontmatter never closes');
      else {
        const block = lines.slice(1, end).join('\n');
        const nm = block.match(/^name:\s*(.+)$/m);
        const de = block.match(/^description:\s*(.+)$/m);
        fm.name = nm ? nm[1].trim() : null;
        if (de) {
          fm.desc = de[1].trim();
          fm.quoted = /^".*"$/.test(fm.desc);
          if (fm.quoted) fm.desc = fm.desc.slice(1, -1);
        }
        if (!fm.desc) fm.why.push('description missing');
        if (/\r/.test(text)) fm.why.push('CR bytes present in SKILL.md');
        if (!fm.name) fm.why.push('name missing');
        fm.bodyLines = lines.length - end - 1;
      }
    }
  }
  const want = spec.frontmatter || {};
  add('meta', 'frontmatter parse', fm.why.length === 0, fm.why.join('; ') || 'name=' + fm.name);
  if (fm.why.length === 0) {
    add('meta', 'name matches folder', fm.name === (want.name || skillName), 'name=' + fm.name);
    const len = chars(fm.desc);
    const max = want.descMaxLen || 1024;
    const min = want.descMinLen || 0;
    add('meta', 'description length', len >= min && len <= max, len + ' chars (budget ' + min + '..' + max + ')');
    add('meta', 'description single-line quoted', fm.quoted && fm.desc.indexOf('\n') < 0, fm.quoted ? 'ok' : 'wrap in double quotes');
    for (const k of want.mustContain || []) {
      const hit = fm.desc.indexOf(k) !== -1;
      add('meta', 'desc keeps clue ' + k.slice(0, 18), hit, hit ? 'present' : 'MISSING exclusive routing clue');
    }
    for (const k of want.mustNotContain || []) {
      const hit = fm.desc.indexOf(k) !== -1;
      add('meta', 'desc lacks ' + k.slice(0, 18), !hit, hit ? 'present' : 'absent');
    }
    add('meta', 'body under cap', fm.bodyLines < (want.bodyMaxLines || 500), fm.bodyLines + ' body lines');
  }

  const body = fs.existsSync(skillMd) ? fs.readFileSync(skillMd, 'utf8') : '';
  const re = /(?<![\w./-~])(?:references|scripts|assets)\/[\w.\-\u4e00-\u9fa5]+/g;
  const refs = [];
  let m;
  while ((m = re.exec(body)) !== null) if (refs.indexOf(m[0]) === -1) refs.push(m[0]);
  for (const r of refs) {
    const ok = fs.existsSync(path.join(skillDir, r));
    add('meta', 'ref ' + r, ok, ok ? 'exists' : 'DANGLING');
  }

  const actual = walk(skillDir, []).sort();
  const expect = delivery.slice().sort();
  const extras = actual.filter((f) => expect.indexOf(f) === -1);
  const missing = expect.filter((f) => actual.indexOf(f) === -1);
  add('meta', 'package inventory', extras.length === 0 && missing.length === 0,
    extras.length === 0 && missing.length === 0 ? actual.length + ' delivery file(s)' : 'extra[' + extras.join(',') + '] missing[' + missing.join(',') + ']');

  const todoMarker = new RegExp(['TO', 'DO:'].join(''));
  const todos = actual.filter((f) => {
    try { return todoMarker.test(fs.readFileSync(path.join(skillDir, f), 'utf8')); } catch (e) { return false; }
  });
  add('meta', 'no TODO markers', todos.length === 0, todos.length === 0 ? 'clean' : 'in ' + todos.join(','));

  if (!process.env.KEEP_WORKDIR) fs.rmSync(workDir, { recursive: true, force: true });

  for (const r of rows) console.log((r.ok ? 'GREEN' : 'RED  ') + '  [' + r.cell + '] ' + r.name + '  ' + r.detail);
  const red = rows.filter((r) => !r.ok).length;
  console.log('SUMMARY  ' + (rows.length - red) + ' green / ' + red + ' red  workDir=' + (process.env.KEEP_WORKDIR ? workDir : 'removed'));
  process.exit(red === 0 ? 0 : 1);
}

try { main(); } catch (e) { fatal(e && e.message ? e.message : String(e)); }
