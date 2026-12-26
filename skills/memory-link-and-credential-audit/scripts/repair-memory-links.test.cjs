'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-memory-links-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, '.qoder');
  function put(name, content) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  }
  function run(mode, client = root) {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'repair-memory-links.cjs'), mode], {
      windowsHide: true,
      encoding: 'utf8',
      env: { ...process.env, USERPROFILE: home, HOME: home, QODER_HOME: client },
    });
    assert.ifError(result.error);
    return result;
  }
  put('scripts/backup-file.js', 'throw new Error("must not execute client code")');
  return { home, root, put, run };
}

test('repair only edits scanned tokens, retains CRLF and code examples, and backs up once', t => {
  const { root, put, run } = fixture(t);
  const code = [
    '`[[targte]]`', '``[[targte]]``', '```md', '[[targte]]', '```', '~~~', '[[targte]]', '~~~',
  ].join('\r\n');
  const original = '\uFEFF[[targte]] [[缺失记录]]\r\n' + code;
  const file = put('memory/MEMORY.md', original);
  put('memory/target.md', '---\nname: target-alt\n---\n');
  const scan = run('--scan');
  assert.equal(scan.status, 0, scan.stderr);
  assert.match(scan.stdout, /悬空链接: 2 条/);
  const candidates = run('--candidates');
  assert.equal(candidates.status, 0, candidates.stderr);
  assert.match(candidates.stdout, /target\.md/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'memory')).sort(), ['MEMORY.md', 'target.md']);
  const fix = run('--fix');
  assert.equal(fix.status, 0, fix.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), '\uFEFF[[target]] 缺失记录\r\n' + code);
  assert.match(run('--scan').stdout, /悬空链接: 0 条/);
  assert.equal(run('--fix').status, 0);
  const backups = fs.readdirSync(path.dirname(file)).filter(name => name.startsWith('MEMORY.md.bak.'));
  assert.equal(backups.length, 1);
  assert.equal(fs.readFileSync(path.join(root, 'memory', backups[0]), 'utf8'), original);
});

test('user and project aliases remain scoped, with explicit project paths resolving', t => {
  const { put, run } = fixture(t);
  put('memory/MEMORY.md', '[[指南]] [[projects/p/memory/guide]] [[projects/q/memory/guide.md]] [[guide]]');
  put('memory/intro.md', '---\nname: 指南\n---\n');
  for (const project of ['p', 'q']) {
    put('projects/' + project + '/memory/guide.md', '[[guide]] [[指南]]');
  }
  const scanned = run('--scan');
  assert.equal(scanned.status, 0, scanned.stderr);
  assert.match(scanned.stdout, /可解析链接: 7 条/);
  assert.match(scanned.stdout, /悬空链接: 1 条/);
  assert.match(scanned.stdout, /MEMORY\.md: \[\[guide\]\]/);
});

test('a selected client never falls back to another client or executes the selected scripts', t => {
  const { home, put, run } = fixture(t);
  const other = put('memory/MEMORY.md', '[[unrelated]]');
  const selected = path.join(home, '.qoder-cn');
  const file = put('../.qoder-cn/memory/MEMORY.md', '[[dangling]]');
  put('../.qoder-cn/scripts/backup-file.js', 'throw new Error("must not execute client code")');
  const fix = run('--fix', selected);
  assert.equal(fix.status, 0, fix.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), 'dangling');
  assert.equal(fs.readFileSync(other, 'utf8'), '[[unrelated]]');
});

test('ambiguous aliases are never redirected to the first file and malformed input aborts the batch', t => {
  const { put, run } = fixture(t);
  const index = put('memory/MEMORY.md', '[[shared]] [[shared.md]]');
  put('memory/left.md', '---\nname: shared\n---\n');
  put('memory/right.md', '---\nname: shared\n---\n');
  const broken = put('memory/other.md', Buffer.from([0xff]));
  assert.notEqual(run('--fix').status, 0);
  assert.equal(fs.readFileSync(index, 'utf8'), '[[shared]] [[shared.md]]');
  fs.writeFileSync(broken, '[[shared]]');
  const result = run('--fix');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(index, 'utf8'), 'shared shared.md');
  assert.equal(fs.readFileSync(broken, 'utf8'), 'shared');
});

test('rejects a linked memory directory before reading or writing it', t => {
  const { root, put, run } = fixture(t);
  const hidden = put('other/note.md', '[[private-example]]');
  fs.symlinkSync(path.dirname(hidden), path.join(root, 'memory'), process.platform === 'win32' ? 'junction' : 'dir');
  const scan = run('--scan');
  assert.notEqual(scan.status, 0);
  assert.doesNotMatch(scan.stdout, /private-example/);
  assert.notEqual(run('--fix').status, 0);
  assert.equal(fs.readFileSync(hidden, 'utf8'), '[[private-example]]');
});
