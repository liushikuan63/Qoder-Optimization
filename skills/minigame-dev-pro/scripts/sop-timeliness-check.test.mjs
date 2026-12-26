import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

function inspect(args, expectedExit, scripts = import.meta.dirname) {
  const result = spawnSync(process.execPath, [join(scripts, 'sop-timeliness-check.mjs'), ...args, '--json'], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(result.status, expectedExit, result.stderr || result.stdout.slice(0, 400));
  return JSON.parse(result.stdout);
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mg-sop-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function day(offset) {
  return new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
}

function header(next, last = day(-30)) {
  return ['---', 'last_verified: ' + last, 'verify_cycle: 每季度', 'next_verify: ' + next,
    'primary_source: fixture', '---', ''].join('\n');
}

function body(next, last = day(-30)) {
  return ['# 测试', '> 最后更新：' + day(-40), '> 最后核实：' + last + ' ✓（记录）',
    '> 核实周期：每季度（示例）', '> 下次核实：' + next, '---'].join('\n');
}

test('bundled SOPs have one matching verification date, cycle and deadline per file', () => {
  const root = join(import.meta.dirname, '..', 'references', 'knowledge', 'sop');
  const files = ['anti-addiction', 'self-review-report', 'privacy-policy', 'icp-filing',
    'content-filing', 'wechat-certification', 'software-copyright', 'version-number'];
  for (const name of files) {
    const text = readFileSync(join(root, name + '-sop.md'), 'utf8');
    for (const [key, field] of [['last_verified', '最后核实'], ['verify_cycle', '核实周期'], ['next_verify', '下次核实']]) {
      const machine = text.match(new RegExp('^' + key + ': (.+)$', 'm'))[1];
      const readable = text.match(new RegExp('^> ' + field + '：([^\\s（]+)', 'm'))[1];
      assert.equal(machine, readable, name + ': ' + key);
    }
  }
});

test('a damaged bundled inventory reports absent files and stripped metadata', (t) => {
  const root = fixture(t);
  const scripts = join(root, 'scripts');
  const dir = join(root, 'references', 'knowledge', 'sop');
  mkdirSync(join(scripts, 'lib'), { recursive: true });
  mkdirSync(dir, { recursive: true });
  for (const file of ['sop-timeliness-check.mjs', 'lib/output-formatter.mjs']) {
    copyFileSync(join(import.meta.dirname, file), join(scripts, file));
  }
  writeFileSync(join(dir, 'icp-filing-sop.md'), body(day(10)));
  const result = inspect([], 1, scripts);
  assert.equal(result.totalSops, 8);
  assert.equal(result.statusDistribution['missing-meta'], 8);
  assert.equal(result.healthScore, 0);
});

test('empty input, non-directories and missing option values cannot report healthy', (t) => {
  const dir = fixture(t);
  assert.equal(inspect(['--dir', dir], 1).ok, false);
  const file = join(dir, 'ok.md');
  writeFileSync(file, body(day(30)));
  assert.equal(inspect(['--dir', file], 1).ok, false);
  for (const arg of ['--threshold', '--threshold=', '--sop=', '--dir=']) {
    assert.equal(inspect(['--dir', dir, arg], 1).ok, false);
  }
});

test('conflicting or incomplete metadata cannot mask an overdue SOP', (t) => {
  const dir = fixture(t);
  const next = day(30);
  const samples = {
    'conflict.md': header(day(-1)) + body(next),
    'missing.md': header(next).replace(/^next_verify: .*$/m, '') + body(next),
    'bad-date.md': body(next, '2001-02-290'),
    'trailing.md': body(next + '0'),
    'future.md': body(next, day(2)),
    'duplicate.md': body(next).replace('# 测试', '> 下次核实：' + day(-1)),
    'cycle.md': header(next).replace('每季度', '每年') + body(next),
    'inverted.md': body(day(-31)),
  };
  for (const [name, text] of Object.entries(samples)) writeFileSync(join(dir, name), text);
  const result = inspect(['--dir', dir], 1);
  assert.equal(result.healthScore, 0);
  assert.equal(result.actionRequired.length, Object.keys(samples).length);
  assert.equal(result.items.find(item => item.file === 'missing.md').status, 'missing-meta');
});

test('extended headers, legacy body-only SOPs, overdue and zero-day threshold work', (t) => {
  const dir = fixture(t);
  const next = day(1);
  writeFileSync(join(dir, 'ok.md'), '\uFEFF' + header(next) + '\n'.repeat(21) + body(next));
  writeFileSync(join(dir, 'today.md'), body(day(0)));
  writeFileSync(join(dir, 'late.md'), body(day(-1)));
  const report = inspect(['--dir', dir, '--threshold', '0'], 1);
  assert.equal(report.thresholdDays, 0);
  assert.deepEqual(report.items.map(item => item.status), ['overdue', 'ok', 'due-soon']);
  assert.equal(report.healthScore, 8);
  assert.equal(inspect(['--dir', dir, '--sop', 'ok'], 0).totalSops, 1);
});
