'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { plan, apply } = require('./prune-merged-skills.cjs');

function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-merged-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mk = (rel, content = 'x') => {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  };
  return { root, mk };
}

test('主技能与 references 副本就位时列为候选并归档', t => {
  const s = sandbox(t);
  // spring-boot-cache 已合并进 springboot-patterns
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'merged');
  s.mk('skills-library/springboot-patterns/SKILL.md', 'new');
  s.mk('skills-library/springboot-patterns/references/spring-boot-cache/SKILL.md', 'merged');
  // 负对照：非成员目录不得成为候选
  s.mk('skills-library/unrelated-skill/SKILL.md', 'keep');

  const result = plan(s.root);
  assert.deepStrictEqual(result.candidates, [{ tier: 'skills-library', member: 'spring-boot-cache', primary: 'springboot-patterns' }]);
  assert.ok(!result.candidates.some(c => c.member === 'unrelated-skill'));

  const dryArchive = path.join(s.root, '.backups');
  assert.ok(!fs.existsSync(dryArchive));
  const applied = apply(s.root, result);
  assert.ok(fs.existsSync(path.join(applied.archive, 'skills-library', 'spring-boot-cache', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(s.root, 'skills-library', 'spring-boot-cache')));
  assert.ok(fs.existsSync(path.join(s.root, 'skills-library', 'unrelated-skill', 'SKILL.md')));
});

test('主技能未就位时跳过且不移动旧目录', t => {
  const s = sandbox(t);
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'only-copy');
  const result = plan(s.root);
  assert.strictEqual(result.candidates.length, 0);
  assert.deepStrictEqual(result.skipped.map(x => [x.member, x.reason]), [['spring-boot-cache', 'primary-missing']]);
  assert.ok(fs.existsSync(path.join(s.root, 'skills-library', 'spring-boot-cache', 'SKILL.md')));
});

test('references 副本缺失（主技能在但未合并）也跳过', t => {
  const s = sandbox(t);
  s.mk('skills/spring-boot-cache/SKILL.md', 'old');
  s.mk('skills/springboot-patterns/SKILL.md', 'new');
  const result = plan(s.root);
  assert.strictEqual(result.candidates.length, 0);
  assert.strictEqual(result.skipped.length, 1);
});

test('两个根（skills 与 skills-library）各自独立判定', t => {
  const s = sandbox(t);
  s.mk('skills/spring-boot-cache/SKILL.md', 'merged');
  s.mk('skills/springboot-patterns/SKILL.md', 'new');
  s.mk('skills/springboot-patterns/references/spring-boot-cache/SKILL.md', 'merged');
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'old-stale-but-primary-absent');
  const result = plan(s.root);
  assert.deepStrictEqual(result.candidates.map(c => c.tier), ['skills']);
  assert.deepStrictEqual(result.skipped.map(c => c.tier), ['skills-library']);
});

function merged(t) {
  const s = sandbox(t);
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'same\n');
  s.mk('skills-library/springboot-patterns/SKILL.md', 'primary\n');
  s.mk('skills-library/springboot-patterns/references/spring-boot-cache/SKILL.md', 'same\n');
  return { ...s, member: path.join(s.root, 'skills-library/spring-boot-cache'), reference: path.join(s.root, 'skills-library/springboot-patterns/references/spring-boot-cache') };
}

for (const variant of ['body', 'script', 'extra-file', 'extra-directory', 'invalid-utf8', 'binary']) {
  test('完整树本地差异保留旧目录：' + variant, t => {
    const s = merged(t);
    if (variant === 'body') s.mk('skills-library/spring-boot-cache/SKILL.md', 'custom\n');
    else if (variant === 'script') {
      s.mk('skills-library/spring-boot-cache/scripts/probe.cjs', 'module.exports = 1;\n');
      s.mk('skills-library/springboot-patterns/references/spring-boot-cache/scripts/probe.cjs', 'module.exports = 2;\n');
    } else if (variant === 'extra-file') s.mk('skills-library/spring-boot-cache/local.md', 'local\n');
    else if (variant === 'extra-directory') fs.mkdirSync(path.join(s.member, 'local'));
    else {
      const file = variant === 'invalid-utf8' ? 'data.md' : 'data.bin';
      s.mk('skills-library/spring-boot-cache/' + file, Buffer.from([0x80, 0x0a]));
      s.mk('skills-library/springboot-patterns/references/spring-boot-cache/' + file, Buffer.from([0x81, 0x0a]));
    }
    const result = plan(s.root);
    assert.deepStrictEqual(result.candidates, []);
    assert.deepStrictEqual(result.skipped.map(item => item.reason), ['content-differs']);
    apply(s.root, result);
    assert.ok(fs.existsSync(path.join(s.member, 'SKILL.md')));
    assert.ok(!fs.existsSync(path.join(s.root, '.backups')));
  });
}

test('普通文本只允许 CRLF/LF 差异且归档保持原始字节', t => {
  const s = merged(t);
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'same\r\n');
  s.mk('skills-library/spring-boot-cache/data.bin', Buffer.from([0, 1, 2]));
  s.mk('skills-library/springboot-patterns/references/spring-boot-cache/data.bin', Buffer.from([0, 1, 2]));
  const applied = apply(s.root, plan(s.root));
  assert.strictEqual(applied.archived.length, 1);
  assert.strictEqual(fs.readFileSync(path.join(applied.archived[0].archivedTo, 'SKILL.md'), 'utf8'), 'same\r\n');
});

for (const location of ['member', 'reference']) {
  test('不跟随合并树中的链接：' + location, t => {
    const s = merged(t), outside = path.join(s.root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'private.md'), 'private');
    fs.symlinkSync(outside, path.join(s[location], 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    const result = plan(s.root);
    assert.deepStrictEqual(result.candidates, []);
    assert.deepStrictEqual(result.skipped.map(item => item.reason), ['content-differs']);
    assert.deepStrictEqual(fs.readdirSync(outside), ['private.md']);
  });
}

for (const variant of ['member-changed', 'reference-changed', 'primary-removed']) {
  test('预演后变化拒绝移动旧目录：' + variant, t => {
    const s = merged(t), result = plan(s.root);
    if (variant === 'primary-removed') fs.unlinkSync(path.join(s.root, 'skills-library/springboot-patterns/SKILL.md'));
    else fs.appendFileSync(path.join(variant === 'member-changed' ? s.member : s.reference, 'SKILL.md'), 'custom\n');
    assert.throws(() => apply(s.root, result), /预演后改变/);
    assert.ok(fs.existsSync(path.join(s.member, 'SKILL.md')));
    assert.ok(!fs.existsSync(path.join(s.root, '.backups')));
  });
}

test('已绑定按需库归档留在库内且可与常驻归档分别还原', t => {
  const s = sandbox(t), client = path.join(s.root, 'client'), library = path.join(s.root, 'library');
  for (const tier of ['client/skills', 'library']) {
    s.mk(tier + '/spring-boot-cache/SKILL.md', 'same\n');
    s.mk(tier + '/springboot-patterns/SKILL.md', 'primary\n');
    s.mk(tier + '/springboot-patterns/references/spring-boot-cache/SKILL.md', 'same\n');
  }
  fs.symlinkSync(library, path.join(client, 'skills-library'), process.platform === 'win32' ? 'junction' : 'dir');
  const roots = require('./capability-roots.cjs');
  fs.writeFileSync(path.join(client, roots.FILE), JSON.stringify(roots.bindLibrary(client, library)));
  const result = plan(client), rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (from === path.join(client, 'skills-library/spring-boot-cache')) {
      const rel = path.relative(fs.realpathSync(library), fs.realpathSync(path.dirname(to)));
      if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Object.assign(new Error('fixture cross-volume rename'), { code: 'EXDEV' });
    }
    return rename(from, to);
  };
  let applied;
  try { applied = apply(client, result); }
  finally { fs.renameSync = rename; }
  assert.strictEqual(applied.archived.length, 2);
  assert.strictEqual(applied.archives.length, 2);
  for (const item of applied.archived) assert.strictEqual(fs.readFileSync(path.join(item.archivedTo, 'SKILL.md'), 'utf8'), 'same\n');
  const boundArchive = applied.archived.find(item => item.tier === 'skills-library').archivedTo;
  assert.ok(fs.realpathSync(boundArchive).startsWith(fs.realpathSync(library) + path.sep));
});

test('检查与移动之间的并发变化保留实际归档供恢复', t => {
  const s = merged(t), result = plan(s.root), rename = fs.renameSync;
  let archive;
  fs.renameSync = (from, to) => {
    if (from === s.member) { fs.appendFileSync(path.join(from, 'SKILL.md'), 'concurrent\n'); archive = to; }
    return rename(from, to);
  };
  try { assert.throws(() => apply(s.root, result), /并发变化/); }
  finally { fs.renameSync = rename; }
  assert.strictEqual(fs.readFileSync(path.join(archive, 'SKILL.md'), 'utf8'), 'same\nconcurrent\n');
});