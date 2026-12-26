import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runBalance } from './balance-check.mjs';

function cli(script, args, expectedStatus) {
  const result = spawnSync(process.execPath, [join(import.meta.dirname, script), ...args, '--json'], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  assert.equal(result.status, expectedStatus, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

function gate(t, spec, expectedStatus) {
  const root = mkdtempSync(join(tmpdir(), 'mg-balance-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (spec !== undefined) {
    writeFileSync(join(root, 'balance-spec.json'), typeof spec === 'string' ? spec : JSON.stringify(spec));
  }
  return cli('../tests/balance-gate.mjs', ['--project', root], expectedStatus).gate;
}

const drop = { model: 'drop', input: { items: [{ id: 'A', weight: 1 }] } };

test('only a missing balance spec can skip the project gate', (t) => {
  assert.equal(gate(t, undefined, 0), 'skip');
  assert.equal(gate(t, '{', 1), 'fail');
  assert.equal(gate(t, { model: 'drop' }, 1), 'fail');
  assert.equal(gate(t, drop, 0), 'pass');
});

test('project gate and direct simulation both reject empty and malformed inputs', (t) => {
  for (const invalid of [
    { model: 'drop', input: { items: [] } },
    { model: 'difficulty', input: { curve: [] } },
    { ...drop, iter: 0 },
    { ...drop, iter: 1.5 },
  ]) {
    assert.equal(gate(t, invalid, 1), 'fail');
    assert.throws(() => runBalance(invalid), /items|curve|iter/);
  }
  assert.throws(() => runBalance({ ...drop, seed: NaN }), /seed/);
});

test('invalid thresholds cannot silently fall back to permissive defaults', (t) => {
  for (const thresholds of [{ maxRateDeviation: '0' }, { maxRateDeviation: -1 }, [], null]) {
    assert.equal(gate(t, { ...drop, thresholds }, 1), 'fail');
  }
});

test('a small but real drop deviation must not be rounded away before comparison', (t) => {
  const input = { items: [{ id: 'common', weight: 99999 }, { id: 'rare', weight: 1 }] };
  assert.equal(gate(t, { model: 'drop', input, iter: 1, thresholds: { maxRateDeviation: 0 } }, 1), 'fail');
});

test('zero start uses absolute drift, nonzero start uses relative drift, including exact zero limits', (t) => {
  function drift(start, perTick, maxAbsSlope, status) {
    return gate(t, {
      model: 'economy', input: { start, sources: [{ name: 'award', perTick }], sinks: [] },
      iter: 4, thresholds: { maxAbsSlope },
    }, status);
  }
  assert.equal(drift(0, 500, 0, 1), 'fail');
  assert.equal(drift(0, 0, 0, 0), 'pass');
  assert.equal(drift(1, 0.00001, 0, 1), 'fail');
  assert.equal(drift(100, 5, 0.05, 0), 'pass');
});

test('difficulty accepts a guaranteed clear, rejects zero and recommends easing a real spike', () => {
  const curve = (clearProb) => ({ curve: [{ level: 1, clearProb }] });
  const run = (p, status) => cli('balance-check.mjs', ['--model', 'difficulty', '--data', JSON.stringify(curve(p))], status);
  assert.equal(run(1, 0).report.spikeDrop, 0);
  assert.match(run(0, 1).error, /clearProb/);
  const report = run(0.1, 0).report;
  assert.ok(report.spikeDrop > 0.8);
  assert.match(report.recommendation, /提高.*clearProb/);
});
