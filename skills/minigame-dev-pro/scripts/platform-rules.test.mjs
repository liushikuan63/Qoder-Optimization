import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { evaluate } from './iap-eligibility.mjs';
import { auditBudget } from './build.mjs';
import { detectProject } from './lib/project-detector.mjs';

function temporaryDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'minigame-platform-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(file, args = [], status = 0) {
  const result = spawnSync(process.execPath, [file, ...args], {
    cwd: import.meta.dirname, encoding: 'utf8', timeout: 15000, windowsHide: true,
  });
  assert.equal(result.status, status, result.error?.message || result.stderr || result.stdout);
  return result.stdout;
}

function project(t, config = {}) {
  const dir = temporaryDir(t);
  writeFileSync(join(dir, 'game.json'), JSON.stringify(config));
  writeFileSync(join(dir, 'game.js'), '');
  return dir;
}

test('eligibility import stays silent with a caller’s CLI arguments, while direct execution emits JSON', () => {
  assert.equal(run('--input-type=module', ['-e', "import './iap-eligibility.mjs'", '--', 'caller', '--json']), '');
  assert.equal(JSON.parse(run('iap-eligibility.mjs')).platform, 'wechat');
});

test('unconfirmed ad, publishing and payment eligibility is not inferred from subject or OS', () => {
  for (const subject of ['personal', 'enterprise']) {
    const result = evaluate({ subject });
    assert.equal(result.softCopyright, 'conditional');
    assert.equal(result.versionNumber, 'pending');
    assert.equal(result.trafficMaster, 'pending');
    assert.equal(result.virtualPayment.ios, 'pending');
    assert.match(result.note, /签约/);
    assert.match(result.note, /授权/);
  }
  assert.equal(evaluate({ platform: 'douyin' }).softCopyright, 'required');
  assert.match(evaluate({ platform: 'douyin' }).note, /一款/);
  assert.equal(evaluate({ platform: 'qq', monetization: 'iap' }).versionNumber, 'pending');
  assert.equal(evaluate({ monetization: 'unknown' }).softCopyright, 'pending');
});

test('WeChat hybrid includes the same certificates as in-app purchases', () => {
  for (const monetization of ['hybrid', 'iap']) {
    const result = JSON.parse(run('iap-eligibility.mjs', ['--monetization=' + monetization]));
    assert.equal(result.softCopyright, 'required');
    assert.equal(result.versionNumber, 'required');
  }
});

test('hybrid projects get full gates, purchase coverage and conditional platform checks', (t) => {
  const dir = project(t);
  const state = join(dir, '.workbuddy', 'minigame-dev');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'project-state.json'), JSON.stringify({ platforms: ['wechat'], monetization: 'hybrid' }));
  const gate = JSON.parse(run('gate-check.mjs', ['--project', dir, '--platform', 'wechat', '--json']));
  assert.equal(gate.scale, 'full');
  const plan = JSON.parse(run('qa-plan.mjs', ['--project', dir, '--json']));
  const qa = readFileSync(plan.outPath, 'utf8');
  assert.match(qa, /含内购/);
  for (const text of [qa, readFileSync(gate.launchChecklistPath, 'utf8')]) {
    assert.match(text, /iOS.*签约/);
    assert.doesNotMatch(text, /仅 Android|个人不可开通|九段线/);
  }
});

test('readiness does not count a local copyright folder as approval', (t) => {
  const dir = project(t);
  mkdirSync(join(dir, '软著'));
  const report = JSON.parse(run('readiness-check.mjs', ['--project', dir, '--platform', 'wechat', '--monetization', 'iaa', '--json']));
  const check = report.checks.find(c => c.id === 'C12');
  assert.equal(report.estimatedPassRate, null);
  assert.equal(report.localPassRate, Math.round(report.passed * 100 / report.totalChecks) + '%');
  assert.equal(check.status, 'warn');
  assert.match(check.fix, /授权/);
  assert.doesNotMatch(check.fix, /自我声明/);
});

test('consistency accepts the game item API and signed iOS payments, still rejects the wrong API', (t) => {
  const dir = temporaryDir(t);
  const script = join(dir, 'tests', 'internal-consistency.mjs');
  mkdirSync(join(dir, 'tests'));
  mkdirSync(join(dir, 'references'));
  copyFileSync(join(import.meta.dirname, '..', 'tests', 'internal-consistency.mjs'), script);
  const guide = join(dir, 'references', 'guide.md');
  writeFileSync(guide, '确认签约且 iOS 虚拟支付已开放后展示购买入口。道具直购使用 wx.requestMidasPaymentGameItem。');
  run(script);
  writeFileSync(guide, '使用 wx.requestVirtualPayment 接入小游戏。');
  assert.match(run(script, [], 1), /requestVirtualPayment/);
});

test('the map gate lists images for human review without asserting their contents', (t) => {
  const dir = temporaryDir(t);
  const script = join(dir, 'tests', 'map-territory-check.mjs');
  mkdirSync(join(dir, 'tests'));
  copyFileSync(join(import.meta.dirname, '..', 'tests', 'map-territory-check.mjs'), script);
  run(script);
  writeFileSync(join(dir, 'icon.png'), '');
  writeFileSync(join(dir, 'atlas.gif'), '');
  const result = run(script, [], 1);
  assert.match(result, /icon.png/);
  assert.match(result, /atlas.gif/);
  assert.match(result, /中国全图/);
  assert.doesNotMatch(result, /均含|九段线/);
});

const MB = 1024 * 1024;
const douyin = { main: 4, nonSubTotal: 20, subTotal: 20, subTotalWithVp: 30, singleSub: 20, singleSubWithVp: 30 };

test('Douyin standalone packages can use 20MB, one byte more fails even with payment enabled', (t) => {
  const dir = project(t);
  const content = join(dir, 'game.js');
  const exact = 20 * MB - statSync(join(dir, 'game.json')).size;
  truncateSync(content, exact);
  assert.equal(auditBudget(dir, detectProject(dir), douyin, 'douyin').status, 'ok');
  truncateSync(content, exact + 1);
  assert.equal(auditBudget(dir, detectProject(dir), douyin, 'douyin', true).status, 'over-total');
});

test('nested subpackages with a trailing slash use the real main size and byte-exact independent limits', (t) => {
  const dir = project(t, { subPackages: [{ root: 'levels/one/', independent: true }] });
  const limits = { main: 4, total: 30, independentSub: 4 };
  const sub = join(dir, 'levels', 'one');
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, 'game.js'), '');
  truncateSync(join(sub, 'game.js'), 4 * MB);
  assert.equal(auditBudget(dir, detectProject(dir), limits, 'wechat').status, 'ok');
  truncateSync(join(sub, 'game.js'), 4 * MB + 1);
  const report = auditBudget(dir, detectProject(dir), limits, 'wechat');
  assert.equal(report.status, 'over-total');
  assert.match(report.summary, /sub:levels\/one/);
  assert.equal(detectProject(dir).info.mainPackageSizeBytes, statSync(join(dir, 'game.json')).size);
  const analysis = JSON.parse(run('package-analyzer.mjs', ['--project', dir, '--json']));
  assert.equal(analysis.status, 'over_limit');
  assert.equal(analysis.summary.mainPackageOverLimit, false);
  assert.equal(analysis.summary.subpackages[0].sizeBytes, 4 * MB + 1);
});

test('Douyin split total includes main and every subpackage, higher limits require explicit confirmation', (t) => {
  const dir = project(t, { subpackages: [{ root: 'a' }, { root: 'b' }] });
  for (const root of ['a', 'b']) {
    mkdirSync(join(dir, root));
    writeFileSync(join(dir, root, 'data.bin'), '');
    truncateSync(join(dir, root, 'data.bin'), 10 * MB);
  }
  const args = ['--project', dir, '--platform', 'douyin', '--json'];
  const qa = '../tests/qa-gate.mjs';
  assert.equal(JSON.parse(run(qa, args, 1)).gate, 'fail');
  assert.equal(JSON.parse(run(qa, [...args, '--virtual-payment=false'], 1)).gate, 'fail');
  assert.equal(JSON.parse(run(qa, [...args, '--virtual-payment'])).budget.status, 'ok');
  const ready = JSON.parse(run('readiness-check.mjs', args));
  assert.equal(ready.checks.find(c => c.id === 'C06').status, 'block');
  const analysis = JSON.parse(run('package-analyzer.mjs', args));
  assert.equal(analysis.summary.totalPackageOverLimit, true);
  assert.equal(analysis.summary.totalPackageLimitMB, 20);
  assert.equal(analysis.status, 'over_limit');
  truncateSync(join(dir, 'a', 'data.bin'), 20 * MB);
  assert.equal(JSON.parse(run(qa, [...args, '--virtual-payment'], 1)).gate, 'fail');
});

test('invalid or overlapping roots cannot silently switch to split-package rules', (t) => {
  for (const subpackages of ['unparsed', [null], [{ root: '../outside' }], [{ root: 'a' }, { root: 'a/b' }]]) {
    const dir = project(t, { subpackages });
    assert.equal(detectProject(dir).valid, false);
  }
});

test('the native assembler keeps an existing unrelated output intact and verifies the staged package', (t) => {
  const dir = project(t);
  const out = temporaryDir(t);
  const args = ['--project', dir, '--platform', 'wechat', '--engine', 'native', '--out', out, '--json'];
  const sentinel = join(out, 'keep.txt');
  writeFileSync(sentinel, 'user file');
  assert.equal(JSON.parse(run('build.mjs', args, 1)).ok, false);
  assert.equal(readFileSync(sentinel, 'utf8'), 'user file');
  rmSync(sentinel);
  assert.equal(JSON.parse(run('build.mjs', args)).built, true);
  assert.equal(readFileSync(join(out, 'game.json'), 'utf8'), '{}');
  assert.equal(JSON.parse(run('build.mjs', ['--project', dir, '--platform', 'wechat', '--out', dir, '--json'], 1)).ok, false);
  assert.equal(readFileSync(join(dir, 'game.json'), 'utf8'), '{}');
});

test('default builds keep both packages and block output inside the source tree', (t) => {
  const parent = temporaryDir(t);
  const dir = join(parent, 'game project');
  mkdirSync(dir);
  writeFileSync(join(dir, 'game.json'), '{}');
  writeFileSync(join(dir, 'game.js'), 'const stage = 1');
  const args = ['--project', dir, '--platform', 'douyin', '--json'];
  const first = JSON.parse(run('build.mjs', args));
  writeFileSync(join(dir, 'game.js'), 'const stage = 2');
  const second = JSON.parse(run('build.mjs', args));
  assert.equal(first.outputDir, dir + '-build-douyin');
  assert.notEqual(first.outputDir, second.outputDir);
  assert.equal(readFileSync(join(first.outputDir, 'game.js'), 'utf8'), 'const stage = 1');
  assert.equal(readFileSync(join(second.outputDir, 'game.js'), 'utf8'), 'const stage = 2');
  assert.equal(JSON.parse(run('build.mjs', [...args, '--out', join(dir, 'build', 'inside')], 1)).ok, false);
});

test('an empty build folder, launch template, source image and empty log cannot establish playtest readiness', (t) => {
  const dir = project(t);
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'icon.png'), 'icon');
  writeFileSync(join(dir, 'empty.log'), '');
  const args = ['--project', dir, '--json'];
  const cli = 'playtest-evidence.mjs';
  run(cli, [...args, '--init-checklist']);
  run('gate-check.mjs', [...args, '--platform', 'wechat']);
  assert.equal(JSON.parse(run(cli, args)).completeness, 'none');
  writeFileSync(join(dir, 'manual-playtest-checklist.md'), '- [x] 冷启动通过');
  assert.equal(JSON.parse(run(cli, [...args, '--init-checklist'], 1)).ok, false);
  assert.equal(readFileSync(join(dir, 'manual-playtest-checklist.md'), 'utf8'), '- [x] 冷启动通过');
  writeFileSync(join(dir, 'dist', 'game.json'), '{}');
  writeFileSync(join(dir, 'dist', 'game.js'), 'run()');
  mkdirSync(join(dir, 'evidence'));
  writeFileSync(join(dir, 'evidence', 'capture.png'), 'image fixture');
  writeFileSync(join(dir, 'evidence', 'game.log'), 'run');
  assert.equal(JSON.parse(run(cli, args)).completeness, 'complete');
});
