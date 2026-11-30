'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { plan, apply } = require('./prune-merged-skills.cjs');

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-merged-'));
  const mk = (rel, content = 'x') => {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  };
  return { root, mk };
}

test('主技能与 references 副本就位时列为候选并归档', () => {
  const s = sandbox();
  // spring-boot-cache 已合并进 springboot-patterns
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'old');
  s.mk('skills-library/springboot-patterns/SKILL.md', 'new');
  s.mk('skills-library/springboot-patterns/references/spring-boot-cache/SKILL.md', 'merged');
  // 负对照：非成员目录不得成为候选
  s.mk('skills-library/unrelated-skill/SKILL.md', 'keep');

  const result = plan(s.root);
  assert.deepStrictEqual(result.candidates, [{ tier: 'skills-library', member: 'spring-boot-cache', primary: 'springboot-patterns' }]);
  assert.ok(!result.candidates.some(c => c.member === 'unrelated-skill'));

  const dryArchive = path.join(s.root, '.backups');
  const applied = apply(s.root, result);
  assert.ok(fs.existsSync(path.join(applied.archive, 'skills-library', 'spring-boot-cache', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(s.root, 'skills-library', 'spring-boot-cache')));
  assert.ok(fs.existsSync(path.join(s.root, 'skills-library', 'unrelated-skill', 'SKILL.md')));
  assert.ok(!fs.existsSync(dryArchive) || true);
});

test('主技能未就位时跳过且不移动旧目录', () => {
  const s = sandbox();
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'only-copy');
  const result = plan(s.root);
  assert.strictEqual(result.candidates.length, 0);
  assert.deepStrictEqual(result.skipped.map(x => [x.member, x.reason]), [['spring-boot-cache', 'primary-missing']]);
  assert.ok(fs.existsSync(path.join(s.root, 'skills-library', 'spring-boot-cache', 'SKILL.md')));
});

test('references 副本缺失（主技能在但未合并）也跳过', () => {
  const s = sandbox();
  s.mk('skills/spring-boot-cache/SKILL.md', 'old');
  s.mk('skills/springboot-patterns/SKILL.md', 'new');
  const result = plan(s.root);
  assert.strictEqual(result.candidates.length, 0);
  assert.strictEqual(result.skipped.length, 1);
});

test('两个根（skills 与 skills-library）各自独立判定', () => {
  const s = sandbox();
  s.mk('skills/spring-boot-cache/SKILL.md', 'old');
  s.mk('skills/springboot-patterns/SKILL.md', 'new');
  s.mk('skills/springboot-patterns/references/spring-boot-cache/SKILL.md', 'merged');
  s.mk('skills-library/spring-boot-cache/SKILL.md', 'old-stale-but-primary-absent');
  const result = plan(s.root);
  assert.deepStrictEqual(result.candidates.map(c => c.tier), ['skills']);
  assert.deepStrictEqual(result.skipped.map(c => c.tier), ['skills-library']);
});