import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('offline fact checks report missing platforms and preserve the JSON contract', () => {
  function check(args) {
    return spawnSync(process.execPath, [join(import.meta.dirname, 'verify-specs.mjs'), ...args, '--json'], {
      encoding: 'utf8', windowsHide: true, timeout: 15000,
    });
  }
  const missing = check(['--platform', 'no-such-platform']);
  assert.equal(missing.status, 1);
  assert.equal(JSON.parse(missing.stdout).ok, false);
  const result = check(['--platform=wechat']);
  const { report, ok } = JSON.parse(result.stdout);
  assert.ok(report.length > 0);
  assert.ok(report.every(entry => entry.platform === 'wechat' && entry.link === 'skip'));
  assert.equal(ok, !report.some(entry => entry.volatility === 'volatile' && entry.status === 'stale'));
  assert.equal(result.status, ok ? 0 : 1);
});

test('volatile facts cannot become current by supplying invalid dates', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mg-specs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = join(root, 'references', 'data');
  const scripts = join(root, 'scripts');
  mkdirSync(data, { recursive: true });
  cpSync(join(import.meta.dirname, 'lib'), join(scripts, 'lib'), { recursive: true });
  const cli = join(scripts, 'verify-specs.mjs');
  cpSync(join(import.meta.dirname, 'verify-specs.mjs'), cli);
  const specs = [null, '2999-10-10', '2026-02-30', '2001-01-01'].map((lastVerified, id) => ({
    id, volatility: 'volatile', status: 'verified', lastVerified, verifyCycleDays: 90,
    sourceUrl: 'https://www.gov.cn/', additionalSourceUrls: ['https://gk.mnr.gov.cn/'],
  }));
  writeFileSync(join(data, 'spec-registry.json'), JSON.stringify({ specs }));
  const result = spawnSync(process.execPath, [cli, '--json'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  const { report } = JSON.parse(result.stdout);
  assert.ok(report.every(entry => entry.status === 'stale'));
  assert.ok(report.every(entry => entry.additionalLinks[0].status === 'skip'));
});

test('ci-local forwards the QA platform and keeps warnings and skips visible alongside failures', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mg-ci-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = mkdtempSync(join(root, 'project-'));
  writeFileSync(join(project, 'game.json'), '{"deviceOrientation":"portrait"}');
  writeFileSync(join(project, 'game.js'), '');
  writeFileSync(join(project, 'balance-spec.json'), '{"model":"drop","input":{"items":[]}}');
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'ci-local.mjs'),
    '--project', project, '--platform', 'wechat', '--json'], {
    encoding: 'utf8', windowsHide: true, timeout: 120000,
    env: { ...process.env, TMP: root, TMPDIR: root, TEMP: root },
  });
  assert.equal(run.status, 1, run.error?.message || run.stderr);
  const { gates, failedGates } = JSON.parse(run.stdout);
  assert.ok(!failedGates.includes('qa-gate'), run.stdout);
  assert.ok(failedGates.includes('balance-gate'), run.stdout);
  assert.deepEqual(gates.failed, failedGates);
  assert.ok(gates.warned.includes('qa-gate'));
  assert.ok(gates.skipped.includes('asset-gate'));
  assert.ok(gates.skipped.includes('release-gate'));
  assert.equal(gates.total, gates.passed + gates.warned.length + gates.skipped.length + gates.failed.length);
  assert.deepEqual(readdirSync(root).filter(name => name.startsWith('scaffold-smoke-')), []);
});
