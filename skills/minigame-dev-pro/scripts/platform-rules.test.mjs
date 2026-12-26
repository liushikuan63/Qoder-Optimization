import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { evaluate } from './iap-eligibility.mjs';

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
