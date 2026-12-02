'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { planPrune, applyPrune } = require('./prune-build-artifacts.js');

const script = path.join(__dirname, 'prune-build-artifacts.js');
const buildCli = path.join(__dirname, 'build-release.js');

function fixtureRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'prune-build-'));
}

function putBuild(root, name, tag, packageName, ageDays = 0) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'build.json'), JSON.stringify({ tag, package: packageName, commit: '0'.repeat(40), artifacts: [] }));
  const when = new Date(Date.now() - ageDays * 86400000);
  fs.utimesSync(dir, when, when);
  return dir;
}

function runCli(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 60000 });
}

test('超出保留上限：超 3 个版本时裁掉最旧一版', () => {
  const root = fixtureRoot();
  try {
    for (const [name, tag] of [['a', 'v0.1.0'], ['b', 'v0.1.1'], ['c', 'v0.1.2'], ['d', 'v0.1.3']]) {
      putBuild(root, name, tag, 'Qoder-Optimization-' + tag.slice(1));
    }
    const { plan, kept } = planPrune({ root });
    assert.deepEqual(plan.map((item) => item.version), ['0.1.0']);
    assert.equal(plan[0].reason, '超出保留上限');
    assert.deepEqual(kept.map((item) => item.version).sort(), ['0.1.1', '0.1.2', '0.1.3']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('超过保留天数：仍在 3 个名额内但超 7 天的版本被强制清理', () => {
  const root = fixtureRoot();
  try {
    putBuild(root, 'old', 'v0.2.0', 'Qoder-Optimization-0.2.0', 8);
    putBuild(root, 'mid', 'v0.2.1', 'Qoder-Optimization-0.2.1', 1);
    putBuild(root, 'new', 'v0.2.2', 'Qoder-Optimization-0.2.2', 0);
    const { plan } = planPrune({ root });
    assert.deepEqual(plan.map((item) => item.version), ['0.2.0']);
    assert.equal(plan[0].reason, '超过保留天数');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('最少保留一个：唯一且超 7 天的最新版不被清理', () => {
  const root = fixtureRoot();
  try {
    const dir = putBuild(root, 'only', 'v0.9.0', 'Qoder-Optimization-0.9.0', 30);
    const { plan, kept } = planPrune({ root });
    assert.equal(plan.length, 0);
    assert.equal(kept.length, 1);
    assert.ok(fs.existsSync(dir));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('同版本多目录（release-* 与 verify-*）同进退', () => {
  const root = fixtureRoot();
  try {
    const first = putBuild(root, 'release-0.1.0-x', 'v0.1.0', 'Qoder-Optimization-0.1.0', 10);
    const second = putBuild(root, 'verify-0.1.0-y', 'v0.1.0', 'Qoder-Optimization-0.1.0', 10);
    putBuild(root, 'release-0.1.1-z', 'v0.1.1', 'Qoder-Optimization-0.1.1', 0);
    const { plan } = planPrune({ root });
    assert.equal(plan.length, 1);
    assert.deepEqual([...plan[0].entries].sort(), [first, second].sort());
    const outcome = applyPrune(plan, { hard: true });
    assert.equal(outcome.failed.length, 0);
    assert.equal(fs.existsSync(first), false);
    assert.equal(fs.existsSync(second), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('负对照：无 build.json、坏 build.json、普通文件一律不进计划', () => {
  const root = fixtureRoot();
  try {
    const plain = path.join(root, 'release-0.1.0-old-nojson');
    fs.mkdirSync(plain);
    const malformed = path.join(root, 'verify-bad-json');
    fs.mkdirSync(malformed);
    fs.writeFileSync(path.join(malformed, 'build.json'), '{not-json');
    const badTag = path.join(root, 'bad-tag');
    fs.mkdirSync(badTag);
    fs.writeFileSync(path.join(badTag, 'build.json'), JSON.stringify({ tag: 'latest', package: 'Qoder-Optimization' }));
    fs.writeFileSync(path.join(root, 'Qoder-Optimization-0.1.0.zip'), 'zip');
    const when = new Date(Date.now() - 30 * 86400000);
    fs.utimesSync(plain, when, when);
    fs.utimesSync(malformed, when, when);
    fs.utimesSync(badTag, when, when);
    putBuild(root, 'fresh', 'v0.3.0', 'Qoder-Optimization-0.3.0', 0);
    const { plan } = planPrune({ root });
    assert.equal(plan.length, 0);
    assert.ok(fs.existsSync(plain));
    assert.ok(fs.existsSync(malformed));
    assert.ok(fs.existsSync(badTag));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('不同包家族各自独立计数', () => {
  const root = fixtureRoot();
  try {
    putBuild(root, 'p-old', 'v1.0.0', 'Package-P-1.0.0', 10);
    putBuild(root, 'p-new', 'v1.0.1', 'Package-P-1.0.1', 0);
    putBuild(root, 'q-old', 'v2.0.0', 'Package-Q-2.0.0', 10);
    putBuild(root, 'q-new', 'v2.0.1', 'Package-Q-2.0.1', 0);
    const { plan, kept } = planPrune({ root });
    assert.deepEqual(plan.map((item) => item.family + '@' + item.version).sort(), ['Package-P@1.0.0', 'Package-Q@2.0.0'].sort());
    assert.equal(kept.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI 默认只预览：列出计划但不删除', () => {
  const root = fixtureRoot();
  try {
    putBuild(root, 'a', 'v0.1.0', 'Qoder-Optimization-0.1.0', 10);
    putBuild(root, 'b', 'v0.1.1', 'Qoder-Optimization-0.1.1', 0);
    const result = runCli(['--root', root, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.plan.length, 1);
    assert.equal(parsed.removed, undefined);
    assert.ok(fs.existsSync(path.join(root, 'a')));
    assert.ok(fs.existsSync(path.join(root, 'b')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI --apply --hard 删除计划项、保留其余', () => {
  const root = fixtureRoot();
  try {
    putBuild(root, 'a', 'v0.1.0', 'Qoder-Optimization-0.1.0', 10);
    putBuild(root, 'b', 'v0.1.1', 'Qoder-Optimization-0.1.1', 0);
    const result = runCli(['--root', root, '--apply', '--hard', '--json']);
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.deepEqual(parsed.removed, [path.join(root, 'a')]);
    assert.deepEqual(parsed.failed, []);
    assert.equal(fs.existsSync(path.join(root, 'a')), false);
    assert.ok(fs.existsSync(path.join(root, 'b')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI 根目录不存在时失败退出（可失败的否定判据）', () => {
  const result = runCli(['--root', path.join(os.tmpdir(), 'prune-no-such-root-' + Date.now())]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /PRUNE_FAILED/);
});

test('build-release CLI 仍按原约定校验参数（钩子未破坏入口）', () => {
  const result = spawnSync(process.execPath, [buildCli], { encoding: 'utf8', timeout: 60000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /BUILD_FAILED.*usage/s);
});
